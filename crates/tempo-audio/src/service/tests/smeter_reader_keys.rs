//! ⛔ A radio that stops answering while the S-meter's own reader is asking it, and the key the
//! operator presses then: it waits in Nexus, where letting go takes it back, and never in rigctld.

use super::smeter_reader::Bench;
use super::*;
use std::sync::atomic::Ordering;

/// The ways to ask for a transmission, and to take it back.
#[derive(Clone, Copy, Debug)]
enum Ask {
    Ptt,
    Tune,
    Voice,
    Cw,
}

const ASKS: [Ask; 4] = [Ask::Ptt, Ask::Tune, Ask::Voice, Ask::Cw];

impl Ask {
    fn ready(self, b: &Bench) {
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
    fn press(self, e: &mut Engine) {
        match self {
            Ask::Ptt => e.set_ptt(true),
            Ask::Tune => e.set_tune(true),
            Ask::Voice => e.send_voice(vec![0.1; 12_000]).expect("it is taken"),
            Ask::Cw => e.send_cw("TEST"),
        }
        assert!(e.on_air(), "{self:?}: the press counts");
    }
    fn let_go(self, e: &mut Engine) {
        match self {
            Ask::Ptt => e.set_ptt(false),
            Ask::Tune => e.set_tune(false),
            Ask::Voice => e.stop_voice(),
            Ask::Cw => e.stop_cw(),
        }
    }
}

fn keys(line: &str) -> bool {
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

fn said(engine: &Mutex<Engine>) -> bool {
    let radio = engine.lock().unwrap().snapshot().radio;
    radio.audio_error.as_deref() == Some(PTT_UNCONFIRMED_DROPPED.1)
}

/// A loop with its reader gone and the radio still owing it an answer.
fn owing(ask: Ask) -> (Bench, Arc<SmeterGate>) {
    let mut b = Bench::new(2);
    ask.ready(&b);
    b.until_reading();
    b.state.smeter_reader = None;
    let gate = Arc::clone(b.state.smeter_gate.as_ref().unwrap());
    b.rig.set_smeter_gate(None); // nothing the loop reads is the answer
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
            let gate = Arc::clone(b.state.smeter_gate.as_ref().unwrap());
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
        gate.heard(Instant::now());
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
        b.step();
        {
            let e = b.engine.lock().unwrap();
            assert!(!e.key_waiting() && !e.tx_enabled(), "{ask:?}");
        }
        gate.heard(Instant::now());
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
            gate.heard(Instant::now() + Duration::from_secs(1));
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
        gate.heard(Instant::now() + Duration::from_secs(1));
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
        let rig = Rig::with_control(Some("127.0.0.1:1".into()), mode.clone());
        b.state.settle_smeter_reader(&b.engine, &rig);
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
        let gate = Arc::new(SmeterGate::default());
        if owes {
            gate.owe();
        }
        s.state.smeter_gate = Some(Arc::clone(&gate));
        s.run_to(t0 + 200.0);
        assert_eq!(s.sent("T 1"), usize::from(!owes), "owes {owes}");
        assert_eq!(said(&s.engine), owes);
        if owes {
            gate.heard(Instant::now());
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
