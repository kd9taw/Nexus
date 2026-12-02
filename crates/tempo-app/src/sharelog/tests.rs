//! Home's backend, proved on a real engine over a real store: every op a Client can send is applied
//! through Home's own write path and answered only once it is on disk; a change is applied once
//! however often it is sent; a stale edit is refused with the row as Home holds it; nothing a peer
//! sends can stamp, confirm or credit a contact; and every change from every source reaches the
//! feed. And on a Client: every change it makes reaches its outbox in the change's own
//! transaction, while what it takes in from Home's feed never does.

use super::*;
use crate::logstore;
use std::time::Duration;
use tempo_core::logbook::share_wire::ShareOp;
use tempo_core::logbook::sqlite::Resolved;
use tempo_core::logbook::{FieldEdit, QsoEdit, RecordId};

pub(crate) struct Station {
    pub dir: std::path::PathBuf,
    pub engine: Arc<Mutex<Engine>>,
}

impl Drop for Station {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// A station on a store of its own in a fresh folder.
pub(crate) fn station(tag: &str) -> Station {
    let dir = std::env::temp_dir().join(format!(
        "nexus-sharelog-{tag}-{}-{}",
        std::process::id(),
        now_unix_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let log_path = dir.join("log.adi");
    std::fs::write(&log_path, "").unwrap();
    let mut engine = Engine::new("K2DEF", "FN31", 0);
    let opened = logstore::open(&log_path, Arc::new(|_| Resolved::default()), None)
        .expect("the store opens");
    engine.attach_log_store(opened);
    Station {
        dir,
        engine: Arc::new(Mutex::new(engine)),
    }
}

fn now_unix_nanos() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos()
}

pub(crate) fn contact(call: &str, when: u64) -> QsoRecord {
    parse_adif(&format!(
        "<CALL:{}>{call}<QSO_DATE:8>20260701<TIME_ON:6>{:06}<BAND:3>20m<MODE:3>FT8\
         <FREQ:9>14.074000<CNTY:7>IL,COOK<EOR>",
        call.len(),
        when % 240_000
    ))
    .remove(0)
}

/// A contact as a Client minted it: its own id.
fn from_client(call: &str, seq: u32) -> QsoRecord {
    let mut r = contact(call, 10_000 + seq as u64);
    r.id = Some(RecordId::Minted {
        posid: 7,
        nonce: 0xfeed,
        seq,
    });
    r
}

/// Every contact the store holds, read as a reader of it sees them.
pub(crate) fn stored(engine: &Mutex<Engine>) -> Vec<QsoRecord> {
    let reads = engine_lock(engine).station().store.reads();
    reads.rows(Duration::from_secs(10)).unwrap().0
}

fn by_id(engine: &Mutex<Engine>, id: RecordId) -> Option<QsoRecord> {
    stored(engine).into_iter().find(|r| r.id == Some(id))
}

/// Log `call` on `engine` as the operator does, and wait for it to be in the store.
pub(crate) fn log(engine: &Mutex<Engine>, call: &str, when: u64) -> RecordId {
    engine_lock(engine).log_qso(contact(call, when));
    engine_lock(engine)
        .flush_log_store(Duration::from_secs(10))
        .unwrap();
    stored(engine)
        .into_iter()
        .find(|r| r.call == call)
        .and_then(|r| r.id)
        .expect("logged")
}

fn home() -> (Station, EngineLogHome) {
    let s = station("home");
    start_home(&s.engine).expect("this computer holds the log");
    let backend = EngineLogHome(Arc::clone(&s.engine));
    (s, backend)
}

const CLIENT: &str = "op-pc-2/77";

fn wire(rec: &QsoRecord) -> String {
    adif_record_own_log(rec)
}

/// ★ Every op a Client can send is applied through Home's own write path, keeps the contact's id,
/// and is on disk when it is answered.
#[test]
fn home_applies_every_kind_of_change() {
    let (s, home) = home();
    let e = &s.engine;
    let a = from_client("K1ABC", 1);
    let id = a.id.unwrap();
    assert_eq!(
        home.apply(CLIENT, 1, false, ShareOp::AppendOne { record: wire(&a) }),
        Ok(Outcome::Applied)
    );
    let held = by_id(e, id).expect("the contact keeps the Client's id");
    assert_eq!(held.call, "K1ABC");

    let mut edited = QsoEdit::project(&held);
    edited.name = Some("Ann".into());
    let base_key = QsoEdit::project(&held).key();
    assert_eq!(
        home.apply(
            CLIENT,
            2,
            false,
            ShareOp::Edit {
                id,
                edit: Box::new(edited),
                base_key
            }
        ),
        Ok(Outcome::Applied)
    );
    assert_eq!(by_id(e, id).unwrap().name.as_deref(), Some("Ann"));

    let steps = [
        ShareOp::MarkQslSent {
            id,
            via: Some(tempo_core::logbook::QslVia::Bureau),
            date_unix: 1_790_000_000,
        },
        ShareOp::MarkQslCard {
            id,
            received: true,
            date_unix: 1_790_000_000,
        },
        ShareOp::SetSatTag {
            id,
            sat_name: Some("AO-91".into()),
        },
        ShareOp::SetDxcc {
            id,
            dxcc: Some(291),
            country: Some("United States".into()),
        },
        ShareOp::SetFields {
            id,
            fields: vec![FieldEdit {
                tag: "CNTY".into(),
                old: Some("IL,COOK".into()),
                new: Some("IL,DUPAGE".into()),
            }],
        },
    ];
    for (i, op) in steps.into_iter().enumerate() {
        assert_eq!(
            home.apply(CLIENT, 3 + i as u64, false, op.clone()),
            Ok(Outcome::Applied),
            "{op:?}"
        );
    }
    let now = by_id(e, id).unwrap();
    assert!(now.qsl_sent.sent && now.qsl_rcvd.card);
    assert_eq!(now.sat_name.as_deref(), Some("AO-91"));
    assert_eq!(now.dxcc, Some(291));
    assert!(now
        .extra
        .iter()
        .any(|(k, v)| k == "CNTY" && v == "IL,DUPAGE"));

    let rows = vec![
        wire(&from_client("K2ABC", 2)),
        wire(&from_client("K3ABC", 3)),
    ];
    assert_eq!(
        home.apply(CLIENT, 20, false, ShareOp::AppendRows { records: rows }),
        Ok(Outcome::Applied)
    );
    assert_eq!(
        home.apply(CLIENT, 21, false, ShareOp::Delete { id }),
        Ok(Outcome::Applied)
    );
    let calls: Vec<String> = stored(e).into_iter().map(|r| r.call).collect();
    assert_eq!(calls, ["K2ABC", "K3ABC"]);
    assert_eq!(home.welcome(CLIENT).unwrap().unwrap().acked, 21);
}

/// ★ A change Home took is never applied again, whether it is sent again on the same session or
/// after a reconnect: the welcome names the high-water, and a resend at or under it is answered,
/// not applied.
#[test]
fn a_change_is_applied_once_however_often_it_is_sent() {
    let (s, home) = home();
    let a = from_client("K1ABC", 1);
    let op = ShareOp::AppendOne { record: wire(&a) };
    assert_eq!(
        home.apply(CLIENT, 1, false, op.clone()),
        Ok(Outcome::Applied)
    );
    // Someone at Home deletes it; a resend must not bring it back.
    let id = a.id.unwrap();
    let (made, d) = crate::logwrite::change_ops(
        &s.engine,
        id,
        None,
        &[tempo_core::logbook::LogOp::Delete(id)],
        "test",
    );
    made.unwrap().unwrap();
    d.wait(Duration::from_secs(10)).unwrap();
    assert_eq!(
        home.apply(CLIENT, 1, false, op.clone()),
        Ok(Outcome::Applied)
    );
    assert!(by_id(&s.engine, id).is_none(), "applied once, not again");
    assert_eq!(home.welcome(CLIENT).unwrap().unwrap().acked, 1);
    // Another outbox of the same computer has its own high-water.
    let other = from_client("K9XYZ", 9);
    assert_eq!(
        home.apply(
            "op-pc-2/78",
            1,
            false,
            ShareOp::AppendOne {
                record: wire(&other)
            }
        ),
        Ok(Outcome::Applied)
    );
    assert!(by_id(&s.engine, other.id.unwrap()).is_some());
    // An append of a contact Home already holds writes nothing, and is not refused.
    let before = stored(&s.engine);
    assert_eq!(
        home.apply(
            CLIENT,
            2,
            false,
            ShareOp::AppendOne {
                record: wire(&other)
            }
        ),
        Ok(Outcome::Applied)
    );
    assert_eq!(stored(&s.engine), before);
}

/// ★ Two computers edit one contact: the first to reach Home wins, and the second is refused with
/// the contact as Home now holds it. An edit of a contact deleted first is refused as gone. A
/// refusal moves the high-water too: it is answered, and never applied on a resend.
#[test]
fn a_stale_edit_is_refused_with_the_row_as_it_now_stands() {
    let (s, home) = home();
    let id = log(&s.engine, "W1AW", 50_000);
    let held = by_id(&s.engine, id).unwrap();
    let key = QsoEdit::project(&held).key();
    let mut first = QsoEdit::project(&held);
    first.name = Some("Hiram".into());
    let mut second = QsoEdit::project(&held);
    second.name = Some("Not Hiram".into());
    assert_eq!(
        home.apply(
            "op-pc-2/1",
            1,
            false,
            ShareOp::Edit {
                id,
                edit: Box::new(first),
                base_key: key.clone()
            }
        ),
        Ok(Outcome::Applied)
    );
    let answer = home
        .apply(
            "op-pc-3/1",
            1,
            false,
            ShareOp::Edit {
                id,
                edit: Box::new(second),
                base_key: key,
            },
        )
        .unwrap();
    match answer {
        Outcome::Refused {
            why: Why::Changed,
            row_now: Some(row),
        } => assert_eq!(parse_adif(&row)[0].name.as_deref(), Some("Hiram")),
        other => panic!("{other:?}"),
    }
    assert_eq!(by_id(&s.engine, id).unwrap().name.as_deref(), Some("Hiram"));
    assert_eq!(home.welcome("op-pc-3/1").unwrap().unwrap().acked, 1);
    assert_eq!(
        home.apply("op-pc-3/1", 2, false, ShareOp::Delete { id }),
        Ok(Outcome::Applied)
    );
    let held = QsoEdit::project(&contact("W1AW", 50_000));
    assert_eq!(
        home.apply(
            "op-pc-2/1",
            2,
            false,
            ShareOp::Edit {
                id,
                base_key: held.key(),
                edit: Box::new(held),
            }
        ),
        Ok(Outcome::Refused {
            why: Why::Gone,
            row_now: None
        })
    );
}

/// ★ A peer cannot stamp, confirm or credit a contact: Home keeps what the contact WAS, and its own
/// workers alone say what happened to it since.
#[test]
fn a_peer_cannot_stamp_or_confirm_a_contact() {
    let (s, home) = home();
    let mut a = from_client("K1ABC", 1);
    a.qsl_rcvd.lotw = true;
    a.qsl_rcvd.eqsl = true;
    a.confirmed = true;
    a.award_confirmed = true;
    a.credit_granted = vec!["DXCC".into()];
    a.upload.qrz = Some(tempo_core::logbook::UploadStatus {
        outcome: tempo_core::logbook::UploadOutcome::Accepted,
        when_unix: 1_790_000_000,
        detail: None,
    });
    a.extra.push(("LOTW_QSLRDATE".into(), "20260702".into()));
    a.extra.push(("APP_NEXUS_SECRET".into(), "x".into()));
    assert_eq!(
        home.apply(CLIENT, 1, false, ShareOp::AppendOne { record: wire(&a) }),
        Ok(Outcome::Applied)
    );
    let held = by_id(&s.engine, a.id.unwrap()).unwrap();
    assert!(!held.qsl_rcvd.lotw && !held.qsl_rcvd.eqsl && !held.confirmed);
    assert!(held.credit_granted.is_empty());
    assert_eq!(held.upload.qrz, None);
    assert!(!held
        .extra
        .iter()
        .any(|(k, _)| k.starts_with("LOTW_") || k.starts_with("APP_NEXUS_")));
    // The QSL-sent declaration and a paper card are the operator's, and stay.
    let mut b = from_client("K2ABC", 2);
    b.qsl_rcvd.card = true;
    b.qsl_sent.sent = true;
    assert_eq!(
        home.apply(CLIENT, 2, false, ShareOp::AppendOne { record: wire(&b) }),
        Ok(Outcome::Applied)
    );
    let held = by_id(&s.engine, b.id.unwrap()).unwrap();
    assert!(held.qsl_rcvd.card && held.qsl_sent.sent);
}

/// A contact dressed as a forger would send it: confirmed by LoTW and eQSL, granted credit, with
/// a service's and Nexus's own bookkeeping, and an upload stamp.
fn forged(call: &str, seq: u32) -> QsoRecord {
    let mut a = from_client(call, seq);
    a.qsl_rcvd.lotw = true;
    a.qsl_rcvd.eqsl = true;
    a.confirmed = true;
    a.award_confirmed = true;
    a.credit_granted = vec!["DXCC".into()];
    a.upload.qrz = Some(tempo_core::logbook::UploadStatus {
        outcome: tempo_core::logbook::UploadOutcome::Accepted,
        when_unix: 1_790_000_000,
        detail: None,
    });
    a.extra.push(("LOTW_QSLRDATE".into(), "20260702".into()));
    a.extra.push(("APP_NEXUS_SECRET".into(), "x".into()));
    a
}

fn import(records: &[&QsoRecord], chunk: u32, of: u32) -> ShareOp {
    ShareOp::Import {
        chunk,
        of,
        records: records.iter().map(|r| wire(r)).collect(),
    }
}

/// Nothing a peer may not say: no confirmation, credit or bookkeeping field on the row.
fn unconfirmed(held: &QsoRecord) -> bool {
    !held.qsl_rcvd.lotw
        && !held.qsl_rcvd.eqsl
        && !held.confirmed
        && held.credit_granted.is_empty()
        && !held
            .extra
            .iter()
            .any(|(k, _)| k.starts_with("LOTW_") || k.starts_with("APP_NEXUS_"))
}

/// ⛔ A join's import is taken only from an outbox Home has opened a join for: an import from any
/// other is refused (and answered, so it never holds the queue up), and writes nothing.
#[test]
fn an_import_without_a_join_is_refused() {
    let (s, home) = home();
    let a = forged("K1ABC", 1);
    assert_eq!(
        home.apply(CLIENT, 1, false, import(&[&a], 0, 1)),
        Ok(Outcome::Refused {
            why: Why::NotAllowed,
            row_now: None
        })
    );
    assert!(stored(&s.engine).is_empty());
    assert_eq!(home.welcome(CLIENT).unwrap().unwrap().acked, 1, "answered");
}

/// ⛔ A join's import keeps upload stamps and nothing else a peer may not say: a forged
/// confirmation, credit or bookkeeping field reaches Home neither on a new contact nor through the
/// merge onto a contact Home holds, where Home's own values stand. Once its last chunk is in, the
/// join is closed: no further import from that outbox is taken.
#[test]
fn a_join_keeps_upload_stamps_and_nothing_a_peer_may_not_say() {
    let (s, home) = home();
    let held_id = log(&s.engine, "W1AW", 10_005);
    let mut same = forged("W1AW", 5);
    same.when_unix = by_id(&s.engine, held_id).unwrap().when_unix;
    let fresh = forged("K1ABC", 1);
    assert_eq!(home.open_join(CLIENT), Ok(true));
    let answer = home.apply(CLIENT, 1, false, import(&[&fresh, &same], 0, 2));
    assert!(matches!(answer, Ok(Outcome::Imported { .. })), "{answer:?}");
    let new = by_id(&s.engine, fresh.id.unwrap()).expect("the new contact, its id kept");
    assert!(unconfirmed(&new), "{new:?}");
    assert!(new.upload.qrz.is_some(), "the join's upload stamp is kept");
    let held = by_id(&s.engine, held_id).expect("Home's contact");
    assert!(
        unconfirmed(&held),
        "the merge took nothing a peer may not say: {held:?}"
    );
    assert_eq!(stored(&s.engine).len(), 2, "W1AW once");
    // The last chunk closes the join; a later import from that outbox is refused.
    let last = forged("K2ABC", 2);
    assert!(matches!(
        home.apply(CLIENT, 2, false, import(&[&last], 1, 2)),
        Ok(Outcome::Imported { .. })
    ));
    let again = forged("K3ABC", 3);
    assert_eq!(
        home.apply(CLIENT, 3, false, import(&[&again], 0, 1)),
        Ok(Outcome::Refused {
            why: Why::NotAllowed,
            row_now: None
        })
    );
    assert_eq!(
        home.open_join(CLIENT),
        Ok(false),
        "a join is once per outbox"
    );
}

/// ★ Every change from every source — a Client's, Home's own, a delete — is on Home's feed, in
/// order, a deleted contact as its tombstone.
#[test]
fn the_feed_carries_every_change_from_every_source() {
    let (s, home) = home();
    let mine = log(&s.engine, "W1AW", 1);
    let theirs = from_client("K1ABC", 1);
    home.apply(
        CLIENT,
        1,
        false,
        ShareOp::AppendOne {
            record: wire(&theirs),
        },
    )
    .unwrap();
    home.apply(CLIENT, 2, false, ShareOp::Delete { id: mine })
        .unwrap();
    let feed = home.feed(0, 100).unwrap();
    let seqs: Vec<u64> = feed.iter().map(|i| i.seq).collect();
    assert!(seqs.windows(2).all(|w| w[0] < w[1]), "{seqs:?}");
    let gone = feed
        .iter()
        .find(|i| i.id == mine)
        .expect("the delete is on it");
    assert_eq!(gone.record, None, "a tombstone");
    let added = feed
        .iter()
        .find(|i| Some(i.id) == theirs.id)
        .expect("the Client's contact is on it");
    assert_eq!(parse_adif(added.record.as_ref().unwrap())[0].call, "K1ABC");
    let head = home.welcome(CLIENT).unwrap().unwrap().head;
    assert_eq!(home.feed(head, 100).unwrap(), Vec::new());
}

/// ★ A computer that does not hold a shared log welcomes nobody and applies nothing; one whose log
/// is on the 1.13 path cannot become Home.
#[test]
fn only_home_answers() {
    let s = station("own");
    let home = EngineLogHome(Arc::clone(&s.engine));
    assert_eq!(home.welcome(CLIENT), Ok(None));
    let a = from_client("K1ABC", 1);
    assert_eq!(
        home.apply(CLIENT, 1, false, ShareOp::AppendOne { record: wire(&a) }),
        Ok(Outcome::Refused {
            why: Why::NotAllowed,
            row_now: None
        })
    );
    assert!(stored(&s.engine).is_empty());
}

/// ★ The same station worked on two computers in the same second is two contacts at Home: two
/// ids, two rows — Home never folds them by the import's same-contact rule.
#[test]
fn the_same_contact_from_two_computers_is_two_contacts() {
    let (s, home) = home();
    let a = from_client("K1ABC", 1);
    let mut b = a.clone();
    b.id = Some(RecordId::Minted {
        posid: 8,
        nonce: 0xbeef,
        seq: 1,
    });
    for (client, rec) in [("op-pc-2/1", &a), ("op-pc-3/1", &b)] {
        assert_eq!(
            home.apply(client, 1, false, ShareOp::AppendOne { record: wire(rec) }),
            Ok(Outcome::Applied)
        );
    }
    let mut ids: Vec<_> = stored(&s.engine).into_iter().map(|r| r.id).collect();
    ids.sort_by_key(|i| i.map(|i| i.to_string()));
    let mut want = vec![a.id, b.id];
    want.sort_by_key(|i| i.map(|i| i.to_string()));
    assert_eq!(ids, want);
}

/// The outbox, read on the writer's thread.
fn outbox(engine: &Mutex<Engine>) -> Vec<ShareOp> {
    let w = engine_lock(engine).station().store.writer();
    w.share_admin(|db| db.outbox(0, 10_000), Duration::from_secs(10))
        .unwrap()
        .into_iter()
        .map(|q| serde_json::from_str(&q.entry.op).unwrap())
        .collect()
}

/// ★ On a Client, every change it makes reaches its outbox — the FT auto-log's contact, an edit, a
/// delete — and a log that is not shared writes none.
#[test]
fn a_clients_every_change_reaches_its_outbox() {
    let own = station("own2");
    log(&own.engine, "W1AW", 1);
    let s = station("client");
    start_client(&s.engine, "shack-pc").unwrap();
    let id = log(&s.engine, "K1ABC", 2);
    let held = by_id(&s.engine, id).unwrap();
    let mut edit = QsoEdit::project(&held);
    edit.comment = Some("nice signal".into());
    let (made, d) = crate::logwrite::edit_row(&s.engine, id, &QsoEdit::project(&held).key(), &edit);
    made.unwrap().unwrap();
    d.wait(Duration::from_secs(10)).unwrap();
    let (made, d) = crate::logwrite::change_ops(
        &s.engine,
        id,
        None,
        &[tempo_core::logbook::LogOp::Delete(id)],
        "test",
    );
    made.unwrap().unwrap();
    d.wait(Duration::from_secs(10)).unwrap();
    let ops = outbox(&s.engine);
    assert!(
        matches!(&ops[..], [ShareOp::AppendOne { .. }, ShareOp::Edit { id: e, .. }, ShareOp::Delete { id: d }]
            if *e == id && *d == id),
        "{ops:?}"
    );
    // The appended contact travels with the id the Client minted.
    match &ops[0] {
        ShareOp::AppendOne { record } => assert_eq!(parse_adif(record)[0].id, Some(id)),
        other => panic!("{other:?}"),
    }
}

// ---- The session at Home ----

use super::session::{self, memory, Ended, Frames};
use std::sync::atomic::AtomicBool;
use tempo_core::logbook::share_wire::{
    decode_to_client, encode, LaneRefusal, Side, ToClient, ToHome,
};

/// A Home that records every call the session makes of it, and answers each plainly.
#[derive(Default)]
struct Recorder {
    calls: Mutex<Vec<String>>,
}

impl LogHome for Recorder {
    fn welcome(&self, client: &str) -> Result<Option<Welcome>, String> {
        self.calls.lock().unwrap().push(format!("welcome {client}"));
        Ok(Some(Welcome {
            epoch: 5,
            acked: 0,
            head: 0,
            rows: 0,
            restored_at: None,
        }))
    }
    fn apply(&self, client: &str, n: u64, _: bool, op: ShareOp) -> Result<Outcome, String> {
        self.calls
            .lock()
            .unwrap()
            .push(format!("apply {client} {n} {op:?}"));
        Ok(Outcome::Applied)
    }
    fn feed(&self, _: u64, _: usize) -> Result<Vec<WireFeedItem>, String> {
        Ok(Vec::new())
    }
    fn open_join(&self, client: &str) -> Result<bool, String> {
        self.calls.lock().unwrap().push(format!("join {client}"));
        Ok(true)
    }
}

fn open_msg(version: u32) -> Vec<u8> {
    format!(r#"{{"type":"open","version":{version},"outbox":"77","epoch":null,"cursor":0}}"#)
        .into_bytes()
}

/// Run a session at `home` for the messages `script`, and what the Client heard and how it ended.
fn run_session(home: &dyn LogHome, script: &[Vec<u8>]) -> (Vec<ToClient>, Ended) {
    let (mut client, mut server) = memory::pair();
    for m in script {
        client.send(m).unwrap();
    }
    let stop = AtomicBool::new(false);
    let ended = std::thread::scope(|sc| {
        let h = sc.spawn(|| session::serve(&mut server, home, "op-pc-2", &stop));
        // Long enough for the script to be read; then stop a session still running.
        std::thread::sleep(Duration::from_millis(400));
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
        h.join().unwrap()
    });
    let mut heard = Vec::new();
    while let Ok(Some(m)) = client.recv(Duration::from_millis(10)) {
        heard.push(decode_to_client(&m).expect("Home only sends what reads"));
    }
    (heard, ended)
}

/// ★ THE PIN for the data-plane claim: a hostile stream on a log session — Remote's own messages
/// (a grant request, a stream signal, a command lane), a setting, a key-down, a second open, bytes
/// that do not read — reaches nothing behind the session but its open's welcome: each ends the
/// session, and the backend sees no change. The session's only reach is [`LogHome`], which has no
/// capability but the log.
#[test]
fn the_log_lane_reaches_the_log_and_nothing_else() {
    let hostile: [&str; 8] = [
        r#"{"type":"operationRequest","op":"grant"}"#,
        r#"{"type":"streamSignal","sdp":"x"}"#,
        r#"{"type":"open","lane":"command"}"#,
        r#"{"type":"settings","mycall":"EVIL"}"#,
        r#"{"type":"tx","enable":true}"#,
        r#"{"type":"op","n":1,"contest":false,"op":{"kind":"stamp","id":"~0000000000000001"}}"#,
        r#"{"type":"op","n":1,"contest":false,"op":{"kind":"clear"}}"#,
        "not even json",
    ];
    for bad in hostile {
        let home = Recorder::default();
        let (heard, ended) = run_session(&home, &[open_msg(1), bad.as_bytes().to_vec()]);
        assert_eq!(ended, Ended::Breach, "{bad}");
        assert!(
            matches!(&heard[..], [ToClient::Welcome { .. }]),
            "{bad}: {heard:?}"
        );
        assert_eq!(
            *home.calls.lock().unwrap(),
            ["welcome op-pc-2/77"],
            "{bad}: nothing reached the backend"
        );
    }
    // A second open is a breach too.
    let home = Recorder::default();
    let (_, ended) = run_session(&home, &[open_msg(1), open_msg(1)]);
    assert_eq!(ended, Ended::Breach);
    // And before the open, anything but an open is refused as malformed.
    let home = Recorder::default();
    let (heard, ended) = run_session(&home, &[hostile[0].as_bytes().to_vec()]);
    assert_eq!(ended, Ended::Refused(LaneRefusal::Malformed));
    assert!(matches!(
        &heard[..],
        [ToClient::Refused {
            reason: LaneRefusal::Malformed
        }]
    ));
    assert!(home.calls.lock().unwrap().is_empty());
}

/// ★ Another log version is refused by name, naming the side to update, both ways.
#[test]
fn another_version_is_refused_naming_the_side_to_update() {
    let home = Recorder::default();
    let (heard, ended) = run_session(&home, &[open_msg(LOG_VERSION + 1)]);
    assert_eq!(
        ended,
        Ended::Refused(LaneRefusal::Version { update: Side::Home })
    );
    assert_eq!(heard.len(), 1);
    let (_, ended) = run_session(&home, &[open_msg(LOG_VERSION - 1)]);
    assert_eq!(
        ended,
        Ended::Refused(LaneRefusal::Version {
            update: Side::Client
        })
    );
    assert!(home.calls.lock().unwrap().is_empty());
}

/// ★ A session on a real Home: the welcome names the outbox's high-water, each op is answered in
/// order once on disk, and Home's feed — the Client's own change among the rest — follows.
#[test]
fn a_session_answers_in_order_and_feeds_what_home_commits() {
    let (s, home) = home();
    log(&s.engine, "W1AW", 1);
    let a = from_client("K1ABC", 1);
    let b = from_client("K2ABC", 2);
    let op = |n, r: &QsoRecord| {
        encode(&ToHome::Op {
            n,
            contest: false,
            op: ShareOp::AppendOne { record: wire(r) },
        })
        .unwrap()
    };
    let (heard, ended) = run_session(&home, &[open_msg(1), op(1, &a), op(2, &b)]);
    assert_eq!(ended, Ended::Stopped);
    let answers: Vec<u64> = heard
        .iter()
        .filter_map(|m| match m {
            ToClient::Answer { n, outcome } => {
                assert_eq!(*outcome, Outcome::Applied);
                Some(*n)
            }
            _ => None,
        })
        .collect();
    assert_eq!(answers, [1, 2]);
    let fed: Vec<String> = heard
        .iter()
        .flat_map(|m| match m {
            ToClient::Feed { items } => items.clone(),
            _ => Vec::new(),
        })
        .filter_map(|i| i.record.map(|r| parse_adif(&r)[0].call.clone()))
        .collect();
    assert_eq!(fed, ["W1AW", "K1ABC", "K2ABC"]);
    // The next open hears the high-water.
    let (heard, _) = run_session(&home, &[open_msg(1)]);
    assert!(
        matches!(&heard[0], ToClient::Welcome { acked: 2, .. }),
        "{heard:?}"
    );
}

// ---- A Client taking in Home's feed ----

fn link(engine: &Mutex<Engine>) -> tempo_core::logbook::share::Link {
    let w = engine_lock(engine).station().store.writer();
    w.share_admin(|db| db.link(), Duration::from_secs(10))
        .unwrap()
        .expect("linked")
}

fn ids_and_calls(engine: &Mutex<Engine>) -> Vec<(Option<RecordId>, String)> {
    let mut v: Vec<_> = stored(engine).into_iter().map(|r| (r.id, r.call)).collect();
    v.sort_by_key(|(id, _)| id.map(|i| i.to_string()));
    v
}

/// ★ A Client's copy follows Home's feed — contacts whole with their ids, deletes as deletes — and
/// its cursor moves with the rows; nothing it takes in goes to its outbox; its own change, back on
/// the feed, writes nothing and still moves the cursor.
#[test]
fn a_client_copy_follows_the_feed_and_never_echoes_it() {
    let (h, home) = home();
    let c = station("client-feed");
    start_client(&c.engine, "shack-pc").unwrap();
    let w1 = log(&h.engine, "W1AW", 1);
    log(&h.engine, "K9XYZ", 2);
    let epoch = home.welcome(CLIENT).unwrap().unwrap().epoch;
    let take = |after: u64| {
        let items = home.feed(after, 1000).unwrap();
        let last = items.last().map(|i| i.seq).unwrap_or(after);
        take_feed(&c.engine, &items, FeedCursor { epoch, seq: last }).unwrap();
        last
    };
    let at = take(0);
    assert_eq!(ids_and_calls(&c.engine), ids_and_calls(&h.engine));
    assert_eq!(link(&c.engine).cursor, at);
    assert_eq!(link(&c.engine).epoch, Some(epoch));
    assert!(outbox(&c.engine).is_empty(), "nothing taken in echoes back");
    // Home deletes one and edits the other.
    let (made, d) = crate::logwrite::change_ops(
        &h.engine,
        w1,
        None,
        &[tempo_core::logbook::LogOp::Delete(w1)],
        "test",
    );
    made.unwrap().unwrap();
    d.wait(Duration::from_secs(10)).unwrap();
    let at = take(at);
    assert_eq!(ids_and_calls(&c.engine), ids_and_calls(&h.engine));
    assert_eq!(link(&c.engine).cursor, at);
    // The Client's own contact goes to Home, and comes back on the feed as it went.
    let mine = log(&c.engine, "JA1ABC", 3);
    let op = outbox(&c.engine).pop().unwrap();
    assert_eq!(home.apply(CLIENT, 1, false, op), Ok(Outcome::Applied));
    let at = take(at);
    assert!(by_id(&h.engine, mine).is_some());
    assert_eq!(ids_and_calls(&c.engine), ids_and_calls(&h.engine));
    assert_eq!(
        link(&c.engine).cursor,
        at,
        "the cursor moved with nothing to write"
    );
    assert_eq!(
        outbox(&c.engine).len(),
        1,
        "only the Client's own contact is queued"
    );
}

// ---- Uploads: only Home uploads ----

use crate::engine::upload_legs;

/// The legs a contact made on a Client still owes there: the local programs beside it.
const LOCAL: u8 = upload_legs::DXKEEPER | upload_legs::N3FJP;

/// ★ A Client runs no service leg: a contact it logs owes only the local programs beside it
/// (DXKeeper, N3FJP), and a catch-up sweep of its copy queues no service at all. Its upload
/// settings are left exactly as they were, so leaving the shared log restores them.
#[test]
fn a_client_runs_no_service_leg() {
    let c = station("uploads-client");
    let mut s = engine_lock(&c.engine).settings().clone();
    s.qrz_logbook_upload = true;
    s.clublog_upload = true;
    engine_lock(&c.engine).apply_settings(s.clone());
    start_client(&c.engine, "shack-pc").unwrap();
    log(&c.engine, "K1ABC", 1);
    let queued = engine_lock(&c.engine).take_pending_uploads();
    assert!(!queued.is_empty(), "the local programs are still owed");
    for u in &queued {
        assert_eq!(
            u.legs & !LOCAL,
            0,
            "no service leg on a Client: {:#010b}",
            u.legs
        );
    }
    // The catch-up sweep as the shell runs it: the pick read with the lock released.
    let (rows, room) = {
        let e = engine_lock(&c.engine);
        (e.log_rows(), e.catch_up_room())
    };
    let stale = crate::station::catch_up_records(&rows, upload_legs::ALL, room, Default::default())
        .unwrap();
    assert!(!stale.is_empty(), "premise: the copy's contact is unsent");
    assert_eq!(
        engine_lock(&c.engine).requeue_catch_up(stale),
        0,
        "a catch-up sweep queues nothing for a service"
    );
    assert!(engine_lock(&c.engine).take_pending_uploads().is_empty());
    assert!(!engine_lock(&c.engine).uploads_here());
    let after = engine_lock(&c.engine).settings().clone();
    assert!(
        after.qrz_logbook_upload && after.clublog_upload,
        "toggles untouched"
    );
}

/// ★ Home uploads a Client's contact, once, as its own — every service leg, and never its own
/// local programs (the Client feeds those beside it).
#[test]
fn home_uploads_a_clients_contact_once() {
    let (s, home) = home();
    let a = from_client("K1ABC", 1);
    engine_lock(&s.engine).take_pending_uploads();
    assert_eq!(
        home.apply(CLIENT, 1, false, ShareOp::AppendOne { record: wire(&a) }),
        Ok(Outcome::Applied)
    );
    assert_eq!(
        home.apply(CLIENT, 1, false, ShareOp::AppendOne { record: wire(&a) }),
        Ok(Outcome::Applied),
        "sent again"
    );
    let queued = engine_lock(&s.engine).take_pending_uploads();
    assert_eq!(queued.len(), 1, "queued once");
    assert_eq!(queued[0].legs, upload_legs::ALL & !LOCAL);
    assert_eq!(queued[0].rec.id, a.id);
    assert!(engine_lock(&s.engine).uploads_here());
}

// ---- Across a restart, and what the screens read ----

/// This computer's engine on its store again, as at a launch: a fresh engine, the store attached,
/// and nothing said about sharing.
fn relaunch(s: &mut Station) {
    engine_lock(&s.engine)
        .flush_log_store(Duration::from_secs(10))
        .unwrap();
    drop(std::mem::replace(
        &mut s.engine,
        Arc::new(Mutex::new(Engine::new("K2DEF", "FN31", 0))),
    ));
    let opened = logstore::open(
        &s.dir.join("log.adi"),
        Arc::new(|_| Resolved::default()),
        None,
    )
    .unwrap();
    engine_lock(&s.engine).attach_log_store(opened);
}

/// ★ A launch reads back the part this computer played: a Client is a Client again — so what it
/// logs after the restart still goes to its outbox — a Home is Home again, and a computer that
/// never shared is its own log.
#[test]
fn a_launch_resumes_the_part_this_computer_played() {
    let mut c = station("resume-client");
    start_client(&c.engine, "shack-pc").unwrap();
    relaunch(&mut c);
    assert_eq!(resume(&c.engine), Ok(Role::Client { contest: false }));
    log(&c.engine, "K1AFTER", 1);
    assert_eq!(outbox(&c.engine).len(), 1, "queued after the restart");

    let (mut h, _) = home();
    relaunch(&mut h);
    assert_eq!(resume(&h.engine), Ok(Role::Home));

    let o = station("resume-own");
    assert_eq!(resume(&o.engine), Ok(Role::Own));
}

/// ★ What the screens read: the part played, the Home followed, what waits, and the changes Home
/// did not take with the contact each named. Stopping Home leaves its own log and refuses on any
/// other computer.
#[test]
fn the_screens_read_the_shared_log_as_it_stands() {
    let o = station("overview-own");
    let seen = overview(&o.engine).unwrap();
    assert_eq!((seen.role, seen.unavailable), ("own", None));
    assert_eq!(stop_home(&o.engine), Err(NOT_SHARING.into()));

    let c = station("overview-client");
    start_client(&c.engine, "shack-pc").unwrap();
    log(&c.engine, "K1WAIT", 2);
    let w = engine_lock(&c.engine).station().store.writer();
    w.share_admin(
        |db| db.refuse_entry(1, "changed", None).map(|_| ()),
        Duration::from_secs(10),
    )
    .unwrap();
    log(&c.engine, "K2WAIT", 3);
    let seen = overview(&c.engine).unwrap();
    assert_eq!(
        (
            seen.role,
            seen.station.as_deref(),
            seen.waiting,
            seen.refused
        ),
        ("client", Some("shack-pc"), 1, 1)
    );
    let listed = not_taken(&c.engine).unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(
        (
            listed[0].why.as_str(),
            listed[0].call.as_str(),
            listed[0].band.as_str()
        ),
        ("changed", "K1WAIT", "20m"),
        "named by the change it carried"
    );

    let (h, _) = home();
    assert_eq!(overview(&h.engine).unwrap().role, "home");
    stop_home(&h.engine).unwrap();
    assert_eq!(overview(&h.engine).unwrap().role, "own");
}

/// ★ A log-lane message rides Remote's 8 KiB frames in pieces and comes back whole; a piece that is
/// not one, or a message past the lane's bound, is refused.
#[test]
fn a_message_goes_in_pieces_and_comes_back_whole() {
    use super::session::{pieces, BadPiece, Joiner, PIECE_BYTES};
    for len in [0usize, 1, PIECE_BYTES, PIECE_BYTES + 1, 300_000] {
        let message: Vec<u8> = (0..len).map(|i| (i % 251) as u8).collect();
        let cut = pieces(&message);
        assert!(cut.iter().all(|p| p.len() <= 8192), "{len}");
        let mut joiner = Joiner::default();
        let mut whole = None;
        for (i, p) in cut.iter().enumerate() {
            let got = joiner.take(p).unwrap();
            assert_eq!(got.is_some(), i + 1 == cut.len());
            whole = got.or(whole);
        }
        assert_eq!(whole.unwrap(), message, "{len}");
    }
    let mut joiner = Joiner::default();
    assert_eq!(joiner.take(&[]), Err(BadPiece));
    assert_eq!(joiner.take(&[2, 0]), Err(BadPiece));
    let big = vec![1u8; PIECE_BYTES + 1];
    let mut joiner = Joiner::default();
    let mut refused = false;
    for _ in 0..(tempo_core::logbook::share_wire::MESSAGE_BYTES / PIECE_BYTES + 2) {
        if joiner.take(&big).is_err() {
            refused = true;
            break;
        }
    }
    assert!(refused, "a message past the bound is refused");
}
