//! The log's changes as a command makes them, holding the Engine mutex — SPEC-2 v3 §4.6, C19
//! Part B: **planned with the Engine lock released, made under it.**
//!
//! A change to rows the log already holds reads those rows first. Since C19 that read is the
//! store's ([`LogPlan::rows`]), and a read of the store never runs under the Engine lock (the
//! radio loop takes that lock every 20 ms, and `io_fence` stops a debug build that tries). So a
//! command here holds the lock twice, briefly, and never across the read:
//!
//! 1. another window's commits and a `log.adi` something else wrote taken in with the lock
//!    released ([`crate::engine::sync_shared_log`]), then under the lock the plan's handles
//!    ([`StationCore::log_plan`] — pointers, no I/O): [`crate::engine::log_plan`];
//! 2. with it released: the rows, read from the store;
//! 3. under the lock again: the change, made only while the rows it read are still the rows the
//!    log holds ([`StationCore::unchanged_since`]) — otherwise planned again, and after
//!    [`PLANS`] plans refused as `LogBusy` ([`RowRefusal::Busy`]);
//! 4. with it released again: the store's answer. The store checks each row it writes against
//!    the row the plan read, and turns the change back when another window changed one first —
//!    a commit the count in step 3 cannot have caught yet, since this window's writer looks for
//!    other windows' commits only every `FOREIGN_POLL`. The change is then planned again, within
//!    the same [`PLANS`].
//!
//! Each step 3 is O(the rows changed): the decision about each row, the index following its
//! pairs, a channel send to the writer. The command then waits for its change to reach the disk
//! with every lock released ([`Durability::wait`]), as every operator command has since C9.
//!
//! Each function here has a twin on [`StationCore`] that makes the same plan and the same commit
//! in one breath, for an owner holding the log with no Engine guard (a test's own engine).

use std::sync::{Arc, Mutex};

use tempo_core::logbook::history::Source;
use tempo_core::logbook::{
    FieldEdit, LogOp, QsoEdit, QsoRecord, RecordId, UploadService, UploadStatus,
};

use crate::engine::{engine_lock, Engine};
use crate::logstore::Durability;
use crate::station::{
    self, Decided, LogFill, LotwSigned, LotwStamped, MadeRow, ParkStateChange, RowRefusal,
    StationCore, PLANS,
};

/// What a change to one row came to: made (`Some` of what the caller answered), found nothing
/// to change (`None`), or refused ([`RowRefusal`]) — or `Err`, the store could not be read.
pub type RowOutcome<T> = Result<Result<Option<T>, RowRefusal>, String>;

/// ★ A command's change, made until the store takes it: `make` plans and makes the change — any
/// function here — and the store's answer is waited for, with every lock released. A change the
/// store turns back, because another window changed a row it read before the store wrote it, is
/// made again on the rows as they now stand: [`PLANS`] makings in all. What the last making
/// answered, and its durability, resolved: the command's own wait then says what became of it,
/// a change turned back every time included.
///
/// For a command that waits for its change. A caller that does not — the upload worker, the
/// companion import — makes the change once: turned back, it is not made, and its work is done
/// again later.
///
/// ⚠️ It waits: never call it holding a lock.
pub fn until_written<T>(mut make: impl FnMut() -> (T, Durability)) -> (T, Durability) {
    let mut made = make();
    for _ in 1..PLANS {
        if !made.1.turned_back(crate::logstore::DURABLE_WAIT) {
            break;
        }
        made = make();
    }
    made
}

/// ★ Plan a change to the contact `id` with the Engine lock released and make it under the lock
/// — the by-id change every command makes (an edit, a QSL mark, a satellite tag, a delete).
///
/// `decide` is handed, under the lock, the row as the plan read it, and answers what to make of
/// it ([`Decided`]). When the change is made, `then` runs in the same hold of the lock with the
/// row as it was and as it now is — what the command answers, and anything that must happen
/// with the change (a corrected call queued to the connectors, the contest log's own row). The
/// durability of the change made, for the command to wait on once the lock is released.
pub fn change_row<T>(
    engine: &Mutex<Engine>,
    id: RecordId,
    context: &str,
    mut decide: impl FnMut(&Engine, &Arc<QsoRecord>) -> Decided,
    mut then: impl FnMut(&mut Engine, MadeRow) -> T,
) -> (RowOutcome<T>, Durability) {
    for _ in 0..PLANS {
        let plan = crate::engine::log_plan(engine);
        let before = match plan.row(id) {
            Ok(Some(row)) => row,
            Ok(None) => return (Ok(Err(RowRefusal::Gone)), Durability::default()),
            Err(e) => return (Err(e), Durability::default()),
        };
        // A merged contest contact's copies in the logbook, for a delete of this one: the contest
        // row leaves with its last copy ([`Engine::contest_row_deleted`]). Read here, with the
        // lock released, and only for a contact that is one.
        let copies = if before.contest.as_deref().is_some_and(|c| !c.qid.is_empty()) {
            match plan.merge_identities() {
                Ok(copies) => Some(copies),
                Err(e) => return (Err(e), Durability::default()),
            }
        } else {
            None
        };
        #[cfg(test)]
        tests::race();
        let mut e = engine_lock(engine);
        let (made, durability) = e.with_log_tickets(|e| {
            let (class, after) = match decide(e, &before) {
                Ok(Some(made)) => made,
                Ok(None) => return Some(Ok(Ok(None))),
                Err(refusal) => return Some(Ok(Err(refusal))),
            };
            let after = after.map(Arc::new);
            let rows = vec![(Arc::clone(&before), after.clone())];
            e.station_mut()
                .commit_planned(&plan, class, rows, false, Vec::new(), context)
                .ok()?;
            // A delete — every command's comes through here, the desktop's, by id and a Remote
            // browser's: the contest log's own row goes too, as a removal, in the same hold of
            // the lock, as an edit's correction reaches it ([`Engine::contest_row_deleted`]).
            if after.is_none() {
                e.contest_row_deleted(&before, copies.as_deref());
            }
            Some(Ok(Ok(Some(then(e, (Arc::clone(&before), after))))))
        });
        if let Some(made) = made {
            return (made, durability);
        }
    }
    (Ok(Err(RowRefusal::Busy)), Durability::default())
}

/// `ops` made on the contact `id` — a QSL mark, the satellite tag, a delete — only while it is
/// still the version whose edit key is `edit_key` when one is given (a `RowRef`'s check,
/// [`StationCore::fresh_row`]), planned with the Engine lock released ([`change_row`]). What it
/// made, or why not: a row that took none of the ops (a blank satellite name) is answered as
/// [`RowRefusal::Gone`], as the command by row always answered it.
pub fn change_ops(
    engine: &Mutex<Engine>,
    id: RecordId,
    edit_key: Option<&str>,
    ops: &[LogOp],
    context: &str,
) -> (Result<Result<MadeRow, RowRefusal>, String>, Durability) {
    let (made, durability) = change_row(
        engine,
        id,
        context,
        |_, row| {
            if let Some(key) = edit_key {
                StationCore::fresh_row(row, key)?;
            }
            Ok(station::ops_on(row, ops))
        },
        |_, made| made,
    );
    let made = made.map(|made| made.and_then(|made| made.ok_or(RowRefusal::Gone)));
    (made, durability)
}

/// The DXCC number set — or cleared, `None` — by hand on the contact `id`, with the `COUNTRY` that
/// goes with it ([`StationCore::dxcc_ops`]), only while it is still the version whose edit key is
/// `edit_key` — planned with the Engine lock released ([`change_row`]). What it made, or why not.
pub fn set_dxcc(
    engine: &Mutex<Engine>,
    id: RecordId,
    edit_key: &str,
    dxcc: Option<u32>,
) -> (Result<Result<MadeRow, RowRefusal>, String>, Durability) {
    let (made, durability) = change_row(
        engine,
        id,
        "set_dxcc",
        |e, row| {
            let ops = e.station().dxcc_ops(id, edit_key, dxcc, row)?;
            Ok(station::ops_on(row, &ops))
        },
        |_, made| made,
    );
    let made = made.map(|made| made.and_then(|made| made.ok_or(RowRefusal::Gone)));
    (made, durability)
}

/// The Logbook form's edit of the contact `id`, as ONE change ([`StationCore::edit_ops`]: the
/// fields, and the QSL-sent and paper-card marks where the form changes them), only while it is
/// still the version whose edit key is `edit_key` — planned with the Engine lock released. The
/// command-side twin of [`Engine::edit_qso`], with what goes with an edit made in the same hold
/// of the lock: a corrected call queued to the connectors as the edit left it, and the contest
/// log's own row corrected. The contact as the change left it, or why not; `Err` for an edit the
/// caller must not send again as it is, or a store that could not be read.
pub fn edit_row(
    engine: &Mutex<Engine>,
    id: RecordId,
    edit_key: &str,
    edit: &QsoEdit,
) -> (
    Result<Result<Arc<QsoRecord>, RowRefusal>, String>,
    Durability,
) {
    edit_row_with_fields(engine, id, edit_key, edit, &[])
}

/// [`edit_row`], with the contact card's changes to fields kept as written ([`FieldEdit`]) made
/// in the same change ([`StationCore::edit_ops`]).
pub fn edit_row_with_fields(
    engine: &Mutex<Engine>,
    id: RecordId,
    edit_key: &str,
    edit: &QsoEdit,
    fields: &[FieldEdit],
) -> (
    Result<Result<Arc<QsoRecord>, RowRefusal>, String>,
    Durability,
) {
    let mut bad = None;
    // The row as the field edit and the card's fields leave it: what a corrected call goes back
    // out to the connectors as — with the card's changes, which the store holds too, but without
    // the QSL marks, as it did when the marks were commands of their own.
    let edited: std::cell::RefCell<Option<QsoRecord>> = std::cell::RefCell::new(None);
    let (made, durability) = change_row(
        engine,
        id,
        "edit_qso",
        |e, stored| match e.station().edit_ops(id, edit_key, edit, fields, stored) {
            Ok(Ok(ops)) => {
                let fields = ops
                    .iter()
                    .take_while(|op| matches!(op, LogOp::Edit { .. } | LogOp::SetFields { .. }))
                    .count();
                *edited.borrow_mut() =
                    station::ops_on(stored, &ops[..fields]).and_then(|(_, row)| row);
                Ok(station::ops_on(stored, &ops))
            }
            Ok(Err(refusal)) => Err(refusal),
            Err(e) => {
                bad = Some(e);
                Ok(None)
            }
        },
        |e, (before, after)| {
            if let Some(edited) = edited.borrow().as_ref() {
                e.station_mut().requeue_if_corrected(&before, edited);
            }
            if let Some(after) = &after {
                e.correct_contest_row(after);
            }
            after
        },
    );
    if let Some(e) = bad {
        return (Err(e), durability);
    }
    let made = made.map(|made| match made {
        Ok(Some(Some(after))) => Ok(after),
        Ok(Some(None)) | Ok(None) => Err(RowRefusal::Gone),
        Err(refusal) => Err(refusal),
    });
    (made, durability)
}

/// A correction of the contact `id` as a whole record — the desktop's edit of a row it found by
/// the content on screen, and a Remote browser's — as [`Engine::update_qso`] makes it: `edit`
/// builds the record from the row as it stands, its country is filled from the resolver when it
/// carries none, a corrected call goes back out to the connectors, and the contest log's own row
/// is corrected. Only while the row is still the version whose edit key is `edit_key`, planned
/// with the Engine lock released ([`change_row`]); `then` runs in the hold of the lock that made
/// it, with the row as it was and as it now is.
pub fn update_row<T>(
    engine: &Mutex<Engine>,
    id: RecordId,
    edit_key: &str,
    mut edit: impl FnMut(&QsoRecord) -> QsoRecord,
    mut then: impl FnMut(&mut Engine, &MadeRow) -> T,
) -> (RowOutcome<T>, Durability) {
    change_row(
        engine,
        id,
        "update_qso",
        |e, row| {
            StationCore::fresh_row(row, edit_key)?;
            Ok(station::ops_on(
                row,
                &[e.station().edit_op(id, edit(row), row)],
            ))
        },
        |e, made| {
            if let (before, Some(after)) = &made {
                e.station_mut().requeue_if_corrected(before, after);
                e.correct_contest_row(after);
            }
            then(e, &made)
        },
    )
}

/// The operator's QSL-sent declaration on `id` — `Some(via)` marks it sent, dated now; `None`
/// withdraws it — as [`StationCore::mark_qsl_sent`] makes it.
pub fn qsl_sent(id: RecordId, via: Option<tempo_core::logbook::QslVia>) -> LogOp {
    LogOp::MarkQslSent {
        id,
        via,
        date_unix: crate::engine::now_unix_secs(),
    }
}

/// The operator's word on a paper card for `id` — `true` it arrived, `false` it did not — dated
/// now, as [`StationCore::mark_qsl_card`] makes it.
pub fn qsl_card(id: RecordId, received: bool) -> LogOp {
    LogOp::MarkQslCard {
        id,
        received,
        date_unix: crate::engine::now_unix_secs(),
    }
}

/// Stamp a connector's answer for the QSO it pushed (`pushed`) on the row that push names
/// ([`station::push_target`]: by its id while it is still that contact, or — a push that names
/// no row — the newest with its push key), planned with the Engine lock released. Whether a
/// record was stamped, and the durability of the stamp.
///
/// The upload worker does not wait for its stamp: one the store turns back, because another
/// window changed the contact after the plan read it, is simply not made, and the next push makes
/// it (the service answers Duplicate, and that is stamped). The operator's push waits, and makes
/// it again ([`until_written`]).
pub fn stamp_push(
    engine: &Mutex<Engine>,
    pushed: &QsoRecord,
    service: UploadService,
    status: UploadStatus,
) -> (bool, Durability) {
    let settings_call = settings_call(engine);
    for _ in 0..PLANS {
        let plan = crate::engine::log_plan(engine);
        let target = match station::push_target(&plan, pushed, Some(&settings_call)) {
            Ok(Some(row)) => row,
            Ok(None) => return (false, Durability::default()),
            Err(e) => {
                tempo_core::applog::error(
                    "logbook",
                    &format!("an upload stamp could not read the logbook: {e}"),
                );
                return (false, Durability::default());
            }
        };
        let Some(rows) = station::stamped_rows(&[target], service, &status) else {
            return (false, Durability::default());
        };
        #[cfg(test)]
        tests::race();
        let (made, durability) = engine_lock(engine).with_log_tickets(|e| {
            e.station_mut()
                .commit_planned(
                    &plan,
                    tempo_core::logbook::OpClass::Stamp,
                    rows,
                    false,
                    Vec::new(),
                    "upload stamp",
                )
                .is_ok()
        });
        if made {
            return (true, durability);
        }
    }
    tempo_core::applog::warn(
        "logbook",
        "an upload stamp's contact kept changing under it; not stamped",
    );
    (false, Durability::default())
}

/// Stamp `upload.lotw` on the contacts of a batch TQSL signed — by id, and only where each row
/// is still the one that was signed ([`station::stamp_lotw_batch_plan`]) — planned with the Engine
/// lock released. What it made of the batch, and the durability of the stamps.
pub fn stamp_lotw_batch(
    engine: &Mutex<Engine>,
    batch: &[LotwSigned],
    status: &UploadStatus,
) -> (LotwStamped, Durability) {
    let unrecorded = LotwStamped {
        unrecorded: batch.len(),
        ..LotwStamped::default()
    };
    for _ in 0..PLANS {
        let plan = crate::engine::log_plan(engine);
        let (report, pairs) = match station::stamp_lotw_batch_plan(&plan, batch, status) {
            Ok(planned) => planned,
            Err(e) => {
                tempo_core::applog::error(
                    "logbook",
                    &format!("a LoTW upload's stamps could not read the logbook: {e}"),
                );
                return (unrecorded, Durability::default());
            }
        };
        let Some(pairs) = pairs else {
            return (report, Durability::default());
        };
        #[cfg(test)]
        tests::race();
        let bulk = pairs.len() > tempo_core::logbook::writer::CHUNK_ROWS;
        let (made, durability) = engine_lock(engine).with_log_tickets(|e| {
            e.station_mut()
                .commit_planned(
                    &plan,
                    tempo_core::logbook::OpClass::Stamp,
                    pairs,
                    bulk,
                    Vec::new(),
                    "lotw upload stamp",
                )
                .is_ok()
        });
        if made {
            return (report, durability);
        }
    }
    tempo_core::applog::warn(
        "logbook",
        "a LoTW upload's contacts kept changing under its stamps; not stamped",
    );
    (unrecorded, Durability::default())
}

/// Stamp `upload.lotw` on every contact still owed to LoTW — the operator's "already uploaded"
/// declaration (the Awards view's "Mark all as uploaded") — the pick and the stamps both read off
/// the store with the Engine lock released, [`STAMP_CHUNK`] contacts to a change. How many were
/// stamped, and their durability.
///
/// Made as one change, the declaration held the Engine lock for as long as the log is long: over
/// half a second on the SPEC-2 v3 §4.11 bench's 500,000-contact log, a third of a million of them
/// owed. A chunk's change is bounded by the chunk. So a declaration can stop partway — a chunk
/// the log keeps changing under, a store that cannot be read, the app closed between chunks — and
/// the chunks made before it stand. It says how far it got, and made again it picks only what is
/// still owed, so it finishes the rest and stamps nothing twice.
pub fn mark_lotw_uploaded_all(
    engine: &Mutex<Engine>,
    when_unix: i64,
) -> (Result<usize, String>, Durability) {
    mark_lotw_uploaded_in_chunks(engine, when_unix, STAMP_CHUNK)
}

/// #163: rewrite the past satellite contacts `ids` into the corrected shape their re-upload to
/// LoTW signs ([`tempo_core::lotw_sat_fix::sat_band_fixed`]: FREQ the nominal uplink, FREQ_RX the
/// downlink), each by id, planned with the Engine lock released and made under it, through the
/// edit's one implementation. A contact that is no longer one to fix as the plan reads it — a
/// confirmation arrived, the operator changed it — is left alone. Answers the ids rewritten.
///
/// ⚠️ OWED IN THE SAME CHANGE. The row's LoTW stamp is the OLD, downlink-only upload's, and the
/// rewrite takes the row out of the offer; were the stamp left, any way the re-upload ends without
/// stamping it — the app closed while TQSL runs, a later run of a multi-location batch that never
/// starts, an edit mid-run, this loop stopping part-way — would leave it marked sent and offered
/// nowhere. So the same change stamps it not sent (`when_unix`, class `Resend`: "corrected, not
/// sent yet", which no view calls a failure): the re-upload's own stamp moves it
/// on, and if that never comes the ordinary Upload to LoTW sends it.
pub fn fix_sat_bands(
    engine: &Mutex<Engine>,
    ids: &[RecordId],
    when_unix: i64,
) -> (Result<Vec<RecordId>, String>, Durability) {
    // Not sent (owed), as its own class: "corrected, not sent yet", never a failure.
    let owed = UploadStatus {
        outcome: tempo_core::logbook::UploadOutcome::Rejected,
        when_unix,
        detail: Some(tempo_core::logbook::UploadDetail::Resend),
    };
    let (mut fixed, mut durability) = (Vec::new(), Durability::default());
    for &id in ids {
        let (out, d) = change_row(
            engine,
            id,
            "lotw satellite band fix",
            |_, row| {
                Ok(
                    tempo_core::lotw_sat_fix::sat_band_fixed(row).and_then(|rec| {
                        station::ops_on(
                            row,
                            &[
                                LogOp::Edit {
                                    id,
                                    rec: Box::new(rec),
                                },
                                LogOp::Stamp {
                                    id,
                                    service: UploadService::Lotw,
                                    status: owed.clone(),
                                },
                            ],
                        )
                    }),
                )
            },
            |_, _| (),
        );
        durability = durability.and(d);
        match out {
            Ok(Ok(Some(()))) => fixed.push(id),
            Ok(_) => {}
            Err(e) => return (Err(e), durability),
        }
    }
    (Ok(fixed), durability)
}

/// How many contacts one change of the "already uploaded" declaration stamps: a bound on what one
/// plan reads whole and one commit holds the lock for, whatever the log's size. Set by SPEC-2 v3
/// §4.11's 5 ms bound on an Engine-lock hold, as the fill job's is ([`FILL_CHUNK`]): at 4,096 the
/// declaration's longest hold on the §4.11 bench was 3.07–3.91 ms at 500,000 contacts; at 1,024,
/// 0.86–0.98 ms (1.93 ms with the watcher's blind spot added), for 1–4% more time on the whole
/// declaration.
pub const STAMP_CHUNK: usize = 1_024;

/// [`mark_lotw_uploaded_all`], `chunk` contacts to a change: each chunk planned with the Engine
/// lock released and made under it, planned again while its contacts keep changing — [`PLANS`]
/// plans, then the declaration stops there — and the next chunk planned once it is in the store.
fn mark_lotw_uploaded_in_chunks(
    engine: &Mutex<Engine>,
    when_unix: i64,
    chunk: usize,
) -> (Result<usize, String>, Durability) {
    let rows = engine_lock(engine).log_rows();
    let ids = match station::lotw_unsent_ids(&rows) {
        Ok(ids) => ids,
        Err(e) => return (Err(e), Durability::default()),
    };
    let status = UploadStatus {
        outcome: tempo_core::logbook::UploadOutcome::Accepted,
        when_unix,
        detail: Some(tempo_core::logbook::UploadDetail::OperatorDeclared),
    };
    let (mut stamped, mut durability) = (0, Durability::default());
    for part in ids.chunks(chunk) {
        let mut made = None;
        for _ in 0..PLANS {
            let plan = crate::engine::log_plan(engine);
            let found = match plan.rows(part) {
                Ok(found) => found,
                Err(e) => return (Err(stopped(stamped, ids.len(), Some(e))), durability),
            };
            #[cfg(test)]
            tests::race();
            // Still owed as the plan reads them: a contact a change settled since the pick — an
            // upload's stamp, a confirmation — is left as that change made it.
            let rows: Vec<Arc<QsoRecord>> = part
                .iter()
                .filter_map(|id| found.get(id))
                .filter(|r| station::owed_to_lotw(r))
                .cloned()
                .collect();
            let Some(pairs) = station::stamped_rows(&rows, UploadService::Lotw, &status) else {
                made = Some((0, Durability::default()));
                break;
            };
            let n = pairs.len();
            let bulk = n > tempo_core::logbook::writer::CHUNK_ROWS;
            let (ok, d) = engine_lock(engine).with_log_tickets(|e| {
                e.station_mut()
                    .commit_planned(
                        &plan,
                        tempo_core::logbook::OpClass::Stamp,
                        pairs,
                        bulk,
                        Vec::new(),
                        "lotw upload stamp",
                    )
                    .is_ok()
            });
            if ok {
                if d.turned_back(crate::logstore::DURABLE_WAIT) {
                    continue;
                }
                made = Some((n, d));
                break;
            }
        }
        let Some((n, d)) = made else {
            return (Err(stopped(stamped, ids.len(), None)), durability);
        };
        stamped += n;
        // The next chunk is planned once this one is in the store. Ahead of the store's writer —
        // a few thousand rows a second — the chunks would pile up in flight, and each commit and
        // each plan's read looks through what is in flight row by row. One chunk, not two: with
        // the writer committing the one before while this one was made, the §4.11 bench read
        // holds over 5 ms here at 500,000 contacts.
        let stored = d.wait_stored(crate::logstore::DURABLE_WAIT);
        durability = durability.and(d);
        if let Err(why) = stored {
            return (Err(stopped(stamped, ids.len(), Some(why))), durability);
        }
    }
    (Ok(stamped), durability)
}

/// What a declaration that stopped at a chunk answers: `why`, the store's words — `None` for a
/// chunk the log kept changing under (LogBusy). Before any chunk is made nothing has changed, and
/// it says what any change says; after, the chunks made stand, and it says how far it got.
fn stopped(stamped: usize, total: usize, why: Option<String>) -> String {
    match (stamped, why) {
        (0, None) => station::LOG_BUSY.into(),
        (0, Some(why)) => why,
        (_, None) => format!(
            "{stamped} of {total} QSOs were marked as already on LoTW, but the logbook kept \
             changing while the rest were being marked, so they were not. Mark them again to \
             finish."
        ),
        (_, Some(why)) => format!(
            "{stamped} of {total} QSOs were marked as already on LoTW, but the rest could not be: \
             {why}. Mark them again to finish."
        ),
    }
}

/// ★ A bulk change — an import, a report merge, the POTA stamps — planned on the candidate sub-log
/// with the Engine lock released and made under it ([`station::plan_on_candidates`],
/// [`StationCore::commit_bulk`]), planned again while what it read keeps changing: [`PLANS`] plans
/// in all, then LogBusy. `plan_it` is handed each plan's handles and answers what the change makes
/// of them; `then` runs in the hold of the lock that made it (or, when it changed nothing, one of
/// its own) with that answer — what the command answers, and what goes with the change.
fn bulk<R, T>(
    engine: &Mutex<Engine>,
    context: &str,
    plan_it: impl FnMut(&station::LogPlan) -> Result<(R, station::Planned), String>,
    then: impl FnOnce(&mut Engine, R) -> T,
) -> (Result<T, String>, Durability) {
    bulk_as(engine, context, None, plan_it, then)
}

/// [`bulk`], recorded in the history as `origin` says when it says ([`crate::loghistory::Origin`]):
/// a change whose run its maker names before it is made, so the maker can hand that run back.
fn bulk_as<R, T>(
    engine: &Mutex<Engine>,
    context: &str,
    origin: Option<crate::loghistory::Origin>,
    plan_it: impl FnMut(&station::LogPlan) -> Result<(R, station::Planned), String>,
    then: impl FnOnce(&mut Engine, R) -> T,
) -> (Result<T, String>, Durability) {
    bulk_rows(engine, context, origin, plan_it, |e, out, _| then(e, out))
}

/// [`bulk_as`], with `then` handed the rows the change appended as well, each with the id the
/// log gave it: what a change that queues its new contacts for the uploads needs.
fn bulk_rows<R, T>(
    engine: &Mutex<Engine>,
    context: &str,
    origin: Option<crate::loghistory::Origin>,
    mut plan_it: impl FnMut(&station::LogPlan) -> Result<(R, station::Planned), String>,
    then: impl FnOnce(&mut Engine, R, &[Arc<QsoRecord>]) -> T,
) -> (Result<T, String>, Durability) {
    let mut then = Some(then);
    for _ in 0..PLANS {
        let plan = crate::engine::log_plan(engine);
        let (out, planned) = match plan_it(&plan) {
            Ok(planned) => planned,
            Err(e) => return (Err(e), Durability::default()),
        };
        #[cfg(test)]
        tests::race();
        let mut out = Some(out);
        let (made, durability) = engine_lock(engine).with_log_tickets(|e| {
            let mut appended = Vec::new();
            if !planned.is_empty() {
                e.station_mut().origin = origin.clone();
                let made = e.station_mut().commit_bulk(&plan, planned, context);
                // Taken by the change it was set for — or by none, when the plan went stale.
                e.station_mut().origin = None;
                appended = made.ok()?.1;
            }
            let then = then.take()?;
            Some(then(e, out.take()?, &appended))
        });
        if let Some(made) = made {
            return (Ok(made), durability);
        }
    }
    (Err(station::LOG_BUSY.into()), Durability::default())
}

/// How many contacts the log holds, read with the Engine lock released — with every change this
/// process made before it counted.
fn log_len(engine: &Mutex<Engine>) -> Result<usize, String> {
    let rows = engine_lock(engine).log_rows();
    rows.count()
        .map(|(n, _)| n as usize)
        .map_err(|e| e.to_string())
}

/// An ADIF import ([`StationCore::import_adif`]), planned with the Engine lock released:
/// `(added, skipped, merged)`. Recorded under `run` when one is named, else a run of its own.
fn import(
    engine: &Mutex<Engine>,
    text: &str,
    run: Option<&str>,
) -> (Result<(usize, usize, usize), String>, Durability) {
    import_as(engine, text, run, false)
}

/// [`import`], with "Import new only" when `new_only` ([`station::plan_import_new_only`]).
fn import_as(
    engine: &Mutex<Engine>,
    text: &str,
    run: Option<&str>,
    new_only: bool,
) -> (Result<(usize, usize, usize), String>, Durability) {
    bulk_as(
        engine,
        "import_adif",
        run.map(|run| {
            crate::loghistory::Origin::in_run(tempo_core::logbook::history::Source::Import, run)
        }),
        |plan| {
            if new_only {
                station::plan_import_new_only(plan, text)
            } else {
                station::plan_import(plan, text)
            }
        },
        |_, counts| counts,
    )
}

/// A joining computer's log, chunk by chunk, into Home's ([`crate::sharelog`]): the Logbook's own
/// import and its duplicate rule, ids kept. `(added, skipped, merged)`.
pub(crate) fn import_join(
    engine: &Mutex<Engine>,
    text: &str,
) -> (Result<(usize, usize, usize), String>, Durability) {
    import(engine, text, None)
}

/// What an import answers: `(added, skipped, merged, total, unmatched)` — the contacts it added,
/// the ones the log already held, those of them it upgraded, the log's size after it, and the
/// confirmations of a LoTW report that match no contact (none for any other file).
pub type ImportCounts = (usize, usize, usize, usize, usize);

/// The Logbook's Import ([`StationCore::import_adif`]), planned with the Engine lock released:
/// its [`ImportCounts`], the total counted once the import is made. A LoTW report is merged as
/// Sync confirmations' file button merges it ([`import_lotw_report`]).
pub fn import_adif(
    engine: &Mutex<Engine>,
    text: &str,
) -> (Result<ImportCounts, String>, Durability) {
    import_adif_in(engine, text, None)
}

/// [`import_adif`], recorded in the history under `run` ([`crate::loghistory::new_run`]) — the
/// run the import's Undo undoes, and only that: a contact another program logs meanwhile is in a
/// run of its own. The caller names the run before the import, so an import made again after the
/// store turned it back ([`until_written`]) is still that one run.
pub fn import_adif_in_run(
    engine: &Mutex<Engine>,
    text: &str,
    run: &str,
) -> (Result<ImportCounts, String>, Durability) {
    import_adif_in(engine, text, Some(run))
}

/// [`import_adif_in_run`] with "Import new only": a contact the log already holds is left exactly
/// as it is, nothing the file restates about it merged in. Its own run, undone as one.
///
/// A LoTW report is refused: it adds no contact and only changes the ones the log holds
/// ([`import_lotw_report`]), so "new only" would leave nothing for it to do.
pub fn import_adif_new_only_in_run(
    engine: &Mutex<Engine>,
    text: &str,
    run: &str,
) -> (Result<ImportCounts, String>, Durability) {
    if tempo_core::lotw::is_lotw_adif(text) {
        return (
            Err(
                "A LoTW report confirms the contacts in your log and adds none: \
                 use Import, not Import new only"
                    .into(),
            ),
            Durability::default(),
        );
    }
    let (made, durability) = import_as(engine, text, Some(run), true);
    let made =
        made.and_then(|(added, skipped, merged)| Ok((added, skipped, merged, log_len(engine)?, 0)));
    (made, durability)
}

/// What an import of `text` would do, planned on the log as it stands and then let go: nothing
/// is written. `(added, skipped, merged, unmatched)` — the contacts the log lacks, the ones it
/// holds by its own duplicate rule, and how many of those the import would upgrade — the very
/// plan [`import_adif_in_run`] makes, so the preview's counts are the import's. `unmatched` is
/// `Some` for a LoTW report alone ([`import_lotw_report`]): its confirmations matching no
/// contact, which it adds none of, while `skipped` counts those that matched.
///
/// ⚠️ It reads the store: never call it under the Engine lock.
pub fn preview_import(
    engine: &Mutex<Engine>,
    text: &str,
) -> Result<(usize, usize, usize, Option<usize>), String> {
    if tempo_core::lotw::is_lotw_adif(text) {
        let call = settings_call(engine);
        let plan = crate::engine::log_plan(engine);
        let (summary, planned) = station::plan_lotw_report(&plan, text, Some(&call))?;
        return Ok((
            0,
            summary.matched,
            planned.upgraded(),
            Some(summary.orphans.len()),
        ));
    }
    let plan = crate::engine::log_plan(engine);
    station::plan_import(&plan, text).map(|((new, dupes, updates), _)| (new, dupes, updates, None))
}

fn import_adif_in(
    engine: &Mutex<Engine>,
    text: &str,
    run: Option<&str>,
) -> (Result<ImportCounts, String>, Durability) {
    if tempo_core::lotw::is_lotw_adif(text) {
        return import_lotw_report(engine, text, run);
    }
    let (made, durability) = import(engine, text, run);
    let made =
        made.and_then(|(added, skipped, merged)| Ok((added, skipped, merged, log_len(engine)?, 0)));
    (made, durability)
}

/// Import ADIF of a LoTW report downloaded by hand at lotw.arrl.org: what Sync confirmations'
/// file button makes of the same file ([`merge_lotw_report`]). The file is known as that merge
/// knows it ([`tempo_core::lotw::is_lotw_adif`]: it opens with LoTW's status banner); an ADIF any
/// other program wrote, whatever its rows hold, is a log and imports as one.
///
/// A report is confirmations of contacts already logged, not a log. Imported as a log, its bare
/// `QSL_RCVD` was a paper card on the contact it restated, and a confirmation of a contact the
/// log lacks came in as a QSO the operator never logged. Here each lands on the LoTW channel of
/// the contact it matches, under the call in Settings as the merge pairs them, and one matching
/// none is counted `unmatched` and kept in LoTW's last sync summary, never added. `skipped`
/// counts the confirmations that matched, `merged` the contacts they changed. Recorded as a LoTW
/// change in the import's `run` when one is named, so the import's Undo takes the confirmations
/// back off.
fn import_lotw_report(
    engine: &Mutex<Engine>,
    text: &str,
    run: Option<&str>,
) -> (Result<ImportCounts, String>, Durability) {
    use tempo_core::logbook::history::Source;
    let call = settings_call(engine);
    let (made, durability) = bulk_as(
        engine,
        "merge_lotw_report",
        run.map(|run| crate::loghistory::Origin::in_run(Source::Lotw, run)),
        |plan| {
            let (summary, planned) = station::plan_lotw_report(plan, text, Some(&call))?;
            let upgraded = planned.upgraded();
            Ok(((summary, upgraded), planned))
        },
        |e, (summary, upgraded)| {
            let counts = (summary.matched, upgraded, summary.orphans.len());
            e.station_mut().last_lotw_reconcile = Some(summary);
            counts
        },
    );
    let made = made.and_then(|(matched, upgraded, unmatched)| {
        Ok((0, matched, upgraded, log_len(engine)?, unmatched))
    });
    (made, durability)
}

/// Import ADIF's "Add N unmatched rows as new contacts", pressed after a LoTW report's import
/// ([`import_lotw_report`]): the report's confirmations that match no contact, and only those,
/// added as contacts as the report has them, each marked uploaded to LoTW at `when_unix` so none is
/// owed to LoTW ([`station::plan_lotw_orphans`]). Planned with the Engine lock released, under the
/// call in Settings as the import pairs them, and recorded in the history under `run`, its own
/// Undo. Each row added is a contact the next ask pairs it with, so asking again adds none. A
/// file that is not a LoTW report is refused. `(added, total)`.
pub fn add_lotw_unmatched(
    engine: &Mutex<Engine>,
    text: &str,
    when_unix: i64,
    run: &str,
) -> (Result<(usize, usize), String>, Durability) {
    use tempo_core::logbook::history::Source;
    if !tempo_core::lotw::is_lotw_adif(text) {
        return (
            Err("Not a LoTW report: only a LoTW report's unmatched rows can be added".into()),
            Durability::default(),
        );
    }
    let call = settings_call(engine);
    let (made, durability) = bulk_as(
        engine,
        "add_lotw_unmatched",
        Some(crate::loghistory::Origin::in_run(Source::Import, run)),
        |plan| station::plan_lotw_orphans(plan, text, Some(&call), when_unix),
        |_, added| added,
    );
    let made = made.and_then(|added| Ok((added, log_len(engine)?)));
    (made, durability)
}

/// The companion import of the contact WSJT-X logged (its `LoggedAdif` record) — made beside the
/// radio loop, never in its tick, by the same import as the Logbook's ([`import_adif`]), with no
/// count of the log after it: nobody is answered. How many contacts it added.
pub fn import_logged_contact(
    engine: &Mutex<Engine>,
    adif: &str,
) -> (Result<usize, String>, Durability) {
    let (made, durability) = import(engine, adif, None);
    (made.map(|(added, _, _)| added), durability)
}

/// ★ Contacts a Client logged, into Home's log ([`crate::sharelog`]): new by id only
/// ([`station::plan_append_by_id`]), each keeping its id, a contact the log already holds by id
/// left exactly as it is — never the import's same-contact rule nor the log funnel's 300 s
/// duplicate check, which the Client ran on its own copy. `then`
/// runs in the hold of the lock that made the change, with the rows it added. How many it added.
pub(crate) fn append_new_only(
    engine: &Mutex<Engine>,
    text: &str,
    then: impl FnOnce(&mut Engine, &[Arc<QsoRecord>]),
) -> (Result<usize, String>, Durability) {
    bulk_rows(
        engine,
        "shared log",
        None,
        |plan| station::plan_append_by_id(plan, text),
        |e, (added, _, _), appended| {
            then(e, appended);
            added
        },
    )
}

/// Contacts added to the log's OLD folder after it was copied to the one in use, into the log now
/// open: each under the id it has there, so one the log holds is left exactly as it is and none
/// comes in twice ([`station::plan_append_by_id`]). Waits until they are on disk: in the log, or kept
/// on this computer until its folder takes them. How many it added.
///
/// ⚠️ It waits: never call it holding a lock.
pub fn carry_over(engine: &Mutex<Engine>, text: &str) -> Result<usize, String> {
    let (made, durability) = until_written(|| append_new_only(engine, text, |_, _| ()));
    let added = made?;
    on_a_disk(&durability)?;
    Ok(added)
}

/// Wait until every contact `d` covers is on a disk. Whether that is the log's: a `log.adi` whose
/// folder is away or refuses them has them kept on this computer until it takes them, and whoever
/// held them before may let go.
fn on_a_disk(d: &Durability) -> Result<bool, String> {
    match d.wait(crate::logstore::DURABLE_WAIT) {
        Ok(()) => Ok(true),
        Err(_) if d.kept() => Ok(false),
        Err(why) => Err(why),
    }
}

/// What became of contacts that had waited ([`bring_in`]).
#[derive(Debug)]
pub struct BroughtIn {
    pub added: usize,
    /// Not added, for the log has them under another id.
    pub there: Vec<RecordId>,
    /// The log's file has them. Otherwise they are kept with what else waits for it.
    pub in_log: bool,
}

/// Contacts that waited on this computer for the log now open, into it
/// ([`station::plan_waiting`]). Waits until they are on disk.
///
/// ⚠️ It waits: never call it holding a lock.
pub fn bring_in(engine: &Mutex<Engine>, text: &str) -> Result<BroughtIn, String> {
    let before = engine_lock(engine).station_mut().brought_in.clone();
    let (made, durability) = until_written(|| {
        bulk_rows(
            engine,
            "waited for the log",
            None,
            |plan| station::plan_waiting(plan, text, &before),
            |e, there, appended| {
                let ids = appended.iter().filter_map(|r| r.id);
                e.station_mut().brought_in.extend(ids);
                (appended.len(), there)
            },
        )
    });
    let (added, there) = made?;
    let in_log = on_a_disk(&durability)?;
    Ok(BroughtIn {
        added,
        there,
        in_log,
    })
}

/// How many of `ids` the open log holds.
///
/// ⚠️ It reads the store: never call it holding a lock.
pub fn holds(engine: &Mutex<Engine>, ids: &[RecordId]) -> Result<usize, String> {
    Ok(crate::engine::log_plan(engine).rows(ids)?.len())
}

/// What became of a contact another program logged ([`intake_contact`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IntakeOutcome {
    /// Written to the log, and queued for the service uploads.
    Added,
    /// The log already holds it: by the log funnel's 300 s duplicate check (the operator logged
    /// it in Nexus too, or the sender sent it twice), or by the import's own (the same contact,
    /// to the second). Nothing written, nothing queued.
    InLog,
}

/// ★ A contact ANOTHER PROGRAM logged (one ADIF record, already checked and cleaned by
/// [`crate::log_intake`]) into the log — by the import, never the log funnel, so Nexus's own FT
/// exchange is left exactly as it was (`engine::log_intake`'s header says what is borrowed from
/// the funnel and why). "Import new only": a contact the log holds is left as it is, nothing a
/// program on the network restates about it merged in. Its own run in the history, undone as one.
/// Added, it is queued for the service uploads (held while contest mode is on) and sent to none
/// of the local loggers.
///
/// Made beside the radio loop, never in its tick; made once (a change the store turns back is
/// not made again here).
pub fn intake_contact(
    engine: &Mutex<Engine>,
    adif: &str,
) -> (Result<IntakeOutcome, String>, Durability) {
    let Some(mut rec) = tempo_core::logbook::parse_adif(adif).into_iter().next() else {
        return (Err("no contact in it".into()), Durability::default());
    };
    if engine_lock(engine).intake_ready(&mut rec) {
        return (Ok(IntakeOutcome::InLog), Durability::default());
    }
    let text = tempo_core::logbook::adif_record_own_log(&rec);
    let (made, durability) = bulk_rows(
        engine,
        "import_adif",
        None,
        |plan| station::plan_import_new_only(plan, &text),
        |e, (added, _, _), appended| {
            for row in appended {
                e.intake_queue_upload(QsoRecord::clone(row));
            }
            added
        },
    );
    let made = made.map(|added| {
        if added > 0 {
            IntakeOutcome::Added
        } else {
            IntakeOutcome::InLog
        }
    });
    (made, durability)
}

/// The call in Settings: the one a LoTW merge takes a contact or a row naming no call of its own
/// to be under (`tempo_core::reconcile::lotw_own_call`).
pub(crate) fn settings_call(engine: &Mutex<Engine>) -> String {
    engine_lock(engine).settings().mycall.clone()
}

/// A LoTW confirmation report merged ([`StationCore::merge_lotw_report`], with the call in
/// Settings), planned with the Engine lock released. Its summary.
pub fn merge_lotw_report(
    engine: &Mutex<Engine>,
    text: &str,
) -> (
    Result<tempo_core::reconcile::ReconcileSummary, String>,
    Durability,
) {
    let call = settings_call(engine);
    bulk(
        engine,
        "merge_lotw_report",
        |plan| station::plan_lotw_report(plan, text, Some(&call)),
        |e, summary| {
            e.station_mut().last_lotw_reconcile = Some(summary.clone());
            summary
        },
    )
}

/// An eQSL confirmation report merged ([`StationCore::merge_eqsl_report`]), planned with the Engine
/// lock released. Its summary.
pub fn merge_eqsl_report(
    engine: &Mutex<Engine>,
    text: &str,
) -> (
    Result<tempo_core::reconcile::ReconcileSummary, String>,
    Durability,
) {
    bulk(
        engine,
        "merge_eqsl_report",
        |plan| station::plan_report(plan, text),
        |e, summary| {
            e.station_mut().last_eqsl_reconcile = Some(summary.clone());
            summary
        },
    )
}

/// QRZ's download merged ([`StationCore::merge_qrz_report`]), planned with the Engine lock
/// released. How many contacts it added, and its summary.
pub fn merge_qrz_report(
    engine: &Mutex<Engine>,
    text: &str,
) -> (
    Result<(usize, tempo_core::reconcile::ReconcileSummary), String>,
    Durability,
) {
    bulk(
        engine,
        "merge_qrz_report",
        |plan| station::plan_download(plan, text),
        |e, (added, summary)| {
            e.station_mut().last_qrz_reconcile = Some(summary.clone());
            (added, summary)
        },
    )
}

/// A pota.app export's park references stamped ([`StationCore::import_pota_log`]), planned with
/// the Engine lock released: `(stamped, already, unmatched)`.
pub fn import_pota_log(
    engine: &Mutex<Engine>,
    text: &str,
) -> (Result<(usize, usize, usize), String>, Durability) {
    bulk(
        engine,
        "import_pota_log",
        |plan| station::plan_ota_refs(plan, text),
        |_, counts| counts,
    )
}

/// LoTW's own-QSO report merged ([`StationCore::merge_lotw_own_echo`], with the call in
/// Settings), planned with the Engine lock released: how many uploads were newly promoted.
pub fn merge_lotw_own_echo(
    engine: &Mutex<Engine>,
    text: &str,
    when_unix: i64,
) -> (Result<usize, String>, Durability) {
    let call = settings_call(engine);
    bulk(
        engine,
        "merge_lotw_own_echo",
        |plan| station::plan_own_echo(plan, text, when_unix, Some(&call)),
        |_, promoted| promoted,
    )
}

/// The Field Day merge ([`Engine::fd_merge_to_general`]), its "already there" — every merge
/// identity the general log holds — read with the Engine lock released, and the merge made under
/// it only while the log has not changed since ([`Engine::fd_merge_planned`]): planned again
/// otherwise, [`PLANS`] plans in all. What it merged; `Err` outside Field Day.
pub fn fd_merge_to_general(
    engine: &Mutex<Engine>,
) -> (Result<tempo_core::contest::MergeReport, String>, Durability) {
    for _ in 0..PLANS {
        crate::engine::sync_shared_log(engine);
        let plan = {
            let mut e = engine_lock(engine);
            if !e.in_field_day() {
                return (
                    Err("Contest mode is not active".into()),
                    Durability::default(),
                );
            }
            e.station_mut().log_plan()
        };
        let seen = match plan.merge_identities() {
            Ok(seen) => seen,
            Err(e) => return (Err(e), Durability::default()),
        };
        #[cfg(test)]
        tests::race();
        let (made, durability) =
            engine_lock(engine).with_log_tickets(|e| e.fd_merge_planned(&plan, seen));
        match made {
            Ok(Some(report)) => return (Ok(report), durability),
            Ok(None) => {}
            Err(e) => return (Err(e), durability),
        }
    }
    (Err(station::LOG_BUSY.into()), Durability::default())
}

/// How many fills one change of the fill job carries: a bound on what one plan reads whole and
/// one commit holds the lock for, whatever the log's size. Its own value, set by SPEC-2 v3 §4.11's
/// 5 ms bound on an Engine-lock hold, not the store's read chunk (`RECORD_CHUNK`). A chunk's commit
/// costs the lock about 0.7 µs a row at 500,000 contacts — the check that every row is as the
/// plan read it, then the change — so 4,096 rows held it 2.5–3.2 ms, and a transient that slowed
/// a whole hold twofold took one to 6.4 ms. At 1,024 the §4.11 bench's longest fill hold was
/// 1.37–1.40 ms at 500,000 contacts (2.63 ms with the watcher's blind spot added), for 8–10% more
/// time on the whole job.
pub const FILL_CHUNK: usize = 1_024;

/// Write the fill job's fills (SPEC-2 v3 D2-A) — each planned with the Engine lock released, a
/// chunk of [`FILL_CHUNK`] at a time, and made under the lock only where the field is still empty
/// in the row as it now stands ([`station::fill_pairs`]), and planned only once every chunk but
/// the one made last is in the store. `fill_ver` goes with the LAST chunk, and only once every
/// earlier chunk is on disk: the store names the resolver data its fills come from only when it
/// holds every one of them. How many contacts gained a field.
///
/// ⚠️ It reads the store and waits for it: call it on the job's own thread, with no lock held.
pub fn fill(engine: &Mutex<Engine>, fills: &[LogFill], fill_ver: i64) -> Result<usize, String> {
    fill_in_chunks(engine, fills, fill_ver, FILL_CHUNK)
}

/// [`fill`], `chunk` fills to a change.
fn fill_in_chunks(
    engine: &Mutex<Engine>,
    fills: &[LogFill],
    fill_ver: i64,
    chunk: usize,
) -> Result<usize, String> {
    let meta = (crate::logfill::FILL_VER, fill_ver);
    // Every chunk's fills are one run in the history, undone together.
    let run = crate::loghistory::new_run();
    let source = (Source::Fill, run.as_str());
    in_chunks(
        engine,
        fills,
        |f| f.id,
        station::fill_pairs,
        meta,
        source,
        chunk,
    )
}

/// ★ The one-time copy of merged contest contacts' received grid, name and QTH into their own
/// fields ([`tempo_core::logbook::with_contest_columns_copied`]), for the contacts `ids` — as the
/// fill job's fills are written ([`fill`]): `chunk` contacts at a time, each row read whole and
/// copied into only as it now stands (a field the operator filled meanwhile is theirs), all of it
/// in the history's run `run` ([`Source::ContestColumns`]), undone together, and
/// [`crate::logfill::CONTEST_COLUMNS_COPIED`] set with the last chunk. No upload stamp moves and
/// nothing is queued to a service: the contacts' ADIF carries the same tags and values as before.
/// How many contacts changed.
///
/// ⚠️ It reads the store and waits for it: call it on a thread of its own, with no lock held.
pub fn copy_contest_columns(
    engine: &Mutex<Engine>,
    ids: &[RecordId],
    run: &str,
    chunk: usize,
) -> Result<usize, String> {
    let pairs = |rows: &std::collections::HashMap<RecordId, Arc<QsoRecord>>, ids: &[RecordId]| {
        ids.iter()
            .filter_map(|id| {
                let row = rows.get(id)?;
                let copied = tempo_core::logbook::with_contest_columns_copied(row)?;
                Some((Arc::clone(row), Some(Arc::new(copied))))
            })
            .collect()
    };
    let meta = (crate::logfill::CONTEST_COLUMNS_COPIED, 1);
    let source = (Source::ContestColumns, run);
    in_chunks(engine, ids, |id| *id, pairs, meta, source, chunk)
}

/// The writing of [`fill`] and [`copy_contest_columns`]: `items` a `chunk` at a time, each chunk's
/// rows read whole with the Engine lock released and `pairs` made of them under it, every chunk
/// in the one history run `source` names, and `meta` set with the last chunk only once every
/// earlier one is on disk. How many contacts changed.
fn in_chunks<T>(
    engine: &Mutex<Engine>,
    items: &[T],
    id: impl Fn(&T) -> RecordId,
    pairs: impl Fn(&std::collections::HashMap<RecordId, Arc<QsoRecord>>, &[T]) -> Vec<MadeRow>,
    meta: (&'static str, i64),
    (source, run): (Source, &str),
    chunk: usize,
) -> Result<usize, String> {
    let chunks: Vec<&[T]> = if items.is_empty() {
        vec![&[]]
    } else {
        items.chunks(chunk).collect()
    };
    let last = chunks.len() - 1;
    let mut filled = 0;
    // The chunk made before the latest: in the store before the next is planned.
    let mut previous = Durability::default();
    for (k, chunk) in chunks.into_iter().enumerate() {
        if k == last {
            // `fill_ver` only once every earlier fill is on disk.
            previous.wait_stored(crate::logstore::DURABLE_WAIT)?;
        }
        let meta = if k == last { vec![meta] } else { Vec::new() };
        let ids: Vec<RecordId> = chunk.iter().map(&id).collect();
        let mut made = None;
        for _ in 0..PLANS {
            let plan = crate::engine::log_plan(engine);
            let rows = plan.rows(&ids)?;
            #[cfg(test)]
            tests::race();
            let pairs = pairs(&rows, chunk);
            let n = pairs.len();
            let (ok, durability) = engine_lock(engine).with_log_tickets(|e| {
                e.station_mut().origin = Some(crate::loghistory::Origin::in_run(source, run));
                let ok = e
                    .station_mut()
                    .commit_planned(
                        &plan,
                        station::fill_class(n),
                        pairs,
                        true,
                        meta.clone(),
                        "fill",
                    )
                    .is_ok();
                e.station_mut().origin = None;
                ok
            });
            if ok {
                made = Some((n, durability));
                break;
            }
        }
        let Some((n, durability)) = made else {
            return Err(station::LOG_BUSY.into());
        };
        filled += n;
        // The store's writer takes this chunk while the next is planned, and the one before it
        // is in the store first. Ahead of the writer — a few thousand rows a second — the chunks
        // would pile up in flight, and each commit and each plan's read looks through what is in
        // flight row by row: two chunks, never the whole job.
        previous.wait_stored(crate::logstore::DURABLE_WAIT)?;
        previous = durability;
    }
    Ok(filled)
}

/// ★ The Logbook's park-state check, as the operator ticked it: each contact still holding the
/// state the check listed takes its park's own ([`ParkStateChange`]), in one change, planned with
/// the Engine lock released and made under it. `places` places a park or summit ("US-ND"), and
/// is called with the lock released: a row is changed only while its park still names the state
/// the check showed ([`station::park_state_pairs`]). Nothing else about a contact moves, and
/// nothing goes to a connector: a corrected state is not a corrected call, and an edit re-uploads
/// only for a call (the operator's ruling of 2026-09-10). How many contacts took their park's
/// state: fewer than asked when one changed since the check listed it.
///
/// `Key`, not the `Upgrade` a fill is: it REPLACES a state, so the worked states it leaves are not
/// a superset of the ones before, and a fold kept on an earlier answer would credit the old state.
///
/// ⚠️ It reads the store: call it with no lock held.
pub fn park_states(
    engine: &Mutex<Engine>,
    changes: &[ParkStateChange],
    places: &dyn Fn(&str, &str) -> Vec<String>,
) -> (Result<usize, String>, Durability) {
    if changes.is_empty() {
        return (Ok(0), Durability::default());
    }
    let ids: Vec<RecordId> = changes.iter().map(|c| c.id).collect();
    for _ in 0..PLANS {
        let plan = crate::engine::log_plan(engine);
        let rows = match plan.rows(&ids) {
            Ok(rows) => rows,
            Err(e) => return (Err(e), Durability::default()),
        };
        let pairs = station::park_state_pairs(&rows, changes, places);
        let n = pairs.len();
        if n == 0 {
            return (Ok(0), Durability::default());
        }
        let (ok, durability) = engine_lock(engine).with_log_tickets(|e| {
            e.station_mut()
                .commit_planned(
                    &plan,
                    tempo_core::logbook::OpClass::Key,
                    pairs,
                    true,
                    Vec::new(),
                    "park_states",
                )
                .is_ok()
        });
        if ok {
            return (Ok(n), durability);
        }
    }
    (Err(station::LOG_BUSY.into()), Durability::default())
}

/// ★ The Logbook's eQSL sent-mark review as the operator ticked it, or its Undo: `change` made on
/// each contact `ids` names that still holds what the change takes ([`station::card_sent_pairs`]).
/// [`STAMP_CHUNK`] contacts to a change, as the "already uploaded" declaration is, since a log can
/// hold thousands of these marks: each chunk planned with the Engine lock released and made under
/// it, planned again while its contacts keep changing ([`PLANS`] plans, then it stops there), and
/// the next planned once it is in the store. Only the sent mark moves, and nothing goes to a
/// connector: a QSL mark is not a corrected call, and an edit re-uploads only for a call (the
/// operator's ruling of 2026-09-10). The contacts it changed, by id: fewer than `ids` when one no
/// longer holds what the change takes.
///
/// `Stamp`, as every QSL-sent mark is ([`LogOp::MarkQslSent`]): no fold reads it.
///
/// ⚠️ It reads the store: call it with no lock held.
pub fn card_sent_marks(
    engine: &Mutex<Engine>,
    ids: &[RecordId],
    change: station::CardSentChange,
) -> (Result<Vec<RecordId>, String>, Durability) {
    let (mut changed, mut durability) = (Vec::new(), Durability::default());
    for part in ids.chunks(STAMP_CHUNK) {
        let mut made = None;
        for _ in 0..PLANS {
            let plan = crate::engine::log_plan(engine);
            let found = match plan.rows(part) {
                Ok(found) => found,
                Err(e) => {
                    let why = card_sent_stopped(change, changed.len(), ids.len(), Some(e));
                    return (Err(why), durability);
                }
            };
            let rows: Vec<Arc<QsoRecord>> = part
                .iter()
                .filter_map(|id| found.get(id))
                .cloned()
                .collect();
            let pairs = station::card_sent_pairs(&rows, change);
            if pairs.is_empty() {
                made = Some((Vec::new(), Durability::default()));
                break;
            }
            let made_ids: Vec<RecordId> = pairs.iter().filter_map(|(row, _)| row.id).collect();
            let bulk = pairs.len() > tempo_core::logbook::writer::CHUNK_ROWS;
            let (ok, d) = engine_lock(engine).with_log_tickets(|e| {
                e.station_mut()
                    .commit_planned(
                        &plan,
                        tempo_core::logbook::OpClass::Stamp,
                        pairs,
                        bulk,
                        Vec::new(),
                        "eqsl sent marks",
                    )
                    .is_ok()
            });
            if ok {
                if d.turned_back(crate::logstore::DURABLE_WAIT) {
                    continue;
                }
                made = Some((made_ids, d));
                break;
            }
        }
        let Some((made_ids, d)) = made else {
            let why = card_sent_stopped(change, changed.len(), ids.len(), None);
            return (Err(why), durability);
        };
        changed.extend(made_ids);
        // The next chunk is planned once this one is in the store, as the declaration's is.
        let stored = d.wait_stored(crate::logstore::DURABLE_WAIT);
        durability = durability.and(d);
        if let Err(why) = stored {
            let why = card_sent_stopped(change, changed.len(), ids.len(), Some(why));
            return (Err(why), durability);
        }
    }
    (Ok(changed), durability)
}

/// What [`card_sent_marks`] answers when it stopped at a chunk: `why`, the store's words, `None` for
/// a chunk the log kept changing under (LogBusy). Before any chunk is made nothing has changed, and
/// it says what any change says; after, the chunks made stand, and it says how far it got.
fn card_sent_stopped(
    change: station::CardSentChange,
    done: usize,
    total: usize,
    why: Option<String>,
) -> String {
    let did = match change {
        station::CardSentChange::Clear { .. } => "cleared from",
        station::CardSentChange::Restore { .. } => "put back on",
    };
    match (done, why) {
        (0, None) => station::LOG_BUSY.into(),
        (0, Some(why)) => why,
        (_, None) => format!(
            "The QSL sent mark was {did} {done} of the {total} contacts, but the logbook kept \
             changing while the rest were being changed, so they were not. Try again to finish."
        ),
        (_, Some(why)) => format!(
            "The QSL sent mark was {did} {done} of the {total} contacts, but the rest could not \
             be changed: {why}. Try again to finish."
        ),
    }
}

/// ★ Logbook ▸ Check confirmations' changes, as the operator ticked them: each contact still
/// holding what its lines showed takes their change (`tempo_core::reconcile::check::uncheck`), a
/// confirmation taken off with the credit codes its line names, or LoTW's upload mark cleared, in
/// one change planned with the Engine lock released and made under it
/// ([`station::unchecked_pairs`]). A contact changed since the check is left as it is. Nothing
/// else about a contact moves, a paper card included, and nothing goes to a connector. How many
/// contacts changed: fewer than the lines name when one changed since the check listed it.
///
/// `Key` when a line takes a confirmation off, for the reason [`park_states`] is `Key`: it
/// REMOVES what a fold may have counted (a state or an entity's band slot confirmed), so the
/// confirmations left are not a superset of the ones before, and no fold may keep an answer from
/// before it. A change that only clears upload marks is a `Stamp`, as every upload mark is.
///
/// ⚠️ It reads the store: call it with no lock held.
pub fn confirmation_repairs(
    engine: &Mutex<Engine>,
    lines: &[tempo_core::reconcile::check::CheckLine],
) -> (Result<usize, String>, Durability) {
    use tempo_core::reconcile::check::Mark;
    if lines.is_empty() {
        return (Ok(0), Durability::default());
    }
    let class = if lines
        .iter()
        .any(|l| matches!(l.mark, Mark::Confirmation(_)))
    {
        tempo_core::logbook::OpClass::Key
    } else {
        tempo_core::logbook::OpClass::Stamp
    };
    let ids: Vec<RecordId> = lines.iter().filter_map(|l| l.contact.id).collect();
    for _ in 0..PLANS {
        let plan = crate::engine::log_plan(engine);
        let rows = match plan.rows(&ids) {
            Ok(rows) => rows,
            Err(e) => return (Err(e), Durability::default()),
        };
        #[cfg(test)]
        tests::race();
        let pairs = station::unchecked_pairs(&rows, lines);
        let n = pairs.len();
        if n == 0 {
            return (Ok(0), Durability::default());
        }
        let (ok, durability) = engine_lock(engine).with_log_tickets(|e| {
            e.station_mut()
                .commit_planned(
                    &plan,
                    class,
                    pairs,
                    true,
                    Vec::new(),
                    "confirmation_repairs",
                )
                .is_ok()
        });
        if ok {
            return (Ok(n), durability);
        }
    }
    (Err(station::LOG_BUSY.into()), Durability::default())
}

/// What Apply in Check confirmations made of one service's check ([`apply_confirmation_check`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServiceApplied {
    pub channel: tempo_core::reconcile::check::Channel,
    /// Contacts whose confirmation from this service was taken off.
    pub confirmations: usize,
    /// Contacts its download, merged, gave the confirmation they lacked.
    pub gained: usize,
}

/// What Apply in Check confirmations made ([`apply_confirmation_check`]).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ConfirmationsApplied {
    /// Each service checked, in the order its download was handed in.
    pub services: Vec<ServiceApplied>,
    /// Contacts whose LoTW upload mark was cleared.
    pub uploads: usize,
    /// The file holding the contacts about to change as they were, beside `log.adi`: an import
    /// of it puts each change back. `None` when no ticked contact still held what its line showed.
    pub before_file: Option<std::path::PathBuf>,
}

/// ★ Apply in Logbook ▸ Check confirmations: `lines` are the lines the operator ticked, each with
/// the contact as the check read it, and `downloads` are the downloads the check read, one per
/// service (LoTW's confirmations, eQSL's InBox, QRZ's book; the check holds them, and nothing else
/// does). In this order, each step only once the one before it is made:
///
/// 1. **The before-file**: each contact a ticked line will change, as it is now, written to a new
///    file beside `log.adi` ([`before_file_name`]) and flushed to disk before anything changes.
///    An ADIF import of it puts every change back: the import matches each contact on its exact
///    call, band, mode and second, and adds back what the change took off (a confirmation, its
///    codes, an upload mark), which is all an import does. Not written, nothing changes.
/// 2. **The gains**: each download merged ([`merged_for_check`]), so each contact it confirms that
///    lacks the confirmation gains it. No sync cursor moves. An import does not undo these: they
///    are the services' own confirmations of those contacts.
/// 3. **The confirmations** the ticked lines take off, one service after another
///    ([`confirmation_repairs`], `Key`). A contact's lines of different services each still apply
///    once another has gone first (`tempo_core::reconcile::check::uncheck`).
/// 4. **The upload marks** the ticked lines clear ([`confirmation_repairs`], `Stamp`): those
///    contacts are owed to LoTW again, and go in the operator's next upload.
///
/// Nothing is uploaded and no connector is called. What it made, and the durability of every
/// change it made, for the command to wait on with no lock held.
///
/// ⚠️ It reads the store and writes a file: call it with no lock held.
pub fn apply_confirmation_check(
    engine: &Mutex<Engine>,
    downloads: &[(tempo_core::reconcile::check::Channel, String)],
    lines: &[tempo_core::reconcile::check::CheckLine],
    now_unix: u64,
) -> (Result<ConfirmationsApplied, String>, Durability) {
    use tempo_core::reconcile::check::{CheckLine, Mark};
    let before_file = match write_before_file(engine, lines, now_unix) {
        Ok(file) => file,
        Err(e) => return (Err(e), Durability::default()),
    };
    let mut durability = Durability::default();
    let mut services = Vec::new();
    for (channel, text) in downloads {
        match made_again(|| merged_for_check(engine, *channel, text), &mut durability) {
            Ok(gained) => services.push(ServiceApplied {
                channel: *channel,
                confirmations: 0,
                gained,
            }),
            Err(e) => return (Err(e), durability),
        }
    }
    let marked = |mark: Mark| -> Vec<CheckLine> {
        lines.iter().filter(|l| l.mark == mark).cloned().collect()
    };
    for service in &mut services {
        let taken_off = marked(Mark::Confirmation(service.channel));
        match made_again(|| confirmation_repairs(engine, &taken_off), &mut durability) {
            Ok(made) => service.confirmations = made,
            Err(e) => return (Err(e), durability),
        }
    }
    let cleared = marked(Mark::LotwUpload);
    let uploads = match made_again(|| confirmation_repairs(engine, &cleared), &mut durability) {
        Ok(made) => made,
        Err(e) => return (Err(e), durability),
    };
    (
        Ok(ConfirmationsApplied {
            services,
            uploads,
            before_file,
        }),
        durability,
    )
}

/// One of Apply's changes, made again while the store turns it back ([`until_written`]), its
/// durability added to `durability`. How many contacts it changed or gained; a change the store
/// turned back every time is `LogBusy`.
fn made_again(
    make: impl FnMut() -> (Result<usize, String>, Durability),
    durability: &mut Durability,
) -> Result<usize, String> {
    let (made, d) = until_written(make);
    let busy = d.turned_back(crate::logstore::DURABLE_WAIT);
    *durability = std::mem::take(durability).and(d);
    let made = made?;
    if busy {
        return Err(station::LOG_BUSY.into());
    }
    Ok(made)
}

/// Step 2 of [`apply_confirmation_check`] for one service: its download merged for the gains,
/// planned with the Engine lock released. LoTW's and eQSL's are merged as their syncs merge them,
/// and record Settings' last-sync summary as those do ([`merge_lotw_report`],
/// [`merge_eqsl_report`]). QRZ's book gives only QRZ's own confirmation
/// ([`station::plan_qrz_gains`]): Sync from QRZ also adds the contacts the book holds that the log
/// lacks, which is no gain this check showed, nor its summary a sync's. How many contacts gained
/// the service's confirmation.
fn merged_for_check(
    engine: &Mutex<Engine>,
    channel: tempo_core::reconcile::check::Channel,
    text: &str,
) -> (Result<usize, String>, Durability) {
    use tempo_core::reconcile::check::Channel;
    /// A plan, and how many contacts it gives `channel`'s confirmation.
    fn gaining<R>(
        planned: Result<(R, station::Planned), String>,
        channel: Channel,
    ) -> Result<((R, usize), station::Planned), String> {
        let (out, planned) = planned?;
        let gained = planned.gained(channel);
        Ok(((out, gained), planned))
    }
    match channel {
        Channel::Lotw => {
            let call = settings_call(engine);
            bulk(
                engine,
                "merge_lotw_report",
                |plan| gaining(station::plan_lotw_report(plan, text, Some(&call)), channel),
                |e, (summary, gained)| {
                    e.station_mut().last_lotw_reconcile = Some(summary);
                    gained
                },
            )
        }
        Channel::Eqsl => bulk(
            engine,
            "merge_eqsl_report",
            |plan| gaining(station::plan_report(plan, text), channel),
            |e, (summary, gained)| {
                e.station_mut().last_eqsl_reconcile = Some(summary);
                gained
            },
        ),
        Channel::Qrz => bulk(
            engine,
            "gain_qrz_confirmations",
            |plan| gaining(station::plan_qrz_gains(plan, text), channel),
            |_, ((), gained)| gained,
        ),
    }
}

/// The before-file's name for an Apply made at `now_unix`: `log.adi`'s folder holds it, under a
/// name of its own that says what it is and when, which Import ADIF's picker shows (`.adi`).
pub fn before_file_name(now_unix: u64) -> String {
    let (y, mo, d, h, mi, s) = tempo_core::logbook::datetime_utc(now_unix);
    format!("confirmations-before-check-{y:04}{mo:02}{d:02}-{h:02}{mi:02}{s:02}Z.adi")
}

/// Step 1 of [`apply_confirmation_check`]: each contact a ticked line will change, read from the
/// store as it is now, written as the operator's own ADIF
/// ([`tempo_core::logbook::adif_record_own_log`]) to a new file beside `log.adi`, and flushed to
/// disk. Never over an existing file: a second Apply in the same second takes the next free name.
/// `None` when no contact will change.
fn write_before_file(
    engine: &Mutex<Engine>,
    lines: &[tempo_core::reconcile::check::CheckLine],
    now_unix: u64,
) -> Result<Option<std::path::PathBuf>, String> {
    use std::io::Write;
    let ids: Vec<RecordId> = lines.iter().filter_map(|l| l.contact.id).collect();
    let plan = crate::engine::log_plan(engine);
    let rows = plan.rows(&ids)?;
    let changing = station::unchecked_pairs(&rows, lines);
    if changing.is_empty() {
        return Ok(None);
    }
    let log = engine_lock(engine)
        .log_path()
        .map(std::path::Path::to_path_buf);
    let folder = log.as_deref().and_then(std::path::Path::parent).ok_or(
        "The logbook has no folder to keep a copy of these contacts in, so nothing changed.",
    )?;
    let mut text = tempo_core::logbook::adif_header();
    for (before, _) in &changing {
        text.push_str(&tempo_core::logbook::adif_record_own_log(before));
    }
    let name = before_file_name(now_unix);
    let stem = name.trim_end_matches(".adi");
    let unsaved = |e: std::io::Error| {
        format!("A copy of these contacts could not be saved, so nothing changed: {e}")
    };
    let mut n = 1;
    let (path, mut file) = loop {
        let path = match n {
            1 => folder.join(&name),
            n => folder.join(format!("{stem}-{n}.adi")),
        };
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(file) => break (path, file),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => n += 1,
            Err(e) => return Err(unsaved(e)),
        }
    };
    file.write_all(text.as_bytes()).map_err(unsaved)?;
    file.sync_all().map_err(unsaved)?;
    // The folder's entry too, so the file survives a power cut the change after it survives.
    #[cfg(unix)]
    if let Ok(dir) = std::fs::File::open(folder) {
        let _ = dir.sync_all();
    }
    Ok(Some(path))
}

#[cfg(test)]
pub(crate) mod tests;

#[cfg(test)]
mod import_tests;
