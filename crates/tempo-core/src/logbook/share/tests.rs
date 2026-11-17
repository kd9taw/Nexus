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
        let mut db = LogDb::open(&dir.db()).unwrap();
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
        let db = LogDb::open(&dir.db()).unwrap();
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
    let mut db = LogDb::open(&dir.db()).unwrap();
    db.apply(Batch {
        upsert: &rows(std::slice::from_ref(&a)),
        outbox: &[entry("append K1ABC")],
        ..Batch::default()
    })
    .unwrap();
    drop(db);
    let db = LogDb::open(&dir.db()).unwrap();
    assert_eq!(db.row_count().unwrap(), 1);
    let queued = db.outbox(0, 10).unwrap();
    assert_eq!(queued.len(), 1);
    assert_eq!(queued[0].entry, entry("append K1ABC"));
}

/// A change that is refused for what it is (a row another window changed) writes no outbox entry
/// either: the entry is the change's, and it did not happen.
#[test]
fn a_refused_change_queues_nothing() {
    let mut db = LogDb::open_in_memory().unwrap();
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
        let mut db = LogDb::open_in_memory().unwrap();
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
    let mut db = LogDb::open_in_memory().unwrap();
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

    let mut db = LogDb::open_in_memory().unwrap();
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
    let mut db = LogDb::open_in_memory().unwrap();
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
    let mut db = LogDb::open_in_memory().unwrap();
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
    let mut db = LogDb::open_in_memory().unwrap();
    let a = rec("K1ABC", 1);
    let ack = |n| Ack {
        client: "op-pc-2/77",
        n,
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
    let mut db = LogDb::open(&dir.db()).unwrap();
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
    let mut db = LogDb::open(&dir.db()).unwrap();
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
    let mut db = LogDb::open_in_memory().unwrap();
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

/// The epoch and the outbox identity are minted once, kept across opens, and the epoch is drawn
/// again by a restore. The store's schema version does not move: an older build still opens it.
#[test]
fn the_epoch_is_kept_until_the_log_is_replaced() {
    let dir = TempDir::new("epoch");
    let db = LogDb::open(&dir.db()).unwrap();
    let (epoch, outbox) = (db.log_epoch().unwrap(), db.outbox_id().unwrap());
    assert_ne!(epoch, 0);
    assert_ne!(outbox, 0);
    drop(db);
    let mut db = LogDb::open(&dir.db()).unwrap();
    assert_eq!(db.log_epoch().unwrap(), epoch);
    assert_eq!(db.outbox_id().unwrap(), outbox);
    let rolled = db.roll_epoch().unwrap();
    assert_ne!(rolled, epoch);
    assert_eq!(db.log_epoch().unwrap(), rolled);
    assert_eq!(
        db.outbox_id().unwrap(),
        outbox,
        "the outbox is this store's, not the log's"
    );
    assert_eq!(db.meta("schema_version").unwrap(), Some(SCHEMA_VERSION));
    assert_eq!(
        SCHEMA_VERSION, 1,
        "an older build opens a store with the feed"
    );
}

/// Make `db` a store as a build from before the feed left it: none of the shared log's tables, no
/// triggers, none of its `log_meta` keys.
fn as_before_the_feed(db: &LogDb) {
    db.conn_for_tests()
        .execute_batch(
            "DROP TRIGGER share_feed_put; DROP TRIGGER share_feed_change;
             DROP TRIGGER share_feed_gone; DROP TABLE share_feed; DROP TABLE share_outbox;
             DROP TABLE share_acked; DROP TABLE share_link;
             DELETE FROM log_meta WHERE k LIKE 'share_%' OR k = 'log_epoch';",
        )
        .unwrap();
}

/// ★ A store that held contacts before this build first opened it has every one of them put on the
/// feed, once, each at its own number — and a fill cut short carries on where it stopped. A contact
/// changed while the fill is under way keeps the number its change gave it.
#[test]
fn a_store_from_before_the_feed_gains_it_whole_and_resumably() {
    let dir = TempDir::new("fill");
    let mut db = LogDb::open(&dir.db()).unwrap();
    let all: Vec<QsoRecord> = (1..=10).map(|n| rec(&format!("K{n}ABC"), n)).collect();
    write(&mut db, &all);
    as_before_the_feed(&db);
    drop(db);
    // This build's open, cut short after one step of three contacts.
    let mut db = LogDb::open_for_conversion(&dir.db()).unwrap();
    db.set_meta(EPOCH, 5).unwrap();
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
    assert_eq!(db.log_epoch().unwrap(), 5, "an epoch already there is kept");
    // Done is done: a later open adds nothing and moves nothing.
    let head = db.feed_head().unwrap();
    drop(db);
    let db = LogDb::open(&dir.db()).unwrap();
    assert_eq!(db.feed_head().unwrap(), head);
}

/// The timing of the fill for a lifetime log: 150,000 contacts put on the feed by the first open of
/// a store from before it. Run by hand (`--ignored`); the number is recorded in the report.
#[test]
#[ignore = "a timing run: 150,000 contacts"]
fn time_the_fill_of_a_lifetime_log() {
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
    // Without the feed first, so neither side has the other's warm file cache.
    let bare = TempDir::new("fill-timed-bare");
    {
        let mut db = LogDb::open(&bare.db()).unwrap();
        as_before_the_feed(&db);
        eprintln!(
            "150k contacts written WITHOUT the feed: {:?}",
            fill(&mut db)
        );
    }
    let dir = TempDir::new("fill-timed");
    let mut db = LogDb::open(&dir.db()).unwrap();
    eprintln!("150k contacts written WITH the feed: {:?}", fill(&mut db));
    as_before_the_feed(&db);
    drop(db);
    let t = std::time::Instant::now();
    let db = LogDb::open(&dir.db()).unwrap();
    eprintln!("the fill of 150k contacts at open: {:?}", t.elapsed());
    assert_eq!(count(&db, "SELECT COUNT(*) FROM share_feed"), n as i64);
    let t = std::time::Instant::now();
    let items = db.feed_after(0, 4096).unwrap();
    eprintln!("one first-copy chunk of 4096 read: {:?}", t.elapsed());
    assert_eq!(items.len(), 4096);
}
