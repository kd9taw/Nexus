//! Nexus's spots on the Flex radio's own panadapter (SmartSDR, a Maestro, the radio's own screen),
//! through Nexus's own Flex client: the radio's spots switch (`RadioProfile::flex_spots`, off as it
//! comes). The TCI client's spots (`crate::tci::spots`) are the template, and this follows them
//! wherever the radio lets it.
//!
//! ## What the operator sees
//! With the switch on, the stations the Needed board lists with a frequency appear on the radio's
//! panadapter, each in the colour of its need, the best first and at most [`TCI_SPOTS_MAX`] at
//! once: the same list, from the same feed, as a TCI radio's. A spot goes once its station has not
//! been heard for [`MAX_AGE_SECS`], and every spot goes when the switch goes off, when the radio
//! stops being the one in use (the [`LEASE`] lapses) and when the client closes.
//!
//! **A click on one does nothing.** Every spot goes up with `trigger_action=None`; the radio's
//! default, `Tune`, would move a slice, maybe the one that transmits. Nothing here tunes, keys,
//! or changes a mode: the only commands it sends are `spot add` and `spot remove`.
//!
//! ## The pieces, and the thread each runs on
//! - **The radio loop** calls [`tick`] every tick with the active radio's Flex client, if it has
//!   one: it offers the engine's spots ([`FlexDaemon::offer_spots`], a store under a lock). It
//!   never waits on the session.
//! - **The spots' own thread** ("flex-spots", started the first time the switch is on) puts the
//!   offer on the panadapter through the session, one command at a time, each waiting for its
//!   reply ([`REPLY_WAIT`] at most), and takes it off again. A command the session would not send,
//!   or that went unanswered, ends the pass, and the next is tried a [`LOOK`] later; one the radio
//!   refused ends it for [`REFUSED_WAIT`] (firmware older than SmartSDR v2.3 has no spots), so a
//!   radio that never takes a spot is asked once a minute, never once a tick. None of it is ever
//!   a reason to end the session: the CAT the session carries goes on as before.
//!
//! ## On the wire (FlexRadio's SmartSDR API documentation, `TCPIP-spot`)
//! `spot add rx_freq=<MHz> callsign=<call> mode=<mode> color=#AARRGGBB source=Nexus
//! lifetime_seconds=<s> comment=<text> trigger_action=None`, answered with the spot's index, and
//! `spot remove <index>`. There is no `spot clear`, so Nexus removes each of its own by the index
//! the radio gave it, and only its own; another program's spots are never touched. Every spot
//! carries a lifetime ([`LIFETIME_SECS`]), so one Nexus could not take down (it crashed, the
//! network went) leaves by itself, and one still wanted is put up again before its lifetime is
//! over ([`REFRESH`]). A spot that changes is removed and put up again. Everything goes out
//! through the encoder's types (`tempo_net::flex::encode::Spot`): a call that is not a callsign is
//! not sent at all, and the comment keeps printable characters only, no `|`, `=` or `"`.
//!
//! Nexus's own design, not a port.

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError, Weak};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tempo_app::engine::tci_spots::{PanadapterSpot, PanadapterSpots};
use tempo_app::engine::{engine_lock, Engine};
use tempo_app::settings::TCI_SPOTS_MAX;
use tempo_net::flex::encode::{render, Command, Mode, Spot, SpotCall, SpotText, SPOT_CALL_MAX};
use tempo_net::flex::session::{ConnError, Connection};
use tempo_net::flex::wire::Reply;

pub use crate::tci::spots::{LEASE, MAX_AGE_SECS};

use super::FlexDaemon;

/// How long the radio keeps one of ours before it removes it by itself: the window a spot is read
/// in ([`MAX_AGE_SECS`]).
pub const LIFETIME_SECS: u32 = 900;

/// How long one of ours stays up before it is put up again, so the radio's lifetime never takes a
/// spot Nexus still wants.
pub const REFRESH: Duration = Duration::from_secs(750);

/// How often the spots' thread looks again with nothing to wake it: for the ages and the lease.
const LOOK: Duration = Duration::from_secs(1);

/// How long one spot command waits for the radio's reply.
pub const REPLY_WAIT: Duration = Duration::from_secs(2);

/// How long the spots' thread waits after the radio refused a spot.
pub const REFUSED_WAIT: Duration = Duration::from_secs(60);

/// The longest mode label sent with a spot.
const MODE_MAX: usize = 8;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Seconds since the Unix epoch, as a spot's `heard_unix` counts them.
fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
}

/// One spot as it goes on the wire: each part a value only the encoder renders.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Up {
    call: SpotCall,
    hz: i64,
    mode: Option<Mode>,
    argb: u32,
    text: SpotText,
}

impl Up {
    /// The spot the station chose, as it may go out; `None` for one that cannot be a spot here (a
    /// call that is not a callsign, a frequency no radio has).
    fn of(spot: &PanadapterSpot) -> Option<Up> {
        let call = spot.call.trim().to_ascii_uppercase();
        if call.len() > SPOT_CALL_MAX || !tempo_core::message::looks_like_call(&call) {
            return None;
        }
        let mode: String = spot
            .mode
            .chars()
            .filter(char::is_ascii_alphanumeric)
            .take(MODE_MAX)
            .collect::<String>()
            .to_ascii_uppercase();
        let up = Up {
            call: SpotCall::new(&call)?,
            hz: spot.hz,
            mode: Mode::new(&mode),
            argb: spot.argb,
            text: SpotText::new(&spot.text),
        };
        render(&up.command()).is_ok().then_some(up)
    }

    fn command(&self) -> Command {
        Command::SpotAdd(Spot {
            freq_hz: self.hz as f64,
            callsign: self.call.clone(),
            mode: self.mode.clone(),
            argb: self.argb,
            comment: self.text.clone(),
            lifetime_seconds: LIFETIME_SECS,
        })
    }
}

/// The spots that should be up now: those that can be sent and were heard within [`MAX_AGE_SECS`],
/// one per call (the first, the best), at most [`TCI_SPOTS_MAX`].
fn wanted(spots: &[PanadapterSpot], now_unix: i64) -> Vec<Up> {
    let mut up: Vec<Up> = Vec::new();
    for spot in spots {
        if up.len() >= TCI_SPOTS_MAX {
            break;
        }
        if now_unix.saturating_sub(spot.heard_unix) > MAX_AGE_SECS {
            continue;
        }
        let Some(u) = Up::of(spot) else {
            continue;
        };
        if !up.iter().any(|o| o.call == u.call) {
            up.push(u);
        }
    }
    up
}

/// One of ours on the panadapter: as it went out, the index the radio gave it (`None` when its
/// reply named none Nexus could read: that one leaves by its lifetime), and when.
#[derive(Debug, Clone)]
struct Shown {
    up: Up,
    index: Option<u32>,
    since: Instant,
}

/// What the spots' thread sends next, in order.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Op {
    /// `spot remove <index>` for one of ours, by its call; nothing goes out for one with no index.
    Remove(String, Option<u32>),
    /// `spot add …`.
    Add(Up),
}

/// What the spots know: the radio loop's offer and ours on the panadapter.
#[derive(Default)]
struct State {
    /// The radio loop's last offer (`None`: the switch is off), and when it last renewed it.
    offer: Option<PanadapterSpots>,
    renewed: Option<Instant>,
    /// Ours on the panadapter, by call.
    shown: BTreeMap<String, Shown>,
    /// The client is closing: the thread sends nothing more.
    stopping: bool,
}

impl State {
    /// The offer stands: made, and renewed within the [`LEASE`].
    fn live(&self, now: Instant) -> bool {
        self.offer.is_some()
            && self
                .renewed
                .is_some_and(|at| now.saturating_duration_since(at) < LEASE)
    }

    fn take_down(&self) -> Vec<Op> {
        self.shown
            .iter()
            .map(|(call, shown)| Op::Remove(call.clone(), shown.index))
            .collect()
    }
}

/// What to send to make the panadapter what the offer says, at `now` (`now_unix` on the wall
/// clock), in order: a lapsed or withdrawn offer takes all of ours down; otherwise what went,
/// changed or is due its [`REFRESH`] is removed first, so the panadapter never holds more than
/// [`TCI_SPOTS_MAX`] of ours, then what is not up is put up.
fn plan(s: &State, now: Instant, now_unix: i64) -> Vec<Op> {
    let Some(offer) = s.offer.as_ref().filter(|_| s.live(now)) else {
        return s.take_down();
    };
    let want = wanted(&offer.spots, now_unix);
    let stands = |shown: &Shown| {
        now.saturating_duration_since(shown.since) < REFRESH && want.contains(&shown.up)
    };
    let mut ops: Vec<Op> = s
        .shown
        .iter()
        .filter(|(_, shown)| !stands(shown))
        .map(|(call, shown)| Op::Remove(call.clone(), shown.index))
        .collect();
    ops.extend(
        want.iter()
            .filter(|u| !s.shown.get(u.call.as_str()).is_some_and(stands))
            .cloned()
            .map(Op::Add),
    );
    ops
}

/// What came of one op on the wire.
#[derive(Debug, PartialEq)]
enum Sent {
    /// Done: ours on the panadapter is as the op left it.
    Done,
    /// The radio refused it: the pass ends for [`REFUSED_WAIT`]. Its code, for the log.
    Refused(u32),
    /// Not sent, or not answered: the pass ends for a [`LOOK`].
    Failed(ConnError),
}

/// The spots of one Flex client: shared by the radio loop and the spots' thread.
#[derive(Default)]
pub(crate) struct Shared {
    state: Mutex<State>,
    wake: Condvar,
    thread: Mutex<Option<JoinHandle<()>>>,
}

impl Shared {
    /// The radio loop's offer, renewed. Wakes the thread when the offer changed, or stood again
    /// after a lapse.
    fn offer(&self, offer: Option<PanadapterSpots>) {
        let now = Instant::now();
        let mut s = lock(&self.state);
        let was_live = s.live(now);
        let changed = match (&s.offer, &offer) {
            (None, None) => false,
            (Some(a), Some(b)) => a.generation != b.generation,
            _ => true,
        };
        s.offer = offer;
        s.renewed = Some(now);
        if changed || was_live != s.live(now) {
            self.wake.notify_all();
        }
    }

    /// Send `op` through `conn` and record what it left on the panadapter.
    fn send(&self, conn: &Connection, op: &Op, wait: Duration) -> Sent {
        match op {
            Op::Remove(call, None) => {
                lock(&self.state).shown.remove(call);
                Sent::Done
            }
            Op::Remove(call, Some(index)) => {
                match conn.request(Command::SpotRemove { index: *index }, wait) {
                    // Removed, or the radio no longer has it (its lifetime ran out, it restarted):
                    // either way it is not ours on the panadapter any more.
                    Ok(_) => {
                        lock(&self.state).shown.remove(call);
                        Sent::Done
                    }
                    Err(e) => Sent::Failed(e),
                }
            }
            Op::Add(up) => match conn.request(up.command(), wait) {
                Ok(reply) if reply.is_success() => {
                    let shown = Shown {
                        up: up.clone(),
                        index: index_of(&reply),
                        since: Instant::now(),
                    };
                    lock(&self.state)
                        .shown
                        .insert(up.call.as_str().to_string(), shown);
                    Sent::Done
                }
                Ok(reply) => Sent::Refused(reply.code),
                Err(e) => Sent::Failed(e),
            },
        }
    }

    /// Stop the thread, then take ours off the panadapter while the session is still up: the
    /// client's close, after its transmitter's stops. The first command that fails ends it; the
    /// rest leave by their lifetime.
    pub(crate) fn close(&self, conn: &Connection) {
        lock(&self.state).stopping = true;
        self.wake.notify_all();
        let thread = lock(&self.thread).take();
        if let Some(thread) = thread {
            let _ = thread.join();
        }
        let ops = lock(&self.state).take_down();
        for op in ops {
            if self.send(conn, &op, REPLY_WAIT) != Sent::Done {
                return;
            }
        }
    }
}

/// The spot's index in the radio's reply to `spot add` (`R<seq>|0|<index>`).
fn index_of(reply: &Reply) -> Option<u32> {
    reply.message.split('|').next()?.trim().parse().ok()
}

/// The spots' thread: plans, sends, and records what went out, until the client closes or its
/// session goes.
fn put_up(shared: &Shared, conn: &Weak<Connection>, radio: SocketAddr) {
    let mut not_before: Option<Instant> = None;
    let mut refusal_logged = false;
    loop {
        let ops = {
            let mut s = lock(&shared.state);
            loop {
                if s.stopping {
                    return;
                }
                let now = Instant::now();
                if not_before.is_none_or(|t| now >= t) {
                    let ops = plan(&s, now, unix_now());
                    if !ops.is_empty() {
                        break ops;
                    }
                }
                s = shared
                    .wake
                    .wait_timeout(s, LOOK)
                    .unwrap_or_else(PoisonError::into_inner)
                    .0;
            }
        };
        let Some(conn) = conn.upgrade() else {
            return;
        };
        not_before = None;
        for op in ops {
            if lock(&shared.state).stopping {
                return;
            }
            match shared.send(&conn, &op, REPLY_WAIT) {
                Sent::Done => {}
                Sent::Refused(code) => {
                    if !std::mem::replace(&mut refusal_logged, true) {
                        tempo_core::applog::info(
                            "cat",
                            &format!(
                                "Flex ({radio}): the radio refused a spot for its panadapter \
                                 (0x{code:08X}); trying again in a minute"
                            ),
                        );
                    }
                    not_before = Some(Instant::now() + REFUSED_WAIT);
                    break;
                }
                Sent::Failed(e) => {
                    tempo_core::applog::info(
                        "cat",
                        &format!("Flex ({radio}): spots not sent to the panadapter ({e:?})"),
                    );
                    not_before = Some(Instant::now() + LOOK);
                    break;
                }
            }
        }
    }
}

impl FlexDaemon {
    /// The radio loop's offer of Nexus's spots for this radio's panadapter (`None`: the switch is
    /// off), renewed every tick ([`tick`]). The spots' thread starts the first time one is made.
    pub fn offer_spots(&self, offer: Option<PanadapterSpots>) {
        let spots = &self.spots;
        let start = offer.is_some() && lock(&spots.thread).is_none();
        spots.offer(offer);
        if start {
            let shared = spots.clone();
            let conn = Arc::downgrade(self.conn.as_ref().expect("held until drop"));
            let radio = self.radio;
            let spawned = std::thread::Builder::new()
                .name("flex-spots".into())
                .spawn(move || put_up(&shared, &conn, radio));
            match spawned {
                Ok(thread) => *lock(&spots.thread) = Some(thread),
                Err(e) => tempo_core::applog::warn(
                    "cat",
                    &format!("Flex ({}): spots not started ({e})", self.radio),
                ),
            }
        }
    }
}

/// One radio-loop tick for the spots of the radio in use: offer the engine's spots to its Flex
/// client. `daemon` is that client, or `None` (another connection, or a radio switch the loop has
/// not handed over).
pub fn tick(daemon: Option<&FlexDaemon>, engine: &Arc<Mutex<Engine>>) {
    let Some(daemon) = daemon else {
        return;
    };
    let offer = {
        let eng = engine_lock(engine);
        eng.flex_spots_on().then(|| eng.tci_spots())
    };
    daemon.offer_spots(offer);
}

#[cfg(test)]
mod tests;
