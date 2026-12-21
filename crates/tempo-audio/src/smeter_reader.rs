//! THE RECEIVE S-METER, READ ON A CONNECTION OF ITS OWN, beside the radio loop.
//!
//! The loop makes one blocking CAT read a tick among its other work, and its full read-back holds
//! the link for a quarter of a second every three quarters: the S-meter got about four readings a
//! second, with a hole in them once a second. rigctld serves several clients, one command at a
//! time, so this reader asks `l STRENGTH` on a second connection, in between the loop's commands.
//!
//! ⛔ IT ONLY EVER READS, AND ONLY WHILE THE LOOP SAYS RECEIVE IS QUIET ([`Gate`]). The loop opens
//! the gate at the end of a quiet tick and closes it the moment anything is keyed, armed, tuning,
//! sending CW, near an FT period boundary, or letting go of the radio. Three things make that
//! strict rather than likely:
//!
//! - A read goes on the wire under the gate's own lock ([`Gate::start`]), so once
//!   [`Gate::close`] has returned none can begin. At most the one already out is in front of the
//!   key: rigctld serves it first.
//! - The gate is open for [`LEASE`] at a time and the loop renews it every tick, so a loop that
//!   stalls, dies or never comes back closes it by saying nothing.
//! - The caller's `may_read` is asked before every read as well: the operator's press is in the
//!   engine up to a tick (or a whole read-back) before the loop sees it.
//!
//! ⛔ ONE COMMAND IN THE DAEMON, EVER. rigctld holds a command its radio does not answer for
//! Hamlib's own timeouts, whatever this end does, and everything else waits behind it. A read that
//! outlasts [`READ_DEADLINE`] therefore ENDS the reader: it never asks again on that connection or
//! another, so a radio that stopped answering has one read of this reader's to sit out and not a
//! queue of them. The loop's own reads, quick again, are what brings a reader back
//! ([`LinkPace`]).
//!
//! ⛔ AND NO KEY BEHIND ONE THE RADIO HAS NOT ANSWERED ([`Gate::pause`]). A key handed to rigctld
//! while a read waits there cannot be taken back: it went out 2 to 4 seconds later, after the
//! operator had let go. So the gate knows what the radio owes, through the reader's end and until
//! the radio has answered something asked since, and the loop keys nothing over CAT meanwhile.
//!
//! ⛔ AND THE KEY GOES AS SOON AS THE RADIO ANSWERS, not when the loop next looks at a link it has
//! marked down. The thread whose read was given up on keeps its connection and listens on it
//! ([`listen`]): rigctld answers there the moment the radio does, or says after about a quarter of a
//! minute that it did not. Then, only while a key waits, the loop has it ask again
//! ([`Gate::ask_again`]), never with more than one command out.
//!
//! ⛔ IT ENDS WITH ITS RADIO. Dropping the [`SmeterReader`] closes the gate for good, and dropping
//! the [`GateHold`] shuts the socket and lets the thread go. A reading is put on the meter
//! bus under the gate's lock and only while the gate stands open, so nothing the old radio said can
//! land after the drop, however late it comes.

use std::io::{Read, Write};
use std::net::{Shutdown, SocketAddr, TcpStream};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use tempo_app::engine::MeterFeed;

/// The fastest pace: a reading this often, start to start.
pub const MIN_INTERVAL: Duration = Duration::from_millis(50);
/// …and never more often than this many times what a read takes, so two thirds of the link stay
/// free for the loop.
const REST_FACTOR: u32 = 3;
/// How long one opening of the gate lasts. The loop renews it at the end of every tick, and its
/// full read-back runs up to 250 ms and one read more. Half the loop's one-second guard round an FT
/// period boundary, so a loop that stalls just outside it still closes the gate well before it.
pub const LEASE: Duration = Duration::from_millis(500);
/// A read is given up on, and the reader with it, after this long: the loop's own deadline on a
/// local link.
pub const READ_DEADLINE: Duration = Duration::from_millis(crate::rig::FAST_LINK_DEADLINE_MS);
/// How long after a read went out a key may wait for its answer within one tick ([`Gate::pause`]).
/// A link with a reader answers in [`QUICK_READ_MS`]; past this the loop goes on and looks again
/// on its next tick.
const ANSWER_WAIT: Duration = Duration::from_millis(100);
/// Start to start of two reads while the loop is in its full read-back, which has a quarter of a
/// second for all it asks: room for one or two of these, and the loop keeps its own pace.
const READBACK_INTERVAL: Duration = Duration::from_millis(150);
/// Longest wait to connect to a daemon on this computer.
const CONNECT_TIMEOUT: Duration = Duration::from_millis(1_000);
/// This many answers without a reading in a row end the reader: the loop's read-back goes on
/// asking, and has the say whether the radio has an S-meter.
const MAX_MISSES: u8 = 3;

/// A read no longer than this (ms) is quick. A local rigctld on a USB radio answers in 10 to 20.
pub const QUICK_READ_MS: f64 = 40.0;
/// This many slow reads in a row make a link slow: one is a busy moment, not a link.
const SLOW_READS: u8 = 3;
/// This many quick reads in a row make a link fast, the first time.
const QUICK_READS: u32 = 4;
/// …and at most this many, however often the link has gone back.
const QUICK_READS_MAX: u32 = 64;

/// WHETHER THIS LINK IS QUICK ENOUGH FOR A READER, measured on the radio loop's own S-meter reads:
/// a run of [`QUICK_READS`] quick ones. Every time a reader has to be given up the run wanted
/// doubles, so a link that keeps changing its mind settles on the loop's old pace.
#[derive(Debug)]
pub struct LinkPace {
    run: u32,
    needed: u32,
}

impl Default for LinkPace {
    fn default() -> Self {
        Self {
            run: 0,
            needed: QUICK_READS,
        }
    }
}

impl LinkPace {
    /// One read of the loop's that took `took_ms`; `answered` is false for one that brought back
    /// no reading, which says nothing for the link however soon it came.
    pub fn observe(&mut self, took_ms: f64, answered: bool) {
        if took_ms > QUICK_READ_MS {
            self.run = 0;
        } else if answered {
            self.run = self.run.saturating_add(1).min(self.needed);
        }
    }

    pub fn is_fast(&self) -> bool {
        self.run >= self.needed
    }

    /// A reader on this link gave up.
    pub fn gave_up(&mut self) {
        self.run = 0;
        self.needed = self.needed.saturating_mul(2).min(QUICK_READS_MAX);
    }
}

/// Why a reader stopped by itself.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Ended {
    /// Its connection could not be opened, or was closed on it.
    NoConnection,
    /// A read had no answer by [`READ_DEADLINE`].
    NoAnswer,
    /// [`SLOW_READS`] reads in a row over [`QUICK_READ_MS`]; the last took this long (ms).
    Slow(f64),
    /// [`MAX_MISSES`] answers in a row that were no reading.
    NoReading,
}

impl std::fmt::Display for Ended {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Ended::NoConnection => write!(f, "its own connection closed"),
            Ended::NoAnswer => write!(f, "a read had no answer in {READ_DEADLINE:?}"),
            Ended::Slow(ms) => write!(f, "{SLOW_READS} slow reads in a row, the last {ms:.0} ms"),
            Ended::NoReading => write!(f, "{MAX_MISSES} answers in a row with no reading"),
        }
    }
}

/// A read the radio has not answered.
#[derive(Clone, Copy)]
struct Owed {
    asked: Instant,
    /// When it was given up on. The radio may still be busy with it.
    given_up: Option<Instant>,
}

#[derive(Default)]
struct State {
    open_until: Option<Instant>,
    /// The loop is about to key or to look for something to key ([`Gate::pause`]).
    paused: bool,
    owed: Option<Owed>,
    last_start: Option<Instant>,
    /// Counts closings, so a read can tell that the gate closed and opened again under it.
    closings: u64,
    retired: bool,
    /// The loop has let go of the gate too ([`GateHold`]): nothing is left to listen for.
    abandoned: bool,
    ended: Option<Ended>,
    /// The thread has nothing out and may be told to ask again, and that it is ([`Gate::ask_again`]).
    listening: bool,
    ask: bool,
    /// The loop is in its full read-back ([`Gate::readback`]), and how many there have been.
    in_readback: bool,
    readbacks: u64,
    /// Tests: no read is too slow, whatever else the machine is doing.
    #[cfg(test)]
    patient: bool,
    socket: Option<TcpStream>,
    reading: Option<i32>,
    read_at: Option<Instant>,
}

impl State {
    fn open(&self, now: Instant) -> bool {
        !self.retired && self.open_until.is_some_and(|t| now < t)
    }

    /// When the next read may begin, for a reader that would begin it at `due`.
    fn due(&self, due: Instant) -> Instant {
        match self.last_start {
            Some(last) if self.in_readback => due.max(last + READBACK_INTERVAL),
            _ => due,
        }
    }
}

/// The loop's word to the reader, and the one place a read may begin.
#[derive(Default)]
pub struct Gate {
    state: Mutex<State>,
    wake: Condvar,
    answered: Condvar,
}

/// The loop's hold on a reader's gate, for as long as it may ask what the radio owes: dropped, the
/// thread behind it ends, whatever it was waiting for.
pub struct GateHold(Arc<Gate>);

impl GateHold {
    pub fn new(gate: Arc<Gate>) -> Self {
        Self(gate)
    }
}

impl std::ops::Deref for GateHold {
    type Target = Arc<Gate>;
    fn deref(&self) -> &Arc<Gate> {
        &self.0
    }
}

impl Drop for GateHold {
    fn drop(&mut self) {
        self.0.abandon();
    }
}

/// What [`Gate::start`] did.
enum Start {
    Sent(Sent),
    NotOpen,
    Broken,
}

/// A read on the wire: what the gate said as it went.
struct Sent {
    at: Instant,
    closings: u64,
    in_readback: bool,
    readbacks: u64,
}

/// The loop's full read-back, marked while it lasts ([`Gate::readback`]).
pub struct Readback(Arc<Gate>);

impl Drop for Readback {
    fn drop(&mut self) {
        self.0.lock().in_readback = false;
        self.0.wake.notify_all();
    }
}

impl Gate {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Receive is quiet: reads may begin for the next [`LEASE`].
    pub fn open(&self) {
        let now = Instant::now();
        let mut s = self.lock();
        if s.retired {
            return;
        }
        let was_open = s.open(now) && !s.paused;
        s.open_until = Some(now + LEASE);
        s.paused = false;
        drop(s);
        if !was_open {
            self.wake.notify_all();
        }
    }

    /// Anything but quiet receive: once this returns, no read begins until [`Self::open`].
    pub fn close(&self) {
        let mut s = self.lock();
        s.open_until = None;
        s.closings += 1;
    }

    /// ⛔ A key may be next: no read begins until [`Self::open`]. With a key due (`key_due`) the one
    /// on its way, if any, is waited for, [`ANSWER_WAIT`] from its start at most. Says whether the
    /// radio still owes an answer, and then nothing may be keyed over this link. A reading already
    /// out is still shown.
    pub fn pause(&self, key_due: bool) -> bool {
        let mut s = self.lock();
        s.paused = true;
        loop {
            let Some(owed) = s.owed else { return false };
            let left = (owed.asked + ANSWER_WAIT).saturating_duration_since(Instant::now());
            if !key_due || owed.given_up.is_some() || left.is_zero() {
                return true;
            }
            let waited = self.answered.wait_timeout(s, left);
            s = waited.unwrap_or_else(PoisonError::into_inner).0;
        }
    }

    /// A key waits for a radio whose answer was given up on: ask it again now, unless rigctld still
    /// has the last one or it went out less than `every` ago. The asking is the thread's, so the
    /// loop waits no longer for it than for any read ([`Self::pause`]).
    pub fn ask_again(&self, every: Duration) {
        let now = Instant::now();
        let mut s = self.lock();
        let due = s.owed.is_some_and(|o| now >= o.asked + every);
        if !s.listening || !due {
            return;
        }
        s.owed = Some(Owed {
            asked: now,
            given_up: None,
        });
        s.listening = false;
        s.ask = true;
        drop(s);
        self.wake.notify_all();
    }

    /// The thread has nothing out: wait to be told to ask again. `false` when there is nothing to
    /// ask for any more.
    fn wait_to_ask(&self) -> bool {
        let mut s = self.lock();
        s.listening = true;
        loop {
            if s.abandoned || s.owed.is_none() {
                s.listening = false;
                return false;
            }
            if std::mem::take(&mut s.ask) {
                return true;
            }
            s = self.wake.wait(s).unwrap_or_else(PoisonError::into_inner);
        }
    }

    /// The loop's own connection had an answer from the radio to a command sent at `sent`. One sent
    /// after a read was given up on shows the radio is past it.
    pub fn heard(&self, sent: Instant) {
        let mut s = self.lock();
        if s.owed
            .and_then(|o| o.given_up)
            .is_some_and(|given_up| sent >= given_up)
        {
            s.owed = None;
            drop(s);
            self.wake.notify_all();
        }
    }

    /// Tests: a read the radio never answered, and no answer but [`Self::settle`] ends it: nobody
    /// listens for one.
    #[cfg(all(test, feature = "device"))]
    pub(crate) fn owe(&self) {
        self.abandon();
        self.lock().owed = Some(Owed {
            asked: Instant::now(),
            given_up: Some(Instant::now() + Duration::from_secs(3600)),
        });
    }

    /// Tests: a read has just gone out, and is not answered.
    #[cfg(all(test, feature = "device"))]
    pub(crate) fn owe_from_now(&self) {
        self.abandon();
        self.lock().owed = Some(Owed {
            asked: Instant::now(),
            given_up: None,
        });
    }

    /// Tests: the reader thread's own test at [`Self::start`], with no socket and as if the lease
    /// never ran out: a read begins, and is owed, unless the gate is retired, not yet opened or
    /// paused. So what a caller tests is the pause alone, not the lease behind it.
    #[cfg(all(test, feature = "device"))]
    pub(crate) fn begin_read_for_test(&self) -> bool {
        let mut s = self.lock();
        let at = Instant::now();
        if s.retired || s.open_until.is_none() || s.paused {
            return false;
        }
        s.last_start = Some(at);
        s.owed = Some(Owed {
            asked: at,
            given_up: None,
        });
        true
    }

    /// Tests: the radio has answered since [`Self::owe`].
    #[cfg(all(test, feature = "device"))]
    pub(crate) fn settle(&self) {
        self.lock().owed = None;
    }

    /// Whether the radio owes an answer to a read.
    pub fn owes(&self) -> bool {
        self.lock().owed.is_some()
    }

    /// The read on its way is over: `answered` by the radio, or given up on (no reply, or the
    /// daemon's own word that the radio said nothing).
    fn read_over(&self, answered: bool) {
        let mut s = self.lock();
        if answered {
            s.owed = None;
        } else if let Some(owed) = s.owed.as_mut() {
            owed.given_up = Some(Instant::now());
        }
        drop(s);
        self.answered.notify_all();
    }

    /// Whether a read may begin now.
    pub fn is_open(&self) -> bool {
        self.lock().open(Instant::now())
    }

    /// The loop begins its full read-back: up to a command of its own stands in front of each of
    /// this reader's until the guard is dropped, so those reads do not measure the link.
    pub fn readback(self: &Arc<Self>) -> Readback {
        let mut s = self.lock();
        s.in_readback = true;
        s.readbacks += 1;
        drop(s);
        Readback(Arc::clone(self))
    }

    /// No more reads of the meter, and nothing more on the bus. What the radio owes is still
    /// listened for, until [`Self::abandon`].
    fn retire(&self) {
        let mut s = self.lock();
        s.retired = true;
        s.open_until = None;
        drop(s);
        self.wake.notify_all();
    }

    /// Over for good: the socket shut, which wakes a read waiting on it, and the thread on its way
    /// out.
    fn abandon(&self) {
        let mut s = self.lock();
        s.retired = true;
        s.abandoned = true;
        s.open_until = None;
        if let Some(socket) = s.socket.take() {
            let _ = socket.shutdown(Shutdown::Both);
        }
        drop(s);
        self.wake.notify_all();
    }

    /// The thread's connection, for [`Self::abandon`] to shut. `false` when that has come already.
    fn adopt(&self, stream: &TcpStream) -> bool {
        let mut s = self.lock();
        s.socket = stream.try_clone().ok();
        !s.abandoned
    }

    /// Wait until `due` has come and the gate is open. `false` once retired.
    fn wait_turn(&self, due: Instant) -> bool {
        let mut s = self.lock();
        loop {
            if s.retired {
                return false;
            }
            let now = Instant::now();
            let open = s.open(now) && !s.paused;
            let due = s.due(due);
            if open && now >= due {
                return true;
            }
            s = if open {
                let left = due.saturating_duration_since(now);
                let waited = self.wake.wait_timeout(s, left);
                waited.unwrap_or_else(PoisonError::into_inner).0
            } else {
                self.wake.wait(s).unwrap_or_else(PoisonError::into_inner)
            };
        }
    }

    /// Put one read on the wire, if the gate is open. Under the lock [`Self::close`] takes; the
    /// write is a dozen bytes into the empty buffer of a local socket, so a key never waits for it.
    fn start(&self, stream: &mut TcpStream) -> Start {
        let mut s = self.lock();
        let at = Instant::now();
        if !s.open(at) || s.paused {
            return Start::NotOpen;
        }
        match stream.write_all(b"l STRENGTH\n") {
            Ok(()) => {
                s.last_start = Some(at);
                s.owed = Some(Owed {
                    asked: at,
                    given_up: None,
                });
                Start::Sent(Sent {
                    at,
                    closings: s.closings,
                    in_readback: s.in_readback,
                    readbacks: s.readbacks,
                })
            }
            Err(_) => Start::Broken,
        }
    }

    /// A read came back with `reading`: onto the meter bus, unless the gate closed since it went
    /// out. What a radio says about its receiver as it is keyed is no S-meter reading, and a
    /// retired reader's radio is not the one on screen. Says whether the read measures the link.
    fn finish(&self, sent: &Sent, took_ms: f64, reading: Option<i32>, feed: &MeterFeed) -> bool {
        let now = Instant::now();
        let mut s = self.lock();
        let quiet = s.open(now) && s.closings == sent.closings;
        if quiet {
            if let Some(db) = reading {
                feed.set_smeter_db(Some(db));
                s.reading = Some(db);
                s.read_at = Some(now);
            }
            feed.note_smeter_read(took_ms, reading);
        }
        quiet && !sent.in_readback && s.readbacks == sent.readbacks
    }
}

/// The reader as the loop holds it. Dropping it ends it.
pub struct SmeterReader {
    gate: Arc<Gate>,
    #[cfg(test)]
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Drop for SmeterReader {
    fn drop(&mut self) {
        // Not joined: the loop is the thread that keys. Retired, it can read nothing and publish
        // nothing, and it is gone as soon as it wakes.
        self.gate.retire();
    }
}

impl SmeterReader {
    /// Start a reader on the rigctld at `addr`, writing the S-meter to `feed`. The gate begins
    /// closed. `may_read` is asked before every read and again before its reading is shown.
    /// `None` if no thread could be started.
    pub fn start(
        addr: SocketAddr,
        feed: MeterFeed,
        may_read: impl Fn() -> bool + Send + 'static,
    ) -> Option<Self> {
        let gate = Arc::new(Gate::default());
        let theirs = Arc::clone(&gate);
        let thread = std::thread::Builder::new()
            .name("smeter-reader".into())
            .spawn(move || {
                let mut link = Link::default();
                let why = run(addr, &theirs, &feed, may_read, &mut link);
                theirs.lock().ended = why;
                listen(addr, &theirs, link);
                theirs.lock().socket = None;
            })
            .ok()?;
        #[cfg(not(test))]
        drop(thread);
        Some(Self {
            gate,
            #[cfg(test)]
            thread: Some(thread),
        })
    }

    pub fn gate(&self) -> &Arc<Gate> {
        &self.gate
    }

    /// Why it stopped by itself, once it has.
    pub fn ended(&self) -> Option<Ended> {
        self.gate.lock().ended
    }

    /// A reading not yet taken, for the engine's copy.
    pub fn take_reading(&self) -> Option<i32> {
        self.gate.lock().reading.take()
    }

    /// Whether it has brought a reading within the last `ms`.
    pub fn fresh_within(&self, ms: f64) -> bool {
        self.gate
            .lock()
            .read_at
            .is_some_and(|t| t.elapsed().as_secs_f64() * 1000.0 < ms)
    }

    #[cfg(test)]
    pub(crate) fn take_thread(&mut self) -> std::thread::JoinHandle<()> {
        self.thread.take().expect("taken once")
    }
}

/// The reader's connection to rigctld, and where the answer it waits for stands on it.
#[derive(Default)]
struct Link {
    stream: Option<TcpStream>,
    /// rigctld has a command of ours.
    out: bool,
    /// What has come in of its answer.
    got: Vec<u8>,
}

impl Link {
    /// The answer to the command out, by `deadline` (`None`: for as long as it takes). On anything
    /// but silence the connection is done with.
    fn answer(&mut self, deadline: Option<Instant>) -> Result<String, Ended> {
        let stream = self.stream.as_mut().ok_or(Ended::NoConnection)?;
        let answer = read_line(stream, deadline, &mut self.got);
        match &answer {
            Ok(_) => self.out = false,
            Err(Ended::NoAnswer) => {}
            Err(_) => *self = Link::default(),
        }
        answer
    }

    /// Ask for the S-meter again, on a new connection if the last one is gone.
    fn ask(&mut self, addr: SocketAddr, gate: &Gate) -> Result<(), Ended> {
        if self.stream.is_none() {
            self.stream = connect(addr, gate);
        }
        let stream = self.stream.as_mut().ok_or(Ended::NoConnection)?;
        if stream.write_all(b"l STRENGTH\n").is_err() {
            *self = Link::default();
            return Err(Ended::NoConnection);
        }
        self.out = true;
        Ok(())
    }
}

fn connect(addr: SocketAddr, gate: &Gate) -> Option<TcpStream> {
    let stream = TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT).ok()?;
    let _ = stream.set_nodelay(true);
    let _ = stream.set_write_timeout(Some(Duration::from_millis(50)));
    gate.adopt(&stream).then_some(stream)
}

/// After the reading is over, while the radio owes an answer: wait for it, for as long as it takes,
/// and ask again when told to ([`Gate::ask_again`]), one command at a time. No reading taken here is
/// shown.
fn listen(addr: SocketAddr, gate: &Gate, mut link: Link) {
    let mut deadline = None;
    loop {
        if link.out {
            let answer = link.answer(deadline.take());
            gate.read_over(matches!(&answer, Ok(reply) if crate::rig::radio_answered(reply)));
            if matches!(answer, Err(Ended::NoAnswer)) {
                continue; // given up on, and listened for still
            }
        }
        if !gate.wait_to_ask() {
            return;
        }
        deadline = Some(Instant::now() + READ_DEADLINE);
        if link.ask(addr, gate).is_err() {
            gate.read_over(false);
        }
    }
}

/// Read until retired (`None`) or until the link gives a reason to stop.
fn run(
    addr: SocketAddr,
    gate: &Gate,
    feed: &MeterFeed,
    may_read: impl Fn() -> bool,
    link: &mut Link,
) -> Option<Ended> {
    // Nothing to ask for until receive is quiet: connecting costs the radio a command of its own
    // (rigctld asks whether it is switched on).
    if !gate.wait_turn(Instant::now()) {
        return None;
    }
    link.stream = connect(addr, gate);
    let mut due = Instant::now();
    let mut recent = [0.0f64; 5];
    let (mut reads, mut slow_run, mut misses) = (0usize, 0u8, 0u8);
    loop {
        if !gate.wait_turn(due) {
            return None;
        }
        if !may_read() {
            due = Instant::now() + Duration::from_millis(5);
            continue;
        }
        let Some(stream) = link.stream.as_mut() else {
            return Some(Ended::NoConnection);
        };
        let sent = match gate.start(stream) {
            Start::Sent(sent) => sent,
            Start::NotOpen => continue,
            Start::Broken => return Some(Ended::NoConnection),
        };
        link.out = true;
        let reply = match link.answer(Some(sent.at + READ_DEADLINE)) {
            Ok(reply) => reply,
            Err(why) => {
                gate.read_over(false);
                return Some(why);
            }
        };
        gate.read_over(crate::rig::radio_answered(&reply));
        let took_ms = sent.at.elapsed().as_secs_f64() * 1000.0;
        let reading = crate::rig::parse_smeter_db(&reply);
        // Asked again: another radio may have been chosen, or a key pressed, while it was out.
        if !may_read() {
            due = Instant::now() + Duration::from_millis(5);
            continue;
        }
        let measures = gate.finish(&sent, took_ms, reading, feed);
        misses = if reading.is_some() { 0 } else { misses + 1 };
        if misses >= MAX_MISSES {
            return Some(Ended::NoReading);
        }
        if measures {
            slow_run = if took_ms > QUICK_READ_MS {
                slow_run + 1
            } else {
                0
            };
            #[cfg(test)]
            if gate.lock().patient {
                slow_run = 0;
            }
            if slow_run >= SLOW_READS {
                return Some(Ended::Slow(took_ms));
            }
        }
        recent[reads % recent.len()] = took_ms;
        reads += 1;
        due = sent.at + interval(&recent[..reads.min(recent.len())]);
    }
}

/// Start to start of two reads: [`REST_FACTOR`] times the median of the `recent` ones, so a single
/// late answer does not slow the needle, and never under [`MIN_INTERVAL`].
fn interval(recent: &[f64]) -> Duration {
    let mut took = recent.to_vec();
    took.sort_by(f64::total_cmp);
    let median = took.get(took.len() / 2).copied().unwrap_or(0.0);
    (Duration::from_secs_f64(median / 1000.0) * REST_FACTOR).max(MIN_INTERVAL)
}

/// One reply line by `deadline` (`None`: whenever it comes), read into `got`, which keeps the start
/// of one not yet whole. Anything after it would be an answer to nothing this reader asked, and
/// every reading after that one read late: the connection is not to be trusted.
fn read_line(
    stream: &mut TcpStream,
    deadline: Option<Instant>,
    got: &mut Vec<u8>,
) -> Result<String, Ended> {
    let mut buf = [0u8; 128];
    loop {
        let left = deadline.map(|d| d.saturating_duration_since(Instant::now()));
        if left.is_some_and(|left| left.is_zero()) {
            return Err(Ended::NoAnswer);
        }
        stream
            .set_read_timeout(left)
            .map_err(|_| Ended::NoConnection)?;
        match stream.read(&mut buf) {
            Ok(0) => return Err(Ended::NoConnection),
            Ok(n) => got.extend_from_slice(&buf[..n]),
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                return Err(Ended::NoAnswer)
            }
            Err(_) => return Err(Ended::NoConnection),
        }
        match got.iter().position(|b| *b == b'\n') {
            Some(end) if end + 1 == got.len() => {
                return Ok(String::from_utf8_lossy(&std::mem::take(got)).into_owned())
            }
            Some(_) => return Err(Ended::NoConnection),
            None => {}
        }
    }
}

#[cfg(test)]
#[path = "smeter_reader_tests.rs"]
pub(crate) mod tests;
