//! The Open Spotting Network trial's worker: the HTTP and the two background threads.
//!
//! Every decision is `tempo_app::osn`'s and `tempo_app::osn_outbox`'s; this module only carries
//! them out. Two threads of their own, started once per run ([`spawn`]):
//!
//! - **"nexus-osn"** wakes every [`EVERY`]: reads what it needs from the engine, keeps the
//!   records settled since the last pass ([`tempo_app::osn_outbox::tick_pass`], every
//!   [`tempo_app::osn_outcome::TICK_S`]), and makes the score request when one is due
//!   ([`tempo_app::osn::score_pass`]).
//! - **"nexus-osn-upload"** wakes every [`EVERY`] and sends a batch of the outbox when one is
//!   due ([`tempo_app::osn_outbox::upload_pass`]), then the station details when they are
//!   ([`tempo_app::osn::station_pass`]): built from the operator's own Settings, never asked for.
//!
//! **Never on the engine thread or the UI thread, and nothing waits for a request.** The engine
//! is read with `engine_try_lock`: a busy engine costs this pass, never a wait. The client's own lock is
//! never held across a request, so the engine's hooks reach it at once even while a request
//! hangs, and each kind of request has its own thread, so at most one of each is in flight. Every
//! request has a [`REQUEST_TIMEOUT_S`] limit for the whole of it.
//!
//! **Off means silent.** The HTTP client is built on the first request, and with both settings
//! off no request is ever made: no socket is opened and no DNS lookup is made, at start-up or
//! after. A lost network shows only on the Settings status line and as one log line per change
//! of state: no dialog, no toast, no sound.
//!
//! The server is [`tempo_app::osn::DEFAULT_SERVER`]; `NEXUS_OSN_SERVER` points the worker at a
//! test server instead. No test here reaches the real one: they run against a local stand-in.

use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use tempo_app::engine::{engine_try_lock, Engine};
use tempo_app::osn::{
    lock, score_pass, server_url, station_pass, Context, Osn, OsnShared, Poster, Reply,
    StationFacts, REQUEST_TIMEOUT_S,
};
use tempo_app::osn_outbox::{tick_pass, upload_pass, Outbox};
use tempo_app::osn_outcome::TICK_S;

use crate::SharedEngine;
use tauri::State;

/// How often each thread wakes.
pub const EVERY: Duration = Duration::from_secs(1);
/// The most of a reply that is read. A score reply for 100 stations is a few kilobytes.
const REPLY_CAP: u64 = 256 * 1024;

/// The user agent every request carries: `nexus/<version>`, and nothing else identifying.
fn user_agent() -> String {
    tempo_app::osn_outcome::app_name(env!("CARGO_PKG_VERSION"))
}

/// The client's state, one per process: the engine's hooks, the worker and (later) the Settings
/// section all reach this one.
pub fn shared() -> &'static OsnShared {
    static SHARED: OnceLock<OsnShared> = OnceLock::new();
    SHARED.get_or_init(|| Osn::shared(env!("CARGO_PKG_VERSION")))
}

/// The real POST, through the reqwest client Nexus already uses. Built on first use, so a run
/// that never asks anything never makes a client.
pub struct Http {
    client: OnceLock<Result<reqwest::blocking::Client, String>>,
}

impl Http {
    pub fn new() -> Self {
        Self {
            client: OnceLock::new(),
        }
    }

    fn client(&self) -> Result<&reqwest::blocking::Client, String> {
        self.client
            .get_or_init(|| {
                reqwest::blocking::Client::builder()
                    .timeout(Duration::from_secs(REQUEST_TIMEOUT_S))
                    .user_agent(user_agent())
                    .build()
                    .map_err(|e| e.to_string())
            })
            .as_ref()
            .map_err(Clone::clone)
    }
}

impl Poster for Http {
    fn post_json(&self, url: &str, body: &str) -> Result<Reply, String> {
        let resp = self
            .client()?
            .post(url)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body.to_string())
            .send()
            .map_err(|e| e.to_string())?;
        let status = resp.status().as_u16();
        let body = propagation::live::body::read_capped(resp, REPLY_CAP, "trial server")?;
        Ok(Reply { status, body })
    }
}

/// What the client needs from the engine now. Paused (both switches off) while a contest runs.
pub fn context(eng: &Engine) -> Context {
    let s = eng.settings();
    Context {
        switches: s.osn_switches(eng.in_field_day()),
        call: s.mycall.clone(),
        grid: s.mygrid.clone(),
        band: Some(s.band.clone()).filter(|b| !b.trim().is_empty()),
        mode: eng.tier().label().to_string(),
        selected: eng.qso_dxcall().map(str::to_string),
        station: StationFacts::from_settings(s),
    }
}

/// The station details the trial would be sent, exactly as they would be posted, built from the
/// operator's own Station settings (the trial never asks for them): Settings ▸ Station power, the
/// active station profile's antenna, the antenna gain, and the radio's rotator. They are posted
/// only while taking part. `None` while Nexus has no callsign and locator the trial takes. Reads;
/// sends nothing.
#[tauri::command]
pub async fn osn_station_preview(state: State<'_, SharedEngine>) -> Result<Option<String>, String> {
    crate::with_engine(&state, |eng| {
        tempo_app::osn::station_preview(eng.settings())
    })
    .await
}

/// The antenna type `text` names, as the trial is told it while the station profile chooses none
/// (`tempo_app::osn::antenna_kind`): the Station settings offer it as a suggestion. Reads nothing
/// of the station's; stores and sends nothing.
#[tauri::command]
pub fn osn_antenna_kind(text: String) -> String {
    tempo_app::osn::antenna_kind(&text).to_string()
}

/// Start both threads, once per run.
pub fn spawn(engine: SharedEngine) {
    static STARTED: std::sync::Once = std::sync::Once::new();
    STARTED.call_once(|| {
        let outbox = std::sync::Arc::new(Outbox::new(&crate::shared_data_dir()));
        let server = server_url();
        let (o, s) = (outbox.clone(), server.clone());
        let records = std::thread::Builder::new()
            .name("nexus-osn".into())
            .spawn(move || {
                let http = Http::new();
                let mut pass = 0u64;
                loop {
                    std::thread::sleep(EVERY);
                    let read = match engine_try_lock(&engine) {
                        Ok(eng) => Some(context(&eng)),
                        Err(std::sync::TryLockError::Poisoned(p)) => Some(context(&p.into_inner())),
                        Err(std::sync::TryLockError::WouldBlock) => None,
                    };
                    records_pass(shared(), &o, &http, &s, read, pass, now);
                    pass += 1;
                }
            });
        let uploads = std::thread::Builder::new()
            .name("nexus-osn-upload".into())
            .spawn(move || {
                let http = Http::new();
                loop {
                    std::thread::sleep(EVERY);
                    upload_pass(shared(), &outbox, &http, &server, now);
                    station_pass(shared(), &http, &server, now);
                    log_changes(shared());
                }
            });
        // Nexus opens without the trial rather than not at all.
        for (what, started) in [("records", records.err()), ("uploads", uploads.err())] {
            if let Some(e) = started {
                tempo_core::applog::warn(
                    "osn",
                    &format!("the trial's {what} thread not started ({e})"),
                );
            }
        }
    });
}

fn now() -> u64 {
    crate::now_unix().max(0) as u64
}

/// One wake of the records thread: take in the engine's state if it could be read, keep what has
/// settled every [`TICK_S`] passes, make the score request if one is due, and log a change.
fn records_pass(
    osn: &Mutex<Osn>,
    outbox: &Outbox,
    poster: &dyn Poster,
    server: &str,
    read: Option<Context>,
    pass: u64,
    now: impl Fn() -> u64,
) {
    if let Some(ctx) = read {
        lock(osn).configure(ctx);
    }
    if pass.is_multiple_of(TICK_S) {
        tick_pass(osn, outbox, now());
    }
    score_pass(osn, poster, server, &now);
    log_changes(osn);
}

/// The one log line owed for a change of state, if any.
fn log_changes(osn: &Mutex<Osn>) {
    let line = lock(osn).take_log_line();
    if let Some(line) = line {
        tempo_core::applog::info("osn", &line);
    }
}

#[cfg(test)]
mod tests {
    //! Against a local stand-in server on 127.0.0.1, with the real HTTP client: one that answers,
    //! one that is not there, and one that accepts and never answers.
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};
    use std::time::Instant;
    use tempo_app::osn::Switches;

    /// One request as the stand-in saw it: its request line, headers (lower-case names) and body.
    #[derive(Debug, Clone)]
    struct Seen {
        line: String,
        headers: Vec<(String, String)>,
        body: String,
    }

    /// A stand-in that answers each request with the next of `replies` (status, body).
    fn server(replies: Vec<(u16, &'static str)>) -> (String, Arc<Mutex<Vec<Seen>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        std::thread::spawn(move || {
            for (stream, (status, body)) in listener.incoming().zip(replies) {
                let mut stream = stream.unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                let mut headers = Vec::new();
                loop {
                    let mut h = String::new();
                    reader.read_line(&mut h).unwrap();
                    let h = h.trim_end();
                    if h.is_empty() {
                        break;
                    }
                    let (k, v) = h.split_once(':').unwrap();
                    headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
                }
                let len: usize = headers
                    .iter()
                    .find(|(k, _)| k == "content-length")
                    .map(|(_, v)| v.parse().unwrap())
                    .unwrap_or(0);
                let mut buf = vec![0; len];
                reader.read_exact(&mut buf).unwrap();
                log.lock().unwrap().push(Seen {
                    line: line.trim_end().to_string(),
                    headers,
                    body: String::from_utf8(buf).unwrap(),
                });
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        (url, seen)
    }

    fn dir(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("nexus-osn-shell-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn ctx(take_part: bool, show_scores: bool) -> Context {
        Context {
            switches: Switches {
                take_part,
                show_scores,
            },
            call: "Q0TEST".into(),
            grid: "EN52wa".into(),
            band: Some("20m".into()),
            mode: "FT8".into(),
            selected: None,
            station: StationFacts::default(),
        }
    }

    fn client(take_part: bool, show_scores: bool) -> Mutex<Osn> {
        let mut o = Osn::new("9.9.9");
        o.configure(ctx(take_part, show_scores));
        o.on_decoded(1000, "CQ K1ABC FN42", -10, "20m", "FT8");
        Mutex::new(o)
    }

    const SCORES: &str = r#"{"v":1,"asOf":1,"ttl":120,"me":null,"scores":[{"call":"K1ABC","p":0.62,"show":true}],"attribution":"PSK Reporter"}"#;

    #[test]
    fn the_request_carries_json_the_user_agent_and_nothing_identifying() {
        let (url, seen) = server(vec![(200, SCORES)]);
        let osn = client(true, true);
        score_pass(&osn, &Http::new(), &url, || 1000);
        let seen = seen.lock().unwrap();
        assert_eq!(seen[0].line, "POST /v0/score HTTP/1.1");
        let header = |k: &str| {
            seen[0]
                .headers
                .iter()
                .find(|(n, _)| n == k)
                .map(|(_, v)| v.as_str())
        };
        assert_eq!(header("content-type"), Some("application/json"));
        assert_eq!(header("user-agent"), Some(user_agent().as_str()));
        assert_eq!(user_agent(), format!("nexus/{}", env!("CARGO_PKG_VERSION")));
        for (name, _) in &seen[0].headers {
            assert!(
                [
                    "host",
                    "content-type",
                    "user-agent",
                    "content-length",
                    "accept",
                    "accept-encoding"
                ]
                .contains(&name.as_str()),
                "no other header: {name}"
            );
        }
        let body: serde_json::Value = serde_json::from_str(&seen[0].body).unwrap();
        assert_eq!(
            body,
            serde_json::json!({"v":1,"call":"Q0TEST","grid":"EN52","band":"20m","mode":"FT8","targets":["K1ABC"],"keep":true})
        );
        assert_eq!(
            lock(&osn).shown_scores(1000).len(),
            1,
            "the reply was taken"
        );
    }

    #[test]
    fn the_posted_outcome_body_is_the_outbox_byte_for_byte() {
        let (url, seen) = server(vec![(200, r#"{"accepted":2,"refused":[]}"#)]);
        let outbox = Outbox::new(&dir("bytes"));
        let lines = [
            r#"{"kind":"call","v":1,"call":"Q0TEST","app":"nexus/9.9.9","t":1000,"band":"20m","mode":"FT8","me":"EN52","dx":"K1ABC","snr":-3,"snrAge":4,"ntx":2,"init":"me","p":null,"shown":null,"ok":false,"logged":false}"#.to_string(),
            r#"{"kind":"call","v":1,"call":"Q0TEST","app":"nexus/9.9.9","t":1100,"band":"20m","mode":"FT8","me":"EN52","dx":"JA1XYZ","snr":null,"snrAge":null,"ntx":3,"init":"tail","p":0.25,"shown":false,"ok":true,"logged":true}"#.to_string(),
        ];
        outbox.append(&lines).unwrap();
        let text = outbox.contents();
        let osn = client(true, false);
        upload_pass(&osn, &outbox, &Http::new(), &url, || 2000);
        let seen = seen.lock().unwrap();
        assert_eq!(seen[0].line, "POST /v0/outcome HTTP/1.1");
        let posted = &seen[0].body;
        let inner = posted
            .strip_prefix(r#"{"records":["#)
            .and_then(|b| b.strip_suffix("]}"))
            .unwrap();
        assert_eq!(
            inner,
            text.trim_end().replace('\n', ","),
            "the bytes on disk"
        );
        assert!(outbox.contents().is_empty() && outbox.counted_sent() == 2);
        assert!(lock(&osn).status_line().starts_with("Last sent"));
    }

    /// A port nothing listens on: no stall, no record, one status line, one log line.
    #[test]
    fn an_unreachable_server_is_quiet() {
        let url = {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", l.local_addr().unwrap())
        };
        let osn = client(true, true);
        let outbox = Outbox::new(&dir("unreachable"));
        let started = Instant::now();
        for pass in 0..10 {
            records_pass(
                &osn,
                &outbox,
                &Http::new(),
                &url,
                Some(ctx(true, true)),
                pass,
                || 1000 + pass,
            );
        }
        assert!(started.elapsed() < Duration::from_secs(5), "no stall");
        let mut o = lock(&osn);
        assert_eq!(
            o.status_line(),
            "Could not reach the server; trying again in 2 minutes"
        );
        // The worker wrote the one log line for this change itself; none is owed again.
        assert_eq!(o.take_log_line(), None);
        assert!(outbox.contents().is_empty());
    }

    /// A server that accepts and never answers: the request ends at the whole-request limit, and
    /// while it hangs the client's lock is free, so the engine's hooks never wait on it.
    #[test]
    fn a_hanging_server_holds_nothing_and_ends_at_the_timeout() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let _hold = std::thread::spawn(move || {
            let held: Vec<_> = listener.incoming().take(1).collect();
            std::thread::sleep(Duration::from_secs(60));
            drop(held);
        });
        let osn = Arc::new(client(false, true));
        let worker = {
            let osn = osn.clone();
            std::thread::spawn(move || {
                let started = Instant::now();
                score_pass(&osn, &Http::new(), &url, || 1000);
                started.elapsed()
            })
        };
        std::thread::sleep(Duration::from_millis(500));
        let hook = Instant::now();
        lock(&osn).on_decoded(1001, "CQ JA1XYZ PM95", -12, "20m", "FT8");
        assert!(
            hook.elapsed() < Duration::from_millis(100),
            "the hook did not wait"
        );
        assert_eq!(
            lock(&osn).score_request(1001),
            None,
            "one in flight at most"
        );
        let took = worker.join().unwrap();
        assert!(
            took >= Duration::from_secs(REQUEST_TIMEOUT_S - 1)
                && took < Duration::from_secs(REQUEST_TIMEOUT_S + 5),
            "{took:?}"
        );
        assert!(lock(&osn)
            .status_line()
            .starts_with("Could not reach the server"));
    }

    /// With both switches off the client is never even built: no socket, no DNS lookup.
    #[test]
    fn off_builds_no_client() {
        let (url, seen) = server(vec![(200, SCORES)]);
        let osn = client(false, false);
        let outbox = Outbox::new(&dir("off"));
        outbox.append(&["{}".to_string()]).unwrap();
        let http = Http::new();
        for pass in 0..10 {
            records_pass(
                &osn,
                &outbox,
                &http,
                &url,
                Some(ctx(false, false)),
                pass,
                || 1000,
            );
            upload_pass(&osn, &outbox, &http, &url, || 1000);
        }
        assert!(http.client.get().is_none(), "no client was made");
        assert!(seen.lock().unwrap().is_empty());
        // CONTROL: on, the same passes ask.
        records_pass(
            &osn,
            &outbox,
            &http,
            &url,
            Some(ctx(false, true)),
            0,
            || 1000,
        );
        lock(&osn).on_decoded(1000, "CQ K1ABC FN42", -10, "20m", "FT8");
        records_pass(&osn, &outbox, &http, &url, None, 1, || 1000);
        assert!(http.client.get().is_some());
        assert_eq!(seen.lock().unwrap().len(), 1);
    }

    /// The Settings section's preview is the body the worker posts, byte for byte: both are built
    /// from the same Settings by the same function, and the stand-in sees exactly that.
    #[test]
    fn the_station_preview_is_what_is_posted_byte_for_byte() {
        let mut s = tempo_app::settings::Settings {
            mycall: "Q0TEST".into(),
            mygrid: "EN52wa".into(),
            station_power_w: Some(100.0),
            ant_tx_gain_dbi: 6.5,
            rotator_model: 202,
            ..Default::default()
        };
        s.ensure_station_profiles();
        s.station_profiles[0].antenna = "Hex beam at 12 m".into();
        let preview = tempo_app::osn::station_preview(&s).expect("a preview");
        assert_eq!(
            preview,
            r#"{"v":1,"call":"Q0TEST","powerW":100.0,"antenna":{"kind":"yagi","note":"Hex beam at 12 m","heightM":null,"direction":"rotatable","gainDbi":6.5,"mount":null,"radials":null},"grid":"EN52"}"#
        );
        let (url, seen) = server(vec![(204, "")]);
        let osn = Mutex::new(Osn::new("9.9.9"));
        lock(&osn).configure(Context {
            switches: Switches {
                take_part: true,
                show_scores: false,
            },
            call: s.mycall.clone(),
            grid: s.mygrid.clone(),
            band: Some("20m".into()),
            mode: "FT8".into(),
            selected: None,
            station: StationFacts::from_settings(&s),
        });
        station_pass(&osn, &Http::new(), &url, || 1000);
        let seen = seen.lock().unwrap();
        assert_eq!(seen[0].line, "POST /v0/station HTTP/1.1");
        assert_eq!(seen[0].body, preview);
        // Taken: not posted again.
        station_pass(&osn, &Http::new(), &url, || 5000);
        assert_eq!(seen.len(), 1);
    }
}
