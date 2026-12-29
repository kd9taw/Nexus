//! ⛔ A radio that stops answering while the S-meter's own reader is asking it, and the key the
//! operator presses then: it waits in Nexus, where letting go takes it back, and never in rigctld.

use super::smeter_reader::Bench;
use super::*;
use crate::smeter_reader::Gate;
use std::sync::atomic::Ordering;

/// The ways to ask for a transmission, and to take it back.
#[derive(Clone, Copy, Debug)]
pub(super) enum Ask {
    Ptt,
    Tune,
    Voice,
    Cw,
}

pub(super) const ASKS: [Ask; 4] = [Ask::Ptt, Ask::Tune, Ask::Voice, Ask::Cw];

impl Ask {
    pub(super) fn ready(self, b: &Bench) {
        let mut e = b.engine.lock().unwrap();
        e.set_operating_mode(
            if matches!(self, Ask::Cw) {
                "cw"
            } else {
                "phone"
            },
            false,
        );
        e.set_tx_enabled(true);
    }
    pub(super) fn press(self, e: &mut Engine) {
        match self {
            Ask::Ptt => e.set_ptt(true),
            Ask::Tune => e.set_tune(true),
            Ask::Voice => e.send_voice(vec![0.1; 12_000]).expect("it is taken"),
            Ask::Cw => e.send_cw("TEST"),
        }
        assert!(e.on_air(), "{self:?}: the press counts");
    }
    pub(super) fn let_go(self, e: &mut Engine) {
        match self {
            Ask::Ptt => e.set_ptt(false),
            Ask::Tune => e.set_tune(false),
            Ask::Voice => e.stop_voice(),
            Ask::Cw => e.stop_cw(),
        }
    }
}

pub(super) fn keys(line: &str) -> bool {
    line == "T 1" || line == "T 3" || line.starts_with("b ") || line.contains("send_morse")
}

/// The radio stops answering for `deaf_ms` in the middle of a read of the reader's; 20 ms later
/// comes the press, let go of after `hold_ms` (`None`: held to the end). When the keys reached the
/// radio, from the moment it answers again (ms, negative before it).
fn press_into_silence(ask: Ask, hold_ms: Option<u64>, deaf_ms: u64) -> Vec<f64> {
    let mut b = Bench::new(8);
    ask.ready(&b);
    b.until_reading();
    b.run(300);
    b.daemon.deaf_ms.store(deaf_ms, Ordering::SeqCst);
    let (engine, daemon) = (Arc::clone(&b.engine), Arc::clone(&b.daemon));
    let hand = std::thread::spawn(move || {
        while daemon.deaf_until.lock().unwrap().is_none() {
            std::thread::sleep(Duration::from_millis(1));
        }
        std::thread::sleep(Duration::from_millis(20));
        ask.press(&mut engine.lock().unwrap());
        let pressed = Instant::now();
        if let Some(ms) = hold_ms {
            std::thread::sleep(Duration::from_millis(ms));
            ask.let_go(&mut engine.lock().unwrap());
        }
        pressed
    });
    b.run(deaf_ms + 4_000);
    let pressed = hand.join().unwrap();
    let answers = b.daemon.deaf_until.lock().unwrap().unwrap();
    let served = b.daemon.served.lock().unwrap();
    let keyed = served
        .iter()
        .filter(|s| keys(&s.line) && s.began >= pressed);
    keyed
        .map(|s| {
            if s.began >= answers {
                (s.began - answers).as_secs_f64() * 1e3
            } else {
                -((answers - s.began).as_secs_f64() * 1e3)
            }
        })
        .collect()
}

/// ⛔ Let go of before the radio answers again, a press never reaches it.
#[test]
fn a_press_let_go_of_before_the_radio_answers_again_never_reaches_it() {
    let late: Vec<_> = std::thread::scope(|s| {
        let runs: Vec<_> = ASKS
            .iter()
            .flat_map(|ask| [300, 1_000, 2_000].map(|hold| (*ask, hold)))
            .map(|(ask, hold)| {
                (
                    ask,
                    hold,
                    s.spawn(move || press_into_silence(ask, Some(hold), 2_600)),
                )
            })
            .collect();
        runs.into_iter()
            .map(|(ask, hold, run)| (ask, hold, run.join().unwrap()))
            .filter(|(_, _, keyed)| !keyed.is_empty())
            .collect()
    });
    assert!(
        late.is_empty(),
        "keyed (ms after the radio answered): {late:?}"
    );
}

/// The same press, still held when the radio answers, keys it, and not before.
#[test]
fn a_press_still_held_when_the_radio_answers_keys_it() {
    std::thread::scope(|s| {
        for ask in ASKS {
            s.spawn(move || {
                let keyed = press_into_silence(ask, None, 1_500);
                assert!(
                    keyed.first().is_some_and(|ms| (0.0..3_000.0).contains(ms)),
                    "{ask:?}: {keyed:?}"
                );
            });
        }
    });
}

pub(super) fn said(engine: &Mutex<Engine>) -> bool {
    let radio = engine.lock().unwrap().snapshot().radio;
    radio.audio_error.as_deref() == Some(PTT_UNCONFIRMED_DROPPED.1)
}

/// A loop with its reader gone and the radio still owing it an answer.
fn owing(ask: Ask) -> (Bench, Arc<Gate>) {
    let mut b = Bench::new(2);
    ask.ready(&b);
    b.until_reading();
    b.state.smeter_reader = None;
    let gate = Arc::clone(b.state.smeter_gate.as_deref().unwrap());
    gate.owe();
    b.state.smeter_pace = LinkPace::default();
    (b, gate)
}

/// ⛔ A release and every stop go out on the next tick, whatever the radio owes.
#[test]
fn a_release_and_every_stop_go_out_whatever_the_radio_owes() {
    for ask in ASKS {
        for halt in [false, true] {
            let mut b = Bench::new(2);
            ask.ready(&b);
            b.until_reading();
            let gate = Arc::clone(b.state.smeter_gate.as_deref().unwrap());
            ask.press(&mut b.engine.lock().unwrap());
            let deadline = Instant::now() + Duration::from_secs(5);
            while !b
                .daemon
                .served
                .lock()
                .unwrap()
                .iter()
                .any(|s| keys(&s.line))
            {
                assert!(Instant::now() < deadline, "{ask:?}: premise: it keys");
                b.step();
            }
            b.state.smeter_reader = None;
            gate.owe();
            let stopped = Instant::now();
            if halt {
                b.engine.lock().unwrap().halt_tx();
            } else {
                ask.let_go(&mut b.engine.lock().unwrap());
            }
            b.step();
            let stop = if matches!(ask, Ask::Cw) {
                "stop_morse"
            } else {
                "T 0"
            };
            let served = b.daemon.served.lock().unwrap();
            assert!(
                served
                    .iter()
                    .any(|s| s.began >= stopped && s.line.contains(stop)),
                "{ask:?}, halt {halt}"
            );
        }
    }
}

/// The operator is told that nothing was sent, in the words an unconfirmed PTT has, until the
/// radio has answered.
#[test]
fn a_key_that_waits_is_said() {
    for ask in ASKS {
        let (mut b, gate) = owing(ask);
        b.run(100);
        assert!(!said(&b.engine), "{ask:?}: nothing was asked for");
        ask.press(&mut b.engine.lock().unwrap());
        b.run(100);
        assert!(said(&b.engine), "{ask:?}");
        ask.let_go(&mut b.engine.lock().unwrap());
        b.run(100);
        assert!(said(&b.engine), "{ask:?}: let go of, and still no answer");
        gate.settle();
        b.run(100);
        assert!(!said(&b.engine), "{ask:?}: answered");
    }
}

/// ⛔ A radio that never answers ends the wait: the key is dropped and transmit halted, so the radio
/// does not transmit when it is switched on again.
#[test]
fn a_key_does_not_wait_for_ever() {
    for ask in ASKS {
        let (mut b, gate) = owing(ask);
        ask.press(&mut b.engine.lock().unwrap());
        b.run(100);
        assert!(b.engine.lock().unwrap().key_waiting(), "{ask:?}: it waits");
        b.state.key_waiting_since = Instant::now().checked_sub(KEY_WAIT_MAX);
        b.engine
            .lock()
            .unwrap()
            .age_held_presses_for_test(KEY_WAIT_MAX);
        b.step();
        {
            let e = b.engine.lock().unwrap();
            assert!(!e.key_waiting() && !e.tx_enabled(), "{ask:?}");
        }
        gate.settle();
        b.run(300);
        let served = b.daemon.served.lock().unwrap();
        assert!(!served.iter().any(|s| keys(&s.line)), "{ask:?}");
    }
}

/// On a radio that answers, a key pressed while a read is out goes on the same tick, behind it.
#[test]
fn a_key_waits_out_the_read_before_it_and_no_longer() {
    let mut b = Bench::new(1);
    Ask::Ptt.ready(&b);
    b.until_reading();
    for _ in 0..10 {
        b.run(200);
        b.state.last_rig_poll = f64::MAX; // the loop's own reads stand down
        b.state.last_freq_poll = f64::MAX;
        b.daemon.meter_ms.store(35, Ordering::SeqCst);
        b.daemon.meter_once.store(true, Ordering::SeqCst);
        let before = b.daemon.reads().len();
        while b.daemon.reads().len() == before {
            b.state.smeter_reader.as_ref().unwrap().gate().open();
            std::thread::sleep(Duration::from_millis(1));
        }
        Ask::Ptt.press(&mut b.engine.lock().unwrap());
        b.step();
        assert!(b.state.manual_ptt_applied && b.rig.keyed);
        Ask::Ptt.let_go(&mut b.engine.lock().unwrap());
        b.step();
        assert!(!b.rig.keyed);
        b.state.last_rig_poll = 0.0;
        b.state.last_freq_poll = 0.0;
    }
}

/// ⛔ The radio's own tuner and its voice memories are one press each: one the radio cannot take
/// now is dropped, never kept for later, and said.
#[test]
fn a_tune_up_and_a_voice_memory_are_dropped_and_said() {
    let sent = |b: &Bench, what: &str| {
        let served = b.daemon.served.lock().unwrap();
        served.iter().any(|s| s.line.contains(what))
    };
    for owes in [false, true] {
        let (mut b, gate) = owing(Ask::Ptt);
        if !owes {
            gate.settle();
        }
        assert!(b.engine.lock().unwrap().request_voice_mem(1));
        b.step();
        assert_eq!(sent(&b, "send_voice_mem"), !owes);
        assert_eq!(said(&b.engine), owes);
        b.run(1_200); // the loop asks whether the radio has a tuner
        b.engine.lock().unwrap().atu_tune().expect("it is taken");
        b.run(1_200);
        assert_eq!(sent(&b, "U TUNER"), !owes);
        let failed = b.engine.lock().unwrap().snapshot().radio.atu_failed;
        assert_eq!(failed.is_some(), owes, "{failed:?}");
        gate.settle();
        b.run(1_200);
        assert_eq!(sent(&b, "send_voice_mem"), !owes, "kept for later");
        assert_eq!(sent(&b, "U TUNER"), !owes, "kept for later");
    }
}

/// A PTT on a serial line does not go through rigctld and waits for nothing there; the radio's own
/// CW keyer, on the same station, does.
#[test]
fn only_what_goes_over_cat_waits() {
    for (mode, owns, ptt, command) in [
        (PttMode::Cat, true, false, false),
        (PttMode::CatData, true, false, false),
        (PttMode::Vox, true, true, false),
        (
            PttMode::Serial {
                port: "/dev/ttyUSB9".into(),
                line: SerialLine::Rts,
            },
            true,
            true,
            false,
        ),
    ] {
        let (mut b, _gate) = owing(Ask::Cw);
        let mut rig = Rig::with_control(Some("127.0.0.1:1".into()), mode.clone());
        b.state
            .settle_smeter_reader(&b.engine, &mut rig, b.now(), false);
        let mut e = b.engine.lock().unwrap();
        assert_eq!(b.state.owns_the_radio(), owns, "{mode:?}");
        assert_eq!(b.state.may_key(), ptt, "{mode:?}");
        assert_eq!(b.state.may_key_by_command(), command, "{mode:?}");
        assert!(!b.state.may_key_cw(&e), "{mode:?}: the radio's keyer");
        e.set_cw_keyer("soundcard", 600.0);
        assert_eq!(b.state.may_key_cw(&e), ptt, "{mode:?}: a tone under PTT");
        e.set_cw_keyer("winkeyer", 600.0);
        assert!(b.state.may_key_cw(&e), "{mode:?}: a keyer beside the radio");
    }
}

/// ⛔ An FT over whose period begins while the radio owes an answer is not sent and not sent late;
/// TX stays on, and the next period of this station's goes out on its boundary.
#[test]
fn an_ft_over_is_left_out_and_the_next_goes_on_time() {
    for owes in [false, true] {
        let mut s = super::stop_during_build::Scene::new(tempo_app::dto::Tier::Ft8);
        let t0 = s.t0;
        s.run_to(t0 - 100.0);
        s.ask_for_an_over(false);
        let gate = Arc::new(Gate::default());
        if owes {
            gate.owe();
        }
        s.state.smeter_gate = Some(GateHold::new(Arc::clone(&gate)));
        s.run_to(t0 + 200.0);
        assert_eq!(s.sent("T 1"), usize::from(!owes), "owes {owes}");
        assert_eq!(said(&s.engine), owes);
        if owes {
            gate.settle();
            s.run_to(t0 + s.period_ms() + 1_000.0);
            assert_eq!(s.sent("T 1"), 0, "late, or in the other station's period");
            assert!(s.engine.lock().unwrap().tx_enabled());
            s.run_to(t0 + 2.0 * s.period_ms() + 200.0);
            assert_eq!(s.sent("T 1"), 1, "the next one");
        }
    }
}

/// While the reader brings the meter in, the loop's read-back leaves it out.
#[test]
fn the_read_back_leaves_the_s_meter_to_its_reader() {
    let mut b = Bench::new(4);
    b.until_reading();
    b.run(300);
    let (from, loops) = (Instant::now(), 0);
    b.run(3_000);
    let reads = b.daemon.reads();
    let since = reads.iter().filter(|r| r.began >= from);
    let (own, others): (Vec<_>, Vec<_>) = since.partition(|r| r.client == loops);
    assert!(own.is_empty(), "{} reads of the loop's", own.len());
    assert!(others.len() > 20);
}

/// ⛔ Everything that has the radio key itself or stop shuts the reader's gate by itself, with the
/// loop's own closing not asked: PTT, the radio's CW keyer, its voice memories and its tuner.
#[test]
fn every_command_that_keys_shuts_the_gate_itself() {
    type Send = fn(&mut Rig);
    let commands: [(&str, Send); 7] = [
        ("T 1", |r| drop(r.ptt(true))),
        ("T 0", |r| drop(r.ptt(false))),
        ("b E", |r| drop(r.send_morse("E"))),
        ("stop_morse", |r| drop(r.stop_morse())),
        ("send_voice_mem", |r| drop(r.send_voice_mem(1))),
        ("stop_voice_mem", |r| drop(r.stop_voice_mem())),
        ("U TUNER", |r| drop(r.set_func_value("TUNER", 2))),
    ];
    let mut b = Bench::new(2);
    b.until_reading();
    let gate = Arc::clone(b.state.smeter_gate.as_deref().unwrap());
    for (what, send) in commands {
        gate.open();
        assert!(gate.is_open(), "{what}: premise");
        send(&mut b.rig);
        assert!(!gate.is_open(), "{what}");
        let served = b.daemon.served.lock().unwrap();
        assert!(served.iter().any(|s| s.line.contains(what)), "{what}");
    }
    // The control: a command that keys nothing leaves it alone.
    gate.open();
    b.rig.set_func_value("NB", 1);
    assert!(gate.is_open());
}

/// ⛔ The radio's tuner and its voice memories are asked for above the loop's own look at what the
/// radio owes, and take theirs: a read that went out since the last tick stops them, and one
/// answered since does not.
#[test]
fn a_tune_up_and_a_voice_memory_look_for_themselves() {
    for (what, ask) in [
        (
            "U TUNER",
            (|e| e.atu_tune().expect("it is taken")) as fn(&mut Engine),
        ),
        ("send_voice_mem", |e| assert!(e.request_voice_mem(1))),
    ] {
        for owes in [false, true] {
            let (mut b, gate) = owing(Ask::Ptt);
            gate.settle();
            b.run(1_200); // the loop asks whether the radio has a tuner
                          // The loop has let go of a gate that owed nothing: here it is again.
            b.state.smeter_gate = Some(GateHold::new(Arc::clone(&gate)));
            if owes {
                gate.owe();
            }
            // What the last tick found, which is not what is so now.
            b.state.cat_key_waits = !owes;
            b.state.last_rig_poll = 0.0; // the tuner's press goes out with the loop's read-back
            ask(&mut b.engine.lock().unwrap());
            b.step();
            let served = b.daemon.served.lock().unwrap();
            assert_eq!(
                served.iter().any(|s| s.line.contains(what)),
                !owes,
                "{what}"
            );
        }
    }
}

/// ⛔ What the last tick set going stops the reader at the start of the next, before any of that
/// tick's work: however long the work takes, no S-meter read begins in it. Over a dozen ticks with
/// the loop's whole read-back in each, where a quiet loop's reader fits its reads in.
#[test]
fn a_tick_that_begins_busy_shuts_the_gate_first() {
    let began_in_ticks = |busy: bool| {
        let mut b = Bench::new(12);
        b.until_reading();
        let gate = Arc::clone(b.state.smeter_reader.as_ref().unwrap().gate());
        let mut began = 0;
        for _ in 0..12 {
            b.state.key_watch_until = None;
            let before = b.daemon.reads().len();
            while b.daemon.reads().len() == before {
                gate.open(); // and the next read is a moment off
                std::thread::sleep(Duration::from_millis(1));
            }
            b.state.last_rig_poll = 0.0;
            b.state.last_freq_poll = 0.0;
            b.state.key_watch_until = busy.then(|| Instant::now() + Duration::from_secs(60));
            let from = Instant::now();
            b.step();
            let reads = b.daemon.reads();
            // Client 0 is the loop, which may read the meter itself.
            let readers = reads.iter().filter(|r| r.client != 0 && r.began >= from);
            began += readers.count();
        }
        began
    };
    let (busy, quiet) = (began_in_ticks(true), began_in_ticks(false));
    // One at most, begun between the press and the tick.
    assert!(busy <= 1 && quiet >= 4, "busy {busy}, quiet {quiet}");
}

/// The reader asks the engine itself before every read: CW waiting to go, or going, stops it.
#[test]
fn cw_in_the_engine_stops_the_reader() {
    let b = Bench::new(2);
    Ask::Cw.ready(&b);
    let mut e = b.engine.lock().unwrap();
    assert!(engine_receives(&e));
    Ask::Cw.press(&mut e);
    assert!(!engine_receives(&e), "queued");
    e.halt_tx();
    assert!(engine_receives(&e));
    e.observe_cw_keying(Some(500.0));
    assert!(!engine_receives(&e), "the word the radio has");
}

/// ⛔ A press waiting when the radio answers again goes out at once: the loop's once-an-outage
/// looks at what the radio can do (`\dump_state`, which waits out a quiet spell each time; the
/// tuner) and at the ports beside its own wait for a moment with nothing to key, and are still
/// made then. CONTROL: with nothing pressed they are made in that same tick.
#[test]
fn a_press_is_not_kept_behind_the_look_at_what_the_radio_can_do() {
    for pressed in [false, true] {
        let mut b = Bench::new(2);
        Ask::Ptt.ready(&b);
        b.until_reading();
        b.state.smeter_reader = None;
        b.state.smeter_gate = None;
        // CAT marked down, the radio answering again, its next look due now.
        b.state.cat_ok = Some(false);
        b.state.cat_retry_at = 0.0;
        b.state.last_rig_poll = 0.0;
        b.state.rx_ranges_probed = false;
        if pressed {
            Ask::Ptt.press(&mut b.engine.lock().unwrap());
        }
        let from = b.daemon.served.lock().unwrap().len();
        b.step();
        let served = b.daemon.served.lock().unwrap();
        let lines: Vec<&str> = served[from..].iter().map(|s| s.line.as_str()).collect();
        assert_eq!(b.state.cat_ok, Some(true), "premise: {lines:?}");
        assert_eq!(lines.contains(&"T 1"), pressed, "{lines:?}");
        let looks = |lines: &[&str]| {
            (
                lines.iter().any(|l| l.contains("dump_state")),
                lines.contains(&"u TUNER"),
            )
        };
        assert_eq!(looks(&lines), (!pressed, !pressed), "{lines:?}");
        assert_eq!(
            (b.state.port_identity_owed, b.state.port_neighbours_owed),
            (pressed, pressed)
        );
        drop(served);
        if !pressed {
            continue;
        }
        // Let go of: the looks are made on a quiet tick, none of them lost.
        Ask::Ptt.let_go(&mut b.engine.lock().unwrap());
        let from = b.daemon.served.lock().unwrap().len();
        let until = Instant::now() + Duration::from_secs(5);
        while b.state.port_identity_owed
            || b.state.port_neighbours_owed
            || !b.state.tuner_probed
            || !b.state.rx_ranges_probed
        {
            assert!(Instant::now() < until, "the looks were never made");
            b.step();
            std::thread::sleep(Duration::from_millis(20));
        }
        let served = b.daemon.served.lock().unwrap();
        let lines: Vec<&str> = served[from..].iter().map(|s| s.line.as_str()).collect();
        assert_eq!(looks(&lines), (true, true), "{lines:?}");
    }
}
