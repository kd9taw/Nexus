//! The shared station log over 127.0.0.1: real engines on real stores, Home's real session and
//! backend, each Client's real lane, every message over TCP. Loopback only, ephemeral ports.
//!
//! The road under the lane is a stand-in for Remote's LAN road: frames are a length and the bytes,
//! and a computer's name is the listener it reached (one per Client), where the LAN names it from
//! the key its TLS pinned. Everything above the road is what ships.
//!
//! The promises: one Home and two Clients logging at once, through a Home outage and a Home that
//! dies between a commit and its answer, end with every contact at Home once and every copy equal
//! to Home's log; and the same while the Clients run a Winter Field Day club event over the club
//! sync, whose contacts reach Home once, at their merge.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tempo_app::engine::{engine_lock, Engine};
use tempo_app::sharelog::client::{self, LaneLock, Road, Status};
use tempo_app::sharelog::session::{self, Frames};
use tempo_app::sharelog::{start_client, start_home, EngineLogHome};
use tempo_core::logbook::sqlite::Resolved;
use tempo_core::logbook::{parse_adif, QsoRecord};

type Shared = Arc<Mutex<Engine>>;

// ---- The road: length-framed messages over TCP ----

/// One end of a TCP connection as whole messages. A reader thread puts each message it reads on a
/// channel, so a receive can wait with a deadline.
struct Tcp {
    out: TcpStream,
    rx: Receiver<Vec<u8>>,
    /// Home's side only: drop the connection instead of sending the next answer, once.
    kill_before_answer: Option<Arc<AtomicBool>>,
}

impl Tcp {
    fn new(stream: TcpStream, kill_before_answer: Option<Arc<AtomicBool>>) -> Tcp {
        let mut inn = stream.try_clone().unwrap();
        let (tx, rx) = channel();
        std::thread::spawn(move || loop {
            let mut len = [0u8; 4];
            if inn.read_exact(&mut len).is_err() {
                return;
            }
            let mut buf = vec![0u8; u32::from_be_bytes(len) as usize];
            if inn.read_exact(&mut buf).is_err() || tx.send(buf).is_err() {
                return;
            }
        });
        Tcp {
            out: stream,
            rx,
            kill_before_answer,
        }
    }
}

/// A session that ends closes its connection both ways: the reader thread holds a clone of the
/// socket, which alone would keep a dead session's connection open, and a peer waiting on it would
/// wait forever.
impl Drop for Tcp {
    fn drop(&mut self) {
        let _ = self.out.shutdown(std::net::Shutdown::Both);
    }
}

impl Frames for Tcp {
    fn send(&mut self, message: &[u8]) -> std::io::Result<()> {
        if let Some(kill) = &self.kill_before_answer {
            let answer =
                std::str::from_utf8(message).is_ok_and(|t| t.contains(r#""type":"answer""#));
            if answer && kill.swap(false, Ordering::SeqCst) {
                let _ = self.out.shutdown(std::net::Shutdown::Both);
                return Err(std::io::ErrorKind::ConnectionReset.into());
            }
        }
        self.out.write_all(&(message.len() as u32).to_be_bytes())?;
        self.out.write_all(message)
    }
    fn recv(&mut self, wait: Duration) -> std::io::Result<Option<Vec<u8>>> {
        match self.rx.recv_timeout(wait) {
            Ok(m) => Ok(Some(m)),
            Err(RecvTimeoutError::Timeout) => Ok(None),
            Err(RecvTimeoutError::Disconnected) => Err(std::io::ErrorKind::BrokenPipe.into()),
        }
    }
}

/// Home's door for one computer: a listener whose every connection is a log session for it.
/// `down` refuses connections (Home off the network); `cut` ends every open session.
struct Door {
    addr: String,
    down: Arc<AtomicBool>,
    cut: Arc<AtomicBool>,
    kill_before_answer: Arc<AtomicBool>,
}

fn open_door(home: &Arc<EngineLogHome>, computer: &'static str) -> Door {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    let door = Door {
        addr,
        down: Arc::new(AtomicBool::new(false)),
        cut: Arc::new(AtomicBool::new(false)),
        kill_before_answer: Arc::new(AtomicBool::new(false)),
    };
    let (home, down, cut, kill) = (
        Arc::clone(home),
        Arc::clone(&door.down),
        Arc::clone(&door.cut),
        Arc::clone(&door.kill_before_answer),
    );
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { continue };
            if down.load(Ordering::SeqCst) {
                continue; // dropped: the Client sees a closed connection
            }
            let (home, cut, kill) = (Arc::clone(&home), Arc::clone(&cut), Arc::clone(&kill));
            std::thread::spawn(move || {
                let mut frames = Tcp::new(stream, Some(kill));
                session::serve(&mut frames, &*home, computer, &cut)
            });
        }
    });
    door
}

impl Door {
    /// Home off the network for `outage`: every session ends, and none opens until it is back.
    fn outage(&self, outage: Duration) {
        self.down.store(true, Ordering::SeqCst);
        self.cut.store(true, Ordering::SeqCst);
        std::thread::sleep(outage);
        self.cut.store(false, Ordering::SeqCst);
        self.down.store(false, Ordering::SeqCst);
    }
}

struct TcpRoad(String);

impl Road for TcpRoad {
    fn connect(&mut self) -> std::io::Result<Box<dyn Frames + Send>> {
        let stream = TcpStream::connect(&self.0)?;
        Ok(Box::new(Tcp::new(stream, None)))
    }
}

// ---- Stations ----

struct Station {
    dir: std::path::PathBuf,
    engine: Shared,
}

impl Drop for Station {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn station_with(tag: &str, engine: Engine) -> Station {
    let dir = std::env::temp_dir().join(format!(
        "nexus-sharedlog-loop-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let log_path = dir.join("log.adi");
    std::fs::write(&log_path, "").unwrap();
    let mut engine = engine;
    let opened = tempo_app::logstore::open(&log_path, Arc::new(|_| Resolved::default()), None)
        .expect("the store opens");
    engine.attach_log_store(opened);
    Station {
        dir,
        engine: Arc::new(Mutex::new(engine)),
    }
}

fn station(tag: &str) -> Station {
    station_with(tag, Engine::new("K2DEF", "FN31", 0))
}

/// A lane running for a Client, stopped and joined when dropped.
struct Lane {
    stop: Arc<AtomicBool>,
    status: Arc<Mutex<Status>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Drop for Lane {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

fn lane(c: &Station, door: &Door) -> Lane {
    let lock = LaneLock::take(&c.dir).unwrap().expect("one lane");
    let stop = Arc::new(AtomicBool::new(false));
    let status = Arc::new(Mutex::new(Status::default()));
    let (engine, road, s2, st2) = (
        Arc::clone(&c.engine),
        Box::new(TcpRoad(door.addr.clone())),
        Arc::clone(&stop),
        Arc::clone(&status),
    );
    let thread = std::thread::spawn(move || {
        client::run(engine, road, lock, s2, st2, Duration::from_millis(100))
    });
    Lane {
        stop,
        status,
        thread: Some(thread),
    }
}

fn contact(call: &str, n: u64) -> QsoRecord {
    parse_adif(&format!(
        "<CALL:{}>{call}<QSO_DATE:8>20270130<TIME_ON:6>{:06}<BAND:3>40m<MODE:2>CW\
         <FREQ:8>7.030000<EOR>",
        call.len(),
        (n * 7) % 235_959
    ))
    .remove(0)
}

fn log(engine: &Shared, call: &str, n: u64) {
    engine_lock(engine).log_qso(contact(call, n));
}

fn rows(engine: &Shared) -> Vec<QsoRecord> {
    let handles = engine_lock(engine).log_rows();
    let mut out = Vec::new();
    handles
        .each_record(Duration::from_secs(60), &mut |r| {
            out.push(r.clone());
            std::ops::ControlFlow::Continue(())
        })
        .expect("the store reads");
    out
}

/// The log as (id, call, comment), sorted: what two copies must agree on.
fn picture(engine: &Shared) -> Vec<(String, String, Option<String>)> {
    let mut v: Vec<_> = rows(engine)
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

fn wait_until(what: &str, secs: u64, mut cond: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(secs);
    while Instant::now() < deadline {
        if cond() {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("timed out waiting for: {what}");
}

fn waiting(l: &Lane) -> u64 {
    l.status.lock().unwrap().waiting
}

fn calls(engine: &Shared) -> Vec<String> {
    let mut v: Vec<String> = rows(engine).into_iter().map(|r| r.call).collect();
    v.sort();
    v
}

fn home() -> (Station, Arc<EngineLogHome>) {
    let h = station("home");
    start_home(&h.engine).unwrap();
    let backend = Arc::new(EngineLogHome(Arc::clone(&h.engine)));
    (h, backend)
}

fn settled(h: &Station, clients: &[(&Station, &Lane)], expect: usize) {
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        let home = picture(&h.engine);
        if home.len() == expect
            && clients
                .iter()
                .all(|(c, l)| waiting(l) == 0 && picture(&c.engine) == home)
        {
            return;
        }
        if Instant::now() > deadline {
            let copies: Vec<_> = clients
                .iter()
                .map(|(c, l)| (l.status.lock().unwrap().clone(), picture(&c.engine)))
                .collect();
            panic!("not settled at {expect}: Home {home:?}\ncopies {copies:#?}");
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// ★ One Home and two Clients logging at once; Home goes off the network mid-run, and later dies
/// between committing a change and answering it. Every contact any of them logged is at Home
/// exactly once, under the id it was made with, and both copies equal Home's log.
#[test]
fn one_home_two_clients_through_an_outage_lose_and_double_nothing() {
    let (h, backend) = home();
    let a = station("client-a");
    let b = station("client-b");
    start_client(&a.engine, "shack-pc").unwrap();
    start_client(&b.engine, "shack-pc").unwrap();
    let (da, db) = (
        open_door(&backend, "op-pc-2"),
        open_door(&backend, "op-pc-3"),
    );
    let (la, lb) = (lane(&a, &da), lane(&b, &db));

    let logger = |s: &Shared, prefix: &'static str, base: u64| {
        let s = Arc::clone(s);
        std::thread::spawn(move || {
            for i in 0..30u64 {
                log(&s, &format!("{prefix}{i}"), base + i);
                std::thread::sleep(Duration::from_millis(15));
            }
        })
    };
    let ta = logger(&a.engine, "KA", 1_000);
    let tb = logger(&b.engine, "KB", 2_000);
    let th = logger(&h.engine, "WH", 3_000);
    std::thread::sleep(Duration::from_millis(150));
    // Home off the network while everyone keeps logging.
    let (oa, ob) = (
        std::thread::spawn({
            let (down, cut) = (Arc::clone(&da.down), Arc::clone(&da.cut));
            move || {
                down.store(true, Ordering::SeqCst);
                cut.store(true, Ordering::SeqCst);
                std::thread::sleep(Duration::from_millis(400));
                cut.store(false, Ordering::SeqCst);
                down.store(false, Ordering::SeqCst);
            }
        }),
        std::thread::spawn({
            let (down, cut) = (Arc::clone(&db.down), Arc::clone(&db.cut));
            move || {
                down.store(true, Ordering::SeqCst);
                cut.store(true, Ordering::SeqCst);
                std::thread::sleep(Duration::from_millis(400));
                cut.store(false, Ordering::SeqCst);
                down.store(false, Ordering::SeqCst);
            }
        }),
    );
    // And dies between a commit and its answer, on both doors.
    da.kill_before_answer.store(true, Ordering::SeqCst);
    db.kill_before_answer.store(true, Ordering::SeqCst);
    for t in [ta, tb, th, oa, ob] {
        t.join().unwrap();
    }
    settled(&h, &[(&a, &la), (&b, &lb)], 90);
    let all = calls(&h.engine);
    let mut unique = all.clone();
    unique.dedup();
    assert_eq!(all, unique, "nothing doubled");
    assert_eq!(all.len(), 90, "nothing lost");
    assert!(
        !da.kill_before_answer.load(Ordering::SeqCst),
        "the kill happened"
    );

    // A Client's edit and delete reach Home and the other copy.
    let ka0 = rows(&a.engine)
        .into_iter()
        .find(|r| r.call == "KA0")
        .unwrap();
    let kb0 = rows(&a.engine)
        .into_iter()
        .find(|r| r.call == "KB0")
        .unwrap();
    let mut edit = tempo_core::logbook::QsoEdit::project(&ka0);
    edit.comment = Some("599 both ways".into());
    let (made, d) = tempo_app::logwrite::edit_row(
        &a.engine,
        ka0.id.unwrap(),
        &tempo_core::logbook::QsoEdit::project(&ka0).key(),
        &edit,
    );
    made.unwrap().unwrap();
    d.wait(Duration::from_secs(10)).unwrap();
    let (made, d) = tempo_app::logwrite::change_ops(
        &a.engine,
        kb0.id.unwrap(),
        None,
        &[tempo_core::logbook::LogOp::Delete(kb0.id.unwrap())],
        "test",
    );
    made.unwrap().unwrap();
    d.wait(Duration::from_secs(10)).unwrap();
    settled(&h, &[(&a, &la), (&b, &lb)], 89);
    assert!(rows(&b.engine)
        .iter()
        .any(|r| r.call == "KA0" && r.comment.as_deref() == Some("599 both ways")));
}

// ---- A Winter Field Day club event on the Clients ----

fn fd_engine(posid: &str, name: &str, join_addr: &str) -> Engine {
    let mut e = Engine::new("W9ABC", "EN61", 0);
    let mut s = e.settings().clone();
    s.fd_active = true;
    s.fd_class = "3A".into();
    s.fd_section = "WI".into();
    s.fd_position_id = posid.into();
    s.fd_position_name = name.into();
    s.fd_join_addr = join_addr.into();
    e.apply_settings(s);
    e
}

fn enter_fd(engine: &Shared, posid: &str) {
    let mut e = engine_lock(engine);
    e.set_mode("fieldday-sp").expect("enter FD");
    e.set_fd_position_key(tempo_net::fdsync::PositionKey::new(format!("{posid:0>64}")));
}

/// The operator's end-of-event merge, as the command makes it: the log read with the lock released.
fn merge(engine: &Shared) {
    let (made, d) = tempo_app::logwrite::fd_merge_to_general(engine);
    made.expect("in the event");
    d.wait(Duration::from_secs(10)).unwrap();
}

fn log_fd(engine: &Shared, call: &str, section: &str, mode: &str) {
    assert!(engine_lock(engine)
        .fd_log_manual(call, "2A", section, mode)
        .expect("FD mode active"));
}

/// ★ Two Clients of one Home run a Winter Field Day club event between them over the club sync
/// (one hosts, both log), with Home off the network for part of it. Their event contacts stay in
/// the event until each merges its contest log into the general one; then each reaches Home once,
/// merging again sends nothing, and every copy equals Home's log.
#[test]
fn a_club_event_on_two_clients_reaches_home_once_at_its_merge() {
    use tempo_net::fdsync::{self, ClubBackend, PositionSync};
    let (h, backend) = home();
    let club = TcpListener::bind("127.0.0.1:0").unwrap();
    let club_addr = club.local_addr().unwrap().to_string();
    let a = station_with("fd-a", fd_engine("aaaa0001", "HQ", &club_addr));
    let b = station_with("fd-b", fd_engine("bbbb0002", "CW tent", &club_addr));
    start_client(&a.engine, "shack-pc").unwrap();
    start_client(&b.engine, "shack-pc").unwrap();
    enter_fd(&a.engine, "aaaa0001");
    enter_fd(&b.engine, "bbbb0002");
    engine_lock(&a.engine)
        .fd_host_start(a.dir.join("fd_event.jsonl"))
        .unwrap();
    let club_stop = Arc::new(AtomicBool::new(false));
    let host_backend: Arc<dyn ClubBackend> = Arc::new(tempo_app::fdbridge::EngineClubBackend(
        Arc::clone(&a.engine),
    ));
    {
        let sd = Arc::clone(&club_stop);
        std::thread::spawn(move || fdsync::serve_until(club, host_backend, sd));
    }
    for e in [&a.engine, &b.engine] {
        let pos: Arc<dyn PositionSync> =
            Arc::new(tempo_app::fdbridge::EnginePositionSync::new(Arc::clone(e)));
        let (addr, sd) = (club_addr.clone(), Arc::clone(&club_stop));
        std::thread::spawn(move || fdsync::run_position_until(&addr, pos, sd));
    }
    let (da, db) = (
        open_door(&backend, "op-pc-2"),
        open_door(&backend, "op-pc-3"),
    );
    let (la, lb) = (lane(&a, &da), lane(&b, &db));
    // An everyday contact before the event goes straight through.
    log(&h.engine, "W1AW", 1);
    settled(&h, &[(&a, &la), (&b, &lb)], 1);

    log_fd(&a.engine, "K1ABC", "EMA", "CW");
    log_fd(&b.engine, "N0XYZ", "MN", "PH");
    da.outage(Duration::from_millis(300));
    log_fd(&a.engine, "K5DEF", "STX", "DIG");
    log_fd(&b.engine, "K9GHI", "IL", "CW");
    log_fd(&b.engine, "K1ABC", "EMA", "CW"); // the club's cross-position dupe: two real contacts
    wait_until("the club board holds all five", 20, || {
        engine_lock(&a.engine)
            .fd_board_snapshot()
            .is_some_and(|b| b.rows.len() == 5)
    });
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(
        calls(&h.engine),
        ["W1AW"],
        "event contacts stay in the event"
    );

    // Each merges its contest log, B while Home is off the network.
    merge(&a.engine);
    db.down.store(true, Ordering::SeqCst);
    db.cut.store(true, Ordering::SeqCst);
    merge(&b.engine);
    std::thread::sleep(Duration::from_millis(300));
    db.cut.store(false, Ordering::SeqCst);
    db.down.store(false, Ordering::SeqCst);
    settled(&h, &[(&a, &la), (&b, &lb)], 6);
    assert_eq!(
        calls(&h.engine),
        ["K1ABC", "K1ABC", "K5DEF", "K9GHI", "N0XYZ", "W1AW"],
        "each position's contacts once"
    );
    // Merging again sends nothing.
    merge(&a.engine);
    merge(&b.engine);
    std::thread::sleep(Duration::from_millis(500));
    settled(&h, &[(&a, &la), (&b, &lb)], 6);
    club_stop.store(true, Ordering::SeqCst);
}
