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
//! default, `Tune`, would move a slice, maybe the one that transmits. Should the radio's status
//! report one of ours with any other trigger action (the firmware did not take the value), that
//! spot and every other of ours come off at once and none goes up again on this session, logged
//! once. Nothing here tunes, keys, or changes a mode: the only commands it sends are
//! `sub spot all`, `spot add` and `spot remove`.
//!
//! **Another program's spots are never touched.** FlexRadio's `TCPIP-spot`: "Adding a new spot with
//! the same RX Frequency and Callsign will simply update the existing Spot's fields with the
//! information provided." So Nexus first subscribes to every program's spots (`sub spot all`,
//! which changes nothing on the radio) and keeps the radio's view of each, with its `source`
//! ([`tempo_net::flex::model::StatusModel::spots`]). A station another program already shows on
//! the same frequency (to the hertz) with the same call is not put up at all: that program shows
//! it. And an index is removed only while the radio's status reports it as `source=Nexus`; one
//! of ours the radio no longer reports so (its lifetime ran out, the radio restarted, the index is
//! another program's now) is only forgotten. One whose status has not arrived yet is held for
//! [`CONFIRM`] before it is forgotten, since the API does not order a reply against its status.
//!
//! **All of that rests on the radio reporting its spots, each with its `source`**, so Nexus puts
//! up one spot and waits for the radio to report it before it puts up another. That first add is
//! the session's, whatever becomes of the spot: changed, withdrawn or forgotten before the radio
//! reports it, it still lets no second one up. Should the radio not report that first spot within
//! [`CONFIRM`], or report it without a `source`, Nexus cannot tell its spots from another
//! program's there: it sends no more on this session, neither an add nor a remove, and says so
//! once in the log. The one spot it put up leaves by its lifetime.
//!
//! **What that one spot can still cost, on a radio with no spot status.** With nothing reported,
//! Nexus cannot see another program's spot either, so the first add can merge into another
//! program's spot on the same call and the same frequency (to the hertz). It then rewrites that
//! spot's colour, comment and `source` (to `Nexus`) and its trigger action (to `None`, so a click
//! on it no longer tunes for that program), and sets its lifetime to [`LIFETIME_SECS`], which the
//! radio counts from when the spot originated, so a spot already older than that may vanish at
//! once. This happens once per session, and again on every reconnect: each Flex client has its
//! own spots state.
//!
//! Known limits, both narrow. A station another program puts up in the last moment before
//! Nexus's add, on the same call and frequency, is merged into by that add and becomes `Nexus`
//! by the radio's status, so Nexus may later remove it. And `source=Nexus` is not unique to one
//! Nexus: two on one radio each take the other's spots for their own, which protects neither
//! from the other's add (the same merge), though neither removes an index it did not put up.
//!
//! ## The pieces, and the thread each runs on
//! - **The radio loop** calls [`tick`] every tick with the active radio's Flex client, if it has
//!   one: it offers the engine's spots ([`FlexDaemon::offer_spots`], a store under a lock). It
//!   never waits on the session.
//! - **The spots' own thread** ("flex-spots", started the first time the switch is on) subscribes,
//!   waits a [`SETTLE`] for the radio's report of the spots already up, then puts the offer on the
//!   panadapter through the session, one command at a time, each waiting for its reply
//!   ([`REPLY_WAIT`] at most), and takes it off again. A command the session would not send, or
//!   that went unanswered, ends the pass, and the next is tried a [`LOOK`] later; a run of them is
//!   logged once. A spot the radio refused is not asked again for [`REFUSED_WAIT`] and holds back
//!   nothing else: the rest of the pass goes on, and removals never wait. A refused subscription
//!   (firmware older than SmartSDR v2.3 has no spots) is asked again after [`REFUSED_WAIT`], and
//!   nothing goes up without it. None of it is ever a reason to end the session: the CAT the
//!   session carries goes on as before.
//!
//! ## On the wire (FlexRadio's SmartSDR API documentation, `TCPIP-spot`)
//! `spot add rx_freq=<MHz> callsign=<call> mode=<mode> color=#AARRGGBB source=Nexus
//! lifetime_seconds=<s> comment=<text> trigger_action=None`, answered with the spot's index, and
//! `spot remove <index>`. There is no `spot clear`, so Nexus removes each of its own by the index
//! the radio gave it. `TCPIP-sub` does not list `sub spot`; the form, and the status it brings
//! (`spot <index> <key=value …>`, `spot <index> removed`), are those another GPL client of the
//! same API reads ([`tempo_net::flex::status::SpotDelta`]). Every spot carries a lifetime
//! ([`LIFETIME_SECS`]), so one Nexus could not take down (it crashed, the network went) leaves by
//! itself, and one still wanted is put up again before its lifetime is over ([`REFRESH`]). A spot
//! that changes is removed and put up again. Everything goes out through the encoder's types
//! (`tempo_net::flex::encode::Spot`): a call that is not a callsign is not sent at all, and the
//! comment keeps printable characters only, no `|`, `=` or `"`.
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
use tempo_net::flex::encode::{
    render, Command, Mode, Spot, SpotCall, SpotText, Topic, SPOT_CALL_MAX, SPOT_SOURCE,
};
use tempo_net::flex::session::{ConnError, Connection};
use tempo_net::flex::status::SpotDelta;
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

/// How long a spot the radio refused waits before it is put up again; the spots' status too.
pub const REFUSED_WAIT: Duration = Duration::from_secs(60);

/// How long one of ours may go unreported by the radio's status before Nexus forgets it rather
/// than remove it: long enough for its status to follow the reply, which the API does not order.
const CONFIRM: Duration = Duration::from_secs(5);

/// How long after the subscription before the first spot goes up, so the radio's report of the
/// spots already up (which the API does not order against the reply) has arrived.
const SETTLE: Duration = Duration::from_secs(1);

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

/// The radio's spots as its status reports them (`sub spot all`), every program's, by index.
type Radio = BTreeMap<u32, SpotDelta>;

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
    /// `sub spot all`: the radio's spots, every program's, before Nexus puts up one of its own.
    Subscribe,
    /// `spot remove <index>` for one of ours, by its call: only while the radio reports that index
    /// as Nexus's.
    Remove(String, u32),
    /// Nothing on the wire: one of ours the radio no longer reports as Nexus's (gone by its
    /// lifetime, or its index another program's now), or with no index, is only forgotten.
    Forget(String),
    /// `spot add …`.
    Add(Up),
}

/// Whose one of ours is now, by the radio's status.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Whose {
    /// The radio reports its index as Nexus's: it may be removed.
    Ours,
    /// Not reported yet, and put up less than [`CONFIRM`] ago: its status may still be on the way.
    Unconfirmed,
    /// Not Nexus's: never removed by its index.
    Lost,
}

fn whose(shown: &Shown, radio: &Radio, now: Instant) -> Whose {
    let Some(index) = shown.index else {
        return Whose::Lost;
    };
    match radio.get(&index) {
        Some(spot) if spot.source.as_deref() == Some(SPOT_SOURCE) => Whose::Ours,
        Some(_) => Whose::Lost,
        None if now.saturating_duration_since(shown.since) < CONFIRM => Whose::Unconfirmed,
        None => Whose::Lost,
    }
}

/// The op that takes `shown` (by `call`) off: `None` while it is [`Whose::Unconfirmed`].
fn off(call: &str, shown: &Shown, radio: &Radio, now: Instant) -> Option<Op> {
    match (whose(shown, radio, now), shown.index) {
        (Whose::Ours, Some(index)) => Some(Op::Remove(call.to_string(), index)),
        (Whose::Unconfirmed, _) => None,
        _ => Some(Op::Forget(call.to_string())),
    }
}

/// Whether another program already shows `up`'s station: a spot not Nexus's (or of no reported
/// source) with its call on its frequency, to the hertz. `TCPIP-spot`: "Adding a new spot with the
/// same RX Frequency and Callsign will simply update the existing Spot's fields", so a `spot add`
/// would take that spot over.
fn shown_by_another(up: &Up, radio: &Radio) -> bool {
    radio.values().any(|spot| {
        spot.source.as_deref() != Some(SPOT_SOURCE)
            && spot
                .callsign
                .as_deref()
                .is_some_and(|c| c.trim().eq_ignore_ascii_case(up.call.as_str()))
            && spot
                .rx_freq_mhz
                .is_some_and(|mhz| (mhz * 1e6).round() as i64 == up.hz)
    })
}

/// The trigger action the radio reports for one of ours when it is not `None`: the radio did not
/// take Nexus's value, so a click on that spot would tune a slice.
fn trigger_on(s: &State, radio: &Radio, now: Instant) -> Option<String> {
    s.shown.values().find_map(|shown| {
        let spot = radio.get(&shown.index?)?;
        let action = spot.trigger_action.as_deref()?;
        (whose(shown, radio, now) == Whose::Ours && !action.trim().eq_ignore_ascii_case("None"))
            .then(|| action.to_string())
    })
}

/// Whether the radio reports its spots, by what its status says of the session's first spot
/// ([`State::probe`]), whatever became of it since: `Some(true)` once its index is reported with a
/// source, `Some(false)` once it has gone a [`CONFIRM`] without that (unreported, reported without
/// a source, or with no index to report), `None` while not known.
fn reports_spots(s: &State, radio: &Radio, now: Instant) -> Option<bool> {
    let (index, since) = s.probe?;
    if index
        .and_then(|index| radio.get(&index))
        .is_some_and(|spot| spot.source.is_some())
    {
        return Some(true);
    }
    (now.saturating_duration_since(since) >= CONFIRM).then_some(false)
}

/// What the spots know: the radio loop's offer and ours on the panadapter.
#[derive(Default)]
struct State {
    /// The radio loop's last offer (`None`: the switch is off), and when it last renewed it.
    offer: Option<PanadapterSpots>,
    renewed: Option<Instant>,
    /// Ours on the panadapter, by call.
    shown: BTreeMap<String, Shown>,
    /// When the radio took `sub spot all`: nothing is put up before, nor for a [`SETTLE`] after.
    subscribed: Option<Instant>,
    /// The subscription is not asked for again before this (the radio refused it).
    subscribe_after: Option<Instant>,
    /// Calls the radio refused, not put up again before the time each names.
    refused: BTreeMap<String, Instant>,
    /// The radio reported one of ours with its trigger action on: every one of ours comes down and
    /// none goes up again on this session.
    stopped: bool,
    /// The radio's status reported one of ours with its source: the radio reports its spots, so
    /// Nexus can tell its own from another program's. Until then one spot goes up on the session.
    reported: bool,
    /// The session's first spot the radio took, while not yet [`State::reported`]: the index its
    /// reply named (if any) and when. Kept whatever becomes of that spot (changed, withdrawn,
    /// forgotten), so nothing but the radio's report lets a second one up, and the radio's spots
    /// status is judged by it.
    probe: Option<(Option<u32>, Instant)>,
    /// It did not: one of ours went a [`CONFIRM`] unreported, or reported without a source. None
    /// goes up again on this session, and none comes down (none can be confirmed as Nexus's).
    no_status: bool,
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

    fn take_down(&self, radio: &Radio, now: Instant) -> Vec<Op> {
        self.shown
            .iter()
            .filter_map(|(call, shown)| off(call, shown, radio, now))
            .collect()
    }
}

/// What to send to make the panadapter what the offer says, at `now` (`now_unix` on the wall
/// clock), the radio's spots being `radio`, in order: a lapsed or withdrawn offer takes all of
/// ours down; otherwise what went, changed or is due its [`REFRESH`] is removed first, so the
/// panadapter never holds more than [`TCI_SPOTS_MAX`] of ours, then what is not up is put up:
/// after the subscription, and never a station another program shows already, or one the radio
/// refused within [`REFUSED_WAIT`]; and, until the radio has reported one of ours, only one on the
/// session.
fn plan(s: &State, radio: &Radio, now: Instant, now_unix: i64) -> Vec<Op> {
    let Some(offer) = s
        .offer
        .as_ref()
        .filter(|_| s.live(now) && !s.stopped && !s.no_status)
    else {
        return s.take_down(radio, now);
    };
    if s.subscribed.is_none() {
        let asked = s.subscribe_after.is_some_and(|t| now < t);
        return if asked {
            Vec::new()
        } else {
            vec![Op::Subscribe]
        };
    }
    let want = wanted(&offer.spots, now_unix);
    let stands = |shown: &Shown| {
        now.saturating_duration_since(shown.since) < REFRESH && want.contains(&shown.up)
    };
    let mut ops = Vec::new();
    // A call still up, unconfirmed, is not put up a second time.
    let mut held: Vec<&str> = Vec::new();
    for (call, shown) in s.shown.iter().filter(|(_, shown)| !stands(shown)) {
        match off(call, shown, radio, now) {
            Some(op) => ops.push(op),
            None => held.push(call),
        }
    }
    let settled = s
        .subscribed
        .is_some_and(|at| now.saturating_duration_since(at) >= SETTLE);
    if settled {
        let adds = want
            .iter()
            .filter(|u| !s.shown.get(u.call.as_str()).is_some_and(stands))
            .filter(|u| !held.contains(&u.call.as_str()))
            .filter(|u| s.refused.get(u.call.as_str()).is_none_or(|t| now >= *t))
            .filter(|u| !shown_by_another(u, radio))
            .cloned()
            .map(Op::Add);
        let room = match (s.reported, s.probe) {
            (true, _) => usize::MAX,
            (false, None) => 1,
            (false, Some(_)) => 0,
        };
        ops.extend(adds.take(room));
    }
    ops
}

/// What came of one op on the wire.
#[derive(Debug, PartialEq)]
enum Sent {
    /// Done: ours on the panadapter is as the op left it.
    Done,
    /// The radio refused it. Its code, for the log.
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
    /// Every line [`Shared::note`] wrote, for the tests.
    #[cfg(test)]
    logged: Mutex<Vec<String>>,
}

impl Shared {
    /// One line for the "cat" log.
    fn note(&self, line: String) {
        tempo_core::applog::info("cat", &line);
        #[cfg(test)]
        lock(&self.logged).push(line);
    }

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
            Op::Subscribe => match conn.request(Command::Subscribe(Topic::Spot), wait) {
                Ok(reply) if reply.is_success() => {
                    lock(&self.state).subscribed = Some(Instant::now());
                    Sent::Done
                }
                Ok(reply) => {
                    lock(&self.state).subscribe_after = Some(Instant::now() + REFUSED_WAIT);
                    Sent::Refused(reply.code)
                }
                Err(e) => Sent::Failed(e),
            },
            Op::Forget(call) => {
                lock(&self.state).shown.remove(call);
                Sent::Done
            }
            Op::Remove(call, index) => {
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
                    let index = index_of(&reply);
                    // The radio named an index its status already gives another program: the
                    // add merged into that program's spot. It is never Nexus's to remove. (One
                    // reported with no source is recorded: it is never removed either, and the
                    // radio's spots status is judged by it.)
                    let theirs = index.is_some_and(|i| {
                        conn.read(|snap| {
                            snap.model.spots.get(&i).is_some_and(|s| {
                                s.source.as_deref().is_some_and(|src| src != SPOT_SOURCE)
                            })
                        })
                    });
                    let now = Instant::now();
                    let mut s = lock(&self.state);
                    if !s.reported && s.probe.is_none() {
                        s.probe = Some((index, now));
                    }
                    if !theirs {
                        let shown = Shown {
                            up: up.clone(),
                            index,
                            since: now,
                        };
                        s.shown.insert(up.call.as_str().to_string(), shown);
                    }
                    Sent::Done
                }
                Ok(reply) => {
                    lock(&self.state)
                        .refused
                        .insert(up.call.as_str().to_string(), Instant::now() + REFUSED_WAIT);
                    Sent::Refused(reply.code)
                }
                Err(e) => Sent::Failed(e),
            },
        }
    }

    /// Stop the thread, then take ours off the panadapter while the session is still up: the
    /// client's close, after its transmitter's stops. Only what the radio reports as Nexus's is
    /// removed. The first command that fails ends it; the rest leave by their lifetime.
    pub(crate) fn close(&self, conn: &Connection) {
        lock(&self.state).stopping = true;
        self.wake.notify_all();
        let thread = lock(&self.thread).take();
        if let Some(thread) = thread {
            let _ = thread.join();
        }
        let radio = conn.read(|snap| snap.model.spots.clone());
        let ops = lock(&self.state).take_down(&radio, Instant::now());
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
fn put_up(shared: &Shared, conn: &Weak<Connection>, radio_addr: SocketAddr) {
    // After a failure, the next pass waits a LOOK.
    let mut paused_until: Option<Instant> = None;
    // A run of failures, and one of refusals, is logged once: at its first.
    let mut failing = false;
    let mut refusing = false;
    loop {
        let Some(conn) = conn.upgrade() else {
            return;
        };
        let radio = conn.read(|snap| snap.model.spots.clone());
        let ops = {
            let mut s = lock(&shared.state);
            if s.stopping {
                return;
            }
            let now = Instant::now();
            if !s.reported && !s.no_status {
                match reports_spots(&s, &radio, now) {
                    Some(true) => s.reported = true,
                    Some(false) => {
                        s.no_status = true;
                        shared.note(format!(
                            "Flex ({radio_addr}): the radio does not report its spots' status \
                             with their source, so Nexus cannot tell its spots from another \
                             program's; it put up one spot, which leaves by its lifetime, and \
                             sends no more until the radio reconnects"
                        ));
                    }
                    None => {}
                }
            }
            if !s.stopped {
                if let Some(action) = trigger_on(&s, &radio, now) {
                    s.stopped = true;
                    shared.note(format!(
                        "Flex ({radio_addr}): the radio shows a spot of Nexus's with \
                         trigger_action={action}, not None, so a click on it would tune a slice; \
                         Nexus's spots come off and none are sent again until the radio \
                         reconnects"
                    ));
                }
            }
            let ops = if paused_until.is_some_and(|t| now < t) {
                Vec::new()
            } else {
                plan(&s, &radio, now, unix_now())
            };
            if ops.is_empty() {
                drop(conn);
                let _ = shared
                    .wake
                    .wait_timeout(s, LOOK)
                    .unwrap_or_else(PoisonError::into_inner);
                continue;
            }
            ops
        };
        paused_until = None;
        for op in ops {
            if lock(&shared.state).stopping {
                return;
            }
            match shared.send(&conn, &op, REPLY_WAIT) {
                Sent::Done => {
                    failing = false;
                    if matches!(op, Op::Add(_) | Op::Subscribe) {
                        refusing = false;
                    }
                }
                Sent::Refused(code) => {
                    failing = false;
                    if !std::mem::replace(&mut refusing, true) {
                        let what = if op == Op::Subscribe {
                            "the spots' status (firmware before SmartSDR v2.3 has no spots)"
                        } else {
                            "a spot for its panadapter"
                        };
                        shared.note(format!(
                            "Flex ({radio_addr}): the radio refused {what} (0x{code:08X}); \
                             trying again in a minute"
                        ));
                    }
                }
                Sent::Failed(e) => {
                    if !std::mem::replace(&mut failing, true) {
                        shared.note(format!(
                            "Flex ({radio_addr}): spots not sent to the panadapter ({e:?})"
                        ));
                    }
                    paused_until = Some(Instant::now() + LOOK);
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
