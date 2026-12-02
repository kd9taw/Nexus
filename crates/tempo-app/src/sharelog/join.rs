//! Joining a shared station log, and leaving it: the two presses that turn a computer's own log
//! into a Client's copy of Home's, and back.
//!
//! # Join ([`join`])
//!
//! The operator decided (2026-11-16) that a computer's existing log is merged into Home's, and the
//! original kept aside. One action, in this order:
//!
//! 1. **Kept aside.** The store as it stands is copied, whole and consistent, to
//!    `log-before-joining-<date>.db` beside it (SQLite's `VACUUM INTO`), and `log.adi` to
//!    `log-before-joining-<date>.adi`. Nothing is deleted.
//! 2. **A Client from here on.** Sharing is turned on and the computer follows Home: every change
//!    made from this moment, by any window, goes to the outbox in its own transaction. A contact
//!    logged while the join runs is therefore never in neither place.
//! 3. **The merge, in one transaction.** Every contact the copy holds is taken out of it and queued
//!    for Home as the join's import ([`ShareOp::Import`], in chunks) — the two in ONE commit, so a
//!    crash leaves the log here as it was and nothing queued, or the copy empty and every contact
//!    queued, never half. A contact logged in step 2 is in both its own append and the import;
//!    Home holds it once (new by id, then the import's duplicate rule).
//! 4. **The copy.** The lane sends the import, Home merges it with its own import and duplicate
//!    rule (a contact Home already holds is upgraded, never stored twice; upload stamps kept), and
//!    the copy fills from Home's feed like any first copy.
//!
//! ⚠️ Between steps 3 and 4 the copy is empty: worked-before marks come back as the first copy
//! comes in (the status line shows "Copying"). The contacts are never anywhere but in the outbox,
//! Home, or the aside copy.
//!
//! # Leave ([`leave`])
//!
//! The copy becomes this computer's own log (decided). A leave with changes still in the outbox
//! is refused, naming how many, unless the operator chose to keep them only here: then they leave
//! the outbox (they are in the copy already). The feed goes; the outbox's identity and the list of
//! changes Home did not take stay. The pairing is Remote's and is not touched. The lane must be
//! stopped first (the caller's: it holds the lane's thread).

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use tempo_core::logbook::hot::RowPair;
use tempo_core::logbook::share::OutboxEntry;
use tempo_core::logbook::share_wire::{pack, ShareOp};
use tempo_core::logbook::{adif_record_own_log, QsoRecord, RecordId};

use super::{start_client, with_lane, Lane, Role};
use crate::engine::{engine_lock, Engine};
use crate::logstore::DURABLE_WAIT;
use crate::station;

/// What a join did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Joined {
    /// The contacts queued for Home as the join's import.
    pub contacts: usize,
    /// Where the store was kept aside.
    pub aside_db: PathBuf,
    /// Where `log.adi` was kept aside, when there was one.
    pub aside_adi: Option<PathBuf>,
}

/// Refused: this computer already shares its log.
pub const ALREADY: &str = "this computer already shares its log: stop sharing first";

/// `y-m-d` of a Unix day count (the civil calendar).
fn civil(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// A name in `dir` for the kept-aside copy, `log-before-joining-<date>.<ext>`, with `-2`, `-3`… if
/// a join that day already used it.
fn aside(dir: &Path, unix: u64, ext: &str) -> PathBuf {
    let (y, m, d) = civil((unix / 86_400) as i64);
    let base = format!("log-before-joining-{y:04}-{m:02}-{d:02}");
    let mut path = dir.join(format!("{base}.{ext}"));
    let mut k = 2;
    while path.exists() {
        path = dir.join(format!("{base}-{k}.{ext}"));
        k += 1;
    }
    path
}

/// ★ Join the shared log held by `station` (Remote's LAN station id): see the module header.
/// ⚠️ It waits for the store: never call it holding a lock.
pub fn join(engine: &Mutex<Engine>, station: &str) -> Result<Joined, String> {
    let (db_path, log_path) = {
        let e = engine_lock(engine);
        if e.station().share != Role::Own {
            return Err(ALREADY.into());
        }
        if e.station().store.lane().is_some() {
            return Err(super::NOT_HOME.into());
        }
        (
            e.station().store.db_path().to_path_buf(),
            e.log_path().map(Path::to_path_buf),
        )
    };
    let dir = db_path
        .parent()
        .ok_or("the log's folder could not be found")?
        .to_path_buf();
    let now = super::now_unix();
    // 1. Kept aside.
    let aside_db = aside(&dir, now, "db");
    let to = aside_db.clone();
    let writer = engine_lock(engine).station().store.writer();
    writer.share_admin(move |db| db.copy_into(&to), DURABLE_WAIT)?;
    let aside_adi = match log_path.filter(|p| p.exists()) {
        Some(adi) => {
            let to = aside(&dir, now, "adi");
            std::fs::copy(&adi, &to)
                .map_err(|e| format!("log.adi could not be kept aside: {e}"))?;
            Some(to)
        }
        None => None,
    };
    // 2. A Client from here on.
    start_client(engine, station)?;
    // 3. The merge, in one transaction.
    let contacts = merge_into_outbox(engine, now as i64)?;
    Ok(Joined {
        contacts,
        aside_db,
        aside_adi,
    })
}

/// Every contact the copy holds taken out of it and queued as the join's import, in one commit.
/// How many.
fn merge_into_outbox(engine: &Mutex<Engine>, made_unix: i64) -> Result<usize, String> {
    for _ in 0..station::PLANS {
        let reads = engine_lock(engine).station().store.reads();
        let (log, _) = reads.rows(DURABLE_WAIT).map_err(|e| e.to_string())?;
        let ids: Vec<RecordId> = log.iter().filter_map(|r| r.id).collect();
        let plan = crate::engine::log_plan(engine);
        let held = plan.rows(&ids)?;
        let rows: Vec<Arc<QsoRecord>> = ids.iter().filter_map(|id| held.get(id).cloned()).collect();
        let records: Vec<String> = rows.iter().map(|r| adif_record_own_log(r)).collect();
        let chunks = pack(records);
        let of = chunks.len() as u32;
        let entries: Vec<OutboxEntry> = chunks
            .into_iter()
            .enumerate()
            .map(|(k, records)| OutboxEntry {
                op: serde_json::to_string(&ShareOp::Import {
                    chunk: k as u32,
                    of,
                    records,
                })
                .expect("an op always serializes"),
                base_key: None,
                made_unix,
                contest: false,
                mine: Vec::new(),
            })
            .collect();
        if rows.is_empty() {
            return Ok(0);
        }
        let pairs: Vec<RowPair> = rows.iter().map(|r| (Some(Arc::clone(r)), None)).collect();
        let count = rows.len();
        let ((stale, durability), _) = with_lane(Lane::Join(Some(entries)), || {
            let mut e = engine_lock(engine);
            e.with_log_tickets(|e| {
                if !e.station().unchanged_since(&plan, &rows) {
                    return true;
                }
                e.station_mut().commit(
                    station::RowChange {
                        class: tempo_core::logbook::OpClass::Structural,
                        pairs,
                        purged: false,
                        bulk: true,
                        meta: Vec::new(),
                        checked: true,
                    },
                    "shared log: join",
                );
                false
            })
        });
        if stale || durability.turned_back(DURABLE_WAIT) {
            continue;
        }
        durability.wait(DURABLE_WAIT)?;
        return Ok(count);
    }
    Err(station::LOG_BUSY.into())
}

/// What a leave did, or why it did not.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Left {
    /// The copy is this computer's own log now.
    Done,
    /// Refused: this many changes have not reached Home yet. Send them first, or leave keeping
    /// them only here.
    Waiting(u64),
}

/// Refused: this computer does not log to another computer's log.
pub const NOT_CLIENT: &str = "this computer does not log to another computer's log";

/// ★ Stop logging to Home: see the module header. `keep_unsent_here`: the operator chose to leave
/// with changes still unsent, keeping them only in this log. ⚠️ Stop the lane first; it waits for
/// the store, so never call it holding a lock.
pub fn leave(engine: &Mutex<Engine>, keep_unsent_here: bool) -> Result<Left, String> {
    let writer = {
        let e = engine_lock(engine);
        if !matches!(e.station().share, Role::Client { .. }) {
            return Err(NOT_CLIENT.into());
        }
        e.station().store.writer()
    };
    let left = writer.share_admin(
        move |db| {
            let waiting = db.outbox_len()?;
            if waiting > 0 && !keep_unsent_here {
                return Ok(Left::Waiting(waiting));
            }
            db.outbox_drop_through(i64::MAX as u64)?;
            // A new outbox for whatever comes next: a join is once per outbox at Home.
            db.renew_outbox_id()?;
            db.disable_sharing()?;
            db.set_link(None)?;
            Ok(Left::Done)
        },
        DURABLE_WAIT,
    )?;
    if left == Left::Done {
        engine_lock(engine).station_mut().share = Role::Own;
    }
    Ok(left)
}

#[cfg(test)]
#[path = "join/tests.rs"]
mod tests;
