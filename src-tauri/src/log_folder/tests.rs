//! The ways into a start whose log is gone, each through what the launch itself asks.

use super::*;
use tempo_app::engine::Engine;
use tempo_core::logbook::migrate::database_path;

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
    assert_eq!(why(), None, "Try again opens it");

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
