//! The Client's lane: one per data folder, it sends this computer's outbox to Home in order and
//! takes Home's feed into the copy, for as long as the computer logs to that Home.
//!
//! # One lane per data folder ([`LaneLock`])
//!
//! Every window on a computer shares one store, and every window's change reaches the one outbox
//! in its own transaction. Only ONE process sends it: the lane holds an OS lock on [`LOCK_NAME`] in
//! the data folder, which the OS lets go if the process dies (the rule `crate::upload_start` keeps
//! for its file). Another window finds the lock held and runs no lane; it takes the feed's rows in
//! through the store's cross-window path, as it takes any other window's change.
//!
//! # One session ([`session`])
//!
//! 1. **Open**: the log version, this store's outbox identity, the epoch its copy is of and its feed
//!    cursor, all read off the store.
//! 2. **Welcome**: Home's epoch, the outbox's high-water, its feed head, its row count and the moment
//!    its log is of. Every entry at or under the high-water was taken before the link dropped: it
//!    leaves the outbox now. A high-water past the largest number this outbox ever handed out is a
//!    store copied back by hand: the outbox draws a new identity and the session opens again, so
//!    every entry is sent once more and none is dropped as a replay.
//! 3. **The pump**: entries go in outbox order, at most [`WINDOW`] unanswered, and each answer must
//!    be for the oldest unanswered one. Applied or imported: the entry leaves the outbox. Refused: it
//!    moves to the list of changes Home did not take, and the copy takes the contact as Home holds
//!    it (or takes it out, when it is gone at Home), so the copy never keeps a change Home refused.
//!    An entry is never dropped before its answer: a session that ends sends it again on the next.
//! 4. **The feed**: each chunk goes into the copy through the station's commit ([`super::take_feed`]),
//!    its cursor moving with its rows, nothing of it echoing back to the outbox.
//!
//! # A copy of another log
//!
//! When Home's epoch is not the one the copy is of, or the copy's cursor is past Home's head (Home's
//! store was copied back), the copy is taken again from the start. The contacts the copy held at the
//! welcome are written down; once the feed reaches the head Home named, each the log did not send
//! is either sent back or taken out:
//!
//! - **sent back** when this computer made it ([`LogDb::mine_after`]) after the moment Home's log is
//!   of (the backup's, after a restore; now, after a clear or a new start) — as an append, by id, so
//!   Home's import rule keeps whichever copy it already holds;
//! - **taken out** otherwise: it was not in the backup, or it was cleared or deleted. Nothing deleted
//!   comes back.
//!
//! A contact with an entry still in the outbox is neither: that entry is on its way.
//!
//! # The road ([`Road`])
//!
//! The session is handed a framed channel and knows nothing of what carries it. 1.26 has one road,
//! Remote's LAN listener; the room's tunnel drops in later as another [`Road`], and switching roads
//! mid-queue is just a reconnect: the outbox, the high-water, the cursor and the epoch know nothing
//! of the road.
//!
//! [`LogDb::mine_after`]: tempo_core::logbook::sqlite::LogDb::mine_after

use std::collections::{HashSet, VecDeque};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tempo_core::logbook::share::{FeedCursor, OutboxEntry};
use tempo_core::logbook::share_wire::{
    decode_to_client, encode, update_side, LaneRefusal, Outcome, Refused, ShareOp, Side, ToClient,
    ToHome, Why, LOG_VERSION, RECORDS,
};
use tempo_core::logbook::sqlite::LogDb;
use tempo_core::logbook::{parse_adif, QsoRecord, RecordId};

use super::session::{Ended, Frames, OPEN_WAIT};
use crate::engine::{engine_lock, Engine};
use crate::logstore::DURABLE_WAIT;

/// The lock file, in the data folder beside the log, that one process holds while it runs the lane.
pub const LOCK_NAME: &str = "shared-log-lane.lock";

/// The most outbox entries sent and not yet answered. Home answers each in order once it is on
/// disk; a window keeps the link busy through Home's disk waits while a queue drains.
pub const WINDOW: usize = 16;

/// How long the session waits for a message before it looks at the outbox again: the latency of a
/// change made on this computer, on a quiet lane.
pub const POLL: Duration = Duration::from_millis(50);

/// How long the lane waits after a session ends before it tries Home again, the first time.
pub const RETRY: Duration = Duration::from_secs(3);

/// The longest the lane waits between tries while sessions keep failing: each failure doubles the
/// wait from [`RETRY`] up to this, so a Home that is down, full or refusing is asked about once a
/// minute, well under the gate's ten arrivals a minute from one address.
pub const MAX_WAIT: Duration = Duration::from_secs(60);

/// How long the lane waits after Home refused it by name (this computer may not log there, Home does
/// not share its log, the versions differ): the shack's word, which only a press at the shack or an
/// update changes, so it is not asked again for five minutes.
pub const REFUSED_WAIT: Duration = Duration::from_secs(300);

/// How long to wait before the next try, after `failures` sessions in a row that were never
/// welcomed (`0` after one that was), `refused` when Home refused the last by name; `jitter` in
/// `[0.75, 1.25)` spreads Clients that went down together.
pub fn wait_after(failures: u32, refused: bool, jitter: f64) -> Duration {
    let base = if refused {
        REFUSED_WAIT
    } else {
        RETRY.saturating_mul(1u32 << failures.min(10)).min(MAX_WAIT)
    };
    base.mul_f64(jitter.clamp(0.75, 1.25))
}

/// A spread in `[0.75, 1.25)`, from the clock: no two Clients restarted together retry in step.
fn jitter() -> f64 {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    0.75 + f64::from(nanos % 1000) / 2000.0
}

/// The OS lock that makes this process the one running the lane for its data folder. Let go when
/// dropped, or by the OS when the process dies.
#[derive(Debug)]
pub struct LaneLock {
    _file: std::fs::File,
}

impl LaneLock {
    /// Take the lane for the data folder `dir`: `None` when another process holds it. A folder whose
    /// filesystem keeps no locks is an error: two lanes on one outbox would each send it.
    pub fn take(dir: &Path) -> Result<Option<LaneLock>, String> {
        let file = std::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(false)
            .open(dir.join(LOCK_NAME))
            .map_err(|e| format!("{LOCK_NAME} could not be opened: {e}"))?;
        match file.try_lock() {
            Ok(()) => Ok(Some(LaneLock { _file: file })),
            Err(std::fs::TryLockError::WouldBlock) => Ok(None),
            Err(std::fs::TryLockError::Error(e)) => {
                Err(format!("{LOCK_NAME} could not be locked: {e}"))
            }
        }
    }
}

/// What carries a session to Home. See the module header.
pub trait Road: Send {
    /// A channel to Home, its ladder already climbed; an `Err` when Home cannot be reached now.
    fn connect(&mut self) -> std::io::Result<Box<dyn Frames + Send>>;
}

/// Where the lane stands, for the status line.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Status {
    /// A session is open and welcomed.
    pub connected: bool,
    /// Changes still in the outbox.
    pub waiting: u64,
    /// While the copy is being taken from the start: the feed numbers taken, of Home's head.
    pub copying: Option<(u64, u64)>,
    /// When the last feed chunk went into the copy, Unix seconds: "worked-before as of".
    pub fed_unix: Option<u64>,
    /// Home refused the last open, and why.
    pub refused: Option<LaneRefusal>,
    /// Contacts sent back after Home's log was replaced, in the session that did it.
    pub sent_back: u64,
    /// How many sessions Home has welcomed: the lane's backoff starts over after one.
    pub welcomed: u64,
    /// How the last session ended, when it ended other than by a stop: for the log, never shown.
    pub ended: Option<String>,
}

fn now_unix() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// A read of the store, as it stands on disk (other windows' commits included).
fn read<T>(
    engine: &Mutex<Engine>,
    f: impl FnOnce(&LogDb) -> tempo_core::logbook::sqlite::Result<T>,
) -> Result<T, String> {
    let reads = engine_lock(engine).station().store.reads();
    reads
        .read(Duration::ZERO, f)
        .map(|(v, _)| v)
        .map_err(|e| e.to_string())
}

/// A write of the lane's own tables on the writer's thread, on disk when it answers.
fn admin<T: Send + 'static>(
    engine: &Mutex<Engine>,
    f: impl FnOnce(&mut LogDb) -> tempo_core::logbook::sqlite::Result<T> + Send + 'static,
) -> Result<T, String> {
    let writer = engine_lock(engine).station().store.writer();
    writer.share_admin(f, DURABLE_WAIT)
}

/// The contacts an op names, by id.
fn op_ids(op: &ShareOp) -> Vec<RecordId> {
    let records = |rs: &[String]| -> Vec<RecordId> {
        rs.iter()
            .filter_map(|r| parse_adif(r).into_iter().next()?.id)
            .collect()
    };
    match op {
        ShareOp::AppendOne { record } => records(std::slice::from_ref(record)),
        ShareOp::AppendRows { records: rs } | ShareOp::Import { records: rs, .. } => records(rs),
        ShareOp::Edit { id, .. }
        | ShareOp::MarkQslSent { id, .. }
        | ShareOp::MarkQslCard { id, .. }
        | ShareOp::SetSatTag { id, .. }
        | ShareOp::SetDxcc { id, .. }
        | ShareOp::SetFields { id, .. }
        | ShareOp::Delete { id } => vec![*id],
        ShareOp::ContestOff => Vec::new(),
    }
}

/// The name a refusal is listed under.
fn why_text(why: Why) -> &'static str {
    match why {
        Why::Changed => "changed",
        Why::Gone => "gone",
        Why::NotAllowed => "notAllowed",
        Why::Unreadable => "unreadable",
    }
}

/// A copy being taken again from the start: what it held at the welcome, what the feed has sent
/// since, and the moment Home's log is of.
struct Retake {
    held: HashSet<RecordId>,
    seen: HashSet<RecordId>,
    since: Option<i64>,
}

/// The session's own state.
struct Pump<'a> {
    engine: &'a Mutex<Engine>,
    status: &'a Mutex<Status>,
    epoch: i64,
    head: u64,
    cursor: u64,
    /// Sent and not yet answered, oldest first, with the contacts each names.
    in_flight: VecDeque<(u64, Vec<RecordId>)>,
    /// The largest outbox number sent.
    sent: u64,
    retake: Option<Retake>,
    /// The contest switch as last written down this session.
    contest: Option<bool>,
}

/// ★ Run one session of this computer's lane over `frames`, until `stop`, the channel ends or Home
/// refuses it. See the module header. ⚠️ It waits for the store and the channel: never call it
/// holding a lock.
pub fn session(
    frames: &mut dyn Frames,
    engine: &Mutex<Engine>,
    stop: &AtomicBool,
    status: &Mutex<Status>,
) -> Ended {
    match run_session(frames, engine, stop, status) {
        Ok(ended) | Err(ended) => {
            status.lock().unwrap_or_else(|p| p.into_inner()).connected = false;
            ended
        }
    }
}

fn run_session(
    frames: &mut dyn Frames,
    engine: &Mutex<Engine>,
    stop: &AtomicBool,
    status: &Mutex<Status>,
) -> Result<Ended, Ended> {
    let store = |e: String| Ended::Store(e);
    let (link, outbox, last_n, join) = read(engine, |db| {
        Ok((
            db.link()?,
            db.outbox_id()?,
            db.outbox_last_n()?,
            db.outbox_has_import()?,
        ))
    })
    .map_err(store)?;
    let Some(link) = link else {
        return Err(Ended::Store(
            "this computer logs to no other computer".into(),
        ));
    };
    send(
        frames,
        &ToHome::Open {
            version: LOG_VERSION,
            outbox: outbox.to_string(),
            epoch: link.epoch,
            cursor: link.cursor,
            join,
        },
    )?;
    let first = frames
        .recv(OPEN_WAIT)
        .map_err(|_| Ended::Closed)?
        .ok_or(Ended::Closed)?;
    let (epoch, acked, head, since) = match decode_to_client(&first) {
        Ok(ToClient::Welcome {
            epoch,
            acked,
            head,
            restored_at,
            ..
        }) => (
            epoch,
            acked,
            head,
            restored_at.and_then(|t| i64::try_from(t).ok()),
        ),
        Ok(ToClient::Refused { reason }) => return Err(refused(status, reason)),
        Err(Refused::Version(theirs)) => {
            let update = update_side(Side::Client, theirs).unwrap_or(Side::Home);
            return Err(refused(status, LaneRefusal::Version { update }));
        }
        _ => return Err(Ended::Breach),
    };
    // A high-water past every number this outbox handed out: a store copied back over this one.
    if acked > last_n {
        admin(engine, |db| db.renew_outbox_id()).map_err(store)?;
        return Ok(Ended::Closed);
    }
    admin(engine, move |db| db.outbox_drop_through(acked)).map_err(store)?;
    let again = link.epoch != Some(epoch) || link.cursor > head;
    let retake = if again && link.epoch.is_some() {
        let held = read(engine, |db| db.held_ids()).map_err(store)?;
        Some(Retake {
            held: held.into_iter().collect(),
            seen: HashSet::new(),
            since,
        })
    } else {
        None
    };
    {
        let mut s = status.lock().unwrap_or_else(|p| p.into_inner());
        s.connected = true;
        s.welcomed += 1;
        s.refused = None;
        s.copying = (again && head > 0).then_some((0, head));
    }
    let mut pump = Pump {
        engine,
        status,
        epoch,
        head,
        cursor: if again { 0 } else { link.cursor },
        in_flight: VecDeque::new(),
        sent: acked,
        retake,
        contest: None,
    };
    if pump.retake.is_some() && head == 0 {
        pump.retaken()?;
    }
    loop {
        if stop.load(Ordering::Relaxed) {
            return Ok(Ended::Stopped);
        }
        pump.send_more(frames)?;
        let Some(message) = frames.recv(POLL).map_err(|_| Ended::Closed)? else {
            continue;
        };
        match decode_to_client(&message) {
            Ok(ToClient::Answer { n, outcome }) => pump.answered(n, outcome)?,
            Ok(ToClient::Feed { items }) => pump.fed(items)?,
            _ => return Err(Ended::Breach),
        }
    }
}

fn refused(status: &Mutex<Status>, reason: LaneRefusal) -> Ended {
    status.lock().unwrap_or_else(|p| p.into_inner()).refused = Some(reason);
    Ended::Refused(reason)
}

fn send(frames: &mut dyn Frames, message: &ToHome) -> Result<(), Ended> {
    let bytes = encode(message).map_err(|why| Ended::Store(format!("{why:?}")))?;
    frames.send(&bytes).map_err(|_| Ended::Closed)
}

impl Pump<'_> {
    /// Tell Home when the contest switch went off, through the outbox, in order after the
    /// contacts made with it on ([`LogDb::follow_contest`]): written down whenever it moves.
    fn follow_contest(&mut self) -> Result<(), Ended> {
        let on = engine_lock(self.engine).contest_switch();
        if self.contest == Some(on) {
            return Ok(());
        }
        let made = now_unix() as i64;
        admin(self.engine, move |db| db.follow_contest(on, made)).map_err(Ended::Store)?;
        self.contest = Some(on);
        Ok(())
    }

    /// Send the outbox's next entries, up to the window.
    fn send_more(&mut self, frames: &mut dyn Frames) -> Result<(), Ended> {
        self.follow_contest()?;
        let room = WINDOW.saturating_sub(self.in_flight.len());
        if room > 0 {
            let after = self.sent;
            let (queued, waiting) = read(self.engine, move |db| {
                Ok((db.outbox(after, room)?, db.outbox_len()?))
            })
            .map_err(Ended::Store)?;
            self.status
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .waiting = waiting;
            for q in queued {
                self.sent = q.n;
                let Ok(op) = serde_json::from_str::<ShareOp>(&q.entry.op) else {
                    // Written by this build's own outbox, so it reads; were it ever not to, it is
                    // listed as one Home could not take, and the queue moves on.
                    let n = q.n;
                    admin(self.engine, move |db| {
                        db.refuse_entry(n, "unreadable", None)
                    })
                    .map_err(Ended::Store)?;
                    continue;
                };
                let ids = op_ids(&op);
                send(
                    frames,
                    &ToHome::Op {
                        n: q.n,
                        contest: q.entry.contest,
                        op,
                    },
                )?;
                self.in_flight.push_back((q.n, ids));
            }
        }
        Ok(())
    }

    /// Home's answer to entry `n`, which must be the oldest unanswered.
    fn answered(&mut self, n: u64, outcome: Outcome) -> Result<(), Ended> {
        let Some((oldest, ids)) = self.in_flight.pop_front() else {
            return Err(Ended::Breach);
        };
        if oldest != n {
            return Err(Ended::Breach);
        }
        match outcome {
            Outcome::Applied | Outcome::Imported { .. } => {
                admin(self.engine, move |db| db.outbox_drop_through(n)).map_err(Ended::Store)?;
            }
            Outcome::Refused { why, row_now } => {
                let listed = row_now.clone();
                admin(self.engine, move |db| {
                    db.refuse_entry(n, why_text(why), listed.as_deref())
                })
                .map_err(Ended::Store)?;
                // The copy takes the contact as Home holds it, so it never keeps what Home refused.
                let row = row_now
                    .as_deref()
                    .and_then(|t| parse_adif(t).into_iter().next());
                let fix: Vec<(RecordId, Option<Arc<QsoRecord>>)> = match (why, row) {
                    (Why::Gone, _) => ids.into_iter().map(|id| (id, None)).collect(),
                    (_, Some(row)) => row
                        .id
                        .or_else(|| ids.first().copied())
                        .map(|id| {
                            let mut row = row;
                            row.id = Some(id);
                            vec![(id, Some(Arc::new(row)))]
                        })
                        .unwrap_or_default(),
                    _ => Vec::new(),
                };
                if !fix.is_empty() {
                    super::take_rows(self.engine, &fix, None).map_err(Ended::Store)?;
                }
            }
        }
        Ok(())
    }

    /// A chunk of Home's feed, into the copy.
    fn fed(
        &mut self,
        items: Vec<tempo_core::logbook::share_wire::WireFeedItem>,
    ) -> Result<(), Ended> {
        let items: Vec<_> = items.into_iter().filter(|i| i.seq > self.cursor).collect();
        let Some(last) = items.last().map(|i| i.seq) else {
            return Ok(());
        };
        super::take_feed(
            self.engine,
            &items,
            FeedCursor {
                epoch: self.epoch,
                seq: last,
            },
        )
        .map_err(Ended::Store)?;
        self.cursor = last;
        if let Some(r) = &mut self.retake {
            r.seen.extend(items.iter().map(|i| i.id));
        }
        {
            let mut s = self.status.lock().unwrap_or_else(|p| p.into_inner());
            s.fed_unix = Some(now_unix());
            s.copying = s
                .copying
                .and_then(|(_, of)| (last < of).then_some((last, of)));
        }
        if self.retake.is_some() && self.cursor >= self.head {
            self.retaken()?;
        }
        Ok(())
    }

    /// The copy is taken again up to the head Home named: what it held that the log did not send is
    /// sent back or taken out (the module header).
    fn retaken(&mut self) -> Result<(), Ended> {
        let Some(r) = self.retake.take() else {
            return Ok(());
        };
        let pending: HashSet<RecordId> = read(self.engine, |db| db.outbox(0, usize::MAX >> 1))
            .map_err(Ended::Store)?
            .iter()
            .filter_map(|q| serde_json::from_str::<ShareOp>(&q.entry.op).ok())
            .flat_map(|op| op_ids(&op))
            .collect();
        let lacking: Vec<RecordId> = r
            .held
            .into_iter()
            .filter(|id| !r.seen.contains(id) && !pending.contains(id))
            .collect();
        if lacking.is_empty() {
            return Ok(());
        }
        let mine: HashSet<RecordId> = match r.since {
            Some(since) => read(self.engine, move |db| db.mine_after(since))
                .map_err(Ended::Store)?
                .into_iter()
                .collect(),
            None => HashSet::new(),
        };
        let (back, out): (Vec<RecordId>, Vec<RecordId>) =
            lacking.into_iter().partition(|id| mine.contains(id));
        for chunk in out.chunks(RECORDS) {
            let gone: Vec<_> = chunk.iter().map(|id| (*id, None)).collect();
            super::take_rows(self.engine, &gone, None).map_err(Ended::Store)?;
        }
        if !back.is_empty() {
            let rows = read(self.engine, move |db| db.rows_by_ids(&back)).map_err(Ended::Store)?;
            let made = now_unix() as i64;
            let entries: Vec<OutboxEntry> = rows
                .iter()
                .map(|row| OutboxEntry {
                    op: serde_json::to_string(&ShareOp::AppendOne {
                        record: tempo_core::logbook::adif_record_own_log(row),
                    })
                    .expect("an op always serializes"),
                    base_key: None,
                    made_unix: made,
                    contest: false,
                    mine: row.id.into_iter().collect(),
                })
                .collect();
            let count = entries.len() as u64;
            admin(self.engine, move |db| {
                db.apply(tempo_core::logbook::sqlite::Batch {
                    outbox: &entries,
                    ..Default::default()
                })
            })
            .map_err(Ended::Store)?;
            self.status
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .sent_back = count;
        }
        Ok(())
    }
}

/// ★ This computer's lane, held by `lock`, until `stop`: a session over each channel `road` gives,
/// and after one ends, another after a wait ([`wait_after`]: [`RETRY`] — `retry` in tests — doubling
/// while sessions keep failing, up to [`MAX_WAIT`]; [`REFUSED_WAIT`] after Home refused it by name;
/// back to the start after a welcomed session). A Home that cannot be reached costs nothing but the
/// wait: the outbox keeps every change, and every session sends what the last did not get answered.
/// ⚠️ Run it on a thread of its own.
pub fn run(
    engine: Arc<Mutex<Engine>>,
    mut road: Box<dyn Road>,
    lock: LaneLock,
    stop: Arc<AtomicBool>,
    status: Arc<Mutex<Status>>,
    retry: Duration,
) {
    let _held = lock;
    let mut failures: u32 = 0;
    while !stop.load(Ordering::Relaxed) {
        let welcomed_before = status.lock().unwrap_or_else(|p| p.into_inner()).welcomed;
        let mut refused = false;
        if let Ok(mut frames) = road.connect() {
            match session(&mut *frames, &engine, &stop, &status) {
                Ended::Stopped => return,
                other => {
                    refused = matches!(other, Ended::Refused(_));
                    status.lock().unwrap_or_else(|p| p.into_inner()).ended =
                        Some(format!("{other:?}"));
                }
            }
        }
        let welcomed = status.lock().unwrap_or_else(|p| p.into_inner()).welcomed > welcomed_before;
        failures = if welcomed {
            0
        } else {
            failures.saturating_add(1)
        };
        // The test's own `retry` stands for RETRY; the doubling and the cap follow it.
        let wait = wait_after(failures.saturating_sub(1), refused, jitter())
            .mul_f64(retry.as_secs_f64() / RETRY.as_secs_f64());
        let again_at = Instant::now() + wait;
        while !stop.load(Ordering::Relaxed) && Instant::now() < again_at {
            std::thread::sleep(POLL);
        }
    }
}

#[cfg(test)]
#[path = "client/tests.rs"]
pub(super) mod tests;
