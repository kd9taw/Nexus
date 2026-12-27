//! The report card's HTTP against a local stand-in server, and its commands through Tauri's own
//! IPC. The rules themselves are tested in `tempo_app::osn_card`.

use super::*;
use crate::osn::user_agent;
use crate::osn_figures::tests::{gzip, http, lines, server, Seen};
use serde_json::{json, Value};
use std::sync::Arc;
use tempo_app::engine::Engine;
use tempo_app::osn_card::Outcome;
use tempo_app::settings::Settings;

/// The network's example card, or one band's, as the answer for `call`.
fn reply(which: &str, call: &str) -> Value {
    let text = include_str!("../../../crates/tempo-app/tests/fixtures/osn/card.json");
    let all: Value = serde_json::from_str(text).unwrap();
    let mut reply = all[which].clone();
    reply["call"] = json!(call);
    reply
}

fn ok(reply: &Value) -> Vec<u8> {
    http(
        200,
        "content-type: application/json\r\n",
        reply.to_string().as_bytes(),
    )
}

/// A station that never joined the network.
fn station() -> Settings {
    Settings {
        mycall: "Q0TEST".into(),
        mygrid: "EN52wa".into(),
        ..Default::default()
    }
}

/// A Nexus just started: its engine, its client and no card.
struct Desk {
    card: Mutex<Card>,
    http: Http,
    engine: SharedEngine,
    url: String,
    seen: Arc<Mutex<Vec<Seen>>>,
}

impl Desk {
    fn new(settings: Settings, replies: Vec<Vec<u8>>) -> Self {
        let (url, seen) = server(replies);
        Desk {
            card: Mutex::default(),
            http: Http::new(),
            engine: Arc::new(Mutex::new(Engine::with_settings(settings))),
            url,
            seen,
        }
    }
    fn press(&self, call: &str, band: Option<&str>) -> State {
        let station = Station {
            http: &self.http,
            engine: &self.engine,
        };
        press(&self.card, &station, &self.url, call, band, clock)
    }
    fn lines(&self) -> Vec<String> {
        lines(&self.seen)
    }
}

/// ⛔ What a press puts on the wire: a GET of the path alone, the user agent and a wish for gzip, the
/// same when a card or a band is held already. Nothing of what is held goes back, no cookie, no
/// locator, and none of the operator's own callsign.
#[test]
fn a_press_sends_its_path_the_user_agent_and_nothing_else() {
    let tagged = |which| {
        let headers = "etag: W/\"1796428800\"\r\nset-cookie: a=b\r\n";
        http(200, headers, reply(which, "Q1DX").to_string().as_bytes())
    };
    let desk = Desk::new(
        station(),
        vec![
            tagged("card"),
            tagged("band"),
            tagged("card"),
            tagged("band"),
            tagged("band"),
        ],
    );
    assert_eq!(desk.press("q1dx/p", None).outcome, Outcome::Card);
    assert_eq!(desk.press("Q1DX", Some("20m")).outcome, Outcome::Card);
    assert_eq!(desk.press("Q1DX", None).outcome, Outcome::Card);
    assert_eq!(desk.press("Q1DX", Some("20m")).outcome, Outcome::Card);
    assert_eq!(desk.press("Q1DX", Some("20m")).outcome, Outcome::Card);
    assert_eq!(
        desk.lines(),
        [
            "GET /v0/stations/Q1DX%2FP/card HTTP/1.1",
            "GET /v0/stations/Q1DX/card?band=20m HTTP/1.1",
            "GET /v0/stations/Q1DX/card HTTP/1.1",
            "GET /v0/stations/Q1DX/card?band=20m HTTP/1.1",
            "GET /v0/stations/Q1DX/card?band=20m HTTP/1.1",
        ]
    );
    for (n, request) in desk.seen.lock().unwrap().iter().enumerate() {
        let mut headers = request.headers.clone();
        headers.retain(|(name, _)| name != "host");
        headers.sort();
        let sent = [
            ("accept".to_string(), "*/*".to_string()),
            ("accept-encoding".into(), "gzip".into()),
            ("user-agent".into(), user_agent()),
        ];
        assert_eq!(headers, sent, "{n}");
    }
}

/// ⛔ No client is even made, so no name is looked up, for a press during a contest, Field Day or an
/// Unassisted entry, for text that is no callsign, and before any press. CONTROL: the same press
/// asks.
#[test]
fn nothing_reaches_the_network_when_a_press_is_refused() {
    type Change = fn(&mut Settings);
    let refused: [(&str, Change, &str, Outcome); 4] = [
        (
            "Field Day",
            |s| s.fd_active = true,
            "Q0TEST",
            Outcome::Contest,
        ),
        (
            "Unassisted",
            |s| s.unassisted_mode = true,
            "Q0TEST",
            Outcome::Contest,
        ),
        ("no callsign", |_| {}, "hello", Outcome::NotCallsign),
        ("CONTROL", |_| {}, "Q0TEST", Outcome::Card),
    ];
    for (what, change, typed, outcome) in refused {
        let mut s = station();
        change(&mut s);
        let desk = Desk::new(s, vec![ok(&reply("card", "Q0TEST"))]);
        assert!(!desk.http.made(), "{what}: before any press");
        assert_eq!(desk.press(typed, None).outcome, outcome, "{what}");
        let asked = outcome == Outcome::Card;
        assert_eq!(
            (desk.http.made(), desk.lines().len()),
            (asked, usize::from(asked))
        );
    }
    // A contest session alone, without contest mode in the settings.
    let mut s = station();
    (s.fd_class, s.fd_section) = ("3A".into(), "WI".into());
    let desk = Desk::new(s, vec![ok(&reply("card", "Q0TEST"))]);
    {
        let mut eng = desk.engine.lock().unwrap();
        eng.set_mode("fieldday-sp").unwrap();
        assert!(!eng.settings().fd_active, "the session alone");
    }
    assert_eq!(desk.press("Q0TEST", None).outcome, Outcome::Contest);
    assert!(!desk.http.made());
}

/// A press that finds the engine busy waits for it, and one that never gets it sends nothing.
#[test]
fn a_press_waits_for_a_busy_engine_and_then_gives_up() {
    let desk = Desk::new(station(), vec![ok(&reply("card", "Q0TEST"))]);
    let busy = desk.engine.lock().unwrap();
    assert_eq!(desk.press("Q0TEST", None).outcome, Outcome::NoAnswer);
    assert!(!desk.http.made());
    std::thread::scope(|scope| {
        let pressed = scope.spawn(|| desk.press("Q0TEST", None));
        std::thread::sleep(Duration::from_millis(200));
        drop(busy);
        assert_eq!(pressed.join().unwrap().outcome, Outcome::Card);
    });
    assert_eq!(desk.lines().len(), 1);
}

/// ⛔ Once Nexus is closing a press sends nothing. In a child of its own, because closing is for good.
/// CONTROL: before it, the same press asks.
#[test]
fn a_closing_nexus_asks_for_no_card() {
    if crate::osn::off_means_off::in_a_child("osn_card::tests::a_closing_nexus_asks_for_no_card") {
        return;
    }
    let card = || ok(&reply("card", "Q0TEST"));
    let desk = Desk::new(station(), vec![card(), card()]);
    desk.press("Q0TEST", None);
    assert_eq!(desk.lines().len(), 1, "CONTROL");
    crate::osn::closing();
    desk.press("Q0TEST", None);
    assert_eq!(desk.lines().len(), 1);
}

/// A compressed card is read. A huge one, plain or a small one that unpacks to 8 MB, is given up,
/// and a redirect is not followed.
#[test]
fn a_hostile_answer_is_given_up() {
    let card = reply("card", "Q0TEST").to_string();
    let gz = "content-encoding: gzip\r\n";
    let start = format!(r#"{},"pad":"a"#, card.strip_suffix('}').unwrap());
    let bomb = gzip(&[(start.as_bytes(), 32_000), (br#""}"#, 0)]);
    assert!(bomb.len() < 64 * 1024);
    let plain = format!(r#"{start}{}"}}"#, "a".repeat(1 << 20)).into_bytes();
    let (elsewhere, reached) = server(vec![ok(&reply("card", "Q0TEST"))]);
    let to = format!("location: {elsewhere}/v0/stations/Q0TEST/card\r\n");
    for (what, answer, outcome) in [
        (
            "CONTROL",
            http(200, gz, &gzip(&[(card.as_bytes(), 0)])),
            Outcome::Card,
        ),
        ("a bomb", http(200, gz, &bomb), Outcome::NoAnswer),
        ("a megabyte", http(200, "", &plain), Outcome::NoAnswer),
        ("a redirect", http(302, &to, b""), Outcome::Unreadable),
    ] {
        let desk = Desk::new(station(), vec![answer]);
        let state = desk.press("Q0TEST", None);
        assert_eq!(state.outcome, outcome, "{what}");
        assert_eq!(state.card.is_some(), outcome == Outcome::Card, "{what}");
        assert_eq!(desk.lines().len(), 1, "{what}");
    }
    assert!(lines(&reached).is_empty(), "the redirect");
}

/// ⛔ The callsign asked about is written nowhere: not in the diagnostic log at its fullest, which is
/// what a problem report is made from, nor in the saved settings, nor in any other file, whether the
/// press is answered, refused, unreadable or gets no answer. In a child of its own, whose folders
/// are all in one empty folder. CONTROL: the search finds a line that has it.
#[test]
fn a_callsign_asked_about_is_in_no_file() {
    const NAME: &str = "osn_card::tests::a_callsign_asked_about_is_in_no_file";
    if crate::osn::off_means_off::in_a_child(NAME) {
        return;
    }
    let dir = std::env::temp_dir().join(format!("nexus-osn-card-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    for var in [
        "HOME",
        "XDG_CONFIG_HOME",
        "XDG_DATA_HOME",
        "XDG_CACHE_HOME",
        "TMPDIR",
    ] {
        std::env::set_var(var, &dir);
    }
    std::env::set_current_dir(&dir).unwrap();
    tempo_core::applog::init(dir.join("diag.log"));
    tempo_core::applog::set_debug(true);
    let desk = Desk::new(
        station(),
        vec![
            ok(&reply("card", "Q1DX")),
            ok(&reply("band", "Q1DX")),
            http(400, "", br#"{"why":"call: Q1DX"}"#),
            http(200, "", b"Q1DX is not a card"),
        ],
    );
    let ends = [
        desk.press("Q1DX", None).outcome,
        desk.press("Q1DX", Some("20m")).outcome,
        desk.press("Q1DX", None).outcome,
        desk.press("Q1DX", None).outcome,
        // Nobody listens any more.
        desk.press("Q1DX", None).outcome,
    ];
    use Outcome::{Card, NoAnswer, Refused, Unreadable};
    assert_eq!(ends, [Card, Card, Refused, Unreadable, NoAnswer]);
    let settings = desk.engine.lock().unwrap().settings().clone();
    settings.save(&dir.join("settings.json")).unwrap();
    tempo_core::applog::info("test", "the last line");
    tempo_core::applog::flush();

    fn having(dir: &std::path::Path, what: &str, found: &mut Vec<std::path::PathBuf>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                having(&path, what, found);
            } else if String::from_utf8_lossy(&std::fs::read(&path).unwrap()).contains(what) {
                found.push(path);
            }
        }
    }
    let having = |what: &str| {
        let mut found = Vec::new();
        having(&dir, what, &mut found);
        found
    };
    assert_eq!(having("Q1DX"), Vec::<std::path::PathBuf>::new());
    assert_eq!(having("the last line"), [dir.join("diag.log")], "CONTROL");
    assert_eq!(having("Q0TEST"), [dir.join("settings.json")], "CONTROL");
    let _ = std::fs::remove_dir_all(&dir);
}

/// ⛔ The two commands on a computer driving another station, which has no engine of its own: each
/// says so, and no client is made. The station refuses both from there.
#[test]
fn a_computer_driving_a_station_asks_for_no_card() {
    let app = tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![osn_card_state, osn_card_ask])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("a mock app");
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("the main window");
    let ask = |cmd, args| crate::client_mode::tests::ask(&window, cmd, args).unwrap();
    let driving = json!({"asking":false,"outcome":"driving","until":null,"why":null,"card":null});
    assert_eq!(ask("osn_card_state", json!({})), driving);
    assert_eq!(ask("osn_card_ask", json!({"call":"Q0TEST"})), driving);
    let band = json!({"call":"Q0TEST","band":"20m"});
    assert_eq!(ask("osn_card_ask", band), driving);
    assert!(!client().made());

    // At a station: opening the screen reads, and asks nothing.
    let engine: SharedEngine = Arc::new(Mutex::new(Engine::with_settings(station())));
    tauri::Manager::manage(&app, engine);
    for _ in 0..100 {
        assert_eq!(ask("osn_card_state", json!({}))["outcome"], "idle");
    }
    let refused = ask("osn_card_ask", json!({"call":"no callsign"}));
    assert_eq!(refused["outcome"], "notCallsign");
    assert!(!client().made());

    use crate::command_dispatch::{route, Route as Way};
    for cmd in ["osn_card_state", "osn_card_ask"] {
        assert_eq!(route(cmd, &json!({"call":"Q0TEST"})), Way::Here);
        assert!(crate::command_classes::registered().contains(&cmd));
    }
}

/// ⛔ One place asks: `press` is called by the command alone, and nothing starts this module at launch.
#[test]
fn only_the_command_asks() {
    let shipped = include_str!("../osn_card.rs");
    assert_eq!(shipped.matches("press(shared()").count(), 1);
    for word in ["thread::Builder", "thread::spawn", "fn spawn", "applog"] {
        assert!(!shipped.contains(word), "{word}");
    }
    let lib = include_str!("../lib.rs");
    let named: Vec<&str> = lib.lines().filter(|l| l.contains("osn_card")).collect();
    assert_eq!(
        named.iter().map(|l| l.trim()).collect::<Vec<_>>(),
        [
            "mod osn_card;",
            "osn_card::osn_card_state,",
            "osn_card::osn_card_ask,"
        ]
    );
}
