//! The log copy's promises, each on folders and contacts of the test's own.

use super::*;
use crate::logstore::tests::{engine_on_store, open_fast, Dir};
use crate::test_util::StoredLog;
use std::cell::{Cell, RefCell};
use std::collections::VecDeque;
use tempo_core::logbook::parse_adif;

thread_local! {
    /// What the next flushes on this thread answer, one each: an error number, or the real flush.
    static FLUSHES: RefCell<VecDeque<Option<i32>>> = const { RefCell::new(VecDeque::new()) };
}

pub(super) fn flush_answer() -> Option<std::io::Result<()>> {
    let next = FLUSHES.with_borrow_mut(VecDeque::pop_front).flatten();
    next.map(|n| Err(std::io::Error::from_raw_os_error(n)))
}

/// What stands in for the unfinished copy in a folder: a device or a pipe, opened to write.
static STAND_INS: Mutex<BTreeMap<PathBuf, PathBuf>> = Mutex::new(BTreeMap::new());

/// From now on a copy into `folder` writes to `device`; `None`: to a file of its own again.
#[cfg(unix)]
fn stand_in(folder: &Path, device: Option<&Path>) {
    let mut all = STAND_INS.lock().unwrap();
    match device {
        Some(d) => all.insert(folder.to_path_buf(), d.to_path_buf()),
        None => all.remove(folder),
    };
}

pub(super) fn create_answer(tmp: &Path) -> Option<std::io::Result<std::fs::File>> {
    let device = STAND_INS.lock().unwrap().get(tmp.parent()?).cloned()?;
    Some(std::fs::OpenOptions::new().write(true).open(device))
}

/// Folders that take new files and let none be renamed or removed.
static KEEPS_ALL: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

pub(super) fn refuses_to_let_go(p: &Path) -> Option<std::io::Error> {
    let all = KEEPS_ALL.lock().unwrap();
    let kept = all.iter().any(|folder| p.parent() == Some(folder));
    kept.then(|| std::io::ErrorKind::PermissionDenied.into())
}

/// A pipe nobody reads, so opening it to write hangs as a dead share does. Beside the folder.
#[cfg(unix)]
fn hang(folder: &Path) -> PathBuf {
    let pipe = folder.with_file_name("pipe");
    let made = tempo_core::process::command("mkfifo").arg(&pipe).status();
    assert!(made.unwrap().success());
    stand_in(folder, Some(&pipe));
    pipe
}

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
        view(&self.places.data).expect("the choice is read")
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

/// The log as its own files hold it, once Nexus has written `log.adi` after the changes so far: that
/// file is written a little after the database, so a look before then is not of a log at rest.
fn log_at_rest(d: &Dir, engine: &Mutex<Engine>) -> (Vec<u8>, Option<(u64, u64)>) {
    until("log.adi is written", || {
        engine_lock(engine).log_unsaved().is_empty()
    });
    (std::fs::read(d.log()).unwrap(), marks(engine))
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
    let before = log_at_rest(&d, &engine);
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
        log_at_rest(&d, &engine),
        before,
        "the log untouched by the copy"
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

/// ★ A lock given back is free at once, although a program another thread was starting just then
/// still has a copy of its open file.
#[test]
fn a_lock_given_back_is_free_whoever_has_a_copy_of_it() {
    let s = shack("copy-lockdup").on();
    let take = || lock(&s.places.data, Duration::ZERO).unwrap();
    let held = take().expect("free");
    let _copy = held.0.try_clone().unwrap();
    assert!(take().is_none(), "premise: held");
    drop(held);
    assert!(take().is_some());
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
    // The unfinished copy, led to the kernel's always-full device.
    stand_in(&s.out, Some(Path::new("/dev/full")));
    assert_eq!(why(&s.copy("W9XYZ", 6)), Some(Why::Full));
    stand_in(&s.out, None);
    assert_eq!(held(&s.path()), 5);
    assert_eq!(s.names().len(), 1, "{:?}", s.names());
    assert_eq!(s.copy("W9XYZ", 6), COPIED, "and works once there is room");
    assert_eq!(held(&s.path()), 6);
}

/// ★ A volume that has no full flush, as a Mac finds on some network shares, takes the copy all the
/// same: by the ordinary flush, or by none where it has not that one either.
#[cfg(unix)]
#[test]
fn a_volume_without_a_full_flush_takes_the_copy() {
    const ENOTSUP: i32 = if cfg!(target_vendor = "apple") {
        45
    } else {
        95
    };
    let s = shack("copy-noflush").on();
    for (n, answers) in [(5, vec![Some(ENOTSUP)]), (6, vec![Some(ENOTSUP); 2])] {
        FLUSHES.set(answers.into());
        assert_eq!(s.copy("W9XYZ", n), COPIED);
        assert!(FLUSHES.take().is_empty(), "both flushes were asked");
        assert_eq!(held(&s.path()), n);
        assert_eq!(s.names().len(), 1, "{:?}", s.names());
    }
}

/// ★ Any other refusal of a flush, the ordinary one's too, is a copy that failed.
#[cfg(unix)]
#[test]
fn a_flush_that_fails_leaves_the_last_copy() {
    const ENOTSUP: i32 = if cfg!(target_vendor = "apple") {
        45
    } else {
        95
    };
    const EIO: i32 = 5;
    const ENOSPC: i32 = 28;
    let s = shack("copy-flushfail").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    for (answers, reason) in [
        (vec![Some(EIO)], Why::Other),
        (vec![Some(ENOSPC)], Why::Full),
        (vec![Some(ENOTSUP), Some(EIO)], Why::Other),
    ] {
        FLUSHES.set(answers.into());
        assert_eq!(why(&s.copy("W9XYZ", 6)), Some(reason));
        assert!(FLUSHES.take().is_empty());
        assert_eq!(held(&s.path()), 5);
        assert_eq!(s.names().len(), 1, "{:?}", s.names());
        assert_eq!(s.view().failed.map(|f| f.why), Some(reason));
    }
}

/// ★ The lock beside the log cannot be taken: the copy is refused, and the screen says so although
/// the record could not be touched. The next copy that works clears it.
#[test]
fn a_lock_that_fails_is_said() {
    let s = shack("copy-lockfail").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let lock_file = s.places.data.join(LOCK_NAME);
    std::fs::remove_file(&lock_file).unwrap();
    std::fs::create_dir(&lock_file).unwrap();
    let Tried::Refused(r) = s.copy("W9XYZ", 6) else {
        panic!("copied with no lock");
    };
    let failed = s.view().failed.expect("said on the screen");
    assert_eq!((failed.why, failed.detail), (r.why, r.detail));
    std::fs::remove_dir(&lock_file).unwrap();
    assert_eq!(s.copy("W9XYZ", 6), COPIED);
    assert_eq!(s.view().failed, None);
}

/// ★ The data folder takes no writes, so the record cannot be kept: said all the same. The first
/// reason is the one shown: a folder that is gone, not the record that could not say so.
#[cfg(unix)]
#[test]
fn a_record_that_cannot_be_written_is_said() {
    use std::os::unix::fs::PermissionsExt;
    let s = shack("copy-norecord").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let mode = |m| {
        let m = std::fs::Permissions::from_mode(m);
        std::fs::set_permissions(&s.places.data, m).unwrap();
    };
    mode(0o555);
    if std::fs::File::create(s.places.data.join("probe")).is_ok() {
        mode(0o755);
        return; // Running as root, which no folder refuses.
    }
    let tried = s.copy("W9XYZ", 6);
    let shown = s.view().failed;
    let away = s.out.with_file_name("away");
    std::fs::rename(&s.out, &away).unwrap();
    let gone = s.copy("W9XYZ", 6);
    let shown_gone = s.view().failed;
    std::fs::rename(&away, &s.out).unwrap();
    mode(0o755);
    assert_eq!(why(&tried), Some(Why::Other));
    assert_eq!(shown.expect("said on the screen").why, Why::Other);
    assert_eq!(why(&gone), Some(Why::FolderGone));
    assert_eq!(shown_gone.unwrap().why, Why::FolderGone);
    assert_eq!(held(&s.path()), 5);
}

/// ★ A choice that is there and cannot be read is not "off": the look-out goes on, the screen has
/// the error and not an "off", and turning it off does not forget the folder.
#[test]
fn a_choice_that_cannot_be_read_is_not_off() {
    let s = shack("copy-unread").on();
    let d = Dir::new("copy-unread-log");
    std::fs::write(d.log(), adif(5)).unwrap();
    let engine = Mutex::new(engine_on_store(&d));
    let choice = s.places.data.join(CONFIG_NAME);
    let away = s.places.data.join("away");
    std::fs::rename(&choice, &away).unwrap();
    std::fs::create_dir(&choice).unwrap(); // A read of it fails, whoever runs this.
    let mut out = Lookout::default();
    assert!(
        out.look(&s.places, &engine, Instant::now()),
        "still looking"
    );
    assert!(!is_off(&s.places.data));
    let refused = view(&s.places.data).expect_err("not shown as off");
    assert!(refused.detail.contains(CONFIG_NAME), "{refused:?}");
    assert!(matches!(s.copy("W9XYZ", 5), Tried::Refused(_)));
    assert!(set_on(&s.places, false).is_err());
    std::fs::remove_dir(&choice).unwrap();
    std::fs::rename(&away, &choice).unwrap();
    assert!(out.look(&s.places, &engine, Instant::now()));
    assert_eq!(held(&s.path()), 5, "and copies once it can be read");
}

/// ★ A name in the folder that is not there while the folder is: not said to be the folder gone.
#[cfg(unix)]
#[test]
fn a_folder_that_is_there_is_not_called_gone() {
    let s = shack("copy-there").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    stand_in(&s.out, Some(Path::new("/no/such/place")));
    let Tried::Refused(r) = s.copy("W9XYZ", 6) else {
        panic!("copied");
    };
    assert_eq!(r.why, Why::Other);
    assert!(!r.detail.is_empty(), "the system's words");
}

/// ★ A folder nobody lets this user into is refused for that, not called gone.
#[cfg(unix)]
#[test]
fn a_folder_behind_a_closed_door_is_not_called_gone() {
    use std::os::unix::fs::PermissionsExt;
    let s = shack_into("copy-door", "door/copies").on();
    let door = s.out.parent().unwrap();
    let mode = |m| std::fs::set_permissions(door, std::fs::Permissions::from_mode(m)).unwrap();
    mode(0o000);
    if s.out.is_dir() {
        mode(0o755);
        return; // Running as root, which no folder refuses.
    }
    let tried = s.copy("W9XYZ", 5);
    mode(0o755);
    assert_eq!(why(&tried), Some(Why::ReadOnly));
}

/// ★ The last copy was not in its folder, as when an unmounted drive leaves an empty mount point:
/// the copy is made, and the screen says which file was missing. Only for the folder in use, and
/// never for one that was there.
#[test]
fn a_missing_copy_is_said() {
    let s = shack("copy-missing").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    assert_eq!(s.copy("W9XYZ", 6), COPIED);
    assert_eq!(s.view().missing, None, "the first, and one that was there");
    let path = s.path();
    std::fs::remove_file(&path).unwrap();
    assert_eq!(s.copy("W9XYZ", 7), COPIED);
    assert_eq!(s.view().missing.expect("said").path, path);
    assert_eq!(held(&path), 7);
    let other = s.out.with_file_name("other");
    std::fs::create_dir(&other).unwrap();
    set_folder(&s.places, &other).unwrap();
    assert_eq!(s.copy("W9XYZ", 7), COPIED);
    assert_eq!(s.view().missing, None, "not of a folder no longer used");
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

/// ★ A file others put beside the copy under a temporary name stays as it is.
#[test]
fn a_file_beside_the_copy_is_never_written_to() {
    let s = shack("copy-beside").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let theirs = beside(&s.path(), ".tmp");
    std::fs::write(&theirs, "not a copy").unwrap();
    assert_eq!(s.copy("W9XYZ", 6), COPIED);
    assert_eq!(std::fs::read(&theirs).unwrap(), b"not a copy");
    assert_eq!((held(&s.path()), s.names().len()), (6, 2));
}

/// ★ So does a link there, and the file it leads to outside the folder.
#[cfg(unix)]
#[test]
fn a_link_beside_the_copy_is_never_followed() {
    let s = shack("copy-besidelink").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let (theirs, outside) = (beside(&s.path(), ".tmp"), s.out.with_file_name("outside"));
    std::fs::write(&outside, "elsewhere").unwrap();
    std::os::unix::fs::symlink(&outside, &theirs).unwrap();
    assert_eq!(s.copy("W9XYZ", 6), COPIED);
    assert_eq!(std::fs::read(&outside).unwrap(), b"elsewhere");
    assert_eq!(std::fs::read_link(&theirs).unwrap(), outside);
    assert_eq!((held(&s.path()), s.names().len()), (6, 2));
}

/// ★ The very name drawn for the unfinished copy is taken, by a file, by a link to one and by a
/// link to nothing: each stays as it is, none is listed as ours, and the next free name is used.
#[test]
fn an_unfinished_copy_is_only_ever_a_new_file() {
    let s = shack("copy-exclusive").on();
    let outside = s.out.with_file_name("outside");
    let name = |n: &str| {
        s.out
            .join(format!("Nexus log {n}.adi.0123456789abcdef.tmp"))
    };
    std::fs::write(name("a"), "not a copy").unwrap();
    let mut names = vec![name("a")];
    #[cfg(unix)]
    {
        std::fs::write(&outside, "elsewhere").unwrap();
        std::os::unix::fs::symlink(&outside, name("b")).unwrap();
        std::os::unix::fs::symlink(outside.with_file_name("nothing"), name("c")).unwrap();
        names.extend([name("b"), name("c")]);
    }
    let mut st = State::default();
    let all_taken = begin(&s.places.data, &mut st, names.clone().into_iter());
    assert!(all_taken.is_err());
    names.push(name("d"));
    let (tmp, mut file) = begin(&s.places.data, &mut st, names.into_iter()).expect("a free name");
    file.write_all(b"a copy").unwrap();
    drop(file);
    assert_eq!(tmp, name("d"));
    assert_eq!(st.unfinished, [name("d")]);
    clear_unfinished(&mut st, &s.out);
    assert!(!name("d").exists(), "the control: ours goes");
    assert_eq!(std::fs::read(name("a")).unwrap(), b"not a copy");
    if cfg!(unix) {
        assert_eq!(std::fs::read(&outside).unwrap(), b"elsewhere");
        assert!(!outside.with_file_name("nothing").exists());
        assert_eq!(s.names().len(), 3, "{:?}", s.names());
    }
}

/// ★ Killed while it wrote, again and again: the next copy removes what each run left, and only
/// that. A name is on record before its file is made, so there is no moment at which it is not.
#[test]
fn what_a_kill_left_unfinished_is_removed_by_the_next_copy() {
    let s = shack("copy-leftover").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let theirs = s
        .out
        .join("Nexus log W9XYZ 0a1b2c.adi.0123456789abcdef.tmp");
    std::fs::write(&theirs, "another station's").unwrap();
    for n in 6..10 {
        // As a kill leaves it: the record on disk, the file begun, nothing after.
        let mut st = read_state(&s.places.data);
        let name = unfinished_name(&s.path());
        let (tmp, mut file) = begin(&s.places.data, &mut st, [name].into_iter()).unwrap();
        file.write_all(b"half a copy").unwrap();
        drop(file);
        assert_eq!(
            read_state(&s.places.data).unfinished,
            std::slice::from_ref(&tmp)
        );
        assert_eq!(s.names().len(), 3, "premise: it is there");
        assert_eq!(s.copy("W9XYZ", n), COPIED);
        assert!(!tmp.exists());
        assert_eq!((held(&s.path()), s.names().len()), (n, 2));
        assert!(read_state(&s.places.data).unfinished.is_empty());
    }
    assert_eq!(std::fs::read(&theirs).unwrap(), b"another station's");
}

/// ★ A folder that takes new files and lets none go: a few unfinished files stay there, never one more
/// for each try, and the screen says why. The rights back, they go and the copy is made.
#[test]
fn a_folder_that_lets_nothing_go_gets_no_more_than_a_few() {
    for (tag, first) in [("copy-keepsall", false), ("copy-keepsall-same", true)] {
        let s = shack(tag).on();
        if first {
            assert_eq!(s.copy("W9XYZ", 5), COPIED);
        }
        KEEPS_ALL.lock().unwrap().push(s.out.clone());
        for _ in 0..40 {
            s.copy("W9XYZ", 5);
        }
        let left = s.names().iter().filter(|n| n.ends_with(".tmp")).count();
        assert_eq!(left, LEFT_STANDING, "{:?}", s.names());
        assert_eq!(s.view().failed.expect("said").why, Why::ReadOnly);
        KEEPS_ALL.lock().unwrap().retain(|f| *f != s.out);
        assert_eq!(s.copy("W9XYZ", 6), COPIED);
        assert_eq!((held(&s.path()), s.names().len()), (6, 1));
        assert_eq!(s.view().failed, None);
    }
}

/// ★ The record alone does not decide what is removed: a name in it that is not of the shape drawn here,
/// as in a damaged or edited one, is forgotten, and its file stays. The good copy is one such.
#[test]
fn only_a_name_drawn_here_is_ever_removed() {
    let s = shack("copy-shape").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let good = s.path();
    let theirs = s.out.join("another program.log");
    let near = beside(&good, ".tmp");
    let drawn = unfinished_name(&good);
    for p in [&theirs, &near, &drawn] {
        std::fs::write(p, "x").unwrap();
    }
    let mut st = read_state(&s.places.data);
    st.unfinished = vec![theirs.clone(), near.clone(), good.clone(), drawn.clone()];
    write_state(&s.places.data, &st).unwrap();
    // The log cannot be read, so no new copy could stand in for one removed.
    let tried = copy(&s.places, "W9XYZ", None, Duration::ZERO, || {
        Err("the database is busy".into())
    });
    assert_eq!(why(&tried), Some(Why::LogUnread));
    assert!(good.exists() && theirs.exists() && near.exists());
    assert!(!drawn.exists(), "the control: ours goes");
    assert_eq!(held(&good), 5);
    assert!(read_state(&s.places.data).unfinished.is_empty());

    assert!(drawn_here(&unfinished_name(Path::new(
        "Nexus log 3f9a1c.adi"
    ))));
    for not in [
        "Nexus log W9XYZ 3f9a1c.adi",
        "Nexus log W9XYZ 3f9a1c.adi.tmp",
        "Nexus log W9XYZ 3f9a1c.adi.0123456789abcde.tmp",
        "Nexus log W9XYZ 3f9a1c.adi.0123456789abcdeg.tmp",
        "Nexus log W9XYZ 3f9a1c.txt.0123456789abcdef.tmp",
        "My log.adi.0123456789abcdef.tmp",
        "",
    ] {
        assert!(!drawn_here(Path::new(not)), "{not}");
    }
}

/// ★ A left-over goes before the new copy begins, for the room it takes; and only from the folder in
/// use: one in a folder no longer chosen stays, on record, until that folder is chosen again.
#[test]
fn a_leftover_goes_first_and_only_from_the_folder_in_use() {
    let s = shack("copy-leftfirst").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let mut st = read_state(&s.places.data);
    let name = unfinished_name(&s.path());
    let (tmp, _) = begin(&s.places.data, &mut st, [name].into_iter()).unwrap();
    let other = s.out.with_file_name("other");
    std::fs::create_dir(&other).unwrap();
    set_folder(&s.places, &other).unwrap();
    assert_eq!(s.copy("W9XYZ", 6), COPIED);
    assert!(tmp.exists(), "not the folder in use");
    assert_eq!(
        read_state(&s.places.data).unfinished,
        std::slice::from_ref(&tmp)
    );
    set_folder(&s.places, &s.out).unwrap();
    let tried = copy(&s.places, "W9XYZ", None, Duration::ZERO, || {
        assert!(!tmp.exists(), "gone before the log is read");
        Ok(log(7))
    });
    assert_eq!(tried, COPIED);
}

/// ★ Killed again and again after a name was recorded and before its file was made, or once it had
/// become the copy: the name is used again, so such names never push a real left-over, on a drive that
/// is away, off the record. The record has an end all the same, the oldest name first.
#[test]
fn names_without_a_file_do_not_pile_up_on_the_record() {
    let s = shack("copy-phantoms").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let mut st = read_state(&s.places.data);
    let name = unfinished_name(&s.path());
    let (real, _) = begin(&s.places.data, &mut st, [name].into_iter()).unwrap();
    let other = s.out.with_file_name("other");
    std::fs::create_dir(&other).unwrap();
    set_folder(&s.places, &other).unwrap();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    for n in 0..2 * UNFINISHED_KEPT {
        let mut st = read_state(&s.places.data);
        let names = unfinished_names(&st, &s.path());
        let (tmp, _) = begin(&s.places.data, &mut st, names.into_iter()).unwrap();
        std::fs::remove_file(tmp).unwrap(); // As if never made, or renamed.
        if n % 2 == 0 {
            assert_eq!(s.copy("W9XYZ", 6 + n), COPIED);
        }
        let on_record = read_state(&s.places.data).unfinished;
        assert!(
            on_record.contains(&real) && on_record.len() == 2,
            "{n}: {on_record:?}"
        );
    }
    set_folder(&s.places, &s.out).unwrap();
    assert_eq!(s.copy("W9XYZ", 100), COPIED);
    assert!(!real.exists());

    let mut st = read_state(&s.places.data);
    st.unfinished = (0..UNFINISHED_KEPT + 8)
        .map(|_| unfinished_name(&other.join("Nexus log W9XYZ 0a1b2c.adi")))
        .collect();
    let newest = st.unfinished.last().cloned().unwrap();
    write_state(&s.places.data, &st).unwrap();
    assert_eq!(s.copy("W9XYZ", 101), COPIED);
    let on_record = read_state(&s.places.data).unfinished;
    assert!(on_record.len() <= UNFINISHED_KEPT && on_record.contains(&newest));
}

/// What a kill left on a drive that is away stays on record until the drive is back; and a link put
/// at a recorded name is not ours: neither it nor what it leads to is touched.
#[cfg(unix)]
#[test]
fn a_leftover_waits_for_its_drive_and_a_link_is_not_one() {
    let s = shack("copy-leftaway").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let mut st = read_state(&s.places.data);
    let name = unfinished_name(&s.path());
    let (tmp, _) = begin(&s.places.data, &mut st, [name].into_iter()).unwrap();
    let drive = s.out.with_file_name("drive");
    std::fs::rename(&s.out, &drive).unwrap();
    std::fs::create_dir(&s.out).unwrap(); // Its empty mount point.
    assert_eq!(s.copy("W9XYZ", 6), COPIED);
    std::fs::remove_dir_all(&s.out).unwrap();
    std::fs::rename(&drive, &s.out).unwrap();
    assert!(tmp.exists(), "premise: back with the drive");
    assert_eq!(s.copy("W9XYZ", 7), COPIED);
    assert!(!tmp.exists());

    let outside = s.out.with_file_name("outside");
    std::fs::write(&outside, "elsewhere").unwrap();
    std::os::unix::fs::symlink(&outside, &tmp).unwrap();
    let mut st = read_state(&s.places.data);
    st.unfinished = vec![tmp.clone()];
    write_state(&s.places.data, &st).unwrap();
    assert_eq!(s.copy("W9XYZ", 8), COPIED);
    assert_eq!(std::fs::read_link(&tmp).unwrap(), outside);
    assert_eq!(std::fs::read(&outside).unwrap(), b"elsewhere");
    assert!(read_state(&s.places.data).unfinished.is_empty());
}

/// ★ A link at the copy's own name is not this station's file, though it leads to one with the very
/// bytes and time of the last copy, or to nothing: it stays, and the copy takes a new name.
#[cfg(unix)]
#[test]
fn a_link_at_the_copys_own_name_is_left_alone() {
    let s = shack("copy-finallink").on();
    assert_eq!(s.copy("W9XYZ", 5), COPIED);
    let elsewhere = s.out.with_file_name("elsewhere.adi");
    for n in [6, 7] {
        let path = s.path();
        std::fs::rename(&path, &elsewhere).unwrap();
        std::os::unix::fs::symlink(&elsewhere, &path).unwrap();
        if n == 7 {
            std::fs::remove_file(&elsewhere).unwrap();
        }
        assert_eq!(s.copy("W9XYZ", n), COPIED);
        assert_eq!(std::fs::read_link(&path).unwrap(), elsewhere);
        assert_ne!(s.path(), path);
        assert_eq!(held(&s.path()), n);
        if n == 6 {
            assert_eq!(held(&elsewhere), 5);
        }
    }
}

/// ★ The folder the operator chose may itself be a link: copies go on under one name, and nothing
/// is left beside them.
#[cfg(unix)]
#[test]
fn a_folder_that_is_a_link_works() {
    let s = shack("copy-linkfolder");
    let link = s.out.with_file_name("link");
    std::os::unix::fs::symlink(&s.out, &link).unwrap();
    set_folder(&s.places, &link).expect("taken");
    for n in 5..8 {
        assert_eq!(s.copy("W9XYZ", n), COPIED);
        assert_eq!(s.path().parent(), Some(link.as_path()));
        assert_eq!((held(&s.path()), s.names().len()), (n, 1));
    }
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
    let export =
        crate::logexport::export_logbook(&source, "adif", None, None, None, false).unwrap();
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
        [
            "due",
            "failed",
            "files",
            "id",
            "kept",
            "last",
            "marks",
            "missing",
            "pending",
            "readAt",
            "unfinished"
        ]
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
    assert_eq!(
        config(&s.places.data).unwrap().folder.as_deref(),
        Some(&*s.out)
    );
    // Beside it is fine, however alike the names.
    let beside = s.places.data.with_file_name("data copies");
    std::fs::create_dir_all(&beside).unwrap();
    assert_eq!(set_folder(&s.places, &beside), Ok(()));
}

/// ★ A drive that cannot say a folder's own name, as some virtual ones on Windows: the folder is
/// taken if it is there, Nexus's own are still refused, and one that is not there is gone.
#[test]
fn a_folder_the_disk_cannot_name_is_taken_and_nexus_own_still_refused() {
    let s = shack("copy-noname");
    let inside = s.places.data.join("winlink");
    std::fs::create_dir_all(&inside).unwrap();
    std::fs::create_dir_all(&s.places.refused[0]).unwrap();
    let check = |p: &Path| {
        check_folder_by(p, &s.places, |_| Err(std::io::Error::other("no name"))).map_err(|r| r.why)
    };
    assert_eq!(check(&s.out), Ok(()));
    for own in [&s.places.data, &inside, &s.places.refused[0]] {
        assert_eq!(check(own), Err(Why::NexusFolder), "{}", own.display());
    }
    assert_eq!(check(&s.out.join("nothing")), Err(Why::FolderGone));
}

/// Windows paths are one folder in any letter case, with or without the mark a resolved one has.
#[cfg(windows)]
#[test]
fn windows_spellings_of_one_folder_compare_equal() {
    let plain = spelled(Path::new(r"G:\My Drive\Nexus"));
    assert_eq!(spelled(Path::new(r"\\?\g:\my drive\nexus")), plain);
    let share = spelled(Path::new(r"\\NAS\log"));
    assert_eq!(spelled(Path::new(r"\\?\UNC\nas\Log")), share);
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

// ── two windows on one data folder ────────────────────────────────────────────────────────────

fn window() -> &'static Window {
    Box::leak(Box::default())
}

fn until(what: &str, done: impl Fn() -> bool) {
    let start = Instant::now();
    while !done() {
        assert!(start.elapsed() < Duration::from_secs(60), "{what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn log_one(engine: &Mutex<Engine>, call: &str) {
    let (_, durable) = crate::logwrite::until_written(|| {
        crate::logwrite::import_adif(
            engine,
            &format!(
                "<CALL:{}>{call}<BAND:3>40m<MODE:2>CW<QSO_DATE:8>20260902<TIME_ON:6>010203<EOR>\n",
                call.len()
            ),
        )
    });
    durable.wait(Duration::from_secs(60)).expect("saved");
}

/// ★ The copy is turned on in another window. This one, which found it off at its launch, starts to
/// look as soon as its Settings show it, or at its next tick; and what it logged is copied when it
/// quits even if neither came.
#[test]
fn a_window_copies_what_another_turned_on() {
    let s = shack("copy-other");
    let d = Dir::new("copy-other-log");
    std::fs::write(d.log(), adif(5)).unwrap();
    let engine = Arc::new(Mutex::new(engine_on_store(&d)));
    let (quits, shows, ticks) = (window(), window(), window());
    for w in [quits, shows, ticks] {
        w.log_open(&s.places, &engine);
        assert!(!w.running().on, "off: no thread");
    }
    // The other window: it has the choice and the first copy to its name, and is gone.
    let s = s.on();
    assert_eq!(copy_now(&s.places, &engine), COPIED);
    let state = std::fs::read(s.places.data.join(STATE_NAME)).unwrap();
    quits.at_exit(&s.places, &engine, AT_EXIT);
    assert_eq!(
        std::fs::read(s.places.data.join(STATE_NAME)).unwrap(),
        state,
        "a quit with nothing owed does nothing"
    );
    log_one(&engine, "W1NEW");
    quits.at_exit(&s.places, &engine, AT_EXIT);
    assert_eq!(held(&s.path()), 6, "copied at the quit");

    log_one(&engine, "W2NEW");
    assert!(shows.view(&s.places, &engine).expect("read").on);
    assert!(shows.running().on, "On on the screen, and a look-out runs");
    until("the look-out copies", || held(&s.path()) == 7);
    ticks.look_out(&s.places, &engine);
    assert!(ticks.running().on);
    // Off ends them.
    set_on(&s.places, false).unwrap();
    until("the threads end", || {
        !shows.running().on && !ticks.running().on
    });
}

/// ★ A window that keeps no log, as one that drives another station: nothing it is asked starts a
/// look-out, and its quit copies nothing.
#[test]
fn a_window_without_a_log_never_looks_or_copies() {
    let s = shack("copy-nolog").on();
    let d = Dir::new("copy-nolog-log");
    let engine = Arc::new(Mutex::new(engine_on_store(&d)));
    let w = window();
    w.look_out(&s.places, &engine);
    assert!(w.view(&s.places, &engine).expect("read").on);
    assert!(!w.running().on);
    w.at_exit(&s.places, &engine, AT_EXIT);
    assert!(s.names().is_empty(), "{:?}", s.names());
}

/// ★ The choice could not be read when Nexus started, nor at the next look: the look-out is there
/// when it can be.
#[test]
fn a_choice_unreadable_at_the_launch_does_not_end_the_copies() {
    let s = shack("copy-launch").on();
    let d = Dir::new("copy-launch-log");
    std::fs::write(d.log(), adif(5)).unwrap();
    let engine = Arc::new(Mutex::new(engine_on_store(&d)));
    let choice = s.places.data.join(CONFIG_NAME);
    let away = s.places.data.join("away");
    std::fs::rename(&choice, &away).unwrap();
    std::fs::create_dir(&choice).unwrap();
    let w = window();
    w.log_open(&s.places, &engine);
    assert!(w.running().on);
    std::thread::sleep(Duration::from_millis(500));
    std::fs::remove_dir(&choice).unwrap();
    std::fs::rename(&away, &choice).unwrap();
    until("the copy is made", || s.view().last.is_some());
    assert_eq!(held(&s.path()), 5);
    set_on(&s.places, false).unwrap();
    until("the thread ends", || !w.running().on);
}

// ── what the logbook refused ──────────────────────────────────────────────────────────────────

/// ★ A contact the logbook refused is in no copy, and the screen has the count the Logbook's own
/// Export gives.
#[test]
fn a_contact_the_logbook_refused_is_counted() {
    use tempo_core::logbook::{sqlite, writer::Change};
    let s = shack("copy-refused").on();
    let d = Dir::new("copy-refused-log");
    std::fs::write(d.log(), adif(5)).unwrap();
    let engine = Arc::new(Mutex::new(engine_on_store(&d)));
    let w = window();
    assert_eq!(w.copy_now(&s.places, &engine).unwrap().held, 0);
    // A contact with no id, which the store refuses for good.
    let mut orphan = crate::logstore::tests::qso("K5ORPHAN", 1_788_000_100);
    orphan.id = None;
    let ticket = {
        let mut e = engine_lock(&engine);
        let rev = e.log_store_writer().submitted_rev() + 1;
        let refused = Change {
            rev,
            upsert: vec![sqlite::RowWrite::new(Arc::new(orphan))],
            ..Change::default()
        };
        e.station_mut().store.submit(refused).expect("a ticket")
    };
    until("the store answers", || ticket.is_resolved());
    let shown = w.copy_now(&s.places, &engine).expect("copied");
    assert_eq!(shown.held, 1);
    assert_eq!(shown.last.unwrap().contacts, 5);
    let source = crate::logexport::Source::of(&engine_lock(&engine));
    let export =
        crate::logexport::export_logbook(&source, "adif", None, None, None, false).unwrap();
    assert_eq!(export.held, shown.held, "as the Export counts them");
    assert!(!std::fs::read_to_string(s.path())
        .unwrap()
        .contains("K5ORPHAN"));
}

// ── the log goes on ───────────────────────────────────────────────────────────────────────────

/// ★ A copy hung in its folder, as on a share that died, holds nothing else up: a contact is logged
/// and saved, and Settings answer. The log's own files are only ever read:
/// `log.adi` is the same bytes and the database has the same changes after a copy as before it.
#[cfg(unix)]
#[test]
fn a_hung_folder_holds_up_no_logging() {
    let s = shack("copy-hung").on();
    let d = Dir::new("copy-hung-log");
    std::fs::write(d.log(), adif(5)).unwrap();
    let engine = Arc::new(Mutex::new(engine_on_store(&d)));
    let before = log_at_rest(&d, &engine);
    assert_eq!(copy_now(&s.places, &engine), COPIED);
    assert_eq!(log_at_rest(&d, &engine), before);
    let pipe = hang(&s.out);
    let (p, e) = (s.places.clone(), Arc::clone(&engine));
    let hung = std::thread::spawn(move || copy_now(&p, &e));
    std::thread::sleep(Duration::from_millis(500));
    assert!(!hung.is_finished(), "premise: the copy hangs");

    let quick = Duration::from_secs(5);
    let start = Instant::now();
    log_one(&engine, "W1NEW");
    assert!(start.elapsed() < quick, "logged in {:?}", start.elapsed());
    assert_eq!(engine.stored_records().len(), 6);
    let start = Instant::now();
    assert!(window().view(&s.places, &engine).unwrap().on);
    assert!(start.elapsed() < quick, "shown in {:?}", start.elapsed());

    let _reader = std::fs::File::open(&pipe).unwrap();
    hung.join().unwrap();
}

/// ★ The quit's own copy hangs in such a folder: the quit takes its cap, and the copy stays owed.
#[cfg(unix)]
#[test]
fn a_quit_does_not_wait_for_a_hung_folder() {
    let s = shack("copy-hungquit").on();
    let d = Dir::new("copy-hungquit-log");
    std::fs::write(d.log(), adif(5)).unwrap();
    let engine = Arc::new(Mutex::new(engine_on_store(&d)));
    assert_eq!(copy_now(&s.places, &engine), COPIED);
    assert!(mark_due(&s.places.data));
    let pipe = hang(&s.out);
    let start = Instant::now();
    at_exit(&s.places, &engine, None, Duration::from_millis(300));
    let took = start.elapsed();
    assert!(took >= Duration::from_millis(300), "premise: it hangs");
    assert!(took < Duration::from_secs(5), "quit in {took:?}");
    assert!(read_state(&s.places.data).due);
    // Let the copy left behind go, and end, before its folder is taken away.
    let _reader = std::fs::File::open(&pipe).unwrap();
    until("it ends", || {
        lock(&s.places.data, Duration::ZERO).unwrap().is_some()
    });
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
