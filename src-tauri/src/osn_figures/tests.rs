//! The band figures' worker against a local stand-in server ([`HERE`]), with the real HTTP
//! client, and the commands through Tauri's own IPC. The rules themselves are tested in
//! `tempo_app::osn_figures`.

use super::*;
use serde_json::{json, Value};
use std::cell::Cell;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::sync::Arc;
use std::time::Instant;
use tempo_app::osn_figures::{Gate, Phase, WANTED_S};
use tempo_app::settings::{OsnSettings, Settings};

/// Where the stand-ins listen, for the reason `osn`'s have an address of their own
/// (`crate::osn::tests::HERE`): every connection that arrives is Nexus's, and counts.
const HERE: std::net::Ipv4Addr = std::net::Ipv4Addr::new(127, 77, 0, 3);

/// The `asOf` of the hand-written replies.
const T: u64 = 1_797_300_000;

// ---- the stand-in ----

/// One request as the stand-in saw it: its request line, and its headers (lower-case names).
#[derive(Debug, Clone)]
pub(crate) struct Seen {
    pub(crate) line: String,
    pub(crate) headers: Vec<(String, String)>,
}

/// A whole HTTP reply.
pub(crate) fn http(status: u16, headers: &str, body: &[u8]) -> Vec<u8> {
    let mut reply = format!(
        "HTTP/1.1 {status} X\r\n{headers}content-length: {}\r\nconnection: close\r\n\r\n",
        body.len()
    )
    .into_bytes();
    reply.extend_from_slice(body);
    reply
}

/// A stand-in that answers each request with the next of `replies`, and refuses the connection
/// after the last.
pub(crate) fn server(replies: Vec<Vec<u8>>) -> (String, Arc<Mutex<Vec<Seen>>>) {
    let listener = TcpListener::bind((HERE, 0)).unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    std::thread::spawn(move || {
        for reply in replies {
            let (mut stream, _) = listener.accept().unwrap();
            let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
            let line = lines.next().unwrap().unwrap();
            let headers = lines
                .map(|l| l.unwrap())
                .take_while(|l| !l.is_empty())
                .map(|l| {
                    let (k, v) = l.split_once(':').unwrap();
                    (k.trim().to_ascii_lowercase(), v.trim().to_string())
                })
                .collect();
            log.lock().unwrap().push(Seen { line, headers });
            // A reader that stopped at its cap has hung up.
            let _ = stream.write_all(&reply);
        }
    });
    (url, seen)
}

/// One GET, for what the HTTP itself does with a reply.
fn got(http: &Http, url: &str) -> Result<Reply, String> {
    tempo_app::osn::ask(
        &Mutex::new(()),
        |_| true,
        |_| Some(()),
        |leave, _| http.get(leave, url),
    )
    .unwrap()
}

pub(crate) fn lines(seen: &Mutex<Vec<Seen>>) -> Vec<String> {
    let seen = seen.lock().unwrap();
    seen.iter().map(|s| s.line.clone()).collect()
}

/// `parts` as a gzip file: each part's bytes, then its last byte again `258 * more` times. Written
/// here, in DEFLATE's fixed codes (RFC 1951, 3.2.6), because the app itself only ever unpacks.
pub(crate) fn gzip(parts: &[(&[u8], usize)]) -> Vec<u8> {
    let mut out = vec![0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255];
    let (mut held, mut count) = (0u64, 0u32);
    let mut put = |value: u32, bits: u32, out: &mut Vec<u8>| {
        held |= u64::from(value) << count;
        count += bits;
        while count >= 8 {
            out.push(held as u8);
            held >>= 8;
            count -= 8;
        }
    };
    // A code goes in from its highest bit, everything else from its lowest.
    let code = |value: u32, bits: u32| (value.reverse_bits() >> (32 - bits), bits);
    let (mut crc, mut size) = (u32::MAX, 0u32);
    let mut count_in = |byte: u8| {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = (crc >> 1) ^ (0xedb8_8320 & (crc & 1).wrapping_neg());
        }
        size = size.wrapping_add(1);
    };
    put(0b011, 3, &mut out); // the last block, in fixed codes
    for (bytes, more) in parts {
        for &b in *bytes {
            count_in(b);
            let (value, bits) = match b {
                0..=143 => code(0x30 + u32::from(b), 8),
                _ => code(0x190 + u32::from(b) - 144, 9),
            };
            put(value, bits, &mut out);
        }
        for _ in 0..*more {
            let last = *bytes.last().unwrap();
            (0..258).for_each(|_| count_in(last));
            let (length, bits) = code(0b1100_0101, 8); // 258 bytes...
            put(length, bits, &mut out);
            put(0, 5, &mut out); // ...from one byte back
        }
    }
    put(0, 7, &mut out); // the end of the block
    put(0, 7, &mut out); // to a whole byte
    out.extend((!crc).to_le_bytes());
    out.extend(size.to_le_bytes());
    out
}

fn fixture(route: &str) -> Value {
    let text = include_str!("../../../crates/tempo-app/tests/fixtures/osn/figures.json");
    let all: Value = serde_json::from_str(text).unwrap();
    all[route]["reply"].clone()
}

fn ok(reply: &Value) -> Vec<u8> {
    http(
        200,
        "content-type: application/json\r\n",
        reply.to_string().as_bytes(),
    )
}

// ---- the station ----

/// A station that takes part and has accepted the band figures, notices off: only what a box reads
/// is asked for.
fn station() -> Settings {
    Settings {
        mycall: "Q0TEST".into(),
        mygrid: "EN52wa".into(),
        band: "20m".into(),
        osn: OsnSettings {
            take_part: true,
            consented: true,
            figures: true,
            notices: false,
            ..Default::default()
        },
        ..Default::default()
    }
}

/// [`station`]'s engine, with one thing changed.
fn engine(change: impl Fn(&mut Settings)) -> SharedEngine {
    let mut s = station();
    change(&mut s);
    Arc::new(Mutex::new(Engine::with_settings(s)))
}

/// Figures with 15 m to JO closed and likely open: two in a row give a notice.
fn opening(as_of: u64) -> Vec<u8> {
    let mut reply = fixture("bands");
    reply["asOf"] = json!(as_of);
    reply["nextAsOf"] = json!(as_of + 900);
    reply["regions"][0]["out"][1]["next"] = json!(0.8);
    ok(&reply)
}

/// The rules on a steady clock that runs with the time each wake is given.
fn rules() -> Mutex<Figures> {
    let mut f = Figures::default();
    f.steady_in_step();
    Mutex::new(f)
}

fn no_file() -> std::path::PathBuf {
    std::env::temp_dir().join("nexus-osn-figures-never-written.json")
}

/// A box reads `route`, and the worker wakes, at `at`.
fn look(figures: &Mutex<Figures>, http: &Http, url: &str, route: Route, at: u64) -> View {
    let band = (route == Route::Reach).then_some("20m");
    let engine = engine(|_| {});
    lock(figures).configure(context(&engine_lock(&engine)));
    lock(figures).read(route, band, at);
    wake(figures, http, url, &engine, &no_file(), || at);
    let view = lock(figures).read(route, band, at);
    view
}

// ---- what is sent ----

/// The three requests on the wire: a GET of the path alone, the user agent, a wish for gzip, and
/// nothing else: no body, no cookie, no callsign, no locator.
#[test]
fn a_request_carries_its_path_the_user_agent_and_nothing_else() {
    let (url, seen) = server(vec![
        ok(&fixture("bands")),
        ok(&fixture("dxcc")),
        ok(&fixture("reach")),
    ]);
    let (figures, http) = (rules(), Http::new());
    for route in [Route::Bands, Route::Dxcc, Route::Reach] {
        let view = look(&figures, &http, &url, route, T);
        assert_eq!(view.phase, Phase::Current, "{route:?}");
    }
    assert_eq!(
        lines(&seen),
        [
            "GET /v0/bands/now?field=EN HTTP/1.1",
            "GET /v0/dxcc/next?field=EN HTTP/1.1",
            "GET /v0/reach?square=EN&band=20m HTTP/1.1",
        ]
    );
    for request in seen.lock().unwrap().iter() {
        let mut headers = request.headers.clone();
        headers.retain(|(name, _)| name != "host");
        headers.sort();
        assert_eq!(
            headers,
            [
                ("accept".to_string(), "*/*".to_string()),
                ("accept-encoding".into(), "gzip".into()),
                ("user-agent".into(), user_agent()),
            ]
        );
    }
}

/// ⛔ With the gate down no client is made and nothing is sent, in every way it can be down, though
/// a box reads its figures all the while and the notices are on. CONTROL: in use, the same wakes
/// ask.
#[test]
fn nothing_is_asked_and_no_client_is_made_while_the_gate_is_down() {
    type Change = fn(&mut Settings);
    let down: [(&str, Change); 9] = [
        ("as installed", |s| s.osn = OsnSettings::default()),
        ("both switches off", |s| s.osn.take_part = false),
        ("no consent", |s| s.osn.consented = false),
        ("the new text not accepted", |s| s.osn.figures = false),
        ("Field Day", |s| s.fd_active = true),
        ("Unassisted", |s| s.unassisted_mode = true),
        ("no callsign", |s| s.mycall.clear()),
        ("no locator", |s| s.mygrid.clear()),
        ("two letters of locator", |s| s.mygrid = "EN".into()),
    ];
    let asked = |change: Change, contest: bool| {
        let (url, seen) = server(vec![ok(&fixture("bands"))]);
        let (figures, http) = (rules(), Http::new());
        let engine = engine(|s| {
            s.osn.notices = true;
            (s.fd_class, s.fd_section) = ("3A".into(), "WI".into());
            change(s);
        });
        if contest {
            let mut eng = engine.lock().unwrap();
            eng.set_mode("fieldday-sp").unwrap();
            assert!(!eng.settings().fd_active, "the session alone");
        }
        for at in T..T + 10 {
            wake(&figures, &http, &url, &engine, &no_file(), || at);
            let view = lock(&figures).read(Route::Bands, None, at);
            assert!(view.gate == Gate::On || view.reply.is_none());
        }
        (http.client.get().is_some(), lines(&seen).len())
    };
    for (what, change) in down {
        assert_eq!(asked(change, false), (false, 0), "{what}");
    }
    assert_eq!(asked(|_| {}, true), (false, 0), "a contest session");
    assert_eq!(asked(|_| {}, false), (true, 1), "CONTROL: in use");
}

/// ⛔ A wake that finds the engine busy asks nothing, though a request is due and the last wake had
/// the operator's yes: that answer may be out of date. CONTROL: the next wake that reads it asks.
#[test]
fn a_wake_that_could_not_read_the_engine_asks_nothing() {
    let (url, seen) = server(vec![ok(&fixture("bands"))]);
    let (figures, http, engine) = (rules(), Http::new(), engine(|_| {}));
    let wake_at = |at| wake(&figures, &http, &url, &engine, &no_file(), || at);
    wake_at(T);
    lock(&figures).read(Route::Bands, None, T);
    let busy = engine.lock().unwrap();
    // A request made now fails here at once: what follows one waits for the engine, held above.
    let never = Meanwhile {
        http: Http::new(),
        meanwhile: &|| panic!("asked while the engine was busy"),
    };
    (T..T + 5).for_each(|at| wake(&figures, &never, &url, &engine, &no_file(), || at));
    assert!(never.http.client.get().is_none() && lines(&seen).is_empty());
    drop(busy);
    wake_at(T + 5);
    assert_eq!(lines(&seen).len(), 1);
}

/// A box shown for hours asks once for each set of figures; one nobody has read for 90 seconds is
/// not asked for, and reading it again asks once.
#[test]
fn a_route_is_asked_for_once_and_only_while_it_is_read() {
    let mut newer = fixture("bands");
    newer["asOf"] = json!(T + 3600);
    newer["nextAsOf"] = json!(T + 4500);
    let (url, seen) = server(vec![ok(&fixture("bands")), ok(&newer)]);
    let (figures, http, engine) = (rules(), Http::new(), engine(|_| {}));
    let wake_at = |at| wake(&figures, &http, &url, &engine, &no_file(), || at);
    wake_at(T);
    assert!(lines(&seen).is_empty(), "nobody read it");
    lock(&figures).read(Route::Bands, None, T);
    (T..T + WANTED_S).for_each(wake_at);
    assert_eq!(lines(&seen).len(), 1, "read: asked once");
    // The next figures come due, and nobody has read the box since.
    (T + WANTED_S..T + 3600).step_by(10).for_each(wake_at);
    assert_eq!(lines(&seen).len(), 1, "not read for 90 seconds");
    let view = lock(&figures).read(Route::Bands, None, T + 3600);
    assert_eq!(view.phase, Phase::None, "an hour old is not shown");
    (T + 3600..T + 3660).for_each(wake_at);
    assert_eq!(lines(&seen).len(), 2, "read again: asked once");
}

/// ⛔ The gate shutting between two requests: the one that is due is not made, though a box reads its
/// figures and the notices are on. CONTROL: open again, the same wake makes it.
#[test]
fn a_gate_that_shuts_stops_the_request_that_is_due() {
    let (url, seen) = server(vec![opening(T), opening(T + 900)]);
    let (figures, http, engine) = (rules(), Http::new(), engine(|_| {}));
    let wake_at = |take_part: bool, at: u64| {
        let mut s = station();
        (s.osn.take_part, s.osn.notices) = (take_part, true);
        *engine.lock().unwrap() = Engine::with_settings(s);
        lock(&figures).read(Route::Bands, None, at);
        wake(&figures, &http, &url, &engine, &no_file(), || at);
        (lock(&figures).state().gate, lines(&seen).len())
    };
    assert_eq!(wake_at(true, T), (Gate::On, 1));
    assert_eq!(wake_at(false, T + 981), (Gate::Off, 1));
    assert_eq!(wake_at(true, T + 981), (Gate::On, 2), "CONTROL");
}

/// ⛔ Once Nexus is closing nothing more is asked, though the next figures are due and wanted. In a
/// child of its own, because closing is for good. CONTROL: before it, the same wake asks.
#[test]
fn a_closing_nexus_asks_for_no_figures() {
    if crate::osn::off_means_off::in_a_child(
        "osn_figures::tests::a_closing_nexus_asks_for_no_figures",
    ) {
        return;
    }
    let (url, seen) = server(vec![opening(T), opening(T + 900)]);
    let (figures, http, engine) = (rules(), Http::new(), engine(|s| s.osn.notices = true));
    wake(&figures, &http, &url, &engine, &no_file(), || T);
    assert_eq!(lines(&seen).len(), 1, "CONTROL");
    crate::osn::closing();
    (T + 981..T + 990).for_each(|at| wake(&figures, &http, &url, &engine, &no_file(), || at));
    assert_eq!(lines(&seen).len(), 1);
}

/// The real client, with `meanwhile` happening while its answer is on the way.
struct Meanwhile<'a> {
    http: Http,
    meanwhile: &'a dyn Fn(),
}

impl Getter for Meanwhile<'_> {
    fn get(&self, leave: Leave, url: &str) -> Result<Reply, String> {
        let reply = self.http.get(leave, url);
        (self.meanwhile)();
        reply
    }
}

/// ⛔ The gate shutting while an answer is on the way: that answer is dropped, not shown, gives no
/// notice and writes no file, and nothing more is asked. CONTROL: left open, all of it happens.
#[test]
fn an_answer_that_comes_after_the_gate_shut_is_dropped() {
    type Change = fn(&mut Settings);
    let shut: [(&str, Change, Gate); 3] = [
        ("both switches off", |s| s.osn.take_part = false, Gate::Off),
        ("a contest", |s| s.fd_active = true, Gate::Paused),
        ("CONTROL", |_| {}, Gate::On),
    ];
    for (n, (what, change, gate)) in shut.into_iter().enumerate() {
        let dir =
            std::env::temp_dir().join(format!("nexus-osn-figures-late-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let given = dir.join(GIVEN_NAME);
        let on = gate == Gate::On;
        let (url, seen) = server(vec![opening(T), opening(T + 900), opening(T + 1800)]);
        let (figures, shared_engine) = (rules(), engine(|s| s.osn.notices = true));
        wake(&figures, &Http::new(), &url, &shared_engine, &given, || T);
        assert_eq!(lines(&seen).len(), 1, "{what}");
        let turn = || {
            let mut s = shared_engine.lock().unwrap().settings().clone();
            change(&mut s);
            *shared_engine.lock().unwrap() = Engine::with_settings(s);
        };
        let getter = Meanwhile {
            http: Http::new(),
            meanwhile: &turn,
        };
        let at = T + 981;
        wake(&figures, &getter, &url, &shared_engine, &given, || at);
        assert_eq!(lines(&seen).len(), 2, "{what}: it was on its way");
        let view = lock(&figures).read(Route::Bands, None, at);
        assert_eq!((view.gate, view.reply.is_some()), (gate, on), "{what}");
        assert_eq!(lock(&figures).notices(0).len(), usize::from(on), "{what}");
        assert_eq!(given.exists(), on, "{what}");
        let later = T + 1881;
        wake(&figures, &getter, &url, &shared_engine, &given, || later);
        assert_eq!(lines(&seen).len(), if on { 3 } else { 2 }, "{what}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

// ---- what comes back ----

/// A compressed reply is read, and handed on as it was sent, its credit byte for byte.
#[test]
fn a_gzipped_reply_is_read() {
    for (name, route) in [
        ("bands", Route::Bands),
        ("dxcc", Route::Dxcc),
        ("reach", Route::Reach),
    ] {
        let sent = fixture(name);
        let body = gzip(&[(sent.to_string().as_bytes(), 0)]);
        let (url, _) = server(vec![http(200, "content-encoding: gzip\r\n", &body)]);
        let view = look(&rules(), &Http::new(), &url, route, T);
        assert_eq!(view.phase, Phase::Current, "{name}");
        let got = view.reply.unwrap();
        assert_eq!(got["attribution"].as_str(), sent["attribution"].as_str());
        assert_eq!(got, sent);
    }
}

/// The cap is on the unpacked bytes: a reply of a few kilobytes that unpacks past 256 KB is given
/// up, and so is a plain one that long. CONTROLS: one that unpacks to just under it is read.
#[test]
fn a_reply_is_read_to_256_kb_once_unpacked() {
    assert_eq!(REPLY_CAP, 256 * 1024);
    let sent = fixture("bands").to_string();
    // Good figures but for their length: a key nobody knows, as long as `more` makes it.
    let start = format!(r#"{},"pad":"a"#, sent.strip_suffix('}').unwrap());
    let packed = |more| gzip(&[(start.as_bytes(), more), (br#""}"#, 0)]);
    let plain = |more: usize| format!(r#"{start}{}"}}"#, "a".repeat(258 * more)).into_bytes();
    let (under, over) = (1000, 1020);
    assert!(plain(under).len() < 256 * 1024 && plain(over).len() > 256 * 1024);
    let got = |headers: &str, body: &[u8]| {
        let (url, seen) = server(vec![http(200, headers, body)]);
        let view = look(&rules(), &Http::new(), &url, Route::Bands, T);
        assert_eq!(lines(&seen).len(), 1);
        view.phase
    };
    let gz = "content-encoding: gzip\r\n";
    assert_eq!(got(gz, &packed(under)), Phase::Current, "CONTROL");
    assert_eq!(got("", &plain(under)), Phase::Current, "CONTROL");
    assert_eq!(got(gz, &packed(over)), Phase::None);
    assert_eq!(got("", &plain(over)), Phase::None);
    // 8 MB in about 50 KB.
    let bomb = packed(32_000);
    assert!(bomb.len() < 64 * 1024, "{}", bomb.len());
    assert_eq!(got(gz, &bomb), Phase::None);
}

/// A redirect is a refusal, never followed: nothing arrives where it points. CONTROL: that place
/// does answer.
#[test]
fn a_redirect_is_not_followed() {
    let (elsewhere, reached) = server(vec![ok(&fixture("bands"))]);
    for status in [301, 302, 303, 307, 308] {
        let to = format!("location: {elsewhere}/v0/bands/now?field=EN\r\n");
        let (url, seen) = server(vec![http(status, &to, b"")]);
        let view = look(&rules(), &Http::new(), &url, Route::Bands, T);
        assert_eq!((view.phase, view.reply), (Phase::None, None), "{status}");
        assert_eq!(lines(&seen).len(), 1);
    }
    assert!(lines(&reached).is_empty());
    let view = look(&rules(), &Http::new(), &elsewhere, Route::Bands, T);
    assert_eq!(view.phase, Phase::Current, "CONTROL");
}

/// A whole request ends in its one limit, from connecting to the last byte, however slowly the
/// server sends: a byte at a time is no reply, and no more time. A refusal sent that slowly is still
/// the refusal it is. CONTROL: a reply as slow, but short enough to be in by then, is read.
#[test]
fn a_request_ends_in_its_limit_however_slowly_the_server_sends() {
    let limit = Duration::from_millis(1500);
    let asked = |head: String, body: Vec<u8>, slow_head: bool| {
        let listener = TcpListener::bind((HERE, 0)).unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
            while lines.next().is_some_and(|l| l.is_ok_and(|l| !l.is_empty())) {}
            if !slow_head {
                stream.write_all(head.as_bytes()).unwrap();
            }
            let head = if slow_head { head.as_bytes() } else { b"" };
            // Ten seconds at the most, so a client with no limit is seen to have none.
            for byte in head.iter().chain(&body).take(100) {
                if stream.write_all(&[*byte]).is_err() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
        });
        let started = Instant::now();
        let reply = got(&Http::within(limit), &url);
        (reply, started.elapsed())
    };
    let head = |status: u16, more: &str, length: usize| {
        format!("HTTP/1.1 {status} X\r\n{more}content-length: {length}\r\n\r\n")
    };
    let long = vec![b' '; 4000];
    for slow_head in [false, true] {
        let (reply, took) = asked(head(200, "", long.len()), long.clone(), slow_head);
        assert!(reply.is_err(), "{slow_head}: half a reply is none");
        assert!(
            took < limit * 2,
            "slow from the start {slow_head}: {took:?}"
        );
    }
    let wait = "retry-after: 1800\r\n";
    let (reply, took) = asked(head(503, wait, long.len()), long, false);
    let reply = reply.expect("a refusal stands without its body");
    assert_eq!((reply.status, reply.retry_after), (503, Some(1800)));
    assert!(took < limit * 2, "{took:?}");
    let (reply, _) = asked(head(200, "", 3), b"abc".to_vec(), false);
    assert_eq!(reply.unwrap().body, "abc", "CONTROL");
    assert_eq!(Http::new().limit, Duration::from_secs(REQUEST_TIMEOUT_S));
}

/// `Retry-After` reaches the rules from a 429 and a 503 alone, whatever the length of the refusal
/// itself; a 503's own words reach the box.
#[test]
fn a_refusal_keeps_its_retry_after_and_its_words() {
    let wait = "retry-after: 1800\r\n";
    let long = vec![b' '; 300 * 1024];
    let why = br#"{"why":"figures are being built"}"#;
    let (url, _) = server(vec![
        http(429, wait, b""),
        http(503, wait, why),
        http(429, wait, &long),
        http(500, wait, b""),
        http(503, "", b""),
    ]);
    let client = Http::new();
    let got: Vec<_> = (0..5)
        .map(|_| got(&client, &url).unwrap())
        .map(|r| (r.status, r.retry_after))
        .collect();
    let waits = [Some(1800), Some(1800), Some(1800), None, None];
    assert_eq!(got.iter().map(|g| g.1).collect::<Vec<_>>(), waits);
    let (url, _) = server(vec![http(503, wait, why)]);
    let view = look(&rules(), &client, &url, Route::Bands, T);
    assert_eq!(view.why.as_deref(), Some("figures are being built"));
}

/// A 429's `Retry-After` is waited out, by every route: the limit is the station's. CONTROL: the
/// request goes when it has passed.
#[test]
fn after_a_429_nothing_is_asked_until_its_retry_after_has_passed() {
    let (url, seen) = server(vec![
        http(429, "retry-after: 1800\r\n", b""),
        ok(&fixture("bands")),
    ]);
    let (figures, http, engine) = (rules(), Http::new(), engine(|_| {}));
    let wake_at = |at| {
        lock(&figures).read(Route::Bands, None, at);
        lock(&figures).read(Route::Dxcc, None, at);
        lock(&figures).read(Route::Reach, Some("20m"), at);
        wake(&figures, &http, &url, &engine, &no_file(), || at);
    };
    wake_at(T);
    wake_at(T);
    assert_eq!(lines(&seen).len(), 1, "asked, and refused");
    (T + 1..T + 1800)
        .step_by(7)
        .chain([T + 1799])
        .for_each(wake_at);
    assert_eq!(lines(&seen).len(), 1, "waited out");
    wake_at(T + 1800);
    assert_eq!(lines(&seen).len(), 2, "CONTROL");
}

/// The server's caching headers change nothing: a reply marked to be kept for hours is asked for
/// again when its next figures are due, by a real request.
#[test]
fn a_reply_marked_to_be_kept_is_asked_for_again_on_time() {
    let kept = "cache-control: public, max-age=14400\r\netag: \"a\"\r\n";
    let mut newer = fixture("bands");
    newer["asOf"] = json!(T + 900);
    newer["nextAsOf"] = json!(T + 1800);
    let (url, seen) = server(vec![
        http(200, kept, fixture("bands").to_string().as_bytes()),
        ok(&newer),
    ]);
    let (figures, http) = (rules(), Http::new());
    look(&figures, &http, &url, Route::Bands, T);
    let view = look(&figures, &http, &url, Route::Bands, T + 981);
    assert_eq!(view.reply, Some(newer));
    let seen = seen.lock().unwrap();
    let conditional = |h: &&(String, String)| h.0.starts_with("if-");
    assert_eq!(seen.len(), 2);
    assert_eq!(seen[1].headers.iter().find(conditional), None);
}

// ---- nothing waits ----

/// While a server hangs, the engine and the figures are both free: the radio loop and the screens
/// never wait for a request. It ends when the server hangs up.
#[test]
fn a_hanging_server_holds_neither_the_engine_nor_the_figures() {
    let listener = TcpListener::bind((HERE, 0)).unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let engine = engine(|s| s.osn.notices = true);
    let figures = Arc::new(Mutex::new(Figures::default()));
    let worker = {
        let (engine, figures) = (engine.clone(), figures.clone());
        std::thread::spawn(move || {
            wake(&figures, &Http::new(), &url, &engine, &no_file(), || T);
        })
    };
    // The request is on its way, and stays there while `held` is.
    listener.set_nonblocking(true).unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    let held = loop {
        match listener.accept() {
            Ok(held) => break held,
            Err(_) => assert!(Instant::now() < deadline, "no request came"),
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    let asked = Instant::now();
    assert!(engine.try_lock().is_ok(), "the engine is free");
    let view = lock(&figures).read(Route::Bands, None, T);
    assert_eq!(view.phase, Phase::Asking);
    assert!(asked.elapsed() < Duration::from_secs(1), "no wait");
    assert!(!worker.is_finished(), "CONTROL: the request still hangs");
    drop((held, listener));
    worker.join().unwrap();
    let view = lock(&figures).read(Route::Bands, None, T);
    assert_eq!(view.phase, Phase::None);
}

// ---- the notices given ----

/// A notice given is written beside the settings, areas, bands and times alone, and a restart
/// inside the hour does not give it again. CONTROL: without the file it does.
#[test]
fn a_restart_does_not_repeat_a_notice() {
    let dir = std::env::temp_dir().join(format!("nexus-osn-figures-given-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let given = dir.join(GIVEN_NAME);
    let run = |start: u64, given: &Path| {
        let (url, seen) = server(vec![opening(start), opening(start + 900)]);
        let (figures, http) = (rules(), Http::new());
        load_given(&figures, given);
        let engine = engine(|s| s.osn.notices = true);
        let clock = Cell::new(start);
        for at in [start, start + 981] {
            clock.set(at);
            wake(&figures, &http, &url, &engine, given, || clock.get());
        }
        assert_eq!(lines(&seen).len(), 2);
        let notices = lock(&figures).notices(0);
        notices
    };
    let first = run(T, &given);
    assert_eq!(first.len(), 1, "{first:?}");
    assert_eq!(
        serde_json::to_value(&first[0]).unwrap(),
        json!({"id":1,"at":T + 981,"kind":"opening","band":"15m","areas":["JO"],"pct":80})
    );
    let kept: Value = serde_json::from_str(&std::fs::read_to_string(&given).unwrap()).unwrap();
    assert_eq!(
        kept,
        json!([{"kind":"opening","area":"JO","band":"15m","at":T + 981}])
    );
    assert!(run(T + 1800, &given).is_empty(), "given 30 minutes before");
    assert_eq!(run(T + 1800, &dir.join("none.json")).len(), 1, "CONTROL");
    let _ = std::fs::remove_dir_all(&dir);
}

// ---- a station's story ----

/// One station from the first launch on, against a stand-in that answers, refuses, talks rubbish and
/// then goes away, with a box read every 10 seconds throughout: what is asked, and what the box is
/// told (which the boxes draw as their words: `off`, `notInUse` and `paused` their one line each,
/// `none` "No current figures.", `aged` the figures with their age).
#[test]
fn a_stations_story_asks_only_under_its_yes_and_tells_the_box_why() {
    let at = |as_of: u64| {
        let mut reply = fixture("bands");
        reply["asOf"] = json!(as_of);
        reply["nextAsOf"] = json!(as_of + 900);
        ok(&reply)
    };
    let (url, seen) = server(vec![
        at(T),
        at(T + 900),
        at(T + 3600),
        http(429, "retry-after: 600\r\n", b""),
        http(200, "content-type: application/json\r\n", b"{not json"),
    ]);
    let (figures, http) = (rules(), Http::new());
    let engine = engine(|s| s.osn = OsnSettings::default());
    let set = |change: &dyn Fn(&mut Settings)| {
        let mut s = engine.lock().unwrap().settings().clone();
        change(&mut s);
        *engine.lock().unwrap() = Engine::with_settings(s);
    };
    let step = |from: u64, to: u64| {
        for at in (from..to).step_by(10) {
            lock(&figures).read(Route::Bands, None, at);
            wake(&figures, &http, &url, &engine, &no_file(), || at);
        }
        let view = lock(&figures).read(Route::Bands, None, to);
        (view.gate, view.phase, lines(&seen).len())
    };
    use Phase::{Aged, Current, None as Nothing};
    assert_eq!(
        step(T, T + 100),
        (Gate::Off, Nothing, 0),
        "a new operator who said no"
    );
    // The welcome's step, continued with its box ticked.
    set(&|s| {
        (s.osn.take_part, s.osn.show_scores) = (true, true);
        (s.osn.consented, s.osn.figures) = (true, true);
    });
    assert_eq!(step(T + 100, T + 200), (Gate::On, Current, 1), "...and yes");
    set(&|s| s.fd_active = true);
    assert_eq!(
        step(T + 200, T + 1200),
        (Gate::Paused, Nothing, 1),
        "a contest"
    );
    set(&|s| s.fd_active = false);
    assert_eq!(step(T + 1200, T + 1300), (Gate::On, Current, 2), "its end");
    set(&|s| s.osn.figures = false);
    assert_eq!(
        step(T + 1300, T + 4000),
        (Gate::NotInUse, Nothing, 2),
        "Stop"
    );
    set(&|s| s.osn.figures = true);
    assert_eq!(
        step(T + 4000, T + 4100),
        (Gate::On, Current, 3),
        "Use again"
    );
    assert_eq!(step(T + 4100, T + 4700), (Gate::On, Aged, 4), "a 429");
    assert_eq!(step(T + 4700, T + 5300), (Gate::On, Aged, 5), "rubbish");
    assert_eq!(
        step(T + 5300, T + 6500),
        (Gate::On, Nothing, 5),
        "the server down"
    );
    set(&|s| (s.osn.take_part, s.osn.show_scores) = (false, false));
    assert_eq!(
        step(T + 6500, T + 8000),
        (Gate::Off, Nothing, 5),
        "both switches off"
    );
    // A backup from before the consent screen, both switches on: it starts nothing that is off here.
    let mut backup = serde_json::to_value(station()).unwrap();
    backup["osn"] = json!({"takePart": true, "showScores": true});
    let text = json!({"kind": "nexus-settings-backup", "schema": 1, "settings": backup});
    let text = text.to_string();
    crate::restore_settings_bundle(&engine, text, Default::default, |_| true, |_| Ok(false))
        .expect("restored");
    assert_eq!(
        step(T + 8000, T + 9000),
        (Gate::Off, Nothing, 5),
        "an old backup"
    );
}

// ---- the commands ----

/// The five commands through Tauri's own IPC, by the names and arguments the screens use. Where no
/// worker ran (a computer that drives another station) they answer "off" and hold nothing; where
/// one did, each answers with its own route's figures and keeps that route asked for. The shared
/// figures are put back off.
#[test]
fn each_command_reads_its_own_figures_and_off_where_no_worker_runs() {
    let app = tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![
            osn_figures_state,
            osn_bands,
            osn_dxcc,
            osn_reach,
            osn_notices,
        ])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("a mock app");
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("the main window");
    let ask = |cmd, args| crate::client_mode::tests::ask(&window, cmd, args).unwrap();
    let figures = || {
        [
            ask("osn_bands", json!({})),
            ask("osn_dxcc", json!({})),
            ask("osn_reach", json!({"band":"20m"})),
        ]
    };
    let no_reply = |gate, phase| json!({"gate":gate,"phase":phase,"reply":null,"why":null});
    for view in figures() {
        assert_eq!(view, no_reply("off", "none"));
    }
    assert_eq!(ask("osn_notices", json!({"after":0})), json!([]));
    let state = ask("osn_figures_state", json!({}));
    assert_eq!(
        (&state["gate"], &state["field"]),
        (&json!("off"), &json!(null))
    );

    // In use, with the server's newest figures two seconds old.
    let replies = ["bands", "dxcc", "reach"].map(|route| {
        let mut reply = fixture(route);
        let period = reply["nextAsOf"].as_u64().unwrap() - T;
        reply["asOf"] = json!(now() - 2);
        reply["nextAsOf"] = json!(now() - 2 + period);
        reply
    });
    let (url, seen) = server(replies.iter().map(ok).collect());
    let (client, engine) = (Http::new(), engine(|_| {}));
    let wake_now = || wake(shared(), &client, &url, &engine, &no_file(), now);
    wake_now();
    for view in figures() {
        assert_eq!(view, no_reply("on", "asking"));
    }
    (0..4).for_each(|_| wake_now());
    let (views, state) = (figures(), ask("osn_figures_state", json!({})));
    lock(shared()).configure(Context::default());
    for (view, reply) in views.iter().zip(&replies) {
        assert_eq!(
            view,
            &json!({"gate":"on","phase":"current","reply":reply,"why":null})
        );
    }
    assert_eq!(lines(&seen).len(), 3, "each was read, so each was asked");
    assert_eq!(
        state,
        json!({
            "gate":"on","field":"EN","notices":false,"watchIsDefault":true,
            "watch":["JO","PM","QF","RH","GG","KI","FK","LL","ML","GC"],"northAmerica":false
        })
    );
}

/// The areas watched until the operator picks their own: North America's among them for a station
/// outside it alone, as in "Paths to the regions". An operator's own list is theirs, the ten they
/// started from included, and what is asked of the server names the station's own field alone.
#[test]
fn a_station_outside_north_america_watches_it_unless_it_has_a_list_of_its_own() {
    const TEN: [&str; 10] = ["JO", "PM", "QF", "RH", "GG", "KI", "FK", "LL", "ML", "GC"];
    let state = |grid: &str, own: Option<&[&str]>| {
        let engine = engine(|s| {
            s.mygrid = grid.into();
            s.osn.watch_fields = own.map(|l| l.iter().map(|f| f.to_string()).collect());
        });
        let mut figures = Figures::default();
        figures.configure(context(&engine_lock(&engine)));
        serde_json::to_value(figures.state()).unwrap()
    };
    let less = |own: &str| TEN.into_iter().filter(|f| *f != own).collect::<Vec<_>>();
    for grid in ["EN52", "FN42", "FN03", "EK09", "FK68", "GP44"] {
        let s = state(grid, None);
        assert_eq!(s["watch"], json!(less(&grid[..2])), "{grid}");
        assert_eq!(s["northAmerica"], json!(false), "{grid}");
    }
    for grid in ["IO91", "JO62", "PM95", "QF56", "BL11", "FK60"] {
        let mut want = less(&grid[..2]);
        want.insert(usize::from(!grid.starts_with("JO")), "EN");
        let s = state(grid, None);
        assert_eq!(s["watch"], json!(want), "{grid}");
        assert_eq!(s["northAmerica"], json!(true), "{grid}");
    }
    for own in [&TEN[..], &["CM", "JO"], &[]] {
        let s = state("IO91", Some(own));
        assert_eq!(
            (&s["watch"], &s["watchIsDefault"]),
            (&json!(own), &json!(false))
        );
    }
}

/// ⛔ A computer driving another station runs them itself, where they answer "off", and the station
/// refuses them from there: driving a station never makes it ask for figures.
#[test]
fn a_computer_driving_a_station_never_asks_the_station_for_figures() {
    use crate::command_dispatch::{route, Route as Way};
    for cmd in [
        "osn_bands",
        "osn_dxcc",
        "osn_figures_state",
        "osn_notices",
        "osn_reach",
    ] {
        assert_eq!(route(cmd, &json!({"band":"20m","after":0})), Way::Here);
        assert!(
            crate::command_classes::registered().contains(&cmd),
            "{cmd} is registered"
        );
    }
}
