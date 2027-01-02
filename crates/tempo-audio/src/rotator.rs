//! Antenna rotator control via Hamlib's `rotctld` daemon over TCP — the same
//! daemon-over-TCP pattern as the `rigctld` CAT path, so Nexus needs no C dependency.
//! The operator runs `rotctld -m <model> -r <port> -t <tcp>` (or points a rig with a
//! built-in rotor); Nexus connects and sends `P <az> <el>` to turn the antenna and `p`
//! to read where it is, and asks `\dump_state` what the rotator's backend accepts — whether it
//! has an elevation axis at all, and the elevation range it reaches ([`Limits`]).
//!
//! ⭐ **A COMMAND THAT GOT NO ANSWER IS A FAILURE.** This module used to say the opposite,
//! and it is the worst defect the 2026-08-18 rotor review found. `point`/`point_azel` read
//! one 64-byte gulp with `.unwrap_or(0)` and then accepted an EMPTY reply as an ack — so a
//! read timeout, a reset and a peer that closed all collapsed into `Ok(())`. rotctld answers
//! every set command with an `RPRT <n>` line in non-extended mode, so an empty reply could
//! only ever mean failure; it was being read as success. The blast radius was the whole
//! pointing story: the manual slew and the ↗ point-at-call returned success with the antenna
//! motionless, and in a satellite pass `send_rot_step` turned the phantom ack into
//! `RotOutcome::AzElOk`, which reset the miss counter — so `MISS_LIMIT`, `gave_up()` and the
//! "the rotator stopped answering, point it yourself" alert were UNREACHABLE for a daemon that
//! went silent. For a mast the operator cannot see from the shack, a pointing command that
//! silently did nothing is the worst possible failure mode.
//!
//! Everything here now requires a positive `RPRT 0`, reads until a complete line against an
//! overall deadline (a split reply is not a foreign one), and reports what the daemon said.
//! The shape is deliberately the CAT client's — see `rig.rs`'s `command`, whose comment
//! ("An incomplete reply is an ERROR … so callers never treat a partial or timed-out answer as
//! success") was the rule this module was missing.

use std::cell::Cell;
use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::Mutex;
use std::time::{Duration, Instant};

mod shared;
mod watch;

pub use shared::{fresh_position, latest_limits, latest_position};

/// Per-read window. Bounds one wait, never the whole reply — the deadlines below do that.
const READ_WINDOW: Duration = Duration::from_millis(500);

/// How long to wait for a rotctld that has accepted the connection and gone quiet, for a
/// command that MOVES something.
///
/// ⚠️ **Reconciled with Hamlib's own budget, measured rather than guessed.** rotctld does not
/// answer a `P` until its backend has finished timing out and retrying, and that budget is
/// per-model: `rotctl -m <n> -L` on the bundled 4.7.1 gives `timeout × (retry + 1) +
/// post_write_delay` = 800 ms for EasyComm II/III and GS-232 generic, 1 650 ms for the
/// GS-232A/B family, 1 900 ms for all three SPIDs, 4 000 ms for the M2 RC2800, 5 000 ms for the
/// rotorez family (Rotor-EZ, DCU, ERC, RT-21, YRC-1) and 12 000 ms for the Prosistels. The old
/// value was 800 ms — shorter than Hamlib's own budget for every curated model but two, so a
/// slow-but-working rotator read as done as well.
///
/// 4 000 ms covers ONE FULL ATTEMPT of every curated backend (the longest single `timeout` is
/// the Prosistel's 3 000 ms) and the entire retry budget of the GS-232, SPID and EasyComm
/// families. It deliberately does NOT cover the rotorez family's or the Prosistel's last
/// retries: a 12 s block would stall the satellite track's 3 s tick — and hence its Doppler —
/// for a rotator that is almost certainly dead. What absorbs the difference is
/// `TrackDriver::MISS_LIMIT`: five consecutive silences before the mast is given up, and one
/// success forgives them all, so an intermittent controller that answers on Hamlib's third
/// retry costs a miss, not the pass.
///
/// ⚠️ **Sized for a rotator reached over the internet, too (2026-11-03).** It was 3 500 ms. A
/// GS-232 `W` reads no reply, so the move itself is quick; what a move waits for is rotctld's ONE
/// command lock, held by whichever position read is in flight. That read is Hamlib's GS-232 worst
/// case — 1 800 ms at its own defaults (`4 × (400 + 50)`, what an External rotctld runs), 2 100 ms
/// under the integrated daemon's `-C` ([`crate::rigctld_proc::rotctld_args`]), 2 600 ms for a SPID
/// — and an External rotctld across the internet adds its round trip on top. 4 000 ms keeps a
/// half-second round trip inside the budget for every one of those.
const CMD_DEADLINE_MS: u64 = 4_000;

/// The same for a position READ.
///
/// ⚠️ **It was 1 500 ms, shorter than Hamlib's own answer time** (2026-11-03, a tester's GS-232A
/// and GS-232B rotators "losing connection" over the internet). Hamlib's GS-232 backends answer
/// `p` only after up to `retry + 1` attempts of `timeout + post_write_delay` each: 1 800 ms at the
/// bundled defaults. Every read Hamlib rescued on its last attempt reached the operator as "not
/// answering". 3 000 ms covers that budget and the integrated daemon's `-C` one (2 100 ms for a
/// GS-232, 2 600 ms for a SPID) with room for an internet round trip to an External rotctld.
/// The polls are single-flight, so a longer wait slows a dead rotator's polls down rather than
/// piling them up.
const POLL_DEADLINE_MS: u64 = 3_000;

/// Cap on the TCP connect itself. Without one, an external rotctld on an unreachable host
/// stalls for the OS SYN timeout (~75 s on Linux, ~21 s on Windows) inside a 2 s poll.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);

/// rotctld `P` — point to `az_deg` (normalized to [0,360)), elevation 0.
///
/// ⚠️ **Elevation 0 is a COMMAND, not a blank.** On an az/el rotator this line lays the antenna
/// on the horizon. It is right for a rotator with no elevation axis, and for the satellite
/// track's fallback after a mount has REFUSED elevation; a manual move goes through
/// [`point_keeping`], which sends it only when there is no elevation to keep: no elevation axis
/// (or a daemon that declares nothing), or a rotator that cannot report where it is.
pub fn point_line(az_deg: f64) -> String {
    format!("P {} 0\n", wire_az(az_deg))
}

/// rotctld `P` — point to `az_deg` (normalized to [0,360)) and `el_deg` (clamped to the
/// [0,180] a flip-capable mount can reach; the mount's real ceiling is Hamlib's to enforce,
/// and it now says so out loud instead of being clamped away here). The elevation-capable
/// form used to track a satellite pass.
pub fn point_line_azel(az_deg: f64, el_deg: f64) -> String {
    format!("P {} {:.1}\n", wire_az(az_deg), el_deg.clamp(0.0, 180.0))
}

/// One azimuth, as the wire carries it: rounded to the tenth of a degree the `P` command is
/// written in, and THEN normalized into [0,360).
///
/// ⚠️ **The order is the fix.** Normalising first and formatting after put `360.0` on the wire
/// for anything from 359.95° up, because `{:.1}` rounds. A Green Heron RT-21 declares
/// `max_az 359.9` (bundled Hamlib caps, model 405), so rotctld refuses those bearings outright
/// — the top 0.15° of the compass was unreachable on that controller, and before this module
/// told the truth about replies, the refusal was reported as success. Rounding first makes
/// 359.96° land on `0.0`, which is the same bearing and is inside every backend's range.
fn wire_az(az_deg: f64) -> String {
    format!("{:.1}", ((az_deg * 10.0).round() / 10.0).rem_euclid(360.0))
}

fn connect(addr: &str) -> std::io::Result<TcpStream> {
    // Resolve first so a bare host name is a NAMED error rather than a bad address: the
    // external-rotctld field takes `host:port` and `192.168.1.50` alone is not one.
    let sock = addr
        .to_socket_addrs()
        .map_err(|e| {
            std::io::Error::new(
                e.kind(),
                format!("rotctld address {addr:?} is not host:port ({e})"),
            )
        })?
        .next()
        .ok_or_else(|| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                format!("rotctld address {addr:?} resolved to nothing"),
            )
        })?;
    let s = TcpStream::connect_timeout(&sock, CONNECT_TIMEOUT)?;
    s.set_read_timeout(Some(READ_WINDOW))?;
    s.set_write_timeout(Some(READ_WINDOW))?;
    Ok(s)
}

/// In what order this Nexus was asked to stop and to move each rotctld: one count, going up at
/// every press and every move written, and what stands per address.
struct Order {
    count: u64,
    links: BTreeMap<String, Link>,
}

/// What [`Order`] holds of one rotctld. Zero: never.
#[derive(Clone, Default)]
struct Link {
    /// The newest STOP pressed.
    stopped: u64,
    /// The newest hand move asked for ([`turn_by_hand`]).
    by_hand: u64,
    /// When the trackers had let go for that move. A step one of them decided on earlier is not
    /// written any more.
    let_go: u64,
    /// The last move written.
    last: Option<Moved>,
}

/// A move as it was written: when, the press it carries out, and its line.
#[derive(Clone)]
struct Moved {
    at: u64,
    /// When it was first on its way. Writing it again does not make it younger ([`AGAIN_FOR`]).
    first: Instant,
    asked: AskedAt,
    line: String,
}

impl Link {
    /// When the last move was written.
    fn moved(&self) -> Option<u64> {
        self.last.as_ref().map(|m| m.at)
    }
}

static ORDER: Mutex<Order> = Mutex::new(Order {
    count: 0,
    links: BTreeMap::new(),
});

fn order() -> std::sync::MutexGuard<'static, Order> {
    ORDER.lock().unwrap_or_else(|e| e.into_inner())
}

impl Order {
    fn next(&mut self) -> u64 {
        self.count += 1;
        self.count
    }

    fn link(&mut self, addr: &str) -> &mut Link {
        self.links.entry(addr.to_string()).or_default()
    }

    fn stopped_since(&mut self, addr: &str, asked: AskedAt) -> bool {
        self.link(addr).stopped > asked.press
    }

    /// Why a move asked for at `asked` is not to be written any more, if it is not.
    fn given_up(&mut self, addr: &str, asked: AskedAt) -> std::io::Result<()> {
        let link = self.link(addr);
        let replaced = match asked.step {
            None => link.by_hand > asked.press,
            Some(step) => link.let_go > step,
        };
        if link.stopped > asked.press {
            Err(std::io::Error::other(STOPPED))
        } else if replaced {
            Err(std::io::Error::other(REPLACED))
        } else {
            Ok(())
        }
    }
}

/// The moment of a press, a move's or a STOP's: read ONCE, when the press arrives and before
/// anything waits ([`asked_now`]), and handed to everything the press does. A STOP ends the moves
/// asked for before it, and leaves those asked for after it, whenever either gets to the wire.
///
/// ⭐ **A move asked for before a STOP is never written after it.** A hand move halts the mast, asks
/// up to two questions (`\dump_state`, `p`) and only then sends its `P`, and each of those can take
/// seconds. A moment read after any of them is later than a STOP pressed meanwhile, wherever it was
/// pressed, and the mast then started after the STOP. A tracker's moves carry the press that started
/// the tracker ([`AskedAt::step_now`]), so every STOP after that press ends all of them.
#[derive(Clone, Copy, Debug)]
pub struct AskedAt {
    press: u64,
    /// For a tracker's move: when the tracker decided on it.
    step: Option<u64>,
}

impl AskedAt {
    /// Was this pressed before `other`?
    pub fn is_before(self, other: Self) -> bool {
        self.press < other.press
    }

    /// A move a tracker decides on now, asked for by the press that started the tracker. Read it
    /// BEFORE looking whether the tracker still owns the mast.
    pub fn step_now(self) -> Self {
        AskedAt {
            step: Some(order().count),
            ..self
        }
    }
}

/// The moment of a move, or a STOP, pressed now ([`AskedAt`]).
pub fn asked_now() -> AskedAt {
    AskedAt {
        press: order().next(),
        step: None,
    }
}

/// Why a move ended when the rotator was stopped after it was asked for.
const STOPPED: &str = "the rotator was stopped, so this move was given up. Turn it again if you \
                       still want it";

/// Why a move ended when the operator turned the rotator by hand after it was asked for.
const REPLACED: &str = "a newer move took the place of this one";

/// Asked with [`ORDER`] held, right before the line is written, so no STOP can be counted between
/// the look and the write. An `Err` is the exchange's result, and nothing is written.
type BeforeWrite<'a> = &'a dyn Fn(&mut Order) -> std::io::Result<()>;

/// Send `line` and read the daemon's answer to it, reading until the reply is COMPLETE rather
/// than taking one gulp: rotctld can split a line across reads, and half of `RPRT 0` is not an
/// error reply, it is an unfinished one.
///
/// `want_lines` is how many lines a good answer has (1 for a set command's `RPRT`, 2 for a
/// position's `az`/`el`); an `RPRT` line always ends the read, because an error reply is one
/// line whatever was asked. Nothing at all by the deadline is an ERROR — never an empty string
/// a caller might read as an ack.
fn ask(addr: &str, line: &str, want_lines: usize, deadline_ms: u64) -> std::io::Result<String> {
    exchange(addr, line, deadline_ms, None, |text| {
        whole(text, want_lines)
    })
}

/// [`ask`]'s rule for when a reply is whole.
fn whole(text: &str, want_lines: usize) -> bool {
    let complete = text.lines().filter(|l| !l.trim().is_empty()).count();
    complete >= want_lines || text.lines().any(|l| l.trim_start().starts_with("RPRT"))
}

/// [`ask`] with its own rule for when a reply is whole: `done` is asked of everything read so
/// far each time it ends with a newline. `\dump_state` needs this — its length depends on the
/// Hamlib that answers ([`dump_state_done`]).
///
/// ⚠️ **A connection rotctld dropped without an answer is made once more.** Hamlib's rotctld
/// (4.6.5, and the bundled 4.7.1) closes a finished connection's socket three times over, and when
/// the next connection has been given the same descriptor in between, the later closes land on
/// that one: it is reset within a few milliseconds, on a link and a rotator with nothing wrong.
/// Seen on 4.6.5 about once in 2,000 commands sent back to back on a busy computer. A refusal, a
/// silence and a refused connection are not this and are never sent again. Every command here may
/// be sent twice (a `P` names a place, not a step), except behind a [`stop`]: the resend would set
/// the mast moving again after the operator stopped it. `before_write` decides that, for the first
/// try as for the second ([`send_move`]). Both connections share one deadline for the answer.
fn exchange(
    addr: &str,
    line: &str,
    deadline_ms: u64,
    before_write: Option<BeforeWrite>,
    done: impl Fn(&str) -> bool,
) -> std::io::Result<String> {
    exchange_kept(
        addr,
        line,
        deadline_ms,
        before_write,
        &Cell::new(None),
        done,
    )
}

/// [`exchange`], leaving in `unanswered` the connection of a command that got no answer in time.
fn exchange_kept(
    addr: &str,
    line: &str,
    deadline_ms: u64,
    before_write: Option<BeforeWrite>,
    unanswered: &Cell<Option<TcpStream>>,
    done: impl Fn(&str) -> bool,
) -> std::io::Result<String> {
    let started = Instant::now();
    let mut deadline = None;
    let held = Cell::new(false);
    let mut attempt = || match connect(addr) {
        Ok(mut s) => {
            let by = *deadline
                .get_or_insert_with(|| Instant::now() + Duration::from_millis(deadline_ms));
            let wrote = match before_write {
                None => s.write_all(line.as_bytes()),
                Some(look) => {
                    let mut order = order();
                    match look(&mut order) {
                        Ok(()) => s.write_all(line.as_bytes()),
                        Err(e) => {
                            held.set(true);
                            Err(e)
                        }
                    }
                }
            };
            let result = wrote.and_then(|()| read_answer(&mut s, line, by, deadline_ms, &done));
            if matches!(&result, Err(e) if e.kind() == std::io::ErrorKind::TimedOut) {
                unanswered.set(Some(s));
            }
            (result, true)
        }
        Err(e) => (Err(e), false),
    };
    let (mut result, mut connected) = attempt();
    let mut hung_up = false;
    if connected && dropped(&result) {
        let again = attempt();
        hung_up = again.1 && dropped(&again.0);
        // Dropped again, or nobody there now: the first answer says what happened.
        if again.1 && !dropped(&again.0) {
            (result, connected) = again;
            if result.is_ok() {
                watch::note_rescue(addr);
            }
        }
    }
    // A command Nexus itself held back says nothing about the link.
    if held.get() {
        return result;
    }
    let heard = watch::heard(&result, connected, deadline_ms);
    watch::note(addr, line, heard, started.elapsed());
    // rotctld 4.7.1 says `RPRT -6` by hanging up without a word ([`controller_streak`]).
    let failed = if hung_up {
        Some(true)
    } else {
        // rotctld answers this one from memory, with the link gone too: no sign of a good link.
        watch::controller_failed(&result).filter(|failed| *failed || line != DUMP_STATE)
    };
    watch::note_controller(addr, failed);
    result
}

/// Did rotctld drop the connection, rather than answer, refuse or keep silent?
fn dropped(result: &std::io::Result<String>) -> bool {
    result.as_ref().is_err_and(|e| is_drop(e.kind()))
}

/// The ways a dropped connection reads: closed, or reset.
fn is_drop(kind: std::io::ErrorKind) -> bool {
    use std::io::ErrorKind::{BrokenPipe, ConnectionAborted, ConnectionReset, UnexpectedEof};
    matches!(
        kind,
        UnexpectedEof | ConnectionReset | ConnectionAborted | BrokenPipe
    )
}

/// [`exchange`] once the line is written: read the answer until `deadline` (`deadline_ms` is the
/// same limit as the message gives it).
fn read_answer(
    s: &mut TcpStream,
    line: &str,
    deadline: Instant,
    deadline_ms: u64,
    done: impl Fn(&str) -> bool,
) -> std::io::Result<String> {
    let mut out = Vec::with_capacity(64);
    let mut buf = [0u8; 256];
    loop {
        match s.read(&mut buf) {
            Ok(0) => {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::UnexpectedEof,
                    format!(
                        "rotctld closed the connection without answering {:?}",
                        line.trim()
                    ),
                ));
            }
            Ok(n) => {
                out.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&out);
                if text.ends_with('\n') && done(&text) {
                    return Ok(text.to_string());
                }
            }
            // A per-read window expiring is not the answer; the deadline below is.
            Err(ref e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) => {}
            Err(e) => return Err(e),
        }
        if Instant::now() >= deadline {
            return Err(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                format!(
                    "the rotator did not answer {:?} within {deadline_ms} ms (got {:?}) — \
                     check that the controller is powered on, on the right port, and at the \
                     baud rate its model needs",
                    line.trim(),
                    String::from_utf8_lossy(&out)
                ),
            ));
        }
    }
}

/// Send a command that MOVES something and insist on `RPRT 0`.
///
/// Anything else is an error carrying what the daemon actually said, because that string is the
/// diagnosis: `RPRT -1` is an out-of-range bearing (a Green Heron refuses past 359.9°),
/// `RPRT -11` a function the backend does not implement, `RPRT -6` an I/O error on the serial
/// link to the controller.
fn command(addr: &str, line: &str, before_write: Option<BeforeWrite>) -> std::io::Result<()> {
    command_kept(addr, line, before_write, &Cell::new(None))
}

/// [`command`], with [`exchange_kept`]'s `unanswered`.
fn command_kept(
    addr: &str,
    line: &str,
    before_write: Option<BeforeWrite>,
    unanswered: &Cell<Option<TcpStream>>,
) -> std::io::Result<()> {
    let reply = exchange_kept(
        addr,
        line,
        CMD_DEADLINE_MS,
        before_write,
        unanswered,
        |text| whole(text, 1),
    )?;
    let rprt = reply
        .lines()
        .map(str::trim)
        .find(|l| l.starts_with("RPRT"))
        .ok_or_else(|| {
            std::io::Error::other(format!(
                "rotctld answered {:?} with {:?}, which is not an RPRT reply",
                line.trim(),
                reply.trim()
            ))
        })?;
    if rprt == "RPRT 0" {
        return Ok(());
    }
    Err(std::io::Error::other(Refused {
        code: rprt_code(rprt),
        text: format!("the rotator refused {:?}: {rprt}", line.trim()),
    }))
}

/// Send a `P` that was asked for at `asked`, unless the rotator was stopped since, or a newer move
/// took its place.
///
/// ⚠️ **A STOP can overtake a move that is already written.** rotctld runs one command at a time
/// and hands its lock to whichever client gets there first, so while a position read holds it, an
/// `S` sent after a `P` can run before it, and the mast then starts after the STOP (rotctld 4.6.5
/// on a GS-232B: 6 of 170 with the STOP pressed while the move waited). So when a STOP came after
/// this move was written, the mast is put right behind it ([`settle`]).
fn send_move(addr: &str, line: &str, asked: AskedAt) -> std::io::Result<()> {
    write_move(addr, line, asked, None).1
}

/// [`send_move`], and when its line was written, if it was. With `again` it is that move, written
/// before, and goes only while no other has been written since, and for [`AGAIN_FOR`].
fn write_move(
    addr: &str,
    line: &str,
    asked: AskedAt,
    again: Option<&Moved>,
) -> (Option<u64>, std::io::Result<()>) {
    let first = again.map_or_else(Instant::now, |m| m.first);
    let written = Cell::new(None);
    let unanswered = Cell::new(None);
    let result = command_kept(
        addr,
        line,
        Some(&|order: &mut Order| {
            order.given_up(addr, asked)?;
            let before = written.get().or(again.map(|m| m.at));
            let late = first.elapsed() >= AGAIN_FOR;
            if again.is_some() && (late || order.link(addr).moved() != before) {
                return Err(std::io::Error::other(REPLACED));
            }
            let at = order.next();
            order.link(addr).last = Some(Moved {
                at,
                first,
                asked,
                line: line.to_string(),
            });
            written.set(Some(at));
            Ok(())
        }),
        &unanswered,
    );
    if let Some(s) = unanswered.take() {
        listen_on(addr, asked, s);
    }
    if written.get().is_none() || !order().stopped_since(addr, asked) {
        return (written.get(), result);
    }
    let result = settle(addr).and_then(|()| Err(std::io::Error::other(STOPPED)));
    (written.get(), result)
}

/// How long after a move was first on its way Nexus may write it once more by itself ([`settle`]).
/// Everything that asks for it comes within the 4 s of [`CMD_DEADLINE_MS`] or little more. Later
/// than this a move goes only when somebody asks for it: the mast is stopped instead.
const AGAIN_FOR: Duration = Duration::from_secs(10);

/// ⏱ How long a move nobody answered in time is still listened for. A STOP does not end the
/// listening, it is what it is for, but from then on only an `S` can follow the move.
const LATE_MOVE_FOR: Duration = Duration::from_secs(60);

/// A move that got no answer in time can still wait in rotctld, behind the position reads of a slow
/// controller, and run after a STOP that went out meanwhile (seen on 4.6.5: 3.8 s after the `S`,
/// for a move given up before the STOP was pressed). rotctld answers it when it has run, so its
/// connection `s` is listened on, on a thread of its own, and the mast is then put right behind it.
///
/// ⚠️ Nexus's half of the connection is closed first, as it always was at this point: a server that
/// serves one connection at a time must not be kept from hearing the STOP.
fn listen_on(addr: &str, asked: AskedAt, mut s: TcpStream) {
    let _ = s.shutdown(std::net::Shutdown::Write);
    let addr = addr.to_string();
    let _ = std::thread::Builder::new()
        .name("rotator-late-move".into())
        .spawn(move || {
            let by = Instant::now() + LATE_MOVE_FOR;
            let heard = read_answer(&mut s, "P", by, 0, |text| whole(text, 1));
            let never = matches!(&heard, Err(e) if e.kind() == std::io::ErrorKind::TimedOut);
            drop(s);
            if !never && order().stopped_since(&addr, asked) {
                let _ = settle(&addr);
            }
        });
}

/// Behind a move that a STOP overtook: leave the mast as the operator last asked for it.
///
/// - Nothing was asked for since the STOP: stopped. ⚠️ **Whichever move this is.** Of several on
///   their way before the STOP, any can be the one rotctld runs last, so each has an `S` behind it.
/// - A move asked for after the STOP was written: that one. The old move may have run after it and
///   turned the mast to the old place, so its line goes again (a `P` names a place, not a step).
///   One the rotator does not take, or that is older than [`AGAIN_FOR`], leaves the mast stopped.
///
/// A move written while the `S` was on its way may have been ended by it, so then it looks again.
///
/// ⭐ **It ends, and leaves nothing to be sent later.** Each move is written again once at most. One
/// that did not reach rotctld counts as not taken like one it refused: rotctld is away, and a move
/// that waited for it to come back would turn the mast with nobody asking. Then the `S` goes, and
/// that is the end: one that was not taken is tried again for [`STOP_AGAIN_FOR`], and only while no
/// newer move was written. ⏱ It looks again only when a newer move was written meanwhile, and for
/// [`AGAIN_FOR`]. A newer STOP leaves no move that stands, so only an `S` follows it.
fn settle(addr: &str) -> std::io::Result<()> {
    let until = Instant::now() + AGAIN_FOR;
    let mut not_taken = None;
    let mut stopped = false;
    loop {
        let (moved, stands) = {
            let mut order = order();
            let last = order.link(addr).last.clone();
            let stands = last
                .filter(|m| m.first.elapsed() < AGAIN_FOR && order.given_up(addr, m.asked).is_ok());
            (order.link(addr).moved(), stands)
        };
        if let Some(newer) = stands.filter(|m| not_taken != Some(m.at)) {
            let (written, said) = write_move(addr, &newer.line, newer.asked, Some(&newer));
            // With an `S` taken behind the overtaken move there is nothing left to stop.
            if said.is_ok() || stopped {
                return Ok(());
            }
            not_taken = written.or(Some(newer.at));
            continue;
        }
        let none_newer = |order: &mut Order| {
            if order.link(addr).moved() == moved {
                Ok(())
            } else {
                Err(std::io::Error::other(REPLACED))
            }
        };
        let said = command(addr, "S\n", Some(&none_newer));
        if none_newer(&mut order()).is_ok() || Instant::now() >= until {
            // Not taken, it leaves the old move running: tried again like the STOP it carries out.
            let pressed = AskedAt {
                press: order().link(addr).stopped,
                step: None,
            };
            return or_again(addr, pressed, said, false);
        }
        stopped |= said.is_ok();
    }
}

/// The number in an `RPRT <n>` line.
fn rprt_code(rprt: &str) -> Option<i32> {
    rprt.strip_prefix("RPRT")?.trim().parse().ok()
}

/// A set command rotctld ANSWERED with a non-zero `RPRT`: carried inside the `io::Error` so a
/// caller can ask which code it was ([`refusal_code`]) without parsing the message. Its text is
/// the message the error always had.
#[derive(Debug)]
struct Refused {
    code: Option<i32>,
    text: String,
}

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.text)
    }
}

impl std::error::Error for Refused {}

/// The `RPRT` code a set command was refused with, or `None` for any other failure (no answer,
/// a closed connection, a reply that was not an `RPRT` line).
pub fn refusal_code(e: &std::io::Error) -> Option<i32> {
    e.get_ref()?.downcast_ref::<Refused>()?.code
}

/// Did the daemon ANSWER that the command is not one this rotator takes? Hamlib's frontend
/// refuses a position outside the declared range with `RPRT -1` (an elevation on a mount whose
/// declared elevation range is empty), and a backend with no such function answers `-4` or `-11`.
///
/// ⚠️ **`RPRT -5` and `RPRT -6` are NOT this**: they are Hamlib's own timeout and I/O error,
/// what a controller that did not answer looks like through rotctld. The satellite track used to
/// read every non-zero `RPRT` as "elevation refused" and dropped a G-5500's elevation for a
/// minute after one slow round trip.
pub fn says_unsupported(e: &std::io::Error) -> bool {
    matches!(refusal_code(e), Some(-1 | -4 | -11))
}

/// How the diagnostic log writes a rotctld address: as it is when it is on this computer, and as
/// "a remote rotctld" and its port when it is not (the log is built to be sent to a stranger).
pub fn link_label(addr: &str) -> String {
    watch::label(addr)
}

/// A diagnostic-log line that names the rotator's Port box, with the box's host masked when it is a
/// network address off this computer (a serial device and the port number stay). The log is built
/// to be sent to a stranger, and a serial server's address is the operator's.
pub fn mask_port(text: &str, port: &str) -> String {
    watch::mask_port(text, port)
}

/// How many commands in a row the rotctld at `addr` answered with `RPRT -6`, an I/O error on its
/// port to the controller, or hung up on, on both connections Nexus makes for a command: `0` once
/// one got any other answer, `None` when neither has happened since [`forget_controller`]. A rotctld
/// that is not there or stays silent, and `RPRT -5`, count neither way: a controller that is
/// switched off answers `-5` as a link that may still heal does. Nor does an answer to
/// `\dump_state`, which rotctld gives from memory: every turn asks it first, and it used to end the
/// count, so pressing only Turn never brought the rotator back.
///
/// ⚠️ **What a dropped network link looks like** (measured on rotctld's GS-232B backend with
/// `127.0.0.1:<port>` in its `-r`): once the TCP connection under rotctld is gone, by a hang-up or
/// a reset, rotctld stays up and never connects again. Hamlib opens a network port once, when the
/// rotator is opened. 4.5.5 and 4.6.5 answer EVERY command `RPRT -6` from then on; 4.7.1, the one
/// Nexus ships, closes the connection the command came on and says nothing. The supervisor in
/// src-tauri restarts rotctld on this streak.
pub fn controller_streak(addr: &str) -> Option<u32> {
    watch::controller_streak(addr)
}

/// Count the rotctld at `addr` afresh, for a new rotctld on that address — and ask it again what
/// its rotator accepts ([`declared_limits`]).
pub fn forget_controller(addr: &str) {
    watch::forget_controller(addr);
    forget_undeclared(addr);
}

/// Point the rotator at `az_deg` via rotctld at `addr` (host:port). `Ok` only on `RPRT 0`.
pub fn point(addr: &str, az_deg: f64) -> std::io::Result<()> {
    send_move(addr, &point_line(az_deg), asked_now())
}

/// Point the rotator at `az_deg`/`el_deg` via rotctld at `addr` (host:port). `Ok` only on
/// `RPRT 0`. The az/el twin of [`point`] for satellite tracking on an elevation-capable rotor.
pub fn point_azel(addr: &str, az_deg: f64, el_deg: f64) -> std::io::Result<()> {
    point_azel_since(addr, asked_now(), az_deg, el_deg)
}

/// [`point_azel`] for a move asked for at `asked`: not sent when the rotator was stopped since.
pub fn point_azel_since(
    addr: &str,
    asked: AskedAt,
    az_deg: f64,
    el_deg: f64,
) -> std::io::Result<()> {
    send_move(addr, &point_line_azel(az_deg, el_deg), asked)
}

/// Stop rotation immediately (rotctld `S`), because the operator asked for it now: every move asked
/// for before this is given up ([`AskedAt`]). Checked like any other command: a backend that
/// refuses `S` used to report a successful STOP, which is the one answer a stop must never
/// give — the operator walks away believing the mast is halted.
pub fn stop(addr: &str) -> std::io::Result<()> {
    stop_since(addr, asked_now())
}

/// [`stop`] for a STOP pressed at `pressed`. The `S` always goes, whatever was asked for since.
pub fn stop_since(addr: &str, pressed: AskedAt) -> std::io::Result<()> {
    let said = stop_once(addr, pressed);
    newer_again(addr, pressed, reached(&said));
    or_again(addr, pressed, said, true)
}

/// Can the `S` this came of have run? Not when nobody took the connection.
fn reached(said: &std::io::Result<()>) -> bool {
    !matches!(said, Err(e) if e.kind() == std::io::ErrorKind::ConnectionRefused)
}

/// Behind the `S` of the STOP pressed at `pressed`: an `S` can wait in a slow rotctld and run after a
/// move asked for later, which was told that it goes. So when one was written meanwhile, its line
/// goes again. ⏱ Once, with no loop, and only as [`write_move`] lets it: not after a newer STOP or a
/// newer move, nor later than [`AGAIN_FOR`]. Not at all when no `S` `went` out.
fn newer_again(addr: &str, pressed: AskedAt, went: bool) {
    let last = order().link(addr).last.clone();
    if let Some(newer) = last.filter(|m| went && m.asked.press > pressed.press) {
        let _ = write_move(addr, &newer.line, newer.asked, Some(&newer));
    }
}

/// Who is told of a STOP the rotator took only when it was sent again; set once at the start.
static LATE_STOP: std::sync::OnceLock<fn(&str)> = std::sync::OnceLock::new();

/// Have `tell` called with the rotctld's address whenever the rotator takes a STOP that was first
/// reported as not taken: the message on the screen would go on saying that it failed.
pub fn tell_late_stop(tell: fn(&str)) {
    let _ = LATE_STOP.set(tell);
}

/// ⏱ How long a STOP the rotator did not take is tried again, and how often.
const STOP_AGAIN_FOR: Duration = Duration::from_secs(5);
const STOP_AGAIN_EVERY: Duration = Duration::from_millis(250);

/// What came of the STOP pressed at `pressed`, handed back at once. One the rotator did not take (a
/// rotctld away for a moment) would leave a turning mast turning, so it is tried again on a thread
/// of its own ([`stop_again`]): the caller, a Stop TX among them, never waits for that. A rotator
/// that knows no STOP is not asked again.
///
/// `told`: somebody is told that this STOP was not taken, so they are told as well when it is
/// ([`tell_late_stop`]).
fn or_again(
    addr: &str,
    pressed: AskedAt,
    said: std::io::Result<()>,
    told: bool,
) -> std::io::Result<()> {
    if said.as_ref().is_err_and(|e| !says_unsupported(e)) {
        let (addr, until) = (addr.to_string(), Instant::now() + STOP_AGAIN_FOR);
        let _ = std::thread::Builder::new()
            .name("rotator-stop-again".into())
            .spawn(move || {
                let taken = stop_again(&addr, pressed, until);
                if let Some(tell) = LATE_STOP.get().filter(|_| taken && told) {
                    tell(&addr);
                }
            });
    }
    said
}

/// Send the `S` of a STOP again until the rotator takes it, or until one of these ends it:
/// - ⏱ `until` is past: [`STOP_AGAIN_FOR`] after Nexus learned that the STOP was not taken, and no
///   `S` is written later;
/// - another STOP was pressed, which is tried on its own;
/// - a newer move was WRITTEN, which is not this STOP's to end. One only asked for ends nothing: with
///   rotctld still away it fails as the STOP did, and the mast would go on turning from before.
///
/// Hands back whether the rotator took it.
fn stop_again(addr: &str, pressed: AskedAt, until: Instant) -> bool {
    let newer_move = |order: &mut Order| {
        let last = &order.link(addr).last;
        last.as_ref().is_some_and(|m| m.asked.press > pressed.press)
    };
    let over = |order: &mut Order| {
        let newer = order.link(addr).stopped > pressed.press;
        newer || newer_move(order) || Instant::now() >= until
    };
    let sent = Cell::new(false);
    let still = |order: &mut Order| {
        if over(order) {
            return Err(std::io::Error::other(REPLACED));
        }
        sent.set(true);
        Ok(())
    };
    loop {
        std::thread::sleep(STOP_AGAIN_EVERY);
        // Asked here as well: with nobody there to connect to, `still` is never reached.
        if over(&mut order()) {
            return false;
        }
        sent.set(false);
        let said = command(addr, "S\n", Some(&still));
        if !sent.get() {
            continue;
        }
        if newer_move(&mut order()) {
            // Written while this `S` was on its way, which may have ended it.
            newer_again(addr, pressed, true);
            return false;
        }
        if said.is_ok() {
            tempo_core::applog::info(
                "rotator",
                "the rotator took the STOP when it was sent again",
            );
            return true;
        }
    }
}

/// One `S` for the STOP pressed at `pressed`.
fn stop_once(addr: &str, pressed: AskedAt) -> std::io::Result<()> {
    // Known BEFORE it is sent: from here on no move asked for earlier is written.
    {
        let mut order = order();
        let link = order.link(addr);
        link.stopped = link.stopped.max(pressed.press);
    }
    halt(addr)
}

/// The operator's STOP button: [`stop_since`], and the same `S` once more behind it, which catches a
/// move rotctld was still holding when the first one overtook it. The second is left out when a move
/// asked for after the press has been written meanwhile: it is not the STOP's to end. That move goes
/// again instead ([`newer_again`]), because the first `S` may have run behind it.
pub fn stop_twice(addr: &str, pressed: AskedAt) -> std::io::Result<()> {
    let first = stop_once(addr, pressed);
    let left_out = Cell::new(false);
    let second = command(
        addr,
        "S\n",
        Some(&|order: &mut Order| {
            let last = &order.link(addr).last;
            left_out.set(last.as_ref().is_some_and(|m| m.asked.press > pressed.press));
            if left_out.get() {
                Err(std::io::Error::other(REPLACED))
            } else {
                Ok(())
            }
        }),
    );
    let went = reached(&first) || (!left_out.get() && reached(&second));
    newer_again(addr, pressed, went);
    let said = if left_out.get() { first } else { second };
    or_again(addr, pressed, said, true)
}

/// The same `S` when nobody pressed STOP: a satellite pass halting its own mast at its end, before
/// the park the operator configured. It gives up no move.
pub fn halt(addr: &str) -> std::io::Result<()> {
    command(addr, "S\n", None)
}

/// Turn the rotator by hand: what one press at `asked` does once whatever tracker held the mast has
/// been told to let go. With `halt_first` the mast is halted before the move, as after taking it
/// from a tracker; then [`point_keeping_since`]. Older hand moves, and steps a tracker had already
/// decided on, end here: the newest press has the mast. Whether the halt was confirmed is not
/// looked at: the move itself says whether the rotator answers.
pub fn turn_by_hand(
    addr: &str,
    asked: AskedAt,
    halt_first: bool,
    az: Option<f64>,
    el: Option<f64>,
) -> std::io::Result<()> {
    {
        let mut order = order();
        let now = order.next();
        let link = order.link(addr);
        link.by_hand = link.by_hand.max(asked.press);
        link.let_go = now;
    }
    if halt_first {
        let stands = |order: &mut Order| order.given_up(addr, asked);
        let _ = command(addr, "S\n", Some(&stands));
    }
    // Ended meanwhile: say so now, without two questions first.
    order().given_up(addr, asked)?;
    point_keeping_since(addr, asked, az, el)
}

/// Read the rotator's position: `(azimuth, elevation)` in degrees, elevation `None` when the
/// backend answers with an azimuth alone.
///
/// An error here means the rotator did not report a position — which is NOT the same as a
/// rotator that cannot be pointed. Model 403 (Hy-Gain DCU-1/DCU-1X) has no `get_position` at
/// all in the bundled Hamlib and answers `p` with `RPRT -11` while taking `P` perfectly, so a
/// caller must not turn this failure into "no rotator".
///
/// That answer — `RPRT -11`, or `RPRT -4`, Hamlib's "not available" and "not implemented" — is
/// [`std::io::ErrorKind::Unsupported`], so the Rotor pane can tell a rotator that has no
/// position to give from one that did not answer at all (a controller that is off, a rotctld
/// that is not running).
pub fn read_position(addr: &str) -> std::io::Result<(f64, Option<f64>)> {
    let reply = ask(addr, "p\n", 2, POLL_DEADLINE_MS)?;
    let mut nums = reply.lines().map(str::trim).filter(|l| !l.is_empty());
    let az = nums
        .next()
        .and_then(|l| l.parse::<f64>().ok())
        .ok_or_else(|| {
            let kind = if matches!(reply.trim(), "RPRT -11" | "RPRT -4") {
                std::io::ErrorKind::Unsupported
            } else {
                std::io::ErrorKind::Other
            };
            std::io::Error::new(
                kind,
                Refused {
                    code: rprt_code(reply.trim()),
                    text: format!(
                        "the rotator does not report its position: {:?}",
                        reply.trim()
                    ),
                },
            )
        })?;
    Ok((az, nums.next().and_then(|l| l.parse::<f64>().ok())))
}

/// Did [`read_position`] fail on rotctld's word that there is no position to give: `RPRT -11` or
/// `-4`, or an `RPRT 0` with no number in it? Every other code is a failure somewhere, and so is
/// silence: `-5` and `-6`, but also the `-8` Hamlib's az/el LX200 backend gives for a controller
/// that says nothing. It leaves open whether there is an elevation.
fn has_no_position(e: &std::io::Error) -> bool {
    matches!(refusal_code(e), Some(0 | -4 | -11))
}

/// Current azimuth, or `None` on any failure — the polling surfaces show "—" rather than
/// erroring twice a second.
pub fn read_azimuth(addr: &str) -> Option<f64> {
    read_position(addr).ok().map(|(az, _)| az)
}

/// What a rotctld says its backend accepts: Hamlib's own `\dump_state`, asked of the running
/// daemon. It is therefore the Hamlib the station actually runs — the bundled 4.7.1, a system
/// Hamlib, or an external rotctld on another machine — rather than a table kept in Nexus.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Limits {
    /// The Hamlib rotator model the daemon runs.
    pub model: u32,
    pub min_az: f64,
    pub max_az: f64,
    pub min_el: f64,
    pub max_el: f64,
    /// Hamlib's `rot_type`, where the daemon states it (protocol 1: rotctld 4.5.5 and the bundled
    /// 4.7.1); `None` from a protocol-0 daemon (4.3.1), whose `\dump_state` has no such line.
    pub kind: Option<RotKind>,
}

/// Hamlib's `rot_type`, as `\dump_state` prints it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RotKind {
    Az,
    El,
    AzEl,
    Other,
}

/// Hamlib model 405, the Green Heron RT-21 ([`Limits::elevation`]).
const RT21: u32 = 405;

impl Limits {
    /// The elevation range this backend accepts, or `None` when it has no elevation axis: one
    /// declared azimuth-only (`rot_type=Az`), or one with an empty declared range — how the
    /// Rotor-EZ, DCU-1 and ERC family say it (`rot_type=Other`, elevation 0–0), and how every
    /// azimuth-only backend says it to a daemon too old to print `rot_type`.
    ///
    /// `Other` counts when it declares a range: EasyComm II and III (the SatNOGS rotators'
    /// protocol) forward the elevation they are given, and Hamlib's frontend refuses one outside
    /// the range — the same test the satellite track already relies on.
    ///
    /// ⚠️ **Except the Green Heron RT-21.** Its backend declares 0–90° because an RT-21 can drive
    /// elevation through a SECOND controller on a second serial port (rotctld's `-R`); without one
    /// it drops the elevation it is sent and reports 0 (Hamlib's `rotorez.c`). Nexus's own daemon
    /// is never given `-R`, and a daemon cannot say whether it was (it is a command-line option,
    /// not a setting rotctld reports), so an RT-21 is azimuth-only here: sent exactly the line it
    /// always was, and shown no elevation it cannot move.
    pub fn elevation(&self) -> Option<(f64, f64)> {
        (self.max_el > self.min_el && self.kind != Some(RotKind::Az) && self.model != RT21)
            .then_some((self.min_el, self.max_el))
    }
}

/// Parse a `\dump_state` reply, in either shape Hamlib prints: protocol `1` (rotctld 4.5.5 and
/// the bundled 4.7.1: the model, then `min_az=…` lines, `rot_type=…` and `done`) or protocol `0`
/// (4.3.1: seven bare lines — protocol, model, min_az, max_az, min_el, max_el, south_zero).
/// `None` for anything else.
pub fn parse_limits(reply: &str) -> Option<Limits> {
    let lines: Vec<&str> = reply
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let protocol: u32 = lines.first()?.parse().ok()?;
    let model: u32 = lines.get(1)?.parse().ok()?;
    if protocol == 0 {
        let at = |i: usize| lines.get(i)?.parse::<f64>().ok();
        return Some(Limits {
            model,
            min_az: at(2)?,
            max_az: at(3)?,
            min_el: at(4)?,
            max_el: at(5)?,
            kind: None,
        });
    }
    let field = |key: &str| {
        lines
            .iter()
            .find_map(|l| l.strip_prefix(key)?.strip_prefix('='))
            .map(str::trim)
    };
    let num = |key: &str| field(key)?.parse::<f64>().ok();
    let kind = field("rot_type").map(|t| match t {
        "AzEl" => RotKind::AzEl,
        "Az" => RotKind::Az,
        "El" => RotKind::El,
        _ => RotKind::Other,
    });
    Some(Limits {
        model,
        min_az: num("min_az")?,
        max_az: num("max_az")?,
        min_el: num("min_el")?,
        max_el: num("max_el")?,
        kind,
    })
}

/// A `\dump_state` reply is whole at its `done` line (protocol 1), at seven lines when it began
/// with protocol `0`, or at an `RPRT` refusal.
fn dump_state_done(text: &str) -> bool {
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    lines.iter().any(|l| *l == "done" || l.starts_with("RPRT"))
        || (lines.first() == Some(&"0") && lines.len() >= 7)
}

/// Ask the rotctld at `addr` what its backend accepts ([`Limits`]). It never touches the serial
/// line: rotctld answers from what it already holds.
///
/// `Ok(None)` when the daemon ANSWERED and declared nothing — it refused the command, answered
/// something else, or hung up on it, as a rotctld-compatible server that is not Hamlib may.
///
/// ⚠️ **An unanswered `\dump_state` is an `Err`, never `Ok(None)`.** rotctld runs one command at a
/// time for all of its clients, so a busy one (another program's command waiting on a slow
/// controller) answers late, and reading "no answer" as "no elevation axis" would send a G-5500
/// the `P <az> 0` this module stopped sending. An unreachable daemon is an `Err` too.
pub fn read_limits(addr: &str) -> std::io::Result<Option<Limits>> {
    match ask_limits(addr) {
        Err(e) if is_drop(e.kind()) => Ok(None),
        said => said,
    }
}

/// The question what the rotator accepts.
const DUMP_STATE: &str = "\\dump_state\n";

/// [`read_limits`], with a hang-up still the `Err` it is: a rotctld that has declared before did
/// not take it back by dropping a connection ([`declared_limits`]).
fn ask_limits(addr: &str) -> std::io::Result<Option<Limits>> {
    match exchange(addr, DUMP_STATE, POLL_DEADLINE_MS, None, dump_state_done) {
        Ok(reply) => Ok(parse_limits(&reply)),
        Err(e) if e.kind() == std::io::ErrorKind::TimedOut => Err(std::io::Error::new(
            std::io::ErrorKind::TimedOut,
            format!(
                "rotctld did not say within {POLL_DEADLINE_MS} ms whether this rotator has an \
                 elevation axis, so Nexus did not move it. rotctld answers that without asking \
                 the rotator, so it is busy with another program's command, or stuck: try again"
            ),
        )),
        Err(e) => Err(e),
    }
}

/// How long Nexus remembers that the rotctld at an address has never declared what its rotator
/// accepts ([`declared_limits`]) before it asks again.
///
/// ⭐ **A server that never answers `\dump_state` used to cost a timeout on EVERY poll** (#639: a
/// rotctld-compatible controller that is not Hamlib, which answers `p` and `P` and says nothing to
/// `\dump_state`). The Rotor pane asks after every 2 s position, so each poll spent the whole 3 s
/// read deadline on a question that was never going to be answered, half of all reads reached the
/// diagnostic log as misses, and a move sent while the unanswered question held the server's one
/// connection was hung up on. Hamlib's own rotctld answers from memory, without the serial line,
/// so a declaration is never taken as the answer to come: it is asked on every poll as it always
/// was, and a model changed in Settings is seen on the next poll. A rotctld that HAS declared and
/// is then caught busy (another program's command on a slow controller), or drops the connection,
/// is answered with what it declared last, and asked again on the next poll; that is not
/// remembered. Only a server that declared nothing, or has never answered, is left alone this
/// long, and [`forget_controller`] (a new rotctld on the address) forgets all of it at once.
const UNDECLARED_FOR: Duration = Duration::from_secs(300);

/// What [`declared_limits`] knows of the rotctld at one address.
#[derive(Clone)]
enum Asked {
    /// The last thing it declared, kept until [`forget_controller`] so that a busy moment is
    /// answered with it rather than with a guess.
    Declared(Limits),
    /// When it declared nothing (`None`), or did not answer (the error) without ever having
    /// declared, so it is not asked again for [`UNDECLARED_FOR`].
    Undeclared(Instant, Option<(std::io::ErrorKind, String)>),
}
static ASKED: Mutex<Option<HashMap<String, Asked>>> = Mutex::new(None);

/// [`read_limits`], with what the rotctld at `addr` said before. A server that declared nothing,
/// or has never answered, is not asked again for [`UNDECLARED_FOR`]: the remembered outcome is
/// returned at once, in the same shape. A server that declared and then does not answer (a busy
/// Hamlib rotctld, or one that drops the connection) is answered with its last declaration, never
/// with a timeout, so nothing is assumed about it ([`with_reported_elevation`]). What the Rotor
/// pane's poll ([`latest_limits`]), a manual move ([`point_keeping`]) and the Moon follow
/// ([`effective_limits`]) ask.
pub fn declared_limits(addr: &str) -> std::io::Result<Option<Limits>> {
    let known = ASKED
        .lock()
        .ok()
        .and_then(|m| m.as_ref()?.get(addr).cloned());
    if let Some(Asked::Undeclared(at, why)) = &known {
        if at.elapsed() < UNDECLARED_FOR {
            return match why.clone() {
                None => Ok(None),
                Some((kind, text)) => Err(std::io::Error::new(kind, text)),
            };
        }
    }
    let result = match (ask_limits(addr), &known) {
        // Busy, or the connection dropped: it did not take back what it declared.
        (Err(e), Some(Asked::Declared(l)))
            if e.kind() == std::io::ErrorKind::TimedOut || is_drop(e.kind()) =>
        {
            return Ok(Some(*l));
        }
        (Err(e), _) if is_drop(e.kind()) => Ok(None),
        (said, _) => said,
    };
    let remember = match (&result, known) {
        (Ok(Some(l)), _) => Asked::Declared(*l),
        (Ok(None), _) => Asked::Undeclared(Instant::now(), None),
        (Err(e), _) if e.kind() == std::io::ErrorKind::TimedOut => {
            Asked::Undeclared(Instant::now(), Some((e.kind(), e.to_string())))
        }
        (Err(_), _) => return result,
    };
    if let Ok(mut map) = ASKED.lock() {
        map.get_or_insert_with(HashMap::new)
            .insert(addr.to_string(), remember);
    }
    result
}

/// Forget what [`declared_limits`] remembers of the rotctld at `addr`.
fn forget_undeclared(addr: &str) {
    if let Ok(mut map) = ASKED.lock() {
        if let Some(m) = map.as_mut() {
            m.remove(addr);
        }
    }
}

/// Ask the rotctld at `addr` at the next opportunity what its rotator accepts, if it has declared
/// nothing so far. What it did declare is kept.
fn ask_again(addr: &str) {
    if let Ok(mut map) = ASKED.lock() {
        if let Some(m) = map.as_mut() {
            if matches!(m.get(addr), Some(Asked::Undeclared(..))) {
                m.remove(addr);
            }
        }
    }
}

/// The elevation range assumed for a rotator whose rotctld does not declare one but whose `p`
/// reports an elevation ([`with_reported_elevation`]): 0–90°, the horizon to the zenith, which
/// every az/el mount reaches — or 0–180° once the mount reports an elevation past 90°, as only a
/// flip-capable mount can, so a reading it reports is never clamped onto 90° and sent back as a
/// move. Anything past the mount's real ceiling is its controller's to refuse.
pub const ASSUMED_EL: (f64, f64) = (0.0, 90.0);

/// What an az/el rotator that declares nothing is taken to accept, given the elevation it reports:
/// [`ASSUMED_EL`], and an azimuth range wide enough (Hamlib's widest, a 450° G-5500's
/// −180°…450°) that an azimuth kept where the rotator reports it goes back exactly as reported.
fn assumed_azel(el_reported: f64) -> Limits {
    let max_el = if el_reported > ASSUMED_EL.1 {
        180.0
    } else {
        ASSUMED_EL.1
    };
    Limits {
        model: 0,
        min_az: -180.0,
        max_az: 450.0,
        min_el: ASSUMED_EL.0,
        max_el,
        kind: Some(RotKind::AzEl),
    }
}

/// What a rotctld declared (`declared`, as [`read_limits`] returns it), or — when it declared
/// nothing, or did not answer — an az/el rotator ([`ASSUMED_EL`]) if `p` reported an elevation
/// (`el`). A second number in the position reply is what an elevation axis looks like on the wire,
/// and keeping it is never worse than the alternatives: `P <az> 0` (the horizon) or no move at all.
/// Without one, `declared` is returned as it is: an unanswered question stays an `Err`, so nothing
/// is guessed.
///
/// ⚠️ **Hamlib's rotctld answers `p` with two lines for an azimuth-only rotator too** (elevation
/// 0). That is harmless here because Hamlib also answers `\dump_state`, and [`declared_limits`]
/// answers a busy moment with what it declared before, so this decides for it only when rotctld
/// is caught busy before it has ever declared — and then the elevation it keeps is the 0 it
/// reports, the line it always got.
pub fn with_reported_elevation(
    declared: std::io::Result<Option<Limits>>,
    el: Option<f64>,
) -> std::io::Result<Option<Limits>> {
    match (declared, el) {
        (Ok(None), Some(e)) => Ok(Some(assumed_azel(e))),
        (Err(x), Some(e)) if x.kind() == std::io::ErrorKind::TimedOut => Ok(Some(assumed_azel(e))),
        (declared, _) => declared,
    }
}

/// What the rotator at `addr` accepts, for a caller that must decide before it moves (the Moon
/// follow): what its rotctld declares ([`declared_limits`]), or, when it declares nothing or does
/// not answer, what its position read shows ([`with_reported_elevation`]). `Ok(None)`: no
/// elevation axis as far as anything can tell.
pub fn effective_limits(addr: &str) -> std::io::Result<Option<Limits>> {
    match declared_limits(addr) {
        Ok(Some(l)) => Ok(Some(l)),
        Err(e) if e.kind() != std::io::ErrorKind::TimedOut => Err(e),
        undeclared => match latest_position(addr) {
            Ok((_, el)) => with_reported_elevation(undeclared, el),
            Err(_) => undeclared,
        },
    }
}

/// A reported angle as the wire carries it: to the tenth of a degree, inside `lo..=hi`.
fn kept(deg: f64, lo: f64, hi: f64) -> String {
    format!("{:.1}", ((deg * 10.0).round() / 10.0).clamp(lo, hi))
}

/// The `P` line a manual move sends: the axes asked for (`az`, `el`), and any axis left out kept
/// where the rotator reports it. `limits` is what the daemon declared (`None`: it declared
/// nothing); `at` is the position the rotator reported, `None` when it has none to give. Pure, so
/// every rule below is a test.
///
/// - No elevation axis, or nothing declared: [`point_line`], exactly the line an azimuth move
///   always sent; an elevation asked for is refused, since it would reach no axis.
/// - An elevation axis: an elevation asked for must lie inside the declared range (a typed 200°
///   is refused, never clamped onto the stop); a kept one goes back as reported. An azimuth
///   asked for is wrapped into 0–360 as it always was; a kept one goes back RAW, because a
///   G-5500 is a 450° rotator and a reading of 400° sent as 40° would swing the mast a whole turn
///   the other way.
/// - A rotator that does not report the elevation (a backend with no read-back, such as
///   EasyComm I): nothing can be kept, and an azimuth move sends the line it always did. One
///   that does not report the azimuth refuses an elevation move, which would otherwise have to
///   send the mast to a bearing nobody chose.
pub fn manual_line(
    az: Option<f64>,
    el: Option<f64>,
    limits: Option<&Limits>,
    at: Option<(f64, Option<f64>)>,
) -> Result<String, String> {
    if az.is_none() && el.is_none() {
        return Err("nothing to point".to_string());
    }
    if az.is_some_and(|a| !a.is_finite()) || el.is_some_and(|e| !e.is_finite()) {
        return Err("a bearing or an elevation that is not a number".to_string());
    }
    let (Some(l), Some((lo, hi))) = (limits, limits.and_then(Limits::elevation)) else {
        return match (az, limits) {
            (Some(a), _) if el.is_none() => Ok(point_line(a)),
            (_, Some(_)) => Err("this rotator has no elevation axis".to_string()),
            (_, None) => Err(
                "this rotctld does not say whether the rotator has an elevation axis, so Nexus \
                 sends it none"
                    .to_string(),
            ),
        };
    };
    let el = match (el, at.and_then(|(_, e)| e)) {
        (Some(e), _) if (lo..=hi).contains(&e) => format!("{e:.1}"),
        (Some(e), _) => {
            return Err(format!(
                "{e}° is outside the {lo}–{hi}° this rotator's elevation reaches"
            ))
        }
        (None, Some(reported)) => kept(reported, lo, hi),
        // No elevation reported, so none to keep (`az` is set: both-`None` returned above).
        (None, None) => {
            return az
                .map(point_line)
                .ok_or_else(|| "nothing to point".to_string())
        }
    };
    let az = match (az, at) {
        (Some(a), _) => wire_az(a),
        (None, Some((reported, _))) => kept(reported, l.min_az, l.max_az),
        (None, None) => {
            return Err(
                "the rotator does not report its azimuth, so an elevation move would have to \
                 guess one — turn it to a bearing first"
                    .to_string(),
            )
        }
    };
    Ok(format!("P {az} {el}\n"))
}

/// Point the rotator, keeping any axis the caller leaves out where the rotator reports it — the
/// manual slew, the ↗ point-at-call and the Rotor pane's elevation. `Ok` only on `RPRT 0`.
///
/// ⭐ **An azimuth move used to be `P <az> 0` on every rotator** ([`point_line`]). On an az/el
/// mount that commands the ELEVATION to zero — a G-5500 on a GS-232B gets `W200 000` on its
/// serial line (measured through Hamlib's own GS-232B backend) — so every turn of the beam laid
/// the antenna on the horizon. This asks the daemon whether the rotator has an elevation axis
/// ([`read_limits`]) and, when it does, where it is ([`read_position`]), and sends that back
/// ([`manual_line`]). A rotator with no elevation axis (declared azimuth-only, the RT-21, or a
/// rotctld that declares nothing) is sent exactly the line it always was, and is not asked for
/// its position first. A daemon that does not answer the question is sent nothing — unless its
/// position read reports an elevation, which is then kept ([`with_reported_elevation`], #639).
pub fn point_keeping(addr: &str, az: Option<f64>, el: Option<f64>) -> std::io::Result<()> {
    point_keeping_since(addr, asked_now(), az, el)
}

/// [`point_keeping`] for a move asked for at `asked`: not sent when the rotator was stopped since,
/// be it while one of the two questions was being answered.
pub fn point_keeping_since(
    addr: &str,
    asked: AskedAt,
    az: Option<f64>,
    el: Option<f64>,
) -> std::io::Result<()> {
    let limits = declared_limits(addr);
    let declared = matches!(limits, Ok(Some(_)));
    match keeping_line(limits, || read_position(addr), az, el) {
        Ok(line) => send_move(addr, &line, asked),
        Err(e) => {
            // "Try again" has to be able to help: the next hand move asks what the rotator has
            // once more. A tracker does not, or each of its ticks would wait for that answer.
            if !declared && asked.step.is_none() {
                ask_again(addr);
            }
            Err(e)
        }
    }
}

/// [`point_keeping`]'s decision without its transport: the line a manual move sends, given what
/// the daemon answered to `\dump_state` (`limits`, as [`read_limits`] returns it) and a way to ask
/// where the rotator is (`position`, as [`read_position`], asked only when an axis must be kept).
/// Every other caller that moves a mast by hand — Nexus Remote's host, whose tests drive it with
/// an in-process mast instead of a socket — goes through this same rule.
pub fn keeping_line(
    limits: std::io::Result<Option<Limits>>,
    position: impl FnOnce() -> std::io::Result<(f64, Option<f64>)>,
    az: Option<f64>,
    el: Option<f64>,
) -> std::io::Result<String> {
    let (limits, at) = match limits {
        Ok(Some(declared)) => {
            let keeps = declared.elevation().is_some() && (az.is_none() || el.is_none());
            let at = if keeps {
                match position() {
                    Ok(at) => Some(at),
                    // An answer that there is no position to give (RPRT -11/-4): nothing to keep.
                    Err(e) if e.kind() == std::io::ErrorKind::Unsupported => None,
                    Err(e) => return Err(e),
                }
            } else {
                None
            };
            (Some(declared), at)
        }
        Err(e) if e.kind() != std::io::ErrorKind::TimedOut => return Err(e),
        // Declared nothing, or did not answer: the position read decides (#639). Two numbers are
        // an az/el rotator, and its elevation is kept. A server that declared nothing and ANSWERS
        // that it has no elevation, or no position, to give ([`has_no_position`]) is sent
        // `P <az> 0`: a `P` cannot leave the elevation out, so it is the only line that turns an
        // azimuth-only rotator there. Any other answer, or none, leaves the elevation unknown, and
        // 0 would be a guess that lays an az/el mount on the horizon, so nothing is sent. An
        // azimuth-only rotator loses one press by that: the next one asks both questions again
        // ([`point_keeping_since`]).
        undeclared => match position() {
            Ok(at) => (with_reported_elevation(undeclared, at.1)?, Some(at)),
            Err(e) => {
                let declared = undeclared?;
                if !has_no_position(&e) {
                    return Err(std::io::Error::new(
                        e.kind(),
                        format!(
                            "Nexus could not find out whether this rotator has an elevation axis, \
                             or where it points, so it did not move it: the move could have \
                             lowered the antenna to the horizon. Try again ({e})"
                        ),
                    ));
                }
                (declared, None)
            }
        },
    };
    manual_line(az, el, limits.as_ref(), at).map_err(std::io::Error::other)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::rig::tests::refused_addr;
    use std::io::BufRead;
    use std::net::TcpListener;
    use std::sync::mpsc;

    /// What a staged rotctld does with the one command it is given.
    enum Behave {
        /// Answer with this text (bytes exactly as written).
        Say(&'static str),
        /// Answer in two writes with a pause between — a reply split across reads.
        Split(&'static str, &'static str),
        /// Accept the connection and never say anything. THE case that shipped as success.
        Silent,
        /// Accept the connection and close it without a word.
        Hangup,
        /// Answer with this text after a pause of this many milliseconds — a slow link, or a
        /// Hamlib backend still retrying.
        Late(u64, &'static str),
    }

    /// A port for a new rotctld. The system gives a port out again, so what another test asked of its
    /// rotctld there is over: a STOP still tried again, and the last move written.
    fn new_port() -> TcpListener {
        let l = TcpListener::bind("127.0.0.1:0").expect("a loopback port");
        let addr = l.local_addr().expect("its address").to_string();
        done_with(&addr);
        order().link(&addr).last = None;
        l
    }

    /// A rotctld on loopback that plays one script, and hands back the line it was sent.
    ///
    /// The suite had none of this: `rotator.rs`'s tests were two string-formatting assertions,
    /// and the integration suite's own header claimed "mock servers that encode OUR beliefs
    /// about the rotctld protocol" while staging only a real daemon that always answers. The
    /// silent daemon — the shipped bug — was never staged anywhere.
    fn stage(b: Behave) -> (String, mpsc::Receiver<String>) {
        let l = new_port();
        let addr = l.local_addr().expect("its address").to_string();
        // A new server: nothing another test's server said on this port number is its.
        forget_controller(&addr);
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let Ok((mut s, _)) = l.accept() else { return };
            let mut line = String::new();
            let mut reader = std::io::BufReader::new(s.try_clone().expect("clone"));
            let _ = reader.read_line(&mut line);
            let _ = tx.send(line);
            match b {
                Behave::Say(text) => {
                    let _ = s.write_all(text.as_bytes());
                }
                Behave::Split(a, z) => {
                    let _ = s.write_all(a.as_bytes());
                    let _ = s.flush();
                    std::thread::sleep(Duration::from_millis(120));
                    let _ = s.write_all(z.as_bytes());
                }
                // Hold the socket open, saying nothing, until the client gives up.
                Behave::Silent => std::thread::sleep(Duration::from_secs(6)),
                Behave::Hangup => {}
                Behave::Late(ms, text) => {
                    std::thread::sleep(Duration::from_millis(ms));
                    let _ = s.write_all(text.as_bytes());
                }
            }
            let _ = s.flush();
            std::thread::sleep(Duration::from_millis(50));
        });
        (addr, rx)
    }

    #[test]
    fn point_line_formats_and_normalizes_azimuth() {
        assert_eq!(point_line(90.0), "P 90.0 0\n");
        assert_eq!(point_line(0.0), "P 0.0 0\n");
        assert_eq!(point_line(359.4), "P 359.4 0\n");
        // wrap negatives and ≥360 into [0,360)
        assert_eq!(point_line(-90.0), "P 270.0 0\n");
        assert_eq!(point_line(450.0), "P 90.0 0\n");
    }

    #[test]
    fn the_top_tenth_of_a_degree_never_reaches_the_wire_as_360() {
        // A Green Heron RT-21 declares max_az 359.9 (bundled Hamlib caps, model 405), so
        // `P 360.0` is refused outright — the compass's last 0.15° was unusable on it.
        // Rounding BEFORE the wrap puts those bearings on 0.0, the same bearing, in range.
        for az in [359.95, 359.96, 359.99, 359.999, 360.0] {
            assert_eq!(point_line(az), "P 0.0 0\n", "az {az} must not become 360.0");
            assert_eq!(point_line_azel(az, 10.0), "P 0.0 10.0\n");
        }
        // …and the bearing just below it is still itself.
        assert_eq!(point_line(359.94), "P 359.9 0\n");
        assert_eq!(point_line(359.9), "P 359.9 0\n");
    }

    #[test]
    fn point_line_azel_formats_normalizes_and_clamps() {
        assert_eq!(point_line_azel(90.0, 45.0), "P 90.0 45.0\n");
        assert_eq!(point_line_azel(0.0, 0.0), "P 0.0 0.0\n");
        // azimuth wraps into [0,360)
        assert_eq!(point_line_azel(-90.0, 30.0), "P 270.0 30.0\n");
        assert_eq!(point_line_azel(450.0, 10.0), "P 90.0 10.0\n");
        // elevation clamps into [0,180] — the flipped frame's range, not 90. A mount that
        // cannot reach it refuses the command, and that refusal is now visible.
        assert_eq!(point_line_azel(180.0, -5.0), "P 180.0 0.0\n");
        assert_eq!(point_line_azel(180.0, 120.0), "P 180.0 120.0\n");
        assert_eq!(point_line_azel(180.0, 200.0), "P 180.0 180.0\n");
    }

    #[test]
    fn an_accepted_command_is_a_success_and_sends_what_it_promised() {
        let (addr, rx) = stage(Behave::Say("RPRT 0\n"));
        assert!(point_azel(&addr, 123.4, 45.0).is_ok());
        assert_eq!(rx.recv().expect("the daemon saw a line"), "P 123.4 45.0\n");
    }

    #[test]
    fn a_refused_command_is_an_error_that_carries_the_daemons_own_code() {
        // RPRT -1 is what a Green Heron gives for a bearing past its 359.9° ceiling, and
        // RPRT -11 what a backend gives for a function it does not implement. Both used to
        // reach the operator as "rotctld error: …"; what matters is that neither is Ok.
        for (code, needle) in [("RPRT -1\n", "RPRT -1"), ("RPRT -11\n", "RPRT -11")] {
            let (addr, _rx) = stage(Behave::Say(code));
            let e = point(&addr, 180.0).expect_err("a refusal is not a success");
            assert!(e.to_string().contains(needle), "{e}");
        }
    }

    #[test]
    fn a_daemon_that_says_nothing_is_a_failure_not_an_ack() {
        // ⭐ THE SHIPPED BUG, staged. This returned Ok(()) — a slew that never happened,
        // reported as done, which in a pass also reset the miss counter so the rotator could
        // never be given up on. The short deadline keeps the test quick; the mechanism (a
        // timed-out read is an Err, not an empty ack) is the same one CMD_DEADLINE_MS uses.
        let (addr, _rx) = stage(Behave::Silent);
        let e = ask(&addr, "P 10.0 0\n", 1, 300).expect_err("silence is not an ack");
        assert_eq!(e.kind(), std::io::ErrorKind::TimedOut);
        assert!(
            e.to_string().contains("baud"),
            "the error names the likeliest cause: {e}"
        );
    }

    #[test]
    fn a_position_hamlib_answers_on_its_last_retry_is_a_position_not_a_miss() {
        // A GS-232A/B backend answers `p` only after up to four attempts of 400 + 50 ms each
        // (Hamlib's defaults): 1 800 ms. The read deadline was 1 500 ms, so every read Hamlib
        // rescued on its last attempt reached the operator as "not answering" — on an internet
        // link, often. 2 400 ms is that budget plus a round trip across the internet.
        let (addr, _rx) = stage(Behave::Late(2_400, "123.0\n45.0\n"));
        assert_eq!(
            read_position(&addr).expect("a late answer is still an answer"),
            (123.0, Some(45.0))
        );
        // …and a move that waits its turn behind such a read is still a move.
        let (addr, _rx) = stage(Behave::Late(3_400, "RPRT 0\n"));
        assert!(point(&addr, 10.0).is_ok());
    }

    #[test]
    fn a_refusal_carries_its_code_and_only_some_codes_mean_unsupported() {
        for (reply, code, unsupported) in [
            ("RPRT -1\n", -1, true),
            ("RPRT -4\n", -4, true),
            ("RPRT -11\n", -11, true),
            // Hamlib's own timeout and I/O error: the controller did not answer rotctld.
            ("RPRT -5\n", -5, false),
            ("RPRT -6\n", -6, false),
        ] {
            let (addr, _rx) = stage(Behave::Say(reply));
            let e = point_azel(&addr, 10.0, 20.0).expect_err("a refusal");
            assert_eq!(refusal_code(&e), Some(code), "{reply:?}");
            assert_eq!(says_unsupported(&e), unsupported, "{reply:?}");
            // The message is the one it always was.
            assert!(e.to_string().contains(reply.trim()), "{e}");
        }
        // No answer at all is no refusal.
        let (addr, _rx) = stage(Behave::Hangup);
        let e = point_azel(&addr, 10.0, 20.0).expect_err("a hang-up");
        assert_eq!(refusal_code(&e), None);
        assert!(!says_unsupported(&e));
    }

    #[test]
    fn a_daemon_that_hangs_up_without_answering_is_a_failure_too() {
        let (addr, _rx) = stage(Behave::Hangup);
        let e = point(&addr, 10.0).expect_err("a closed socket is not an ack");
        assert_eq!(e.kind(), std::io::ErrorKind::UnexpectedEof);
    }

    #[test]
    fn garbage_is_not_an_ack_either() {
        let (addr, _rx) = stage(Behave::Say("hello there\n"));
        let e = point(&addr, 10.0).expect_err("a non-RPRT reply is not a success");
        assert!(e.to_string().contains("not an RPRT reply"), "{e}");
    }

    #[test]
    fn a_reply_split_across_reads_is_still_one_reply() {
        // Half of "RPRT 0" is an unfinished answer, not a foreign one. Reading one gulp made
        // this a spurious failure — the mirror image of the bug above.
        let (addr, _rx) = stage(Behave::Split("RPR", "T 0\n"));
        assert!(point(&addr, 10.0).is_ok());
    }

    #[test]
    fn a_refused_connection_is_an_error() {
        // Nothing listening at all — the one failure the old code could report.
        let (_held, addr) = refused_addr();
        assert!(point(&addr, 10.0).is_err());
    }

    #[test]
    fn an_address_with_no_port_is_named_rather_than_swallowed() {
        let e = point("192.168.1.50", 10.0).expect_err("a bare host is not an address");
        assert!(e.to_string().contains("host:port"), "{e}");
    }

    #[test]
    fn stop_reports_a_backend_that_refuses_it() {
        let (addr, rx) = stage(Behave::Say("RPRT 0\n"));
        assert!(stop(&addr).is_ok());
        assert_eq!(rx.recv().expect("a line"), "S\n");

        let (addr, _rx) = stage(Behave::Say("RPRT -11\n"));
        assert!(
            stop(&addr).is_err(),
            "a stop that did not stop must not report success"
        );
    }

    #[test]
    fn a_position_reply_gives_azimuth_and_elevation() {
        let (addr, rx) = stage(Behave::Say("123.4\n45.6\n"));
        assert_eq!(
            read_position(&addr).expect("a position"),
            (123.4, Some(45.6))
        );
        assert_eq!(rx.recv().expect("a line"), "p\n");
    }

    #[test]
    fn a_rotator_that_cannot_report_is_distinguishable_from_one_that_is_not_there() {
        // Model 403 (Hy-Gain DCU-1/DCU-1X) has no get_position in the bundled Hamlib: it
        // answers `p` with RPRT -11 and takes `P` perfectly. The reply reaches the caller as
        // an error that says so, instead of being indistinguishable from a dead daemon.
        let (addr, _rx) = stage(Behave::Say("RPRT -11\n"));
        let e = read_position(&addr).expect_err("RPRT is not a position");
        assert!(
            e.to_string().contains("does not report its position"),
            "{e}"
        );
        assert_eq!(
            e.kind(),
            std::io::ErrorKind::Unsupported,
            "a backend with none to give"
        );
        // …while a read the controller did not answer is not that: Hamlib's timeout, and a
        // daemon that is not there at all.
        let (addr, _rx) = stage(Behave::Say("RPRT -5\n"));
        let e = read_position(&addr).expect_err("a timeout is not a position");
        assert_ne!(e.kind(), std::io::ErrorKind::Unsupported, "{e}");
        let (_held, addr) = refused_addr();
        let e = read_position(&addr).expect_err("nothing is listening");
        assert_ne!(e.kind(), std::io::ErrorKind::Unsupported, "{e}");
        // …and the convenience wrapper still degrades to None for the 2 s polls.
        let (addr, _rx) = stage(Behave::Say("RPRT -11\n"));
        assert_eq!(read_azimuth(&addr), None);
    }

    /// A rotctld on loopback that answers each of up to `n` connections (one command each, as
    /// this client always sends) with `answer(command)`, handing back each line it was sent —
    /// recorded BEFORE the answer goes out, so a caller that has its reply finds its line here.
    /// An empty answer is silence: that socket stays open, unanswered, past the client's deadline.
    /// `HANGUP` closes the connection without a word, which reads as its end. `RESET` closes it
    /// with the command still unread, which the kernel turns into a reset: how most of rotctld's
    /// stray closes arrive.
    fn script(
        n: usize,
        answer: impl Fn(&str) -> String + Send + 'static,
    ) -> (String, mpsc::Receiver<String>) {
        script_on(new_port(), n, answer)
    }

    /// [`script`] on a listener the test bound itself.
    fn script_on(
        l: TcpListener,
        n: usize,
        answer: impl Fn(&str) -> String + Send + 'static,
    ) -> (String, mpsc::Receiver<String>) {
        let addr = l.local_addr().expect("its address").to_string();
        // A new server: nothing another test's server said on this port number is its.
        forget_controller(&addr);
        l.set_nonblocking(true).expect("non-blocking accept");
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let until = Instant::now() + Duration::from_secs(8);
            let (mut held, mut seen) = (Vec::new(), 0);
            while seen < n && Instant::now() < until {
                let Ok((mut s, _)) = l.accept() else {
                    std::thread::sleep(Duration::from_millis(5));
                    continue;
                };
                let _ = s.set_nonblocking(false);
                let line = peek_line(&s);
                let reply = answer(line.trim_end());
                let _ = tx.send(line);
                seen += 1;
                if reply == "RESET" {
                    continue;
                }
                let _ = std::io::BufReader::new(&s).read_line(&mut String::new());
                if reply == "HANGUP" {
                    continue;
                }
                let _ = s.write_all(reply.as_bytes());
                held.push(s);
            }
            // Keep every connection open a while: a complete reply needs no close, and a silent
            // one must meet the client's deadline, not a hang-up.
            std::thread::sleep(Duration::from_secs(3));
        });
        (addr, rx)
    }

    /// The one line a client sent, left unread in its socket.
    fn peek_line(s: &TcpStream) -> String {
        let mut buf = [0u8; 256];
        loop {
            let n = s.peek(&mut buf).unwrap_or(0);
            if n == 0 || buf[..n].contains(&b'\n') {
                return String::from_utf8_lossy(&buf[..n]).to_string();
            }
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    /// A rotctld that serves every connection on a thread of its own, as Hamlib's does, until the
    /// returned guard is dropped: `answer(command)` may block, and other commands go past it. Hands
    /// back each line in the order it was read.
    fn crowd(
        answer: impl Fn(&str) -> String + Send + Sync + 'static,
    ) -> (String, mpsc::Receiver<String>, Ends) {
        crowd_on(new_port(), answer)
    }

    /// [`crowd`] on a listener the test bound itself.
    fn crowd_on(
        l: TcpListener,
        answer: impl Fn(&str) -> String + Send + Sync + 'static,
    ) -> (String, mpsc::Receiver<String>, Ends) {
        let addr = l.local_addr().expect("its address").to_string();
        forget_controller(&addr);
        l.set_nonblocking(true).expect("non-blocking accept");
        let (tx, rx) = mpsc::channel();
        let end = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (ended, answer) = (end.clone(), std::sync::Arc::new(answer));
        std::thread::spawn(move || {
            while !ended.load(std::sync::atomic::Ordering::SeqCst) {
                let Ok((mut s, _)) = l.accept() else {
                    std::thread::sleep(Duration::from_micros(200));
                    continue;
                };
                let (tx, answer) = (tx.clone(), answer.clone());
                std::thread::spawn(move || {
                    let _ = s.set_nonblocking(false);
                    let mut line = String::new();
                    let _ = std::io::BufReader::new(&s).read_line(&mut line);
                    let _ = tx.send(line.clone());
                    let reply = answer(line.trim_end());
                    if reply != "HANGUP" {
                        let _ = s.write_all(reply.as_bytes());
                    }
                });
            }
        });
        (addr, rx, Ends(end))
    }

    /// Ends a [`crowd`] when dropped.
    struct Ends(std::sync::Arc<std::sync::atomic::AtomicBool>);
    impl Drop for Ends {
        fn drop(&mut self) {
            self.0.store(true, std::sync::atomic::Ordering::SeqCst);
        }
    }

    /// A test's rotctld that did not take a STOP is about to go: the STOP that is tried again there
    /// ends, as by a newer one. Its port can be another test's within those 5 s.
    pub(crate) fn done_with(addr: &str) {
        let mut order = order();
        let now = order.next();
        order.link(addr).stopped = now;
    }

    /// Every way a STOP can come before the `P` of a hand move: pressed while `during` is being
    /// answered, which then ends as `then` says. Hands back what the move came to and every line.
    fn stop_during(during: &'static str, then: &'static str) -> (std::io::Result<()>, Vec<String>) {
        let at = std::sync::Arc::new(std::sync::OnceLock::<String>::new());
        let first = std::sync::atomic::AtomicBool::new(true);
        let to = at.clone();
        let (addr, rx, _end) = crowd(move |cmd| {
            if cmd == during && first.swap(false, std::sync::atomic::Ordering::SeqCst) {
                // Pressed, sent and answered, all while this question waits for its answer.
                stop(to.get().expect("the address")).expect("RPRT 0");
                if !then.is_empty() {
                    return then.to_string();
                }
            }
            g5500(cmd)
        });
        at.set(addr.clone()).expect("set once");
        let went = point_keeping(&addr, Some(200.0), None);
        std::thread::sleep(Duration::from_millis(100));
        (went, lines(&rx))
    }

    #[test]
    fn a_stop_while_a_hand_move_asks_its_questions_ends_the_move() {
        for during in ["\\dump_state", "p"] {
            for then in ["", "HANGUP"] {
                let (went, l) = stop_during(during, then);
                assert!(
                    !l.iter().any(|x| x.starts_with('P')),
                    "STOP during {during:?} ({then:?}), then the mast was moved: {l:?}"
                );
                assert!(went.is_err(), "the operator is told it did not go: {l:?}");
            }
        }
    }

    /// What real Hamlib backends answer `\dump_state` with, captured from rotctld 4.5.5 driving
    /// each over a pseudo-terminal (the bundled 4.7.1 prints the same shape). The GS-232B (603)
    /// is the G-5500's interface.
    const GS232B_STATE: &str = "1\n603\nmin_az=-180.000000\nmax_az=450.000000\nmin_el=0.000000\n\
                                max_el=180.000000\nsouth_zero=0\nrot_type=AzEl\ndone\n";
    /// The Idiom Press Rotor-EZ (401): azimuth only, said the family's way — `Other`, 0–0.
    const ROTOR_EZ_STATE: &str = "1\n401\nmin_az=0.000000\nmax_az=360.000000\nmin_el=0.000000\n\
                                  max_el=0.000000\nsouth_zero=0\nrot_type=Other\ndone\n";
    /// The Green Heron RT-21 (405): `Other` with 0–90°, for a second controller Nexus never has.
    const RT21_STATE: &str = "1\n405\nmin_az=0.000000\nmax_az=359.899994\nmin_el=0.000000\n\
                              max_el=90.000000\nsouth_zero=0\nrot_type=Other\ndone\n";
    /// EasyComm II (202): `Other` with 0–180°, an az/el protocol.
    const EASYCOMM2_STATE: &str = "1\n202\nmin_az=0.000000\nmax_az=360.000000\nmin_el=0.000000\n\
                                   max_el=180.000000\nsouth_zero=0\nrot_type=Other\ndone\n";
    /// The F1TE tracker (604): az/el, and no position read-back at all in Hamlib.
    const F1TE_STATE: &str = "1\n604\nmin_az=-180.000000\nmax_az=360.000000\nmin_el=0.000000\n\
                              max_el=180.000000\nsouth_zero=0\nrot_type=AzEl\ndone\n";

    /// A G-5500 on a GS-232B at 123° / 45°, as a scripted rotctld.
    fn g5500(cmd: &str) -> String {
        match cmd {
            "\\dump_state" => GS232B_STATE.to_string(),
            "p" => "123.000000\n45.000000\n".to_string(),
            _ => "RPRT 0\n".to_string(),
        }
    }

    /// Every command the stand-in was sent. A connection closed with nothing on it is a command
    /// held back at the last moment (a move, by a STOP), not one that was sent.
    fn lines(rx: &mpsc::Receiver<String>) -> Vec<String> {
        rx.try_iter()
            .map(|l| l.trim_end().to_string())
            .filter(|l| !l.is_empty())
            .collect()
    }

    #[test]
    fn dump_state_is_read_in_both_shapes_hamlib_has_used() {
        let l = parse_limits(GS232B_STATE).expect("protocol 1");
        assert_eq!(
            l,
            Limits {
                model: 603,
                min_az: -180.0,
                max_az: 450.0,
                min_el: 0.0,
                max_el: 180.0,
                kind: Some(RotKind::AzEl)
            }
        );
        assert_eq!(l.elevation(), Some((0.0, 180.0)), "the G-5500's 0–180°");
        // Hamlib 4.3.1: protocol 0, seven bare lines and no rot_type.
        let old = parse_limits("0\n603\n-180.000000\n450.000000\n0.000000\n180.000000\n0\n")
            .expect("protocol 0");
        assert_eq!(
            (old.model, old.kind, old.elevation()),
            (603, None, Some((0.0, 180.0)))
        );
        // Neither shape: a refusal, garbage, an empty answer, a protocol-1 reply cut short.
        for junk in ["RPRT -4\n", "hello\n", "", "1\n603\ndone\n", "1\n"] {
            assert_eq!(parse_limits(junk), None, "{junk:?}");
        }
    }

    #[test]
    fn an_elevation_axis_is_what_the_backend_declares() {
        let declared = |state: &str| parse_limits(state).expect("a declaration").elevation();
        assert_eq!(declared(GS232B_STATE), Some((0.0, 180.0)));
        // EasyComm, the SatNOGS rotators' protocol, is `Other` with a range: it has one.
        assert_eq!(declared(EASYCOMM2_STATE), Some((0.0, 180.0)));
        // The Rotor-EZ family says "none" as `Other` with 0–0.
        assert_eq!(declared(ROTOR_EZ_STATE), None);
        // The RT-21 declares 0–90° for a second controller that Nexus's daemon never has.
        assert_eq!(declared(RT21_STATE), None);
        // M2's RC2800_EARLY_AZ (1002) declares Az WITH an elevation range: rot_type says none.
        assert_eq!(
            declared(
                "1\n1002\nmin_az=0.000000\nmax_az=360.000000\nmin_el=0.000000\n\
                 max_el=180.000000\nsouth_zero=0\nrot_type=Az\ndone\n"
            ),
            None
        );
        // A protocol-0 daemon's azimuth-only backend: an empty range.
        assert_eq!(
            declared("0\n401\n0.000000\n360.000000\n0.000000\n0.000000\n0\n"),
            None
        );
    }

    #[test]
    fn a_manual_move_keeps_the_axis_it_was_not_given() {
        let gs232b = parse_limits(GS232B_STATE).unwrap();
        let at = Some((123.0, Some(45.0)));
        // ⭐ THE BUG, as a line: an azimuth move keeps the elevation instead of `P 200.0 0`.
        assert_eq!(
            manual_line(Some(200.0), None, Some(&gs232b), at),
            Ok("P 200.0 45.0\n".into())
        );
        // An elevation move keeps the azimuth — RAW: 400° on a 450° G-5500 stays 400°, where
        // 40° would swing the mast a whole turn back.
        assert_eq!(
            manual_line(None, Some(60.0), Some(&gs232b), Some((400.0, Some(45.0)))),
            Ok("P 400.0 60.0\n".into())
        );
        assert_eq!(
            manual_line(Some(10.0), Some(170.0), Some(&gs232b), None),
            Ok("P 10.0 170.0\n".into())
        );
        // What was typed beyond the mount is refused, never clamped onto the stop.
        let e = manual_line(None, Some(181.0), Some(&gs232b), at).unwrap_err();
        assert!(e.contains("0–180°"), "{e}");
        assert!(manual_line(None, Some(-1.0), Some(&gs232b), at).is_err());
        // A kept reading a hair past a stop goes back as the stop.
        assert_eq!(
            manual_line(Some(90.0), None, Some(&gs232b), Some((1.0, Some(180.4)))),
            Ok("P 90.0 180.0\n".into())
        );
        assert!(manual_line(Some(f64::NAN), None, Some(&gs232b), at).is_err());
        assert!(manual_line(None, None, Some(&gs232b), at).is_err());
    }

    #[test]
    fn a_rotator_that_reports_no_position_keeps_nothing_and_still_points() {
        // The F1TE tracker is az/el with no read-back: there is no elevation to keep, so an
        // azimuth move is the line it always was — not a refusal of a move that works today.
        let f1te = parse_limits(F1TE_STATE).unwrap();
        assert_eq!(
            manual_line(Some(200.0), None, Some(&f1te), None),
            Ok(point_line(200.0))
        );
        // An elevation move has no azimuth to keep, and never sends the mast to 0° instead.
        let e = manual_line(None, Some(30.0), Some(&f1te), None).unwrap_err();
        assert!(e.contains("does not report its azimuth"), "{e}");
        // Both axes given need no reading.
        assert_eq!(
            manual_line(Some(200.0), Some(30.0), Some(&f1te), None),
            Ok("P 200.0 30.0\n".into())
        );
    }

    #[test]
    fn an_azimuth_only_rotator_is_sent_exactly_the_line_it_always_was() {
        let rotor_ez = parse_limits(ROTOR_EZ_STATE).unwrap();
        let rt21 = parse_limits(RT21_STATE).unwrap();
        for limits in [Some(&rotor_ez), Some(&rt21), None] {
            assert_eq!(
                manual_line(Some(200.0), None, limits, None),
                Ok(point_line(200.0))
            );
            assert!(
                manual_line(None, Some(30.0), limits, None).is_err(),
                "an elevation reaches no axis"
            );
        }
    }

    #[test]
    fn point_keeping_asks_the_daemon_then_sends_the_elevation_back() {
        let (addr, rx) = script(3, g5500);
        point_keeping(&addr, Some(200.0), None).expect("RPRT 0");
        assert_eq!(lines(&rx), ["\\dump_state", "p", "P 200.0 45.0"]);

        // Azimuth-only rotators, the RT-21 among them: no position read, and today's line.
        for state in [ROTOR_EZ_STATE, RT21_STATE] {
            let (addr, rx) = script(2, move |cmd| match cmd {
                "\\dump_state" => state.to_string(),
                _ => "RPRT 0\n".to_string(),
            });
            point_keeping(&addr, Some(200.0), None).expect("RPRT 0");
            assert_eq!(
                lines(&rx),
                [
                    "\\dump_state".to_string(),
                    point_line(200.0).trim_end().to_string()
                ]
            );
        }

        // A rotctld that is not Hamlib, refuses `\dump_state`, and reports no elevation: its
        // position is asked (#639), and today's line goes out.
        let (addr, rx) = script(3, |cmd| {
            if cmd == "\\dump_state" {
                "RPRT -4\n"
            } else {
                "RPRT 0\n"
            }
            .to_string()
        });
        point_keeping(&addr, Some(200.0), None).expect("RPRT 0");
        assert_eq!(
            lines(&rx),
            ["\\dump_state", "p", point_line(200.0).trim_end()]
        );

        // An az/el rotator with no read-back: the position is asked, refused, and the azimuth
        // still goes out as it always did.
        let (addr, rx) = script(3, |cmd| match cmd {
            "\\dump_state" => F1TE_STATE.to_string(),
            "p" => "RPRT -11\n".to_string(),
            _ => "RPRT 0\n".to_string(),
        });
        point_keeping(&addr, Some(200.0), None).expect("RPRT 0");
        assert_eq!(
            lines(&rx),
            ["\\dump_state", "p", point_line(200.0).trim_end()]
        );

        // An elevation outside the mount's range reaches no command at all.
        let (addr, rx) = script(3, g5500);
        assert!(point_keeping(&addr, None, Some(200.0)).is_err());
        std::thread::sleep(Duration::from_millis(50));
        assert!(
            !lines(&rx).iter().any(|l| l.starts_with('P')),
            "refused before the wire"
        );
    }

    #[test]
    fn an_unanswered_dump_state_is_not_an_azimuth_only_rotator() {
        // rotctld runs one command at a time for every client, so a busy one leaves the question
        // unanswered. Reading that as "no elevation axis" would send a G-5500 `P <az> 0`, so
        // nothing is sent at all, and the error says why.
        let (addr, rx) = script(2, |cmd| {
            if cmd == "\\dump_state" {
                String::new()
            } else {
                "RPRT 0\n".to_string()
            }
        });
        let e = point_keeping(&addr, Some(200.0), None).expect_err("cannot tell");
        assert_eq!(e.kind(), std::io::ErrorKind::TimedOut, "{e}");
        assert!(e.to_string().contains("elevation axis"), "{e}");
        // Its position is asked (an elevation there would settle it, #639); this one reports
        // none, so nothing moves.
        assert_eq!(
            lines(&rx),
            ["\\dump_state", "p"],
            "nothing reached the rotator"
        );
        // …while one that answers by hanging up is a server that declares nothing.
        let (addr, _rx) = stage(Behave::Hangup);
        assert_eq!(read_limits(&addr).expect("an answer of sorts"), None);
    }

    #[test]
    fn a_staged_rotctld_inherits_nothing_remembered_of_its_address() {
        // The kernel hands a later test's listener a port number an earlier test's server
        // declared on. The new server must be asked, not answered with that declaration: here
        // an az/el one would turn this test's unanswered question into a position read and
        // "the rotator does not report its position".
        let l = TcpListener::bind("127.0.0.1:0").expect("a loopback port");
        let addr = l.local_addr().expect("its address").to_string();
        ASKED
            .lock()
            .expect("the cache")
            .get_or_insert_with(HashMap::new)
            .insert(addr.clone(), Asked::Declared(assumed_azel(10.0)));
        let (addr, rx) = script_on(l, 2, |cmd| {
            if cmd == "\\dump_state" {
                String::new()
            } else {
                "RPRT 0\n".to_string()
            }
        });
        let e = point_keeping(&addr, Some(200.0), None).expect_err("cannot tell");
        assert_eq!(e.kind(), std::io::ErrorKind::TimedOut, "{e}");
        assert_eq!(lines(&rx), ["\\dump_state", "p"]);
    }

    /// An az/el rotator behind a rotctld-compatible server that is not Hamlib: it answers `p` with
    /// two lines and `P` with `RPRT 0`, and never answers `\dump_state` at all.
    fn silent_on_dump_state(cmd: &str) -> String {
        match cmd {
            "\\dump_state" => String::new(),
            "p" => "56.288200\n25.259500\n".to_string(),
            _ => "RPRT 0\n".to_string(),
        }
    }

    #[test]
    fn a_rotctld_that_never_answers_dump_state_costs_one_timeout_not_one_per_poll() {
        // The Rotor pane's poll, every 2 s: a position, then what the backend declares. The
        // first poll waits out the unanswered question once; every later one is a `p` alone.
        let (addr, rx) = script(4, silent_on_dump_state);
        for poll in 0..3 {
            let started = Instant::now();
            assert_eq!(
                latest_position(&addr).expect("a position"),
                (56.2882, Some(25.2595))
            );
            let _ = latest_limits(&addr);
            if poll > 0 {
                assert!(
                    started.elapsed() < Duration::from_millis(1_000),
                    "poll {poll} took {:?}",
                    started.elapsed()
                );
            }
        }
        assert_eq!(lines(&rx), ["p", "\\dump_state", "p", "p"]);
    }

    #[test]
    fn an_azimuth_move_on_an_undeclared_az_el_rotator_keeps_the_elevation_it_reports() {
        // ⭐ #639: `P <az> 0` laid an az/el mount on the horizon (when the server hung up on the
        // question), or the move was never sent (when it went unanswered). The elevation `p`
        // reports goes back instead.
        let (addr, rx) = script(3, silent_on_dump_state);
        point_keeping(&addr, Some(10.0), None).expect("RPRT 0");
        assert_eq!(lines(&rx), ["\\dump_state", "p", "P 10.0 25.3"]);
        // A server that hangs up on the question, the other way the same rotator was seen to. A
        // dropped connection is made once more, so the question goes out twice.
        let (addr, rx) = script(4, |cmd| match cmd {
            "\\dump_state" => "HANGUP".to_string(),
            "p" => "56.288200\n25.259500\n".to_string(),
            _ => "RPRT 0\n".to_string(),
        });
        point_keeping(&addr, Some(10.0), None).expect("RPRT 0");
        assert_eq!(
            lines(&rx),
            ["\\dump_state", "\\dump_state", "p", "P 10.0 25.3"]
        );
    }

    #[test]
    fn an_undeclared_rotator_is_az_el_exactly_when_its_position_has_an_elevation() {
        let unanswered = || {
            Err(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                "did not say",
            ))
        };
        let el = |l: std::io::Result<Option<Limits>>| l.ok().flatten().and_then(|l| l.elevation());
        assert_eq!(
            el(with_reported_elevation(Ok(None), Some(25.0))),
            Some(ASSUMED_EL)
        );
        assert_eq!(
            el(with_reported_elevation(unanswered(), Some(25.0))),
            Some(ASSUMED_EL)
        );
        // A flip-capable mount past the zenith is never clamped back onto 90°.
        assert_eq!(
            el(with_reported_elevation(Ok(None), Some(120.0))),
            Some((0.0, 180.0))
        );
        // No elevation reported: what was declared stands, and an unanswered question stays an
        // error rather than a guess.
        assert_eq!(with_reported_elevation(Ok(None), None).unwrap(), None);
        assert!(with_reported_elevation(unanswered(), None).is_err());
        // A declaration always wins, and an unreachable daemon is not "unanswered".
        let rotor_ez = parse_limits(ROTOR_EZ_STATE).unwrap();
        assert_eq!(
            with_reported_elevation(Ok(Some(rotor_ez)), Some(25.0)).unwrap(),
            Some(rotor_ez)
        );
        assert!(with_reported_elevation(
            Err(std::io::ErrorKind::ConnectionRefused.into()),
            Some(25.0)
        )
        .is_err());
        // The kept elevation goes back as reported, past 90° too; a kept azimuth goes back raw.
        let flip = with_reported_elevation(Ok(None), Some(120.0)).unwrap();
        assert_eq!(
            manual_line(Some(10.0), None, flip.as_ref(), Some((400.0, Some(120.0)))),
            Ok("P 10.0 120.0\n".into())
        );
        assert_eq!(
            manual_line(None, Some(30.0), flip.as_ref(), Some((400.0, Some(120.0)))),
            Ok("P 400.0 30.0\n".into())
        );
    }

    #[test]
    fn the_moon_follow_reads_what_an_undeclared_rotator_reports() {
        // The Moon follow asked `\dump_state` alone, and refused to start when it went unanswered.
        let (addr, _rx) = script(2, silent_on_dump_state);
        let l = effective_limits(&addr).expect("settled by the position");
        assert_eq!(l.and_then(|l| l.elevation()), Some(ASSUMED_EL));
        // A daemon that declares is taken at its word, without a position read.
        let (addr, rx) = script(1, g5500);
        let l = effective_limits(&addr).expect("declared");
        assert_eq!(l.and_then(|l| l.elevation()), Some((0.0, 180.0)));
        assert_eq!(lines(&rx), ["\\dump_state"]);
        let (addr, _rx) = script(1, |cmd| match cmd {
            "\\dump_state" => ROTOR_EZ_STATE.to_string(),
            _ => "200.000000\n0.000000\n".to_string(),
        });
        assert_eq!(
            effective_limits(&addr).expect("declared"),
            parse_limits(ROTOR_EZ_STATE)
        );
    }

    #[test]
    fn a_new_rotctld_on_the_address_is_asked_again() {
        // Each question is two connections: one dropped without an answer is made once more.
        let (addr, rx) = script(4, |cmd| match cmd {
            "\\dump_state" => "HANGUP".to_string(),
            _ => "RPRT 0\n".to_string(),
        });
        assert_eq!(declared_limits(&addr).expect("declared nothing"), None);
        assert_eq!(declared_limits(&addr).expect("remembered"), None);
        assert_eq!(lines(&rx), ["\\dump_state"; 2], "asked once");
        forget_controller(&addr);
        assert_eq!(declared_limits(&addr).expect("declared nothing"), None);
        assert_eq!(lines(&rx), ["\\dump_state"; 2], "asked again");
    }

    /// A Hamlib rotctld that declares `state`, then is caught busy (`\dump_state` unanswered),
    /// then declares again; `p` reports `position`, and a move is answered `RPRT 0`.
    fn declares_then_busy(state: &'static str, position: &'static str) -> impl Fn(&str) -> String {
        let asked = std::sync::atomic::AtomicUsize::new(0);
        move |cmd| match cmd {
            "\\dump_state" => {
                match asked.fetch_add(1, std::sync::atomic::Ordering::SeqCst) {
                    1 => "",
                    _ => state,
                }
            }
            .to_string(),
            "p" => position.to_string(),
            _ => "RPRT 0\n".to_string(),
        }
    }

    #[test]
    fn a_busy_rotctld_that_declared_keeps_what_it_declared() {
        // A G-5500 on its GS-232B declares 0–180°, then another program's command keeps rotctld
        // busy past the deadline once. The range stays the declared 0–180°, never the 0–90°
        // assumed for a server that never declares, and the timeout is not remembered: the next
        // poll asks again.
        let (addr, rx) = script(
            3,
            declares_then_busy(GS232B_STATE, "123.000000\n45.000000\n"),
        );
        let g5500 = parse_limits(GS232B_STATE);
        assert_eq!(declared_limits(&addr).expect("declared"), g5500);
        let busy = declared_limits(&addr).expect("what it declared before");
        assert_eq!(busy, g5500);
        assert_eq!(
            with_reported_elevation(Ok(busy), Some(45.0))
                .unwrap()
                .and_then(|l| l.elevation()),
            Some((0.0, 180.0))
        );
        assert_eq!(declared_limits(&addr).expect("declared again"), g5500);
        assert_eq!(lines(&rx), ["\\dump_state"; 3], "asked on every poll");
    }

    #[test]
    fn a_busy_azimuth_only_rotctld_that_declared_gets_no_elevation() {
        // Hamlib's `p` reports elevation 0 for an azimuth-only rotator too. Caught busy after it
        // declared, it is still azimuth-only: no elevation range, and a move is the azimuth line
        // it always got, without a position read first.
        let (addr, rx) = script(
            4,
            declares_then_busy(ROTOR_EZ_STATE, "200.000000\n0.000000\n"),
        );
        let rotor_ez = parse_limits(ROTOR_EZ_STATE);
        assert_eq!(declared_limits(&addr).expect("declared"), rotor_ez);
        point_keeping(&addr, Some(200.0), None).expect("RPRT 0");
        assert_eq!(
            lines(&rx),
            ["\\dump_state", "\\dump_state", point_line(200.0).trim_end()]
        );
        assert_eq!(
            with_reported_elevation(declared_limits(&addr), Some(0.0))
                .unwrap()
                .and_then(|l| l.elevation()),
            None
        );
    }

    /// A rotctld that drops the first connection each of `drops` arrives on, then serves as
    /// `then` does.
    fn drops_once(
        drops: &'static [&'static str],
        then: impl Fn(&str) -> String,
    ) -> impl Fn(&str) -> String {
        let dropped = Mutex::new(Vec::new());
        move |cmd| {
            let word = cmd.split(' ').next().unwrap_or_default().to_string();
            let mut dropped = dropped.lock().expect("the list");
            if drops.contains(&word.as_str()) && !dropped.contains(&word) {
                dropped.push(word);
                return "HANGUP".to_string();
            }
            then(cmd)
        }
    }

    #[test]
    fn a_connection_rotctld_drops_is_asked_once_more() {
        // Hamlib's rotctld closes one connection's socket three times over, and the later closes
        // can land on the next caller's connection. Nothing was refused, so it is sent again.
        let (addr, rx) = script(6, drops_once(&["P", "S", "p"], g5500));
        point_azel(&addr, 10.0, 30.0).expect("the second connection's RPRT 0");
        stop(&addr).expect("a STOP is sent again too");
        assert_eq!(
            read_position(&addr).expect("a position"),
            (123.0, Some(45.0))
        );
        assert_eq!(
            lines(&rx),
            ["P 10.0 30.0", "P 10.0 30.0", "S", "S", "p", "p"]
        );
    }

    #[test]
    fn a_dropped_connection_does_not_lay_an_az_el_antenna_on_the_horizon() {
        // An azimuth move asks what the mount declares, then where it is. Both connections
        // dropped used to read as "declares nothing, reports nothing", which sends `P <az> 0`.
        let (addr, rx) = script(5, drops_once(&["\\dump_state", "p"], g5500));
        point_keeping(&addr, Some(200.0), None).expect("RPRT 0");
        assert_eq!(
            lines(&rx).last().map(String::as_str),
            Some("P 200.0 45.0"),
            "the elevation is kept"
        );
    }

    #[test]
    fn a_move_whose_connection_dropped_is_not_sent_again_after_a_stop() {
        let at = std::sync::Arc::new(std::sync::OnceLock::<String>::new());
        let server_at = at.clone();
        let (addr, rx) = script(4, move |cmd| {
            if cmd == "S" {
                return "RPRT 0\n".to_string();
            }
            // The operator presses STOP while this move is on the wire, then its connection drops.
            let addr = server_at.get().expect("the address").clone();
            let stopped = |addr: &str| order().link(addr).stopped;
            let before = stopped(&addr);
            let to = addr.clone();
            std::thread::spawn(move || stop(&to));
            while stopped(&addr) == before {
                std::thread::sleep(Duration::from_millis(1));
            }
            "HANGUP".to_string()
        });
        at.set(addr.clone()).expect("set once");
        point_azel(&addr, 10.0, 30.0).expect_err("the move was lost, and STOP came after it");
        std::thread::sleep(Duration::from_millis(300));
        // The second `S` follows the lost move, which rotctld may still have read.
        assert_eq!(
            lines(&rx),
            ["P 10.0 30.0", "S", "S"],
            "nothing moves after STOP"
        );
        // The move held back closed its connection unsaid, and the server pressed STOP for that too:
        // one more than it answers.
        done_with(&addr);
    }

    #[test]
    fn a_move_asked_for_before_a_stop_is_not_sent_and_one_asked_for_after_it_is() {
        let (addr, rx, _end) = crowd(g5500);
        let before = asked_now();
        stop(&addr).expect("RPRT 0");
        let e = point_azel_since(&addr, before, 10.0, 30.0).expect_err("given up");
        assert!(e.to_string().contains("was stopped"), "{e}");
        assert!(
            !says_unsupported(&e),
            "never taken for a refused elevation, which is followed by an azimuth move"
        );
        point_keeping_since(&addr, before, Some(10.0), None).expect_err("given up");
        assert!(!lines(&rx).iter().any(|l| l.starts_with('P')));
        turn_by_hand(&addr, before, true, Some(10.0), None).expect_err("given up");
        assert_eq!(
            lines(&rx),
            Vec::<String>::new(),
            "not even its halt or its questions"
        );
        point_azel_since(&addr, asked_now(), 20.0, 30.0).expect("a new move goes");
        // A halt nobody pressed gives up no move, and a STOP elsewhere is not this rotator's.
        let asked = asked_now();
        halt(&addr).expect("RPRT 0");
        let (other, _rx, _end2) = crowd(g5500);
        stop(&other).expect("RPRT 0");
        point_azel_since(&addr, asked, 30.0, 30.0).expect("still asked for");
        let l = lines(&rx);
        assert_eq!(l[l.len() - 3..], ["P 20.0 30.0", "S", "P 30.0 30.0"]);
    }

    #[test]
    fn a_stop_that_overtakes_a_move_is_sent_again_behind_it() {
        // rotctld holds the move back (its command lock), and lets the STOP past.
        for newer in [false, true] {
            let free = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
            let held = free.clone();
            let (addr, rx, _end) = crowd(move |cmd| {
                while cmd == "P 10.0 30.0" && !held.load(std::sync::atomic::Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(1));
                }
                "RPRT 0\n".to_string()
            });
            let to = addr.clone();
            let mover = std::thread::spawn(move || point_azel(&to, 10.0, 30.0));
            assert_eq!(rx.recv().expect("the move"), "P 10.0 30.0\n");
            stop(&addr).expect("RPRT 0");
            if newer {
                // Asked for after the STOP: the old move must not take it down with it.
                point_azel(&addr, 90.0, 30.0).expect("RPRT 0");
            }
            free.store(true, std::sync::atomic::Ordering::SeqCst);
            mover
                .join()
                .expect("the mover")
                .expect_err("the operator stopped it");
            let want: &[&str] = if newer {
                // …and rotctld ran the old one last, so the new one goes again behind it.
                &["S", "P 90.0 30.0", "P 90.0 30.0"]
            } else {
                &["S", "S"]
            };
            std::thread::sleep(Duration::from_millis(50));
            assert_eq!(lines(&rx), want);
        }
    }

    /// A rotctld whose command lock the test hands out: each `P` runs when [`Lock::run`] says so,
    /// an `S` at once unless held. `ran` is what the mast was told, in order.
    #[derive(Clone, Default)]
    struct Lock(std::sync::Arc<(Mutex<LockState>, std::sync::Condvar)>);
    #[derive(Default)]
    struct LockState {
        waiting: Vec<String>,
        may_run: Vec<String>,
        hold_s: bool,
        ran: Vec<String>,
        refuses: Option<&'static str>,
    }

    impl Lock {
        fn answer(&self, cmd: &str) -> String {
            let (state, wake) = &*self.0;
            let mut s = state.lock().expect("the lock");
            s.waiting.push(cmd.to_string());
            wake.notify_all();
            let mut s = wake
                .wait_while(s, |s| {
                    if cmd == "S" {
                        s.hold_s
                    } else {
                        !s.may_run.iter().any(|c| c == cmd)
                    }
                })
                .expect("the lock");
            if s.refuses == Some(cmd) {
                return "RPRT -1\n".to_string();
            }
            s.ran.push(cmd.to_string());
            wake.notify_all();
            "RPRT 0\n".to_string()
        }

        fn with(&self, change: impl FnOnce(&mut LockState)) {
            change(&mut self.0 .0.lock().expect("the lock"));
            self.0 .1.notify_all();
        }

        fn until(&self, there: impl Fn(&LockState) -> bool) {
            let (state, wake) = &*self.0;
            let s = state.lock().expect("the lock");
            let (_s, late) = wake
                .wait_timeout_while(s, Duration::from_secs(3), |s| !there(s))
                .expect("the lock");
            assert!(!late.timed_out(), "it never came");
        }

        /// Let `cmd` run, and come back once it has.
        fn run(&self, cmd: &str) {
            let done = |s: &LockState| s.ran.iter().filter(|c| *c == cmd).count();
            let before = done(&self.0 .0.lock().expect("the lock"));
            let refused = self.0 .0.lock().expect("the lock").refuses == Some(cmd);
            self.with(|s| s.may_run.push(cmd.to_string()));
            self.until(|s| refused || done(s) > before);
        }

        fn ran(&self) -> Vec<String> {
            self.0 .0.lock().expect("the lock").ran.clone()
        }
    }

    type Mover = std::thread::JoinHandle<std::io::Result<()>>;

    /// A move asked for now, on its way: rotctld has read it and it waits for the lock.
    fn on_its_way(addr: &str, lock: &Lock, az: f64) -> (String, Mover) {
        let (to, asked) = (addr.to_string(), asked_now());
        let line = point_line_azel(az, 30.0).trim().to_string();
        let mover = std::thread::spawn(move || point_azel_since(&to, asked, az, 30.0));
        lock.until(|s| s.waiting.contains(&line));
        (line, mover)
    }

    /// Every order `n` things can come in.
    fn orders(n: usize) -> Vec<Vec<usize>> {
        if n == 0 {
            return vec![vec![]];
        }
        let shorter = orders(n - 1);
        let into = |o: Vec<usize>| {
            (0..n).map(move |at| {
                let mut o = o.clone();
                o.insert(at, n - 1);
                o
            })
        };
        shorter.into_iter().flat_map(into).collect()
    }

    /// ⭐ Two, three and four moves on their way when STOP is pressed, once or twice, and rotctld
    /// runs them in any order: the mast ends stopped, or, when a move was asked for after the last
    /// STOP, on its way to that one.
    #[test]
    fn however_many_moves_a_stop_overtakes_the_mast_ends_as_last_asked() {
        // What comes behind the first STOP: nothing, a STOP, a move, or a move and a STOP.
        let cases: Vec<_> = ["", "S", "P", "PS"]
            .into_iter()
            .flat_map(|behind| (1..=4).map(move |old| (behind, old)))
            .flat_map(|(behind, old)| {
                let moves = old + usize::from(behind.contains('P'));
                // Every order of up to four, and of five every seventh: each case takes about ten
                // connections, and a computer can have as few as 4,096 local ports to give.
                let all = orders(moves).into_iter();
                all.step_by(if moves > 4 { 7 } else { 1 })
                    .map(move |order| (behind, old, order))
            })
            .collect();
        std::thread::scope(|s| {
            for some in cases.chunks(cases.len().div_ceil(16)) {
                s.spawn(move || {
                    for (behind, old, order) in some {
                        overtaken(behind, *old, order);
                    }
                });
            }
        });
    }

    /// One case of the test above: `old` moves, a STOP, what is `behind` it, run in `order`.
    fn overtaken(behind: &str, old: usize, order: &[usize]) {
        let lock = Lock::default();
        let rotctld = lock.clone();
        let (addr, _rx, _end) = crowd(move |cmd| rotctld.answer(cmd));
        let mut moves: Vec<_> = (0..old)
            .map(|i| on_its_way(&addr, &lock, 10.0 * (i + 1) as f64))
            .collect();
        stop(&addr).expect("RPRT 0");
        if behind.contains('P') {
            moves.push(on_its_way(&addr, &lock, 200.0));
        }
        if behind.contains('S') {
            stop(&addr).expect("RPRT 0");
        }
        for &i in order {
            lock.run(&moves[i].0);
            // Each is behind the one before with its `S`, unless that one waits for
            // a move that comes later in this order.
            let by = Instant::now() + Duration::from_millis(20);
            while !moves[i].1.is_finished() && Instant::now() < by {
                std::thread::sleep(Duration::from_micros(200));
            }
        }
        let said: Vec<_> = moves
            .into_iter()
            .map(|(_, mover)| mover.join().expect("a mover").is_ok())
            .collect();
        let new = behind == "P";
        let mut told = vec![false; old];
        told.extend(behind.contains('P').then_some(new));
        let ran = lock.ran();
        let last = ran.last().map(String::as_str);
        let what = format!("{behind:?} behind the STOP, run {order:?}: {ran:?}");
        assert_eq!(last, Some(if new { "P 200.0 30.0" } else { "S" }), "{what}");
        assert_eq!(said, told, "{what}");
    }

    /// The `S` behind an overtaken move does not end a move asked for after the STOP.
    #[test]
    fn a_move_written_while_the_second_stop_is_on_its_way_stands() {
        let lock = Lock::default();
        let rotctld = lock.clone();
        let (addr, _rx, _end) = crowd(move |cmd| rotctld.answer(cmd));
        let (old, mover) = on_its_way(&addr, &lock, 10.0);
        stop(&addr).expect("RPRT 0");
        lock.with(|s| s.hold_s = true);
        lock.run(&old);
        lock.until(|s| s.waiting.iter().filter(|c| *c == "S").count() == 2);
        let (new, newer) = on_its_way(&addr, &lock, 200.0);
        lock.run(&new);
        newer.join().expect("the new move").expect("RPRT 0");
        lock.with(|s| s.hold_s = false);
        mover.join().expect("the old move").expect_err("stopped");
        assert_eq!(lock.ran().last(), Some(&new), "{:?}", lock.ran());
    }

    /// …also when its line went again and nobody took that: the old move was stopped by the `S`
    /// before, so no other one follows to end the new move.
    #[test]
    fn a_move_behind_the_second_stop_is_not_stopped_when_its_line_is_not_taken_again() {
        let lock = Lock::default();
        let rotctld = lock.clone();
        let (addr, _rx, _end) = crowd(move |cmd| rotctld.answer(cmd));
        let (old, mover) = on_its_way(&addr, &lock, 10.0);
        stop(&addr).expect("RPRT 0");
        lock.with(|s| s.hold_s = true);
        lock.run(&old);
        lock.until(|s| s.waiting.iter().filter(|c| *c == "S").count() == 2);
        let (new, newer) = on_its_way(&addr, &lock, 200.0);
        lock.run(&new);
        newer.join().expect("the new move").expect("RPRT 0");
        lock.with(|s| {
            s.refuses = Some("P 200.0 30.0");
            s.hold_s = false;
        });
        mover.join().expect("the old move").expect_err("stopped");
        assert_eq!(lock.ran(), ["S", &old, &new, "S"]);
    }

    /// ⭐ A move Nexus gave up waiting for can still run in rotctld, long after: a STOP pressed since,
    /// or while Nexus was still waiting, has its `S` behind it all the same.
    #[test]
    fn a_move_that_runs_long_after_it_was_given_up_is_stopped() {
        std::thread::scope(|s| {
            for stopped_first in [false, true] {
                s.spawn(move || {
                    let lock = Lock::default();
                    let rotctld = lock.clone();
                    let (addr, _rx, _end) = crowd(move |cmd| rotctld.answer(cmd));
                    let (old, mover) = on_its_way(&addr, &lock, 10.0);
                    if stopped_first {
                        stop(&addr).expect("RPRT 0");
                    }
                    mover.join().expect("the move").expect_err("no answer");
                    if !stopped_first {
                        stop(&addr).expect("RPRT 0");
                    }
                    let before = lock.ran().len();
                    lock.run(&old);
                    lock.until(|s| s.ran.len() >= before + 2);
                    let ran = lock.ran();
                    assert_eq!(ran.last().map(String::as_str), Some("S"), "{ran:?}");
                });
            }
        });
    }

    /// …and with no STOP nothing follows it, nor is a server that serves one connection at a time
    /// kept from the next command.
    #[test]
    fn a_move_given_up_does_not_hold_its_connection() {
        let l = crate::stand_in::listen();
        let addr = l.local_addr().expect("its address").to_string();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            for s in l.incoming() {
                let mut s = std::io::BufReader::new(s.expect("a connection"));
                let mut line = String::new();
                // Says nothing to a move, and serves the next connection once this one has ended.
                while s.read_line(&mut line).is_ok_and(|n| n > 0) {
                    let _ = tx.send(line.trim().to_string());
                    if line == "S\n" {
                        let _ = s.get_mut().write_all(b"RPRT 0\n");
                    }
                    line.clear();
                }
            }
        });
        point_azel(&addr, 10.0, 30.0).expect_err("no answer");
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(
            rx.try_iter().collect::<Vec<String>>(),
            ["P 10.0 30.0"],
            "nobody pressed STOP"
        );
        stop(&addr).expect("the STOP is heard");
    }

    /// A rotctld that can go away and come back on its address. On Linux that is a loopback address
    /// of its own, another at each call, so no other test is given the port meanwhile.
    fn one_that_goes_away() -> TcpListener {
        static CALLS: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(1);
        let ip = if cfg!(target_os = "linux") {
            let n = CALLS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            std::net::Ipv4Addr::new(127, 0, 93, n)
        } else {
            std::net::Ipv4Addr::LOCALHOST
        };
        TcpListener::bind((ip, 0)).expect("a loopback port")
    }

    /// End that rotctld, and come back once nothing answers there.
    fn goes_away(addr: &str, end: Ends) {
        drop(end);
        while TcpStream::connect(addr).is_ok() {
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    /// ⭐ rotctld goes away while a move the STOP overtook still waits in it, and the operator had
    /// already asked for a new one. Nexus is done with both: nothing keeps trying while rotctld is
    /// away, and nothing is sent when it is back. The old move was still waited for, or given up.
    #[test]
    fn nothing_is_sent_by_itself_once_a_rotctld_that_went_away_is_back() {
        std::thread::scope(|s| {
            for given_up in [false, true] {
                s.spawn(move || {
                    let gone = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
                    let ends = gone.clone();
                    let l = one_that_goes_away();
                    let at = l.local_addr().expect("its address");
                    let (addr, rx, end) = crowd_on(l, move |cmd| {
                        if cmd != "P 10.0 30.0" {
                            return "RPRT 0\n".to_string();
                        }
                        while !ends.load(std::sync::atomic::Ordering::SeqCst) {
                            std::thread::sleep(Duration::from_millis(1));
                        }
                        "HANGUP".to_string()
                    });
                    let to = addr.clone();
                    let old = std::thread::spawn(move || point_azel(&to, 10.0, 30.0));
                    assert_eq!(rx.recv().expect("the move"), "P 10.0 30.0\n");
                    while given_up && !old.is_finished() {
                        std::thread::sleep(Duration::from_millis(10));
                    }
                    stop(&addr).expect("RPRT 0");
                    point_azel(&addr, 200.0, 30.0).expect("RPRT 0");
                    goes_away(&addr, end);
                    gone.store(true, std::sync::atomic::Ordering::SeqCst);
                    // Each try finds nobody there, which is known at once.
                    std::thread::sleep(Duration::from_secs(3));
                    let ended = old.is_finished();
                    let back = TcpListener::bind(at).expect("its own port");
                    let (_addr, rx, _end) = crowd_on(back, |_| "RPRT 0\n".to_string());
                    std::thread::sleep(Duration::from_millis(1_500));
                    let sent = lines(&rx);
                    assert!(
                        ended && sent.is_empty(),
                        "given up {given_up}: the old move ended {ended}, sent by itself: {sent:?}"
                    );
                });
            }
        });
    }

    /// A move goes again behind an overtaken one for a short while only. Later the mast is stopped:
    /// it does not set off for something asked for long ago.
    #[test]
    fn an_old_move_is_not_sent_again_the_mast_is_stopped() {
        for (age, last) in [(0, "P 200.0 30.0"), (10, "S")] {
            let lock = Lock::default();
            let rotctld = lock.clone();
            let (addr, _rx, _end) = crowd(move |cmd| rotctld.answer(cmd));
            let (old, mover) = on_its_way(&addr, &lock, 10.0);
            stop(&addr).expect("RPRT 0");
            let (new, newer) = on_its_way(&addr, &lock, 200.0);
            lock.run(&new);
            newer.join().expect("the new move").expect("RPRT 0");
            if let Some(m) = order().link(&addr).last.as_mut() {
                m.first -= Duration::from_secs(age);
            }
            lock.run(&old);
            mover.join().expect("the old move").expect_err("stopped");
            let ran = lock.ran();
            assert_eq!(ran.last().map(String::as_str), Some(last), "{ran:?}");
        }
    }

    /// A new move the rotator refuses leaves nothing to go to: the old one behind it is stopped.
    #[test]
    fn an_overtaken_move_behind_a_refused_one_is_stopped() {
        let lock = Lock::default();
        lock.with(|s| s.refuses = Some("P 200.0 30.0"));
        let rotctld = lock.clone();
        let (addr, _rx, _end) = crowd(move |cmd| rotctld.answer(cmd));
        let (old, mover) = on_its_way(&addr, &lock, 10.0);
        stop(&addr).expect("RPRT 0");
        let (new, newer) = on_its_way(&addr, &lock, 200.0);
        lock.run(&new);
        newer.join().expect("the new move").expect_err("refused");
        lock.run(&old);
        mover.join().expect("the old move").expect_err("stopped");
        assert_eq!(lock.ran(), ["S", old.as_str(), "S"]);
    }

    #[test]
    fn a_stop_behind_a_lost_move_is_sent_again() {
        // The slow controller: rotctld holds the move past Nexus's own deadline, or its connection
        // is lost, and the STOP overtook it. Nothing says the move will not still run.
        for reply in ["", "HANGUP"] {
            let stopped = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
            let pressed = stopped.clone();
            let (addr, rx, _end) = crowd(move |cmd| {
                if !cmd.starts_with('P') {
                    return "RPRT 0\n".to_string();
                }
                while !pressed.load(std::sync::atomic::Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(1));
                }
                if reply.is_empty() {
                    std::thread::sleep(Duration::from_millis(CMD_DEADLINE_MS + 1_000));
                }
                "HANGUP".to_string()
            });
            let to = addr.clone();
            let mover = std::thread::spawn(move || point_azel(&to, 10.0, 30.0));
            assert_eq!(rx.recv().expect("the move"), "P 10.0 30.0\n");
            stop(&addr).expect("RPRT 0");
            stopped.store(true, std::sync::atomic::Ordering::SeqCst);
            mover.join().expect("the mover").expect_err("stopped");
            std::thread::sleep(Duration::from_millis(50));
            assert_eq!(lines(&rx), ["S", "S"], "{reply:?}: one S behind the move");
            if reply.is_empty() {
                // rotctld is done with the move at last, and an `S` follows that too. The server
                // stays for it: its port can be another test's as soon as it goes.
                let late = rx.recv_timeout(Duration::from_secs(5));
                assert_eq!(late.as_deref(), Ok("S\n"), "one behind the late move");
            }
        }
    }

    /// One press is a halt, two questions and the move. A STOP from anywhere (another window, a
    /// second computer, Stop TX on Nexus Remote) during any of them ends the press.
    #[test]
    fn a_stop_during_any_step_of_a_hand_move_ends_it() {
        for during in ["S", "\\dump_state", "p"] {
            for elevation in [false, true] {
                let at = std::sync::Arc::new(std::sync::OnceLock::<String>::new());
                let first = std::sync::atomic::AtomicBool::new(true);
                let to = at.clone();
                let (addr, rx, _end) = crowd(move |cmd| {
                    if cmd == during && first.swap(false, std::sync::atomic::Ordering::SeqCst) {
                        stop(to.get().expect("the address")).expect("RPRT 0");
                    }
                    g5500(cmd)
                });
                at.set(addr.clone()).expect("set once");
                let (az, el) = if elevation {
                    (None, Some(60.0))
                } else {
                    (Some(200.0), None)
                };
                let e = turn_by_hand(&addr, asked_now(), true, az, el).expect_err("stopped");
                assert!(e.to_string().contains("was stopped"), "{e}");
                let l = lines(&rx);
                assert!(!l.iter().any(|x| x.starts_with('P')), "{during}: {l:?}");
                // CONTROL: the next press goes, with its halt first.
                turn_by_hand(&addr, asked_now(), true, az, el).expect("RPRT 0");
                let l = lines(&rx);
                assert_eq!(l.first().map(String::as_str), Some("S"));
                assert!(l.last().is_some_and(|x| x.starts_with('P')), "{l:?}");
            }
        }
    }

    #[test]
    fn the_newest_hand_move_has_the_mast() {
        let (addr, rx, _end) = crowd(g5500);
        let tracker = asked_now();
        let older = asked_now();
        let step = tracker.step_now();
        turn_by_hand(&addr, asked_now(), false, Some(90.0), None).expect("RPRT 0");
        // An older press, and a step a tracker had decided on before it let go, come too late.
        let e = turn_by_hand(&addr, older, true, Some(200.0), None).expect_err("replaced");
        assert!(e.to_string().contains("newer move"), "{e}");
        point_azel_since(&addr, step, 10.0, 30.0).expect_err("replaced");
        // A tracker that kept the mast (a pass armed for later) goes on when its time comes.
        point_azel_since(&addr, tracker.step_now(), 10.0, 30.0).expect("RPRT 0");
        let moves: Vec<_> = lines(&rx)
            .into_iter()
            .filter(|l| l != "p" && l != "\\dump_state")
            .collect();
        assert_eq!(moves, ["P 90.0 45.0", "P 10.0 30.0"]);
    }

    /// A STOP ends every step of a tracker started before it, one decided on after the press but
    /// before the tracker was told included.
    #[test]
    fn a_stop_ends_every_step_of_a_tracker_started_before_it() {
        let (addr, rx, _end) = crowd(g5500);
        let tracker = asked_now();
        point_azel_since(&addr, tracker.step_now(), 10.0, 30.0).expect("RPRT 0");
        let pressed = asked_now();
        let step = tracker.step_now();
        stop_since(&addr, pressed).expect("RPRT 0");
        for asked in [step, tracker.step_now()] {
            point_azel_since(&addr, asked, 20.0, 30.0).expect_err("stopped");
            point_keeping_since(&addr, asked, Some(20.0), None).expect_err("stopped");
        }
        let l = lines(&rx);
        assert_eq!(l.iter().filter(|x| x.starts_with('P')).count(), 1, "{l:?}");
        // CONTROL: one started after the STOP moves the mast.
        point_azel_since(&addr, asked_now().step_now(), 20.0, 30.0).expect("RPRT 0");
    }

    /// Two STOPs carried out in the wrong order: the newer one goes on counting, so a move asked for
    /// between the two stays given up.
    #[test]
    fn an_older_stop_that_runs_late_gives_no_move_back() {
        let (addr, rx, _end) = crowd(g5500);
        let (older, between, newer) = (asked_now(), asked_now(), asked_now());
        stop_since(&addr, newer).expect("RPRT 0");
        stop_since(&addr, older).expect("RPRT 0");
        point_azel_since(&addr, between, 10.0, 30.0).expect_err("stopped");
        assert_eq!(
            lines(&rx),
            ["S", "S"],
            "both halt the mast, and nothing turns it"
        );
    }

    /// The STOP that is tried again sends nothing at all against a newer move, a tracker's included.
    #[test]
    fn a_stop_tried_again_sends_nothing_behind_a_newer_move() {
        for tracker in [false, true] {
            let (addr, rx, _end) = crowd(g5500);
            let (pressed, asked) = (asked_now(), asked_now());
            let asked = if tracker { asked.step_now() } else { asked };
            point_azel_since(&addr, asked, 20.0, 30.0).expect("asked for after the STOP");
            stop_again(&addr, pressed, Instant::now() + STOP_AGAIN_FOR);
            assert_eq!(lines(&rx), ["P 20.0 30.0"], "tracker {tracker}");
        }
    }

    /// The STOP button sends two `S` and is one press: a move asked for after it stands, whenever
    /// the second goes.
    #[test]
    fn the_stop_button_is_one_press_with_two_stops() {
        let (addr, rx, _end) = crowd(g5500);
        let old = asked_now();
        stop_twice(&addr, asked_now()).expect("RPRT 0");
        assert_eq!(lines(&rx), ["S", "S"]);
        point_azel_since(&addr, old, 10.0, 30.0).expect_err("stopped");

        // Pressed, then a new move while the first S waits for its answer.
        for written in [false, true] {
            let at = std::sync::Arc::new(std::sync::OnceLock::<String>::new());
            let first = std::sync::atomic::AtomicBool::new(true);
            let (to, newer) = (at.clone(), Mutex::new(None));
            let newer = std::sync::Arc::new(newer);
            let asked = newer.clone();
            let (addr, rx, _end) = crowd(move |cmd| {
                if cmd == "S" && first.swap(false, std::sync::atomic::Ordering::SeqCst) {
                    let now = asked_now();
                    *asked.lock().expect("the move") = Some(now);
                    if written {
                        point_azel_since(to.get().expect("the address"), now, 90.0, 30.0)
                            .expect("RPRT 0");
                    }
                }
                g5500(cmd)
            });
            at.set(addr.clone()).expect("set once");
            stop_twice(&addr, asked_now()).expect("RPRT 0");
            if written {
                assert_eq!(
                    lines(&rx),
                    ["S", "P 90.0 30.0", "P 90.0 30.0"],
                    "the new move goes again behind the first S, and no second S follows"
                );
            } else {
                let now = newer.lock().expect("the move").expect("asked for");
                point_azel_since(&addr, now, 90.0, 30.0).expect("asked for after the press");
                assert_eq!(lines(&rx), ["S", "S", "P 90.0 30.0"]);
            }
        }
        // A STOP the rotator refuses is never reported as one that worked.
        let (addr, _rx, _end) = crowd(|_| "RPRT -11\n".to_string());
        stop_twice(&addr, asked_now()).expect_err("refused");
    }

    /// ⭐ The `S` of a STOP waits in a slow rotctld and runs after a move asked for later, which was
    /// taken and told so. The STOP sends that move again: it was the last thing asked for.
    #[test]
    fn a_move_a_waiting_stop_ran_behind_goes_again() {
        for button in [false, true] {
            let lock = Lock::default();
            lock.with(|s| s.hold_s = true);
            let rotctld = lock.clone();
            let (addr, _rx, _end) = crowd(move |cmd| rotctld.answer(cmd));
            let (to, pressed) = (addr.clone(), asked_now());
            let stopper = std::thread::spawn(move || {
                if button {
                    stop_twice(&to, pressed)
                } else {
                    stop_since(&to, pressed)
                }
            });
            lock.until(|s| s.waiting.contains(&"S".to_string()));
            let (new, newer) = on_its_way(&addr, &lock, 200.0);
            lock.run(&new);
            newer.join().expect("the new move").expect("RPRT 0");
            lock.with(|s| s.hold_s = false);
            stopper.join().expect("the STOP").expect("RPRT 0");
            let ran = lock.ran();
            assert_eq!(ran, [&new, "S", &new], "button {button}");
        }
    }

    /// …but not behind an `S` that reached nobody, a newer STOP, or once the move is old.
    #[test]
    fn a_move_goes_again_only_behind_a_stop_that_went_out_and_while_it_stands() {
        for (what, sent) in [("", 1), ("no S", 0), ("a newer STOP", 0), ("old", 0)] {
            let (addr, rx, _end) = crowd(g5500);
            let pressed = asked_now();
            point_azel(&addr, 90.0, 30.0).expect("RPRT 0");
            match what {
                "a newer STOP" => stop(&addr).expect("RPRT 0"),
                "old" => {
                    let mut order = order();
                    let last = order.link(&addr).last.as_mut().expect("the move");
                    last.first -= Duration::from_secs(10);
                }
                _ => {}
            }
            let _ = lines(&rx);
            newer_again(&addr, pressed, what != "no S");
            assert_eq!(lines(&rx).len(), sent, "{what:?}");
        }
        let (_held, addr) = refused_addr();
        assert!(!reached(&stop_once(&addr, asked_now())), "nobody there");
    }

    /// ⭐ A STOP pressed while rotctld is away for a moment is not lost. The press has its answer at
    /// once, and the `S` goes again until the rotator takes it.
    #[test]
    fn a_stop_the_rotator_did_not_take_is_sent_again_until_it_does() {
        static TOLD: Mutex<Vec<String>> = Mutex::new(Vec::new());
        tell_late_stop(|addr| TOLD.lock().expect("the list").push(addr.to_string()));
        let told = |addr: &str| {
            let told = TOLD.lock().expect("the list");
            told.iter().filter(|a| *a == addr).count()
        };
        for button in [false, true] {
            let away = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
            let now = away.clone();
            let (addr, rx, _end) = crowd(move |cmd| {
                if now.load(std::sync::atomic::Ordering::SeqCst) {
                    "HANGUP".to_string()
                } else {
                    g5500(cmd)
                }
            });
            // The second server can be given the first one's port.
            TOLD.lock().expect("the list").clear();
            let pressed = asked_now();
            let started = Instant::now();
            if button {
                stop_twice(&addr, pressed).expect_err("rotctld is away");
            } else {
                stop_since(&addr, pressed).expect_err("rotctld is away");
            }
            assert!(started.elapsed() < Duration::from_secs(2), "said at once");
            std::thread::sleep(Duration::from_millis(300));
            let _ = lines(&rx);
            assert_eq!(told(&addr), 0, "it has not taken it yet");
            away.store(false, std::sync::atomic::Ordering::SeqCst);
            let by = Instant::now() + Duration::from_secs(4);
            let mut sent = Vec::new();
            while sent.is_empty() && Instant::now() < by {
                std::thread::sleep(Duration::from_millis(20));
                sent = lines(&rx);
            }
            assert!(!sent.is_empty(), "button {button}: the STOP was given up");
            // Taken: nothing more follows it.
            std::thread::sleep(3 * STOP_AGAIN_EVERY);
            let after = lines(&rx);
            assert!(sent.len() <= 2 && after.is_empty(), "{sent:?}, {after:?}");
            assert_eq!(told(&addr), 1, "whoever read that it failed reads this too");
            // CONTROL: one it takes at once is nobody's news.
            stop_twice(&addr, asked_now()).expect("RPRT 0");
            assert_eq!(told(&addr), 1);
        }
    }

    /// ⭐ The same for the `S` behind a move that the STOP overtook: rotctld took the STOP, ran the old
    /// move after it, and is away just when that move is to be stopped.
    #[test]
    fn the_stop_behind_an_overtaken_move_is_sent_again_too() {
        let lock = Lock::default();
        let away = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (rotctld, now) = (lock.clone(), away.clone());
        let (addr, _rx, _end) = crowd(move |cmd| {
            if cmd == "S" && now.load(std::sync::atomic::Ordering::SeqCst) {
                return "HANGUP".to_string();
            }
            rotctld.answer(cmd)
        });
        let (old, mover) = on_its_way(&addr, &lock, 10.0);
        stop(&addr).expect("RPRT 0");
        away.store(true, std::sync::atomic::Ordering::SeqCst);
        lock.run(&old);
        mover.join().expect("the old move").expect_err("stopped");
        away.store(false, std::sync::atomic::Ordering::SeqCst);
        std::thread::sleep(4 * STOP_AGAIN_EVERY);
        assert_eq!(lock.ran(), ["S", old.as_str(), "S"]);
    }

    /// The thread that sends a STOP again ends soon after `what`.
    fn ended(again: std::thread::JoinHandle<bool>, what: &str) {
        let by = Instant::now() + Duration::from_secs(5);
        while !again.is_finished() {
            assert!(Instant::now() < by, "still sent again after {what}");
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(!again.join().expect("it ended"), "nobody took it: {what}");
    }

    /// ⭐ The same with nobody there at all, so that each try is refused at once: the tries go on for
    /// the whole time, and not a moment longer.
    #[test]
    fn a_stop_nobody_was_there_for_is_sent_when_rotctld_is_back_in_time() {
        std::thread::scope(|s| {
            for (away, want) in [(1_500, vec!["S"]), (5_500, vec![])] {
                s.spawn(move || {
                    let l = one_that_goes_away();
                    let at = l.local_addr().expect("its address");
                    let (addr, _rx, end) = crowd_on(l, g5500);
                    goes_away(&addr, end);
                    stop(&addr).expect_err("rotctld is away");
                    std::thread::sleep(Duration::from_millis(away));
                    let back = TcpListener::bind(at).expect("its own port");
                    let (_addr, rx, _end) = crowd_on(back, g5500);
                    std::thread::sleep(4 * STOP_AGAIN_EVERY);
                    assert_eq!(lines(&rx), want, "away for {away} ms");
                });
            }
        });
    }

    /// ⭐ …and a new move that failed too does not end it: nothing took the STOP's place, and the
    /// antenna may still be turning from before.
    #[test]
    fn a_stop_not_taken_is_not_dropped_for_a_move_that_never_went_out() {
        let l = one_that_goes_away();
        let at = l.local_addr().expect("its address");
        let (addr, _rx, end) = crowd_on(l, g5500);
        goes_away(&addr, end);
        stop_twice(&addr, asked_now()).expect_err("rotctld is away");
        turn_by_hand(&addr, asked_now(), true, Some(90.0), Some(30.0)).expect_err("still away");
        let back = TcpListener::bind(at).expect("its own port");
        let (_addr, rx, _end) = crowd_on(back, g5500);
        std::thread::sleep(4 * STOP_AGAIN_EVERY);
        assert_eq!(lines(&rx), ["S"], "the STOP, once, and no move by itself");
    }

    /// The STOP that is tried again ends with its time, a newer STOP or a newer move that was
    /// written. It is never sent behind such a move.
    #[test]
    fn a_stop_is_not_sent_again_once_something_newer_was_written() {
        let refuses = |cmd: &str| match cmd {
            "S" => "RPRT -6\n".to_string(),
            _ => g5500(cmd),
        };
        let long = || Instant::now() + Duration::from_secs(60);
        let (addr, rx, _end) = crowd(refuses);
        let (pressed, short) = (asked_now(), Instant::now() + 3 * STOP_AGAIN_EVERY);
        let to = addr.clone();
        let again = std::thread::spawn(move || stop_again(&to, pressed, short));
        ended(again, "its time was over");
        let n = lines(&rx).len();
        assert!((1..=3).contains(&n), "{n} until its time was over");

        for newer in ["a hand move", "a tracker", "a STOP"] {
            let (addr, rx, _end) = crowd(refuses);
            let pressed = asked_now();
            let to = addr.clone();
            let again = std::thread::spawn(move || stop_again(&to, pressed, long()));
            std::thread::sleep(2 * STOP_AGAIN_EVERY);
            assert!(!again.is_finished(), "CONTROL: it goes on");
            match newer {
                "a hand move" => {
                    let asked = asked_now();
                    order().link(&addr).by_hand = asked.press; // nothing written yet
                    std::thread::sleep(2 * STOP_AGAIN_EVERY);
                    assert!(!again.is_finished(), "a move only asked for has ended it");
                    point_azel_since(&addr, asked, 20.0, 30.0).expect("asked for after the STOP");
                }
                "a tracker" => point_azel_since(&addr, asked_now().step_now(), 20.0, 30.0)
                    .expect("asked for after the STOP"),
                _ => {
                    stop_once(&addr, asked_now()).expect_err("refused");
                }
            }
            ended(again, newer);
            if newer != "a STOP" {
                let last = lines(&rx).pop();
                assert_eq!(last.as_deref(), Some("P 20.0 30.0"));
            }
        }
    }

    /// …and a move written while that `S` was on its way stands.
    #[test]
    fn a_move_written_while_a_stop_is_sent_again_stands() {
        let lock = Lock::default();
        lock.with(|s| s.hold_s = true);
        let rotctld = lock.clone();
        let (addr, _rx, _end) = crowd(move |cmd| rotctld.answer(cmd));
        let (to, pressed) = (addr.clone(), asked_now());
        let until = Instant::now() + Duration::from_secs(60);
        let again = std::thread::spawn(move || stop_again(&to, pressed, until));
        lock.until(|s| s.waiting.contains(&"S".to_string()));
        let (new, newer) = on_its_way(&addr, &lock, 200.0);
        lock.run(&new);
        newer.join().expect("the new move").expect("RPRT 0");
        lock.with(|s| s.hold_s = false);
        again.join().expect("it ended");
        assert_eq!(lock.ran().last(), Some(&new), "{:?}", lock.ran());
    }

    /// …also when its line went again and nobody took that: no second `S` follows, for the move was
    /// taken once and nothing older is left to be stopped.
    #[test]
    fn a_move_that_stands_is_not_stopped_when_its_line_is_not_taken_again() {
        let lock = Lock::default();
        lock.with(|s| s.hold_s = true);
        let rotctld = lock.clone();
        let (addr, _rx, _end) = crowd(move |cmd| rotctld.answer(cmd));
        let (to, pressed) = (addr.clone(), asked_now());
        let until = Instant::now() + Duration::from_secs(60);
        let again = std::thread::spawn(move || stop_again(&to, pressed, until));
        lock.until(|s| s.waiting.contains(&"S".to_string()));
        let (new, newer) = on_its_way(&addr, &lock, 200.0);
        lock.run(&new);
        newer.join().expect("the new move").expect("RPRT 0");
        lock.with(|s| {
            s.refuses = Some("P 200.0 30.0");
            s.hold_s = false;
        });
        again.join().expect("it ended");
        assert_eq!(lock.ran(), [new.as_str(), "S"]);
    }

    /// "Try again" can help: a server that dropped the question twice is asked it again by the next
    /// press, not five minutes later.
    #[test]
    fn a_move_nothing_was_known_for_asks_again_at_the_next_press() {
        let silent = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
        let now = silent.clone();
        let (addr, rx, _end) = crowd(move |cmd| {
            match cmd {
                "\\dump_state" | "p" if now.load(std::sync::atomic::Ordering::SeqCst) => "HANGUP",
                // It still cannot say where it is; its axes are what the press needs to know.
                "p" => "RPRT -5\n",
                "\\dump_state" => ROTOR_EZ_STATE,
                _ => "RPRT 0\n",
            }
            .to_string()
        });
        // A tracker's step leaves the question alone, or every tick would wait for its answer.
        let step = asked_now().step_now();
        point_keeping_since(&addr, step, Some(200.0), None).expect_err("nothing to go by");
        let _ = lines(&rx);
        point_keeping_since(&addr, step, Some(200.0), None).expect_err("nothing to go by");
        assert!(!lines(&rx).iter().any(|l| l == "\\dump_state"));
        turn_by_hand(&addr, asked_now(), false, Some(200.0), None).expect_err("nothing to go by");
        silent.store(false, std::sync::atomic::Ordering::SeqCst);
        turn_by_hand(&addr, asked_now(), false, Some(200.0), None).expect("RPRT 0");
        assert_eq!(lines(&rx).last().map(String::as_str), Some("P 200.0 0"));
    }

    /// Hand moves of both kinds against a rotctld that drops a third of its connections and
    /// answers the rest late, each with a STOP at a random moment. No `P` is WRITTEN once STOP is
    /// counted, and whatever was already on its way has an `S` read after it.
    #[test]
    fn no_order_of_events_moves_the_mast_after_a_stop() {
        let mut seed = 0x9e37_79b9_7f4a_7c15u64 ^ u64::from(std::process::id());
        let mut rnd = move || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        let (mut runs, mut moved, mut refused) = (0, 0, 0);
        let until = Instant::now() + Duration::from_secs(4);
        while Instant::now() < until {
            let dice = Mutex::new(rnd() | 1);
            let (addr, rx, _end) = crowd(move |cmd| {
                let n = {
                    let mut d = dice.lock().expect("the dice");
                    *d ^= *d << 13;
                    *d ^= *d >> 7;
                    *d ^= *d << 17;
                    *d
                };
                std::thread::sleep(Duration::from_millis((n >> 8) % 6));
                if n % 3 == 0 {
                    return "HANGUP".to_string();
                }
                g5500(cmd)
            });
            let (keep, to, asked) = (rnd() % 2 == 0, addr.clone(), asked_now());
            let mover = std::thread::spawn(move || {
                if keep {
                    turn_by_hand(&to, asked, true, Some(200.0), None)
                } else {
                    point_azel_since(&to, asked, 200.0, 30.0)
                }
            });
            std::thread::sleep(Duration::from_micros(rnd() % 16_000));
            // Counted and noted in one step. A press that is only counted has not reached the rotator
            // yet, and a move written in that moment has the press's own `S` behind it.
            let pressed = {
                let mut order = order();
                let press = order.next();
                order.link(&addr).stopped = press;
                AskedAt { press, step: None }
            };
            let _ = stop_since(&addr, pressed);
            let _ = mover.join().expect("the mover");
            let link = order().link(&addr).clone();
            let (stopped, written) = (link.stopped, link.moved().unwrap_or(0));
            runs += 1;
            match written {
                at if at > 0 => {
                    assert!(at < stopped, "a move was written after the STOP");
                    moved += 1;
                }
                _ => refused += 1,
            }
            std::thread::sleep(Duration::from_millis(3));
            let l = lines(&rx);
            if written > 0 {
                let last = l.iter().rposition(|x| x.starts_with('P')).unwrap_or(0);
                assert!(
                    l[last..].iter().any(|x| x == "S"),
                    "no STOP behind it: {l:?}"
                );
            }
            done_with(&addr);
        }
        println!("runs {runs}: written before STOP {moved}, given up {refused}");
        assert!(moved > 0 && refused > 0, "{runs} runs: {moved} / {refused}");
    }

    #[test]
    fn a_reset_connection_is_asked_once_more_too() {
        let resets = Mutex::new(Vec::<String>::new());
        let (addr, rx) = script(6, move |cmd| {
            let mut seen = resets.lock().expect("the list");
            if !seen.iter().any(|c| c == cmd) {
                seen.push(cmd.to_string());
                return "RESET".to_string();
            }
            g5500(cmd)
        });
        point_azel(&addr, 10.0, 30.0).expect("the second connection's RPRT 0");
        stop(&addr).expect("a STOP too");
        read_position(&addr).expect("a position");
        assert_eq!(
            lines(&rx),
            ["P 10.0 30.0", "P 10.0 30.0", "S", "S", "p", "p"]
        );
        // The first is said at once, the other two wait for the next line of the minute.
        assert_eq!(watch::rescues(&addr), 2, "each one is counted for the log");
        // The stand-in really resets: twice in a row, that is the error.
        let (addr, _rx) = script(2, |_| "RESET".to_string());
        let e = stop(&addr).expect_err("dropped twice");
        done_with(&addr);
        assert_eq!(e.kind(), std::io::ErrorKind::ConnectionReset, "{e}");
    }

    #[test]
    fn the_second_connection_has_only_what_is_left_of_the_deadline() {
        let first = std::sync::atomic::AtomicBool::new(true);
        let (addr, _rx) = script(2, move |_| {
            if first.swap(false, std::sync::atomic::Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(2_000));
                return "HANGUP".to_string();
            }
            String::new()
        });
        let started = Instant::now();
        let e = stop(&addr).expect_err("no answer");
        done_with(&addr);
        assert_eq!(e.kind(), std::io::ErrorKind::TimedOut, "{e}");
        // 4 s in all, plus one read window; a deadline of its own would make it 6 s.
        let took = started.elapsed();
        assert!(took < Duration::from_millis(5_500), "{took:?}");
    }

    #[test]
    fn a_command_dropped_twice_reports_the_first_drop() {
        let first = std::sync::atomic::AtomicBool::new(true);
        let (addr, _rx) = script(2, move |_| {
            if first.swap(false, std::sync::atomic::Ordering::SeqCst) {
                "HANGUP".to_string()
            } else {
                "RESET".to_string()
            }
        });
        let e = stop(&addr).expect_err("dropped twice");
        done_with(&addr);
        assert_eq!(e.kind(), std::io::ErrorKind::UnexpectedEof, "{e}");
    }

    #[test]
    fn a_rotctld_that_hangs_up_on_every_command_counts_as_an_io_error() {
        // rotctld 4.7.1, the one Nexus ships, once its link to the controller is gone: it takes the
        // connection, reads the command and closes without a word. 4.6.5 answers `RPRT -6` there.
        for drop in ["HANGUP", "RESET"] {
            let (addr, _rx) = script(6, move |_| drop.to_string());
            for n in 1..=3 {
                read_position(&addr).expect_err("no position");
                assert_eq!(controller_streak(&addr), Some(n), "{drop}, read {n}");
            }
        }
    }

    #[test]
    fn a_drop_the_second_connection_rescues_is_a_healthy_link() {
        // Two reads dropped on both their connections, then one dropped once and answered.
        let taken = std::sync::atomic::AtomicUsize::new(0);
        let (addr, _rx) = script(6, move |cmd| {
            if taken.fetch_add(1, std::sync::atomic::Ordering::SeqCst) < 5 {
                "HANGUP".to_string()
            } else {
                g5500(cmd)
            }
        });
        for _ in 0..2 {
            read_position(&addr).expect_err("dropped twice");
        }
        assert_eq!(controller_streak(&addr), Some(2));
        read_position(&addr).expect("answered on the second connection");
        assert_eq!(controller_streak(&addr), Some(0));
    }

    #[test]
    fn what_rotctld_says_from_memory_counts_neither_way() {
        // With the link to the controller gone, rotctld still answers `\dump_state`, which every
        // turn asks first. Only an answer that came from the rotator ends the count.
        let works = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let now = works.clone();
        let (addr, _rx, _end) = crowd(move |cmd| {
            if cmd == "\\dump_state" || now.load(std::sync::atomic::Ordering::SeqCst) {
                g5500(cmd)
            } else {
                "HANGUP".to_string()
            }
        });
        let declares = || read_limits(&addr).expect("answered").expect("declared");
        declares();
        assert_eq!(controller_streak(&addr), None, "no evidence of a good link");
        type Real = fn(&str) -> std::io::Result<()>;
        let real: [Real; 3] = [
            |a| read_position(a).map(|_| ()),
            |a| point_azel(a, 200.0, 45.0),
            stop,
        ];
        for good in real {
            works.store(false, std::sync::atomic::Ordering::SeqCst);
            for n in 1..=3 {
                declares();
                point_keeping(&addr, Some(200.0), None).expect_err("the link is gone");
                assert_eq!(controller_streak(&addr), Some(n));
            }
            declares();
            assert_eq!(controller_streak(&addr), Some(3));
            works.store(true, std::sync::atomic::Ordering::SeqCst);
            good(&addr).expect("the link is back");
            assert_eq!(controller_streak(&addr), Some(0));
        }
    }

    #[test]
    fn a_rotctld_that_is_not_there_counts_neither_way() {
        let (_held, addr) = refused_addr();
        forget_controller(&addr);
        for _ in 0..3 {
            read_position(&addr).expect_err("nothing is listening");
        }
        assert_eq!(controller_streak(&addr), None);
        // One that goes away with the command, as a rotctld that is being restarted does: nobody is
        // there for the second connection.
        let l = new_port();
        let addr = l.local_addr().expect("its address").to_string();
        forget_controller(&addr);
        let served = std::thread::spawn(move || {
            let (s, _) = l.accept().expect("the command's connection");
            peek_line(&s);
            drop(l);
        });
        read_position(&addr).expect_err("gone");
        served.join().expect("the server");
        assert_eq!(controller_streak(&addr), None);
    }

    #[test]
    fn a_rotator_that_declared_keeps_it_when_rotctld_drops_the_question() {
        // It declared an elevation axis, then the question is dropped twice and the controller
        // does not answer: `P 200.0 0` would lay the antenna on the horizon.
        for drop in ["HANGUP", "RESET"] {
            let asked = std::sync::atomic::AtomicUsize::new(0);
            let (addr, rx) = script(5, move |cmd| match cmd {
                "\\dump_state" if asked.fetch_add(1, std::sync::atomic::Ordering::SeqCst) > 0 => {
                    drop.to_string()
                }
                "p" => "RPRT -5\n".to_string(),
                _ => g5500(cmd),
            });
            let declared = declared_limits(&addr).expect("declared");
            assert_eq!(declared, parse_limits(GS232B_STATE));
            point_keeping(&addr, Some(200.0), None).expect_err("the elevation is not known");
            assert_eq!(declared_limits(&addr).expect("kept"), declared);
            assert!(!lines(&rx).iter().any(|l| l.starts_with('P')), "{drop}");
        }
    }

    #[test]
    fn a_first_move_with_neither_axes_nor_position_known_sends_nothing_and_says_why() {
        // Both questions lost: every way `p` can go unanswered.
        for (dump, p) in [
            ("HANGUP", "HANGUP"),
            ("HANGUP", "RPRT -5\n"),
            ("RPRT -4\n", "RPRT -6\n"),
            // An answer that says neither "no position to give" nor where it is: an az/el LX200
            // whose controller is silent answers -8.
            ("HANGUP", "RPRT -8\n"),
            ("RPRT -4\n", "RPRT -1\n"),
            ("HANGUP", "what?\n"),
        ] {
            let (addr, rx, _end) = crowd(move |cmd| {
                match cmd {
                    "\\dump_state" => dump,
                    "p" => p,
                    _ => "RPRT 0\n",
                }
                .to_string()
            });
            let e = point_keeping(&addr, Some(200.0), None).expect_err("nothing to go by");
            assert!(e.to_string().contains("elevation axis"), "{e}");
            assert!(!lines(&rx).iter().any(|l| l.starts_with('P')), "{dump} {p}");
        }
    }

    #[test]
    fn an_azimuth_only_rotator_still_turns_when_nothing_declares_it() {
        // What it needs is `P <az> 0`: a `P` cannot leave the elevation out. It gets that line as
        // soon as anything is ANSWERED: its axes, a bearing alone, or that it has no position.
        for (dump, p) in [
            (ROTOR_EZ_STATE, "HANGUP"),
            (RT21_STATE, "RPRT -5\n"),
            ("HANGUP", "200.000000\n0.000000\n"),
            ("HANGUP", "RPRT -11\n"),
            ("RPRT -4\n", "RPRT -4\n"),
        ] {
            let (addr, rx, _end) = crowd(move |cmd| {
                match cmd {
                    "\\dump_state" => dump,
                    "p" => p,
                    _ => "RPRT 0\n",
                }
                .to_string()
            });
            point_keeping(&addr, Some(200.0), None).expect("RPRT 0");
            let l = lines(&rx);
            let last = l.last().expect("a move");
            assert!(
                ["P 200.0 0", "P 200.0 0.0"].contains(&last.as_str()),
                "{l:?}"
            );
        }
    }
}
