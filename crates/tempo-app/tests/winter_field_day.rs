//! **Winter Field Day at one station, through the doors the screens use**: what the other station
//! may send as its section, an SSTV contact, and the contest coming back after Tempo.
//!
//! The exchange boxes and the class check are the screen's (`ui/src/features/contestSlots.ts`,
//! `contestStart.ts`); the engine takes what they pass. This file holds the other half: what they
//! pass reaches the contest log, the score and both export files, and survives a restart.

use std::path::PathBuf;

use tempo_app::dto::Tier;
use tempo_app::engine::decoder_screens::DecoderScreen;
use tempo_app::engine::Engine;
use tempo_core::channel::{VirtualAir, ON_TIME_OFFSET};
use tempo_core::fieldday::ContactEdit;
use tempo_core::tempo_fast;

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

/// ⭐ **THE CONTEST COMES BACK AFTER TEMPO, AND NOTHING KEYS OR STOPS BY IT.** Every screen the main
/// window brings it back on, the mode switch before and after the screen's own entry (the two are
/// separate commands), with a Tempo over on the air and TX on.
#[test]
fn coming_back_from_tempo_starts_and_ends_no_over() {
    type Open = (&'static str, fn(&mut Engine));
    let screens: [Open; 6] = [
        ("rtty", |e| e.set_operating_mode("rtty", true)),
        ("psk", |e| e.set_operating_mode("keyboard", true)),
        ("jtty", |e| e.set_operating_mode("jtty", true)),
        ("js8", |e| e.js8_enter()),
        ("sstv", |e| e.sstv_tune(14.230, "20m", "USB")),
        ("satellites", |_| {}),
    ];
    for (name, open) in screens {
        for contest_first in [true, false] {
            let at = format!("{name}, contest first: {contest_first}");
            // Its log is the journal's, as at every station: leaving the contest closes it.
            let journal = dir(&format!("back-{name}-{contest_first}")).join("fieldday.adi");
            let mut e = station("wfd", "2O", Some(journal));
            e.contest_log_manual("K1ABC", &sent("1H", "IL"), "CW", None)
                .expect("logged");
            e.journal_mark().wait();
            e.set_area("msg");
            assert_eq!(e.tier(), Tier::TempoFast, "{at}");
            assert!(e.snapshot().field_day.is_none(), "{at}: Tempo leaves it");
            e.set_tx_enabled(true);
            e.broadcast("HI");
            let over = (0..4).map(|s| e.poll_tx(s)).find(|o| !o.is_empty());
            assert!(over.is_some(), "{at}: a Tempo over is on the air");

            if !contest_first {
                open(&mut e);
            }
            // What an entry of its own did is the entry's: drained before the switch is watched.
            let aborts = |e: &mut Engine| {
                [
                    e.take_slot_tx_abort(),
                    e.take_cw_abort(),
                    e.take_rtty_abort(),
                    e.take_psk_abort(),
                    e.take_jtty_abort(),
                    e.take_sstv_abort(),
                    e.take_voice_abort(),
                ]
            };
            aborts(&mut e);
            let keyed = e.snapshot().radio.transmitting;
            let latch = e.tx_enabled();
            let rig = |e: &Engine| {
                let r = e.snapshot().radio;
                (r.dial_mhz, r.sideband, r.operating_mode)
            };
            let was = rig(&e);
            e.set_mode("fieldday-sp").expect("back in the contest");
            assert_eq!(e.snapshot().radio.transmitting, keyed, "{at}: the over");
            assert_eq!(e.tx_enabled(), latch, "{at}: TX On/Off");
            assert_eq!(rig(&e), was, "{at}: the radio");
            assert_eq!(aborts(&mut e), [false; 7], "{at}: no stop is armed");
            if contest_first {
                open(&mut e);
            }

            let fd = e.snapshot().field_day.expect("the contest runs");
            assert!(!fd.running, "{at}: S&P, never a CQ run");
            assert_eq!(fd.qso_count, 1, "{at}: its log is there");
            assert!(
                (4..24).all(|s| e.poll_tx(s).is_empty()),
                "{at}: nothing keys by itself"
            );
        }
    }
}

/// ⭐ **WHAT TEMPO STILL HAS TO SEND IS SAID**, so that SSTV and Satellites, which Tempo goes on
/// behind, do not end it by bringing the contest back: every kind, and quiet again once it is out.
#[test]
fn the_station_says_what_tempo_still_has_to_send() {
    let tempo = || {
        let mut e = station("wfd", "2O", None);
        e.set_area("msg");
        e.set_tx_enabled(true);
        e
    };
    let busy = |e: &Engine| e.snapshot().chat_busy;

    let mut e = tempo();
    assert!(!busy(&e), "nothing to send");

    // A broadcast of several overs, until its last one is out.
    e.broadcast("PLEASE BRING THE SPARE COAX AND TWO TARPS TO THE CW TENT BEFORE DARK");
    let mut overs = 0;
    for slot in 0..60 {
        if !busy(&e) {
            break;
        }
        overs += usize::from(!e.poll_tx(slot).is_empty());
    }
    assert!(overs > 3, "the whole broadcast goes out first: {overs}");
    assert!(!busy(&e), "all of it is out");
    assert!((60..90).all(|s| e.poll_tx(s).is_empty()), "and it is");

    // The presence beacon, while TX is on.
    e.set_beacon(true);
    assert!(busy(&e), "the beacon goes on");
    e.set_tx_enabled(false);
    assert!(!busy(&e), "TX off: no beacon");
    e.set_tx_enabled(true);
    e.set_mode("fieldday-sp").expect("the contest");
    assert!(!busy(&e), "in the contest nothing of Tempo's goes out");

    // A message held for a station not heard yet.
    let mut e = tempo();
    e.send_message("K1ABC", "QRV 40M AT 20Z?");
    assert!(busy(&e), "a message waits");

    // JS8 opened over Tempo's mode has a queue of its own.
    let mut e = tempo();
    e.js8_enter();
    assert!(busy(&e), "JS8 is not Tempo");
}

/// ⭐ …and so is the confirmation owed for a message just received, and our own message until it is
/// confirmed: two stations over simulated air.
#[test]
fn the_station_says_a_confirmation_is_owed_and_a_message_unconfirmed() {
    let chat = |call: &str, grid: &str, even: bool| {
        let mut e = Engine::new(call, grid, 0);
        e.set_tier(Tier::TempoFast);
        e.set_mode("chat").expect("Tempo");
        e.set_tx_cycle_auto(false);
        e.set_tx_even(even);
        e.set_tx_enabled(true);
        e
    };
    let (mut a, mut b) = (chat("K2DEF", "FN31", true), chat("W9XYZ", "EN61", false));
    let mut air = [1, 2].map(|seed| VirtualAir::new(tempo_fast::SAMPLE_RATE, seed));
    let heard = |air: &mut VirtualAir, over: &[f32]| -> Vec<f32> {
        let scale = 100.0 / 32767.0;
        let rx = air.receive(over, ON_TIME_OFFSET, 15.0);
        rx.into_iter().map(|s| s * scale).collect()
    };
    // The friend hears us first: a message goes out only to a station that is there.
    b.broadcast("HI");
    let (mut owed, mut roger, mut now) = (false, false, 0);
    for slot in 0..40u64 {
        now = slot + 1;
        if slot == 4 {
            assert!(!b.snapshot().chat_busy, "our HI is out, nothing waits");
            a.send_message("W9XYZ", "QRV 40M");
        }
        if slot % 2 == 0 {
            for over in a.poll_tx(slot) {
                b.ingest(&heard(&mut air[0], &over), slot);
            }
            owed |= slot > 4 && b.snapshot().chat_busy;
        } else {
            for over in b.poll_tx(slot) {
                roger |= slot > 4;
                a.ingest(&heard(&mut air[1], &over), slot);
            }
        }
        if roger {
            break;
        }
        if slot > 4 {
            assert!(a.snapshot().chat_busy, "slot {slot}: unconfirmed");
        }
    }
    assert!(owed, "the confirmation is owed before it goes out");
    assert!(roger, "it went out");
    assert!(!b.snapshot().chat_busy, "nothing is owed any more");
    assert!(!a.snapshot().chat_busy, "the message is confirmed");

    // No answer this time: sent as often as Tempo sends it, and busy until the last frame is out.
    a.send_message("W9XYZ", "QRV 80M");
    let mut overs = 0;
    while a.snapshot().chat_busy && now < 300 {
        overs += a.poll_tx(now).len();
        now += 1;
    }
    assert!(overs >= 6, "three times, two frames or more each: {overs}");
    let after: usize = (now..now + 60).map(|s| a.poll_tx(s).len()).sum();
    assert_eq!(after, 0, "nothing goes out once it says so");
}
