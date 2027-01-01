//! A club laptop set to another class or section than its host is told, on its own screen and on
//! the host's, through the whole stack over 127.0.0.1: real engines, the real `fdbridge` impls,
//! `fdsync::serve_until` and the real position pumps, in both Field Days. Loopback only,
//! ephemeral ports. Read off the snapshots the screens read.

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tempo_app::engine::{engine_lock, Engine};
use tempo_app::fdbridge::{EngineClubBackend, EnginePositionSync};
use tempo_net::fdsync::{self, ClubBackend, PositionSync};

type Shared = Arc<Mutex<Engine>>;

/// 64 hex digits for `tag`, from a per-run seed: never a real key.
fn throwaway_hex(tag: &str) -> String {
    use std::hash::BuildHasher;
    static SEED: std::sync::OnceLock<std::hash::RandomState> = std::sync::OnceLock::new();
    let seed = SEED.get_or_init(std::hash::RandomState::new);
    (0..4u8)
        .map(|i| format!("{:016x}", seed.hash_one((tag, i))))
        .collect()
}

/// A club station at `event` sending `exchange` ("3O WI"), in Contest mode or not.
fn station(event: &str, posid: &str, name: &str, exchange: &str, contest_mode: bool) -> Shared {
    let (class, section) = exchange.split_once(' ').unwrap();
    let mut e = Engine::new("W9ABC", "EN61", 0);
    let mut s = e.settings().clone();
    s.fd_active = contest_mode;
    s.fd_event = event.into();
    s.fd_class = class.into();
    s.fd_section = section.into();
    s.contest_qth_state = "IL".into();
    s.contest_qth_county = "KANE".into();
    s.fd_position_id = posid.into();
    s.fd_position_name = name.into();
    e.apply_settings(s);
    if contest_mode {
        e.set_mode("fieldday-sp").expect("the contest starts");
    }
    e.set_fd_position_key(fdsync::PositionKey::new(throwaway_hex(posid)));
    Arc::new(Mutex::new(e))
}

fn set(e: &Shared, f: impl FnOnce(&mut tempo_app::settings::Settings)) {
    let mut e = engine_lock(e);
    let mut s = e.settings().clone();
    f(&mut s);
    e.apply_settings(s);
}

fn pump(e: &Shared, addr: &str) -> Arc<AtomicBool> {
    set(e, |s| s.fd_join_addr = addr.into());
    let sd = Arc::new(AtomicBool::new(false));
    let backend: Arc<dyn PositionSync> = Arc::new(EnginePositionSync::new(e.clone()));
    let (a, stop) = (addr.to_string(), sd.clone());
    std::thread::spawn(move || fdsync::run_position_until(&a, backend, stop));
    sd
}

/// `host` hosting its club, joined by its own pump: the address and what stops it.
fn hosting(host: &Shared, tag: &str) -> (String, Vec<Arc<AtomicBool>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let addr = format!("127.0.0.1:{port}");
    set(host, |s| {
        s.fd_host_enable = true;
        s.fd_host_port = port;
    });
    let dir = std::env::temp_dir().join(format!("nexus-other-class-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    tempo_app::fdbridge::start_hosting(host, dir.join("club.jsonl")).expect("the club starts");
    let sd = Arc::new(AtomicBool::new(false));
    let backend: Arc<dyn ClubBackend> = Arc::new(EngineClubBackend(host.clone()));
    let stop = sd.clone();
    std::thread::spawn(move || fdsync::serve_until(listener, backend, stop));
    let own = pump(host, &addr);
    (addr, vec![sd, own])
}

/// Every line that crossed a [`relay`], with who sent it ("laptop" or "host").
type Tapped = Arc<Mutex<Vec<(&'static str, Value)>>>;

/// A relay to `to` that keeps every line, and with `old` takes off the class and section a Nexus
/// before them neither sends nor reads: what crosses is then the older wire format both ways.
fn relay(to: &str, old: bool) -> (String, Tapped) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = l.local_addr().unwrap().to_string();
    let (to, tap) = (to.to_string(), Tapped::default());
    let kept = tap.clone();
    std::thread::spawn(move || {
        for laptop in l.incoming().flatten() {
            let Ok(host) = TcpStream::connect(&to) else {
                continue;
            };
            for (who, from, mut into) in [
                (
                    "laptop",
                    laptop.try_clone().unwrap(),
                    host.try_clone().unwrap(),
                ),
                ("host", host, laptop),
            ] {
                let tap = tap.clone();
                std::thread::spawn(move || {
                    for line in BufReader::new(from).lines().map_while(Result::ok) {
                        let mut v: Value = serde_json::from_str(&line).unwrap();
                        let t = v["t"].as_str().unwrap_or_default().to_string();
                        // A contact's `ex` is the exchange it received, in every version.
                        if old && t != "qso" {
                            v.as_object_mut().unwrap().remove("ex");
                        }
                        let out = if old { v.to_string() } else { line };
                        tap.lock().unwrap().push((who, v));
                        if into.write_all(format!("{out}\n").as_bytes()).is_err() {
                            break;
                        }
                    }
                    let _ = into.shutdown(std::net::Shutdown::Both);
                });
            }
        }
    });
    (addr, kept)
}

fn until(what: &str, mut done: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(30);
    while !done() {
        assert!(Instant::now() < end, "not within 30 s: {what}");
        std::thread::sleep(Duration::from_millis(30));
    }
}

fn link(e: &Shared) -> Value {
    serde_json::to_value(engine_lock(e).fd_club_link()).unwrap()
}

/// What the laptop's own club line says of another class or section; null for nothing.
fn told(e: &Shared) -> Value {
    link(e)["otherExchange"].clone()
}

/// The positions the host's screen names as sending something else: name, theirs, the club's.
fn named(host: &Shared) -> Vec<(String, String, String)> {
    let club = engine_lock(host)
        .snapshot()
        .field_day
        .unwrap()
        .club
        .unwrap();
    club.other_location
        .into_iter()
        .map(|o| (o.pos_name, o.sent, o.club))
        .collect()
}

fn named_as(name: &str, sent: &str, club: &str) -> Vec<(String, String, String)> {
    vec![(name.into(), sent.into(), club.into())]
}

fn log(e: &Shared, call: &str, class: &str, section: &str) {
    let ex = [
        ("CLASS".to_string(), class.to_string()),
        ("SECTION".to_string(), section.to_string()),
    ];
    assert!(engine_lock(e)
        .contest_log_manual(call, &ex, "CW", None)
        .unwrap());
}

fn in_club(host: &Shared) -> u64 {
    engine_lock(host).fd_club_log().unwrap().qsos_raw()
}

/// The club file's line for `call`.
fn filed(host: &Shared, call: &str) -> String {
    let file = engine_lock(host).fd_club_export(true).unwrap();
    file.lines()
        .find(|l| l.contains(call))
        .expect("in the club's file")
        .to_string()
}

fn take(e: &Shared, exchange: &str) -> Result<(), String> {
    let (class, section) = exchange.split_once(' ').unwrap();
    engine_lock(e)
        .contest_i_moved(vec![
            ("CLASS".into(), class.into()),
            ("SECTION".into(), section.into()),
        ])
        .map(|_| ())
}

fn stop(all: Vec<Arc<AtomicBool>>) {
    for s in all {
        s.store(true, Ordering::Relaxed);
    }
}

/// ⭐ **Both Field Days: both screens name it, one press ends it, and the contact already logged
/// stays as it was sent.** The laptop is named on the host before it logs anything.
#[test]
fn a_laptop_on_another_class_or_section_is_told_and_one_press_takes_the_clubs() {
    for (event, club, mine, theirs) in [
        ("wfd", "3O WI", "1H WI", ("2O", "IL")),
        ("arrlfd", "3A WI", "3A IL", ("2A", "EMA")),
    ] {
        let host = station(event, "aaaa0001", "HQ", club, true);
        let (addr, mut all) = hosting(&host, event);
        let cw = station(event, "bbbb0002", "CW tent", mine, true);
        let ok = station(event, "cccc0003", "SSB tent", club, true);
        all.extend([pump(&cw, &addr), pump(&ok, &addr)]);

        until("the laptop says both", || told(&cw) != Value::Null);
        assert_eq!(
            told(&cw),
            json!({"club": club, "mine": mine, "logged": 0}),
            "{event}"
        );
        until("the host names it", || !named(&host).is_empty());
        assert_eq!(named(&host), named_as("CW tent", mine, club), "{event}");

        // Logging goes on, and the contact reaches the club as it was sent.
        log(&cw, "K1ABC", theirs.0, theirs.1);
        until("the contact is in", || in_club(&host) == 1);
        assert!(filed(&host, "K1ABC").contains(mine), "{event}");
        assert_eq!(told(&cw)["logged"], 1, "{event}: one already went in");

        let radio = |e: &Shared| {
            let s = engine_lock(e).snapshot();
            (
                s.mode,
                s.radio.dial_mhz,
                s.radio.band,
                s.radio.transmitting,
                s.radio.tx_enabled,
            )
        };
        let before = radio(&cw);
        take(&cw, club).expect("the club's class and section");
        assert_eq!(radio(&cw), before, "{event}: nothing keyed, nothing tuned");
        assert_eq!(
            told(&cw),
            Value::Null,
            "{event}: gone at once on the laptop"
        );
        until("the host stops naming it", || named(&host).is_empty());

        log(&cw, "K2DEF", theirs.0, theirs.1);
        until("the next contact is in", || in_club(&host) == 2);
        assert!(
            filed(&host, "K1ABC").contains(mine),
            "{event}: not rewritten"
        );
        assert!(filed(&host, "K2DEF").contains(club), "{event}");
        // CONTROL: the laptop that agrees, and the host, were never told anything.
        assert_eq!(
            (told(&ok), told(&host)),
            (Value::Null, Value::Null),
            "{event}"
        );
        stop(all);
    }
}

/// The host's own class corrected during the event reaches the laptops, which then differ until
/// they or it change; and a laptop set up in Settings before Contest mode is on is told and can
/// take the club's from there, with the mode staying off.
#[test]
fn it_follows_the_host_and_works_before_contest_mode_is_on() {
    let host = station("wfd", "aaaa0001", "HQ", "3O WI", true);
    let (addr, mut all) = hosting(&host, "follow");
    let cw = station("wfd", "bbbb0002", "CW tent", "3O WI", false);
    all.push(pump(&cw, &addr));
    until("in the event", || link(&cw)["state"] == "joined");
    std::thread::sleep(Duration::from_millis(600));
    assert_eq!(told(&cw), Value::Null, "CONTROL: they agree");

    take(&host, "4O WI").unwrap();
    until("the laptop hears the host's new class", || {
        told(&cw) != Value::Null
    });
    assert_eq!(
        told(&cw),
        json!({"club": "4O WI", "mine": "3O WI", "logged": 0})
    );
    until("the host names it", || !named(&host).is_empty());

    take(&cw, "4O WI").expect("taken with Contest mode off");
    {
        let e = engine_lock(&cw);
        assert_eq!(
            (
                e.settings().fd_class.as_str(),
                e.settings().fd_section.as_str()
            ),
            ("4O", "WI")
        );
        assert!(
            !e.settings().fd_active && e.snapshot().field_day.is_none(),
            "the mode stays off"
        );
    }
    assert_eq!(told(&cw), Value::Null);
    until("the host stops naming it", || named(&host).is_empty());

    // A class typed in Settings while the contest runs is the one CW and RTTY send, so it is
    // told as well although the log still holds the club's.
    set(&cw, |s| s.fd_active = true);
    engine_lock(&cw).set_mode("fieldday-sp").unwrap();
    assert_eq!(told(&cw), Value::Null);
    set(&cw, |s| s.fd_class = "1H".into());
    let sent = engine_lock(&cw).contest_sent_exchange();
    assert_eq!(
        sent.as_deref(),
        Some("4O WI"),
        "premise: the log is as it was"
    );
    assert_eq!(told(&cw)["mine"], "1H WI");
    stop(all);
}

/// ⭐ **With an older Nexus at either end nothing is said and nothing is lost**: across the older
/// wire format, no warning on either screen, no error, and the contact arrives. CONTROL: the same
/// two stations on this version's lines are told.
#[test]
fn an_older_nexus_in_the_club_works_as_before() {
    for old in [true, false] {
        let host = station("wfd", "aaaa0001", "HQ", "3O WI", true);
        let (addr, mut all) = hosting(&host, if old { "old" } else { "new" });
        let (through, tap) = relay(&addr, old);
        let cw = station("wfd", "bbbb0002", "CW tent", "1H WI", true);
        all.push(pump(&cw, &through));
        log(&cw, "K1ABC", "2O", "IL");
        until("the contact is in", || in_club(&host) == 1);
        // Two of the host's heartbeats and a report of the laptop's after the contact.
        let beats = || {
            let t = tap.lock().unwrap();
            let n =
                |who: &str, t_: &str| t.iter().filter(|(w, v)| *w == who && v["t"] == t_).count();
            (n("host", "club"), n("laptop", "pos"))
        };
        until("heartbeats", || beats().0 >= 2 && beats().1 >= 2);
        let l = link(&cw);
        assert_eq!(
            (&l["state"], &l["told"]),
            (&json!("joined"), &Value::Null),
            "{l}"
        );
        assert_eq!(engine_lock(&cw).fd_sync_state().code(), "synced");
        if old {
            assert_eq!(
                l["otherExchange"],
                Value::Null,
                "nothing said on the laptop"
            );
            assert_eq!(named(&host), vec![], "nor on the host: the sections agree");
        } else {
            assert_eq!(l["otherExchange"]["logged"], 1);
            assert_eq!(named(&host), named_as("CW tent", "1H WI", "3O WI"));
        }
        stop(all);
    }
}

/// Every other contest's club is as it was: no class or section on any line, nothing said.
#[test]
fn another_contests_club_sends_and_says_nothing_of_it() {
    let host = station("ilqp", "aaaa0001", "HQ", "3A WI", true);
    let (addr, mut all) = hosting(&host, "party");
    let (through, tap) = relay(&addr, false);
    let cw = station("ilqp", "bbbb0002", "CW tent", "1D IL", true);
    all.push(pump(&cw, &through));
    let sent = |who: &str, t: &str| {
        tap.lock()
            .unwrap()
            .iter()
            .filter(|(w, v)| *w == who && v["t"] == t)
            .count()
    };
    until("lines both ways", || {
        sent("host", "club") >= 1 && sent("laptop", "pos") >= 1
    });
    for (who, v) in tap.lock().unwrap().iter() {
        assert!(v["t"] == "qso" || v.get("ex").is_none(), "{who}: {v}");
    }
    assert_eq!(told(&cw), Value::Null);
    assert_eq!(named(&host), vec![]);
    stop(all);
}
