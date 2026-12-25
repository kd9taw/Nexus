//! The Client's lane, proved against a real Home over in-process channels: one lane per data
//! folder; an outbox made offline reaches Home in order, once, and leaves the outbox only when
//! answered; a refused change is listed and the copy takes Home's row; a copy of a replaced log is
//! taken again, sending back only this computer's own contacts made after the log's moment; a
//! store copied back over the live one draws a new outbox; and the hot index follows the feed.

use super::*;
use crate::sharelog::session::{self, memory};
use crate::sharelog::tests::{log, station, stored, Station};
use crate::sharelog::{start_client, start_home, EngineLogHome};
use std::io;
use tempo_core::logbook::QsoEdit;

/// A road to a Home in this process: each connect is a fresh in-memory channel served by a real
/// Home session on a thread of its own. `down` makes Home unreachable; `cut` ends every open
/// session at once.
#[derive(Clone)]
pub(crate) struct ToHomeRoad {
    home: Arc<EngineLogHome>,
    computer: &'static str,
    pub(crate) down: Arc<AtomicBool>,
    pub(crate) cut: Arc<AtomicBool>,
}

impl Road for ToHomeRoad {
    fn connect(&mut self) -> io::Result<Box<dyn Frames + Send>> {
        if self.down.load(Ordering::SeqCst) {
            return Err(io::ErrorKind::ConnectionRefused.into());
        }
        let (ours, mut theirs) = memory::pair();
        let (home, computer, cut) = (Arc::clone(&self.home), self.computer, Arc::clone(&self.cut));
        std::thread::spawn(move || session::serve(&mut theirs, &*home, computer, &cut));
        Ok(Box::new(ours))
    }
}

pub(crate) fn home_station() -> (Station, Arc<EngineLogHome>) {
    let s = station("lane-home");
    start_home(&s.engine).unwrap();
    let backend = Arc::new(EngineLogHome(Arc::clone(&s.engine)));
    (s, backend)
}

pub(crate) fn client_station(tag: &str) -> Station {
    let c = station(tag);
    start_client(&c.engine, "shack-pc").unwrap();
    c
}

/// A lane running for `client` to `road`, stopped and joined when dropped.
pub(crate) struct Running {
    pub(crate) stop: Arc<AtomicBool>,
    pub(crate) status: Arc<Mutex<Status>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Drop for Running {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

pub(crate) fn run_lane(client: &Station, road: ToHomeRoad) -> Running {
    let lock = LaneLock::take(&client.dir)
        .unwrap()
        .expect("the lane is free");
    let stop = Arc::new(AtomicBool::new(false));
    let status = Arc::new(Mutex::new(Status::default()));
    let (engine, s2, st2) = (
        Arc::clone(&client.engine),
        Arc::clone(&stop),
        Arc::clone(&status),
    );
    let thread = std::thread::spawn(move || {
        run(
            engine,
            Box::new(road),
            lock,
            s2,
            st2,
            Duration::from_millis(100),
        )
    });
    Running {
        stop,
        status,
        thread: Some(thread),
    }
}

pub(crate) fn road(home: &Arc<EngineLogHome>, computer: &'static str) -> ToHomeRoad {
    ToHomeRoad {
        home: Arc::clone(home),
        computer,
        down: Arc::new(AtomicBool::new(false)),
        cut: Arc::new(AtomicBool::new(false)),
    }
}

pub(crate) fn wait_until(what: &str, mut cond: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(20);
    while Instant::now() < deadline {
        if cond() {
            return;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    panic!("timed out waiting for: {what}");
}

/// The log as (id, call, comment), sorted: what two copies must agree on.
pub(crate) fn rows(engine: &Mutex<Engine>) -> Vec<(String, String, Option<String>)> {
    let mut v: Vec<_> = stored(engine)
        .into_iter()
        .map(|r| {
            (
                r.id.map(|i| i.to_string()).unwrap_or_default(),
                r.call,
                r.comment,
            )
        })
        .collect();
    v.sort();
    v
}

pub(crate) fn outbox_len(engine: &Mutex<Engine>) -> u64 {
    read(engine, |db| db.outbox_len()).unwrap()
}

pub(crate) fn same_log(a: &Station, b: &Station) -> bool {
    rows(&a.engine) == rows(&b.engine)
}

/// ★ One lane per data folder: a second take of the lock is refused while the first holds it, and
/// free again once it is let go.
#[test]
fn one_lane_per_data_folder() {
    let c = client_station("lock");
    let first = LaneLock::take(&c.dir).unwrap();
    assert!(first.is_some());
    assert!(LaneLock::take(&c.dir).unwrap().is_none(), "held");
    drop(first);
    assert!(LaneLock::take(&c.dir).unwrap().is_some(), "let go");
}

/// ★ Contacts logged while Home cannot be reached wait in the outbox, survive, and reach Home in
/// the order they were made once it can; each leaves the outbox only when answered, the copy then
/// equals Home's log, and Home's own contacts arrive on the feed: over the session already open,
/// which looks for them well within a second. (How long the disk then takes is not checked.)
#[test]
fn an_offline_queue_reaches_home_in_order_once() {
    let (h, home) = home_station();
    let c = client_station("offline");
    let r = road(&home, "op-pc-2");
    r.down.store(true, Ordering::SeqCst);
    let lane = run_lane(&c, r.clone());
    for (i, call) in ["K1AAA", "K1BBB", "K1CCC"].iter().enumerate() {
        log(&c.engine, call, 100 + i as u64);
    }
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(outbox_len(&c.engine), 3, "every contact waits");
    assert!(stored(&h.engine).is_empty());
    r.down.store(false, Ordering::SeqCst);
    wait_until("the queue drains", || outbox_len(&c.engine) == 0);
    let calls: Vec<String> = stored(&h.engine).into_iter().map(|r| r.call).collect();
    assert_eq!(calls, ["K1AAA", "K1BBB", "K1CCC"], "in the order made");
    wait_until("the copy equals Home", || same_log(&h, &c));
    // Home's own contact reaches the Client on the feed, not by connecting again.
    const _: () = assert!(session::FEED_POLL.as_millis() < 1000);
    let sessions = lane.status.lock().unwrap().welcomed;
    log(&h.engine, "W1AW", 200);
    wait_until("Home's contact on the copy", || same_log(&h, &c));
    let s = lane.status.lock().unwrap().clone();
    assert_eq!(s.welcomed, sessions, "over the session already open");
    assert!(
        s.connected && s.waiting == 0 && s.fed_unix.is_some(),
        "{s:?}"
    );
}

/// ★ Home goes away mid-queue and comes back: what was sent and not answered is sent again,
/// applied once, and nothing is doubled or lost.
#[test]
fn a_home_outage_mid_queue_doubles_and_loses_nothing() {
    let (h, home) = home_station();
    let c = client_station("outage");
    let r = road(&home, "op-pc-2");
    let _lane = run_lane(&c, r.clone());
    for i in 0..20u64 {
        log(&c.engine, &format!("K{i}XX"), 300 + i);
        if i == 8 {
            r.down.store(true, Ordering::SeqCst);
            r.cut.store(true, Ordering::SeqCst);
        }
    }
    std::thread::sleep(Duration::from_millis(300));
    r.cut.store(false, Ordering::SeqCst);
    r.down.store(false, Ordering::SeqCst);
    wait_until("the queue drains", || outbox_len(&c.engine) == 0);
    wait_until("the copy equals Home", || same_log(&h, &c));
    assert_eq!(stored(&h.engine).len(), 20, "none doubled, none lost");
}

/// ★ Two computers edit one contact: the first edit Home sees wins; the second is refused, listed
/// with the row as Home holds it, and that computer's copy takes Home's row.
#[test]
fn a_refused_edit_is_listed_and_the_copy_takes_homes_row() {
    let (h, home) = home_station();
    let a = client_station("edit-a");
    let b = client_station("edit-b");
    let id = log(&h.engine, "W1AW", 400);
    let la = run_lane(&a, road(&home, "op-pc-2"));
    let rb = road(&home, "op-pc-3");
    let lb = run_lane(&b, rb.clone());
    wait_until("both copies", || same_log(&h, &a) && same_log(&h, &b));
    // B goes offline, then both edit the same contact; A's reaches Home first.
    rb.down.store(true, Ordering::SeqCst);
    rb.cut.store(true, Ordering::SeqCst);
    std::thread::sleep(Duration::from_millis(300));
    rb.cut.store(false, Ordering::SeqCst);
    let edit = |s: &Station, comment: &str| {
        let held = stored(&s.engine)
            .into_iter()
            .find(|r| r.id == Some(id))
            .unwrap();
        let mut e = QsoEdit::project(&held);
        e.comment = Some(comment.into());
        let (made, d) =
            crate::logwrite::edit_row(&s.engine, id, &QsoEdit::project(&held).key(), &e);
        made.unwrap().unwrap();
        d.wait(Duration::from_secs(10)).unwrap();
    };
    edit(&a, "from A");
    edit(&b, "from B");
    wait_until("A's edit at Home", || {
        stored(&h.engine)[0].comment.as_deref() == Some("from A")
    });
    rb.down.store(false, Ordering::SeqCst);
    wait_until("B's queue answered", || outbox_len(&b.engine) == 0);
    wait_until("every copy equals Home", || {
        same_log(&h, &a) && same_log(&h, &b)
    });
    let listed = read(&b.engine, |db| db.refused()).unwrap();
    assert_eq!(listed.len(), 1, "{listed:?}");
    assert_eq!(listed[0].why, "changed");
    assert!(listed[0].row_now.as_deref().unwrap().contains("from A"));
    assert!(read(&a.engine, |db| db.refused()).unwrap().is_empty());
    drop((la, lb));
}

/// ★ Home's log replaced (a restore to a backup of moment T): every copy is taken again. This
/// computer's own contact made after T that the restored log lacks is sent back; a contact it holds
/// from elsewhere that the log lacks is taken out — nothing deleted comes back.
#[test]
fn a_restore_sends_back_only_this_computers_later_contacts() {
    let (h, home) = home_station();
    let c = client_station("restore");
    let lane = run_lane(&c, road(&home, "op-pc-2"));
    log(&h.engine, "W1HOME", 500);
    log(&c.engine, "K1MINE", 501);
    wait_until("both logs hold both, and the queue is answered", || {
        stored(&h.engine).len() == 2 && same_log(&h, &c) && outbox_len(&c.engine) == 0
    });
    drop(lane);
    // The restore: Home's log is now a backup of moment 1, which holds neither contact.
    let (restored, home) = home_station();
    let w = engine_lock(&restored.engine).station().store.writer();
    w.share_admin(|db| db.roll_epoch(1), DURABLE_WAIT).unwrap();
    let lane = run_lane(&c, road(&home, "op-pc-2"));
    wait_until("the copy is taken again", || {
        outbox_len(&c.engine) == 0 && stored(&restored.engine).len() == 1 && same_log(&restored, &c)
    });
    let calls: Vec<String> = stored(&restored.engine)
        .into_iter()
        .map(|r| r.call)
        .collect();
    assert_eq!(calls, ["K1MINE"], "only this computer's own, sent back");
    assert_eq!(lane.status.lock().unwrap().sent_back, 1);
    drop(h);
}

/// ★ A Client store copied back by hand over the live one rewinds its outbox numbers under Home's
/// high-water: the lane draws a new outbox identity, and the changes it makes still reach Home.
#[test]
fn a_store_copied_back_draws_a_new_outbox() {
    let (h, home) = home_station();
    let c = client_station("rewind");
    let before = read(&c.engine, |db| db.outbox_id()).unwrap();
    // Home already took numbers this store never handed out.
    let w = engine_lock(&h.engine).station().store.writer();
    let client = format!("op-pc-2/{before}");
    w.share_admin(move |db| db.record_ack(&client, 50), DURABLE_WAIT)
        .unwrap();
    log(&c.engine, "K1NEW", 600);
    let _lane = run_lane(&c, road(&home, "op-pc-2"));
    wait_until("the contact reaches Home", || {
        stored(&h.engine).iter().any(|r| r.call == "K1NEW")
    });
    assert_ne!(read(&c.engine, |db| db.outbox_id()).unwrap(), before);
}

/// ★ The copy's hot index follows the feed row by row: after Home's appends, edits and deletes it
/// answers as one built from the copy's store.
#[test]
fn the_hot_index_follows_the_feed() {
    use tempo_core::logbook::hot::HotIndex;
    let (h, home) = home_station();
    let c = client_station("hot");
    let _lane = run_lane(&c, road(&home, "op-pc-2"));
    let a = log(&h.engine, "W1AW", 700);
    log(&h.engine, "JA1ABC", 701);
    log(&c.engine, "DL1ABC", 702);
    let (made, d) = crate::logwrite::change_ops(
        &h.engine,
        a,
        None,
        &[tempo_core::logbook::LogOp::Delete(a)],
        "test",
    );
    made.unwrap().unwrap();
    d.wait(Duration::from_secs(10)).unwrap();
    wait_until("the copy equals Home", || {
        stored(&h.engine).len() == 2 && same_log(&h, &c)
    });
    // The store read first, with the lock released, as every pass over the log is.
    let copy = stored(&c.engine);
    let keys = crate::station::StationKeys(None);
    let e = engine_lock(&c.engine);
    assert!(e
        .station()
        .hot()
        .answers_as(&HotIndex::from_rows(copy.iter(), &keys)));
}

/// The first copy of a lifetime log, timed: a Home of 150,000 contacts, a Client from nothing to
/// a copy equal to it. A release bench (`cargo test --release -p tempo-app --lib
/// first_copy_of_a_lifetime_log -- --ignored --nocapture`).
#[test]
#[ignore]
fn first_copy_of_a_lifetime_log() {
    use tempo_core::logbook::sqlite::{Batch, RowWrite};
    const N: u32 = 150_000;
    let (h, home) = home_station();
    let w = engine_lock(&h.engine).station().store.writer();
    let at = Instant::now();
    for from in (0..N).step_by(16_384) {
        let rows: Vec<RowWrite> = (from..(from + 16_384).min(N))
            .map(|i| {
                let mut r = crate::sharelog::tests::contact(&format!("K{i}"), i as u64);
                r.id = Some(RecordId::Minted {
                    posid: 1,
                    nonce: 0xabc,
                    seq: i + 1,
                });
                RowWrite::new(Arc::new(r))
            })
            .collect();
        w.share_admin(
            move |db| {
                db.apply(Batch {
                    upsert: &rows,
                    ..Batch::default()
                })
            },
            Duration::from_secs(600),
        )
        .unwrap();
    }
    eprintln!("Home holds {N} contacts after {:?}", at.elapsed());
    let c = client_station("lifetime");
    let at = Instant::now();
    let lane = run_lane(&c, road(&home, "op-pc-2"));
    let deadline = Instant::now() + Duration::from_secs(1800);
    loop {
        let s = lane.status.lock().unwrap().clone();
        if s.connected && s.copying.is_none() && s.fed_unix.is_some() {
            break;
        }
        assert!(Instant::now() < deadline, "the copy never finished");
        std::thread::sleep(Duration::from_millis(100));
    }
    let took = at.elapsed();
    assert_eq!(read(&c.engine, |db| db.row_count()).unwrap(), u64::from(N));
    eprintln!("first copy of {N} contacts: {took:?}");
}

/// This computer's engine on its store again, as at a restart: the old one dropped first.
fn restart(c: &mut Station) {
    engine_lock(&c.engine)
        .flush_log_store(Duration::from_secs(10))
        .unwrap();
    let fresh = Arc::new(Mutex::new(Engine::new("K2DEF", "FN31", 0)));
    drop(std::mem::replace(&mut c.engine, fresh));
    let opened = crate::logstore::open(
        &c.dir.join("log.adi"),
        Arc::new(|_| tempo_core::logbook::sqlite::Resolved::default()),
        None,
    )
    .expect("the store opens again");
    engine_lock(&c.engine).attach_log_store(opened);
    start_client(&c.engine, "shack-pc").unwrap();
}

/// ★ An offline queue survives a restart of the Client: the contacts made before and after it
/// reach Home in the order they were made, once.
#[test]
fn an_offline_queue_survives_a_restart() {
    let (h, home) = home_station();
    let mut c = client_station("restart");
    log(&c.engine, "K1AAA", 800);
    log(&c.engine, "K1BBB", 801);
    restart(&mut c);
    log(&c.engine, "K1CCC", 802);
    let _lane = run_lane(&c, road(&home, "op-pc-2"));
    wait_until("the queue drains", || outbox_len(&c.engine) == 0);
    let calls: Vec<String> = stored(&h.engine).into_iter().map(|r| r.call).collect();
    assert_eq!(calls, ["K1AAA", "K1BBB", "K1CCC"]);
    wait_until("the copy equals Home", || same_log(&h, &c));
}

/// A small deterministic generator, so a failing run can be run again by its seed.
struct Lcg(u64);

impl Lcg {
    fn next(&mut self, below: u64) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (self.0 >> 33) % below.max(1)
    }
}

/// ★ Convergence: Home and two Clients each make random contacts, edits and deletes while random
/// partitions cut a Client off and Clients restart. Once every link heals, every copy equals Home's
/// log, and every contact anyone logged is there unless a delete named it.
#[test]
fn every_copy_converges_on_homes_log() {
    for seed in [1u64, 7, 42] {
        let mut rng = Lcg(seed);
        let (h, home) = home_station();
        let mut clients: Vec<(Station, ToHomeRoad, Option<Running>)> = ["conv-a", "conv-b"]
            .into_iter()
            .zip(["op-pc-2", "op-pc-3"])
            .map(|(tag, name)| {
                let c = client_station(tag);
                let r = road(&home, name);
                let lane = run_lane(&c, r.clone());
                (c, r, Some(lane))
            })
            .collect();
        let mut logged: Vec<String> = Vec::new();
        let mut deleted: Vec<RecordId> = Vec::new();
        for step in 0..40u64 {
            let who = rng.next(3) as usize;
            let engine = match who {
                0 => Arc::clone(&h.engine),
                i => Arc::clone(&clients[i - 1].0.engine),
            };
            match rng.next(10) {
                0..=5 => {
                    let call = format!("S{seed}N{step}");
                    log(&engine, &call, 900 + step);
                    logged.push(call);
                }
                6 | 7 => {
                    let held = stored(&engine);
                    if !held.is_empty() {
                        let row = &held[rng.next(held.len() as u64) as usize];
                        let mut e = QsoEdit::project(row);
                        e.comment = Some(format!("step {step}"));
                        let (made, d) = crate::logwrite::edit_row(
                            &engine,
                            row.id.unwrap(),
                            &QsoEdit::project(row).key(),
                            &e,
                        );
                        if made.is_ok_and(|m| m.is_ok()) {
                            d.wait(Duration::from_secs(10)).unwrap();
                        }
                    }
                }
                8 => {
                    let held = stored(&engine);
                    if !held.is_empty() {
                        let id = held[rng.next(held.len() as u64) as usize].id.unwrap();
                        let (made, d) = crate::logwrite::change_ops(
                            &engine,
                            id,
                            None,
                            &[tempo_core::logbook::LogOp::Delete(id)],
                            "test",
                        );
                        if made.is_ok_and(|m| m.is_ok()) {
                            d.wait(Duration::from_secs(10)).unwrap();
                            deleted.push(id);
                        }
                    }
                }
                _ => {
                    // A partition, or a restart, of one Client.
                    let (c, r, lane) = &mut clients[rng.next(2) as usize];
                    if rng.next(2) == 0 {
                        let cut = !r.down.load(Ordering::SeqCst);
                        r.down.store(cut, Ordering::SeqCst);
                        r.cut.store(cut, Ordering::SeqCst);
                    } else {
                        drop(lane.take());
                        restart(c);
                        *lane = Some(run_lane(c, r.clone()));
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(rng.next(40)));
        }
        for (_, r, _) in &clients {
            r.cut.store(false, Ordering::SeqCst);
            r.down.store(false, Ordering::SeqCst);
        }
        wait_until(&format!("seed {seed}: every copy equals Home"), || {
            clients
                .iter()
                .all(|(c, _, _)| outbox_len(&c.engine) == 0 && same_log(&h, c))
        });
        let held: Vec<String> = stored(&h.engine).into_iter().map(|r| r.call).collect();
        let gone: HashSet<String> = deleted.iter().map(|d| d.to_string()).collect();
        let home_ids: HashSet<String> = rows(&h.engine).into_iter().map(|r| r.0).collect();
        let mut kept = held.clone();
        kept.sort();
        kept.dedup();
        assert_eq!(kept.len(), held.len(), "seed {seed}: nothing doubled");
        assert!(
            logged.len() <= held.len() + gone.len(),
            "seed {seed}: every contact is at Home unless deleted"
        );
        assert!(
            home_ids.is_disjoint(&gone),
            "seed {seed}: nothing deleted came back"
        );
        drop(clients);
    }
}

fn set_contest(engine: &Mutex<Engine>, on: bool) {
    let mut s = engine_lock(engine).settings().clone();
    s.fd_active = on;
    engine_lock(engine).apply_settings(s);
}

/// ★ A contest on a Client: its contacts reach Home at once (worked-before is the station's),
/// but Home holds their uploads for THAT Client — Home's own switch does not release them — until
/// the Client's switch goes off; then each is queued once, for the services only.
#[test]
fn a_clients_contest_uploads_wait_for_its_switch() {
    use crate::engine::upload_legs;
    let (h, home) = home_station();
    let c = client_station("contest");
    let _lane = run_lane(&c, road(&home, "op-pc-2"));
    set_contest(&c.engine, true);
    log(&c.engine, "K1CON", 1_000);
    wait_until("the contact at Home", || {
        same_log(&h, &c) && outbox_len(&c.engine) == 0
    });
    std::thread::sleep(Duration::from_millis(200));
    assert!(
        engine_lock(&h.engine).take_pending_uploads().is_empty(),
        "held for the Client's contest"
    );
    // Home's own switch, on and off, leaves the Client's contact held.
    set_contest(&h.engine, true);
    set_contest(&h.engine, false);
    assert!(engine_lock(&h.engine).take_pending_uploads().is_empty());
    // The Client's switch goes off: Home hears it and lets the contact go, to the services only.
    set_contest(&c.engine, false);
    let mut released = Vec::new();
    wait_until("released at Home", || {
        released.extend(engine_lock(&h.engine).take_pending_uploads());
        !released.is_empty()
    });
    assert_eq!(released.len(), 1);
    assert_eq!(released[0].rec.call, "K1CON");
    assert_eq!(
        released[0].legs & (upload_legs::DXKEEPER | upload_legs::N3FJP),
        0,
        "never Home's own local programs"
    );
}

/// ★ A contact another program sends to a Client's contact port is a Client contact: it goes to
/// Home through the outbox, and the Client queues no service upload for it.
#[test]
fn the_contact_port_on_a_client_logs_to_home() {
    let (h, home) = home_station();
    let c = client_station("port");
    let (made, d) = crate::logwrite::intake_contact(
        &c.engine,
        "<CALL:5>N1MMX<QSO_DATE:8>20270130<TIME_ON:6>120000<BAND:3>40m<MODE:2>CW<EOR>",
    );
    made.unwrap();
    d.wait(Duration::from_secs(10)).unwrap();
    assert_eq!(outbox_len(&c.engine), 1);
    let queued = engine_lock(&c.engine).take_pending_uploads();
    for u in queued {
        assert_eq!(
            u.legs & !(crate::engine::upload_legs::DXKEEPER | crate::engine::upload_legs::N3FJP),
            0
        );
    }
    let _lane = run_lane(&c, road(&home, "op-pc-2"));
    wait_until("at Home", || {
        stored(&h.engine).iter().any(|r| r.call == "N1MMX") && same_log(&h, &c)
    });
}
