//! The band figures' worker against a local stand-in server on 127.0.0.1, with the real HTTP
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

/// The `asOf` of the hand-written replies.
const T: u64 = 1_797_300_000;

// ---- the stand-in ----

/// One request as the stand-in saw it: its request line, and its headers (lower-case names).
#[derive(Debug, Clone)]
struct Seen {
    line: String,
    headers: Vec<(String, String)>,
}

/// A whole HTTP reply.
fn http(status: u16, headers: &str, body: &[u8]) -> Vec<u8> {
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
fn server(replies: Vec<Vec<u8>>) -> (String, Arc<Mutex<Vec<Seen>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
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

fn lines(seen: &Mutex<Vec<Seen>>) -> Vec<String> {
    let seen = seen.lock().unwrap();
    seen.iter().map(|s| s.line.clone()).collect()
}

/// `parts` as a gzip file: each part's bytes, then its last byte again `258 * more` times. Written
/// here, in DEFLATE's fixed codes (RFC 1951, 3.2.6), because the app itself only ever unpacks.
fn gzip(parts: &[(&[u8], usize)]) -> Vec<u8> {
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

/// [`station`] with one thing changed, as the worker reads it from the engine.
fn ctx(change: impl Fn(&mut Settings)) -> Option<Context> {
    let mut s = station();
    change(&mut s);
    Some(context(&Engine::with_settings(s)))
}

fn no_file() -> std::path::PathBuf {
    std::env::temp_dir().join("nexus-osn-figures-never-written.json")
}

/// A box reads `route`, and the worker wakes, at `at`.
fn look(figures: &Mutex<Figures>, http: &Http, url: &str, route: Route, at: u64) -> View {
    let band = (route == Route::Reach).then_some("20m");
    lock(figures).configure(ctx(|_| {}).unwrap());
    lock(figures).read(route, band, at);
    wake(figures, http, url, ctx(|_| {}), &no_file(), || at);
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
    let (figures, http) = (Mutex::default(), Http::new());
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
    let asked = |change: Change| {
        let (url, seen) = server(vec![ok(&fixture("bands"))]);
        let (figures, http) = (Mutex::default(), Http::new());
        for at in T..T + 10 {
            let read = ctx(|s| {
                s.osn.notices = true;
                change(s);
            });
            wake(&figures, &http, &url, read, &no_file(), || at);
            let view = lock(&figures).read(Route::Bands, None, at);
            assert!(view.gate == Gate::On || view.reply.is_none());
        }
        (http.client.get().is_some(), lines(&seen).len())
    };
    for (what, change) in down {
        assert_eq!(asked(change), (false, 0), "{what}");
    }
    assert_eq!(asked(|_| {}), (true, 1), "CONTROL: in use");
}

/// ⛔ A wake that finds the engine busy asks nothing, though a request is due and the last wake had
/// the operator's yes: that answer may be out of date. CONTROL: the next wake that reads it asks.
#[test]
fn a_wake_that_could_not_read_the_engine_asks_nothing() {
    let (url, seen) = server(vec![ok(&fixture("bands"))]);
    let (figures, http) = (Mutex::default(), Http::new());
    wake(&figures, &http, &url, ctx(|_| {}), &no_file(), || T);
    lock(&figures).read(Route::Bands, None, T);
    for at in T..T + 5 {
        wake(&figures, &http, &url, None, &no_file(), || at);
    }
    assert!(http.client.get().is_none() && lines(&seen).is_empty());
    wake(&figures, &http, &url, ctx(|_| {}), &no_file(), || T + 5);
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
    let (figures, http) = (Mutex::default(), Http::new());
    let wake_at = |at| wake(&figures, &http, &url, ctx(|_| {}), &no_file(), || at);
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
        let view = look(&Mutex::default(), &Http::new(), &url, route, T);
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
        let view = look(&Mutex::default(), &Http::new(), &url, Route::Bands, T);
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
        let view = look(&Mutex::default(), &Http::new(), &url, Route::Bands, T);
        assert_eq!((view.phase, view.reply), (Phase::None, None), "{status}");
        assert_eq!(lines(&seen).len(), 1);
    }
    assert!(lines(&reached).is_empty());
    let view = look(&Mutex::default(), &Http::new(), &elsewhere, Route::Bands, T);
    assert_eq!(view.phase, Phase::Current, "CONTROL");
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
        .map(|_| client.get(&url).unwrap())
        .map(|r| (r.status, r.retry_after))
        .collect();
    let waits = [Some(1800), Some(1800), Some(1800), None, None];
    assert_eq!(got.iter().map(|g| g.1).collect::<Vec<_>>(), waits);
    let (url, _) = server(vec![http(503, wait, why)]);
    let view = look(&Mutex::default(), &client, &url, Route::Bands, T);
    assert_eq!(view.why.as_deref(), Some("figures are being built"));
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
    let (figures, http) = (Mutex::default(), Http::new());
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
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let mut s = station();
    s.osn.notices = true;
    let engine = Arc::new(Mutex::new(Engine::with_settings(s)));
    let figures = Arc::new(Mutex::new(Figures::default()));
    let worker = {
        let (engine, figures) = (engine.clone(), figures.clone());
        std::thread::spawn(move || {
            let read = engine_try_lock(&engine).ok().map(|eng| context(&eng));
            assert!(read.is_some());
            wake(&figures, &Http::new(), &url, read, &no_file(), || T);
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
    // 15 m to JO: closed, and likely open on two replies in a row.
    let opening = |as_of: u64| {
        let mut reply = fixture("bands");
        reply["asOf"] = json!(as_of);
        reply["nextAsOf"] = json!(as_of + 900);
        reply["regions"][0]["out"][1]["next"] = json!(0.8);
        ok(&reply)
    };
    let run = |start: u64, given: &Path| {
        let (url, seen) = server(vec![opening(start), opening(start + 900)]);
        let (figures, http) = (Mutex::default(), Http::new());
        load_given(&figures, given);
        let clock = Cell::new(start);
        for at in [start, start + 981] {
            clock.set(at);
            let read = ctx(|s| s.osn.notices = true);
            wake(&figures, &http, &url, read, given, || clock.get());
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

// ---- the commands ----

/// The five commands through Tauri's own IPC, by the names and arguments the screens use, on a
/// computer whose worker never ran (one that drives another station): off, and nothing held.
#[test]
fn the_commands_answer_off_where_no_worker_runs() {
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
    let off = json!({"gate":"off","phase":"none","reply":null,"why":null});
    assert_eq!(ask("osn_bands", json!({})), off);
    assert_eq!(ask("osn_dxcc", json!({})), off);
    assert_eq!(ask("osn_reach", json!({"band":"20m"})), off);
    assert_eq!(ask("osn_notices", json!({"after":0})), json!([]));
    let state = ask("osn_figures_state", json!({}));
    assert_eq!(state["gate"], "off");
    assert_eq!(state["field"], Value::Null);
    assert_eq!(state["watchIsDefault"], true);
    assert_eq!(state["watch"].as_array().unwrap().len(), 10);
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
