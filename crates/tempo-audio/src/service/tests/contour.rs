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
    radio_in(caps, "USB", refuse)
}

/// [`radio`], starting in `mode`: it takes a mode write (`M`) unless `refuse` names it.
fn radio_in(caps: &'static str, mode: &'static str, refuse: Option<&'static str>) -> Radio {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
    let log = Arc::new(Mutex::new(Vec::<String>::new()));
    let log2 = Arc::clone(&log);
    let ptt = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let ptt2 = Arc::clone(&ptt);
    std::thread::spawn(move || {
        let (mut on, mut freq, mut level) = (0i32, 1000i32, 0i32);
        let mut mode = mode.to_string();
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
                    (Some("m"), _, _) => format!("{mode}\n2400\n"),
                    (Some("M"), Some(md), _) => {
                        mode = md.to_string();
                        "RPRT 0\n".to_string()
                    }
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

/// ⛔ NEVER IN A DATA MODE, by the IF shift's own rule (`shift_refused_by_data_mode`): a radio may
/// apply its contour in DATA too, and FT8 decodes through that filter. Asked for on FT8's section,
/// or on Phone while the radio is still in PKTUSB because it has not answered the change to USB,
/// nothing goes out, and the radio's own reading shows again. CONTROL: once the radio takes USB,
/// a contour asked for then goes out.
#[test]
fn no_contour_is_written_in_a_data_mode() {
    // Asked for on FT8's own screen.
    let on_ft8 = radio_in(DECLARES, "PKTUSB", None);
    let engine = phone_engine();
    engine.lock().unwrap().set_operating_mode("digital", true);
    let (mut state, mut rig, mut t) = connected(&on_ft8, &engine);
    assert!(steps_until(
        &engine,
        &mut state,
        &mut rig,
        12,
        &mut t,
        |e| { e.snapshot().radio.contour.is_some_and(|c| c.on.is_some()) }
    ));
    let from = on_ft8.log.lock().unwrap().len();
    {
        let mut e = engine.lock().unwrap();
        assert!(e.request_contour_on(true));
        assert!(e.request_contour_level(-40));
    }
    steps(&engine, &mut state, &mut rig, 8, &mut t);
    assert!(
        on_ft8.log.lock().unwrap()[from..].iter().any(|l| l == "m"),
        "premise: a mode read ran, the one a contour is written behind"
    );
    assert_eq!(on_ft8.contour_writes(from), Vec::<String>::new(), "on FT8");
    assert!(!engine.lock().unwrap().contour_request_pending(), "dropped");
    let c = shown(&engine).unwrap();
    assert_eq!(
        (c.on, c.level_db),
        (Some(false), Some(0)),
        "the radio's own"
    );

    // On Phone, with the radio stuck in PKTUSB: `M USB` is never answered.
    let stuck = radio_in(DECLARES, "PKTUSB", Some("M USB"));
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&stuck, &engine);
    let from = stuck.log.lock().unwrap().len();
    engine.lock().unwrap().request_contour_on(true);
    steps(&engine, &mut state, &mut rig, 8, &mut t);
    assert!(
        stuck.log.lock().unwrap()[from..].iter().any(|l| l == "m"),
        "premise: a mode read ran"
    );
    assert_eq!(
        stuck.contour_writes(from),
        Vec::<String>::new(),
        "radio in PKTUSB"
    );

    // CONTROL: the same loop on a radio that takes USB.
    let fine = radio_in(DECLARES, "PKTUSB", None);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&fine, &engine);
    let from = fine.log.lock().unwrap().len();
    engine.lock().unwrap().request_contour_on(true);
    steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
        !e.contour_request_pending()
    });
    assert_eq!(fine.contour_writes(from), vec!["L CONTOUR 1".to_string()]);
}

/// ⛔ THE ONE KEYED GUARD (`RadioLoop::station_keyed`), which the IF shift, the contour and the
/// transmit extras all write behind, one row per way the station is keyed. Each row alone keys
/// it, and with none it is not keyed (both directions, so a term deleted from the guard turns a
/// row red). RTTY's latch and every stream (PSK, JTTY, the voice keyer, SSTV, the remote mic)
/// hold the station through the same `extend_hold`, so they are rows of that one term.
#[test]
fn the_keyed_guard_holds_every_way_the_station_is_keyed() {
    let now = 50_000.0;
    type Key = fn(&mut RadioLoop, f64);
    let rows: [(&str, Key); 9] = [
        ("the operator's mic at the radio (PTT read-back)", |s, _| {
            s.rig_keyed = true
        }),
        ("a satellite pass's inferred key", |s, _| {
            s.sat_inferred_keyed = true
        }),
        ("a terrestrial split's inferred key", |s, _| {
            s.split_inferred_keyed = true
        }),
        ("the app's PTT", |s, _| s.manual_ptt_applied = true),
        ("a tune", |s, _| s.tuning_keyed = true),
        ("a CW message", |s, now| s.cw_keying_until = now + 2_000.0),
        ("RTTY's continuous TX latch, nothing typed", |s, now| {
            s.extend_hold(now + 1_500.0)
        }),
        (
            "a stream (PSK, JTTY, voice keyer, SSTV, remote mic)",
            |s, now| s.extend_hold(now + 500.0),
        ),
        ("an FT slot over", |s, now| {
            s.tx_until_ms = Some(now + 12_000.0)
        }),
    ];
    let idle = loop_state();
    assert!(
        !idle.station_keyed(now),
        "CONTROL: nothing keys an idle station"
    );
    let mut cw_over = loop_state();
    cw_over.cw_keying_until = now - 1.0;
    assert!(
        !cw_over.station_keyed(now),
        "CONTROL: a CW message that has ended"
    );
    let mut wrong = Vec::new();
    for (name, key) in rows {
        let mut s = loop_state();
        key(&mut s, now);
        if !s.station_keyed(now) {
            wrong.push(name);
        }
    }
    assert!(wrong.is_empty(), "not held while keyed by: {wrong:#?}");
}

/// ⛔ NEITHER THE IF SHIFT NOR THE CONTOUR GOES OUT UNDER THE APP'S PTT, and both go once after
/// the release: the guard's wiring on the loop, a row the mic test above does not reach.
#[test]
fn no_contour_or_shift_is_written_under_the_apps_ptt() {
    let radio = radio(DECLARES, None);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    assert!(
        steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
            e.snapshot().radio.if_shift_range.is_some()
        }),
        "premise: the FT-710 declares an IF shift as well"
    );
    let from = radio.log.lock().unwrap().len();
    engine.lock().unwrap().set_ptt(true);
    steps(&engine, &mut state, &mut rig, 2, &mut t);
    assert!(
        radio.log.lock().unwrap()[from..].iter().any(|l| l == "T 1"),
        "premise: Nexus keyed the radio: {:?}",
        &radio.log.lock().unwrap()[from..]
    );
    {
        let mut e = engine.lock().unwrap();
        assert!(e.request_contour_level(-20));
        assert!(e.request_if_shift(200));
    }
    steps(&engine, &mut state, &mut rig, 6, &mut t);
    let writes = |from: usize| -> Vec<String> {
        radio.log.lock().unwrap()[from..]
            .iter()
            .filter(|l| l.starts_with("L CONTOUR") || l.starts_with("L IF "))
            .cloned()
            .collect()
    };
    assert_eq!(writes(from), Vec::<String>::new(), "keyed");
    {
        let e = engine.lock().unwrap();
        assert!(
            e.contour_request_pending() && e.if_shift_request_pending(),
            "they wait"
        );
    }
    engine.lock().unwrap().set_ptt(false);
    steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
        !e.contour_request_pending() && !e.if_shift_request_pending()
    });
    assert_eq!(
        writes(from),
        vec!["L IF 200".to_string(), "L CONTOUR_LEVEL -20".to_string()]
    );
}

/// Holds the station by `hold` on every one of six receive-time polls that run although it is
/// keyed, with a contour level and an IF shift asked for; then `release`s it. Neither may be
/// sent while held, and each is sent once after. The mode reads prove the polls ran: where the
/// poll itself stands down (the app's PTT, above), the write sites' own check is never reached.
fn held_at_the_write_sites(hold: impl Fn(&mut RadioLoop, f64), release: impl Fn(&mut RadioLoop)) {
    let radio = radio(DECLARES, None);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    assert!(
        steps_until(&engine, &mut state, &mut rig, 12, &mut t, |e| {
            e.snapshot().radio.if_shift_range.is_some()
        }),
        "premise: the radio declares an IF shift as well"
    );
    let from = radio.log.lock().unwrap().len();
    {
        let mut e = engine.lock().unwrap();
        assert!(e.request_contour_level(-20));
        assert!(e.request_if_shift(200));
    }
    for _ in 0..6 {
        hold(&mut state, t);
        steps(&engine, &mut state, &mut rig, 1, &mut t);
    }
    let sent = |prefix: &str| {
        radio.log.lock().unwrap()[from..]
            .iter()
            .filter(|l| l.starts_with(prefix))
            .count()
    };
    assert!(sent("m") >= 1, "premise: the poll ran while keyed");
    assert_eq!(
        (sent("L IF "), sent("L CONTOUR")),
        (0, 0),
        "(IF shift, contour) writes while keyed"
    );
    release(&mut state);
    steps(&engine, &mut state, &mut rig, 6, &mut t);
    assert_eq!(
        (sent("L IF 200"), sent("L CONTOUR_LEVEL -20")),
        (1, 1),
        "(IF shift, contour) writes after the release"
    );
}

/// ⛔ A satellite pass's inferred key lets the poll run, so only the write sites' own check
/// holds the IF shift and the contour back.
#[test]
fn no_contour_or_shift_is_written_under_an_inferred_key() {
    held_at_the_write_sites(
        |s, _| s.test_sat_inferred_keyed = true,
        |s| s.test_sat_inferred_keyed = false,
    );
}

/// ⛔ The same for Nexus's own CW after a missed dial read, which lets the poll run as well.
#[test]
fn no_contour_or_shift_is_written_under_cw_after_a_dial_miss() {
    held_at_the_write_sites(
        |s, t| {
            s.cw_keying_until = t + 60_000.0;
            s.freq_misses = 1;
        },
        |s| s.cw_keying_until = 0.0,
    );
}

/// ⛔ A contour waiting on Phone under a key, with FT8 picked before the release, is never sent:
/// not in DATA, and not back on Phone.
#[test]
fn a_contour_waiting_when_ft8_is_picked_is_never_sent() {
    let radio = radio(DECLARES, None);
    let engine = phone_engine();
    let (mut state, mut rig, mut t) = connected(&radio, &engine);
    let from = radio.log.lock().unwrap().len();
    assert!(engine.lock().unwrap().request_contour_level(-20));
    state.test_sat_inferred_keyed = true;
    steps(&engine, &mut state, &mut rig, 3, &mut t);
    assert!(
        engine.lock().unwrap().contour_request_pending(),
        "premise: it waits"
    );
    engine.lock().unwrap().set_operating_mode("digital", true);
    state.test_sat_inferred_keyed = false;
    steps(&engine, &mut state, &mut rig, 10, &mut t);
    assert!(
        radio.log.lock().unwrap()[from..]
            .iter()
            .any(|l| l.starts_with("M PKTUSB")),
        "premise: the radio went to DATA"
    );
    engine.lock().unwrap().set_operating_mode("phone", true);
    steps(&engine, &mut state, &mut rig, 10, &mut t);
    assert_eq!(radio.contour_writes(from), Vec::<String>::new());
}
