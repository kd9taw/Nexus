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
            "switch them on and save, then switch them off and save",
        ),
        (
            "the new radio \"Radio 4\" could",
            "remove it and add a radio once more",
        ),
        (
            "the removal of the radio \"Radio 4\" could",
            "when the window next opens. To try again, remove it again then",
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

/// Another window of this Nexus on the same main file: a second writer of it, under another
/// spelling of its path, with the lock between them the one between two processes.
fn there() -> PathBuf {
    let dir = base().parent().expect("a folder").to_path_buf();
    let name = dir.file_name().expect("its name").to_owned();
    dir.join("..").join(name).join("settings.json")
}

fn press(file: &Path, part: base_file::Part) {
    let any = Arc::new(Mutex::new(Engine::with_settings(station())));
    let _held = engine_lock(&any);
    base_file::send(file, part);
}

/// The disk refuses every write of the main file, for every window.
fn disk_refuses(refuse: bool) {
    let tmp = Settings::tmp_path(&base());
    if refuse {
        std::fs::create_dir_all(&tmp).expect("in the way of the temporary file");
    } else {
        std::fs::remove_dir(&tmp).expect("out of the way");
    }
}

fn on_2m(radio: u32) -> Vec<tempo_app::settings::RoutingRule> {
    vec![tempo_app::settings::RoutingRule {
        bands: vec!["2m".into()],
        radio,
        ..Default::default()
    }]
}

/// Each setting a radio window hands over: how it stands in [`station`], another value of it, that
/// value written by a window that leaves no note (an older Nexus), and what the file holds, in
/// words.
type Look = fn(&Settings) -> String;
type Setting = (
    &'static str,
    fn() -> base_file::Part,
    fn() -> base_file::Part,
    fn(&mut Settings),
    Look,
);

fn settings_handed_over() -> [Setting; 5] {
    use base_file::Part;
    [
        (
            "default radio",
            || Part::DefaultRadio(None),
            || Part::DefaultRadio(Some((2, "IC-9700".into()))),
            |s| s.default_radio = Some(2),
            |s| format!("{:?}", s.default_radio),
        ),
        (
            "simultaneous radios",
            || Part::Simultaneous(true),
            || Part::Simultaneous(false),
            |s| s.simultaneous_radios = false,
            |s| s.simultaneous_radios.to_string(),
        ),
        (
            "name",
            || Part::Name(1, "IC-7300".into()),
            || Part::Name(1, "Shack".into()),
            |s| s.radios[1].name = "Shack".into(),
            |s| s.radios[1].name.clone(),
        ),
        (
            "enabled",
            || Part::Enabled(2, "IC-9700".into(), true),
            || Part::Enabled(2, "IC-9700".into(), false),
            |s| s.radios[2].enabled = false,
            |s| s.radios[2].enabled.to_string(),
        ),
        (
            "rules",
            || Part::Rules(Vec::new()),
            || Part::Rules(on_2m(1)),
            |s| s.routing_rules = on_2m(1),
            |s| format!("{:?}", s.routing_rules.first().map(|r| r.radio)),
        ),
    ]
}

/// ⛔ Two presses of one setting wait in this window, and another window changes the setting
/// meanwhile, to what the first of the two had chosen: its change stays, and this window says that
/// its own second one was not saved. For every setting a radio window hands over.
#[test]
fn two_waiting_changes_never_undo_another_windows_newer_one() {
    if !in_a_radio_window("two_waiting_changes_never_undo_another_windows_newer_one") {
        return;
    }
    let mut wrong = Vec::new();
    for (what, as_found, another, unnoted, look) in settings_handed_over() {
        let _ = window();
        let other = OtherWindow::holds_the_file();
        let before = said().len();
        press(&base(), another());
        press(&base(), as_found());
        std::thread::sleep(Duration::from_millis(300));
        let mut theirs = String::new();
        other.done(|s| {
            unnoted(s);
            theirs = look(s);
        });
        landed();
        let (now, lines) = (look(&Settings::load(&base())), said().len() - before);
        if (&now, lines) != (&theirs, 1) {
            wrong.push(format!("{what}: {now}, theirs {theirs}, {lines} lines"));
        }
    }
    // A radio of the list: added here and removed again, and another window adds one with the
    // same number.
    let engine = window();
    let other = OtherWindow::holds_the_file();
    let before = said().len();
    add_radio_without_a_password(&engine, &NoVault).unwrap();
    remove_radio_and_its_password(&engine, 3, &NoVault).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    other.done(|s| {
        s.add_radio_profile();
    });
    landed();
    let (now, lines) = (Settings::load(&base()).radios.len(), said().len() - before);
    if (now, lines) != (4, 1) {
        wrong.push(format!("radio list: {now} radios, {lines} lines"));
    }
    assert_eq!(wrong, [] as [&str; 0]);
}

/// ⛔ The last press stays, though the file never showed a difference: a change waits here for a
/// disk that refuses it, and another window changes the same setting and changes it back. That is
/// the newer choice, it stays, and this window says that its own was not saved.
#[test]
fn another_windows_change_and_change_back_is_the_newer_one() {
    if !in_a_radio_window("another_windows_change_and_change_back_is_the_newer_one") {
        return;
    }
    let mut wrong = Vec::new();
    for (what, as_found, another, _, look) in settings_handed_over() {
        let _ = window();
        let found = look(&Settings::load(&base()));
        let before = said().len();
        disk_refuses(true);
        press(&base(), another());
        std::thread::sleep(Duration::from_millis(300));
        disk_refuses(false);
        press(&there(), another());
        press(&there(), as_found());
        let theirs = SettingsWriter::of(&there()).flush(Duration::from_secs(60));
        assert_eq!(theirs, Flushed::Saved, "premise");
        // On a very busy computer this window's next try can come first; then nothing is refused.
        let waited = SettingsWriter::of(&base()).flush(Duration::ZERO) == Flushed::OutOfTime;
        landed();
        let (now, lines) = (look(&Settings::load(&base())), said().len() - before);
        if now != found || (waited && lines != 1) {
            wrong.push(format!("{what}: {now}, theirs {found}, {lines} lines"));
        }
    }
    assert_eq!(wrong, [] as [&str; 0]);
}

/// ⛔ The last press stays when an older one of another window lands while it waits: an older one is
/// not a newer change to keep.
#[test]
fn an_older_press_of_another_window_does_not_stop_a_newer_one() {
    if !in_a_radio_window("an_older_press_of_another_window_does_not_stop_a_newer_one") {
        return;
    }
    let _ = window();
    disk_refuses(true);
    press(
        &there(),
        base_file::Part::DefaultRadio(Some((2, "IC-9700".into()))),
    );
    std::thread::sleep(Duration::from_millis(500));
    press(
        &base(),
        base_file::Part::DefaultRadio(Some((1, "IC-7300".into()))),
    );
    std::thread::sleep(Duration::from_millis(200));
    disk_refuses(false);
    SettingsWriter::of(&there()).flush(Duration::from_secs(60));
    landed();
    assert_eq!(
        Settings::load(&base()).default_radio,
        Some(1),
        "{:?}",
        said()
    );
    let mine = said().iter().filter(|l| l.contains("IC-7300")).count();
    assert_eq!(mine, 0, "{:?}", said());
}

/// A removal elsewhere takes the default and the rules aimed at that radio with it. That is no
/// newer choice of a default or of rules: the ones waiting here are made.
#[test]
fn a_removal_elsewhere_does_not_stop_a_waiting_default_or_rule() {
    if !in_a_radio_window("a_removal_elsewhere_does_not_stop_a_waiting_default_or_rule") {
        return;
    }
    let mut s = station();
    s.default_radio = Some(2);
    s.routing_rules = on_2m(2);
    s.save(&base()).unwrap();
    let engine: SharedEngine = Arc::new(Mutex::new(Engine::with_settings(s)));
    let other = OtherWindow::holds_the_file();
    default_radio(&engine, Some(1));
    press(&base(), base_file::Part::Rules(on_2m(1)));
    std::thread::sleep(Duration::from_millis(300));
    other.done(|s| {
        s.radios.retain(|r| r.id != 2);
        s.ensure_routing_targets();
    });
    landed();
    let now = Settings::load(&base());
    assert_eq!(
        (now.default_radio, now.routing_rules),
        (Some(1), on_2m(1)),
        "said {:?}",
        said()
    );
    assert_eq!(said(), [] as [&str; 0]);
}

/// ⛔ A Save that did not touch simultaneous radios says nothing about it to the main file, whether
/// it saves the whole form or one setting, as a page that saves each setting at once does. So it
/// neither fails for it nor switches it on again after another window switched it off. A Save that
/// did switch it still does.
#[test]
fn a_save_of_another_setting_leaves_simultaneous_radios_alone() {
    if !in_a_radio_window("a_save_of_another_setting_leaves_simultaneous_radios_alone") {
        return;
    }
    let engine = window();
    let save = |edit: fn(&mut Settings)| {
        let mut held = engine_lock(&engine).settings().clone();
        edit(&mut held);
        save_and_publish(&engine, held, false).expect("saved");
    };
    let other = OtherWindow::holds_the_file();
    save(|s| s.prompt_to_log = !s.prompt_to_log);
    save(|s| s.diag_debug_log = !s.diag_debug_log);
    save(|_| {});
    let waiting = SettingsWriter::of(&base()).flush(Duration::ZERO);
    other.done(|s| s.simultaneous_radios = false);
    landed();
    save(|s| s.prompt_to_log = !s.prompt_to_log);
    landed();
    let after = Settings::load(&base()).simultaneous_radios;
    assert_eq!(
        (waiting, after),
        (Flushed::Saved, false),
        "handed over by a Save of something else"
    );
    save(|s| s.simultaneous_radios = false);
    save(|s| s.simultaneous_radios = true);
    landed();
    assert!(Settings::load(&base()).simultaneous_radios, "switched here");
    save(|s| s.simultaneous_radios = false);
    landed();
    assert!(!Settings::load(&base()).simultaneous_radios, "and off");
    assert_eq!(said(), [] as [&str; 0]);
}

/// A reset replaces the station, so it switches simultaneous radios off in the main file though
/// this window had them off already: the picker would come back after it.
#[test]
fn a_reset_switches_simultaneous_radios_off_in_the_main_file() {
    if !in_a_radio_window("a_reset_switches_simultaneous_radios_off_in_the_main_file") {
        return;
    }
    let engine = window();
    engine_lock(&engine).set_simultaneous_radios(false);
    save_and_publish(&engine, factory_settings(), true).expect("reset");
    landed();
    assert!(!Settings::load(&base()).simultaneous_radios);
}

/// ⛔ A window opened earlier, whose list of radios is out of date, changes only the radio it adds
/// or removes: radios added in another window stay in the picker, and one removed there stays
/// removed.
#[test]
fn an_old_window_changes_only_its_own_radio_in_the_picker() {
    if !in_a_radio_window("an_old_window_changes_only_its_own_radio_in_the_picker") {
        return;
    }
    let ids = || -> Vec<u32> {
        let now = Settings::load(&base());
        now.radios.iter().map(|r| r.id).collect()
    };
    let engine = window();
    OtherWindow::holds_the_file().done(|s| {
        s.add_radio_profile();
        s.add_radio_profile();
    });
    remove_radio_and_its_password(&engine, 2, &NoVault).unwrap();
    landed();
    let after_remove = ids();

    let engine = window();
    OtherWindow::holds_the_file().done(|s| s.radios.retain(|r| r.id != 2));
    add_radio_without_a_password(&engine, &NoVault).unwrap();
    landed();
    assert_eq!(
        (after_remove, ids()),
        (vec![0, 1, 3, 4], vec![0, 1, 3]),
        "said {:?}",
        said()
    );
}

/// What the notes beside the main file are about.
fn noted() -> Vec<String> {
    let text = std::fs::read(base().with_file_name("settings.json.presses")).unwrap_or_default();
    let notes: std::collections::BTreeMap<String, u64> =
        serde_json::from_slice(&text).unwrap_or_default();
    notes.into_keys().collect()
}

/// A restored backup replaces the list of radios, the rules and the default, whatever was noted
/// before it. The notes hold one entry a setting, and those of a radio that is gone go with it.
#[test]
fn a_restored_backup_replaces_the_list_and_the_notes_do_not_grow() {
    if !in_a_radio_window("a_restored_backup_replaces_the_list_and_the_notes_do_not_grow") {
        return;
    }
    let engine = window();
    for name in ["A", "B", "C"] {
        rename(&engine, 1, name);
        rename(&engine, 2, name);
        enable(&engine, 2, name != "B");
        default_radio(&engine, Some(2));
        landed();
    }
    add_radio_without_a_password(&engine, &NoVault).unwrap();
    landed();
    assert_eq!(
        noted(),
        ["default radio", "enabled 2", "name 1", "name 2", "radio 3"]
    );
    let mut backup = station();
    backup.radios.retain(|r| r.id != 2);
    backup.routing_rules = on_2m(1);
    press(&base(), base_file::Part::Restored(backup.radios.clone()));
    press(
        &base(),
        base_file::Part::Rules(backup.routing_rules.clone()),
    );
    press(&base(), base_file::Part::DefaultRadio(None));
    landed();
    let now = Settings::load(&base());
    let ids: Vec<u32> = now.radios.iter().map(|r| r.id).collect();
    assert_eq!(
        (ids, now.default_radio, now.routing_rules),
        (vec![0, 1], None, on_2m(1))
    );
    assert_eq!(
        noted(),
        [
            "default radio",
            "name 1",
            "radio 0",
            "radio 1",
            "routing rules"
        ]
    );
    assert_eq!(said(), [] as [&str; 0]);
}
