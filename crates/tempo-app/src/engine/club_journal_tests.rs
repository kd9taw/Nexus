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

    /// The hold a JOIN of the CW tent is served with now.
    fn cw_tents_hold(&self) -> u64 {
        let e = engine_lock(&self.engine);
        e.fd_club_log().unwrap().hold("bbbb0002")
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
    let hold = c.cw_tents_hold();
    assert_eq!(c.bridge.merge(hold, &contact("bbbb0002", 2)), Ok(2));
    assert_eq!(c.bridge.merge(hold, &contact("bbbb0002", 3)), Ok(3));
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
    let hold = c.cw_tents_hold();
    assert_eq!(c.bridge.merge(hold, &contact("bbbb0002", 2)), Ok(2));
    assert_eq!(c.bridge.merge(hold, &contact("bbbb0002", 3)), Ok(3));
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

// --- starting to host ---------------------------------------------------------------------------

const HQ: &str = "aaaa0001";

/// The key the laptop `pos` joins with.
fn key_of(pos: &str) -> PositionKey {
    PositionKey::new(pos.repeat(8))
}

/// A computer switched on to host, whose club has not started; `had` are the CW tent's contacts in
/// the journal it will start from.
fn before_hosting(label: &str, had: u64) -> Club {
    let d = Dir::new(label);
    let mut e = Engine::new("W9ABC", "EN61", 0);
    let mut s = e.settings().clone();
    s.fd_active = true;
    s.fd_class = "3A".into();
    s.fd_section = "WI".into();
    s.fd_host_enable = true;
    s.fd_position_id = HQ.into();
    e.apply_settings(s);
    e.set_mode("fieldday-sp").expect("Field Day runs");
    e.set_fd_position_key(key_of(HQ));
    let engine = Arc::new(Mutex::new(e));
    let c = Club {
        path: d.0.join("fd_event_test.jsonl"),
        bridge: Arc::new(EngineClubBackend(engine.clone())),
        engine,
        _d: d,
    };
    if had > 0 {
        start_hosting(&c.engine, c.path.clone()).unwrap();
        let rows: Vec<_> = (1..=had).map(|seq| contact("bbbb0002", seq)).collect();
        send_all(&c, "bbbb0002", &rows).unwrap();
        engine_lock(&c.engine).fd_host_stop();
        crate::club_journal::settle(Some(&c.path), Duration::from_secs(20)).unwrap();
    }
    c
}

/// One link of the laptop `pos`, as its Nexus makes it: a JOIN, then every contact of `rows` past
/// the host's answer.
fn send_all(c: &Club, pos: &str, rows: &[WireQso]) -> Result<(), String> {
    let joined = c.bridge.join(
        PROTO_VERSION,
        pos,
        pos,
        "W9ABC",
        0,
        "arrlfd",
        "",
        &key_of(pos),
    )?;
    let sent = rows
        .iter()
        .filter(|q| q.seq > joined.acked)
        .try_for_each(|q| c.bridge.merge(joined.hold, q).map(|_| ()));
    c.bridge.disconnect(pos, joined.link);
    sent
}

/// This computer's own contacts, as its own link sends them.
fn own_contacts(c: &Club) -> Vec<WireQso> {
    engine_lock(&c.engine).fd_sync_outbox(0)
}

/// Start hosting on a thread of its own, as the shell's supervisor does.
fn start_aside(c: &Club) -> std::sync::mpsc::Receiver<bool> {
    let (tx, rx) = channel();
    let (engine, path) = (c.engine.clone(), c.path.clone());
    std::thread::spawn(move || tx.send(start_hosting(&engine, path).is_ok()));
    rx
}

fn change(c: &Club, f: impl FnOnce(&mut Settings)) {
    let mut e = engine_lock(&c.engine);
    let mut s = e.settings().clone();
    f(&mut s);
    e.apply_settings(s);
}

/// The host's hosting line: up, and why not.
fn hosting_line(c: &Club) -> Option<(bool, Option<String>, String)> {
    let link = engine_lock(&c.engine).fd_club_link()?;
    link.hosting.map(|h| (h.up, h.failed, h.detail))
}

/// ⛔ STARTING TO HOST ON A DISK THAT DOES NOT ANSWER HOLDS UP NO STOP: Stop TX, letting go of PTT and
/// TX Off have the Engine while the journal is read, and the club has every contact of it after.
#[test]
fn a_host_starting_on_a_hung_disk_holds_no_stop() {
    let c = before_hosting("club-start-hang", 3);
    c.disk(Disk::Hangs);
    let started = start_aside(&c);
    std::thread::sleep(Duration::from_millis(300));
    let stop = c.engine_within_2s(|e| e.halt_tx());
    let unkey = c.engine_within_2s(|e| {
        e.set_ptt(false);
    });
    let tx_off = c.engine_within_2s(|e| e.set_tx_enabled(false));
    let early = started.try_recv().ok();
    c.disk(Disk::Works);
    assert!(stop.is_some(), "Stop TX waited for the club journal");
    assert!(unkey.is_some(), "the unkey waited for the club journal");
    assert!(tx_off.is_some(), "TX Off waited for the club journal");
    assert_eq!(early, None, "hosted before the journal was read");
    assert_eq!(started.recv_timeout(Duration::from_secs(20)), Ok(true));
    let e = engine_lock(&c.engine);
    assert_eq!(e.fd_club_log().unwrap().qsos_raw(), 3);
}

/// ⛔ A JOURNAL THAT CANNOT BE READ IS NOT AN EMPTY ONE: the start says so, nothing is hosted, and
/// the next start, once it can be read, has every contact.
#[test]
fn a_journal_that_cannot_be_read_is_not_hosted_as_an_empty_one() {
    let c = before_hosting("club-start-unreadable", 3);
    c.disk(Disk::FailsRead);
    let told = start_hosting(&c.engine, c.path.clone());
    let hosted = engine_lock(&c.engine).fd_hosting();
    c.disk(Disk::Works);
    let why = told.expect_err("hosted without the contacts").to_string();
    assert!(why.contains("could not be read"), "{why}");
    assert!(why.contains("the disk cannot read it"), "{why}");
    assert!(!hosted);
    // The system's own refusal, too: a folder stands where the journal should be.
    let folder = c.path.with_file_name("folder");
    std::fs::create_dir_all(&folder).unwrap();
    let why = start_hosting(&c.engine, folder).unwrap_err().to_string();
    assert!(why.contains("could not be read"), "{why}");
    start_hosting(&c.engine, c.path.clone()).unwrap();
    let e = engine_lock(&c.engine);
    assert_eq!(e.fd_club_log().unwrap().qsos_raw(), 3);
}

/// ⛔ HOSTING SWITCHED OFF WHILE THE JOURNAL IS READ: the start is given up at once, with the disk
/// still hanging, and nothing of it comes back when the disk answers. Switched on again before
/// that, it says why it cannot start, and starts with every contact once the disk answers.
#[test]
fn hosting_switched_off_during_the_read_stays_off() {
    let c = before_hosting("club-start-stopped", 3);
    c.disk(Disk::Hangs);
    let started = start_aside(&c);
    std::thread::sleep(Duration::from_millis(300));
    let off = c.engine_within_2s(|e| {
        let mut s = e.settings().clone();
        s.fd_host_enable = false;
        e.apply_settings(s);
    });
    let given_up = started.recv_timeout(Duration::from_secs(2));
    let hosted = off.is_some() && engine_lock(&c.engine).fd_hosting();
    let mut again = None;
    if given_up.is_ok() {
        change(&c, |s| s.fd_host_enable = true);
        let told = start_aside(&c).recv_timeout(Duration::from_secs(2));
        again = Some(told);
        change(&c, |s| s.fd_host_enable = false);
    }
    c.disk(Disk::Works);
    assert!(off.is_some(), "the switch waited for the club journal");
    assert!(
        given_up.is_ok(),
        "still starting after hosting was switched off"
    );
    assert!(!hosted);
    assert_eq!(
        again,
        Some(Ok(false)),
        "a second start beside the first read"
    );
    // The first read ends now; nothing of it is hosted.
    std::thread::sleep(Duration::from_millis(100));
    assert!(!engine_lock(&c.engine).fd_hosting());
    assert_eq!(hosting_line(&c), None);
    change(&c, |s| s.fd_host_enable = true);
    until("hosting starts again", || {
        start_hosting(&c.engine, c.path.clone()).is_ok() && engine_lock(&c.engine).fd_hosting()
    });
    let e = engine_lock(&c.engine);
    assert_eq!(e.fd_club_log().unwrap().qsos_raw(), 3);
}

/// Another log folder set while the journal is read moves the station's own log and nothing of the
/// club: hosting starts from its journal, with this computer's own contacts still to be sent.
#[test]
fn another_log_folder_during_the_read_changes_nothing_of_the_club() {
    let c = before_hosting("club-start-folder", 3);
    c.disk(Disk::Hangs);
    let started = start_aside(&c);
    std::thread::sleep(Duration::from_millis(300));
    let folder = c.path.with_file_name("elsewhere");
    std::fs::create_dir_all(&folder).unwrap();
    let moved = c.engine_within_2s(move |e| {
        e.fd_log_manual("K1ABC", "2A", "EMA", "CW").unwrap();
        e.set_log_path(folder.join("log.adi"));
        e.fd_log_manual("K2ABC", "2A", "EMA", "CW").unwrap();
    });
    c.disk(Disk::Works);
    assert!(
        moved.is_some(),
        "the log folder waited for the club journal"
    );
    assert_eq!(started.recv_timeout(Duration::from_secs(20)), Ok(true));
    send_all(&c, HQ, &own_contacts(&c)).unwrap();
    let e = engine_lock(&c.engine);
    assert_eq!(e.fd_club_log().unwrap().qsos_raw(), 5);
}

/// What a quit waits on does not wait for a journal that is only being read: nothing of it is
/// owed to the disk.
#[test]
fn an_exit_does_not_wait_for_a_journal_being_read() {
    let c = before_hosting("club-start-exit", 3);
    let before = std::fs::read(&c.path).unwrap();
    c.disk(Disk::Hangs);
    let _started = start_aside(&c);
    std::thread::sleep(Duration::from_millis(300));
    let t = Instant::now();
    let settled = crate::club_journal::settle(Some(&c.path), Duration::from_secs(5));
    let took = t.elapsed();
    let left = std::fs::read(&c.path).unwrap();
    let engine = c.engine_within_2s(|e| e.halt_tx());
    c.disk(Disk::Works);
    assert_eq!(settled, Ok(()));
    assert!(took < Duration::from_secs(1), "{took:?}");
    assert_eq!(left, before, "the journal as it was");
    assert!(
        engine.is_some(),
        "the quit's Stop waited for the club journal"
    );
}

/// "Contest over?" pressed while the journal is read holds the club's call and class like one
/// pressed a moment after the start, and is journaled.
#[test]
fn contest_over_during_the_read_holds_the_clubs_call() {
    let c = before_hosting("club-start-over", 3);
    c.disk(Disk::Hangs);
    let started = start_aside(&c);
    std::thread::sleep(Duration::from_millis(300));
    let over = c.engine_within_2s(|e| {
        let mut s = e.settings().clone();
        s.fd_active = false;
        s.mycall = "K1XYZ".into();
        e.apply_settings(s);
    });
    c.disk(Disk::Works);
    assert!(over.is_some(), "the save waited for the club journal");
    assert_eq!(started.recv_timeout(Duration::from_secs(20)), Ok(true));
    assert_eq!(engine_lock(&c.engine).fd_club_call(), "W9ABC");
    until("the hosted call is journaled", || {
        std::fs::read_to_string(&c.path).is_ok_and(|t| t.contains("\"hosted\""))
    });
}

/// The host's own line says that the disk does not answer while the start waits for it, and the
/// start still ends by itself.
#[test]
fn the_host_says_that_the_start_waits_for_the_disk() {
    let c = before_hosting("club-start-told", 3);
    c.disk(Disk::Hangs);
    let started = start_aside(&c);
    std::thread::sleep(Duration::from_millis(300));
    let opening = c.engine_within_2s(|_| ()).map(|_| hosting_line(&c));
    let mut told = None;
    if opening.is_some() {
        std::thread::sleep(Duration::from_millis(8_500));
        told = hosting_line(&c);
    }
    c.disk(Disk::Works);
    assert_eq!(opening, Some(Some((false, None, String::new()))), "opening");
    let (up, failed, why) = told.expect("a hosting line");
    assert!(!up);
    assert_eq!(failed.as_deref(), Some("start"));
    assert!(why.contains("the disk does not answer"), "{why}");
    assert_eq!(started.recv_timeout(Duration::from_secs(20)), Ok(true));
}

/// On a disk that answers, a start adds nothing to a whole journal, and reads back what the last
/// host had: the contacts, their order, and what each laptop is told is in.
#[test]
fn a_start_on_a_disk_that_answers_is_the_journal_as_it_was() {
    let c = before_hosting("club-start-same", 5);
    let before = std::fs::read(&c.path).unwrap();
    start_hosting(&c.engine, c.path.clone()).unwrap();
    let journal = engine_lock(&c.engine).fd_club_journal().unwrap();
    journal.sync().unwrap();
    assert_eq!(std::fs::read(&c.path).unwrap(), before);
    let want: Vec<_> = (1..=5).map(|n| ("bbbb0002".to_string(), n)).collect();
    let rows: Vec<_> = engine_lock(&c.engine)
        .fd_club_log()
        .unwrap()
        .rows()
        .iter()
        .map(|r| (r.posid.clone(), r.seq))
        .collect();
    assert_eq!(rows, want);
    assert_eq!(c.cw_tents_welcome(), 5);
}

/// ⛔ NO CONTACT IS LOST OR DOUBLED BY A START, whatever happens during its read and in whatever order:
/// contacts logged on this computer, contacts of two laptops that keep trying, a stop, a start
/// again, a Settings save, a disk that hangs, fails or answers. 60 random orders.
#[test]
fn a_start_in_any_order_loses_and_doubles_no_contact() {
    let mut wrong = Vec::new();
    for seed in 1..=60u64 {
        let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        let mut dice = move |n: u64| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x % n
        };
        let had = dice(4);
        let c = before_hosting(&format!("club-start-orders-{seed}"), had);
        // The shell's supervisor: it starts while hosting is wanted, and tries again.
        let quit = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let supervisor = {
            let (engine, path, quit) = (c.engine.clone(), c.path.clone(), quit.clone());
            std::thread::spawn(move || {
                while !quit.load(std::sync::atomic::Ordering::Relaxed) {
                    // Asked and stopped under one lock: hosting switched on in between stays on.
                    let mut e = engine_lock(&engine);
                    let (want, up) = (e.settings().fd_host_enable, e.fd_hosting());
                    if up && !want {
                        e.fd_host_stop();
                    }
                    drop(e);
                    if want && !up {
                        let _ = start_hosting(&engine, path.clone());
                    }
                    std::thread::sleep(Duration::from_millis(2));
                }
            })
        };
        // Once the club is up a laptop is answered by the disk, which hangs for 8 s at a time.
        let answers = |c: &Club| {
            if engine_lock(&c.engine).fd_hosting() {
                c.disk(Disk::Works);
            }
        };
        c.disk(Disk::Hangs);
        let mut tents = [("bbbb0002", had), ("cccc0003", 0)];
        let mut own = 0;
        for _ in 0..14 {
            std::thread::sleep(Duration::from_millis(dice(6)));
            match dice(9) {
                0 | 1 => {
                    own += 1;
                    engine_lock(&c.engine)
                        .fd_log_manual(&format!("N{own}XYZ"), "2A", "EMA", "CW")
                        .unwrap();
                }
                2 | 3 => {
                    let t = &mut tents[dice(2) as usize];
                    t.1 += 1;
                    let rows: Vec<_> = (1..=t.1).map(|n| contact(t.0, n)).collect();
                    answers(&c);
                    let _ = send_all(&c, t.0, &rows);
                }
                4 => c.disk(Disk::Hangs),
                5 => c.disk(Disk::FailsRead),
                6 => c.disk(Disk::Works),
                7 => change(&c, |s| s.fd_host_enable = !s.fd_host_enable),
                _ => change(&c, |s| s.fd_event_name.push('x')),
            }
            if dice(3) == 0 {
                answers(&c);
                let _ = send_all(&c, HQ, &own_contacts(&c));
            }
        }
        c.disk(Disk::Works);
        change(&c, |s| s.fd_host_enable = true);
        until("hosting is up", || engine_lock(&c.engine).fd_hosting());
        send_all(&c, HQ, &own_contacts(&c)).unwrap();
        for (pos, n) in tents {
            let rows: Vec<_> = (1..=n).map(|n| contact(pos, n)).collect();
            send_all(&c, pos, &rows).unwrap();
        }
        quit.store(true, std::sync::atomic::Ordering::Relaxed);
        supervisor.join().unwrap();
        let mut want: Vec<(String, u64)> = (1..=own).map(|n| (HQ.to_string(), n)).collect();
        for (pos, n) in tents {
            want.extend((1..=n).map(|n| (pos.to_string(), n)));
        }
        let mut has: Vec<_> = engine_lock(&c.engine)
            .fd_club_log()
            .unwrap()
            .rows()
            .iter()
            .map(|r| (r.posid.clone(), r.seq))
            .collect();
        has.sort_unstable();
        let mut file = c.in_the_file();
        file.sort_unstable();
        if has != want || file != want || read_afresh(&c) != want.len() as u64 {
            wrong.push(format!("seed {seed}: {has:?} / {file:?}, not {want:?}"));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// ⛔ A CLUB STARTED AGAIN WHILE IT RUNS TAKES NO CONTACT IT WOULD FORGET: from the first moment of
/// the start until the journal is read a laptop is told that nothing of it is in, and what it
/// sends after is there.
#[test]
fn a_club_started_again_while_it_runs_forgets_no_contact() {
    let c = before_hosting("club-start-running", 3);
    start_hosting(&c.engine, c.path.clone()).unwrap();
    let journal = engine_lock(&c.engine).fd_club_journal().unwrap();
    journal.sync().unwrap();
    c.disk(Disk::Hangs);
    let started = start_aside(&c);
    until("the start has begun", || {
        !engine_lock(&c.engine).fd_hosting()
    });
    let rows: Vec<_> = (1..=4).map(|seq| contact("bbbb0002", seq)).collect();
    let told = send_all(&c, "bbbb0002", &rows);
    let acked = c.bridge.merge(0, &rows[3]);
    c.disk(Disk::Works);
    assert!(told.is_err(), "let in while the journal was read");
    assert_eq!(acked, Ok(0), "told that a contact is in");
    assert_eq!(started.recv_timeout(Duration::from_secs(20)), Ok(true));
    send_all(&c, "bbbb0002", &rows).unwrap();
    let e = engine_lock(&c.engine);
    assert_eq!(e.fd_club_log().unwrap().qsos_raw(), 4);
}

/// ⛔ A start that is no longer wanted hosts nothing even when its journal is read at that very
/// moment: hosting switched off, another port, a stop, or a newer start.
#[test]
fn a_start_no_longer_wanted_hosts_nothing() {
    fn save(e: &mut Engine, f: fn(&mut Settings)) {
        let mut s = e.settings().clone();
        f(&mut s);
        e.apply_settings(s);
    }
    let ends = [
        (
            "off",
            (|e| save(e, |s| s.fd_host_enable = false)) as fn(&mut Engine),
        ),
        ("port", |e| save(e, |s| s.fd_host_port += 1)),
        ("stop", Engine::fd_host_stop),
        ("newer", |e| drop(e.fd_host_open().unwrap())),
    ];
    for (what, end) in ends {
        let c = before_hosting("club-start-unwanted", 0);
        let mut e = engine_lock(&c.engine);
        let (start, club) = e.fd_host_open().unwrap();
        assert!(e.fd_host_wanted(start), "{what}: premise");
        end(&mut e);
        assert!(!e.fd_host_opened(start, Ok(club)).unwrap(), "{what}");
        assert!(!e.fd_hosting(), "{what}");
        let newer = e.fd_host_wanted(start + 1);
        assert_eq!(newer, what == "newer", "{what}: the newer start goes on");
    }
}

// --- a link of the club before -------------------------------------------------------------------

/// The contacts of the laptop `pos` the club has, in its log and in its file.
fn has_of(c: &Club, path: &Path, pos: &str) -> (Vec<u64>, Vec<u64>) {
    let mut log: Vec<u64> = engine_lock(&c.engine)
        .fd_club_log()
        .unwrap()
        .rows()
        .iter()
        .filter(|r| r.posid == pos)
        .map(|r| r.seq)
        .collect();
    log.sort_unstable();
    let journal = engine_lock(&c.engine).fd_club_journal().unwrap();
    journal.sync().unwrap();
    let mut file: Vec<u64> = in_the_file(path)
        .into_iter()
        .filter(|(p, _)| p == pos)
        .map(|(_, seq)| seq)
        .collect();
    file.sort_unstable();
    (log, file)
}

/// ⛔ A CONTACT SENT OVER A LINK OF THE CLUB BEFORE IS NEVER WRITTEN INTO THE CLUB THAT STARTS NEXT.
/// A connection notices up to a quarter of a second late that hosting ended, and the next club can
/// be up by then: another event, another contest, or the same one again. Nothing the old link sends
/// is taken and its laptop is not told it is in, so it sends all of it when it joins again, and
/// each contact is there once. A club of another contest gets none of them.
#[test]
fn a_link_of_the_club_before_writes_nothing_into_the_next_one() {
    let cases = [
        (
            "off and on again",
            "fd_event_test.jsonl",
            (|_| ()) as fn(&mut Settings),
        ),
        ("another event name", "fd_event_other.jsonl", |s| {
            s.fd_event_name = "other".into()
        }),
        ("another port", "fd_event_test.jsonl", |s| {
            s.fd_host_port += 1
        }),
        ("another contest", "fd_event_test.wfd.jsonl", |s| {
            s.fd_event = "wfd".into()
        }),
    ];
    let mut wrong = Vec::new();
    for (what, file, save) in cases {
        let c = before_hosting("club-link-before", 0);
        start_hosting(&c.engine, c.path.clone()).unwrap();
        let old = c.tent_joins().unwrap();
        assert_eq!(c.bridge.merge(old.hold, &contact(TENT, 1)), Ok(1), "{what}");
        engine_lock(&c.engine).fd_host_stop();
        let between = c.bridge.merge(old.hold, &contact(TENT, 2));
        assert_eq!(between, Ok(0), "{what}: told that a contact is in");
        change(&c, save);
        let next = c.path.with_file_name(file);
        assert!(start_hosting(&c.engine, next.clone()).unwrap(), "{what}");

        let told = [
            c.bridge.merge(old.hold, &contact(TENT, 3)).err(),
            c.bridge.retract(old.hold, TENT, 1).err(),
            c.bridge.restore(old.hold, TENT, 1).err(),
            c.bridge.held(TENT, old.hold).err(),
        ];
        if told.iter().any(|t| t.is_none()) {
            wrong.push(format!("{what}: the old link was served: {told:?}"));
        }
        let same = file == "fd_event_test.jsonl";
        let first: &[u64] = if same { &[1] } else { &[] };
        let has = has_of(&c, &next, TENT);
        if has != (first.to_vec(), first.to_vec()) {
            wrong.push(format!("{what}: the next club took {has:?}"));
        }

        // Its laptop joins again and sends what the club's answer says is not in.
        let joined = c.tent_joins();
        if what == "another contest" {
            assert!(joined.is_err(), "a Field Day laptop let into {what}");
            continue;
        }
        let joined = joined.unwrap();
        for seq in joined.acked + 1..=3 {
            let acked = c.bridge.merge(joined.hold, &contact(TENT, seq));
            assert_eq!(acked, Ok(seq), "{what}");
        }
        let has = has_of(&c, &next, TENT);
        if has != (vec![1, 2, 3], vec![1, 2, 3]) {
            wrong.push(format!("{what}: after joining again it has {has:?}"));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// The host's listener on a free port, and the switch that ends it and its connections.
fn listen(c: &Club) -> (String, Arc<std::sync::atomic::AtomicBool>) {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    let end = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let (bridge, sd) = (c.bridge.clone(), end.clone());
    std::thread::spawn(move || tempo_net::fdsync::serve_until(listener, bridge, sd));
    (addr, end)
}

/// ⛔ THE SAME THROUGH THE WHOLE STACK, with a real laptop: it logs a contact while its link to the
/// club before still stands and the next club is up. It is not told that the contact is in, joins
/// the next club, and that club has both of its contacts, once each.
#[test]
fn a_laptop_on_the_link_of_the_club_before_sends_its_contacts_to_the_next_one() {
    use crate::fdbridge::EnginePositionSync;
    use std::sync::atomic::{AtomicBool, Ordering};
    let c = before_hosting("club-link-laptop", 0);
    let tent = before_hosting("club-link-laptop-tent", 0).engine;
    {
        let mut e = engine_lock(&tent);
        let mut s = e.settings().clone();
        s.fd_host_enable = false;
        s.fd_position_id = TENT.into();
        e.apply_settings(s);
        e.set_fd_position_key(key_of(TENT));
    }
    let joins = |addr: &str| {
        let end = Arc::new(AtomicBool::new(false));
        let sync = Arc::new(EnginePositionSync::new(tent.clone()));
        let (addr, sd) = (addr.to_string(), end.clone());
        std::thread::spawn(move || tempo_net::fdsync::run_position_until(&addr, sync, sd));
        end
    };
    let logs = |call: &str| {
        let mut e = engine_lock(&tent);
        e.fd_log_manual(call, "2A", "EMA", "CW").unwrap();
    };
    let acked = || engine_lock(&tent).fd_mirror_mut().acked;

    start_hosting(&c.engine, c.path.clone()).unwrap();
    let (addr, hosting) = listen(&c);
    let pump = joins(&addr);
    logs("K1ABC");
    until("the first contact is in", || acked() == 1);

    // The next club, of another event name, while the old connection has not noticed.
    engine_lock(&c.engine).fd_host_stop();
    let next = c.path.with_file_name("fd_event_other.jsonl");
    start_hosting(&c.engine, next.clone()).unwrap();
    logs("K2ABC");
    until("the old link is answered or ends", || {
        acked() == 2 || !engine_lock(&tent).fd_mirror_mut().connected
    });
    let told = acked();
    hosting.store(true, Ordering::Relaxed);
    pump.store(true, Ordering::Relaxed);

    let (addr, hosting) = listen(&c);
    let pump = joins(&addr);
    let since = Instant::now();
    let both = (vec![1, 2], vec![1, 2]);
    while has_of(&c, &next, TENT) != both && since.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(20));
    }
    let has = has_of(&c, &next, TENT);
    let now_told = acked();
    hosting.store(true, Ordering::Relaxed);
    pump.store(true, Ordering::Relaxed);
    assert_eq!((has, told), (both, 1), "told {now_told} at the end");
}

/// ⛔ A LAPTOP THAT WENT TO SLEEP HOLDS UP NEITHER THE NEXT CLUB NOR STOP TX: its connection reads
/// nothing, so the host's thread for it stands in a write that does not end, and the next club
/// starts without it.
#[test]
fn a_dead_link_of_the_club_before_holds_up_no_start_and_no_stop() {
    use std::io::Write;
    let c = before_hosting("club-link-dead", 0);
    start_hosting(&c.engine, c.path.clone()).unwrap();
    {
        let mut e = engine_lock(&c.engine);
        for n in 1..=400u64 {
            let ab = |n: u64| char::from(b'A' + (n % 26) as u8);
            let call = format!("K{}{}{}", n % 10, ab(n / 10), ab(n / 260));
            let q = row("bbbb0002", n, &call, ("2A", "EMA"), "40m", "CW", T0 + n);
            e.fd_club_merge(0, &q).unwrap();
        }
    }
    let (addr, hosting) = listen(&c);
    let mut asleep = std::net::TcpStream::connect(addr).unwrap();
    asleep
        .set_write_timeout(Some(Duration::from_millis(700)))
        .unwrap();
    let join = tempo_net::fdsync::encode_line(&tempo_net::fdsync::Msg::Join {
        v: PROTO_VERSION,
        pos: TENT.into(),
        name: "Tent".into(),
        call: "W9ABC".into(),
        max_seq: 0,
        contest: "arrlfd".into(),
        role: String::new(),
        key: key_of(TENT),
    });
    // Each JOIN is answered with the whole club, which nobody reads: at last the host takes no more.
    let stuck = (0..200_000).any(|_| asleep.write_all(join.as_bytes()).is_err());
    assert!(stuck, "premise: the host's thread stands in its write");

    let done = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stops = {
        let (engine, done) = (c.engine.clone(), done.clone());
        std::thread::spawn(move || {
            let mut worst = Duration::ZERO;
            while !done.load(std::sync::atomic::Ordering::Relaxed) {
                let asked = Instant::now();
                engine_lock(&engine).halt_tx();
                worst = worst.max(asked.elapsed());
                std::thread::sleep(Duration::from_millis(1));
            }
            worst
        })
    };
    let began = Instant::now();
    hosting.store(true, std::sync::atomic::Ordering::Relaxed);
    engine_lock(&c.engine).fd_host_stop();
    let up = start_hosting(&c.engine, c.path.clone()).unwrap();
    let took = began.elapsed();
    done.store(true, std::sync::atomic::Ordering::Relaxed);
    let worst = stops.join().unwrap();
    println!("the next club is up after {took:?}; Stop TX waited {worst:?} at worst");
    assert!(up);
    assert!(took < Duration::from_secs(2), "the start took {took:?}");
    assert!(worst < Duration::from_millis(500), "Stop TX: {worst:?}");
    drop(asleep);
}
