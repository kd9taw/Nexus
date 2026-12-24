//! The switches and key editors in the cockpits, with a disk that does not take `settings.json`:
//! the change is made at once, and nothing that needs the Engine, Stop first, waits for the file.

use super::cockpit_save::CockpitSave;
use super::*;
use std::path::PathBuf;
use std::sync::mpsc::channel;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// A contest station whose settings are kept in a scratch folder of the test's own.
fn station(label: &str) -> (Arc<Mutex<Engine>>, PathBuf) {
    let dir = std::env::temp_dir().join(format!("nexus-cockpit-{label}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("settings.json");
    let mut e = Engine::new("K2DEF", "FN31", 0);
    e.configure_remote_settings_store(path.clone());
    (Arc::new(Mutex::new(e)), path)
}

/// Make the file a save writes first one whose opening waits until [`answer`].
fn stall(settings: &std::path::Path) -> PathBuf {
    let tmp = Settings::tmp_path(settings);
    let made = tempo_core::process::command("mkfifo")
        .arg(&tmp)
        .status()
        .expect("mkfifo runs");
    assert!(made.success(), "premise: a file that does not answer");
    tmp
}

/// The disk answers. (The write that was waiting then fails at its sync, as one to a FIFO does.)
fn answer(fifo: PathBuf) {
    std::thread::spawn(move || {
        let mut all = Vec::new();
        let opened = std::fs::File::open(&fifo);
        let _ = std::fs::remove_file(&fifo); // the next write makes an ordinary file
        if let Ok(mut f) = opened {
            let _ = std::io::Read::read_to_end(&mut f, &mut all);
        }
    });
}

fn keys(text: &str) -> serde_json::Value {
    serde_json::json!([{"name": "contest", "macros": [{"key": "F1", "label": "Run", "text": text}]}])
}

type Change = fn(&mut Engine) -> CockpitSave;
type Made = fn(&Settings) -> bool;

/// Every one of them: what the press does, and how the settings say it is done.
const PRESSES: [(&str, Change, Made); 7] = [
    (
        "ESM in CW",
        |e| e.set_contest_esm("cw", true).expect("taken"),
        |s| s.contest_esm_cw,
    ),
    (
        "ESM in RTTY",
        |e| e.set_contest_esm("rtty", true).expect("taken"),
        |s| s.contest_esm_rtty,
    ),
    (
        "ESM in Phone",
        |e| e.set_contest_esm("phone", true).expect("taken"),
        |s| s.contest_esm_phone,
    ),
    (
        "CW speed match",
        |e| e.set_cw_speed_match(true).expect("taken"),
        |s| s.cw_speed_match,
    ),
    (
        "RTTY keys",
        |e| {
            let saved = e.save_rtty_macros(keys("CQ RTTY"), "contest".into());
            saved.expect("taken")
        },
        |s| serde_json::to_value(&s.macros).unwrap()["rttyProfiles"] == keys("CQ RTTY"),
    ),
    (
        "PSK keys",
        |e| {
            let saved = e.save_psk_macros(keys("cq psk"), "contest".into());
            saved.expect("taken")
        },
        |s| serde_json::to_value(&s.macros).unwrap()["pskProfiles"] == keys("cq psk"),
    ),
    (
        "CW keys",
        |e| {
            let sets = serde_json::json!([{"name": "Default", "macros": [
                {"key": "F1", "label": "CQ", "text": "CQ CW"}
            ]}]);
            e.save_cw_macros(sets, 0.into()).expect("taken")
        },
        |s| {
            let sets = serde_json::to_value(&s.macros).unwrap();
            sets["cwProfiles"][0]["macros"][0]["text"] == "CQ CW"
        },
    ),
];

/// The press alone: the lock is let go when this returns.
fn pressed(engine: &Mutex<Engine>, press: Change) -> CockpitSave {
    press(&mut engine_lock(engine))
}

/// ⛔ A SWITCH OR A KEY SAVED IN A COCKPIT HOLDS UP NO STOP. Each used to write `settings.json`
/// itself, holding the lock Stop TX, a let-go PTT and the watchdog all need.
#[test]
fn a_change_made_in_a_cockpit_waits_for_no_disk() {
    let mut waited = Vec::new();
    for (i, (what, press, made)) in PRESSES.into_iter().enumerate() {
        let (engine, path) = station(&i.to_string());
        assert!(
            !made(engine_lock(&engine).settings()),
            "premise: {what} is not made yet"
        );
        let fifo = stall(&path);
        let (tx, rx) = channel();
        let theirs = engine.clone();
        std::thread::spawn(move || {
            let _on_its_way = press(&mut engine_lock(&theirs));
            // As Stop does: the lock, then the halt.
            let mut e = engine_lock(&theirs);
            let done = made(e.settings());
            e.halt_tx();
            let _ = tx.send(done);
        });
        let stopped = rx.recv_timeout(Duration::from_secs(3));
        answer(fifo);
        match stopped {
            Ok(done) => assert!(done, "{what}: the change is not in use at once"),
            Err(_) => waited.push(what),
        }
        // CONTROL: with a disk that answers, the change is in the file.
        let t = std::time::Instant::now();
        loop {
            let _on_its_way = pressed(&engine, press);
            std::thread::sleep(Duration::from_millis(20));
            if path.exists() && made(&Settings::load(&path)) {
                break;
            }
            assert!(
                t.elapsed() < Duration::from_secs(10),
                "{what}: never on disk"
            );
        }
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }
    assert_eq!(waited, Vec::<&str>::new(), "Stop waited for the disk");
}

/// A write the disk refuses leaves nothing changed, as the screens show it: the command says no,
/// and the Engine is back at the old value, in memory and in the next file written.
#[test]
fn a_change_the_disk_refused_is_put_back() {
    for (i, (what, press, made)) in PRESSES.into_iter().enumerate() {
        let (engine, path) = station(&format!("refused-{i}"));
        let before = serde_json::to_value(engine_lock(&engine).settings()).unwrap();
        // A folder where the temporary file goes refuses every write.
        let in_the_way = Settings::tmp_path(&path);
        std::fs::create_dir_all(&in_the_way).unwrap();
        let saved = pressed(&engine, press);
        assert!(made(engine_lock(&engine).settings()), "premise: {what}");
        saved.landed(&engine).expect_err(what);
        let after = serde_json::to_value(engine_lock(&engine).settings()).unwrap();
        assert_eq!(after, before, "{what}: not put back");
        // CONTROL: the disk well again, the same press stays, and is in the file.
        std::fs::remove_dir_all(&in_the_way).unwrap();
        pressed(&engine, press).landed(&engine).expect(what);
        assert!(made(engine_lock(&engine).settings()), "{what}");
        assert!(made(&Settings::load(&path)), "{what}: not on disk");
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }
}

/// ⛔ Only the press goes back. What the operator did while the disk was waited for stays done: the
/// licence class, the TX level, another cockpit's keys, and the same switch pressed again.
#[test]
fn what_was_changed_during_the_wait_is_not_put_back() {
    let (engine, path) = station("meanwhile");
    let rtty = pressed(&engine, PRESSES[4].1);
    let esm = pressed(&engine, PRESSES[0].1);
    let match_speed = pressed(&engine, PRESSES[3].1);
    let later = {
        let mut e = engine_lock(&engine);
        e.set_license_class("general");
        e.set_tx_level(0.123);
        let psk = e.save_psk_macros(keys("cq psk"), "contest".into());
        [psk.unwrap(), e.set_contest_esm("cw", false).unwrap()]
    };
    // The disk refused the first three.
    for save in [&rtty, &esm, &match_speed] {
        engine_lock(&engine).cockpit_save_over(&save.pressed, false);
    }
    for save in later {
        save.landed(&engine).expect("a disk that answers");
    }
    let on_disk = || Settings::load(&path);
    let t = std::time::Instant::now();
    while on_disk().cw_speed_match && t.elapsed() < Duration::from_secs(10) {
        std::thread::sleep(Duration::from_millis(5));
    }
    let in_memory = engine_lock(&engine).settings().clone();
    for (where_, s) in [("in memory", in_memory), ("on disk", on_disk())] {
        assert_eq!(s.tx_level, 0.123, "{where_}");
        assert_eq!(s.license_class, crate::settings::LicenseClass::General);
        assert!(!s.contest_esm_cw, "{where_}: the later press");
        assert!(!s.cw_speed_match, "{where_}: put back");
        let sets = serde_json::to_value(&s.macros).unwrap();
        assert_eq!(sets["pskProfiles"], keys("cq psk"), "{where_}");
        assert_eq!(sets["rttyProfiles"], serde_json::json!([]), "{where_}");
    }
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

/// ⛔ A press made during the wait is the newer word: the refused one before it takes nothing of it
/// back, not even a field both made the same. Refused as well, it goes back to what the disk has,
/// not to the press the operator was told is not saved.
#[test]
fn a_later_press_outlives_an_earlier_one_the_disk_refused() {
    for later_lands in [true, false] {
        let (engine, path) = station(&format!("again-{later_lands}"));
        let mut e = engine_lock(&engine);
        let edit = |e: &mut Engine, text| {
            let saved = e.save_rtty_macros(keys(text), "contest".into());
            saved.expect("taken")
        };
        let live = |e: &Engine| {
            let sets = serde_json::to_value(&e.settings().macros).unwrap();
            (
                sets["rttyProfiles"].clone(),
                sets["activeRttyProfile"].clone(),
            )
        };
        let before = live(&e);
        let first = edit(&mut e, "FIRST");
        let later = edit(&mut e, "LATER");
        e.cockpit_save_over(&first.pressed, false);
        assert_eq!(live(&e), (keys("LATER"), "contest".into()), "stays");
        e.cockpit_save_over(&later.pressed, later_lands);
        let want = if later_lands {
            (keys("LATER"), "contest".into())
        } else {
            before
        };
        assert_eq!(live(&e), want, "the later one lands: {later_lands}");
        // Its write made, that is what the next refused one goes back to.
        let next = edit(&mut e, "NEXT");
        e.cockpit_save_over(&next.pressed, false);
        assert_eq!(live(&e), want, "the next one");
        drop(e);
        drop([first, later, next]);
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }
}

/// The same for a change that was no cockpit's press: a backup restored during the wait keeps its
/// own keys, whole.
#[test]
fn a_backup_restored_during_the_wait_is_not_put_back() {
    let (engine, path) = station("restored");
    let mut e = engine_lock(&engine);
    let saved = e.save_rtty_macros(keys("CQ RTTY"), "contest".into());
    let saved = saved.expect("taken");
    let mut backup = Settings::default();
    backup.macros.active_rtty_profile = "everyday".into();
    e.apply_restored_settings(backup);
    e.cockpit_save_over(&saved.pressed, false);
    assert_eq!(e.settings().macros.active_rtty_profile, "everyday");
    drop(e);
    drop(saved);
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

/// On, off and on again: the last press is not the first, though both made the same.
#[test]
fn a_switch_pressed_back_on_during_the_wait_stays_on() {
    let (engine, path) = station("on-again");
    let mut e = engine_lock(&engine);
    let presses = [true, false, true].map(|on| e.set_contest_esm("cw", on).expect("taken"));
    e.cockpit_save_over(&presses[0].pressed, false);
    assert!(e.settings().contest_esm_cw);
    drop(e);
    drop(presses);
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}
