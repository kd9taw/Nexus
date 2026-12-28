//! Forward power on a radio whose Hamlib backend gives no watts (#489): the FT-450D, Hamlib model
//! 1046, on a direct serial link.
//!
//! The keyed poll reads Po with `l RFPOWER_METER_WATTS`. Hamlib 4.7.1's FT-450D declares
//! `RFPOWER_METER` and not `RFPOWER_METER_WATTS` (`rigctl -m 1046 --dump-caps`), so rigctld refuses
//! the read with `RPRT -1` before the radio is asked (`tests/rigctl_parse.c`, `get_level`: a level
//! the rig does not declare, and no extra level by that name, is `-RIG_EINVAL`; measured: a real
//! `rigctld -m 1046` answers `l RFPOWER_METER_WATTS` with `RPRT -1`). Three strikes, and the meter
//! was parked: no PWR, ever. Seven more
//! catalog models are in the same place (FT-450 1027, TS-2000 2014, TS-480 2028, SDRuno 2051,
//! QCX/QDX 2052, (tr)uSDX 2055, SDR Console 2056).
//!
//! Such a radio's Po is read with `l RFPOWER_METER`, a share of the radio's meter, and shown as
//! that share of the radio's rated watts, marked as derived. The rigctld here answers as Hamlib
//! does; the loop is the real `RadioLoop::step` with the radio keyed at the rig (the scene of
//! `yaesu_alc.rs`). What is asserted is what the meter is given, by value, and what was asked.
use super::*;

/// A rigctld for a radio keyed at the rig (`t` answers 1). `watts` is its answer to
/// `l RFPOWER_METER_WATTS`, `meter` its answer to `l RFPOWER_METER`. Every other line gets
/// `RPRT 0`, no reading, so the other meters drop out after their three strikes.
fn po_rigctld(watts: &'static str, meter: &'static str) -> (String, Arc<Mutex<Vec<String>>>) {
    po_rigctld_script(watts, &[meter])
}

/// [`po_rigctld`], its `l RFPOWER_METER` answers in order, the last one repeated.
fn po_rigctld_script(
    watts: &'static str,
    meters: &[&'static str],
) -> (String, Arc<Mutex<Vec<String>>>) {
    let meters = meters.to_vec();
    use std::io::{BufRead, BufReader, Write};
    let listener = crate::stand_in::listen();
    let addr = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
    let log = Arc::new(Mutex::new(Vec::<String>::new()));
    let log2 = Arc::clone(&log);
    std::thread::spawn(move || {
        let mut asked = 0;
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { break };
            let mut reader = BufReader::new(match stream.try_clone() {
                Ok(r) => r,
                Err(_) => continue,
            });
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let l = line.trim().to_string();
                log2.lock().unwrap().push(l.clone());
                let reply = match l.as_str() {
                    "f" => "14074000\n",
                    "t" => "1\n", // the operator is holding the mic key
                    "l RFPOWER_METER_WATTS" => watts,
                    "l RFPOWER_METER" => {
                        asked += 1;
                        meters[(asked - 1).min(meters.len() - 1)]
                    }
                    _ => "RPRT 0\n",
                };
                if stream.write_all(reply.as_bytes()).is_err() {
                    break;
                }
            }
        }
    });
    (addr, log)
}

/// An engine set to Hamlib `model`, its radio rated at `rated_watts`.
fn engine_for(model: u32, rated_watts: u32) -> Arc<Mutex<Engine>> {
    let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
    {
        let mut e = engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.rig_model = model;
        s.rated_watts = rated_watts;
        for p in &mut s.radios {
            p.rated_watts = rated_watts;
        }
        e.apply_settings(s);
    }
    engine
}

/// Four seconds of an over on the rigctld at `addr`: the radio status, and every line sent.
fn an_over(engine: &Arc<Mutex<Engine>>, addr: &str) -> tempo_app::dto::RadioStatus {
    let mut rig = Rig::rigctld(addr);
    let mut backend = MockBackend::new();
    let mut state = loop_state_for(engine);
    let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
    let mut station = StationSinks::new();
    let mut t = 0.0;
    for _ in 0..80 {
        t += 50.0;
        state
            .step(
                engine,
                &mut backend,
                &mut rig,
                &sinks,
                t,
                &mut ra,
                &mut rr,
                &mut station,
            )
            .unwrap();
    }
    assert!(
        state.rig_keyed,
        "control: the radio must be keyed, or no meter is read at all"
    );
    engine.lock().unwrap().snapshot().radio
}

/// ⭐ THE FT-450D SHOWS ITS POWER. rigctld refuses the watts; the radio's meter reads 0.45 of its
/// scale; the radio is rated 100 W, so the meter shows 45 W, marked derived. A 200 W rating on
/// the same reading shows 90 W: the figure is the rating's share, not Hamlib's watts.
#[test]
fn a_radio_without_a_watts_reading_shows_its_meter_share_of_its_rated_watts() {
    // `RPRT -1` is rigctld's own refusal (measured); `-11` is a backend's "not available".
    for (refusal, rated, want) in [
        ("RPRT -1\n", 100u32, 45.0f32),
        ("RPRT -1\n", 200, 90.0),
        ("RPRT -11\n", 100, 45.0),
    ] {
        let (addr, log) = po_rigctld(refusal, "0.450000\n");
        let radio = an_over(&engine_for(1046, rated), &addr);
        let sent = log.lock().unwrap().clone();
        assert!(
            radio.tx_po_w.is_some_and(|w| (w - want).abs() < 1e-3),
            "{refusal:?}, rated {rated} W: the meter shows {want} W, got {:?} — {sent:?}",
            radio.tx_po_w
        );
        assert!(
            radio.tx_po_derived,
            "rated {rated} W: the figure is marked derived"
        );
        assert_eq!(
            sent.iter()
                .filter(|l| *l == "l RFPOWER_METER_WATTS")
                .count(),
            1,
            "the refused watts read is not asked again — {sent:?}"
        );
        assert!(
            sent.iter().any(|l| l == "l RFPOWER_METER"),
            "the radio's own meter is read instead — {sent:?}"
        );
    }
}

/// …and a radio that answers watts is read exactly as before: its own watts, not marked derived,
/// and never asked for `RFPOWER_METER`.
#[test]
fn a_radio_that_reports_watts_is_unchanged() {
    let (addr, log) = po_rigctld("45.000000\n", "0.450000\n");
    let radio = an_over(&engine_for(1035, 100), &addr);
    let sent = log.lock().unwrap().clone();
    assert_eq!(radio.tx_po_w, Some(45.0), "{sent:?}");
    assert!(
        !radio.tx_po_derived,
        "the radio's own watts are not derived"
    );
    assert!(
        !sent.iter().any(|l| l == "l RFPOWER_METER"),
        "no other power read is sent — {sent:?}"
    );
}

/// A watts read that merely goes unanswered is a miss, not a refusal: no number, or Hamlib's
/// timeout (`RPRT -5`). The meter is parked after its three strikes as it always was, and nothing
/// else is asked in its place.
#[test]
fn a_watts_read_that_is_not_answered_is_not_a_refusal() {
    for miss in ["RPRT 0\n", "RPRT -5\n"] {
        let (addr, log) = po_rigctld(miss, "0.450000\n");
        let radio = an_over(&engine_for(1046, 100), &addr);
        let sent = log.lock().unwrap().clone();
        assert_eq!(radio.tx_po_w, None, "{miss:?}: {sent:?}");
        assert!(
            !sent.iter().any(|l| l == "l RFPOWER_METER"),
            "{miss:?}: no other power read is sent — {sent:?}"
        );
    }
}

/// Four seconds of an over Nexus runs itself in a DATA mode, the one kind the no-RF watch judges
/// (`RadioLoop::rf_watchable`: an over of Nexus's own, a continuous carrier). The radio status it
/// left behind.
fn a_data_over(engine: &Arc<Mutex<Engine>>, addr: &str) -> tempo_app::dto::RadioStatus {
    a_data_over_of(engine, addr, 80)
}

/// [`a_data_over`], `ticks` of 50 ms long.
fn a_data_over_of(
    engine: &Arc<Mutex<Engine>>,
    addr: &str,
    ticks: u32,
) -> tempo_app::dto::RadioStatus {
    a_data_over_keyed_by(engine, Rig::rigctld(addr), ticks)
}

/// [`a_data_over_of`] on `rig`, whatever keys it.
fn a_data_over_keyed_by(
    engine: &Arc<Mutex<Engine>>,
    mut rig: Rig,
    ticks: u32,
) -> tempo_app::dto::RadioStatus {
    let mut backend = MockBackend::new();
    let mut state = loop_state_for(engine);
    state.cur_md = "PKTUSB".to_string();
    let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
    let mut station = StationSinks::new();
    let mut t = 0.0;
    for _ in 0..ticks {
        t += 50.0;
        // The over is opened again each tick: the loop ends one it finds no transmission for
        // (nothing here queued audio), and the watch has judged the tick by then. The control
        // in the test below is what proves the watch judges this scene.
        state.tx_until_ms = Some(1.0e12);
        state
            .step(
                engine,
                &mut backend,
                &mut rig,
                &sinks,
                t,
                &mut ra,
                &mut rr,
                &mut station,
            )
            .unwrap();
    }
    engine.lock().unwrap().snapshot().radio
}

/// ⭐ A DERIVED FIGURE IS DISPLAY ONLY (the transmit review). It is an estimate, so it is never the
/// power the contact is logged at, and a share of 0 is never taken for "nothing radiated": on the
/// Kenwood backends the share reads 0 whenever Hamlib's own PTT state says unkeyed. Asserted
/// against the control that bites: the same over with the radio's own watts records the over's
/// power, and the radio's own zero raises the no-RF note.
#[test]
fn a_derived_figure_is_never_logged_and_never_judged() {
    use tempo_app::engine::PredictionPowerSource as Src;
    // The control: the radio's own watts are the over's power, and its own zero is called out.
    let (addr, _) = po_rigctld("45.000000\n", "0.450000\n");
    let engine = engine_for(1035, 100);
    an_over(&engine, &addr);
    assert_eq!(
        engine.lock().unwrap().prediction_power().source,
        Src::Rig,
        "control: the radio's own watts are recorded as the over's power"
    );
    let (addr, _) = po_rigctld("0.000000\n", "0.000000\n");
    let radio = a_data_over(&engine_for(1035, 100), &addr);
    assert!(
        radio.cat_detail.contains("ZERO forward power"),
        "control: the radio's own zero raises the no-RF note — {:?}",
        radio.cat_detail
    );

    // The derived figure: shown, never recorded, never judged.
    let (addr, _) = po_rigctld("RPRT -1\n", "0.450000\n");
    let engine = engine_for(1046, 100);
    let radio = an_over(&engine, &addr);
    assert!(
        radio.tx_po_derived && radio.tx_po_w.is_some(),
        "scene: a derived figure is shown"
    );
    assert_eq!(
        engine.lock().unwrap().prediction_power().source,
        Src::Default,
        "a derived figure is never the over's power"
    );
    let (addr, log) = po_rigctld("RPRT -1\n", "0.000000\n");
    let radio = a_data_over(&engine_for(1046, 100), &addr);
    assert!(
        log.lock().unwrap().iter().any(|l| l == "l RFPOWER_METER"),
        "scene: the share was read during the over"
    );
    assert!(
        !radio.cat_detail.contains("ZERO forward power"),
        "a share of 0 raises no no-RF note — {:?}",
        radio.cat_detail
    );
}

/// ⭐ THE SCREEN IS TOLD, not only the CAT status: an over that puts out nothing raises the
/// snapshot's own flag, by the watch's one verdict. Nothing in its first two seconds, nothing with
/// power, nothing where the radio reports no watts at all or only a share of its meter.
#[test]
fn an_over_without_power_is_told_to_the_screen() {
    let over = |watts, meter, ticks| {
        let (addr, _) = po_rigctld(watts, meter);
        a_data_over_of(&engine_for(3073, 100), &addr, ticks).no_power_out
    };
    assert!(over("0.000000\n", "0.000000\n", 80), "4 s of 0 W");
    assert!(
        !over("0.000000\n", "0.000000\n", 36),
        "1.8 s: the carrier may still be building"
    );
    assert!(!over("5.000000\n", "0.050000\n", 80), "5 W");
    assert!(!over("RPRT 0\n", "RPRT 0\n", 80), "no power reading");
    assert!(!over("RPRT -1\n", "0.000000\n", 80), "a share of 0");
}

/// ⭐ A ZERO THE RADIO WAS NEVER ASKED FOR IS NOT "NO POWER"
/// ([`crate::rigmodels::zero_watts_is_the_radios`]). Hamlib's TS-590 driver answers 0 W by itself
/// while Hamlib did not key the radio, so one keyed by VOX or by a line of Nexus's own was told
/// "no power" on every over it sent; FLRig answers 0 for every radio it has no power meter for.
/// Neither the screen nor the CAT status may say it. The controls: the same zero from a radio that
/// was asked, and from a TS-590 keyed over CAT, still does.
#[test]
fn a_zero_the_radio_was_never_asked_for_raises_nothing() {
    let line = || PttMode::Serial {
        port: "COM9".into(),
        line: SerialLine::Rts,
    };
    for (model, mode, judged) in [
        (3073, PttMode::Vox, true),
        (3073, line(), true),
        (2041, PttMode::Vox, true),
        (2037, PttMode::Cat, true),
        (2037, PttMode::CatData, true),
        (2, PttMode::Cat, true),
        (2031, PttMode::Vox, false),
        (2037, PttMode::Vox, false),
        (2037, line(), false),
        (2053, line(), false),
        (2, PttMode::Vox, false),
        (4, PttMode::Cat, false),
        (4, PttMode::Vox, false),
    ] {
        let (addr, _) = po_rigctld("0.000000\n", "0.000000\n");
        let scene = format!("model {model}, {mode:?}");
        let rig = Rig::with_control(Some(addr), mode);
        let radio = a_data_over_keyed_by(&engine_for(model, 100), rig, 80);
        assert_eq!(radio.tx_po_w, Some(0.0), "{scene}: the zero was read");
        assert_eq!(radio.no_power_out, judged, "{scene}: the screen");
        assert_eq!(
            radio.cat_detail.contains("ZERO forward power"),
            judged,
            "{scene}: the CAT status, {:?}",
            radio.cat_detail
        );
    }
}

/// #646: a rigctld that refuses `RFPOWER_METER_WATTS` and then answers `RFPOWER_METER` in WATTS, as
/// wfview's does (its level table has no `RFPOWER_METER_WATTS`, and `RFPOWER_METER` is its own
/// calibrated meter, 15.0 for 15 W on an IC-7300). Read as a share, 9.1 W on a 100 W radio showed
/// as 910 W. Still an estimate on the meter: these are the other program's watts.
#[test]
fn a_meter_that_answers_in_watts_is_not_multiplied_by_the_rated_watts() {
    for (meter, rated, want) in [
        ("9.100000\n", 100u32, 9.1f32),
        ("15.000000\n", 100, 15.0),
        ("15.000000\n", 10, 15.0),
        // Controls: a share, up to the 1.2 an Icom's meter can reach, is still a share.
        ("1.000000\n", 100, 100.0),
        ("1.200000\n", 100, 120.0),
    ] {
        let (addr, log) = po_rigctld("RPRT -1\n", meter);
        let radio = an_over(&engine_for(1046, rated), &addr);
        let sent = log.lock().unwrap().clone();
        assert!(
            radio.tx_po_w.is_some_and(|w| (w - want).abs() < 1e-3),
            "{meter:?}, rated {rated} W: {want} W, got {:?} — {sent:?}",
            radio.tx_po_w
        );
        assert!(radio.tx_po_derived, "{meter:?}: still marked an estimate");
    }
}

/// …and once the link's meter has read in watts it stays in watts: the 0.8 W of a fade or a ramp
/// on the same link is 0.8 W, not 80.
#[test]
fn a_link_whose_meter_reads_in_watts_keeps_them_at_low_power() {
    let (addr, _log) = po_rigctld_script("RPRT -1\n", &["15.000000\n", "0.800000\n"]);
    let radio = an_over(&engine_for(1046, 100), &addr);
    assert!(
        radio.tx_po_w.is_some_and(|w| (w - 0.8).abs() < 1e-3),
        "0.8 W, got {:?}",
        radio.tx_po_w
    );
}
