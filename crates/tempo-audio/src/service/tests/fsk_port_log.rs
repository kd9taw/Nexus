//! #492: what the diagnostic log says about the true-FSK keyline's port, and that saying it
//! changes nothing the port is asked to do. The radio loop, the keyer and its thread are the real
//! ones, on a port that exists only in memory; the keyer keys in real time.

use super::*;
use crate::control_line::fake_ports::{self, Asked};
use crate::rtty_fsk::{fsk_schedule, LEAD_IN_MS, LOGGED};

const TEXT: &str = "RYRYRY TEST";

/// The most an over's edges may be late by at the median, in ms
/// (`failed_line_writes_change_neither_the_order_nor_the_count_of_the_bits`).
const MEDIAN_LATE_MS: f64 = 5.0;

fn logged() -> Vec<String> {
    LOGGED.with(|l| l.borrow().clone())
}

/// A station on `port`, with `fail` every line write refused from before the port opens.
struct Station {
    port: &'static str,
    engine: Arc<Mutex<Engine>>,
    backend: MockBackend,
    rig: Rig,
    state: RadioLoop,
    t: f64,
}

impl Station {
    fn new(port: &'static str, fail: bool) -> Self {
        fake_ports::install(port);
        fake_ports::fail_writes(port, fail);
        Station {
            port,
            engine: fsk_engine(port, false, None),
            backend: MockBackend::new(),
            rig: Rig::vox(),
            state: loop_state(),
            t: 100.0,
        }
    }

    fn run_to(&mut self, until: f64) {
        step_to(
            &self.engine,
            &mut self.state,
            &mut self.backend,
            &mut self.rig,
            &mut self.t,
            until,
        );
    }

    /// The writes the port has been asked for, once none has come for 300 ms (at most 10 s).
    fn still(&self) -> Vec<Asked> {
        let start = std::time::Instant::now();
        let mut last = (0, std::time::Instant::now());
        while start.elapsed() < Duration::from_secs(10) {
            std::thread::sleep(Duration::from_millis(20));
            let n = fake_ports::asked(self.port).len();
            if n != last.0 {
                last = (n, std::time::Instant::now());
            } else if last.1.elapsed() > Duration::from_millis(300) {
                break;
            }
        }
        fake_ports::asked(self.port)
    }

    /// Send `text` and let its bits go out and the rig unkey.
    fn over(&mut self, text: &str) {
        self.engine.lock().unwrap().rtty_send_text(text).unwrap();
        self.run_to(self.t + 100.0);
        assert!(self.rig.keyed, "premise: the over keyed");
        self.still();
        assert!(self.rig.keyed, "premise: keyed until the bits are out");
        self.run_to(self.t + 10_000.0);
        assert!(!self.rig.keyed, "premise: the over ended");
        self.still();
        self.run_to(self.t + 100.0);
    }
}

/// A port that refuses its line writes: one line for the over, after it, with the port, the line,
/// the system's error and the count. The next over, as the auto-sequencer sends it, is counted for
/// the next line after `PORT_FAULT_EVERY` and not written now: a dead port is not a line an over.
#[test]
fn an_over_whose_line_writes_fail_is_logged_once_with_the_count() {
    let port = "tempo-test-fsk-log-refused";
    let mut s = Station::new(port, true);
    s.engine.lock().unwrap().rtty_send_text(TEXT).unwrap();
    s.run_to(200.0);
    s.still();
    s.run_to(300.0);
    assert!(s.rig.keyed, "premise: still keyed");
    assert_eq!(
        logged(),
        Vec::<String>::new(),
        "nothing while the over is on"
    );
    s.run_to(10_000.0);
    let n = s.still().len();
    assert!(n > 40, "premise: a whole over of line changes: {n}");
    s.run_to(s.t + 1_000.0);
    assert_eq!(
        logged(),
        [format!(
            "RTTY FSK on {port} (DTR): {n} of {n} line changes failed in the last over; the first \
             error was: the port refused the line write"
        )]
    );
    s.over(TEXT);
    s.over(TEXT);
    assert_eq!(
        logged().len(),
        1,
        "the next overs are counted, not written: {:?}",
        logged()
    );
    // Letting go of the port after that, with no over since, says nothing more.
    drop(s);
    assert_eq!(logged().len(), 1, "{:?}", logged());
}

/// One write refused in an over that otherwise went out: counted as one.
#[test]
fn a_single_failed_line_write_is_counted_as_one() {
    let port = "tempo-test-fsk-log-one";
    let mut s = Station::new(port, false);
    s.over(TEXT);
    assert_eq!(logged(), Vec::<String>::new(), "a good over logs nothing");
    fake_ports::fail_next_write(port);
    s.over(TEXT);
    let log = logged();
    assert_eq!(log.len(), 1, "{log:?}");
    assert!(log[0].contains("(DTR): 1 of "), "{log:?}");
}

/// Continuous TX feeds the keyer many batches in one over: still one line. And an over cut short
/// by leaving FSK, which drops the keyer, is logged as the keyer goes.
#[test]
fn a_long_over_and_one_that_drops_the_keyer_are_logged_once_each() {
    let mut s = Station::new("tempo-test-fsk-log-latched", true);
    s.engine.lock().unwrap().set_rtty_latched(true).unwrap();
    let start = std::time::Instant::now();
    // In real time, so the keyer and the loop's look-ahead keep step.
    while start.elapsed() < Duration::from_millis(1_500) {
        s.run_to(100.0 + start.elapsed().as_secs_f64() * 1000.0);
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(s.rig.keyed, "premise: latched");
    assert_eq!(
        logged(),
        Vec::<String>::new(),
        "nothing while the over is on"
    );
    {
        let mut e = s.engine.lock().unwrap();
        let mut set = e.settings().clone();
        set.rtty_backend = "afsk".to_string();
        e.apply_settings(set);
    }
    s.run_to(s.t + 100.0);
    assert_eq!(logged().len(), 1, "{:?}", logged());
}

/// A port that will not open is logged with its name, its line and what the system said.
#[test]
fn a_port_that_will_not_open_is_logged_with_the_reason() {
    let port = "/dev/nexus-492-no-such-port";
    let engine = fsk_engine(port, false, None);
    engine.lock().unwrap().rtty_send_text("CQ").unwrap();
    let (mut backend, mut rig, mut state) = (MockBackend::new(), Rig::vox(), loop_state());
    let mut t = 100.0;
    step_to(&engine, &mut state, &mut backend, &mut rig, &mut t, 500.0);
    let shown = engine.lock().unwrap().rtty_state().keyer_error;
    assert!(shown.is_some(), "premise: the port did not open");
    let log = logged();
    assert_eq!(log.len(), 1, "{log:?}");
    assert!(
        log[0].starts_with(&format!(
            "RTTY FSK on {port} (DTR): the port did not open: "
        )),
        "{log:?}"
    );
    let why = log[0].split("the system said: ").nth(1).unwrap_or_default();
    assert!(!why.is_empty(), "the system's reason: {log:?}");
    assert!(shown.unwrap().contains(why), "the reason the screen shows");
}

/// A port that will not open is tried again at each send, and is not a line a send: one, and the
/// rest counted for the next.
#[test]
fn a_port_that_will_not_open_is_not_a_line_every_send() {
    let port = "/dev/nexus-492-still-no-such-port";
    let engine = fsk_engine(port, false, None);
    let (mut backend, mut rig, mut state) = (MockBackend::new(), Rig::vox(), loop_state());
    let mut t = 100.0;
    for send in 1..=3 {
        engine.lock().unwrap().rtty_send_text("CQ").unwrap();
        step_to(
            &engine,
            &mut state,
            &mut backend,
            &mut rig,
            &mut t,
            500.0 * f64::from(send),
        );
        let shown = engine.lock().unwrap().rtty_state().keyer_error;
        assert!(
            shown.is_some(),
            "premise: send {send} tried the port and it did not open"
        );
    }
    let log = logged();
    assert_eq!(log.len(), 1, "{log:?}");
}

/// The writes of one over: the levels asked of the port in order, and when, in ms from the mark
/// that opens the over.
fn over_writes(port: &'static str, fail: bool) -> (Vec<bool>, Vec<f64>) {
    let mut s = Station::new(port, fail);
    s.over(TEXT);
    let asked = fake_ports::asked(port);
    assert!(asked.iter().all(|a| !a.rts), "the other line never moves");
    let from = asked[1].at;
    (
        asked.iter().map(|a| a.dtr).collect(),
        asked[1..]
            .iter()
            .map(|a| a.at.duration_since(from).as_secs_f64() * 1000.0)
            .collect(),
    )
}

/// ★ NOTING A FAILURE MOVES NO BIT. The port is asked for exactly the schedule's line changes, in
/// order, whether its writes go out or fail, and no change is asked for before its time. How late
/// each one comes is the operating system's to say, so the worst of it is printed and not
/// asserted; the MEDIAN is held under `MEDIAN_LATE_MS`. Measured at about 0.1 ms under heavy load,
/// it is far from that bound, and a stall on the keying thread longer than a bit (30 ms tried: a
/// median of 30 ms) pushes the edges past their times and the median with them. A shorter stall
/// after a write moves no edge, because the next one is due at its absolute time, and a delay the
/// same on every write, the over's first mark included, shifts the whole over and changes no bit;
/// neither shows here, and neither changes what goes on the air.
#[test]
fn failed_line_writes_change_neither_the_order_nor_the_count_of_the_bits() {
    let mut enc = tempo_core::rtty::BaudotEncoder::new(true);
    let over = format!("\r\n{TEXT}\r\n");
    let bits = tempo_core::rtty::code_bits(&enc.encode_over(&over));
    let sched = fsk_schedule(&bits, 45.45);
    // Released at the open; mark; each edge; mark at the end; released at the unkey.
    let mut levels = vec![false, false];
    levels.extend(sched.events.iter().map(|(_, mark)| !mark));
    levels.extend([false, false]);
    for (port, fail) in [
        ("tempo-test-fsk-bits-good", false),
        ("tempo-test-fsk-bits-refused", true),
    ] {
        let (asked, at) = over_writes(port, fail);
        assert_eq!(asked, levels, "writes refused: {fail}");
        let late: Vec<f64> = sched
            .events
            .iter()
            .zip(&at[1..])
            .map(|((due, _), at)| at - (LEAD_IN_MS + due))
            .collect();
        assert!(late.iter().all(|l| *l > -0.1), "early: {late:?}");
        let mut sorted = late.clone();
        sorted.sort_by(f64::total_cmp);
        let median = sorted[late.len() / 2];
        println!(
            "FSK edges, writes refused {fail}: {} edges, late by median {:.3} ms, p95 {:.3} ms, \
             max {:.3} ms",
            late.len(),
            median,
            sorted[late.len() * 95 / 100],
            sorted[late.len() - 1]
        );
        assert!(
            median < MEDIAN_LATE_MS,
            "writes refused {fail}: the edges are late by a median of {median:.3} ms"
        );
    }
}
