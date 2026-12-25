//! ⛔ A STOP UNKEYS FIRST. While Nexus holds the radio keyed, the unkey (`T 0`) is the first thing a
//! stop sends it; the CAT CW stop (`\stop_morse`, and a Yaesu's own playback stops) and the voice
//! memory stop follow. The CW stop went first: rigctld (Hamlib 4.6.5 to 4.7.2) can crash on it just
//! after a silent radio answers again, and the unkey behind it then waited for a new rigctld with
//! the radio on the air.
//!
//! With nothing of Nexus's keyed there is no unkey to send, and a word in the radio's own keyer is
//! stopped at once, as ever: the CAT keyer never keys the PTT.
//!
//! Each test runs the real `RadioLoop::step` against a rigctld that logs every line it is sent.

use super::cw_stop::{cw_engine, lines_since, logging_rigctld, step};
use super::*;

/// Where `want` first stands in `lines`.
fn at(lines: &[String], want: &str) -> Option<usize> {
    lines.iter().position(|l| l == want)
}

/// `lines` without what only reads the radio: the dial poll at the top of a tick is there with or
/// without a stop.
fn commands(lines: &[String]) -> Vec<String> {
    let reads = |l: &String| l.starts_with(['f', 'm', 't', 'l']);
    lines.iter().filter(|l| !reads(l)).cloned().collect()
}

/// One station with the radio keyed `how`, on a rigctld that answers each line through `hook`.
struct Keyed {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    log: Arc<Mutex<Vec<String>>>,
    t: f64,
}

/// What holds the radio keyed.
#[derive(Clone, Copy, Debug, PartialEq)]
enum How {
    /// The operator's PTT.
    Ptt,
    /// An over with its own end (a slot over, a voice message, a beacon).
    Over,
    /// The Tune carrier.
    Tune,
    /// An unkey the radio still owes, with a word in its own keyer as well.
    OwedAndWord,
}

const HOWS: [How; 4] = [How::Ptt, How::Over, How::Tune, How::OwedAndWord];

impl Keyed {
    fn new(model: u32, how: How, hook: impl Fn(&str) -> Option<String> + Send + 'static) -> Keyed {
        let engine = cw_engine(model, "cat", |_| {});
        if how != How::OwedAndWord {
            let mut e = engine.lock().unwrap();
            e.stop_cw();
            e.take_cw_abort();
            e.take_slot_tx_abort();
        }
        let (addr, log) = logging_rigctld(hook);
        let mut k = Keyed {
            state: loop_state_for(&engine),
            engine,
            backend: MockBackend::new(),
            rig: Rig::rigctld(&addr),
            log,
            t: 100.0,
        };
        k.tick();
        match how {
            How::Ptt => k.engine.lock().unwrap().set_ptt(true),
            How::Tune => k.engine.lock().unwrap().set_tune(true),
            How::Over => {
                k.rig.ptt(true).expect("premise: the key");
                k.state.tx_until_ms = Some(600_000.0);
            }
            How::OwedAndWord => {}
        }
        k.tick();
        if how == How::OwedAndWord {
            k.rig.ptt(true).expect("premise: the key");
        }
        assert!(k.rig.keyed, "{how:?}: premise: the radio is keyed");
        assert_eq!(
            k.lines(0).iter().any(|l| l.starts_with("b TEST")),
            how == How::OwedAndWord,
            "{how:?}: premise: the radio's keyer has a word or not: {:?}",
            k.lines(0)
        );
        k
    }

    fn tick(&mut self) {
        let t = self.t;
        step(
            &mut self.state,
            &self.engine,
            &mut self.backend,
            &mut self.rig,
            t,
        );
        self.t += 20.0;
    }

    fn lines(&self, from: usize) -> Vec<String> {
        lines_since(&self.log, from)
    }

    /// Do `stop`, run the tick that acts on it, and return what that tick sent and how long it took.
    fn stopped_by(&mut self, stop: impl FnOnce(&mut Engine)) -> (Vec<String>, Duration) {
        // The transmit meters are due, as they are every few ticks of an over.
        self.state.last_tx_meter_poll = f64::NEG_INFINITY;
        let from = self.lines(0).len();
        stop(&mut self.engine.lock().unwrap());
        let began = Instant::now();
        self.tick();
        (self.lines(from), began.elapsed())
    }
}

/// ⭐ THE UNKEY IS THE FIRST LINE A STOP SENDS, whatever holds the radio keyed and however the stop
/// came, then the CW stop, then the voice memory's. Not even a transmit meter's read goes ahead.
#[test]
fn a_stop_unkeys_before_it_stops_the_radios_cw_or_voice_memory() {
    // Stop TX (Esc, a logger's HaltTx and Remote's Stop all land on `halt_tx`), the CW screen's
    // Stop, and TX Off, which ends the PTT and any over but a slot over.
    type Stop = (&'static str, fn(&mut Engine));
    let stops: [Stop; 3] = [
        ("Stop TX", |e| e.halt_tx()),
        ("the CW screen's Stop, then Stop TX", |e| {
            e.stop_cw();
            e.halt_tx();
        }),
        ("TX Off", |e| e.set_tx_enabled(false)),
    ];
    for how in HOWS {
        for (name, stop) in stops {
            if how == How::Tune && name == "TX Off" {
                continue; // TX Off leaves a tune carrier to Tune itself.
            }
            let mut k = Keyed::new(3073, how, |_| None);
            let (mut sent, _) = k.stopped_by(stop);
            if how == How::OwedAndWord {
                sent = commands(&sent);
            }
            assert_eq!(
                sent.first().map(String::as_str),
                Some("T 0"),
                "{name}, {how:?}: the unkey must be the first line: {sent:?}"
            );
            let (morse, voice) = (at(&sent, "\\stop_morse"), at(&sent, "\\stop_voice_mem"));
            assert!(morse.is_some(), "{name}, {how:?}: no CW stop: {sent:?}");
            assert!(
                voice.is_none() || morse < voice,
                "{name}, {how:?}: the voice memory stop comes last: {sent:?}"
            );
            assert!(
                name == "TX Off" || voice.is_some(),
                "{name}, {how:?}: no voice memory stop: {sent:?}"
            );
            assert!(!k.rig.keyed, "{name}, {how:?}: the radio is unkeyed");
            let from = k.lines(0).len();
            k.tick();
            assert!(
                at(&k.lines(from), "\\stop_morse").is_none(),
                "{name}, {how:?}: the CW stop goes once: {:?}",
                k.lines(from)
            );
        }
    }
}

/// ⭐ A WORD IN THE RADIO'S OWN KEYER IS STOPPED AT ONCE. The CAT keyer does not key the PTT, so
/// there is no unkey to send first: the CW stop is the first line, with a Yaesu's own playback stops
/// right behind it.
#[test]
fn a_word_in_the_radios_keyer_is_stopped_by_the_first_line() {
    for (model, name) in [
        (3073u32, "IC-7300"),
        (1049, "FT-710"),
        (1051, "FTX-1"),
        (3088, "Xiegu G90"),
        (2037, "TS-590SG"),
    ] {
        let engine = cw_engine(model, "cat", |_| {});
        let (addr, log) = logging_rigctld(|l| l.starts_with("W KY").then(|| "\0".to_string()));
        let (mut rig, mut backend) = (Rig::rigctld(&addr), MockBackend::new());
        let mut state = loop_state_for(&engine);
        step(&mut state, &engine, &mut backend, &mut rig, 100.0);
        let from = lines_since(&log, 0).len();
        assert!(
            lines_since(&log, 0).iter().any(|l| l.starts_with("b TEST")),
            "{name}: premise: the word went to the radio's keyer"
        );
        engine.lock().unwrap().halt_tx();
        step(&mut state, &engine, &mut backend, &mut rig, 120.0);
        let sent = commands(&lines_since(&log, from));
        let mut want = vec!["\\stop_morse"];
        if matches!(model, 1049 | 1051) {
            want.extend(["W KY00; 0", "W KY10; 0"]);
        }
        assert_eq!(sent[..want.len().min(sent.len())], want[..], "{name}");
    }
}

/// …and with the radio keyed by Nexus as well (an unkey it still owes), the CW stops come right behind the unkey: one command
/// later than before, never more.
#[test]
fn a_word_sent_while_an_unkey_is_owed_is_stopped_right_behind_the_unkey() {
    for model in [3073u32, 1049, 1051, 3088, 2037] {
        let mut k = Keyed::new(model, How::OwedAndWord, |l| {
            l.starts_with("W KY").then(|| "\0".to_string())
        });
        let (sent, _) = k.stopped_by(|e| e.halt_tx());
        let sent = commands(&sent);
        let mut want = vec!["T 0", "\\stop_morse"];
        if matches!(model, 1049 | 1051) {
            want.extend(["W KY00; 0", "W KY10; 0"]);
        }
        assert_eq!(sent[..want.len().min(sent.len())], want[..], "{model}");
    }
}

/// ⭐ A CW STOP THE RADIO REFUSES, OR DOES NOT ANSWER, LEAVES THE UNKEY ALONE: it went out first,
/// once, was taken, and is not sent again.
#[test]
fn a_cw_stop_refused_or_unanswered_leaves_the_unkey_alone() {
    for how in HOWS {
        for silent in [false, true] {
            // When the unkey reached the radio.
            let heard = Arc::new(Mutex::new(None::<Instant>));
            let at_radio = Arc::clone(&heard);
            let mut k = Keyed::new(3073, how, move |l| match l {
                "T 0" => {
                    *at_radio.lock().unwrap() = Some(Instant::now());
                    None
                }
                "\\stop_morse" if silent => {
                    std::thread::sleep(Duration::from_millis(3_000));
                    Some("RPRT -5\n".into())
                }
                "\\stop_morse" => Some("RPRT -11\n".into()),
                _ => None,
            });
            *heard.lock().unwrap() = None;
            let pressed = Instant::now();
            let (mut sent, _) = k.stopped_by(|e| e.halt_tx());
            let unkeyed = heard.lock().unwrap().expect("the unkey reached the radio");
            let took = unkeyed.duration_since(pressed);
            assert!(
                took < Duration::from_millis(1_000),
                "{how:?}, silent {silent}: the unkey took {took:?}: {sent:?}"
            );
            assert!(!k.rig.keyed, "{how:?}, silent {silent}: unkeyed");
            let from = k.lines(0).len();
            for _ in 0..5 {
                k.tick();
            }
            sent.extend(k.lines(from));
            assert_eq!(
                sent.iter().filter(|l| *l == "T 0").count(),
                1,
                "{how:?}, silent {silent}: one unkey: {sent:?}"
            );
        }
    }
}

/// ⛔ AN UNKEY THE RADIO REFUSES DOES NOT HOLD THE CW STOP BACK: it goes in the same tick, and the
/// unkey goes on being sent.
#[test]
fn an_unkey_the_radio_refuses_does_not_hold_back_the_cw_stop() {
    for how in HOWS {
        let mut k = Keyed::new(3073, how, |l| (l == "T 0").then(|| "RPRT -1\n".into()));
        let (sent, _) = k.stopped_by(|e| e.halt_tx());
        let sent = commands(&sent);
        let (unkey, morse) = (at(&sent, "T 0"), at(&sent, "\\stop_morse"));
        assert!(
            unkey == Some(0) && morse.is_some(),
            "{how:?}: both stops, the unkey first: {sent:?}"
        );
        let from = k.lines(0).len();
        k.tick();
        assert!(
            at(&k.lines(from), "T 0").is_some(),
            "{how:?}: the unkey is sent again: {:?}",
            k.lines(from)
        );
    }
}

/// ⛔ A MACRO SENT RIGHT AFTER THE STOP KEYS WHOLE: the CW stop has gone before its first word does.
#[test]
fn a_macro_sent_after_the_stop_is_not_cut_by_its_cw_stop() {
    let mut k = Keyed::new(3073, How::Ptt, |_| None);
    let (mut sent, _) = k.stopped_by(|e| e.halt_tx());
    let from = k.lines(0).len();
    k.engine.lock().unwrap().send_cw("TEST");
    for _ in 0..3 {
        k.tick();
    }
    sent.extend(k.lines(from));
    let word = sent.iter().position(|l| l.starts_with("b TEST"));
    let last_stop = sent.iter().rposition(|l| l == "\\stop_morse");
    assert!(
        word.is_some() && last_stop.is_some() && last_stop < word,
        "the stop, then the word: {sent:?}"
    );
}

/// …nor is a message queued behind a stop the loop has not taken yet (TX Off, TX On and Enter, all
/// between two ticks): its first word waits for the tick after the CW stop.
#[test]
fn a_message_queued_behind_an_untaken_stop_is_not_cut_by_its_cw_stop() {
    let mut k = Keyed::new(3073, How::OwedAndWord, |_| None);
    k.t += 5_000.0; // the first message has keyed out: a word could go on the stop's own tick
    let (mut sent, _) = k.stopped_by(|e| {
        e.set_tx_enabled(false);
        e.set_tx_enabled(true);
        e.send_cw_armed("K1ABC").expect("premise: queued");
        assert!(e.cw_abort_pending(), "premise: the stop is still to come");
    });
    let from = k.lines(0).len();
    k.tick();
    sent.extend(k.lines(from));
    let word = sent.iter().position(|l| l.starts_with("b K1ABC"));
    let last_stop = sent.iter().rposition(|l| l == "\\stop_morse");
    assert!(
        word.is_some() && last_stop.is_some() && last_stop < word,
        "the stop, then the word: {sent:?}"
    );
}

/// ⭐ EVERY WAY THE LOOP LETS GO OF A RADIO unkeys it first too: a radio change, the loop's own end
/// on an error, and quitting (its stop, then the CW stop `run_radio` sends behind it).
#[test]
fn letting_go_of_a_radio_unkeys_before_it_stops_cw() {
    // The loop ending on an error.
    let mut k = Keyed::new(3073, How::OwedAndWord, |_| None);
    let from = k.lines(0).len();
    loop_error_exit(&k.engine, &mut k.state, &mut k.backend, &mut k.rig);
    let sent = k.lines(from);
    assert_eq!(
        sent[..2.min(sent.len())],
        ["T 0", "\\stop_morse"],
        "error exit"
    );

    // Quit.
    let mut k = Keyed::new(3073, How::OwedAndWord, |_| None);
    let from = k.lines(0).len();
    k.state
        .stop_for_shutdown(&k.engine, &mut k.backend, &mut k.rig);
    let sent = k.lines(from);
    assert_eq!(
        sent.first().map(String::as_str),
        Some("T 0"),
        "quit: {sent:?}"
    );
    assert!(at(&sent, "\\stop_morse").is_none(), "quit: {sent:?}");

    // A radio change, by the handoff's own function.
    let mut k = Keyed::new(3073, How::OwedAndWord, |_| None);
    let from = k.lines(0).len();
    let pool: MonitorPool = Arc::new(MonitorConnections::new(Vec::new()));
    let mut last_active = k.engine.lock().unwrap().settings().active_radio + 1;
    let pending = std::sync::atomic::AtomicBool::new(false);
    handoff_if_switched(
        &k.engine,
        &pool,
        &mut k.rig,
        &mut k.backend,
        &mut k.state,
        &mut last_active,
        &pending,
    );
    let sent = k.lines(from);
    assert_eq!(
        sent[..3.min(sent.len())],
        ["T 0", "\\stop_morse", "\\stop_voice_mem"],
        "radio change"
    );
}

/// What the operator presses next, in the scenes below.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Next {
    Ptt,
    Tune,
}

/// Stop TX, and as the radio hears its line `at` the operator turns TX on and presses `next`.
/// `stop_too` counts one more Stop TX right behind that press, which the engine has not acted on.
fn pressed_as_the_radio_hears(at: &'static str, how: How, next: Next, stop_too: bool) -> Keyed {
    let seat: Arc<Mutex<Option<Arc<Mutex<Engine>>>>> = Arc::default();
    let hand = Arc::clone(&seat);
    let mut k = Keyed::new(3073, how, move |l| {
        // Seated once the stop is pressed, and taken, so it presses once.
        let engine = hand.lock().unwrap().take_if(|_| l == at);
        if let Some(engine) = engine {
            let mut e = engine.lock().unwrap();
            e.set_tx_enabled(true);
            match next {
                Next::Ptt => e.set_ptt(true),
                Next::Tune => e.set_tune(true),
            }
            if stop_too {
                e.stop_tx_handle().press();
            }
        }
        None
    });
    *seat.lock().unwrap() = Some(Arc::clone(&k.engine));
    let (sent, _) = k.stopped_by(|e| e.halt_tx());
    let sent = commands(&sent);
    assert_eq!(
        sent[..2.min(sent.len())],
        ["T 0", "\\stop_morse"],
        "{how:?}, {next:?}: premise: the stop"
    );
    assert!(seat.lock().unwrap().is_none(), "premise: pressed");
    k
}

/// ⭐ A PRESS MADE WHILE THE STOP IS STILL GOING OUT KEYS, once, behind it. The CW stop goes out
/// after the loop has looked at the PTT, so the press can come during the unkey or during the CW
/// stop behind it; a Tune pressed then keys in the very same pass.
#[test]
fn a_press_made_while_the_stop_goes_out_keys_behind_it() {
    for (at, how, next) in [
        ("T 0", How::Ptt, Next::Ptt),
        ("T 0", How::Ptt, Next::Tune),
        ("\\stop_morse", How::Ptt, Next::Ptt),
        ("\\stop_morse", How::Ptt, Next::Tune),
        ("\\stop_morse", How::Over, Next::Ptt),
        ("\\stop_morse", How::Over, Next::Tune),
        ("\\stop_morse", How::Tune, Next::Ptt),
        ("\\stop_morse", How::Tune, Next::Tune),
    ] {
        let what = format!("{next:?} as the radio hears {at}, {how:?}");
        let mut k = pressed_as_the_radio_hears(at, how, next, false);
        for _ in 0..5 {
            k.tick();
        }
        let sent = commands(&k.lines(0));
        assert!(k.rig.keyed, "{what}: the new press keys: {sent:?}");
        let keys = sent.iter().filter(|l| *l == "T 1").count();
        assert_eq!(
            keys, 2,
            "{what}: the stopped over's, and this one: {sent:?}"
        );
        let key = sent.iter().rposition(|l| l == "T 1");
        let stop = |l: &String| l == "T 0" || l == "\\stop_morse";
        assert!(
            sent.iter().rposition(stop) < key,
            "{what}: no stop behind it: {sent:?}"
        );
    }
}

/// …and with Stop TX pressed once more just before it: a Tune pressed after that second stop, all
/// while the first one's CW stop is going out, keys in the same pass and is not cut by either.
#[test]
fn a_tune_pressed_after_a_second_stop_in_the_same_pass_keys() {
    let seat: Arc<Mutex<Option<Arc<Mutex<Engine>>>>> = Arc::default();
    let hand = Arc::clone(&seat);
    let mut k = Keyed::new(3073, How::Ptt, move |l| {
        let engine = hand.lock().unwrap().take_if(|_| l == "\\stop_morse");
        if let Some(engine) = engine {
            let mut e = engine.lock().unwrap();
            e.halt_tx();
            e.set_tx_enabled(true);
            e.set_tune(true);
        }
        None
    });
    *seat.lock().unwrap() = Some(Arc::clone(&k.engine));
    let (mut sent, _) = k.stopped_by(|e| e.halt_tx());
    assert!(seat.lock().unwrap().is_none(), "premise: pressed");
    assert!(k.rig.keyed, "in the same pass: {sent:?}");
    let from = k.lines(0).len();
    for _ in 0..5 {
        k.tick();
    }
    sent.extend(k.lines(from));
    assert!(k.rig.keyed, "and it stays: {sent:?}");
    let count = |want: &str| sent.iter().filter(|l| *l == want).count();
    assert_eq!((count("T 1"), count("T 0")), (1, 1), "{sent:?}");
}

/// …and one made before the loop has looked at the stop at all, the old press still applied: the
/// radio stays keyed for it, and the CW stop still goes, once.
#[test]
fn a_press_made_before_the_loop_sees_the_stop_stays_keyed() {
    let mut k = Keyed::new(3073, How::Ptt, |_| None);
    let (mut sent, _) = k.stopped_by(|e| {
        e.halt_tx();
        e.set_tx_enabled(true);
        e.set_ptt(true);
    });
    let from = k.lines(0).len();
    for _ in 0..5 {
        k.tick();
    }
    sent.extend(k.lines(from));
    assert!(k.rig.keyed, "the new press is on the air: {sent:?}");
    let cw_stops = sent.iter().filter(|l| *l == "\\stop_morse").count();
    assert_eq!(cw_stops, 1, "{sent:?}");
}

/// ⛔ A STOP PRESSED JUST BEFORE THAT KEY STILL WINS: counted while the CW stop is going out, behind
/// a new press, it keeps the press off the air before the engine has acted on it, and after.
#[test]
fn a_stop_pressed_while_the_cw_stop_goes_out_keeps_the_next_key_off() {
    for how in [How::Ptt, How::Over, How::Tune] {
        for next in [Next::Ptt, Next::Tune] {
            let mut k = pressed_as_the_radio_hears("\\stop_morse", how, next, true);
            for _ in 0..3 {
                k.tick();
            }
            k.engine.lock().unwrap().halt_tx();
            for _ in 0..3 {
                k.tick();
            }
            let sent = commands(&k.lines(0));
            let keys = sent.iter().filter(|l| *l == "T 1").count();
            assert_eq!(keys, 1, "{how:?}, {next:?}: only the old over's: {sent:?}");
            assert!(!k.rig.keyed, "{how:?}, {next:?}");
            {
                let mut e = k.engine.lock().unwrap();
                e.set_tx_enabled(true);
                e.set_ptt(true);
            }
            k.tick();
            assert!(k.rig.keyed, "{how:?}, {next:?}: control: a new press keys");
        }
    }
}

/// ⭐ A YAESU'S SECOND PLAYBACK STOP FOLLOWS THE FIRST BY 250 ms WHEREVER THE FIRST GOES: behind an
/// unkey and a CW stop the radio is slow to answer, it counts from the first playback stop, not from
/// the press. New CW, a PTT or another radio in between still drops it, and so does a message queued
/// before the loop had taken the stop.
#[test]
fn the_second_playback_stop_counts_from_the_first_behind_the_unkey() {
    #[derive(Debug, PartialEq)]
    enum Then {
        Nothing,
        NewCw,
        CwAlreadyQueued,
        Ptt,
        AnotherRadio,
    }
    for then in [
        Then::Nothing,
        Then::NewCw,
        Then::CwAlreadyQueued,
        Then::Ptt,
        Then::AnotherRadio,
    ] {
        let heard = Arc::new(Mutex::new(Vec::<Instant>::new()));
        let at_radio = Arc::clone(&heard);
        let mut k = Keyed::new(1049, How::OwedAndWord, move |l| {
            if l == "W KY00; 0" {
                at_radio.lock().unwrap().push(Instant::now());
            }
            if l == "T 0" || l == "\\stop_morse" {
                std::thread::sleep(Duration::from_millis(120));
            }
            l.starts_with("W KY").then(|| "\0".to_string())
        });
        k.t += 5_000.0; // the first message has keyed out: a word could go on the stop's own tick
        let (sent, _) = k.stopped_by(|e| {
            if then == Then::CwAlreadyQueued {
                e.set_tx_enabled(false);
                e.set_tx_enabled(true);
                e.send_cw_armed("K1ABC").expect("premise: queued");
            } else {
                e.halt_tx();
            }
        });
        let stops: Vec<_> = sent
            .iter()
            .filter(|l| l.starts_with("T ") || l.contains("stop_morse") || l.contains("KY"))
            .collect();
        assert_eq!(
            stops,
            ["T 0", "\\stop_morse", "W KY00; 0", "W KY10; 0"],
            "{then:?}: the first stops"
        );
        let (other, other_log) = logging_rigctld(|_| None);
        {
            let mut e = k.engine.lock().unwrap();
            e.set_tx_enabled(true);
            match then {
                Then::Nothing | Then::CwAlreadyQueued => {}
                Then::NewCw => e.send_cw("AGN"),
                Then::Ptt => e.set_ptt(true),
                Then::AnotherRadio => k.rig = Rig::rigctld(&other),
            }
        }
        let began = Instant::now();
        while began.elapsed() < Duration::from_millis(500) {
            k.tick();
            std::thread::sleep(Duration::from_millis(10));
        }
        let heard = heard.lock().unwrap().clone();
        if then == Then::Nothing {
            assert_eq!(heard.len(), 2, "{:?}", k.lines(0));
            let apart = heard[1].duration_since(heard[0]);
            assert!(apart >= Duration::from_millis(250), "{apart:?}");
        } else {
            assert_eq!(heard.len(), 1, "{then:?}: {:?}", k.lines(0));
            let strays = lines_since(&other_log, 0);
            assert!(!strays.iter().any(|l| l.contains("KY")), "{strays:?}");
        }
    }
}

/// ⛔ THE SECOND PLAYBACK STOP NEVER GOES AHEAD OF AN UNKEY THE RADIO STILL OWES: due while the
/// radio refuses the unkey, or as Stop TX is pressed again, it waits until the unkey is taken, and
/// then goes.
#[test]
fn the_second_playback_stop_waits_for_an_unkey_the_radio_still_owes() {
    let takes = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let taken = Arc::clone(&takes);
    let mut k = Keyed::new(1049, How::OwedAndWord, move |l| match l {
        "T 0" if !taken.load(std::sync::atomic::Ordering::SeqCst) => Some("RPRT -1\n".into()),
        _ => l.starts_with("W KY").then(|| "\0".to_string()),
    });
    let playback_stops = |k: &Keyed| k.lines(0).iter().filter(|l| *l == "W KY00; 0").count();
    k.stopped_by(|e| e.halt_tx());
    assert_eq!(playback_stops(&k), 1, "premise: {:?}", k.lines(0));
    std::thread::sleep(Duration::from_millis(300));
    let from = k.lines(0).len();
    k.tick();
    let sent = k.lines(from);
    assert!(k.rig.keyed, "premise: the unkey is still owed");
    assert!(
        at(&sent, "T 0").is_some() && at(&sent, "W KY00; 0").is_none(),
        "only the unkey sent again: {sent:?}"
    );
    let (sent, _) = k.stopped_by(|e| e.halt_tx());
    assert_eq!(
        commands(&sent).first().map(String::as_str),
        Some("T 0"),
        "Stop TX again: the unkey first: {sent:?}"
    );
    takes.store(true, std::sync::atomic::Ordering::SeqCst);
    let before = playback_stops(&k);
    for _ in 0..3 {
        k.tick();
    }
    assert!(!k.rig.keyed, "premise: taken");
    assert_eq!(playback_stops(&k), before + 1, "{:?}", k.lines(0));
}

/// ⛔ A CW STOP STILL WAITING IS NOT LOST. Stop TX during an over and Tune before the loop looks leave
/// it waiting past a pass that ends early: it goes on the next pass, once.
#[test]
fn a_cw_stop_left_waiting_by_a_tune_goes_on_the_next_pass() {
    let mut k = Keyed::new(3073, How::Over, |_| None);
    let (sent, _) = k.stopped_by(|e| {
        e.halt_tx();
        e.set_tx_enabled(true);
        e.set_tune(true);
    });
    assert!(
        k.state.cat_cw_stop_due && at(&sent, "\\stop_morse").is_none(),
        "premise: it waits: {sent:?}"
    );
    let from = k.lines(0).len();
    k.tick();
    k.tick();
    let sent = k.lines(from);
    let cw_stops = sent.iter().filter(|l| *l == "\\stop_morse").count();
    assert_eq!(cw_stops, 1, "{sent:?}");
}

/// ⛔ …but not ahead of an unkey the radio still owes. The pass that began it ended early, at a tune
/// whose power read the radio left unanswered, so the next one has that unkey to send again: first.
#[test]
fn a_cw_stop_left_waiting_goes_behind_an_unkey_the_radio_still_owes() {
    let deaf = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let silent = Arc::clone(&deaf);
    let mut k = Keyed::new(3073, How::OwedAndWord, move |l| match l {
        "T 0" => Some("RPRT -1\n".into()),
        "l RFPOWER" => {
            silent.store(true, std::sync::atomic::Ordering::SeqCst);
            Some("RPRT -5\n".into())
        }
        "f" if silent.load(std::sync::atomic::Ordering::SeqCst) => Some("RPRT -5\n".into()),
        _ => None,
    });
    {
        let mut e = k.engine.lock().unwrap();
        let mut set = e.settings().clone();
        set.tune_power_pct = Some(10); // a tune reads the radio's power first
        e.apply_settings(set);
    }
    k.state.last_rig_poll = f64::MAX; // the loop's own reads stand down
    k.state.last_freq_poll = f64::MAX;
    deaf.store(false, std::sync::atomic::Ordering::SeqCst);
    let (sent, _) = k.stopped_by(|e| {
        e.halt_tx();
        e.set_tx_enabled(true);
        e.set_tune(true);
    });
    assert!(
        k.state.cat_cw_stop_due && k.rig.keyed && at(&sent, "\\stop_morse").is_none(),
        "premise: it waits: {sent:?}"
    );
    let from = k.lines(0).len();
    k.tick();
    k.tick();
    let sent = k.lines(from);
    let (unkey, cw_stop) = (at(&sent, "T 0"), at(&sent, "\\stop_morse"));
    assert!(
        cw_stop.is_some() && unkey.is_some_and(|u| Some(u) < cw_stop),
        "{sent:?}"
    );
}

/// …and a word queued meanwhile is not cut by it: it waits for the tick after.
#[test]
fn a_word_waits_for_a_cw_stop_that_waits_for_an_owed_unkey() {
    let mut k = Keyed::new(3073, How::OwedAndWord, |l| {
        (l == "T 0").then(|| "RPRT -1\n".to_string())
    });
    k.t += 5_000.0; // the first message has keyed out
    k.state.cat_cw_stop_due = true; // as a tick that ended early leaves it
    let from = k.lines(0).len();
    k.tick();
    k.tick();
    let sent = k.lines(from);
    let (unkey, cw_stop) = (at(&sent, "T 0"), at(&sent, "\\stop_morse"));
    let word = sent.iter().position(|l| l.starts_with("b "));
    assert!(
        unkey.is_some() && unkey < cw_stop && cw_stop < word,
        "the unkey, the stop, the word: {sent:?}"
    );
}

/// …and with the radio changed before that pass, the radio being left gets it, and nothing waits for
/// the next one.
#[test]
fn a_waiting_cw_stop_goes_to_the_radio_being_left() {
    let (yaesu_addr, yaesu_port, yaesu_log) = mock_polled_rigctld();
    let (icom_addr, icom_port, _icom_log) = mock_polled_rigctld();
    let (engine, pool, mut rig, mut state, icom) =
        w0_scene((&yaesu_addr, yaesu_port), (&icom_addr, icom_port), false);
    let before = yaesu_log.lock().unwrap().len();
    state.cat_cw_stop_due = true;
    engine.lock().unwrap().set_active_radio(icom);
    let mut last_active = 0u32;
    let pending = std::sync::atomic::AtomicBool::new(false);
    handoff_if_switched(
        &engine,
        &pool,
        &mut rig,
        &mut MockBackend::new(),
        &mut state,
        &mut last_active,
        &pending,
    );
    assert_eq!(last_active, icom, "premise: the radio changed");
    let left = yaesu_log.lock().unwrap()[before..].to_vec();
    assert!(at(&left, "\\stop_morse").is_some(), "{left:?}");
    assert!(!state.cat_cw_stop_due, "nothing waits for the next radio");
}

/// ⛔ A press dropped by TX Off, or a Tune stopped, with TX On before the loop looks: the unkey goes
/// first, the CW stop behind it, once, and the old press keys nothing. A Tune pressed in the same
/// moment keys behind both.
#[test]
fn tx_on_in_the_same_pass_leaves_the_unkey_ahead_of_the_cw_stop() {
    for (how, tune) in [(How::Ptt, false), (How::Ptt, true), (How::Tune, true)] {
        let what = format!("{how:?}, a Tune after it {tune}");
        let mut k = Keyed::new(3073, how, |_| None);
        let (mut sent, _) = k.stopped_by(|e| {
            if how == How::Tune {
                e.halt_tx();
            }
            e.set_tx_enabled(false);
            e.set_tx_enabled(true);
            e.set_tune(tune);
        });
        let from = k.lines(0).len();
        for _ in 0..3 {
            k.tick();
        }
        sent.extend(k.lines(from));
        let sent = commands(&sent);
        let (unkey, cw_stop) = (at(&sent, "T 0"), at(&sent, "\\stop_morse"));
        assert!(unkey == Some(0) && cw_stop.is_some(), "{what}: {sent:?}");
        let count = |line: &str| sent.iter().filter(|l| *l == line).count();
        assert_eq!(count("\\stop_morse"), 1, "{what}: {sent:?}");
        assert_eq!(count("T 1"), usize::from(tune), "{what}: {sent:?}");
        assert!(!tune || cw_stop < at(&sent, "T 1"), "{what}: {sent:?}");
    }
}

/// ⛔ THE WARNING THAT THE RADIO HAS NOT CONFIRMED THE UNKEY STANDS until it has. TX On with PTT still
/// held does not put "not keyed, press again" over it: the radio may be on the air. That line comes
/// once the unkey is taken.
#[test]
fn tx_on_does_not_hide_an_unkey_the_radio_still_owes() {
    let takes = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let taken = Arc::clone(&takes);
    let mut k = Keyed::new(3073, How::Ptt, move |l| {
        (l == "T 0" && !taken.load(std::sync::atomic::Ordering::SeqCst))
            .then(|| "RPRT -1\n".to_string())
    });
    let said = |k: &Keyed| k.engine.lock().unwrap().snapshot().radio.audio_error;
    k.stopped_by(|e| e.set_tx_enabled(false));
    for _ in 0..120 {
        k.tick();
    }
    assert_eq!(
        said(&k).as_deref(),
        Some(PTT_UNKEY_UNCONFIRMED.1),
        "premise"
    );
    k.engine.lock().unwrap().set_tx_enabled(true);
    for _ in 0..5 {
        k.tick();
        assert_eq!(said(&k).as_deref(), Some(PTT_UNKEY_UNCONFIRMED.1));
    }
    takes.store(true, std::sync::atomic::Ordering::SeqCst);
    for _ in 0..3 {
        k.tick();
    }
    assert!(!k.rig.keyed, "premise: taken");
    assert_eq!(said(&k).as_deref(), Some(PTT_STOPPED.1), "and now this");
    k.engine.lock().unwrap().set_ptt(false);
    k.tick();
    assert_eq!(said(&k), None, "let go");
    let keyed = k.lines(0).iter().filter(|l| *l == "T 1").count();
    assert_eq!(keyed, 1, "only the first press: {:?}", k.lines(0));
}
