//! The log copy's promises, each on folders and contacts of the test's own.

use super::*;
use crate::logstore::tests::{engine_on_store, open_fast, Dir};
use crate::test_util::StoredLog;
use std::cell::Cell;
use std::sync::Arc;
use tempo_core::logbook::parse_adif;

/// A station's data folder and a folder to copy into, both this test's own.
struct Shack {
    places: Places,
    out: PathBuf,
    _dir: Dir,
}

fn shack(tag: &str) -> Shack {
    shack_into(tag, "copies")
}

fn shack_into(tag: &str, out: &str) -> Shack {
    let dir = Dir::new(tag);
    let (data, out) = (dir.0.join("data"), dir.0.join(out));
    std::fs::create_dir_all(&data).unwrap();
    std::fs::create_dir_all(&out).unwrap();
    let places = Places {
        data,
        refused: vec![dir.0.join("settings")],
    };
    Shack {
        places,
        out,
        _dir: dir,
    }
}

impl Shack {
    fn on(self) -> Shack {
        set_folder(&self.places, &self.out).expect("the folder is taken");
        self
    }

    fn copy(&self, call: &str, contacts: usize) -> Tried {
        copy(&self.places, call, None, Duration::ZERO, || {
            Ok(log(contacts))
        })
    }

    fn view(&self) -> View {
        view(&self.places.data)
    }

    /// The last good copy's path.
    fn path(&self) -> PathBuf {
        self.view().last.expect("a copy was made").path
    }

    /// Every name in the copy folder, sorted.
    fn names(&self) -> Vec<String> {
        names(&self.out)
    }
}

fn names(dir: &Path) -> Vec<String> {
    let mut all: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    all.sort();
    all
}

fn adif(n: usize) -> String {
    let mut text = tempo_core::logbook::adif_header();
    for i in 0..n {
        let call = format!("K{i}ABC");
        text.push_str(&format!(
            "<CALL:{}>{call}<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20260901<TIME_ON:6>{:02}{:02}{:02}\
             <EOR>\n",
            call.len(),
            i / 3600 % 24,
            i / 60 % 60,
            i % 60
        ));
    }
    text
}

fn log(n: usize) -> Backup {
    Backup {
        text: adif(n),
        contacts: n as u64,
        saving: 0,
        marks: (n as u64, n as u64),
    }
}

fn held(path: &Path) -> usize {
    parse_adif(&std::fs::read_to_string(path).unwrap()).len()
}

const COPIED: Tried = Tried::Copied { behind: false };

fn why(t: &Tried) -> Option<Why> {
    match t {
        Tried::Refused(r) => Some(r.why),
        _ => None,
    }
}

// ── 1. off is off, and the log is only read ───────────────────────────────────────────────────

/// Off, the default: the log is not read, and nothing is written anywhere, the data folder
/// included. The look-out says there is nothing to look for.
#[test]
fn off_reads_nothing_and_writes_nothing() {
    let s = shack("copy-off");
    let read = Cell::new(false);
    let tried = copy(&s.places, "W9XYZ", None, Duration::ZERO, || {
        read.set(true);
        Ok(log(3))
    });
    assert_eq!(tried, Tried::Off);
    assert!(!read.get(), "the log was read with the copy off");
    let d = Dir::new("copy-off-log");
    let engine = Mutex::new(engine_on_store(&d));
    assert!(!Lookout::default().look(&s.places, &engine, Instant::now()));
    assert!(
        names(&s.places.data).is_empty(),
        "{:?}",
        names(&s.places.data)
    );
    assert!(s.names().is_empty());
}

/// The look-out never waits for the Engine: busy, it looks again later.
#[test]
fn a_look_never_waits_for_the_engine() {
    let s = shack("copy-busy").on();
    let d = Dir::new("copy-busy-log");
    let engine = Mutex::new(engine_on_store(&d));
    let guard = engine.lock().unwrap();
    let mut out = Lookout::default();
    assert!(out.look(&s.places, &engine, Instant::now()), "still on");
    assert_eq!(out.seen(), None, "and nothing was read");
    drop(guard);
    assert!(out.look(&s.places, &engine, Instant::now()));
    assert!(
        out.seen().is_some(),
        "the control: a free engine is looked at"
    );
}

/// ★ The whole road on a real logbook: a first copy, no read while nothing changes, one after a
/// change has been left alone, and the log's own files the same bytes as before each copy.
#[test]
fn a_change_is_copied_once_it_is_quiet_and_nothing_is_done_without_one() {
    let s = shack("copy-road").on();
    let d = Dir::new("copy-road-log");
    std::fs::write(d.log(), adif(5)).unwrap();
    let engine = Mutex::new(engine_on_store(&d));
    let mut out = Lookout::default();
    let t0 = Instant::now();
    assert!(out.look(&s.places, &engine, t0));
    assert_eq!(
        held(&s.path()),
        5,
        "a station that never copied copies at its first look"
    );

    let first = s.view().last.unwrap();
    let state = std::fs::read(s.places.data.join(STATE_NAME)).unwrap();
    let h = Duration::from_secs(3600);
    assert!(out.look(&s.places, &engine, t0 + h));
    assert_eq!(
        std::fs::read(s.places.data.join(STATE_NAME)).unwrap(),
        state,
        "nothing changed, so nothing was done"
    );

    let (made, durable) = crate::logwrite::until_written(|| {
        crate::logwrite::import_adif(
            &engine,
            "<CALL:5>W1NEW<BAND:3>40m<MODE:2>CW<QSO_DATE:8>20260902<TIME_ON:6>010203<EOR>\n",
        )
    });
    assert_eq!(made.expect("imported").0, 1);
    durable.wait(Duration::from_secs(60)).expect("saved");
    let before = std::fs::read(d.log()).unwrap();
    assert!(out.look(&s.places, &engine, t0 + h * 2));
    assert_eq!(
        s.view().last.unwrap(),
        first,
        "not while it may still be changing"
    );
    assert!(
        read_state(&s.places.data).due,
        "but it is marked, in case of a crash"
    );
    assert!(out.look(&s.places, &engine, t0 + h * 2 + QUIET));
    assert_eq!(held(&s.path()), 6);
    assert!(!read_state(&s.places.data).due);
    assert_eq!(
        std::fs::read(d.log()).unwrap(),
        before,
        "log.adi untouched by the copy"
    );
    assert_eq!(engine.lock().unwrap().stored_log().len(), 6);
}

/// A start after a clean stop reads nothing; one after a stop that left a copy owed makes it.
#[test]
fn a_start_copies_only_what_the_last_run_left_owed() {
    let s = shack("copy-start").on();
    let d = Dir::new("copy-start-log");
    std::fs::write(d.log(), adif(5)).unwrap();
    let engine = Mutex::new(engine_on_store(&d));
    let now = Instant::now();
    Lookout::default().look(&s.places, &engine, now);
    let state = std::fs::read(s.places.data.join(STATE_NAME)).unwrap();
    Lookout::default().look(&s.places, &engine, now);
    assert_eq!(
        std::fs::read(s.places.data.join(STATE_NAME)).unwrap(),
        state
    );
    assert!(mark_due(&s.places.data));
    Lookout::default().look(&s.places, &engine, now);
    assert!(!read_state(&s.places.data).due, "the owed copy was made");
}

/// When: after the quiet, or the longest wait under a steady run, and never two tries close
/// together, failed ones included.
#[test]
fn the_clock_waits_for_quiet_caps_the_wait_and_spaces_the_tries() {
    let t = Instant::now();
    let s = Duration::from_secs;
    let mut c = Clock::default();
    assert!(!c.due(t + s(86_400)), "no change, never due");
    c.changed(t);
    assert!(!c.due(t + QUIET - s(1)));
    assert!(c.due(t + QUIET));
    // A contact a minute: never quiet, so the longest wait decides.
    for m in 0..15 {
        c.changed(t + s(60 * m));
        assert!(!c.due(t + s(60 * m)));
    }
    c.changed(t + LONGEST);
    assert!(c.due(t + LONGEST));
    c.trying(t + LONGEST);
    assert!(!c.due(t + s(86_400)), "copied: nothing due");
    c.owe();
    assert!(
        !c.due(t + LONGEST + SPACING - s(1)),
        "a failed try waits too"
    );
    assert!(c.due(t + LONGEST + SPACING));
}

/// Two windows see one change: the second finds the first's copy and does not read the log again.
#[test]
fn a_second_window_does_not_copy_the_same_change_again() {
    let s = shack("copy-windows").on();
    let seen = now_ms();
    assert!(mark_due(&s.places.data));
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let tried = copy(&s.places, "W9XYZ", Some(seen), Duration::ZERO, || {
        panic!("the log was read again")
    });
    assert_eq!(tried, Tried::Covered);
    let _held = lock(&s.places.data, Duration::ZERO).unwrap().expect("free");
    assert_eq!(
        why(&s.copy("W9XYZ", 6)),
        Some(Why::Busy),
        "one copy at a time"
    );
}

// ── 2. whole, or not there ────────────────────────────────────────────────────────────────────

/// ★ The log cannot be read half-way: the last copy is as it was, no temporary file is left, and
/// the screen has the reason beside the last good copy. The next copy that works clears it.
#[test]
fn a_failed_copy_leaves_the_last_one_and_says_why() {
    let s = shack("copy-failed").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let (path, good) = (s.path(), s.view().last);
    let bytes = std::fs::read(&path).unwrap();
    let tried = copy(&s.places, "W9XYZ", None, Duration::ZERO, || {
        // While it reads, the last copy stands whole beside the unfinished one.
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        Err("the database is busy".into())
    });
    assert_eq!(why(&tried), Some(Why::LogUnread));
    assert_eq!(std::fs::read(&path).unwrap(), bytes);
    assert_eq!(s.names().len(), 1, "{:?}", s.names());
    let v = s.view();
    assert_eq!(v.last, good, "when the last good copy was made");
    let failed = v.failed.expect("and why the newest failed");
    assert_eq!(
        (failed.why, failed.detail.as_str()),
        (Why::LogUnread, "the database is busy")
    );
    assert!(read_state(&s.places.data).due, "still owed");
    assert_eq!(s.copy("W9XYZ", 6), COPIED);
    assert_eq!(s.view().failed, None);
}

/// A folder that has gone is said to have gone, and is not made: the log is not even read.
#[test]
fn a_folder_that_is_gone_is_not_made() {
    let s = shack("copy-gone").on();
    std::fs::remove_dir(&s.out).unwrap();
    let tried = copy(&s.places, "W9XYZ", None, Duration::ZERO, || {
        panic!("the log was read for a folder that is not there")
    });
    assert_eq!(why(&tried), Some(Why::FolderGone));
    assert!(!s.out.exists());
}

/// A folder that takes no file: said, before the log is read.
#[cfg(unix)]
#[test]
fn a_read_only_folder_costs_no_read_of_the_log() {
    use std::os::unix::fs::PermissionsExt;
    let s = shack("copy-readonly").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let mode = |m| std::fs::set_permissions(&s.out, std::fs::Permissions::from_mode(m)).unwrap();
    mode(0o555);
    if std::fs::File::create(s.out.join("probe")).is_ok() {
        mode(0o755);
        return; // Running as root, which no folder refuses.
    }
    let tried = copy(&s.places, "W9XYZ", None, Duration::ZERO, || {
        panic!("the log was read for a folder that takes no file")
    });
    mode(0o755);
    assert_eq!(why(&tried), Some(Why::ReadOnly));
    assert_eq!(held(&s.path()), 5);
}

/// ★ A disk that fills while the copy is written, on a real full device.
#[cfg(target_os = "linux")]
#[test]
fn a_full_disk_leaves_the_last_copy() {
    let s = shack("copy-full").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    // The unfinished copy's name, led to the kernel's always-full device.
    std::os::unix::fs::symlink("/dev/full", beside(&s.path(), ".tmp")).unwrap();
    assert_eq!(why(&s.copy("W9XYZ", 6)), Some(Why::Full));
    assert_eq!(held(&s.path()), 5);
    assert_eq!(s.names().len(), 1, "{:?}", s.names());
    assert_eq!(s.copy("W9XYZ", 6), COPIED, "and works once there is room");
    assert_eq!(held(&s.path()), 6);
}

/// Another program holds the last copy open the way Windows programs do.
#[cfg(windows)]
#[test]
fn a_copy_held_open_by_another_program_is_left_and_said() {
    use std::os::windows::fs::OpenOptionsExt;
    let s = shack("copy-held").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let hold = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(1) // others may read it, not replace it
        .open(s.path())
        .unwrap();
    assert_eq!(why(&s.copy("W9XYZ", 6)), Some(Why::Held));
    drop(hold);
    assert_eq!(held(&s.path()), 5);
    assert_eq!(s.copy("W9XYZ", 6), COPIED);
}

/// The same log again writes no file, so a sync program has nothing to send.
#[test]
fn an_unchanged_log_is_not_written_again() {
    let s = shack("copy-same").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let before = stamp(&s.path()).unwrap();
    std::thread::sleep(Duration::from_millis(20));
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    assert_eq!(stamp(&s.path()).unwrap(), before);
    assert_eq!(s.names().len(), 1);
}

// ── 3. a good copy is not lost to a bad log ───────────────────────────────────────────────────

/// ★ An empty log, and one with far fewer contacts, keep the copy they replace, and say so. An
/// ordinary delete does not.
#[test]
fn an_empty_or_much_smaller_log_keeps_the_copy_it_replaces() {
    for (tag, now) in [("copy-empty", 0), ("copy-small", 12)] {
        let s = shack(tag).on();
        assert_eq!(s.copy("W9XYZ", 100), COPIED);
        assert_eq!(s.copy("W9XYZ", 95), COPIED);
        assert_eq!(s.view().kept, None, "a few deleted: nothing to keep");
        assert_eq!(s.copy("W9XYZ", now), COPIED);
        let kept = s.view().kept.expect("said on the screen");
        assert_eq!((kept.had, kept.has), (95, now as u64));
        assert_eq!(held(&kept.path), 95, "the good copy, whole");
        assert!(
            kept.path.to_string_lossy().contains(" kept 20"),
            "a dated name"
        );
        assert_eq!(held(&s.path()), now);
    }
}

/// Every one set aside stays, two in one minute included: nothing here deletes a copy.
#[test]
fn every_copy_set_aside_stays() {
    let s = shack("copy-keeps").on();
    for _ in 0..12 {
        assert_eq!(s.copy("W9XYZ", 100), COPIED);
        assert_eq!(s.copy("W9XYZ", 0), COPIED);
    }
    let kept: Vec<_> = s
        .names()
        .into_iter()
        .filter(|n| n.contains(" kept "))
        .collect();
    assert_eq!(kept.len(), 12, "{kept:?}");
    for k in kept {
        assert_eq!(held(&s.out.join(k)), 100);
    }
}

/// ★ A fresh install, or a second station on the same call, pointed at a folder that holds a
/// copy: it writes a file of its own and leaves the other as it is.
#[test]
fn another_station_in_the_folder_writes_its_own_file() {
    let a = shack("copy-two-a").on();
    assert_eq!(a.copy("W9XYZ", 100), COPIED);
    let b = shack("copy-two-b");
    set_folder(&b.places, &a.out).unwrap();
    assert_eq!(b.copy("W9XYZ", 0), COPIED);
    assert_eq!(a.copy("W9XYZ", 101), COPIED);
    assert_ne!(a.path(), b.path());
    assert_eq!((held(&a.path()), held(&b.path())), (101, 0));
    assert_eq!(a.names().len(), 2, "{:?}", a.names());
}

/// ★ A data folder cloned to another computer has the first one's id. The first to find a file it
/// did not write leaves it alone and takes a name of its own.
#[test]
fn a_file_this_station_did_not_write_is_left_alone() {
    let a = shack("copy-clone-a").on();
    assert_eq!(a.copy("W9XYZ", 100), COPIED);
    let b = shack("copy-clone-b");
    for f in [CONFIG_NAME, STATE_NAME] {
        std::fs::copy(a.places.data.join(f), b.places.data.join(f)).unwrap();
    }
    assert_eq!(a.copy("W9XYZ", 120), COPIED);
    assert_eq!(b.copy("W9XYZ", 100), COPIED);
    assert_ne!(a.path(), b.path());
    assert_eq!((held(&a.path()), held(&b.path())), (120, 100));

    // An edit of the same length, with a time of its own, is a file Nexus does not know either.
    let mine = a.path();
    let edited = std::fs::read_to_string(&mine)
        .unwrap()
        .replace("K1ABC", "K1XYZ");
    std::thread::sleep(Duration::from_millis(20));
    std::fs::write(&mine, &edited).unwrap();
    assert_eq!(a.copy("W9XYZ", 121), COPIED);
    assert_eq!(std::fs::read_to_string(&mine).unwrap(), edited);
    assert_ne!(a.path(), mine);
}

/// The same bytes with another time are still ours: a sync program may set the time.
#[test]
fn a_copy_whose_time_was_changed_is_still_ours() {
    let s = shack("copy-time").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let path = s.path();
    let bytes = std::fs::read(&path).unwrap();
    std::thread::sleep(Duration::from_millis(20));
    std::fs::write(&path, bytes).unwrap();
    assert_eq!(s.copy("W9XYZ", 6), COPIED);
    assert_eq!((s.path(), held(&path)), (path.clone(), 6));
}

/// Killed between the rename and its record, the station still knows its file.
#[test]
fn a_kill_after_the_rename_does_not_lose_the_file() {
    let s = shack("copy-kill").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let path = s.path();
    let mut st = read_state(&s.places.data);
    st.pending = st.files.pop();
    write_state(&s.places.data, &st).unwrap();
    assert_eq!(s.copy("W9XYZ", 6), COPIED);
    assert_eq!(s.path(), path);
}

// ── 4. and 7. what is in it ───────────────────────────────────────────────────────────────────

/// ★ The copy of a real log loads into an empty Nexus with every contact and every field: notes,
/// letters beyond ASCII, another logger's fields, confirmations, upload marks and ids. And it is
/// the Logbook's own full export, byte for byte, so nothing that is not the log's is in it.
#[test]
fn the_copy_loads_back_with_nothing_lost_and_is_the_full_export() {
    let s = shack("copy-back").on();
    let d = Dir::new("copy-back-log");
    let record = |fields: &[(&str, &str)]| {
        let f = |(tag, v): &(&str, &str)| format!("<{tag}:{}>{v}", v.len());
        fields.iter().map(f).collect::<String>() + "<EOR>\n"
    };
    let plain = record(&[
        ("CALL", "DL1ABC"),
        ("BAND", "20m"),
        ("MODE", "FT8"),
        ("QSO_DATE", "20260901"),
        ("TIME_ON", "120000"),
    ]);
    let full = record(&[
        ("CALL", "JA1ABC"),
        ("BAND", "15m"),
        ("FREQ", "21.074123"),
        ("MODE", "MFSK"),
        ("SUBMODE", "FT4"),
        ("QSO_DATE", "20260902"),
        ("TIME_ON", "120102"),
        ("TIME_OFF", "120202"),
        ("RST_SENT", "-05"),
        ("RST_RCVD", "-12"),
        ("GRIDSQUARE", "PM95vq"),
        ("NAME", "José 山"),
        ("NOTES", "met at the fair"),
        ("COMMENT", "an <EOR> inside"),
        ("MY_ANTENNA", "beam"),
        ("APP_OTHER_FIELD", "x>y"),
        ("LOTW_QSL_RCVD", "Y"),
        ("LOTW_QSLRDATE", "20260910"),
        ("MY_SIG", "POTA"),
        ("MY_SIG_INFO", "US-1234"),
        ("TX_PWR", "100"),
    ]);
    let header = tempo_core::logbook::adif_header();
    std::fs::write(d.log(), format!("{header}{plain}{full}")).unwrap();
    let engine = Mutex::new(engine_on_store(&d));
    assert_eq!(copy_now(&s.places, &engine), COPIED);
    let text = std::fs::read_to_string(s.path()).unwrap();
    let source = crate::logexport::Source::of(&engine.lock().unwrap());
    let export = crate::logexport::export_logbook(&source, "adif", None, None, false).unwrap();
    assert_eq!(text, export.text);
    assert_eq!(s.view().last.unwrap().contacts, 2);

    let d2 = Dir::new("copy-back-into");
    let into = Mutex::new(engine_on_store(&d2));
    let (made, _) = crate::logwrite::until_written(|| crate::logwrite::import_adif(&into, &text));
    assert_eq!(made.expect("imported").0, 2);
    assert_eq!(into.stored_records(), engine.stored_records());
}

/// The files kept beside the log hold the folder, names, counts and times, and nothing else a
/// station has: the call's logins are not within this module's reach.
#[test]
fn the_kept_files_hold_only_the_copys_own_record() {
    let s = shack("copy-kept-files").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let state: serde_json::Value =
        serde_json::from_slice(&std::fs::read(s.places.data.join(STATE_NAME)).unwrap()).unwrap();
    let mut keys: Vec<_> = state.as_object().unwrap().keys().cloned().collect();
    keys.sort();
    assert_eq!(
        keys,
        ["due", "failed", "files", "id", "kept", "last", "marks", "pending", "readAt"]
    );
}

// ── 5. names ──────────────────────────────────────────────────────────────────────────────────

/// A changed call starts a new file; the old call's stays as it was, and is known again if the
/// call comes back.
#[test]
fn a_changed_call_starts_a_new_file_and_leaves_the_old() {
    let s = shack("copy-call").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let old = s.path();
    assert_eq!(s.copy("W9NEW", 6), COPIED);
    assert_ne!(s.path(), old);
    assert_eq!((held(&old), held(&s.path())), (5, 6));
    assert_eq!(s.copy("W9XYZ", 7), COPIED);
    assert_eq!((s.path(), held(&old)), (old.clone(), 7));
}

#[test]
fn a_name_holds_only_what_every_system_allows() {
    assert_eq!(file_name("w9xyz", "3f9a1c"), "Nexus log W9XYZ 3f9a1c.adi");
    assert_eq!(
        file_name("VP2E/W9XYZ/P", "3f9a1c"),
        "Nexus log VP2E-W9XYZ-P 3f9a1c.adi"
    );
    assert_eq!(
        file_name(" ..\\a:b* ", "3f9a1c"),
        "Nexus log ---A-B- 3f9a1c.adi"
    );
    assert_eq!(file_name("", "3f9a1c"), "Nexus log 3f9a1c.adi");
    let id = new_id();
    assert!(
        id.len() == 6 && id.chars().all(|c| c.is_ascii_hexdigit()),
        "{id}"
    );
    assert_ne!(new_id(), id);
}

// ── 6. the folder ─────────────────────────────────────────────────────────────────────────────

/// Nexus's own folders are refused, by any road to them, and a refused folder changes nothing.
#[test]
fn nexus_own_folders_are_refused() {
    let s = shack("copy-own").on();
    let settings = &s.places.refused[0];
    let inside = s.places.data.join("winlink");
    std::fs::create_dir_all(&inside).unwrap();
    std::fs::create_dir_all(settings).unwrap();
    let roundabout = s.out.join("..").join("data");
    for own in [&s.places.data, &inside, settings, &roundabout] {
        let refused = set_folder(&s.places, own).expect_err("refused");
        assert_eq!(refused.why, Why::NexusFolder, "{}", own.display());
    }
    #[cfg(unix)]
    {
        let link = s.out.join("link");
        std::os::unix::fs::symlink(&s.places.data, &link).unwrap();
        assert_eq!(
            set_folder(&s.places, &link).unwrap_err().why,
            Why::NexusFolder
        );
    }
    assert_eq!(config(&s.places.data).folder.as_deref(), Some(&*s.out));
    // Beside it is fine, however alike the names.
    let beside = s.places.data.with_file_name("data copies");
    std::fs::create_dir_all(&beside).unwrap();
    assert_eq!(set_folder(&s.places, &beside), Ok(()));
}

/// Spaces, letters beyond ASCII, and a path longer than Windows' old 260-character limit.
#[test]
fn spaces_letters_beyond_ascii_and_long_paths_work() {
    let long = "a folder with a long name ".repeat(4);
    let out = format!(
        "Mein Käse 山/{}/{}/{}",
        long.trim(),
        long.trim(),
        long.trim()
    );
    let s = shack_into("copy-long", &out).on();
    assert!(s.out.as_os_str().len() > 300);
    assert_eq!(s.copy("W9XYZ", 50), COPIED);
    assert_eq!(s.copy("W9XYZ", 0), COPIED);
    assert_eq!(held(&s.view().kept.unwrap().path), 50);
}

/// On needs a folder; off keeps it for the next time, and stops the copies.
#[test]
fn on_needs_a_folder_and_off_keeps_it() {
    let s = shack("copy-onoff");
    assert_eq!(set_on(&s.places, true).unwrap_err().why, Why::NoFolder);
    let s = s.on();
    set_on(&s.places, false).unwrap();
    assert_eq!(s.copy("W9XYZ", 5), Tried::Off);
    assert_eq!(s.view().folder.as_deref(), Some(&*s.out));
    set_on(&s.places, true).unwrap();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
}

// ── the quit ──────────────────────────────────────────────────────────────────────────────────

/// A quit copies what is due, and nothing when nothing is; a copy that cannot finish costs the
/// quit its cap and stays owed.
#[test]
fn a_quit_makes_the_copy_that_is_due_within_its_cap() {
    let s = shack("copy-quit").on();
    let d = Dir::new("copy-quit-log");
    std::fs::write(d.log(), adif(5)).unwrap();
    let engine = Arc::new(Mutex::new(engine_on_store(&d)));
    let mut out = Lookout::default();
    out.look(&s.places, &engine, Instant::now());
    let state = std::fs::read(s.places.data.join(STATE_NAME)).unwrap();
    at_exit(&s.places, &engine, out.seen(), AT_EXIT);
    assert_eq!(
        std::fs::read(s.places.data.join(STATE_NAME)).unwrap(),
        state
    );

    // A change no look has seen yet.
    let (_, durable) = crate::logwrite::until_written(|| {
        crate::logwrite::import_adif(
            &engine,
            "<CALL:5>W1NEW<BAND:3>40m<MODE:2>CW<QSO_DATE:8>20260902<TIME_ON:6>010203<EOR>\n",
        )
    });
    durable.wait(Duration::from_secs(60)).expect("saved");
    let another = lock(&s.places.data, Duration::ZERO).unwrap().expect("free");
    let began = Instant::now();
    at_exit(&s.places, &engine, out.seen(), Duration::from_millis(300));
    assert!(began.elapsed() < Duration::from_secs(5), "bounded");
    assert_eq!(held(&s.path()), 5);
    drop(another);
    at_exit(&s.places, &engine, out.seen(), AT_EXIT);
    assert_eq!(held(&s.path()), 6);
}

/// What a copy costs a big log. A measurement, run by hand:
/// `cargo test -p tempo-app --lib copy_of_100_000 -- --ignored --nocapture`.
#[test]
#[ignore = "a measurement"]
fn copy_of_100_000_contacts() {
    let s = shack("copy-cost").on();
    let d = Dir::new("copy-cost-log");
    std::fs::write(d.log(), adif(100_000)).unwrap();
    let mut e = Engine::new("K2DEF", "FN31", 0);
    e.attach_log_store(open_fast(&d));
    let engine = Mutex::new(e);
    for what in ["first copy", "same log again"] {
        let t = Instant::now();
        assert_eq!(copy_now(&s.places, &engine), COPIED);
        println!("{what}: {:?}", t.elapsed());
    }
    let t = Instant::now();
    for _ in 0..10_000 {
        counters(&engine).unwrap();
    }
    println!("one look's lock: {:?}", t.elapsed() / 10_000);
    println!("file: {} bytes", std::fs::metadata(s.path()).unwrap().len());
}
