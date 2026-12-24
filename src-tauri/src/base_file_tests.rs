//! A radio window's changes for the station's main `settings.json`, against another window that
//! keeps that file busy.
//!
//! Each test runs in a child of its own, bound to radio window r1 (`NEXUS_PROFILE`), as
//! `bound_radio_wiring_tests` does: which window this is is fixed for a process. The other window
//! is a handle of the test's own on the file's lock, which the OS treats as another holder.

use super::*;
use std::time::{Duration, Instant};
use tempo_app::settings::writer::Flushed;

const CHILD: &str = "NEXUS_BASE_FILE_CHILD";

/// Run the test named `name` in a child that is radio window r1. True in the child itself.
fn in_a_radio_window(name: &str) -> bool {
    if std::env::var(CHILD).is_ok() {
        return true;
    }
    let out = tempo_core::process::command(std::env::current_exe().expect("test binary"))
        .args([
            "--exact",
            &format!("base_file_tests::{name}"),
            "--nocapture",
        ])
        .env(CHILD, "1")
        .env("NEXUS_PROFILE", "r1")
        .output()
        .expect("re-run this test binary");
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(
        out.status.success() && stdout.contains("1 passed"),
        "{stdout}\n{}",
        String::from_utf8_lossy(&out.stderr)
    );
    false
}

fn base() -> PathBuf {
    config_dir_for(None).join("settings.json")
}

/// Three radios, in their own windows.
fn station() -> Settings {
    let mut s = Settings {
        simultaneous_radios: true,
        ..Settings::default()
    };
    s.ensure_radio_profiles();
    s.add_radio_profile();
    s.add_radio_profile();
    for (r, name) in s.radios.iter_mut().zip(["FTDX10", "IC-7300", "IC-9700"]) {
        r.name = name.to_string();
    }
    s
}

/// This window, open on a station whose main file holds the same.
fn window() -> SharedEngine {
    let s = station();
    s.save(&base()).expect("the main file");
    Arc::new(Mutex::new(Engine::with_settings(s)))
}

/// Another window at work on the main file, until it is dropped or [`Self::done`].
struct OtherWindow(std::fs::File);

impl OtherWindow {
    fn holds_the_file() -> OtherWindow {
        let f = std::fs::File::create(base().with_file_name("settings.json.lock")).unwrap();
        f.lock().expect("another window holds the main file");
        OtherWindow(f)
    }

    /// Its own change, written as it lets go.
    fn done(self, change: impl FnOnce(&mut Settings)) {
        let mut s = Settings::load(&base());
        change(&mut s);
        s.save(&base()).expect("the other window's write");
        self.0.unlock().expect("let go");
    }
}

struct NoVault;
impl IcomLanVault for NoVault {
    fn get(&self, _: u32) -> Result<Option<String>, String> {
        Ok(None)
    }
    fn set(&self, _: u32, _: &str) -> Result<(), String> {
        Ok(())
    }
    fn clear(&self, _: u32) -> Result<(), String> {
        Ok(())
    }
}

fn rename(engine: &SharedEngine, id: u32, name: &str) {
    let mut eng = engine_lock(engine);
    eng.rename_radio(id, name);
    if let Some(radio) = eng.settings().radios.iter().find(|r| r.id == id) {
        persist_radio_name_to_base(radio);
    }
}

fn enable(engine: &SharedEngine, id: u32, on: bool) {
    let mut eng = engine_lock(engine);
    assert!(eng.set_radio_enabled(id, on), "premise: not refused");
    if let Some(radio) = eng.settings().radios.iter().find(|r| r.id == id) {
        persist_radio_enabled_to_base(radio);
    }
}

fn default_radio(engine: &SharedEngine, id: Option<u32>) {
    let mut eng = engine_lock(engine);
    eng.set_default_radio(id);
    persist_default_radio_to_base(eng.settings());
}

fn landed() -> Flushed {
    SettingsWriter::of(&base()).flush(Duration::from_secs(60))
}

fn said() -> Vec<String> {
    let mut lines: Vec<String> = get_connection_log()
        .into_iter()
        .filter(|l| l.connector == "Settings")
        .map(|l| l.message)
        .collect();
    lines.reverse();
    lines
}

/// ⛔ STOP TX NEVER WAITS FOR THE LIST OF RADIOS. Stop TX, letting go of PTT and the TX watchdog
/// need the Engine lock. Another window sits on the main file for four seconds while this one
/// renames, disables, adds and removes radios, sets the default radio and switches simultaneous
/// radios: the lock is free again at once each time, and every change is in the main file once the
/// other window is done, with nothing to press again.
#[test]
fn a_busy_main_file_holds_up_no_stop_and_loses_no_change() {
    if !in_a_radio_window("a_busy_main_file_holds_up_no_stop_and_loses_no_change") {
        return;
    }
    let engine = window();
    let other = OtherWindow::holds_the_file();
    let presses: [(&str, &dyn Fn()); 6] = [
        ("rename", &|| rename(&engine, 1, "IC-705")),
        ("disable", &|| enable(&engine, 2, false)),
        ("add", &|| {
            add_radio_without_a_password(&engine, &NoVault).unwrap();
        }),
        ("default radio", &|| default_radio(&engine, Some(1))),
        ("remove", &|| {
            remove_radio_and_its_password(&engine, 2, &NoVault).unwrap();
        }),
        ("simultaneous radios", &|| {
            let mut eng = engine_lock(&engine);
            let on = eng.set_simultaneous_radios(false).simultaneous_radios;
            persist_simultaneous_to_base(on);
        }),
    ];
    let mut slow = Vec::new();
    for (what, press) in presses {
        let t = Instant::now();
        press();
        if t.elapsed() > Duration::from_millis(500) {
            slow.push((what, t.elapsed()));
        }
    }
    std::thread::sleep(Duration::from_secs(4));
    other.done(|_| {});
    landed();
    let now = Settings::load(&base());
    let roster: Vec<_> = now.radios.iter().map(|r| (r.id, r.name.as_str())).collect();
    assert_eq!(slow, [], "the Engine lock was held while the file was busy");
    assert_eq!(roster, [(0, "FTDX10"), (1, "IC-705"), (3, "Radio 4")]);
    assert_eq!(now.default_radio, Some(1));
    assert!(!now.simultaneous_radios);
    assert_eq!(said(), [] as [&str; 0], "nothing was lost, nothing is said");
}

/// ⛔ "Use one radio" sticks though another window had read the main file with simultaneous radios
/// on and writes it back seconds later, as a write stuck on a slow disk does.
#[test]
fn use_one_radio_outlasts_a_stuck_write_of_another_window() {
    if !in_a_radio_window("use_one_radio_outlasts_a_stuck_write_of_another_window") {
        return;
    }
    let engine = window();
    let other = OtherWindow::holds_the_file();
    let mut as_read = Settings::load(&base());
    let t = Instant::now();
    use_one_radio(&engine, &base(), &base());
    let took = t.elapsed();
    std::thread::sleep(Duration::from_millis(3500));
    other.done(|s| {
        as_read.radios[0].name = "Renamed there".into();
        *s = as_read;
    });
    landed();
    let now = Settings::load(&base());
    assert_eq!(now.radios[0].name, "Renamed there", "premise");
    assert!(
        !now.simultaneous_radios,
        "the picker is back; said {:?}",
        said()
    );
    assert!(took < Duration::from_millis(500), "waited {took:?}");
}

/// ⛔ What another window changed meanwhile is never undone by a change that lands late. The same
/// setting: the later one stays, and this window says so, with the radio's name. Another setting,
/// or another radio: both stay, and nothing is said.
#[test]
fn a_late_change_never_undoes_another_windows_newer_one() {
    if !in_a_radio_window("a_late_change_never_undoes_another_windows_newer_one") {
        return;
    }
    let engine = window();
    let other = OtherWindow::holds_the_file();
    rename(&engine, 1, "IC-705");
    enable(&engine, 2, false);
    default_radio(&engine, Some(1));
    remove_radio_and_its_password(&engine, 2, &NoVault).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    other.done(|s| {
        s.radios[1].name = "Mobile".into();
        s.radios[1].enabled = false;
        s.radios[0].name = "Main rig".into();
        s.add_radio_profile();
        s.routing_rules = vec![tempo_app::settings::RoutingRule {
            bands: vec!["2m".into()],
            radio: 1,
            ..Default::default()
        }];
    });
    landed();
    let now = Settings::load(&base());
    let roster: Vec<_> = now
        .radios
        .iter()
        .map(|r| (r.id, r.name.as_str(), r.enabled))
        .collect();
    assert_eq!(
        roster,
        [
            (0, "Main rig", true),
            (1, "Mobile", false),
            (3, "Radio 4", true)
        ],
        "said {:?}",
        said()
    );
    assert_eq!(now.routing_rules.len(), 1, "the other window's rule");
    assert_eq!(now.default_radio, Some(1), "this window's default");
    let said = said();
    assert!(
        said.len() == 1
            && said[0].contains("\"IC-705\"")
            && said[0].contains("has changed it since"),
        "{said:?}"
    );
}

/// A quit right after a rename waits for the main file as well.
#[test]
fn a_quit_waits_for_the_main_file() {
    if !in_a_radio_window("a_quit_waits_for_the_main_file") {
        return;
    }
    let engine = window();
    let other = OtherWindow::holds_the_file();
    rename(&engine, 1, "IC-705");
    let free = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(3));
        other.done(|_| {});
    });
    flush_settings();
    assert_eq!(Settings::load(&base()).radios[1].name, "IC-705");
    free.join().unwrap();
}

/// ⛔ A change that never got into the main file is said on screen, each in its own line: with the
/// radio's name where there is one, and with a way to send it again that sends something. The other
/// window keeps the file past the last try; then each line's advice is followed, and lands.
#[test]
fn a_change_that_never_landed_is_said_and_its_advice_works() {
    if !in_a_radio_window("a_change_that_never_landed_is_said_and_its_advice_works") {
        return;
    }
    let engine = window();
    let other = OtherWindow::holds_the_file();
    let rules = |radio: u32| {
        let mut eng = engine_lock(&engine);
        eng.set_routing_rules(vec![tempo_app::settings::RoutingRule {
            bands: vec!["2m".into()],
            radio,
            ..Default::default()
        }]);
        persist_routing_rules_to_base(eng.settings());
    };
    let simultaneous = |on: bool| {
        let mut eng = engine_lock(&engine);
        eng.set_simultaneous_radios(on);
        persist_simultaneous_to_base(on);
    };
    rename(&engine, 1, "IC-705");
    enable(&engine, 2, false);
    default_radio(&engine, Some(1));
    rules(1);
    simultaneous(false);
    add_radio_without_a_password(&engine, &NoVault).unwrap();
    remove_radio_and_its_password(&engine, 3, &NoVault).unwrap();
    assert!(matches!(landed(), Flushed::Failed(_)), "premise: given up");
    let lines = said();
    let expected = [
        (
            "the radio name \"IC-705\" could",
            "another name, then this one",
        ),
        (
            "disabling the radio \"IC-9700\" could",
            "enable it, then disable it",
        ),
        (
            "the default radio \"IC-705\" could",
            "choose another one, then this one",
        ),
        (
            "the change to the routing rules could",
            "change a rule, then change it back",
        ),
        (
            "simultaneous radios to off could",
            "save Settings once more",
        ),
        ("the new radio \"Radio 4\" could", "add or remove a radio"),
        (
            "the removal of the radio \"Radio 4\" could",
            "add or remove a radio",
        ),
    ];
    assert_eq!(lines.len(), expected.len(), "{lines:#?}");
    for (line, (what, again)) in lines.iter().zip(expected) {
        assert!(line.contains(what) && line.contains(again), "{line}");
        assert!(
            line.contains("another Nexus window is still writing"),
            "{line}"
        );
    }
    other.done(|_| {});
    let holds = || {
        let s = Settings::load(&base());
        (
            s.radios[1].name.clone(),
            s.radios[2].enabled,
            s.default_radio,
            s.routing_rules.len(),
            s.simultaneous_radios,
        )
    };
    assert_eq!(
        holds(),
        ("IC-7300".to_string(), true, None, 0, true),
        "premise: nothing was written"
    );

    rename(&engine, 1, "x");
    rename(&engine, 1, "IC-705");
    enable(&engine, 2, true);
    enable(&engine, 2, false);
    default_radio(&engine, None);
    default_radio(&engine, Some(1));
    rules(2);
    rules(1);
    simultaneous(false);
    assert_eq!(landed(), Flushed::Saved);
    assert_eq!(holds(), ("IC-705".to_string(), false, Some(1), 1, false));
    assert_eq!(said().len(), expected.len(), "saved: nothing more is said");
}
