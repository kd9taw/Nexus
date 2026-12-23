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
    Memory::change(&base(), |m| m.carry.as_mut().unwrap().after = Some(0));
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
    Memory::change(&base(), |m| m.carry.as_mut().unwrap().after = Some(0));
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
