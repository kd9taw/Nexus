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

    /// What the host's own hosting line says of its disk: why it refuses, and that it is over.
    fn host_line(&self) -> (Option<String>, bool) {
        let link = engine_lock(&self.engine).fd_club_link().unwrap();
        let hosting = link.hosting.unwrap();
        (hosting.unsaved, hosting.saved_again)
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

    /// How far the host tells the CW tent it has its contacts.
    fn cw_tents_welcome(&self) -> u64 {
        let mut e = engine_lock(&self.engine);
        let club = e.fd_club.as_mut().unwrap();
        club.join("bbbb0002", "CW tent", "W9ABC", T0)
    }

    /// The contacts in the journal's file, in its order.
    fn in_the_file(&self) -> Vec<(String, u64)> {
        in_the_file(&self.path)
    }
}

fn in_the_file(path: &Path) -> Vec<(String, u64)> {
    let text = std::fs::read(path).unwrap();
    String::from_utf8_lossy(&text)
        .lines()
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
    assert!(
        why.contains("has not saved this laptop's contacts to its disk yet"),
        "{why}"
    );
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
    until("the host's own screen says it too", || {
        c.host_line() == (Some("the disk does not answer".into()), false)
    });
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

/// The club's journal as a power cut, or a full disk and then a quit, leaves it: `half` a line at
/// its end, behind the first contact of the CW tent, with the host gone.
fn host_gone_leaving(label: &str, half: &[u8]) -> Club {
    let c = Club::new(label);
    assert_eq!(c.bridge.merge(0, &contact("bbbb0002", 1)), Ok(1));
    engine_lock(&c.engine).fd_host_stop();
    crate::club_journal::settle(Some(&c.path), Duration::from_secs(20)).unwrap();
    let mut file = std::fs::File::options().append(true).open(&c.path).unwrap();
    std::io::Write::write_all(&mut file, half).unwrap();
    c
}

const HALF: &[u8] = b"{\"posid\":\"bbbb0002\",\"seq\":2,\"ca";

/// How many contacts a Nexus started afresh reads from the journal.
fn read_afresh(c: &Club) -> u64 {
    let mut again = Engine::new("W9ABC", "EN61", 0);
    again.apply_settings(engine_lock(&c.engine).settings().clone());
    again.fd_host_start(c.path.clone()).unwrap();
    again.fd_club_log().unwrap().qsos_raw()
}

/// ⛔ HALF A LINE LEFT AT THE JOURNAL'S END SWALLOWS NOTHING: the first contact after it stands on a
/// line of its own, for this host and the next, and the half line is still there to be repaired by
/// hand.
#[test]
fn half_a_line_left_by_the_host_before_swallows_no_contact() {
    let c = host_gone_leaving("club-torn-tail", HALF);
    start_hosting(&c.engine, c.path.clone()).unwrap();
    assert_eq!(c.bridge.merge(0, &contact("bbbb0002", 2)), Ok(2));
    assert_eq!(c.bridge.merge(0, &contact("bbbb0002", 3)), Ok(3));
    let want: Vec<_> = (1..=3).map(|n| ("bbbb0002".to_string(), n)).collect();
    assert_eq!(c.in_the_file(), want);
    assert_eq!(read_afresh(&c), 3);
    let file = std::fs::read(&c.path).unwrap();
    assert!(
        file.split(|b| *b == b'\n').any(|l| l == HALF),
        "the half line is kept as it was"
    );
}

/// ⛔ Nor does one cut inside a letter of more than one byte: the lines before it are all read.
#[test]
fn half_a_letter_at_the_journals_end_hides_no_contact() {
    let c = host_gone_leaving("club-torn-letter", b"{\"kept_out\":{\"label\":\"J\xC3");
    start_hosting(&c.engine, c.path.clone()).unwrap();
    let read = engine_lock(&c.engine).fd_club_log().unwrap().qsos_raw();
    assert_eq!(read, 1, "the contact before the half line");
}

/// ⛔ A CONTACT THE JOURNAL LOST IS ASKED FOR AGAIN: with one in the middle unreadable (a file of an
/// earlier Nexus, a bad sector), the laptop is told only how far the host has every contact.
#[test]
fn the_welcome_stops_before_a_contact_the_journal_lost() {
    let c = Club::new("club-lost-line");
    for seq in 1..=3 {
        assert_eq!(c.bridge.merge(0, &contact("bbbb0002", seq)), Ok(seq));
    }
    engine_lock(&c.engine).fd_host_stop();
    crate::club_journal::settle(Some(&c.path), Duration::from_secs(20)).unwrap();
    let text = std::fs::read_to_string(&c.path).unwrap();
    let text: String = text
        .lines()
        .map(|l| match l.contains("\"seq\":2,") {
            true => "{\"posid\":\"bbbb\n".to_string(),
            false => format!("{l}\n"),
        })
        .collect();
    std::fs::write(&c.path, text).unwrap();
    start_hosting(&c.engine, c.path.clone()).unwrap();
    assert_eq!(c.cw_tents_welcome(), 1);
    // The laptop sends what is past that, and all of it is in.
    assert_eq!(c.bridge.merge(0, &contact("bbbb0002", 2)), Ok(2));
    assert_eq!(c.bridge.merge(0, &contact("bbbb0002", 3)), Ok(3));
    assert_eq!(read_afresh(&c), 3);
}

/// ⛔ What the host read back from its journal is on the disk before a laptop is told of it: the
/// Nexus before may have ended between the write and its sync.
#[test]
fn a_welcome_waits_until_what_was_read_back_is_on_the_disk() {
    let c = Club::new("club-read-back");
    c.tent_joins().unwrap();
    engine_lock(&c.engine).fd_host_stop();
    crate::club_journal::settle(Some(&c.path), Duration::from_secs(20)).unwrap();
    c.disk(Disk::FailsSync);
    start_hosting(&c.engine, c.path.clone()).unwrap();
    let told = c.tent_joins();
    c.disk(Disk::Works);
    assert!(told.is_err(), "{told:?}");
    c.tent_joins().expect("let in once it is");
}

/// A disk whose sync fails for good does not fill up with the lines that wait: they are written
/// again only once it syncs.
#[test]
fn a_disk_that_never_syncs_does_not_grow_the_journal() {
    let c = Club::new("club-never-syncs");
    c.disk(Disk::FailsSync);
    let size = || std::fs::metadata(&c.path).unwrap().len();
    assert!(c.bridge.merge(0, &contact("bbbb0002", 1)).is_err());
    let once = size();
    for _ in 0..5 {
        assert!(c.bridge.merge(0, &contact("bbbb0002", 1)).is_err());
    }
    let then = size();
    c.disk(Disk::Works);
    assert_eq!(then, once, "the waiting line was written again and again");
    assert_eq!(c.bridge.merge(0, &contact("bbbb0002", 1)), Ok(1));
    assert_eq!(read_afresh(&c), 1);
}

/// THE HOST'S OWN SCREEN SAYS THAT ITS DISK REFUSES, while it does, and then that it is over; a disk
/// that never refused is not spoken of.
#[test]
fn the_host_says_that_its_disk_refuses_and_that_it_is_over() {
    let c = Club::new("club-host-line");
    assert_eq!(c.host_line(), (None, false));
    c.disk(Disk::Refuses);
    assert!(c.bridge.merge(0, &contact("bbbb0002", 1)).is_err());
    let refuses = (Some("the disk took no more".to_string()), false);
    assert_eq!(c.host_line(), refuses);
    c.disk(Disk::Works);
    assert_eq!(c.bridge.merge(0, &contact("bbbb0002", 1)), Ok(1));
    assert_eq!(c.host_line(), (None, true));
}

/// A file imported at the host answers for its own contacts only: one it does not hold is still asked
/// for when its laptop joins.
#[test]
fn an_imported_file_with_a_contact_missing_does_not_hide_it() {
    let c = Club::new("club-import-gap");
    {
        let mut e = engine_lock(&c.engine);
        let club = e.fd_club.as_mut().unwrap();
        for seq in [1, 3] {
            club.import(&contact("bbbb0002", seq), T0);
        }
    }
    assert_eq!(c.cw_tents_welcome(), 1);
    assert_eq!(c.bridge.merge(0, &contact("bbbb0002", 2)), Ok(2));
    assert_eq!(c.bridge.merge(0, &contact("bbbb0002", 3)), Ok(3));
}

/// Where a session of [`laptop_session`] ends.
#[derive(Clone, Copy, Debug)]
enum Cut {
    /// The link drops before the host has the line.
    Before,
    /// It drops before the laptop has the answer.
    After,
    /// The host's disk refuses the line.
    Disk,
}

/// One session of a laptop with an OLDER Nexus: its take-backs and put-backs before the contacts
/// that wait, which is the order it sends them in. `live` are its contacts and `gone` the ones it
/// took back. It ends as `cut` says at its line number `at`; whether it got to its end.
fn laptop_session(c: &Club, live: &[u64], gone: &[u64], cut: Option<(usize, Cut)>) -> bool {
    let b = &c.bridge;
    let key = PositionKey::new("cd".repeat(32));
    let joined = b
        .join(PROTO_VERSION, TENT, "Tent", "W9ABC", 0, "arrlfd", "", &key)
        .expect("let in");
    let there = b.retracted(TENT);
    let mut lines: Vec<(&str, u64)> = Vec::new();
    for &seq in gone.iter().filter(|s| !there.contains(s)) {
        lines.push(("retract", seq));
    }
    for &seq in live.iter().filter(|s| there.contains(s)) {
        lines.extend([("contact", seq), ("restore", seq)]);
    }
    let waiting = live.iter().filter(|s| **s > joined.acked);
    lines.extend(waiting.map(|s| ("contact", *s)));
    let mut whole = true;
    for (n, (what, seq)) in lines.into_iter().enumerate() {
        let now = cut.filter(|(at, _)| *at == n).map(|(_, how)| how);
        if matches!(now, Some(Cut::Before)) {
            whole = false;
            break;
        }
        if matches!(now, Some(Cut::Disk)) {
            c.disk(Disk::Refuses);
        }
        let answer = match what {
            "retract" => b.retract(joined.hold, TENT, seq),
            "restore" => b.restore(joined.hold, TENT, seq),
            _ => b.merge(joined.hold, &contact(TENT, seq)).map(|_| ()),
        };
        c.disk(Disk::Works);
        if answer.is_err() || now.is_some() {
            whole = false;
            break;
        }
    }
    b.disconnect(TENT, joined.link);
    whole
}

/// ⛔ A LAPTOP WITH AN OLDER NEXUS LOSES NO CONTACT, wherever its link ends: it sends a contact it put
/// back before the ones that wait, and the host's answer covers none of those until it has them. Once
/// without a restart of the host, and once with one after the cut.
#[test]
fn an_older_laptops_link_cut_at_any_line_loses_no_contact() {
    // 3 was taken back, which the host has heard, and put back since; 4 is taken back now.
    let (live, gone) = ([1, 2, 3, 5], [4]);
    let mut wrong = Vec::new();
    for restart in [false, true] {
        for how in [Cut::Before, Cut::After, Cut::Disk] {
            for at in 0..7 {
                let c = Club::new(&format!("club-old-{restart}-{how:?}-{at}"));
                laptop_session(&c, &[], &[3], None);
                let whole = laptop_session(&c, &live, &gone, Some((at, how)));
                assert!(!whole, "premise: line {at} is sent");
                if restart {
                    engine_lock(&c.engine).fd_host_stop();
                    start_hosting(&c.engine, c.path.clone()).unwrap();
                }
                assert!(laptop_session(&c, &live, &gone, None));
                let e = engine_lock(&c.engine);
                let club = e.fd_club_log().unwrap();
                let mut has: Vec<u64> = club.rows().iter().map(|r| r.seq).collect();
                has.sort_unstable();
                let acked = club.positions()[TENT].acked;
                if has != live || acked != 5 {
                    wrong.push(format!(
                        "{how:?} at {at}, restart {restart}: {has:?}, {acked}"
                    ));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}
