//! The rule for an over in the radio's own RTTY mode: no key until the radio reports the mode, the
//! mark, the shift and the frequency of the very tones about to go out, and nothing of that moves
//! until the unkey. A saved setting waits; anything else ends the over.
//!
//! "On air" is worked out from the tone measured in the audio sent and from what the simulated
//! radio reports, by the formula FlexRadio documents; "judged" is where the licence check puts the
//! mark. Both in Hz from the dial.

use super::*;

type Edit = fn(&mut tempo_app::settings::Settings);

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Continuous,
    Tune,
}

/// A radio that reports everything it is set, as a radio does, and its own mark (2295) with each
/// change into RTTY. The levels stand for another program's hand on the slice.
fn whole_radio() -> SimSession {
    let mut s = rtty_radio(2125, "lo=100 hi=2900");
    let mut on = |command: String, item: String| {
        let p = Pattern::Exact(command);
        s.rules.retain(|(q, _)| *q != p);
        s.rules.push((
            p,
            vec![Rule {
                code: "0".to_string(),
                message: String::new(),
                items: vec![Item::Send(item)],
            }],
        ));
    };
    for m in ["USB", "LSB", "CW", "DIGU", "DIGL"] {
        on(
            format!("slice set 0 mode={m}"),
            format!("S{{h}}|slice 0 mode={m}"),
        );
    }
    for hz in [2125, 1275] {
        on(
            format!("slice set 0 rtty_mark={hz}"),
            format!("S{{h}}|slice 0 rtty_mark={hz}"),
        );
    }
    for hz in [170, 850] {
        on(
            format!("slice set 0 rtty_shift={hz}"),
            format!("S{{h}}|slice 0 rtty_shift={hz}"),
        );
    }
    for mhz in ["14.074000", "14.080000", "14.085000", "14.090000"] {
        on(
            format!("slice tune 0 {mhz}"),
            format!("S{{h}}|slice 0 RF_frequency={mhz}"),
        );
    }
    for (level, what) in HANDS {
        on(
            format!("slice set 0 audio_level={level}"),
            format!("S0|slice 0 {what}"),
        );
    }
    s
}

/// What another program can do to the slice Nexus transmits on.
const HANDS: [(u8, &str); 6] = [
    (33, "mode=DIGU"),
    (34, "rtty_mark=1275"),
    (35, "rtty_shift=850"),
    (36, "RF_frequency=14.090000"),
    (37, "tx=0"),
    (38, "tx=1 RF_frequency=14.085000"),
];

fn hand(s: &FlexScene, level: u8) {
    let d = s.state.rigctld_proc.as_ref().and_then(CatDaemon::flex);
    let answer = d.expect("the client").session().request(
        tempo_net::flex::encode::Command::SliceAudioLevel {
            slice: 0,
            level: level.into(),
        },
        Duration::from_secs(2),
    );
    // A radio whose link is just lost answers nothing.
    assert!(answer.is_ok() || s.replace_on_rebuild, "the radio answers");
}

fn save(s: &FlexScene, edit: Edit) {
    let mut e = s.engine.lock().unwrap();
    let mut st = e.settings().clone();
    edit(&mut st);
    e.apply_settings(st);
}

fn slice(s: &FlexScene) -> (String, f32, f64) {
    let d = s.state.rigctld_proc.as_ref().and_then(CatDaemon::flex);
    let snap = d.expect("the client").session().snapshot();
    let m = &snap.model.slices[&0];
    (
        m.mode.clone().unwrap_or_default(),
        m.rtty_mark.unwrap_or(0) as f32,
        m.frequency_mhz.unwrap_or(0.0),
    )
}

fn unkeys(s: &FlexScene) -> usize {
    s.log().iter().filter(|(_, e)| command(e, "xmit 0")).count()
}

/// Whether the radio reports the slice in its RTTY mode, on the Flex client.
fn in_the_radios_rtty(s: &FlexScene) -> bool {
    let d = s.state.rigctld_proc.as_ref().and_then(CatDaemon::flex);
    let snap = d.map(|d| d.session().snapshot());
    let slice = snap.as_ref().and_then(|snap| snap.model.slices.get(&0));
    slice.is_some_and(|m| m.mode.as_deref() == Some("RTTY"))
}

/// The loudest tone of the last 0.3 s sent, and where it lands from the dial.
fn on_air(s: &FlexScene) -> f32 {
    let audio = dax_tx_audio(s);
    let last = &audio[audio.len().saturating_sub(7_200)..];
    let tone = (60..700)
        .map(|k| k as f32 * 5.0)
        .max_by(|a, b| level(last, *a).total_cmp(&level(last, *b)))
        .unwrap();
    let (mode, mark, _) = slice(s);
    match mode.as_str() {
        "RTTY" => mark - tone,
        "DIGL" | "LSB" => -tone,
        _ => tone,
    }
}

/// Where the plan, the log and the licence check take the mark to be, and the check's answer.
fn judged(s: &FlexScene) -> (f64, bool) {
    let e = s.engine.lock().unwrap();
    let plan = tempo_app::bandplan::rtty_band_plan()[0].dial_mhz;
    let below = (e.rtty_channel_plan()[0].dial_mhz - plan) * 1e6;
    (-below.round(), e.tx_allowed())
}

fn screen(s: &FlexScene) -> Option<String> {
    s.engine.lock().unwrap().rtty_state().keyer_error
}

fn scene(side: &str) -> FlexScene {
    ready(rtty_scene(whole_radio(), side, 2125), side)
}

fn ready(mut s: FlexScene, side: &str) -> FlexScene {
    s.engine.lock().unwrap().set_license_class("extra");
    let mode = if side == "rtty" { "RTTY" } else { "DIGL" };
    run_until(&mut s, "the radio set up", |s| {
        let (m, mark, dial) = slice(s);
        m == mode && (side != "rtty" || mark == 2125.0) && dial == 14.085
    });
    s
}

fn start(s: &mut FlexScene, kind: Kind) {
    let had = keys(s);
    {
        let mut e = s.engine.lock().unwrap();
        match kind {
            Kind::Continuous => e.set_rtty_latched(true).expect("latched"),
            Kind::Tune => e.set_tune(true),
        }
    }
    run_until(s, "keyed", |s| keys(s) == had + 1);
    s.run(600);
}

fn stop(s: &mut FlexScene, kind: Kind) {
    let had = unkeys(s);
    {
        let mut e = s.engine.lock().unwrap();
        match kind {
            Kind::Continuous => e.set_rtty_latched(false).expect("let go"),
            Kind::Tune => e.set_tune(false),
        }
    }
    run_until(s, "unkeyed", |s| unkeys(s) > had);
}

/// Within a bin or two of the mark, or for RTTY of the space 170 Hz below it.
fn is_the_pair(air: f32, mark: f32, kind: Kind) -> bool {
    (air - mark).abs() <= 15.0 || (kind == Kind::Continuous && (air - mark + 170.0).abs() <= 15.0)
}

/// Every setting that decides where RTTY lands, saved while keyed: the over goes on where it was,
/// judged where it is, with nothing on the screen; the saved setting counts from the unkey.
fn a_save_waits_for_the_unkey(kind: Kind) {
    let edits: [(&str, Edit, &str, f32, f64); 7] = [
        (
            "low tone",
            |s| s.rtty_low_tone_hz = 1275,
            "RTTY",
            1275.0,
            0.0,
        ),
        ("shift", |s| s.rtty_shift_hz = 850, "RTTY", 2125.0, 0.0),
        (
            "LSB",
            |s| s.rtty_afsk_sideband = "lsb".into(),
            "DIGL",
            0.0,
            -2125.0,
        ),
        (
            "USB",
            |s| s.rtty_afsk_sideband = "usb".into(),
            "DIGU",
            0.0,
            -2125.0,
        ),
        (
            "true FSK",
            |s| s.rtty_backend = "fsk".into(),
            "RTTY",
            0.0,
            0.0,
        ),
        ("reverse", |s| s.rtty_reverse = true, "RTTY", 2125.0, 0.0),
        ("speed", |s| s.rtty_baud = 75.0, "RTTY", 2125.0, 0.0),
    ];
    for (what, edit, then, mark, plan) in edits {
        let mut s = scene("rtty");
        // Nexus ends a tune after 12 s unless told otherwise, and measuring the tone can take longer
        // than that on a busy computer: as long as Nexus allows.
        save(&s, |s| s.tune_timeout_secs = 60);
        start(&mut s, kind);
        assert!(is_the_pair(on_air(&s), 0.0, kind), "{what}: premise");
        save(&s, edit);
        s.run(900);
        let what = format!("{kind:?}, {what} saved");
        assert_eq!((keys(&s), unkeys(&s)), (1, 0), "{what}: the over goes on");
        let air = on_air(&s);
        assert!(
            is_the_pair(air, 0.0, kind),
            "{what}: {air} Hz from the dial"
        );
        assert_eq!(judged(&s), (0.0, true), "{what}: judged where it is");
        assert_eq!(screen(&s), None, "{what}: nothing is wrong");
        stop(&mut s, kind);
        run_until(&mut s, "the saved setting in use", |s| {
            let (mode, now, _) = slice(s);
            mode == then && (mark == 0.0 || now == mark)
        });
        assert_eq!(judged(&s).0, plan, "{what}: after the unkey");
    }
}

#[test]
fn a_setting_saved_during_continuous_tx_waits_for_the_unkey() {
    a_save_waits_for_the_unkey(Kind::Continuous);
}

#[test]
fn a_setting_saved_during_tune_waits_for_the_unkey() {
    a_save_waits_for_the_unkey(Kind::Tune);
}

/// The choice made while an LSB over is on the air: the over stays an LSB one to its unkey.
#[test]
fn the_choice_made_during_an_lsb_over_counts_from_the_unkey() {
    for kind in [Kind::Continuous, Kind::Tune] {
        let mut s = scene("lsb");
        start(&mut s, kind);
        let before = on_air(&s);
        save(&s, |s| s.rtty_afsk_sideband = "rtty".into());
        s.run(900);
        assert_eq!((keys(&s), unkeys(&s)), (1, 0), "{kind:?}");
        let mark = if kind == Kind::Tune { -1500.0 } else { -2125.0 };
        let air = on_air(&s);
        assert!(
            is_the_pair(air, mark, kind),
            "{kind:?}: {before} then {air}"
        );
        assert_eq!(judged(&s), (-2125.0, true), "{kind:?}");
        stop(&mut s, kind);
        run_until(&mut s, "the radio in RTTY", |s| {
            let (mode, mark, _) = slice(s);
            mode == "RTTY" && mark == 2125.0
        });
        assert_eq!(judged(&s).0, 0.0, "{kind:?}: after the unkey");
    }
}

/// What cannot wait ends the over at once, and the RTTY screen says why: another program's hand on
/// the slice, and a new dial.
#[test]
fn whatever_moves_the_signal_ends_the_over() {
    for kind in [Kind::Continuous, Kind::Tune] {
        for event in HANDS[..5].iter().map(|(l, w)| (*l, *w)).chain([
            (0, "a new dial"),
            (1, "another section"),
            (2, "another program's mark and a new dial"),
        ]) {
            let mut s = scene("rtty");
            start(&mut s, kind);
            let at = Instant::now();
            match event.0 {
                0 => {
                    let mut e = s.engine.lock().unwrap();
                    e.set_frequency(14.080, "20m", "RTTY");
                }
                1 => s.engine.lock().unwrap().set_operating_mode("phone", false),
                2 => {
                    hand(&s, 34);
                    while slice(&s).1 != 1275.0 {
                        std::thread::sleep(Duration::from_millis(1));
                    }
                    let mut e = s.engine.lock().unwrap();
                    e.set_frequency(14.080, "20m", "RTTY");
                }
                hands => hand(&s, hands),
            }
            run_until(&mut s, &format!("{kind:?} unkeyed on {event:?}"), |s| {
                unkeys(s) > 0
            });
            let took = s
                .log()
                .iter()
                .find(|(_, e)| command(e, "xmit 0"))
                .map(|(t, _)| *t - at)
                .unwrap();
            // Nothing Nexus writes moves the slice before that unkey.
            let log = s.log();
            let since = log.iter().filter(|(t, _)| *t >= at).map(|(_, e)| e);
            let before: Vec<String> = since
                .take_while(|e| !command(e, "xmit 0"))
                .map(|e| format!("{e:?}"))
                .filter(|e| e.contains("Command"))
                .filter(|e| {
                    ["slice tune", "mode=", "rtty_"]
                        .iter()
                        .any(|c| e.contains(c))
                })
                .collect();
            assert!(before.is_empty(), "{kind:?}, {event:?}: {before:?}");
            assert!(took < Duration::from_millis(700), "{event:?}: {took:?}");
            s.run(500);
            assert_eq!(keys(&s), 1, "{kind:?}, {event:?}: keyed again by itself");
            let said = screen(&s).unwrap_or_default();
            // Another section is the operator's own doing, and shows its own screen.
            assert!(
                event.0 == 1 || said.contains("stopped"),
                "{kind:?}, {event:?}: {said:?}"
            );
        }
    }
}

/// The first key after a change into RTTY goes out, though the radio comes up with its own mark
/// each time and reports it a moment after the mode: the mark is written after every change, not
/// only when an old report differs.
#[test]
fn the_first_over_after_coming_back_to_rtty_is_keyed() {
    let mut session = whole_radio();
    for (p, rules) in &mut session.rules {
        if *p == Pattern::Exact("slice set 0 mode=RTTY".into()) {
            rules[0].items = vec![
                Item::Send("S{h}|slice 0 mode=RTTY".into()),
                Item::Wait(60),
                Item::Send("S{h}|slice 0 rtty_mark=2295 rtty_shift=200".into()),
            ];
        }
    }
    let mut s = rtty_scene(session, "rtty", 2125);
    run_until(&mut s, "the first time", |s| slice(s).1 == 2125.0);
    s.engine
        .lock()
        .unwrap()
        .set_operating_mode("digital", false);
    run_until(&mut s, "the data mode", |s| slice(s).0 == "DIGU");
    s.engine.lock().unwrap().set_operating_mode("rtty", false);
    s.engine
        .lock()
        .unwrap()
        .set_frequency(14.085, "20m", "RTTY");
    send_over(&mut s);
    assert_eq!(keys(&s), 1, "{:?} {:?}", wire(&s), screen(&s));
}

/// A report from before the radio was put in RTTY confirms nothing: until it takes the mark and
/// shift written after that, no key, though what it last said is what Nexus sends on.
#[test]
fn an_old_report_of_the_tones_confirms_no_key() {
    let mut session = whole_radio();
    for (p, rules) in &mut session.rules {
        if *p == Pattern::Exact("slice set 0 mode=RTTY".into()) {
            rules[0].items = vec![Item::Send(
                "S{h}|slice 0 mode=RTTY rtty_mark=2125 rtty_shift=170".into(),
            )];
        }
        if *p == Pattern::Exact("slice set 0 rtty_mark=2125".into()) {
            rules[0].code = tempo_flexsim::fault::REFUSED.to_string();
            rules[0].items.clear();
        }
    }
    let mut s = rtty_scene(session, "rtty", 2125);
    run_until(&mut s, "RTTY", |s| slice(s).1 == 2125.0);
    send_over(&mut s);
    assert_eq!(keys(&s), 0);
    let said = screen(&s).unwrap_or_default();
    assert!(said.contains("not keying RTTY"), "{said:?}");
}

/// A scene whose radio takes Nexus's mark and does not report it, and a key it refused.
fn a_key_held_back() -> FlexScene {
    let mut session = whole_radio();
    for (p, rules) in &mut session.rules {
        if *p == Pattern::Exact("slice set 0 rtty_mark=2125".into()) {
            rules[0].items.clear();
        }
    }
    session.rules.push((
        Pattern::Exact("slice set 0 audio_level=39".into()),
        vec![Rule {
            code: "0".to_string(),
            message: String::new(),
            items: vec![Item::Send("S0|slice 0 rtty_mark=2125".into())],
        }],
    ));
    let mut s = rtty_scene(session, "rtty", 2125);
    run_until(&mut s, "RTTY", |s| slice(s).0 == "RTTY");
    send_over(&mut s);
    assert_eq!(keys(&s), 0, "premise");
    // Still wrong at the radio: the reason stays.
    s.run(500);
    let said = screen(&s).unwrap_or_default();
    assert!(said.contains("not keying RTTY"), "{said:?}");
    s
}

/// The reason a key was held back goes from the RTTY screen once it holds no key back: the radio
/// reports what was wanted, or the choice is another.
#[test]
fn the_not_keying_line_goes_once_the_radio_reports_what_was_wanted() {
    let mut s = a_key_held_back();
    hand(&s, 39);
    run_until(&mut s, "the line gone", |s| screen(s).is_none());
    send_over(&mut s);
    assert_eq!((keys(&s), screen(&s)), (1, None), "and a key goes out");
}

#[test]
fn the_not_keying_line_goes_when_the_choice_changes() {
    let choices: [Edit; 3] = [
        |s| s.rtty_afsk_sideband = "lsb".into(),
        |s| s.rtty_afsk_sideband = "usb".into(),
        |s| s.rtty_backend = "fsk".into(),
    ];
    for (n, choice) in choices.into_iter().enumerate() {
        let mut s = a_key_held_back();
        save(&s, choice);
        s.run(300);
        assert_eq!(screen(&s), None, "choice {n}");
    }
}

/// Every reason stays while it holds a key back, the transmit cuts too, though the radio reports
/// the mode, mark, shift and frequency wanted; and no other line on that screen is touched.
#[test]
fn the_not_keying_line_stays_while_its_reason_does() {
    let mut s = rtty_scene(rtty_radio(1275, "lo=2010 hi=2410"), "rtty", 1275);
    send_over(&mut s);
    s.run(500);
    assert_eq!((slice(&s).1, keys(&s)), (1275.0, 0), "premise");
    let said = screen(&s).unwrap_or_default();
    assert!(said.contains("2010") && said.contains("2410"), "{said:?}");

    let mut s = scene("rtty");
    let other = "RTTY stopped: the frequency was changed".to_string();
    s.engine
        .lock()
        .unwrap()
        .set_rtty_keyer_error(Some(other.clone()));
    s.run(500);
    assert_eq!(screen(&s), Some(other));
}

/// Back on LSB with a radio that will not leave its RTTY mode: the signal would go out 2125 Hz
/// from where it is judged, so nothing keys.
#[test]
fn nothing_keys_while_the_radio_will_not_leave_its_rtty_mode() {
    let mut session = whole_radio();
    for (p, rules) in &mut session.rules {
        if ["DIGL", "LSB"]
            .map(|m| Pattern::Exact(format!("slice set 0 mode={m}")))
            .contains(p)
        {
            rules[0].code = tempo_flexsim::fault::REFUSED.to_string();
            rules[0].items.clear();
        }
    }
    let mut s = rtty_scene(session, "rtty", 2125);
    run_until(&mut s, "RTTY", |s| slice(s).0 == "RTTY");
    s.run(300);
    save(&s, |s| s.rtty_afsk_sideband = "lsb".into());
    s.engine.lock().unwrap().rtty_send_text("RYRYRY").unwrap();
    s.run(2_500);
    assert_eq!(slice(&s).0, "RTTY", "premise");
    assert_eq!(keys(&s), 0);
}

/// A voice message asked for from the RTTY section on a data frequency: refused, as on LSB.
#[test]
fn a_voice_message_from_the_rtty_section_is_refused_as_on_lsb() {
    for side in ["lsb", "rtty"] {
        let mut s = scene(side);
        let r = s.engine.lock().unwrap().send_voice(message());
        s.run(1_500);
        assert!(r.is_err(), "{side}");
        assert_eq!(keys(&s), 0, "{side}");
    }
}

/// A stand-in for SmartSDR CAT behind Hamlib: it refuses RTTY, as Hamlib does for a Flex, and
/// takes everything else. What it was sent, in order.
fn hamlib() -> (String, Arc<Mutex<Vec<String>>>) {
    use std::io::{BufRead, BufReader, Write};
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = format!("127.0.0.1:{}", l.local_addr().unwrap().port());
    let log = Arc::new(Mutex::new(Vec::<String>::new()));
    let sent = log.clone();
    std::thread::spawn(move || {
        for st in l.incoming() {
            let Ok(mut st) = st else { break };
            let sent = sent.clone();
            std::thread::spawn(move || {
                let mut r = BufReader::new(st.try_clone().unwrap());
                let mut line = String::new();
                while r.read_line(&mut line).unwrap_or(0) > 0 {
                    let q = line.trim().to_string();
                    let answer = match q.as_str() {
                        "f" => "14085000\n",
                        "m" => "PKTLSB\n3000\n",
                        "t" => "0\n",
                        q if q.starts_with("M RTTY") => "RPRT -1\n",
                        _ => "RPRT 0\n",
                    };
                    sent.lock().unwrap().push(q);
                    line.clear();
                    if st.write_all(answer.as_bytes()).is_err() {
                        break;
                    }
                }
            });
        }
    });
    (addr, log)
}

/// ⭐ The Flex client could not start and SmartSDR CAT through Hamlib stands in for it: the radio is
/// worked as with LSB from the first key on, judged so, and the RTTY screen says so.
#[test]
fn on_the_hamlib_fallback_the_radio_is_worked_as_with_lsb() {
    let (addr, log) = hamlib();
    let mut s = scene("rtty");
    // The client goes, and the stand-in serves: what `spawn_cat_daemon` leaves the loop with.
    s.state.rigctld_proc = None;
    s.rig = Rig::rigctld(&addr);
    s.state.rig_asserted = false;
    s.engine.lock().unwrap().rtty_send_text("RYRYRY").unwrap();
    s.run(1_500);
    let sent: Vec<String> = log
        .lock()
        .unwrap()
        .iter()
        .filter(|l| l.starts_with("M ") || l.starts_with("T "))
        .cloned()
        .collect();
    assert!(!sent.iter().any(|l| l.starts_with("M RTTY")), "{sent:?}");
    let key = sent.iter().position(|l| l.starts_with("T 1"));
    let mode = sent.iter().position(|l| l.starts_with("M PKTLSB"));
    assert!(key.is_some() && mode.is_some() && mode < key, "{sent:?}");
    assert_eq!(judged(&s).0, -2125.0);
    run_until(&mut s, "the reason on the RTTY screen", |s| {
        screen(s).is_some_and(|l| l.contains("as with LSB"))
    });
}

/// The client goes in the middle of an over: nothing confirms it any more, so it ends.
#[test]
fn an_over_whose_client_is_gone_ends() {
    for kind in [Kind::Continuous, Kind::Tune] {
        let (addr, log) = hamlib();
        let mut s = scene("rtty");
        start(&mut s, kind);
        // Kept aside, not dropped: its own teardown would unkey the radio whatever the loop did.
        let client = s.state.rigctld_proc.take();
        s.rig = Rig::rigctld(&addr);
        s.rig.keyed = true;
        let deadline = Instant::now() + Duration::from_secs(1);
        while Instant::now() < deadline && !log.lock().unwrap().iter().any(|l| l == "T 0") {
            s.run(40);
        }
        assert!(log.lock().unwrap().iter().any(|l| l == "T 0"), "{kind:?}");
        drop(client);
    }
}

/// ⭐ RANDOM ORDERS of everything that can move the signal or its judgement, on the air and off it:
/// saves, a new dial, another program's hand on the slice, sections, Tune, continuous TX, overs,
/// voice messages, Stop TX, the Flex client gone and SmartSDR CAT in its place, and a switch to
/// another radio and back. After every pass that played anything, the loudest tone played must
/// land, in the mode and on the frequency the radio reports, on the mark or the space the licence
/// check judged in that same pass.
/// With an even seed the radio also drops the connection 1.5 s into any over, and the loop starts a
/// fresh client.
fn random_orders(seed: u64) {
    let mut s = if seed % 2 == 1 {
        scene("rtty")
    } else {
        let faults = vec![tempo_flexsim::Fault::DisconnectMidOver {
            after: Duration::from_millis(1_500),
            radio_stays_keyed: false,
        }];
        let config = tempo_net::flex::session::Config::new(Station::new("Nexus").unwrap());
        let s = FlexScene::with_faults(true, whole_radio(), faults, config);
        ready(in_rtty(s, "rtty", 2125), "rtty")
    };
    s.replace_on_rebuild = true;
    let (pool, other) = second_radio_in_the_pool(&s);
    let (addr, _) = hamlib();
    let mut client: Option<CatDaemon> = None; // kept aside while the stand-in serves
    let mut away = false;
    let mut n = seed;
    let mut draw = |of: u64| {
        n = n
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (n >> 33) % of
    };
    let (mut judged_passes, mut in_the_mode, mut wrong) = (0, 0, Vec::new());
    let (mut moved, mut caught_out): (Option<Instant>, usize) = (None, 0);
    let mut trail: Vec<String> = Vec::new();
    let mut kept_off = std::collections::BTreeMap::<String, usize>::new();
    for _ in 0..45 {
        let on_flex = !away
            && s.state
                .rigctld_proc
                .as_ref()
                .is_some_and(|d| d.flex().is_some());
        // An over is not left up for long, so that many are keyed.
        if draw(3) == 0 {
            s.engine.lock().unwrap().halt_tx();
            s.run(150);
        }
        // Mostly on the air: whatever the last event left behind is put right, and one of the
        // ways to transmit started.
        if !s.rig.keyed && s.state.tx_until_ms.is_none() && draw(5) > 0 {
            if on_flex {
                hand(&s, 38);
                s.run(60);
            }
            {
                let mut e = s.engine.lock().unwrap();
                e.set_operating_mode("rtty", false);
                e.set_frequency(14.085, "20m", "RTTY");
                e.set_tx_enabled(true);
            }
            if draw(4) > 0 {
                save(&s, |s| s.rtty_afsk_sideband = "rtty".into());
            }
            s.run(400);
            let mut e = s.engine.lock().unwrap();
            match draw(3) {
                0 => e.set_tune(true),
                1 => drop(e.rtty_send_text("RYRYRYRYRYRY")),
                _ => drop(e.set_rtty_latched(true)),
            }
            drop(e);
            s.run(400);
            if !s.rig.keyed {
                let said = screen(&s).unwrap_or_default();
                *kept_off.entry(said).or_default() += 1;
            }
        }
        // Neither is the client left out, or the other radio in use.
        let next = match draw(3) {
            0 if client.is_some() => 15,
            0 if away => 16,
            _ => draw(17),
        };
        let what = match next {
            0 => {
                save(&s, |s| {
                    s.rtty_low_tone_hz = if s.rtty_low_tone_hz == 1275 {
                        2125
                    } else {
                        1275
                    }
                });
                "low tone"
            }
            1 => {
                save(&s, |s| {
                    s.rtty_shift_hz = if s.rtty_shift_hz == 170 { 850 } else { 170 }
                });
                "shift"
            }
            2 => {
                save(&s, |s| s.rtty_afsk_sideband = "lsb".into());
                "LSB"
            }
            3 | 4 => {
                save(&s, |s| s.rtty_afsk_sideband = "rtty".into());
                "the radio's RTTY"
            }
            5 => {
                save(&s, |s| s.rtty_reverse = !s.rtty_reverse);
                "reverse"
            }
            6 => {
                let mhz = [14.074, 14.080, 14.085][draw(3) as usize];
                s.engine.lock().unwrap().set_frequency(mhz, "20m", "RTTY");
                "dial"
            }
            7 if on_flex => {
                hand(&s, 33 + draw(6) as u8);
                moved = Some(Instant::now());
                "another program"
            }
            8 => {
                let to = ["digital", "phone"][draw(2) as usize];
                s.engine.lock().unwrap().set_operating_mode(to, false);
                to
            }
            9 | 10 => {
                let mut e = s.engine.lock().unwrap();
                e.set_operating_mode("rtty", false);
                e.set_tx_enabled(true);
                "rtty"
            }
            11 => {
                let mut e = s.engine.lock().unwrap();
                let on = e.tuning();
                e.set_tune(!on);
                "tune"
            }
            12 => {
                let mut e = s.engine.lock().unwrap();
                let on = e.rtty_state().latched;
                let _ = e.set_rtty_latched(!on);
                "continuous"
            }
            13 => {
                let _ = s.engine.lock().unwrap().rtty_send_text("RYRYRY");
                "over"
            }
            14 => {
                let mut e = s.engine.lock().unwrap();
                if draw(2) == 0 {
                    let _ = e.send_voice(message());
                    "voice"
                } else {
                    e.halt_tx();
                    e.set_tx_enabled(true);
                    "stop"
                }
            }
            15 if !away => {
                // A link is only ever changed once nothing is keyed on the old one.
                if client.is_some() {
                    s.engine.lock().unwrap().halt_tx();
                    s.run(200);
                }
                match client.take() {
                    None => {
                        client = s.state.rigctld_proc.take();
                        let keyed = s.rig.keyed;
                        s.rig = Rig::rigctld(&addr);
                        s.rig.keyed = keyed;
                        s.state.rig_asserted = false;
                    }
                    // The loop has started one of its own since.
                    Some(_) if s.state.rigctld_proc.is_some() => {}
                    back => {
                        s.state.rigctld_proc = back;
                        let d = s.state.rigctld_proc.as_ref().and_then(CatDaemon::flex);
                        let port = d.unwrap().local_addr().port();
                        let keyed = s.rig.keyed;
                        s.rig = Rig::rigctld(&format!("127.0.0.1:{port}"));
                        s.rig.keyed = keyed;
                        s.state.rig_asserted = false;
                    }
                }
                "client gone or back"
            }
            16 if client.is_none() && !s.rig.keyed && s.state.tx_until_ms.is_none() => {
                let (from, to) = if away { (other, 0) } else { (0, other) };
                switch(&mut s, &pool, from, to);
                away = !away;
                let mut e = s.engine.lock().unwrap();
                e.set_operating_mode("rtty", false);
                e.set_frequency(14.085, "20m", "RTTY");
                e.set_tx_enabled(true);
                "radio switch"
            }
            _ => "nothing",
        };
        trail.push(what.to_string());
        println!("seed {seed}, event {}: {what}", trail.len());
        for _ in 0..3 + draw(22) {
            s.backend.heard.lock().unwrap().clear();
            let was_own = !away && in_the_radios_rtty(&s);
            let just_moved =
                moved.is_some_and(|t: Instant| t.elapsed() < Duration::from_millis(400));
            s.step(now_unix_ms());
            std::thread::sleep(Duration::from_millis(20));
            let heard = std::mem::take(&mut *s.backend.heard.lock().unwrap());
            if heard.iter().all(|x| x.abs() < 0.01) {
                continue;
            }
            let e = s.engine.lock().unwrap();
            // At 12 kHz the 24 kHz sum reads a tone at twice its place.
            let part = &heard[..heard.len().min(2_400)];
            let tone = 0.5
                * (60..700)
                    .map(|k| k as f32 * 10.0)
                    .max_by(|a, b| level(part, *a).total_cmp(&level(part, *b)))
                    .unwrap();
            let d = s.state.rigctld_proc.as_ref().and_then(CatDaemon::flex);
            let snap = d.filter(|_| !away).map(|d| d.session().snapshot());
            let slice = snap.as_ref().and_then(|snap| snap.model.slices.get(&0));
            let flex = slice.is_some();
            let (mode, mark, at) = if let Some(m) = slice {
                let mode = m.mode.clone().unwrap_or_default();
                let mark = m.rtty_mark.unwrap_or(0) as f32;
                (mode, mark, m.frequency_mhz.unwrap_or(0.0))
            } else {
                ("DIGL".to_string(), 0.0, e.settings().dial_mhz)
            };
            let own = flex && mode == "RTTY";
            let lands = match mode.as_str() {
                "RTTY" => mark - tone,
                "DIGL" | "LSB" => -tone,
                _ => tone,
            };
            let rtty = e.settings().operating_mode == tempo_app::settings::OperatingMode::Rtty;
            if !rtty {
                // Another section's own signal: never into the radio's RTTY mode.
                if own {
                    wrong.push(format!("{what}: {tone} Hz into RTTY from another section"));
                }
                continue;
            }
            // Another program's change reaches Nexus as a report, after it has happened: the over
            // ends on the next pass, and what went out in between is not Nexus's to prevent. A report
            // that lands in the middle of a pass can name another mode than the pass played in, so
            // what counts is how the pass began.
            if (own || was_own) && just_moved {
                caught_out += 1;
                continue;
            }
            judged_passes += 1;
            in_the_mode += usize::from(own);
            let plan = tempo_app::bandplan::rtty_band_plan()[0].dial_mhz;
            let below = (e.rtty_channel_plan()[0].dial_mhz - plan) * 1e6;
            let shift = e.rtty_shift_hz() as f32;
            let judged = -below as f32;
            // On the choice the frequency itself is held too; without it a new dial during an over
            // is as it always was.
            let off = if own {
                ((at - e.settings().dial_mhz) * 1e6) as f32
            } else {
                0.0
            };
            let near = |f: f32| (lands + off - f).abs() <= 40.0;
            let tune = !own && e.tuning() && near(-1500.0);
            if !(near(judged) || near(judged - shift) || tune) {
                let last = trail[trail.len().saturating_sub(5)..].join(", ");
                wrong.push(format!(
                    "after {last}: {mode}, tone {tone}, lands {lands}+{off}, judged {judged}"
                ));
            }
            let said = e.rtty_state().keyer_error.unwrap_or_default();
            if own && said.contains("not keying") {
                wrong.push(format!("after {what}: sending, and the screen says {said}"));
            }
        }
    }
    // On the wire too: from a key in RTTY to its unkey, nothing moves the slice.
    let (mut mode, mut keyed, mut link) = (String::new(), false, 0);
    for (_, e) in s.log().iter() {
        let tempo_flexsim::Event::Command { conn, text, .. } = e else {
            continue;
        };
        if *conn != link {
            (link, keyed) = (*conn, false); // a lost connection's key went with it
        }
        if text.starts_with("xmit ") {
            keyed = text == "xmit 1";
        } else if keyed
            && mode == "RTTY"
            && ["slice tune 0", "slice set 0 mode", "slice set 0 rtty"]
                .iter()
                .any(|c| text.starts_with(c))
        {
            wrong.push(format!("{text}, to a keyed radio"));
        }
        if let Some(m) = text.strip_prefix("slice set 0 mode=") {
            mode = m.to_string();
        }
    }
    let rebuilt = s.rebuilt.load(std::sync::atomic::Ordering::Relaxed);
    assert!(seed % 2 == 1 || rebuilt, "premise: a link was lost");
    println!(
        "seed {seed}: {judged_passes} passes on the air judged, {in_the_mode} in the radio's RTTY \
         mode, {caught_out} just after another program moved the slice, {} keys, {} wrong",
        keys(&s),
        wrong.len()
    );
    println!("seed {seed}: kept off the air: {kept_off:#?}");
    let first = &wrong[..wrong.len().min(6)];
    assert!(wrong.is_empty(), "seed {seed}: {first:#?}");
    assert!(
        in_the_mode > 20 && keys(&s) > 5,
        "seed {seed}: hardly on the air: {trail:?}"
    );
}

#[test]
fn in_random_orders_every_signal_lands_where_it_is_judged_a() {
    random_orders(1);
}

#[test]
fn in_random_orders_every_signal_lands_where_it_is_judged_b() {
    random_orders(2);
}

#[test]
fn in_random_orders_every_signal_lands_where_it_is_judged_c() {
    random_orders(3);
}

mod waits;
