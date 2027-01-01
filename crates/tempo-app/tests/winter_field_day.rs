//! **Winter Field Day at one station, through the doors the screens use**: what the other station
//! may send as its section, and an SSTV contact.
//!
//! The exchange boxes and the class check are the screen's (`ui/src/features/contestSlots.ts`,
//! `contestStart.ts`); the engine takes what they pass. This file holds the other half: what they
//! pass reaches the contest log, the score and both export files, and survives a restart.

use std::path::PathBuf;

use tempo_app::engine::decoder_screens::DecoderScreen;
use tempo_app::engine::Engine;
use tempo_core::fieldday::ContactEdit;

fn dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("nexus-wfd-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).expect("a folder for the journal");
    d
}

/// A station in `event`, its contest log in `journal`.
fn station(event: &str, class: &str, journal: Option<PathBuf>) -> Engine {
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    let mut s = e.settings().clone();
    s.fd_active = true;
    s.fd_event = event.into();
    s.fd_class = class.into();
    s.fd_section = "WI".into();
    s.contest_category_power = "LOW".into();
    e.apply_settings(s);
    if let Some(j) = journal {
        e.set_fd_log_path(j);
    }
    e.set_mode("fieldday-sp").expect("the contest opens");
    e
}

fn sent(class: &str, section: &str) -> Vec<(String, String)> {
    vec![
        ("CLASS".into(), class.into()),
        ("SECTION".into(), section.into()),
    ]
}

/// The calls and sections of the contest log, as the screens show them.
fn sections(e: &Engine) -> Vec<(String, String)> {
    let fd = e.snapshot().field_day.expect("the contest runs");
    fd.log
        .iter()
        .map(|q| (q.call.clone(), q.section.clone()))
        .collect()
}

/// ⭐ DX, MX and the sponsor's YT are logged, scored, exported and read back in winter; DX in June.
#[test]
fn a_station_outside_the_arrl_sections_is_logged_scored_and_exported() {
    for (event, class, theirs, outside) in [
        ("wfd", "2O", "1H", &["DX", "MX", "YT"][..]),
        ("arrlfd", "3A", "2A", &["DX"][..]),
    ] {
        let j = dir(&format!("outside-{event}")).join("fieldday.adi");
        let mut e = station(event, class, Some(j.clone()));
        let calls = ["G4ABC", "XE1ABC", "VY1AA"];
        for (call, section) in calls.iter().zip(outside) {
            assert_eq!(
                e.contest_log_manual(call, &sent(theirs, section), "CW", None),
                Ok(true),
                "{event}: {call} {section}"
            );
        }
        let want: Vec<(String, String)> = calls
            .iter()
            .zip(outside)
            .map(|(c, s)| (c.to_string(), s.to_string()))
            .collect();
        assert_eq!(sections(&e), want, "{event}: the log");
        let points = e.snapshot().field_day.unwrap().points;
        assert_eq!(
            points as usize,
            2 * outside.len(),
            "{event}: 2 a CW contact"
        );

        let cabrillo = e.export_log("cabrillo").expect("Cabrillo");
        let adif = e.export_log("adif").expect("ADIF");
        for (call, section) in calls.iter().zip(outside) {
            let line = cabrillo
                .lines()
                .find(|l| l.starts_with("QSO:") && l.contains(call))
                .unwrap_or_else(|| panic!("{event}: no line for {call}\n{cabrillo}"));
            let fields: Vec<&str> = line.split_whitespace().collect();
            assert!(
                fields.ends_with(&[call, theirs, section]),
                "{event}: {line}"
            );
            assert!(
                adif.contains(&format!("<ARRL_SECT:{}>{section}", section.len())),
                "{event}: {section} in\n{adif}"
            );
        }

        e.journal_mark().wait();
        drop(e);
        assert_eq!(
            sections(&station(event, class, Some(j))),
            want,
            "{event}: after a restart"
        );
    }
}

/// ⭐ The station says that SSTV is the screen in use, which Phone's section alone cannot: from the
/// tune that claims Phone until the operator opens another section. Over the Digital section the FT
/// screen's mode is still running, so it says nothing there.
#[test]
fn the_station_says_sstv_is_the_screen_in_use() {
    let mut e = station("wfd", "2O", None);
    assert!(!e.snapshot().radio.sstv, "before");
    e.sstv_auto_arm();
    assert!(!e.snapshot().radio.sstv, "opened over FT8, not tuned");
    e.sstv_tune(14.230, "20m", "USB");
    let radio = e.snapshot().radio;
    assert_eq!(radio.operating_mode, "phone", "the section stays Phone's");
    assert!(radio.sstv, "SSTV is the screen");
    e.leave_decoder_screen(DecoderScreen::Sstv);
    e.set_operating_mode("phone", true);
    assert!(!e.snapshot().radio.sstv, "the Phone screen is open");
}

/// ⭐ An SSTV contact is digital, 2 points, and stands so in both files, logged or edited to it.
#[test]
fn an_sstv_contact_counts_as_digital_in_the_score_and_both_files() {
    let mut e = station("wfd", "2O", None);
    e.set_frequency(14.230, "20m", "USB");
    e.contest_log_manual("K1ABC", &sent("1H", "IL"), "DIG", Some("SSTV"))
        .expect("logged");
    // One logged as voice, which the edit corrects.
    e.contest_log_manual("K2DEF", &sent("1H", "NNJ"), "PH", None)
        .expect("logged");
    let fd = e.snapshot().field_day.unwrap();
    assert_eq!(fd.points, 3, "2 for SSTV, 1 for voice");
    let voice = fd.log.iter().find(|q| q.call == "K2DEF").unwrap().clone();
    e.contest_edit(
        "K2DEF",
        voice.when_unix,
        std::slice::from_ref(&voice),
        &ContactEdit {
            call: "K2DEF".into(),
            rows: vec![sent("1H", "NNJ")],
            band: voice.band.clone(),
            mode: "SSTV".into(),
        },
    )
    .expect("the contest runs")
    .expect("edited");
    let fd = e.snapshot().field_day.unwrap();
    assert_eq!(fd.points, 4, "both SSTV");
    assert!(fd
        .log
        .iter()
        .all(|q| q.mode == "DIG" && q.submode == "SSTV"));

    let cabrillo = e.export_log("cabrillo").expect("Cabrillo");
    let modes: Vec<&str> = cabrillo
        .lines()
        .filter(|l| l.starts_with("QSO:"))
        .filter_map(|l| l.split_whitespace().nth(2))
        .collect();
    assert_eq!(modes, ["DG", "DG"], "{cabrillo}");
    let adif = e.export_log("adif").expect("ADIF");
    assert_eq!(adif.matches("<MODE:4>SSTV").count(), 2, "{adif}");
}
