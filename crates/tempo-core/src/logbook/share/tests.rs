//! The shared log's proofs at the store: that a change and its outbox entry land together or not at
//! all, that every kind of change — an upload stamp and another build's write among them — moves
//! the feed, that a Client's change is applied once however often it is sent, that a Client's
//! cursor moves with the feed's rows, and that a store from before the feed gains it whole, once,
//! resumably.

use super::*;
use crate::logbook::sqlite::{Batch, Error, LogDb, RowWrite, SCHEMA_VERSION};
use crate::logbook::writer::Change;
use crate::logbook::{
    adif_record_own_log, parse_adif, LogOp, Logbook, QslVia, UploadOutcome, UploadService,
    UploadStatus,
};
use std::sync::Arc;

/// A plain contact with provisional id `n`.
fn rec(call: &str, n: u64) -> QsoRecord {
    let mut r = parse_adif(&format!(
        "<CALL:{}>{call}<QSO_DATE:8>20260701<TIME_ON:6>010203<BAND:3>20m<MODE:3>FT8\
         <GRIDSQUARE:4>EN52<NAME:3>Bob<APP_OTHERLOG_X:5>kept!<EOR>",
        call.len()
    ))
    .remove(0);
    r.id = Some(id(n));
    r
}

fn id(n: u64) -> RecordId {
    RecordId::Provisional {
        hash: n,
        ordinal: 0,
    }
}

fn rows(rs: &[QsoRecord]) -> Vec<RowWrite> {
    rs.iter()
        .map(|r| RowWrite::new(Arc::new(r.clone())))
        .collect()
}

fn write(db: &mut LogDb, rs: &[QsoRecord]) {
    db.apply(Batch {
        upsert: &rows(rs),
        ..Batch::default()
    })
    .expect("written");
}

fn entry(op: &str) -> OutboxEntry {
    OutboxEntry {
        op: op.into(),
        base_key: None,
        made_unix: 1_700_000_000,
        contest: false,
        mine: Vec::new(),
    }
}

fn count(db: &LogDb, sql: &str) -> i64 {
    db.conn_for_tests()
        .query_row(sql, [], |r| r.get(0))
        .unwrap()
}

/// The feed's row for `id`: its number and whether it is a tombstone.
fn fed(db: &LogDb, id: RecordId) -> Option<(u64, bool)> {
    db.conn_for_tests()
        .query_row(
            "SELECT seq, gone FROM share_feed WHERE qso_id = ?1",
            [id.to_string()],
            |r| Ok((r.get::<_, i64>(0)? as u64, r.get(1)?)),
        )
        .optional()
        .unwrap()
}

/// Store `c` as the writer would, in one batch (the chunking is the writer's, proved there).
fn store(db: &mut LogDb, c: &Change) {
    db.apply(Batch {
        clear: c.clear,
        remove: &c.remove,
        upsert: &c.upsert,
        marks: Some(c.marks),
        index_move: !c.stamp_only,
        ..Batch::default()
    })
    .expect("the store accepts the change");
}

/// A store in memory that is part of a shared log.
fn shared_mem() -> LogDb {
    let mut db = LogDb::open_in_memory().unwrap();
    db.enable_sharing().unwrap();
    db
}

/// The store at `path`, part of a shared log (turning it on again is a no-op).
fn shared_at(path: &std::path::Path) -> LogDb {
    let mut db = LogDb::open(path).unwrap();
    db.enable_sharing().unwrap();
    db
}

/// Every schema object the store holds, by type and name.
fn schema(db: &LogDb) -> Vec<(String, String)> {
    let mut st = db
        .conn_for_tests()
        .prepare("SELECT type, name FROM sqlite_master ORDER BY type, name")
        .unwrap();
    st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(|r| r.unwrap())
        .collect()
}

/// The shared log's objects and keys among `db`'s: its tables, its triggers, its `log_meta` keys.
fn share_objects(db: &LogDb) -> Vec<String> {
    let mut found: Vec<String> = schema(db)
        .into_iter()
        .filter(|(_, n)| n.starts_with("share_") || n == "sqlite_sequence")
        .map(|(t, n)| format!("{t} {n}"))
        .collect();
    let mut st = db
        .conn_for_tests()
        .prepare("SELECT k FROM log_meta WHERE k LIKE 'share_%' OR k LIKE 'log_epoch%'")
        .unwrap();
    found.extend(
        st.query_map([], |r| r.get::<_, String>(0))
            .unwrap()
            .map(|r| format!("key {}", r.unwrap())),
    );
    found
}

struct TempDir(std::path::PathBuf);

impl TempDir {
    fn new(tag: &str) -> TempDir {
        let p = std::env::temp_dir().join(format!(
            "nexus-share-{tag}-{}-{}",
            std::process::id(),
            new_epoch()
        ));
        std::fs::create_dir_all(&p).unwrap();
        TempDir(p)
    }
    fn db(&self) -> std::path::PathBuf {
        self.0.join("log.db")
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// ★ A Client's change and its outbox entry are one transaction: a failure on either side, at any
/// point in it, leaves the store on disk with neither — and success leaves both. A failure is made
/// inside the transaction by a test trigger, on the outbox's insert (after the row is written) and
/// on the row's (before the entry is), and the store is then opened again from its file.
#[test]
fn a_change_and_its_outbox_entry_land_together_or_not_at_all() {
    let dir = TempDir::new("outbox");
    let a = rec("K1ABC", 1);
    for (fail_on, table) in [("outbox", "share_outbox"), ("row", "qso")] {
        let mut db = shared_at(&dir.db());
        db.conn_for_tests()
            .execute_batch(&format!(
                "CREATE TEMP TRIGGER boom BEFORE INSERT ON main.{table}
                 BEGIN SELECT RAISE(ABORT, 'the process died here'); END;"
            ))
            .unwrap();
        let refused = db.apply(Batch {
            upsert: &rows(std::slice::from_ref(&a)),
            outbox: &[entry("append K1ABC")],
            ..Batch::default()
        });
        assert!(
            refused.is_err(),
            "{fail_on}: the failure reached the caller"
        );
        drop(db);
        let db = shared_at(&dir.db());
        assert_eq!(
            db.row_count().unwrap(),
            0,
            "{fail_on}: no row without its entry"
        );
        assert_eq!(
            db.outbox_len().unwrap(),
            0,
            "{fail_on}: no entry without its row"
        );
    }
    let mut db = shared_at(&dir.db());
    db.apply(Batch {
        upsert: &rows(std::slice::from_ref(&a)),
        outbox: &[entry("append K1ABC")],
        ..Batch::default()
    })
    .unwrap();
    drop(db);
    let db = shared_at(&dir.db());
    assert_eq!(db.row_count().unwrap(), 1);
    let queued = db.outbox(0, 10).unwrap();
    assert_eq!(queued.len(), 1);
    assert_eq!(queued[0].entry, entry("append K1ABC"));
}

/// A change that is refused for what it is (a row another window changed) writes no outbox entry
/// either: the entry is the change's, and it did not happen.
#[test]
fn a_refused_change_queues_nothing() {
    let mut db = shared_mem();
    let a = rec("K1ABC", 1);
    write(&mut db, std::slice::from_ref(&a));
    let mut b = a.clone();
    b.comment = Some("another window".into());
    write(&mut db, std::slice::from_ref(&b));
    let mut mine = a.clone();
    mine.comment = Some("mine".into());
    let expect =
        std::collections::HashMap::from([(id(1), super::super::sqlite::Expect::Row(Arc::new(a)))]);
    let refused = db.apply(Batch {
        upsert: &rows(&[mine]),
        expect: Some(&expect),
        outbox: &[entry("edit K1ABC")],
        ..Batch::default()
    });
    assert!(matches!(refused, Err(Error::Conflict { .. })));
    assert_eq!(db.outbox_len().unwrap(), 0);
}

/// ★ Every kind of change moves the feed, through the path the app's changes take (the op on the
/// log, its rows into the store): the contact it touched is on the feed at a number past every
/// number before it, live — or a tombstone, for a delete. Upload stamps included: the feed is how a
/// Client learns what Home has uploaded and what has been confirmed.
#[test]
fn every_kind_of_change_moves_the_feed() {
    type Build = fn(RecordId) -> LogOp;
    let edit: Build = |id| {
        let mut r = rec("K1ABD", 0);
        r.id = Some(id);
        LogOp::Edit {
            id,
            rec: Box::new(r),
        }
    };
    let cases: Vec<(&str, Build)> = vec![
        ("append", |_| LogOp::AppendOne(Box::new(rec("N0NEW", 0)))),
        ("append rows", |_| LogOp::AppendRows(vec![rec("N0ROW", 0)])),
        ("edit", edit),
        ("qsl sent", |id| LogOp::MarkQslSent {
            id,
            via: Some(QslVia::Bureau),
            date_unix: 1_700_000_100,
        }),
        ("qsl card", |id| LogOp::MarkQslCard {
            id,
            received: true,
            date_unix: 1_700_000_100,
        }),
        ("sat tag", |id| LogOp::SetSatTag {
            id,
            sat_name: Some("AO-91".into()),
        }),
        ("dxcc", |id| LogOp::SetDxcc {
            id,
            dxcc: Some(291),
            country: Some("United States".into()),
        }),
        ("fields", |id| LogOp::SetFields {
            id,
            fields: vec![("CNTY".into(), Some("MA,Middlesex".into()))],
        }),
        ("upload stamp", |id| LogOp::Stamp {
            id,
            service: UploadService::Qrz,
            status: UploadStatus {
                outcome: UploadOutcome::Accepted,
                when_unix: 1_700_000_200,
                detail: None,
            },
        }),
        ("delete", LogOp::Delete),
    ];
    for (name, build) in cases {
        let mut lb = Logbook::new();
        let mut first = rec("W1AW", 0);
        first.id = None;
        let target = lb.add(first);
        let mut second = rec("K5XYZ", 0);
        second.id = None;
        lb.add(second);
        let mut db = shared_mem();
        let held: Vec<QsoRecord> = lb.records().iter().map(|r| (**r).clone()).collect();
        write(&mut db, &held);
        let before = db.feed_head().unwrap();
        let op = build(target);
        let effects = lb.apply(op.clone());
        assert!(!effects.is_empty(), "{name}: the op touched a row");
        store(&mut db, &Change::of(&op, &effects, &lb, |_| (None, None)));
        let touched: Vec<RecordId> = effects
            .added
            .iter()
            .chain(&effects.changed)
            .chain(&effects.removed)
            .copied()
            .collect();
        for t in touched {
            let (seq, gone) = fed(&db, t).unwrap_or_else(|| panic!("{name}: {t} is on the feed"));
            assert!(seq > before, "{name}: {t} moved past {before} (at {seq})");
            assert_eq!(
                gone,
                name == "delete",
                "{name}: tombstone only for a delete"
            );
        }
        let items = db.feed_after(before, 100).unwrap();
        assert!(
            !items.is_empty(),
            "{name}: a Client past {before} hears of it"
        );
        for item in items {
            match db.rows_by_ids(&[item.id]).unwrap().pop() {
                Some(now) => assert_eq!(
                    item.row.as_ref().map(adif_record_own_log),
                    Some(adif_record_own_log(&now)),
                    "{name}: the feed sends the contact whole, as the store holds it"
                ),
                None => assert_eq!(
                    item.row, None,
                    "{name}: a deleted contact goes as its tombstone"
                ),
            }
        }
    }
}

/// A purge, both ways the store is asked for one: as the one statement (a wholesale replacement,
/// so a new epoch, and every contact a tombstone) and as the operator's Clear naming its rows
/// (every contact a tombstone, which a Client follows like any delete, so the epoch stays).
#[test]
fn a_purge_leaves_a_tombstone_for_every_contact() {
    let all = [rec("K1ABC", 1), rec("K2ABC", 2), rec("K3ABC", 3)];
    let mut db = shared_mem();
    write(&mut db, &all);
    let epoch = db.log_epoch().unwrap();
    db.apply(Batch {
        remove: &[id(1), id(2), id(3)],
        ..Batch::default()
    })
    .unwrap();
    for n in 1..=3 {
        assert_eq!(fed(&db, id(n)).map(|f| f.1), Some(true));
    }
    assert_eq!(
        db.log_epoch().unwrap(),
        epoch,
        "a purge that names its rows is on the feed"
    );

    let mut db = shared_mem();
    write(&mut db, &all);
    let epoch = db.log_epoch().unwrap();
    db.apply(Batch {
        clear: true,
        ..Batch::default()
    })
    .unwrap();
    for n in 1..=3 {
        assert_eq!(fed(&db, id(n)).map(|f| f.1), Some(true));
    }
    assert_ne!(
        db.log_epoch().unwrap(),
        epoch,
        "the one-statement clear is a new log"
    );
}

/// The feed holds one row per contact however often it changes, and its number only rises: it
/// never outgrows the log plus its tombstones. A contact put back after its delete is live again.
#[test]
fn the_feed_is_one_row_per_contact_and_only_rises() {
    let mut db = shared_mem();
    let mut a = rec("K1ABC", 1);
    let mut last = 0;
    for i in 0..5 {
        a.comment = Some(format!("take {i}"));
        write(&mut db, std::slice::from_ref(&a));
        let (seq, gone) = fed(&db, id(1)).unwrap();
        assert!(seq > last && !gone);
        last = seq;
    }
    db.apply(Batch {
        remove: &[id(1)],
        ..Batch::default()
    })
    .unwrap();
    assert_eq!(fed(&db, id(1)).map(|f| f.1), Some(true));
    write(&mut db, std::slice::from_ref(&a));
    assert_eq!(
        fed(&db, id(1)).map(|f| f.1),
        Some(false),
        "put back, live again"
    );
    assert_eq!(count(&db, "SELECT COUNT(*) FROM share_feed"), 1);
    assert_eq!(db.feed_head().unwrap(), fed(&db, id(1)).unwrap().0);
}

/// ⚠️ What an OLDER build writes still moves the feed: it knows nothing of it and writes `qso` with
/// its own statements, and the triggers are part of the store it opened. Shown with plain SQL of
/// the kinds a build from before the feed issues — an insert, an update, a delete — and the id
/// moved under a row.
#[test]
fn a_write_by_an_older_build_still_moves_the_feed() {
    let mut db = shared_mem();
    write(&mut db, &[rec("K1ABC", 1), rec("K2ABC", 2)]);
    let head = db.feed_head().unwrap();
    let conn = db.conn_for_tests();
    conn.execute(
        "UPDATE qso SET comment = 'an older build' WHERE id = ?1",
        [id(1).to_string()],
    )
    .unwrap();
    let (s1, g1) = fed(&db, id(1)).unwrap();
    assert!(s1 > head && !g1);
    db.conn_for_tests()
        .execute("DELETE FROM qso WHERE id = ?1", [id(2).to_string()])
        .unwrap();
    assert_eq!(fed(&db, id(2)).map(|f| f.1), Some(true));
    // A contact with no child rows, whose id can move without a foreign key holding it.
    let mut bare = parse_adif("<CALL:5>K3ABC<QSO_DATE:8>20260701<TIME_ON:4>0102<EOR>").remove(0);
    bare.id = Some(id(3));
    write(&mut db, &[bare]);
    db.conn_for_tests()
        .execute(
            "UPDATE qso SET id = ?1 WHERE id = ?2",
            [id(9).to_string(), id(3).to_string()],
        )
        .unwrap();
    assert_eq!(
        fed(&db, id(3)).map(|f| f.1),
        Some(true),
        "the old id is gone"
    );
    assert_eq!(
        fed(&db, id(9)).map(|f| f.1),
        Some(false),
        "the new one is live"
    );
}

/// ★ A Client's change is applied once however often it is sent. Home dies after the commit and
/// before its answer; the Client sends the change again; the store refuses it as a replay and writes
/// nothing. A refusal moves the high-water too, so its replay is answered, not applied. Each outbox
/// has its own high-water.
#[test]
fn a_change_from_a_client_is_applied_once() {
    let mut db = shared_mem();
    let a = rec("K1ABC", 1);
    let ack = |n| Ack {
        client: "op-pc-2/77",
        n,
        last: true,
    };
    db.apply(Batch {
        upsert: &rows(std::slice::from_ref(&a)),
        ack: Some(ack(1)),
        ..Batch::default()
    })
    .unwrap();
    assert_eq!(db.acked("op-pc-2/77").unwrap(), 1);
    let head = db.feed_head().unwrap();
    let mut again = a.clone();
    again.comment = Some("the replay".into());
    let replay = db.apply(Batch {
        upsert: &rows(&[again]),
        ack: Some(ack(1)),
        ..Batch::default()
    });
    assert!(matches!(
        replay,
        Err(Error::Replayed { n: 1, acked: 1, .. })
    ));
    assert_eq!(db.feed_head().unwrap(), head, "the replay wrote nothing");
    assert_eq!(db.rows_by_ids(&[id(1)]).unwrap()[0].comment, a.comment);

    assert!(
        db.record_ack("op-pc-2/77", 2).unwrap(),
        "a refusal is taken"
    );
    assert!(
        !db.record_ack("op-pc-2/77", 2).unwrap(),
        "and its replay is not"
    );
    assert!(
        !db.record_ack("op-pc-2/77", 1).unwrap(),
        "the high-water never goes back"
    );
    assert_eq!(db.acked("op-pc-2/77").unwrap(), 2);
    assert!(matches!(
        db.apply(Batch {
            ack: Some(ack(2)),
            ..Batch::default()
        }),
        Err(Error::Replayed { .. })
    ));
    // Another outbox — another computer, or this one's new store — starts from nothing.
    assert_eq!(db.acked("op-pc-2/78").unwrap(), 0);
    db.apply(Batch {
        upsert: &rows(&[rec("K2ABC", 2)]),
        ack: Some(Ack {
            client: "op-pc-2/78",
            n: 1,
            last: true,
        }),
        ..Batch::default()
    })
    .unwrap();
    assert_eq!(db.acked("op-pc-2/77").unwrap(), 2);
}

/// ⚠️ An outbox number is never used twice, even once the queue has emptied: Home's high-water for
/// this outbox is the last number it took, and a queue that began again at 1 would be dropped there
/// as a replay.
#[test]
fn outbox_numbers_never_go_back_after_the_queue_empties() {
    let dir = TempDir::new("numbers");
    let mut db = shared_at(&dir.db());
    for i in 0..3 {
        db.apply(Batch {
            outbox: &[entry(&format!("op {i}"))],
            ..Batch::default()
        })
        .unwrap();
    }
    let ns: Vec<u64> = db.outbox(0, 10).unwrap().iter().map(|q| q.n).collect();
    assert_eq!(ns, vec![1, 2, 3]);
    assert_eq!(db.outbox(1, 1).unwrap()[0].n, 2, "after and limit");
    assert_eq!(db.outbox_drop_through(3).unwrap(), 3);
    assert_eq!(db.outbox_len().unwrap(), 0);
    drop(db);
    let mut db = shared_at(&dir.db());
    db.apply(Batch {
        outbox: &[entry("op 3")],
        ..Batch::default()
    })
    .unwrap();
    assert_eq!(db.outbox(0, 10).unwrap()[0].n, 4);
}

/// A Client's cursor moves in the transaction that writes the feed's rows: with no Home to follow
/// the chunk is refused whole, and with one both land.
#[test]
fn the_cursor_moves_with_the_feeds_rows() {
    let mut db = shared_mem();
    assert_eq!(db.link().unwrap(), None);
    let chunk = rows(&[rec("K1ABC", 1)]);
    let cursor = FeedCursor { epoch: 42, seq: 7 };
    assert!(matches!(
        db.apply(Batch {
            upsert: &chunk,
            cursor: Some(cursor),
            ..Batch::default()
        }),
        Err(Error::Unlinked)
    ));
    assert_eq!(db.row_count().unwrap(), 0, "nothing of the chunk landed");
    db.set_link(Some("shack-pc-id")).unwrap();
    assert_eq!(
        db.link().unwrap(),
        Some(Link {
            station: "shack-pc-id".into(),
            epoch: None,
            cursor: 0
        })
    );
    db.apply(Batch {
        upsert: &chunk,
        cursor: Some(cursor),
        ..Batch::default()
    })
    .unwrap();
    assert_eq!(db.row_count().unwrap(), 1);
    assert_eq!(
        db.link().unwrap(),
        Some(Link {
            station: "shack-pc-id".into(),
            epoch: Some(42),
            cursor: 7
        })
    );
    // Following another Home starts again; following none leaves the log this computer's own.
    db.set_link(Some("other-id")).unwrap();
    assert_eq!(
        db.link().unwrap().map(|l| (l.epoch, l.cursor)),
        Some((None, 0))
    );
    db.set_link(None).unwrap();
    assert_eq!(db.link().unwrap(), None);
    assert_eq!(db.row_count().unwrap(), 1, "the copy stays");
}

/// The epoch and the outbox identity are minted when sharing is turned on, kept across opens, and
/// the epoch is drawn again by a restore. The store's schema version does not move: an older build
/// still opens it.
#[test]
fn the_epoch_is_kept_until_the_log_is_replaced() {
    let dir = TempDir::new("epoch");
    let db = shared_at(&dir.db());
    let (epoch, outbox) = (db.log_epoch().unwrap(), db.outbox_id().unwrap());
    assert_ne!(epoch, 0);
    assert_ne!(outbox, 0);
    drop(db);
    let mut db = shared_at(&dir.db());
    assert_eq!(
        db.log_epoch().unwrap(),
        epoch,
        "turning it on again changes nothing"
    );
    assert_eq!(db.outbox_id().unwrap(), outbox);
    let rolled = db.roll_epoch(1_600_000_000).unwrap();
    assert_ne!(rolled, epoch);
    assert_eq!(db.log_epoch().unwrap(), rolled);
    assert_eq!(
        db.epoch_at().unwrap(),
        Some(1_600_000_000),
        "a restore names the backup's moment"
    );
    assert_eq!(
        db.outbox_id().unwrap(),
        outbox,
        "the outbox is this store's, not the log's"
    );
    assert_eq!(db.meta("schema_version").unwrap(), Some(SCHEMA_VERSION));
    assert_eq!(SCHEMA_VERSION, 1, "an older build opens a shared store");
}

/// ★ Every epoch names the moment the log is of: sharing turned on and a clear, now; a restore,
/// the backup's. A Client sends back only its own contacts made after it.
#[test]
fn every_epoch_names_the_moment_its_log_is_of() {
    let mut db = shared_mem();
    let at = db.epoch_at().unwrap().expect("turned on now");
    assert!((now_unix() - at).abs() < 60);
    db.roll_epoch(5).unwrap();
    assert_eq!(db.epoch_at().unwrap(), Some(5));
    db.apply(Batch {
        clear: true,
        ..Batch::default()
    })
    .unwrap();
    assert!((now_unix() - db.epoch_at().unwrap().unwrap()).abs() < 60);
    db.disable_sharing().unwrap();
    assert_eq!(db.epoch_at().unwrap(), None, "leaving takes it out");
}

/// ★ A Client's own contacts are written down with the outbox entry that sends them, in its
/// transaction; a refused answer moves its entry to the list the operator sees, in one; and the
/// outbox's counter says how far it has ever gone, past any emptying, until a new identity.
#[test]
fn a_clients_own_contacts_and_refusals_are_kept() {
    let mut db = shared_mem();
    let mut e = entry(r#"{"kind":"delete","id":"~0000000000000001"}"#);
    e.mine = vec![id(1), id(2)];
    e.made_unix = 100;
    let mut later = entry(r#"{"kind":"delete","id":"~0000000000000003"}"#);
    later.mine = vec![id(3)];
    later.made_unix = 200;
    db.apply(Batch {
        upsert: &rows(&[rec("K1ABC", 1), rec("K2ABC", 2)]),
        outbox: &[e],
        ..Batch::default()
    })
    .unwrap();
    db.apply(Batch {
        upsert: &rows(&[rec("K3ABC", 3)]),
        outbox: &[later],
        ..Batch::default()
    })
    .unwrap();
    let mut all = db.mine_after(0).unwrap();
    all.sort_by_key(|i| i.to_string());
    assert_eq!(all, [id(1), id(2), id(3)]);
    assert_eq!(db.mine_after(150).unwrap(), [id(3)]);
    assert_eq!(db.outbox_last_n().unwrap(), 2);
    assert!(db
        .refuse_entry(1, "changed", Some("<CALL:5>K1ABC<EOR>"))
        .unwrap());
    assert!(!db.refuse_entry(1, "changed", None).unwrap(), "only once");
    let refused = db.refused().unwrap();
    assert_eq!(refused.len(), 1);
    assert_eq!(
        (
            refused[0].n,
            refused[0].why.as_str(),
            refused[0].row_now.as_deref()
        ),
        (1, "changed", Some("<CALL:5>K1ABC<EOR>"))
    );
    assert_eq!(db.outbox(0, 10).unwrap().len(), 1, "the queue moved on");
    db.outbox_drop_through(2).unwrap();
    assert_eq!(db.outbox_last_n().unwrap(), 2, "emptying never rewinds it");
    let before = db.outbox_id().unwrap();
    assert_ne!(db.renew_outbox_id().unwrap(), before);
    assert_eq!(db.outbox_id().unwrap(), db.outbox_id().unwrap());
}

/// ★ A store with sharing off — every store until its computer joins a shared log — is exactly the
/// store it was before the shared log existed: an existing database opened by this build gains no
/// table, no trigger and no `log_meta` key of the shared log, its writes leave no feed anywhere, and
/// a one-statement clear writes no epoch. Its schema is the schema a store never touched by sharing
/// has, object for object.
#[test]
fn a_store_with_sharing_off_has_none_of_it() {
    let dir = TempDir::new("off");
    let mut db = LogDb::open(&dir.db()).unwrap();
    write(&mut db, &[rec("K1ABC", 1), rec("K2ABC", 2)]);
    let before = schema(&db);
    drop(db);
    // An existing database, opened again by this build, written, edited, cleared.
    let mut db = LogDb::open(&dir.db()).unwrap();
    assert!(!db.sharing().unwrap());
    let mut a = rec("K1ABC", 1);
    a.comment = Some("edited".into());
    write(&mut db, &[a, rec("K3ABC", 3)]);
    db.apply(Batch {
        remove: &[id(2)],
        ..Batch::default()
    })
    .unwrap();
    db.apply(Batch {
        clear: true,
        ..Batch::default()
    })
    .unwrap();
    assert_eq!(
        share_objects(&db),
        Vec::<String>::new(),
        "no feed object, no key"
    );
    assert_eq!(schema(&db), before, "the schema is the one it opened with");
    assert_eq!(db.log_epoch().unwrap(), 0);
    // The other opens make none either: the conversion's (and the 1.13 path's load) and a reader's.
    drop(db);
    let conv = LogDb::open_for_conversion(&dir.db()).unwrap();
    assert_eq!(share_objects(&conv), Vec::<String>::new());
    drop(conv);
    let mem = LogDb::open_in_memory().unwrap();
    assert_eq!(share_objects(&mem), Vec::<String>::new());
}

/// ★ Join, then leave: turning sharing on makes the feed and puts every contact already in the log
/// on it; writes then move it; turning it off takes the feed, its triggers, its fill and the epoch
/// out — writes no longer move anything — and keeps the outbox, whose numbers carry on. Turned on
/// again, the feed starts over under a new epoch, every contact on it once more.
#[test]
fn join_fill_leave_and_join_again() {
    let dir = TempDir::new("cycle");
    let mut db = LogDb::open(&dir.db()).unwrap();
    write(&mut db, &[rec("K1ABC", 1), rec("K2ABC", 2)]);
    let never_shared = schema(&db);

    db.enable_sharing().unwrap();
    assert!(db.sharing().unwrap());
    assert_eq!(count(&db, "SELECT COUNT(*) FROM share_feed"), 2, "the fill");
    let epoch = db.log_epoch().unwrap();
    write(&mut db, &[rec("K3ABC", 3)]);
    assert_eq!(
        fed(&db, id(3)).map(|f| f.1),
        Some(false),
        "a write moves it"
    );
    db.apply(Batch {
        outbox: &[entry("op 1")],
        ..Batch::default()
    })
    .unwrap();

    db.disable_sharing().unwrap();
    assert!(!db.sharing().unwrap());
    let left: Vec<String> = share_objects(&db);
    assert!(
        left.iter()
            .all(|o| !o.contains("share_feed") && o != "key log_epoch"),
        "the feed, its triggers, its fill and the epoch are gone: {left:?}"
    );
    assert_eq!(db.outbox_len().unwrap(), 1, "unsent changes stay");
    write(&mut db, &[rec("K4ABC", 4)]);
    db.apply(Batch {
        clear: true,
        ..Batch::default()
    })
    .unwrap();
    assert_eq!(
        db.log_epoch().unwrap(),
        0,
        "a clear writes no epoch once it is off"
    );
    // A shared store that left, opened again: still off, and nothing filled.
    drop(db);
    let mut db = LogDb::open(&dir.db()).unwrap();
    assert!(!db.sharing().unwrap());
    // What it keeps beside a store never shared is the outbox and its peers, which an older build
    // never reads: tables only, and no trigger.
    let extra: Vec<(String, String)> = schema(&db)
        .into_iter()
        .filter(|o| !never_shared.contains(o))
        .collect();
    assert!(
        extra.iter().all(|(t, _)| t == "table" || t == "index"),
        "only tables stay: {extra:?}"
    );

    write(&mut db, &[rec("K5ABC", 5), rec("K6ABC", 6)]);
    db.enable_sharing().unwrap();
    assert_ne!(db.log_epoch().unwrap(), epoch, "a new feed, a new epoch");
    assert_eq!(
        count(&db, "SELECT COUNT(*) FROM share_feed"),
        2,
        "the log as it is now"
    );
    assert_eq!(
        count(&db, "SELECT COUNT(*) FROM share_feed WHERE gone = 1"),
        0
    );
    db.apply(Batch {
        outbox: &[entry("op 2")],
        ..Batch::default()
    })
    .unwrap();
    assert_eq!(db.outbox(1, 10).unwrap()[0].n, 2, "outbox numbers carry on");
}

/// A store that is shared opens in a build from before the shared log: its own open runs only its
/// own schema (`init`, which this build's conversion open is), and what it writes still moves the
/// feed, because the triggers are in the file.
#[test]
fn a_shared_store_stays_readable_and_fed_under_an_older_open() {
    let dir = TempDir::new("older");
    drop(shared_at(&dir.db()));
    let mut older = LogDb::open_for_conversion(&dir.db()).unwrap();
    assert_eq!(older.meta("schema_version").unwrap(), Some(SCHEMA_VERSION));
    write(&mut older, &[rec("K1ABC", 1)]);
    assert_eq!(fed(&older, id(1)).map(|f| f.1), Some(false));
}

/// ★ A change Home took whole, written in several chunks, sent again after Home died between its
/// commit and its answer, is refused at its FIRST chunk: none of it is written again, so nothing a
/// contact was changed to since is written over. Each chunk carries the number; only the last moves
/// the high-water.
#[test]
fn a_multi_chunk_change_sent_again_is_refused_at_its_first_chunk() {
    let mut db = shared_mem();
    let chunk = |n: u64, last| Ack {
        client: "op-pc-2/77",
        n,
        last,
    };
    let first = rows(&[rec("K1ABC", 1), rec("K2ABC", 2)]);
    let second = rows(&[rec("K3ABC", 3)]);
    db.apply(Batch {
        upsert: &first,
        ack: Some(chunk(5, false)),
        ..Batch::default()
    })
    .unwrap();
    assert_eq!(
        db.acked("op-pc-2/77").unwrap(),
        0,
        "a first chunk only checks"
    );
    db.apply(Batch {
        upsert: &second,
        ack: Some(chunk(5, true)),
        ..Batch::default()
    })
    .unwrap();
    assert_eq!(db.acked("op-pc-2/77").unwrap(), 5, "the last moves it");
    // Someone edits a contact of the first chunk at Home.
    let mut edited = rec("K1ABC", 1);
    edited.comment = Some("changed at Home since".into());
    write(&mut db, std::slice::from_ref(&edited));
    let head = db.feed_head().unwrap();
    // The resend's first chunk.
    assert!(matches!(
        db.apply(Batch {
            upsert: &first,
            ack: Some(chunk(5, false)),
            ..Batch::default()
        }),
        Err(Error::Replayed { n: 5, acked: 5, .. })
    ));
    assert_eq!(db.feed_head().unwrap(), head, "nothing written");
    assert_eq!(db.rows_by_ids(&[id(1)]).unwrap()[0].comment, edited.comment);
    // A number past what the store holds is refused, never clamped.
    assert!(matches!(
        db.apply(Batch {
            ack: Some(chunk(i64::MAX as u64 + 1, true)),
            ..Batch::default()
        }),
        Err(Error::OutOfRange { .. })
    ));
}

/// A change through the writer thread, carrying `share`, `rows` of it (over [`CHUNK_ROWS`] makes
/// several chunks).
fn through_writer(
    w: &crate::logbook::writer::LogWriter,
    rev: u64,
    rs: &[QsoRecord],
    share: ShareTag,
) -> crate::logbook::writer::Ticket {
    w.submit(Change {
        rev,
        upsert: rows(rs),
        share,
        ..Change::default()
    })
}

fn many(from: u64, n: u64) -> Vec<QsoRecord> {
    (from..from + n)
        .map(|i| rec(&format!("K{i}AB"), i))
        .collect()
}

/// ★ Through the writer thread, as the app sends them: a Client's outbox entries land with the
/// change's first chunk, and only once however many chunks it has; Home's ack moves with the
/// change's last chunk, and a resend of a change it took whole writes nothing (a turned-back
/// change, never a loss: the writer is not failing); a Client's feed cursor moves with the last
/// chunk; and a change that carries only shared-log state is still written.
#[test]
fn the_writer_carries_the_shared_logs_state_with_the_change() {
    use crate::logbook::writer::{LogWriter, WriteState, CHUNK_ROWS};
    use std::time::Duration;
    let dir = TempDir::new("writer");
    let mut db = shared_at(&dir.db());
    db.set_link(Some("shack-pc")).unwrap();
    let w = LogWriter::start(db);
    let wait = Duration::from_secs(10);
    let big = many(1, CHUNK_ROWS as u64 + 10);
    let t = through_writer(
        &w,
        1,
        &big,
        ShareTag {
            outbox: vec![entry("a"), entry("b")],
            ..ShareTag::default()
        },
    );
    w.wait_durable(&t, wait).expect("the Client's change is in");
    // Home's side, in the same store for the test: an ack across two chunks.
    let homes = many(1_000, CHUNK_ROWS as u64 + 3);
    let ack = |n| ShareTag {
        ack: Some(("op-pc-2/9".into(), n)),
        ..ShareTag::default()
    };
    let t = through_writer(&w, 2, &homes, ack(4));
    w.wait_durable(&t, wait).expect("Home's apply is in");
    let resent = through_writer(&w, 3, &homes, ack(4));
    assert!(
        w.wait_durable(&resent, wait).is_err(),
        "a resend is turned back"
    );
    let refusal = resent.refusal().expect("refused");
    assert!(refusal.conflict, "turned back, not lost: {refusal:?}");
    assert_ne!(
        w.status().state,
        WriteState::Failed,
        "the writer is not failing"
    );
    // A feed chunk that changes no row still moves the cursor.
    let t = w.submit(Change {
        rev: 4,
        share: ShareTag {
            cursor: Some(FeedCursor { epoch: 7, seq: 42 }),
            ..ShareTag::default()
        },
        ..Change::default()
    });
    w.wait_durable(&t, wait).expect("the cursor is in");
    let (queued, acked, link) = w
        .share_admin(
            |db| Ok((db.outbox(0, 10)?, db.acked("op-pc-2/9")?, db.link()?)),
            wait,
        )
        .expect("read on the writer's thread");
    let ops: Vec<&str> = queued.iter().map(|q| q.entry.op.as_str()).collect();
    assert_eq!(ops, ["a", "b"], "each entry once, in order");
    assert_eq!(acked, 4);
    let link = link.expect("linked");
    assert_eq!((link.epoch, link.cursor), (Some(7), 42));
}

/// ★ Turning sharing on puts every contact already in the log on the feed, once, each at its own
/// number — and a fill cut short carries on at the next open. A contact changed while the fill is
/// under way keeps the number its change gave it.
#[test]
fn turning_sharing_on_fills_the_feed_whole_and_resumably() {
    let dir = TempDir::new("fill");
    let mut db = LogDb::open(&dir.db()).unwrap();
    let all: Vec<QsoRecord> = (1..=10).map(|n| rec(&format!("K{n}ABC"), n)).collect();
    write(&mut db, &all);
    // Turned on, and cut short after one step of three contacts.
    db.start_sharing().unwrap();
    let epoch = db.log_epoch().unwrap();
    assert!(!db.fill_feed_step(3).unwrap());
    assert_eq!(count(&db, "SELECT COUNT(*) FROM share_feed"), 3);
    // A contact past the high-water is changed meanwhile: the trigger feeds it.
    let mut seven = all[6].clone();
    seven.comment = Some("changed during the fill".into());
    write(&mut db, &[seven]);
    let live = fed(&db, id(7)).unwrap().0;
    drop(db);
    let db = LogDb::open(&dir.db()).unwrap();
    assert_eq!(count(&db, "SELECT COUNT(*) FROM share_feed"), 10);
    assert_eq!(count(&db, "SELECT COUNT(DISTINCT seq) FROM share_feed"), 10);
    assert_eq!(
        count(&db, "SELECT COUNT(*) FROM share_feed WHERE gone = 1"),
        0
    );
    assert_eq!(
        fed(&db, id(7)).unwrap().0,
        live,
        "the change's number stands"
    );
    assert_eq!(
        db.feed_after(0, 100).unwrap().len(),
        10,
        "a first copy gets them all"
    );
    assert_eq!(
        db.log_epoch().unwrap(),
        epoch,
        "the open only finished the fill"
    );
    // Done is done: a later open adds nothing and moves nothing.
    let head = db.feed_head().unwrap();
    drop(db);
    let db = LogDb::open(&dir.db()).unwrap();
    assert_eq!(db.feed_head().unwrap(), head);
}

/// The timing of a lifetime log: 150,000 contacts written with sharing off and with it on, and the
/// fill when it is turned on. Run by hand (`--ignored`); the numbers are recorded in the report.
#[test]
#[ignore = "a timing run: 150,000 contacts"]
fn time_a_lifetime_log() {
    let n = 150_000u64;
    let all: Vec<RowWrite> = (1..=n)
        .map(|i| RowWrite::new(Arc::new(rec(&format!("K{i}AB"), i))))
        .collect();
    let fill = |db: &mut LogDb| {
        let t = std::time::Instant::now();
        for chunk in all.chunks(4096) {
            db.apply(Batch {
                upsert: chunk,
                ..Batch::default()
            })
            .unwrap();
        }
        t.elapsed()
    };
    for round in 0..2 {
        let off = TempDir::new("timed-off");
        let mut db = LogDb::open(&off.db()).unwrap();
        eprintln!(
            "round {round}: 150k written, sharing OFF: {:?}",
            fill(&mut db)
        );
        drop(db);
        let on = TempDir::new("timed-on");
        let mut db = shared_at(&on.db());
        eprintln!(
            "round {round}: 150k written, sharing ON: {:?}",
            fill(&mut db)
        );
    }
    let dir = TempDir::new("timed-fill");
    let mut db = LogDb::open(&dir.db()).unwrap();
    fill(&mut db);
    let t = std::time::Instant::now();
    db.enable_sharing().unwrap();
    eprintln!(
        "turning sharing on for 150k contacts (the fill): {:?}",
        t.elapsed()
    );
    assert_eq!(count(&db, "SELECT COUNT(*) FROM share_feed"), n as i64);
    let t = std::time::Instant::now();
    let items = db.feed_after(0, 4096).unwrap();
    eprintln!("one first-copy chunk of 4096 read: {:?}", t.elapsed());
    assert_eq!(items.len(), 4096);
}
