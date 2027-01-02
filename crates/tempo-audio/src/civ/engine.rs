//! The CI-V serial engine — ONE thread owns the CI-V byte stream and multiplexes three
//! traffics over it:
//!
//! 1. **Command/reply** — requests arrive on a channel ([`CivHandle::transact`]), are written
//!    to the port strictly one at a time, and the matching reply (or `FB`/`FA` ack) resolves
//!    the caller. A per-request serial deadline keeps a dead radio from wedging the queue. On a
//!    shared bus (a virtual port), an `FB`/`FA` that may be a timed-out request's late answer is
//!    not taken as the next request's ([`Unanswered`]).
//! 2. **Unsolicited transceive** — the radio pushes frequency (`00`) / mode (`01`) reports
//!    when the operator touches the front panel; they fold into the shared [`CivState`]
//!    (instant dial tracking, no polling).
//! 3. **Scope waveform** (`27`) — routed to the [`ScopeAssembler`]; each completed sweep
//!    joins a short bounded queue ([`SCOPE_QUEUE_MAX`]) the radio loop drains, in order, into
//!    the waterfall. A full queue drops its OLDEST sweep and counts it ([`ScopeCounts`]).
//!
//! The engine is generic over [`CivIo`] (`Read + Write`), so the whole protocol path is
//! unit-tested against an in-memory fake radio — only the constructor that opens a real
//! serial port needs the `serial` feature (see [`super::broker`]).

use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use super::commands::IcomModel;
use super::frame::{Frame, FrameSplitter};
use super::scope::{scope_status_read, scope_stream_frames, ScopeAssembler, ScopeSweep};
use super::state::CivState;

/// The byte transport the engine drives: a real serial port in production (both
/// `serialport`'s port types and our test fakes implement `Read + Write`). Reads must
/// TIME OUT rather than block forever (`ErrorKind::TimedOut`/`WouldBlock` = "no data
/// yet") — the engine's loop interleaves reads with the command queue.
pub trait CivIo: Read + Write + Send {}
impl<T: Read + Write + Send> CivIo for T {}

/// How long the engine waits on a SERIAL bus for one request's reply before failing it.
/// CI-V at 115200 answers in ~10–20 ms; even 19200 stays well under this. Another transport
/// passes its own to [`CivEngine::start_with_deadline`]: a reply over the network rides two
/// datagrams, maybe a retransmit, maybe Wi-Fi.
pub const REQUEST_DEADLINE: Duration = Duration::from_millis(300);
/// Read chunk timeout the loop expects `CivIo` reads to observe (the real port is opened
/// with this; the loop just treats timeouts as "no data").
pub const READ_TIMEOUT: Duration = Duration::from_millis(30);
/// How many completed scope sweeps wait for the radio loop before the oldest is dropped.
///
/// ⭐ EVERY SWEEP, NOT THE LATEST. This used to be a one-sweep latest-wins slot the radio loop
/// took once per tick, so every sweep that completed while a tick was busy (its blocking CAT polls
/// share this bus) was overwritten unseen and the waterfall moved in steps. Sixteen is about a
/// second of an IC-9700's fastest output at 115200 baud, far longer than any tick, and small
/// enough that a loop that stopped draining holds a bounded few kilobytes, never a growing queue.
pub const SCOPE_QUEUE_MAX: usize = 16;

/// The scope stream's counters since the engine started: what the radio's sweeps did on their
/// way to the waterfall. Diagnostics turn two readings of them into sweeps per second.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ScopeCounts {
    /// Complete sweeps assembled from the radio's `27 00` bursts.
    pub assembled: u64,
    /// Sweeps pushed out of a full queue ([`SCOPE_QUEUE_MAX`]) before the radio loop took them.
    pub dropped: u64,
}

/// The queue between the engine thread (which fills it) and the radio loop (which drains it).
#[derive(Default)]
struct ScopeQueue {
    sweeps: std::collections::VecDeque<ScopeSweep>,
    counts: ScopeCounts,
}

impl ScopeQueue {
    /// Queue one completed sweep; a full queue drops its oldest, counted.
    fn push(&mut self, sweep: ScopeSweep) {
        self.counts.assembled += 1;
        if self.sweeps.len() >= SCOPE_QUEUE_MAX {
            self.sweeps.pop_front();
            self.counts.dropped += 1;
        }
        self.sweeps.push_back(sweep);
    }
}

/// How long a radio must have said nothing at all, with a request going unanswered, before the
/// engine takes it as GONE (switched off, CI-V lead out) rather than one lost reply. A connected
/// radio is polled several times a second, so a live one is never this quiet. The engine uses
/// the larger of this and three request deadlines, so a slow transport is not mistaken for it.
const RADIO_GONE_AFTER: Duration = Duration::from_secs(1);

/// How long after the radio said its scope is OFF the engine asks again (`27 10`), while the
/// stream is wanted. The operator turns the scope on at the radio, not in Nexus (#644), so this is
/// how the stream follows them: within a few seconds, one short read each time, and never while
/// keyed (a keyed state does not want the stream).
const SCOPE_RECHECK: Duration = Duration::from_secs(3);

/// How long the bus is quiet behind a meter question (`15 xx`) before a stop or a PTT write no longer
/// waits for its answer. A healthy radio has begun to answer by then, so nothing changes there. ⛔
/// Quiet, not only late: on a one-wire bus at a slow rate the question's echo and the answer take
/// longer than this, and an unkey sent into the answer would be lost with it. Only an answer that has
/// begun is seen, though: a radio that begins later than this can still meet the unkey on a one-wire
/// bus, and both are lost. With a pretend radio that begins about 60 ms after the question, the next
/// try got through after 333 to 486 ms, where waiting for the answer took 62 to 223. Any length has
/// such a radio, and the radios on this road are normally on USB, taken to be two-way.
const METER_GIVES_WAY_AFTER: Duration = Duration::from_millis(25);

/// What reply resolves a request.
#[derive(Debug, Clone, Copy)]
pub enum Expect {
    /// A set command → bare `FB` (ok) / `FA` (rejected).
    Ack,
    /// A read → a frame with this command byte (and this first data byte, for
    /// sub-commanded reads like `15 02`).
    Reply { cmd: u8, sub: Option<u8> },
    /// A read sent in Icom's BAND-DIRECTED form (`29 <band> <cmd> <sub>…`, see
    /// `commands::band_directed`) → the reply naming the same band and command.
    ///
    /// Icom's text says only that an ACK/NAK drops the `29 <band>` prefix (IC-7610 CI-V
    /// Reference Guide A7380-7EX-4, p. 15). A data reply is taken WITH the prefix, as that
    /// sentence implies, and also without it — so a wording ambiguity can never become a meter
    /// that never moves on a real radio. The bare shape is safe to take: the bus carries one
    /// request at a time, so a bare `<cmd> <sub>` reply arriving while this is pending is this
    /// request's answer. A prefixed reply naming the OTHER band is never taken.
    ReplyOnBand { band: u8, cmd: u8, sub: Option<u8> },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CivError {
    /// No matching reply within the deadline (radio off / wrong address / wrong baud).
    Timeout,
    /// The radio rejected the command (`FA`).
    Nak,
    /// The engine thread is gone.
    Gone,
}

struct CivRequest {
    frame: Frame,
    expect: Expect,
    /// `None` for the engine's own housekeeping commands (scope enable/disable): they
    /// still occupy the pending slot — every write MUST, or their acks would resolve a
    /// later caller's command on the half-duplex bus — but nobody awaits the result.
    reply_to: Option<mpsc::SyncSender<Result<Frame, CivError>>>,
    /// Asked right before the frame is written: `true` and it never is ([`CivHandle::key`]). A meter
    /// question's is asked while it is on the bus too ([`METER_GIVES_WAY_AFTER`]).
    unless: Option<Unless>,
}

/// Whether a key, or a meter question, has been overtaken since it was asked for.
pub type Unless = Box<dyn Fn() -> bool + Send>;

impl CivRequest {
    fn resolve(self, r: Result<Frame, CivError>) {
        if let Some(tx) = self.reply_to {
            let _ = tx.try_send(r);
        }
    }
}

/// Cloneable client handle to the engine: transact commands, read the live state.
#[derive(Clone)]
pub struct CivHandle {
    tx: mpsc::Sender<CivRequest>,
    state: Arc<Mutex<CivState>>,
    alive: Arc<AtomicBool>,
    /// The engine's per-request deadline ([`REQUEST_DEADLINE`] on a serial bus).
    deadline: Duration,
}

impl CivHandle {
    /// Send one CI-V command and wait for its reply/ack. Serialized with every other
    /// caller — the engine owns the half-duplex bus.
    pub fn transact(&self, frame: Frame, expect: Expect) -> Result<Frame, CivError> {
        self.request(frame, expect, None)
    }

    /// Send a frame that keys the radio and wait for its ack, unless `unless` says no
    /// ([`CivError::Nak`], nothing written).
    ///
    /// ⛔ ASKED ON THE ENGINE'S THREAD, RIGHT BEFORE THE WRITE: a frame waits there for the one
    /// before it to be answered, and a Stop TX in that time must still keep a key off the air.
    pub fn key(&self, frame: Frame, unless: Option<Unless>) -> Result<Frame, CivError> {
        self.request(frame, Expect::Ack, unless)
    }

    /// [`Self::transact`], given up once `unless` says so ([`CivRequest::unless`]).
    pub(super) fn request(
        &self,
        frame: Frame,
        expect: Expect,
        unless: Option<Unless>,
    ) -> Result<Frame, CivError> {
        // Fail in microseconds when the engine thread is dead — a wedged daemon must
        // never serialize callers behind full recv timeouts (the UI-hang convoy).
        if !self.alive.load(Ordering::Relaxed) {
            return Err(CivError::Gone);
        }
        let (rtx, rrx) = mpsc::sync_channel(1);
        self.tx
            .send(CivRequest {
                frame,
                expect,
                reply_to: Some(rtx),
                unless,
            })
            .map_err(|_| CivError::Gone)?;
        // The engine enforces its deadline per request; the extra headroom here covers
        // requests queued behind others.
        rrx.recv_timeout(self.deadline * 4 + Duration::from_millis(100))
            .map_err(|_| CivError::Timeout)?
    }

    /// How long the engine waits for one request's reply.
    pub fn request_deadline(&self) -> Duration {
        self.deadline
    }

    /// A snapshot of the live state (freq/mode/PTT/meters folded from replies + transceive).
    pub fn state(&self) -> CivState {
        self.state.lock().map(|s| s.clone()).unwrap_or_default()
    }
}

/// The running engine. Dropping it stops the thread (and the port closes with it); a key-up still
/// queued then goes out once first (see the end of `engine_loop`).
pub struct CivEngine {
    handle: CivHandle,
    scope_row: Arc<Mutex<ScopeQueue>>,
    scope_enabled: Arc<AtomicBool>,
    radio_scope_off: Arc<AtomicBool>,
    stop: Arc<AtomicBool>,
    alive: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl CivEngine {
    /// Start the engine on `io`, talking to the radio at CI-V address `radio_addr`. `model` is
    /// which Icom that is, when known: its scope sweeps are scaled to that radio's own range
    /// (0–200 on an IC-7610 or IC-7760, 0–160 on the rest), which the address cannot tell,
    /// because the operator can change it on the radio. A serial bus: [`REQUEST_DEADLINE`].
    pub fn start(io: Box<dyn CivIo>, radio_addr: u8, model: Option<IcomModel>) -> CivEngine {
        Self::start_with_deadline(io, radio_addr, model, REQUEST_DEADLINE)
    }

    /// [`Self::start`] with a transport's own per-request deadline.
    pub fn start_with_deadline(
        io: Box<dyn CivIo>,
        radio_addr: u8,
        model: Option<IcomModel>,
        deadline: Duration,
    ) -> CivEngine {
        Self::start_on_bus(io, radio_addr, model, deadline, false)
    }

    /// [`Self::start_with_deadline`] on a bus another controller may share (`shared`): a
    /// virtual port another program forwards to the radio it is also driving. There the engine
    /// never sends the scope-OFF frame (`27 11 00`), at start or after: the radio has one
    /// waveform output, and turning it off would stop the other program's waterfall as well.
    /// Turning it ON is still sent when the scope is wanted; it is what the other program wants
    /// too. The cost of a scope left on is a stream this engine reads and drops.
    pub fn start_on_bus(
        io: Box<dyn CivIo>,
        radio_addr: u8,
        model: Option<IcomModel>,
        deadline: Duration,
        shared: bool,
    ) -> CivEngine {
        let (tx, rx) = mpsc::channel::<CivRequest>();
        let state = Arc::new(Mutex::new(CivState::default()));
        let scope_row = Arc::new(Mutex::new(ScopeQueue::default()));
        let scope_enabled = Arc::new(AtomicBool::new(false));
        let radio_scope_off = Arc::new(AtomicBool::new(false));
        let stop = Arc::new(AtomicBool::new(false));
        let alive = Arc::new(AtomicBool::new(true));
        let thread = {
            let state = state.clone();
            let scope_row = scope_row.clone();
            let scope_enabled = scope_enabled.clone();
            let radio_scope_off = radio_scope_off.clone();
            let stop = stop.clone();
            let alive = alive.clone();
            std::thread::Builder::new()
                .name("civ-engine".into())
                .spawn(move || {
                    engine_loop(
                        io,
                        radio_addr,
                        model,
                        deadline,
                        shared,
                        rx,
                        state,
                        scope_row,
                        scope_enabled,
                        radio_scope_off,
                        stop,
                        alive,
                    )
                })
                .expect("spawn civ-engine")
        };
        CivEngine {
            handle: CivHandle {
                tx,
                state,
                alive: alive.clone(),
                deadline,
            },
            scope_row,
            scope_enabled,
            radio_scope_off,
            stop,
            alive,
            thread: Some(thread),
        }
    }

    pub fn handle(&self) -> CivHandle {
        self.handle.clone()
    }

    /// Take the OLDEST completed scope sweep still waiting, if any.
    pub fn take_scope_row(&self) -> Option<ScopeSweep> {
        self.scope_row
            .lock()
            .ok()
            .and_then(|mut q| q.sweeps.pop_front())
    }

    /// Take every completed scope sweep still waiting, oldest first — the radio loop's drain, so
    /// a tick that ran long publishes each sweep that arrived during it, in order.
    pub fn take_scope_rows(&self) -> Vec<ScopeSweep> {
        self.scope_row
            .lock()
            .map(|mut q| q.sweeps.drain(..).collect())
            .unwrap_or_default()
    }

    /// The scope stream's counters since this engine started.
    pub fn scope_counts(&self) -> ScopeCounts {
        self.scope_row.lock().map(|q| q.counts).unwrap_or_default()
    }

    /// Enable/disable the radio's scope waveform stream. The engine sends the CI-V
    /// enable/disable commands on the transition (idempotent per state): the waveform output
    /// only, and the enable only once the radio has said its scope is on (`scope_stream_frames`).
    pub fn set_scope_enabled(&self, on: bool) {
        self.scope_enabled.store(on, Ordering::Relaxed);
    }

    /// True while the radio's last answer said its scope is switched OFF at the radio (`27 10`
    /// read `00`), so the stream Nexus wants cannot come: the operator turns it on at the radio.
    /// False before any answer, and after one that said ON or could not be read.
    pub fn radio_scope_off(&self) -> bool {
        self.radio_scope_off.load(Ordering::Relaxed)
    }

    /// False once the engine thread has exited (I/O error — port unplugged/denied).
    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::Relaxed)
    }

    /// The flag Drop raises to stop the thread, so a test can hold the engine until it is raised.
    #[cfg(test)]
    pub(super) fn stop_flag(&self) -> Arc<AtomicBool> {
        self.stop.clone()
    }
}

impl Drop for CivEngine {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

/// One frame write with bounded retries for transient stalls.
enum WriteOutcome {
    Ok,
    /// Timed out repeatedly — the request fails, the engine lives.
    Transient,
    /// Hard I/O error — the port is gone.
    Fatal,
}

fn write_frame(io: &mut Box<dyn CivIo>, frame: &Frame) -> WriteOutcome {
    let bytes = frame.to_bytes();
    super::diag::log(super::diag::Dir::Tx, &bytes);
    for _ in 0..3 {
        match io.write_all(&bytes).and_then(|_| io.flush()) {
            Ok(()) => return WriteOutcome::Ok,
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
                ) => {} // retry
            Err(_) => return WriteOutcome::Fatal,
        }
    }
    WriteOutcome::Transient
}

/// How many timed-out requests the engine remembers while their answers may still come in
/// ([`Unanswered`]). A radio that stops answering altogether times out every request; past this
/// the oldest are forgotten, and with them only the hold on an answer that will never come.
const UNANSWERED_MAX: usize = 8;

/// A request that timed out, whose answer may still come in, until `until`.
///
/// ⛔ CI-V'S `FB` AND `FA` NAME NO COMMAND, so a late one from a request that already timed out
/// answers whatever is pending when it lands. Over a slow link (wfview Remote behind its virtual
/// port) that was a dial write's late `FA` taken as the unkey's refusal, and a slot over halted
/// with the radio unkeyed. Hamlib's Icom backend mostly avoids it by sending a timed-out command
/// again, up to three times (`icom_transaction`, Hamlib 4.6.5 `rigs/icom/frame.c`), so a late
/// answer lands on a copy of its own command. So, on a SHARED bus only (a virtual port, whose
/// radio may be across a network; a serial cable and the radio's own network connection keep
/// their timing exactly), an `FB` or `FA` that may be the late answer of a DIFFERENT earlier
/// frame does not answer the pending request: the next `FB`/`FA` is the pending request's own.
/// If none comes by the deadline, the request counts as UNANSWERED, because the one that came
/// proves nothing about it: for an unkey that means the retry goes out
/// ([`super::broker`]) and its own answer decides. Such a request is not remembered in turn, so
/// one lost reply costs one more request at most, never every request after it. A late answer
/// to the SAME frame (an earlier try of this very command) answers it at once, as in Hamlib: it
/// is this command's answer either way. A refusal still refuses.
///
/// ⚠️ It rests on the radio answering in the order it was asked, as a CI-V radio does: one
/// command at a time, so an earlier request's answer comes before a later one's.
struct Unanswered {
    frame: Frame,
    expect: Expect,
    until: Instant,
}

/// The frame of the oldest remembered request `f` may be the late answer of, taken off the list.
fn late_answer_of(
    unanswered: &mut std::collections::VecDeque<Unanswered>,
    f: &Frame,
) -> Option<Frame> {
    let now = Instant::now();
    unanswered.retain(|u| u.until > now);
    let i = unanswered
        .iter()
        .position(|u| resolves(u.expect, f).is_some())?;
    unanswered.remove(i).map(|u| u.frame)
}

/// True when `f` resolves a request expecting `expect`. `FA` rejects both kinds.
fn resolves(expect: Expect, f: &Frame) -> Option<Result<Frame, CivError>> {
    if f.is_nak() {
        return Some(Err(CivError::Nak));
    }
    match expect {
        Expect::Ack => f.is_ack().then(|| Ok(f.clone())),
        Expect::Reply { cmd, sub } => {
            let sub_ok = sub.is_none_or(|s| f.data.first() == Some(&s));
            (f.cmd == cmd && sub_ok).then(|| Ok(f.clone()))
        }
        Expect::ReplyOnBand { band, cmd, sub } => {
            let d = &f.data;
            let prefixed = f.cmd == super::commands::BAND_DIRECTED
                && d.first() == Some(&band)
                && d.get(1) == Some(&cmd)
                && sub.is_none_or(|s| d.get(2) == Some(&s));
            let bare = f.cmd == cmd && sub.is_none_or(|s| d.first() == Some(&s));
            (prefixed || bare).then(|| Ok(f.clone()))
        }
    }
}

/// A PTT write, key or unkey (`1C 00 <00|01>`): what a scope read or a late meter must never delay.
fn is_ptt_write(f: &Frame) -> bool {
    f.cmd == 0x1C && f.data.len() == 2 && f.data[0] == 0x00
}

#[allow(clippy::too_many_arguments)] // one private loop, one call site
fn engine_loop(
    mut io: Box<dyn CivIo>,
    radio_addr: u8,
    model: Option<IcomModel>,
    deadline: Duration,
    shared: bool,
    rx: mpsc::Receiver<CivRequest>,
    state: Arc<Mutex<CivState>>,
    scope_row: Arc<Mutex<ScopeQueue>>,
    scope_enabled: Arc<AtomicBool>,
    radio_scope_off: Arc<AtomicBool>,
    stop: Arc<AtomicBool>,
    alive: Arc<AtomicBool>,
) {
    let mut splitter = FrameSplitter::new();
    let mut assembler = ScopeAssembler::new(model);
    // The request on the bus, its deadline, and whether an answer that may be another frame's
    // came while it waited ([`Unanswered`]).
    let mut pending: Option<(CivRequest, Instant, bool)> = None;
    // Requests that timed out on a shared bus whose answers may still come ([`Unanswered`]).
    let mut unanswered: std::collections::VecDeque<Unanswered> = std::collections::VecDeque::new();
    // The engine's own housekeeping commands, queued ahead of caller traffic. They flow
    // through the SAME pending slot as user requests — every write must, or their acks
    // would resolve a later caller's command on the half-duplex bus.
    let mut internal: std::collections::VecDeque<CivRequest> = std::collections::VecDeque::new();
    let mut scope_sent: Option<bool> = None; // last commanded waveform-output state
                                             // ⭐ #644: THE STREAM COMES ON ONLY AFTER THE RADIO SAYS ITS SCOPE IS ON. Each enable first
                                             // reads `27 10` (the scope screen, which is the operator's) and turns the output on only when
                                             // it is ON; told OFF, it sends nothing and asks again after `SCOPE_RECHECK`. A refused read
                                             // (`FA`, a radio that cannot say) or an unanswered one still turns the output on, as before,
                                             // without the screen: the output alone never changes what the radio shows.
    let (scope_read_tx, scope_read_rx) = mpsc::sync_channel(1);
    let scope_read = scope_status_read(radio_addr);
    let mut scope_reading = false; // a `27 10` read is queued or on the bus
    let mut scope_read_at = Instant::now(); // the earliest the next read may go
                                            // ⛔ PTT NEVER WAITS ON A SCOPE READ. FT slot timing is a WSJT-X parity contract, and the
                                            // read is the engine's own housekeeping, queued ahead of callers: a key arriving while it was
                                            // queued or on the bus used to wait a round trip for it, or a whole deadline from a radio that
                                            // never answered. So while a read is in the way, callers' requests are taken off the channel
                                            // early, into here, in order; when one is a PTT write the read is given up and the PTT goes
                                            // next. Every other request keeps its place behind the read, as before.
    let mut early: std::collections::VecDeque<CivRequest> = std::collections::VecDeque::new();

    // ⭐ A RADIO SWITCHED OFF AND ON AGAIN FORGETS ITS WAVEFORM OUTPUT, and when the port stays
    // open through it (the USB bridge stays enumerated) this engine never restarts, so the scope
    // enable latched in `scope_sent` would never go out again: a scope that stays dark until
    // Nexus is restarted. So the engine notices the radio going away (a request unanswered after
    // `gone_after` of total silence) and, on the first frame the radio sends after that, re-arms
    // a WANTED scope once. One lost reply from a talking radio is not "gone", an unwanted scope
    // is sent nothing, and nothing is written into the silence.
    let gone_after = RADIO_GONE_AFTER.max(deadline * 3);
    let mut last_heard = Instant::now();
    let mut last_byte = Instant::now(); // …of anyone's, an echo's too
    let mut radio_gone = false;
    let mut buf = [0u8; 512];
    let mut stopped = false; // left because the owner stopped us, not because the port died
    loop {
        if stop.load(Ordering::Relaxed) {
            stopped = true;
            break;
        }
        // Keep the radio's waveform-output state in sync with the wanted flag.
        let want_scope = scope_enabled.load(Ordering::Relaxed);
        if !want_scope {
            if scope_sent != Some(false) {
                // On a shared bus the OFF is never sent ([`CivEngine::start_on_bus`]).
                if !shared {
                    for f in scope_stream_frames(radio_addr, false) {
                        internal.push_back(CivRequest {
                            frame: f,
                            expect: Expect::Ack,
                            reply_to: None,
                            unless: None,
                        });
                    }
                }
                scope_sent = Some(false);
            }
        } else if scope_sent != Some(true) && !scope_reading && Instant::now() >= scope_read_at {
            internal.push_back(CivRequest {
                frame: scope_status_read(radio_addr),
                expect: Expect::Reply {
                    cmd: 0x27,
                    sub: Some(0x10),
                },
                reply_to: Some(scope_read_tx.clone()),
                unless: None,
            });
            scope_reading = true;
        }
        if let Ok(answer) = scope_read_rx.try_recv() {
            scope_reading = false;
            let off = matches!(&answer, Ok(f) if f.data.get(1) == Some(&0x00));
            radio_scope_off.store(off, Ordering::Relaxed);
            if off {
                scope_read_at = Instant::now() + SCOPE_RECHECK;
            } else if scope_enabled.load(Ordering::Relaxed) {
                // Still wanted (an over may have started while the read was out).
                for f in scope_stream_frames(radio_addr, true) {
                    internal.push_back(CivRequest {
                        frame: f,
                        expect: Expect::Ack,
                        reply_to: None,
                        unless: None,
                    });
                }
                scope_sent = Some(true);
            }
        }
        // A PTT write waiting gives up a scope read in its way (`early`, above).
        //
        // ⛔ AND A METER QUESTION THE RADIO IS LATE TO ANSWER, as a stop does, before its unkey is
        // here: a radio that did not answer its SWR meter held every unkey for the whole deadline.
        let late_meter = pending.as_ref().filter(|(r, until, _)| {
            let asked = *until - deadline;
            r.frame.cmd == 0x15 && asked.max(last_byte).elapsed() >= METER_GIVES_WAY_AFTER
        });
        let metering = late_meter.is_some();
        let stopped = late_meter.is_some_and(|(r, ..)| r.unless.as_ref().is_some_and(|u| u()));
        if scope_reading || metering {
            while let Ok(req) = rx.try_recv() {
                early.push_back(req);
            }
            if stopped || early.iter().any(|r| is_ptt_write(&r.frame)) {
                let on_the_bus = pending
                    .as_ref()
                    .is_some_and(|(r, ..)| metering || r.frame == scope_read);
                if on_the_bus {
                    // Its answer may still come; remembered so that a late `FA` from it can never
                    // be taken for the PTT's own answer ([`Unanswered`]). A late `27 10` reply
                    // answers nothing else: only this read expects it. Nor does a late meter: a
                    // radio answers in order, so it comes before the answer to the PTT write. (Whoever
                    // asked hears "no answer" at once: `reply_to` is dropped here.)
                    let (req, ..) = pending.take().unwrap();
                    if unanswered.len() >= UNANSWERED_MAX {
                        unanswered.pop_front();
                    }
                    unanswered.push_back(Unanswered {
                        frame: req.frame,
                        expect: req.expect,
                        until: Instant::now() + gone_after,
                    });
                }
                internal.retain(|r| r.frame != scope_read);
                if std::mem::take(&mut scope_reading) {
                    // Asked again only once the over is well under way, when a keyed state no
                    // longer wants the stream: never in the moments around a key.
                    scope_read_at = Instant::now() + SCOPE_RECHECK;
                }
                super::diag::note(
                    "CivEngine: a stop or a PTT write came, the read in its way is given up",
                );
            }
        }
        // Start the next queued request when idle (housekeeping first, then callers).
        if pending.is_none() {
            let next = internal
                .pop_front()
                .or_else(|| early.pop_front())
                .map(Ok)
                .unwrap_or_else(|| {
                    rx.try_recv().map_err(|e| match e {
                        mpsc::TryRecvError::Empty => false,
                        mpsc::TryRecvError::Disconnected => true,
                    })
                });
            match next {
                Ok(req) if req.unless.as_ref().is_some_and(|unless| unless()) => {
                    req.resolve(Err(CivError::Nak));
                }
                Ok(req) => {
                    // A transient write stall (USB hiccup) fails THIS REQUEST, never the
                    // engine — killing the engine over one stall would take down all
                    // native CAT including the ability to unkey a keyed radio.
                    match write_frame(&mut io, &req.frame) {
                        WriteOutcome::Ok => {
                            pending = Some((req, Instant::now() + deadline, false));
                        }
                        WriteOutcome::Transient => {
                            req.resolve(Err(CivError::Timeout));
                        }
                        WriteOutcome::Fatal => {
                            req.resolve(Err(CivError::Gone));
                            break; // port gone for real
                        }
                    }
                }
                Err(true) => break, // all handles dropped
                Err(false) => {}
            }
        }
        // Read whatever arrived (short timeout keeps the loop responsive).
        let frames = match io.read(&mut buf) {
            Ok(0) => {
                // A pipe-like fake returns Ok(0) at EOF; a serial port never does. Treat
                // as "no data" so tests can drain, but yield so we don't spin.
                std::thread::sleep(Duration::from_millis(1));
                Vec::new()
            }
            Ok(n) => {
                last_byte = Instant::now();
                super::diag::log(super::diag::Dir::Rx, &buf[..n]);
                splitter.push(&buf[..n])
            }
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
                ) =>
            {
                Vec::new()
            }
            Err(_) => break, // hard I/O error — port unplugged
        };
        for f in frames {
            if f.from == radio_addr {
                last_heard = Instant::now();
                if std::mem::take(&mut radio_gone) {
                    if scope_sent == Some(true) {
                        super::diag::note("CivEngine: the radio is back, re-enabling its scope");
                        scope_sent = None;
                    }
                    scope_read_at = Instant::now(); // a scope found off is asked about at once
                }
            }
            // Scope WAVEFORM frames go to the assembler, never to request matching.
            //
            // ⚠️ THE SUB-COMMAND IS PART OF THE TEST, and leaving it out meant NO `27`-family READ
            // could ever resolve. `27 00` is the waveform (`parse_waveform` requires data[0]==0x00);
            // `27 14`, `27 15` and the rest are ordinary command replies. This arm used to swallow
            // EVERY `27` frame and `continue`, so a reply to a scope read never reached request
            // matching and `Expect::Reply { cmd: 0x27, .. }` was unsatisfiable by construction.
            // Nothing noticed because every `27` call in the tree writes and expects an Ack (`FB`),
            // which is a different command byte and slipped past. Found while adding the first
            // `27` READ — the scope centre/fixed mode, so a refused span stops being explained by
            // a guess.
            if f.cmd == 0x27 && f.data.first() == Some(&0x00) {
                if let Some(sweep) = assembler.push(&f) {
                    if let Ok(mut q) = scope_row.lock() {
                        q.push(sweep); // every sweep, in order; a full queue drops its oldest
                    }
                }
                continue;
            }
            // Everything else refreshes the live state (replies AND transceive pushes).
            if let Ok(mut s) = state.lock() {
                s.apply(&f, model);
            }
            // Resolve the in-flight request if this frame answers it, unless it is an `FB`/`FA`
            // that may be another frame's late answer, which proves nothing ([`Unanswered`]).
            //
            // ⛔ An `FB`/`FA` is an answer of the radio's only when it comes FROM the radio and is
            // addressed TO this controller. Another controller on the bus (a second program on an
            // IC-7300's remote jack with "CI-V USB Port: Link to [REMOTE]") gets its own acks on
            // the same wire; taken as ours they answered whatever was pending. Hamlib drops a
            // frame from an address it does not know (Hamlib 4.6.5 `rigs/icom/frame.c`).
            let ack = f.is_ack() || f.is_nak();
            if ack && (f.from != radio_addr || f.to != super::frame::CONTROLLER) {
                continue;
            }
            let late = late_answer_of(&mut unanswered, &f);
            if let Some((req, _, doubtful)) = &mut pending {
                if let Some(result) = resolves(req.expect, &f) {
                    let another_frames = late.is_some_and(|earlier| earlier != req.frame);
                    if another_frames && ack {
                        *doubtful = true;
                    } else {
                        let (req, ..) = pending.take().unwrap();
                        req.resolve(result);
                    }
                }
            }
        }
        // Fail a request the radio never answered.
        if let Some((_, deadline, _)) = &pending {
            if Instant::now() > *deadline {
                // An answer that may have been another frame's was no answer ([`Unanswered`]).
                let (req, _, doubtful) = pending.take().unwrap();
                // On a shared bus its answer may still come, for as long as a radio that is
                // there answers; elsewhere nothing is remembered, as it always was. Not when a
                // doubtful one came: that one may have been its own, and waiting for another
                // would make each next request's answer this one's in turn, for good.
                if shared && !doubtful {
                    if unanswered.len() >= UNANSWERED_MAX {
                        unanswered.pop_front();
                    }
                    unanswered.push_back(Unanswered {
                        frame: req.frame.clone(),
                        expect: req.expect,
                        until: Instant::now() + gone_after,
                    });
                }
                req.resolve(Err(CivError::Timeout));
                if last_heard.elapsed() >= gone_after {
                    radio_gone = true;
                }
            }
        }
    }
    // Fail everything still queued so callers unblock immediately.
    if let Some((req, ..)) = pending.take() {
        req.resolve(Err(CivError::Gone));
    }
    // ⛔ TX SAFETY: STOPPED WITH A KEY-UP STILL QUEUED, WRITE IT ONCE ON THE WAY OUT. A daemon's
    // teardown queues its safety key-up and waits for it (`CivDaemon`'s Drop: 4 × the deadline +
    // 100 ms); when the engine is held past that wait (requests ahead of it the radio never
    // answered, a stalled thread) the owner stops it with the key-up still here, and it used to be
    // answered `Gone` and never written: a keyed radio left keyed, at the moment CAT is struggling.
    // Only that exact frame, only once, ONE attempt bounded by the port's own timeout, and no reply
    // awaited. Everything else queued is answered `Gone` unwritten, as before, so nothing on the
    // way out can key the radio or wait on it.
    let mut key_up = stopped.then(|| super::commands::set_ptt(radio_addr, false));
    while let Some(req) = early.pop_front().or_else(|| rx.try_recv().ok()) {
        if key_up.as_ref() == Some(&req.frame) {
            key_up = None;
            super::diag::note("CivEngine stopped, key-up still queued: sending it on the way out");
            let bytes = req.frame.to_bytes();
            super::diag::log(super::diag::Dir::Tx, &bytes);
            let _ = io.write_all(&bytes).and_then(|_| io.flush());
        }
        req.resolve(Err(CivError::Gone));
    }
    alive.store(false, Ordering::Relaxed);
}

/// The in-memory fake IC-9700 the engine + daemon tests drive — kept out of `mod tests`
/// so the broker's end-to-end test reuses it.
#[cfg(test)]
pub(crate) mod tests_support {
    use super::super::frame::{bcd_to_freq, freq_to_bcd, Frame, CONTROLLER};
    use std::collections::VecDeque;
    use std::io::{self, Read, Write};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    /// See [`Regs::split_fault`].
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum SplitFault {
        None,
        /// The split off is refused.
        RefusesOff,
        /// …or said to be done, and is not.
        StaysOn,
        /// The state cannot be read: no answer, or `FA`.
        ReadLost,
        ReadRefused,
        /// A split on is taken, and its answer lost.
        OnLost,
    }

    /// The fake rig's REGISTER FILE, shared out via [`FakeRadio::regs`] so a
    /// test can assert what the wire ACTUALLY did after the radio has been
    /// moved into the engine. Models the IC-9700's dual-band reality: Main and
    /// Sub each hold a frequency and a mode; `07 D0/D1` moves the selection;
    /// `03/05/04/06` act on the SELECTED band; and — deliberately — `25 01`
    /// writes the unselected VFO *of the current band*, a register nothing else
    /// reads, because that is exactly where the parity batch's uplink went.
    #[derive(Debug)]
    pub struct Regs {
        pub main_hz: u64,
        pub sub_hz: u64,
        /// Selected band: false = Main, true = Sub (`07 D0`/`07 D1`).
        pub sel_sub: bool,
        /// Satellite mode (`16 5A`) — TX fixed on Sub, full duplex.
        pub satmode: bool,
        /// Same-band A/B split (`0F 01`) — cross-band on a 9700 is NOT this.
        pub split: bool,
        /// The unselected VFO of the CURRENT band (`25 01`). See above.
        pub unselected_hz: u64,
        /// VFO B is selected (`07 01`): the two VFOs of the band above have changed places.
        pub vfo_b: bool,
        /// Where the radio transmitted at each PTT on (`1C 00 01`): the Sub in satellite mode, the
        /// unselected VFO in split, else the selected one.
        pub keyed_hz: Vec<u64>,
        /// CI-V mode bytes per band (`06` on the selected band).
        pub main_mode: u8,
        pub sub_mode: u8,
        /// The mode of the UNSELECTED VFO of the current band (`26 01`) — its
        /// OWN register, which is the whole point: `06` cannot reach it, so a
        /// split TX VFO keeps whatever mode was last put here.
        pub unselected_mode: u8,
        /// DATA mode (`1A 06`) — the rear-jack/soundcard flag that turns USB into USB-D and
        /// FM into FM-D. Separate from the mode byte on a real Icom, and separate here, which
        /// is the whole point: "FM" and "FM-D" differ ONLY in this bit.
        pub data_mode: bool,
        /// THE SELECTED IF FILTER, FIL1–FIL3 (`01`–`03`), of Main's mode — the byte a `04` read,
        /// a `1A 06` read and a by-name `26 00` read carry after the mode. A mode write that names
        /// a filter selects it; one that skips the byte selects [`DEFAULT_FIL`], which is the
        /// whole of issue #417: "Filter setting (2) can be skipped with command 01 and 06. In
        /// that case, … the default filter setting of the operating mode is automatically
        /// selected with command 06" (IC-7300 Full Manual A7292-4EX-12, p. 19-9; the IC-7610,
        /// IC-9700 and IC-7300MK2 guides say the same of `06` and of a `26` with both bytes
        /// skipped). ONE register, not one per mode or per band: a real Icom keeps a selection
        /// per mode, and this fixture models only what a write leaves selected.
        pub fil: u8,
        /// NAK `16 5A` like a single-band rig (IC-7300) — honest "no such mode".
        pub no_satmode: bool,
        /// Fault injection — NAK the next N Main selects (`07 D0`): the
        /// failed-restore case, which strands the selection on Sub.
        pub nak_main_select: u32,
        /// Fault injection — NAK the next N `16 5A` SETs (a satmode change
        /// the rig refuses to take).
        pub nak_satmode_set: u32,
        /// Fault injection — swallow the next N `16 5A` READ replies: a lost
        /// CI-V reply (the request times out while the rig's state stands).
        pub drop_satmode_reads: u32,
        /// Fault injection — what is wrong with the A/B split's command (`0F`).
        pub split_fault: SplitFault,
        /// Scope CENTER/FIXED position (`27 14`): false = Center, true = Fixed. Modelled so a
        /// scope SPAN (`27 15`) can be REFUSED — issue #275 reports an IC-7300 rejecting a span
        /// while its scope is in Fixed mode, and a fixture that acks everything cannot exercise
        /// what Nexus does with a refusal. The rule here is the field report's, not a reading of
        /// Icom's CI-V document; what the tests assert is the handling of a NAK.
        pub scope_fixed: bool,
        /// Scope SWEEP SPEED (`27 1A`): `00` FAST, `01` MID, `02` SLOW (IC-9700 CI-V Reference
        /// Guide A7508-3EX-2, printed p. 25). Answered to a read; Nexus never writes it.
        pub scope_speed: u8,
        /// The SCOPE itself, on or off at the radio (`27 10`, `00` OFF / `01` ON): the screen
        /// the operator picked. Answered to a read as `27 10 <00|01>` and set by a write, so a
        /// test can tell whether Nexus switched the operator's scope on behind their back.
        pub scope_on: bool,
        /// Fault injection — the next N scope status READS (`27 10`) are answered NG (`FA`): a
        /// radio that cannot say.
        pub nak_scope_reads: u32,
        /// Fault injection — the next N scope status READS (`27 10`) get no answer at all.
        pub drop_scope_reads: u32,
        /// ATTENUATOR (`0x11`) — THE RAW WIRE BYTE, not a decoded dB, deliberately. The
        /// real register is BCD decibels, so a fixture that decoded on the way in would
        /// accept a raw-hex encoder and hand a test back the number it asked for: 12 dB
        /// would store 12 whether the wire said `0x12` or `0x0c`. Keeping the byte makes
        /// the encoding itself assertable.
        pub att_raw: u8,
        /// THE `0x16` REGISTER FILE, sub-command → its byte. One map rather than a field
        /// per control, because that is what the family is on a real Icom: NB (`22`), NR
        /// (`40`), ANF (`41`), COMP (`44`), MON (`45`), VOX (`46`), MN (`48`), the PREAMP
        /// selector (`02`) and AGC (`12`) are all "read the sub-command, write the
        /// sub-command plus a byte".
        ///
        /// ⚠️ It holds a BYTE, not a bool. Most of these are on/off, but the preamp is a
        /// 3-state POSITION and AGC is a speed enum, and a fixture that stored `bool` would
        /// quietly turn "select preamp 2" into "preamp on" — and then read back a 1 where
        /// the radio would have said 2. Satellite mode (`5A`) keeps its own field above: it
        /// has fault injection this map has no place for.
        pub funcs: std::collections::BTreeMap<u8, u8>,
        /// THE `0x14` LEVEL FILE, sub-command → the level as 0..255, decoded from the
        /// 2-byte BCD the wire carries: RFPOWER (`0A`), MICGAIN (`0B`), NR (`06`), COMP
        /// (`0E`), MONITOR_GAIN (`15`), AF/RF/SQL (`01`/`02`/`03`).
        ///
        /// ⚠️ THE BCD IS DECODED HERE BY HAND, on purpose. Calling the encoder's own
        /// [`super::super::commands`] helper would make every round trip tautological — a
        /// transposed nibble would encode and decode symmetrically and the test would pass.
        /// A second, independent implementation is what makes the read-back evidence.
        pub levels: std::collections::BTreeMap<u8, u16>,
        /// ⭐ THE SUB BAND'S OWN RECEIVE REGISTERS. `levels`, `funcs`, `att_raw` and
        /// `smeter_raw` above are the MAIN band's; these are the Sub's. Two files, not one,
        /// because a single register file cannot tell "the command acted on Main" from
        /// "it acted on Sub" — a read would come back with the same number either way.
        ///
        /// A plain (unaddressed) `0x14`/`0x15 02`/`0x11`/`0x16` command acts on the band
        /// that is SELECTED when it arrives (`sel_sub`); a band-directed one (`29 <band>
        /// …`) on the band it names. ⚠️ That the IC-9700 applies these to its selected band
        /// is this fixture's MODEL, taken from Icom's own wording ("Some functions can only
        /// be applied to the selected band", IC-9700 Basic Manual, "Selecting the Main and
        /// Sub bands") — not a bench measurement. NEEDS-BENCH, like everything here.
        pub sub_levels: std::collections::BTreeMap<u8, u16>,
        pub sub_funcs: std::collections::BTreeMap<u8, u8>,
        pub sub_att_raw: u8,
        /// Raw 0..255 S-meter per band (`15 02`). Main defaults to 120 (S9, what every
        /// existing test expects); Sub to a DIFFERENT value, so a reading taken from the
        /// wrong receiver is visible by its number rather than by luck.
        pub smeter_raw: u16,
        pub sub_smeter_raw: u16,
        /// Raw 0..255 Po (forward power) meter, `15 11`. Zero by default: a radio not
        /// transmitting.
        pub po_raw: u16,
        /// Raw 0..255 SWR, ALC and COMP meters (`15 12`, `15 13`, `15 14`), one value for all
        /// three. `None` by default: the fixture refuses them, as it always has.
        pub tx_meters_raw: Option<u16>,
        /// Fault injection: the next N SWR reads (`15 12`) get no answer.
        pub drop_swr: u32,
        /// Does this radio answer Icom's BAND-DIRECTED command `29` ("regardless of
        /// active/inactive the Main or Sub band, you can directly specify the Main or Sub
        /// band", IC-7610 CI-V Reference Guide A7380-7EX-4, p. 9)? True only at the IC-7610's
        /// address: the IC-9700's reference (A7508-3EX-4) has no command `29` at all, so
        /// at `0xA2` the fixture refuses it the way that table says the rig would.
        pub cmd29: bool,
        /// Does this radio read and write a band's dial and mode BY NAME — `25 <band>` /
        /// `26 <band>` with `00` = MAIN and `01` = SUB, whichever band is selected (IC-7610 CI-V
        /// Reference Guide A7380-7EX-4, p. 13)? True only at the IC-7610's address. The
        /// IC-9700's `25`/`26` name the SELECTED or UNSELECTED VFO instead (A7508-3EX-4,
        /// p. 24): of its reads only `26 00` (the selected VFO's mode) is modelled — the rest are
        /// NAKed, because nothing sends them — and its `25 01` / `26 01` writes land in the
        /// unselected-VFO registers.
        pub dial_by_band: bool,
        /// Does this radio send its dial in 12 digits (6 bytes) on its 10 GHz band — "When the
        /// 10 GHz band is selected, the number of digits is 12 (1 ~ 6) from 100 GHz to 1 Hz"
        /// (IC-905 CI-V Reference Guide A7711-9EX-2, PDF p. 17)? True only at the IC-905's
        /// address; see [`dial_field`].
        pub ten_ghz_12_digits: bool,
        /// Fault injection — swallow the next N by-name dial/mode READ replies (`25`/`26`
        /// above): a lost CI-V reply, so the read times out while the rig's state stands.
        pub drop_dial_reads: u32,
        /// Fault injection — swallow the next N mode READ replies (`04`), the same way.
        pub drop_mode_reads: u32,
        /// The dials this radio TAKES on a `05` write, Hz inclusive. Empty (the default) takes
        /// every dial, which is what every existing test expects. Otherwise a dial outside them
        /// is answered NG (`FA`) and the radio stays where it was: this fixture's model of a
        /// radio asked for a frequency it cannot tune, not a bench measurement.
        pub covers_hz: Vec<(u64, u64)>,
        /// Fault injection — the next N `05` dial WRITES get no answer at all, neither the ack
        /// nor NG, and the radio stays where it was: a radio that went silent, or a frame lost
        /// on the bus. The write times out, which is not a refusal.
        pub drop_dial_writes: u32,
        /// Fault injection — the next N mode WRITES get no answer at all, and the radio stays as
        /// it was: `06`, a by-name `26` carrying a mode, and the DATA flag `1A 06` with a value,
        /// each frame one write (`M PKTUSB` is two). A radio that went quiet, which is not a
        /// refusal.
        pub drop_mode_writes: u32,
        /// Fault injection — the next N mode writes, the same frames, are answered NG (`FA`) and
        /// the radio stays as it was: this fixture's model of a radio refusing a mode, not a bench
        /// measurement.
        pub nak_mode_writes: u32,
        /// Fault injection — the next N DATA-flag writes (`1A 06` with a value) alone get no
        /// answer, and the flag stays as it was; the mode frame before one is answered as ever.
        pub drop_data_writes: u32,
        /// Fault injection — the next N DATA-flag writes alone are answered NG (`FA`).
        pub nak_data_writes: u32,
        /// Fault injection — the next N split writes get no answer at all, and nothing changes:
        /// `0F 00`/`0F 01`, and the unselected VFO's dial (`25 01`) and mode (`26 01`) with a value
        /// on a radio that does not name its bands (`dial_by_band`). A radio that went quiet, which
        /// is not a refusal.
        pub drop_split_writes: u32,
        /// Fault injection — the next N split writes, the same frames, are answered NG (`FA`).
        pub nak_split_writes: u32,
        /// Fault injection — the next N READS of the unselected VFO (`25 01`, `26 01` with no
        /// value) get no answer.
        pub drop_vfo_b_reads: u32,
        /// Fault injection — the next N of the same reads are answered NG (`FA`).
        pub nak_vfo_b_reads: u32,
        /// Fault injection — the next N PTT writes (`1C 00 <on>`) get no answer at all: a radio
        /// that may have keyed and whose ack was lost. Otherwise this fixture answers PTT NG, as
        /// it answers every command it does not script.
        pub drop_ptt_writes: u32,
        /// Ack PTT writes (`1C 00 <on>`) instead of answering them NG: a radio that keys.
        pub ack_ptt: bool,
        /// Fault injection — the next N CAT CW text frames (`17 <text>`, not the `17 FF` stop) are
        /// answered NG (`FA`): a radio that refused the send.
        pub nak_cw_writes: u32,
        /// Answer the combined tone setting (`16 5D`) NG: a radio that does not have it.
        pub nak_tone_mode: bool,
        /// Fault injection — the next N `26` READS are answered NG (`FA`). The IC-9700 answers
        /// every `26` that way in satellite mode ("In the satellite mode, 'FA' (NG) is returned",
        /// A7508-3EX-4, command 26).
        pub nak_band_mode_reads: u32,
        /// `26 00` reads the MAIN band's selected VFO whatever band is selected, as the IC-9700
        /// guide marks `26` "(Only MAIN band)" (A7508-3EX-4). Off by default: the other radios
        /// that read `26 00` have one band, and the existing scenes were written without it.
        pub band_mode_main_only: bool,
        /// Fault injection — the radio is SWITCHED OFF (or its CI-V lead is out): every frame
        /// still goes out on the bus and is logged, and nothing answers any of them. Unlike
        /// [`FakeRadio::mute`] it can be thrown after the radio is handed to a daemon.
        pub off: bool,
        /// THE IF FILTER WIDTH (`1A 03`) per band — THE RAW WIRE BYTE, like [`Self::att_raw`], so
        /// a test reads the encoding itself: code 22 (1.8 kHz) is `0x22`, and a binary encoder's
        /// `0x16` would sit here as exactly that. Main defaults to `0x28` (code 28, 2.4 kHz SSB).
        /// Refused (NAK) while the band's mode is FM: no CI-V reference this daemon drives has an
        /// FM row in its width table (IC-9700 A7508-3EX-4 p. 16). That the radio NAKs rather than
        /// ignoring it is this fixture's MODEL, not a measurement — NEEDS-BENCH.
        pub filter_raw: u8,
        pub sub_filter_raw: u8,
        /// Fault injection — NAK the next N `1A 03` commands, read or write.
        pub nak_filter_width: u32,
        /// Fault injection — the next N `1A 03` WRITES (a width byte) get no answer at all, and the
        /// width stays as it was; a read of it is answered as ever. A radio that answers reads but
        /// not that write, which is not a refusal.
        pub drop_filter_width_writes: u32,
        /// Run as each `1A 03` arrives, ahead of its answer: what a test does while one is on its way.
        pub on_filter_width: Option<OnCommand>,
        /// Fault injection — the next N READS that act on the Sub band (`03`, `04`, `14 …`,
        /// `15 02` with no value, plain with the Sub selected or named by `29 01`) get no
        /// answer: a radio gone quiet inside a Sub read. Selection commands answer as ever.
        pub drop_sub_reads: u32,
        /// Fault injection — the next N Sub selects (`07 D1`) TAKE (the band is selected) but
        /// get no answer: the one fault in which a select reads as failed and has landed.
        pub drop_sub_select: u32,
        /// Fault injection — the next N Main selects (`07 D0`) get no answer and do not take: a
        /// radio gone dead inside a Sub window, its hand-back unanswered.
        pub drop_main_select: u32,
        /// THE `1A 05` MENU, item → its one data byte. A read of an item held here is answered
        /// `1A 05 <item> <value>`; a read of any other item is refused (`FA`), the way a radio
        /// answers an item its menu does not have. A write is stored, so a test that must see
        /// none can look at [`Self::wire`].
        pub menus: std::collections::BTreeMap<[u8; 2], u8>,
        /// Which band each command ACTED on, in arrival order: `(on_sub, cmd, data)`. A
        /// `29`-wrapped command is recorded UNWRAPPED, under the band it named; every other
        /// command under the selection at the moment it arrived. This is the witness for
        /// "the command acted on Main" — `log` below says what was SENT, this says where
        /// it LANDED.
        pub acted: Vec<(bool, u8, Vec<u8>)>,
        /// Every controller frame exactly as it arrived on the wire, `FE FE … FD`. The
        /// byte-for-byte witness the single-receiver identity test compares against.
        pub wire: Vec<Vec<u8>>,
        /// Every command frame received, as (cmd, data) — lets a test assert a
        /// verb was NOT sent (e.g. "no `0F` under the satellite-mode contract").
        pub log: Vec<(u8, Vec<u8>)>,
    }

    /// The (command, sub-command) pairs Icom's IC-7610 CI-V Reference Guide (A7380-7EX-4,
    /// Sep. 2025, pp. 3–4 and 8) marks "Command 29 supported", for the band-directed
    /// handler below. `None` = a command with no sub-command, whose whole data is the value
    /// (the attenuator, `11`).
    ///
    /// ⚠️ Deliberately a SECOND transcription, typed separately from the broker's table in
    /// `commands`: a fixture that asked the code under test which commands it may wrap
    /// would agree with any mistake that code made.
    /// The filter a mode write that skips its filter byte leaves selected ([`Regs::fil`]). Icom
    /// says only "the default filter setting of the operating mode"; FIL2 is what issue #417's
    /// IC-7300 landed on, so FIL2 is this fixture's model — not a bench measurement.
    pub const DEFAULT_FIL: u8 = 0x02;

    const IC7610_CMD29: &[(u8, Option<u8>)] = &[
        (0x11, None),
        (0x12, Some(0x00)),
        (0x12, Some(0x01)),
        (0x14, Some(0x01)),
        (0x14, Some(0x02)),
        (0x14, Some(0x03)),
        (0x14, Some(0x05)),
        (0x14, Some(0x06)),
        (0x14, Some(0x07)),
        (0x14, Some(0x08)),
        (0x14, Some(0x0D)),
        (0x14, Some(0x12)),
        (0x14, Some(0x13)),
        (0x15, Some(0x01)),
        (0x15, Some(0x02)),
        (0x15, Some(0x05)),
        (0x15, Some(0x07)),
        (0x16, Some(0x02)),
        (0x16, Some(0x12)),
        (0x16, Some(0x22)),
        (0x16, Some(0x32)),
        (0x16, Some(0x40)),
        (0x16, Some(0x41)),
        (0x16, Some(0x42)),
        (0x16, Some(0x43)),
        (0x16, Some(0x48)),
        (0x16, Some(0x4E)),
        (0x16, Some(0x4F)),
        (0x16, Some(0x53)),
        (0x16, Some(0x56)),
        (0x16, Some(0x57)),
        (0x16, Some(0x65)),
        (0x1A, Some(0x03)),
        (0x1A, Some(0x04)),
        (0x1A, Some(0x09)),
        (0x1A, Some(0x0A)),
        (0x1B, Some(0x00)),
        (0x1B, Some(0x01)),
    ];

    /// What the fake radio does with ONE command — `cmd` + `data` acting on the Main band
    /// (`on_sub` false) or the Sub band. A plain frame acts on whichever band is selected when
    /// it arrives; a band-directed one ([`band_directed`]) on the band it names. Returns the
    /// reply to send: `None` = ack, `Some((0xFA, _))` = NAK, [`SILENT`] = say nothing.
    fn act(r: &mut Regs, cmd: u8, data: &[u8], on_sub: bool) -> Option<(u8, Vec<u8>)> {
        r.acted.push((on_sub, cmd, data.to_vec()));
        // See `Regs::drop_data_writes` and `Regs::nak_data_writes`.
        let data_write = cmd == 0x1A && data.first() == Some(&0x06) && data.len() > 1;
        if data_write && r.drop_data_writes > 0 {
            r.drop_data_writes -= 1;
            return Some((SILENT, Vec::new()));
        }
        if data_write && r.nak_data_writes > 0 {
            r.nak_data_writes -= 1;
            return Some((0xFA, Vec::new()));
        }
        if cmd == 0x1C && data == [0x00, 0x01] {
            r.keyed_hz.push(match (r.satmode, r.split) {
                (true, _) => r.sub_hz,
                (_, true) => r.unselected_hz,
                _ => r.main_hz,
            });
        }
        // See `Regs::drop_ptt_writes`.
        if cmd == 0x1C && data.first() == Some(&0x00) && data.len() > 1 && r.drop_ptt_writes > 0 {
            r.drop_ptt_writes -= 1;
            return Some((SILENT, Vec::new()));
        }
        if cmd == 0x1C && data.first() == Some(&0x00) && data.len() > 1 && r.ack_ptt {
            return None;
        }
        if cmd == 0x16 && data.first() == Some(&0x5D) && r.nak_tone_mode {
            return Some((0xFA, Vec::new()));
        }
        // See `Regs::nak_cw_writes`.
        if cmd == 0x17 && data != [0xFF] && r.nak_cw_writes > 0 {
            r.nak_cw_writes -= 1;
            return Some((0xFA, Vec::new()));
        }
        // See `Regs::drop_vfo_b_reads` and `Regs::nak_vfo_b_reads`.
        if (cmd == 0x25 || cmd == 0x26) && data == [0x01] {
            if r.drop_vfo_b_reads > 0 {
                r.drop_vfo_b_reads -= 1;
                return Some((SILENT, Vec::new()));
            }
            if r.nak_vfo_b_reads > 0 {
                r.nak_vfo_b_reads -= 1;
                return Some((0xFA, Vec::new()));
            }
        }
        // See `Regs::drop_split_writes` and `Regs::nak_split_writes`.
        let split_write = match cmd {
            0x0F => matches!(data, [0x00 | 0x01]),
            0x25 | 0x26 => !r.dial_by_band && data.first() == Some(&0x01) && data.len() > 1,
            _ => false,
        };
        if split_write && r.drop_split_writes > 0 {
            r.drop_split_writes -= 1;
            return Some((SILENT, Vec::new()));
        }
        if split_write && r.nak_split_writes > 0 {
            r.nak_split_writes -= 1;
            return Some((0xFA, Vec::new()));
        }
        // See `Regs::drop_mode_writes` and `Regs::nak_mode_writes`.
        let mode_write = match cmd {
            0x06 => true,
            0x26 => data.len() > 1,
            0x1A => data.first() == Some(&0x06) && data.len() > 1,
            _ => false,
        };
        if mode_write && r.drop_mode_writes > 0 {
            r.drop_mode_writes -= 1;
            return Some((SILENT, Vec::new()));
        }
        if mode_write && r.nak_mode_writes > 0 {
            r.nak_mode_writes -= 1;
            return Some((0xFA, Vec::new()));
        }
        // See `Regs::drop_sub_reads`.
        let plain_read = match cmd {
            0x03 | 0x04 => data.is_empty(),
            0x14 => data.len() == 1,
            0x15 => data == [0x02],
            _ => false,
        };
        if plain_read && on_sub && r.drop_sub_reads > 0 {
            r.drop_sub_reads -= 1;
            return Some((SILENT, Vec::new()));
        }
        // See `Regs::nak_band_mode_reads`.
        if cmd == 0x26 && data.len() == 1 && r.nak_band_mode_reads > 0 {
            r.nak_band_mode_reads -= 1;
            return Some((0xFA, Vec::new()));
        }
        match (cmd, data.first().copied()) {
            (0x03, _) => {
                let hz = if r.sel_sub { r.sub_hz } else { r.main_hz };
                Some((0x03, dial_field(r, hz)))
            }
            (0x05, _) => {
                if r.drop_dial_writes > 0 {
                    r.drop_dial_writes -= 1;
                    return Some((SILENT, Vec::new()));
                }
                let hz = bcd_to_freq(data);
                if !r.covers_hz.is_empty()
                    && !r.covers_hz.iter().any(|(lo, hi)| (*lo..=*hi).contains(&hz))
                {
                    return Some((0xFA, Vec::new()));
                }
                if r.sel_sub {
                    r.sub_hz = hz;
                } else {
                    r.main_hz = hz;
                }
                None // ack
            }
            (0x04, _) if r.drop_mode_reads > 0 => {
                r.drop_mode_reads -= 1;
                Some((SILENT, Vec::new()))
            }
            (0x04, _) => {
                let m = if r.sel_sub { r.sub_mode } else { r.main_mode };
                Some((0x04, vec![m, r.fil]))
            }
            (0x06, _) => {
                let m = data[0];
                if r.sel_sub {
                    r.sub_mode = m;
                } else {
                    r.main_mode = m;
                }
                r.fil = data.get(1).copied().unwrap_or(DEFAULT_FIL);
                None
            }
            // [MAIN/SUB] band selection.
            (0x07, Some(0xD0)) => {
                if r.drop_main_select > 0 {
                    r.drop_main_select -= 1;
                    return Some((SILENT, Vec::new()));
                }
                if r.nak_main_select > 0 {
                    r.nak_main_select -= 1;
                    Some((0xFA, Vec::new()))
                } else {
                    r.sel_sub = false;
                    None
                }
            }
            (0x07, Some(0xD1)) => {
                r.sel_sub = true;
                if r.drop_sub_select > 0 {
                    r.drop_sub_select -= 1;
                    return Some((SILENT, Vec::new()));
                }
                None
            }
            (0x07, Some(v @ (0x00 | 0x01))) => {
                if r.vfo_b != (v != 0) {
                    r.vfo_b = !r.vfo_b;
                    std::mem::swap(&mut r.main_hz, &mut r.unselected_hz);
                    std::mem::swap(&mut r.main_mode, &mut r.unselected_mode);
                }
                None
            }
            // Same-band split / duplex — the 9700 accepts these.
            (0x0F, Some(v @ (0x00 | 0x01))) => {
                let on = v != 0;
                match r.split_fault {
                    SplitFault::RefusesOff if !on => return Some((0xFA, Vec::new())),
                    SplitFault::StaysOn if !on => return None,
                    _ => r.split = on,
                }
                (on && r.split_fault == SplitFault::OnLost).then(|| (SILENT, Vec::new()))
            }
            (0x0F, None) => Some(match r.split_fault {
                SplitFault::ReadLost => (SILENT, Vec::new()),
                SplitFault::ReadRefused => (0xFA, Vec::new()),
                _ => (0x0F, vec![u8::from(r.split)]), // the split, read
            }),
            (0x0F, _) => None, // duplex shift
            // A band's dial or mode BY NAME (`25 <band>` / `26 <band>`): the IC-7610's form, `00`
            // MAIN / `01` SUB whichever band is selected (A7380-7EX-4 p. 13). No value reads, and
            // the reply names the band back; a value writes that band. See [`Regs::dial_by_band`].
            (0x25 | 0x26, Some(band @ (0x00 | 0x01))) if r.dial_by_band => {
                let sub = band == 0x01;
                // Recorded under the band it NAMED, like a `29`-wrapped command — the entry
                // pushed above assumed the selection, which this command does not use.
                if let Some(last) = r.acted.last_mut() {
                    last.0 = sub;
                }
                match (cmd, data.len()) {
                    (_, 1) if r.drop_dial_reads > 0 => {
                        r.drop_dial_reads -= 1;
                        Some((SILENT, Vec::new()))
                    }
                    (0x25, 1) => {
                        let mut d = vec![band];
                        d.extend_from_slice(&freq_to_bcd(if sub { r.sub_hz } else { r.main_hz }));
                        Some((0x25, d))
                    }
                    (0x26, 1) => {
                        let m = if sub { r.sub_mode } else { r.main_mode };
                        Some((0x26, vec![band, m, u8::from(r.data_mode), r.fil]))
                    }
                    (0x25, n) if n >= 6 => {
                        let hz = bcd_to_freq(&data[1..6]);
                        if sub {
                            r.sub_hz = hz;
                        } else {
                            r.main_hz = hz;
                        }
                        None // ack
                    }
                    // `26 <band> <mode> [<data> <filter>]`. A skipped DATA byte is "DATA OFF"
                    // (p. 13); the fixture keeps one DATA register, like the `1A 06` arm below,
                    // and one filter register ([`Regs::fil`]): a skipped filter byte is the
                    // mode's default filter.
                    (0x26, _) => {
                        if sub {
                            r.sub_mode = data[1];
                        } else {
                            r.main_mode = data[1];
                        }
                        r.data_mode = data.get(2).is_some_and(|&d| d != 0);
                        r.fil = data.get(3).copied().unwrap_or(DEFAULT_FIL);
                        None // ack
                    }
                    _ => Some((0xFA, Vec::new())), // a `25` with a short frequency
                }
            }
            // `26 00` READ where `26` names the SELECTED VFO rather than a band (IC-7300, IC-705,
            // IC-905, IC-7300MK2; the IC-9700's MAIN band): the selected band's mode, the DATA flag
            // and the filter, `26 00 <mode> <data> <filter>` (IC-7300 Full Manual A7292-4EX-12
            // p. 19-11). The daemon reads it to learn whether a mode write would change anything.
            (0x26, Some(0x00)) if data.len() == 1 => {
                let m = if r.sel_sub && !r.band_mode_main_only {
                    r.sub_mode
                } else {
                    r.main_mode
                };
                Some((0x26, vec![0x00, m, u8::from(r.data_mode), r.fil]))
            }
            // …and the WRITE, `26 00 <mode> <data> <filter>`: the same VFO's mode, DATA flag and
            // filter in one frame (IC-7300 Full Manual A7292-4EX-12 p. 19-11). A skipped DATA
            // byte is DATA OFF and a skipped filter the mode's default, as in the by-name arm.
            (0x26, Some(0x00)) => {
                if r.sel_sub && !r.band_mode_main_only {
                    r.sub_mode = data[1];
                } else {
                    r.main_mode = data[1];
                }
                r.data_mode = data.get(2).is_some_and(|&d| d != 0);
                r.fil = data.get(3).copied().unwrap_or(DEFAULT_FIL);
                None // ack
            }
            // The unselected VFO of the CURRENT band, read: `25 01` and `26 01` with no value.
            (0x25, Some(0x01)) if data.len() == 1 => {
                let mut d = vec![0x01];
                d.extend_from_slice(&freq_to_bcd(r.unselected_hz));
                Some((0x25, d))
            }
            (0x26, Some(0x01)) if data.len() == 1 => {
                Some((0x26, vec![0x01, r.unselected_mode, 0x00, DEFAULT_FIL]))
            }
            // The unselected VFO of the CURRENT band, written.
            (0x25, Some(0x01)) if data.len() >= 6 => {
                r.unselected_hz = bcd_to_freq(&data[1..]);
                None
            }
            // …and its MODE (`26 01 <mode> <data>`), a register of
            // its own. Separate from `main_mode`/`sub_mode` here for
            // the same reason it is separate on the radio: that is
            // exactly what made an unwritten TX VFO keep the last
            // pass's sideband.
            (0x26, Some(0x01)) if data.len() >= 2 => {
                r.unselected_mode = data[1];
                None
            }
            // Satellite mode: read (1-byte data) / set (2-byte data).
            (0x16, Some(0x5A)) if !r.no_satmode => match data.get(1) {
                Some(&v) => {
                    if r.nak_satmode_set > 0 {
                        r.nak_satmode_set -= 1;
                        Some((0xFA, Vec::new()))
                    } else {
                        r.satmode = v != 0;
                        None
                    }
                }
                None => {
                    if r.drop_satmode_reads > 0 {
                        r.drop_satmode_reads -= 1;
                        Some((SILENT, Vec::new()))
                    } else {
                        Some((0x16, vec![0x5A, u8::from(r.satmode)]))
                    }
                }
            },
            // DATA mode set (`1A 06 <on> <filter>`) / read (`1A 06`). A real
            // IC-7300/9700 answers both; without them this fake NAKed every
            // DATA-submode set, so `M PKTUSB`/`M PKTFM` could not be tested at
            // all against it — the daemon's `set_mode` requires the DATA ack.
            (0x1A, Some(0x06)) => match data.get(1) {
                Some(&on) => {
                    r.data_mode = on != 0;
                    // DATA on names its filter (`01`–`03`); DATA off carries `00`, no filter.
                    if let Some(&f @ 0x01..=0x03) = data.get(2) {
                        r.fil = f;
                    }
                    None // ack
                }
                None => Some((0x1A, vec![0x06, u8::from(r.data_mode), r.fil])),
            },
            // A MENU item (`1A 05 <item>` reads, `1A 05 <item> <value>` writes) — see
            // [`Regs::menus`].
            (0x1A, Some(0x05)) => match data {
                [_, hi, lo] => match r.menus.get(&[*hi, *lo]) {
                    Some(&v) => Some((0x1A, vec![0x05, *hi, *lo, v])),
                    None => Some((0xFA, Vec::new())),
                },
                [_, hi, lo, v] => {
                    r.menus.insert([*hi, *lo], *v);
                    None // ack
                }
                _ => Some((0xFA, Vec::new())),
            },
            // IF FILTER WIDTH (`1A 03`): a bare sub-command reads, one BCD byte writes — on the
            // band the command acts on, and never in FM (see [`Regs::filter_raw`]).
            (0x1A, Some(0x03)) => {
                if let Some(run) = &mut r.on_filter_width {
                    (run.0)();
                }
                if data.len() > 1 && r.drop_filter_width_writes > 0 {
                    r.drop_filter_width_writes -= 1;
                    return Some((SILENT, Vec::new()));
                }
                let fm = (if on_sub { r.sub_mode } else { r.main_mode }) == 0x05;
                if fm || r.nak_filter_width > 0 {
                    r.nak_filter_width = r.nak_filter_width.saturating_sub(1);
                    return Some((0xFA, Vec::new()));
                }
                let reg = if on_sub {
                    &mut r.sub_filter_raw
                } else {
                    &mut r.filter_raw
                };
                match data.get(1) {
                    Some(&v) => {
                        *reg = v;
                        None // ack
                    }
                    None => Some((0x1A, vec![0x03, *reg])),
                }
            }
            // S-meter, from the band the command acts on (Main S9 by default — see
            // [`Regs::smeter_raw`]).
            (0x15, Some(0x02)) => {
                let [hi, lo] = bcd2(if on_sub {
                    r.sub_smeter_raw
                } else {
                    r.smeter_raw
                });
                Some((0x15, vec![0x02, hi, lo]))
            }
            // The Po meter (`15 11`), one register for the radio: only Main transmits.
            (0x15, Some(0x11)) => {
                let [hi, lo] = bcd2(r.po_raw);
                Some((0x15, vec![0x11, hi, lo]))
            }
            (0x15, Some(0x12)) if r.drop_swr > 0 => {
                r.drop_swr -= 1;
                Some((SILENT, Vec::new()))
            }
            // SWR, ALC and COMP (`15 12/13/14`), only when a test gives them a value.
            (0x15, Some(sub @ 0x12..=0x14)) if r.tx_meters_raw.is_some() => {
                let [hi, lo] = bcd2(r.tx_meters_raw.unwrap_or(0));
                Some((0x15, vec![sub, hi, lo]))
            }
            // THE `0x14` LEVEL FAMILY — see [`Regs::levels`]. A bare
            // sub-command reads; a sub-command plus two BCD bytes writes.
            (0x14, Some(sub)) => {
                let file = if on_sub {
                    &mut r.sub_levels
                } else {
                    &mut r.levels
                };
                match (data.get(1), data.get(2)) {
                    (Some(&hi), Some(&lo)) => {
                        // Two decimal digits per byte, big-endian: `01 27` = 127.
                        let dig = |b: u8| {
                            let (h, l) = (b >> 4, b & 0x0F);
                            u16::from(if h > 9 { 0 } else { h }) * 10
                                + u16::from(if l > 9 { 0 } else { l })
                        };
                        file.insert(sub, dig(hi) * 100 + dig(lo));
                        None // ack
                    }
                    _ => {
                        let [hi, lo] = bcd2(file.get(&sub).copied().unwrap_or(0));
                        Some((0x14, vec![sub, hi, lo]))
                    }
                }
            }
            // ATTENUATOR (`0x11`): a bare frame reads, one payload byte writes.
            // The byte is stored and echoed UNTOUCHED — see [`Regs::att_raw`].
            (0x11, None) => Some((0x11, vec![if on_sub { r.sub_att_raw } else { r.att_raw }])),
            (0x11, Some(v)) => {
                if on_sub {
                    r.sub_att_raw = v;
                } else {
                    r.att_raw = v;
                }
                None // ack
            }
            // CW text (`17 …`, `17 FF` = stop), RIT / ΔTX (`21 00` offset, `21 01`/`21 02`
            // on-off), the repeater and TSQL tone frequencies (`1B 00`/`1B 01`) and the
            // duplex offset (`0D`): write-only here, and accepted, because a real IC-9700 takes
            // them (CI-V Reference Guide A7508-3EX-4, command table). Where each one LANDED is
            // what the tests read, and [`Regs::acted`] records that for every command.
            (0x17, _) | (0x21, _) | (0x1B, Some(0x00 | 0x01)) | (0x0D, _) => None,
            // THE REST OF THE `0x16` FAMILY — see [`Regs::funcs`]. Read is the
            // bare sub-command, write carries the byte after it, exactly as
            // satellite mode does above (and this arm sits AFTER it, so `5A`
            // keeps its own field and its fault injection).
            //
            // ⚠️ Keeping read and write apart is load-bearing, not tidiness: a
            // read swallowed as a write would set the register to the
            // sub-command's own value and answer nothing — switching the preamp
            // or the monitor to something nobody asked for, in the fixture that
            // is supposed to be the witness.
            // ⛔ `5A` NEVER reaches here. A rig configured `no_satmode` must
            // answer satellite mode with a NAK — an honest "this rig has no such
            // mode", which is the capability probe the 7300-family relies on.
            // Without this exclusion the arm above falls through on exactly that
            // configuration and the generic map ACKS it, turning a single-band
            // rig into one that claims satellite mode.
            (0x16, Some(sub)) if sub != 0x5A => {
                let file = if on_sub {
                    &mut r.sub_funcs
                } else {
                    &mut r.funcs
                };
                match data.get(1) {
                    Some(&v) => {
                        file.insert(sub, v);
                        None // ack
                    }
                    None => Some((0x16, vec![sub, file.get(&sub).copied().unwrap_or(0)])),
                }
            }
            // Scope CONTROL (`27 14` CENTER/FIXED, `27 15` span, `27 19` ref level) — laid out
            // as Icom's CI-V references draw them: the sub-command, then a Main/Sub selector
            // byte, then the payload. The selector is there on EVERY model, single-scope ones
            // included, where it is "00 (Fixed)": IC-7300 Full Manual pp. 19-14/19-15, IC-705
            // CI-V guide p. 29, IC-905 p. 28, IC-7300MK2 p. 25. Hamlib 4.5.5 emits `27 15 00 …`
            // to an IC-7300 too.
            // ⚠️ A FRAME OF ANY OTHER LENGTH IS NAKED, AS THE RIG DOES. This fixture used to read
            // the selector as present only on dual-scope addresses — the same wrong layout the
            // daemon sent — so every test agreed with the bug and an IC-7300 refused every span,
            // reference level and Center/Fixed write in the field. Reads are `27 14 00` (len 2);
            // writes are `27 14 00 <mode>` (3), `27 15 00 <5 BCD>` (7), `27 19 00 <2 BCD> <sign>` (5).
            (0x27, Some(sub @ (0x14 | 0x15 | 0x19 | 0x1A))) => {
                match (sub, data.len()) {
                    (0x14, 2) => Some((0x27, vec![0x14, 0x00, u8::from(r.scope_fixed)])),
                    (0x1A, 2) => Some((0x27, vec![0x1A, 0x00, r.scope_speed])),
                    (0x14, 3) => {
                        r.scope_fixed = data[2] == 0x01;
                        None
                    }
                    // Scope SPAN — NAKed while the scope is in Fixed mode, which is the #275
                    // refusal this fixture exists to produce.
                    (0x15, 7) if r.scope_fixed => Some((0xFA, Vec::new())),
                    (0x15, 7) | (0x19, 5) => None,
                    _ => Some((0xFA, Vec::new())),
                }
            }
            // The scope ON/OFF status (`27 10`): a bare `00`/`01`, no Main/Sub selector. A read is
            // `27 10` and is answered `27 10 <status>`; a write is `27 10 <status>`.
            (0x27, Some(0x10)) => match data.get(1) {
                Some(&v) => {
                    r.scope_on = v == 0x01;
                    None
                }
                None if r.nak_scope_reads > 0 => {
                    r.nak_scope_reads -= 1;
                    Some((0xFA, Vec::new()))
                }
                None if r.drop_scope_reads > 0 => {
                    r.drop_scope_reads -= 1;
                    Some((SILENT, Vec::new()))
                }
                None => Some((0x27, vec![0x10, u8::from(r.scope_on)])),
            },
            (0x27, _) => None, // scope enable/disable
            // Voice TX memory (`28 00`, `00` = stop): acked. Whether a real rig acks
            // a stop with nothing playing is a bench question; tests assert the frame.
            (0x28, Some(0x00)) => None,
            _ => Some((0xFA, Vec::new())), // NAK anything unknown
        }
    }

    /// Icom's BAND-DIRECTED form, `29 <band> <command…>` (`band` 00 = MAIN, 01 = SUB), as the
    /// IC-7610 CI-V Reference Guide A7380-7EX-4 describes it: p. 9, "Regardless of
    /// active/inactive the Main or Sub band, you can directly specify the Main or Sub band";
    /// p. 15, "When you receive the OK code (FB), or the NG code (FA), the Command 29 and
    /// Main/Sub specify (00 or 01) is omitted" — so an ack is a bare `FB`, and a DATA reply
    /// carries the prefix back.
    ///
    /// A radio without the command (`cmd29` false — the IC-9700 fixture) NAKs it, and so does
    /// the IC-7610 for any command its table does not mark. The selection is never touched.
    fn band_directed(r: &mut Regs, data: &[u8]) -> Option<(u8, Vec<u8>)> {
        let nak = Some((0xFA, Vec::new()));
        let (Some(&band), Some(&cmd)) = (data.first(), data.get(1)) else {
            return nak;
        };
        let inner = &data[2..];
        let marked = IC7610_CMD29
            .iter()
            .any(|&(c, s)| c == cmd && (s.is_none() || s == inner.first().copied()));
        if !r.cmd29 || band > 0x01 || !marked {
            return nak;
        }
        match act(r, cmd, inner, band == 0x01) {
            // Acks and refusals come back bare (p. 15); a lost reply stays lost.
            reply @ (None | Some((0xFA | SILENT, _))) => reply,
            Some((rcmd, rdata)) => {
                let mut d = vec![band, rcmd];
                d.extend_from_slice(&rdata);
                Some((0x29, d))
            }
        }
    }

    /// The dial as this radio sends it in a `03` reply: 10 digits (5 bytes), and on the IC-905's
    /// 10 GHz band ([`Regs::ten_ghz_12_digits`]) a sixth byte, its 100 GHz digit (always 0) over
    /// its 10 GHz digit (A7711-9EX-2, PDF p. 17). The sixth byte is built here by hand from that
    /// page, not by the encoder under test.
    fn dial_field(r: &Regs, hz: u64) -> Vec<u8> {
        let mut v = freq_to_bcd(hz).to_vec();
        if r.ten_ghz_12_digits && hz >= 10_000_000_000 {
            let (g100, g10) = ((hz / 100_000_000_000) % 10, (hz / 10_000_000_000) % 10);
            v.push(((g100 << 4) | g10) as u8);
        }
        v
    }

    /// Two decimal digits per byte, big-endian: `raw` 0..=9999 → the 2-byte BCD Icom's
    /// level and meter replies carry. By hand, like the decoder in the `0x14` arm.
    fn bcd2(raw: u16) -> [u8; 2] {
        let d = |v: u16| {
            let v = (v % 100) as u8;
            ((v / 10) << 4) | (v % 10)
        };
        let v = raw.min(9999);
        [d(v / 100), d(v % 100)]
    }

    /// Pseudo-reply cmd meaning "say NOTHING" (a lost reply on the wire).
    /// Deliberately not a real CI-V command byte.
    const SILENT: u8 = 0xFF;

    /// See [`Regs::on_filter_width`].
    pub struct OnCommand(pub Box<dyn FnMut() + Send>);
    impl std::fmt::Debug for OnCommand {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("OnCommand")
        }
    }

    /// An in-memory fake IC-9700: scripted replies keyed by (cmd, first data byte).
    /// Reads time out when nothing is queued, like a real serial port.
    pub struct FakeRadio {
        addr: u8,
        outgoing: VecDeque<u8>,
        /// Unsolicited bytes injected before the next read (transceive, scope).
        push_next: Arc<Mutex<Vec<u8>>>,
        /// The register file — see [`Regs`]; share it out with [`FakeRadio::regs`].
        regs: Arc<Mutex<Regs>>,
        /// When true, drop every command silently (a dead radio).
        pub mute: bool,
        /// When true, every read/write fails hard (a yanked cable) — the engine
        /// classifies it Fatal and exits, driving `is_alive()` false.
        pub dead: bool,
    }
    impl FakeRadio {
        /// The same radio on another connection.
        #[cfg(feature = "device")]
        pub fn again(addr: u8, regs: &Arc<Mutex<Regs>>) -> Self {
            let mut radio = Self::new(addr).0;
            radio.regs = Arc::clone(regs);
            radio
        }

        pub fn new(addr: u8) -> (Self, Arc<Mutex<Vec<u8>>>) {
            let push = Arc::new(Mutex::new(Vec::new()));
            (
                FakeRadio {
                    addr,
                    outgoing: VecDeque::new(),
                    push_next: push.clone(),
                    regs: Arc::new(Mutex::new(Regs {
                        main_hz: 145_000_000,
                        sub_hz: 435_000_000,
                        sel_sub: false,
                        satmode: false,
                        split: false,
                        unselected_hz: 0,
                        vfo_b: false,
                        keyed_hz: Vec::new(),
                        main_mode: 0x01, // USB
                        sub_mode: 0x05,  // FM — the 9700's Sub-band default
                        // LSB, and deliberately: the field report's TX VFO was
                        // left in LSB by an earlier inverting linear pass.
                        unselected_mode: 0x00,
                        data_mode: false,
                        fil: 0x01,
                        no_satmode: false,
                        nak_main_select: 0,
                        nak_satmode_set: 0,
                        drop_satmode_reads: 0,
                        split_fault: SplitFault::None,
                        scope_fixed: false,
                        scope_speed: 0x01, // MID
                        scope_on: true,
                        nak_scope_reads: 0,
                        drop_scope_reads: 0,
                        att_raw: 0,
                        funcs: std::collections::BTreeMap::new(),
                        levels: std::collections::BTreeMap::new(),
                        sub_levels: std::collections::BTreeMap::new(),
                        sub_funcs: std::collections::BTreeMap::new(),
                        sub_att_raw: 0,
                        smeter_raw: 120, // S9 — what every existing reading expects
                        sub_smeter_raw: 60,
                        po_raw: 0,
                        tx_meters_raw: None,
                        cmd29: addr == 0x98, // the IC-7610 has `29`; the IC-9700 does not
                        dial_by_band: addr == 0x98, // `25`/`26` name MAIN/SUB on the IC-7610 only
                        ten_ghz_12_digits: addr == 0xAC, // the IC-905's 10 GHz band
                        drop_dial_reads: 0,
                        drop_mode_reads: 0,
                        covers_hz: Vec::new(),
                        drop_dial_writes: 0,
                        drop_mode_writes: 0,
                        nak_mode_writes: 0,
                        drop_data_writes: 0,
                        nak_data_writes: 0,
                        drop_split_writes: 0,
                        nak_split_writes: 0,
                        drop_vfo_b_reads: 0,
                        nak_vfo_b_reads: 0,
                        drop_ptt_writes: 0,
                        ack_ptt: false,
                        drop_swr: 0,
                        nak_cw_writes: 0,
                        nak_tone_mode: false,
                        nak_band_mode_reads: 0,
                        band_mode_main_only: false,
                        off: false,
                        filter_raw: 0x28,     // code 28: 2.4 kHz in SSB
                        sub_filter_raw: 0x15, // code 15: 1.1 kHz — another number, on purpose
                        nak_filter_width: 0,
                        drop_filter_width_writes: 0,
                        on_filter_width: None,
                        drop_sub_reads: 0,
                        drop_sub_select: 0,
                        drop_main_select: 0,
                        menus: std::collections::BTreeMap::new(),
                        acted: Vec::new(),
                        wire: Vec::new(),
                        log: Vec::new(),
                    })),
                    mute: false,
                    dead: false,
                },
                push,
            )
        }
        /// Clone out the register handle BEFORE moving the radio into the engine.
        pub fn regs(&self) -> Arc<Mutex<Regs>> {
            self.regs.clone()
        }
        fn reply(&mut self, cmd: u8, data: &[u8]) {
            let f = Frame {
                to: CONTROLLER,
                from: self.addr,
                cmd,
                data: data.to_vec(),
            };
            self.outgoing.extend(f.to_bytes());
        }
        fn ack(&mut self) {
            self.reply(0xFB, &[]);
        }
    }
    impl Write for FakeRadio {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            if self.dead {
                return Err(io::Error::new(io::ErrorKind::BrokenPipe, "dead"));
            }
            // FrameSplitter drops controller-originated frames as "echo", so parse raw.
            let mut raw = Vec::new();
            let mut cur = Vec::new();
            for &b in buf {
                cur.push(b);
                if b == 0xFD {
                    raw.push(std::mem::take(&mut cur));
                }
            }
            for bytes in raw {
                let Some(f) = Frame::parse(&bytes) else {
                    continue;
                };
                if self.mute {
                    continue;
                }
                let action = {
                    // Poison-tolerant: a test asserting under the regs lock may
                    // panic; the engine thread must not cascade after it.
                    let mut r = self
                        .regs
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    r.log.push((f.cmd, f.data.clone()));
                    r.wire.push(bytes.clone());
                    // Decide the reply under the register lock, emit after.
                    if r.off {
                        Some((SILENT, Vec::new()))
                    } else if f.cmd == 0x29 {
                        band_directed(&mut r, &f.data)
                    } else {
                        let on_sub = r.sel_sub;
                        act(&mut r, f.cmd, &f.data, on_sub)
                    }
                };
                match action {
                    None => self.ack(),
                    Some((SILENT, _)) => {} // lost reply — the request times out
                    Some((0xFA, _)) => self.reply(0xFA, &[]),
                    Some((cmd, data)) => self.reply(cmd, &data),
                }
            }
            Ok(buf.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    impl Read for FakeRadio {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            if self.dead {
                return Err(io::Error::new(io::ErrorKind::BrokenPipe, "dead"));
            }
            if let Ok(mut p) = self.push_next.lock() {
                if !p.is_empty() {
                    self.outgoing.extend(p.drain(..));
                }
            }
            if self.outgoing.is_empty() {
                std::thread::sleep(Duration::from_millis(2));
                return Err(io::Error::new(io::ErrorKind::TimedOut, "no data"));
            }
            let n = buf.len().min(self.outgoing.len());
            for (i, b) in self.outgoing.drain(..n).enumerate() {
                buf[i] = b;
            }
            Ok(n)
        }
    }

    /// A [`FakeRadio`] whose engine thread a test can HOLD, the way a starved or stalled engine
    /// thread is held: once [`Hold::until`] names a flag, the engine's next read blocks until that
    /// flag is raised. [`Hold::wait_held`] returns once the engine is inside the hold, so nothing
    /// it writes can land between the test's look at the log and the flag.
    pub struct Held {
        inner: FakeRadio,
        hold: Arc<Hold>,
    }

    /// The test's side of a [`Held`] radio.
    #[derive(Default)]
    pub struct Hold {
        until: Mutex<Option<Arc<AtomicBool>>>,
        inside: AtomicBool,
        released: AtomicBool,
        /// Once released, every write times out before it reaches the radio.
        refuse_writes: AtomicBool,
        /// What the engine did with the port once released, in order: `"read"` or `"write"`.
        after: Mutex<Vec<&'static str>>,
    }

    impl Held {
        pub fn new(inner: FakeRadio) -> (Held, Arc<Hold>) {
            let hold = Arc::new(Hold::default());
            let held = Held {
                inner,
                hold: hold.clone(),
            };
            (held, hold)
        }
    }

    impl Hold {
        /// Hold the engine at its next read until `flag` is raised.
        pub fn until(&self, flag: Arc<AtomicBool>) {
            *self.until.lock().unwrap() = Some(flag);
        }

        /// Returns once the engine is inside the hold (10 s at most: a bound on "never", not a
        /// measurement, so a loaded box cannot fail it).
        pub fn wait_held(&self) {
            let deadline = std::time::Instant::now() + Duration::from_secs(10);
            while !self.inside.load(Ordering::SeqCst) {
                assert!(
                    std::time::Instant::now() < deadline,
                    "the engine never reached the hold"
                );
                std::thread::sleep(Duration::from_millis(1));
            }
        }

        /// Every write after the release times out, as a port that cannot take it does.
        pub fn refuse_writes(&self) {
            self.refuse_writes.store(true, Ordering::SeqCst);
        }

        /// What the engine did with the port after the release.
        pub fn after(&self) -> Vec<&'static str> {
            self.after.lock().unwrap().clone()
        }
    }

    impl Write for Held {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            if self.hold.released.load(Ordering::SeqCst) {
                self.hold.after.lock().unwrap().push("write");
                if self.hold.refuse_writes.load(Ordering::SeqCst) {
                    return Err(io::Error::new(io::ErrorKind::TimedOut, "refused"));
                }
            }
            self.inner.write(buf)
        }
        fn flush(&mut self) -> io::Result<()> {
            self.inner.flush()
        }
    }

    impl Read for Held {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            if self.hold.released.load(Ordering::SeqCst) {
                self.hold.after.lock().unwrap().push("read");
            }
            let until = self.hold.until.lock().unwrap().clone();
            if let Some(flag) = until {
                while !flag.load(Ordering::SeqCst) {
                    self.hold.inside.store(true, Ordering::SeqCst);
                    std::thread::sleep(Duration::from_millis(1));
                }
                self.hold.released.store(true, Ordering::SeqCst);
            }
            self.inner.read(buf)
        }
    }

    /// How a [`LateBus`] answers one frame: after `after`, with `FB` (`Some(true)`), `FA`
    /// (`Some(false)`) or nothing at all (`None`).
    #[derive(Debug, Clone, Copy)]
    pub struct Answer {
        pub after: Duration,
        pub ack: Option<bool>,
    }

    /// A radio across a slow link (wfview Remote behind its virtual port): every frame written is
    /// answered by `answer(frame)`, each answer on its OWN clock from its own write, so an answer
    /// can arrive after the next frame has gone out, as a real round trip lets it. It knows only
    /// `FB` and `FA`, which is all a set or a key ever expects. `written` records each frame.
    pub struct LateBus {
        addr: u8,
        answer: Box<dyn FnMut(&Frame) -> Answer + Send>,
        due: Vec<(std::time::Instant, Vec<u8>)>,
        pub written: Arc<Mutex<Vec<(std::time::Instant, Frame)>>>,
    }

    impl LateBus {
        pub fn new(addr: u8, answer: impl FnMut(&Frame) -> Answer + Send + 'static) -> Self {
            LateBus {
                addr,
                answer: Box::new(answer),
                due: Vec::new(),
                written: Arc::new(Mutex::new(Vec::new())),
            }
        }
    }

    impl Write for LateBus {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            let now = std::time::Instant::now();
            for bytes in buf.split_inclusive(|&b| b == 0xFD) {
                let Some(f) = Frame::parse(bytes) else {
                    continue;
                };
                self.written.lock().unwrap().push((now, f.clone()));
                let a = (self.answer)(&f);
                if let Some(ok) = a.ack {
                    let reply = Frame {
                        to: CONTROLLER,
                        from: self.addr,
                        cmd: if ok { 0xFB } else { 0xFA },
                        data: Vec::new(),
                    };
                    self.due.push((now + a.after, reply.to_bytes()));
                }
            }
            Ok(buf.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    impl Read for LateBus {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            let now = std::time::Instant::now();
            self.due.sort_by_key(|(at, _)| *at);
            if self.due.first().is_none_or(|(at, _)| *at > now) {
                std::thread::sleep(Duration::from_millis(2));
                return Err(io::Error::new(io::ErrorKind::TimedOut, "no data"));
            }
            let (_, bytes) = self.due.remove(0);
            buf[..bytes.len()].copy_from_slice(&bytes);
            Ok(bytes.len())
        }
    }

    /// What a [`SlowRadio`] says to a frame: each piece, and how long after the frame's turn.
    pub type Pieces = Vec<(Duration, Vec<u8>)>;

    /// The pieces of one whole answer after `ms`.
    pub fn piece_after(ms: u64, frame: Vec<u8>) -> Pieces {
        vec![(Duration::from_millis(ms), frame)]
    }

    /// A radio as its serial port gives it: a read waits for bytes as long as a real
    /// port's does, every frame sent may come back as an echo, and an answer may come in pieces.
    /// It takes one command at a time and answers in order. `far`: the time is the link's, so the
    /// answers to two commands sent together come together; else it is the radio's, for each.
    pub struct SlowRadio {
        pub echo: bool,
        pub far: bool,
        answer: Box<dyn FnMut(&Frame) -> Pieces + Send>,
        due: Vec<(std::time::Instant, Vec<u8>)>,
        free_at: std::time::Instant,
        pub written: Arc<Mutex<Vec<(std::time::Instant, Frame)>>>,
    }

    impl SlowRadio {
        pub fn new(answer: impl FnMut(&Frame) -> Pieces + Send + 'static) -> Self {
            SlowRadio {
                echo: false,
                far: false,
                answer: Box::new(answer),
                due: Vec::new(),
                free_at: std::time::Instant::now(),
                written: Arc::default(),
            }
        }
    }

    impl Write for SlowRadio {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            let now = std::time::Instant::now();
            for bytes in buf.split_inclusive(|&b| b == 0xFD) {
                let f = Frame::parse(bytes).expect("a whole frame");
                self.written.lock().unwrap().push((now, f.clone()));
                if self.echo {
                    self.due.push((now, bytes.to_vec()));
                }
                let turn = if self.far { now } else { now.max(self.free_at) };
                for (after, piece) in (self.answer)(&f) {
                    self.free_at = self.free_at.max(turn + after);
                    self.due.push((self.free_at, piece));
                }
            }
            self.due.sort_by_key(|(at, _)| *at);
            Ok(buf.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    impl Read for SlowRadio {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            let now = std::time::Instant::now();
            let wait = self.due.first().map(|(at, _)| at.duration_since(now));
            if wait.is_none_or(|wait| wait > super::READ_TIMEOUT) {
                std::thread::sleep(super::READ_TIMEOUT);
                return Err(io::Error::new(io::ErrorKind::TimedOut, "no data"));
            }
            std::thread::sleep(wait.unwrap());
            let (_, bytes) = self.due.remove(0);
            buf[..bytes.len()].copy_from_slice(&bytes);
            Ok(bytes.len())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::commands::{read_freq, read_smeter, set_freq, set_ptt};
    use super::super::frame::{freq_to_bcd, Frame};
    use super::tests_support::{FakeRadio, Held};
    use super::*;

    /// A radio whose replies take `delay` to arrive after each command.
    struct Late {
        inner: FakeRadio,
        delay: Duration,
        wrote_at: Option<Instant>,
    }
    impl std::io::Write for Late {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.wrote_at = Some(Instant::now());
            self.inner.write(buf)
        }
        fn flush(&mut self) -> std::io::Result<()> {
            self.inner.flush()
        }
    }
    impl std::io::Read for Late {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            if self.wrote_at.is_some_and(|t| t.elapsed() < self.delay) {
                std::thread::sleep(Duration::from_millis(2));
                return Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "no data"));
            }
            self.inner.read(buf)
        }
    }

    /// ⭐ THE DEADLINE IS THE TRANSPORT'S. A serial bus keeps its 300 ms, exactly as before, and a
    /// reply 500 ms late fails there; a transport that brings a longer one (the network's) still
    /// takes that same late reply as the answer.
    #[test]
    fn the_serial_deadline_stays_300_ms_and_a_transport_can_bring_its_own() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let serial = CivEngine::start(Box::new(radio), 0xA2, None);
        assert_eq!(
            serial.handle().request_deadline(),
            Duration::from_millis(300)
        );
        let late = |deadline: Option<Duration>| {
            let (radio, _push) = FakeRadio::new(0xA2);
            let io = Box::new(Late {
                inner: radio,
                delay: Duration::from_millis(500),
                wrote_at: None,
            });
            let eng = match deadline {
                None => CivEngine::start(io, 0xA2, None),
                Some(d) => CivEngine::start_with_deadline(io, 0xA2, None, d),
            };
            eng.handle().transact(
                read_freq(0xA2),
                Expect::Reply {
                    cmd: 0x03,
                    sub: None,
                },
            )
        };
        assert_eq!(late(None), Err(CivError::Timeout), "serial: 300 ms");
        let f = late(Some(Duration::from_millis(1_000))).expect("a 1 s deadline waits for it");
        assert_eq!(
            super::super::commands::parse_freq(&f, None),
            Some(145_000_000)
        );
    }

    /// ⛔ THE UNKEY GOES OUT WHILE THE BUS LOG'S FILE DOES NOT ANSWER. Every frame is logged before it
    /// is sent, and the log used to be written by this very thread.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_log_that_does_not_answer_holds_up_no_unkey() {
        use super::super::diag::stuck;
        if !stuck::alone("civ::engine::tests::a_log_that_does_not_answer_holds_up_no_unkey") {
            return;
        }
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        regs.lock().unwrap().ack_ptt = true;
        let eng = CivEngine::start(Box::new(radio), 0xA2, None);
        let h = eng.handle();
        h.transact(set_ptt(0xA2, true), Expect::Ack).expect("keyed");
        let log = stuck::start("engine");
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(h.transact(set_ptt(0xA2, false), Expect::Ack).is_ok());
        });
        let mut sent = false;
        for _ in 0..200 {
            std::thread::sleep(Duration::from_millis(5));
            sent = regs.lock().unwrap().log.contains(&(0x1C, vec![0, 0]));
            if sent {
                break;
            }
        }
        let written = log.answer();
        assert!(sent, "the PTT-off frame waited for the log");
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)), Ok(true));
        assert!(written.contains("PTT OFF (RX)"), "and it is in the log");
    }

    /// An engine on a [`tests_support::LateBus`] with `deadline`, on a `shared` bus or not: the
    /// dial write's answer is `dial`, the unkey's `unkey`, anything else (the scope-off a bus that
    /// is not shared sends at start) an `FB` at once.
    fn late_bus(
        deadline: Duration,
        shared: bool,
        dial: tests_support::Answer,
        unkey: tests_support::Answer,
    ) -> CivEngine {
        let bus = tests_support::LateBus::new(0x94, move |f| match f.cmd {
            0x05 => dial,
            0x1C => unkey,
            _ => answer(0, Some(true)),
        });
        let eng = CivEngine::start_on_bus(Box::new(bus), 0x94, None, deadline, shared);
        // Past the start's own housekeeping.
        std::thread::sleep(Duration::from_millis(100));
        eng
    }

    fn answer(ms: u64, ack: Option<bool>) -> tests_support::Answer {
        tests_support::Answer {
            after: Duration::from_millis(ms),
            ack,
        }
    }

    /// A dial write the radio did not answer in time, then the unkey: what the two answer, and how
    /// long the unkey took.
    fn dial_then_unkey(
        eng: &CivEngine,
    ) -> (Result<Frame, CivError>, Result<Frame, CivError>, Duration) {
        let h = eng.handle();
        let dial = h.transact(set_freq(0x94, 14_074_000, None), Expect::Ack);
        let t0 = Instant::now();
        let unkey = h.transact(set_ptt(0x94, false), Expect::Ack);
        (dial, unkey, t0.elapsed())
    }

    const SECOND: Duration = Duration::from_millis(1_000);

    /// ⛔ A LATE `FA` FROM AN EARLIER FRAME DOES NOT REFUSE THE UNKEY. CI-V's `FB`/`FA` name no
    /// command, so on wfview's port the radio's late `FA` to a dial write that already timed out,
    /// arriving while the unkey waits, used to be taken as the unkey's own refusal: `RPRT -1`, and
    /// a slot over's TX halted with the radio unkeyed. Now the next `FB`/`FA` is the unkey's.
    #[test]
    fn a_late_fa_from_a_timed_out_frame_does_not_refuse_the_next_request() {
        let eng = late_bus(
            SECOND,
            true,
            answer(1_200, Some(false)),
            answer(500, Some(true)),
        );
        let (dial, unkey, _) = dial_then_unkey(&eng);
        assert_eq!(
            dial,
            Err(CivError::Timeout),
            "the dial write ran out of time"
        );
        assert!(
            unkey.is_ok(),
            "the unkey's own FB answers it, not the dial's late FA: {unkey:?}"
        );
    }

    /// A real refusal still refuses: behind the dial's late `FA`, the unkey's own `FA`.
    #[test]
    fn behind_a_late_fa_the_requests_own_fa_still_refuses_it() {
        let eng = late_bus(
            SECOND,
            true,
            answer(1_200, Some(false)),
            answer(500, Some(false)),
        );
        let (_, unkey, _) = dial_then_unkey(&eng);
        assert_eq!(unkey, Err(CivError::Nak));
    }

    /// ⛔ AN `FB` THAT MAY BE ANOTHER FRAME'S NEVER CONFIRMS THE UNKEY. The dial write's `FB` lands
    /// late, and the radio never answers the unkey (it may never have had it). That `FB` proves
    /// nothing about the unkey, so the unkey is unanswered at its deadline, and the daemon's retry
    /// goes out ([`super::super::broker`]). Taken as the unkey's, it told Nexus the radio had let
    /// go, and the idle self-heal stopped unkeying.
    #[test]
    fn a_late_fb_from_another_frame_never_confirms_an_unanswered_unkey() {
        let eng = late_bus(SECOND, true, answer(1_200, Some(true)), answer(0, None));
        let (dial, unkey, _) = dial_then_unkey(&eng);
        assert_eq!(dial, Err(CivError::Timeout));
        assert_eq!(unkey, Err(CivError::Timeout), "no answer of its own");
    }

    /// ⛔ ONE LOST REPLY COSTS ONE MORE REQUEST AT MOST. The dial write's answer is lost; the next
    /// `FB` may be its, so the first unkey after it goes unanswered, and then the doubt is over:
    /// the keys and unkeys after it are answered at once. Waiting for that first unkey's own answer as well
    /// would make every next request's answer the previous one's, for good.
    #[test]
    fn one_lost_reply_never_leaves_every_next_request_one_answer_behind() {
        let eng = late_bus(
            REQUEST_DEADLINE,
            true,
            answer(0, None),
            answer(20, Some(true)),
        );
        let h = eng.handle();
        assert_eq!(
            h.transact(set_freq(0x94, 14_074_000, None), Expect::Ack),
            Err(CivError::Timeout)
        );
        assert_eq!(
            h.transact(set_ptt(0x94, false), Expect::Ack),
            Err(CivError::Timeout),
            "its FB may be the dial's"
        );
        // Each a different frame from the one before it, so none can be taken for a copy.
        for (n, on) in [true, false, true].into_iter().enumerate() {
            let t0 = Instant::now();
            assert!(
                h.transact(set_ptt(0x94, on), Expect::Ack).is_ok(),
                "PTT {n}"
            );
            assert!(
                t0.elapsed() < Duration::from_millis(150),
                "PTT {n}: {:?}",
                t0.elapsed()
            );
        }
    }

    /// A late answer to the SAME frame, an earlier try of this very command, answers it at once, as
    /// in Hamlib: whichever try it belongs to, it is this command's answer. A radio across a network
    /// slower than one deadline is then answered by its first `FB` while the retry is out.
    #[test]
    fn a_late_answer_to_an_earlier_try_of_the_same_frame_answers_it_at_once() {
        let eng = late_bus(SECOND, true, answer(0, None), answer(1_200, Some(true)));
        let h = eng.handle();
        let first = h.transact(set_ptt(0x94, false), Expect::Ack);
        assert_eq!(first, Err(CivError::Timeout));
        let t0 = Instant::now();
        let again = h.transact(set_ptt(0x94, false), Expect::Ack);
        assert!(again.is_ok(), "{again:?}");
        assert!(
            t0.elapsed() < Duration::from_millis(600),
            "the first try's FB: {:?}",
            t0.elapsed()
        );
    }

    /// What is remembered lasts only as long as a late answer can still come: once the radio has had
    /// the engine's gone-after time ([`RADIO_GONE_AFTER`] here) to answer, an `FB` answers at once.
    #[test]
    fn once_a_late_answer_can_no_longer_come_an_ack_answers_at_once() {
        let eng = late_bus(
            REQUEST_DEADLINE,
            true,
            answer(0, None),
            answer(20, Some(true)),
        );
        let h = eng.handle();
        let dial = h.transact(set_freq(0x94, 14_074_000, None), Expect::Ack);
        assert_eq!(dial, Err(CivError::Timeout));
        std::thread::sleep(RADIO_GONE_AFTER + Duration::from_millis(200));
        let t0 = Instant::now();
        assert!(h.transact(set_ptt(0x94, false), Expect::Ack).is_ok());
        assert!(
            t0.elapsed() < Duration::from_millis(200),
            "answered at once: {:?}",
            t0.elapsed()
        );
    }

    /// ⛔ AN `FB` FROM ANOTHER ADDRESS IS NOT THE RADIO'S ANSWER. A second controller on the bus
    /// (another program on an IC-7300's remote jack) gets acks of its own on the same wire; an
    /// `FB` from any address but the radio's, or to any controller but this one, answers nothing
    /// here, on every link, as Hamlib drops a frame from an address it does not know. The control:
    /// the radio's own `FB` answers.
    #[test]
    fn an_ack_not_from_the_radio_to_this_controller_answers_nothing() {
        for (bus_addr, shared) in [(0x98, false), (0x98, true), (0x94, false)] {
            let bus = tests_support::LateBus::new(bus_addr, |_| answer(20, Some(true)));
            let eng = CivEngine::start_on_bus(Box::new(bus), 0x94, None, REQUEST_DEADLINE, shared);
            std::thread::sleep(Duration::from_millis(400)); // past the start's housekeeping
            let unkey = eng.handle().transact(set_ptt(0x94, false), Expect::Ack);
            if bus_addr == 0x94 {
                assert!(unkey.is_ok(), "the radio's own FB: {unkey:?}");
            } else {
                assert_eq!(
                    unkey,
                    Err(CivError::Timeout),
                    "from {bus_addr:#04x}, shared={shared}"
                );
            }
        }
    }

    /// The controls: a serial cable (300 ms) and the radio's own network connection (1 s, not a
    /// shared bus) keep their timing exactly. After a dial write the radio did not answer, an unkey
    /// acked in 20 ms is answered in 20 ms, as it always was.
    #[test]
    fn a_serial_cable_and_the_network_connection_answer_at_once_after_a_timeout() {
        for (link, deadline) in [("serial", REQUEST_DEADLINE), ("network", SECOND)] {
            let eng = late_bus(deadline, false, answer(0, None), answer(20, Some(true)));
            let (dial, unkey, took) = dial_then_unkey(&eng);
            assert_eq!(dial, Err(CivError::Timeout), "{link}");
            assert!(unkey.is_ok(), "{link}: {unkey:?}");
            assert!(
                took < Duration::from_millis(150),
                "{link}: answered at once: {took:?}"
            );
        }
    }

    #[test]
    fn transact_read_and_set_against_a_fake_radio() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let eng = CivEngine::start(Box::new(radio), 0xA2, None);
        let h = eng.handle();
        // Read the frequency.
        let f = h
            .transact(
                read_freq(0xA2),
                Expect::Reply {
                    cmd: 0x03,
                    sub: None,
                },
            )
            .expect("freq read");
        assert_eq!(
            super::super::commands::parse_freq(&f, None),
            Some(145_000_000)
        );
        // Set a new one (ack), read it back.
        h.transact(set_freq(0xA2, 144_200_000, None), Expect::Ack)
            .expect("freq set acked");
        let f = h
            .transact(
                read_freq(0xA2),
                Expect::Reply {
                    cmd: 0x03,
                    sub: None,
                },
            )
            .expect("freq re-read");
        assert_eq!(
            super::super::commands::parse_freq(&f, None),
            Some(144_200_000)
        );
        // The engine folded replies into the shared state too.
        assert_eq!(h.state().freq_hz, Some(144_200_000));
    }

    #[test]
    fn sub_commanded_read_matches_on_the_sub_byte() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let eng = CivEngine::start(Box::new(radio), 0xA2, None);
        let f = eng
            .handle()
            .transact(
                read_smeter(0xA2),
                Expect::Reply {
                    cmd: 0x15,
                    sub: Some(0x02),
                },
            )
            .expect("smeter read");
        assert_eq!(super::super::commands::parse_smeter_raw(&f), Some(120));
    }

    #[test]
    fn a_dead_radio_times_out_instead_of_wedging() {
        let (mut radio, _push) = FakeRadio::new(0xA2);
        radio.mute = true;
        let eng = CivEngine::start(Box::new(radio), 0xA2, None);
        let t0 = Instant::now();
        let r = eng.handle().transact(
            read_freq(0xA2),
            Expect::Reply {
                cmd: 0x03,
                sub: None,
            },
        );
        assert_eq!(r.unwrap_err(), CivError::Timeout);
        assert!(t0.elapsed() < Duration::from_secs(3), "bounded, not wedged");
        // And the engine still answers later requests (a NAK-ing radio here).
        // (mute stays on — a second request also times out but doesn't panic.)
        let r = eng.handle().transact(
            read_freq(0xA2),
            Expect::Reply {
                cmd: 0x03,
                sub: None,
            },
        );
        assert_eq!(r.unwrap_err(), CivError::Timeout);
    }

    #[test]
    fn unsolicited_transceive_folds_into_state_without_a_request() {
        let (radio, push) = FakeRadio::new(0xA2);
        let eng = CivEngine::start(Box::new(radio), 0xA2, None);
        // The operator turns the knob: the radio pushes cmd 00 with the new freq.
        let f = Frame {
            to: 0x00, // transceive broadcasts to address 00
            from: 0xA2,
            cmd: 0x00,
            data: freq_to_bcd(146_520_000).to_vec(),
        };
        push.lock().unwrap().extend(f.to_bytes());
        // Wait for the engine to pick it up.
        let deadline = Instant::now() + Duration::from_secs(2);
        loop {
            if eng.handle().state().freq_hz == Some(146_520_000) {
                break;
            }
            assert!(Instant::now() < deadline, "transceive folded into state");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// One IC-9700 sweep over USB, as the radio bursts it: the header frame, then 475 points in
    /// ten frames of 50 and one of 25 (A7508-3EX-2, `27 00`). Every point is `level`, so a test
    /// can tell sweeps apart by their height.
    fn sweep_bytes(level: u8) -> Vec<u8> {
        let bcd = |v: usize| (((v / 10) << 4) | (v % 10)) as u8;
        let points = [level; 475];
        let chunks: Vec<&[u8]> = points.chunks(50).collect();
        let total = chunks.len() + 1;
        let frame = |seq: usize, body: &[u8]| {
            let mut data = vec![0x00, 0x00, bcd(seq), bcd(total)];
            data.extend_from_slice(body);
            Frame {
                to: 0xE0,
                from: 0xA2,
                cmd: 0x27,
                data,
            }
            .to_bytes()
        };
        let mut header = vec![0x00]; // centre mode
        header.extend_from_slice(&freq_to_bcd(144_174_000));
        header.extend_from_slice(&freq_to_bcd(25_000));
        header.push(0x00); // in range
        let mut bytes = frame(1, &header);
        for (i, c) in chunks.iter().enumerate() {
            bytes.extend(frame(i + 2, c));
        }
        bytes
    }

    /// Waits up to 3 s for the engine to have assembled `n` sweeps.
    fn wait_assembled(eng: &CivEngine, n: u64) -> ScopeCounts {
        let until = Instant::now() + Duration::from_secs(3);
        while eng.scope_counts().assembled < n && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(5));
        }
        eng.scope_counts()
    }

    /// ⭐ EVERY SWEEP THAT COMPLETES BETWEEN TWO TAKES IS KEPT, IN ORDER. The radio loop takes
    /// sweeps once per tick, and a tick that waits on CAT can see several arrive. They used to share
    /// one latest-wins slot, so all but the last were lost and the waterfall moved in steps.
    #[test]
    fn every_sweep_between_two_takes_is_kept_in_order() {
        let (radio, push) = FakeRadio::new(0xA2);
        let eng = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        let levels = [16u8, 32, 48, 64, 80];
        for l in levels {
            push.lock().unwrap().extend(sweep_bytes(l));
        }
        let counts = wait_assembled(&eng, 5);
        assert_eq!(
            counts,
            ScopeCounts {
                assembled: 5,
                dropped: 0
            }
        );
        let got: Vec<f32> = eng.take_scope_rows().iter().map(|s| s.row[0]).collect();
        let want: Vec<f32> = levels.iter().map(|l| f32::from(*l) / 160.0).collect();
        assert_eq!(got, want, "all five, oldest first");
        assert!(eng.take_scope_rows().is_empty(), "each sweep is taken once");
        assert_eq!(eng.take_scope_row(), None);
    }

    /// BOUNDED: a loop that stops taking never grows the queue. A full queue drops its OLDEST
    /// sweep, counts it, and keeps the newest [`SCOPE_QUEUE_MAX`] in order.
    #[test]
    fn a_full_scope_queue_drops_its_oldest_and_counts_them() {
        let (radio, push) = FakeRadio::new(0xA2);
        let eng = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        let n = SCOPE_QUEUE_MAX + 4;
        for i in 0..n {
            push.lock().unwrap().extend(sweep_bytes(i as u8));
        }
        let counts = wait_assembled(&eng, n as u64);
        assert_eq!(
            counts,
            ScopeCounts {
                assembled: n as u64,
                dropped: 4
            }
        );
        let got: Vec<f32> = eng.take_scope_rows().iter().map(|s| s.row[0]).collect();
        let want: Vec<f32> = (4..n).map(|i| i as f32 / 160.0).collect();
        assert_eq!(got, want, "the newest sixteen, oldest first");
        // The oldest-first single take, for a caller that takes one at a time.
        push.lock().unwrap().extend(sweep_bytes(100));
        push.lock().unwrap().extend(sweep_bytes(120));
        wait_assembled(&eng, n as u64 + 2);
        assert_eq!(eng.take_scope_row().map(|s| s.row[0]), Some(100.0 / 160.0));
        assert_eq!(eng.take_scope_row().map(|s| s.row[0]), Some(120.0 / 160.0));
    }

    /// The median and the worst of `n` key-up round trips through the engine.
    fn keying_latency(h: &CivHandle, n: usize) -> (Duration, Duration) {
        let mut t: Vec<Duration> = (0..n)
            .map(|_| {
                let t0 = Instant::now();
                // The fake answers `1C 00` with NG, which resolves the request like an ack: the
                // round trip is what is measured, not the answer.
                let _ = h.transact(set_ptt(0xA2, false), Expect::Ack);
                t0.elapsed()
            })
            .collect();
        t.sort();
        (t[n / 2], t[n - 1])
    }

    /// ⭐ KEYING NEVER WAITS BEHIND THE SCOPE. CAT and keying share the CI-V link with the scope
    /// stream, and the stream is the bulk of what the radio sends. Under a flood far denser than an
    /// IC-9700 can send at 115200 baud (a whole sweep every 10 ms, nobody taking them), a key-up's
    /// round trip stays where it is on a quiet bus, and every one is answered well inside the
    /// request deadline. The queue stays bounded through it, its drops counted.
    #[test]
    fn keying_latency_does_not_change_under_a_scope_flood() {
        let (radio, push) = FakeRadio::new(0xA2);
        let eng = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        let h = eng.handle();
        let (quiet_median, _) = keying_latency(&h, 40);

        let stop = Arc::new(AtomicBool::new(false));
        let flood = {
            let (stop, push) = (stop.clone(), push.clone());
            std::thread::spawn(move || {
                let sweep = sweep_bytes(80);
                while !stop.load(Ordering::Relaxed) {
                    push.lock().unwrap().extend_from_slice(&sweep);
                    std::thread::sleep(Duration::from_millis(10));
                }
            })
        };
        wait_assembled(&eng, 20);
        let (flood_median, flood_worst) = keying_latency(&h, 40);
        stop.store(true, Ordering::Relaxed);
        flood.join().unwrap();

        let counts = eng.scope_counts();
        assert!(counts.assembled >= 20, "the flood was real: {counts:?}");
        assert!(counts.dropped > 0, "and nobody took it: {counts:?}");
        assert!(
            eng.take_scope_rows().len() <= SCOPE_QUEUE_MAX,
            "bounded under the flood"
        );
        assert!(
            flood_median <= quiet_median + Duration::from_millis(10),
            "a key-up's round trip moved under the flood: quiet {quiet_median:?}, flood \
             {flood_median:?}"
        );
        assert!(
            flood_worst < REQUEST_DEADLINE,
            "every key-up answered inside the deadline: worst {flood_worst:?}"
        );
    }

    /// The dial `push` folds into the state of an engine started for `model` at `addr`, once
    /// the engine has read it (`None` if it never folds one in 2 s).
    fn folded(addr: u8, model: Option<IcomModel>, push: &[u8]) -> Option<u64> {
        let (radio, pushed) = FakeRadio::new(addr);
        let eng = CivEngine::start(Box::new(radio), addr, model);
        pushed.lock().unwrap().extend_from_slice(push);
        let deadline = Instant::now() + Duration::from_secs(2);
        while eng.handle().state().freq_hz.is_none() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        eng.handle().state().freq_hz
    }

    /// ⭐ THE IC-905'S TRANSCEIVE REPORT ON ITS 10 GHz BAND IS 12 DIGITS, like its `03` reply:
    /// one format for `00, 03, 05, 1C 03` (A7711-9EX-2, PDF p. 17). The frame is that page's
    /// layout typed out at 10368.150 MHz: 1 Hz first, the 10 GHz digit in the sixth byte. Read
    /// as 10 digits it folded 368.150 MHz into the dial a timed-out read serves.
    #[test]
    fn the_ic905s_10_ghz_transceive_report_folds_12_digits() {
        let push = [
            0xFE, 0xFE, 0x00, 0xAC, 0x00, 0x00, 0x00, 0x15, 0x68, 0x03, 0x01, 0xFD,
        ];
        assert_eq!(
            folded(0xAC, Some(IcomModel::Ic905), &push),
            Some(10_368_150_000)
        );
    }

    /// The controls: the IC-905's report from a band at or below 5600 MHz is 10 digits, folded
    /// as before; and a six-byte report from any other radio, or one the caller did not name,
    /// is read as before, its first five bytes. No other guide here has a 10 GHz digit.
    #[test]
    fn a_10_digit_report_and_another_radios_report_fold_as_before() {
        let ic905_2m = [
            0xFE, 0xFE, 0x00, 0xAC, 0x00, 0x00, 0x00, 0x20, 0x44, 0x01, 0xFD,
        ];
        assert_eq!(
            folded(0xAC, Some(IcomModel::Ic905), &ic905_2m),
            Some(144_200_000)
        );
        let six = [
            0xFE, 0xFE, 0x00, 0xA2, 0x00, 0x00, 0x00, 0x15, 0x68, 0x03, 0x01, 0xFD,
        ];
        for model in [Some(IcomModel::Ic9700), None] {
            assert_eq!(folded(0xA2, model, &six), Some(368_150_000), "{model:?}");
        }
    }

    /// A band-directed read resolves on its OWN band's reply — prefixed (`29 <band> <cmd>
    /// <sub> <data>`) or bare — and never on the other band's.
    #[test]
    fn a_band_directed_read_takes_its_own_bands_reply_in_either_shape() {
        let want = Expect::ReplyOnBand {
            band: 0x00,
            cmd: 0x14,
            sub: Some(0x01),
        };
        let from = |cmd: u8, data: &[u8]| Frame {
            to: 0xE0,
            from: 0x98,
            cmd,
            data: data.to_vec(),
        };
        let prefixed = from(0x29, &[0x00, 0x14, 0x01, 0x01, 0x27]);
        assert_eq!(resolves(want, &prefixed), Some(Ok(prefixed.clone())));
        let bare = from(0x14, &[0x01, 0x01, 0x27]);
        assert_eq!(resolves(want, &bare), Some(Ok(bare.clone())));
        // The Sub's answer is not Main's, and another level is not this one.
        assert_eq!(
            resolves(want, &from(0x29, &[0x01, 0x14, 0x01, 0x00, 0x50])),
            None
        );
        assert_eq!(
            resolves(want, &from(0x29, &[0x00, 0x14, 0x02, 0x00, 0x50])),
            None
        );
        assert_eq!(resolves(want, &from(0x14, &[0x02, 0x00, 0x50])), None);
        // A refusal is a refusal, whatever was asked.
        assert_eq!(resolves(want, &from(0xFA, &[])), Some(Err(CivError::Nak)));
    }

    #[test]
    fn nak_resolves_as_nak_not_timeout() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let eng = CivEngine::start(Box::new(radio), 0xA2, None);
        // The fake NAKs unknown commands — 0x1C PTT isn't scripted.
        let r = eng
            .handle()
            .transact(super::super::commands::set_ptt(0xA2, true), Expect::Ack);
        assert_eq!(r.unwrap_err(), CivError::Nak);
    }

    // ── THE WAY OUT: a key-up still queued when the engine is stopped ────────────────────────

    /// What reached the radio once the hold began, what the engine did with the port once released,
    /// and each queued caller's answer.
    type WayOut = (
        Vec<(u8, Vec<u8>)>,
        Vec<&'static str>,
        Vec<Result<Frame, CivError>>,
    );

    /// Stops an engine HELD (see [`Held`]) with `queued` waiting behind it, as a daemon's teardown
    /// stops one whose key-up it gave up waiting for. `refuse_writes`: the port times out every
    /// write once the engine is released.
    fn stop_held(queued: &[Frame], refuse_writes: bool) -> WayOut {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        let (io, hold) = Held::new(radio);
        let eng = CivEngine::start(Box::new(io), 0xA2, None);
        hold.until(eng.stop_flag());
        hold.wait_held();
        if refuse_writes {
            hold.refuse_writes();
        }
        let before = regs.lock().unwrap().log.len();
        // Queued as `transact` queues them, without waiting for the answers.
        let answers: Vec<_> = queued
            .iter()
            .map(|frame| {
                let (tx, rx) = mpsc::sync_channel(1);
                let req = CivRequest {
                    frame: frame.clone(),
                    expect: Expect::Ack,
                    reply_to: Some(tx),
                    unless: None,
                };
                eng.handle.tx.send(req).unwrap();
                rx
            })
            .collect();
        drop(eng); // raises the flag, which ends the hold, and joins the thread
        let wire = regs.lock().unwrap().log[before..].to_vec();
        let answers = answers
            .iter()
            .map(|rx| rx.try_recv().expect("every caller is answered"))
            .collect();
        (wire, hold.after(), answers)
    }

    /// ⛔ STOPPED WITH THE KEY-UP STILL QUEUED, the engine writes it on its way out: only that frame
    /// (not the read, the dial or the KEY queued with it), only once (two were queued), and nothing
    /// awaited after it. Every caller is still answered `Gone`.
    #[test]
    fn a_stopped_engine_writes_a_queued_key_up_once_and_nothing_else() {
        let (wire, after, answers) = stop_held(
            &[
                read_freq(0xA2),
                set_ptt(0xA2, true),
                set_ptt(0xA2, false),
                set_freq(0xA2, 144_200_000, None),
                set_ptt(0xA2, false),
            ],
            false,
        );
        assert_eq!(
            wire,
            vec![(0x1C, vec![0x00, 0x00])],
            "the key-up, once, alone"
        );
        assert_eq!(after, vec!["write"], "one write, and no answer awaited");
        assert_eq!(answers, vec![Err(CivError::Gone); 5]);
    }

    /// The control: with no key-up queued, nothing at all goes out on the way out, the queued KEY
    /// least of all.
    #[test]
    fn a_stopped_engine_with_no_key_up_queued_writes_nothing() {
        let (wire, after, answers) = stop_held(
            &[
                set_ptt(0xA2, true),
                read_freq(0xA2),
                set_freq(0xA2, 144_200_000, None),
            ],
            false,
        );
        assert_eq!(wire, Vec::<(u8, Vec<u8>)>::new(), "nothing went out");
        assert_eq!(after, Vec::<&str>::new());
        assert_eq!(answers, vec![Err(CivError::Gone); 3]);
    }

    /// The way out is bounded: ONE attempt at the key-up, with the port's own timeout. A port that
    /// times it out is not tried again, and nothing waits after it.
    #[test]
    fn the_key_up_on_the_way_out_is_one_attempt() {
        let (wire, after, answers) = stop_held(&[set_ptt(0xA2, false)], true);
        assert_eq!(after, vec!["write"], "one attempt, no retry");
        assert_eq!(
            wire,
            Vec::<(u8, Vec<u8>)>::new(),
            "the port took none of it"
        );
        assert_eq!(answers, vec![Err(CivError::Gone)]);
    }

    /// The scope-stream frames an IC-9700 (`A2`) is sent, byte for byte, once it has said its
    /// scope is on: Main pin, waveform output on. Never the scope itself (`27 10 01`, #644).
    const SCOPE_ON_9700: [[u8; 8]; 2] = [
        [0xFE, 0xFE, 0xA2, 0xE0, 0x27, 0x12, 0x00, 0xFD],
        [0xFE, 0xFE, 0xA2, 0xE0, 0x27, 0x11, 0x01, 0xFD],
    ];

    /// How many times `frame` went out on the wire so far.
    fn sent(regs: &Arc<Mutex<tests_support::Regs>>, frame: &[u8]) -> usize {
        regs.lock()
            .unwrap()
            .wire
            .iter()
            .filter(|w| w.as_slice() == frame)
            .count()
    }

    /// The radio loop's dial poll, run for `dur`: one `03` read after another, the way the service
    /// keeps asking while a radio is connected. A reply or a timeout, it just asks again.
    fn poll_dial_for(h: &CivHandle, dur: Duration) {
        let until = Instant::now() + dur;
        while Instant::now() < until {
            let _ = h.transact(
                read_freq(0xA2),
                Expect::Reply {
                    cmd: 0x03,
                    sub: None,
                },
            );
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// Waits up to 2 s for the scope-enable to have gone out `n` times.
    fn wait_enables(regs: &Arc<Mutex<tests_support::Regs>>, n: usize) -> usize {
        let until = Instant::now() + Duration::from_secs(2);
        while sent(regs, &SCOPE_ON_9700[1]) < n && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
        sent(regs, &SCOPE_ON_9700[1])
    }

    /// `27 10 01`: switch the radio's scope SCREEN on. Nexus must never send it (#644).
    const SCREEN_ON_9700: [u8; 8] = [0xFE, 0xFE, 0xA2, 0xE0, 0x27, 0x10, 0x01, 0xFD];
    /// `27 11 00`: waveform output off — the stream's pause.
    const OUTPUT_OFF_9700: [u8; 8] = [0xFE, 0xFE, 0xA2, 0xE0, 0x27, 0x11, 0x00, 0xFD];

    /// ⭐ #644: AN OVER PAUSES THE STREAM AND NOTHING ELSE. Every keyed state takes the stream
    /// off (the IC-9700 PTT chatter) and the end of the over brings it back, and that used to
    /// re-send `27 10 01` — scope ON — each time, which on an IC-7300 put the scope screen back
    /// over whatever screen the operator had picked at the radio, after every over. The pause and
    /// the resume toggle the waveform OUTPUT only (`27 11`); the screen is never switched.
    #[test]
    fn an_over_pauses_and_resumes_the_output_only_never_the_screen() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        let eng = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        let h = eng.handle();
        poll_dial_for(&h, Duration::from_millis(200));
        eng.set_scope_enabled(true);
        poll_dial_for(&h, Duration::from_millis(300));
        assert_eq!(wait_enables(&regs, 1), 1, "the stream came on");
        // Keyed: the stream pauses.
        eng.set_scope_enabled(false);
        poll_dial_for(&h, Duration::from_millis(300));
        assert_eq!(
            sent(&regs, &OUTPUT_OFF_9700),
            2,
            "at start, and for the over"
        );
        // Unkeyed: it resumes.
        eng.set_scope_enabled(true);
        poll_dial_for(&h, Duration::from_millis(300));
        assert_eq!(
            wait_enables(&regs, 2),
            2,
            "the output came back on after the over"
        );
        assert_eq!(
            sent(&regs, &SCREEN_ON_9700),
            0,
            "the screen was never switched"
        );
        assert!(regs.lock().unwrap().scope_on);
    }

    /// ⭐ #644: A SCOPE THE OPERATOR SWITCHED OFF AT THE RADIO STAYS OFF. Nexus asks (`27 10`)
    /// and, told OFF, sends nothing: no scope ON, and no waveform output either, which would
    /// stream nothing anyway. Asked again a few seconds later, so when the operator turns the
    /// scope on at the radio the stream starts by itself — still without `27 10 01`.
    #[test]
    fn a_scope_switched_off_at_the_radio_is_never_switched_on() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        regs.lock().unwrap().scope_on = false;
        let eng = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        let h = eng.handle();
        eng.set_scope_enabled(true);
        poll_dial_for(&h, Duration::from_millis(800));
        assert_eq!(sent(&regs, &SCREEN_ON_9700), 0, "no scope ON");
        assert_eq!(sent(&regs, &SCOPE_ON_9700[1]), 0, "no waveform output");
        assert!(
            !regs.lock().unwrap().scope_on,
            "the operator's screen stands"
        );
        assert!(
            eng.radio_scope_off(),
            "the note's flag: the scope is off at the radio"
        );

        // The operator turns the scope on at the radio: the stream follows by itself.
        regs.lock().unwrap().scope_on = true;
        poll_dial_for(&h, SCOPE_RECHECK + Duration::from_millis(500));
        assert_eq!(wait_enables(&regs, 1), 1, "the stream started");
        assert_eq!(sent(&regs, &SCREEN_ON_9700), 0, "still no scope ON");
        assert!(!eng.radio_scope_off(), "the note clears");
    }

    /// `27 10`: READ the scope's status — the only `27 10` frame Nexus sends (#644).
    const SCOPE_READ_9700: [u8; 7] = [0xFE, 0xFE, 0xA2, 0xE0, 0x27, 0x10, 0xFD];
    /// `1C 00 01`: PTT on.
    const KEY_9700: [u8; 8] = [0xFE, 0xFE, 0xA2, 0xE0, 0x1C, 0x00, 0x01, 0xFD];

    /// Waits up to 2 s for `frame` to have gone out on the wire.
    fn wait_sent(regs: &Arc<Mutex<tests_support::Regs>>, frame: &[u8]) {
        let until = Instant::now() + Duration::from_secs(2);
        while sent(regs, frame) == 0 {
            assert!(Instant::now() < until, "{frame:02X?} never went out");
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    /// Where `frame` first went out on the wire, if it did.
    fn first_at(regs: &Arc<Mutex<tests_support::Regs>>, frame: &[u8]) -> Option<usize> {
        regs.lock()
            .unwrap()
            .wire
            .iter()
            .position(|w| w.as_slice() == frame)
    }

    /// ⛔ #644: A KEY NEVER WAITS ON A SCOPE READ THAT IS ON THE BUS. FT slot timing is a WSJT-X
    /// parity contract and the `27 10` read is Nexus's own housekeeping, so a key that arrives
    /// while one is out goes on the wire at once: the read is given up, not waited for. Here the
    /// radio never answers the read and the engine's deadline is ten seconds, so a key that
    /// waited for it would take ten seconds.
    #[test]
    fn a_key_never_waits_on_a_scope_read_on_the_bus() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        {
            let mut r = regs.lock().unwrap();
            r.drop_scope_reads = 1;
            r.ack_ptt = true;
        }
        let eng = CivEngine::start_with_deadline(
            Box::new(radio),
            0xA2,
            Some(IcomModel::Ic9700),
            Duration::from_secs(10),
        );
        eng.set_scope_enabled(true);
        wait_sent(&regs, &SCOPE_READ_9700);
        let t = Instant::now();
        let r = eng.handle().transact(set_ptt(0xA2, true), Expect::Ack);
        let took = t.elapsed();
        assert!(r.is_ok(), "the key was answered: {r:?}");
        assert!(
            took < Duration::from_secs(5),
            "the key waited {took:?} on the scope read"
        );
        let read = first_at(&regs, &SCOPE_READ_9700).unwrap();
        assert_eq!(
            first_at(&regs, &KEY_9700),
            Some(read + 1),
            "the key went out right after the read"
        );
    }

    /// ⛔ #644: THE GIVEN-UP READ'S OWN REFUSAL IS NEVER THE KEY'S ANSWER. The radio answers in
    /// order, so an `FA` for the read lands while the key waits; taken as the key's, a key the
    /// radio accepted would read as refused. The key's own `FB` answers it.
    #[test]
    fn a_given_up_scope_reads_refusal_never_answers_the_key() {
        let (radio, push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        {
            let mut r = regs.lock().unwrap();
            r.drop_scope_reads = 1;
            r.drop_ptt_writes = 1; // the answers come below, in the radio's order
        }
        let eng = CivEngine::start_with_deadline(
            Box::new(radio),
            0xA2,
            Some(IcomModel::Ic9700),
            Duration::from_secs(10),
        );
        eng.set_scope_enabled(true);
        wait_sent(&regs, &SCOPE_READ_9700);
        let key = {
            let h = eng.handle();
            std::thread::spawn(move || h.transact(set_ptt(0xA2, true), Expect::Ack))
        };
        wait_sent(&regs, &KEY_9700);
        push.lock().unwrap().extend([
            0xFE, 0xFE, 0xE0, 0xA2, 0xFA, 0xFD, // the read's refusal
            0xFE, 0xFE, 0xE0, 0xA2, 0xFB, 0xFD, // the key's ack
        ]);
        assert!(key.join().unwrap().is_ok(), "the key was accepted");
    }

    /// ⛔ #644: A KEY NEVER WAITS BEHIND A SCOPE READ STILL QUEUED. The engine's own requests
    /// go ahead of callers', so a read queued while the bus was busy used to go out first and the
    /// key after its round trip. A key waiting with it goes first, and the read is dropped.
    #[test]
    fn a_key_never_waits_behind_a_queued_scope_read() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        {
            let mut r = regs.lock().unwrap();
            r.drop_scope_reads = 1;
            r.ack_ptt = true;
            r.off = true; // the bus is busy: the dial read below waits out its deadline
        }
        let eng = CivEngine::start_with_deadline(
            Box::new(radio),
            0xA2,
            Some(IcomModel::Ic9700),
            Duration::from_secs(1),
        );
        let h = eng.handle();
        let dial = {
            let h = h.clone();
            std::thread::spawn(move || {
                let _ = h.transact(
                    read_freq(0xA2),
                    Expect::Reply {
                        cmd: 0x03,
                        sub: None,
                    },
                );
            })
        };
        wait_sent(&regs, &read_freq(0xA2).to_bytes());
        eng.set_scope_enabled(true); // the read is queued behind the dial read
        std::thread::sleep(Duration::from_millis(50));
        let key = {
            let h = h.clone();
            std::thread::spawn(move || h.transact(set_ptt(0xA2, true), Expect::Ack))
        };
        std::thread::sleep(Duration::from_millis(50));
        regs.lock().unwrap().off = false;
        dial.join().unwrap();
        assert!(key.join().unwrap().is_ok(), "the key was answered");
        let keyed = first_at(&regs, &KEY_9700).expect("the key went out");
        assert!(
            first_at(&regs, &SCOPE_READ_9700).is_none_or(|read| read > keyed),
            "no scope read went out ahead of the key"
        );
    }

    /// #644: A RADIO THAT REFUSES THE READ (`FA`) STILL STREAMS. It cannot say whether its scope
    /// is on, so the output goes on as it always did — and the scope itself is never switched.
    #[test]
    fn a_refused_scope_read_still_turns_the_output_on() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        regs.lock().unwrap().nak_scope_reads = 1;
        let eng = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        eng.set_scope_enabled(true);
        assert_eq!(wait_enables(&regs, 1), 1, "the output came on");
        assert_eq!(sent(&regs, &SCOPE_READ_9700), 1, "asked once");
        assert_eq!(
            sent(&regs, &SCREEN_ON_9700),
            0,
            "the screen was never switched"
        );
        assert!(!eng.radio_scope_off(), "no note: the radio did not say off");
    }

    /// #644: A READ NOBODY ANSWERS STILL STREAMS, once its deadline passes, the same way.
    #[test]
    fn an_unanswered_scope_read_still_turns_the_output_on() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        regs.lock().unwrap().drop_scope_reads = 1;
        let eng = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        eng.set_scope_enabled(true);
        assert_eq!(wait_enables(&regs, 1), 1, "the output came on");
        assert_eq!(sent(&regs, &SCOPE_READ_9700), 1, "asked once");
        assert_eq!(
            sent(&regs, &SCREEN_ON_9700),
            0,
            "the screen was never switched"
        );
        assert!(!eng.radio_scope_off(), "no note: the radio did not say off");
    }

    /// #644: AN ANSWER THAT LANDS AFTER THE KEY TURNS NOTHING ON. The read went out unkeyed; by
    /// the time the radio says ON, an over has begun and the stream is no longer wanted, so the
    /// output stays off (the IC-9700's PTT-chatter pause) and only the pause goes out.
    #[test]
    fn a_scope_answer_after_keying_turns_nothing_on() {
        let (radio, push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        regs.lock().unwrap().drop_scope_reads = 1;
        let eng = CivEngine::start_with_deadline(
            Box::new(radio),
            0xA2,
            Some(IcomModel::Ic9700),
            Duration::from_secs(10),
        );
        eng.set_scope_enabled(true);
        wait_sent(&regs, &SCOPE_READ_9700);
        eng.set_scope_enabled(false); // keyed
        std::thread::sleep(Duration::from_millis(50));
        push.lock()
            .unwrap()
            .extend([0xFE, 0xFE, 0xE0, 0xA2, 0x27, 0x10, 0x01, 0xFD]); // the late "ON"
        wait_sent(&regs, &OUTPUT_OFF_9700); // the pause, once the read is answered
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(sent(&regs, &SCOPE_ON_9700[1]), 0, "no output while keyed");
        assert_eq!(sent(&regs, &SCOPE_ON_9700[0]), 0, "no Main pin either");
        assert_eq!(
            sent(&regs, &SCREEN_ON_9700),
            0,
            "the screen was never switched"
        );
    }

    /// ⭐ ON A SHARED BUS THE SCOPE IS NEVER TURNED OFF. Another program on the same radio (wfview
    /// behind its virtual port) is drawing its own waterfall from the one waveform output, so the
    /// `27 11 00` an ordinary bus gets at start and on every disable would blank it. The enable
    /// still goes out. The ordinary bus is pinned alongside, so the rule cannot leak to it.
    #[test]
    fn a_shared_bus_never_turns_the_scope_off() {
        const OFF_9700: [u8; 8] = [0xFE, 0xFE, 0xA2, 0xE0, 0x27, 0x11, 0x00, 0xFD];
        for shared in [true, false] {
            let (radio, _push) = FakeRadio::new(0xA2);
            let regs = radio.regs();
            let eng = CivEngine::start_on_bus(
                Box::new(radio),
                0xA2,
                Some(IcomModel::Ic9700),
                REQUEST_DEADLINE,
                shared,
            );
            let h = eng.handle();
            poll_dial_for(&h, Duration::from_millis(200));
            eng.set_scope_enabled(true);
            poll_dial_for(&h, Duration::from_millis(200));
            assert_eq!(wait_enables(&regs, 1), 1, "shared={shared}: the enable");
            eng.set_scope_enabled(false);
            poll_dial_for(&h, Duration::from_millis(300));
            let offs = sent(&regs, &OFF_9700);
            if shared {
                assert_eq!(offs, 0, "no scope-off on a shared bus");
            } else {
                assert_eq!(offs, 2, "an ordinary bus: at start, and on the disable");
            }
        }
    }

    /// ⭐ A RADIO SWITCHED OFF AND ON AGAIN WHILE THE PORT STAYS OPEN GETS ITS SCOPE BACK. The
    /// radio forgets that its waveform output was switched on when it powers down, and the port
    /// staying open means the engine never restarts, so the enable it sent once is not sent
    /// again unless the engine notices the radio was gone. Here the dial poll goes unanswered for
    /// 1.5 s (the radio is off), then is answered again: the whole enable sequence goes out a
    /// second time, byte for byte, exactly once.
    #[test]
    fn a_radio_switched_off_and_on_gets_the_scope_enable_again() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        let eng = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        let h = eng.handle();
        eng.set_scope_enabled(true);
        poll_dial_for(&h, Duration::from_millis(300));
        assert_eq!(wait_enables(&regs, 1), 1, "the first enable");

        regs.lock().unwrap().off = true; // switched off, the port stays open
        poll_dial_for(&h, Duration::from_millis(1_500));
        assert_eq!(
            sent(&regs, &SCOPE_ON_9700[1]),
            1,
            "nothing re-sent into the silence"
        );

        regs.lock().unwrap().off = false; // switched back on
        poll_dial_for(&h, Duration::from_millis(400));
        assert_eq!(wait_enables(&regs, 2), 2, "the enable went out again");
        for f in SCOPE_ON_9700 {
            assert_eq!(sent(&regs, &f), 2, "{f:02X?} re-sent once");
        }
        // And once only: a radio that stays on is not sent it again.
        poll_dial_for(&h, Duration::from_millis(600));
        assert_eq!(
            sent(&regs, &SCOPE_ON_9700[1]),
            2,
            "no repeat while it stays on"
        );
    }

    /// The radio is off when the scope is switched on, so the enable itself goes unanswered: it
    /// goes out again when the radio comes on.
    #[test]
    fn a_scope_enable_the_radio_never_answered_goes_out_again_when_it_answers() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        regs.lock().unwrap().off = true;
        let eng = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        let h = eng.handle();
        eng.set_scope_enabled(true);
        poll_dial_for(&h, Duration::from_millis(1_500));
        assert_eq!(
            sent(&regs, &SCOPE_ON_9700[1]),
            1,
            "sent once into the silence"
        );
        regs.lock().unwrap().off = false;
        poll_dial_for(&h, Duration::from_millis(400));
        assert_eq!(
            wait_enables(&regs, 2),
            2,
            "sent again once the radio answers"
        );
    }

    /// The controls. One lost reply from a radio that is otherwise talking is not a power cycle,
    /// and a radio whose scope Nexus does not want is sent nothing when it comes back.
    #[test]
    fn a_lost_reply_or_an_unwanted_scope_sends_no_enable_again() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        let eng = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        let h = eng.handle();
        eng.set_scope_enabled(true);
        poll_dial_for(&h, Duration::from_millis(300));
        assert_eq!(wait_enables(&regs, 1), 1);
        // One poll goes unanswered (a lost reply), then the radio answers again.
        regs.lock().unwrap().off = true;
        let _ = h.transact(
            read_freq(0xA2),
            Expect::Reply {
                cmd: 0x03,
                sub: None,
            },
        );
        regs.lock().unwrap().off = false;
        poll_dial_for(&h, Duration::from_millis(600));
        assert_eq!(
            sent(&regs, &SCOPE_ON_9700[1]),
            1,
            "a lost reply is not a power cycle"
        );

        // Scope not wanted: a power cycle re-sends neither the enable nor the disable.
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        let eng = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        let h = eng.handle();
        poll_dial_for(&h, Duration::from_millis(300));
        let before = regs.lock().unwrap().wire.len();
        regs.lock().unwrap().off = true;
        poll_dial_for(&h, Duration::from_millis(1_500));
        regs.lock().unwrap().off = false;
        poll_dial_for(&h, Duration::from_millis(400));
        let scope_frames = regs.lock().unwrap().wire[before..]
            .iter()
            .filter(|w| w.get(4) == Some(&0x27))
            .count();
        assert_eq!(
            scope_frames, 0,
            "nothing about the scope when it is not wanted"
        );
    }

    /// While the radio is off, a frame from ANOTHER radio on the bus (`94`) and an echo of our
    /// own dial read are not the radio coming back: only a frame from the radio's own address is.
    #[test]
    fn another_address_or_an_echo_is_not_the_radio_coming_back() {
        let (radio, push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        let eng = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        let h = eng.handle();
        eng.set_scope_enabled(true);
        poll_dial_for(&h, Duration::from_millis(300));
        assert_eq!(wait_enables(&regs, 1), 1);
        regs.lock().unwrap().off = true;
        poll_dial_for(&h, Duration::from_millis(1_500));
        // A second radio's transceive push and an echo of our own dial read.
        push.lock().unwrap().extend([
            0xFE, 0xFE, 0x00, 0x94, 0x00, 0x00, 0x00, 0x74, 0x14, 0x00, 0xFD,
        ]);
        push.lock()
            .unwrap()
            .extend([0xFE, 0xFE, 0xA2, 0xE0, 0x03, 0xFD]);
        poll_dial_for(&h, Duration::from_millis(500));
        assert_eq!(
            sent(&regs, &SCOPE_ON_9700[1]),
            1,
            "another address is not the radio"
        );
        // The control: the radio itself answering does re-arm.
        regs.lock().unwrap().off = false;
        poll_dial_for(&h, Duration::from_millis(400));
        assert_eq!(wait_enables(&regs, 2), 2);
    }

    /// A lost reply from a radio that has been talking for well over the gone threshold is still
    /// not a power cycle: every frame the radio sends keeps it heard.
    #[test]
    fn a_lost_reply_after_long_talking_is_not_a_power_cycle() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        let eng = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        let h = eng.handle();
        eng.set_scope_enabled(true);
        poll_dial_for(&h, Duration::from_millis(1_500));
        assert_eq!(wait_enables(&regs, 1), 1);
        regs.lock().unwrap().off = true;
        let _ = h.transact(
            read_freq(0xA2),
            Expect::Reply {
                cmd: 0x03,
                sub: None,
            },
        );
        regs.lock().unwrap().off = false;
        poll_dial_for(&h, Duration::from_millis(600));
        assert_eq!(
            sent(&regs, &SCOPE_ON_9700[1]),
            1,
            "a late lost reply is not a power cycle"
        );
    }
}
