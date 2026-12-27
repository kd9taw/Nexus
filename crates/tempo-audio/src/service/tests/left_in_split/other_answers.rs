//! What a radio answers counts only for that radio. The loop reads with the engine unlocked, so
//! the operator can change radio while an answer is on its way: radio A's dial, just turned at its
//! knob, was then taken for radio B's, and B was TUNED there; A's mode, keyed state, levels and
//! meters stood on B's screen.
//!
//! One test row per kind of answer, each through the real `handoff_if_switched` and
//! `RadioLoop::step`, the radio changed between A taking the question and its answer. CONTROL in
//! every row: with no change of radio the same answer IS taken.
use super::*;
use tempo_app::dto::RadioStatus;

type Shown = fn(&RadioStatus) -> String;

struct Row {
    what: &'static str,
    /// What A says while its answer is on its way, to lines starting so.
    says: &'static [(&'static str, &'static str)],
    /// The question whose answer crosses the change of radio.
    line: &'static str,
    ready: fn(&mut Station),
    shown: Shown,
}

const RANGES: &str = "0\n1042\n1\n100000 30000000 0x1ff -1 -1 0x3 0xf\n0 0 0 0 0 0 0\n\
                      0 0 0 0 0 0 0\n0x1ff 1\n0 0\n0x1ff 2400\n0 0\n9999\n9999\n0\n0\n10 20 0\n6 12 0\n";

fn nothing(_: &mut Station) {}

/// Nothing but the fast dial read is due.
fn no_heavy_poll(s: &mut Station) {
    s.state.last_rig_poll = 1e12;
}

/// …and the fast S-meter read, on a link quick enough for it, with no reader of its own.
fn fast_smeter(s: &mut Station) {
    no_heavy_poll(s);
    s.state.smeter_supported = Some(true);
    s.state.applied.baud = 115_200;
    let mut e = s.engine.lock().unwrap();
    let mut set = e.settings().clone();
    set.baud = 115_200;
    e.apply_settings(set);
}

/// Every dial read and S-meter read is the heavy poll's.
fn no_fast_reads(s: &mut Station) {
    s.state.last_freq_poll = 1e12;
    s.state.last_smeter_poll = 1e12;
    s.state.smeter_supported = Some(true);
}

fn level<const SLOT: usize>(s: &mut Station) {
    s.state.level_supported[SLOT] = None;
}

fn if_shift(s: &mut Station) {
    level::<LVL_IF_SHIFT>(s);
    s.state.if_shift_caps = Some(crate::baud_ladder::IfShiftCaps {
        min_hz: -1_200,
        max_hz: 1_200,
        step_hz: 20,
    });
}

fn contour(s: &mut Station) {
    let r = |min, max, step| crate::baud_ladder::ExtRange { min, max, step };
    for slot in [LVL_CONTOUR, LVL_CONTOUR_FREQ, LVL_CONTOUR_LEVEL] {
        s.state.level_supported[slot] = None;
    }
    s.state.contour_caps = Some(crate::baud_ladder::ContourCaps {
        freq: Some(r(10, 3_200, 1)),
        level: Some(r(-40, 20, 1)),
    });
}

fn if_shift_and_slow_reads(s: &mut Station) {
    if_shift(s);
    no_fast_reads(s);
}

fn contour_and_slow_reads(s: &mut Station) {
    contour(s);
    no_fast_reads(s);
}

/// Radio A as an FTDX101D, the one Yaesu that says how hot its final is.
fn says_its_temperature(s: &mut Station) {
    s.state.applied.rig_model = 1040;
    let mut e = s.engine.lock().unwrap();
    let mut set = e.settings().clone();
    set.rig_model = 1040;
    e.apply_settings(set);
}

fn names_a_vfo(s: &mut Station) {
    s.state.vfo_read_native = Some(true);
}

/// Radio A keyed at its own microphone, and Nexus knows: its transmit meters are read.
fn on_the_air(s: &mut Station) {
    s.a.lock().unwrap().mic = true;
    s.run(1_100.0);
    assert!(s.radio().rig_keyed, "premise");
}

fn rows() -> Vec<Row> {
    let row = |what, says, line, ready, shown| Row {
        what,
        says,
        line,
        ready,
        shown,
    };
    vec![
        row("mode", &[("m", "CW\n500\n")], "m", nothing, |r| {
            format!("{:?}", r.rig_mode)
        }),
        row("filter width", &[("m", "USB\n1700\n")], "m", nothing, |r| {
            format!("{:?}", r.filter_width_hz)
        }),
        row("PTT", &[("t", "1\n")], "t", nothing, |r| {
            r.rig_keyed.to_string()
        }),
        row(
            "S-meter, fast read",
            &[("l STRENGTH", "17\n")],
            "l STRENGTH",
            fast_smeter,
            |r| format!("{:?}", r.smeter_db),
        ),
        row(
            "S-meter, slow read",
            &[("l STRENGTH", "17\n")],
            "l STRENGTH",
            no_fast_reads,
            |r| format!("{:?}", r.smeter_db),
        ),
        row(
            "power",
            &[("l RFPOWER", "0.77\n")],
            "l RFPOWER",
            level::<LVL_RFPOWER>,
            |r| format!("{:?}", r.rf_power),
        ),
        row(
            "microphone gain",
            &[("l MICGAIN", "0.77\n")],
            "l MICGAIN",
            level::<LVL_MICGAIN>,
            |r| format!("{:?}", r.mic_gain),
        ),
        row(
            "compression",
            &[("l COMP", "0.77\n")],
            "l COMP",
            level::<LVL_COMP>,
            |r| format!("{:?}", r.comp_level),
        ),
        row(
            "notch frequency",
            &[("l NOTCHF", "1234\n")],
            "l NOTCHF",
            level::<LVL_NOTCHF>,
            |r| format!("{:?}", r.notch_freq_hz),
        ),
        row(
            "AF gain",
            &[("l AF", "0.77\n")],
            "l AF",
            level::<LVL_AF>,
            |r| format!("{:?}", r.af_gain),
        ),
        row(
            "RF gain",
            &[("l RF", "0.77\n")],
            "l RF",
            level::<LVL_RF>,
            |r| format!("{:?}", r.rf_gain),
        ),
        row(
            "squelch",
            &[("l SQL", "0.77\n")],
            "l SQL",
            level::<LVL_SQL>,
            |r| format!("{:?}", r.squelch),
        ),
        row(
            "monitor gain",
            &[("l MONITOR_GAIN", "0.77\n")],
            "l MONITOR_GAIN",
            level::<LVL_MONITOR_GAIN>,
            |r| format!("{:?}", r.monitor_gain),
        ),
        row(
            "attenuator",
            &[("l ATT", "12\n")],
            "l ATT",
            level::<LVL_ATT>,
            |r| format!("{:?}", r.att_db),
        ),
        row(
            "preamp",
            &[("l PREAMP", "10\n")],
            "l PREAMP",
            level::<LVL_PREAMP>,
            |r| format!("{:?}", r.preamp_db),
        ),
        row(
            "noise reduction level",
            &[("l NR", "0.77\n")],
            "l NR",
            level::<LVL_NR>,
            |r| format!("{:?}", r.nr_level),
        ),
        row("AGC", &[("l AGC", "3\n")], "l AGC", level::<LVL_AGC>, |r| {
            format!("{:?}", r.agc)
        }),
        row("DSP switches", &[("u NB", "1\n")], "u NB", nothing, |r| {
            format!("{:?}", r.nb)
        }),
        row("IF shift", &[("l IF", "-340\n")], "l IF", if_shift, |r| {
            format!("{:?}", r.if_shift_hz)
        }),
        // What the loop holds of A is told on every poll: on one the change of radio came in too.
        row("IF shift range", &[], "f", if_shift_and_slow_reads, |r| {
            format!("{:?}", r.if_shift_range)
        }),
        row(
            "contour",
            &[("l CONTOUR_LEVEL", "-17\n")],
            "l CONTOUR_LEVEL",
            contour,
            |r| format!("{:?}", r.contour),
        ),
        row("contour range", &[], "f", contour_and_slow_reads, |r| {
            r.contour.is_some().to_string()
        }),
        row(
            "receive range",
            &[("\\dump_state", RANGES)],
            "\\dump_state",
            |s| s.state.rx_ranges_probed = false,
            |r| format!("{:?}{:?}", r.rx_ranges_mhz, r.att_steps_db),
        ),
        row(
            "tuner",
            &[("u TUNER", "1\n")],
            "u TUNER",
            |s| s.state.tuner_probed = false,
            |r| format!("{:?}", r.atu),
        ),
        row("VFO", &[("v", "VFOB\n")], "v", names_a_vfo, |r| {
            r.active_vfo.clone()
        }),
        row("receiver", &[("v", "Sub\n")], "v", names_a_vfo, |r| {
            format!("{:?}", r.receiver)
        }),
        row("SWR", &[("l SWR", "2.7\n")], "l SWR", on_the_air, |r| {
            format!("{:?}", r.tx_swr)
        }),
        row(
            "power out",
            &[("l RFPOWER_METER_WATTS", "61\n")],
            "l RFPOWER_METER_WATTS",
            on_the_air,
            |r| format!("{:?}", r.tx_po_w),
        ),
        row(
            "final's temperature",
            &[("w ID;", "ID0681;\0"), ("w RM9;", "RM9102000;\0")],
            "w RM9;",
            says_its_temperature,
            |r| format!("{:?}", r.pa_temp_meter),
        ),
        row("ALC", &[("l ALC", "0.6\n")], "l ALC", on_the_air, |r| {
            format!("{:?}", r.tx_alc)
        }),
    ]
}

impl Station {
    fn radio(&self) -> RadioStatus {
        self.engine.lock().unwrap().snapshot().radio
    }

    /// Ticks until radio A's answer to the line armed has come back, and the end of that tick.
    fn until_answered(&mut self, what: &str) {
        for _ in 0..1_500 {
            self.tick();
            if self.a.lock().unwrap().before_answer.is_none() {
                return;
            }
        }
        panic!("{what}: never asked");
    }
}

#[test]
fn an_answer_of_the_radio_left_is_not_taken_for_the_one_in_use() {
    let mut wrong = Vec::new();
    for row in rows() {
        let run = |change: bool| {
            let mut s = Station::new(false);
            (row.ready)(&mut s);
            let before = (row.shown)(&s.radio());
            s.a.lock().unwrap().says = row.says.to_vec();
            let b = s.b_id;
            s.before_a_answers(row.line, move |e| {
                if change {
                    e.set_active_radio(b);
                }
            });
            s.until_answered(row.what);
            (before, (row.shown)(&s.radio()))
        };
        let (before, taken) = run(false);
        assert_ne!(before, taken, "{}: CONTROL, A's own answer", row.what);
        let (_, on_b) = run(true);
        if on_b == taken {
            wrong.push(format!("{}: {taken}", row.what));
        }
    }
    assert!(wrong.is_empty(), "A's answers shown as B's: {wrong:#?}");
}

/// The meter mirror the needle reads is not the engine's: it must not show A's strength either.
#[test]
fn the_needle_never_shows_the_strength_of_the_radio_left() {
    for (ready, which) in [
        (fast_smeter as fn(&mut Station), "fast"),
        (no_fast_reads, "slow"),
    ] {
        for change in [false, true] {
            let mut s = Station::new(false);
            ready(&mut s);
            s.a.lock().unwrap().says = vec![("l STRENGTH", "17\n")];
            let b = s.b_id;
            s.before_a_answers("l STRENGTH", move |e| {
                if change {
                    e.set_active_radio(b);
                }
            });
            s.until_answered(which);
            let shown = s.state.meter_feed.smeter_db() == Some(17);
            assert_eq!(shown, !change, "{which} read, radio changed: {change}");
        }
    }
}

/// ⭐ THE FAULT: A's dial turned at the radio, and the radio changed before the read of it came
/// back. B was tuned to A's frequency.
#[test]
fn the_dial_of_the_radio_left_never_tunes_the_one_in_use() {
    for (ready, which) in [
        (no_heavy_poll as fn(&mut Station), "fast"),
        (no_fast_reads, "slow"),
    ] {
        let mut s = Station::new(false);
        ready(&mut s);
        s.a.lock().unwrap().vfo_a = 14_290_000;
        let b = s.b_id;
        s.before_a_answers("f", move |e| e.set_active_radio(b));
        s.until_answered(which);
        assert_eq!(
            s.dial_shown(),
            7_200_000,
            "{which} read: B's dial on screen"
        );
        s.run(3_000.0);
        assert_eq!(s.dial_shown(), 7_200_000, "{which} read: and later");
        let b = s.b.lock().unwrap();
        assert_eq!(
            b.vfo_a, 7_200_000,
            "{which} read: B's own dial, {:?}",
            b.wire
        );
    }
}

impl Station {
    fn dial_shown(&self) -> u64 {
        self.engine.lock().unwrap().settings().dial_hz()
    }
}

/// CONTROL, and the way back: with no change of radio A's turned dial is followed; changed away
/// and back inside one read it is the same radio, and is followed too; and dropped with the radio
/// changed back before the loop looked again, the loop has not taken the turn for done.
#[test]
fn a_dial_turned_at_the_radio_in_use_is_followed() {
    for back in ["never left", "in the read", "after the read"] {
        let mut s = Station::new(false);
        no_heavy_poll(&mut s);
        s.a.lock().unwrap().vfo_a = 14_290_000;
        let b = s.b_id;
        s.before_a_answers("f", move |e| {
            if back != "never left" {
                e.set_active_radio(b);
            }
            if back == "in the read" {
                e.set_active_radio(0);
            }
        });
        s.until_answered(back);
        if back == "after the read" {
            s.to(0);
            s.run(2_000.0);
            let a = s.a.lock().unwrap().vfo_a;
            assert_eq!(s.dial_shown(), a, "{back}: screen and radio agree");
        } else {
            assert_eq!(s.dial_shown(), 14_290_000, "{back}");
        }
        assert_eq!(s.b.lock().unwrap().vfo_a, 7_200_000, "{back}: B untouched");
    }
}

/// The change of radio waits for the monitor to let go of B's connection: until then the loop is
/// still on A, while the screen is already on B.
#[test]
fn while_the_change_of_radio_waits_the_radio_left_says_nothing_of_the_new_one() {
    let mut s = Station::new(false);
    s.state.vfo_read_native = Some(true);
    let pool = Arc::clone(&s.pool);
    let monitor = pool.lock().unwrap();
    s.to(s.b_id);
    s.a.lock().unwrap().vfo_a = 14_290_000;
    s.a.lock().unwrap().says = vec![("m", "CW\n500\n"), ("t", "0\n"), ("v", "Sub\n")];
    s.run(4_000.0);
    s.a.lock().unwrap().says = vec![("t", "1\n")];
    s.run(1_500.0);
    assert!(s.state.handoff_deferred, "premise: the change still waits");
    let r = s.radio();
    assert_eq!(s.dial_shown(), 7_200_000);
    assert_ne!(r.rig_mode.as_deref(), Some("CW"));
    assert_eq!(r.receiver, None);
    assert!(!r.rig_keyed, "B is not keyed");
    drop(monitor);
    s.run(3_000.0);
    assert_eq!(s.dial_shown(), 7_200_000);
    assert_eq!(s.b.lock().unwrap().vfo_a, 7_200_000);
}

/// A dial A refuses, the radio changed while it does: Nexus reads A's dial and takes it, and notes
/// the refused frequency. Neither is B's.
#[test]
fn a_dial_the_radio_left_refuses_is_not_the_new_ones() {
    for change in [false, true] {
        let mut s = Station::new(false);
        s.a.lock().unwrap().says = vec![("F ", "RPRT -9\n")];
        s.dial(14.300);
        let b = s.b_id;
        s.state.dial_fail_count = DIAL_SET_MAX_TRIES;
        s.engine.lock().unwrap().take_immediate_retune();
        s.before_a_answers("F ", move |e| {
            if change {
                e.set_active_radio(b);
            }
        });
        s.until_answered("dial write");
        let refused = s.radio().refused_dial_mhz;
        if change {
            assert_eq!((s.dial_shown(), refused), (7_200_000, None));
        } else {
            assert_eq!(
                (s.dial_shown(), refused),
                (14_250_000, Some(14.3)),
                "CONTROL"
            );
        }
    }
}

/// Which receiver of A is selected, asked ahead of a retune or read by the poll, with the radio
/// changed meanwhile: B's own retune is not dropped for it, and B is not put on A's dial.
#[test]
fn the_receiver_of_the_radio_left_says_nothing_of_the_new_ones_dial() {
    for (answer, at) in [("RPRT -11\n", "v"), ("Sub\n", "v"), ("Sub\n", "f")] {
        let mut s = Station::new(false);
        s.state.vfo_read_native = Some(true);
        s.a.lock().unwrap().says = vec![("v", "Main\n")];
        s.run(6_000.0);
        assert_eq!(s.radio().receiver.as_deref(), Some("main"), "premise");
        s.a.lock().unwrap().says = vec![("v", answer)];
        s.dial(14.260);
        let (engine, b) = (Arc::clone(&s.engine), s.b_id);
        let change = move || engine.lock().unwrap().set_active_radio(b);
        let a = Arc::clone(&s.a);
        s.a.lock().unwrap().before_answer = Some((
            "v",
            Box::new(move || {
                if at == "v" {
                    change();
                } else {
                    a.lock().unwrap().before_answer = Some((at, Box::new(change)));
                }
            }),
        ));
        s.until_answered("receiver");
        assert_eq!(s.dial_shown(), 7_200_000, "{answer:?} at {at}: on screen");
        assert_ne!(
            s.radio().receiver.as_deref(),
            Some("sub"),
            "{answer:?} at {at}"
        );
        s.run(3_000.0);
        let b = s.b.lock().unwrap();
        assert_eq!(b.vfo_a, 7_200_000, "{answer:?} at {at}: {:?}", b.wire);
    }
}

/// What A took of a filter width, and of a contour, is A's.
#[test]
fn a_width_or_contour_the_radio_left_took_is_not_the_new_ones() {
    for change in [false, true] {
        let mut s = Station::new(false);
        contour(&mut s);
        s.run(3_000.0);
        s.engine.lock().unwrap().request_filter_width(1_900);
        let b = s.b_id;
        s.before_a_answers("M ", move |e| {
            if change {
                e.set_active_radio(b);
                e.clear_rig_passband(); // what is on screen from before is not the point
            }
        });
        s.until_answered("width");
        assert_eq!(s.radio().filter_width_hz == Some(1_900), !change, "width");

        let mut s = Station::new(false);
        contour(&mut s);
        s.run(3_000.0);
        assert!(s.engine.lock().unwrap().request_contour_level(-23));
        s.before_a_answers("L CONTOUR_LEVEL", move |e| {
            if change {
                e.set_active_radio(b);
                e.contour_written(Default::default());
            }
        });
        s.until_answered("contour");
        let level = s.radio().contour.and_then(|c| c.level_db);
        assert_eq!(level == Some(-23), !change, "contour {level:?}");
    }
}

/// Nor is a DSP switch or a VFO that A took.
#[test]
fn a_switch_or_vfo_the_radio_left_took_is_not_the_new_ones() {
    type Ask = fn(&mut Engine);
    let asks: [(&str, Ask, Shown, &str); 2] = [
        (
            "U NB",
            |e| e.request_rig_func("NB", true),
            |r| format!("{:?}", r.nb),
            "Some(true)",
        ),
        ("V ", |e| e.request_vfo(true), |r| r.active_vfo.clone(), "B"),
    ];
    for (line, ask, shown, taken) in asks {
        for change in [false, true] {
            let mut s = Station::new(false);
            ask(&mut s.engine.lock().unwrap());
            let b = s.b_id;
            s.before_a_answers(line, move |e| {
                if change {
                    e.set_active_radio(b);
                    // What is on screen from the press itself is not the point.
                    e.observe_rig_funcs([None; 7]);
                    e.observe_rig_vfo(false);
                }
            });
            s.until_answered(line);
            assert_eq!(shown(&s.radio()) == taken, !change, "{line}");
        }
    }
}

/// The transmit bandwidth a radio offers and is set to, read on a turn of its own.
#[test]
fn the_transmit_bandwidth_of_the_radio_left_is_not_the_new_ones() {
    let mut s = Station::new(false);
    s.a.lock().unwrap().says = vec![("l ", "1\n")];
    for (radio, told) in [(s.b_id, false), (0, true)] {
        let mut extras = crate::txextras::TxExtrasPoll::default();
        extras.configure(3081, crate::txextras::Link::IcomNative, &s.engine);
        extras.read_one(&mut s.rig, &s.engine, Some(radio));
        assert_eq!(!s.radio().tx_bw_steps.is_empty(), told, "of radio {radio}");
    }
}

/// A Tune at reduced power reads the radio's own level and takes it as the operator's, to put back
/// after. Read from A, it would be the level B is set to.
#[test]
fn the_level_a_tune_reads_from_the_radio_left_is_not_the_new_ones() {
    for change in [false, true] {
        let mut s = Station::new(false);
        {
            let mut e = s.engine.lock().unwrap();
            let mut set = e.settings().clone();
            set.tune_power_pct = Some(10);
            e.apply_settings(set);
        }
        s.run(500.0);
        level::<LVL_RFPOWER>(&mut s);
        no_heavy_poll(&mut s);
        s.a.lock().unwrap().says = vec![("l RFPOWER", "0.77\n")];
        let b = s.b_id;
        s.before_a_answers("l RFPOWER", move |e| {
            if change {
                e.set_active_radio(b);
            }
        });
        {
            let mut e = s.engine.lock().unwrap();
            e.set_tx_enabled(true);
            e.set_tune(true);
        }
        s.until_answered("tune");
        let level = s.engine.lock().unwrap().rf_power();
        assert_eq!(level == Some(0.77), !change, "{level:?}");
        if change {
            let keys = s.a.lock().unwrap().keys.len();
            assert_eq!(keys, 0, "and the tune ended with the change");
        }
    }
}

/// B is not shown as keyed for A, whether A's "keyed" was on its way at the change or known before.
#[test]
fn a_radio_left_keyed_at_its_microphone_does_not_show_the_new_one_as_keyed() {
    let mut s = Station::new(false);
    on_the_air(&mut s);
    s.to(s.b_id);
    s.run(40.0);
    assert!(!s.radio().rig_keyed, "B said it is not keyed");
}

/// ⛔ NO KEYED RADIO IS HIDDEN. B, keyed at its own microphone, is shown so as soon as Nexus is on
/// it; A's "keyed" still keeps the loop from writing to A while it has A in hand; and back on A
/// before the loop looked again, or inside the read, A is shown keyed.
#[test]
fn a_keyed_radio_is_never_hidden() {
    let mut s = Station::new(false);
    s.b.lock().unwrap().mic = true;
    s.to(s.b_id);
    s.run(40.0);
    assert!(s.radio().rig_keyed, "B, keyed when Nexus came to it");

    for back in ["in the read", "after the read"] {
        let mut s = Station::new(false);
        s.a.lock().unwrap().mic = true;
        let b = s.b_id;
        s.before_a_answers("t", move |e| {
            e.set_active_radio(b);
            if back == "in the read" {
                e.set_active_radio(0);
            }
        });
        s.until_answered(back);
        assert!(s.state.rig_keyed, "{back}: the loop knows A is keyed");
        if back == "after the read" {
            assert!(!s.radio().rig_keyed, "{back}: B is not");
            s.to(0);
            s.run(40.0);
        }
        assert!(s.radio().rig_keyed, "{back}: A is on the air");
    }
}

/// ⛔ A RADIO NEXUS KEYED THAT DOES NOT LET GO IS ON THE AIR, and the change of radio waits for it.
/// The screen says so on every tick until it has let go, beside the line that says why the change
/// waits; and then no longer, also with a B that cannot say whether it is keyed.
#[test]
fn a_radio_nexus_keyed_that_does_not_let_go_stays_shown_on_the_air() {
    for (same_dial, b_says_ptt) in [(true, true), (false, true), (true, false)] {
        let mut s = Station::new(false);
        s.b.lock().unwrap().no_ptt_read = !b_says_ptt;
        if same_dial {
            let mut e = s.engine.lock().unwrap();
            e.set_active_radio(s.b_id);
            e.set_frequency(14.250, "20m", "USB");
            e.set_active_radio(0);
            drop(e);
            s.b.lock().unwrap().vfo_a = 14_250_000;
            s.run(2_000.0);
        }
        s.ptt(true);
        s.run(1_500.0);
        s.a.lock().unwrap().refuses_unkey = true;
        s.to(s.b_id);
        let mut dark = 0;
        for _ in 0..500 {
            s.tick();
            dark += usize::from(!s.radio().rig_keyed);
        }
        assert!(s.a.lock().unwrap().keyed, "premise: A is on the air");
        assert_eq!(s.last_active, 0, "premise: the change waits");
        assert_eq!(dark, 0, "ticks of 500 not shown on the air");
        if same_dial {
            let line = s.radio().audio_error.unwrap_or_default();
            assert!(line.contains("has not confirmed"), "{line}");
        }

        // It lets go while the monitor still has B's connection.
        let pool = Arc::clone(&s.pool);
        let monitor = pool.lock().unwrap();
        s.a.lock().unwrap().refuses_unkey = false;
        s.run(1_500.0);
        assert!(!s.a.lock().unwrap().keyed, "premise: A let go");
        assert!(s.state.handoff_deferred, "premise: the change still waits");
        assert!(
            !s.radio().rig_keyed,
            "A let go: B says its PTT {b_says_ptt}"
        );
        drop(monitor);
        s.run(500.0);
        assert_eq!(s.last_active, s.b_id, "the change is made");
        assert!(!s.radio().rig_keyed, "on B, B says its PTT {b_says_ptt}");
    }
}

/// A keyed at its own microphone, the change of radio waits, and A is let go of meanwhile: Nexus
/// takes A's word for that. B, which cannot say whether it is keyed, is tuned at once, not after
/// the five seconds a PTT read may go unanswered; and it is not shown as keyed.
#[test]
fn a_radio_let_go_of_while_the_change_waits_does_not_hold_the_new_one() {
    for known_before in [true, false] {
        let mut s = Station::new(false);
        s.b.lock().unwrap().no_ptt_read = true;
        s.a.lock().unwrap().mic = true;
        let b = s.b_id;
        if known_before {
            s.run(1_100.0);
            assert!(s.radio().rig_keyed, "premise");
            s.to(b);
        } else {
            s.before_a_answers("t", move |e| e.set_active_radio(b));
            s.until_answered("PTT");
        }
        assert!(s.state.rig_keyed, "premise: the loop knows A is keyed");
        let pool = Arc::clone(&s.pool);
        let monitor = pool.lock().unwrap();
        s.run(300.0);
        s.a.lock().unwrap().mic = false;
        s.run(1_500.0);
        assert!(s.state.handoff_deferred, "premise: the change still waits");
        assert!(!s.radio().rig_keyed, "known before: {known_before}");
        drop(monitor);
        s.engine.lock().unwrap().set_frequency(7.211, "40m", "LSB");
        let mut ticks = 0;
        while s.b.lock().unwrap().vfo_a != 7_211_000 && ticks < 500 {
            s.tick();
            ticks += 1;
        }
        assert!(ticks <= 5, "B tuned after {} ms", ticks * 20);
        assert!(!s.radio().rig_keyed, "known before: {known_before}");
    }
}

/// A satellite's receive leg that A took is not confirmed for B.
#[test]
fn the_satellite_leg_the_radio_left_took_is_not_the_new_ones() {
    for change in [false, true] {
        let mut s = Station::new(false);
        {
            let mut e = s.engine.lock().unwrap();
            let transponder = tempo_core::doppler::Transponder {
                uplink_centre_hz: 145_965_000,
                downlink_centre_hz: 435_640_000,
                invert: true,
                half_width_hz: 30_000,
            };
            e.set_sat_transponder(Some(("RS-44|linear".into(), 0, transponder)));
            e.sat_tune_nominal(SSB_BIRD, 1_000_000);
            assert_eq!(e.settings().active_radio, 0, "premise");
        }
        let b = s.b_id;
        s.before_a_answers("F 435640000", move |e| {
            if change {
                e.set_active_radio(b);
            }
        });
        s.until_answered("satellite leg");
        let e = s.engine.lock().unwrap();
        let leg = e.sat_binding().and_then(|b| b.downlink_mhz);
        assert_eq!(leg.is_some(), !change, "{leg:?}");
    }
}

/// The width an Icom on Nexus's own CI-V took, or kept when it refused another.
#[test]
fn the_width_an_icom_left_took_or_kept_is_not_the_new_ones() {
    for (refused, change) in [(false, false), (false, true), (true, false), (true, true)] {
        let mut s = Station::new(false);
        let (daemon, rig, regs) = civ_daemon_rig(false);
        s.rig = rig;
        s.state.rigctld_proc = Some(CatDaemon::Native(daemon));
        s.run(3_000.0);
        let pool = Arc::clone(&s.pool);
        let monitor = pool.lock().unwrap();
        if refused {
            s.state.last_mode = "PKTUSB".into();
        }
        {
            let mut e = s.engine.lock().unwrap();
            e.request_filter_width(1_900);
            e.clear_rig_passband(); // what the press itself put on screen is not the point
        }
        if change {
            // Another radio is picked once the loop has taken the request, before the answer.
            let (engine, b) = (Arc::clone(&s.engine), s.b_id);
            let pick = move || {
                let mut e = engine.lock().unwrap();
                if e.settings().active_radio != b && !e.passband_request_pending() {
                    e.set_active_radio(b);
                    e.clear_rig_passband();
                }
            };
            regs.lock().unwrap().on_filter_width =
                Some(crate::civ::engine::tests_support::OnCommand(Box::new(pick)));
        }
        let mut shown = None;
        for _ in 0..200 {
            s.tick();
            if !s.engine.lock().unwrap().passband_request_pending() {
                shown = Some(s.radio().filter_width_hz);
                break;
            }
        }
        drop(monitor);
        let shown = shown.expect("the request went to the radio");
        assert_eq!(shown.is_some(), !change, "refused {refused}: {shown:?}");
        let on = s.engine.lock().unwrap().settings().active_radio;
        assert_eq!(on == s.b_id, change, "premise: changed on the way");
    }
}

/// …and one asked for while the change of radio waits is the new radio's: the Icom being left does
/// not get it.
#[test]
fn a_width_asked_while_the_change_waits_does_not_go_to_the_icom_left() {
    for change in [false, true] {
        let mut s = Station::new(false);
        let (daemon, rig, regs) = civ_daemon_rig(false);
        s.rig = rig;
        s.state.rigctld_proc = Some(CatDaemon::Native(daemon));
        s.run(3_000.0);
        let before = regs.lock().unwrap().filter_raw;
        let pool = Arc::clone(&s.pool);
        let monitor = pool.lock().unwrap();
        if change {
            s.to(s.b_id);
        }
        s.engine.lock().unwrap().request_filter_width(1_900);
        for _ in 0..200 {
            s.tick();
        }
        drop(monitor);
        let waits = s.engine.lock().unwrap().passband_request_pending();
        assert_eq!(waits, change, "it waits for the new radio");
        assert_eq!(regs.lock().unwrap().filter_raw == before, change);
    }
}

/// The slices of a Flex.
#[test]
fn the_slices_of_a_flex_left_are_not_the_new_radios() {
    use tempo_app::engine::slices::{SliceIntent, SliceRefusal};
    for change in [false, true] {
        let sim = tempo_flexsim::Simulator::start(
            tempo_flexsim::Session::v4_gui_client(),
            tempo_flexsim::Config::default(),
        )
        .unwrap();
        let station = tempo_net::flex::encode::Station::new(crate::flex::STATION).unwrap();
        let config = tempo_net::flex::session::Config::new(station);
        let daemon = crate::flex::FlexDaemon::start_with(sim.tcp_addr(), 0, config).unwrap();
        let mut s = Station::new(false);
        s.state.rigctld_proc = Some(CatDaemon::Flex(daemon));
        let pool = Arc::clone(&s.pool);
        let monitor = pool.lock().unwrap();
        if change {
            s.to(s.b_id);
        }
        s.run(2_000.0);
        let agc = SliceIntent::Agc {
            speed: "fast".into(),
        };
        let asked = s.engine.lock().unwrap().request_slice(0, agc);
        drop(monitor);
        let none_known = matches!(asked, Err(SliceRefusal::NoClient));
        assert_eq!(none_known, change, "{asked:?}");
    }
}

/// The VFO read that the split check makes for itself.
#[test]
fn the_vfo_the_split_check_reads_of_the_radio_left_is_not_the_new_ones() {
    for change in [false, true] {
        let mut s = Station::new(true);
        s.a.lock().unwrap().says = vec![("s", "0\nVFOB\n"), ("v", "VFOB\n")];
        names_a_vfo(&mut s);
        s.state.split_detect = Some(crate::baud_ladder::SplitDetect::Native);
        if change {
            s.to(s.b_id);
        }
        s.engine.lock().unwrap().observe_rig_vfo(false);
        s.a.lock().unwrap().asked.clear();
        let engine = Arc::clone(&s.engine);
        assert!(!s
            .state
            .radio_transmits_where_it_listens(&engine, &mut s.rig));
        let asked = s.a.lock().unwrap().asked.iter().any(|l| l == "v");
        assert!(asked, "premise: A was asked");
        let vfo = s.radio().active_vfo;
        assert_eq!(vfo == "B", !change, "{vfo}");
    }
}

/// Radio A with SUB selected on 14.250 and MAIN on 14.200, where a General may not talk: Nexus
/// keys nothing. What it says of MAIN: its dial, and whether the radio is split.
const MAIN_NO_SPLIT: &str =
    "get_vfo_info: Main\nFreq: 14200000\nMode: USB\nWidth: 2400\nSplit: 0\nSatMode: 0\nRPRT 0\n";
const MAIN_IN_SPLIT: &str =
    "get_vfo_info: Main\nFreq: 14200000\nMode: USB\nWidth: 2400\nSplit: 1\nSatMode: 0\nRPRT 0\n";

fn locked_for_main() -> Station {
    let mut s = Station::new(false);
    names_a_vfo(&mut s);
    s.a.lock().unwrap().says = vec![("v", "Sub\n"), ("+\\get_vfo_info", MAIN_NO_SPLIT)];
    s.run(8_000.0);
    assert_eq!(s.radio().receiver.as_deref(), Some("sub"), "premise");
    assert!(!s.allowed(), "premise: locked for MAIN");
    s
}

/// ⛔ What A says of the receiver NOT selected is told through the answers' lock too. "In split"
/// there means SUB transmits, and the check of MAIN ends.
#[test]
fn the_other_receiver_of_the_radio_left_says_nothing_of_the_new_one() {
    for change in [false, true] {
        let mut s = locked_for_main();
        let b = s.b_id;
        s.a.lock().unwrap().says = vec![("v", "Sub\n"), ("+\\get_vfo_info", MAIN_IN_SPLIT)];
        s.before_a_answers("+\\get_vfo_info", move |e| {
            if change {
                e.set_active_radio(b);
            }
        });
        s.until_answered("the other receiver");
        assert_eq!(s.allowed(), !change, "changed {change}");
        s.run(3_000.0);
        assert!(
            s.allowed(),
            "changed {change}: and B is not locked for A's MAIN"
        );
    }
}

/// The receiver A changed to, with the radio changed while the OTHER one is read behind it.
#[test]
fn a_receiver_picked_on_the_radio_left_is_not_the_new_ones() {
    let mut s = Station::new(false);
    names_a_vfo(&mut s);
    s.a.lock().unwrap().says = vec![("v", "Main\n"), ("+\\get_vfo_info", MAIN_NO_SPLIT)];
    s.run(6_000.0);
    assert_eq!(s.radio().receiver.as_deref(), Some("main"), "premise");
    s.a.lock().unwrap().says = vec![("v", "Sub\n"), ("+\\get_vfo_info", MAIN_NO_SPLIT)];
    let b = s.b_id;
    s.before_a_answers("+\\get_vfo_info", move |e| e.set_active_radio(b));
    s.until_answered("the other receiver");
    assert_ne!(s.radio().receiver.as_deref(), Some("sub"));
    assert_eq!(s.dial_shown(), 7_200_000);
    s.run(3_000.0);
    assert_eq!(s.b.lock().unwrap().vfo_a, 7_200_000);
    assert!(s.allowed());
}

/// "Another radio: nothing the last one said stands" is about the radio the loop is on. With the
/// operator back on A before the loop's first look on B, it takes nothing of A's down; and it is
/// not lost for it: on B once more, B is not locked for A's MAIN.
#[test]
fn a_new_radio_is_said_only_while_it_is_the_one_in_use() {
    let mut s = locked_for_main();
    let engine = Arc::clone(&s.engine);
    let back = Box::new(move || engine.lock().unwrap().set_active_radio(0));
    s.b.lock().unwrap().before_answer = Some(("T 0", back));
    s.to(s.b_id);
    s.tick();
    assert!(s.b.lock().unwrap().before_answer.is_none(), "premise");
    assert_eq!(s.last_active, s.b_id, "premise: the loop is on B");
    let active = s.engine.lock().unwrap().settings().active_radio;
    assert_eq!(active, 0, "premise: A is in use");
    assert!(!s.allowed(), "A is still locked for its MAIN");
    s.to(s.b_id);
    s.tick();
    assert!(s.allowed(), "B is not, from its first turn");
    s.run(1_000.0);
    assert!(s.allowed(), "B is not");
}
