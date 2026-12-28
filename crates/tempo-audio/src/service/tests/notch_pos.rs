//! THE MANUAL NOTCH AS A POSITION, THROUGH THE RADIO LOOP (#768). An Icom reports where its notch
//! knob stands (Hamlib `NOTCHF_RAW`, CI-V `14 0D`) and no frequency; the loop asks for it only
//! after the radio has refused the frequency, shows it, and sends a position only when one was
//! asked for: once, at receive time, and never on another radio, section or mode.

use super::*;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

/// The capability dump of a radio with no IF shift and no contour: the TS-570D's.
const CAPS: &str = include_str!("../../../tests/fixtures/rigctld/caps_ts570d.log");

/// Which notch the radio answers for.
#[derive(Clone, Copy, PartialEq)]
enum Has {
    /// An Icom: `NOTCHF` is refused, `NOTCHF_RAW` answers.
    Position,
    /// A Yaesu: `NOTCHF` in Hz. Asked for a position it would answer too, so a needless question
    /// shows in the log and on the screen.
    Hertz,
    /// Neither.
    Nothing,
}

struct Radio {
    log: Arc<Mutex<Vec<String>>>,
    addr: String,
    /// What its PTT read answers: the operator's mic down.
    ptt: Arc<AtomicBool>,
    /// While set, it refuses every position it is sent.
    refuses: Arc<AtomicBool>,
    /// Its notch position, 0 to 255.
    pos: Arc<Mutex<u16>>,
}

impl Radio {
    fn key(&self, state: &mut RadioLoop, on: bool) {
        self.ptt.store(on, SeqCst);
        state.rig_keyed = on;
    }
    fn mark(&self) -> usize {
        self.log.lock().unwrap().len()
    }
    /// The lines since `from` that start with `what`.
    fn lines(&self, from: usize, what: &str) -> Vec<String> {
        self.log.lock().unwrap()[from..]
            .iter()
            .filter(|l| l.starts_with(what))
            .cloned()
            .collect()
    }
    fn writes(&self, from: usize) -> Vec<String> {
        self.lines(from, "L NOTCHF")
    }
}

fn radio(has: Has) -> Radio {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let r = Radio {
        log: Arc::default(),
        addr: format!("127.0.0.1:{}", listener.local_addr().unwrap().port()),
        ptt: Arc::default(),
        refuses: Arc::default(),
        pos: Arc::new(Mutex::new(128)),
    };
    let (log, ptt) = (Arc::clone(&r.log), Arc::clone(&r.ptt));
    let (refuses, pos) = (Arc::clone(&r.refuses), Arc::clone(&r.pos));
    std::thread::spawn(move || {
        let (mut dial, mut mode) = ("14250000".to_string(), "USB".to_string());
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
                log.lock().unwrap().push(l.clone());
                let mut p = l.split_whitespace();
                let reply = match (p.next(), p.next(), p.next()) {
                    (Some("\\dump_caps"), _, _) => CAPS.to_string(),
                    (Some("f"), _, _) => format!("{dial}\n"),
                    (Some("t"), _, _) => format!("{}\n", u8::from(ptt.load(SeqCst))),
                    (Some("m"), _, _) => format!("{mode}\n2400\n"),
                    (Some("l"), Some("NOTCHF"), _) if has == Has::Hertz => "1000\n".into(),
                    (Some("l"), Some("NOTCHF_RAW"), _) if has != Has::Nothing => {
                        format!("{:.6}\n", f64::from(*pos.lock().unwrap()) / 255.0)
                    }
                    (Some("L"), Some("NOTCHF_RAW"), Some(v))
                        if has == Has::Position && !refuses.load(SeqCst) =>
                    {
                        // Cut down to a whole position, as Hamlib's Icom driver does.
                        *pos.lock().unwrap() = (v.parse::<f64>().unwrap() * 255.0) as u16;
                        "RPRT 0\n".into()
                    }
                    (Some("L"), Some(n), _) if n.starts_with("NOTCHF") => "RPRT -9\n".into(),
                    (Some("l"), Some(_), _) => "RPRT -11\n".into(),
                    (Some("F"), Some(hz), _) => {
                        dial = hz.to_string();
                        "RPRT 0\n".into()
                    }
                    (Some("M"), Some(md), _) => {
                        mode = md.to_string();
                        "RPRT 0\n".into()
                    }
                    _ => "RPRT 0\n".to_string(),
                };
                if stream.write_all(reply.as_bytes()).is_err() {
                    break;
                }
            }
        }
    });
    r
}

struct Station {
    radio: Radio,
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    rig: Rig,
    now: f64,
}

impl Station {
    /// In Phone on 20 m (USB), connected, after `polls` receive-time polls.
    fn after(has: Has, polls: usize) -> Self {
        let radio = radio(has);
        let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
        engine.lock().unwrap().set_operating_mode("phone", false);
        let rig = Rig::rigctld(&radio.addr);
        let mut s = Station {
            radio,
            engine,
            state: loop_state(),
            rig,
            now: 0.0,
        };
        s.polls(polls);
        s
    }
    /// `n` loop steps 800 ms apart, each past `RIG_POLL_MS`, so each runs the receive-time poll.
    fn polls(&mut self, n: usize) {
        let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
        let (mut backend, mut station) = (MockBackend::new(), StationSinks::new());
        self.state.rx_ranges_probed = true;
        self.state.tuner_probed = true;
        for _ in 0..n {
            self.now += 800.0;
            self.state
                .step(
                    &self.engine,
                    &mut backend,
                    &mut self.rig,
                    &sinks,
                    self.now,
                    &mut ra,
                    &mut rr,
                    &mut station,
                )
                .unwrap();
        }
    }
    fn eng(&self) -> std::sync::MutexGuard<'_, Engine> {
        self.engine.lock().unwrap()
    }
    /// The position on the screen, as the radio's own count.
    fn shown(&self) -> Option<u16> {
        self.eng()
            .snapshot()
            .radio
            .notch_pos
            .map(|p| (p * 255.0).round() as u16)
    }
    fn ask(&self, pos: u16) -> bool {
        self.eng().request_notch_pos(f32::from(pos) / 255.0)
    }
}

/// ⭐ #768: AN ICOM'S NOTCH IS OFFERED. Its position reaches the screen, the last position asked
/// for goes out ONCE, and the radio ends on exactly that one of its 256 positions. Nothing about
/// the notch is written before it was asked for: not at start, not at a poll.
#[test]
fn a_radio_that_reports_a_position_shows_it_and_takes_one_when_asked() {
    let mut s = Station::after(Has::Position, 14);
    assert_eq!(s.shown(), Some(128), "the radio's own position");
    assert_eq!(s.eng().snapshot().radio.notch_freq_hz, None, "and no Hz");
    assert_eq!(s.radio.writes(0), Vec::<String>::new(), "nothing unasked");

    for pos in [100, 0, 255, 77] {
        let from = s.radio.mark();
        assert!(s.ask(30));
        assert!(s.ask(pos)); // the slider moved on: the last one counts
        assert_eq!(s.shown(), Some(pos), "shown at once");
        s.polls(6);
        assert_eq!(s.radio.writes(from).len(), 1, "{:?}", s.radio.writes(from));
        assert_eq!(*s.radio.pos.lock().unwrap(), pos, "where the radio put it");
        assert_eq!(s.shown(), Some(pos), "and the screen agrees");
    }
}

/// The operator turns the radio's own notch knob: the screen follows, and Nexus sends nothing.
#[test]
fn the_screen_follows_the_radios_own_knob() {
    let mut s = Station::after(Has::Position, 14);
    *s.radio.pos.lock().unwrap() = 200;
    s.polls(3);
    assert_eq!(s.shown(), Some(200));
    assert_eq!(s.radio.writes(0), Vec::<String>::new());
}

/// ⛔ A RADIO THAT ANSWERS THE FREQUENCY IS NEVER ASKED FOR A POSITION: nothing changes for it.
#[test]
fn a_radio_that_reports_hertz_is_never_asked_for_a_position() {
    let mut s = Station::after(Has::Hertz, 20);
    assert_eq!(s.eng().snapshot().radio.notch_freq_hz, Some(1000.0));
    assert_eq!(s.shown(), None);
    assert!(!s.ask(40), "and none can be asked for");
    s.polls(6);
    let asked: Vec<String> = s.radio.lines(0, "l NOTCHF_RAW");
    assert_eq!((asked, s.radio.writes(0)), (vec![], vec![]));
}

/// ⛔ A RADIO WITH NEITHER is asked three times and left alone, is offered nothing and sent nothing.
#[test]
fn a_radio_that_refuses_both_is_offered_nothing_and_left_alone() {
    let mut s = Station::after(Has::Nothing, 14);
    assert_eq!(s.radio.lines(0, "l NOTCHF_RAW").len(), 3);
    assert_eq!(s.shown(), None);
    assert!(!s.ask(40));
    let from = s.radio.mark();
    s.polls(8);
    let about = (s.radio.lines(from, "l NOTCHF"), s.radio.writes(0));
    assert_eq!(about, (vec![], vec![]));
}

/// ⛔ NOTHING DURING AN OVER: while the station is keyed the notch is neither read nor written, and
/// the position asked for goes out when it is over.
#[test]
fn a_position_asked_for_during_an_over_waits_for_receive() {
    let mut s = Station::after(Has::Position, 14);
    let from = s.radio.mark();
    s.radio.key(&mut s.state, true);
    assert!(s.ask(60));
    s.polls(5);
    assert_eq!(s.radio.writes(from), Vec::<String>::new(), "keyed");
    s.radio.key(&mut s.state, false);
    s.polls(6);
    assert_eq!(s.radio.writes(from).len(), 1, "after the over");
    assert_eq!(*s.radio.pos.lock().unwrap(), 60);
}

/// ⛔ NOR WHILE THE KEY IS ONLY INFERRED (the mic down on a satellite pass, no PTT line read): that
/// lets the poll run, so the read and the write each hold back themselves.
#[test]
fn nothing_about_the_notch_goes_out_under_an_inferred_key() {
    let mut s = Station::after(Has::Position, 14);
    let from = s.radio.mark();
    s.state.test_sat_inferred_keyed = true;
    assert!(s.ask(60));
    s.polls(8);
    assert!(!s.radio.lines(from, "m").is_empty(), "premise: it polls");
    assert_eq!(s.radio.lines(from, "l NOTCHF_RAW"), Vec::<String>::new());
    assert_eq!(s.radio.writes(from), Vec::<String>::new(), "keyed");
    s.state.test_sat_inferred_keyed = false;
    s.polls(6);
    assert_eq!(s.radio.writes(from).len(), 1, "after the over");
}

/// ⛔ ONE ASKED FOR IN PHONE IS NOT SENT IN FT8, nor later when the operator is back in Phone; the
/// screen goes back to what the radio reports.
#[test]
fn a_position_asked_for_before_a_mode_change_is_dropped() {
    let mut s = Station::after(Has::Position, 14);
    let from = s.radio.mark();
    assert!(s.ask(60));
    s.eng().set_operating_mode("digital", true);
    s.polls(6);
    s.eng().set_operating_mode("phone", true);
    s.polls(6);
    assert_eq!(s.radio.writes(from), Vec::<String>::new());
    assert!(!s.eng().notch_pos_request_pending());
    assert_eq!(s.shown(), Some(128));
}

/// ⛔ A RADIO THAT REFUSES THE WRITE is sent it once, and the screen goes back to the radio's own
/// position instead of showing one it does not have.
#[test]
fn a_refused_position_leaves_the_screen_and_is_not_sent_again() {
    let mut s = Station::after(Has::Position, 14);
    s.radio.refuses.store(true, SeqCst);
    let from = s.radio.mark();
    assert!(s.ask(60));
    s.polls(8);
    assert_eq!(s.radio.writes(from).len(), 1);
    assert_eq!(s.shown(), Some(128));
}

/// ⛔ A NEW LINK STARTS FROM THE RADIO'S OWN NOTCH: the position sent on the last one is not
/// written again.
#[test]
fn a_new_link_is_not_sent_the_last_position() {
    let mut s = Station::after(Has::Position, 14);
    assert!(s.ask(60));
    s.polls(6);
    assert_eq!(s.radio.writes(0).len(), 1, "premise");
    *s.radio.pos.lock().unwrap() = 210; // turned at the radio while the link was down
    s.rig = Rig::rigctld(&s.radio.addr);
    s.state.reset_for_handoff();
    let mut seen = Vec::new();
    for _ in 0..16 {
        s.polls(1);
        seen.push(s.shown());
    }
    assert!(seen.contains(&None), "not shown until it answers: {seen:?}");
    assert_eq!(s.radio.writes(0).len(), 1, "{:?}", s.radio.writes(0));
    assert_eq!(s.shown(), Some(210));
}
