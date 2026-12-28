//! SPEC-2 v3 C19 Part B's proofs for the write path as a command makes it: planned with the
//! Engine lock released, made under it — and the FT auto-log, which reads nothing at all.

use super::*;
use crate::dto::Tier;
use crate::engine::{engine_lock, LogWriteOutcome};
use crate::logstore::tests::{
    engine_on_store, eventually, flush, id_at, legacy_log, qso, same_log, stored, Dir,
};
use crate::logstore::DURABLE_WAIT;
use crate::stage1_tests::{lotw_fingerprint, Stage1};
use crate::station::StationKeys;
use crate::test_util::StoredLog;
use std::cell::{Cell, RefCell};
use std::collections::HashSet;
use std::rc::Rc;
use std::time::{Duration, Instant};
use tempo_core::logbook::hot::HotIndex;
use tempo_core::logbook::sqlite::{LogDb, WriteHold};
use tempo_core::logbook::{
    adif_header, adif_record, LogOp, Logbook, QsoRecord, UploadDetail, UploadOutcome,
};

thread_local! {
    // A writer racing the planned changes made on this thread: run by `change_row` after its
    // plan's read, with no lock held, before the change is made. (A plain comment: a doc comment
    // cannot attach through `thread_local!`.)
    static RACE: RefCell<Option<Box<dyn FnMut()>>> = const { RefCell::new(None) };
}

/// `change_row`'s seam: the racing writer, if a test set one. Taken out while it runs, so a
/// racing writer that plans a change of its own does not race itself.
pub(super) fn race() {
    let hook = RACE.with(|r| r.borrow_mut().take());
    if let Some(mut hook) = hook {
        hook();
        RACE.with(|r| *r.borrow_mut() = Some(hook));
    }
}

/// Run `f` with `hook` racing every change planned on this thread.
pub(crate) fn racing<T>(hook: impl FnMut() + 'static, f: impl FnOnce() -> T) -> T {
    RACE.with(|r| *r.borrow_mut() = Some(Box::new(hook)));
    let out = f();
    RACE.with(|r| *r.borrow_mut() = None);
    out
}

/// A connector's stamp, as another writer on the log makes it.
fn qrz_stamp(id: RecordId, when_unix: i64) -> LogOp {
    LogOp::Stamp {
        id,
        service: UploadService::Qrz,
        status: UploadStatus {
            outcome: UploadOutcome::Accepted,
            when_unix,
            detail: None,
        },
    }
}

/// The paper card, as the operator marks it — the change the tests plan.
fn card(id: RecordId) -> LogOp {
    qsl_card(id, true)
}

/// The row `id` as the store holds it.
fn stored_row(d: &Dir, id: RecordId) -> QsoRecord {
    stored(d)
        .into_iter()
        .find(|r| r.id == Some(id))
        .expect("the row is in the store")
}

/// A shared engine on the store of `d`, holding `n` contacts.
fn shared(d: &Dir, n: usize) -> Arc<Mutex<Engine>> {
    std::fs::write(d.log(), legacy_log(n)).unwrap();
    let e = engine_on_store(d);
    flush(&e);
    Arc::new(Mutex::new(e))
}

/// ★ THE PRECONDITION, AGAINST ANOTHER WRITER IN THIS PROCESS (SPEC-2 v3 §4.6). The row changes
/// between the plan's read and the commit — a connector's stamp lands in exactly that window —
/// so the commit refuses the plan and plans again, on the row as it now stands: BOTH changes
/// stand. A commit that made the first plan anyway would have written the card over a row
/// without the stamp, and the stamp would be gone (a lost update).
#[test]
fn a_row_another_writer_changes_under_the_plan_is_planned_again_and_both_changes_stand() {
    let d = Dir::new("race-once");
    let engine = shared(&d, 6);
    let id = id_at(&*engine, 3);
    let plans = Rc::new(Cell::new(0usize));
    let hook = {
        let (engine, plans) = (Arc::clone(&engine), Rc::clone(&plans));
        move || {
            plans.set(plans.get() + 1);
            if plans.get() == 1 {
                let (made, _) = change_ops(&engine, id, None, &[qrz_stamp(id, 7)], "theirs");
                assert!(matches!(made, Ok(Ok(_))), "their stamp is made");
            }
        }
    };
    let (made, durability) = racing(hook, || change_ops(&engine, id, None, &[card(id)], "ours"));
    assert!(matches!(made, Ok(Ok(_))), "ours is made: {made:?}");
    assert_eq!(
        plans.get(),
        2,
        "planned twice: the first plan read a row that then changed"
    );
    durability.wait(DURABLE_WAIT).expect("on disk");
    let row = stored_row(&d, id);
    assert!(row.qsl_rcvd.card, "our card");
    assert_eq!(
        row.upload.qrz.map(|s| s.when_unix),
        Some(7),
        "and their stamp, which a commit of the first plan would have written over"
    );
}

/// ★ ON THE 1.13 PATH, A `log.adi` TAKEN IN UNDER A PLAN IS PLANNED AGAIN, NOT WRITTEN OVER
/// (SPEC-2 v3 C19 Part C with Part B). Another computer on the shared `log.adi` confirms a contact
/// through LoTW — 1.13's own report merge and save, as a second Nexus on the folder runs them —
/// and the freshness poll takes that file in, between our plan's read of the contact and the
/// commit of our change to it. The commit plans again on the contact as it now stands, so the
/// confirmation and our paper card both stand: in the log, and in `log.adi`, this path's home. A
/// commit of the first plan would write the contact back without the confirmation. The store is
/// the 1.13 path's, in memory: no other process ever commits to it, so a check on another
/// window's commits cannot see this.
#[test]
fn a_log_adi_taken_in_under_a_plan_on_the_1_13_path_is_planned_again() {
    let d = Dir::new("take-in-under-plan");
    std::fs::write(d.log(), legacy_log(6)).unwrap();
    let mut e = Engine::new("K2DEF", "FN31", 0);
    e.set_log_path(d.log());
    assert!(e.log_on_file(), "premise: the 1.13 path");
    let engine = Arc::new(Mutex::new(e));
    let id = id_at(&*engine, 3);
    let plans = Rc::new(Cell::new(0usize));
    let hook = {
        let (engine, plans, path) = (Arc::clone(&engine), Rc::clone(&plans), d.log());
        move || {
            plans.set(plans.get() + 1);
            if plans.get() != 1 {
                return;
            }
            let mut other = tempo_core::logbook::Logbook::load(&path);
            let row = other
                .records()
                .iter()
                .find(|r| r.id == Some(id))
                .map(|r| QsoRecord::clone(r))
                .expect("the other computer holds the contact");
            let report =
                tempo_core::logbook::adif_record(&row).replace("<EOR>", "<LOTW_QSL_RCVD:1>Y<EOR>");
            let _ = other.merge_report(&report);
            other.save(&path).unwrap();
            assert!(
                crate::engine::sync_shared_log(&engine),
                "premise: the freshness poll takes the file in"
            );
        }
    };
    let (made, durability) = racing(hook, || change_ops(&engine, id, None, &[card(id)], "ours"));
    assert!(matches!(made, Ok(Ok(_))), "ours is made: {made:?}");
    assert_eq!(
        plans.get(),
        2,
        "planned again: the first plan read the contact before the take-in changed it"
    );
    durability.wait(DURABLE_WAIT).expect("in log.adi");
    let held = engine
        .stored_records()
        .into_iter()
        .find(|r| r.id == Some(id))
        .expect("held");
    assert!(
        held.qsl_rcvd.card && held.qsl_rcvd.lotw,
        "both stand in the log: {:?}",
        held.qsl_rcvd
    );
    let on_disk = tempo_core::logbook::Logbook::load(&d.log());
    let row = on_disk
        .records()
        .iter()
        .find(|r| r.id == Some(id))
        .expect("in log.adi");
    assert!(
        row.qsl_rcvd.card && row.qsl_rcvd.lotw,
        "and in log.adi: {:?}",
        row.qsl_rcvd
    );
}

/// ★ `LogBusy` (SPEC-1 v2 R5): a row that changes under EVERY plan is refused after
/// [`PLANS`] of them, and nothing of ours is written — the racing writer's changes all stand.
#[test]
fn a_row_that_keeps_changing_answers_log_busy_and_changes_nothing() {
    let d = Dir::new("race-always");
    let engine = shared(&d, 6);
    let id = id_at(&*engine, 2);
    let plans = Rc::new(Cell::new(0i64));
    let hook = {
        let (engine, plans) = (Arc::clone(&engine), Rc::clone(&plans));
        move || {
            plans.set(plans.get() + 1);
            let (made, _) = change_ops(&engine, id, None, &[qrz_stamp(id, plans.get())], "theirs");
            assert!(matches!(made, Ok(Ok(_))), "their stamp is made");
        }
    };
    let (made, durability) = racing(hook, || change_ops(&engine, id, None, &[card(id)], "ours"));
    assert!(
        matches!(made, Ok(Err(RowRefusal::Busy))),
        "refused as LogBusy: {made:?}"
    );
    assert_eq!(
        plans.get(),
        PLANS as i64,
        "planned {PLANS} times, and then refused"
    );
    assert!(durability.is_empty(), "nothing of ours to wait for");
    flush(&engine_lock(&engine));
    let row = stored_row(&d, id);
    assert!(!row.qsl_rcvd.card, "our card was never made");
    assert_eq!(
        row.upload.qrz.map(|s| s.when_unix),
        Some(PLANS as i64),
        "every one of their stamps was"
    );
}

/// Another window — a second engine on the same data folder — changes the row between the plan
/// and the commit. Its commit reaches this window's store at once and this window's memory only
/// when it is taken in; the commit takes it in, sees the row it planned on is not the row now,
/// and plans again. Both changes stand.
#[test]
fn another_windows_change_under_the_plan_is_planned_again() {
    let d = Dir::new("race-window");
    let a = shared(&d, 6);
    let b = Arc::new(Mutex::new(engine_on_store(&d)));
    let id = id_at(&*a, 4);
    let plans = Rc::new(Cell::new(0usize));
    let hook = {
        let (a, b, plans) = (Arc::clone(&a), Arc::clone(&b), Rc::clone(&plans));
        move || {
            plans.set(plans.get() + 1);
            if plans.get() == 1 {
                let (made, _) = change_ops(&b, id, None, &[qrz_stamp(id, 9)], "window B");
                assert!(matches!(made, Ok(Ok(_))), "B's stamp is made");
                flush(&engine_lock(&b));
                assert!(
                    eventually(|| engine_lock(&a).log_store_foreign_pending()),
                    "A's writer sees B's commit"
                );
            }
        }
    };
    let (made, durability) = racing(hook, || change_ops(&a, id, None, &[card(id)], "window A"));
    assert!(matches!(made, Ok(Ok(_))), "{made:?}");
    assert_eq!(plans.get(), 2, "planned again after B's change to the row");
    durability.wait(DURABLE_WAIT).expect("on disk");
    let row = stored_row(&d, id);
    assert!(row.qsl_rcvd.card, "A's card");
    assert_eq!(
        row.upload.qrz.map(|s| s.when_unix),
        Some(9),
        "and B's stamp"
    );
}

/// Flag (b), the operator's rule (SPEC-2 v3 C19, Q2 (a)): another window's commit since a plan
/// was taken plans the change again, even one to ANOTHER row — the second plan's read is the
/// store's word, and nothing is ever written over. That second plan takes the other window's
/// commit in first, off the lock ([`crate::engine::log_plan`]), and the change is made; both
/// stand. (Before the cut a commit to another row cost no second plan: the commit compared the
/// rows it read with the log in memory, which is gone.)
#[test]
fn another_windows_change_to_another_row_plans_again_and_both_stand() {
    let d = Dir::new("race-window-other");
    let a = shared(&d, 6);
    let b = Arc::new(Mutex::new(engine_on_store(&d)));
    let (id, other) = (id_at(&*a, 4), id_at(&*a, 1));
    let plans = Rc::new(Cell::new(0usize));
    let hook = {
        let (a, b, plans) = (Arc::clone(&a), Arc::clone(&b), Rc::clone(&plans));
        move || {
            plans.set(plans.get() + 1);
            if plans.get() == 1 {
                let (made, _) = change_ops(&b, other, None, &[qrz_stamp(other, 9)], "window B");
                assert!(matches!(made, Ok(Ok(_))), "B's stamp is made");
                flush(&engine_lock(&b));
                assert!(
                    eventually(|| engine_lock(&a).log_store_foreign_pending()),
                    "A's writer sees B's commit"
                );
            }
        }
    };
    let (made, durability) = racing(hook, || change_ops(&a, id, None, &[card(id)], "window A"));
    assert!(matches!(made, Ok(Ok(_))), "{made:?}");
    assert_eq!(
        plans.get(),
        2,
        "planned again: another window committed after the plan was taken"
    );
    durability.wait(DURABLE_WAIT).expect("on disk");
    assert!(stored_row(&d, id).qsl_rcvd.card, "A's card");
    assert_eq!(
        stored_row(&d, other).upload.qrz.map(|s| s.when_unix),
        Some(9),
        "B's stamp on its row"
    );
    assert!(
        !engine_lock(&a).log_store_foreign_pending(),
        "and A took B's commit in, off the lock, before its second plan"
    );
}

// ── another window's commit this window has not counted yet ────────────────────
//
// The two tests above let window A commit only once A's writer has counted B's commit. These do
// not: B commits inside A's plan-to-commit gap and A commits at once, before its writer's next
// look (`FOREIGN_POLL`), so the count the commit check compares has not moved. Only the store,
// checking each row as it writes it, can see B's change there. A command waits for its change and
// makes it again when the store turns it back ([`until_written`]); the upload worker does not.

/// Wait until `e`'s changes are committed: the writer alone, not the `log.adi` mirror behind it,
/// so the racing window's commit lands as close to the plan it races as a real one would.
fn committed(e: &Engine) {
    e.log_store_writer().flush(DURABLE_WAIT).expect("committed");
}

/// ⛔ ANOTHER WINDOW'S STAMP, MADE UNDER THE PLAN, IS NOT WRITTEN OVER. Window B stamps a contact
/// between window A's plan and A's commit. The store turns A's change back, A plans it again on
/// the row as it now stands, and both stand. (Before the store checked the rows it writes, A wrote
/// the row as it had read it, and B's stamp was gone: 10 runs out of 10.)
#[test]
fn another_windows_stamp_made_under_the_plan_is_not_written_over() {
    let d = Dir::new("cas-stamp");
    let a = shared(&d, 6);
    let b = Arc::new(Mutex::new(engine_on_store(&d)));
    let id = id_at(&*a, 4);
    let plans = Rc::new(Cell::new(0usize));
    let hook = {
        let (b, plans) = (Arc::clone(&b), Rc::clone(&plans));
        move || {
            plans.set(plans.get() + 1);
            if plans.get() == 1 {
                let (made, _) = change_ops(&b, id, None, &[qrz_stamp(id, 9)], "window B");
                assert!(matches!(made, Ok(Ok(_))), "B's stamp is made");
                committed(&engine_lock(&b));
            }
        }
    };
    let (made, durability) = racing(hook, || {
        until_written(|| change_ops(&a, id, None, &[card(id)], "window A"))
    });
    assert!(matches!(made, Ok(Ok(_))), "A's card is made: {made:?}");
    durability.wait(DURABLE_WAIT).expect("on disk");
    let row = stored_row(&d, id);
    assert_eq!(
        row.upload.qrz.map(|s| s.when_unix),
        Some(9),
        "B's stamp stands"
    );
    assert!(row.qsl_rcvd.card, "and A's card with it");
    assert_eq!(plans.get(), 2, "A's change was planned again");
}

/// ⛔ A CONTACT ANOTHER WINDOW DELETED UNDER THE PLAN STAYS DELETED. Window B deletes the contact
/// window A is changing, between A's plan and A's commit. The store turns A's change back, and A's
/// change, planned again, finds the contact gone and says so. (Before: A wrote the row as it had
/// read it, and the deleted contact was back in the store with A's card on it: 11 runs out of 11.)
#[test]
fn a_contact_another_window_deleted_under_the_plan_stays_deleted() {
    let d = Dir::new("cas-delete");
    let a = shared(&d, 6);
    let mut b = engine_on_store(&d);
    let id = id_at(&*a, 4);
    let plans = Rc::new(Cell::new(0usize));
    let hook = {
        let plans = Rc::clone(&plans);
        move || {
            plans.set(plans.get() + 1);
            if plans.get() == 1 {
                assert!(b.delete_qso(id), "B deletes the contact");
                committed(&b);
            }
        }
    };
    let (made, _) = racing(hook, || {
        until_written(|| change_ops(&a, id, None, &[card(id)], "window A"))
    });
    flush(&engine_lock(&a));
    assert_eq!(
        stored_row_opt(&d, id),
        None,
        "the contact B deleted stays deleted"
    );
    assert!(
        matches!(made, Ok(Err(RowRefusal::Gone))),
        "and A's change finds it gone: {made:?}"
    );
}

/// ⛔ A BACKGROUND STAMP PLANNED BEFORE ANOTHER WINDOW'S EDIT DOES NOT UNDO THE EDIT. The upload
/// worker's stamp does not wait for the disk, so a stamp the store turns back is simply not made,
/// and the next push stamps the contact again: the edit, the operator's own data, stands, and the
/// stamp lands on top of it. (Before: the stamp wrote the row as the worker had read it, and the
/// edit was gone.)
#[test]
fn a_background_stamp_planned_before_another_windows_edit_does_not_undo_it() {
    let d = Dir::new("cas-edit");
    let a = shared(&d, 6);
    let mut b = engine_on_store(&d);
    let id = id_at(&*a, 4);
    let pushed = row_at(&a, 4);
    let plans = Rc::new(Cell::new(0usize));
    let hook = {
        let (plans, pushed) = (Rc::clone(&plans), pushed.clone());
        move || {
            plans.set(plans.get() + 1);
            if plans.get() == 1 {
                let mut edited = pushed.clone();
                edited.comment = Some("from window B".into());
                assert!(b.update_qso(id, edited), "B edits the contact");
                committed(&b);
            }
        }
    };
    let status = UploadStatus {
        outcome: UploadOutcome::Accepted,
        when_unix: 7,
        detail: None,
    };
    let (stamped, _) = racing(hook, || {
        stamp_push(&a, &pushed, UploadService::Qrz, status.clone())
    });
    assert!(
        stamped,
        "premise: the worker made its stamp, and does not wait for it"
    );
    flush(&engine_lock(&a));
    assert_eq!(
        stored_row(&d, id).comment.as_deref(),
        Some("from window B"),
        "B's edit stands"
    );
    let (stamped, durability) = stamp_push(&a, &pushed, UploadService::Qrz, status);
    assert!(stamped, "the next push stamps the contact again");
    durability.wait(DURABLE_WAIT).expect("on disk");
    let row = stored_row(&d, id);
    assert_eq!(
        row.comment.as_deref(),
        Some("from window B"),
        "B's edit still stands"
    );
    assert_eq!(
        row.upload.qrz.map(|s| s.when_unix),
        Some(7),
        "with the stamp on top of it"
    );
}

/// ⛔ A LOTW MERGE PLANNED BEFORE ANOTHER WINDOW'S CARD KEEPS THE CARD — a merge of more contacts
/// than the store writes in one transaction. The chunk holding the contact B changed is turned
/// back, the merge is planned again on the log as it now stands, and it lands its confirmations
/// on top: the chunk before it is already in and changes nothing the second time. (Before: the
/// merge wrote the row as it had read it, and B's card was gone.)
#[test]
fn a_lotw_merge_planned_before_another_windows_card_keeps_the_card() {
    let n = tempo_core::logbook::writer::CHUNK_ROWS + 44;
    let d = Dir::new("cas-merge");
    let a = shared(&d, n);
    let mut b = engine_on_store(&d);
    // The last contact, in the merge's second chunk.
    let id = id_at(&*a, n - 1);
    let text: String = (0..n)
        .map(|at| adif_record(&row_at(&a, at)).replace("<EOR>", "<LOTW_QSL_RCVD:1>Y<EOR>"))
        .collect();
    let plans = Rc::new(Cell::new(0usize));
    let hook = {
        let plans = Rc::clone(&plans);
        move || {
            plans.set(plans.get() + 1);
            if plans.get() == 1 {
                assert!(b.mark_qsl_card(id, true), "B marks the card");
                committed(&b);
            }
        }
    };
    let (made, durability) = racing(hook, || until_written(|| merge_lotw_report(&a, &text)));
    assert!(made.is_ok(), "the merge is made: {made:?}");
    durability.wait(DURABLE_WAIT).expect("on disk");
    let rows = stored(&d);
    let row = rows
        .iter()
        .find(|r| r.id == Some(id))
        .expect("the contact is stored");
    assert!(row.qsl_rcvd.card, "B's card stands");
    assert!(
        rows.iter().all(|r| r.qsl_rcvd.lotw),
        "and every contact carries the merge's confirmation"
    );
    assert_eq!(plans.get(), 2, "the merge was planned again");
}

// ── each path that plans a change and then makes it ────────────────────────────

/// A hook for [`racing`]: at the first plan, window `b` makes `change` and has it committed; every
/// plan is counted in `plans`.
fn b_changes_first(
    mut b: Engine,
    plans: &Rc<Cell<usize>>,
    mut change: impl FnMut(&mut Engine) + 'static,
) -> impl FnMut() + 'static {
    let plans = Rc::clone(plans);
    move || {
        plans.set(plans.get() + 1);
        if plans.get() == 1 {
            change(&mut b);
            committed(&b);
        }
    }
}

/// Window B's QRZ stamp on the contact `row`.
fn b_stamps(row: QsoRecord) -> impl FnMut(&mut Engine) + 'static {
    move |b| {
        assert!(
            b.stamp_qrz_upload(&row, UploadOutcome::Accepted, 9, None),
            "B's stamp is made"
        );
    }
}

/// ⛔ THE LOGBOOK FORM'S EDIT, PLANNED BEFORE ANOTHER WINDOW'S STAMP, LANDS ON TOP OF IT. A stamp
/// changes nothing the form edits, so the edit is still the one the operator made: made again on
/// the stamped row, and both stand.
#[test]
fn an_edit_planned_before_another_windows_stamp_lands_on_top_of_it() {
    let d = Dir::new("cas-form");
    let a = shared(&d, 6);
    let id = id_at(&*a, 4);
    let row = row_at(&a, 4);
    let key = QsoEdit::project(&row).key();
    let mut edit = QsoEdit::project(&row);
    edit.comment = Some("from window A".into());
    let plans = Rc::new(Cell::new(0usize));
    let hook = b_changes_first(engine_on_store(&d), &plans, b_stamps(row));
    let (made, durability) = racing(hook, || until_written(|| edit_row(&a, id, &key, &edit)));
    assert!(matches!(made, Ok(Ok(_))), "A's edit is made: {made:?}");
    durability.wait(DURABLE_WAIT).expect("on disk");
    let row = stored_row(&d, id);
    assert_eq!(row.comment.as_deref(), Some("from window A"), "A's edit");
    assert!(row.upload.qrz.is_some(), "and B's stamp");
    assert_eq!(plans.get(), 2, "the edit was made again");
}

/// ⛔ THE FORM'S EDIT, PLANNED BEFORE ANOTHER WINDOW EDITED THE SAME CONTACT, IS NOT MADE: the
/// contact is no longer the one the operator was editing, and the answer shows it as it now stands
/// ([`RowRefusal::Changed`]). The other window's edit stands.
#[test]
fn an_edit_planned_before_another_windows_edit_answers_changed() {
    let d = Dir::new("cas-form-both");
    let a = shared(&d, 6);
    let id = id_at(&*a, 4);
    let row = row_at(&a, 4);
    let key = QsoEdit::project(&row).key();
    let mut edit = QsoEdit::project(&row);
    edit.comment = Some("from window A".into());
    let theirs = {
        let mut r = row.clone();
        r.comment = Some("from window B".into());
        r
    };
    let plans = Rc::new(Cell::new(0usize));
    let hook = b_changes_first(engine_on_store(&d), &plans, move |b| {
        assert!(b.update_qso(id, theirs.clone()), "B edits the contact");
    });
    let (made, _) = racing(hook, || until_written(|| edit_row(&a, id, &key, &edit)));
    assert!(
        matches!(&made, Ok(Err(RowRefusal::Changed(now))) if now.comment.as_deref() == Some("from window B")),
        "A's edit answers Changed, with the contact as it now stands: {made:?}"
    );
    flush(&engine_lock(&a));
    assert_eq!(
        stored_row(&d, id).comment.as_deref(),
        Some("from window B"),
        "B's edit stands"
    );
}

/// ⛔ A QSL-SENT MARK PLANNED BEFORE ANOTHER WINDOW'S STAMP IS MADE AGAIN ON TOP OF IT.
#[test]
fn a_qsl_sent_mark_planned_before_another_windows_stamp_keeps_it() {
    let d = Dir::new("cas-sent");
    let a = shared(&d, 6);
    let id = id_at(&*a, 4);
    let plans = Rc::new(Cell::new(0usize));
    let hook = b_changes_first(engine_on_store(&d), &plans, b_stamps(row_at(&a, 4)));
    let via = Some(tempo_core::logbook::QslVia::Bureau);
    let (made, durability) = racing(hook, || {
        until_written(|| change_ops(&a, id, None, &[qsl_sent(id, via)], "sent"))
    });
    assert!(matches!(made, Ok(Ok(_))), "{made:?}");
    durability.wait(DURABLE_WAIT).expect("on disk");
    let row = stored_row(&d, id);
    assert!(row.qsl_sent.sent, "A's QSL-sent mark");
    assert!(row.upload.qrz.is_some(), "and B's stamp");
    assert_eq!(plans.get(), 2, "made again");
}

/// ⛔ A SATELLITE TAG PLANNED BEFORE ANOTHER WINDOW'S PAPER CARD IS MADE AGAIN ON TOP OF IT.
#[test]
fn a_satellite_tag_planned_before_another_windows_card_keeps_it() {
    let d = Dir::new("cas-sat");
    let a = shared(&d, 6);
    let id = id_at(&*a, 4);
    let plans = Rc::new(Cell::new(0usize));
    let hook = b_changes_first(engine_on_store(&d), &plans, move |b| {
        assert!(b.mark_qsl_card(id, true), "B marks the card");
    });
    let tag = LogOp::SetSatTag {
        id,
        sat_name: Some("RS-44".into()),
    };
    let (made, durability) = racing(hook, || {
        until_written(|| change_ops(&a, id, None, std::slice::from_ref(&tag), "sat"))
    });
    assert!(matches!(made, Ok(Ok(_))), "{made:?}");
    durability.wait(DURABLE_WAIT).expect("on disk");
    let row = stored_row(&d, id);
    assert_eq!(row.sat_name.as_deref(), Some("RS-44"), "A's tag");
    assert!(row.qsl_rcvd.card, "and B's card");
    assert_eq!(plans.get(), 2, "made again");
}

/// ⛔ A DELETE PLANNED BEFORE ANOTHER WINDOW EDITED THE CONTACT DOES NOT THROW THE EDIT AWAY. The
/// delete names the version the operator saw (its edit key, as every delete from the Logbook
/// does); made again, it finds the contact changed and answers so, and the contact stays with the
/// other window's edit.
#[test]
fn a_delete_planned_before_another_windows_edit_answers_changed() {
    let d = Dir::new("cas-del-edit");
    let a = shared(&d, 6);
    let id = id_at(&*a, 4);
    let row = row_at(&a, 4);
    let key = QsoEdit::project(&row).key();
    let theirs = {
        let mut r = row.clone();
        r.comment = Some("from window B".into());
        r
    };
    let plans = Rc::new(Cell::new(0usize));
    let hook = b_changes_first(engine_on_store(&d), &plans, move |b| {
        assert!(b.update_qso(id, theirs.clone()), "B edits the contact");
    });
    let (made, _) = racing(hook, || {
        until_written(|| change_ops(&a, id, Some(&key), &[LogOp::Delete(id)], "delete"))
    });
    assert!(
        matches!(made, Ok(Err(RowRefusal::Changed(_)))),
        "A's delete answers Changed: {made:?}"
    );
    flush(&engine_lock(&a));
    assert_eq!(
        stored_row_opt(&d, id).and_then(|r| r.comment),
        Some("from window B".to_string()),
        "the contact stays, with B's edit"
    );
}

/// ⛔ THE OPERATOR'S PUSH WAITS FOR ITS STAMP, AND MAKES IT AGAIN ON TOP OF ANOTHER WINDOW'S EDIT.
#[test]
fn a_push_stamp_planned_before_another_windows_edit_lands_on_top_of_it() {
    let d = Dir::new("cas-push");
    let a = shared(&d, 6);
    let id = id_at(&*a, 4);
    let pushed = row_at(&a, 4);
    let theirs = {
        let mut r = pushed.clone();
        r.comment = Some("from window B".into());
        r
    };
    let plans = Rc::new(Cell::new(0usize));
    let hook = b_changes_first(engine_on_store(&d), &plans, move |b| {
        assert!(b.update_qso(id, theirs.clone()), "B edits the contact");
    });
    let status = UploadStatus {
        outcome: UploadOutcome::Accepted,
        when_unix: 7,
        detail: None,
    };
    let (stamped, durability) = racing(hook, || {
        until_written(|| stamp_push(&a, &pushed, UploadService::Qrz, status.clone()))
    });
    assert!(stamped, "the push stamps the contact");
    durability.wait(DURABLE_WAIT).expect("on disk");
    let row = stored_row(&d, id);
    assert_eq!(row.comment.as_deref(), Some("from window B"), "B's edit");
    assert_eq!(
        row.upload.qrz.map(|s| s.when_unix),
        Some(7),
        "and the push's stamp"
    );
    assert_eq!(plans.get(), 2, "made again");
}

/// ⛔ TQSL'S STAMPS, PLANNED BEFORE ANOTHER WINDOW'S QRZ STAMP ON ONE OF THE CONTACTS, ARE MADE
/// AGAIN ON TOP OF IT: a connector's stamp changes nothing TQSL signed ([`LotwSigned`]), so every
/// contact is still the one it signed. (A paper card would: the contact is then no longer the one
/// signed, and is counted changed, as it always was.)
#[test]
fn lotw_stamps_planned_before_another_windows_stamp_keep_it() {
    let d = Dir::new("cas-tqsl");
    let a = shared(&d, 6);
    let ids: Vec<RecordId> = (0..6).map(|at| id_at(&*a, at)).collect();
    let view = engine_lock(&a).log_view();
    let rows = view.rows(&ids).expect("read");
    let signed: Vec<LotwSigned> = ids
        .iter()
        .filter_map(|id| rows.get(id))
        .filter_map(|r| LotwSigned::of(r))
        .collect();
    assert_eq!(signed.len(), 6, "premise: TQSL signed all six");
    let theirs = ids[3];
    let plans = Rc::new(Cell::new(0usize));
    let hook = b_changes_first(engine_on_store(&d), &plans, b_stamps(row_at(&a, 3)));
    let status = UploadStatus {
        outcome: UploadOutcome::Pending,
        when_unix: 11,
        detail: None,
    };
    let (done, durability) = racing(hook, || {
        until_written(|| stamp_lotw_batch(&a, &signed, &status))
    });
    assert_eq!(done.stamped, 6, "every contact stamped: {done:?}");
    durability.wait(DURABLE_WAIT).expect("on disk");
    let stored = stored(&d);
    assert!(
        stored.iter().all(|r| r.upload.lotw.is_some()),
        "every contact carries TQSL's stamp"
    );
    assert!(
        stored
            .iter()
            .find(|r| r.id == Some(theirs))
            .is_some_and(|r| r.upload.qrz.is_some()),
        "and B's stamp"
    );
    assert_eq!(plans.get(), 2, "made again");
}

/// ⛔ "ALREADY UPLOADED", A CHUNK AT A TIME: A CHUNK PLANNED BEFORE ANOTHER WINDOW'S QRZ STAMP IS
/// MADE AGAIN ON TOP OF IT, and every contact owed is stamped.
#[test]
fn already_uploaded_planned_before_another_windows_stamp_keeps_it() {
    let d = Dir::new("cas-declared");
    let a = shared(&d, 6);
    let rows = engine_lock(&a).log_rows();
    let owed = station::lotw_unsent_ids(&rows).expect("the store reads");
    assert!(
        owed.len() > 3,
        "premise: more than one chunk owed: {owed:?}"
    );
    let theirs = owed[1];
    let row = stored_row(&d, theirs);
    let plans = Rc::new(Cell::new(0usize));
    let hook = b_changes_first(engine_on_store(&d), &plans, b_stamps(row));
    let (made, durability) = racing(hook, || mark_lotw_uploaded_in_chunks(&a, 1_900_000_000, 3));
    assert_eq!(made, Ok(owed.len()), "every contact owed is stamped");
    durability.wait(DURABLE_WAIT).expect("on disk");
    let stored = stored(&d);
    assert!(
        owed.iter().all(|id| stored
            .iter()
            .any(|r| r.id == Some(*id) && r.upload.lotw.is_some())),
        "all stamped"
    );
    assert!(
        stored
            .iter()
            .find(|r| r.id == Some(theirs))
            .is_some_and(|r| r.upload.qrz.is_some()),
        "and B's stamp stands"
    );
    assert_eq!(plans.get(), 3, "two chunks, the first made again");
}

/// ⛔ AN IMPORT THAT BRINGS A CONTACT UP TO DATE, PLANNED BEFORE ANOTHER WINDOW'S CARD, KEEPS THE
/// CARD: made again on the log as it now stands.
#[test]
fn an_import_planned_before_another_windows_card_keeps_it() {
    let d = Dir::new("cas-import");
    let a = shared(&d, 6);
    let id = id_at(&*a, 2);
    let text = adif_record(&row_at(&a, 2)).replace("<EOR>", "<LOTW_QSL_RCVD:1>Y<EOR>");
    let plans = Rc::new(Cell::new(0usize));
    let hook = b_changes_first(engine_on_store(&d), &plans, move |b| {
        assert!(b.mark_qsl_card(id, true), "B marks the card");
    });
    let (made, durability) = racing(hook, || until_written(|| import_adif(&a, &text)));
    assert!(made.is_ok(), "{made:?}");
    durability.wait(DURABLE_WAIT).expect("on disk");
    let row = stored_row(&d, id);
    assert!(row.qsl_rcvd.lotw, "the import's confirmation");
    assert!(row.qsl_rcvd.card, "and B's card");
    assert_eq!(plans.get(), 2, "made again");
}

/// ⛔ THE FILL JOB DOES NOT WRITE OVER ANOTHER WINDOW'S EDIT. Its chunk planned before the edit is
/// turned back, so the job stops there without claiming the log filled (`fill_ver` is not
/// written), the edit stands, and the job's next pass fills what is still empty.
#[test]
fn the_fill_job_does_not_write_over_another_windows_edit() {
    let d = Dir::new("cas-fill");
    let a = shared(&d, 6);
    let edited = id_at(&*a, 1);
    let theirs = {
        let mut r = row_at(&a, 1);
        r.comment = Some("from window B".into());
        r
    };
    let fills: Vec<LogFill> = stored(&d)
        .iter()
        .filter_map(|r| r.id)
        .map(|id| LogFill {
            id,
            country: Some("Found".into()),
            state: None,
        })
        .collect();
    let plans = Rc::new(Cell::new(0usize));
    let hook = b_changes_first(engine_on_store(&d), &plans, move |b| {
        assert!(b.update_qso(edited, theirs.clone()), "B edits a contact");
    });
    let first = racing(hook, || fill_in_chunks(&a, &fills, 7, 3));
    assert!(
        first.is_err(),
        "the job stops at the chunk turned back: {first:?}"
    );
    flush(&engine_lock(&a));
    let db = LogDb::open(&d.db()).expect("the store opens");
    assert_eq!(
        db.meta(crate::logfill::FILL_VER).expect("reads"),
        None,
        "and does not claim the log filled"
    );
    assert_eq!(
        stored_row(&d, edited).comment.as_deref(),
        Some("from window B"),
        "B's edit stands"
    );

    let again = fill_in_chunks(&a, &fills, 7, 3).expect("the next pass");
    assert!(again > 0, "fills what is still empty");
    flush(&engine_lock(&a));
    let row = stored_row(&d, edited);
    assert_eq!(row.comment.as_deref(), Some("from window B"), "B's edit");
    assert_eq!(row.country.as_deref(), Some("Found"), "filled on top of it");
    assert!(
        stored(&d).iter().all(|r| r.country.is_some()),
        "every contact filled"
    );
}

/// ★ A PLAN READS THIS PROCESS'S OWN CHANGES THE STORE HAS NOT TAKEN YET (SPEC-2 v3 C19). With
/// the writer stalled, a change to a row is on its way — not in the store. A second change to the
/// same row plans on the row as this process knows it (the first change laid over the store's
/// row), so it carries the first change, and when the writer clears, both stand. A plan on the
/// store alone would have read the row without the first change and written it back that way,
/// after it: a lost update the writer itself would make.
#[test]
fn a_plan_reads_this_processs_changes_the_store_has_not_taken_yet() {
    let d = Dir::new("overlay");
    let engine = shared(&d, 6);
    let id = id_at(&*engine, 3);
    let hold = WriteHold::take(&d.db()).expect("stall the writer");
    let (first, first_durable) = change_ops(&engine, id, None, &[card(id)], "first");
    assert!(matches!(first, Ok(Ok(_))), "{first:?}");
    assert!(
        !stored_row(&d, id).qsl_rcvd.card,
        "control: the store has not taken the first change"
    );
    let view = engine_lock(&engine).log_view();
    assert!(
        view.row(id).expect("read").expect("held").qsl_rcvd.card,
        "a plan reads it all the same"
    );
    let (second, second_durable) = change_ops(&engine, id, None, &[qrz_stamp(id, 5)], "second");
    assert!(matches!(second, Ok(Ok(_))), "{second:?}");
    drop(hold);
    first_durable.wait(DURABLE_WAIT).expect("the first lands");
    second_durable.wait(DURABLE_WAIT).expect("the second lands");
    let row = stored_row(&d, id);
    assert!(row.qsl_rcvd.card, "the first change stands");
    assert_eq!(
        row.upload.qrz.map(|s| s.when_unix),
        Some(5),
        "and the second"
    );
}

/// A purge still on its way, and a purge the writer gave up: what a plan reads of the rows around
/// it, and what sending it again takes out (SPEC-2 v3 C19).
mod purge {
    use super::*;

    /// The one contact `call` names, as a plan finds it by its call: the store as it stands, with
    /// this process's changes laid over it — never a wait for a stalled writer.
    fn named(engine: &Mutex<Engine>, call: &str) -> RecordId {
        let view = engine_lock(engine).log_view();
        let rows = view
            .candidates(&std::collections::BTreeSet::from([call.to_string()]))
            .expect("read");
        assert_eq!(rows.len(), 1, "one {call}: {rows:?}");
        rows[0].id.expect("an id")
    }

    /// The row `id` as a plan reads it: `None` when the log does not hold it.
    fn read(engine: &Mutex<Engine>, id: RecordId) -> Option<Arc<QsoRecord>> {
        let view = engine_lock(engine).log_view();
        view.row(id).expect("read")
    }

    /// Poll `f` until it says yes or `limit` passes: longer than [`eventually`] waits, for the
    /// writer's retry ladder.
    fn eventually_for(limit: Duration, mut f: impl FnMut() -> bool) -> bool {
        let deadline = Instant::now() + limit;
        while Instant::now() < deadline {
            if f() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        f()
    }

    /// A read of the log held open on a thread of its own until the sender sends or is dropped:
    /// on the 1.13 path, where the store is in memory, what holds its writer off. The thread
    /// answers the read.
    fn read_held_open(
        engine: &Mutex<Engine>,
    ) -> (
        std::sync::mpsc::Sender<()>,
        std::thread::JoinHandle<
            Result<crate::logstore::Freshness, tempo_core::logbook::sqlite::Error>,
        >,
    ) {
        let rows = engine_lock(engine).log_rows();
        let (open, opened) = std::sync::mpsc::channel();
        let (release, released) = std::sync::mpsc::channel::<()>();
        let reader = std::thread::spawn(move || {
            let mut first = true;
            rows.each_record(Duration::ZERO, &mut |_| {
                if std::mem::take(&mut first) {
                    let _ = open.send(());
                    let _ = released.recv();
                }
                std::ops::ControlFlow::Continue(())
            })
        });
        opened.recv().expect("the read is open");
        (release, reader)
    }

    /// The calls `log.adi` holds, in its order.
    fn calls_in_file(d: &Dir) -> Vec<String> {
        tempo_core::logbook::Logbook::load(&d.log())
            .records()
            .iter()
            .map(|r| r.call.clone())
            .collect()
    }

    /// ★ A CONTACT LOGGED AFTER A PURGE ON ITS WAY IS THERE TO A PLAN. With the writer stalled, a
    /// purge is still on its way when the next contact is logged, and both say something of that
    /// contact: the purge that every row is gone, the append that it is there. The newer is the
    /// log. A plan that read the purge refused every change made by id to the new contact — a
    /// card, an edit, a delete — as a change to a contact that is gone, until the purge landed
    /// and the next change let it go. Each ordering, asserted: a contact the store holds, gone;
    /// one logged before the purge, gone; one logged after it, there; edited after it, the edit;
    /// deleted after it, gone. And once the writer clears, the store holds the same.
    #[test]
    fn a_plan_reads_a_contact_logged_after_a_purge_the_store_has_not_taken_yet() {
        let d = Dir::new("overlay-purge");
        let engine = shared(&d, 6);
        let held = named(&engine, "K3ABC");
        let hold = WriteHold::take(&d.db()).expect("stall the writer");

        engine_lock(&engine).log_qso(qso("K1AAA", 1_788_000_000));
        let before = named(&engine, "K1AAA");
        engine_lock(&engine).clear_logbook();
        assert!(
            stored(&d).iter().any(|r| r.id == Some(held)),
            "control: the store still holds it"
        );
        assert_eq!(read(&engine, held), None, "a contact the store holds: gone");
        assert_eq!(read(&engine, before), None, "logged before the purge: gone");

        engine_lock(&engine).log_qso(qso("K1BBB", 1_788_000_060));
        let after = named(&engine, "K1BBB");
        assert!(
            !stored(&d).iter().any(|r| r.id == Some(after)),
            "control: the store has not taken it"
        );
        let row = read(&engine, after).expect("logged after the purge: there");
        assert_eq!(row.call, "K1BBB");

        let mut edit = QsoEdit::project(&row);
        edit.comment = Some("after the purge".into());
        let (made, _) = edit_row(&engine, after, &QsoEdit::project(&row).key(), &edit);
        assert!(
            matches!(made, Ok(Ok(_))),
            "an edit after the purge is made: {made:?}"
        );
        assert_eq!(
            read(&engine, after)
                .and_then(|r| r.comment.clone())
                .as_deref(),
            Some("after the purge"),
            "edited after the purge: the edit"
        );

        engine_lock(&engine).log_qso(qso("K1CCC", 1_788_000_120));
        let deleted = named(&engine, "K1CCC");
        let (made, _) = change_ops(&engine, deleted, None, &[LogOp::Delete(deleted)], "delete");
        assert!(
            matches!(made, Ok(Ok(_))),
            "a delete after the purge is made: {made:?}"
        );
        assert_eq!(
            read(&engine, deleted),
            None,
            "deleted after the purge: gone"
        );

        drop(hold);
        flush(&engine_lock(&engine));
        let rows = stored(&d);
        assert_eq!(
            rows.len(),
            1,
            "the store holds the one contact left: {rows:?}"
        );
        assert_eq!(rows[0].id, Some(after));
        assert_eq!(rows[0].comment.as_deref(), Some("after the purge"));
        for id in [held, before, deleted] {
            assert_eq!(
                read(&engine, id),
                None,
                "and a plan reads the store the same"
            );
        }
    }

    /// ★ A PURGE SENT AGAIN TAKES OUT THE ROWS IT TOOK OUT, AND NO OTHER (never silently lose a
    /// contact). Another program holds the database past the writer's retry ladder (about 21 s:
    /// this test waits it out), and the writer gives the purge up. The program lets go, and a
    /// contact is logged and lands before the purge is sent again. Sent again as "every row",
    /// the purge took that contact out of the store while the log in memory still held it: gone
    /// from `log.adi`, and from the next launch. Sent as the rows it took out, it leaves it. And
    /// while the purge waits, a plan reads the contact as there, not as gone.
    #[test]
    fn a_purge_sent_again_takes_out_the_rows_it_took_out_and_no_other() {
        let d = Dir::new("purge-resend");
        let engine = shared(&d, 6);
        let hold = WriteHold::take(&d.db()).expect("another program holds the database");
        engine_lock(&engine).clear_logbook();
        assert!(
            eventually_for(Duration::from_secs(90), || {
                engine_lock(&engine).log_unsaved().standing().retryable == 1
            }),
            "premise: the writer gives the purge up"
        );
        drop(hold);
        engine_lock(&engine).log_qso(qso("K1BBB", 1_788_000_060));
        let after = named(&engine, "K1BBB");
        assert!(
            eventually(|| stored(&d).iter().any(|r| r.id == Some(after))),
            "the contact lands while the purge waits"
        );
        // What the writer finished taken in, the purge's wait not up yet: the contact's own
        // change is done with, and the purge is what is left.
        let due = engine_lock(&engine).log_resend_due();
        assert_eq!(
            read(&engine, after).map(|r| r.call.clone()).as_deref(),
            Some("K1BBB"),
            "a plan reads it as there while the purge waits"
        );

        let sent = due + engine_lock(&engine).log_resend_all();
        assert_eq!(sent, 1, "the purge, sent again");
        let unsaved = engine_lock(&engine).log_unsaved();
        assert!(unsaved.wait(DURABLE_WAIT).saved(), "and it lands");
        flush(&engine_lock(&engine));
        let in_store: Vec<String> = stored(&d).into_iter().map(|r| r.call).collect();
        assert_eq!(
            in_store,
            ["K1BBB"],
            "the store holds the contact logged after the purge, and none of the rows it took out"
        );
        assert!(
            eventually(|| engine_lock(&engine).log_unsaved().is_empty()),
            "log.adi catches up"
        );
        assert_eq!(calls_in_file(&d), ["K1BBB"], "and so does log.adi");
    }

    /// ★ …AND ON THE 1.13 PATH, `log.adi` KEEPS IT. There the store is in memory and `log.adi` is
    /// the log's home. A read held open on the store holds its writer off, as another program
    /// holds the database, until the writer gives the purge up. A contact is logged (into
    /// `log.adi` at once, as 1.13 appended it), and the purge is sent again: its rewrite of
    /// `log.adi` reads the store, which holds the contact and none of the rows the purge took
    /// out.
    #[test]
    fn on_the_1_13_path_a_purge_sent_again_leaves_log_adi_the_contact_logged_after_it() {
        let d = Dir::new("purge-resend-1-13");
        std::fs::write(d.log(), legacy_log(6)).unwrap();
        let mut e = Engine::new("K2DEF", "FN31", 0);
        e.set_log_path(d.log());
        assert!(e.log_on_file(), "premise: the 1.13 path");
        e.flush_log_store(DURABLE_WAIT).expect("settled");
        let engine = Arc::new(Mutex::new(e));
        let (release, reader) = read_held_open(&engine);
        engine_lock(&engine).clear_logbook();
        let gave_up = eventually_for(Duration::from_secs(90), || {
            engine_lock(&engine).log_unsaved().standing().retryable == 1
        });
        drop(release);
        reader.join().expect("the read ran").expect("and read");
        assert!(gave_up, "premise: the writer gives the purge up");
        engine_lock(&engine).log_qso(qso("K1BBB", 1_788_000_060));
        assert!(
            eventually(|| calls_in_file(&d).contains(&"K1BBB".to_string())),
            "the contact is in log.adi at once"
        );
        let due = engine_lock(&engine).log_resend_due();
        let sent = due + engine_lock(&engine).log_resend_all();
        assert_eq!(sent, 1, "the purge, sent again");
        let unsaved = engine_lock(&engine).log_unsaved();
        assert!(unsaved.wait(DURABLE_WAIT).saved(), "and it is in log.adi");
        assert_eq!(
            calls_in_file(&d),
            ["K1BBB"],
            "log.adi holds the contact logged after the purge, and none of the rows it took out"
        );
    }

    /// ★ A PURGE SENT AGAIN TAKES OUT EXACTLY THE ROWS IT TOOK OUT: never a contact logged after
    /// it, nor one a later change brought back under its own id (SPEC-2 v3 C19, §4.11). The rows
    /// are the hot index the purge took, and the writer lists them on its own thread when the
    /// re-send arrives. Another program holds the database past the writer's retry ladder (about
    /// 21 s: this test waits it out), and the writer gives the purge up. Then a contact is logged,
    /// and one of the purged contacts is imported back, its id kept; the purge is sent again, and
    /// the store holds those two and none of the other rows it took out.
    #[test]
    fn a_purge_sent_again_spares_a_new_contact_and_one_brought_back() {
        let d = Dir::new("purge-resend-brought-back");
        let engine = shared(&d, 6);
        let back = stored(&d)
            .into_iter()
            .nth(2)
            .expect("a contact to bring back");
        let hold = WriteHold::take(&d.db()).expect("another program holds the database");
        engine_lock(&engine).clear_logbook();
        assert!(
            eventually_for(Duration::from_secs(90), || {
                engine_lock(&engine).log_unsaved().standing().retryable == 1
            }),
            "premise: the writer gives the purge up"
        );
        drop(hold);

        engine_lock(&engine).log_qso(qso("K1NEW", 1_788_000_060));
        let restated = adif_header() + &tempo_core::logbook::adif_record_own_log(&back);
        let (made, _) = import_adif(&engine, &restated);
        let (added, ..) = made.expect("the import is made");
        assert_eq!(added, 1, "premise: the purged contact comes back as new");
        assert_eq!(
            named(&engine, &back.call),
            back.id.expect("an id"),
            "premise: brought back under its own id"
        );
        assert!(
            eventually(|| stored(&d).iter().any(|r| r.call == "K1NEW")),
            "the new contact lands while the purge waits"
        );

        let due = engine_lock(&engine).log_resend_due();
        let sent = due + engine_lock(&engine).log_resend_all();
        assert_eq!(sent, 1, "the purge, sent again");
        let unsaved = engine_lock(&engine).log_unsaved();
        assert!(unsaved.wait(DURABLE_WAIT).saved(), "and it lands");
        flush(&engine_lock(&engine));
        let mut in_store: Vec<String> = stored(&d).into_iter().map(|r| r.call).collect();
        in_store.sort();
        let mut expected = vec!["K1NEW".to_string(), back.call.clone()];
        expected.sort();
        assert_eq!(
            in_store, expected,
            "the store holds the new contact and the one brought back, and none of the rest"
        );
    }

    /// Held by the writer's thread while it frees it, until the test lets go: a writer away from
    /// its channels for as long as the test says — as one retrying a write another program holds
    /// up is, but stalled until released rather than until a timeout ends it.
    struct Stall {
        inside: std::sync::mpsc::Sender<()>,
        until: std::sync::mpsc::Receiver<()>,
    }

    impl Drop for Stall {
        fn drop(&mut self) {
            let _ = self.inside.send(());
            let _ = self.until.recv();
        }
    }

    /// ★ A PURGE THAT LANDED IS LET GO UNDER THE LOCK WITHOUT WAITING ON THE WRITER (SPEC-2 v3
    /// C19, §4.11). The next change finds the purge landed and lets its rows go under the Engine
    /// lock, sending them to the writer's thread to be freed there. With that thread stalled, the
    /// contact is logged and the lock let go all the same: a send that waited for the thread to
    /// take them would hold the Engine lock, and the radio loop behind it, for as long as the
    /// writer is stalled.
    #[test]
    fn a_purge_that_landed_is_let_go_under_the_lock_without_waiting_on_a_stalled_writer() {
        let d = Dir::new("purge-let-go-stalled");
        let engine = shared(&d, 6);
        engine_lock(&engine).clear_logbook();
        let unsaved = engine_lock(&engine).log_unsaved();
        assert!(unsaved.wait(DURABLE_WAIT).saved(), "the purge lands");

        let (inside, stalled) = std::sync::mpsc::channel();
        let (release, until) = std::sync::mpsc::channel();
        let disposer = engine_lock(&engine).log_store_writer().disposer();
        disposer.dispose(Box::new(Stall { inside, until }));
        stalled.recv().expect("the writer's thread is stalled");

        let (logged_tx, logged) = std::sync::mpsc::channel();
        let logger = {
            let engine = Arc::clone(&engine);
            std::thread::spawn(move || {
                engine_lock(&engine).log_qso(qso("K1BBB", 1_788_000_060));
                let _ = logged_tx.send(());
            })
        };
        let in_time = logged.recv_timeout(Duration::from_secs(10)).is_ok();
        drop(release);
        logger.join().expect("the contact is logged");
        assert!(
            in_time,
            "the contact is logged, and the lock let go, while the writer is stalled"
        );

        flush(&engine_lock(&engine));
        let in_store: Vec<String> = stored(&d).into_iter().map(|r| r.call).collect();
        assert_eq!(
            in_store,
            ["K1BBB"],
            "once the writer goes on, the store holds the contact and none of the rows the \
             purge took out"
        );
    }
}

/// ★ A CORRECTION BY A `RowRef` IS MADE ONLY ON THE VERSION FOUND (SPEC-2 v3 C19). The desktop's
/// edit of the row it found by what the view showed, and a Remote browser's edit, are made by
/// [`update_row`], which checks the edit key where the change is made — the check C16's `locate`
/// made under the lock. A stamp since the row was found moves no edit key, so it is no reason to
/// refuse; an edit since is, and nothing is written. The control: the key the row now carries.
#[test]
fn a_correction_by_an_edit_key_is_made_only_on_the_version_found() {
    let d = Dir::new("update-row-key");
    let engine = shared(&d, 6);
    let id = id_at(&*engine, 3);
    let key = || {
        let view = engine_lock(&engine).log_view();
        QsoEdit::project(&view.row(id).expect("read").expect("held")).key()
    };
    let correct = |key: &str, comment: &str| {
        update_row(
            &engine,
            id,
            key,
            |row| QsoRecord {
                comment: Some(comment.into()),
                ..row.clone()
            },
            |_, (_, after)| after.clone(),
        )
    };

    let found = key();
    let (stamped, _) = change_ops(&engine, id, None, &[qrz_stamp(id, 7)], "a connector");
    assert!(matches!(stamped, Ok(Ok(_))), "{stamped:?}");
    let (made, durability) = correct(&found, "first");
    assert!(
        matches!(made, Ok(Ok(Some(Some(_))))),
        "a stamp since is no reason to refuse: {made:?}"
    );
    durability.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(stored_row(&d, id).comment.as_deref(), Some("first"));

    // `found` is now the version before "first".
    let before = stored(&d);
    let (made, durability) = correct(&found, "second");
    assert!(
        matches!(made, Ok(Err(RowRefusal::Changed(_)))),
        "an edit since is: {made:?}"
    );
    assert!(durability.is_empty(), "nothing to wait for");
    flush(&engine_lock(&engine));
    assert_eq!(stored(&d), before, "and nothing is written");

    let (made, durability) = correct(&key(), "second");
    assert!(matches!(made, Ok(Ok(Some(Some(_))))), "control: {made:?}");
    durability.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(stored_row(&d, id).comment.as_deref(), Some("second"));
}

/// One decode, as the air hands it to the sequencer.
fn heard(message: &str) -> modes::Decode {
    modes::Decode {
        message: message.to_string(),
        sync: 1.0,
        snr: -7,
        dt: 0.1,
        freq: 1500.0,
        nap: 0,
        qual: 1.0,
        rv: None,
        raw: None,
        unchecked: false,
        mode: None,
    }
}

/// ⛔ THE FT GATE'S PROOF (SPEC-2 v3 §4.6, C19 Part B): the FT auto-log reads NOTHING from the
/// store. Under the Engine lock — a guard held, so the `io_fence` is armed on this thread and a
/// read of the store would stop a debug build (the control below) — with the store's writer
/// stalled (its write lock held elsewhere), a QSO the sequencer completes on the air is logged,
/// and one logged through the funnel directly, and a duplicate of it refused from the hot index:
/// all at once, the radio loop's lock never waiting on the disk. The contacts reach the store
/// when the write clears.
#[test]
fn the_ft_auto_log_reads_nothing_from_the_store_under_the_engine_lock() {
    let d = Dir::new("ft-no-sql");
    let engine = shared(&d, 20);
    let hold = WriteHold::take(&d.db()).expect("stall the writer");
    let started = Instant::now();
    {
        let mut e = engine_lock(&engine);
        #[cfg(debug_assertions)]
        assert!(
            tempo_core::logbook::io_fence::engine_guards_held() > 0,
            "premise: the fence is armed on this thread"
        );
        // The sequencer's own auto-log: a QSO completed on the air.
        e.set_tier(Tier::TempoFast);
        e.call_station("W9XYZ");
        e.ingest_decodes_for_test(&[heard("K2DEF W9XYZ -10")], 1);
        e.ingest_decodes_for_test(&[heard("K2DEF W9XYZ RR73")], 3);
        // The funnel every log path passes through, and its duplicate guard.
        let first = e.log_qso_for_sync(qso("W1FT", 1_788_000_000));
        assert!(!matches!(first, LogWriteOutcome::Duplicate));
        assert!(
            matches!(
                e.log_qso_for_sync(qso("W1FT", 1_788_000_000)),
                LogWriteOutcome::Duplicate
            ),
            "a duplicate is refused from the hot index, though the store has not seen the first"
        );
    }
    let under_lock = started.elapsed();
    assert!(
        under_lock < Duration::from_millis(500),
        "the auto-log under the Engine lock took {under_lock:?} with the writer stalled"
    );
    assert!(
        stored(&d)
            .iter()
            .all(|r| r.call != "W9XYZ" && r.call != "W1FT"),
        "control: the writer really was stalled — the store holds neither contact yet"
    );
    drop(hold);
    let e = engine_lock(&engine);
    flush(&e);
    let rows = stored(&d);
    for call in ["W9XYZ", "W1FT"] {
        assert_eq!(
            rows.iter().filter(|r| r.call == call).count(),
            1,
            "{call} reaches the store once the write clears"
        );
    }
}

/// ★ A BULK CHANGE'S PRECONDITION (SPEC-2 v3 §4.6, C19 Part B). An import is planned on the rows of
/// its calls; a contact of one of those calls logged before the import is made is a row the plan
/// never read, so the import plans again — and finds the contact there. Made on the first plan,
/// it would have added the same contact a second time.
#[test]
fn an_import_planned_before_a_contact_of_its_call_is_logged_plans_again() {
    let d = Dir::new("bulk-race");
    let engine = shared(&d, 6);
    let contact = qso("W9RACE", 1_788_000_500);
    let text = adif_header() + &adif_record(&contact);
    let plans = Rc::new(Cell::new(0usize));
    let hook = {
        let (engine, plans, contact) = (Arc::clone(&engine), Rc::clone(&plans), contact.clone());
        move || {
            plans.set(plans.get() + 1);
            if plans.get() == 1 {
                // The FT auto-log, as the radio loop makes it: no plan, no read.
                engine_lock(&engine).log_qso(contact.clone());
            }
        }
    };
    let (made, durability) = racing(hook, || import_adif(&engine, &text));
    let (added, skipped, ..) = made.expect("the import is made");
    assert_eq!(
        plans.get(),
        2,
        "planned again: a row of its call was logged under the plan"
    );
    assert_eq!(
        (added, skipped),
        (0, 1),
        "the import finds the contact already logged, and adds it no second time"
    );
    durability.wait(DURABLE_WAIT).expect("on disk");
    flush(&engine_lock(&engine));
    assert_eq!(
        stored(&d).iter().filter(|r| r.call == "W9RACE").count(),
        1,
        "one contact"
    );
}

/// ★ THE FIELD DAY MERGE'S PRECONDITION: its "already there" is every merge identity the log holds,
/// read off the store with the lock released; a change to the log before the merge is made — here
/// another merge of the same session, in another command — plans it again, and the second merge
/// finds every contact already there. Made on its first plan, it would have merged the session
/// twice.
#[test]
fn a_field_day_merge_planned_before_another_merge_plans_again() {
    let d = Dir::new("fd-race");
    let engine = shared(&d, 3);
    {
        let mut e = engine_lock(&engine);
        let mut s = e.settings().clone();
        s.fd_active = true;
        s.fd_class = "3A".into();
        s.fd_section = "WI".into();
        s.fd_position_id = "a1b2c3d4".into();
        e.apply_settings(s);
        e.set_mode("fieldday-run").unwrap();
        assert!(e.fd_log_manual("K1ABC", "2A", "EMA", "CW").unwrap());
        assert!(e.fd_log_manual("W1AW", "1D", "CT", "PH").unwrap());
    }
    let plans = Rc::new(Cell::new(0usize));
    let hook = {
        let (engine, plans) = (Arc::clone(&engine), Rc::clone(&plans));
        move || {
            plans.set(plans.get() + 1);
            if plans.get() == 1 {
                let (other, _) = fd_merge_to_general(&engine);
                assert_eq!(other.expect("in Field Day").added(), 2, "the other merge");
            }
        }
    };
    let (made, _) = racing(hook, || fd_merge_to_general(&engine));
    let report = made.expect("in Field Day");
    assert_eq!(plans.get(), 2, "planned again after the other merge");
    assert_eq!(
        (report.added(), report.already),
        (0, 2),
        "every contact already there"
    );
    flush(&engine_lock(&engine));
    let merged = |r: &QsoRecord| r.contest.as_deref().is_some_and(|c| !c.qid.is_empty());
    assert_eq!(
        stored(&d).iter().filter(|r| merged(r)).count(),
        2,
        "the session merged once"
    );
}

/// ★ THE FT AUTO-LOG LOGS WHAT IT LOGGED BEFORE (the FT gate's parity). Seeded runs of the funnel
/// every logged contact passes through — the sequencer's `log_qso` and the synced
/// `log_qso_for_sync` — with repeats inside and outside the duplicate window, each held to a model
/// kept apart from the station: a `Logbook` of what was logged, asked by the scan the hot index
/// replaced. A contact is refused exactly when the scan calls it a duplicate; one that is logged
/// is the contact as handed in with the next id the station mints; and the store ends as the
/// model, byte for byte.
#[test]
fn the_ft_auto_log_logs_what_the_scan_and_the_contact_say() {
    const CALLS: [&str; 3] = ["W1AW", "JA1AA", "DL1AB"];
    const BANDS: [(&str, f64); 2] = [("20m", 14.074), ("40m", 7.074)];
    const MODES: [&str; 2] = ["FT8", "FT4"];
    let (mut logged, mut refused) = (0, 0);
    for seed in 0..8u64 {
        let d = Dir::new(&format!("ft-parity-{seed}"));
        let engine = shared(&d, 0);
        let mut model = tempo_core::logbook::Logbook::new();
        let mut g = Gen(seed);
        let mut when = 1_788_000_000u64;
        let mut last: Option<QsoRecord> = None;
        let mut minted = 0u32;
        for step in 0..40 {
            let rec = match &last {
                // The same contact handed in again moments later: the sequencer's own repeat.
                Some(prev) if g.below(4) == 0 => {
                    let mut again = prev.clone();
                    again.id = None;
                    again.when_unix += 15;
                    again
                }
                _ => {
                    when += [30, 90, 200, 400][g.below(4)];
                    let mut r = qso(CALLS[g.below(CALLS.len())], when);
                    let (band, freq) = BANDS[g.below(BANDS.len())];
                    r.band = band.into();
                    r.freq_mhz = freq;
                    r.mode = MODES[g.below(MODES.len())].into();
                    // Every field the funnel would fill is given, so what it logs is this.
                    r.station_callsign = Some("K2DEF".into());
                    r.operator = Some("K2DEF".into());
                    r.my_grid = Some("FN31".into());
                    r.my_rig = Some("TEST RIG".into());
                    r
                }
            };
            let at = format!(
                "seed {seed} step {step}: {} {} {}",
                rec.call, rec.band, rec.mode
            );
            let duplicate = tempo_core::logbook::dedup::scan_for_duplicate(&model, &rec);
            let mut e = engine_lock(&engine);
            let outcome = if step % 2 == 0 {
                e.log_qso(rec.clone());
                None
            } else {
                Some(e.log_qso_for_sync(rec.clone()))
            };
            drop(e);
            let log = engine.stored_log();
            let (held, row) = (log.len(), log.last().cloned());
            last = Some(rec.clone());
            if duplicate {
                refused += 1;
                assert!(
                    matches!(outcome, None | Some(LogWriteOutcome::Duplicate)),
                    "{at}: refused"
                );
                assert_eq!(held, model.len(), "{at}: nothing logged");
                continue;
            }
            logged += 1;
            assert_eq!(held, model.len() + 1, "{at}: one contact logged");
            if let Some(outcome) = outcome {
                assert!(
                    matches!(&outcome, LogWriteOutcome::PendingSync(r) if r.len() == 1),
                    "{at}: logged, with its receipt"
                );
            }
            let row = row.expect("logged");
            let Some(id @ RecordId::Minted { seq, .. }) = row.id else {
                panic!("{at}: the station mints the id: {:?}", row.id);
            };
            assert!(seq > minted, "{at}: the next id the station hands out");
            minted = seq;
            let mut expected = rec;
            expected.id = Some(id);
            assert_eq!(
                *row, expected,
                "{at}: the contact as handed in, with its id"
            );
            model.add(expected);
        }
        assert_eq!(
            engine.stored_log().len(),
            model.len(),
            "seed {seed}: nothing else was logged"
        );
        let e = engine_lock(&engine);
        flush(&e);
        same_log(
            &stored(&d),
            model.records(),
            &format!("seed {seed}: the store"),
        );
    }
    // Both halves of the guard ran, many times each.
    assert!(
        logged >= 100 && refused >= 40,
        "logged {logged}, refused {refused}"
    );
}

/// ★ POSITIVE CONTROL for the proof above: a read of the store under the Engine lock is exactly
/// what the fence stops, so the auto-log's silence there is not a fence that cannot see. A plan's
/// read of one row, under the lock, trips it.
#[cfg(debug_assertions)]
#[test]
#[should_panic(expected = "io_fence")]
fn a_plan_read_under_the_engine_lock_trips_the_fence() {
    let d = Dir::new("ft-fence-control");
    let engine = shared(&d, 3);
    let id = id_at(&*engine, 1);
    let e = engine_lock(&engine);
    let _ = e.logged_row(id);
}

/// The contact at `at` in the log, as a report restating it is written from.
fn row_at(engine: &Arc<Mutex<Engine>>, at: usize) -> QsoRecord {
    QsoRecord::clone(&engine.stored_log()[at])
}

/// A generator whose failing case replays from its seed.
struct Gen(u64);
impl Gen {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n.max(1) as u64) as usize
    }
}

/// The row `id` as the store holds it, if it does.
fn stored_row_opt(d: &Dir, id: RecordId) -> Option<QsoRecord> {
    stored(d).into_iter().find(|r| r.id == Some(id))
}

/// The date the station gave `id`'s QSL-sent mark, or its withdrawal, which is dated too — as
/// the store holds it: the date Stage 1's mark takes (the second difference in
/// [`crate::stage1_tests`]' header).
fn sent_date(d: &Dir, id: RecordId) -> u64 {
    stored_row_opt(d, id)
        .and_then(|r| match r.qsl_sent.sent {
            true => r.qsl_sent.date_unix,
            false => r.qsl_sent.cleared_unix,
        })
        .unwrap_or(0)
}

/// The FT append, as Stage 1 takes it: the contact the station appended — carrying the id the
/// station minted — or nothing, when the station's duplicate guard refused it.
fn appended(engine: &Arc<Mutex<Engine>>, d: &Dir, s1: &mut Stage1) {
    flush(&engine_lock(engine));
    let rows = stored(d);
    if rows.len() == s1.logbook.len() + 1 {
        s1.add_record(rows.last().expect("one more").clone());
    }
}

/// The rows a write appended at `from` and after, whose ids Stage 1's log minted, take the ids
/// the station minted for them — only where the id on each side is new, one Stage 1 did not
/// hold before the write (`stage1_tests`' `adopt_minted`, over the store's rows).
fn adopt_minted(d: &Dir, s1: &mut Stage1, from: usize, held: &HashSet<RecordId>) {
    let station = stored(d);
    if station.len() != s1.logbook.len() {
        return;
    }
    let new = |id: Option<RecordId>| id.is_some_and(|id| !held.contains(&id));
    let minted: Vec<(usize, RecordId)> = s1
        .logbook
        .records()
        .iter()
        .zip(&station)
        .enumerate()
        .skip(from)
        .filter(|(_, (mine, theirs))| mine.id != theirs.id && new(mine.id) && new(theirs.id))
        .map(|(i, (_, theirs))| (i, theirs.id.expect("new")))
        .collect();
    if !minted.is_empty() {
        let records = s1.logbook.records_mut(tempo_core::logbook::OpClass::IdOnly);
        for (i, id) in minted {
            Arc::make_mut(&mut records[i]).id = Some(id);
        }
    }
}

/// The store holds Stage 1's log, contact for contact, each with an id of its own.
fn the_store_is_stage_1s(d: &Dir, s1: &Stage1, what: &str) {
    let want: Vec<QsoRecord> = s1
        .logbook
        .records()
        .iter()
        .map(|r| QsoRecord::clone(r))
        .collect();
    let ids: HashSet<RecordId> = want.iter().filter_map(|r| r.id).collect();
    assert_eq!(
        ids.len(),
        want.len(),
        "{what}: a contact without an id of its own"
    );
    let got = stored(d);
    assert_eq!(
        got.len(),
        want.len(),
        "{what}: the store's count is Stage 1's"
    );
    if let Some((i, (g, w))) = got.iter().zip(&want).enumerate().find(|(_, (g, w))| g != w) {
        panic!("{what}: the store is not Stage 1's log at contact {i}:\n  {g:?}\n  {w:?}");
    }
}

/// The station's hot index answers as one built from the store, keyed as the station keys it —
/// built with the Engine lock released, compared under it.
fn the_index_is_the_stores(engine: &Arc<Mutex<Engine>>, d: &Dir, what: &str) {
    let resolve = engine_lock(engine).station().dxcc_resolve.clone();
    let built = {
        let db = LogDb::open(&d.db()).expect("the store opens");
        db.in_one_snapshot(|db| HotIndex::from_store(db, &StationKeys(resolve.as_deref())))
            .expect("built from the store")
    };
    assert!(
        engine_lock(engine).station().hot().answers_as(&built),
        "{what}: the hot index is not the store's"
    );
}

/// ★ P6 THROUGH EVERY WRITE PATH, AGAINST STAGE 1 (SPEC-2 v3 C19): seeded random runs of every
/// kind of change the app makes as a command — the commands' planned changes (the marks, the
/// tag, a delete, the form's edit, a correction of a row found by what was shown, the connector
/// stamps by id and by push key, the LoTW batch and the "already uploaded" declaration, the fill
/// job), the FT append, the purge, and the bulk merges — each made alike to Stage 1's log, the
/// write path before C19 B verbatim ([`crate::stage1_tests`]). After EACH the store holds Stage
/// 1's log, and the station's hot index answers as one built from the store: the index is the
/// one follower of the store the cut leaves, and what the FT gate's duplicate guard reads. Until
/// the cut this compared the store with the log in memory, which followed each change as well;
/// the in-breath twins of these commands are held to Stage 1 by `stage1_tests` itself.
#[test]
fn every_write_path_leaves_the_store_as_stage_1_would_and_the_index_follows() {
    const CALLS: [&str; 5] = ["K1ABC", "W9XYZ", "DL1AB", "K2DEF/P", "JA1AA"];
    let mut kinds = std::collections::BTreeMap::<&str, usize>::new();
    for seed in 0..6u64 {
        let d = Dir::new(&format!("p6-{seed}"));
        let engine = shared(&d, 10);
        // Stage 1 starts from the log the store was converted to, with the station's resolvers
        // (none).
        let mut s1 = Stage1 {
            logbook: Logbook::from_store(stored(&d)),
            ..Stage1::default()
        };
        let mut g = Gen(seed);
        for step in 0..45u64 {
            let len = engine.stored_log().len();
            let at = g.below(len);
            let id = (len > 0).then(|| id_at(&*engine, at));
            let call = CALLS[g.below(CALLS.len())];
            let when = 1_788_000_000 + step * 97;
            let (from, held): (usize, HashSet<RecordId>) = (
                s1.logbook.len(),
                s1.logbook.records().iter().filter_map(|r| r.id).collect(),
            );
            let kind = match (g.below(18), id) {
                (0 | 1, _) | (_, None) => {
                    engine_lock(&engine).log_qso(qso(call, when));
                    appended(&engine, &d, &mut s1);
                    "append"
                }
                (2, Some(id)) => {
                    let _ = change_ops(&engine, id, None, &[card(id)], "card");
                    s1.mark_qsl_card(id, true);
                    "card"
                }
                (3, Some(id)) => {
                    let via = (g.below(2) == 0).then_some(tempo_core::logbook::QslVia::Bureau);
                    let _ = change_ops(&engine, id, None, &[qsl_sent(id, via)], "sent");
                    flush(&engine_lock(&engine));
                    s1.mark_qsl_sent(id, via, sent_date(&d, id));
                    "qsl sent"
                }
                (4, Some(id)) => {
                    let sat_name = (g.below(2) == 0).then(|| "RS-44".to_string());
                    let tag = LogOp::SetSatTag {
                        id,
                        sat_name: sat_name.clone(),
                    };
                    let _ = change_ops(&engine, id, None, &[tag], "sat");
                    s1.set_sat_tag(id, sat_name.as_deref());
                    "sat tag"
                }
                (5, Some(id)) => {
                    let _ = change_ops(&engine, id, None, &[LogOp::Delete(id)], "delete");
                    s1.delete_qso(id);
                    "delete"
                }
                (6, Some(id)) => {
                    let view = engine_lock(&engine).log_view();
                    let row = view.row(id).expect("read").expect("held");
                    let key = QsoEdit::project(&row).key();
                    let mut edit = QsoEdit::project(&row);
                    if g.below(2) == 0 {
                        edit.call = call.into();
                    } else {
                        edit.comment = Some(format!("edit {step}"));
                        edit.qsl_card = !edit.qsl_card;
                    }
                    let (made, _) = edit_row(&engine, id, &key, &edit);
                    assert!(matches!(made, Ok(Ok(_))), "{made:?}");
                    flush(&engine_lock(&engine));
                    let copy = s1.edit_qso(id, &key, &edit, sent_date(&d, id));
                    assert!(matches!(copy, Ok(Ok(()))), "Stage 1's edit: {copy:?}");
                    "edit"
                }
                (7, Some(id)) => {
                    let view = engine_lock(&engine).log_view();
                    let mut pushed = QsoRecord::clone(&view.row(id).expect("read").expect("held"));
                    if g.below(2) == 0 {
                        // A push from a page older than the ids: the newest with its key.
                        pushed.id = None;
                    }
                    let service = [
                        UploadService::Qrz,
                        UploadService::Clublog,
                        UploadService::Eqsl,
                    ][g.below(3)];
                    let status = UploadStatus {
                        outcome: UploadOutcome::Accepted,
                        when_unix: when as i64,
                        detail: None,
                    };
                    let _ = stamp_push(&engine, &pushed, service, status);
                    let (outcome, when) = (UploadOutcome::Accepted, when as i64);
                    match service {
                        UploadService::Qrz => s1.stamp_qrz_upload(&pushed, outcome, when, None),
                        UploadService::Clublog => {
                            s1.stamp_clublog_upload(&pushed, outcome, when, None)
                        }
                        _ => s1.stamp_eqsl_upload(&pushed, outcome, when, None),
                    };
                    "connector stamp"
                }
                (8, Some(_)) => {
                    let view = engine_lock(&engine).log_view();
                    let ids: Vec<RecordId> = engine
                        .stored_log()
                        .iter()
                        .filter_map(|r| r.id)
                        .take(4)
                        .collect();
                    let rows = view.rows(&ids).expect("read");
                    let signed_rows: Vec<&Arc<QsoRecord>> = ids
                        .iter()
                        .filter_map(|id| rows.get(id))
                        .filter(|r| LotwSigned::of(r).is_some())
                        .collect();
                    let signed: Vec<LotwSigned> = signed_rows
                        .iter()
                        .filter_map(|r| LotwSigned::of(r))
                        .collect();
                    let pairs: Vec<(RecordId, u64)> = signed_rows
                        .iter()
                        .map(|r| (r.id.expect("an id"), lotw_fingerprint(r)))
                        .collect();
                    let status = UploadStatus {
                        outcome: UploadOutcome::Pending,
                        when_unix: when as i64,
                        detail: None,
                    };
                    let _ = stamp_lotw_batch(&engine, &signed, &status);
                    s1.stamp_lotw_batch(&pairs, UploadOutcome::Pending, when as i64, None);
                    "lotw batch"
                }
                (9, Some(_)) => {
                    let rows = engine_lock(&engine).log_rows();
                    let owed = station::lotw_unsent_ids(&rows).expect("the store reads");
                    let _ = mark_lotw_uploaded_all(&engine, when as i64);
                    s1.stamp_lotw_upload(
                        &owed,
                        UploadOutcome::Accepted,
                        when as i64,
                        Some(UploadDetail::OperatorDeclared),
                    );
                    "already uploaded"
                }
                (10, Some(id)) => {
                    let fills = [LogFill {
                        id,
                        country: Some("Found".into()),
                        state: Some("WI".into()),
                    }];
                    fill(&engine, &fills, step as i64).expect("the fill job writes");
                    s1.apply_log_fills(&fills);
                    "fill"
                }
                (11, Some(_)) => {
                    // A LoTW report's confirmation of a contact the log holds (the bulk lane).
                    let text = adif_record(&row_at(&engine, at))
                        .replace("<EOR>", "<LOTW_QSL_RCVD:1>Y<EOR>");
                    let (made, _) = merge_lotw_report(&engine, &text);
                    made.expect("the report merges");
                    s1.merge_lotw_report(&text, Some("K2DEF"));
                    "report merge"
                }
                (12, Some(_)) => {
                    // An import: a contact the log lacks, and one it holds restated with a card.
                    let new = qso(CALLS[g.below(CALLS.len())], when + 7);
                    let text = adif_header()
                        + &adif_record(&new)
                        + &adif_record(&row_at(&engine, at)).replace("<EOR>", "<QSL_RCVD:1>Y<EOR>");
                    let (made, _) = import_adif(&engine, &text);
                    made.expect("the import is made");
                    s1.import_adif(&text);
                    "import"
                }
                (13, Some(_)) => {
                    // QRZ's download: a contact the log lacks, and one it holds confirmed there.
                    let new = qso(CALLS[g.below(CALLS.len())], when + 11);
                    let text = adif_record(&new)
                        + &adif_record(&row_at(&engine, at))
                            .replace("<EOR>", "<APP_QRZLOG_STATUS:1>C<EOR>");
                    let (made, _) = merge_qrz_report(&engine, &text);
                    made.expect("the download merges");
                    s1.merge_qrz_report(&text);
                    "qrz download"
                }
                (14, Some(_)) => {
                    // A pota.app export naming the park of a contact the log holds.
                    let text = adif_record(&row_at(&engine, at))
                        .replace("<EOR>", "<SIG:4>POTA<SIG_INFO:6>K-0001<EOR>");
                    let (made, _) = import_pota_log(&engine, &text);
                    made.expect("the stamps are made");
                    s1.import_pota_log(&text);
                    "pota stamps"
                }
                (15, Some(_)) => {
                    // LoTW's own-QSO report of a contact the log holds.
                    let text = adif_record(&row_at(&engine, at));
                    let (made, _) = merge_lotw_own_echo(&engine, &text, step as i64 + 1);
                    made.expect("the report merges");
                    s1.merge_lotw_own_echo(&text, step as i64 + 1, Some("K2DEF"));
                    "own echo"
                }
                (16, Some(id)) => {
                    // A correction of the row found by what the view or a browser showed.
                    let view = engine_lock(&engine).log_view();
                    let row = view.row(id).expect("read").expect("held");
                    let key = QsoEdit::project(&row).key();
                    let (made, _) = update_row(
                        &engine,
                        id,
                        &key,
                        |row| QsoRecord {
                            call: call.into(),
                            comment: Some(format!("corrected {step}")),
                            ..row.clone()
                        },
                        |_, _| (),
                    );
                    assert!(matches!(made, Ok(Ok(Some(())))), "{made:?}");
                    s1.update_qso(
                        id,
                        QsoRecord {
                            call: call.into(),
                            comment: Some(format!("corrected {step}")),
                            ..QsoRecord::clone(&row)
                        },
                    );
                    "correction"
                }
                (_, Some(_)) if g.below(4) == 0 => {
                    engine_lock(&engine).clear_logbook();
                    s1.clear_logbook();
                    "purge"
                }
                (_, Some(_)) => {
                    engine_lock(&engine).log_qso(qso(call, when));
                    appended(&engine, &d, &mut s1);
                    "append"
                }
            };
            *kinds.entry(kind).or_default() += 1;
            flush(&engine_lock(&engine));
            adopt_minted(&d, &mut s1, from, &held);
            let at = format!("seed {seed} step {step}: {kind}");
            the_store_is_stage_1s(&d, &s1, &at);
            the_index_is_the_stores(&engine, &d, &at);
        }
    }
    // Every path was taken, each more than once: a run that never reached one proves nothing
    // about it.
    for kind in [
        "append",
        "card",
        "qsl sent",
        "sat tag",
        "delete",
        "edit",
        "correction",
        "connector stamp",
        "lotw batch",
        "already uploaded",
        "fill",
        "report merge",
        "import",
        "qrz download",
        "pota stamps",
        "own echo",
        "purge",
    ] {
        assert!(
            kinds.get(kind).copied().unwrap_or(0) >= 2,
            "{kind} ran {:?} times",
            kinds.get(kind)
        );
    }
}

/// How many contacts the store at `db` holds stamped as uploaded to LoTW, once `engine`'s writer
/// has written every change made before the call.
fn lotw_stamped(engine: &Mutex<Engine>, db: &std::path::Path) -> usize {
    flush(&engine_lock(engine));
    lotw_in_store(db)
}

/// How many contacts the store at `db` holds stamped as uploaded to LoTW as it stands, with no
/// wait for a writer.
fn lotw_in_store(db: &std::path::Path) -> usize {
    tempo_core::logbook::sqlite::LogDb::open(db)
        .unwrap()
        .load_all()
        .unwrap()
        .iter()
        .filter(|r| r.upload.lotw.is_some())
        .count()
}

/// ★ "ALREADY UPLOADED" IS DECLARED A CHUNK AT A TIME (SPEC-2 v3 §4.11: no log path holds the
/// Engine lock past 5 ms). The declaration stamps every contact still owed to LoTW — on the
/// bench's 500,000-contact log a third of a million, which one change held the lock over half a
/// second to make. In chunks, each change is bounded by the chunk and not by the log: ten owed
/// contacts in chunks of three are four changes of at most three contacts, as the store says at
/// each chunk's plan, and every contact is stamped. Made again, it finds nothing owed and changes
/// nothing.
#[test]
fn already_uploaded_is_declared_a_chunk_at_a_time_and_again_changes_nothing() {
    let d = Dir::new("lotw-chunks");
    // Eleven contacts, ten owed: the first is logged at a bare midnight, a time the log does not
    // know, and LoTW is never offered a contact without one.
    let engine = shared(&d, 11);
    let rows = engine_lock(&engine).log_rows();
    let ids = station::lotw_unsent_ids(&rows).expect("read");
    assert_eq!(ids.len(), 10, "premise: ten contacts owed to LoTW");
    // What the store holds stamped when each chunk is planned: what the changes before it made.
    let seen = Rc::new(RefCell::new(Vec::new()));
    let hook = {
        let (engine, seen, db) = (Arc::clone(&engine), Rc::clone(&seen), d.db());
        move || seen.borrow_mut().push(lotw_stamped(&engine, &db))
    };
    let (made, durability) = racing(hook, || {
        mark_lotw_uploaded_in_chunks(&engine, 1_900_000_000, 3)
    });
    assert_eq!(made, Ok(10), "every owed contact is stamped");
    let marks: Vec<usize> = std::iter::once(0)
        .chain(seen.borrow().iter().skip(1).copied())
        .chain([lotw_stamped(&engine, &d.db())])
        .collect();
    let changes: Vec<usize> = marks.windows(2).map(|w| w[1] - w[0]).collect();
    assert_eq!(
        changes,
        [3, 3, 3, 1],
        "ten owed contacts in chunks of three: four changes, none of more than three"
    );
    assert_eq!(durability.len(), 4, "four changes to wait for");
    durability.wait(DURABLE_WAIT).expect("on disk");
    for &id in &ids {
        assert_eq!(
            stored_row(&d, id).upload.lotw.map(|s| s.when_unix),
            Some(1_900_000_000),
            "each stamped by the declaration"
        );
    }

    let before = stored(&d);
    let (again, durability) = mark_lotw_uploaded_in_chunks(&engine, 1_900_000_100, 3);
    assert_eq!(again, Ok(0), "made again, nothing is owed");
    assert!(durability.is_empty(), "and nothing is written");
    flush(&engine_lock(&engine));
    assert_eq!(stored(&d), before, "the log is as the declaration left it");
}

/// A declaration stopped partway keeps the chunks it made and says how far it got; made again, it
/// picks only what is still owed, so it completes the rest and stamps nothing twice. Here another
/// writer changes a contact of the second chunk under every plan, which stops it as LogBusy — a
/// crash or a quit between chunks leaves the same log.
#[test]
fn a_declaration_stopped_partway_keeps_its_chunks_and_again_completes_it() {
    let d = Dir::new("lotw-chunks-busy");
    // Ten owed: the first of the eleven has no known time.
    let engine = shared(&d, 11);
    let rows = engine_lock(&engine).log_rows();
    let ids = station::lotw_unsent_ids(&rows).expect("read");
    let plans = Rc::new(Cell::new(0usize));
    let hook = {
        let (engine, plans, raced) = (Arc::clone(&engine), Rc::clone(&plans), ids[3]);
        move || {
            plans.set(plans.get() + 1);
            if plans.get() > 1 {
                // Every plan of the second chunk: another writer changes one of its contacts.
                let stamp = qrz_stamp(raced, plans.get() as i64);
                let (made, _) = change_ops(&engine, raced, None, &[stamp], "theirs");
                assert!(matches!(made, Ok(Ok(_))), "their stamp is made");
            }
        }
    };
    let (made, durability) = racing(hook, || {
        mark_lotw_uploaded_in_chunks(&engine, 1_900_000_000, 3)
    });
    let said = made.expect_err("the second chunk kept changing");
    assert!(said.contains("3 of 10"), "it says how far it got: {said}");
    assert_eq!(
        plans.get(),
        1 + PLANS,
        "the first chunk planned once, the second {PLANS} times, and nothing after it"
    );
    assert_eq!(durability.len(), 1, "the first chunk's change, to wait for");
    durability
        .wait(DURABLE_WAIT)
        .expect("the first chunk on disk");
    flush(&engine_lock(&engine));
    for (k, &id) in ids.iter().enumerate() {
        assert_eq!(
            stored_row(&d, id).upload.lotw.is_some(),
            k < 3,
            "contact {k}: the first chunk stands, and nothing after it was made"
        );
    }
    assert_eq!(
        stored_row(&d, ids[3]).upload.qrz.map(|s| s.when_unix),
        Some((1 + PLANS) as i64),
        "every one of their stamps was made"
    );

    let (again, durability) = mark_lotw_uploaded_in_chunks(&engine, 1_900_000_100, 3);
    assert_eq!(again, Ok(7), "made again, only what is still owed");
    durability.wait(DURABLE_WAIT).expect("on disk");
    for (k, &id) in ids.iter().enumerate() {
        assert_eq!(
            stored_row(&d, id).upload.lotw.map(|s| s.when_unix),
            Some(if k < 3 { 1_900_000_000 } else { 1_900_000_100 }),
            "contact {k}: stamped once, by the declaration that reached it"
        );
    }
}

/// A contact a change settles after the pick — a LoTW upload stamps it while the declaration works
/// through the chunks before its own — is no longer owed when its chunk is planned, and is left as
/// that change made it: the declaration never writes "already uploaded" over what an upload
/// recorded. Every other contact is declared.
#[test]
fn a_contact_an_upload_stamps_before_its_chunk_is_left_as_the_upload_made_it() {
    let d = Dir::new("lotw-chunks-settled");
    // Ten owed: the first of the eleven has no known time.
    let engine = shared(&d, 11);
    let rows = engine_lock(&engine).log_rows();
    let ids = station::lotw_unsent_ids(&rows).expect("read");
    let uploaded = ids[5];
    let plans = Rc::new(Cell::new(0usize));
    let hook = {
        let (engine, plans) = (Arc::clone(&engine), Rc::clone(&plans));
        move || {
            plans.set(plans.get() + 1);
            if plans.get() == 1 {
                // While the first chunk is planned: an upload's stamp on a contact of the second.
                let pending = LogOp::Stamp {
                    id: uploaded,
                    service: UploadService::Lotw,
                    status: UploadStatus {
                        outcome: UploadOutcome::Pending,
                        when_unix: 7,
                        detail: None,
                    },
                };
                let (made, _) = change_ops(&engine, uploaded, None, &[pending], "a LoTW upload");
                assert!(matches!(made, Ok(Ok(_))), "the upload's stamp is made");
            }
        }
    };
    let (made, durability) = racing(hook, || {
        mark_lotw_uploaded_in_chunks(&engine, 1_900_000_000, 3)
    });
    assert_eq!(
        made,
        Ok(9),
        "every contact still owed when its chunk was planned"
    );
    durability.wait(DURABLE_WAIT).expect("on disk");
    let upload = stored_row(&d, uploaded).upload.lotw.expect("stamped");
    assert_eq!(
        (upload.outcome, upload.when_unix),
        (UploadOutcome::Pending, 7),
        "the upload's own stamp stands"
    );
    for &id in ids.iter().filter(|&&id| id != uploaded) {
        assert_eq!(
            stored_row(&d, id).upload.lotw.map(|s| s.when_unix),
            Some(1_900_000_000),
            "and every other contact is declared"
        );
    }
}

/// On the 1.13 path the declaration is saved once it is in `log.adi`, its home there: the chunks'
/// changes, joined, are waited for to the last one, so when the command returns the file holds
/// every stamp — not only the first chunk's.
#[test]
fn on_the_1_13_path_every_chunk_is_in_log_adi_when_the_declaration_is_saved() {
    let d = Dir::new("lotw-chunks-1-13");
    std::fs::write(d.log(), legacy_log(11)).unwrap();
    let mut e = Engine::new("K2DEF", "FN31", 0);
    e.set_log_path(d.log());
    assert!(e.log_on_file(), "premise: the 1.13 path");
    let engine = Arc::new(Mutex::new(e));
    let (made, durability) = mark_lotw_uploaded_in_chunks(&engine, 1_900_000_000, 3);
    assert_eq!(made, Ok(10), "every owed contact is stamped");
    assert_eq!(durability.len(), 4, "four changes to wait for");
    durability.wait(DURABLE_WAIT).expect("in log.adi");
    let on_disk = tempo_core::logbook::Logbook::load(&d.log());
    assert_eq!(
        on_disk
            .records()
            .iter()
            .filter(|r| r
                .upload
                .lotw
                .as_ref()
                .is_some_and(|s| s.when_unix == 1_900_000_000))
            .count(),
        10,
        "log.adi holds every chunk's stamps"
    );
}

/// The declaration moves at the pace the store takes it: each chunk is in the store before the
/// next is planned. So its changes never pile up in flight, where each later commit, under the
/// Engine lock, and each later plan's read would look through them row by row — a backlog the
/// size of the log on a big one, since the store's writer takes a few thousand rows a second.
/// Here the writer is held while the first chunk is made, and let go a moment later: the second
/// chunk is planned only once the first is in the store.
#[test]
fn each_chunk_is_in_the_store_before_the_next_is_planned() {
    let d = Dir::new("lotw-chunks-paced");
    // Ten owed: the first of the eleven has no known time.
    let engine = shared(&d, 11);
    let seen = Rc::new(RefCell::new(Vec::new()));
    let hook = {
        let (seen, db) = (Rc::clone(&seen), d.db());
        move || {
            // What the store holds as each chunk is planned, with no wait for the writer.
            seen.borrow_mut().push(lotw_in_store(&db));
            if seen.borrow().len() == 1 {
                let hold = WriteHold::take(&db).expect("hold the writer");
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(300));
                    drop(hold);
                });
            }
        }
    };
    let (made, durability) = racing(hook, || {
        mark_lotw_uploaded_in_chunks(&engine, 1_900_000_000, 3)
    });
    assert_eq!(made, Ok(10), "every owed contact is stamped");
    assert_eq!(
        *seen.borrow(),
        [0, 3, 6, 9],
        "each chunk planned once the chunks before it are in the store"
    );
    durability.wait(DURABLE_WAIT).expect("on disk");
}

/// How many contacts the store at `db` holds with a country, as it stands.
fn with_country_in_store(db: &std::path::Path) -> usize {
    tempo_core::logbook::sqlite::LogDb::open(db)
        .unwrap()
        .load_all()
        .unwrap()
        .iter()
        .filter(|r| r.country.is_some())
        .count()
}

/// The fill job moves at the pace the store takes it: a chunk of fills is planned only once every
/// chunk but the one made last is in the store — the writer takes that one while the next is
/// planned — and the last, which carries `fill_ver`, only once every earlier fill is. On the first
/// launch after an update it may fill every contact of a big log while every screen is loading.
/// Here the writer is held while the first chunk is made, and let go a moment later.
#[test]
fn a_chunk_of_fills_is_planned_only_once_the_chunks_before_the_last_are_stored() {
    let d = Dir::new("fill-chunks-paced");
    let engine = shared(&d, 10);
    let fills: Vec<LogFill> = stored(&d)
        .iter()
        .filter_map(|r| r.id)
        .map(|id| LogFill {
            id,
            country: Some("Found".into()),
            state: None,
        })
        .collect();
    assert_eq!(
        (fills.len(), with_country_in_store(&d.db())),
        (10, 0),
        "premise: ten contacts, none with a country yet"
    );
    let seen = Rc::new(RefCell::new(Vec::new()));
    let hook = {
        let (seen, db) = (Rc::clone(&seen), d.db());
        move || {
            // What the store holds as each chunk is planned, with no wait for the writer.
            seen.borrow_mut().push(with_country_in_store(&db));
            if seen.borrow().len() == 1 {
                let hold = WriteHold::take(&db).expect("hold the writer");
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(300));
                    drop(hold);
                });
            }
        }
    };
    let filled = racing(hook, || fill_in_chunks(&engine, &fills, 7, 3)).expect("the job writes");
    assert_eq!(filled, 10, "every contact gains its country");
    let seen = seen.borrow().clone();
    assert_eq!(seen.len(), 4, "four chunks planned once each: {seen:?}");
    assert_eq!(
        seen[1], 0,
        "premise: the writer was held while the second chunk was planned"
    );
    assert!(
        seen[2] >= 3,
        "each chunk planned once the chunks before the last made are in the store: {seen:?}"
    );
    assert_eq!(
        seen[3], 9,
        "the last chunk, with fill_ver, planned once every earlier fill is in the store"
    );
}

// ── Logbook ▸ Check confirmations ───────────────────────────────────────────────────────────

/// One ADIF record: `call` on `band` in `mode` at `hhmmss` UTC on 2026-10-01, with `more`.
fn adif_row(call: &str, band: &str, mode: &str, hhmmss: &str, more: &str) -> String {
    format!(
        "<CALL:{}>{call}<BAND:{}>{band}<MODE:{}>{mode}<QSO_DATE:8>20261001<TIME_ON:6>{hhmmss}\
         {more}<EOR>\n",
        call.len(),
        band.len(),
        mode.len()
    )
}

/// LoTW's answer as its downloads read: the banner, `rows`, and the end marker.
fn lotw_answer(rows: &[String]) -> String {
    format!(
        "ARRL Logbook of the World Status Report\n<PROGRAMID:4>LoTW\n<eoh>\n{}<APP_LoTW_EOF>\n",
        rows.concat()
    )
}

/// The contacts an ADIF text holds, as the log would read them.
fn contacts(rows: &[String]) -> Vec<QsoRecord> {
    tempo_core::logbook::parse_adif(&rows.concat())
}

/// A shared engine on the store of `d`, holding `log`: written to `log.adi` as the operator's own
/// ADIF, and taken in by the store as an operator's log is. Every contact `K…` is the United
/// States, so the hot index knows an entity for it.
fn holding(d: &Dir, log: &[QsoRecord]) -> Arc<Mutex<Engine>> {
    let mut text = adif_header();
    for r in log {
        text.push_str(&tempo_core::logbook::adif_record_own_log(r));
    }
    std::fs::write(d.log(), text).unwrap();
    let mut e = engine_on_store(d);
    flush(&e);
    e.set_dxcc_resolver(|call| call.starts_with('K').then(|| "United States".to_string()));
    Arc::new(Mutex::new(e))
}

/// The check, as the command reads it: with the Engine lock released, for K2DEF, the call
/// `engine_on_store`'s station keeps.
fn check_of(
    engine: &Mutex<Engine>,
    report: &str,
    own: &str,
) -> tempo_core::reconcile::check::ConfirmationCheck {
    station::check_lotw_confirmations(&crate::engine::log_plan(engine), report, own, Some("K2DEF"))
        .expect("the check reads the log")
        .check
}

/// The contact `call` at `hhmmss`, as the store holds it.
fn contact_at(engine: &Mutex<Engine>, call: &str, hhmmss: &str) -> QsoRecord {
    let when = contacts(&[adif_row(call, "20m", "FT8", hhmmss, "")])[0].when_unix;
    let found: Vec<QsoRecord> = engine
        .stored_records()
        .into_iter()
        .filter(|r| r.call == call && r.when_unix == when)
        .collect();
    assert_eq!(found.len(), 1, "{call} at {hhmmss}");
    found.into_iter().next().unwrap()
}

/// #400's pair, both its marks 1.17.0's, and an S2 contact, built by replaying 1.17.0's merges
/// (`tempo_core::reconcile::check::replay`): W1AW on 20 m FT8 at 06:00 and 18:00, where 1.17.0's
/// own-QSO pull marked 06:00 Accepted from 18:00's upload and a later sync put 18:00's
/// confirmation (DXCC) on 06:00; and K1ABC on 20 m FT8 at 10:00, which got the confirmation of a
/// 15:00 QSO this log does not hold, while LoTW holds 10:00 itself unconfirmed. The log, LoTW's
/// confirmation download and its own-QSO list.
fn misplaced_scene() -> (Vec<QsoRecord>, String, String) {
    use tempo_core::reconcile::check::replay::{echoed_by_1_17, left_by_1_17};
    let confirmations = lotw_answer(&[
        adif_row(
            "W1AW",
            "20m",
            "FT8",
            "180200",
            "<QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC",
        ),
        adif_row(
            "K1ABC",
            "20m",
            "FT8",
            "150000",
            "<QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC",
        ),
    ]);
    let own = lotw_answer(&[
        adif_row("W1AW", "20m", "FT8", "180000", "<QSL_RCVD:1>Y"),
        adif_row("K1ABC", "20m", "FT8", "100000", "<QSL_RCVD:1>N"),
        adif_row("K1ABC", "20m", "FT8", "150000", "<QSL_RCVD:1>Y"),
    ]);
    let mut log = contacts(&[
        adif_row("W1AW", "20m", "FT8", "060000", ""),
        adif_row("W1AW", "20m", "FT8", "180000", ""),
        adif_row("K1ABC", "20m", "FT8", "100000", ""),
    ]);
    // 18:00 and 10:00 were uploaded; 06:00 never was.
    for r in &mut log[1..] {
        r.upload.lotw = Some(UploadStatus {
            outcome: UploadOutcome::Pending,
            when_unix: 1,
            detail: None,
        });
    }
    let echoed = echoed_by_1_17(log, &tempo_core::logbook::parse_adif(&own));
    let log = left_by_1_17(echoed, &tempo_core::logbook::report_rows(&confirmations));
    (log, confirmations, own)
}

/// When the tests' Apply happens: 2026-10-07 18:00:00 UTC.
const APPLIED_AT: u64 = 1_791_396_000;

/// LoTW's confirmation download, as Apply is handed it when LoTW is the one service checked.
fn lotw_only(report: &str) -> Vec<(tempo_core::reconcile::check::Channel, String)> {
    vec![(
        tempo_core::reconcile::check::Channel::Lotw,
        report.to_string(),
    )]
}

/// The LoTW confirmations Apply took off.
fn taken_off(applied: &ConfirmationsApplied) -> usize {
    applied
        .services
        .iter()
        .filter(|s| s.channel == tempo_core::reconcile::check::Channel::Lotw)
        .map(|s| s.confirmations)
        .sum()
}

/// The ticked contacts of `ticked` that are not, as the store holds them, exactly what `before`
/// held of them: each named by its call and time.
fn not_as_before(
    engine: &Mutex<Engine>,
    before: &[QsoRecord],
    ticked: &[tempo_core::reconcile::check::CheckLine],
) -> Vec<String> {
    let now = engine.stored_records();
    let mut ids: Vec<RecordId> = Vec::new();
    for id in ticked.iter().filter_map(|l| l.contact.id) {
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    ids.iter()
        .filter(|id| {
            let was = before.iter().find(|r| r.id == Some(**id));
            let is = now.iter().find(|r| r.id == Some(**id));
            was != is
        })
        .map(|id| {
            let r = before
                .iter()
                .find(|r| r.id == Some(*id))
                .expect("held before");
            format!("{}@{}", r.call, r.when_unix)
        })
        .collect()
}

/// ★ Apply's before-file puts every change back. Imported through Logbook ▸ Import ADIF, it
/// leaves each contact a ticked line changed exactly as it was before Apply (the confirmation,
/// its credit code and the upload mark all back), while the contact that gained LoTW's
/// confirmation keeps it: an import only adds. The positive control comes first: a before-file
/// holding no contact puts nothing back, and this test sees that.
#[test]
fn the_before_file_imported_puts_every_change_back() {
    use tempo_core::reconcile::check::CheckLine;
    let d = Dir::new("check-before-file");
    let (log, report, own) = misplaced_scene();
    let engine = holding(&d, &log);
    let check = check_of(&engine, &report, &own);
    let ticked: Vec<CheckLine> = check
        .lines
        .iter()
        .filter(|l| l.decisive())
        .cloned()
        .collect();
    assert_eq!(ticked.len(), 3, "{:#?}", check.lines);
    let before = engine.stored_records();

    let (applied, durability) =
        apply_confirmation_check(&engine, &lotw_only(&report), &ticked, APPLIED_AT);
    durability.wait(DURABLE_WAIT).expect("on disk");
    let applied = applied.expect("applied");
    assert_eq!((taken_off(&applied), applied.uploads), (2, 1));
    let file = applied.before_file.expect("a before-file");
    assert_eq!(
        file,
        d.0.join(before_file_name(APPLIED_AT)),
        "beside log.adi"
    );
    assert_eq!(
        not_as_before(&engine, &before, &ticked).len(),
        2,
        "Apply changed both ticked contacts"
    );

    // The control: a before-file holding no contact puts nothing back.
    let (made, written) = until_written(|| import_adif(&engine, &adif_header()));
    written.wait(DURABLE_WAIT).expect("on disk");
    made.expect("imported");
    assert_eq!(
        not_as_before(&engine, &before, &ticked).len(),
        2,
        "an empty before-file puts nothing back, and the comparison sees it"
    );

    let text = std::fs::read_to_string(&file).expect("the before-file reads");
    let (made, written) = until_written(|| import_adif(&engine, &text));
    written.wait(DURABLE_WAIT).expect("on disk");
    let (added, skipped, ..) = made.expect("imported");
    assert_eq!(
        (added, skipped),
        (0, 2),
        "both rows are contacts the log holds"
    );
    assert_eq!(
        not_as_before(&engine, &before, &ticked),
        Vec::<String>::new(),
        "every ticked contact is back as it was"
    );
    let gained = contact_at(&engine, "W1AW", "180000");
    assert!(
        gained.qsl_rcvd.lotw && gained.credit_granted == ["DXCC"],
        "18:00 keeps the confirmation LoTW holds for it: {gained:?}"
    );
}

/// ★ Apply changes a ticked contact only while it still holds what its line showed: a paper card
/// marked after the check is a change, so that contact keeps its LoTW confirmation and the card,
/// while the other ticked contact changes. The before-file holds only the contact that changed.
#[test]
fn a_contact_changed_after_the_check_is_left_alone() {
    use tempo_core::reconcile::check::CheckLine;
    let d = Dir::new("check-changed-since");
    let (log, report, own) = misplaced_scene();
    let engine = holding(&d, &log);
    let check = check_of(&engine, &report, &own);
    let ticked: Vec<CheckLine> = check
        .lines
        .iter()
        .filter(|l| l.decisive())
        .cloned()
        .collect();
    assert_eq!(ticked.len(), 3, "{:#?}", check.lines);

    // After the check, before Apply: K1ABC's paper card arrives.
    let id = contact_at(&engine, "K1ABC", "100000").id.expect("an id");
    let (made, written) = change_ops(&engine, id, None, &[card(id)], "test");
    written.wait(DURABLE_WAIT).expect("on disk");
    assert!(matches!(made, Ok(Ok(_))), "{made:?}");

    let (applied, durability) =
        apply_confirmation_check(&engine, &lotw_only(&report), &ticked, APPLIED_AT);
    durability.wait(DURABLE_WAIT).expect("on disk");
    let applied = applied.expect("applied");
    assert_eq!(
        (taken_off(&applied), applied.uploads),
        (1, 1),
        "W1AW's two lines are made; K1ABC's is not"
    );
    let carded = contact_at(&engine, "K1ABC", "100000");
    assert!(
        carded.qsl_rcvd.card && carded.qsl_rcvd.lotw && carded.credit_granted == ["DXCC"],
        "K1ABC is as the operator left it: {carded:?}"
    );
    let moved = contact_at(&engine, "W1AW", "060000");
    assert!(
        !moved.qsl_rcvd.any() && moved.credit_granted.is_empty() && moved.upload.lotw.is_none(),
        "W1AW at 06:00 is as it was before 1.17.0: {moved:?}"
    );
    let file = applied.before_file.expect("a before-file");
    let kept = tempo_core::logbook::parse_adif(&std::fs::read_to_string(&file).unwrap());
    let kept: Vec<(&str, u64)> = kept
        .iter()
        .map(|r| (r.call.as_str(), r.when_unix))
        .collect();
    assert_eq!(
        kept,
        [("W1AW", moved.when_unix)],
        "the file holds the contact that changed, and only it"
    );
}

/// ★ A confirmation taken off reaches the hot index: the confirmed badge (an entity confirmed on
/// a band) follows the removal, and the index answers as one built from the store. The change
/// is `Key`, which moves the watermarks every fold keyed on the log's content reads; an upload
/// mark cleared alone is a `Stamp`, which moves none of them.
#[test]
fn a_confirmation_taken_off_takes_the_badge_off_and_the_index_follows() {
    use tempo_core::reconcile::check::{LineClass, Mark};
    let d = Dir::new("check-hot-index");
    let (log, report, own) = misplaced_scene();
    let engine = holding(&d, &log);
    let badge = |e: &Mutex<Engine>| {
        engine_lock(e)
            .station()
            .hot()
            .entity_confirmed_on("United States", "20m")
    };
    let marks = |e: &Mutex<Engine>| engine_lock(e).station().marks();
    assert!(badge(&engine), "K1ABC's misplaced confirmation confirms it");
    the_index_is_the_stores(&engine, &d, "before");
    let check = check_of(&engine, &report, &own);
    let k1abc = check
        .lines
        .iter()
        .find(|l| l.class == LineClass::Contradicted)
        .cloned()
        .expect("K1ABC's line");

    let was = marks(&engine);
    let (made, durability) = confirmation_repairs(&engine, std::slice::from_ref(&k1abc));
    durability.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(made, Ok(1));
    let now = marks(&engine);
    assert!(
        now.index_rev > was.index_rev && now.key_rev > was.key_rev && now.shape_rev > was.shape_rev,
        "a confirmation taken off is a Key change: {was:?} → {now:?}"
    );
    assert!(!badge(&engine), "the badge follows the removal");
    the_index_is_the_stores(&engine, &d, "after a confirmation is taken off");

    let upload = check
        .lines
        .iter()
        .find(|l| l.mark == Mark::LotwUpload)
        .cloned()
        .expect("W1AW's upload line");
    let was = marks(&engine);
    let (made, durability) = confirmation_repairs(&engine, std::slice::from_ref(&upload));
    durability.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(made, Ok(1));
    let now = marks(&engine);
    assert!(now.revision > was.revision, "the change was made");
    assert_eq!(
        (now.index_rev, now.key_rev, now.shape_rev),
        (was.index_rev, was.key_rev, was.shape_rev),
        "an upload mark cleared alone is a Stamp"
    );
    assert!(
        contact_at(&engine, "W1AW", "060000").upload.lotw.is_none(),
        "06:00 is owed to LoTW again"
    );
    the_index_is_the_stores(&engine, &d, "after an upload mark is cleared");
}

/// ★ The check reads every contact of a call either download names, and counts, never lists, the
/// LoTW marks it cannot judge: a confirmation on a contact whose call LoTW names nowhere, one on a
/// contact logged under another call than the one the downloads are for, and an `Accepted` mark
/// on a contact LoTW's own-QSO list does not name.
#[test]
fn the_check_counts_the_marks_no_download_names() {
    use tempo_core::reconcile::check::Unjudged;
    let d = Dir::new("check-counts");
    let (mut log, report, own) = misplaced_scene();
    let mut others = contacts(&[
        adif_row("W9IMP", "20m", "FT8", "120000", "<LOTW_QSL_RCVD:1>Y"),
        adif_row(
            "W9OLD",
            "20m",
            "FT8",
            "120100",
            "<LOTW_QSL_RCVD:1>Y<STATION_CALLSIGN:5>N0OLD",
        ),
        adif_row("W9UPL", "20m", "FT8", "120200", ""),
    ]);
    others[2].upload.lotw = Some(UploadStatus {
        outcome: UploadOutcome::Accepted,
        when_unix: 1,
        detail: None,
    });
    log.extend(others);
    let engine = holding(&d, &log);
    let check = check_of(&engine, &report, &own);
    let listed: Vec<&str> = check
        .lines
        .iter()
        .map(|l| l.contact.call.as_str())
        .collect();
    assert_eq!(listed, ["W1AW", "K1ABC", "W1AW"], "only the scene's lines");
    assert_eq!(
        (check.flags, check.uploads),
        (
            Unjudged {
                unreached: 1,
                out_of_scope: 1
            },
            Unjudged {
                unreached: 1,
                out_of_scope: 0
            }
        )
    );
    assert_eq!(
        check.gains.len(),
        1,
        "W1AW at 18:00 gains LoTW's confirmation"
    );
}

/// eQSL's InBox as its download reads: the banner, then `rows`, the cards sent to the operator.
fn eqsl_answer(rows: &[String]) -> String {
    format!(
        "Received eQSLs for K2DEF\n<PROGRAMID:21>eQSL.cc DownloadInBox\n<ADIF_Ver:5>3.1.6\n<EOH>\n{}",
        rows.concat()
    )
}

/// The three services' checks of the log `engine` holds, for K2DEF, as the commands read them.
fn checks_of(
    engine: &Mutex<Engine>,
    lotw: &str,
    inbox: &str,
    book: &str,
) -> Vec<tempo_core::reconcile::check::CheckLine> {
    let plan = || crate::engine::log_plan(engine);
    let own = Some("K2DEF");
    [
        station::check_lotw_confirmations(&plan(), lotw, &lotw_answer(&[]), own),
        station::check_eqsl_confirmations(&plan(), inbox, own),
        station::check_qrz_confirmations(&plan(), book, own),
    ]
    .into_iter()
    .flat_map(|checked| checked.expect("the check reads the log").check.lines)
    .collect()
}

/// One card of eQSL's InBox: `call` on 20 m FT8 at `hhmmss` UTC on 2026-10-01, with the fields
/// eQSL's DownloadInBox spec puts on every row, its sender's `QSL_SENT` ("always Y") and
/// `QSL_SENT_VIA` ("always E") among them.
fn inbox_card(call: &str, hhmmss: &str) -> String {
    adif_row(
        call,
        "20m",
        "FT8",
        hhmmss,
        "<RST_SENT:3>-10<RST_RCVD:0><QSL_SENT:1>Y<QSL_SENT_VIA:1>E<EQSL_QSL_RCVD:1>Y\
         <EQSL_QSLRDATE:8>20261002",
    )
}

/// ★ An eQSL sync brings the card and leaves the operator's own QSL mark alone. The card's
/// `QSL_SENT`/`QSL_SENT_VIA` are its sender's, and the merge took them for the operator's: every
/// contact a sync matched showed "QSL sent, electronic" whether the operator sent anything or not,
/// and its export told every other logger so.
#[test]
fn an_eqsl_sync_brings_the_card_and_not_the_senders_sent_mark() {
    let d = Dir::new("eqsl-sync-sent-mark");
    let engine = holding(
        &d,
        &contacts(&[adif_row("W1AW", "20m", "FT8", "180000", "")]),
    );
    let inbox = eqsl_answer(&[inbox_card("W1AW", "180100")]);
    let (summary, durability) = until_written(|| merge_eqsl_report(&engine, &inbox));
    durability.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(
        summary.expect("merged").newly_confirmed_any,
        1,
        "premise: the card confirms the contact"
    );
    let held = engine.stored_records();
    assert!(held[0].qsl_rcvd.eqsl, "{:?}", held[0]);
    assert_eq!(
        held[0].qsl_sent,
        tempo_core::logbook::QslSent::default(),
        "the operator sent nothing"
    );
    assert!(
        !adif_record(&held[0]).contains("<QSL_SENT"),
        "nor does the export say so"
    );
}

/// ★ The same at Check confirmations' Apply, which merges eQSL's InBox as the sync does: the
/// contact gains the card, and no QSL mark the operator never made.
#[test]
fn apply_brings_the_eqsl_card_and_not_the_senders_sent_mark() {
    use tempo_core::reconcile::check::Channel;
    let d = Dir::new("eqsl-apply-sent-mark");
    let engine = holding(
        &d,
        &contacts(&[adif_row("W1AW", "20m", "FT8", "180000", "")]),
    );
    let inbox = eqsl_answer(&[inbox_card("W1AW", "180100")]);
    let lines =
        station::check_eqsl_confirmations(&crate::engine::log_plan(&engine), &inbox, Some("K2DEF"))
            .expect("the check reads the log")
            .check
            .lines;
    assert!(lines.is_empty(), "nothing to take off: {lines:#?}");
    let (applied, durability) =
        apply_confirmation_check(&engine, &[(Channel::Eqsl, inbox)], &lines, APPLIED_AT);
    durability.wait(DURABLE_WAIT).expect("on disk");
    let made: Vec<(Channel, usize, usize)> = applied
        .expect("applied")
        .services
        .iter()
        .map(|s| (s.channel, s.confirmations, s.gained))
        .collect();
    assert_eq!(made, [(Channel::Eqsl, 0, 1)], "W1AW gains eQSL's card");
    let held = engine.stored_records();
    assert!(held[0].qsl_rcvd.eqsl, "{:?}", held[0]);
    assert_eq!(
        held[0].qsl_sent,
        tempo_core::logbook::QslSent::default(),
        "the operator sent nothing"
    );
}

/// W1AW's card of 18:01 with what eQSL says of it: AG, its sender's message and grid, and the day
/// eQSL took it in, 2026-10-02.
fn inbox_card_with_facts() -> String {
    adif_row(
        "W1AW",
        "20m",
        "FT8",
        "180100",
        "<RST_SENT:3>-10<QSL_SENT:1>Y<QSL_SENT_VIA:1>E<QSLMSG:10>TNX QSO 73<APP_EQSL_AG:1>Y\
         <GRIDSQUARE:6>FN31pr<EQSL_QSL_RCVD:1>Y<EQSL_QSLRDATE:8>20261002",
    )
}

/// What a contact holds of an eQSL card: the day eQSL took it in, its AG mark, the sender's
/// message, and the contact's grid.
fn card_facts_of(r: &QsoRecord) -> [Option<String>; 4] {
    let extra = |name: &str| {
        r.extra
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.clone())
    };
    [
        extra("EQSL_QSLRDATE"),
        extra("APP_EQSL_AG"),
        extra("APP_NEXUS_EQSL_QSLMSG"),
        r.grid.clone(),
    ]
}

/// What [`inbox_card_with_facts`] leaves on the contact it confirms.
fn facts_the_card_leaves() -> [Option<String>; 4] {
    ["20261002", "Y", "TNX QSO 73", "FN31pr"].map(|v| Some(v.to_string()))
}

/// ★ An eQSL sync keeps what a card says of itself on the contact it confirms, in the store: the
/// day eQSL took it in, its AG mark, the sender's message (as eQSL's own field, never the
/// operator's own `QSLMSG`); and the contact's empty grid takes the sender's.
#[test]
fn an_eqsl_sync_keeps_what_the_card_says_of_itself() {
    let d = Dir::new("eqsl-sync-card-facts");
    let engine = holding(
        &d,
        &contacts(&[adif_row("W1AW", "20m", "FT8", "180000", "")]),
    );
    let inbox = eqsl_answer(&[inbox_card_with_facts()]);
    let (summary, durability) = until_written(|| merge_eqsl_report(&engine, &inbox));
    durability.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(summary.expect("merged").newly_confirmed_any, 1, "premise");
    let held = engine.stored_records();
    assert_eq!(card_facts_of(&held[0]), facts_the_card_leaves());
    assert!(
        !held[0].extra.iter().any(|(k, _)| k == "QSLMSG"),
        "{:?}",
        held[0].extra
    );
}

/// ★ Check confirmations' Apply merges eQSL's InBox as the sync does, so the contact the card
/// confirms keeps the same facts of it.
#[test]
fn apply_keeps_what_the_eqsl_card_says_of_itself_as_the_sync_does() {
    use tempo_core::reconcile::check::Channel;
    let d = Dir::new("eqsl-apply-card-facts");
    let engine = holding(
        &d,
        &contacts(&[adif_row("W1AW", "20m", "FT8", "180000", "")]),
    );
    let inbox = eqsl_answer(&[inbox_card_with_facts()]);
    let lines =
        station::check_eqsl_confirmations(&crate::engine::log_plan(&engine), &inbox, Some("K2DEF"))
            .expect("the check reads the log")
            .check
            .lines;
    assert!(lines.is_empty(), "nothing to take off: {lines:#?}");
    let (applied, durability) =
        apply_confirmation_check(&engine, &[(Channel::Eqsl, inbox)], &lines, APPLIED_AT);
    durability.wait(DURABLE_WAIT).expect("on disk");
    applied.expect("applied");
    let held = engine.stored_records();
    assert_eq!(card_facts_of(&held[0]), facts_the_card_leaves());
}

/// ★ A log from another program that says a contact went to eQSL (`EQSL_QSL_SENT` "Y") imports
/// as an upload already made, so the catch-up sweep sends eQSL only what it does not hold: moving
/// a log to Nexus and saving the eQSL password no longer sends it all to eQSL again. The file's
/// "N" ("do not upload") and a contact with no mark are owed, as before.
#[test]
fn the_catch_up_passes_by_what_another_logger_sent_to_eqsl() {
    use crate::engine::upload_legs::EQSL;
    let d = Dir::new("eqsl-sent-import");
    let engine = holding(&d, &[]);
    let file = adif_header()
        + &adif_row(
            "W1ABC",
            "20m",
            "FT8",
            "120000",
            "<EQSL_QSL_SENT:1>Y<EQSL_QSLSDATE:8>20261002",
        )
        + &adif_row("W1XYZ", "20m", "FT8", "130000", "<EQSL_QSL_SENT:1>N")
        + &adif_row("K1DEF", "20m", "FT8", "140000", "");
    let (made, durability) = until_written(|| import_adif(&engine, &file));
    durability.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(made.expect("imported").0, 3, "premise: all three added");
    let rows = engine_lock(&engine).log_rows();
    let swept: Vec<String> = station::catch_up_records(&rows, EQSL, 256, Default::default())
        .expect("the store reads")
        .into_iter()
        .map(|(r, _)| r.call)
        .collect();
    assert_eq!(swept, ["W1XYZ", "K1DEF"]);
}

/// ★ Apply takes off only what the operator ticked, service by service. #400's pair on W1AW has
/// every service's confirmation of 18:00 on 06:00, each put there by 1.17.0's matcher, and K1ABC
/// holds eQSL's card of a 15:00 QSO this log lacks. Of the four lines only 06:00's eQSL line is
/// ticked: 06:00 loses eQSL's confirmation and keeps LoTW's, its DXCC and QRZ's; K1ABC keeps its
/// card; and 18:00 gains each service's confirmation from the merges. N0SUP, which LoTW confirms,
/// takes the DXCC its row brings since, and that is no gain. Nothing else moves.
#[test]
fn apply_takes_off_only_the_ticked_lines_of_each_service() {
    use tempo_core::reconcile::check::{replay::left_by_1_17, Channel, Mark};
    let d = Dir::new("check-each-service");
    let w1aw = adif_row(
        "W1AW",
        "20m",
        "FT8",
        "180200",
        "<QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC",
    );
    // What LoTW sent the old sync, and what it holds now: N0SUP's DXCC was granted since.
    let lotw_then = lotw_answer(std::slice::from_ref(&w1aw));
    let lotw = lotw_answer(&[
        w1aw,
        adif_row(
            "N0SUP",
            "20m",
            "FT8",
            "120100",
            "<QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC",
        ),
    ]);
    let inbox = eqsl_answer(&[
        adif_row("W1AW", "20m", "FT8", "180100", "<EQSL_QSL_RCVD:1>Y"),
        adif_row("K1ABC", "20m", "FT8", "150000", "<EQSL_QSL_RCVD:1>Y"),
    ]);
    let book = [
        adif_row("W1AW", "20m", "FT8", "180000", "<APP_QRZLOG_STATUS:1>C"),
        adif_row("W1AW", "20m", "FT8", "060000", ""),
    ]
    .concat();
    let mut log = contacts(&[
        adif_row("W1AW", "20m", "FT8", "060000", ""),
        adif_row("W1AW", "20m", "FT8", "180000", ""),
        adif_row("K1ABC", "20m", "FT8", "100000", ""),
        adif_row("N0SUP", "20m", "FT8", "120000", "<LOTW_QSL_RCVD:1>Y"),
    ]);
    for text in [&lotw_then, &inbox, &book] {
        log = left_by_1_17(log, &tempo_core::logbook::report_rows(text));
    }
    let engine = holding(&d, &log);
    let lines = checks_of(&engine, &lotw, &inbox, &book);
    let listed: Vec<(&str, Mark, bool)> = lines
        .iter()
        .map(|l| (l.contact.call.as_str(), l.mark, l.decisive()))
        .collect();
    assert_eq!(
        listed,
        [
            ("W1AW", Mark::Confirmation(Channel::Lotw), true),
            ("W1AW", Mark::Confirmation(Channel::Eqsl), true),
            ("K1ABC", Mark::Confirmation(Channel::Eqsl), false),
            ("W1AW", Mark::Confirmation(Channel::Qrz), true),
        ]
    );
    let before = engine.stored_records();
    let ticked = vec![lines[1].clone()];
    let downloads = vec![
        (Channel::Lotw, lotw),
        (Channel::Eqsl, inbox),
        (Channel::Qrz, book),
    ];
    let (applied, durability) = apply_confirmation_check(&engine, &downloads, &ticked, APPLIED_AT);
    durability.wait(DURABLE_WAIT).expect("on disk");
    let applied = applied.expect("applied");
    let made: Vec<(Channel, usize, usize)> = applied
        .services
        .iter()
        .map(|s| (s.channel, s.confirmations, s.gained))
        .collect();
    assert_eq!(
        made,
        [
            (Channel::Lotw, 0, 1),
            (Channel::Eqsl, 1, 1),
            (Channel::Qrz, 0, 1)
        ]
    );
    assert_eq!(applied.uploads, 0);

    let at = |call: &str, hhmmss: &str| {
        let when = contacts(&[adif_row(call, "20m", "FT8", hhmmss, "")])[0].when_unix;
        before
            .iter()
            .find(|r| r.call == call && r.when_unix == when)
            .cloned()
            .expect("held before")
    };
    let mut expected = Vec::new();
    let mut early = at("W1AW", "060000");
    early.qsl_rcvd.eqsl = false;
    expected.push(early.clone());
    let mut late = at("W1AW", "180000");
    late.qsl_rcvd.lotw = true;
    late.qsl_rcvd.eqsl = true;
    late.qsl_rcvd.qrz = true;
    late.confirmed = true;
    late.award_confirmed = true;
    late.credit_granted = vec!["DXCC".into()];
    expected.push(late);
    expected.push(at("K1ABC", "100000"));
    let mut credited = at("N0SUP", "120000");
    credited.credit_granted = vec!["DXCC".into()];
    expected.push(credited);
    let mut now = engine.stored_records();
    now.sort_by_key(|r| (r.call.clone(), r.when_unix));
    expected.sort_by_key(|r| (r.call.clone(), r.when_unix));
    assert_eq!(
        now, expected,
        "06:00 loses eQSL's alone; 18:00 gains each service's; K1ABC is untouched; N0SUP is credited"
    );
    assert!(
        early.qsl_rcvd.lotw && early.qsl_rcvd.qrz && early.credit_granted == ["DXCC"],
        "premise: the unticked lines' marks are there to keep: {early:?}"
    );
    let file = applied.before_file.expect("a before-file");
    let kept = tempo_core::logbook::parse_adif(&std::fs::read_to_string(&file).unwrap());
    let kept: Vec<(&str, u64)> = kept
        .iter()
        .map(|r| (r.call.as_str(), r.when_unix))
        .collect();
    assert_eq!(
        kept,
        [("W1AW", early.when_unix)],
        "the one contact that changed"
    );
}

/// ★ QRZ's copies of other services' confirmations never reach a contact at Apply. QRZ's book
/// re-reports LoTW's, eQSL's and a card's confirmation, LoTW's credit, and a QSO this log lacks.
/// Apply takes LoTW's misplaced confirmation off 06:00, as ticked, though QRZ's copy of 06:00
/// says LoTW confirms it; 18:00 gains QRZ's own confirmation and LoTW's, and no card or eQSL
/// from QRZ's copies; and no contact is added (Sync from QRZ adds those).
#[test]
fn qrz_s_copies_of_other_services_never_reach_a_contact_at_apply() {
    use tempo_core::reconcile::check::{replay::left_by_1_17, Channel};
    let d = Dir::new("check-qrz-copies");
    let lotw = lotw_answer(&[adif_row(
        "W1AW",
        "20m",
        "FT8",
        "180200",
        "<QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC",
    )]);
    let copies = "<LOTW_QSL_RCVD:1>Y<EQSL_QSL_RCVD:1>Y<QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC";
    let book = [
        adif_row(
            "W1AW",
            "20m",
            "FT8",
            "180000",
            &format!("<APP_QRZLOG_STATUS:1>C{copies}"),
        ),
        adif_row("W1AW", "20m", "FT8", "060000", copies),
        adif_row("K5NEW", "20m", "FT8", "090000", "<APP_QRZLOG_STATUS:1>C"),
    ]
    .concat();
    let log = left_by_1_17(
        contacts(&[
            adif_row("W1AW", "20m", "FT8", "060000", ""),
            adif_row("W1AW", "20m", "FT8", "180000", ""),
        ]),
        &tempo_core::logbook::report_rows(&lotw),
    );
    let engine = holding(&d, &log);
    let lines = checks_of(&engine, &lotw, &eqsl_answer(&[]), &book);
    assert_eq!(lines.len(), 1, "06:00's LoTW line alone: {lines:#?}");
    let (applied, durability) = apply_confirmation_check(
        &engine,
        &[(Channel::Lotw, lotw), (Channel::Qrz, book)],
        &lines,
        APPLIED_AT,
    );
    durability.wait(DURABLE_WAIT).expect("on disk");
    let applied = applied.expect("applied");
    let made: Vec<(Channel, usize, usize)> = applied
        .services
        .iter()
        .map(|s| (s.channel, s.confirmations, s.gained))
        .collect();
    assert_eq!(made, [(Channel::Lotw, 1, 1), (Channel::Qrz, 0, 1)]);
    let now = engine.stored_records();
    assert_eq!(now.len(), 2, "K5NEW is not added: {now:#?}");
    let early = contact_at(&engine, "W1AW", "060000");
    assert_eq!(
        (early.qsl_rcvd, early.credit_granted.as_slice()),
        (Default::default(), &[] as &[String]),
        "06:00 is as it was before 1.17.0: {early:?}"
    );
    let late = contact_at(&engine, "W1AW", "180000");
    assert_eq!(
        late.qsl_rcvd,
        tempo_core::logbook::QslRcvd {
            lotw: true,
            qrz: true,
            ..Default::default()
        },
        "18:00 holds LoTW's word and QRZ's own, and no copy: {late:?}"
    );
    assert_eq!(late.credit_granted, ["DXCC"], "LoTW's row brought it");
}

/// ★ Sync from QRZ never puts back what Check confirmations took off. 1.17.0 put the 18:00
/// contact's LoTW and eQSL confirmations, and LoTW's DXCC, on 06:00, and the check takes them off
/// as ticked. QRZ's book then says LoTW, eQSL and a paper card confirm 06:00, with LoTW's credit:
/// its copies, which are not QRZ's word, so 06:00 keeps none of them (a card would give back the
/// award credit the check took off). QRZ's own confirmation still merges beside copies that do
/// not: 18:00 gains QRZ's confirmation and not the card the same row says it has, and K5NEW,
/// which the log lacks, is added with QRZ's confirmation alone.
#[test]
fn sync_from_qrz_never_puts_back_what_check_confirmations_took_off() {
    use tempo_core::logbook::QslRcvd;
    use tempo_core::reconcile::check::{replay::left_by_1_17, Channel};
    let d = Dir::new("sync-qrz-copies");
    let lotw = lotw_answer(&[adif_row(
        "W1AW",
        "20m",
        "FT8",
        "180200",
        "<QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC",
    )]);
    let inbox = eqsl_answer(&[adif_row(
        "W1AW",
        "20m",
        "FT8",
        "180100",
        "<EQSL_QSL_RCVD:1>Y",
    )]);
    let mut log = contacts(&[
        adif_row("W1AW", "20m", "FT8", "060000", ""),
        adif_row("W1AW", "20m", "FT8", "180000", ""),
    ]);
    for text in [&lotw, &inbox] {
        log = left_by_1_17(log, &tempo_core::logbook::report_rows(text));
    }
    let engine = holding(&d, &log);
    let plan = || crate::engine::log_plan(&engine);
    let lines: Vec<_> = [
        station::check_lotw_confirmations(&plan(), &lotw, &lotw_answer(&[]), Some("K2DEF")),
        station::check_eqsl_confirmations(&plan(), &inbox, Some("K2DEF")),
    ]
    .into_iter()
    .flat_map(|checked| checked.expect("the check reads the log").check.lines)
    .collect();
    assert_eq!(lines.len(), 2, "06:00's LoTW and eQSL lines: {lines:#?}");
    let (applied, durability) = apply_confirmation_check(
        &engine,
        &[(Channel::Lotw, lotw), (Channel::Eqsl, inbox)],
        &lines,
        APPLIED_AT,
    );
    durability.wait(DURABLE_WAIT).expect("on disk");
    applied.expect("applied");
    let early = contact_at(&engine, "W1AW", "060000");
    let late = contact_at(&engine, "W1AW", "180000");
    assert_eq!(
        (early.qsl_rcvd, early.credit_granted.as_slice()),
        (QslRcvd::default(), &[] as &[String]),
        "premise: the check took LoTW's and eQSL's confirmations and the DXCC off 06:00"
    );

    // Sync from QRZ: QRZ's FETCH answer, read as the sync reads it, then merged as it merges it.
    let copies = "<LOTW_QSL_RCVD:1>Y<EQSL_QSL_RCVD:1>Y<QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC";
    let book = [
        adif_row("W1AW", "20m", "FT8", "060000", copies),
        adif_row(
            "W1AW",
            "20m",
            "FT8",
            "180000",
            &format!("<APP_QRZLOG_STATUS:1>C{copies}"),
        ),
        adif_row(
            "K5NEW",
            "20m",
            "FT8",
            "090000",
            &format!("<APP_QRZLOG_STATUS:1>C{copies}"),
        ),
    ]
    .concat();
    let answer = format!(
        "RESULT=OK&COUNT=3&ADIF={}",
        book.replace('<', "&lt;").replace('>', "&gt;")
    );
    let (merged, durability) =
        merge_qrz_report(&engine, &tempo_core::qrz::parse_fetch(&answer).adif);
    durability.wait(DURABLE_WAIT).expect("on disk");
    let (added, summary) = merged.expect("merged");
    let now = |call: &str, hhmmss: &str| {
        let r = contact_at(&engine, call, hhmmss);
        (r.qsl_rcvd, r.award_confirmed, r.credit_granted)
    };
    assert_eq!(
        [
            now("W1AW", "060000"),
            now("W1AW", "180000"),
            now("K5NEW", "090000")
        ],
        [
            (QslRcvd::default(), false, vec![]),
            (
                QslRcvd {
                    card: false,
                    lotw: true,
                    eqsl: true,
                    qrz: true
                },
                true,
                vec!["DXCC".to_string()]
            ),
            (
                QslRcvd {
                    qrz: true,
                    ..QslRcvd::default()
                },
                false,
                vec![]
            ),
        ],
        "06:00 keeps none of QRZ's copies; 18:00 gains QRZ's own confirmation and not its card; \
         K5NEW is added with QRZ's alone"
    );
    assert_eq!((added, summary.matched), (1, 2));
    // Nothing else about the two contacts moved.
    assert_eq!(contact_at(&engine, "W1AW", "060000"), early);
    let mut gained = late;
    gained.qsl_rcvd.qrz = true;
    assert_eq!(contact_at(&engine, "W1AW", "180000"), gained);
}

/// Sync from QRZ's merge of a FETCH answer holding `rows`, read as `sync_qrz_since` reads it: how
/// many contacts it added, and its summary.
fn qrz_synced(
    engine: &Mutex<Engine>,
    rows: &[String],
) -> (usize, tempo_core::reconcile::ReconcileSummary) {
    let answer = format!(
        "RESULT=OK&COUNT={}&ADIF={}",
        rows.len(),
        rows.concat().replace('<', "&lt;").replace('>', "&gt;")
    );
    let (merged, durability) =
        merge_qrz_report(engine, &tempo_core::qrz::parse_fetch(&answer).adif);
    durability.wait(DURABLE_WAIT).expect("on disk");
    merged.expect("merged")
}

/// The contacts the next LoTW upload sends ([`station::lotw_unsent`], read from the store as the
/// upload reads it), as `CALL HH:MM`, in log order.
fn lotw_owed(engine: &Mutex<Engine>) -> Vec<String> {
    let rows = engine_lock(engine).log_rows();
    station::lotw_unsent(&rows)
        .expect("the store reads")
        .iter()
        .map(|r| {
            let (h, m) = (r.when_unix % 86_400 / 3_600, r.when_unix % 3_600 / 60);
            format!("{} {h:02}:{m:02}", r.call)
        })
        .collect()
}

/// [`misplaced_scene`] after Logbook ▸ Check confirmations: its decisive lines applied, among them
/// the upload line that takes 1.17.0's LoTW mark off 06:00, so 06:00 is owed to LoTW again, the
/// only contact that is. The engine, and the ADIF Nexus's QRZ push sent of 06:00 before the check
/// (`adif_record`), the mark in its `APP_TEMPO_UL_LOTW`.
fn lotw_mark_taken_off(d: &Dir) -> (Arc<Mutex<Engine>>, String) {
    use tempo_core::reconcile::check::{CheckLine, Mark};
    let (log, report, own) = misplaced_scene();
    let engine = holding(d, &log);
    let pushed = adif_record(&contact_at(&engine, "W1AW", "060000"));
    assert!(
        pushed.contains("<APP_TEMPO_UL_LOTW:11>accepted|7|"),
        "premise: the push carried 1.17.0's mark: {pushed}"
    );
    let ticked: Vec<CheckLine> = check_of(&engine, &report, &own)
        .lines
        .into_iter()
        .filter(|l| l.decisive())
        .collect();
    assert!(
        ticked.iter().any(|l| l.mark == Mark::LotwUpload),
        "06:00's upload line: {ticked:#?}"
    );
    let (applied, durability) =
        apply_confirmation_check(&engine, &lotw_only(&report), &ticked, APPLIED_AT);
    durability.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(applied.expect("applied").uploads, 1);
    assert_eq!(
        lotw_owed(&engine),
        ["W1AW 06:00"],
        "premise: the check left 06:00 owed to LoTW"
    );
    (engine, pushed)
}

/// ★ Sync from QRZ never puts back the LoTW upload mark Check confirmations took off. 1.17.0's
/// own-QSO pull marked 06:00 as on file at LoTW from 18:00's upload, and the check's upload line
/// takes the mark off, so 06:00 is owed to LoTW again. QRZ's book then says 06:00 was sent to LoTW
/// (`LOTW_QSL_SENT`): its copy, not LoTW's word, so 06:00 stays owed and goes in the next upload.
/// QRZ's own confirmation on the same row still lands.
#[test]
fn sync_from_qrz_never_puts_back_the_lotw_mark_check_confirmations_took_off() {
    let d = Dir::new("sync-qrz-lotw-sent");
    let (engine, _) = lotw_mark_taken_off(&d);
    let synced = qrz_synced(
        &engine,
        &[adif_row(
            "W1AW",
            "20m",
            "FT8",
            "060000",
            "<APP_QRZLOG_STATUS:1>C<LOTW_QSL_SENT:1>Y",
        )],
    );
    let early = contact_at(&engine, "W1AW", "060000");
    assert_eq!(
        (early.qsl_rcvd.qrz, early.upload.lotw, lotw_owed(&engine)),
        (true, None, vec!["W1AW 06:00".to_string()]),
        "QRZ's confirmation lands, its copy of LoTW's sent flag does not, and 06:00 is still owed"
    );
    assert_eq!((synced.0, synced.1.matched), (0, 1));
}

/// ★ Nor the stamp Nexus's own QRZ push carried there. Before the check, Nexus pushed 06:00 to QRZ
/// with 1.17.0's mark in its `APP_TEMPO_UL_LOTW`. If QRZ's book keeps that field and hands it back
/// (not measured), it is Nexus's old word passed back through QRZ, not LoTW's: 06:00 stays owed.
/// LoTW's own-QSO list still marks it, once LoTW holds it.
#[test]
fn sync_from_qrz_never_puts_back_the_lotw_mark_its_push_carried() {
    let d = Dir::new("sync-qrz-lotw-echo");
    let (engine, pushed) = lotw_mark_taken_off(&d);
    qrz_synced(&engine, &[pushed]);
    let mark = |e: &Mutex<Engine>| contact_at(e, "W1AW", "060000").upload.lotw;
    assert_eq!(
        (mark(&engine), lotw_owed(&engine)),
        (None, vec!["W1AW 06:00".to_string()]),
        "the stamp QRZ handed back does not land, and 06:00 is still owed"
    );

    // The control: LoTW's own-QSO list, holding 06:00, marks it with LoTW's time.
    const ECHOED_AT: i64 = APPLIED_AT as i64 + 3_600;
    let (promoted, durability) = merge_lotw_own_echo(
        &engine,
        &lotw_answer(&[adif_row("W1AW", "20m", "FT8", "060000", "<QSL_RCVD:1>N")]),
        ECHOED_AT,
    );
    durability.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(promoted, Ok(1));
    assert_eq!(
        (mark(&engine), lotw_owed(&engine)),
        (
            Some(UploadStatus {
                outcome: UploadOutcome::Accepted,
                when_unix: ECHOED_AT,
                detail: None,
            }),
            vec![]
        )
    );
}

/// ★ Which contacts upload after Sync from QRZ: the LoTW marks QRZ's book no longer brings are the
/// whole change. Owed to LoTW, and in the next upload: K1AAA, held with no LoTW mark, which the
/// book says was sent; K1BBB, whose upload LoTW bounced, which the book hands a later "accepted"
/// stamp; and K5NEW, which the sync adds, and which the book says was sent. Not owed, whatever the
/// book says: K1CCC, uploaded and awaiting LoTW, and K1DDD, which LoTW confirms. What the catch-up
/// sweep sends to QRZ, Club Log and eQSL is as it was: the stamps of those services the book hands
/// back still land (K1EEE, and K5ADD, which the sync adds).
#[test]
fn sync_from_qrz_changes_only_which_contacts_go_to_lotw() {
    use crate::engine::upload_legs::{CLUBLOG, EQSL, QRZ};
    let d = Dir::new("sync-qrz-owed");
    let stamp = |name: &str, value: &str| format!("<{name}:{}>{value}", value.len());
    let row = |call: &str, hhmmss: &str, more: &str| adif_row(call, "20m", "FT8", hhmmss, more);
    let bounced = "rejected|1791000000|record";
    let log = contacts(&[
        row("K1AAA", "010000", ""),
        row("K1BBB", "020000", &stamp("APP_TEMPO_UL_LOTW", bounced)),
        row(
            "K1CCC",
            "030000",
            &stamp("APP_TEMPO_UL_LOTW", "pending|1791000000|"),
        ),
        row("K1DDD", "040000", "<LOTW_QSL_RCVD:1>Y"),
        row(
            "K1EEE",
            "050000",
            &(stamp("APP_TEMPO_UL_QRZ", "accepted|1791000000|")
                + &stamp("APP_TEMPO_UL_EQSL", bounced)),
        ),
        row("K1FFF", "060000", ""),
    ]);
    let engine = holding(&d, &log);
    let all = QRZ | CLUBLOG | EQSL;
    let swept = |e: &Mutex<Engine>| -> Vec<(String, u8)> {
        let rows = engine_lock(e).log_rows();
        station::catch_up_records(&rows, all, 256, Default::default())
            .expect("the store reads")
            .into_iter()
            .map(|(r, legs)| (r.call, legs))
            .collect()
    };
    let calls = |owed: &[(&str, u8)]| -> Vec<(String, u8)> {
        owed.iter().map(|&(c, l)| (c.to_string(), l)).collect()
    };
    assert_eq!(
        (lotw_owed(&engine), swept(&engine)),
        (
            vec![
                "K1AAA 01:00".to_string(),
                "K1BBB 02:00".into(),
                "K1EEE 05:00".into(),
                "K1FFF 06:00".into()
            ],
            calls(&[
                ("K1AAA", all),
                ("K1BBB", all),
                ("K1CCC", all),
                ("K1DDD", all),
                ("K1EEE", CLUBLOG | EQSL),
                ("K1FFF", all)
            ])
        ),
        "premise"
    );

    let later = "accepted|1791100000|";
    let (added, summary) = qrz_synced(
        &engine,
        &[
            row("K1AAA", "010000", "<LOTW_QSL_SENT:1>Y"),
            row("K1BBB", "020000", &stamp("APP_TEMPO_UL_LOTW", later)),
            row(
                "K1CCC",
                "030000",
                &("<LOTW_QSL_SENT:1>Y".to_string() + &stamp("APP_TEMPO_UL_LOTW", later)),
            ),
            row("K1DDD", "040000", "<LOTW_QSL_SENT:1>Y"),
            row(
                "K1EEE",
                "050000",
                &(stamp("APP_TEMPO_UL_CLUBLOG", later) + &stamp("APP_TEMPO_UL_EQSL", later)),
            ),
            row("K1FFF", "060000", "<APP_QRZLOG_STATUS:1>C"),
            row(
                "K5NEW",
                "090000",
                "<APP_QRZLOG_STATUS:1>C<LOTW_QSL_SENT:1>Y",
            ),
            row(
                "K5ADD",
                "100000",
                &(stamp("APP_TEMPO_UL_QRZ", later)
                    + &stamp("APP_TEMPO_UL_CLUBLOG", "duplicate|1791100000|")),
            ),
        ],
    );
    assert_eq!((added, summary.matched), (2, 6));
    // QRZ, Club Log and eQSL first, so a LoTW red below is seen with these already as they were.
    assert_eq!(
        swept(&engine),
        calls(&[
            ("K1AAA", all),
            ("K1BBB", all),
            ("K1CCC", all),
            ("K1DDD", all),
            ("K1FFF", all),
            ("K5NEW", all),
            ("K5ADD", EQSL)
        ]),
        "QRZ, Club Log and eQSL: the sweep sends what it sent before"
    );
    assert_eq!(
        lotw_owed(&engine),
        [
            "K1AAA 01:00",
            "K1BBB 02:00",
            "K1EEE 05:00",
            "K1FFF 06:00",
            "K5NEW 09:00",
            "K5ADD 10:00"
        ],
        "LoTW: K1AAA, K1BBB and K5NEW are owed beside the rest"
    );
}

// ── LoTW, every call on the account ─────────────────────────────────────────────────────────

/// A row of LoTW's downloads for a QSO made under `own` (its `STATION_CALLSIGN`, which LoTW names
/// on every row with `qso_withown=yes`): W1AW on 20 m FT8 at `hhmmss`, with `more`.
fn w1aw_under(own: &str, hhmmss: &str, more: &str) -> String {
    adif_row(
        "W1AW",
        "20m",
        "FT8",
        hhmmss,
        &format!("<STATION_CALLSIGN:{}>{own}{more}", own.len()),
    )
}

/// The one contact the store holds made under `own` (its STATION_CALLSIGN; `None`: it names none).
fn made_under(engine: &Mutex<Engine>, own: Option<&str>) -> QsoRecord {
    let found: Vec<QsoRecord> = engine
        .stored_records()
        .into_iter()
        .filter(|r| r.station_callsign.as_deref() == own)
        .collect();
    assert_eq!(found.len(), 1, "one contact made under {own:?}");
    found.into_iter().next().unwrap()
}

/// LoTW's confirmation download `report`, merged as the sync merges it.
fn lotw_synced(engine: &Mutex<Engine>, report: &str) -> tempo_core::reconcile::ReconcileSummary {
    let (summary, durability) = merge_lotw_report(engine, report);
    durability.wait(DURABLE_WAIT).expect("on disk");
    summary.expect("merged")
}

/// The operator's two calls in one log: K2DEF now, the Settings call `engine_on_store` keeps,
/// and N2OLD before, each with a contact with W1AW on 20 m FT8 in the same second, K2DEF's first
/// in the log, and `k2def` saying whether K2DEF's names its call (an older build's contact names
/// none). Each upload `outcome`, where one is given.
fn two_calls(d: &Dir, k2def: bool, outcome: Option<UploadOutcome>) -> Arc<Mutex<Engine>> {
    let mut log = contacts(&[
        if k2def {
            w1aw_under("K2DEF", "120000", "")
        } else {
            adif_row("W1AW", "20m", "FT8", "120000", "")
        },
        w1aw_under("N2OLD", "120000", ""),
    ]);
    for r in &mut log {
        r.upload.lotw = outcome.map(|outcome| UploadStatus {
            outcome,
            when_unix: 1,
            detail: None,
        });
    }
    let engine = holding(d, &log);
    assert_eq!(engine.stored_records().len(), 2, "premise: both contacts");
    engine
}

/// The rows of LoTW's confirmation download for [`two_calls`], listed N2OLD's first, each with
/// its own credit, so a contact shows by value whose row it took: N2OLD's brings DXCC, K2DEF's
/// WAS.
fn both_calls_confirmed() -> String {
    lotw_answer(&[
        w1aw_under("N2OLD", "120000", "<QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC"),
        w1aw_under("K2DEF", "120000", "<QSL_RCVD:1>Y<CREDIT_GRANTED:3>WAS"),
    ])
}

/// ★ Each LoTW confirmation lands only on the contact made under its own call. The operator
/// changed calls, K2DEF now and N2OLD before, both on one LoTW account, and the download asks for
/// every call on it. Two contacts with W1AW on 20 m FT8 in the same second, one under each call:
/// N2OLD's row takes N2OLD's contact and K2DEF's row K2DEF's, each with its own credit, and
/// neither takes the other's. The rows are listed N2OLD's first and the log holds K2DEF's contact
/// first, so a matcher that compares no call crosses them.
#[test]
fn a_lotw_confirmation_lands_only_on_the_contact_made_under_its_own_call() {
    let d = Dir::new("lotw-own-call");
    let engine = two_calls(&d, true, None);
    let summary = lotw_synced(&engine, &both_calls_confirmed());
    assert_eq!((summary.matched, summary.newly_confirmed), (2, 2));
    for (own, credit) in [("N2OLD", "DXCC"), ("K2DEF", "WAS")] {
        let r = made_under(&engine, Some(own));
        assert_eq!(
            (r.qsl_rcvd.lotw, r.credit_granted),
            (true, vec![credit.to_string()]),
            "{own}'s contact takes its own row's {credit}, and nothing of the other call's"
        );
    }
}

/// A contact that names no call of its own (an older build's, or an import's without
/// STATION_CALLSIGN) is the Settings call's, the call the LoTW upload signs it under: it takes
/// K2DEF's confirmation and its WAS, and N2OLD's row in the same second takes N2OLD's contact,
/// never this one.
#[test]
fn a_contact_naming_no_call_takes_the_settings_call_s_confirmation_alone() {
    let d = Dir::new("lotw-no-call");
    let engine = two_calls(&d, false, None);
    lotw_synced(&engine, &both_calls_confirmed());
    for (own, credit) in [(None, "WAS"), (Some("N2OLD"), "DXCC")] {
        let r = made_under(&engine, own);
        assert_eq!(
            (r.qsl_rcvd.lotw, r.credit_granted),
            (true, vec![credit.to_string()]),
            "the contact made under {own:?} takes {credit} alone"
        );
    }
}

/// A call on the LoTW account that the log holds no contact under (a club call, say) changes
/// nothing: its confirmation of W1AW on 20 m FT8 at 12:00 leaves K2DEF's contact at 12:00 and the
/// contact naming no call at 12:00:10 exactly as they were. Nor is it an orphan: the diagnostics
/// read an orphan as a gap in this log, and would offer to change a contact of another call to
/// match it.
#[test]
fn a_lotw_row_for_a_call_the_log_does_not_hold_changes_nothing() {
    let d = Dir::new("lotw-other-call");
    let engine = holding(
        &d,
        &contacts(&[
            w1aw_under("K2DEF", "120000", ""),
            adif_row("W1AW", "20m", "FT8", "120010", ""),
        ]),
    );
    let before = engine.stored_records();
    let summary = lotw_synced(
        &engine,
        &lotw_answer(&[w1aw_under(
            "W1CLUB",
            "120000",
            "<QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC",
        )]),
    );
    assert_eq!(
        (summary.matched, summary.orphans.len()),
        (0, 0),
        "matched nothing, and no orphan"
    );
    assert_eq!(engine.stored_records(), before, "no contact changed");
}

/// LoTW's own-QSO list names the call each upload was signed under. N2OLD's upload marks N2OLD's
/// contact as on file at LoTW, and never K2DEF's in the same second, which stays Pending: a
/// contact marked on file is no longer owed to LoTW, so a wrong mark would keep K2DEF's from ever
/// being uploaded.
#[test]
fn a_lotw_upload_marks_only_the_contact_made_under_its_own_call() {
    let d = Dir::new("lotw-own-echo");
    let engine = two_calls(&d, true, Some(UploadOutcome::Pending));
    let own = lotw_answer(&[w1aw_under("N2OLD", "120000", "<QSL_RCVD:1>N")]);
    let (promoted, durability) = merge_lotw_own_echo(&engine, &own, 7);
    durability.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(promoted.expect("merged"), 1);
    let outcome = |own: &str| {
        made_under(&engine, Some(own))
            .upload
            .lotw
            .map(|s| s.outcome)
    };
    assert_eq!(
        (outcome("N2OLD"), outcome("K2DEF")),
        (Some(UploadOutcome::Accepted), Some(UploadOutcome::Pending))
    );
}

/// ★ LoTW's sync keeps the QSL detail it downloads — the partner's grid, county, IOTA, ITU zone
/// and prefix — through the canonical store, so the ADIF mirror carries it, and a value a
/// callbook lookup filled at log time gives way to LoTW's (CQZ too) while one the operator gave
/// stays. Filling them queues no upload.
#[test]
fn a_lotw_sync_keeps_the_qsl_detail_and_queues_no_upload() {
    use tempo_core::logbook::callbook::{callbook_filled, CallbookAnswer};
    let d = Dir::new("lotw-detail");
    let engine = holding(&d, &[]);
    {
        let mut e = engine.lock().unwrap();
        e.note_callbook_answer(
            "W1AW",
            CallbookAnswer {
                call: "W1AW".into(),
                grid: Some("FN42".into()),
                cq_zone: Some(4),
                itu_zone: Some(7),
                ..Default::default()
            },
        );
        let mut rec = contacts(&[w1aw_under("K2DEF", "120000", "")]).remove(0);
        rec.qth = Some("Newington".into()); // the operator's own
        e.log_qso(rec);
        assert_eq!(
            e.take_pending_uploads().len(),
            1,
            "premise: the contact's own upload"
        );
    }
    flush(&engine.lock().unwrap());
    let logged = made_under(&engine, Some("K2DEF"));
    assert_eq!(
        callbook_filled(&logged),
        ["CQZ", "GRIDSQUARE", "ITUZ"],
        "premise: the callbook filled them"
    );

    lotw_synced(
        &engine,
        &lotw_answer(&[w1aw_under(
            "K2DEF",
            "120000",
            "<QSL_RCVD:1>Y<GRIDSQUARE:6>FN31PR<CNTY:11>CT,HARTFORD<CQZ:1>5<ITUZ:1>8<PFX:2>W1\
             <IOTA:6>NA-001<QTH:9>Hartford.",
        )]),
    );
    let got = made_under(&engine, Some("K2DEF"));
    assert!(
        got.award_confirmed,
        "premise: the row confirmed the contact"
    );
    let x = |k: &str| tempo_core::logbook::extra_field(&got, k).map(str::to_string);
    assert_eq!(
        (
            got.grid.as_deref(),
            got.ota.iota.as_deref(),
            got.qth.as_deref()
        ),
        (Some("FN31PR"), Some("NA-001"), Some("Newington"))
    );
    assert_eq!(
        (x("CNTY"), x("CQZ"), x("ITUZ"), x("PFX")),
        (
            Some("CT,HARTFORD".into()),
            Some("5".into()),
            Some("8".into()),
            Some("W1".into())
        )
    );
    assert!(
        callbook_filled(&got).is_empty(),
        "LoTW's values carry no mark"
    );
    assert!(
        engine.lock().unwrap().take_pending_uploads().is_empty(),
        "the sync's fill queues no upload"
    );
    // The store holds it, and the ADIF mirror follows it.
    flush(&engine.lock().unwrap());
    assert_eq!(
        stored(&d)
            .iter()
            .filter(|r| r.grid.as_deref() == Some("FN31PR"))
            .count(),
        1
    );
    let mirror = std::fs::read_to_string(d.log()).unwrap();
    assert!(
        mirror.contains("<PFX:2>W1") && mirror.contains("<CNTY:11>CT,HARTFORD"),
        "{mirror}"
    );
}

/// Check confirmations pairs as the sync merges: N2OLD's confirmation is a gain for N2OLD's
/// contact, the one Apply's merge gives it to, and not for K2DEF's in the same second.
#[test]
fn check_confirmations_gains_only_the_contact_made_under_the_row_s_call() {
    let d = Dir::new("lotw-check-gain");
    let engine = two_calls(&d, true, None);
    let report = lotw_answer(&[w1aw_under(
        "N2OLD",
        "120000",
        "<QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC",
    )]);
    let found = station::check_lotw_confirmations(
        &crate::engine::log_plan(&engine),
        &report,
        &lotw_answer(&[]),
        Some("K2DEF"),
    )
    .expect("the check reads the log");
    assert_eq!(
        found.gains,
        [made_under(&engine, Some("N2OLD")).id.unwrap()]
    );
}

/// The check replays 1.17.0's matcher over the rows 1.17.0 downloaded, and those were the Settings
/// call's alone (it asked LoTW for K2DEF's): a row of another call on the account never explains a
/// mark. K2DEF's contact at 06:00 holds a LoTW confirmation and its DXCC that no K2DEF row supports,
/// and N2OLD's row at 18:00 (N2OLD's own contact's) is the oldest-first matcher's for 06:00 on that
/// day. Replayed over it, the line would start ticked and take a confirmation off on the strength
/// of a row 1.17.0 never saw. No row of K2DEF's reaches 06:00, so the mark is counted, not listed.
#[test]
fn the_check_never_explains_a_mark_with_another_call_s_row() {
    let d = Dir::new("lotw-check-replay");
    let engine = holding(
        &d,
        &contacts(&[
            w1aw_under(
                "K2DEF",
                "060000",
                "<LOTW_QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC",
            ),
            w1aw_under("N2OLD", "180000", ""),
        ]),
    );
    let report = lotw_answer(&[w1aw_under(
        "N2OLD",
        "180000",
        "<QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC",
    )]);
    let check = check_of(&engine, &report, &lotw_answer(&[]));
    assert!(check.lines.is_empty(), "no line: {:#?}", check.lines);
    assert_eq!((check.flags.unreached, check.flags.out_of_scope), (1, 0));
    assert_eq!(check.gains.len(), 1, "N2OLD's contact gains its own row");
}

/// Check confirmations counts LoTW's confirmations for a call the log holds no contact under (a
/// club call on the account, W1CLUB), and they change nothing: W1CLUB's row at 14:00 gains no
/// contact, though K2DEF's contact at 14:00, which no row of K2DEF's confirms, is the one contact
/// near it. The log holds K2DEF, also through a contact naming no call (the Settings call's), and
/// N2OLD, so their rows, and a row naming no call, are not counted, and each gains its own contact.
#[test]
fn check_confirmations_counts_the_records_of_a_call_the_log_does_not_hold() {
    let d = Dir::new("lotw-check-other-call");
    let engine = holding(
        &d,
        &contacts(&[
            adif_row("W1AW", "20m", "FT8", "120000", ""),
            w1aw_under("N2OLD", "120000", ""),
            w1aw_under("K2DEF", "140000", ""),
        ]),
    );
    let report = lotw_answer(&[
        w1aw_under("W1CLUB", "140000", "<QSL_RCVD:1>Y"),
        w1aw_under("W1CLUB", "160000", "<QSL_RCVD:1>Y"),
        w1aw_under("N2OLD", "120000", "<QSL_RCVD:1>Y"),
        adif_row("W1AW", "20m", "FT8", "120000", "<QSL_RCVD:1>Y"),
    ]);
    let found = station::check_lotw_confirmations(
        &crate::engine::log_plan(&engine),
        &report,
        &lotw_answer(&[]),
        Some("K2DEF"),
    )
    .expect("the check reads the log");
    assert_eq!(found.other_call_records, 2, "W1CLUB's two");
    let gains: HashSet<RecordId> = found.gains.iter().copied().collect();
    let own: HashSet<RecordId> = [None, Some("N2OLD")]
        .map(|own| made_under(&engine, own).id.unwrap())
        .into();
    assert_eq!(
        (found.gains.len(), gains),
        (2, own),
        "each call's row gains its own contact; W1CLUB's never gains K2DEF's at 14:00"
    );
}

/// ★ A portable suffix is no other call: the operator's contact imported as K2DEF/P, which the
/// program that logged it signed to LoTW under K2DEF, takes K2DEF's confirmation and its WAS.
/// N2OLD's row in the same second, listed first, takes N2OLD's contact, never this one.
#[test]
fn a_portable_contact_takes_its_base_call_s_lotw_confirmation() {
    let d = Dir::new("lotw-portable");
    let engine = holding(
        &d,
        &contacts(&[
            w1aw_under("K2DEF/P", "120000", ""),
            w1aw_under("N2OLD", "120000", ""),
        ]),
    );
    lotw_synced(&engine, &both_calls_confirmed());
    for (own, credit) in [("K2DEF/P", "WAS"), ("N2OLD", "DXCC")] {
        let r = made_under(&engine, Some(own));
        assert_eq!(
            (r.qsl_rcvd.lotw, r.credit_granted),
            (true, vec![credit.to_string()]),
            "{own}'s contact takes {credit} alone"
        );
    }
}

/// The rows 1.17.0 downloaded were the Settings call's as LoTW holds it, so a row LoTW holds under
/// K2DEF/QRP was never one of them, though it pairs as K2DEF's: it never explains a mark. K2DEF's
/// contact at 06:00 holds a LoTW confirmation and its DXCC that no row supports, and K2DEF/QRP's
/// row at 18:00 (its own contact's) is the oldest-first matcher's for 06:00 on that day. Replayed
/// over it, the line would start ticked and take a confirmation off on the strength of a row
/// 1.17.0 never saw, so the mark is counted, not listed.
#[test]
fn the_check_never_explains_a_mark_with_a_suffixed_call_s_row() {
    let d = Dir::new("lotw-check-suffix-replay");
    let engine = holding(
        &d,
        &contacts(&[
            w1aw_under(
                "K2DEF",
                "060000",
                "<LOTW_QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC",
            ),
            w1aw_under("K2DEF/QRP", "180000", ""),
        ]),
    );
    let report = lotw_answer(&[w1aw_under(
        "K2DEF/QRP",
        "180000",
        "<QSL_RCVD:1>Y<CREDIT_GRANTED:4>DXCC",
    )]);
    let check = check_of(&engine, &report, &lotw_answer(&[]));
    assert!(check.lines.is_empty(), "no line: {:#?}", check.lines);
    assert_eq!((check.flags.unreached, check.flags.out_of_scope), (1, 0));
    assert_eq!(
        check.gains.len(),
        1,
        "K2DEF/QRP's contact gains its own row"
    );
}

/// Check confirmations counts LoTW's records for a call the log holds no contact under as its
/// pairing compares calls: a portable suffix is its base call's, a prefix another call. The log
/// holds K2DEF only as K2DEF/P, and N2OLD. K2DEF's row and K2DEF/QRP's are K2DEF's, which the
/// log holds (K2DEF's lands on K2DEF/P's contact; K2DEF/QRP's at 16:00 finds none near it); the
/// records counted are FG/K2DEF's, though at 12:00 and listed first, and the club call W1CLUB's.
#[test]
fn check_confirmations_counts_a_portable_call_as_its_base_call() {
    let d = Dir::new("lotw-check-portable-count");
    let engine = holding(
        &d,
        &contacts(&[
            w1aw_under("K2DEF/P", "120000", ""),
            w1aw_under("N2OLD", "120000", ""),
        ]),
    );
    let report = lotw_answer(&[
        w1aw_under("FG/K2DEF", "120000", "<QSL_RCVD:1>Y"),
        w1aw_under("K2DEF", "120000", "<QSL_RCVD:1>Y"),
        w1aw_under("K2DEF/QRP", "160000", "<QSL_RCVD:1>Y"),
        w1aw_under("W1CLUB", "140000", "<QSL_RCVD:1>Y"),
        w1aw_under("N2OLD", "120000", "<QSL_RCVD:1>Y"),
    ]);
    let found = station::check_lotw_confirmations(
        &crate::engine::log_plan(&engine),
        &report,
        &lotw_answer(&[]),
        Some("K2DEF"),
    )
    .expect("the check reads the log");
    assert_eq!(found.other_call_records, 2, "FG/K2DEF's and W1CLUB's");
    let gains: HashSet<RecordId> = found.gains.iter().copied().collect();
    let own: HashSet<RecordId> = ["K2DEF/P", "N2OLD"]
        .map(|own| made_under(&engine, Some(own)).id.unwrap())
        .into();
    assert_eq!((found.gains.len(), gains), (2, own));
}

/// ★ The stored `COUNTRY` is written back exactly by an edit that leaves the call alone — through
/// the edit form's save and the contact card's (with a field kept as written) alike — even where
/// the resolver names the entity otherwise; one the contact does not hold is filled.
#[test]
fn an_edit_writes_an_imported_country_back_exactly() {
    let d = Dir::new("edit-keeps-country");
    let engine = holding(
        &d,
        &contacts(&[
            adif_row("K1ABC", "20m", "FT8", "100000", "<COUNTRY:7>Germany"),
            adif_row("K2ABC", "20m", "FT8", "110000", ""),
        ]),
    );
    let row = |call: &str| {
        contact_at(
            &engine,
            call,
            if call == "K1ABC" { "100000" } else { "110000" },
        )
    };
    let named = |r: &QsoRecord| {
        let mut edit = QsoEdit::project(r);
        edit.name = Some("Hans".into());
        edit
    };
    let germany = row("K1ABC");
    assert_eq!(germany.country.as_deref(), Some("Germany"), "precondition");
    let id = germany.id.unwrap();
    let (made, dur) = edit_row(
        &engine,
        id,
        &QsoEdit::project(&germany).key(),
        &named(&germany),
    );
    made.expect("reads").expect("made");
    dur.wait(DURABLE_WAIT).unwrap();
    let after = row("K1ABC");
    assert_eq!(after.name.as_deref(), Some("Hans"));
    assert_eq!(
        after.country.as_deref(),
        Some("Germany"),
        "the edit form's save"
    );

    let card = [FieldEdit {
        tag: "CNTY".into(),
        old: None,
        new: Some("MA,ESSEX".into()),
    }];
    let mut edit = named(&after);
    edit.qth = Some("Boston".into());
    let (made, dur) =
        edit_row_with_fields(&engine, id, &QsoEdit::project(&after).key(), &edit, &card);
    made.expect("reads").expect("made");
    dur.wait(DURABLE_WAIT).unwrap();
    let after = row("K1ABC");
    assert_eq!(after.qth.as_deref(), Some("Boston"));
    assert_eq!(
        after.country.as_deref(),
        Some("Germany"),
        "the contact card's save"
    );

    let none = row("K2ABC");
    assert_eq!(none.country, None, "precondition");
    let (made, dur) = edit_row(
        &engine,
        none.id.unwrap(),
        &QsoEdit::project(&none).key(),
        &named(&none),
    );
    made.expect("reads").expect("made");
    dur.wait(DURABLE_WAIT).unwrap();
    assert_eq!(
        row("K2ABC").country.as_deref(),
        Some("United States"),
        "filled where empty"
    );
}

/// ★ Through the store, the country rules of an edit: a stored country naming ANOTHER entity than
/// the contact's DXCC number becomes the number's name (the form's save and the card's), one the
/// table cannot place stays exactly as stored, and a corrected call takes the new call's country —
/// by the form, and by the whole-contact edit a Remote browser sends back with the old country in
/// it.
#[test]
fn an_edit_corrects_a_contradicted_country_and_a_corrected_call_takes_its_own() {
    let d = Dir::new("edit-country-rules");
    let engine = holding(
        &d,
        &contacts(&[
            adif_row(
                "K1N",
                "20m",
                "CW",
                "100000",
                "<DXCC:3>182<COUNTRY:13>United States",
            ),
            adif_row(
                "KG1ABC",
                "20m",
                "CW",
                "110000",
                "<DXCC:3>230<COUNTRY:7>Germany",
            ),
            adif_row(
                "DL1ABC",
                "20m",
                "CW",
                "120000",
                "<DXCC:3>230<COUNTRY:20>Fed. Rep. of Germany",
            ),
            adif_row(
                "DL2ABC",
                "20m",
                "CW",
                "130000",
                "<DXCC:3>230<COUNTRY:20>Fed. Rep. of Germany",
            ),
        ]),
    );
    {
        let mut e = engine_lock(&engine);
        e.set_dxcc_country_resolver(|n| (n == 182).then(|| "Navassa Island".to_string()));
        e.set_country_dxcc_resolver(|text| match text {
            "United States" => Some(291),
            "Fed. Rep. of Germany" => Some(230),
            _ => None,
        });
    }
    let row = |call: &str, hhmmss: &str| contact_at(&engine, call, hhmmss);
    let named = |r: &QsoRecord| {
        let mut edit = QsoEdit::project(r);
        edit.name = Some("Hans".into());
        edit
    };
    let k1n = row("K1N", "100000");
    let (made, dur) = edit_row(
        &engine,
        k1n.id.unwrap(),
        &QsoEdit::project(&k1n).key(),
        &named(&k1n),
    );
    made.expect("reads").expect("made");
    dur.wait(DURABLE_WAIT).unwrap();
    let after = row("K1N", "100000");
    assert_eq!(
        (after.dxcc, after.country.as_deref(), after.name.as_deref()),
        (Some(182), Some("Navassa Island"), Some("Hans")),
        "the form's save names the number's entity"
    );

    let kept = row("KG1ABC", "110000");
    let card = [FieldEdit {
        tag: "CNTY".into(),
        old: None,
        new: Some("MA,ESSEX".into()),
    }];
    let (made, dur) = edit_row_with_fields(
        &engine,
        kept.id.unwrap(),
        &QsoEdit::project(&kept).key(),
        &named(&kept),
        &card,
    );
    made.expect("reads").expect("made");
    dur.wait(DURABLE_WAIT).unwrap();
    let after = row("KG1ABC", "110000");
    assert_eq!(
        (after.dxcc, after.country.as_deref(), after.name.as_deref()),
        (Some(230), Some("Germany"), Some("Hans")),
        "the card's save keeps a text the table cannot place"
    );

    let dl = row("DL1ABC", "120000");
    let mut edit = QsoEdit::project(&dl);
    edit.call = "K1XYZ".into();
    let (made, dur) = edit_row(&engine, dl.id.unwrap(), &QsoEdit::project(&dl).key(), &edit);
    made.expect("reads").expect("made");
    dur.wait(DURABLE_WAIT).unwrap();
    let after = row("K1XYZ", "120000");
    assert_eq!(
        (after.dxcc, after.country.as_deref()),
        (None, Some("United States")),
        "the form's corrected call takes the new call's country"
    );

    let remote = row("DL2ABC", "130000");
    let (made, dur) = update_row(
        &engine,
        remote.id.unwrap(),
        &QsoEdit::project(&remote).key(),
        |r| QsoRecord {
            call: "K2XYZ".into(),
            ..r.clone()
        },
        |_, _| (),
    );
    made.expect("reads").expect("made");
    dur.wait(DURABLE_WAIT).unwrap();
    let after = row("K2XYZ", "130000");
    assert_eq!(
        (after.dxcc, after.country.as_deref()),
        (None, Some("United States")),
        "the whole-contact edit's corrected call takes the new call's country, not the one sent"
    );
}

/// ★ A corrected call saved from the contact card together with changes to fields kept as written
/// goes back out to the connectors with those changes: the copy queued for QRZ, Club Log, eQSL and
/// the others is the row as the whole save left it, not as the call's edit alone did — the store
/// and the services hold the same contact.
#[test]
fn a_corrected_call_saved_with_card_fields_is_queued_with_them() {
    let d = Dir::new("call-fix-with-fields");
    let engine = holding(
        &d,
        &contacts(&[adif_row(
            "DL1ABC",
            "20m",
            "CW",
            "120000",
            "<CNTY:8>MA,ESSEX<QTH:6>Berlin",
        )]),
    );
    engine_lock(&engine).take_pending_uploads();
    let dl = contact_at(&engine, "DL1ABC", "120000");
    let mut edit = QsoEdit::project(&dl);
    edit.call = "K1ABC".into();
    let card = [
        FieldEdit {
            tag: "CNTY".into(),
            old: Some("MA,ESSEX".into()),
            new: Some("MA,SUFFOLK".into()),
        },
        FieldEdit {
            tag: "CQZ".into(),
            old: None,
            new: Some("5".into()),
        },
    ];
    let (made, dur) = edit_row_with_fields(
        &engine,
        dl.id.unwrap(),
        &QsoEdit::project(&dl).key(),
        &edit,
        &card,
    );
    made.expect("reads").expect("made");
    dur.wait(DURABLE_WAIT).unwrap();
    let stored = contact_at(&engine, "K1ABC", "120000");
    let queued = engine_lock(&engine).take_pending_uploads();
    assert_eq!(queued.len(), 1, "the corrected call goes out again");
    let fields = |r: &QsoRecord| {
        (
            r.call.clone(),
            tempo_core::logbook::extra_field(r, "CNTY").map(str::to_string),
            tempo_core::logbook::extra_field(r, "CQZ").map(str::to_string),
        )
    };
    assert_eq!(
        fields(&stored),
        ("K1ABC".into(), Some("MA,SUFFOLK".into()), Some("5".into())),
        "premise: the store holds the card's values"
    );
    assert_eq!(
        fields(&queued[0].rec),
        fields(&stored),
        "the connectors get the same"
    );
}

/// #163: the satellite contacts that went to LoTW with only their downlink band are found in the
/// store, and only they; taking the offer rewrites them into the corrected shape, which the
/// re-upload signs as BAND = the uplink's band. A confirmed one, an unsent one and a bird Nexus
/// does not know are never offered, and nothing changes until the offer is taken.
#[test]
fn past_satellite_uploads_with_the_downlink_band_are_offered_and_rewritten() {
    use tempo_core::logbook::{adif_record_own_log, parse_adif, UploadStatus};
    let row = |call: &str, sat: &str, band: &str, down: f64| {
        let mut r = parse_adif(&format!(
            "<EOH>\n<CALL:{}>{call}<QSO_DATE:8>20240101<TIME_ON:6>010000<BAND:{}>{band}<MODE:2>FM<EOR>\n",
            call.len(),
            band.len()
        ))
        .remove(0);
        r.freq_mhz = down;
        r.prop_mode = Some("SAT".into());
        r.sat_name = Some(sat.into());
        r.upload.lotw = Some(UploadStatus {
            outcome: UploadOutcome::Accepted,
            when_unix: 1_704_000_000,
            detail: None,
        });
        r
    };
    let offered = row("W1AW", "SO-50", "70cm", 436.795);
    let mut confirmed = row("K1ABC", "SO-50", "70cm", 436.795);
    confirmed.qsl_rcvd.lotw = true;
    let mut unsent = row("N0CALL", "SO-50", "70cm", 436.795);
    unsent.upload.lotw = None;
    let unknown = row("W2XYZ", "XW-2A", "2m", 145.67);
    let mut text = adif_header();
    for r in [&offered, &confirmed, &unsent, &unknown] {
        text.push_str(&adif_record_own_log(r));
    }
    let d = Dir::new("sat-band-fix");
    std::fs::write(d.log(), text).unwrap();
    let e = engine_on_store(&d);
    flush(&e);
    let engine = Arc::new(Mutex::new(e));

    let rows = engine_lock(&engine).log_rows();
    let ids = station::lotw_sat_band_fixes(&rows).expect("the store reads");
    assert_eq!(ids.len(), 1, "only the unconfirmed, sent, known bird");
    let id = ids[0];
    assert_eq!(stored_row(&d, id).call, "W1AW");
    assert_eq!(
        stored_row(&d, id).freq_rx_mhz,
        None,
        "nothing changed by asking"
    );

    let (fixed, durability) = fix_sat_bands(&engine, &ids, 1_800_000_000);
    assert_eq!(fixed.expect("made"), vec![id]);
    durability.wait(DURABLE_WAIT).expect("on disk");
    let after = stored_row(&d, id);
    assert_eq!(after.band, "70cm", "still counted on the downlink");
    assert!(
        (after.freq_mhz - 145.85).abs() < 1e-9,
        "FREQ the uplink: {}",
        after.freq_mhz
    );
    assert_eq!(after.freq_rx_mhz, Some(436.795));
    let out = adif_record(&after);
    assert!(
        out.contains("<BAND:2>2m") && out.contains("<BAND_RX:4>70cm"),
        "{out}"
    );
    // Fixed, it is offered no more.
    let rows = engine_lock(&engine).log_rows();
    assert!(station::lotw_sat_band_fixes(&rows).unwrap().is_empty());

    // Owed to the ordinary upload until the re-upload stamps it.
    assert!(station::owed_to_lotw(&stored_row(&d, id)));
}

/// #163 (fourth review): the corrected rewrite is owed to LoTW from the moment it is made, in the
/// same change. If the re-upload never stamps it — the app closed while TQSL ran, a later run of a
/// multi-location batch that never started, the operator editing it mid-run, the rewrite stopping
/// part-way — the ordinary Upload to LoTW still sends it. It is never left rewritten and still
/// marked sent, owed nowhere.
#[test]
fn a_rewritten_satellite_contact_is_owed_to_lotw_until_its_upload_stamps_it() {
    use tempo_core::logbook::{adif_record_own_log, parse_adif, UploadStatus};
    let mut r = parse_adif(
        "<EOH>\n<CALL:4>W1AW<QSO_DATE:8>20240101<TIME_ON:6>010000<BAND:4>70cm<MODE:2>FM<EOR>\n",
    )
    .remove(0);
    r.freq_mhz = 436.795;
    r.prop_mode = Some("SAT".into());
    r.sat_name = Some("SO-50".into());
    r.upload.lotw = Some(UploadStatus {
        outcome: UploadOutcome::Accepted,
        when_unix: 1_704_000_000,
        detail: None,
    });
    let d = Dir::new("sat-fix-owed");
    std::fs::write(d.log(), adif_header() + &adif_record_own_log(&r)).unwrap();
    let e = engine_on_store(&d);
    flush(&e);
    let engine = Arc::new(Mutex::new(e));
    let rows = engine_lock(&engine).log_rows();
    let ids = station::lotw_sat_band_fixes(&rows).unwrap();
    assert_eq!(ids.len(), 1);
    let (fixed, durability) = fix_sat_bands(&engine, &ids, 1_800_000_000);
    assert_eq!(fixed.unwrap(), ids);
    durability.wait(DURABLE_WAIT).unwrap();
    // …and the upload never stamps it.
    let row = stored_row(&d, ids[0]);
    assert!((row.freq_mhz - 145.85).abs() < 1e-9, "rewritten");
    assert!(
        station::owed_to_lotw(&row),
        "owed to the ordinary upload: {:?}",
        row.upload.lotw
    );
    // And never offered a second time: it is the next upload's now.
    let rows = engine_lock(&engine).log_rows();
    assert!(station::lotw_sat_band_fixes(&rows).unwrap().is_empty());
}

// ── Logbook ▸ Import ADIF of a LoTW report ──────────────────────────────────────────────────

/// W1AW's contact on 20 m FT8 at 12:00, and LoTW's report confirming it and a K9ZZZ contact the
/// log does not hold, each row as LoTW writes one: under the station's call, a bare `QSL_RCVD`.
fn lotw_report_scene() -> (Vec<QsoRecord>, Vec<String>) {
    let log = contacts(&[adif_row("W1AW", "20m", "FT8", "120000", "")]);
    let confirmed = "<STATION_CALLSIGN:5>K2DEF<QSL_RCVD:1>Y<QSLRDATE:8>20261005";
    let rows = vec![
        adif_row("W1AW", "20m", "FT8", "120000", confirmed),
        adif_row("K9ZZZ", "20m", "FT8", "130000", confirmed),
    ];
    (log, rows)
}

/// The log's contacts, without the ids the store minted: what two logs are compared by.
fn without_ids(engine: &Mutex<Engine>) -> Vec<QsoRecord> {
    let mut rows: Vec<QsoRecord> = engine
        .stored_records()
        .into_iter()
        .map(|mut r| {
            r.id = None;
            r
        })
        .collect();
    rows.sort_by(|a, b| (a.when_unix, &a.call).cmp(&(b.when_unix, &b.call)));
    rows
}

/// ★ Import ADIF of a LoTW report downloaded by hand at lotw.arrl.org does what Logbook ▸ Sync
/// confirmations' file button does with the same file: each confirmation lands on the LoTW
/// channel of the contact it matches, a confirmation for a contact the log lacks is reported, not
/// added, and the summary is LoTW's last sync. Read as a log, the report's bare `QSL_RCVD` was a
/// paper card and K9ZZZ came in as a QSO the operator never logged.
#[test]
fn importing_a_lotw_report_confirms_on_lotw_and_adds_none() {
    let (mut log, mut rows) = lotw_report_scene();
    // K1ABC's contact, made under the call in Settings, and a confirmation of a QSO made under
    // another call on the account, N2OLD: it is that call's, and lands on no contact of this one.
    log.extend(contacts(&[adif_row("K1ABC", "20m", "FT8", "140000", "")]));
    rows.push(adif_row(
        "K1ABC",
        "20m",
        "FT8",
        "140000",
        "<STATION_CALLSIGN:5>N2OLD<QSL_RCVD:1>Y<QSLRDATE:8>20261005",
    ));
    let report = lotw_answer(&rows);

    let d = Dir::new("import-lotw-report");
    let engine = holding(&d, &log);
    let (made, written) = until_written(|| import_adif(&engine, &report));
    written.wait(DURABLE_WAIT).expect("on disk");
    let (added, skipped, merged, total, unmatched) = made.expect("imported");
    assert_eq!(
        (added, skipped, merged, total, unmatched),
        (0, 1, 1, 2, 1),
        "W1AW confirmed, K9ZZZ not added but counted"
    );
    let w1aw = contact_at(&engine, "W1AW", "120000");
    assert_eq!(
        (w1aw.qsl_rcvd.lotw, w1aw.qsl_rcvd.card, w1aw.award_confirmed),
        (true, false, true),
        "a LoTW confirmation, not a paper card: {w1aw:?}"
    );
    let k1abc = contact_at(&engine, "K1ABC", "140000");
    assert!(
        !k1abc.confirmed,
        "N2OLD's confirmation is not K2DEF's: {k1abc:?}"
    );
    let orphans: Vec<String> = engine_lock(&engine)
        .station()
        .last_lotw_reconcile
        .as_ref()
        .map(|s| s.orphans.iter().map(|o| o.call.clone()).collect())
        .unwrap_or_default();
    assert_eq!(orphans, ["K9ZZZ"], "the unmatched confirmation is reported");

    // Control: Sync confirmations' file button, handed the same file on the same log, leaves
    // the log exactly as the import does.
    let b = Dir::new("import-lotw-report-button");
    let button = holding(&b, &log);
    let (synced, written) = until_written(|| merge_lotw_report(&button, &report));
    written.wait(DURABLE_WAIT).expect("on disk");
    let synced = synced.expect("synced");
    assert_eq!(
        (synced.matched, synced.newly_confirmed, synced.orphans.len()),
        (1, 1, 1)
    );
    assert_eq!(without_ids(&engine), without_ids(&button));
}

/// The control: the same rows in another program's ADIF are that program's log, and import as
/// one: `QSL_RCVD` a paper card, K9ZZZ added.
#[test]
fn the_same_rows_in_another_programs_adif_import_as_a_log() {
    let (log, rows) = lotw_report_scene();
    let other = format!(
        "Exported by another logger\n<PROGRAMID:6>Log4OM\n<EOH>\n{}",
        rows.concat()
    );

    let d = Dir::new("import-lotw-rows-other-program");
    let engine = holding(&d, &log);
    let (made, written) = until_written(|| import_adif(&engine, &other));
    written.wait(DURABLE_WAIT).expect("on disk");
    let (added, skipped, merged, total, unmatched) = made.expect("imported");
    assert_eq!((added, skipped, merged, total, unmatched), (1, 1, 1, 2, 0));
    let w1aw = contact_at(&engine, "W1AW", "120000");
    assert_eq!(
        (w1aw.qsl_rcvd.lotw, w1aw.qsl_rcvd.card),
        (false, true),
        "{w1aw:?}"
    );
    assert!(engine_lock(&engine).station().last_lotw_reconcile.is_none());
}

/// The import preview of a LoTW report counts what its import will do — the confirmations that
/// match, the contacts they change, and those matching none — adds none, and writes nothing.
#[test]
fn the_preview_of_a_lotw_report_counts_its_merge_and_writes_nothing() {
    let (log, rows) = lotw_report_scene();
    let report = lotw_answer(&rows);
    let d = Dir::new("preview-lotw-report");
    let engine = holding(&d, &log);
    assert_eq!(
        preview_import(&engine, &report).expect("the preview"),
        (0, 1, 1, Some(1)),
        "W1AW matches and changes, K9ZZZ matches none, nothing is new"
    );
    assert!(
        !contact_at(&engine, "W1AW", "120000").qsl_rcvd.lotw,
        "nothing written"
    );
    // Another program's file is no LoTW report.
    let other = format!("Exported by another logger\n<EOH>\n{}", rows.concat());
    assert_eq!(
        preview_import(&engine, &other).expect("the preview"),
        (1, 1, 1, None)
    );
}

/// The import's run holds the LoTW merge it made, so its Undo takes the confirmations back off.
#[test]
fn a_lotw_report_imports_in_its_run_and_its_undo_takes_the_confirmations_off() {
    let (log, rows) = lotw_report_scene();
    let report = lotw_answer(&rows);
    let d = Dir::new("import-lotw-report-undo");
    let engine = holding(&d, &log);
    let run = crate::loghistory::new_run();
    let (made, written) = until_written(|| import_adif_in_run(&engine, &report, &run));
    written.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(made.expect("imported"), (0, 1, 1, 1, 1));
    assert!(contact_at(&engine, "W1AW", "120000").qsl_rcvd.lotw);

    let (undone, written) = crate::loghistory::undo_run(&engine, &run);
    assert_eq!(undone.expect("undone").changed, 1);
    written.wait(DURABLE_WAIT).expect("on disk");
    let w1aw = contact_at(&engine, "W1AW", "120000");
    assert!(!w1aw.qsl_rcvd.lotw && !w1aw.confirmed, "{w1aw:?}");
}

/// "Import new only" leaves every contact the log holds as it is, and a LoTW report changes only
/// those: refused, nothing written.
#[test]
fn import_new_only_refuses_a_lotw_report() {
    let (log, rows) = lotw_report_scene();
    let report = lotw_answer(&rows);
    let d = Dir::new("import-lotw-report-new-only");
    let engine = holding(&d, &log);
    let run = crate::loghistory::new_run();
    let (made, _) = import_adif_new_only_in_run(&engine, &report, &run);
    assert!(made.is_err(), "{made:?}");
    assert_eq!(without_ids(&engine).len(), 1);
    assert!(!contact_at(&engine, "W1AW", "120000").qsl_rcvd.lotw);
}

// ── Import ADIF of a LoTW report ▸ Add the unmatched rows as new contacts ───────────────────

/// When the operator pressed Add: what the added contacts' LoTW upload mark is stamped with.
const ADDED_AT: i64 = 1_791_000_000;

/// The log holds W1AW at 12:00. LoTW's report confirms it; confirms K9ZZZ at 13:00 (with its grid,
/// state and DXCC credit) and holds K7XYZ at 15:00 submitted for WAS but unconfirmed, neither in
/// the log; holds K5NOC at 16:00 unconfirmed with no credit; and confirms K1QQQ at 17:00 under
/// another call on the account, N2OLD. Only K9ZZZ and K7XYZ match no contact and count.
fn lotw_unmatched_scene() -> (Vec<QsoRecord>, String) {
    let log = contacts(&[adif_row("W1AW", "20m", "FT8", "120000", "")]);
    let k2def = "<STATION_CALLSIGN:5>K2DEF";
    let report = lotw_answer(&[
        adif_row(
            "W1AW",
            "20m",
            "FT8",
            "120000",
            &format!("{k2def}<QSL_RCVD:1>Y"),
        ),
        adif_row(
            "K9ZZZ",
            "20m",
            "FT8",
            "130000",
            &format!("{k2def}<QSL_RCVD:1>Y<GRIDSQUARE:4>EN52<STATE:2>IL<CREDIT_GRANTED:4>DXCC"),
        ),
        adif_row(
            "K7XYZ",
            "20m",
            "FT8",
            "150000",
            &format!("{k2def}<QSL_RCVD:1>N<CREDIT_SUBMITTED:3>WAS"),
        ),
        adif_row(
            "K5NOC",
            "20m",
            "FT8",
            "160000",
            &format!("{k2def}<QSL_RCVD:1>N"),
        ),
        adif_row(
            "K1QQQ",
            "20m",
            "FT8",
            "170000",
            "<STATION_CALLSIGN:5>N2OLD<QSL_RCVD:1>Y",
        ),
    ]);
    (log, report)
}

/// The log's calls, sorted: what an add is compared by.
fn calls_of(engine: &Mutex<Engine>) -> Vec<String> {
    let mut calls: Vec<String> = engine
        .stored_records()
        .into_iter()
        .map(|r| r.call)
        .collect();
    calls.sort();
    calls
}

/// ★ After Import ADIF of a LoTW report, "Add N unmatched rows as new contacts" adds exactly the
/// rows the import counted as matching no contact, each as LoTW has it, marked uploaded to LoTW
/// so none is owed to LoTW or queued to any connector; pressed again it adds none. Until it is
/// pressed, the import adds none.
#[test]
fn adding_a_lotw_reports_unmatched_rows_adds_exactly_those_and_owes_lotw_none() {
    let (log, report) = lotw_unmatched_scene();
    let d = Dir::new("lotw-add-unmatched");
    let engine = holding(&d, &log);

    let (made, written) = until_written(|| import_adif(&engine, &report));
    written.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(
        made.expect("imported"),
        (0, 1, 1, 1, 2),
        "K9ZZZ and K7XYZ count"
    );
    assert_eq!(
        calls_of(&engine),
        ["W1AW"],
        "nothing added until Add is pressed"
    );
    engine_lock(&engine).take_pending_uploads();

    let run = crate::loghistory::new_run();
    let (made, written) = until_written(|| add_lotw_unmatched(&engine, &report, ADDED_AT, &run));
    written.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(made.expect("added"), (2, 3), "the two the import counted");
    assert_eq!(calls_of(&engine), ["K7XYZ", "K9ZZZ", "W1AW"]);

    let k9zzz = contact_at(&engine, "K9ZZZ", "130000");
    assert_eq!(
        (
            k9zzz.qsl_rcvd.lotw,
            k9zzz.qsl_rcvd.card,
            k9zzz.award_confirmed,
            k9zzz.band.as_str(),
            k9zzz.mode.as_str(),
            k9zzz.grid.as_deref(),
            k9zzz.state.as_deref(),
            k9zzz.credit_granted.clone(),
            k9zzz.time_known,
        ),
        (
            true,
            false,
            true,
            "20m",
            "FT8",
            Some("EN52"),
            Some("IL"),
            vec!["DXCC".to_string()],
            true
        ),
        "{k9zzz:?}"
    );
    let k7xyz = contact_at(&engine, "K7XYZ", "150000");
    assert_eq!(
        (k7xyz.confirmed, k7xyz.credit_submitted.clone()),
        (false, vec!["WAS".to_string()]),
        "{k7xyz:?}"
    );
    for added in [&k9zzz, &k7xyz] {
        let mark = added.upload.lotw.as_ref().map(|s| (s.outcome, s.when_unix));
        assert_eq!(
            (mark, station::owed_to_lotw(added)),
            (Some((UploadOutcome::Accepted, ADDED_AT)), false),
            "LoTW holds {}: never sent back",
            added.call
        );
    }
    assert!(
        engine_lock(&engine).take_pending_uploads().is_empty(),
        "an added row is queued to no connector"
    );

    let again = crate::loghistory::new_run();
    let (made, written) = until_written(|| add_lotw_unmatched(&engine, &report, ADDED_AT, &again));
    written.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(
        made.expect("added"),
        (0, 3),
        "pressed again: each row is now a dupe"
    );
    assert_eq!(calls_of(&engine), ["K7XYZ", "K9ZZZ", "W1AW"]);

    // Its Undo takes out the two it added, and only those.
    let (undone, written) = crate::loghistory::undo_run(&engine, &run);
    assert_eq!(undone.expect("undone").changed, 2);
    written.wait(DURABLE_WAIT).expect("on disk");
    assert_eq!(calls_of(&engine), ["W1AW"]);

    // Control: the probe sees a contact a log path queues.
    engine_lock(&engine).log_qso(qso("K1NEW", 1_791_000_060));
    assert_eq!(engine_lock(&engine).take_pending_uploads().len(), 1);
}

/// Add is LoTW's alone: handed another program's ADIF it refuses, and adds nothing.
#[test]
fn adding_unmatched_rows_refuses_a_file_that_is_not_a_lotw_report() {
    let (log, report) = lotw_unmatched_scene();
    let other = report.replacen(
        "ARRL Logbook of the World Status Report\n<PROGRAMID:4>LoTW",
        "Exported by another logger\n<PROGRAMID:6>Log4OM",
        1,
    );
    assert!(!tempo_core::lotw::is_lotw_adif(&other), "premise");
    let d = Dir::new("lotw-add-unmatched-other");
    let engine = holding(&d, &log);
    let run = crate::loghistory::new_run();
    let (made, written) = until_written(|| add_lotw_unmatched(&engine, &other, ADDED_AT, &run));
    written.wait(DURABLE_WAIT).expect("on disk");
    assert!(made.is_err(), "{made:?}");
    assert_eq!(calls_of(&engine), ["W1AW"]);
}
