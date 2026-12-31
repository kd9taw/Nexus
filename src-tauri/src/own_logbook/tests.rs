use super::*;
use std::collections::BTreeMap;
use tempo_app::engine::Engine;
use tempo_core::logbook::migrate::database_path;

const EVENT: Option<&str> = Some("EVENT-2026");
const LOG: &str = "<CALL:4>W1AW<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20261201<TIME_ON:6>120000<EOR>\n";

/// Every profile's folder, with the station's log in the default one's.
fn root(name: &str) -> PathBuf {
    let root = crate::test_dirs::root().join(name);
    std::fs::create_dir_all(root.join("tempo")).unwrap();
    std::fs::write(root.join("tempo/log.adi"), LOG).unwrap();
    std::fs::write(root.join("tempo/settings.json"), "{}").unwrap();
    root
}

fn own_folder(root: &Path) -> PathBuf {
    root.join("tempo-EVENT-2026/logbook")
}

/// Every file under `dir` with its bytes, and every folder.
fn picture(dir: &Path) -> BTreeMap<PathBuf, Option<Vec<u8>>> {
    let mut seen = BTreeMap::new();
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = e.path();
        if path.is_dir() {
            seen.extend(picture(&path));
            seen.insert(path, None);
        } else {
            let bytes = std::fs::read(&path).unwrap();
            seen.insert(path, Some(bytes));
        }
    }
    seen
}

/// A profile whose own logbook has been opened, and holds a contact.
fn kept(name: &str) -> PathBuf {
    let root = root(name);
    choose(&root, EVENT, None, true).expect("turned on");
    let log = resolve(&root, EVENT, None);
    assert_eq!(log.stop, None);
    prepare(&log).expect("made ready");
    std::fs::write(log.folder.join("log.adi"), LOG).unwrap();
    log_opened(&log).expect("noted");
    root
}

fn station(root: &Path) -> LogInUse {
    LogInUse {
        folder: root.join("tempo"),
        own: None,
        stop: None,
    }
}

/// ⛔ What must hold of every launch that stops: the reason names the cause, and nothing that asks
/// for the folder is told the station's.
#[track_caller]
fn stops(root: &Path, log: LogInUse, names: &str) {
    let why = log.stop.expect("the launch stops");
    assert!(why.contains(names), "`{names}` is not in: {why}");
    assert_ne!(log.folder, root.join("tempo"));
}

#[test]
fn a_hand_named_profile_opens_its_own_logbook_from_the_next_start_once_told_to() {
    let root = root("on-off");
    assert_eq!(resolve(&root, EVENT, None), station(&root), "as it was");
    choose(&root, EVENT, None, true).expect("turned on");
    let own = LogInUse {
        folder: own_folder(&root),
        own: Some("EVENT-2026".into()),
        stop: None,
    };
    assert_eq!(resolve(&root, EVENT, None), own);
    choose(&root, EVENT, None, false).expect("turned off");
    assert_eq!(resolve(&root, EVENT, None), station(&root));
}

/// The station's windows open the station's log whatever is planted beside them.
#[test]
fn the_main_and_radio_windows_never_read_a_choice() {
    let root = root("station-windows");
    let elsewhere = root.join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    for chosen in [None, Some(elsewhere.clone())] {
        if let Some(folder) = &chosen {
            crate::write_data_dir_pointer_in(&root.join("tempo"), folder).unwrap();
        }
        let expected = chosen.unwrap_or(root.join("tempo"));
        for profile in [None, Some("r0"), Some("r1"), Some("r17")] {
            let dir = root.join(profile_dir_name(profile));
            std::fs::create_dir_all(dir.join(FOLDER)).unwrap();
            for choice in [r#"{"on":true}"#, r#"{"on":true,"kept":true}"#, "{ torn"] {
                std::fs::write(dir.join(CHOICE), choice).unwrap();
                std::fs::write(dir.join(FOLDER).join(MARK), r#"{"profile":"r0"}"#).unwrap();
                let log = resolve(&root, profile, None);
                assert_eq!(log.folder, expected, "{profile:?} {choice}");
                assert_eq!((log.own, log.stop), (None, None), "{profile:?} {choice}");
            }
            assert!(choose(&root, profile, None, true).is_err(), "{profile:?}");
        }
        // Control: the same choice in a hand-named profile's folder is read.
        choose(&root, EVENT, None, true).unwrap();
        assert_eq!(resolve(&root, EVENT, None).folder, own_folder(&root));
    }
}

/// Turning it on or off touches the choice and nothing else, on either side; the first start makes
/// the folder and its mark.
#[test]
fn the_choice_creates_moves_copies_and_deletes_nothing() {
    let root = kept("touches-nothing");
    let choice = root.join("tempo-EVENT-2026").join(CHOICE);
    let but_the_choice = || {
        let mut seen = picture(&root);
        seen.remove(&choice);
        seen.remove(&note_of(&root, "EVENT-2026"));
        seen
    };
    let before = but_the_choice();
    assert!(before.len() >= 6, "control: the picture sees the files");
    for on in [false, true, true, false, true] {
        choose(&root, EVENT, None, on).unwrap();
        assert_eq!(but_the_choice(), before, "turned {on}");
    }

    let root = self::root("first-start");
    let station = picture(&root.join("tempo"));
    choose(&root, EVENT, None, true).unwrap();
    assert!(!own_folder(&root).exists(), "nothing until the first start");
    prepare(&resolve(&root, EVENT, None)).unwrap();
    let made: Vec<_> = picture(&own_folder(&root)).into_keys().collect();
    assert_eq!(made, [own_folder(&root).join(MARK)]);
    assert_eq!(picture(&root.join("tempo")), station);
}

/// ⛔ Fail closed: every way the own logbook can fail to open stops the launch.
#[test]
fn an_own_logbook_that_cannot_be_opened_stops_the_launch() {
    // The variable names another folder for this start.
    let root = kept("variable-too");
    let elsewhere = root.join("elsewhere");
    stops(
        &root,
        resolve(&root, EVENT, Some(elsewhere.clone())),
        "NEXUS_DATA_DIR",
    );
    assert!(!elsewhere.exists());
    choose(&root, EVENT, None, false).unwrap();
    assert!(choose(&root, EVENT, Some(elsewhere.clone()), true).is_err());
    // Control: with the choice off the variable is obeyed, as before.
    assert_eq!(
        resolve(&root, EVENT, Some(elsewhere.clone())).folder,
        elsewhere
    );

    // The choice cannot be read.
    let root = kept("choice-torn");
    let choice = root.join("tempo-EVENT-2026").join(CHOICE);
    for torn in ["", "{\"on\":tr", "[]", "null"] {
        std::fs::write(&choice, torn).unwrap();
        stops(&root, resolve(&root, EVENT, None), CHOICE);
        assert!(choose(&root, EVENT, None, true).is_err());
    }
    std::fs::remove_file(&choice).unwrap();
    std::fs::create_dir(&choice).unwrap();
    stops(&root, resolve(&root, EVENT, None), CHOICE);

    // The folder cannot be made: something else has its name.
    let root = self::root("no-folder");
    choose(&root, EVENT, None, true).unwrap();
    std::fs::write(own_folder(&root), "a file").unwrap();
    let log = resolve(&root, EVENT, None);
    let why = log.stop.clone().or_else(|| prepare(&log).err());
    stops(&root, LogInUse { stop: why, ..log }, "logbook");
}

#[cfg(unix)]
#[test]
fn an_own_folder_that_cannot_be_written_stops_the_launch() {
    use std::os::unix::fs::PermissionsExt as _;
    let root = kept("read-only");
    let folder = own_folder(&root);
    let set =
        |mode| std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(mode)).unwrap();
    set(0o555);
    let log = resolve(&root, EVENT, None);
    let made = prepare(&log);
    set(0o755);
    assert_eq!(log.folder, folder);
    let why = made.expect_err("the launch stops");
    assert!(why.contains(&folder.display().to_string()), "{why}");
    prepare(&log).expect("control: the same folder, writable");
}

/// ⛔ A log that was there and is gone is never replaced by an empty one.
#[test]
fn an_own_log_that_is_missing_stops_the_launch() {
    let root = kept("log-gone");
    let folder = own_folder(&root);
    let away = root.join("away");
    std::fs::rename(&folder, &away).unwrap();
    stops(&root, resolve(&root, EVENT, None), "EVENT-2026");
    // The folder without its log, and with an empty one, is no better.
    std::fs::create_dir(&folder).unwrap();
    std::fs::copy(away.join(MARK), folder.join(MARK)).unwrap();
    stops(&root, resolve(&root, EVENT, None), "EVENT-2026");
    std::fs::write(folder.join("log.adi"), "").unwrap();
    stops(&root, resolve(&root, EVENT, None), "EVENT-2026");
    // Turning it on again is refused for the same reason, and off still works.
    choose(&root, EVENT, None, false).unwrap();
    assert!(choose(&root, EVENT, None, true).is_err());
    // Back in its place, it opens; also when only the log came back from a backup.
    std::fs::copy(away.join("log.adi"), folder.join("log.adi")).unwrap();
    choose(&root, EVENT, None, true).expect("the log is back");
    std::fs::remove_file(folder.join(MARK)).unwrap();
    let log = resolve(&root, EVENT, None);
    assert_eq!(log.stop, None);
    prepare(&log).unwrap();
    assert_eq!(owner(&folder).as_deref(), Some("EVENT-2026"));

    // A new one is begun only on purpose, by the words the refusal gives.
    std::fs::rename(&folder, root.join("away-again")).unwrap();
    std::fs::write(root.join("tempo-EVENT-2026").join(CHOICE), r#"{"on":true}"#).unwrap();
    assert_eq!(resolve(&root, EVENT, None).stop, None);
}

/// The choice file lost beside an own logbook: the logbook says what it was.
#[test]
fn a_lost_choice_does_not_send_contacts_to_the_stations_log() {
    let root = kept("choice-lost");
    std::fs::remove_file(root.join("tempo-EVENT-2026").join(CHOICE)).unwrap();
    let log = resolve(&root, EVENT, None);
    assert_eq!((log.folder, log.stop), (own_folder(&root), None));
    // …and it is still one whose log cannot go missing.
    std::fs::remove_file(own_folder(&root).join("log.adi")).unwrap();
    stops(&root, resolve(&root, EVENT, None), "EVENT-2026");
}

/// ⛔ A marked folder opens for its profile's choice alone, whatever road leads there.
#[test]
fn another_nexus_aimed_at_an_own_logbook_does_not_start_and_settings_refuse_the_folder() {
    let root = kept("marked");
    let base = root.join("tempo");
    let folder = own_folder(&root);
    let aimed = |profile| {
        let by_variable = resolve(&root, profile, Some(folder.clone()));
        crate::write_data_dir_pointer_in(&base, &folder).unwrap();
        let by_choice = resolve(&root, profile, None);
        crate::clear_data_dir_pointer_in(&base).unwrap();
        [by_variable, by_choice]
    };
    let take =
        || crate::apply_data_folder(&base, &base, &folder, false, None, None, None).map(|_| ());
    let everyone = [None, Some("r0"), Some("OTHER")];
    let before = picture(&folder);
    for profile in everyone {
        // Said to somebody with no Settings to go to: Nexus is not running.
        for (log, way_out) in aimed(profile)
            .into_iter()
            .zip(["NEXUS_DATA_DIR", "data-dir.json"])
        {
            assert!(log.stop.as_ref().unwrap().contains(way_out), "{log:?}");
            stops(&root, log, "EVENT-2026");
        }
    }
    assert!(take()
        .expect_err("Settings refuses it")
        .contains("EVENT-2026"));
    // A mark that cannot be read is a mark.
    std::fs::write(folder.join(MARK), "{ torn").unwrap();
    for log in aimed(None) {
        stops(&root, log, "another profile");
    }
    assert!(take().is_err());
    std::fs::write(
        folder.join(MARK),
        before[&folder.join(MARK)].as_ref().unwrap(),
    )
    .unwrap();
    assert_eq!(picture(&folder), before, "looked at, and not touched");

    // Another profile's own logbook, copied into this one's place, is not this one's.
    let theirs = root.join("tempo-OTHER");
    std::fs::create_dir_all(theirs.join(FOLDER)).unwrap();
    for file in [MARK, "log.adi"] {
        std::fs::copy(folder.join(file), theirs.join(FOLDER).join(file)).unwrap();
    }
    std::fs::write(theirs.join(CHOICE), r#"{"on":true,"kept":true}"#).unwrap();
    stops(&root, resolve(&root, Some("OTHER"), None), "EVENT-2026");

    // Control: the same folder without the mark opens, and Settings takes it.
    std::fs::remove_file(folder.join(MARK)).unwrap();
    for profile in everyone {
        if profile == Some("OTHER") {
            continue; // it has a choice of its own now
        }
        for log in aimed(profile) {
            assert_eq!((log.folder, log.stop), (folder.clone(), None));
        }
    }
    take().expect("control: an unmarked folder is taken");
}

/// The place an own logbook goes is somebody else's already: it is neither taken nor marked.
#[test]
fn an_own_logbook_never_takes_over_a_log_that_is_there() {
    let root = root("taken");
    let folder = own_folder(&root);
    std::fs::create_dir_all(&folder).unwrap();
    // The station's folder, chosen before, still empty.
    crate::write_data_dir_pointer_in(&root.join("tempo"), &folder).unwrap();
    assert!(choose(&root, EVENT, None, true).is_err());
    crate::clear_data_dir_pointer_in(&root.join("tempo")).unwrap();
    // A log nobody marked.
    std::fs::write(folder.join("log.adi"), LOG).unwrap();
    assert!(choose(&root, EVENT, None, true).is_err());
    assert_eq!(
        resolve(&root, EVENT, None),
        station(&root),
        "nothing chosen"
    );
    // Put there after the choice and before the first start.
    std::fs::remove_file(folder.join("log.adi")).unwrap();
    choose(&root, EVENT, None, true).expect("control: an empty folder is taken");
    std::fs::write(folder.join("log.adi"), LOG).unwrap();
    stops(&root, resolve(&root, EVENT, None), "did not make");
}

/// A session that could not open the database keeps the log in `log.adi`, which it writes with its
/// first contact: there is one from the start all the same, so that it can be missed.
#[test]
fn an_own_logbook_kept_in_log_adi_alone_is_there_before_its_first_contact() {
    let root = root("adi-alone");
    choose(&root, EVENT, None, true).unwrap();
    let log = resolve(&root, EVENT, None);
    prepare(&log).unwrap();
    let file = log.folder.join("log.adi");
    let mut eng = Engine::new("K2DEF", "FN31", 0);
    let network = Some("an NFS share".to_string());
    let opened = crate::open_logbook_store(&file, network, &mut |_| {});
    crate::adopt_logbook(&mut eng, &file, opened).unwrap();
    assert!(eng.log_on_file(), "premise");
    log_opened(&log).unwrap();
    drop(eng);
    assert_eq!(resolve(&root, EVENT, None).stop, None, "it opens again");
    std::fs::remove_file(&file).unwrap();
    stops(&root, resolve(&root, EVENT, None), "EVENT-2026");
}

const CHILD: &str = "NEXUS_OWN_LOGBOOK_CHILD";

/// The child of the test below, started as `EVENT-2026`: the launch's own steps on the launch's own
/// paths, with the choice on or off, and one contact logged.
fn log_one_contact(own: bool) {
    let root = config_base();
    std::fs::create_dir_all(root.join("tempo")).unwrap();
    std::fs::write(root.join("tempo/log.adi"), LOG).unwrap();
    let station = picture(&root);
    if own {
        // What the command does, before this thread first asks which log is in use: a start of its
        // own, as the next one is.
        choose(&root, active_profile(), None, true).expect("turned on");
    }
    let log = crate::log_in_use();
    prepare(&log).unwrap();
    let file = crate::logbook_path();
    let opened = crate::open_logbook_store(&file, None, &mut |_| {});
    let mut eng = Engine::new("K2DEF", "FN31", 0);
    crate::adopt_logbook(&mut eng, &file, opened).unwrap();
    log_opened(&log).unwrap();
    let mut contact = {
        let mut l = tempo_core::logbook::Logbook::new();
        l.import_adif(&LOG.replace("W1AW", "K9EV"));
        tempo_core::logbook::QsoRecord::clone(&l.records()[0])
    };
    contact.id = None;
    eng.log_qso(contact);
    eng.flush_log_store(std::time::Duration::from_secs(60))
        .expect("on disk");
    drop(eng);

    let own_log = std::fs::read_to_string(own_folder(&root).join("log.adi")).unwrap_or_default();
    let station_log = std::fs::read_to_string(root.join("tempo/log.adi")).unwrap();
    if own {
        assert!(own_log.contains("K9EV"), "in the own log: {own_log}");
        assert!(!own_log.contains("W1AW"), "which began empty: {own_log}");
        assert!(database_path(&own_folder(&root).join("log.adi")).is_file());
        for (file, bytes) in station {
            let now = file.is_file().then(|| std::fs::read(&file).unwrap());
            assert_eq!(now, bytes, "{}", file.display());
        }
        assert_eq!(
            picture(&root.join("tempo")).len(),
            1,
            "the station's folder holds its log.adi and nothing new"
        );
        assert!(resolve(&root, EVENT, None).stop.is_none(), "it opens again");
    } else {
        assert!(station_log.contains("K9EV"), "control: the station's log");
        assert!(!own_folder(&root).exists());
    }
}

/// A contact logged in a window with its own logbook is in that log, and the station's folder is
/// what it was, byte for byte. The profile is read once per process, so each case is a child.
#[test]
fn a_contact_goes_into_the_own_logbook_and_the_stations_does_not_change() {
    if let Ok(own) = std::env::var(CHILD) {
        log_one_contact(own == "own");
        return;
    }
    in_a_window_of_its_own("a_contact_goes_into_the_own_logbook_and_the_stations_does_not_change");
}

/// Run `test` in a process started as `EVENT-2026`, on its own logbook and on the station's: the
/// profile is read once per process.
fn in_a_window_of_its_own(test: &str) {
    for own in ["own", "station"] {
        let exe = std::env::current_exe().expect("test exe");
        let out = tempo_core::process::command(exe)
            .args([
                "--exact",
                &format!("own_logbook::tests::{test}"),
                "--nocapture",
            ])
            .env(CHILD, own)
            .env("NEXUS_PROFILE", "EVENT-2026")
            .env_remove("NEXUS_DATA_DIR")
            .output()
            .expect("re-run this test binary");
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(
            out.status.success() && stdout.contains("1 passed"),
            "{own}: {stdout}\n{}",
            String::from_utf8_lossy(&out.stderr)
        );
    }
}

/// A contact made on the log that is open is not carried over to the other one.
#[test]
fn the_choice_waits_for_a_contact_that_is_not_logged_yet() {
    std::fs::create_dir_all(config_base().join("tempo")).unwrap();
    std::fs::write(crate::pending_qso_path(), "[]").unwrap();
    let why = set_own_logbook(true).expect_err("refused");
    assert!(why.contains("waiting to be logged"), "{why}");
}

/// The launch: the stop comes before anything looks at a log or takes a lock, the folder is made
/// ready only by the copy that goes on, and the log is noted before anything can log a contact.
#[test]
fn the_launch_stops_before_it_opens_anything() {
    let src = include_str!("../lib.rs");
    let body = |sig: &str| {
        let from = &src[src.find(sig).expect("there")..];
        &from[..from.find("\n}\n").expect("ends")]
    };
    let at = |text: &str, what: &str| text.find(what).unwrap_or_else(|| panic!("`{what}`"));
    let run = body("\npub fn run() {");
    let stop = at(run, "if let Some(why) = &log_in_use.stop {");
    let made = at(run, "own_logbook::prepare(&log_in_use)");
    assert!(run[stop..made].contains("return;"));
    for later in [
        "converting_elsewhere(&logbook_path())",
        "hold_profile_lock()",
        "Settings::load(",
        "shared_data_dir()",
    ] {
        assert!(stop < at(run, later), "the stop comes before `{later}`");
    }
    assert!(at(run, "one_copy::ask_forward(") < made);
    assert!(made < at(run, "Settings::load("));
    let start = body("\nfn start_on_the_logbook(");
    let noted = at(start, "own_logbook::log_opened(&log_in_use())?;");
    assert!(at(start, "adopted?;") < noted);
    for later in ["resume_field_day(", "PICKER_HELD_RADIO.hold_or_start("] {
        assert!(noted < at(start, later), "noted before `{later}`");
    }
    // One program for an own logbook: its second start opens nothing.
    assert!(run.contains("ProfileLock::HeldElsewhere && own_logbook::one_program() {"));
    assert!(run.contains("ProfileLock::Held && own_logbook::answers_a_second_start() {"));
}

/// Settings that send to every service, as a copy of the main window's may, with accounts named.
fn sending() -> Settings {
    Settings {
        qrz_username: "K2DEF".into(),
        lotw_auto_upload: true,
        qrz_logbook_upload: true,
        qrz_auto_sync: true,
        clublog_upload: true,
        eqsl_upload: true,
        hrdlog_upload: true,
        wrl_upload: true,
        cloudlog_upload: true,
        n3fjp_upload: true,
        n3fjp_host: "127.0.0.1".into(),
        n1mm_upload: true,
        n1mm_addr: "127.0.0.1".into(),
        hrd_logging: true,
        wsjtx_udp: true,
        dxkeeper_host: "127.0.0.1".into(),
        adif_tcp_host: "127.0.0.1".into(),
        ..Settings::default()
    }
}

fn silent() -> serde_json::Value {
    let mut s = sending();
    s.send_nothing_by_itself();
    serde_json::to_value(&s).unwrap()
}

/// One launch of `profile` with settings that send everywhere: did they stay so?
fn sends_after_a_launch(root: &Path, profile: Option<&str>, seeded: bool) -> bool {
    let mut settings = sending();
    let mut saved = None;
    let done = settle(root, profile, seeded, &mut settings, |s| {
        saved = Some(serde_json::to_value(s).unwrap());
        Ok(())
    })
    .expect("settled");
    let now = serde_json::to_value(&settings).unwrap();
    if done {
        assert_eq!(now, silent(), "every one of them off, and nothing else");
        assert_eq!(saved, Some(now), "and saved so");
        assert_eq!(settings.qrz_username, "K2DEF", "the login is as it was");
        return false;
    }
    assert_eq!(saved, None);
    assert_eq!(now, serde_json::to_value(sending()).unwrap());
    true
}

/// ⛔ The profile's settings are a copy of the station's, and the logins the computer's: the first
/// start on the logbook changed to sends nothing on by itself.
#[test]
fn nothing_is_sent_by_itself_from_the_first_start_on_another_logbook() {
    let root = root("uploads");
    let sends = |seeded| sends_after_a_launch(&root, EVENT, seeded);
    assert!(sends(true), "a profile that never chose is left alone");
    // Changed and changed back before any start: nothing changed.
    choose(&root, EVENT, None, true).unwrap();
    choose(&root, EVENT, None, false).unwrap();
    assert!(sends(false));
    choose(&root, EVENT, None, true).unwrap();
    assert!(!sends(false), "the first start");
    assert!(sends(false), "what the operator turned on since stays on");
    choose(&root, EVENT, None, true).unwrap();
    assert!(sends(false), "also when the choice is made again");
    // The settings file gone: the launch copies the station's again.
    assert!(!sends(true));
    // Opened, and back to the station's logbook: what was turned on was for the event's.
    let log = resolve(&root, EVENT, None);
    prepare(&log).unwrap();
    log_opened(&log).unwrap();
    assert!(sends(false), "noting the log does not switch anything");
    choose(&root, EVENT, None, false).unwrap();
    assert!(!sends(false));
    assert!(sends(false));

    // A choice written by hand, as the missing log's message says, and one that was lost.
    let choice = root.join("tempo-EVENT-2026").join(CHOICE);
    std::fs::write(&choice, r#"{"on":true}"#).unwrap();
    assert!(!sends(false));
    std::fs::remove_file(&choice).unwrap();
    assert!(!sends(false));
    assert!(sends(false));

    // The station's own windows, whatever is planted beside them.
    for profile in [None, Some("r0"), Some("r1")] {
        let dir = root.join(profile_dir_name(profile));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(CHOICE), r#"{"on":true}"#).unwrap();
        assert!(sends_after_a_launch(&root, profile, true), "{profile:?}");
    }
}

#[test]
fn uploads_that_cannot_be_saved_as_off_are_off_and_switched_off_again_next_time() {
    let root = root("uploads-unsaved");
    choose(&root, EVENT, None, true).unwrap();
    let mut settings = sending();
    let full = |_: &Settings| Err(std::io::Error::other("the disk is full"));
    settle(&root, EVENT, false, &mut settings, full).expect_err("not kept");
    assert_eq!(serde_json::to_value(&settings).unwrap(), silent());
    assert!(
        !sends_after_a_launch(&root, EVENT, false),
        "and the next start"
    );

    // Nor from a start that cannot read the choice.
    let dir = root.join(profile_dir_name(EVENT));
    std::fs::write(dir.join(CHOICE), "not a choice").unwrap();
    let mut settings = sending();
    settle(&root, EVENT, false, &mut settings, |_| Ok(())).expect_err("not read");
    assert_eq!(serde_json::to_value(&settings).unwrap(), silent());
}

/// A backup and a reset, and what serves the station, in a window on its own logbook (`own`) and in
/// the same profile on the station's: the child of the test below.
fn share_and_restore(own: bool) {
    let root = config_base();
    std::fs::create_dir_all(root.join("tempo")).unwrap();
    if own {
        choose(&root, active_profile(), None, true).unwrap();
    }
    assert_eq!(crate::log_in_use().own.is_some(), own);
    assert_eq!(
        shares_nothing(),
        if own { Err("ownLogbook") } else { Ok(()) }
    );

    let engine: crate::SharedEngine =
        std::sync::Arc::new(std::sync::Mutex::new(Engine::new("K2DEF", "FN31", 0)));
    let mut here = tempo_app::engine::engine_lock(&engine).settings().clone();
    here.send_nothing_by_itself();
    here.eqsl_upload = true;
    tempo_app::engine::engine_lock(&engine).apply_settings(here);
    let bundle = serde_json::json!({
        "kind": "nexus-settings-backup",
        "schema": 1,
        "settings": sending(),
        "uiState": {},
    });
    crate::restore_settings_bundle(
        &engine,
        bundle.to_string(),
        Default::default,
        |_| true,
        |_| Ok(false),
    )
    .map(|_| ())
    .expect("restored");
    let s = tempo_app::engine::engine_lock(&engine).settings().clone();
    assert_eq!(s.qrz_username, "K2DEF", "control: the backup landed");
    assert!(s.eqsl_upload, "on here and in the backup");
    let came_on = [
        s.lotw_auto_upload,
        s.qrz_logbook_upload,
        s.clublog_upload,
        s.hrdlog_upload,
        s.wrl_upload,
        s.cloudlog_upload,
        s.n3fjp_upload,
        s.n1mm_upload,
        s.hrd_logging,
        !s.dxkeeper_host.is_empty(),
    ];
    assert_eq!(came_on, [!own; 10]);
}

#[test]
fn a_backup_starts_nothing_in_a_window_on_its_own_logbook() {
    if let Ok(own) = std::env::var(CHILD) {
        share_and_restore(own == "own");
        return;
    }
    in_a_window_of_its_own("a_backup_starts_nothing_in_a_window_on_its_own_logbook");
}

/// Remote not started: nothing runs, every press is refused with the reason, the quit waits for
/// nothing.
#[test]
fn remote_that_is_not_offered_refuses_every_press_and_says_why() {
    use crate::remote_service::{Action, Origin, Service};
    let remote = Service::not_started("ownLogbook");
    let status = serde_json::to_value(remote.status().unwrap()).unwrap();
    assert_eq!(status["error"], "ownLogbook");
    assert_eq!(status["phase"], "unpaired");
    assert!(
        status.get("lan").is_none(),
        "nothing on this network either"
    );
    let runtime = tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap();
    for origin in [Origin::Shack, Origin::Stream] {
        for action in [Action::Enable {}, Action::Refresh {}, Action::Forget {}] {
            let said = runtime.block_on(remote.press(origin, action)).map(|_| ());
            assert_eq!(said, Err("ownLogbook"));
        }
    }
    assert!(remote.saved(std::time::Duration::ZERO));
}

/// Every road by which this computer shares as the station asks [`shares_nothing`] first, before it
/// reads a key; and the launch settles the switches before anything reads one.
#[test]
fn every_road_that_shares_as_the_station_asks_first() {
    let src = include_str!("../lib.rs");
    let body = |sig: &str| {
        let from = &src[src.find(sig).unwrap_or_else(|| panic!("`{sig}`"))..];
        &from[..from.find("\n}\n").expect("ends")]
    };
    for (road, first) in [
        ("\nfn start_shared_log_lane(", "sharelog::overview("),
        ("\nasync fn log_to_station(", "Stations::new("),
        ("\nasync fn share_station_log(", "sharelog::start_home("),
        ("\nfn remote_service_for(", "Service::new("),
    ] {
        let road_body = body(road);
        let asked = road_body.find("own_logbook::shares_nothing()");
        let asked = asked.unwrap_or_else(|| panic!("`{road}` asks"));
        assert!(asked < road_body.find(first).expect("does it"), "`{road}`");
    }
    let start = body("\nfn start_on_the_logbook(");
    let resumed = start.find("sharelog::resume(").expect("resumed");
    assert!(start[..resumed].contains("if own_logbook::shares_nothing().is_ok() {"));
    // The only starts there are: one that is added must ask too.
    for only in [
        "sharelog::client::run(",
        "sharelog::join::join(",
        "sharelog::start_home(",
        "remote_service::Service::new(",
        "sharelog::resume(",
    ] {
        let code = src.lines().filter(|l| !l.trim_start().starts_with("//"));
        let calls = code.filter(|l| l.contains(only) && !l.contains('"'));
        assert_eq!(calls.count(), 1, "`{only}`");
    }

    let run = body("\npub fn run() {");
    let at = |what: &str| run.find(what).unwrap_or_else(|| panic!("`{what}`"));
    let settled = at("own_logbook::settle_the_launch(&mut settings, seeded);");
    assert!(at("let mut settings = Settings::load(") < settled);
    for later in ["move_upload_start_beside_the_log(", "launch_engine("] {
        assert!(settled < at(later), "settled before `{later}`");
    }
    for from_elsewhere in ["\nfn reset_settings(", "\nfn restore_settings_bundle("] {
        assert!(body(from_elsewhere).contains("own_logbook::hold_back("));
    }
}

/// ⛔ The profile's folder gone, or a link to a drive that is away: its shortcut stops and says so.
/// It never opens the station's log. A choice lost beside a log stops the same way.
#[test]
fn a_profile_whose_folder_is_away_does_not_open_the_stations_log() {
    let root = root("folder-away");
    choose(&root, EVENT, None, true).unwrap();
    let dir = root.join(profile_dir_name(EVENT));
    let away = root.join("away");
    std::fs::rename(&dir, &away).unwrap();
    stops(&root, resolve(&root, EVENT, None), "is not there");
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(root.join("no-such-drive"), &dir).unwrap();
        stops(&root, resolve(&root, EVENT, None), "is not there");
        std::fs::remove_file(&dir).unwrap();
    }
    // An empty folder made in its place is not the profile's either.
    std::fs::create_dir_all(&dir).unwrap();
    stops(&root, resolve(&root, EVENT, None), "is not there");
    std::fs::remove_dir(&dir).unwrap();

    std::fs::rename(&away, &dir).unwrap();
    assert_eq!(resolve(&root, EVENT, None).stop, None, "put back, it opens");
    // Back on the station's log, a folder that goes later takes nothing with it.
    choose(&root, EVENT, None, false).unwrap();
    std::fs::rename(&dir, &away).unwrap();
    assert_eq!(resolve(&root, EVENT, None), station(&root));
}

/// ⛔ What holds contacts not in the log yet is kept with the log they were made for: a window on
/// the other one neither offers them nor writes over them.
fn contacts_wait_with_their_log(own: bool) {
    let root = config_base();
    std::fs::create_dir_all(root.join("tempo")).unwrap();
    let mine = root.join("tempo-EVENT-2026");
    if own {
        choose(&root, active_profile(), None, true).unwrap();
    }
    let kept = if own { mine.join(FOLDER) } else { mine };
    for file in [
        crate::pending_qso_path(),
        crate::contest_held_uploads_path(),
        crate::activation_path(),
        crate::fd_backup_path(),
        crate::fd_backup_path_for("0123abcd"),
        crate::fd_event_journal_path("", ""),
    ] {
        assert_eq!(file.parent(), Some(kept.as_path()), "{}", file.display());
    }
    // Where the edit lock of the operator's own contests looks for their contacts.
    assert_eq!(crate::contest_journal_dir(), kept, "the edit lock");
}

#[test]
fn contacts_not_logged_yet_are_kept_with_the_log_they_were_made_for() {
    match std::env::var(CHILD) {
        Ok(child) => contacts_wait_with_their_log(child == "own"),
        Err(_) => in_a_window_of_its_own(
            "contacts_not_logged_yet_are_kept_with_the_log_they_were_made_for",
        ),
    }
}

/// ⛔ A second start of a profile whose window is open asks that window forward, whatever the choice
/// says by then: the open one may still work on the other logbook. One that never had a choice
/// opens a second window, as before.
#[test]
fn a_second_start_goes_by_the_open_window_whatever_was_chosen_since() {
    if std::env::var(CHILD).is_err() {
        return in_a_window_of_its_own(
            "a_second_start_goes_by_the_open_window_whatever_was_chosen_since",
        );
    }
    let root = config_base();
    std::fs::create_dir_all(root.join("tempo")).unwrap();
    assert!(answers_a_second_start());
    assert!(!one_program(), "control: never chosen");
    choose(&root, active_profile(), None, true).unwrap();
    choose(&root, active_profile(), None, false).unwrap();
    assert!(
        one_program(),
        "switched off while a window may still be open on it"
    );
}

/// Whose port is whose: every window that works on another logbook keeps the port its settings
/// name, open or not, and this one may have any other.
#[test]
fn a_port_that_brings_contacts_to_another_logbook_is_not_this_ones() {
    let root = root("ports");
    let taken = |port| taken_for_another(&root, "EVENT-2026", port);
    let says = |dir: &str, text: &str| {
        std::fs::create_dir_all(root.join(dir)).unwrap();
        std::fs::write(root.join(dir).join("settings.json"), text).unwrap();
    };
    assert!(taken(2239), "the main window's, on by default");
    assert!(!taken(2240));
    says("tempo-EVENT-2026", r#"{"freedvLogPort":2240}"#);
    assert!(!taken(2240), "its own");
    says("tempo-r1", r#"{"freedvLogPort":2240}"#);
    assert!(taken(2240), "a radio window's");
    says("tempo-r1", r#"{"freedvLog":false,"freedvLogPort":2240}"#);
    assert!(!taken(2240), "switched off there");
    says("tempo-CLUB", r#"{"freedvLogPort":2241}"#);
    assert!(taken(2241), "another profile's");
    says(
        "tempo",
        r#"{"freedvLog":false,"source":"companion","companionAddr":"127.0.0.1:2237"}"#,
    );
    assert!(
        taken(2237) && !taken(2239),
        "where the main window follows WSJT-X"
    );
}

/// The rule in a window on its own logbook, and on the station's, which has every port.
#[test]
fn a_window_on_its_own_logbook_takes_no_contact_meant_for_another() {
    let test = "a_window_on_its_own_logbook_takes_no_contact_meant_for_another";
    let Ok(child) = std::env::var(CHILD) else {
        return in_a_window_of_its_own(test);
    };
    std::fs::create_dir_all(config_base().join("tempo")).unwrap();
    if child == "own" {
        choose(&config_base(), active_profile(), None, true).unwrap();
    }
    let follow = Settings {
        companion_addr: "127.0.0.1:2239".into(),
        ..Settings::default()
    };
    let refused = child == "own";
    assert_eq!(port_of_another_logbook(2239).is_some(), refused);
    assert_eq!(may_follow(&follow).is_err(), refused);
    assert_eq!(port_of_another_logbook(2240), None);

    // A contact left on the other logbook: where it is.
    let dir = config_base().join("tempo-EVENT-2026");
    let there = if refused { dir } else { dir.join(FOLDER) };
    std::fs::create_dir_all(&there).unwrap();
    assert_eq!(get_own_logbook().unwrap().unwrap().waiting, None);
    let file = there.join("pending_qso.json");
    std::fs::write(&file, "[]").unwrap();
    let said = get_own_logbook().unwrap().unwrap().waiting;
    assert_eq!(said, Some(file.display().to_string()));

    let src = include_str!("../lib.rs");
    let launch = &src[src.find("\nfn start_on_the_logbook(").unwrap()..];
    let launch = &launch[..launch.find("\n}\n").unwrap()];
    let chosen = &src[src.find("\nfn set_source(").unwrap()..];
    let chosen = &chosen[..chosen.find("\n}\n").unwrap()];
    for body in [launch, chosen] {
        let asked = body.find("own_logbook::may_follow(").expect("asks");
        assert!(asked < body.find(".set_source(").expect("follows"));
    }
    assert!(src.contains("own_logbook::port_of_another_logbook,\n"));
}

/// Another program's file beside the station's log is nobody's mark.
#[test]
fn a_file_of_another_program_beside_the_stations_log_stops_nobody() {
    let root = root("not-a-mark");
    std::fs::write(root.join("tempo/owner.json"), r#"{"name":"other"}"#).unwrap();
    assert_eq!(resolve(&root, None, None), station(&root));
}

/// A drive that goes away after the launch looked: no new, empty log is begun in its place.
#[test]
fn a_log_that_goes_missing_after_the_launch_looked_is_not_begun_anew() {
    let root = kept("gone-late");
    let log = resolve(&root, EVENT, None);
    assert_eq!(log.stop, None, "control: it was there");
    std::fs::rename(own_folder(&root), root.join("gone")).unwrap();
    let why = prepare(&log).expect_err("stops");
    assert!(why.contains("is not in"), "{why}");
    assert!(!own_folder(&root).exists(), "and makes nothing");
}

/// ⛔ The question about the log's folder is about the station's. A window on its own logbook starts
/// when the station's folder is away, and answers nothing about the station's log.
#[test]
fn a_window_on_its_own_logbook_is_not_asked_about_the_stations_folder() {
    let test = "a_window_on_its_own_logbook_is_not_asked_about_the_stations_folder";
    let Ok(child) = std::env::var(CHILD) else {
        return in_a_window_of_its_own(test);
    };
    let base = crate::config_dir_for(None);
    let away = config_base().join("drive");
    std::fs::create_dir_all(&base).unwrap();
    std::fs::create_dir_all(&away).unwrap();
    crate::write_data_dir_pointer_in(&base, &away).unwrap();
    std::fs::remove_dir(&away).unwrap();
    if child == "own" {
        choose(&config_base(), active_profile(), None, true).unwrap();
    }
    let before = picture(&base);
    let asked = crate::log_folder::ask().is_some();
    assert_eq!(asked, child == "station", "{child}");
    assert_eq!(picture(&base), before, "looking changed nothing");
}

/// ⛔ What other programs sent while the station's log was not open is the station's: a window on its
/// own logbook leaves it where it waits, for the next window on the station's log.
#[test]
fn contacts_held_for_the_stations_log_never_go_into_an_own_logbook() {
    let test = "contacts_held_for_the_stations_log_never_go_into_an_own_logbook";
    let Ok(child) = std::env::var(CHILD) else {
        return in_a_window_of_its_own(test);
    };
    let root = config_base();
    let held = root.join("tempo").join(tempo_app::held_contacts::FILE_NAME);
    std::fs::create_dir_all(root.join("tempo")).unwrap();
    // As the question keeps a contact another program logged.
    let bytes: String = LOG.bytes().map(|b| format!("{b:02x}")).collect();
    let line = format!(r#"{{"door":"contact","from":"127.0.0.1:50000","bytes":"{bytes}"}}"#);
    std::fs::write(&held, line + "\n").unwrap();
    if child == "own" {
        choose(&root, active_profile(), None, true).unwrap();
    }
    let log = crate::log_in_use();
    prepare(&log).unwrap();
    let file = crate::logbook_path();
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    let opened = crate::open_logbook_store(&file, None, &mut |_| {});
    let mut eng = Engine::new("K2DEF", "FN31", 0);
    crate::adopt_logbook(&mut eng, &file, opened).unwrap();
    let engine = std::sync::Mutex::new(eng);
    crate::log_folder::log_what_was_held(&engine);
    let eng = crate::engine_lock(&engine);
    eng.flush_log_store(std::time::Duration::from_secs(60))
        .expect("on disk");
    drop(eng);
    let logged = std::fs::read_to_string(&file).unwrap_or_default();
    let own = child == "own";
    assert_eq!(logged.contains("W1AW"), !own, "{child}: {logged}");
    assert_eq!(held.exists(), own, "{child}: what waits is kept");
}

/// Whether the window of `EVENT-2026` warns, by what the settings of each window say and by who
/// listens on the station's port now.
#[test]
fn it_warns_only_while_nobody_takes_what_other_programs_send_to_the_station() {
    let root = root("unlogged");
    let warns = || unlogged_port(&root, "EVENT-2026");
    let says = |dir: &str, text: &str| {
        std::fs::create_dir_all(root.join(dir)).unwrap();
        std::fs::write(root.join(dir).join("settings.json"), text).unwrap();
    };
    // Any window of the station holds this while it listens, its radio windows too.
    let listens = |port: u16| {
        let lease = root.join(format!("tempo/contact-port-{port}.lock"));
        let file = std::fs::File::create(lease).unwrap();
        file.try_lock().unwrap();
        file
    };
    assert_eq!(warns(), Some(2239), "no window of the station is open");
    let open = listens(2239);
    assert_eq!(warns(), None, "one is open");
    assert_eq!(warns(), None, "and looking took nothing from it");
    // However it ends, the system lets go of the lock; the file stays.
    drop(open);
    assert_eq!(warns(), Some(2239), "it is gone");

    says("tempo-EVENT-2026", r#"{"freedvLog":false}"#);
    says("tempo", r#"{"freedvLogPort":2250}"#);
    let elsewhere = listens(2239);
    assert_eq!(warns(), Some(2250), "the port the station has now");
    drop(elsewhere);
    says("tempo", r#"{"freedvLog":false}"#);
    assert_eq!(warns(), None, "the station takes none either");
    // Port 0 is "off", as it is to the listener.
    says("tempo", r#"{"freedvLogPort":0}"#);
    assert_eq!(warns(), None, "the station's port 0 takes none");
    says("tempo-EVENT-2026", r#"{"freedvLogPort":0}"#);
    assert_eq!(warns(), None, "both on port 0");
    says("tempo", "{}");
    assert_eq!(warns(), Some(2239), "this window's port 0 takes none");

    says("tempo", "{}");
    says("tempo-EVENT-2026", r#"{"freedvLogPort":2239}"#);
    assert_eq!(warns(), Some(2239), "the station's port is refused here");
    says("tempo-EVENT-2026", r#"{"freedvLogPort":2240}"#);
    assert_eq!(warns(), None, "a port of its own");
    says(
        "tempo-EVENT-2026",
        r#"{"freedvLog":false,"source":"companion","companionAddr":"127.0.0.1:2237"}"#,
    );
    assert_eq!(warns(), None, "it follows a program on a port of its own");
}

/// Three contacts that were sent nowhere.
const UNSENT: &str = "<EOH>\n\
    <CALL:5>W1OLD<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20190601<TIME_ON:6>120000<EOR>\n\
    <CALL:5>W2OLD<BAND:3>40m<MODE:2>CW<QSO_DATE:8>20190602<TIME_ON:6>120000<EOR>\n\
    <CALL:5>W3OLD<BAND:3>20m<MODE:3>SSB<QSO_DATE:8>20190603<TIME_ON:6>120000<EOR>\n";

/// What saving a QRZ key over one already `stored` queues to send, with the operator's answer.
fn queued_by_a_login(stored: bool, answer: Option<bool>) -> usize {
    let mut engine = Engine::new("K2DEF", "FN31", 0);
    engine.import_adif(UNSENT);
    let engine: crate::SharedEngine = std::sync::Arc::new(std::sync::Mutex::new(engine));
    let login = crate::UploadLogin {
        leg: tempo_app::engine::upload_legs::QRZ,
        service: "QRZ Logbook",
        toggle: crate::UploadToggle::Qrz,
        saved: "saved",
        lead_in: "saved",
    };
    crate::save_upload_login(&engine, login, || Ok(stored), || Ok(()), answer).unwrap();
    let sent = crate::engine_lock(&engine).take_pending_uploads().len();
    sent
}

/// ⛔ An upload by hand, and a login saved by hand, in a window on its own logbook and in the same
/// profile on the station's.
#[test]
fn nothing_goes_up_by_hand_from_an_own_logbook_without_the_yes_that_names_it() {
    let test = "nothing_goes_up_by_hand_from_an_own_logbook_without_the_yes_that_names_it";
    let Ok(child) = std::env::var(CHILD) else {
        return in_a_window_of_its_own(test);
    };
    std::fs::create_dir_all(config_base().join("tempo")).unwrap();
    let own = child == "own";
    if own {
        choose(&config_base(), active_profile(), None, true).unwrap();
    }
    assert_eq!(upload_by_hand(None).is_err(), own);
    assert_eq!(upload_by_hand(Some("FIELD-DAY")).is_err(), own);
    assert_eq!(upload_by_hand(Some("EVENT-2026")), Ok(()));

    // The computer's login is stored already: here that says nothing of these contacts.
    let mut engine = Engine::new("K2DEF", "FN31", 0);
    engine.import_adif(UNSENT);
    let engine: crate::SharedEngine = std::sync::Arc::new(std::sync::Mutex::new(engine));
    let asks = crate::backlog_question(
        &engine,
        tempo_app::engine::upload_legs::QRZ,
        "QRZ Logbook",
        Ok(true),
        tempo_app::station::backlog_count,
    );
    assert_eq!(asks, Ok(own.then_some(3)));
    assert_eq!(queued_by_a_login(true, None), if own { 0 } else { 3 });
    assert_eq!(queued_by_a_login(true, Some(true)), 3, "Send them");
    assert_eq!(
        queued_by_a_login(true, Some(false)),
        if own { 0 } else { 3 }
    );
}

/// ⛔ Sync QRZ, against a pretend QRZ whose book holds one contact, in a window on its own logbook and
/// in the same profile on the station's: without the yes QRZ is asked nothing and nothing is added.
#[test]
fn a_qrz_book_is_copied_into_an_own_logbook_only_on_the_yes_that_names_it() {
    let test = "a_qrz_book_is_copied_into_an_own_logbook_only_on_the_yes_that_names_it";
    let Ok(child) = std::env::var(CHILD) else {
        return in_a_window_of_its_own(test);
    };
    std::fs::create_dir_all(config_base().join("tempo")).unwrap();
    let own = child == "own";
    if own {
        choose(&config_base(), active_profile(), None, true).unwrap();
    }
    // What the press leaves behind: how often QRZ was asked, and how many contacts came in.
    let press = |yes: Option<&str>| {
        let asked = std::cell::Cell::new(0);
        let qrz = |_: String| {
            asked.set(asked.get() + 1);
            Ok(
                "RESULT=OK&COUNT=1&ADIF=&lt;CALL:4&gt;W1AW&lt;BAND:3&gt;20m&lt;MODE:3&gt;FT8\
                &lt;QSO_DATE:8&gt;20261201&lt;TIME_ON:6&gt;120000&lt;APP_QRZLOG_LOGID:4&gt;1000\
                &lt;EOR&gt;"
                    .to_string(),
            )
        };
        let engine = Engine::new("K2DEF", "FN31", 0);
        let engine: crate::SharedEngine = std::sync::Arc::new(std::sync::Mutex::new(engine));
        let added = sync_by_hand(yes).map(|()| {
            crate::sync_qrz_with(&engine, ("a-book", 0), "not-a-key", &qrz, false, true)
                .map_err(|f| f.message.into_string())
                .expect("the pretend QRZ answers")
                .added
        });
        (asked.get(), added.ok())
    };
    let copied = (1, Some(1));
    for no in [None, Some("FIELD-DAY")] {
        assert_eq!(press(no), if own { (0, None) } else { copied }, "{no:?}");
    }
    assert_eq!(press(Some("EVENT-2026")), copied);
}

/// Every command that uploads at a press, or copies a QRZ logbook in, asks for the yes before it does
/// anything.
#[test]
fn every_press_that_needs_the_yes_asks_for_it_first() {
    let src = include_str!("../lib.rs");
    for (command, asks) in [
        ("upload_lotw_report", "upload_by_hand"),
        ("lotw_fix_sat_bands", "upload_by_hand"),
        ("qrz_push_qso", "upload_by_hand"),
        ("qrz_correct_apply", "upload_by_hand"),
        ("clublog_push_qso", "upload_by_hand"),
        ("eqsl_push_qso", "upload_by_hand"),
        ("hrdlog_push_qso", "upload_by_hand"),
        ("wrl_push_qso", "upload_by_hand"),
        ("sync_qrz", "sync_by_hand"),
    ] {
        let from = &src[src.find(&format!("\nasync fn {command}(")).expect(command)..];
        let body = &from[from.find("> {\n").expect("a body") + 4..];
        let first = body.lines().next().unwrap().trim();
        assert_eq!(
            first,
            format!("own_logbook::{asks}(logbook.as_deref())?;"),
            "`{command}`"
        );
    }
}
