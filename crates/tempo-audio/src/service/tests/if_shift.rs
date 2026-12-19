//! THE IF SHIFT THROUGH THE RADIO LOOP — what reaches a Hamlib radio when the Phone screen asks
//! for a shift. Offered only by a radio whose own capability list declares the `IF` level (read
//! and set), with that list's range and step; written as `L IF <hz>` at receive time; never in a
//! DATA mode; and dropped, never sent late, when the radio, section or mode it was asked in
//! changes (the filter width's rule).

use super::*;

/// The capability dump of a rig that declares a shift: the FT-710's real one.
const DECLARES: &str = include_str!("../../../tests/fixtures/rigctld/caps_ft710.log");
/// …and of one that does not: the TS-570D's.
const DECLARES_NONE: &str = include_str!("../../../tests/fixtures/rigctld/caps_ts570d.log");

/// An engine in Phone on 20 m (USB).
fn phone_engine() -> Arc<Mutex<Engine>> {
    let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
    {
        let mut e = engine.lock().unwrap();
        e.set_operating_mode("phone", false);
    }
    engine
}

/// The radio: keeps the dial, the mode and the shift it is given, as a radio does. Its shift moves
/// in 20 Hz steps and stays inside ±1200, as the FT-710's does. `refuse` names the line prefixes
/// (`|` between them) it answers `RPRT -5` to (Hamlib's "the rig did not answer"), keeping what
/// it had.
struct Radio {
    log: Arc<Mutex<Vec<String>>>,
    addr: String,
    /// What its PTT read (`t`) answers: the operator's mic down.
    ptt: Arc<std::sync::atomic::AtomicBool>,
    /// Its shift, in Hz: a test turns the radio's own knob through it.
    shift: Arc<std::sync::atomic::AtomicI32>,
    /// While set, it answers a shift read with a line that holds no number.
    garble: Arc<std::sync::atomic::AtomicBool>,
}

impl Radio {
    /// The operator keys or unkeys at the radio's own mic, and the loop knows it.
    fn key(&self, state: &mut RadioLoop, on: bool) {
        self.ptt.store(on, std::sync::atomic::Ordering::SeqCst);
        state.rig_keyed = on;
    }
    /// Every line about the shift since `from`, reads included, for a failure's message.
    fn shift_lines(&self, from: usize) -> Vec<String> {
        self.log.lock().unwrap()[from..]
            .iter()
            .filter(|l| l.contains(" IF") || *l == "m" || l.starts_with("M "))
            .cloned()
            .collect()
    }
}

fn radio(caps: &'static str, mode: &'static str, refuse: Option<&'static str>) -> Radio {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
    let log = Arc::new(Mutex::new(Vec::<String>::new()));
    let log2 = Arc::clone(&log);
    let ptt = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let ptt2 = Arc::clone(&ptt);
    let shift = Arc::new(std::sync::atomic::AtomicI32::new(0));
    let shift2 = Arc::clone(&shift);
    let garble = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let garble2 = Arc::clone(&garble);
    std::thread::spawn(move || {
        use std::sync::atomic::Ordering::SeqCst;
        let (mut dial, mut mode) = ("14250000".to_string(), mode.to_string());
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { break };
            let Ok(r) = stream.try_clone() else { continue };
            let mut reader = BufReader::new(r);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let l = line.trim().to_string();
                log2.lock().unwrap().push(l.clone());
                let mut p = l.split_whitespace();
                let reply = match (p.next(), p.next(), p.next()) {
                    _ if refuse.is_some_and(|r| r.split('|').any(|r| l.starts_with(r))) => {
                        "RPRT -5\n".to_string()
                    }
                    (Some("\\dump_caps"), _, _) => caps.to_string(),
                    (Some("f"), _, _) => format!("{dial}\n"),
                    (Some("t"), _, _) => {
                        format!(
                            "{}\n",
                            u8::from(ptt2.load(std::sync::atomic::Ordering::SeqCst))
                        )
                    }
                    (Some("m"), _, _) => format!("{mode}\n2400\n"),
                    (Some("l"), Some("IF"), _) if garble2.load(SeqCst) => "IF?\n".to_string(),
                    (Some("l"), Some("IF"), _) => format!("{}\n", shift2.load(SeqCst)),
                    (Some("L"), Some("IF"), Some(hz)) => {
                        let hz: i32 = hz.parse().unwrap();
                        shift2.store(
                            ((hz as f64 / 20.0).round() as i32 * 20).clamp(-1200, 1200),
                            SeqCst,
                        );
                        "RPRT 0\n".to_string()
                    }
                    (Some("F"), Some(hz), _) => {
                        dial = hz.to_string();
                        "RPRT 0\n".to_string()
                    }
                    (Some("M"), Some(md), _) => {
                        mode = md.to_string();
                        "RPRT 0\n".to_string()
                    }
                    _ => "RPRT 0\n".to_string(),
                };
                if stream.write_all(reply.as_bytes()).is_err() {
                    break;
                }
            }
        }
    });
    Radio {
        log,
        addr,
        ptt,
        shift,
        garble,
    }
}

/// `n` loop steps 800 ms apart, each past `RIG_POLL_MS`, so each runs the receive-time poll.
fn steps(engine: &Arc<Mutex<Engine>>, state: &mut RadioLoop, rig: &mut Rig, n: usize, t: &mut f64) {
    let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
    let (mut backend, mut station) = (MockBackend::new(), StationSinks::new());
    state.rx_ranges_probed = true;
    state.tuner_probed = true;
    for _ in 0..n {
        *t += 800.0;
        state
            .step(
                engine,
                &mut backend,
                rig,
                &sinks,
                *t,
                &mut ra,
                &mut rr,
                &mut station,
            )
            .unwrap();
    }
}

/// Steps until `done` holds, at most `max`; whether it came to hold.
fn steps_until(
    engine: &Arc<Mutex<Engine>>,
    state: &mut RadioLoop,
    rig: &mut Rig,
    max: usize,
    t: &mut f64,
    done: impl Fn(&Engine) -> bool,
) -> bool {
    for _ in 0..max {
        steps(engine, state, rig, 1, t);
        if done(&engine.lock().unwrap()) {
            return true;
        }
    }
    false
}

/// The shift writes on the wire since `from`.
fn shift_writes(radio: &Radio, from: usize) -> Vec<String> {
    radio.log.lock().unwrap()[from..]
        .iter()
        .filter(|l| l.starts_with("L IF"))
        .cloned()
        .collect()
}

fn shown(engine: &Arc<Mutex<Engine>>) -> (Option<i32>, Option<tempo_app::dto::IfShiftRange>) {
    let r = engine.lock().unwrap().snapshot().radio;
    (r.if_shift_hz, r.if_shift_range)
}

/// A loop connected to `radio`, run until it has read the radio's capability list.
fn connected(radio: &Radio, engine: &Arc<Mutex<Engine>>) -> (RadioLoop, Rig, f64) {
    let mut rig = Rig::rigctld(&radio.addr);
    let mut state = loop_state();
    let mut t = 0.0;
    steps(engine, &mut state, &mut rig, 2, &mut t);
    steps_until(engine, &mut state, &mut rig, 12, &mut t, |_| false);
    assert!(
        radio.log.lock().unwrap().iter().any(|l| l == "\\dump_caps"),
        "premise: the loop asked the radio for its capability list"
    );
    (state, rig, t)
}

const FT710: tempo_app::dto::IfShiftRange = tempo_app::dto::IfShiftRange {
    min_hz: -1200,
    max_hz: 1200,
    step_hz: 20,
};

/// ⭐ A RADIO THAT DECLARES A SHIFT: its range and step reach the screen, a shift asked for goes
/// out ONCE as `L IF`, the last one asked wins, and the screen then shows what the radio reports —
/// here 120 for a typed 125, because the radio moves in 20 Hz steps.
#[test]
fn a_shift_reaches_a_radio_that_declares_one_and_the_screen_shows_its_answer() {
    let radio = radio(DECLARES, "USB", None);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    assert_eq!(
        shown(&engine),
        (Some(0), Some(FT710)),
        "the radio's own shift and range"
    );

    let from = radio.log.lock().unwrap().len();
    {
        let mut e = engine.lock().unwrap();
        assert!(e.request_if_shift(-300));
        assert!(e.request_if_shift(125)); // the next press: the slot keeps the last
    }
    assert_eq!(shown(&engine).0, Some(125), "shown at once, as asked");
    assert!(
        steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
            e.snapshot().radio.if_shift_hz == Some(120)
        }),
        "shown {:?}, on the wire {:?}",
        shown(&engine),
        radio.shift_lines(from)
    );
    assert_eq!(shift_writes(&radio, from), vec!["L IF 125".to_string()]);
}

/// The range the radio declared holds: a shift past it is sent as the radio's own limit.
#[test]
fn a_shift_past_the_radios_range_is_held_to_it() {
    let radio = radio(DECLARES, "USB", None);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    let from = radio.log.lock().unwrap().len();
    engine.lock().unwrap().request_if_shift(5000);
    steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
        !e.if_shift_request_pending()
    });
    engine.lock().unwrap().request_if_shift(-5000);
    steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
        !e.if_shift_request_pending()
    });
    assert_eq!(
        shift_writes(&radio, from),
        vec!["L IF 1200".to_string(), "L IF -1200".to_string()]
    );
}

/// ⛔ A RADIO THAT DECLARES NO SHIFT: no range on the screen (so no control), a request is refused
/// at the station, and nothing about a shift is ever sent — not a write, and not a read.
#[test]
fn a_radio_that_declares_no_shift_is_offered_none_and_sent_nothing() {
    let radio = radio(DECLARES_NONE, "USB", None);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    assert_eq!(shown(&engine), (None, None));
    assert!(!engine.lock().unwrap().request_if_shift(-300));
    steps(&engine, &mut state, &mut rig, 8, &mut t);
    let asked: Vec<String> = radio
        .log
        .lock()
        .unwrap()
        .iter()
        .filter(|l| l.contains(" IF"))
        .cloned()
        .collect();
    assert_eq!(asked, Vec::<String>::new());
}

/// ⛔ A SHIFT ASKED FOR IN ONE MODE IS NEVER WRITTEN IN THE NEXT, AND NEVER SENT LATE: Phone to
/// FT8 (the filter FT8 decodes through), Phone to CW, and a band change that changes the sideband,
/// each within one poll of the ask, with the operator's mic down at the time as well. Back where it
/// was asked, it still does not go out.
#[test]
fn a_shift_asked_for_before_a_mode_change_is_dropped() {
    type Act = fn(&mut Engine);
    let phone: Act = |e| e.set_operating_mode("phone", true);
    let cw: Act = |e| e.set_operating_mode("cw", true);
    let ft8: Act = |e| e.set_operating_mode("digital", true);
    let on_40: Act = |e| e.set_frequency(7.2, "40m", "LSB");
    let on_20: Act = |e| e.set_frequency(14.25, "20m", "USB");
    let mut wrong = Vec::new();
    for (name, from, to, lands_in) in [
        ("Phone to FT8", phone, ft8, "PKTUSB"),
        ("Phone to CW", phone, cw, "CW"),
        ("20 m to 40 m Phone", on_20, on_40, "LSB"),
    ] {
        for keyed in [false, true] {
            let radio = radio(DECLARES, "USB", None);
            let engine = phone_engine();
            from(&mut engine.lock().unwrap());
            let (mut state, mut rig, mut t) = connected(&radio, &engine);
            let before = radio.log.lock().unwrap().len();
            radio.key(&mut state, keyed);
            engine.lock().unwrap().request_if_shift(-400);
            if keyed {
                steps(&engine, &mut state, &mut rig, 1, &mut t);
            }
            to(&mut engine.lock().unwrap());
            radio.key(&mut state, false);
            steps(&engine, &mut state, &mut rig, 4, &mut t);
            assert!(
                radio.log.lock().unwrap()[before..]
                    .iter()
                    .any(|l| l.starts_with(&format!("M {lands_in} "))),
                "premise, {name}: the radio was put in {lands_in}"
            );
            from(&mut engine.lock().unwrap());
            steps(&engine, &mut state, &mut rig, 6, &mut t);
            let sent = shift_writes(&radio, before);
            let waiting = engine.lock().unwrap().if_shift_request_pending();
            if !sent.is_empty() || waiting {
                wrong.push(format!(
                    "{name}, keyed {keyed}: {sent:?}, waiting {waiting}"
                ));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// ⛔ NEVER IN A DATA MODE: asked for on FT8's section, or asked for on Phone while the radio is
/// still in PKTUSB because it has not answered the change to USB. CONTROL: once the radio takes
/// USB, a shift asked for then goes out.
#[test]
fn no_shift_is_written_in_a_data_mode() {
    // Asked for on FT8's own screen.
    let radio_ft8 = radio(DECLARES, "PKTUSB", None);
    let engine = phone_engine();
    engine.lock().unwrap().set_operating_mode("digital", true);
    let (mut state, mut rig, mut t) = connected(&radio_ft8, &engine);
    let from = radio_ft8.log.lock().unwrap().len();
    engine.lock().unwrap().request_if_shift(-400);
    steps(&engine, &mut state, &mut rig, 8, &mut t);
    assert_eq!(
        shift_writes(&radio_ft8, from),
        Vec::<String>::new(),
        "on FT8"
    );

    // On Phone, with the radio stuck in PKTUSB: `M USB` is never answered.
    let stuck = radio(DECLARES, "PKTUSB", Some("M USB"));
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&stuck, &engine);
    let from = stuck.log.lock().unwrap().len();
    engine.lock().unwrap().request_if_shift(-400);
    steps(&engine, &mut state, &mut rig, 8, &mut t);
    assert!(
        stuck.log.lock().unwrap()[from..].iter().any(|l| l == "m"),
        "premise: a mode read ran, the one a shift is written behind"
    );
    assert_eq!(
        shift_writes(&stuck, from),
        Vec::<String>::new(),
        "radio in PKTUSB"
    );

    // CONTROL: the same loop on a radio that takes USB.
    let fine = radio(DECLARES, "PKTUSB", None);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&fine, &engine);
    let from = fine.log.lock().unwrap().len();
    engine.lock().unwrap().request_if_shift(-400);
    steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
        !e.if_shift_request_pending()
    });
    assert_eq!(shift_writes(&fine, from), vec!["L IF -400".to_string()]);
}

/// ⛔ NOTHING WHILE KEYED. A shift asked for while the operator's mic is down waits for the first
/// receive-time poll, and then goes out once.
#[test]
fn no_shift_is_written_while_keyed() {
    let radio = radio(DECLARES, "USB", None);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    let from = radio.log.lock().unwrap().len();
    radio.key(&mut state, true);
    engine.lock().unwrap().request_if_shift(200);
    steps(&engine, &mut state, &mut rig, 6, &mut t);
    assert_eq!(shift_writes(&radio, from), Vec::<String>::new(), "keyed");
    assert!(
        engine.lock().unwrap().if_shift_request_pending(),
        "it waits"
    );
    radio.key(&mut state, false);
    steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
        !e.if_shift_request_pending()
    });
    assert_eq!(shift_writes(&radio, from), vec!["L IF 200".to_string()]);
}

/// ⛔ A SHIFT THE RADIO DID NOT TAKE IS NOT LEFT ON THE SCREEN. The number asked for is shown at
/// once, and only the radio's answer may stand in its place: when the write is refused, the
/// screen goes back to the radio's last reading at once — and, on a radio that declares a shift
/// but never answers its read (so no reading will ever correct it), to unknown, never to the
/// number it refused.
#[test]
fn a_refused_shift_does_not_stay_on_the_screen() {
    // Reads answered, the write refused: back to the radio's own 0 as the write fails.
    let radio_reads = radio(DECLARES, "USB", Some("L IF"));
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio_reads, &engine);
    assert_eq!(shown(&engine).0, Some(0), "premise: the radio's reading");
    let from = radio_reads.log.lock().unwrap().len();
    engine.lock().unwrap().request_if_shift(300);
    assert!(steps_until(
        &engine,
        &mut state,
        &mut rig,
        12,
        &mut t,
        |e| { !e.if_shift_request_pending() }
    ));
    assert_eq!(
        shift_writes(&radio_reads, from),
        vec!["L IF 300".to_string()],
        "premise: the write went out"
    );
    assert_eq!(
        shown(&engine).0,
        Some(0),
        "the tick that took the refusal; on the wire {:?}",
        radio_reads.shift_lines(from)
    );

    // Neither the read nor the write answered (a radio that declares the level but has none).
    let silent = radio(DECLARES, "USB", Some("l IF|L IF"));
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&silent, &engine);
    assert_eq!(
        shown(&engine),
        (None, Some(FT710)),
        "premise: declared, never read"
    );
    let from = silent.log.lock().unwrap().len();
    engine.lock().unwrap().request_if_shift(300);
    assert!(steps_until(
        &engine,
        &mut state,
        &mut rig,
        12,
        &mut t,
        |e| { !e.if_shift_request_pending() }
    ));
    steps(&engine, &mut state, &mut rig, 6, &mut t);
    assert_eq!(
        shift_writes(&silent, from),
        vec!["L IF 300".to_string()],
        "premise: the write went out"
    );
    assert_eq!(
        shown(&engine).0,
        None,
        "on the wire {:?}",
        silent.shift_lines(from)
    );
}

/// The shift reads since `from`.
fn shift_reads(radio: &Radio, from: usize) -> usize {
    radio.log.lock().unwrap()[from..]
        .iter()
        .filter(|l| *l == "l IF")
        .count()
}

/// ⭐ A SHIFT BELOW CENTRE IS A READING, NOT A MISS. A radio that sits at −300 Hz shows −300, the
/// loop keeps asking long past three reads, and when the operator turns the radio's own knob to
/// −500 the screen follows it.
#[test]
fn a_negative_shift_is_read_back_and_never_counted_as_a_miss() {
    use std::sync::atomic::Ordering::SeqCst;
    let radio = radio(DECLARES, "USB", None);
    radio.shift.store(-300, SeqCst);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    let from = radio.log.lock().unwrap().len();
    assert!(
        steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
            e.snapshot().radio.if_shift_hz == Some(-300)
        }),
        "shown {:?}, on the wire {:?}",
        shown(&engine),
        radio.shift_lines(0)
    );
    // Well past three reads of a negative shift.
    let mut guard = 0;
    while shift_reads(&radio, from) < 5 && guard < 60 {
        steps(&engine, &mut state, &mut rig, 1, &mut t);
        guard += 1;
    }
    assert!(
        shift_reads(&radio, from) >= 5,
        "premise: the loop read the shift again; on the wire {:?}",
        radio.shift_lines(from)
    );
    assert_ne!(
        state.level_supported[LVL_IF_SHIFT],
        Some(false),
        "a negative reading counted as a miss"
    );
    radio.shift.store(-500, SeqCst);
    assert!(
        steps_until(&engine, &mut state, &mut rig, 30, &mut t, |e| {
            e.snapshot().radio.if_shift_hz == Some(-500)
        }),
        "the knob turned to -500, shown {:?}, on the wire {:?}",
        shown(&engine),
        radio.shift_lines(from)
    );
}

/// ⛔ CONTROL: a reply that holds no number is still a MISS, and three of them stop the loop asking
/// on that link, as for every other level.
#[test]
fn a_garbled_shift_reply_still_counts_as_a_miss() {
    use std::sync::atomic::Ordering::SeqCst;
    let radio = radio(DECLARES, "USB", None);
    radio.garble.store(true, SeqCst);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    let mut guard = 0;
    while state.level_supported[LVL_IF_SHIFT] != Some(false) && guard < 60 {
        steps(&engine, &mut state, &mut rig, 1, &mut t);
        guard += 1;
    }
    assert_eq!(
        state.level_supported[LVL_IF_SHIFT],
        Some(false),
        "on the wire {:?}",
        radio.shift_lines(0)
    );
    assert!(shift_reads(&radio, 0) >= 3, "premise: it was asked");
    assert_eq!(shown(&engine).0, None, "nothing read, nothing shown");
    let from = radio.log.lock().unwrap().len();
    steps(&engine, &mut state, &mut rig, 20, &mut t);
    assert_eq!(shift_reads(&radio, from), 0, "no longer asked");
}
