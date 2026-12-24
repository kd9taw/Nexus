//! The host's club journal on a disk that does not answer, or takes nothing: the Engine lock, which
//! Stop TX needs, is never held for it, no contact is lost or written twice, and a laptop is never
//! told a contact is in when it is not on the host's disk.

use super::club_log_tests::{host, row, T0};
use super::*;
use crate::club_journal::seam::{self, Disk};
use crate::fdbridge::{start_hosting, EngineClubBackend};
use crate::logstore::tests::Dir;
use std::path::Path;
use std::sync::mpsc::channel;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tempo_net::fdsync::{ClubBackend, JoinAccept, PositionKey, WireQso, DEAD_SECS, PROTO_VERSION};

const TENT: &str = "dddd0004";

/// The host of `club_log_tests`, behind the bridge the club's connections use.
struct Club {
    _d: Dir,
    path: PathBuf,
    engine: Arc<Mutex<Engine>>,
    bridge: Arc<EngineClubBackend>,
}

impl Club {
    fn new(label: &str) -> Club {
        let d = Dir::new(label);
        let engine = Arc::new(Mutex::new(host(&d)));
        // What starting to host wrote, out of the way of what the test does to the disk.
        let journal = engine_lock(&engine).fd_club_journal().unwrap();
        journal.sync().unwrap();
        Club {
            path: d.0.join("fd_event_test.jsonl"),
            bridge: Arc::new(EngineClubBackend(engine.clone())),
            engine,
            _d: d,
        }
    }

    fn disk(&self, disk: Disk) {
        seam::set(&self.path, disk);
    }

    /// `f` with the Engine, on a thread of its own: how long until it had it, `None` past 2 s.
    fn engine_within_2s(&self, f: impl FnOnce(&mut Engine) + Send + 'static) -> Option<Duration> {
        let (tx, rx) = channel();
        let engine = self.engine.clone();
        std::thread::spawn(move || {
            let asked = Instant::now();
            f(&mut engine_lock(&engine));
            let _ = tx.send(asked.elapsed());
        });
        rx.recv_timeout(Duration::from_secs(2)).ok()
    }

    /// What a laptop is answered for `q`, on a thread of its own as its connection has.
    fn send(&self, q: WireQso) -> std::sync::mpsc::Receiver<Result<u64, String>> {
        let (tx, rx) = channel();
        let bridge = self.bridge.clone();
        std::thread::spawn(move || {
            let _ = tx.send(bridge.merge(0, &q));
        });
        rx
    }

    fn tent_joins(&self) -> Result<JoinAccept, String> {
        let key = PositionKey::new("ab".repeat(32));
        self.bridge
            .join(PROTO_VERSION, TENT, "Tent", "W9ABC", 0, "arrlfd", "", &key)
    }

    /// The contacts in the journal's file, in its order.
    fn in_the_file(&self) -> Vec<(String, u64)> {
        in_the_file(&self.path)
    }
}

fn in_the_file(path: &Path) -> Vec<(String, u64)> {
    let text = std::fs::read_to_string(path).unwrap();
    text.lines()
        .filter_map(|l| serde_json::from_str::<crate::fdevent::MergedRow>(l).ok())
        .map(|r| (r.posid, r.seq))
        .collect()
}

fn contact(pos: &str, seq: u64) -> WireQso {
    let call = format!("K{}ABC", seq % 10);
    row(pos, seq, &call, ("2A", "EMA"), "40m", "CW", T0 + seq)
}

fn until(what: &str, mut yes: impl FnMut() -> bool) {
    let t = Instant::now();
    while !yes() {
        assert!(
            t.elapsed() < Duration::from_secs(20),
            "20 s without: {what}"
        );
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// ⛔ A LAPTOP'S CONTACT ON A DISK THAT DOES NOT ANSWER HOLDS UP NO STOP, and is not acked until it
/// is in the file.
#[test]
fn a_laptops_contact_on_a_hung_disk_holds_no_stop() {
    let c = Club::new("club-hang-stop");
    c.disk(Disk::Hangs);
    let answer = c.send(contact("bbbb0002", 1));
    std::thread::sleep(Duration::from_millis(300));
    let stop = c.engine_within_2s(|e| e.halt_tx());
    let early = answer.try_recv().ok();
    c.disk(Disk::Works);
    assert!(stop.is_some(), "Stop TX waited for the club journal");
    assert_eq!(early, None, "acked before it was on the disk");
    assert_eq!(answer.recv_timeout(Duration::from_secs(20)), Ok(Ok(1)));
    assert_eq!(c.in_the_file(), [("bbbb0002".to_string(), 1)]);
}

/// ⛔ Nor does a change the host's own Settings journals, and the line gets there by itself: nobody
/// waits for it.
#[test]
fn a_settings_change_on_a_hung_disk_holds_no_stop() {
    let c = Club::new("club-hang-settings");
    c.disk(Disk::Hangs);
    let saved = c.engine_within_2s(|e| {
        let mut s = e.settings().clone();
        s.fd_active = false;
        e.apply_settings(s);
    });
    c.disk(Disk::Works);
    assert!(saved.is_some(), "the save waited for the club journal");
    until("the hosted call is journaled", || {
        std::fs::read_to_string(&c.path).is_ok_and(|t| t.contains("\"hosted\""))
    });
}

/// ⛔ A CONTACT THE HOST'S DISK REFUSED IS NOT ACKED: the laptop is told, and so is a laptop that
/// joins meanwhile, whose welcome would carry an ack of its own. Once the disk takes it, it is in
/// the file once, and everyone is let in and acked.
#[test]
fn a_contact_the_disk_refused_is_acked_only_once_it_is_saved() {
    let c = Club::new("club-refused");
    c.disk(Disk::Refuses);
    let told = c.bridge.merge(0, &contact("bbbb0002", 1));
    let joined = c.tent_joins();
    let linked = engine_lock(&c.engine)
        .fd_club_log()
        .unwrap()
        .connected(TENT);
    c.disk(Disk::Works);
    let why = told.expect_err("acked, and not on the disk");
    assert!(why.contains("sends them again by itself"), "{why}");
    assert!(joined.is_err(), "welcomed on what is not on the disk");
    assert!(
        !linked,
        "a laptop turned away keeps no link: its next try would meet itself"
    );
    // The laptop back: what it sent is acked now, and sent again it is no second line.
    assert_eq!(c.bridge.merge(0, &contact("bbbb0002", 1)), Ok(1));
    c.tent_joins().expect("let in once the disk answers");
    assert_eq!(c.in_the_file(), [("bbbb0002".to_string(), 1)]);
}

/// A later contact's ack covers every one before it, so it is not given while one of those is not on
/// the disk; and the file has them in the order they came.
#[test]
fn an_ack_covers_only_contacts_that_are_on_the_disk() {
    let c = Club::new("club-high-water");
    c.disk(Disk::Refuses);
    assert!(c.bridge.merge(0, &contact("bbbb0002", 1)).is_err());
    assert!(c.bridge.merge(0, &contact("bbbb0002", 2)).is_err());
    c.disk(Disk::Works);
    assert_eq!(c.bridge.merge(0, &contact("bbbb0002", 3)), Ok(3));
    let want: Vec<_> = (1..=3).map(|n| ("bbbb0002".to_string(), n)).collect();
    assert_eq!(c.in_the_file(), want);
}

/// A write cut short in the middle of a line costs no contact: the lines are written again whole,
/// on lines of their own, and a restarted host reads each once.
#[test]
fn a_write_cut_short_costs_no_contact() {
    let c = Club::new("club-torn");
    c.disk(Disk::Tears(40));
    assert!(c.bridge.merge(0, &contact("bbbb0002", 1)).is_err());
    c.disk(Disk::Works);
    assert_eq!(c.bridge.merge(0, &contact("bbbb0002", 2)), Ok(2));
    let want: Vec<_> = (1..=2).map(|n| ("bbbb0002".to_string(), n)).collect();
    assert_eq!(c.in_the_file(), want);
    let mut again = Engine::new("W9ABC", "EN61", 0);
    again.apply_settings(engine_lock(&c.engine).settings().clone());
    again.fd_host_start(c.path.clone()).unwrap();
    assert_eq!(again.fd_club_log().unwrap().qsos_raw(), 2);
}

/// The journal keeps the order the club merged in, whoever sent what, with lines waiting behind a
/// disk that does not answer.
#[test]
fn the_journal_keeps_the_order_the_club_merged_in() {
    let c = Club::new("club-order");
    c.disk(Disk::Hangs);
    let laptops: Vec<_> = ["aaaa0001", "bbbb0002", "cccc0003"]
        .into_iter()
        .map(|pos| {
            let bridge = c.bridge.clone();
            std::thread::spawn(move || {
                for seq in 1..=40 {
                    assert_eq!(bridge.merge(0, &contact(pos, seq)), Ok(seq));
                }
            })
        })
        .collect();
    until("a contact of each waits", || {
        let e = engine_lock(&c.engine);
        e.fd_club_log().unwrap().qsos_raw() == 3
    });
    c.disk(Disk::Works);
    for l in laptops {
        l.join().unwrap();
    }
    let merged: Vec<_> = engine_lock(&c.engine)
        .fd_club_log()
        .unwrap()
        .rows()
        .iter()
        .map(|r| (r.posid.clone(), r.seq))
        .collect();
    assert_eq!(merged.len(), 120, "premise");
    assert_eq!(c.in_the_file(), merged);
}

/// A laptop is told within the time it would take to give the link up as dead, so it hears why.
#[test]
fn a_laptop_hears_of_a_hung_disk_before_it_gives_the_link_up() {
    let c = Club::new("club-hang-told");
    c.disk(Disk::Hangs);
    let answer = c.send(contact("bbbb0002", 1));
    let told = answer.recv_timeout(Duration::from_secs(DEAD_SECS - 3));
    c.disk(Disk::Works);
    assert!(matches!(told, Ok(Err(_))), "{told:?}");
    until("the contact is in the file", || c.in_the_file().len() == 1);
    assert_eq!(c.bridge.merge(0, &contact("bbbb0002", 1)), Ok(1));
}

/// A sync that failed tells nothing about what is on the disk, and the next one can succeed without
/// it: the lines are written again before anyone is acked, and a host that reads both counts one.
#[test]
fn a_failed_sync_is_not_taken_for_saved_by_the_next_one() {
    let c = Club::new("club-lost-sync");
    c.disk(Disk::FailsSync);
    assert!(c.bridge.merge(0, &contact("bbbb0002", 1)).is_err());
    let before = c.in_the_file().len();
    c.disk(Disk::Works);
    assert_eq!(c.bridge.merge(0, &contact("bbbb0002", 1)), Ok(1));
    assert!(c.in_the_file().len() > before, "written again");
    let mut again = Engine::new("W9ABC", "EN61", 0);
    again.apply_settings(engine_lock(&c.engine).settings().clone());
    again.fd_host_start(c.path.clone()).unwrap();
    assert_eq!(again.fd_club_log().unwrap().qsos_raw(), 1);
}

/// ⛔ HOSTING STOPPED AND STARTED AGAIN LOSES NO CONTACT STILL ON ITS WAY TO THE DISK: the journal is
/// read again only once it is whole. That wait holds no Stop, and ends in a refusal, not a club
/// short of a contact, while the disk takes nothing.
#[test]
fn a_host_started_again_waits_for_the_last_contacts() {
    let c = Club::new("club-restart");
    c.disk(Disk::Refuses);
    assert!(c.bridge.merge(0, &contact("bbbb0002", 1)).is_err());
    engine_lock(&c.engine).fd_host_stop();
    let refused = start_hosting(&c.engine, c.path.clone());
    c.disk(Disk::Hangs);
    let (tx, rx) = channel();
    let (engine, path) = (c.engine.clone(), c.path.clone());
    std::thread::spawn(move || tx.send(start_hosting(&engine, path)));
    std::thread::sleep(Duration::from_millis(200));
    let stop = c.engine_within_2s(|e| e.halt_tx());
    c.disk(Disk::Works);
    assert!(refused.is_err(), "hosted without the contact");
    assert!(stop.is_some(), "Stop TX waited for the club journal");
    rx.recv_timeout(Duration::from_secs(20)).unwrap().unwrap();
    let e = engine_lock(&c.engine);
    assert_eq!(e.fd_club_log().unwrap().qsos_raw(), 1);
}

/// What a quit waits on ([`crate::club_journal::settle`]): it says when the lines are not saved, and
/// has them saved once the disk takes them, with the club itself gone.
#[test]
fn an_exit_waits_for_the_clubs_last_contacts() {
    let c = Club::new("club-exit");
    c.disk(Disk::Refuses);
    assert!(c.bridge.merge(0, &contact("bbbb0002", 1)).is_err());
    engine_lock(&c.engine).fd_host_stop();
    let settle = || crate::club_journal::settle(Some(&c.path), Duration::from_secs(20));
    assert!(settle().is_err());
    c.disk(Disk::Works);
    assert_eq!(settle(), Ok(()));
    assert_eq!(c.in_the_file(), [("bbbb0002".to_string(), 1)]);
}
