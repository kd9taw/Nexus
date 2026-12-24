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
