//! Sound-card RTTY in the radio's own RTTY mode, on Nexus's own Flex client: what goes to the
//! radio, when an over may key, and where the tones sent land on the air.
//!
//! The facts the simulated radio stands for are FlexRadio's: in RTTY mode the radio transmits the
//! audio it is sent (help centre, the article on RTTY from a program over
//! DAXv2: slice in RTTY, transmit audio from DAX, transmit cuts 2010 and 2410 Hz), and the
//! slice's frequency is where its mark tone (`rtty_mark`, API page `TCPIP-slice`) lands, on lower
//! sideband. No real radio has been measured.

use super::*;

/// A radio that reports its RTTY mode with its own mark and shift, and then each one it is set.
/// `transmit`: the transmit cuts it reports once in RTTY mode.
fn rtty_radio(mark: u32, transmit: &str) -> SimSession {
    let mut s = reports(&["DIGL", "DIGU"]);
    let mut on = |command: &str, items: Vec<String>| {
        s.rules.push((
            Pattern::Exact(command.to_string()),
            vec![Rule {
                code: "0".to_string(),
                message: String::new(),
                items: items.into_iter().map(Item::Send).collect(),
            }],
        ));
    };
    on(
        "slice set 0 mode=RTTY",
        vec![
            "S{h}|slice 0 mode=RTTY rtty_mark=2295 rtty_shift=200".into(),
            format!("S0|transmit {transmit}"),
        ],
    );
    on(
        &format!("slice set 0 rtty_mark={mark}"),
        vec![format!("S{{h}}|slice 0 rtty_mark={mark}")],
    );
    on(
        "slice set 0 rtty_shift=170",
        vec!["S{h}|slice 0 rtty_shift=170".into()],
    );
    // No key goes out until the radio reports the frequency the licence check judged.
    on(
        "slice tune 0 14.085000",
        vec!["S{h}|slice 0 RF_frequency=14.085000".into()],
    );
    s
}

/// The loop in RTTY on 14.085 with AFSK on `side` and the saved low tone `low`, native audio on.
fn rtty_scene(session: SimSession, side: &str, low: u32) -> FlexScene {
    in_rtty(FlexScene::with_session(true, session), side, low)
}

fn in_rtty(mut s: FlexScene, side: &str, low: u32) -> FlexScene {
    {
        let mut e = s.engine.lock().unwrap();
        let mut st = e.settings().clone();
        st.rtty_afsk_sideband = side.into();
        st.rtty_low_tone_hz = low;
        e.apply_settings(st);
        e.set_operating_mode("rtty", false); // arms TX
        e.set_frequency(14.085, "20m", "RTTY");
    }
    run_until(&mut s, "the radio on Nexus's DAX", |s| {
        s.backend.tee.lock().unwrap().is_some()
            && s.log()
                .iter()
                .any(|(_, e)| command(e, "transmit set dax=1"))
    });
    s
}

fn send_over(s: &mut FlexScene) {
    s.engine
        .lock()
        .unwrap()
        .rtty_send_text("RYRYRYRY")
        .expect("the over is taken");
    s.run(2_000); // keyed by now, or refused
    let deadline = Instant::now() + Duration::from_secs(10);
    let ended = |s: &FlexScene| s.log().iter().any(|(_, e)| command(e, "xmit 0"));
    while keys(s) > 0 && !ended(s) && Instant::now() < deadline {
        s.run(100);
    }
}

/// What was sent the radio about its slice and its transmitter, in order, once each in a row. The
/// slice's DAX channel is given by the audio's own thread, before or after the loop sets the mode,
/// so its place is not a promise: it is checked here (once, and before any key) and left out.
fn wire(s: &FlexScene) -> Vec<String> {
    let mut w: Vec<String> = sent(&s.sim.log(), 0)
        .into_iter()
        .filter(|c| c.starts_with("slice set") || c.starts_with("filt") || c.starts_with("xmit"))
        .collect();
    w.dedup();
    let dax = |c: &String| c == "slice set 0 dax=1";
    assert_eq!(w.iter().filter(|c| dax(c)).count(), 1, "{w:?}");
    let key = w.iter().position(|c| c == "xmit 1").unwrap_or(w.len());
    assert!(w.iter().position(dax).unwrap() < key, "{w:?}");
    w.retain(|c| !dax(c));
    w
}

/// How strong `hz` is in `audio` (24 kHz), by a single-bin Fourier sum.
fn level(audio: &[f32], hz: f32) -> f32 {
    let (mut re, mut im) = (0.0f32, 0.0f32);
    for (n, x) in audio.iter().enumerate() {
        let p = std::f32::consts::TAU * ((hz * n as f32 / 24_000.0) % 1.0);
        re += x * p.cos();
        im += x * p.sin();
    }
    re.hypot(im) / audio.len() as f32
}

/// The strongest tone, to 5 Hz, in the first 20 ms on the air and in the 75 ms from 50 ms on. An
/// over opens on the LTRS character: one bit (22 ms) of space, then 5 bits and the stop of mark.
fn first_tones(audio: &[f32]) -> [f32; 2] {
    let start = audio.iter().position(|x| x.abs() > 0.01).expect("audio");
    [0..480, 1_200..3_000].map(|part| {
        let part = &audio[start + part.start..start + part.end];
        (60..700)
            .map(|k| k as f32 * 5.0)
            .max_by(|a, b| level(part, *a).total_cmp(&level(part, *b)))
            .unwrap()
    })
}

/// ⭐ THE CHOICE: the radio in RTTY, its mark and shift set from Nexus's own before the key, and
/// the mark tone sent landing on the frequency shown. The radio's own mark was 2295.
#[test]
fn the_radio_is_put_in_rtty_with_nexuss_tones_and_the_mark_lands_on_the_dial() {
    for (low, cuts) in [(2125u32, "lo=2010 hi=2410"), (1275, "lo=1160 hi=1560")] {
        let mut s = rtty_scene(rtty_radio(low, cuts), "rtty", low);
        send_over(&mut s);
        assert_eq!(
            wire(&s),
            [
                "slice set 0 mode=RTTY".to_string(),
                format!("slice set 0 rtty_mark={low}"),
                "slice set 0 rtty_shift=170".to_string(),
                "xmit 1".to_string(),
                "xmit 0".to_string(),
            ],
            "low tone {low}"
        );
        let audio = dax_tx_audio(&s);
        // On the air: the slice's frequency, plus the mark the radio was given, less the tone.
        let [space, mark] = first_tones(&audio).map(|tone| low as f32 - tone);
        assert!(
            mark.abs() <= 15.0,
            "low tone {low}: mark {mark} Hz from the dial"
        );
        assert!(
            (space + 170.0).abs() <= 25.0,
            "low tone {low}: space {space} Hz from the dial"
        );
    }
}

/// THE DEFAULT IS BYTE FOR BYTE WHAT IT WAS: LSB and USB send the radio the mode, the key and the
/// unkey, and nothing about RTTY. The lists were read off the code before the choice existed.
#[test]
fn either_data_sideband_sends_the_radio_exactly_what_it_did() {
    for (side, word) in [("lsb", "DIGL"), ("usb", "DIGU")] {
        let mut s = rtty_scene(rtty_radio(2125, "lo=100 hi=2900"), side, 2125);
        send_over(&mut s);
        let mode = format!("slice set 0 mode={word}");
        let want = [mode.as_str(), "xmit 1", "xmit 0"];
        assert_eq!(wire(&s), want, "{side}");
        assert!(
            !sent(&s.sim.log(), 0).iter().any(|c| c.contains("rtty")),
            "{side}"
        );
    }
}

/// A mark the radio never confirms keys nothing, and the RTTY screen says why.
#[test]
fn an_over_is_not_keyed_until_the_radio_reports_the_mark() {
    let mut session = rtty_radio(2125, "lo=2010 hi=2410");
    for (p, rules) in &mut session.rules {
        if *p == Pattern::Exact("slice set 0 rtty_mark=2125".into()) {
            rules[0].items.clear();
        }
    }
    let mut s = rtty_scene(session, "rtty", 2125);
    send_over(&mut s);
    assert_eq!(keys(&s), 0, "{:?}", wire(&s));
    let why = s.engine.lock().unwrap().rtty_state().keyer_error;
    assert!(
        why.as_deref().is_some_and(|w| w.contains("mark")),
        "{why:?}"
    );
}

/// Neither tone inside the radio's transmit cuts: nothing would go out, so nothing is keyed and
/// the reason names the cuts. One tone inside is the operator's own affair.
#[test]
fn an_over_wholly_outside_the_transmit_cuts_is_not_keyed() {
    let mut s = rtty_scene(rtty_radio(1275, "lo=2010 hi=2410"), "rtty", 1275);
    send_over(&mut s);
    assert_eq!(keys(&s), 0, "{:?}", wire(&s));
    let why = s.engine.lock().unwrap().rtty_state().keyer_error;
    assert!(
        why.as_deref()
            .is_some_and(|w| w.contains("2010") && w.contains("2410")),
        "{why:?}"
    );
    let mut s = rtty_scene(rtty_radio(1275, "lo=1005 hi=1375"), "rtty", 1275);
    send_over(&mut s);
    assert_eq!(keys(&s), 1, "control: {:?}", wire(&s));
}

/// The slice moved out of RTTY by hand, in another program: no over in the mode it is in now.
#[test]
fn an_over_is_not_keyed_in_a_mode_changed_at_the_radio() {
    let mut session = rtty_radio(2125, "lo=2010 hi=2410");
    // The simulator speaks only when spoken to: this level stands for the hand on the radio.
    session.rules.push((
        Pattern::Exact("slice set 0 audio_level=33".into()),
        vec![Rule {
            code: "0".to_string(),
            message: String::new(),
            items: vec![Item::Send("S0|slice 0 mode=DIGU".into())],
        }],
    ));
    let mut s = rtty_scene(session, "rtty", 2125);
    run_until(&mut s, "the slice in RTTY", |s| {
        slice_mode(s).as_deref() == Some("RTTY")
    });
    s.run(500);
    let d = s.state.rigctld_proc.as_ref().and_then(CatDaemon::flex);
    let d = d.expect("the client");
    d.session()
        .request(
            tempo_net::flex::encode::Command::SliceAudioLevel {
                slice: 0,
                level: 33,
            },
            Duration::from_secs(2),
        )
        .expect("the radio answers");
    assert!(d.session().wait_until(Duration::from_secs(2), |s| {
        s.model.slices[&0].mode.as_deref() == Some("DIGU")
    }));
    let mut rig = Rig::rigctld(&format!("127.0.0.1:{}", d.local_addr().port()));
    assert!(rig.ptt(true).is_err(), "the key is refused");
    assert_eq!(keys(&s), 0);
}

/// ⭐ A RADIO THAT REFUSES ITS RTTY MODE gets today's data mode, says so, and the over goes out as
/// it always has; the plan and the log are the data mode's again.
#[test]
fn a_refused_rtty_mode_falls_back_to_the_data_mode_and_says_so() {
    let mut session = rtty_radio(2125, "lo=100 hi=2900");
    for (p, rules) in &mut session.rules {
        if *p == Pattern::Exact("slice set 0 mode=RTTY".into()) {
            rules[0].code = tempo_flexsim::fault::REFUSED.to_string();
            rules[0].items.clear();
        }
    }
    let mut s = rtty_scene(session, "rtty", 2125);
    run_until(&mut s, "the slice on the data side", |s| {
        slice_mode(s).as_deref() == Some("PKTLSB")
    });
    run_until(&mut s, "the refusal on the CAT line", |s| {
        let said = cat_status(s).1;
        said.contains("RTTY") && said.contains("PKTLSB") && !said.contains("AFSK")
    });
    s.run(300);
    assert_eq!(s.engine.lock().unwrap().settings().rig_mode(), "PKTLSB");
    send_over(&mut s);
    assert_eq!(keys(&s), 1, "{:?}", wire(&s));
    assert!(!sent(&s.sim.log(), 0).iter().any(|c| c.contains("rtty_")));
}

/// Stop TX cuts an over in the radio's RTTY mode as in any other: unkeyed at once, the rest of
/// the audio dropped.
#[test]
fn stop_tx_cuts_an_over_in_the_radios_rtty_mode() {
    let mut s = rtty_scene(rtty_radio(2125, "lo=2010 hi=2410"), "rtty", 2125);
    s.engine
        .lock()
        .unwrap()
        .rtty_send_text(&"RY".repeat(40))
        .unwrap();
    run_until(&mut s, "the over keyed", |s| keys(s) == 1);
    assert_eq!(slice_mode(&s).as_deref(), Some("RTTY"));
    let at = Instant::now();
    s.engine.lock().unwrap().halt_tx();
    run_until(&mut s, "the unkey", |s| {
        s.log().iter().any(|(_, e)| command(e, "xmit 0"))
    });
    assert!(at.elapsed() < Duration::from_secs(1), "{:?}", at.elapsed());
    s.run(1_000);
    assert_eq!(keys(&s), 1, "nothing keyed again");
}

/// Tune sends the mark tone, which the RTTY transmit filter passes and which lands on the dial; a
/// 1500 Hz tone would be cut away. In the data mode it stays the tone it was.
#[test]
fn tune_sends_the_mark_tone_in_the_radios_rtty_mode() {
    for (side, tone) in [("rtty", 2125.0), ("lsb", 1500.0)] {
        let mut s = rtty_scene(rtty_radio(2125, "lo=2010 hi=2410"), side, 2125);
        s.run(500);
        s.engine.lock().unwrap().set_tune(true);
        s.run(1_000);
        s.engine.lock().unwrap().set_tune(false);
        run_until(&mut s, "the unkey", |s| {
            s.log().iter().any(|(_, e)| command(e, "xmit 0"))
        });
        let [_, sent] = first_tones(&dax_tx_audio(&s));
        assert!((sent - tone).abs() <= 30.0, "{side}: {sent} Hz");
    }
}

/// A low tone saved while the radio is already in RTTY reaches the radio before the next key.
#[test]
fn a_new_low_tone_is_given_to_the_radio_before_the_next_over() {
    let mut session = rtty_radio(2125, "lo=100 hi=2900");
    session.rules.push((
        Pattern::Exact("slice set 0 rtty_mark=1275".into()),
        vec![Rule {
            code: "0".to_string(),
            message: String::new(),
            items: vec![Item::Send("S{h}|slice 0 rtty_mark=1275".into())],
        }],
    ));
    let mut s = rtty_scene(session, "rtty", 2125);
    run_until(&mut s, "the first mark", |s| {
        s.log()
            .iter()
            .any(|(_, e)| command(e, "slice set 0 rtty_mark=2125"))
    });
    {
        let mut e = s.engine.lock().unwrap();
        let mut st = e.settings().clone();
        st.rtty_low_tone_hz = 1275;
        e.apply_settings(st);
    }
    run_until(&mut s, "the new mark", |s| {
        s.log()
            .iter()
            .any(|(_, e)| command(e, "slice set 0 rtty_mark=1275"))
    });
    send_over(&mut s);
    assert_eq!(keys(&s), 1, "{:?}", wire(&s));
    let [_, sent] = first_tones(&dax_tx_audio(&s));
    assert!((sent - 1275.0).abs() <= 30.0, "{sent} Hz");
}

mod over;
