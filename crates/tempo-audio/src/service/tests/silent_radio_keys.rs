//! ⛔ A radio that leaves the loop's OWN command unanswered, with no S-meter reader on the link: a key
//! asked for then waits in Nexus, where letting go takes it back, and never in rigctld
//! ([`Rig::silent_for_a_key`]).

use super::smeter_reader::Bench;
use super::smeter_reader_keys::{keys, said, Ask, ASKS};
use super::*;
use std::sync::atomic::Ordering::SeqCst;

/// What takes a press back.
#[derive(Clone, Copy, Debug)]
enum Back {
    LetGo,
    StopTx,
    TxOff,
    /// Stop TX, counted at the click, which the engine gets to only later.
    StopCounted,
}

/// What the loop asks of a radio in receive, any of which can meet the silence.
const ASKED: [&str; 4] = ["f", "l STRENGTH", "t", "l RFPOWER"];

/// The loop for `ms`, on a link that has no S-meter reader.
fn run(b: &mut Bench, ms: u64) {
    let until = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < until {
        b.state.smeter_port_virtual = Some(true);
        b.step();
        assert!(b.state.smeter_reader.is_none(), "premise: no reader");
    }
}

/// The radio stops answering at the loop's next `line`, for `deaf_ms`; 20 ms later comes the press,
/// taken back after `back` (`None`: held to the end). The bench, and when the keys reached rigctld,
/// from the moment the radio answers again (ms, negative before it).
fn press_into_silence(
    ask: Ask,
    line: &'static str,
    back: Option<(Back, u64)>,
    deaf_ms: u64,
) -> (Bench, Vec<f64>) {
    let mut b = Bench::new(8);
    ask.ready(&b);
    run(&mut b, 1_500);
    *b.daemon.deaf_on.lock().unwrap() = Some(line);
    b.daemon.deaf_ms.store(deaf_ms, SeqCst);
    let (engine, daemon) = (Arc::clone(&b.engine), Arc::clone(&b.daemon));
    let hand = std::thread::spawn(move || {
        let until = Instant::now() + Duration::from_secs(8);
        while daemon.deaf_until.lock().unwrap().is_none() {
            assert!(Instant::now() < until, "{line} is never asked");
            std::thread::sleep(Duration::from_millis(1));
        }
        std::thread::sleep(Duration::from_millis(20));
        ask.press(&mut engine.lock().unwrap());
        let pressed = Instant::now();
        if let Some((back, ms)) = back {
            std::thread::sleep(Duration::from_millis(ms));
            let mut e = engine.lock().unwrap();
            match back {
                Back::LetGo => ask.let_go(&mut e),
                Back::StopTx => e.halt_tx(),
                Back::TxOff => e.set_tx_enabled(false),
                Back::StopCounted => e.stop_tx_handle().press(),
            }
        }
        pressed
    });
    while !hand.is_finished() {
        run(&mut b, 20);
    }
    let pressed = hand.join().unwrap();
    let answers = b.daemon.deaf_until.lock().unwrap().unwrap();
    while Instant::now() < answers + Duration::from_millis(3_000) {
        run(&mut b, 100);
    }
    let served = b.daemon.served.lock().unwrap().clone();
    let keyed = served
        .iter()
        .filter(|s| keys(&s.line) && s.began >= pressed)
        .map(|s| {
            let after = s.began.saturating_duration_since(answers).as_secs_f64();
            let before = answers.saturating_duration_since(s.began).as_secs_f64();
            (after - before) * 1e3
        })
        .collect();
    (b, keyed)
}

/// ⛔ Taken back before the radio answers again, a press never reaches it, whichever of the loop's
/// commands the radio left unanswered and whatever takes the press back.
#[test]
fn a_press_taken_back_before_the_radio_answers_never_reaches_it() {
    let mut scenes = Vec::new();
    for ask in ASKS {
        scenes.extend(ASKED.map(|line| (ask, line, Back::LetGo, 1_800)));
        scenes.push((ask, "f", Back::LetGo, 1_000));
        scenes.push((ask, "f", Back::StopTx, 1_800));
        // A tune is asked for with TX off too: that switch is no end of one.
        if !matches!(ask, Ask::Tune) {
            scenes.push((ask, "f", Back::TxOff, 1_800));
        }
    }
    let late: Vec<_> = std::thread::scope(|s| {
        let runs: Vec<_> = scenes
            .into_iter()
            .map(|(ask, line, back, ms)| {
                let run = move || press_into_silence(ask, line, Some((back, ms)), 2_600).1;
                ((ask, line, back, ms), s.spawn(run))
            })
            .collect();
        runs.into_iter()
            .map(|(scene, run)| (scene, run.join().unwrap()))
            .filter(|(_, keyed)| !keyed.is_empty())
            .collect()
    });
    assert!(late.is_empty(), "keyed (ms from the answer): {late:#?}");
}

/// The same press, still held when the radio answers, keys it, and not before.
#[test]
fn a_press_still_held_when_the_radio_answers_keys_it() {
    std::thread::scope(|s| {
        for ask in ASKS {
            s.spawn(move || {
                let (_, keyed) = press_into_silence(ask, "f", None, 1_500);
                assert!(
                    keyed.first().is_some_and(|ms| (0.0..2_000.0).contains(ms)),
                    "{ask:?}: {keyed:?}"
                );
            });
        }
    });
}

/// ⛔ While a key waits one question goes to rigctld behind the command the radio left unanswered,
/// however long the silence, and nothing else: each would have to be sat out before the key.
#[test]
fn one_question_at_a_time_while_a_key_waits() {
    let (b, _) = press_into_silence(Ask::Ptt, "f", None, 5_000);
    let served = b.daemon.served.lock().unwrap();
    let lines: Vec<&str> = served.iter().map(|s| s.line.as_str()).collect();
    let key = lines.iter().position(|l| keys(l)).expect("it keys");
    let answers = b.daemon.deaf_until.lock().unwrap().unwrap();
    let fell_silent = answers - Duration::from_millis(5_005); // the command that met it included
    let silent = served.iter().position(|s| s.began >= fell_silent);
    let asked = &lines[silent.unwrap()..key];
    assert!(asked.iter().all(|l| *l == "f"), "{lines:?}");
    assert!(b.daemon.most_out.load(SeqCst) <= 2, "{lines:?}");
    let left = served[..key].iter().filter(|s| s.began >= answers).count();
    assert!(left <= 1, "{left} questions were still in line: {lines:?}");
}

/// ⛔ A press made behind a key and a release that the radio has not answered waits as well: only the
/// first pair is on its way to the radio.
#[test]
fn a_second_press_does_not_queue_behind_an_unanswered_key() {
    let mut b = Bench::new(8);
    Ask::Ptt.ready(&b);
    run(&mut b, 1_500);
    *b.daemon.deaf_on.lock().unwrap() = Some("T 1");
    b.daemon.deaf_ms.store(3_500, SeqCst);
    // The hand keeps its own time: the loop is held up by each command it waits for.
    let engine = Arc::clone(&b.engine);
    let hand = std::thread::spawn(move || {
        for _ in 0..2 {
            Ask::Ptt.press(&mut engine.lock().unwrap());
            std::thread::sleep(Duration::from_millis(800));
            Ask::Ptt.let_go(&mut engine.lock().unwrap());
            std::thread::sleep(Duration::from_millis(700));
        }
    });
    run(&mut b, 7_000);
    hand.join().unwrap();
    let served = b.daemon.served.lock().unwrap();
    let lines: Vec<(u128, u64, &str)> = served
        .iter()
        .map(|s| {
            (
                (s.began - served[0].began).as_millis(),
                s.client,
                s.line.as_str(),
            )
        })
        .skip_while(|s| !keys(s.2))
        .collect();
    assert_eq!(lines.iter().filter(|s| keys(s.2)).count(), 1, "{lines:?}");
}

/// ⛔ A release and every stop go out on the next tick, to a radio that has stopped answering, and
/// ask it nothing first.
#[test]
fn a_release_and_every_stop_go_out_to_a_silent_radio() {
    for ask in ASKS {
        for back in [Back::LetGo, Back::StopTx] {
            let mut b = Bench::new(2);
            ask.ready(&b);
            run(&mut b, 1_500);
            ask.press(&mut b.engine.lock().unwrap());
            let until = Instant::now() + Duration::from_secs(5);
            while !b
                .daemon
                .served
                .lock()
                .unwrap()
                .iter()
                .any(|s| keys(&s.line))
            {
                assert!(Instant::now() < until, "{ask:?}: premise: it keys");
                run(&mut b, 1);
            }
            *b.daemon.deaf_on.lock().unwrap() = Some("f");
            b.daemon.deaf_ms.store(4_000, SeqCst);
            assert!(b.rig.read_freq().is_err(), "premise: silent");
            let from = b.daemon.served.lock().unwrap().len();
            match back {
                Back::LetGo => ask.let_go(&mut b.engine.lock().unwrap()),
                _ => b.engine.lock().unwrap().halt_tx(),
            }
            b.state.last_rig_poll = f64::MAX; // the loop's own reads stand down
            b.state.last_freq_poll = f64::MAX;
            b.state.last_smeter_poll = f64::MAX;
            b.state.cw_dial_owed = false;
            b.step();
            std::thread::sleep(Duration::from_millis(1_000)); // rigctld is done with the read
            let stop = if matches!(ask, Ask::Cw) {
                "stop_morse"
            } else {
                "T 0"
            };
            let served = b.daemon.served.lock().unwrap();
            let lines: Vec<&str> = served[from..].iter().map(|s| s.line.as_str()).collect();
            // A Stop TX sends every stop there is; which goes first is not this test's.
            let sent = lines.iter().position(|l| l.contains(stop));
            let asked = lines.iter().position(|l| ASKED.contains(l));
            assert!(
                sent.is_some_and(|at| asked.is_none_or(|q| at < q)),
                "{ask:?}, {back:?}: {lines:?}"
            );
        }
    }
}

/// A radio that refuses what it is asked, or has no such thing, has answered: its keys go out on the
/// tick they always did, with no question before them.
#[test]
fn a_refusal_is_an_answer() {
    for code in [-1, -4, -9, -11] {
        for refused in ["l STRENGTH", "t", "l RFPOWER", "u NB"] {
            let mut b = Bench::new(2);
            *b.daemon.refuses.lock().unwrap() = vec![(refused, code)];
            Ask::Ptt.ready(&b);
            run(&mut b, 300);
            if refused == "l STRENGTH" {
                assert!(b.rig.read_smeter_db().is_none(), "premise: refused last");
            }
            let from = b.daemon.served.lock().unwrap().len();
            Ask::Ptt.press(&mut b.engine.lock().unwrap());
            b.state.last_rig_poll = f64::MAX; // the loop's own reads stand down
            b.state.last_freq_poll = f64::MAX;
            b.state.last_smeter_poll = f64::MAX;
            b.step();
            assert!(b.state.manual_ptt_applied, "{refused} {code}");
            let served = b.daemon.served.lock().unwrap();
            assert_eq!(served[from].line, "T 1", "{refused} {code}");
        }
    }
}

/// ⛔ The radio falls silent on a command of the very tick that keys, after the loop has looked: a PTT
/// and a tune wait all the same. Let go of, they never reach it; held, they key once it answers.
#[test]
fn a_silence_met_in_the_tick_of_the_key_holds_it_too() {
    for (ask, line) in [(Ask::Ptt, "M USB -1"), (Ask::Tune, "l RFPOWER")] {
        for held in [false, true] {
            let mut b = Bench::new(8);
            ask.ready(&b);
            {
                let mut e = b.engine.lock().unwrap();
                let mut set = e.settings().clone();
                set.tune_power_pct = Some(10); // a tune reads the radio's power first
                e.apply_settings(set);
            }
            run(&mut b, 1_500);
            b.state.last_rig_poll = f64::MAX; // the loop's own reads stand down
            b.state.last_freq_poll = f64::MAX;
            b.state.last_smeter_poll = f64::MAX;
            b.state.last_ptt_poll = f64::MAX;
            b.state.rig_asserted = !matches!(ask, Ask::Ptt); // the mode goes out with the key
            *b.daemon.deaf_on.lock().unwrap() = Some(line);
            b.daemon.deaf_ms.store(2_600, SeqCst);
            ask.press(&mut b.engine.lock().unwrap());
            run(&mut b, 1);
            let answers = *b.daemon.deaf_until.lock().unwrap();
            let answers = answers.unwrap_or_else(|| panic!("{ask:?}: premise: {line} is asked"));
            assert!(Instant::now() < answers, "{ask:?}: premise: still silent");
            if !held {
                ask.let_go(&mut b.engine.lock().unwrap());
            }
            while Instant::now() < answers + Duration::from_millis(2_500) {
                run(&mut b, 100);
            }
            let served = b.daemon.served.lock().unwrap();
            let keyed: Vec<_> = served.iter().filter(|s| keys(&s.line)).collect();
            assert!(
                keyed.iter().all(|s| s.began >= answers) && keyed.is_empty() != held,
                "{ask:?}, held {held}: {keyed:?}"
            );
        }
    }
}

/// A press on a loop whose own reads stand down, so that `line`, sent in the tick that keys, is what
/// meets a silence of 0.9 s. The question the key then asks is answered some 0.3 s after that line was
/// given up; `back` comes in that wait. The lines from the press on.
fn press_answered_in_the_wait(ask: Ask, line: &'static str, back: Option<Back>) -> Vec<String> {
    let mut b = Bench::new(8);
    ask.ready(&b);
    run(&mut b, 1_500);
    b.state.last_rig_poll = f64::MAX;
    b.state.last_freq_poll = f64::MAX;
    b.state.last_smeter_poll = f64::MAX;
    b.state.last_ptt_poll = f64::MAX;
    b.state.rig_asserted = false; // the mode goes out with the key
    let from = b.daemon.served.lock().unwrap().len();
    *b.daemon.deaf_on.lock().unwrap() = Some(line);
    b.daemon.deaf_ms.store(900, SeqCst);
    let (engine, daemon) = (Arc::clone(&b.engine), Arc::clone(&b.daemon));
    ask.press(&mut b.engine.lock().unwrap());
    let hand = std::thread::spawn(move || {
        let Some(back) = back else { return };
        let until = Instant::now() + Duration::from_secs(5);
        while daemon.deaf_until.lock().unwrap().is_none() {
            assert!(Instant::now() < until, "{ask:?}: premise: {line} is sent");
            std::thread::sleep(Duration::from_millis(1));
        }
        std::thread::sleep(Duration::from_millis(850));
        let mut e = engine.lock().unwrap();
        match back {
            Back::LetGo => ask.let_go(&mut e),
            Back::StopTx => e.halt_tx(),
            Back::TxOff => e.set_tx_enabled(false),
            Back::StopCounted => e.stop_tx_handle().press(),
        }
    });
    run(&mut b, 3_000);
    hand.join().unwrap();
    if back.is_some() {
        let line = b.engine.lock().unwrap().cw_keyer_error();
        assert_eq!(line, None, "{ask:?}, {back:?}: his own act is no fault");
    }
    let served = b.daemon.served.lock().unwrap();
    served[from..].iter().map(|s| s.line.clone()).collect()
}

/// ⛔ The radio answers the question a key asks in its own tick, and the operator has let go, or
/// stopped, while it was waited for: nothing keys. CONTROL: held, it keys.
#[test]
fn a_press_taken_back_while_the_key_asks_never_reaches_the_radio() {
    let sent_with = [
        (Ask::Ptt, "M USB -1"),
        (Ask::Tune, "M USB -1"),
        (Ask::Voice, "M USB -1"),
        (Ask::Cw, "M CW -1"),
    ];
    let backs = [
        None,
        Some(Back::LetGo),
        Some(Back::StopTx),
        Some(Back::TxOff),
    ];
    let wrong: Vec<_> = std::thread::scope(|s| {
        let mut runs = Vec::new();
        for (ask, line) in sent_with {
            for back in backs {
                if matches!((ask, back), (Ask::Tune, Some(Back::TxOff))) {
                    continue; // no end of a tune
                }
                let run = move || press_answered_in_the_wait(ask, line, back);
                runs.push((ask, back, s.spawn(run)));
            }
        }
        runs.into_iter()
            .map(|(ask, back, run)| (ask, back, run.join().unwrap()))
            .filter(|(_, back, lines)| lines.iter().any(|l| keys(l)) != back.is_none())
            .collect()
    });
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// ⛔ The last look at Stop TX comes after the radio's answer, never before the question: a click the
/// engine has not got to yet keeps the key off all the same.
#[test]
fn a_stop_counted_while_the_key_asks_keeps_the_key_off() {
    std::thread::scope(|s| {
        for ask in [Ask::Ptt, Ask::Tune, Ask::Voice] {
            s.spawn(move || {
                let lines = press_answered_in_the_wait(ask, "M USB -1", Some(Back::StopCounted));
                assert!(lines.iter().any(|l| l == "f"), "{ask:?}: premise: it asked");
                assert!(!lines.iter().any(|l| keys(l)), "{ask:?}: {lines:?}");
            });
        }
    });
}

/// ⛔ TX Off while the key asks keeps that press off the air for good, as the last look at TX Off
/// does: still held at TX On it does not key by itself, and the screen says to press again. A new
/// press keys.
#[test]
fn a_press_tx_off_overtook_while_the_key_asked_does_not_key_at_tx_on() {
    let mut b = Bench::new(8);
    Ask::Ptt.ready(&b);
    run(&mut b, 1_500);
    b.state.last_rig_poll = f64::MAX; // the loop's own reads stand down
    b.state.last_freq_poll = f64::MAX;
    b.state.last_smeter_poll = f64::MAX;
    b.state.last_ptt_poll = f64::MAX;
    b.state.rig_asserted = false; // the mode goes out with the key, and meets the silence
    let from = b.daemon.served.lock().unwrap().len();
    *b.daemon.deaf_on.lock().unwrap() = Some("M USB -1");
    b.daemon.deaf_ms.store(900, SeqCst);
    Ask::Ptt.press(&mut b.engine.lock().unwrap());
    let (engine, daemon) = (Arc::clone(&b.engine), Arc::clone(&b.daemon));
    let hand = std::thread::spawn(move || {
        let until = Instant::now() + Duration::from_secs(5);
        while daemon.deaf_until.lock().unwrap().is_none() {
            assert!(Instant::now() < until, "premise: the mode is sent");
            std::thread::sleep(Duration::from_millis(1));
        }
        std::thread::sleep(Duration::from_millis(850));
        let mut e = engine.lock().unwrap();
        e.set_tx_enabled_by_operator(false);
    });
    run(&mut b, 1);
    assert!(
        hand.is_finished(),
        "premise: TX Off came in the pass of the key"
    );
    hand.join().unwrap();
    run(&mut b, 200);
    let keyed = |b: &Bench| {
        let served = b.daemon.served.lock().unwrap();
        served[from..].iter().filter(|s| keys(&s.line)).count()
    };
    b.engine.lock().unwrap().set_tx_enabled_by_operator(true);
    run(&mut b, 1_500);
    let dropped = b.engine.lock().unwrap().ptt_dropped();
    assert!(dropped, "premise: still held");
    assert_eq!(keyed(&b), 0, "the old press keyed by itself");
    let line = b.engine.lock().unwrap().snapshot().radio.audio_error;
    assert_eq!(line.as_deref(), Some(PTT_STOPPED.1));
    Ask::Ptt.let_go(&mut b.engine.lock().unwrap());
    run(&mut b, 200);
    Ask::Ptt.press(&mut b.engine.lock().unwrap());
    run(&mut b, 500);
    assert_eq!(keyed(&b), 1, "a new press");
}

/// ⛔ The same for a tune-up of the radio's own tuner, a press the loop takes once and asks about.
#[test]
fn a_tune_up_stopped_while_the_loop_asks_never_reaches_the_radio() {
    for stop in [false, true] {
        let mut b = Bench::new(8);
        Ask::Ptt.ready(&b);
        run(&mut b, 1_500);
        let from = b.daemon.served.lock().unwrap().len();
        // The last thing asked before the press is taken, in the same poll.
        *b.daemon.deaf_on.lock().unwrap() = Some("l STRENGTH");
        b.daemon.deaf_ms.store(900, SeqCst);
        b.engine.lock().unwrap().atu_tune().expect("it is taken");
        b.state.last_smeter_poll = f64::MAX;
        b.state.last_rig_poll = f64::MIN;
        let (engine, daemon) = (Arc::clone(&b.engine), Arc::clone(&b.daemon));
        let hand = std::thread::spawn(move || {
            let until = Instant::now() + Duration::from_secs(5);
            while daemon.deaf_until.lock().unwrap().is_none() {
                assert!(Instant::now() < until, "premise: it is asked");
                std::thread::sleep(Duration::from_millis(1));
            }
            daemon.took_ms.store(400, SeqCst); // the answer to the question that follows
            std::thread::sleep(Duration::from_millis(1_100));
            if stop {
                engine.lock().unwrap().halt_tx();
            }
        });
        run(&mut b, 1);
        hand.join().unwrap();
        let served = b.daemon.served.lock().unwrap();
        let tuned = served[from..].iter().any(|s| s.line == "U TUNER 2");
        assert_eq!(tuned, !stop, "{:?}", served[from..].to_vec());
    }
}

/// ⛔ A CAT CW word kept back from a silent radio takes the rest of its message with it, and the CW
/// screen says why: no part of it goes out by itself once the radio answers. CONTROL: a new send does.
#[test]
fn a_cw_message_whose_word_is_kept_back_is_dropped_whole() {
    let mut b = Bench::new(8);
    Ask::Cw.ready(&b);
    run(&mut b, 1_500);
    b.state.last_rig_poll = f64::MAX;
    b.state.last_freq_poll = f64::MAX;
    b.state.last_smeter_poll = f64::MAX;
    b.state.last_ptt_poll = f64::MAX;
    b.state.rig_asserted = false; // the mode goes out with the word, and meets the silence
    let from = b.daemon.served.lock().unwrap().len();
    *b.daemon.deaf_on.lock().unwrap() = Some("M CW -1");
    b.daemon.deaf_ms.store(2_600, SeqCst);
    b.engine.lock().unwrap().send_cw("CQ TEST DE K1ABC");
    run(&mut b, 1);
    let line = b.engine.lock().unwrap().cw_keyer_error();
    assert!(line.is_some_and(|l| l.contains("did not answer")), "said");
    let words = |b: &Bench| -> Vec<String> {
        let served = b.daemon.served.lock().unwrap();
        let words = served[from..].iter().filter(|s| keys(&s.line));
        words.map(|s| s.line.clone()).collect()
    };
    run(&mut b, 6_000);
    assert_eq!(words(&b), Vec::<String>::new(), "after the radio answers");
    b.engine.lock().unwrap().send_cw("TEST");
    run(&mut b, 1_500);
    assert_eq!(words(&b).len(), 1, "a new send");
}

/// ⛔ The key itself asks once more: nothing goes to a radio that has just stopped answering, a CW
/// word included. A slot over's key is the loop's to hold, never this one's.
#[test]
fn a_key_sends_nothing_to_a_radio_that_has_just_stopped_answering() {
    let mut b = Bench::new(2);
    run(&mut b, 300);
    *b.daemon.deaf_on.lock().unwrap() = Some("f");
    b.daemon.deaf_ms.store(4_000, SeqCst);
    assert!(b.rig.read_freq().is_err(), "premise: silent");
    let ptt = b.rig.key_awaiting_answer(true).unwrap_err();
    let cw = b.rig.send_morse("TEST").unwrap_err();
    for e in [ptt, cw] {
        assert!(crate::rig::kept_from_a_silent_radio(&e), "{e}");
    }
    let sent = |b: &Bench| {
        std::thread::sleep(Duration::from_millis(1_200)); // rigctld is done with the reads
        let served = b.daemon.served.lock().unwrap();
        served.iter().filter(|s| keys(&s.line)).count()
    };
    assert_eq!(sent(&b), 0);
    let _ = b.rig.ptt(true);
    assert_eq!(sent(&b), 1, "a slot over's");
}

/// A command the radio never answers, on a radio that answers the others, costs its keys one question
/// and no more.
#[test]
fn a_radio_that_never_answers_one_command_is_keyed() {
    for ask in ASKS {
        for never in ["l STRENGTH", "t", "l RFPOWER"] {
            let mut b = Bench::new(2);
            *b.daemon.refuses.lock().unwrap() = vec![(never, -5)];
            ask.ready(&b);
            run(&mut b, 1_500);
            let from = b.daemon.served.lock().unwrap().len();
            ask.press(&mut b.engine.lock().unwrap());
            let pressed = Instant::now();
            let keyed = |b: &Bench| {
                let served = b.daemon.served.lock().unwrap();
                served[from..].iter().any(|s| keys(&s.line))
            };
            while !keyed(&b) {
                assert!(
                    pressed.elapsed() < Duration::from_secs(2),
                    "{ask:?}, {never}: {:?}",
                    b.daemon.served.lock().unwrap()[from..].to_vec()
                );
                run(&mut b, 1);
            }
        }
    }
}

/// A radio that is slow and answers, every time or once later than Nexus waits, is keyed once it has.
#[test]
fn a_slow_radio_that_answers_is_keyed() {
    for (took_ms, late_once) in [(250, 0), (8, 1_100)] {
        let mut b = Bench::new(took_ms);
        Ask::Ptt.ready(&b);
        run(&mut b, 3_000);
        if late_once > 0 {
            b.daemon.meter_ms.store(late_once, SeqCst);
            b.daemon.meter_once.store(true, SeqCst);
            assert!(b.rig.read_smeter_db().is_none(), "premise: late");
        }
        Ask::Ptt.press(&mut b.engine.lock().unwrap());
        let pressed = Instant::now();
        while !b.state.manual_ptt_applied {
            assert!(pressed.elapsed() < Duration::from_secs(2), "{took_ms} ms");
            run(&mut b, 1);
        }
        Ask::Ptt.let_go(&mut b.engine.lock().unwrap());
        run(&mut b, 2_000);
        let served = b.daemon.served.lock().unwrap();
        let ptt = served.iter().filter(|s| s.line.starts_with("T "));
        let ptt: Vec<&str> = ptt.map(|s| s.line.as_str()).collect();
        assert_eq!(ptt, ["T 1", "T 0"], "{took_ms} ms");
    }
}

/// While the key waits the screen says that nothing was sent.
#[test]
fn a_key_that_waits_is_said() {
    let mut b = Bench::new(8);
    Ask::Ptt.ready(&b);
    run(&mut b, 1_500);
    *b.daemon.deaf_on.lock().unwrap() = Some("f");
    b.daemon.deaf_ms.store(2_500, SeqCst);
    assert!(b.rig.read_freq().is_err(), "premise: silent");
    Ask::Ptt.press(&mut b.engine.lock().unwrap());
    let pressed = Instant::now();
    while !said(&b.engine) {
        assert!(!b.state.manual_ptt_applied, "it waits");
        assert!(pressed.elapsed() < Duration::from_millis(1_500), "said");
        run(&mut b, 1);
    }
    run(&mut b, 4_000);
    assert!(!said(&b.engine) && b.state.manual_ptt_applied, "it answers");
}

/// A slot over is not held by the loop's own unanswered command: it keys on its boundary, as it
/// always did, where only the S-meter's reader holds one. CONTROL: a tune pressed on the same
/// screen waits, and keys once the radio has answered.
#[test]
fn an_ft_over_starts_as_it_always_did() {
    for silent in [false, true] {
        let mut s = super::stop_during_build::Scene::new(tempo_app::dto::Tier::Ft8);
        let t0 = s.t0;
        s.run_to(t0 - 100.0);
        s.ask_for_an_over(false);
        s.run_to(t0 - 20.0);
        s.state.last_rig_poll = f64::MAX; // no read of the loop's hears the radio before the key
        s.state.last_freq_poll = f64::MAX;
        s.state.last_smeter_poll = f64::MAX;
        s.state.last_ptt_poll = f64::MAX;
        if silent {
            s.rig.fall_silent_for_test();
        }
        s.run_to(t0);
        assert_eq!(
            s.sent("T 1"),
            1,
            "silent {silent}: on the boundary's own tick"
        );
    }
    let mut s = super::stop_during_build::Scene::new(tempo_app::dto::Tier::Ft8);
    let t0 = s.t0;
    s.state.last_rig_poll = f64::MAX;
    s.state.last_freq_poll = f64::MAX;
    s.state.last_smeter_poll = f64::MAX;
    s.state.last_ptt_poll = f64::MAX;
    s.engine.lock().unwrap().set_tx_enabled(true);
    s.rig.fall_silent_for_test();
    s.engine.lock().unwrap().set_tune(true);
    s.run_to(t0 - 100.0);
    assert_eq!(s.sent("T 1"), 0, "the tune waits");
    s.rig.hear_for_test();
    std::thread::sleep(Duration::from_millis(100)); // the answer to the question is in
    s.run_to(t0 - 60.0);
    assert_eq!(s.sent("T 1"), 1, "and keys");
}
