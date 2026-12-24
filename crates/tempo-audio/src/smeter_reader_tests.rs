//! The reader against a rigctld of the real one's habits: several clients, one command at a time,
//! and one of the daemon's own for every new connection.

use super::*;
use std::io::{BufRead, BufReader};
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU64, Ordering::SeqCst};

/// One command as the daemon served it.
#[derive(Clone, Debug)]
pub(crate) struct Served {
    pub began: Instant,
    /// Which connection asked, in the order they came.
    pub client: u64,
    pub line: String,
}

/// The mock rigctld. `took_ms` is what the radio takes over each command; a read of the S-meter
/// takes `meter_ms` more, once if `meter_once`.
#[derive(Default)]
pub(crate) struct Daemon {
    radio: Mutex<()>,
    pub took_ms: AtomicU64,
    pub meter_ms: AtomicU64,
    pub meter_once: AtomicBool,
    pub no_meter: AtomicBool,
    /// Commands the radio refuses, and the code it does so with.
    pub refuses: Mutex<Vec<(&'static str, i32)>>,
    /// The next read of the S-meter has its connection closed on it, unanswered.
    pub hang_up: AtomicBool,
    /// Where the radio's dial stands, Hz.
    pub dial: AtomicU64,
    /// rigctld answers at once, to say that the radio did not.
    pub no_radio: AtomicBool,
    /// The next read of the S-meter finds a radio that has stopped answering, for this long (ms)…
    pub deaf_ms: AtomicU64,
    /// …or the next command that begins so.
    pub deaf_on: Mutex<Option<&'static str>>,
    /// Commands rigctld has and has not answered, and the most there have been at once.
    pub out: AtomicU64,
    pub most_out: AtomicU64,
    /// …until then. Each command served meanwhile takes [`DEAF_COMMAND`] and ends unanswered.
    pub deaf_until: Mutex<Option<Instant>>,
    /// Every S-meter reading is one more than the last, so none is mistaken for another.
    reading: AtomicI32,
    pub served: Mutex<Vec<Served>>,
    pub clients: AtomicU64,
}

/// What rigctld waits on a radio that does not answer, shortened.
const DEAF_COMMAND: Duration = Duration::from_millis(900);

impl Daemon {
    pub(crate) fn start(took_ms: u64) -> (SocketAddr, Arc<Daemon>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let daemon = Arc::new(Daemon::default());
        daemon.took_ms.store(took_ms, SeqCst);
        daemon.dial.store(14_074_000, SeqCst);
        let d = Arc::clone(&daemon);
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let d = Arc::clone(&d);
                let client = d.clients.fetch_add(1, SeqCst);
                std::thread::spawn(move || d.serve(stream, client));
            }
        });
        (addr, daemon)
    }

    fn serve(&self, mut stream: TcpStream, client: u64) {
        self.command("(is it on?)", client);
        let mut lines = BufReader::new(stream.try_clone().unwrap());
        let mut line = String::new();
        while matches!(lines.read_line(&mut line), Ok(n) if n > 0) {
            let out = self.out.fetch_add(1, SeqCst) + 1;
            self.most_out.fetch_max(out, SeqCst);
            let reply = self.command(line.trim(), client);
            self.out.fetch_sub(1, SeqCst);
            if line.trim() == "l STRENGTH" && self.hang_up.swap(false, SeqCst) {
                return;
            }
            if stream.write_all(reply.as_bytes()).is_err() {
                return;
            }
            line.clear();
        }
    }

    fn command(&self, line: &str, client: u64) -> String {
        let _radio = self.radio.lock().unwrap();
        self.served.lock().unwrap().push(Served {
            began: Instant::now(),
            client,
            line: line.to_string(),
        });
        if line.starts_with(self.deaf_on.lock().unwrap().unwrap_or("l STRENGTH")) {
            let deaf = self.deaf_ms.swap(0, SeqCst);
            if deaf > 0 {
                *self.deaf_until.lock().unwrap() =
                    Some(Instant::now() + Duration::from_millis(deaf));
            }
        }
        let deaf_until = *self.deaf_until.lock().unwrap();
        if deaf_until.is_some_and(|t| Instant::now() < t) {
            std::thread::sleep(DEAF_COMMAND);
            return "RPRT -5\n".into();
        }
        let mut ms = self.took_ms.load(SeqCst);
        if line == "l STRENGTH" {
            ms += self.meter_ms.load(SeqCst);
            if self.meter_once.swap(false, SeqCst) {
                self.meter_ms.store(0, SeqCst);
            }
        }
        std::thread::sleep(Duration::from_millis(ms));
        match line {
            "l STRENGTH" if self.no_radio.load(SeqCst) => "RPRT -5\n".into(),
            "l STRENGTH" if self.no_meter.load(SeqCst) => "RPRT -11\n".into(),
            _ if self.refuses.lock().unwrap().iter().any(|(l, _)| *l == line) => {
                let refuses = self.refuses.lock().unwrap();
                let code = refuses.iter().find(|(l, _)| *l == line).unwrap().1;
                format!("RPRT {code}\n")
            }
            "l STRENGTH" => format!("{}\n", self.reading.fetch_add(1, SeqCst) % 60 - 50),
            "f" => format!("{}\n", self.dial.load(SeqCst)),
            "t" => "0\n".into(),
            "u TUNER" => "1\n".into(),
            _ => "RPRT 0\n".into(),
        }
    }

    /// The S-meter reads served so far.
    pub(crate) fn reads(&self) -> Vec<Served> {
        let served = self.served.lock().unwrap();
        let reads = served.iter().filter(|s| s.line == "l STRENGTH");
        reads.cloned().collect()
    }
}

fn wait_until(what: &str, mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !done() {
        assert!(Instant::now() < deadline, "never happened: {what}");
        std::thread::sleep(Duration::from_millis(1));
    }
}

fn rest(ms: u64) {
    std::thread::sleep(Duration::from_millis(ms));
}

fn reader(addr: SocketAddr) -> (SmeterReader, MeterFeed) {
    let feed = MeterFeed::default();
    let reader = SmeterReader::start(addr, feed.clone(), || true).unwrap();
    (reader, feed)
}

/// A reader that a busy machine does not end for being slow.
fn patient_reader(addr: SocketAddr) -> (SmeterReader, MeterFeed) {
    let (reader, feed) = reader(addr);
    reader.gate().lock().patient = true;
    (reader, feed)
}

#[test]
fn it_reads_while_the_gate_is_open_and_stops_when_it_closes() {
    let (addr, daemon) = Daemon::start(5);
    let (reader, feed) = patient_reader(addr);
    rest(100);
    assert_eq!(
        daemon.clients.load(SeqCst),
        0,
        "nothing before the gate opens"
    );
    for _ in 0..20 {
        reader.gate().open();
        let before = daemon.reads().len();
        wait_until("reads", || daemon.reads().len() > before + 1);
        reader.gate().close();
        let at_close = daemon.reads().len();
        rest(80);
        let after = daemon.reads().len();
        assert!(
            after <= at_close + 1,
            "only the one already out: {at_close} → {after}"
        );
    }
    assert!(feed.smeter_db().is_some());
    assert_eq!(reader.ended(), None);
    assert_eq!(daemon.clients.load(SeqCst), 1, "one connection, kept");
    assert!(daemon.reads().iter().all(|r| r.client == 0));
}

/// The loop renews the gate every tick: one that stalls or dies closes it by saying nothing.
#[test]
fn a_loop_that_says_nothing_closes_the_gate() {
    let (addr, daemon) = Daemon::start(2);
    let (reader, _feed) = reader(addr);
    let opened = Instant::now();
    reader.gate().open();
    wait_until("a read", || !daemon.reads().is_empty());
    wait_until("the lease to end", || !reader.gate().is_open());
    assert!(opened.elapsed() >= LEASE);
    rest(50);
    let reads = daemon.reads().len();
    rest(300);
    assert_eq!(daemon.reads().len(), reads);
}

/// ⛔ A radio that stops answering in the middle of a read has that one read to sit out: no second
/// one, on this connection or another, whatever the gate says.
#[test]
fn an_unanswered_read_ends_the_reader_and_is_never_asked_again() {
    let (addr, daemon) = Daemon::start(2);
    daemon.meter_ms.store(1_500, SeqCst);
    let (reader, feed) = reader(addr);
    for _ in 0..30 {
        reader.gate().open();
        rest(100);
    }
    assert_eq!(reader.ended(), Some(Ended::NoAnswer));
    assert_eq!(daemon.reads().len(), 1);
    assert_eq!(daemon.clients.load(SeqCst), 1);
    assert_eq!(feed.smeter_db(), None, "nor is its late answer shown");
}

#[test]
fn slow_reads_in_a_row_end_it_unless_they_waited_behind_the_loops_own() {
    let (addr, daemon) = Daemon::start(60);
    let (reader, _feed) = reader(addr);
    {
        let _readback = reader.gate().readback();
        wait_until("more slow reads than it takes", || {
            reader.gate().open();
            daemon.reads().len() > usize::from(SLOW_READS) + 2
        });
        assert_eq!(
            reader.ended(),
            None,
            "those waited behind the loop's commands"
        );
    }
    wait_until("the link to be found slow", || {
        reader.gate().open();
        reader.ended().is_some()
    });
    assert!(matches!(reader.ended(), Some(Ended::Slow(ms)) if ms > QUICK_READ_MS));
}

#[test]
fn a_radio_with_nothing_to_say_is_left_alone() {
    let (addr, daemon) = Daemon::start(2);
    daemon.no_meter.store(true, SeqCst);
    let (reader, feed) = reader(addr);
    wait_until("the reader to stop", || {
        reader.gate().open();
        reader.ended().is_some()
    });
    assert_eq!(reader.ended(), Some(Ended::NoReading));
    assert_eq!(daemon.reads().len(), usize::from(MAX_MISSES));
    assert_eq!(feed.smeter_db(), None);
}

/// Dropped in the middle of a read: the thread goes at once, its socket with it, and the answer the
/// old radio gives later is nobody's.
#[test]
fn nothing_outlives_the_reader() {
    let (addr, daemon) = Daemon::start(2);
    daemon.meter_ms.store(400, SeqCst);
    let (mut reader, feed) = reader(addr);
    reader.gate().open();
    wait_until("a read on its way", || !daemon.reads().is_empty());
    let thread = reader.take_thread();
    let gate = Arc::clone(reader.gate());
    let hold = GateHold::new(Arc::clone(&gate));
    drop(reader);
    drop(hold);
    wait_until("the thread to go", || thread.is_finished());
    assert!(
        daemon.reads()[0].began.elapsed() < Duration::from_millis(350),
        "it went without waiting for the radio"
    );
    gate.open();
    assert!(!gate.is_open(), "closed for good");
    rest(500);
    assert_eq!(feed.smeter_db(), None);
    assert_eq!(daemon.reads().len(), 1);
}

/// What the radio says of its receiver as it is keyed is no S-meter reading, even if the gate has
/// opened again by the time it comes.
#[test]
fn a_reading_the_gate_closed_on_is_dropped() {
    let (addr, daemon) = Daemon::start(2);
    daemon.meter_ms.store(100, SeqCst);
    daemon.meter_once.store(true, SeqCst);
    let (reader, feed) = reader(addr);
    reader.gate().open();
    wait_until("a read on its way", || !daemon.reads().is_empty());
    reader.gate().close();
    reader.gate().open();
    wait_until("the next read", || daemon.reads().len() > 1);
    // The mock counts up from -50: the first reading was never shown.
    wait_until("the next reading", || feed.smeter_db().is_some());
    assert!(feed.smeter_db() > Some(-50));
}

/// The operator's press is in the engine before the loop closes the gate.
#[test]
fn it_asks_before_every_read() {
    let (addr, daemon) = Daemon::start(2);
    let may = Arc::new(AtomicBool::new(true));
    let theirs = Arc::clone(&may);
    let reader =
        SmeterReader::start(addr, MeterFeed::default(), move || theirs.load(SeqCst)).unwrap();
    reader.gate().open();
    wait_until("a read", || !daemon.reads().is_empty());
    may.store(false, SeqCst);
    rest(60);
    let reads = daemon.reads().len();
    for _ in 0..5 {
        reader.gate().open();
        rest(60);
    }
    assert_eq!(daemon.reads().len(), reads);
}

#[test]
fn two_thirds_of_the_link_stay_free_and_one_late_answer_changes_nothing() {
    let ms = |n| Duration::from_millis(n);
    assert_eq!(interval(&[10.0; 5]), ms(50));
    assert_eq!(interval(&[30.0; 5]), ms(90));
    assert_eq!(interval(&[10.0, 10.0, 300.0, 10.0, 10.0]), ms(50));
}

#[test]
fn a_link_earns_its_reader_and_earns_it_harder_each_time_it_loses_one() {
    let mut pace = LinkPace::default();
    for _ in 0..3 {
        pace.observe(10.0, true);
    }
    pace.observe(41.0, true);
    for _ in 0..3 {
        pace.observe(10.0, true);
    }
    pace.observe(2.0, false);
    assert!(
        !pace.is_fast(),
        "one slow read starts the run over; a refusal adds nothing"
    );
    pace.observe(40.0, true);
    assert!(pace.is_fast());
    for want in [8, 16, 32, 64, 64] {
        pace.gave_up();
        for _ in 1..want {
            pace.observe(10.0, true);
        }
        assert!(!pace.is_fast());
        pace.observe(10.0, true);
        assert!(pace.is_fast(), "after {want}");
    }
}

/// ⛔ What the radio owes: the read on its way, through the reader's end, until the radio answers
/// something asked after that.
#[test]
fn the_gate_knows_what_the_radio_owes() {
    let (addr, daemon) = Daemon::start(1);
    let (reader, _feed) = patient_reader(addr);
    let gate = Arc::clone(reader.gate());
    gate.open();
    wait_until("a read", || !daemon.reads().is_empty());
    wait_until("its answer", || !gate.pause(true));
    // One that takes longer than a key waits in one tick, and is answered after all.
    daemon.meter_ms.store(300, SeqCst);
    daemon.meter_once.store(true, SeqCst);
    let before = daemon.reads().len();
    gate.open();
    wait_until("the slow read", || daemon.reads().len() > before);
    let asked = Instant::now();
    assert!(gate.pause(true));
    assert!(asked.elapsed() < Duration::from_millis(250));
    wait_until("its answer", || !gate.owes());
    // One that is never answered.
    daemon.meter_ms.store(3_000, SeqCst);
    let before = daemon.reads().len();
    let earlier = Instant::now();
    wait_until("the last read", || {
        gate.open();
        daemon.reads().len() > before
    });
    wait_until("the reader's end", || reader.ended().is_some());
    drop(reader);
    assert!(gate.pause(true));
    gate.heard(earlier);
    assert!(gate.owes(), "an answer to something asked before it");
    gate.heard(Instant::now());
    assert!(!gate.pause(true));
}

/// rigctld's word that the radio did not answer is no answer of the radio's.
#[test]
fn a_timeout_rigctld_reports_is_still_owed() {
    let (addr, daemon) = Daemon::start(1);
    daemon.no_radio.store(true, SeqCst);
    let (reader, _feed) = patient_reader(addr);
    wait_until("the reader's end", || {
        reader.gate().open();
        reader.ended().is_some()
    });
    assert_eq!(reader.ended(), Some(Ended::NoReading));
    assert!(reader.gate().pause(true));
}

/// Paused, the gate begins no read, and takes nothing back of the one before.
#[test]
fn a_paused_gate_begins_no_read() {
    let (addr, daemon) = Daemon::start(1);
    let (reader, feed) = patient_reader(addr);
    reader.gate().open();
    wait_until("a reading", || feed.smeter_db().is_some());
    reader.gate().open(); // its lease is fresh
    reader.gate().pause(true);
    let before = daemon.reads().len();
    rest(200);
    assert_eq!(daemon.reads().len(), before);
    reader.gate().open();
    wait_until("the next read", || daemon.reads().len() > before);
}

/// In the loop's full read-back the reader asks less often, and at its own pace again after it.
#[test]
fn the_loops_read_back_is_left_room() {
    let (addr, daemon) = Daemon::start(1);
    let (reader, _feed) = patient_reader(addr);
    let count = |readback: bool| {
        let _readback = readback.then(|| reader.gate().readback());
        let before = daemon.reads().len();
        for _ in 0..40 {
            reader.gate().open();
            rest(25);
        }
        daemon.reads().len() - before
    };
    let (alone, beside, after) = (count(false), count(true), count(false));
    assert!(beside <= 8, "{beside} in a second of read-back");
    assert!(
        alone > beside && after > beside,
        "{alone}, {beside}, {after}"
    );
}

/// A reader whose read the radio left unanswered, given up on and dropped, as the loop drops it.
fn given_up(daemon: &Daemon, reader: SmeterReader) -> (GateHold, std::thread::JoinHandle<()>) {
    let mut reader = reader;
    let hold = GateHold::new(Arc::clone(reader.gate()));
    wait_until("the reader's end", || {
        hold.open();
        reader.ended().is_some()
    });
    assert_eq!(reader.ended(), Some(Ended::NoAnswer));
    assert_eq!(daemon.reads().len(), 1);
    let thread = reader.take_thread();
    (hold, thread)
}

/// ⛔ The read given up on is listened for: its answer, however late, ends what the radio owes, with
/// nothing asked again and nothing shown.
#[test]
fn a_late_answer_settles_what_the_radio_owes() {
    let (addr, daemon) = Daemon::start(2);
    daemon.meter_ms.store(1_500, SeqCst);
    let (reader, feed) = reader(addr);
    let (hold, thread) = given_up(&daemon, reader);
    assert!(hold.owes(), "premise");
    wait_until("the late answer", || !hold.owes());
    assert!(daemon.reads()[0].began.elapsed() < Duration::from_millis(2_500));
    assert_eq!(daemon.reads().len(), 1);
    assert_eq!(feed.smeter_db(), None);
    wait_until("the thread to go", || thread.is_finished());
}

/// ⛔ A radio that does not answer is asked again only when a key waits, one command at a time, and
/// one rigctld answers for at once no more often than asked.
#[test]
fn a_dead_radio_is_asked_one_thing_at_a_time_and_only_for_a_key() {
    let every = Duration::from_millis(250);
    let (addr, daemon) = Daemon::start(2);
    daemon.deaf_ms.store(60_000, SeqCst);
    let (reader, _feed) = reader(addr);
    let (hold, _thread) = given_up(&daemon, reader);
    rest(1_500);
    assert_eq!(daemon.reads().len(), 1, "no key waits");
    // Each command served takes the daemon 900 ms: asked as often as the loop ticks, it has one.
    // The loop waits once for each, and not again for one it has waited for.
    let (from, mut waited) = (Instant::now(), Duration::ZERO);
    while from.elapsed() < Duration::from_millis(3_000) {
        hold.ask_again(every);
        let asked = Instant::now();
        assert!(hold.pause(true));
        waited += asked.elapsed();
        rest(20);
    }
    let asked = daemon.reads().len() - 1;
    assert!((2..=4).contains(&asked), "{asked} in three seconds");
    assert!(waited < Duration::from_millis(700), "{waited:?}");
    // The radio unplugged: rigctld says so at once.
    wait_until("the last one's end", || hold.lock().listening);
    *daemon.deaf_until.lock().unwrap() = None;
    daemon.no_radio.store(true, SeqCst);
    let (from, before) = (Instant::now(), daemon.reads().len());
    while from.elapsed() < Duration::from_millis(1_500) {
        hold.ask_again(every);
        rest(20);
    }
    let asked = daemon.reads().len() - before;
    assert!((2..=7).contains(&asked), "{asked} in a second and a half");
    // It answers again: the next ask settles it, within the one wait the loop makes.
    daemon.no_radio.store(false, SeqCst);
    wait_until("the last one's end", || hold.lock().listening);
    rest(260);
    hold.ask_again(every);
    assert!(!hold.pause(true), "asked and answered");
    assert_eq!(daemon.clients.load(SeqCst), 1, "on the one connection");
}

/// ⛔ The loop letting go of the gate ends the thread, with a read on the wire or none.
#[test]
fn letting_go_of_the_gate_ends_the_listening() {
    for out in [true, false] {
        let (addr, daemon) = Daemon::start(2);
        if out {
            daemon.meter_ms.store(5_000, SeqCst);
        } else {
            daemon.deaf_ms.store(60_000, SeqCst);
        }
        let (reader, _feed) = reader(addr);
        let (hold, thread) = given_up(&daemon, reader);
        wait_until("the read's end", || out || hold.lock().listening);
        rest(50);
        assert!(!thread.is_finished(), "premise: it listens");
        drop(hold);
        wait_until("the thread to go", || thread.is_finished());
        assert_eq!(daemon.reads().len(), 1);
    }
}

/// A connection rigctld closed on an unanswered read is made again, when a key waits.
#[test]
fn a_closed_connection_is_made_again_for_a_key() {
    let (addr, daemon) = Daemon::start(2);
    daemon.hang_up.store(true, SeqCst);
    let (reader, _feed) = reader(addr);
    let hold = GateHold::new(Arc::clone(reader.gate()));
    wait_until("the reader's end", || {
        hold.open();
        reader.ended().is_some()
    });
    assert_eq!(reader.ended(), Some(Ended::NoConnection));
    drop(reader);
    assert!(hold.owes(), "premise");
    rest(300);
    assert_eq!(daemon.clients.load(SeqCst), 1, "no key waits");
    wait_until("the answer", || {
        hold.ask_again(Duration::from_millis(250));
        !hold.pause(true)
    });
    assert_eq!(daemon.clients.load(SeqCst), 2);
}
