//! Joining and leaving, proved against a real Home: a computer's existing log is merged into
//! Home's once (a contact Home already holds upgraded, never doubled; upload stamps kept) and kept
//! aside; a contact logged while the join runs is never lost; and leaving keeps everything.

use super::*;
use crate::sharelog::client::tests::{
    client_station, home_station, outbox_len, road, run_lane, same_log, wait_until,
};
use crate::sharelog::tests::{log, station, stored};
use std::time::Duration;
use tempo_core::logbook::sqlite::LogDb;
use tempo_core::logbook::{UploadOutcome, UploadService, UploadStatus};

fn stamped(engine: &Mutex<Engine>, call: &str) {
    let id = stored(engine)
        .into_iter()
        .find(|r| r.call == call)
        .and_then(|r| r.id)
        .unwrap();
    let (made, d) = crate::logwrite::change_ops(
        engine,
        id,
        None,
        &[tempo_core::logbook::LogOp::Stamp {
            id,
            service: UploadService::Qrz,
            status: UploadStatus {
                outcome: UploadOutcome::Accepted,
                when_unix: 1_700_000_000,
                detail: None,
            },
        }],
        "test",
    );
    made.unwrap().unwrap();
    d.wait(Duration::from_secs(10)).unwrap();
}

/// ★ A computer's existing log joins Home's: every contact reaches Home once — one Home already
/// holds (the same contact to the second, under another id) is upgraded, not stored twice — its
/// upload stamp comes too, the original is kept aside whole, and the copy then equals Home's log.
#[test]
fn a_join_merges_the_log_once_and_keeps_the_original_aside() {
    let (h, home) = home_station();
    log(&h.engine, "W1AW", 10);
    let c = station("joiner");
    log(&c.engine, "W1AW", 10); // the same contact Home holds, another id
    log(&c.engine, "K1ABC", 11);
    log(&c.engine, "K2ABC", 12);
    stamped(&c.engine, "K1ABC");
    let joined = join(&c.engine, "shack-pc").unwrap();
    assert_eq!(joined.contacts, 3);
    assert_eq!(join(&c.engine, "shack-pc"), Err(ALREADY.into()), "once");
    let aside = LogDb::open(&joined.aside_db).unwrap();
    assert_eq!(aside.row_count().unwrap(), 3, "the original, whole");
    drop(aside);
    assert!(
        stored(&c.engine).is_empty(),
        "the copy waits for Home's log"
    );
    let _lane = run_lane(&c, road(&home, "op-pc-2"));
    wait_until("the merge reaches Home and comes back", || {
        outbox_len(&c.engine) == 0 && stored(&h.engine).len() == 3 && same_log(&h, &c)
    });
    let mut calls: Vec<String> = stored(&h.engine).into_iter().map(|r| r.call).collect();
    calls.sort();
    assert_eq!(calls, ["K1ABC", "K2ABC", "W1AW"], "W1AW once");
    let k1 = stored(&h.engine)
        .into_iter()
        .find(|r| r.call == "K1ABC")
        .unwrap();
    assert!(
        k1.upload.qrz.is_some(),
        "the join's stamps are trusted: Home will not send it again"
    );
}

/// ★ A contact logged while the join runs is never lost: it reaches Home once.
#[test]
fn a_contact_logged_during_the_join_is_not_lost() {
    let (h, home) = home_station();
    let c = station("joiner-busy");
    for i in 0..20u64 {
        log(&c.engine, &format!("K{i}OLD"), 100 + i);
    }
    let engine = Arc::clone(&c.engine);
    let logger = std::thread::spawn(move || {
        for i in 0..20u64 {
            crate::engine::engine_lock(&engine).log_qso(crate::sharelog::tests::contact(
                &format!("K{i}NEW"),
                200 + i,
            ));
            std::thread::sleep(Duration::from_millis(2));
        }
    });
    join(&c.engine, "shack-pc").unwrap();
    logger.join().unwrap();
    engine_lock(&c.engine)
        .flush_log_store(Duration::from_secs(10))
        .unwrap();
    let _lane = run_lane(&c, road(&home, "op-pc-2"));
    wait_until("everything at Home and back", || {
        outbox_len(&c.engine) == 0 && stored(&h.engine).len() == 40 && same_log(&h, &c)
    });
    let mut calls: Vec<String> = stored(&h.engine).into_iter().map(|r| r.call).collect();
    calls.sort();
    calls.dedup();
    assert_eq!(calls.len(), 40, "none lost, none doubled");
}

/// ★ Leaving: refused while changes wait, naming how many; then either sent first, or kept only
/// here. Either way the copy is this computer's own log, whole, and the store is not shared.
#[test]
fn leaving_keeps_everything() {
    let (h, home) = home_station();
    let c = client_station("leaver");
    let r = road(&home, "op-pc-2");
    let lane = run_lane(&c, r.clone());
    log(&h.engine, "W1AW", 300);
    log(&c.engine, "K1ABC", 301);
    wait_until("both logs hold both, and the queue is answered", || {
        stored(&h.engine).len() == 2 && same_log(&h, &c) && outbox_len(&c.engine) == 0
    });
    drop(lane);
    log(&c.engine, "K2ABC", 302); // not sent: the lane is stopped
    assert_eq!(leave(&c.engine, false), Ok(Left::Waiting(1)));
    assert_eq!(leave(&c.engine, true), Ok(Left::Done));
    assert_eq!(
        stored(&c.engine).len(),
        3,
        "the copy is this computer's log now"
    );
    assert_eq!(leave(&c.engine, false), Err(NOT_CLIENT.into()));
    let w = engine_lock(&c.engine).station().store.writer();
    let (sharing, link) = w
        .share_admin(|db| Ok((db.sharing()?, db.link()?)), DURABLE_WAIT)
        .unwrap();
    assert!(!sharing && link.is_none());
    // A contact logged now is this computer's alone: nothing queued.
    log(&c.engine, "K3ABC", 303);
    assert_eq!(
        w.share_admin(|db| db.outbox_len(), DURABLE_WAIT).unwrap(),
        0
    );
}

#[test]
fn the_aside_name_is_the_date_and_never_reused() {
    assert_eq!(civil(0), (1970, 1, 1));
    assert_eq!(civil(20_483), (2026, 1, 30));
    let dir = std::env::temp_dir().join(format!("nexus-aside-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let first = aside(&dir, 20_483 * 86_400, "db");
    assert!(first.ends_with("log-before-joining-2026-01-30.db"));
    std::fs::write(&first, "").unwrap();
    assert!(aside(&dir, 20_483 * 86_400, "db").ends_with("log-before-joining-2026-01-30-2.db"));
    let _ = std::fs::remove_dir_all(&dir);
}
