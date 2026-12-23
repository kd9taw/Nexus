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
        for log in aimed(profile) {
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
        // Through the command, which must not touch the station either.
        let said = set_own_logbook(true).expect("turned on").expect("offered");
        // (This thread asks which log is in use for the first time only here.)
        assert!(said.next);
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
    for own in ["own", "station"] {
        let exe = std::env::current_exe().expect("test exe");
        let out = tempo_core::process::command(exe)
            .args([
                "--exact",
                "own_logbook::tests::a_contact_goes_into_the_own_logbook_and_the_stations_does_not_change",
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
