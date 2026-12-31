//! The connection against a pretend server on this computer. Nothing here can reach the real one:
//! `run` is handed `ws://127.0.0.1`, and no test calls `start`.
use super::*;
use std::sync::mpsc;
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};

type Socket = tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>;

const OPEN: &str = r#"0{"sid":"x","upgrades":[],"pingInterval":300,"pingTimeout":1700}"#;

/// What one connection to the pretend server gets.
#[derive(Clone)]
enum Act {
    /// Close the socket before the handshake.
    Drop,
    /// Answer the handshake with 403.
    Forbid,
    /// Complete it and say these, a ping after them, then listen until the client goes.
    Say(Vec<String>),
}

/// Everything the pretend server saw.
#[derive(Default, Debug)]
struct Seen {
    headers: Vec<String>,
    path: String,
    texts: Vec<String>,
    /// Frames that are neither text nor a close.
    others: usize,
    closed: usize,
}

struct Server {
    url: String,
    seen: Arc<Mutex<Seen>>,
}

/// A server on loopback that does `acts`, one for each connection, and then nothing more.
fn server(acts: Vec<Act>) -> Server {
    let (tx, rx) = mpsc::channel();
    let seen: Arc<Mutex<Seen>> = Arc::default();
    let log = seen.clone();
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async move {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            tx.send(listener.local_addr().unwrap().port()).unwrap();
            for act in acts {
                let (tcp, _) = listener.accept().await.unwrap();
                serve(tcp, act, &log).await;
            }
        });
    });
    let port = rx.recv().unwrap();
    Server {
        url: format!("ws://127.0.0.1:{port}/socket.io/?EIO=4&transport=websocket"),
        seen,
    }
}

#[allow(clippy::result_large_err)]
async fn serve(tcp: tokio::net::TcpStream, act: Act, log: &Mutex<Seen>) {
    let forbid = matches!(act, Act::Forbid);
    if matches!(act, Act::Drop) {
        return;
    }
    let look = |req: &Request, resp: Response| {
        let mut seen = lock(log);
        seen.path = req.uri().to_string();
        seen.headers = req
            .headers()
            .iter()
            .map(|(k, v)| format!("{k}: {}", v.to_str().unwrap_or("?")))
            .collect();
        if forbid {
            let mut no = tokio_tungstenite::tungstenite::http::Response::new(None);
            *no.status_mut() = tokio_tungstenite::tungstenite::http::StatusCode::FORBIDDEN;
            return Err(no);
        }
        Ok(resp)
    };
    let Ok(mut socket): Result<Socket, _> = tokio_tungstenite::accept_hdr_async(tcp, look).await
    else {
        return;
    };
    let Act::Say(lines) = act else { return };
    for line in lines.into_iter().chain(["2".to_string()]) {
        let _ = socket.send(Message::text(line)).await;
    }
    while let Some(Ok(message)) = socket.next().await {
        let mut seen = lock(log);
        match message {
            Message::Text(t) => seen.texts.push(t.to_string()),
            Message::Close(_) => seen.closed += 1,
            _ => seen.others += 1,
        }
    }
}

/// A list with one station that sends and one that only listens.
fn listed() -> Vec<String> {
    let mut lines = vec![OPEN.to_string(), r#"40{"sid":"x"}"#.to_string()];
    let up = "2026-12-31T10:00:00.000001+00:00";
    lines.push(format!(
        r#"42["bulk_update",[["new_connection",{{"sid":"a","callsign":"K1AAA","grid_square":"FN42","rx_only":false,"last_update":"{up}"}}],
        ["freq_change",{{"sid":"a","callsign":"K1AAA","freq":14236000}}],
        ["tx_report",{{"sid":"a","callsign":"K1AAA","mode":"RADEV2","transmitting":true,"last_tx":null}}],
        ["new_connection",{{"sid":"b","callsign":"K9RRR","rx_only":true}}]]]"#
    ));
    lines.push(r#"42["connection_successful"]"#.to_string());
    lines
}

/// What `run` published and how long it waited, run against `url` until `enough` says so.
fn ran(
    url: &str,
    enough: impl Fn(&[(Status, Vec<FreedvSpot>)], &[Duration]) -> bool,
) -> (Vec<(Status, Vec<FreedvSpot>)>, Vec<Duration>) {
    let (news, waits) = (Mutex::new(Vec::new()), Mutex::new(Vec::new()));
    let stop = AtomicBool::new(false);
    let check = || {
        if enough(&lock(&news), &lock(&waits)) {
            stop.store(true, Ordering::SeqCst);
        }
    };
    let deadline = Instant::now() + Duration::from_secs(60);
    run(
        url,
        "Nexus/9.9.9",
        &stop,
        &|status, spots| {
            lock(&news).push((status, spots));
            check();
        },
        &|| 0.5,
        &|wait| {
            // The pretend clock: the wait is written down, not waited.
            lock(&waits).push(wait);
            check();
            assert!(
                Instant::now() < deadline,
                "the pretend server never got there"
            );
        },
    );
    (news.into_inner().unwrap(), waits.into_inner().unwrap())
}

fn wait_for(what: &str, ok: impl Fn() -> bool) {
    let until = Instant::now() + Duration::from_secs(20);
    while !ok() {
        assert!(Instant::now() < until, "{what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn the_list_is_read_and_nothing_but_the_sign_in_and_pongs_is_said() {
    let s = server(vec![Act::Say(listed())]);
    let (news, _) = ran(&s.url, |news, _| {
        !news.is_empty() && lock(&s.seen).texts.iter().any(|t| t == "3")
    });
    let (status, spots) = &news[0];
    assert_eq!(
        (status.state, status.stations, status.sending),
        (State::Connected, 2, 1)
    );
    assert_eq!(spots.len(), 1);
    assert_eq!((spots[0].call.as_str(), spots[0].sending), ("K1AAA", true));
    wait_for("the close", || lock(&s.seen).closed == 1);
    let seen = lock(&s.seen);
    // ★ Every byte of ours: one sign-in as a viewer, and pongs. No callsign, no grid, no message.
    assert_eq!(seen.texts[0], r#"40{"role":"view","protocol_version":2}"#);
    assert!(
        seen.texts.len() >= 2 && seen.texts[1..].iter().all(|t| t == "3"),
        "{seen:?}"
    );
    assert_eq!(seen.others, 0);
    assert_eq!(seen.path, "/socket.io/?EIO=4&transport=websocket");
    let mut names: Vec<&str> = seen
        .headers
        .iter()
        .filter_map(|h| h.split(": ").next())
        .collect();
    names.sort_unstable();
    assert_eq!(
        names,
        [
            "connection",
            "host",
            "sec-websocket-key",
            "sec-websocket-version",
            "upgrade",
            "user-agent"
        ]
    );
    assert!(seen
        .headers
        .contains(&"user-agent: Nexus/9.9.9".to_string()));
}

#[test]
fn a_server_that_is_not_there_is_tried_less_and_less() {
    let s = server(vec![Act::Drop; 7]);
    let (news, waits) = ran(&s.url, |_, waits| waits.len() == 7);
    let secs: Vec<u64> = waits.iter().map(Duration::as_secs).collect();
    assert_eq!(secs, [5, 10, 20, 40, 80, 160, 300]);
    assert_eq!(news[2].0.state, State::Waiting);
    assert_eq!(news[2].0.retry_secs, 20);
}

#[test]
fn a_refusal_waits_a_minute_and_more() {
    let no = Act::Say(vec![OPEN.into(), r#"44{"message":"not you"}"#.into()]);
    let s = server(vec![Act::Forbid, no]);
    let (_, waits) = ran(&s.url, |_, waits| waits.len() == 2);
    let secs: Vec<u64> = waits.iter().map(Duration::as_secs).collect();
    assert_eq!(secs, [60, 120]);
}

#[test]
fn garbage_leaves_the_connection_up_and_silence_ends_it() {
    let mut lines = listed();
    let end = lines.pop().unwrap();
    for junk in [
        "",
        "9",
        "42",
        "42[",
        "42{}",
        "42[1,2]",
        r#"42["rx_report"]"#,
        "\u{1F4FB}",
    ] {
        lines.push(junk.into());
    }
    lines.push(end);
    let s = server(vec![Act::Say(lines)]);
    // One ping, then nothing: past the server's own 0.3 s and 1.7 s it is taken for gone.
    let (news, waits) = ran(&s.url, |_, waits| waits.len() == 1);
    assert_eq!(news[0].1.len(), 1);
    assert_eq!(waits[0].as_secs(), 5);
    // What was sending when the line went is now a station that has just sent.
    let (status, spots) = news.last().unwrap();
    assert_eq!(status.state, State::Waiting);
    assert_eq!((spots[0].sending, spots[0].sent_ago), (false, Some(0)));
}

fn spot(call: &str) -> FreedvSpot {
    FreedvSpot {
        call: call.into(),
        grid: None,
        freq_hz: 14_236_000,
        mode: "RADEV2".into(),
        sending: true,
        sent_ago: None,
        heard: Vec::new(),
    }
}

const UP: Status = Status {
    state: State::Connected,
    stations: 3,
    sending: 1,
    retry_secs: 0,
};

fn calls(shown: &Shown, at: Instant) -> Vec<String> {
    shown.spots(at).into_iter().map(|s| s.call).collect()
}

#[test]
fn unassisted_drops_at_the_door_and_keeps_the_connection() {
    let (mut shown, now) = (Shown::default(), Instant::now());
    let line = || Relayed {
        status: UP,
        spot: Some(spot("K1BBB")),
    };
    shown.take_list(UP, vec![spot("K1AAA")], now, true);
    shown.take_line(line(), now, true);
    assert!(shown.spots.is_empty(), "nothing is kept, not merely hidden");
    assert_eq!(shown.status(now), UP);
    assert!(shown.take_list(UP, vec![spot("K1AAA")], now, false));
    assert_eq!(
        calls(&shown, now),
        ["K1AAA"],
        "the control: with it off they come in"
    );
}

#[test]
fn a_window_that_follows_shows_what_the_holder_repeats() {
    let (mut shown, t0) = (Shown::default(), Instant::now());
    let mut say = |call: Option<&str>, secs: u64| {
        let line = Relayed {
            status: UP,
            spot: call.map(spot),
        };
        // As it crosses: one line of JSON.
        let line = serde_json::from_str(&serde_json::to_string(&line).unwrap()).unwrap();
        let changed = shown.take_line(line, t0 + Duration::from_secs(secs), false);
        (changed, calls(&shown, t0 + Duration::from_secs(secs)))
    };
    let held = |calls: &[&str]| calls.iter().map(|c| c.to_string()).collect::<Vec<_>>();
    assert_eq!(say(Some("K1AAA"), 0), (true, held(&["K1AAA"])));
    assert_eq!(say(Some("K1BBB"), 0), (true, held(&["K1AAA", "K1BBB"])));
    assert_eq!(say(Some("K1AAA"), 8), (false, held(&["K1AAA", "K1BBB"])));
    assert_eq!(
        say(None, 11),
        (true, held(&["K1AAA"])),
        "K1BBB left the holder's list"
    );
}

#[test]
fn the_line_under_the_setting_counts_down() {
    let (mut shown, now) = (Shown::default(), Instant::now());
    assert_eq!(shown.status(now).state, State::Connecting);
    let wait = Status {
        state: State::Waiting,
        retry_secs: 160,
        ..Status::default()
    };
    shown.take_list(wait, vec![spot("K1AAA")], now, false);
    assert_eq!(shown.status(now + Duration::from_secs(60)).retry_secs, 100);
    let mut heard = spot("K1AAA");
    (heard.sending, heard.sent_ago) = (false, Some(0));
    shown.take_list(wait, vec![heard], now, false);
    assert_eq!(calls(&shown, now + Duration::from_secs(599)), ["K1AAA"]);
    assert!(
        calls(&shown, now + Duration::from_secs(600)).is_empty(),
        "and its spots grow old"
    );
}

/// Heard by `by`, each with the grid it sits in, `ago` seconds ago.
fn heard(call: &str, mhz: f64, by: &[(&str, &str)], ago: u64) -> FreedvSpot {
    FreedvSpot {
        freq_hz: (mhz * 1e6).round() as u64,
        grid: Some("FN42".into()),
        sending: false,
        heard: by
            .iter()
            .map(|(call, grid)| tempo_net::freedv_list::Hearer {
                call: call.to_string(),
                grid: Some(grid.to_string()),
                snr: Some(12),
                ago,
            })
            .collect(),
        ..spot(call)
    }
}

/// The Spots rows, with `freedv` on the list and one human cluster spot beside it.
fn rows(freedv: &[FreedvSpot]) -> Vec<serde_json::Value> {
    let engine: crate::SharedEngine = Arc::new(Mutex::new(tempo_app::engine::Engine::new(
        "W9XYZ", "EN52", 0,
    )));
    tempo_app::engine::engine_lock(&engine).set_license_class("general");
    let spots: crate::SharedSpots = Default::default();
    spots.lock().unwrap().push(tempo_net::cluster::ClusterSpot {
        spotter: "K9HHH".into(),
        dx_call: "K1EEE".into(),
        freq_khz: 14_240.0,
        comment: "RADEV2 nice audio".into(),
        time_utc: None,
        received_unix: 0,
        corroborators: Vec::new(),
        rbn: false,
    });
    let rows = crate::read_spots_with(&spots, freedv, &engine, false, &|| None).expect("rows");
    rows.iter()
        .map(|r| serde_json::to_value(r).unwrap())
        .collect()
}

#[test]
fn a_freedv_station_is_a_phone_row_under_its_own_mode() {
    use serde_json::json;
    let list = [
        spot("K1AAA"),
        heard(
            "DL1BBB",
            14.236,
            &[("K9HHH", "EN52"), ("K9III", "EN53")],
            60,
        ),
        heard("K1CCC", 14.200, &[("K9HHH", "EN52")], 60),
    ];
    let rows = rows(&list);
    let row = |call: &str| rows.iter().find(|r| r["call"] == call).unwrap();
    let says = |call: &str, want: serde_json::Value| {
        for (field, want) in want.as_object().unwrap() {
            assert_eq!(&row(call)[field], want, "{call} {field}");
        }
    };
    says(
        "K1AAA",
        json!({"mode": "Phone", "submode": "RADEV2", "band": "20m", "freqMhz": 14.236,
               "spotter": "", "ageSecs": 0, "freedv": {"sending": true}}),
    );
    // Nobody heard it, so no locality filter has anything to hide it for.
    says("K1AAA", json!({"spotterLocal": true}));
    says(
        "DL1BBB",
        json!({"grid": "FN42", "ageSecs": 60, "freedv": {"sending": false, "snr": 12}}),
    );
    assert_eq!(row("DL1BBB")["spotter"].as_str().unwrap().len(), 5);
    assert_eq!(row("DL1BBB")["corroborators"].as_array().unwrap().len(), 1);
    // The licence is judged as Phone's, wherever the dial is.
    says("K1AAA", json!({"licensed": true}));
    says("K1CCC", json!({"licensed": false}));
    // The control: a human's spot is what it was, its comment read for no mode.
    says("K1EEE", json!({"submode": null, "freedv": null}));
}

#[test]
fn a_station_off_the_bands_or_our_own_is_no_row() {
    let ok = |s: &FreedvSpot| crate::freedv_cluster_spot(s, "W9XYZ", 1_000).is_some();
    assert!(ok(&spot("K1AAA")));
    assert!(!ok(&spot("W9XYZ")) && !ok(&spot("W9XYZ/P")), "our own");
    let by = [("K9HHH", "EN52")];
    assert!(!ok(&heard("K1AAA", 27.555, &by, 0)));
    assert!(!ok(&heard("K1AAA", 10_489.64, &by, 0)));
}

#[test]
fn the_map_has_a_path_from_each_hearer_and_a_dot_with_its_mode() {
    let me = propagation::geo::maidenhead_to_latlon("EN52");
    let now = 1_800_000_000;
    let list = [
        spot("K1AAA"),
        heard(
            "DL1BBB",
            14.236,
            &[("K9HHH", "EN52"), ("G4III", "IO91")],
            60,
        ),
        heard("K1CCC", 14.236, &[("K9HHH", "EN52")], 500),
        // 2 m: one hearer in the region, one far off, and one nobody heard.
        heard(
            "K1DDD",
            144.236,
            &[("K9HHH", "EN52"), ("G4III", "IO91")],
            60,
        ),
        FreedvSpot {
            freq_hz: 144_236_000,
            ..spot("K1EEE")
        },
    ];
    let paths = crate::freedv_paths(&list, "W9XYZ", me, now, 300);
    let said: Vec<_> = paths
        .iter()
        .map(|p| (p.tx_call.as_str(), p.rx_call.as_str(), now - p.time))
        .collect();
    assert_eq!(
        said,
        [
            ("K1AAA", "", 0),
            ("DL1BBB", "K9HHH", 60),
            ("DL1BBB", "G4III", 60),
            ("K1DDD", "K9HHH", 60)
        ]
    );
    let mut dots = propagation::build_map_spots(now, "W9XYZ", &paths, 400);
    crate::name_freedv_map_spots(&mut dots, &list);
    assert_eq!(dots.len(), 3);
    for dot in dots {
        // The word names the dot. A click goes by the mode, as for a Phone cluster spot.
        assert_eq!(dot.mode.as_deref(), Some("Phone"));
        assert_eq!(dot.skimmed.as_deref(), Some("RADEV2"));
    }
}

/// A list that comes whole at the moment of connecting must not read as a band opening.
#[test]
fn the_list_joins_the_map_after_the_openings_are_found() {
    let src = include_str!("../lib.rs");
    let at = |what: &str| src.find(what).unwrap_or_else(|| panic!("{what}"));
    assert!(at("propagation::detect_openings_tracked(") < at("wide.extend(freedv_paths("));
}

/// Unassisted, the quit, the picker and a save, where the app acts on them.
#[test]
fn the_switches_reach_the_list() {
    let src = include_str!("../lib.rs");
    let body = |head: &str| {
        let from = &src[src.find(head).unwrap_or_else(|| panic!("{head}"))..];
        &from[..from.find("\n}\n").unwrap()]
    };
    assert!(body("\nfn set_unassisted_mode(").contains("freedv_list::forget_spots();"));
    assert!(body("\nfn release_held_cluster(").contains("freedv_list::start();"));
    assert!(body("\nfn quit_cleanup(").contains("freedv_list::leave();"));
    let save = body("\nfn feeds_follow_the_station(");
    assert!(
        save.find("freedv_list::want(freedv_list);").unwrap()
            < save.find("if call_changed").unwrap(),
        "a changed callsign returns early, and is nothing to the list"
    );
}

/// What the Needed board takes from `list`: each station's call and evidence line.
fn needed(list: &[FreedvSpot]) -> Vec<(String, String)> {
    heards(list, tempo_app::settings::LicenseClass::General)
        .into_iter()
        .map(|h| (h.call, h.evidence.unwrap()))
        .collect()
}

fn heards(
    list: &[FreedvSpot],
    class: tempo_app::settings::LicenseClass,
) -> Vec<propagation::Heard> {
    let me = propagation::geo::maidenhead_to_latlon("EN52");
    crate::freedv_spot_heards(list, me, "W9XYZ", class, 1_800_000_000)
}

#[test]
fn the_needed_board_takes_radev2_by_the_rules_of_a_cluster_spot() {
    let older = |mode: &str| FreedvSpot {
        mode: mode.into(),
        ..spot("K1OLD")
    };
    let list = [
        // Its own word is a voice where it is: on this continent, not from another.
        spot("K1AAA"),
        spot("DL1AAA"),
        FreedvSpot {
            sending: false,
            sent_ago: Some(240),
            ..spot("K1BBB")
        },
        // Heard here, heard there, and heard there while sending here.
        heard(
            "DL1BBB",
            14.236,
            &[("G4III", "IO91"), ("K9HHH", "EN52")],
            60,
        ),
        heard("DL1CCC", 14.236, &[("G4III", "IO91")], 60),
        FreedvSpot {
            sending: true,
            ..heard("K1CCC", 14.236, &[("G4III", "IO91")], 60)
        },
        // Outside a General's phone segment, the operator's own, and the older modes.
        FreedvSpot {
            freq_hz: 14_200_000,
            ..spot("K1DDD")
        },
        spot("W9XYZ"),
        older("RADEV1"),
        older("700D"),
    ];
    let got = needed(&list);
    let calls: Vec<_> = got.iter().map(|(call, _)| call.as_str()).collect();
    assert_eq!(calls, ["K1AAA", "K1BBB", "DL1BBB", "K1CCC"]);
    let nobody = "nobody reports hearing it";
    assert_eq!(got[0].1, format!("on the FreeDV list, sending; {nobody}"));
    assert_eq!(got[1].1, format!("on the FreeDV list, sent; {nobody}"));
    // The nearest leads.
    assert!(
        got[2].1.starts_with("heard by K9HHH (EN52, {km:"),
        "{}",
        got[2].1
    );
    assert!(got[2].1.contains(" + G4III (IO91, {km:"), "{}", got[2].1);
    let extra = heards(&list, tempo_app::settings::LicenseClass::Extra);
    assert!(extra.iter().any(|h| h.call == "K1DDD"), "the control");
}

#[test]
fn on_vhf_it_takes_two_near_hearers_and_a_far_station() {
    let near = [("K9HHH", "EN52"), ("K9III", "EN53")];
    let at = |grid: &str, by: &[(&str, &str)]| {
        let s = FreedvSpot {
            grid: Some(grid.into()),
            sending: true,
            ..heard("K1AAA", 50.236, by, 60)
        };
        needed(&[s]).len()
    };
    assert_eq!(at("FN42", &near), 1);
    assert_eq!(at("FN42", &near[..1]), 0, "one hearer");
    assert_eq!(at("FN42", &[near[0], ("G4III", "IO91")]), 0, "one near");
    assert_eq!(at("EN52", &near), 0, "a local");
    let mut two_meters = heard("DL1AAA", 144.236, &near, 60);
    two_meters.grid = Some("JO62".into());
    assert_eq!(needed(&[two_meters]).len(), 0, "past the ground's reach");
}

/// Its need is judged as the log will have it, FreeDV and a voice mode, and it is a row of its own
/// beside the same station's SSB, and instead of what PSK Reporter says of the same signal.
#[test]
fn a_radev2_row_stands_beside_ssb_and_goes_when_worked() {
    use propagation::needalert::rule;
    let board = |log: &propagation::LogNeeds| {
        let of = |mode: &str, rule| propagation::Heard {
            call: "DL1BBB".into(),
            band: "20m".into(),
            mode: mode.into(),
            freq_mhz: None,
            admitted_at: None,
            rule,
            evidence: None,
            grid: None,
            us_state: None,
            iota: None,
        };
        let mut all = vec![
            of("Phone", rule::CLUSTER),
            of("FREEDV", rule::NEAR_RX),
            propagation::Heard {
                call: "DL1CCC".into(),
                ..of("FREEDV", rule::NEAR_RX)
            },
        ];
        let list = [heard("DL1BBB", 14.236, &[("K9HHH", "EN52")], 60)];
        let general = tempo_app::settings::LicenseClass::General;
        crate::join_freedv_heards(&mut all, heards(&list, general));
        // PSK Reporter's word on the same station and band is the list's row, not a second one.
        let near = |h: &&propagation::Heard| h.mode == "FREEDV" && h.rule == rule::NEAR_RX;
        let left: Vec<_> = all.iter().filter(near).map(|h| h.call.as_str()).collect();
        assert_eq!(left, ["DL1CCC"]);
        let mut rows: Vec<_> = propagation::rank_needs(&all, log, &log.slots())
            .into_iter()
            .map(|a| (a.call, a.mode, a.rule, a.exact_mode))
            .collect();
        rows.sort();
        rows
    };
    let row = |call: &str, rule: &str, exact: Option<&str>| {
        let exact = exact.map(str::to_string);
        (
            call.to_string(),
            "Phone".to_string(),
            rule.to_string(),
            exact,
        )
    };
    let mut log = propagation::LogNeeds::new();
    assert_eq!(
        board(&log),
        [
            row("DL1BBB", rule::CLUSTER, None),
            row("DL1BBB", rule::FREEDV_LIST, Some("FREEDV")),
            row("DL1CCC", rule::NEAR_RX, Some("FREEDV")),
        ]
    );
    log.add("DL9ZZZ", "20m", "FREEDV", Some("FN42"), None, true);
    assert!(board(&log).iter().all(|r| r.2 != rule::FREEDV_LIST));
}

/// The board asks the list, which has nothing for an unassisted entry, and a watched station with
/// nothing else to give still shows its mode.
#[test]
fn the_needed_board_asks_the_list() {
    let src = include_str!("../lib.rs");
    let from = &src[src.find("\nfn read_need_alerts(").unwrap()..];
    let body = &from[..from.find("\n}\n").unwrap()];
    assert!(body.contains("let freedv = freedv_list::spots();"));
    assert!(body.contains("join_freedv_heards(&mut heard, freedv);"));
    let watched = &body[body.find("propagation::watched_alert(").unwrap()..];
    assert!(watched.contains("if h.rule == propagation::needalert::rule::FREEDV_LIST {"));
}
