//! THE CONTOUR THROUGH THE RADIO LOOP (#696) — what reaches a Hamlib radio when the Phone screen
//! asks for one. Offered only by a radio whose own capability list declares `CONTOUR` among its
//! extra levels, with the frequency and level each offered only where that list gives them a
//! range; read back from the radio; written as `L CONTOUR <0|1>`, `L CONTOUR_FREQ <hz>` and
//! `L CONTOUR_LEVEL <db>` (rigctld takes an extra level by its name), held to the declared range,
//! and never while the station is keyed.

use super::*;

/// The capability dump of a rig that declares a contour: the FT-710's real one (Hamlib 4.7.1),
/// whose contour block is the FTDX10's (`rigctl -m 1042 -u`, Hamlib 4.6.5).
const DECLARES: &str = include_str!("../../../tests/fixtures/rigctld/caps_ft710.log");
/// …and of one that does not: the TS-570D's.
const DECLARES_NONE: &str = include_str!("../../../tests/fixtures/rigctld/caps_ts570d.log");
/// A rig that declares the on/off and nothing else: no number may be sent to it.
const SWITCH_ONLY: &str = "Caps dump for model: 1\nModel name:\tTest\nCan get VFO:\tN\n\
                           Extra levels:\n\tCONTOUR\n\t\tType: CHECKBUTTON\n\t\tLabel: Contour\n\
                           Get parameters: \n";

/// An engine in Phone on 20 m (USB).
fn phone_engine() -> Arc<Mutex<Engine>> {
    let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
    engine.lock().unwrap().set_operating_mode("phone", false);
    engine
}

/// The radio: keeps the contour it is given, as a radio does — off, 1000 Hz and 0 dB to start.
/// `refuse` names the line prefixes (`|` between them) it answers `RPRT -5` to, keeping what it
/// had.
struct Radio {
    log: Arc<Mutex<Vec<String>>>,
    addr: String,
    /// What its PTT read (`t`) answers: the operator's mic down.
    ptt: Arc<std::sync::atomic::AtomicBool>,
}

impl Radio {
    /// The operator keys or unkeys at the radio's own mic, and the loop knows it.
    fn key(&self, state: &mut RadioLoop, on: bool) {
        self.ptt.store(on, std::sync::atomic::Ordering::SeqCst);
        state.rig_keyed = on;
    }
    /// Every contour line since `from`, reads included.
    fn contour_lines(&self, from: usize) -> Vec<String> {
        self.log.lock().unwrap()[from..]
            .iter()
            .filter(|l| l.contains("CONTOUR"))
            .cloned()
            .collect()
    }
    /// The contour WRITES since `from`.
    fn contour_writes(&self, from: usize) -> Vec<String> {
        self.contour_lines(from)
            .into_iter()
            .filter(|l| l.starts_with("L "))
            .collect()
    }
}

fn radio(caps: &'static str, refuse: Option<&'static str>) -> Radio {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
    let log = Arc::new(Mutex::new(Vec::<String>::new()));
    let log2 = Arc::clone(&log);
    let ptt = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let ptt2 = Arc::clone(&ptt);
    std::thread::spawn(move || {
        let (mut on, mut freq, mut level) = (0i32, 1000i32, 0i32);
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
                    (Some("f"), _, _) => "14250000\n".to_string(),
                    (Some("t"), _, _) => format!(
                        "{}\n",
                        u8::from(ptt2.load(std::sync::atomic::Ordering::SeqCst))
                    ),
                    (Some("m"), _, _) => "USB\n2400\n".to_string(),
                    (Some("l"), Some("CONTOUR"), _) => format!("{on}\n"),
                    // rigctld prints a NUMERIC extra level as a float.
                    (Some("l"), Some("CONTOUR_FREQ"), _) => format!("{freq}.000000\n"),
                    (Some("l"), Some("CONTOUR_LEVEL"), _) => format!("{level}.000000\n"),
                    (Some("L"), Some("CONTOUR"), Some(v)) => {
                        on = v.parse().unwrap();
                        "RPRT 0\n".to_string()
                    }
                    (Some("L"), Some("CONTOUR_FREQ"), Some(v)) => {
                        freq = v.parse().unwrap();
                        "RPRT 0\n".to_string()
                    }
                    (Some("L"), Some("CONTOUR_LEVEL"), Some(v)) => {
                        level = v.parse().unwrap();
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
    Radio { log, addr, ptt }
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

fn shown(engine: &Arc<Mutex<Engine>>) -> Option<tempo_app::dto::ContourStatus> {
    engine.lock().unwrap().snapshot().radio.contour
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

const FREQ: tempo_app::dto::ContourRange = tempo_app::dto::ContourRange {
    min: 10,
    max: 3200,
    step: 1,
};
const LEVEL: tempo_app::dto::ContourRange = tempo_app::dto::ContourRange {
    min: -40,
    max: 20,
    step: 1,
};

/// ⭐ A RADIO THAT DECLARES A CONTOUR: its ranges and its own reading reach the screen, and each
/// part asked for goes out ONCE by its extra level's name — a cut below zero dB included — after
/// which the screen shows what the radio reports.
#[test]
fn a_contour_reaches_a_radio_that_declares_one_and_is_read_back() {
    let radio = radio(DECLARES, None);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    assert!(
        steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
            e.snapshot()
                .radio
                .contour
                .is_some_and(|c| c.level_db.is_some())
        }),
        "on the wire {:?}",
        radio.contour_lines(0)
    );
    assert_eq!(
        shown(&engine),
        Some(tempo_app::dto::ContourStatus {
            on: Some(false),
            freq_hz: Some(1000),
            level_db: Some(0),
            freq_range: Some(FREQ),
            level_range: Some(LEVEL),
        }),
        "the radio's own contour and ranges"
    );

    let from = radio.log.lock().unwrap().len();
    {
        let mut e = engine.lock().unwrap();
        assert!(e.request_contour_on(true));
        assert!(e.request_contour_freq(500));
        assert!(e.request_contour_freq(800)); // the next press: the slot keeps the last
        assert!(e.request_contour_level(-15));
    }
    let asked = shown(&engine).unwrap();
    assert_eq!(
        (asked.on, asked.freq_hz, asked.level_db),
        (Some(true), Some(800), Some(-15)),
        "shown at once, as asked"
    );
    assert!(steps_until(
        &engine,
        &mut state,
        &mut rig,
        12,
        &mut t,
        |e| { !e.contour_request_pending() }
    ));
    // A few more polls, so the radio's own answer is what is shown.
    steps(&engine, &mut state, &mut rig, 6, &mut t);
    assert_eq!(
        radio.contour_writes(from),
        vec![
            "L CONTOUR 1".to_string(),
            "L CONTOUR_FREQ 800".to_string(),
            "L CONTOUR_LEVEL -15".to_string(),
        ]
    );
    let now = shown(&engine).unwrap();
    assert_eq!(
        (now.on, now.freq_hz, now.level_db),
        (Some(true), Some(800), Some(-15)),
        "read back; on the wire {:?}",
        radio.contour_lines(from)
    );
}

/// The ranges the radio declared hold: a number past one is sent as the radio's own limit.
#[test]
fn a_contour_number_past_the_radios_range_is_held_to_it() {
    let radio = radio(DECLARES, None);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    let from = radio.log.lock().unwrap().len();
    {
        let mut e = engine.lock().unwrap();
        e.request_contour_freq(9000);
        e.request_contour_level(-99);
    }
    steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
        !e.contour_request_pending()
    });
    {
        let mut e = engine.lock().unwrap();
        e.request_contour_freq(0);
        e.request_contour_level(99);
    }
    steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
        !e.contour_request_pending()
    });
    assert_eq!(
        radio.contour_writes(from),
        vec![
            "L CONTOUR_FREQ 3200".to_string(),
            "L CONTOUR_LEVEL -40".to_string(),
            "L CONTOUR_FREQ 10".to_string(),
            "L CONTOUR_LEVEL 20".to_string(),
        ]
    );
}

/// ⛔ A RADIO THAT DECLARES NO CONTOUR: nothing on the screen (so no control), every request is
/// refused at the station, and nothing about a contour is ever sent — not a write, not a read.
#[test]
fn a_radio_that_declares_no_contour_is_offered_none_and_sent_nothing() {
    let radio = radio(DECLARES_NONE, None);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    assert_eq!(shown(&engine), None);
    {
        let mut e = engine.lock().unwrap();
        assert!(!e.request_contour_on(true));
        assert!(!e.request_contour_freq(800));
        assert!(!e.request_contour_level(-10));
    }
    steps(&engine, &mut state, &mut rig, 8, &mut t);
    assert_eq!(radio.contour_lines(0), Vec::<String>::new());
}

/// ⛔ A PART WITH NO DECLARED RANGE IS NEVER WRITTEN, NOR READ. A radio that declares only the
/// on/off gets the switch; its frequency and level are refused at the station and never asked.
#[test]
fn a_contour_part_with_no_declared_range_is_never_sent() {
    let radio = radio(SWITCH_ONLY, None);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    let c = shown(&engine).expect("the switch is declared");
    assert_eq!((c.freq_range, c.level_range), (None, None));
    let from = radio.log.lock().unwrap().len();
    {
        let mut e = engine.lock().unwrap();
        assert!(!e.request_contour_freq(800));
        assert!(!e.request_contour_level(-10));
        assert!(e.request_contour_on(true));
    }
    steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
        !e.contour_request_pending()
    });
    steps(&engine, &mut state, &mut rig, 4, &mut t);
    assert_eq!(radio.contour_writes(from), vec!["L CONTOUR 1".to_string()]);
    assert!(
        radio
            .contour_lines(0)
            .iter()
            .all(|l| !l.contains("CONTOUR_")),
        "{:?}",
        radio.contour_lines(0)
    );
}

/// ⛔ NOTHING WHILE KEYED. A contour asked for while the operator's mic is down waits for receive,
/// and then goes out once.
#[test]
fn no_contour_is_written_while_keyed() {
    let radio = radio(DECLARES, None);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    let from = radio.log.lock().unwrap().len();
    radio.key(&mut state, true);
    engine.lock().unwrap().request_contour_level(-20);
    steps(&engine, &mut state, &mut rig, 6, &mut t);
    assert_eq!(radio.contour_writes(from), Vec::<String>::new(), "keyed");
    assert!(engine.lock().unwrap().contour_request_pending(), "it waits");
    radio.key(&mut state, false);
    steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
        !e.contour_request_pending()
    });
    assert_eq!(
        radio.contour_writes(from),
        vec!["L CONTOUR_LEVEL -20".to_string()]
    );
}

/// ⛔ A CONTOUR THE RADIO DID NOT TAKE DOES NOT STAY ON THE SCREEN: once the write is refused the
/// radio's own last reading shows again.
#[test]
fn a_refused_contour_does_not_stay_on_the_screen() {
    let radio = radio(DECLARES, Some("L CONTOUR"));
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    assert!(steps_until(
        &engine,
        &mut state,
        &mut rig,
        12,
        &mut t,
        |e| { e.snapshot().radio.contour.is_some_and(|c| c.on.is_some()) }
    ));
    let from = radio.log.lock().unwrap().len();
    engine.lock().unwrap().request_contour_on(true);
    assert_eq!(shown(&engine).unwrap().on, Some(true), "shown as asked");
    assert!(steps_until(
        &engine,
        &mut state,
        &mut rig,
        12,
        &mut t,
        |e| { !e.contour_request_pending() }
    ));
    assert_eq!(
        radio.contour_writes(from),
        vec!["L CONTOUR 1".to_string()],
        "premise: the write went out"
    );
    assert_eq!(shown(&engine).unwrap().on, Some(false), "the radio's own");
}
