//! The ways into a start whose log is gone, each through what the launch itself asks.

use super::*;
use tempo_app::engine::Engine;
use tempo_core::logbook::migrate::database_path;
use tempo_core::logbook::LogOp;

fn base() -> PathBuf {
    config_dir_for(None)
}

/// A folder of this test's own, beside the standard one.
fn folder(name: &str) -> PathBuf {
    config_base().join("elsewhere").join(name)
}

fn adif(call: &str, time: &str) -> String {
    format!(
        "<CALL:{}>{call}<QSO_DATE:8>20260101<TIME_ON:6>{time}<BAND:3>20m<MODE:2>CW<EOR>\n",
        call.len()
    )
}

/// Open the log in `folder` as a launch does.
fn open(folder: &Path) -> Arc<Mutex<Engine>> {
    let log = folder.join(LOG_FILE_NAME);
    let mut e = Engine::new("K2DEF", "FN31", 0);
    let opened = crate::open_logbook_store(&log, None, &mut |_| {});
    crate::adopt_logbook(&mut e, &log, opened).expect("a log");
    Arc::new(Mutex::new(e))
}

fn log_contact(e: &Mutex<Engine>, call: &str, time: &str) {
    let (made, d) = tempo_app::logwrite::import_adif(e, &adif(call, time));
    assert_eq!(made.expect("logged").0, 1, "control: {call} is added");
    d.wait(std::time::Duration::from_secs(30)).expect("on disk");
}

fn calls(folder: &Path) -> Vec<String> {
    let db = database_path(&folder.join(LOG_FILE_NAME));
    let mut c: Vec<String> = LogDb::open_reader(&db)
        .and_then(|db| db.load_all())
        .expect("readable")
        .into_iter()
        .map(|r| r.call)
        .collect();
    c.sort();
    c
}

fn saved(e: &Mutex<Engine>) {
    let store = crate::engine_lock(e).log_store_writer();
    store
        .flush(std::time::Duration::from_secs(30))
        .expect("saved");
}

fn why() -> Option<Why> {
    ask().map(|q| q.why)
}

/// A station whose log, one contact in it, is in `at`, chosen in Settings.
fn station_in(at: &Path) {
    std::fs::create_dir_all(at).unwrap();
    std::fs::write(at.join(LOG_FILE_NAME), adif("W1AW", "010101")).unwrap();
    crate::apply_data_folder(
        &base(),
        &config_base().join("tempo"),
        at,
        false,
        None,
        None,
        None,
    )
    .expect("chosen");
}

/// ⛔ A first install is never asked: not on its first start, nor on the next when the first was
/// cut off before a log was made, in the standard folder or in one the variable names.
#[test]
fn a_first_install_is_never_asked() {
    assert_eq!(why(), None);
    std::fs::create_dir_all(base()).unwrap();
    std::fs::write(base().join("settings.json"), "{}").unwrap();
    assert_eq!(why(), None, "settings saved, no log yet");

    let named = Home::Variable(folder("named"));
    assert_eq!(judge(&named, &Memory::default(), false), None);
    let mut memory = Memory::default();
    memory.start_in(&folder("named"));
    assert_eq!(judge(&named, &memory, true), None, "cut off, then again");
}

/// ⛔ The folder chosen in Settings is gone: it is named, and nothing is made.
#[test]
fn a_chosen_folder_that_is_gone_is_asked_about_and_not_made_again() {
    let at = folder("drive");
    station_in(&at);
    assert_eq!(why(), None, "control: with the log there it opens");
    std::fs::rename(&at, folder("renamed")).unwrap();
    let asked = ask().expect("asked");
    assert_eq!(asked.why, Why::Missing);
    let named = PathBuf::from(asked.folder.expect("named"));
    assert_eq!(named.file_name(), at.file_name());
    assert!(!at.exists(), "looking made nothing");
    // The drive is back: Try again finds the log.
    std::fs::rename(folder("renamed"), &at).unwrap();
    assert_eq!(why(), None);
}

/// ⛔ The folder is there, the log is not: an unmounted drive's empty mount point. And the empty
/// log an older Nexus made on such a mount point is not taken for the station's.
#[test]
fn an_empty_folder_or_an_empty_log_in_its_place_is_asked_about() {
    let at = folder("mount");
    station_in(&at);
    let real = at.canonicalize().unwrap();
    note_opened_in(&base(), &real);
    std::fs::rename(&at, folder("aside")).unwrap();
    std::fs::create_dir_all(&at).unwrap();
    assert_eq!(why(), Some(Why::NoLog));
    saved(&open(&at));
    assert!(database_path(&at.join(LOG_FILE_NAME)).is_file(), "control");
    assert_eq!(why(), Some(Why::Emptied));
}

/// The standard folder's own log gone, after one was opened there; and the folder a variable
/// names, on a computer that has run Nexus before.
#[test]
fn a_log_gone_from_the_standard_folder_or_the_variables_is_asked_about() {
    let standard = config_base().join("tempo");
    std::fs::create_dir_all(&standard).unwrap();
    std::fs::write(standard.join(LOG_FILE_NAME), adif("W1AW", "010101")).unwrap();
    note_opened_in(&base(), &standard);
    assert_eq!(why(), None, "control");
    std::fs::remove_file(standard.join(LOG_FILE_NAME)).unwrap();
    assert_eq!(why(), Some(Why::NoLog));

    let named = Home::Variable(folder("nas"));
    assert_eq!(judge(&named, &Memory::default(), true), Some(Why::Missing));
}

/// ⛔ C: a choice that can no longer be read is asked about, never taken for no choice.
#[test]
fn a_damaged_choice_is_asked_about() {
    station_in(&folder("drive"));
    for damaged in ["", "{\"path\": \"/mnt/x", "{\"path\": \"  \"}", "[]"] {
        std::fs::write(base().join("data-dir.json"), damaged).unwrap();
        let asked = ask().expect("asked");
        assert_eq!((asked.why, asked.folder), (Why::Lost, None), "{damaged:?}");
    }
}

/// ⛔ What was remembered and can no longer be read is not nothing: a log gone from the standard
/// folder is asked about, until one is opened there. The damaged file is kept, whole, and nothing is
/// written over it before that.
#[test]
fn a_damaged_memory_is_not_an_empty_one() {
    let standard = config_base().join("tempo");
    let log = standard.join(LOG_FILE_NAME);
    let file = base().join(MEMORY_FILE);
    std::fs::create_dir_all(&standard).unwrap();
    std::fs::write(&log, adif("W1AW", "010101")).unwrap();
    note_opened_in(&base(), &standard);
    let whole = std::fs::read(&file).unwrap();
    let cut = whole[..whole.len() / 2].to_vec();
    for damaged in [cut, Vec::new(), vec![0; 200], b"{\"opened\": 3}".to_vec()] {
        std::fs::write(&log, adif("W1AW", "010101")).unwrap();
        std::fs::write(&file, &damaged).unwrap();
        assert_eq!(why(), None, "control: the log is there");
        std::fs::remove_file(&log).unwrap();
        assert_eq!(why(), Some(Why::NoLog), "{damaged:?}");
        assert_eq!(std::fs::read(&file).unwrap(), damaged, "only looked at");

        // Another folder is noted: the file is made anew, and what was lost is not forgotten.
        let other = folder("other");
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(other.join(LOG_FILE_NAME), adif("K1ABC", "020202")).unwrap();
        note_opened_in(&base(), &other);
        assert!(Memory::read(&base()).opened_in(&other).is_some());
        assert_eq!(why(), Some(Why::NoLog), "{damaged:?}");
        let kept = std::fs::read_dir(base()).unwrap().flatten().any(|f| {
            f.file_name().to_string_lossy().contains(".unreadable-")
                && std::fs::read(f.path()).unwrap() == damaged
        });
        assert!(kept, "kept aside: {damaged:?}");

        // A new log on purpose is not asked about again.
        assert_eq!(start_new(&base(), &home_now(&base())), Ok(Chose::Taken));
        assert_eq!(why(), None, "{damaged:?}");
    }
}

/// A file that is there and does not open is neither moved nor written over: the next look may read
/// it.
#[test]
fn a_memory_that_does_not_open_is_left_where_it_is() {
    std::fs::create_dir_all(base().join(MEMORY_FILE)).unwrap();
    assert!(!Memory::change(&base(), |m| m.start_in(&folder("new"))));
    assert!(base().join(MEMORY_FILE).is_dir());
    assert_eq!(why(), Some(Why::NoLog));
}

/// A folder chosen in Settings before there is any contact anywhere is a new log on purpose.
#[test]
fn a_new_folder_chosen_with_no_log_anywhere_is_not_asked_about() {
    let at = folder("new");
    crate::apply_data_folder(
        &base(),
        &config_base().join("tempo"),
        &at,
        false,
        None,
        None,
        None,
    )
    .expect("chosen");
    assert_eq!(why(), None);
    saved(&open(&at));
    note_opened_in(&base(), &at.canonicalize().unwrap());
    assert_eq!(why(), None, "and its empty log opens again");
}

/// The answers: a folder with a log is taken; one without is asked about once more; a new log is
/// never started where there is one; and a new log on purpose is not asked about again.
#[test]
fn each_answer_does_what_it_says() {
    let gone = folder("gone");
    station_in(&gone);
    std::fs::rename(&gone, folder("other")).unwrap();
    let use_it = |f: &Path, new| choose(&base(), f, new, None, None);

    std::fs::create_dir_all(folder("bare")).unwrap();
    assert!(matches!(
        use_it(&folder("bare"), false),
        Ok(Chose::NoLog(_))
    ));
    assert!(use_it(&folder("nowhere"), false).is_err());
    assert!(!folder("nowhere").exists(), "nothing is made");
    assert!(matches!(
        use_it(&folder("other"), true),
        Ok(Chose::HasLog(_))
    ));
    assert_eq!(why(), Some(Why::Missing), "nothing has changed yet");

    assert_eq!(use_it(&folder("other"), false), Ok(Chose::Taken));
    assert_eq!(why(), None);
    assert_eq!(calls_after_open(&folder("other")), ["W1AW"]);

    assert_eq!(use_it(&folder("bare"), true), Ok(Chose::Taken));
    assert_eq!(why(), None, "a new log on purpose");
}

fn calls_after_open(at: &Path) -> Vec<String> {
    saved(&open(at));
    calls(at)
}

/// Start a new log: in the standard folder, unless that has a log of its own.
#[test]
fn a_new_log_never_opens_an_old_one() {
    let gone = folder("gone");
    station_in(&gone);
    std::fs::remove_dir_all(&gone).unwrap();
    let standard = config_base().join("tempo");
    let old = standard.join(LOG_FILE_NAME);
    std::fs::write(&old, adif("K1OLD", "020202")).unwrap();
    let asked = ask().expect("asked");
    assert_eq!(asked.new_log_in, None, "the operator picks where");
    assert!(asked.log_in_standard.is_some());
    assert!(matches!(
        start_new(&base(), &home_now(&base())),
        Ok(Chose::HasLog(_))
    ));
    std::fs::remove_file(&old).unwrap();
    assert!(ask().expect("asked").new_log_in.is_some());
    assert_eq!(start_new(&base(), &home_now(&base())), Ok(Chose::Taken));
    assert_eq!(why(), None);
}

/// ⛔ B: contacts logged in the old folder after "Copy my log and data there", before the restart
/// and by a window left open after it, are in the new log: once each, whole, and one deleted
/// there since stays deleted.
#[test]
fn contacts_logged_after_the_copy_are_carried_over_once() {
    let (old, new) = (folder("old"), folder("new"));
    std::fs::create_dir_all(&old).unwrap();
    std::fs::write(old.join(LOG_FILE_NAME), adif("W1AW", "010101")).unwrap();
    let before = open(&old);
    let live = crate::engine_lock(&before).log_store_writer();
    crate::apply_data_folder(&base(), &old, &new, true, None, None, Some(&*live)).expect("copied");
    log_contact(&before, "K2AFTER", "020202");

    let now = open(&new);
    let carry = || carry_over(&now, &base(), &new, 1_800_000_000).expect("carried");
    assert_eq!(carry(), 1);
    assert_eq!(carry(), 0, "once");
    assert_eq!(calls(&new), ["K2AFTER", "W1AW"]);

    // A radio window still open on the old folder.
    log_contact(&before, "K3LATER", "030303");
    assert_eq!(carry(), 1);
    assert_eq!(calls(&new), ["K2AFTER", "K3LATER", "W1AW"]);
    assert_eq!(calls(&old), ["K2AFTER", "K3LATER", "W1AW"], "only read");

    // Look at everything again, as a start whose note was lost would.
    Memory::change(&base(), |m| m.carries[0].after = Some(0));
    assert_eq!(carry(), 0, "none twice");
    let id = {
        let db = LogDb::open_reader(&database_path(&new.join(LOG_FILE_NAME))).unwrap();
        let rows = db.load_all().unwrap();
        rows.iter()
            .find(|r| r.call == "K3LATER")
            .unwrap()
            .id
            .unwrap()
    };
    let (_, d) = tempo_app::logwrite::change_row(
        &now,
        id,
        "delete_qso",
        |_, row| {
            let gone = [tempo_core::logbook::LogOp::Delete(id)];
            Ok(tempo_app::station::ops_on(row, &gone))
        },
        |_, _| (),
    );
    d.wait(std::time::Duration::from_secs(30)).expect("on disk");
    assert_eq!(calls(&new), ["K2AFTER", "W1AW"], "control: deleted");
    Memory::change(&base(), |m| m.carries[0].after = Some(0));
    assert_eq!(carry(), 0, "a contact deleted in the new log stays deleted");
    assert_eq!(calls(&new), ["K2AFTER", "W1AW"]);
}

/// The same when the old folder keeps its log in `log.adi` alone, as one on a network drive does.
#[test]
fn contacts_added_to_an_old_log_adi_are_carried_over_once() {
    let (old, new) = (folder("nas"), folder("disk"));
    std::fs::create_dir_all(&old).unwrap();
    let mut first = tempo_core::logbook::parse_adif(&adif("W1AW", "010101")).remove(0);
    first.id = Some("0000da51:0000000000000abc:1".parse().expect("an id"));
    let mut later = first.clone();
    later.call = "K2AFTER".into();
    later.id = Some("0000da51:0000000000000abc:2".parse().expect("an id"));
    let text = |r| tempo_core::logbook::adif_record_own_log(r);
    std::fs::write(old.join(LOG_FILE_NAME), text(&first)).unwrap();
    crate::apply_data_folder(&base(), &old, &new, true, None, None, None).expect("copied");
    std::fs::write(
        old.join(LOG_FILE_NAME),
        format!("{}{}", text(&first), text(&later)),
    )
    .unwrap();
    let now = open(&new);
    let carry = || carry_over(&now, &base(), &new, 1_800_000_000).expect("carried");
    assert_eq!((carry(), carry()), (1, 0));
    assert_eq!(calls(&new), ["K2AFTER", "W1AW"]);
}

/// ⛔ E: a saved file never replaces an earlier one, and its button shows the newest.
#[test]
fn a_saved_file_never_replaces_an_earlier_one() {
    let dir = folder("downloads");
    std::fs::create_dir_all(&dir).unwrap();
    let name = "nexus-log-from-2026-01-01.adi";
    for body in ["first", "second", "third"] {
        crate::save_beside(&dir, name, body.as_bytes()).expect("saved");
    }
    let read = |n: &str| std::fs::read_to_string(dir.join(n)).unwrap();
    assert_eq!(read(name), "first");
    assert_eq!(read("nexus-log-from-2026-01-01 (2).adi"), "second");
    assert_eq!(read("nexus-log-from-2026-01-01 (3).adi"), "third");
    assert_eq!(
        crate::file_in_dir(&dir, name).unwrap(),
        Some(dir.join("nexus-log-from-2026-01-01 (3).adi"))
    );
}

/// ⛔ D: a session whose folder cannot be made says that its contacts are not kept; one whose
/// log.adi can be kept says it is.
#[test]
fn a_session_that_can_keep_no_log_says_so() {
    let not_kept = |log: &Path| {
        let mut e = Engine::new("K2DEF", "FN31", 0);
        let refused = tempo_app::logstore::OpenError::NetworkFolder("a share".into());
        crate::adopt_logbook(&mut e, log, Err(refused)).expect("a session");
        e.snapshot().log_store_problem.expect("said").not_kept
    };
    let there = folder("there");
    std::fs::create_dir_all(&there).unwrap();
    assert!(!not_kept(&there.join(LOG_FILE_NAME)));
    assert_eq!(std::fs::read_dir(&there).unwrap().count(), 0, "no trace");
    std::fs::write(folder("a-file"), "").unwrap();
    assert!(not_kept(&folder("a-file").join("in").join(LOG_FILE_NAME)));
}

/// ⛔ The launch asks before it opens or makes anything: before the settings, any log, the Engine
/// and every thread that waits on them.
#[test]
fn the_launch_asks_before_it_opens_anything() {
    let lib = include_str!("../lib.rs");
    let run = &lib[lib.find("\npub fn run() {").expect("run")..];
    let at = |s: &str| run.find(s).unwrap_or_else(|| panic!("{s}"));
    let asks = at("log_folder::ask()");
    assert!(at("client_mode::run(station, typed)") < asks);
    assert!(at("one_copy::ask_forward(") < asks);
    for later in [
        "Settings::load(&settings_path())",
        "move_upload_start_beside_the_log(",
        "cty_load_from_disk()",
        "Engine::",
    ] {
        assert!(asks < at(later), "{later}");
    }
    let commands = include_str!("../log_folder.rs");
    let engine_free = &commands[commands.find("pub(crate) fn run(").unwrap()
        ..commands.find("// --- Once a log is open").unwrap()];
    assert!(
        !engine_free.contains("Engine"),
        "no Engine behind the question"
    );
}

/// A rigctld a crash left running keeps the radio's port, and may hold its PTT, for as long as the
/// question is open: it is stopped before the question is shown, by the very sweep a start makes.
#[test]
fn left_over_daemons_are_stopped_before_the_question() {
    let lib = include_str!("../lib.rs");
    let run = &lib[lib.find("\npub fn run() {").expect("run")..];
    let sweep =
        "tempo_audio::rigctld_proc::init_orphan_ledger(config_dir_for(None).join(\"daemon-pids\"))";
    let asked = run.find("log_folder::ask()").expect("asks");
    let shown = run.find("log_folder::run(question)").expect("shown");
    let sweeps: Vec<usize> = run.match_indices(sweep).map(|(at, _)| at).collect();
    assert_eq!(sweeps.len(), 2, "a start's own, and the question's");
    assert!(asked < sweeps[0] && sweeps[0] < shown && shown < sweeps[1]);
}

// --- A copy onto a folder that has a log --------------------------------------------------------

/// Every file under `folder`, with its bytes.
fn everything(folder: &Path) -> std::collections::BTreeMap<PathBuf, Vec<u8>> {
    let mut found = std::collections::BTreeMap::new();
    for entry in std::fs::read_dir(folder).unwrap().flatten() {
        if entry.path().is_dir() {
            found.extend(everything(&entry.path()));
        } else {
            found.insert(entry.path(), std::fs::read(entry.path()).unwrap());
        }
    }
    found
}

/// The station's log in `one`, open, with W1AW in it; and "Copy my log and data there" onto `to`.
fn copy_onto(to: &Path) -> Result<usize, String> {
    let from = folder("one");
    std::fs::create_dir_all(&from).unwrap();
    std::fs::write(from.join(LOG_FILE_NAME), adif("W1AW", "010101")).unwrap();
    let e = open(&from);
    let live = crate::engine_lock(&e).log_store_writer();
    crate::apply_data_folder(&base(), &from, to, true, None, None, Some(&*live)).map(|r| r.files)
}

/// ⛔ "Copy my log and data there" onto a folder that has a log with contacts copies nothing and
/// changes nothing: a database, `log.adi` alone, one that cannot be read, one another Nexus has
/// open, and an emptied log whose deleted contacts can still be put back.
#[test]
fn a_copy_never_replaces_a_log_that_is_there() {
    let to = folder("two");
    let with = |what: &str| -> Option<Arc<Mutex<Engine>>> {
        let _ = std::fs::remove_dir_all(&to);
        std::fs::create_dir_all(&to).unwrap();
        let log = to.join(LOG_FILE_NAME);
        match what {
            "log.adi alone" => std::fs::write(&log, adif("K9KEEP", "010101")).unwrap(),
            "a database it cannot read" => {
                std::fs::write(database_path(&log), b"SQLite format 3\0 and then not").unwrap()
            }
            "a log.adi it cannot read" => std::fs::write(&log, [0u8, 159, 146, 150]).unwrap(),
            _ => {
                let e = open(&to);
                log_contact(&e, "K9KEEP", "010101");
                if what == "emptied" {
                    delete(&e, &to, "K9KEEP");
                }
                crate::flush_logbook(&e, std::time::Duration::from_secs(10));
                return (what == "open in another Nexus").then_some(e);
            }
        }
        None
    };
    for what in [
        "a database",
        "log.adi alone",
        "a database it cannot read",
        "a log.adi it cannot read",
        "open in another Nexus",
        "emptied",
    ] {
        let theirs = with(what);
        let before = everything(&to);
        assert!(!before.is_empty(), "control: {what}");
        let said = copy_onto(&to).expect_err(what);
        assert!(said.starts_with("Nothing was copied."), "{what}: {said}");
        assert!(everything(&to) == before, "{what}: something was written");
        assert!(
            matches!(crate::data_dir_pointer_in(&base()), Pointer::None),
            "{what}: the choice is unchanged"
        );
        drop(theirs);
    }
}

/// An empty log is copied over: it holds nothing to lose, not even a deleted contact.
#[test]
fn a_copy_goes_into_a_folder_whose_log_is_empty() {
    let to = folder("two");
    std::fs::create_dir_all(&to).unwrap();
    let e = open(&to);
    crate::flush_logbook(&e, std::time::Duration::from_secs(10));
    drop(e);
    assert!(database_path(&to.join(LOG_FILE_NAME)).is_file(), "control");
    copy_onto(&to).expect("copied");
    assert_eq!(calls(&to), ["W1AW"]);
}

/// A copy that fails part way leaves no log behind it: the folder can be copied to again, and
/// "Use this folder" never opens half a log.
#[test]
fn a_copy_that_fails_leaves_no_log_there() {
    let to = folder("two");
    // A file after the log cannot take its place.
    let from = folder("one");
    std::fs::create_dir_all(&from).unwrap();
    std::fs::write(from.join("tles.json"), "{}").unwrap();
    std::fs::create_dir_all(to.join("tles.json")).unwrap();
    let e = copy_onto(&to).expect_err("cannot be copied");
    assert!(e.contains("tles.json"), "control: it got that far: {e}");
    assert!(!to.join(LOG_FILE_NAME).exists(), "no log.adi is left");
}

/// "Use this folder" for one whose log is empty, while this station's holds contacts, is refused
/// as one with no log is: it would open an empty log.
#[test]
fn a_folder_with_an_empty_log_is_not_used_in_place_of_one_with_contacts() {
    let (from, to) = (folder("one"), folder("two"));
    for f in [&from, &to] {
        std::fs::create_dir_all(f).unwrap();
    }
    std::fs::write(from.join(LOG_FILE_NAME), adif("W1AW", "010101")).unwrap();
    std::fs::write(to.join(LOG_FILE_NAME), tempo_core::logbook::adif_header()).unwrap();
    let use_it = || crate::apply_data_folder(&base(), &from, &to, false, None, None, None);
    let said = use_it().expect_err("refused");
    assert!(said.contains("empty logbook"), "{said}");
    std::fs::write(to.join(LOG_FILE_NAME), adif("K9KEEP", "010101")).unwrap();
    use_it().expect("control: one with contacts is used");
}

/// Delete `call` from the log in `folder`, as the Logbook does.
fn delete(e: &Mutex<Engine>, folder: &Path, call: &str) {
    let rows = LogDb::open_reader(&database_path(&folder.join(LOG_FILE_NAME)))
        .and_then(|db| db.load_all())
        .unwrap();
    let id = rows.iter().find(|r| r.call == call).unwrap().id.unwrap();
    let (_, d) = tempo_app::logwrite::change_row(
        e,
        id,
        "delete_qso",
        |_, row| {
            let gone = [tempo_core::logbook::LogOp::Delete(id)];
            Ok(tempo_app::station::ops_on(row, &gone))
        },
        |_, _| (),
    );
    d.wait(std::time::Duration::from_secs(30)).expect("on disk");
}

// --- Whose log it is ----------------------------------------------------------------------------

/// ⛔ A log with contacts of its own in the place of the station's is asked about, not opened: the
/// one an older Nexus made on an unmounted drive's folder, once contacts were logged in it.
#[test]
fn another_log_in_the_place_of_the_stations_is_asked_about() {
    let at = folder("mount");
    station_in(&at);
    let e = open(&at);
    log_contact(&e, "K2SECOND", "020202");
    saved(&e);
    drop(e);
    note_opened_in(&base(), &at.canonicalize().unwrap());
    assert_eq!(why(), None, "control");
    std::fs::rename(&at, folder("aside")).unwrap();
    std::fs::create_dir_all(&at).unwrap();
    std::fs::write(at.join(LOG_FILE_NAME), adif("K9OTHER", "030303")).unwrap();
    assert!(why().is_some(), "log.adi alone");
    saved(&open(&at));
    assert!(why().is_some(), "and once it is a database");
    std::fs::rename(&at, folder("other")).unwrap();
    std::fs::rename(folder("aside"), &at).unwrap();
    assert_eq!(why(), None, "the station's own is back");
}

/// Every contact deleted on purpose, then the power fails: it is still the station's log, and it
/// opens without a question.
#[test]
fn a_log_emptied_on_purpose_is_not_asked_about() {
    let at = config_base().join("tempo");
    std::fs::create_dir_all(&at).unwrap();
    let e = open(&at);
    log_contact(&e, "W1AW", "010101");
    note_opened_in(&base(), &at);
    delete(&e, &at, "W1AW");
    saved(&e);
    assert!(calls(&at).is_empty(), "control");
    assert_eq!(why(), None);
}

/// Two copies in a row, a window still open on the first folder: what it logs is in the log in use.
#[test]
fn contacts_from_a_window_left_two_copies_behind_are_carried_over() {
    let (a, b, c) = (folder("a"), folder("b"), folder("c"));
    std::fs::create_dir_all(&a).unwrap();
    std::fs::write(a.join(LOG_FILE_NAME), adif("W1AW", "010101")).unwrap();
    let copy = |e: &Mutex<Engine>, from: &Path, to: &Path| {
        let live = crate::engine_lock(e).log_store_writer();
        crate::apply_data_folder(&base(), from, to, true, None, None, Some(&*live))
            .expect("copied");
    };
    let left = open(&a);
    copy(&left, &a, &b);
    let main = open(&b);
    copy(&main, &b, &c);
    log_contact(&left, "K2FIRST", "020202");
    log_contact(&main, "K3SECOND", "030303");
    let now = open(&c);
    let carry = || carry_over(&now, &base(), &c, 1_800_000_000).expect("carried");
    assert_eq!((carry(), carry()), (2, 0));
    assert_eq!(calls(&c), ["K2FIRST", "K3SECOND", "W1AW"]);
}

/// "Show in folder" shows the one saved last, also when an earlier one was deleted since.
#[test]
fn a_saved_file_is_found_past_one_that_was_deleted() {
    let dir = folder("downloads");
    std::fs::create_dir_all(&dir).unwrap();
    for body in ["first", "second", "third"] {
        crate::save_beside(&dir, "log.adi", body.as_bytes()).expect("saved");
    }
    let third = Some(dir.join("log (3).adi"));
    std::fs::remove_file(dir.join("log (2).adi")).unwrap();
    assert_eq!(crate::file_in_dir(&dir, "log.adi").unwrap(), third);
    std::fs::remove_file(dir.join("log.adi")).unwrap();
    assert_eq!(crate::file_in_dir(&dir, "log.adi").unwrap(), third);
}

/// The refusal the screen words: how many contacts there are, and why else not.
#[test]
fn what_a_copy_would_replace_is_named() {
    let at = folder("two");
    assert_eq!(log_there(&at), None, "no folder");
    std::fs::create_dir_all(&at).unwrap();
    assert_eq!(log_there(&at), None, "nothing in it");
    let log = at.join(LOG_FILE_NAME);
    let two = [adif("K9KEEP", "010101"), adif("K8KEEP", "020202")].concat();
    std::fs::write(&log, &two).unwrap();
    assert_eq!(log_there(&at), Some(LogThere::Contacts(2)));
    std::fs::write(&log, tempo_core::logbook::adif_header()).unwrap();
    assert_eq!(log_there(&at), None, "a header and no contact");
    std::fs::write(log.with_extension("adi.bak"), &two).unwrap();
    assert_eq!(log_there(&at), Some(LogThere::Remains), "a safety copy");
    std::fs::write(&log, "not a log").unwrap();
    assert_eq!(log_there(&at), Some(LogThere::Unreadable));
    let bare = folder("bare");
    std::fs::create_dir_all(&bare).unwrap();
    let running = open(&bare);
    saved(&running);
    assert_eq!(log_there(&bare), Some(LogThere::InUse), "open, and empty");
    crate::flush_logbook(&running, std::time::Duration::from_secs(10));
    drop(running);
    assert_eq!(log_there(&bare), None, "closed, and empty");
}

/// "Open this log": the one there is the station's from then on, and is not asked about again.
#[test]
fn another_log_is_opened_when_the_operator_says_so() {
    let at = folder("mount");
    station_in(&at);
    std::fs::write(at.join(LOG_FILE_NAME), adif("K9OTHER", "030303")).unwrap();
    let asked = ask().expect("asked");
    assert_eq!(asked.why, Why::Another);
    take_the_one_there(&base(), &home_now(&base())).expect("taken");
    assert_eq!(why(), None);
    std::fs::remove_file(at.join(LOG_FILE_NAME)).unwrap();
    assert!(
        take_the_one_there(&base(), &home_now(&base())).is_err(),
        "never an empty one"
    );
}

/// "Choose another folder" for one whose log is empty says there is no log, and opens none.
#[test]
fn an_empty_log_is_not_chosen_for_the_stations() {
    let gone = folder("gone");
    station_in(&gone);
    std::fs::remove_dir_all(&gone).unwrap();
    let bare = folder("bare");
    std::fs::create_dir_all(&bare).unwrap();
    saved(&open(&bare));
    let chose = choose(&base(), &bare, false, None, None);
    assert!(matches!(chose, Ok(Chose::NoLog(_))), "{chose:?}");
    assert_eq!(why(), Some(Why::Missing), "nothing has changed");
    assert_eq!(choose(&base(), &bare, true, None, None), Ok(Chose::Taken));
    assert_eq!(why(), None);
}

// --- Nobody there -------------------------------------------------------------------------------

/// The watch a question about the folder in use has.
fn watch() -> Watch {
    Watch::on(&home_now(&base()), &Memory::read(&base())).expect("a log it knows")
}

/// What the watch comes to once the files have been at rest long enough, and the looks it took.
fn comes_to(w: &mut Watch) -> (Look, u8) {
    for looks in 1..=STILL {
        match w.look(&base()) {
            Look::Wait => {}
            came => return (came, looks),
        }
    }
    (Look::Wait, STILL)
}

/// A station in `drive` with two contacts in a database, closed properly, its folder remembered.
fn station_that_ran() -> PathBuf {
    let at = folder("drive");
    station_in(&at);
    let e = open(&at);
    log_contact(&e, "K2SECOND", "020202");
    crate::flush_logbook(&e, std::time::Duration::from_secs(10));
    drop(e);
    let real = at.canonicalize().unwrap();
    note_opened_in(&base(), &real);
    real
}

/// ⛔ Nobody there: the station's own log back in its folder starts Nexus, once its files are at
/// rest. A folder that is away, one that came back and went again, an empty folder, an empty log,
/// another log, a part of its own and an older state of its own do not.
#[test]
fn only_the_stations_own_whole_log_starts_nexus_by_itself() {
    let at = station_that_ran();
    let db = database_path(&at.join(LOG_FILE_NAME));
    let (aside, whole) = (folder("aside"), std::fs::read(&db).unwrap());
    std::fs::rename(&at, &aside).unwrap();
    let mut w = watch();
    assert_eq!(comes_to(&mut w), (Look::Now(Some(Why::Missing)), STILL));
    assert_eq!(comes_to(&mut w).0, Look::Wait, "said once");

    // The drive comes and goes.
    for _ in 0..3 {
        std::fs::rename(&aside, &at).unwrap();
        assert_eq!(w.look(&base()), Look::Wait);
        assert_eq!(w.look(&base()), Look::Wait);
        std::fs::rename(&at, &aside).unwrap();
        assert_eq!(w.look(&base()), Look::Wait);
    }

    std::fs::create_dir_all(&at).unwrap();
    assert_eq!(comes_to(&mut w).0, Look::Now(Some(Why::NoLog)));
    std::fs::write(at.join(LOG_FILE_NAME), adif("K9OTHER", "030303")).unwrap();
    assert_eq!(comes_to(&mut w).0, Look::Now(Some(Why::Another)));
    std::fs::remove_file(at.join(LOG_FILE_NAME)).unwrap();
    saved(&open(&at));
    assert_eq!(comes_to(&mut w).0, Look::Now(Some(Why::Emptied)));
    std::fs::remove_dir_all(&at).unwrap();
    std::fs::create_dir_all(&at).unwrap();

    // Still being synced: the database arrives a part at a time.
    for part in 1..8 {
        std::fs::write(&db, &whole[..whole.len() * part / 8]).unwrap();
        let came = comes_to(&mut w).0;
        assert_eq!(came, Look::Now(Some(Why::NotWhole)), "{part}/8");
        // As long as the whole from the start, the rest still to come.
        let mut filled = whole.clone();
        filled[whole.len() * part / 8..].fill(0);
        std::fs::write(&db, &filled).unwrap();
        let came = comes_to(&mut w).0;
        assert_eq!(
            came,
            Look::Now(Some(Why::NotWhole)),
            "{part}/8, the rest empty"
        );
    }
    std::fs::write(&db, &whole).unwrap();
    assert_eq!(comes_to(&mut w), (Look::Back, STILL), "all of it");
}

/// An older state of the station's log, as a sync may bring first, does not start Nexus; and the
/// operator may still open it.
#[test]
fn an_older_state_of_the_log_does_not_start_nexus_by_itself() {
    let at = folder("drive");
    station_in(&at);
    let e = open(&at);
    crate::flush_logbook(&e, std::time::Duration::from_secs(10));
    drop(e);
    let older = std::fs::read(database_path(&at.join(LOG_FILE_NAME))).unwrap();
    let at = station_that_ran();
    let db = database_path(&at.join(LOG_FILE_NAME));
    std::fs::write(&db, older).unwrap();
    assert_eq!(calls(&at), ["W1AW"], "control: it opens, one contact short");
    assert_eq!(comes_to(&mut watch()).0, Look::Now(Some(Why::NotWhole)));
    assert_eq!(why(), Some(Why::NotWhole), "nor does a start open it");

    // Used on another computer from there: later changes, and still not all of the station's.
    let e = open(&at);
    for (call, time) in [
        ("K7AAA", "040404"),
        ("K7BBB", "050505"),
        ("K7CCC", "060606"),
    ] {
        log_contact(&e, call, time);
    }
    crate::flush_logbook(&e, std::time::Duration::from_secs(10));
    drop(e);
    assert_eq!(comes_to(&mut watch()).0, Look::Now(Some(Why::NotWhole)));
}

/// A state from before the last change has every contact, and is not the whole log either.
#[test]
fn a_state_from_before_the_last_change_does_not_start_nexus_by_itself() {
    let at = station_that_ran();
    let db = database_path(&at.join(LOG_FILE_NAME));
    let older = std::fs::read(&db).unwrap();
    let e = open(&at);
    delete(&e, &at, "K2SECOND");
    crate::flush_logbook(&e, std::time::Duration::from_secs(10));
    drop(e);
    note_opened_in(&base(), &at);
    let latest = std::fs::read(&db).unwrap();
    std::fs::write(&db, older).unwrap();
    assert_eq!(comes_to(&mut watch()).0, Look::Now(Some(Why::NotWhole)));
    std::fs::write(&db, latest).unwrap();
    assert_eq!(comes_to(&mut watch()).0, Look::Back, "control");
}

/// `log.adi` alone: cut short it does not start Nexus, whole it does.
#[test]
fn a_log_adi_starts_nexus_only_when_it_is_whole() {
    let at = folder("nas");
    station_in(&at);
    let file = at.join(LOG_FILE_NAME);
    let all: String = (1..=30)
        .map(|n| adif(&format!("K{}AA", n), "010101"))
        .collect();
    std::fs::write(&file, &all).unwrap();
    note_opened_in(&base(), &at.canonicalize().unwrap());
    let mut w = watch();
    std::fs::write(&file, &all[..all.len() - 40]).unwrap();
    assert_eq!(comes_to(&mut w).0, Look::Now(Some(Why::NotWhole)));
    std::fs::write(&file, &all).unwrap();
    assert_eq!(comes_to(&mut w).0, Look::Back);
}

/// A log deleted from since the last start is still whole: its history says where they went.
#[test]
fn a_log_with_contacts_deleted_since_is_still_whole() {
    let at = station_that_ran();
    let e = open(&at);
    delete(&e, &at, "K2SECOND");
    crate::flush_logbook(&e, std::time::Duration::from_secs(10));
    drop(e);
    assert_eq!(comes_to(&mut watch()).0, Look::Back);
}

/// Nothing is watched where Nexus could not tell the log from another: no folder, no memory of
/// it, or one it only ever knew empty. And another window's answer ends it.
#[test]
fn nothing_is_watched_that_could_not_be_told() {
    assert!(Watch::on(&Home::Lost, &Memory::default()).is_none());
    let at = folder("drive");
    let home = Home::Chosen(at.clone());
    assert!(Watch::on(&home, &Memory::default()).is_none());
    std::fs::create_dir_all(&at).unwrap();
    saved(&open(&at));
    note_opened_in(&base(), &at);
    assert!(Watch::on(&home, &Memory::read(&base())).is_none());
    std::fs::remove_dir_all(&at).unwrap();

    station_that_ran();
    let mut w = watch();
    crate::clear_data_dir_pointer_in(&base()).unwrap();
    assert_eq!(comes_to(&mut w).0, Look::Wait);
}

/// ⛔ Starting by itself is the same start as an answer's: one road, which sets nothing. So
/// transmit is off after it, as after any start. And it never answers with a folder or a new log.
#[test]
fn starting_by_itself_is_the_start_an_answer_makes() {
    let src = include_str!("../log_folder.rs");
    let watch = &src
        [src.find("fn keep_looking(").unwrap()..src.find("// --- The question's own app").unwrap()];
    assert_eq!(src.matches("request_restart()").count(), 1);
    assert_eq!(watch.matches("start_again(&app, answered)").count(), 1);
    for never in [
        "choose(",
        "start_new(",
        "take_the_one_there(",
        "write_data_dir_pointer",
    ] {
        assert!(!watch.contains(never), "{never}");
    }
    assert!(!Engine::new("K2DEF", "FN31", 0).snapshot().radio.tx_enabled);
}

/// A damaged settings file is left for the start that uses it, which keeps it aside and says so:
/// the question only looks.
#[test]
fn the_question_leaves_a_damaged_settings_file_alone() {
    std::fs::create_dir_all(base()).unwrap();
    let path = crate::settings_path();
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, "{\"mycall\": \"K2D").unwrap();
    let _ = tempo_app::settings::Settings::look(&path);
    assert!(path.is_file());
    assert!(tempo_app::settings::Settings::load(&path).setup_wizard_seen);
    assert!(
        !path.is_file(),
        "control: a start's own reading keeps it aside"
    );
    let asks = include_str!("../log_folder.rs");
    assert!(!asks.contains("Settings::load("));
}

// --- After a kill or a power cut ----------------------------------------------------------------

/// Nexus running on the log in a folder, as the launch opens it, up to its first note. Dropped, it
/// is cut off: whatever its noting thread had not done stays undone.
struct Session {
    e: Arc<Mutex<Engine>>,
    noted: Arc<Noted>,
    at: PathBuf,
}

impl Session {
    fn on(at: &Path) -> Session {
        let noted = Noted::start(&base().join(NOTED_DIR)).unwrap();
        Session::opened(open(at), noted, at, false)
    }

    /// The same where the log is kept in `log.adi` alone, as in a network folder.
    fn in_a_file(at: &Path) -> Session {
        let noted = Noted::start(&base().join(NOTED_DIR)).unwrap();
        let mut e = Engine::new("K2DEF", "FN31", 0);
        let refused = tempo_app::logstore::OpenError::NetworkFolder("a share".into());
        crate::adopt_logbook(&mut e, &at.join(LOG_FILE_NAME), Err(refused)).expect("a log");
        Session::opened(Arc::new(Mutex::new(e)), noted, at, true)
    }

    fn opened(e: Arc<Mutex<Engine>>, noted: Noted, at: &Path, in_file: bool) -> Session {
        let s = Session {
            e,
            noted: Arc::new(noted),
            at: at.into(),
        };
        {
            let e = crate::engine_lock(&s.e);
            e.tell_of_log_writes(Arc::clone(&s.noted));
            assert_eq!(e.log_file_writer().is_some(), in_file, "control");
            if let Some(file) = e.log_file_writer() {
                file.keep_waiting_in(base().join(WAITING_DIR));
            }
        }
        // The launch's own trim of the history is a write as any other, and the app notes the log
        // again after it: here it is over before the one note. Trims are made in their order.
        let writer = crate::engine_lock(&s.e).log_store_writer();
        let trimmed = writer.trim_history(0).recv();
        assert_eq!(trimmed, Ok(Ok(0)), "control: nothing to trim");
        s.note();
        s
    }

    fn log(&self, n: usize) {
        let call = format!("K{}Z{}{}", n % 10, letter(n), letter(n / 26));
        log_contact(&self.e, &call, &format!("03{:02}{:02}", n / 60, n % 60));
    }

    /// What the noting thread does a moment after a change.
    fn note(&self) {
        assert!(try_to_note(self));
    }
}

fn letter(n: usize) -> char {
    (b'A' + (n % 26) as u8) as char
}

/// Every file in `from`, as `to`: what a copy, a sync or a restore brings, or a power cut leaves.
fn put(from: &Path, to: &Path) {
    let _ = std::fs::remove_dir_all(to);
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap().flatten() {
        if entry.path().is_file() {
            std::fs::copy(entry.path(), to.join(entry.file_name())).unwrap();
        }
    }
}

fn beside(folder: &Path, end: &str) -> PathBuf {
    let mut name = database_path(&folder.join(LOG_FILE_NAME)).into_os_string();
    name.push(end);
    name.into()
}

/// Whether Nexus starts by itself on what is in the folder now, nobody having answered.
fn starts_by_itself() -> bool {
    let mut w = watch();
    (0..3 * STILL).any(|_| w.look(&base()) == Look::Back)
}

/// ⛔ A session cut off with 2 contacts at its start and 20 more: Nexus starts by itself on the
/// whole folder, and never on an older state of it or on a part.
#[test]
fn after_a_cut_only_the_whole_log_starts_nexus_by_itself() {
    let at = station_that_ran();
    let (older, crash) = (folder("older"), folder("crash"));
    put(&at, &older);
    let s = Session::on(&at);
    (0..20).for_each(|n| s.log(n));
    s.note();
    put(&at, &crash);
    drop(s);
    assert!(beside(&crash, "-wal").is_file(), "control: cut off");

    put(&older, &at);
    assert_eq!(calls(&at).len(), 2, "control: it opens, 20 short");
    assert!(!starts_by_itself(), "the older folder");

    put(&older, &at);
    std::fs::copy(crash.join(LOG_FILE_NAME), at.join(LOG_FILE_NAME)).unwrap();
    assert!(!starts_by_itself(), "older log.sqlite3, newer log.adi");

    put(&crash, &at);
    std::fs::remove_file(beside(&at, "-wal")).unwrap();
    let _ = std::fs::remove_file(beside(&at, "-shm"));
    assert!(!starts_by_itself(), "log.sqlite3 without its -wal");

    put(&crash, &at);
    let _ = std::fs::remove_file(beside(&at, "-shm"));
    assert!(starts_by_itself(), "all of it, no -shm");
    put(&crash, &at);
    assert!(starts_by_itself(), "all of it");
    assert_eq!(calls(&at).len(), 22);
}

/// ⛔ The same for a log kept in `log.adi` alone: 30 contacts at the start, 20 more, cut off.
#[test]
fn after_a_cut_only_the_whole_log_adi_starts_nexus_by_itself() {
    let at = folder("nas");
    station_in(&at);
    let at = at.canonicalize().unwrap();
    let file = at.join(LOG_FILE_NAME);
    let s = Session::in_a_file(&at);
    (0..29).for_each(|n| s.log(n));
    drop(s);
    let older = std::fs::read(&file).unwrap();
    let s = Session::in_a_file(&at);
    (30..50).for_each(|n| s.log(n));
    s.note();
    drop(s);
    let whole = std::fs::read(&file).unwrap();
    assert!(whole.len() > older.len() * 3 / 2, "control");

    std::fs::write(&file, &older).unwrap();
    assert!(!starts_by_itself(), "the older 30 of 50");
    std::fs::write(&file, &whole[..whole.len() * 9 / 10]).unwrap();
    assert!(!starts_by_itself(), "cut in its 45th contact");
    std::fs::write(&file, &whole).unwrap();
    assert!(starts_by_itself(), "all of it");
}

/// Change the contact `call` in the log in `at`, as the Logbook and the uploads do.
fn change(e: &Mutex<Engine>, at: &Path, call: &str, op: impl Fn(RecordId) -> LogOp) {
    let rows = LogDb::open_reader(&database_path(&at.join(LOG_FILE_NAME)))
        .and_then(|db| db.load_all())
        .unwrap();
    let id = rows.iter().find(|r| r.call == call).unwrap().id.unwrap();
    let (made, d) = tempo_app::logwrite::change_row(
        e,
        id,
        "test",
        |_, row| Ok(tempo_app::station::ops_on(row, &[op(id)])),
        |_, _| (),
    );
    assert!(matches!(made, Ok(Ok(Some(())))), "control: changed");
    d.wait(std::time::Duration::from_secs(30)).expect("on disk");
}

/// ⛔ Cut off between any change and its note, whoever made the change: Nexus does not start by
/// itself, not even on the whole log, and says why. Cut off after the note: on the whole log only.
#[test]
fn a_cut_between_any_change_and_its_note_is_never_gone_by() {
    type Make = fn(&Mutex<Engine>, &Path);
    let kinds: [(&str, Make); 6] = [
        ("a contact", |e, _| log_contact(e, "K3NEW", "030303")),
        ("another program's contact", |e, _| {
            let (made, d) = tempo_app::logwrite::intake_contact(e, &adif("K4UDP", "040404"));
            made.expect("taken in");
            d.wait(std::time::Duration::from_secs(30)).expect("on disk");
        }),
        ("an edit", |e, at| {
            change(e, at, "W1AW", |id| LogOp::SetFields {
                id,
                fields: vec![("CNTY".into(), Some("CT,Hartford".into()))],
            })
        }),
        ("a card", |e, at| {
            change(e, at, "W1AW", |id| LogOp::MarkQslCard {
                id,
                received: true,
                date_unix: 1_800_000_000,
            })
        }),
        ("an upload's answer", |e, at| {
            change(e, at, "W1AW", |id| LogOp::Stamp {
                id,
                service: tempo_core::logbook::UploadService::Lotw,
                status: tempo_core::logbook::UploadStatus {
                    outcome: tempo_core::logbook::UploadOutcome::Accepted,
                    when_unix: 1_800_000_000,
                    detail: None,
                },
            })
        }),
        ("a delete", |e, at| change(e, at, "W1AW", LogOp::Delete)),
    ];
    let start = station_that_ran();
    let (older, whole) = (folder("older"), folder("whole"));
    put(&start, &older);
    for (what, make) in kinds {
        for noted in [false, true] {
            put(&older, &start);
            let s = Session::on(&start);
            assert!(starts_by_itself(), "control: noted, {what}");
            make(&s.e, &start);
            if noted {
                s.note();
            }
            saved(&s.e);
            put(&start, &whole);
            drop(s);

            put(&older, &start);
            assert!(!starts_by_itself(), "{what}, noted {noted}: the older log");
            put(&whole, &start);
            let came = comes_to(&mut watch()).0;
            let want = if noted {
                Look::Back
            } else {
                Look::Now(Some(Why::NotSure))
            };
            assert_eq!(came, want, "{what}, noted {noted}: the whole log");
            assert_eq!(why(), None, "and Try again opens it");
        }
    }
}

/// ⛔ The same for `log.adi` alone, an append and a rewrite; and a database left beside it from
/// before says nothing of the log.
#[test]
fn a_cut_between_a_change_and_its_note_in_log_adi_is_never_gone_by() {
    let at = station_that_ran();
    let file = at.join(LOG_FILE_NAME);
    let s = Session::in_a_file(&at);
    s.log(1);
    s.note();
    let noted = std::fs::read(&file).unwrap();
    assert!(starts_by_itself(), "control: noted");
    s.log(2);
    assert!(!starts_by_itself(), "an append not noted");
    s.note();
    assert!(starts_by_itself());
    let whole = std::fs::read(&file).unwrap();
    std::fs::write(&file, &noted).unwrap();
    assert!(
        !starts_by_itself(),
        "the older file beside the same database"
    );
    // A contact logged on another computer, and only the first part of it has come.
    let theirs = adif("K9OTHER", "050505");
    let with = |part: &str| [&whole, part.as_bytes()].concat();
    std::fs::write(&file, with(&theirs[..20])).unwrap();
    assert!(!starts_by_itself(), "a part of a contact at the end");
    std::fs::write(&file, with(&theirs)).unwrap();
    assert!(starts_by_itself(), "all of it");
    std::fs::write(&file, &whole).unwrap();

    let e = Arc::clone(&s.e);
    let rows = tempo_core::logbook::parse_adif(&String::from_utf8_lossy(&whole));
    let id = rows[0].id.unwrap();
    let (_, d) = tempo_app::logwrite::change_row(
        &e,
        id,
        "test",
        |_, row| Ok(tempo_app::station::ops_on(row, &[LogOp::Delete(id)])),
        |_, _| (),
    );
    d.wait(std::time::Duration::from_secs(30)).expect("saved");
    assert!(std::fs::read(&file).unwrap().len() < whole.len(), "control");
    assert!(!starts_by_itself(), "a rewrite not noted");
    assert_eq!(why(), None, "deleted in Nexus: a start does not ask");
    s.note();
    assert!(starts_by_itself(), "shrunk on purpose, and noted");
    std::fs::write(&file, &whole).unwrap();
    assert!(!starts_by_itself(), "the file from before the delete");
}

/// ⛔ Cut off while the log is being opened, before the first note.
#[test]
fn a_cut_during_the_start_is_not_gone_by() {
    let at = station_that_ran();
    assert!(starts_by_itself(), "control");
    let noted = Noted::start(&base().join(NOTED_DIR)).unwrap();
    assert!(!starts_by_itself(), "opening");
    drop(noted);
    assert!(!starts_by_itself(), "cut off");
    drop(Session::on(&at));
    assert!(starts_by_itself(), "the next start opened and noted it");
}

/// ⛔ A log used in another folder since a cut: opening that one says nothing of the first, which
/// stays unsure until it is opened itself.
#[test]
fn a_cut_in_one_folder_is_not_forgotten_by_a_start_in_another() {
    let at = station_that_ran();
    let s = Session::on(&at);
    s.log(1);
    drop(s);
    let other = folder("other");
    std::fs::create_dir_all(&other).unwrap();
    std::fs::write(other.join(LOG_FILE_NAME), adif("K9OTHER", "030303")).unwrap();
    drop(Session::on(&other));
    assert!(!Noted::any_behind(&base().join(NOTED_DIR)), "control");
    assert_eq!(comes_to(&mut watch()).0, Look::Now(Some(Why::NotSure)));
    drop(Session::on(&at));
    assert_eq!(comes_to(&mut watch()).0, Look::Back);
}

/// ⛔ An older copy used on another computer since has as long a history, and other changes in it.
#[test]
fn an_older_copy_with_changes_of_its_own_does_not_start_nexus() {
    let at = station_that_ran();
    let older = folder("older");
    put(&at, &older);
    let s = Session::on(&at);
    (0..3).for_each(|n| s.log(n));
    s.note();
    drop(s);
    let e = open(&older);
    for (call, time) in [("K7AAA", "040404"), ("K7BBB", "050505")] {
        log_contact(&e, call, time);
    }
    for _ in 0..3 {
        change(&e, &older, "W1AW", |id| LogOp::MarkQslCard {
            id,
            received: true,
            date_unix: 1_800_000_000,
        });
        change(&e, &older, "W1AW", |id| LogOp::MarkQslCard {
            id,
            received: false,
            date_unix: 1_800_000_000,
        });
    }
    crate::flush_logbook(&e, std::time::Duration::from_secs(10));
    drop(e);
    let changes = |at: &Path| Log::read(at, false).unwrap().last().changes;
    assert!(changes(&older) > changes(&at), "control");
    put(&older, &at);
    assert_eq!(comes_to(&mut watch()).0, Look::Now(Some(Why::NotWhole)));
}

/// ⛔ An older copy with as many contacts, the same ones, and edits of its own: only the last
/// change noted tells it.
#[test]
fn an_older_copy_with_edits_of_its_own_does_not_start_nexus() {
    let at = station_that_ran();
    let older = folder("older");
    put(&at, &older);
    let card = |e: &Mutex<Engine>, at: &Path, received| {
        change(e, at, "W1AW", |id| LogOp::MarkQslCard {
            id,
            received,
            date_unix: 1_800_000_000,
        });
    };
    let s = Session::on(&at);
    card(&s.e, &at, true);
    s.note();
    let noted = Log::read(&at, false).unwrap();
    drop(s);
    let e = open(&older);
    for received in [true, false, true] {
        card(&e, &older, received);
    }
    saved(&e);
    drop(e);
    let other = Log::read(&older, false).unwrap();
    assert_eq!(other.contacts, noted.contacts, "control");
    assert!(other.last().changes >= noted.last().changes, "control");
    put(&older, &at);
    assert_eq!(comes_to(&mut watch()).0, Look::Now(Some(Why::NotWhole)));
}

/// ⛔ A change the history does not name, as one an older Nexus made: only the count of changes
/// tells the log from before it.
#[test]
fn a_log_from_before_a_change_with_no_history_does_not_start_nexus() {
    let at = station_that_ran();
    let (older, whole) = (folder("older"), folder("whole"));
    put(&at, &older);
    let mut db = LogDb::open(&database_path(&at.join(LOG_FILE_NAME))).unwrap();
    db.move_index_seq().unwrap();
    drop(db);
    note_opened_in(&base(), &at);
    put(&at, &whole);
    put(&older, &at);
    assert_eq!(why(), Some(Why::NotWhole));
    assert_eq!(comes_to(&mut watch()).0, Look::Now(Some(Why::NotWhole)));
    put(&whole, &at);
    assert_eq!(why(), None);
    assert_eq!(comes_to(&mut watch()).0, Look::Back);
}

/// ⛔ A log with no history yet, and another with as many contacts that shares some of them: only
/// the contacts themselves tell the two.
#[test]
fn a_log_that_shares_some_contacts_does_not_start_nexus() {
    let (at, other) = (folder("drive"), folder("other"));
    station_in(&at);
    let at = at.canonicalize().unwrap();
    let made = |at: &Path, text: String| {
        std::fs::create_dir_all(at).unwrap();
        std::fs::write(at.join(LOG_FILE_NAME), text).unwrap();
        let e = open(at);
        saved(&e);
        LogDb::open_reader(&database_path(&at.join(LOG_FILE_NAME)))
            .and_then(|db| db.load_all())
            .unwrap()
    };
    let rows = made(&at, adif("W1AW", "010101") + &adif("K2AAA", "020202"));
    let shared = tempo_core::logbook::adif_record_own_log(&rows[0]);
    let theirs = made(&other, shared + &adif("K9OTHER", "030303"));
    assert_eq!((rows[0].id, rows.len()), (theirs[0].id, theirs.len()));
    note_opened_in(&base(), &at);
    let last = |at: &Path| Log::read(at, false).unwrap().last();
    assert_eq!(last(&at), last(&other), "control: nothing else tells them");
    assert_eq!(comes_to(&mut watch()).0, Look::Back, "control");
    put(&other, &at);
    assert_eq!(comes_to(&mut watch()).0, Look::Now(Some(Why::NotWhole)));
}

/// ⛔ One page of the database that has not come yet, whichever it is: a sync may bring them in any
/// order, and the contacts can be read without most of them.
#[test]
fn a_log_with_any_page_missing_does_not_start_nexus() {
    let at = station_that_ran();
    let db = database_path(&at.join(LOG_FILE_NAME));
    let whole = std::fs::read(&db).unwrap();
    let page = usize::from(u16::from_be_bytes([whole[16], whole[17]]));
    assert!(starts_by_itself(), "control");
    for (n, missing) in (0..whole.len()).step_by(page).enumerate() {
        let mut part = whole.clone();
        part[missing..missing + page].fill(0);
        std::fs::write(&db, &part).unwrap();
        assert!(
            !starts_by_itself(),
            "page {} of {}",
            n + 1,
            whole.len() / page
        );
    }
    std::fs::write(&db, &whole).unwrap();
    assert!(starts_by_itself(), "all of it");
}

/// A log that could not be read at its look is read again at the next, though nothing in the
/// folder has changed: another program held it for a moment.
#[cfg(unix)]
#[test]
fn a_log_that_could_not_be_read_once_is_read_again() {
    use std::os::unix::fs::PermissionsExt;
    let at = station_that_ran();
    let db = database_path(&at.join(LOG_FILE_NAME));
    let rights = |mode| {
        std::fs::set_permissions(&db, std::fs::Permissions::from_mode(mode)).unwrap();
    };
    rights(0o000);
    assert!(Log::read(&at, false).is_err(), "control: not run as root");
    let mut w = watch();
    assert_eq!(comes_to(&mut w).0, Look::Now(Some(Why::NotWhole)));
    rights(0o644);
    assert_eq!(comes_to(&mut w).0, Look::Back);
}

/// ⛔ Contacts in `log.adi` beside an empty database are contacts: a copy is refused.
#[test]
fn a_copy_never_replaces_contacts_in_log_adi_beside_an_empty_database() {
    let to = folder("two");
    std::fs::create_dir_all(&to).unwrap();
    let e = open(&to);
    crate::flush_logbook(&e, std::time::Duration::from_secs(10));
    drop(e);
    std::fs::write(to.join(LOG_FILE_NAME), adif("K9KEEP", "010101")).unwrap();
    assert_eq!(log_there(&to), Some(LogThere::Contacts(1)));
    let before = everything(&to);
    copy_onto(&to).expect_err("refused");
    assert!(everything(&to) == before, "something was written");
}

/// ⛔ A copy cut off by a power cut: the part of a log it left is neither replaced nor used, and
/// nobody is sent to it. An ended copy leaves no such mark.
#[test]
fn a_copy_that_was_cut_off_is_never_used_for_the_log() {
    let to = folder("two");
    copy_begins(&to).unwrap();
    assert_eq!(log_there(&to), None, "cut off before there was a log");
    std::fs::write(to.join(LOG_FILE_NAME), adif("W1AW", "010101")).unwrap();
    assert_eq!(log_there(&to), Some(LogThere::CutOff));
    let before = everything(&to);
    let said = copy_onto(&to).expect_err("refused");
    assert!(
        said.contains("cut off") && !said.contains("use the log"),
        "{said}"
    );
    let from = folder("one");
    let used = crate::apply_data_folder(&base(), &from, &to, false, None, None, None);
    assert!(used.expect_err("not used").contains("cut off"));
    let chosen = choose(&base(), &to, false, None, None);
    assert!(chosen.expect_err("not chosen").contains("cut off"));
    assert!(everything(&to) == before, "something was written");

    let whole = folder("three");
    copy_onto(&whole).expect("copied");
    assert!(!whole.join(COPYING).exists());
    assert!(matches!(log_there(&whole), Some(LogThere::Contacts(1))));
}

/// The launch says that the memory may be behind before it opens the log, hears of its writes
/// before the Engine is let go, and notes the log at the quit once it is saved.
#[test]
fn the_launch_and_the_quit_keep_the_note_in_step() {
    let lib = include_str!("../lib.rs");
    let body = |from: &str| &lib[lib.find(from).unwrap_or_else(|| panic!("{from}"))..];
    let order = |text: &str, a: &str, b: &str| {
        let at = |s: &str| text.find(s).unwrap_or_else(|| panic!("{s}"));
        assert!(at(a) < at(b), "{a} before {b}");
    };
    let launch = body("\nfn finish_launch(");
    order(launch, "log_folder::log_opens()", "= open_logbook_store(");
    order(launch, "= start_on_the_logbook(", "log_folder::log_open(");
    let attach = body("let adopted = adopt_logbook(&mut eng, &logbook_path()");
    let here = &attach[..attach.find("fd_ensure_position_id").unwrap()];
    assert!(here.contains("log_folder::hear_of_writes(&eng)"));
    let quit = body("\nfn quit_cleanup(");
    order(
        quit,
        "persist_journals(app_handle)",
        "log_folder::note_at_quit()",
    );
}

/// A note of a big log on a slow share takes a while: the longer, the longer it is left alone.
#[test]
fn a_slow_note_is_made_seldom() {
    let pause = |ms| note_pause(std::time::Duration::from_millis(ms)).as_secs();
    assert_eq!((pause(9), pause(1_000), pause(60_000)), (2, 50, 300));
}

// --- A share that drops while Nexus runs ---------------------------------------------------------

/// The calls in the `log.adi` in `at`, sorted: each as often as it is there.
fn in_the_file(at: &Path) -> Vec<String> {
    let bytes = std::fs::read(at.join(LOG_FILE_NAME)).unwrap_or_default();
    let mut c: Vec<String> = tempo_core::logbook::parse_adif(&String::from_utf8_lossy(&bytes))
        .into_iter()
        .map(|r| r.call)
        .collect();
    c.sort();
    c
}

/// Nexus running on a share with 30 contacts in its `log.adi`, all of them noted: the folder, and
/// where the share is while it is away.
fn on_a_share(name: &str) -> (PathBuf, PathBuf, Session) {
    let at = folder(name);
    station_in(&at);
    let at = at.canonicalize().unwrap();
    let s = Session::in_a_file(&at);
    (0..29).for_each(|n| s.log(n));
    s.note();
    assert_eq!(in_the_file(&at).len(), 30, "control");
    (at, folder(&format!("{name}-away")), s)
}

/// The share is unmounted: its mount point stays, empty.
fn drops(at: &Path, away: &Path) {
    std::fs::rename(at, away).unwrap();
    std::fs::create_dir(at).unwrap();
}

/// The share is mounted again. ⛔ Nothing was written under its mount point meanwhile.
fn returns(at: &Path, away: &Path) {
    std::fs::remove_dir(at).expect("nothing was written under the mount point");
    std::fs::rename(away, at).unwrap();
}

/// Log a contact, and whether it is in the log's file.
fn logged(s: &Session, call: &str) -> bool {
    let (made, d) = tempo_app::logwrite::import_adif(&s.e, &adif(call, "050505"));
    assert_eq!(made.expect("logged").0, 1, "control: {call} is added");
    d.wait(std::time::Duration::from_secs(20)).is_ok()
}

/// Whether `f` comes true within some seconds.
fn soon(mut f: impl FnMut() -> bool) -> bool {
    (0..200).any(|_| {
        f() || {
            std::thread::sleep(std::time::Duration::from_millis(50));
            false
        }
    })
}

/// What the noting thread does, whatever comes of it.
fn try_to_note(s: &Session) -> bool {
    let file = crate::engine_lock(&s.e).log_file_writer();
    note_with(&s.noted, &base(), &s.at, file.as_deref())
}

fn contacts_noted(at: &Path) -> u64 {
    Memory::read(&base()).opened_in(at).unwrap().contacts
}

/// ⛔ The share is unmounted while Nexus runs, contacts are logged, and Nexus is cut off or closed,
/// before or after its next note. The start asks while the share is away, goes on by itself once
/// it is back, and every contact is then in the station's own log, once.
#[test]
fn contacts_logged_while_the_share_is_away_reach_the_stations_own_log() {
    for (name, calls, noted, quit) in [
        ("cut-before-the-note", &["K9ONE"][..], false, false),
        ("cut-after-the-note", &["K9ONE"], true, false),
        ("several", &["K9ONE", "K9TWO", "K9TRE"], true, false),
        ("closed", &["K9ONE"], true, true),
    ] {
        let (at, away, s) = on_a_share(name);
        drops(&at, &away);
        for call in calls {
            assert!(!logged(&s, call), "{name}: not in the station's log yet");
        }
        assert!(
            crate::engine_lock(&s.e)
                .snapshot()
                .log_save_trouble
                .is_some(),
            "{name}: the screen says so"
        );
        if quit {
            crate::flush_logbook(&s.e, std::time::Duration::from_secs(3));
        }
        if noted {
            try_to_note(&s);
        }
        assert_eq!(
            contacts_noted(&at),
            30,
            "{name}: the note stays the station's log's"
        );
        drop(s);
        assert_eq!(why(), Some(Why::NoLog), "{name}: the share is still away");
        returns(&at, &away);
        assert!(starts_by_itself(), "{name}: the station's own log is back");
        for start in ["the next start", "the one after"] {
            let s = Session::in_a_file(&at);
            bring_in_waiting(&s.e, &base());
            let now = in_the_file(&at);
            assert_eq!(now.len(), 30 + calls.len(), "{name}: {start}");
            for call in calls {
                let times = now.iter().filter(|c| c == call).count();
                assert_eq!(times, 1, "{name}: {call} at {start}");
            }
        }
    }
}

/// While the share is away the screen names its folder and how many contacts are safe on this
/// computer, from the first word on.
#[test]
fn the_screen_says_which_folder_is_away_and_how_many_contacts_wait() {
    let (at, away, s) = on_a_share("named");
    drops(&at, &away);
    for (n, call) in ["K9ONE", "K9TWO"].into_iter().enumerate() {
        assert!(!logged(&s, call));
        let mut first = None;
        assert!(soon(|| {
            first = crate::engine_lock(&s.e).snapshot().log_save_trouble;
            first.is_some()
        }));
        let away = first.unwrap().away.expect("away");
        assert_eq!(PathBuf::from(away.folder), at);
        assert_eq!(away.contacts, n as u32 + 1);
    }
}

/// ⛔ The share comes back while Nexus still runs: what was logged, and what was changed, goes to
/// it by itself, once, and nothing is kept for a later start.
#[test]
fn a_share_that_returns_gets_what_was_logged_and_changed_meanwhile() {
    let (at, away, s) = on_a_share("returns");
    drops(&at, &away);
    assert!(!logged(&s, "K9ONE"));
    let gone = file_ids(&away.join(LOG_FILE_NAME)).unwrap()[0];
    let (made, d) = tempo_app::logwrite::change_row(
        &s.e,
        gone,
        "test",
        |_, row| Ok(tempo_app::station::ops_on(row, &[LogOp::Delete(gone)])),
        |_, _| (),
    );
    assert!(matches!(made, Ok(Ok(Some(())))), "control: deleted");
    assert!(
        d.wait(std::time::Duration::from_secs(3)).is_err(),
        "it waits"
    );
    returns(&at, &away);
    assert!(soon(|| {
        let now = in_the_file(&at);
        now.len() == 30 && now.contains(&"K9ONE".into()) && !now.contains(&"W1AW".into())
    }));
    assert!(soon(|| crate::engine_lock(&s.e)
        .snapshot()
        .log_save_trouble
        .is_none()));
    s.note();
    assert_eq!(contacts_noted(&at), 30);
    let waits = || std::fs::read_dir(base().join(WAITING_DIR)).unwrap().count();
    assert!(soon(|| waits() == 0), "nothing is kept for later");
}

/// `make` a change while the share is away: the screen says it is not saved, and goes on saying so,
/// `log.adi` does not have it, as `has` tells, and has it, by itself, once the share is back.
fn made_while_away(
    (at, away, s): (PathBuf, PathBuf, Session),
    make: impl FnOnce(&Session) -> tempo_app::logstore::Durability,
    has: impl Fn(&str) -> bool,
) {
    let text = |f: &Path| std::fs::read_to_string(f.join(LOG_FILE_NAME)).unwrap_or_default();
    let trouble = || crate::engine_lock(&s.e).snapshot().log_save_trouble;
    assert_eq!(trouble(), None, "control");
    drops(&at, &away);
    let made = make(&s);
    assert!(made.wait(std::time::Duration::from_secs(20)).is_err());
    assert!(soon(|| trouble().is_some_and(|t| t.retrying > 0)));
    std::thread::sleep(std::time::Duration::from_millis(1_500));
    assert!(trouble().is_some(), "for as long as it waits");
    assert!(!has(&text(&away)), "control: not in the station's log yet");
    returns(&at, &away);
    assert!(soon(|| has(&text(&at))), "in it once the share is back");
    assert!(soon(|| trouble().is_none()));
}

fn row_id(at: &Path, n: usize) -> RecordId {
    file_ids(&at.join(LOG_FILE_NAME)).unwrap()[n]
}

/// Set the comment of the contact `id`, as the Logbook's editor does.
fn comment(s: &Session, id: RecordId, text: &str) -> tempo_app::logstore::Durability {
    let (made, d) = tempo_app::logwrite::change_row(
        &s.e,
        id,
        "edit_qso",
        |_, row| {
            let mut rec = tempo_core::logbook::QsoRecord::clone(row);
            rec.comment = Some(text.into());
            let rec = Box::new(rec);
            Ok(tempo_app::station::ops_on(row, &[LogOp::Edit { id, rec }]))
        },
        |_, _| (),
    );
    assert!(matches!(made, Ok(Ok(Some(())))), "control: edited");
    d
}

/// ⛔ Nexus is closed while an edit and a contact wait for the share: the quit does not end before the
/// operator says to go without them. The next start then brings the contact in; the edit was in
/// memory alone, and is gone.
#[test]
fn a_quit_while_the_share_is_away_asks_first() {
    use crate::quit::{save_the_logbook, Choice, Notice, Outcome};
    let (at, away, s) = on_a_share("quit");
    drops(&at, &away);
    drop(comment(&s, row_id(&away, 3), "edited while away"));
    assert!(!logged(&s, "K9ONE"));
    let (mut told, mut asked) = (Vec::new(), 0);
    let outcome = save_the_logbook(
        &s.e,
        std::time::Duration::from_millis(500),
        false,
        &mut |n| told.push(n),
        &mut || {
            asked += 1;
            if asked == 1 {
                Choice::KeepTrying
            } else {
                Choice::QuitWithout
            }
        },
    );
    assert_eq!((asked, outcome), (2, Outcome::QuitWithout { unsaved: 2 }));
    assert!(told.iter().any(|n| matches!(n, Notice::Failed(_))));
    drop(s);
    returns(&at, &away);
    let s = Session::in_a_file(&at);
    bring_in_waiting(&s.e, &base());
    let calls = in_the_file(&at);
    assert_eq!(calls.iter().filter(|c| *c == "K9ONE").count(), 1);
    let text = std::fs::read_to_string(at.join(LOG_FILE_NAME)).unwrap();
    assert!(!text.contains("edited while away"));
}

/// ⛔ An edit made while the share is away reaches the station's log, and the screen says until then
/// that it is not saved.
#[test]
fn an_edit_made_while_the_share_is_away_reaches_the_log() {
    let there = on_a_share("edit");
    let id = row_id(&there.0, 3);
    let edits = |s: &Session| comment(s, id, "edited while away");
    made_while_away(there, edits, |text| {
        text.matches("edited while away").count() == 1
    });
}

/// ⛔ The same for an undo.
#[test]
fn an_undo_made_while_the_share_is_away_reaches_the_log() {
    let there = on_a_share("undo");
    let id = row_id(&there.0, 3);
    comment(&there.2, id, "to be undone")
        .wait(std::time::Duration::from_secs(20))
        .expect("in the file");
    let undoes = |s: &Session| {
        let seq = tempo_app::loghistory::history_of(&s.e, id).unwrap();
        let (undone, d) = tempo_app::loghistory::undo_entry(&s.e, seq.last().unwrap().seq);
        assert_eq!(undone.expect("undone").changed, 1, "control");
        d
    };
    made_while_away(there, undoes, |text| {
        !text.is_empty() && !text.contains("to be undone")
    });
}

/// ⛔ The same for the confirmations LoTW, eQSL and QRZ send.
#[test]
fn confirmations_fetched_while_the_share_is_away_reach_the_log() {
    use tempo_app::logwrite::{merge_eqsl_report, merge_lotw_report, merge_qrz_report};
    for service in ["lotw", "eqsl", "qrz"] {
        let there = on_a_share(service);
        let file = std::fs::read(there.0.join(LOG_FILE_NAME)).unwrap();
        let row = &tempo_core::logbook::parse_adif(&String::from_utf8_lossy(&file))[3];
        let yes = match service {
            "lotw" => "<QSL_RCVD:1>Y<EOR>",
            "eqsl" => "<EQSL_QSL_RCVD:1>Y<EOR>",
            _ => "<APP_QRZLOG_STATUS:1>C<EOR>",
        };
        let before = String::from_utf8_lossy(&file).into_owned();
        let report = tempo_core::logbook::adif_record(row).replace("<EOR>", yes);
        let fetches = |s: &Session| {
            let (made, d) = match service {
                "lotw" => merge_lotw_report(&s.e, &report),
                "eqsl" => merge_eqsl_report(&s.e, &report),
                _ => {
                    let (made, d) = merge_qrz_report(&s.e, &report);
                    (made.map(|(_, summary)| summary), d)
                }
            };
            assert_eq!(made.expect("merged").matched, 1, "control: {service}");
            d
        };
        made_while_away(there, fetches, |text| !text.is_empty() && text != before);
    }
}

/// ⛔ The same for the contest log's merge into the Logbook: each of its contacts, once.
#[test]
fn a_contest_merge_made_while_the_share_is_away_reaches_the_log() {
    let there = on_a_share("contest");
    {
        let mut e = crate::engine_lock(&there.2.e);
        let mut s = e.settings().clone();
        s.fd_active = true;
        s.fd_class = "3A".into();
        s.fd_section = "WI".into();
        s.fd_position_id = "a1b2c3d4".into();
        e.apply_settings(s);
        e.set_mode("fieldday-run").unwrap();
        for call in ["K9FDA", "K9FDB"] {
            assert!(e.fd_log_manual(call, "2A", "EMA", "CW").unwrap());
        }
    }
    let merges = |s: &Session| {
        let (made, d) = tempo_app::logwrite::fd_merge_to_general(&s.e);
        assert_eq!(made.expect("merged").added(), 2, "control");
        d
    };
    made_while_away(there, merges, |text| {
        ["K9FDA", "K9FDB"]
            .iter()
            .all(|call| text.matches(call).count() == 1)
    });
}

/// `log.adi` alone is deleted, its folder still there: the whole log is written again, never the
/// new contact alone.
#[test]
fn a_deleted_log_adi_is_written_again_whole() {
    let (at, _, s) = on_a_share("deleted");
    std::fs::remove_file(at.join(LOG_FILE_NAME)).unwrap();
    assert!(logged(&s, "K9ONE"));
    assert_eq!(in_the_file(&at).len(), 31);
    s.note();
    assert_eq!(contacts_noted(&at), 31);
}

/// ⛔ An older `log.adi` is put in the place of the station's while Nexus runs: the note does not
/// follow it. CONTROL: a contact another computer adds to the file is taken in and noted.
#[test]
fn the_note_does_not_follow_a_log_that_lost_contacts() {
    let (at, _, s) = on_a_share("older");
    let file = at.join(LOG_FILE_NAME);
    let mut theirs = std::fs::read_to_string(&file).unwrap();
    theirs.push_str(&adif("K8OTH", "070707"));
    std::fs::write(&file, &theirs).unwrap();
    assert!(tempo_app::engine::sync_shared_log(&s.e));
    assert!(logged(&s, "K9ONE"));
    s.note();
    assert_eq!(contacts_noted(&at), 32, "control");

    std::fs::write(&file, adif("W1AW", "010101")).unwrap();
    for (call, taken_in) in [("K9TWO", false), ("K9TRE", true)] {
        if taken_in {
            tempo_app::engine::sync_shared_log(&s.e);
        }
        assert!(logged(&s, call));
        assert!(!try_to_note(&s), "{call}");
        assert_eq!(contacts_noted(&at), 32, "{call}");
    }
}

/// A log kept in `log.adi` and emptied on purpose, contact by contact, is noted as it is.
#[test]
fn a_log_adi_emptied_on_purpose_is_not_asked_about() {
    let at = folder("emptied");
    station_in(&at);
    let at = at.canonicalize().unwrap();
    let s = Session::in_a_file(&at);
    let id = file_ids(&at.join(LOG_FILE_NAME)).unwrap()[0];
    let (made, d) = tempo_app::logwrite::change_row(
        &s.e,
        id,
        "test",
        |_, row| Ok(tempo_app::station::ops_on(row, &[LogOp::Delete(id)])),
        |_, _| (),
    );
    assert!(matches!(made, Ok(Ok(Some(())))), "control: deleted");
    d.wait(std::time::Duration::from_secs(20)).expect("on disk");
    s.note();
    drop(s);
    assert!(in_the_file(&at).is_empty(), "control");
    assert_eq!(why(), None);
}

// --- An older or incomplete log at a normal start -------------------------------------------------

/// What "Try again" comes to: none, and Nexus starts.
fn tried_again() -> Option<Why> {
    look_again().map(|q| q.why)
}

/// The operator presses "Open this log".
fn open_there() {
    take_the_one_there(&base(), &home_now(&base())).expect("opened");
}

/// ⛔ An older copy put in the place of the station's log is asked about at a normal start, once, and
/// "Try again" never opens it. "Open this log" does, and it is the station's from then on.
#[test]
fn an_older_copy_put_back_by_hand_is_asked_about_once() {
    let at = station_that_ran();
    let older = folder("older");
    put(&at, &older);
    let s = Session::on(&at);
    s.log(0);
    s.note();
    drop(s);
    assert_eq!(why(), None, "control: the station's own log opens");
    put(&older, &at);
    let before = everything(&at);
    assert_eq!(why(), Some(Why::NotWhole));
    for _ in 0..2 {
        assert_eq!(tried_again(), Some(Why::NotWhole));
    }
    assert_eq!(everything(&at), before, "looking changed nothing");
    open_there();
    assert_eq!((why(), tried_again()), (None, None), "asked once");
    let s = Session::on(&at);
    s.log(1);
    s.note();
    drop(s);
    assert_eq!(why(), None, "and never again");
}

/// ⛔ The same for a log kept in `log.adi` alone: an older one, one cut short, and one that has as
/// many contacts and not the last. One another computer added to, or changed, is not asked about.
#[test]
fn an_older_log_adi_is_asked_about_at_a_normal_start() {
    let (at, _, s) = on_a_share("older-file");
    let file = at.join(LOG_FILE_NAME);
    let older = std::fs::read_to_string(&file).unwrap();
    assert!(logged(&s, "K9ONE"));
    s.note();
    drop(s);
    let whole = std::fs::read_to_string(&file).unwrap();
    let with = |text: &str| {
        std::fs::write(&file, text).unwrap();
        (why(), tried_again())
    };
    let asked = (Some(Why::NotWhole), Some(Why::NotWhole));
    assert_eq!(with(&whole), (None, None), "control");
    assert_eq!(with(&older), asked, "older");
    assert_eq!(with(&whole[..whole.len() - 40]), asked, "cut short");
    let theirs = format!("{older}{}", adif("K8OTH", "070707"));
    assert_eq!(with(&theirs), asked, "as many, not the last");
    let added = format!("{whole}{}", adif("K8OTH", "070707"));
    assert_eq!(with(&added), (None, None), "another computer added one");
    // Not the first, which came from another program and has no id of its own in the file.
    let (first, rest) = whole.split_once("<EOR>").unwrap();
    let rest = rest.replacen("<MODE:2>CW", "<MODE:3>SSB", 1);
    let changed = format!("{first}<EOR>{rest}");
    assert_ne!(changed, whole, "control");
    assert_eq!(with(&changed).0, None, "another computer changed one");
    std::fs::write(&file, &older).unwrap();
    open_there();
    assert_eq!((why(), tried_again()), (None, None), "asked once");
}

/// ⛔ One contact gone from the middle of a `log.adi`, whichever it is: only some of a longer log's
/// contacts are remembered one by one, and the count tells of the others.
#[test]
fn a_log_adi_that_lacks_one_contact_is_asked_about() {
    let (at, _, s) = on_a_share("one-gone");
    (29..40).for_each(|n| s.log(n));
    s.note();
    drop(s);
    let file = at.join(LOG_FILE_NAME);
    let whole = std::fs::read_to_string(&file).unwrap();
    assert_eq!(why(), None, "control");
    let records: Vec<&str> = whole.split_inclusive("<EOR>").collect();
    for gone in [8, 9] {
        let rest = [&records[..gone], &records[gone + 1..]].concat().concat();
        std::fs::write(&file, rest).unwrap();
        assert_eq!(why(), Some(Why::NotWhole), "{gone}");
    }
}

/// ⛔ A log the operator shortened, emptied or put back inside Nexus is never asked about: closed
/// properly, or cut off before the change was noted.
#[test]
fn a_log_changed_on_purpose_inside_nexus_is_never_asked_about() {
    let all_out = |s: &Session| {
        for call in calls(&s.at) {
            delete(&s.e, &s.at, &call);
        }
    };
    let one_out = |s: &Session| delete(&s.e, &s.at, "K2SECOND");
    let back = |s: &Session| {
        delete(&s.e, &s.at, "K2SECOND");
        log_contact(&s.e, "K2SECOND", "020202");
    };
    type Way<'a> = (&'a str, &'a dyn Fn(&Session));
    let ways: [Way; 3] = [("one", &one_out), ("all", &all_out), ("put back", &back)];
    for (what, does) in ways {
        for noted in [true, false] {
            let _ = std::fs::remove_dir_all(folder("drive"));
            let at = station_that_ran();
            let s = Session::on(&at);
            s.log(0);
            s.note();
            does(&s);
            if noted {
                s.note();
            }
            drop(s);
            assert_eq!(why(), None, "{what}, noted: {noted}");
        }
    }
}

/// ⛔ Where the note may be behind the log, a normal start opens the log as ever, and "Try again"
/// after a question does not: that the last contacts are there cannot be told.
#[test]
fn an_unsure_note_asks_nothing_at_a_start_and_opens_nothing_after_a_question() {
    let at = station_that_ran();
    let older = folder("older");
    put(&at, &older);
    let s = Session::on(&at);
    s.log(0);
    drop(s);
    assert_eq!(why(), None, "all there, the last contact not noted");
    assert_eq!(tried_again(), Some(Why::NotSure));
    put(&older, &at);
    assert_eq!(why(), None, "nothing says that this is not all of it");
    let away = folder("away");
    std::fs::rename(&at, &away).unwrap();
    assert_eq!(tried_again(), Some(Why::Missing));
    std::fs::rename(&away, &at).unwrap();
    assert_eq!(tried_again(), Some(Why::NotSure));
    open_there();
    assert_eq!(why(), None, "opened by its own button");
}

/// Nexus never saw a log in the folder, or only an empty one: there is nothing to tell it by, and
/// "Try again" starts Nexus on what is there, as after an update.
#[test]
fn try_again_starts_on_a_log_nexus_knows_nothing_of() {
    let at = folder("drive");
    station_in(&at);
    Memory::change(&base(), |m| *m = Memory::default());
    std::fs::rename(&at, folder("away")).unwrap();
    assert_eq!(tried_again(), Some(Why::Missing));
    std::fs::rename(folder("away"), &at).unwrap();
    assert_eq!(tried_again(), None);
}

/// Two windows on one log: one that starts while the other logs is not asked, whatever the moment.
#[test]
fn a_second_window_is_not_asked_while_the_first_logs() {
    let at = station_that_ran();
    let s = Session::on(&at);
    let done = AtomicBool::new(false);
    std::thread::scope(|scope| {
        let looks = scope.spawn(|| {
            let mut asked = 0;
            while !done.load(Ordering::SeqCst) {
                asked += usize::from(why().is_some());
            }
            asked
        });
        for n in 0..40 {
            s.log(n);
            if n % 2 == 0 {
                s.note();
            }
        }
        done.store(true, Ordering::SeqCst);
        assert_eq!(looks.join().unwrap(), 0);
    });
}

// --- Whose contacts wait ------------------------------------------------------------------------

/// What is kept in the waiting folder, whatever its files are called.
fn waiting_text() -> String {
    let files = std::fs::read_dir(base().join(WAITING_DIR));
    files.map_or(String::new(), |d| {
        d.flatten()
            .map(|f| std::fs::read_to_string(f.path()).unwrap_or_default())
            .collect()
    })
}

/// The station's log on a share that is away, with `calls` logged since, and Nexus cut off.
fn cut_off_while_away(name: &str, calls: &[&str]) -> (PathBuf, PathBuf) {
    let (at, away, s) = on_a_share(name);
    drops(&at, &away);
    for call in calls {
        assert!(!logged(&s, call), "premise: not in the file");
        assert!(soon(|| waiting_text().contains(call)), "premise: kept");
    }
    drop(s);
    (at, away)
}

fn times_in(at: &Path, call: &str) -> usize {
    in_the_file(at).iter().filter(|c| *c == call).count()
}

/// ⛔ What waits for the station's log goes into no other: neither a club's log chosen meanwhile nor
/// a new one begun in the same folder. It is there until its own log is open again, and each log
/// gets its own.
#[test]
fn what_waits_goes_only_into_its_own_log() {
    let (at, away) = cut_off_while_away("station", &["K9ONE"]);
    let club = folder("club");
    station_in(&club);
    let club = club.canonicalize().unwrap();
    let s = Session::in_a_file(&club);
    bring_in_waiting(&s.e, &base());
    assert_eq!(in_the_file(&club), ["W1AW"], "the club's log");
    let waits = |s: &Session| {
        let waits = crate::engine_lock(&s.e).snapshot().log_waits;
        let short = |o: tempo_app::dto::LogWaits| (PathBuf::from(o.folder), o.contacts);
        waits.into_iter().map(short).collect::<Vec<_>>()
    };
    assert_eq!(waits(&s), [(at.clone(), 1)], "and the screen says so");
    // And one for the club's.
    let club_away = folder("club-away");
    drops(&club, &club_away);
    assert!(!logged(&s, "K8CLB"));
    assert!(soon(|| waiting_text().contains("K8CLB")));
    drop(s);
    returns(&club, &club_away);

    // A new log in the folder the station's share was in.
    std::fs::write(at.join(LOG_FILE_NAME), adif("K7NEW", "020202")).unwrap();
    let s = Session::in_a_file(&at);
    bring_in_waiting(&s.e, &base());
    let both = waits(&s);
    assert!(both.contains(&(at.clone(), 1)) && both.contains(&(club.clone(), 1)));
    drop(s);
    assert_eq!(in_the_file(&at), ["K7NEW"], "a new log in the same place");
    let text = waiting_text();
    assert!(text.contains("K9ONE") && text.contains("K8CLB"), "{text}");

    std::fs::remove_dir_all(&at).unwrap();
    std::fs::rename(&away, &at).unwrap();
    for (folder, own, other, left) in [
        (&at, "K9ONE", "K8CLB", vec![(club.clone(), 1)]),
        (&club, "K8CLB", "K9ONE", vec![]),
    ] {
        let s = Session::in_a_file(folder);
        bring_in_waiting(&s.e, &base());
        assert_eq!(waits(&s), left);
        drop(s);
        assert_eq!((times_in(folder, own), times_in(folder, other)), (1, 0));
    }
    assert_eq!(waiting_text(), "", "all of it is in its log");
}

/// ⛔ A contact that waited and reached the log another way, under another id, is not added again,
/// and what was kept of it is not thrown away. Two operators' contacts of one station in the same
/// second are two.
#[test]
fn what_waits_is_not_added_to_a_log_that_has_the_contact() {
    let (at, away) = cut_off_while_away("twice", &["K9ONE", "K9TWO"]);
    returns(&at, &away);
    let s = Session::in_a_file(&at);
    assert!(logged(&s, "K9ONE"), "from the online log, say");
    bring_in_waiting(&s.e, &base());
    bring_in_waiting(&s.e, &base());
    assert_eq!((times_in(&at, "K9ONE"), times_in(&at, "K9TWO")), (1, 1));
    assert!(waiting_text().contains("K9ONE"), "kept");
    drop(s);

    let (at, away, s) = on_a_share("two-operators");
    drops(&at, &away);
    let by = |op: &str| adif("K9ONE", "050505").replace("<EOR>", &format!("<OPERATOR:5>{op}<EOR>"));
    let log = |s: &Session, op: &str| tempo_app::logwrite::import_adif(&s.e, &by(op)).0;
    assert_eq!(log(&s, "K1AAA").unwrap().0, 1);
    assert!(soon(|| waiting_text().contains("K1AAA")));
    drop(s);
    returns(&at, &away);
    let s = Session::in_a_file(&at);
    assert_eq!(log(&s, "K1BBB").unwrap().0, 1);
    bring_in_waiting(&s.e, &base());
    assert_eq!(times_in(&at, "K9ONE"), 2, "two operators");
}

/// ⛔ A full or read-only share refuses an edit, two contacts follow, and Nexus is cut off: both are
/// on this computer, and in the log after the next start.
#[cfg(unix)]
#[test]
fn contacts_after_a_refused_edit_survive_a_cut() {
    use std::os::unix::fs::PermissionsExt;
    let (at, _, s) = on_a_share("full");
    let mode = |m| std::fs::set_permissions(&at, std::fs::Permissions::from_mode(m)).unwrap();
    mode(0o500);
    let gone = file_ids(&at.join(LOG_FILE_NAME)).unwrap()[0];
    let ops = [LogOp::Delete(gone)];
    let (_, d) = tempo_app::logwrite::change_row(
        &s.e,
        gone,
        "test",
        |_, row| Ok(tempo_app::station::ops_on(row, &ops)),
        |_, _| (),
    );
    assert!(
        d.wait(std::time::Duration::from_secs(5)).is_err(),
        "premise"
    );
    assert!(!logged(&s, "K9ONE"));
    std::thread::sleep(std::time::Duration::from_secs(2));
    assert!(!logged(&s, "K9TWO"));
    let both = soon(|| {
        ["K9ONE", "K9TWO"]
            .iter()
            .all(|c| waiting_text().contains(c))
    });
    let left = waiting_text();
    mode(0o700);
    assert!(both, "{left}");
}

/// ⛔ The operator copied the log to another folder while a contact waited for the old one: the copy
/// is the station's log now, and gets it.
#[test]
fn what_waits_goes_into_the_copy_the_station_uses_now() {
    let (at, away) = cut_off_while_away("copied-from", &["K9ONE"]);
    returns(&at, &away);
    let to = folder("copied-to");
    put(&at, &to);
    let to = to.canonicalize().unwrap();
    note_choice(&base(), &to, Some(&at), 1_000_000);
    let s = Session::in_a_file(&to);
    bring_in_waiting(&s.e, &base());
    assert_eq!(times_in(&to, "K9ONE"), 1);
    assert_eq!(waiting_text(), "");
}

/// The contacts in the log, as Nexus holds them.
fn rows_of(s: &Session) -> Vec<tempo_core::logbook::QsoRecord> {
    let rows = crate::engine_lock(&s.e).log_rows();
    let mut all = Vec::new();
    rows.each_record(std::time::Duration::from_secs(20), &mut |r| {
        all.push(r.clone());
        std::ops::ControlFlow::Continue(())
    })
    .unwrap();
    all
}

/// The station's poll, as the app makes it now and then.
fn polls(s: &Session, n: usize) {
    for _ in 0..n {
        tempo_app::engine::sync_shared_log(&s.e);
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
}

/// Delete `call`, whatever comes of the file.
fn deleted(s: &Session, call: &str) -> tempo_app::logstore::Durability {
    let row = rows_of(s).into_iter().find(|r| r.call == call);
    let id = row.expect("in the log").id.unwrap();
    let (made, d) = tempo_app::logwrite::change_row(
        &s.e,
        id,
        "test",
        |_, row| Ok(tempo_app::station::ops_on(row, &[LogOp::Delete(id)])),
        |_, _| (),
    );
    assert!(matches!(made, Ok(Ok(Some(())))), "control: deleted");
    d
}

/// ⛔ Another log stands under the share's mount point while the share is away. None of it is read
/// into the station's log, kept for it, or written into its file later; and what was logged, edited
/// and deleted meanwhile is in the station's file as it was meant.
#[test]
fn a_log_under_the_mount_point_stays_out_of_the_stations() {
    let (at, away, s) = on_a_share("under");
    let (gone, edited) = (rows_of(&s)[5].call.clone(), row_id(&at, 7));
    drops(&at, &away);
    let other = adif("K7STB", "030303") + &adif("K7STC", "030304");
    std::fs::write(at.join(LOG_FILE_NAME), &other).unwrap();
    polls(&s, 5);
    assert_eq!(rows_of(&s).len(), 30, "with nothing on its way");
    assert!(!logged(&s, "K9ONE"), "premise: not saved");
    drop(deleted(&s, &gone));
    drop(comment(&s, edited, "edited while away"));
    polls(&s, 10);
    assert_eq!(rows_of(&s).len(), 30, "with changes on their way");
    let kept = waiting_text();
    assert!(kept.contains("K9ONE") && !kept.contains("K7ST"), "{kept}");
    let there = std::fs::read_to_string(at.join(LOG_FILE_NAME)).unwrap();
    assert_eq!(there, other, "and the other log is as it was");
    std::fs::remove_file(at.join(LOG_FILE_NAME)).unwrap();
    returns(&at, &away);
    assert!(soon(|| {
        polls(&s, 1);
        std::fs::read_to_string(at.join(LOG_FILE_NAME))
            .unwrap()
            .contains("edited while away")
    }));
    let calls = in_the_file(&at);
    assert_eq!((times_in(&at, "K9ONE"), calls.len()), (1, 30), "{calls:?}");
    assert!(!calls.contains(&gone), "the deleted one stays deleted");
}

/// ⛔ What waited is brought in while the folder refuses it, and the operator deletes it: no later
/// look, not even at a file that could not be removed, and no later start brings it back.
#[cfg(unix)]
#[test]
fn a_contact_deleted_after_it_was_brought_in_stays_deleted() {
    use std::os::unix::fs::PermissionsExt;
    for looks_again in [true, false] {
        let name = if looks_again { "look" } else { "start" };
        let (at, away) = cut_off_while_away(name, &["K9ONE"]);
        returns(&at, &away);
        let s = Session::in_a_file(&at);
        let mode = |d, f| {
            let set = |p: &Path, m| std::fs::set_permissions(p, std::fs::Permissions::from_mode(m));
            set(&at, d).and(set(&at.join(LOG_FILE_NAME), f)).unwrap();
        };
        mode(0o500, 0o400);
        let waited = waiting_text();
        bring_in_waiting(&s.e, &base());
        assert!(waiting_text().contains("K9ONE"), "on this computer");
        let d = deleted(&s, "K9ONE");
        mode(0o700, 0o600);
        assert!(soon(|| {
            polls(&s, 1);
            !crate::engine_lock(&s.e)
                .log_file_writer()
                .unwrap()
                .status()
                .pending()
        }));
        drop(d);
        assert_eq!(times_in(&at, "K9ONE"), 0, "control: deleted");
        if looks_again {
            bring_in_waiting(&s.e, &base());
            assert_eq!(times_in(&at, "K9ONE"), 0, "at the next look");
            let again = tempo_app::logwrite::bring_in(&s.e, &waited).unwrap();
            assert_eq!(again.added, 0, "from a file that is still there");
        }
        drop(s);
        let s = Session::in_a_file(&at);
        bring_in_waiting(&s.e, &base());
        assert_eq!(times_in(&at, "K9ONE"), 0, "at the next start: {name}");
    }
}

/// ⛔ The log was copied from one network folder to another, `log.adi` alone in both. A contact of
/// the copy deleted since does not come back from the old folder; one logged there since comes.
#[test]
fn a_contact_deleted_after_a_copy_between_shares_stays_deleted() {
    let (old, _, s) = on_a_share("old-share");
    drop(s);
    let new = folder("new-share");
    put(&old, &new);
    let new = new.canonicalize().unwrap();
    note_choice(&base(), &new, Some(&old), 1_000_000);
    let s = Session::in_a_file(&new);
    let gone = rows_of(&s)[4].call.clone();
    deleted(&s, &gone)
        .wait(std::time::Duration::from_secs(20))
        .unwrap();
    let look = || carry_over(&s.e, &base(), &new, 1_000_100).expect("looked");
    assert_eq!(look(), 0);
    assert_eq!(times_in(&new, &gone), 0, "at the next look");
    let mut later = tempo_core::logbook::parse_adif(&adif("K2AFTER", "060606")).remove(0);
    later.id = Some("0000da51:0000000000000abc:2".parse().expect("an id"));
    let mut text = std::fs::read_to_string(old.join(LOG_FILE_NAME)).unwrap();
    text += &tempo_core::logbook::adif_record_own_log(&later);
    std::fs::write(old.join(LOG_FILE_NAME), text).unwrap();
    assert_eq!((look(), look()), (1, 0));
    assert_eq!((times_in(&new, "K2AFTER"), times_in(&new, &gone)), (1, 0));
}

/// ⛔ Two contacts that name no time of day, or no second, are not known to be one: both are in the
/// log. One that is there already is set aside, and the screen says where.
#[test]
fn what_waits_is_set_aside_only_when_it_is_surely_there_and_is_said() {
    let row = |c: &str, more: &str| {
        format!("<CALL:5>{c}<QSO_DATE:8>20260102<BAND:3>20m<MODE:2>CW{more}<EOR>\n")
    };
    let minute = "<TIME_ON:4>0505";
    let park = |n| format!("{minute}<SIG:4>POTA<SIG_INFO:7>US-000{n}");
    let second = "<TIME_ON:6>050507";
    for (name, mine, theirs, both) in [
        (
            "morning",
            "<COMMENT:7>morning".into(),
            "<COMMENT:7>evening".into(),
            true,
        ),
        ("parks", park(1), park(2), true),
        ("minute", minute.into(), minute.into(), false),
        (
            "second",
            format!("{second}<COMMENT:2>me"),
            second.into(),
            false,
        ),
    ] {
        let (at, away, s) = on_a_share(name);
        drops(&at, &away);
        let mine = row("K9ONE", &mine);
        assert_eq!(
            tempo_app::logwrite::import_adif(&s.e, &mine).0.unwrap().0,
            1
        );
        assert!(soon(|| waiting_text().contains("K9ONE")));
        drop(s);
        returns(&at, &away);
        let mut text = std::fs::read_to_string(at.join(LOG_FILE_NAME)).unwrap();
        text += &row("K9ONE", &theirs);
        std::fs::write(at.join(LOG_FILE_NAME), text).unwrap();
        let s = Session::in_a_file(&at);
        bring_in_waiting(&s.e, &base());
        assert_eq!(times_in(&at, "K9ONE"), 1 + usize::from(both), "{name}");
        assert_eq!(waiting_text().contains("K9ONE"), !both, "{name}: kept");
        let said = |k: &tempo_core::keep_aside::Kept| {
            k.store == "contactsInLog" && k.path.starts_with(base()) && k.path.exists()
        };
        let said = tempo_core::keep_aside::kept().iter().any(said);
        assert_eq!(said, !both, "{name}: said on the screen");
        drop(s);
        let _ = std::fs::remove_dir_all(base().join(WAITING_DIR));
    }
}

/// ⛔ The first contact of a new log waits, and names no other contact to know its log by. A log with
/// contacts that stands in the folder at the next start does not get it; the new one does.
#[test]
fn the_first_contact_of_a_new_log_goes_into_no_other() {
    let (at, away) = (folder("first"), folder("first-away"));
    std::fs::create_dir_all(&at).unwrap();
    let at = at.canonicalize().unwrap();
    std::fs::write(at.join(LOG_FILE_NAME), tempo_core::logbook::adif_header()).unwrap();
    let s = Session::in_a_file(&at);
    drops(&at, &away);
    assert!(!logged(&s, "K9ONE"), "premise");
    assert!(soon(|| waiting_text().contains("K9ONE")));
    drop(s);
    std::fs::write(at.join(LOG_FILE_NAME), adif("K7STB", "030303")).unwrap();
    let s = Session::in_a_file(&at);
    bring_in_waiting(&s.e, &base());
    drop(s);
    assert_eq!(in_the_file(&at), ["K7STB"]);
    assert!(waiting_text().contains("K9ONE"));
    std::fs::rename(&at, folder("first-other")).unwrap();
    std::fs::rename(&away, &at).unwrap();
    let s = Session::in_a_file(&at);
    bring_in_waiting(&s.e, &base());
    assert_eq!(in_the_file(&at), ["K9ONE"]);
    assert_eq!(waiting_text(), "");
}
