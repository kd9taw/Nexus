//! ⛔ Off means off, for the threads the app runs ([`workers`]) against a local stand-in: once the
//! network is turned off, paused, or cannot be asked about, no request starts, whatever the server is
//! doing to the request before.
//!
//! The stand-ins hold a request until the test says so, not for a time, so that the change falls
//! while both requests are out however slow the computer is: the moment a thread used to go on with
//! the settings it had read before. Only Nexus's own limit for a request
//! ([`tempo_app::osn::REQUEST_TIMEOUT_S`]) ends one sooner.
use super::tests::HERE;
use super::*;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Condvar;
use std::time::Instant;
use tempo_app::settings::{OsnSettings, Settings};

/// Longer than a thread takes to its next wake, with time over on a loaded computer.
const WAKES: Duration = Duration::from_secs(4);

/// What a stand-in does with a request.
#[derive(Clone, Copy, PartialEq)]
enum Answer {
    AtOnce,
    /// Held until the test says so ([`StandIn::tell`]), then answered.
    WhenTold,
    /// Held until the test says so, then hung up on, without an answer.
    HangUpWhenTold,
    /// Held until Nexus gives it up.
    Never,
}

/// A stand-in that logs every request (its route and body) as it arrives and answers it as
/// `answers` says, for its route.
struct StandIn {
    url: String,
    seen: Arc<Mutex<Vec<(String, String)>>>,
    told: Arc<(Mutex<bool>, Condvar)>,
    /// Nexus gave up a request that is never answered.
    given_up: Arc<AtomicBool>,
}

fn stand_in(answers: fn(&str) -> Answer) -> StandIn {
    let listener = TcpListener::bind((HERE, 0)).unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let told = Arc::new((Mutex::new(false), Condvar::new()));
    let given_up = Arc::new(AtomicBool::new(false));
    let (log, gate, gone) = (seen.clone(), told.clone(), given_up.clone());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let (mut stream, log, gate) = (stream.unwrap(), log.clone(), gate.clone());
            let gone = gone.clone();
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                let mut len = 0;
                loop {
                    let mut h = String::new();
                    reader.read_line(&mut h).unwrap();
                    if h.trim().is_empty() {
                        break;
                    }
                    if let Some(v) = h.to_ascii_lowercase().strip_prefix("content-length:") {
                        len = v.trim().parse().unwrap();
                    }
                }
                let mut body = vec![0; len];
                reader.read_exact(&mut body).unwrap();
                let route = line.split(' ').nth(1).unwrap_or(&line).to_string();
                let body = String::from_utf8(body).unwrap();
                log.lock().unwrap().push((route.clone(), body));
                let answer = answers(&route);
                if answer == Answer::Never {
                    let _ = stream.read(&mut [0]);
                    gone.store(true, Ordering::SeqCst);
                    return;
                }
                if answer != Answer::AtOnce {
                    let told = gate.0.lock().unwrap();
                    drop(gate.1.wait_while(told, |told| !*told).unwrap());
                }
                if answer == Answer::HangUpWhenTold {
                    return;
                }
                let reply = r#"{"accepted":1,"refused":[]}"#;
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 X\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{reply}",
                    reply.len()
                );
            });
        }
    });
    StandIn {
        url,
        seen,
        told,
        given_up,
    }
}

impl StandIn {
    /// Lets go of what is held for the test's word, and holds nothing more for it.
    fn tell(&self) {
        *self.told.0.lock().unwrap() = true;
        self.told.1.notify_all();
    }

    /// Every route asked for so far, in order of their names.
    fn routes(&self) -> Vec<String> {
        let mut r: Vec<String> = self
            .seen
            .lock()
            .unwrap()
            .iter()
            .map(|s| s.0.clone())
            .collect();
        r.sort();
        r
    }

    fn wait_for(&self, route: &str) {
        let started = Instant::now();
        while !self.routes().iter().any(|r| r == route) {
            assert!(started.elapsed() < Duration::from_secs(30), "no {route}");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// Waits until `n` requests have arrived, whichever they are.
    fn wait_for_requests(&self, n: usize) {
        let started = Instant::now();
        while self.routes().len() < n {
            let routes = self.routes();
            assert!(
                started.elapsed() < Duration::from_secs(30),
                "{n} requests: {routes:?}"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }
}

/// A station taking part, with something waiting for every route.
struct Station {
    engine: SharedEngine,
    osn: OsnShared,
    outbox: Arc<Outbox>,
    heard: Arc<HeardOutbox>,
    stop: Arc<AtomicBool>,
}

impl Drop for Station {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

fn on() -> Settings {
    Settings {
        mycall: "Q0TEST".into(),
        mygrid: "EN52wa".into(),
        band: "20m".into(),
        fd_class: "3A".into(),
        fd_section: "WI".into(),
        osn: OsnSettings {
            take_part: true,
            show_scores: true,
            consented: true,
            send_heard: true,
            ..Default::default()
        },
        ..Default::default()
    }
}

/// A station with the app's own threads running against `url`.
fn station(tag: &str, url: &str) -> Station {
    let s = station_at_rest(tag);
    s.start(url);
    s
}

/// [`station`], with a station decoded before its threads start, so that their first turn has a
/// score to ask for.
fn station_that_heard(tag: &str, url: &str) -> Station {
    let s = station_at_rest(tag);
    s.hear();
    s.start(url);
    s
}

/// The settings have been read once, before any thread runs. Else an upload thread that wakes before
/// the first reading goes past the outcomes, and sends what comes after them first.
fn station_at_rest(tag: &str) -> Station {
    let dir = std::env::temp_dir().join(format!("nexus-osn-off-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let engine: SharedEngine = Arc::new(Mutex::new(Engine::with_settings(on())));
    let osn = Osn::shared("9.9.9");
    engine_lock(&engine).set_osn(osn.clone());
    let s = Station {
        engine,
        osn,
        outbox: Arc::new(Outbox::new(&dir)),
        heard: Arc::new(HeardOutbox::new(&dir)),
        stop: Default::default(),
    };
    lock(&s.osn).configure(context(&engine_lock(&s.engine)));
    s.leave_a_call("K1ABC");
    s.heard
        .append(&[format!(
            r#"{{"v":1,"kind":"heard","call":"Q0TEST","slots":[{{"t":{},"dec":[]}}]}}"#,
            now() - 30
        )])
        .unwrap();
    s
}

impl Station {
    /// The app's own threads, against `url`.
    fn start(&self, url: &str) {
        let (osn, outbox, heard) = (&self.osn, &self.outbox, &self.heard);
        for (_, mut wake) in workers(&self.engine, osn, outbox, heard, url, now) {
            let stop = self.stop.clone();
            std::thread::spawn(move || {
                while !stop.load(Ordering::SeqCst) {
                    std::thread::sleep(EVERY);
                    wake();
                }
            });
        }
    }

    /// The upload thread has the answer to its first request, so it goes on to what is next in its
    /// turn. Without this, a thread still waiting would pass for one that starts nothing.
    fn wait_for_the_answer(&self) {
        let started = Instant::now();
        while !self.outbox.contents().is_empty() {
            assert!(
                started.elapsed() < Duration::from_secs(30),
                "no answer taken: held up past Nexus's own limit for a request, this run says nothing"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// The decodes that waited were taken, so they have left their file.
    fn wait_for_the_decodes_to_go(&self) {
        let started = Instant::now();
        while !self.heard.contents().is_empty() {
            assert!(
                started.elapsed() < Duration::from_secs(30),
                "the decodes stay"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn leave_a_call(&self, dx: &str) {
        self.outbox
            .append(&[format!(
                r#"{{"v":1,"kind":"call","call":"Q0TEST","dx":"{dx}","t":{}}}"#,
                now()
            )])
            .unwrap();
    }

    /// The radio decodes a station, so a score request has somebody to ask about.
    fn hear(&self) {
        lock(&self.osn).on_decoded(now(), "CQ K1ABC FN42", -10, "20m", "FT8");
    }

    fn turn(&self, change: impl FnOnce(&mut Settings)) {
        let mut eng = engine_lock(&self.engine);
        let mut s = eng.settings().clone();
        change(&mut s);
        eng.apply_settings(s);
    }
}

/// Both first requests held: the upload thread's until the test has made its change and says so, the
/// score request to its end.
fn until_the_change(route: &str) -> Answer {
    match route {
        "/v0/score" => Answer::Never,
        _ => Answer::WhenTold,
    }
}

/// Both requests are out when the network goes off, by every way there is, and the one the upload
/// thread waits for ends: what was next in its turn (station details, decodes) does not start, what
/// waited is still in its file, and the two requests that were out are not made again. CONTROLS:
/// left on, both start; with the decodes' own switch off, the station details start and the decodes
/// do not.
#[test]
fn nothing_starts_once_the_network_is_off() {
    const BOTH: [&str; 2] = ["/v0/outcome", "/v0/score"];
    type Turn = fn(&Station);
    let ways: [(&str, Turn, &[&str]); 8] = [
        (
            "off",
            |s| {
                s.turn(|s| (s.osn.take_part, s.osn.show_scores) = (false, false));
            },
            &BOTH,
        ),
        (
            "only-scores",
            |s| s.turn(|s| s.osn.take_part = false),
            &BOTH,
        ),
        ("contest", |s| s.turn(|s| s.fd_active = true), &BOTH),
        (
            "field-day",
            |s| {
                engine_lock(&s.engine).set_mode("fieldday-sp").unwrap();
            },
            &BOTH,
        ),
        (
            "unassisted",
            |s| s.turn(|s| s.unassisted_mode = true),
            &BOTH,
        ),
        ("no-callsign", |s| s.turn(|s| s.mycall.clear()), &BOTH),
        (
            "no-decodes",
            |s| s.turn(|s| s.osn.send_heard = false),
            &["/v0/outcome", "/v0/score", "/v0/station"],
        ),
        (
            "control",
            |_| {},
            &["/v0/heard", "/v0/outcome", "/v0/score", "/v0/station"],
        ),
    ];
    std::thread::scope(|scope| {
        for (way, turn, expected) in ways {
            scope.spawn(move || {
                let server = stand_in(until_the_change);
                let s = station_that_heard(way, &server.url);
                server.wait_for("/v0/score");
                server.wait_for("/v0/outcome");
                turn(&s);
                server.tell();
                s.wait_for_the_answer();
                // What still goes has gone; from there on, time enough for one too many.
                server.wait_for_requests(expected.len());
                if expected.contains(&"/v0/heard") {
                    s.wait_for_the_decodes_to_go();
                }
                std::thread::sleep(WAKES + WAKES);
                assert_eq!(server.routes(), expected, "{way}");
                assert_eq!(
                    s.heard.contents().lines().count(),
                    usize::from(!expected.contains(&"/v0/heard")),
                    "{way}: the decodes that waited"
                );
            });
        }
    });
}

/// The request that was out at the off gets no answer: it is not made again, and its record stays in
/// the file. What waited goes once the network is on again, as Settings says it waits, and not
/// before.
#[test]
fn what_waited_stays_until_the_network_is_on_again() {
    let server = stand_in(|route| match route {
        "/v0/outcome" => Answer::HangUpWhenTold,
        _ => Answer::AtOnce,
    });
    let s = station("unanswered", &server.url);
    server.wait_for("/v0/outcome");
    s.turn(|s| (s.osn.take_part, s.osn.show_scores) = (false, false));
    let (calls, decodes) = (s.outbox.contents(), s.heard.contents());
    server.tell();
    std::thread::sleep(WAKES + WAKES);
    assert_eq!(server.routes(), ["/v0/outcome"]);
    assert_eq!((s.outbox.contents(), s.heard.contents()), (calls, decodes));
    s.turn(|s| s.osn.take_part = true);
    // All of it, in whatever order: a thread already in its turn when the network comes on sends the
    // rest of that turn first, and the outcome at its next.
    server.wait_for_requests(4);
    assert_eq!(
        server.routes(),
        ["/v0/heard", "/v0/outcome", "/v0/outcome", "/v0/station"]
    );
}

/// The app's own start: the threads run before anything has read the settings. They read them, and
/// everything that waited goes, once each, in whatever order their first turns fall.
#[test]
fn threads_that_start_with_nothing_read_send_what_waited() {
    let server = stand_in(|_| Answer::AtOnce);
    let s = station_at_rest("start");
    *lock(&s.osn) = Osn::new("9.9.9");
    assert!(!lock(&s.osn).switches().any(), "CONTROL: nothing read");
    s.start(&server.url);
    for route in ["/v0/outcome", "/v0/station", "/v0/heard"] {
        server.wait_for(route);
    }
    s.hear();
    server.wait_for("/v0/score");
    assert_eq!(
        server.routes(),
        ["/v0/heard", "/v0/outcome", "/v0/score", "/v0/station"]
    );
}

/// ⛔ Each request reads the settings itself: the threads that ask have nobody here to read them for
/// them, the network was on when it was last read, and every route is due. Turned off, or the engine
/// busy, nothing starts. CONTROL: left on, all four go.
#[test]
fn each_request_reads_the_settings_itself() {
    for (n, what) in ["off", "busy", "control"].into_iter().enumerate() {
        let server = stand_in(|_| Answer::AtOnce);
        let s = station_at_rest(&format!("itself-{n}"));
        s.hear();
        if what == "off" {
            s.turn(|s| s.fd_active = true);
        }
        let busy = (what == "busy").then(|| engine_lock(&s.engine));
        let [_, asking @ ..] = workers(&s.engine, &s.osn, &s.outbox, &s.heard, &server.url, now);
        for (_, mut wake) in asking {
            wake();
        }
        drop(busy);
        let expected: &[&str] = match what {
            "control" => &["/v0/heard", "/v0/outcome", "/v0/score", "/v0/station"],
            _ => &[],
        };
        assert_eq!(server.routes(), expected, "{what}");
    }
}

/// The engine is busy, so what the operator last chose cannot be read: nothing starts, though each
/// kind of request is due and the last reading said on. The wait is not lost: free again, they go.
/// Turned off while it was busy, they do not.
#[test]
fn a_busy_engine_starts_nothing_and_the_next_wake_tries_again() {
    std::thread::scope(|scope| {
        for off in [false, true] {
            scope.spawn(move || {
                let server = stand_in(|_| Answer::AtOnce);
                let s = station(if off { "busy-off" } else { "busy" }, &server.url);
                // The first turn is over: both outboxes went, and the details. No decode yet.
                server.wait_for("/v0/heard");
                let before = server.routes();
                assert_eq!(before, ["/v0/heard", "/v0/outcome", "/v0/station"]);
                std::thread::sleep(Duration::from_secs(1));
                let mut eng = engine_lock(&s.engine);
                if off {
                    let mut now_off = eng.settings().clone();
                    (now_off.osn.take_part, now_off.osn.show_scores) = (false, false);
                    eng.apply_settings(now_off);
                }
                s.hear();
                std::thread::sleep(WAKES);
                assert_eq!(server.routes(), before, "asked while it could not be read");
                drop(eng);
                if off {
                    std::thread::sleep(WAKES);
                    assert_eq!(server.routes(), before, "off");
                } else {
                    server.wait_for("/v0/score");
                }
            });
        }
    });
}

/// ⛔ An off is seen while every request hangs, so nothing decoded during it is collected, and on
/// again soon after it is not sent as if there had been no off.
#[test]
fn an_off_is_seen_while_every_request_hangs() {
    let server = stand_in(|_| Answer::Never);
    let s = station_that_heard("hang", &server.url);
    server.wait_for("/v0/score");
    server.wait_for("/v0/outcome");
    assert!(lock(&s.osn).switches().heard, "CONTROL");
    s.turn(|s| s.fd_active = true);
    let started = Instant::now();
    while lock(&s.osn).switches() != Default::default() {
        assert!(started.elapsed() < Duration::from_secs(30), "no off seen");
        std::thread::sleep(Duration::from_millis(5));
    }
    std::thread::sleep(WAKES);
    // Asked only now: a request that ends has its own thread see the off, in the same moment.
    assert!(
        !server.given_up.load(Ordering::SeqCst),
        "the off was not seen while every request hung"
    );
    assert_eq!(lock(&s.osn).switches(), Default::default());
    assert_eq!(server.routes(), ["/v0/outcome", "/v0/score"]);
}

/// A contact logged while the score request that backs it is still out keeps its record: it is
/// settled once the reply is in, and not dropped for want of it.
#[test]
fn a_record_waits_for_the_reply_that_backs_it() {
    let s = station_at_rest("backed");
    s.outbox.clear().unwrap();
    let osn = &s.osn;
    let t = now();
    let mut pass = 0;
    lock(osn).on_decoded(t, "CQ K1ABC FN42", -10, "20m", "FT8");
    assert!(lock(osn).score_request(t).is_some());
    for over in [t + 1, t + 31] {
        lock(osn).on_keyed(over, "K1ABC Q0TEST EN52", "20m", "FT8");
    }
    lock(osn).on_logged(t + 40, "K1ABC", "20m", "FT8");
    records_pass(osn, &s.outbox, &s.heard, &mut pass, t + 41);
    assert!(s.outbox.contents().is_empty(), "not settled yet");
    let scores = r#"{"v":1,"asOf":1,"ttl":120,"me":null,"scores":[],"attribution":"x"}"#;
    lock(osn).score_done(
        t + 42,
        Ok(Reply {
            status: 200,
            body: scores.into(),
            retry_after: None,
        }),
    );
    records_pass(osn, &s.outbox, &s.heard, &mut pass, t + 43);
    assert_eq!(s.outbox.contents().lines().count(), 1);
}

/// Runs the test `name` again in a process of its own, for what is once and for all in a process.
/// True in the parent, once the child has passed; false in the child.
pub(crate) fn in_a_child(name: &str) -> bool {
    const CHILD: &str = "NEXUS_OSN_OFF_CHILD";
    if std::env::var(CHILD).is_ok() {
        return false;
    }
    let out = tempo_core::process::command(std::env::current_exe().expect("test binary"))
        .args(["--exact", name, "--nocapture"])
        .env(CHILD, "1")
        .output()
        .expect("re-run this test binary");
    let said = String::from_utf8_lossy(&out.stdout);
    assert!(
        out.status.success() && said.contains("1 passed"),
        "the child failed: {said}\n{}",
        String::from_utf8_lossy(&out.stderr)
    );
    true
}

/// ⛔ Nexus closing: its threads run on until the process ends, which can be a minute later, and
/// nothing more starts, though what is next in the upload thread's turn is due.
/// A request decided just before may still leave just after, and that is not this test's matter: here
/// none can be, as both threads that ask sit in a held request until after `closing()`. So one
/// request more is always one decided too late.
#[test]
fn nothing_starts_once_nexus_is_closing() {
    if in_a_child("osn::off_means_off::nothing_starts_once_nexus_is_closing") {
        return;
    }
    let server = stand_in(until_the_change);
    let s = station_that_heard("closing", &server.url);
    server.wait_for("/v0/score");
    server.wait_for("/v0/outcome");
    closing();
    server.tell();
    s.wait_for_the_answer();
    std::thread::sleep(WAKES + WAKES);
    assert_eq!(server.routes(), ["/v0/outcome", "/v0/score"]);
}

/// Where closing begins: the quit that holds the window to save the log, before it waits on
/// anything, and the cleanup every quit runs, first of all. The Windows update's save is not one:
/// Nexus goes on when its install fails.
#[test]
fn every_quit_tells_the_network_first() {
    let body = |src: &'static str, head: &str| {
        let from = &src[src.find(head).unwrap_or_else(|| panic!("`{head}`"))..];
        &from[..from.find("\n}\n").unwrap()]
    };
    let (lib, quit) = (include_str!("../lib.rs"), include_str!("../quit.rs"));
    for (body, tells, before) in [
        (
            body(lib, "\nfn quit_cleanup("),
            "    osn::closing();\n",
            "stop_the_radio();",
        ),
        (
            body(quit, "\nfn begin("),
            "    crate::osn::closing();\n",
            "std::thread::Builder::new()",
        ),
    ] {
        assert!(body.find(tells).expect(tells) < body.find(before).expect(before));
    }
    assert!(!body(quit, "\npub(crate) fn save_before_the_installer(").contains("osn::closing()"));
}
