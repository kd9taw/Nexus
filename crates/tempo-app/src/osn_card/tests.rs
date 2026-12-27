//! The report card's rules against a stand-in getter and a clock the test sets. The replies are the
//! network's own examples (`tests/fixtures/osn/card.json`), changed where a test says so. The
//! callsigns are the examples' Q1DX and the test callsign Q0TEST.

use super::*;
use crate::osn::DEFAULT_SERVER;
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::time::Duration;

/// When every test begins, a few hours after the examples' day ends.
const T: u64 = 1_796_450_000;

/// The examples are the network's own files, so the copy names where they came from and their licence.
#[test]
fn the_examples_name_their_source_and_licence() {
    let from = example("_provenance");
    for name in ["open-spotting-network", "Apache-2.0"] {
        assert!(from.as_str().unwrap().contains(name), "{name}");
    }
}

fn example(which: &str) -> Value {
    let all: Value =
        serde_json::from_str(include_str!("../../tests/fixtures/osn/card.json")).unwrap();
    all[which].clone()
}

/// The example card, as the answer for `call`.
fn card_for(call: &str) -> Value {
    let mut reply = example("card");
    reply["call"] = json!(call);
    reply
}

fn band_for(call: &str) -> Value {
    let mut reply = example("band");
    reply["call"] = json!(call);
    reply
}

fn status(status: u16, body: &str, retry_after: Option<u64>) -> Option<Reply> {
    Some(Reply {
        status,
        body: body.to_string(),
        retry_after,
    })
}

fn ok(body: &Value) -> Option<Reply> {
    status(200, &body.to_string(), None)
}

/// A station that never joined the network: every one of its switches off, nothing consented.
fn station() -> Settings {
    Settings {
        mycall: "Q0TEST".into(),
        mygrid: "EN52wa".into(),
        ..Default::default()
    }
}

/// The operator, the server and the clock.
struct Desk {
    card: Mutex<Card>,
    settings: RefCell<Settings>,
    session: Cell<bool>,
    /// What the server answers next.
    next: RefCell<Option<Reply>>,
    /// The path of every request made.
    sent: RefCell<Vec<String>>,
    now: Cell<u64>,
    start: Instant,
    may_start: Cell<bool>,
}

impl Getter for Desk {
    fn take_present(&self, card: &Mutex<Card>) -> bool {
        if self.may_start.get() {
            let context = Context::from_settings(&self.settings.borrow(), self.session.get());
            lock(card).configure(context);
        }
        self.may_start.get()
    }
    fn get(&self, _: Leave, url: &str) -> Option<Reply> {
        let path = url.strip_prefix(DEFAULT_SERVER).unwrap().to_string();
        self.sent.borrow_mut().push(path);
        self.next.borrow().clone()
    }
}

impl Desk {
    fn new() -> Self {
        Desk {
            card: Mutex::default(),
            settings: RefCell::new(station()),
            session: Cell::new(false),
            next: RefCell::new(ok(&card_for("Q0TEST"))),
            sent: RefCell::default(),
            now: Cell::new(T),
            start: Instant::now(),
            may_start: Cell::new(true),
        }
    }
    fn clock(&self) -> (u64, Instant) {
        let now = self.now.get();
        (now, self.start + Duration::from_secs(now.saturating_sub(T)))
    }
    fn press(&self, typed: &str, band: Option<&str>) -> State {
        press(&self.card, self, DEFAULT_SERVER, typed, band, || {
            self.clock()
        })
    }
    fn ask(&self, typed: &str, answer: Option<Reply>) -> State {
        *self.next.borrow_mut() = answer;
        self.press(typed, None)
    }
    fn open(&self, typed: &str, band: &str, answer: Option<Reply>) -> State {
        *self.next.borrow_mut() = answer;
        self.press(typed, Some(band))
    }
    fn state(&self) -> State {
        let (now, steady) = self.clock();
        lock(&self.card).state(now, steady)
    }
    fn count(&self) -> usize {
        self.sent.borrow().len()
    }
    fn last(&self) -> String {
        self.sent.borrow().last().unwrap().clone()
    }
}

fn json_of(state: &State) -> Value {
    serde_json::to_value(state).unwrap()
}

// ---- when a request is made ----

/// ⛔ One press, one request. For a day after it the screen is read every second, contests start
/// and end, and nothing more is asked, after a card and after each kind of failure.
#[test]
fn a_press_makes_one_request_and_a_day_of_reading_makes_none() {
    let endings = [
        ok(&card_for("Q0TEST")),
        None,
        status(500, "", None),
        status(503, r#"{"why":"no report cards yet"}"#, None),
        status(429, "", Some(30)),
        status(200, "not a card", None),
    ];
    for (n, ending) in endings.into_iter().enumerate() {
        let desk = Desk::new();
        desk.state();
        assert_eq!(desk.count(), 0, "{n}: opening the screen");
        desk.ask("Q0TEST", ending);
        assert_eq!(desk.count(), 1, "{n}: the press");
        for s in 0..86_400 {
            desk.now.set(T + s);
            desk.session.set(s % 7200 > 3600);
            desk.take_present(&desk.card);
            desk.state();
        }
        assert_eq!(desk.count(), 1, "{n}: a day later");
        desk.session.set(false);
        desk.press("Q0TEST", None);
        assert_eq!(desk.count(), 2, "{n}: CONTROL, the next press");
    }
}

/// ⛔ The address holds the callsign, and the band when one is opened, and nothing else: no locator,
/// no callsign of the operator's beside the one asked for.
#[test]
fn a_request_names_the_callsign_and_the_band_opened() {
    let desk = Desk::new();
    desk.ask(" q1dx/p ", ok(&card_for("Q1DX")));
    assert_eq!(desk.last(), "/v0/stations/Q1DX%2FP/card");
    desk.open("Q1DX", "20m", ok(&band_for("Q1DX")));
    assert_eq!(desk.last(), "/v0/stations/Q1DX/card?band=20m");
    assert_eq!(desk.count(), 2);
}

/// ⛔ Each of the three, alone, refuses the press and an opened band before anything is sent, and the
/// card already here stays. CONTROL: over, the same press asks.
#[test]
fn a_contest_refuses_before_anything_is_sent() {
    type Set = fn(&Desk, bool);
    let on: [(&str, Set); 3] = [
        ("a contest session", |d, on| d.session.set(on)),
        ("contest mode, Field Day", |d, on| {
            d.settings.borrow_mut().fd_active = on
        }),
        ("Unassisted", |d, on| {
            d.settings.borrow_mut().unassisted_mode = on
        }),
    ];
    for (what, set) in on {
        let desk = Desk::new();
        set(&desk, true);
        let state = desk.press("Q0TEST", None);
        assert_eq!(
            (state.outcome, desk.count()),
            (Outcome::Contest, 0),
            "{what}"
        );
        set(&desk, false);
        desk.press("Q0TEST", None);
        assert_eq!(desk.count(), 1, "{what}: CONTROL");
        set(&desk, true);
        for band in [None, Some("20m")] {
            let state = desk.press("Q0TEST", band);
            assert_eq!(
                (state.outcome, desk.count()),
                (Outcome::Contest, 1),
                "{what}"
            );
            assert!(state.card.is_some(), "{what}: the card stays");
        }
        // Another callsign, refused, does not cost the card either.
        assert!(desk.press("Q1DX", None).card.is_some(), "{what}");
    }
}

/// Nothing is sent for text that is no callsign, nor for a band the server has no figures for.
#[test]
fn text_that_is_no_callsign_is_not_sent() {
    let long = "Q0TEST".repeat(1000);
    let typed = [
        "",
        " ",
        "Q0",
        "Q0TESTQ0TEST",
        "Q0 TEST",
        "Q0TEST?band=20m",
        "Q0TEST#",
        "Q0TEST%2F",
        "../stats",
        "HELLO",
        "12345",
        "Q0TÉST",
        "Q0TEST\r\nX: 1",
        "////",
        &long,
    ];
    for typed in typed {
        let desk = Desk::new();
        let state = desk.press(typed, None);
        assert_eq!(state.outcome, Outcome::NotCallsign, "{typed:?}");
        assert_eq!(desk.count(), 0, "{typed:?}");
    }
    let desk = Desk::new();
    desk.press("Q0TEST", None);
    for band in ["2m", "20M", "", "20m&x=1"] {
        desk.press("Q0TEST", Some(band));
    }
    assert_eq!(desk.count(), 1, "bands the server does not have");
}

/// The press is the yes: a station that never joined asks ([`station`]), and one with every switch
/// on asks no more than that.
#[test]
fn no_switch_of_the_network_is_needed() {
    for on in [false, true] {
        let desk = Desk::new();
        {
            let mut s = desk.settings.borrow_mut();
            (s.osn.consented, s.osn.take_part) = (on, on);
            (s.osn.show_scores, s.osn.figures) = (on, on);
        }
        assert_eq!(desk.press("Q0TEST", None).outcome, Outcome::Card);
        assert_eq!(desk.count(), 1, "{on}");
    }
}

/// Settings and the guide say that a press still sends a callsign while Nexus has no callsign or no
/// locator, and that a callsign the network does not take leaves the card alone. So it is held: a
/// press needs neither of the station's own (`osn.settings.limit`, `osn.settings.status.notAmateur`).
#[test]
fn the_stations_own_callsign_and_locator_are_not_needed() {
    for (call, grid) in [("", ""), ("Q0TEST", ""), ("", "EN52"), ("W9XYZ1", "EN52")] {
        let desk = Desk::new();
        {
            let mut s = desk.settings.borrow_mut();
            (s.mycall, s.mygrid) = (call.into(), grid.into());
        }
        let state = desk.ask("Q1DX", ok(&card_for("Q1DX")));
        assert_eq!(state.outcome, Outcome::Card, "{call:?} {grid:?}");
        assert_eq!(desk.last(), "/v0/stations/Q1DX/card");
    }
}

/// While one press is being answered another sends nothing.
#[test]
fn one_request_at_a_time() {
    let desk = Desk::new();
    desk.take_present(&desk.card);
    let first = lock(&desk.card).begin("Q0TEST", None, desk.start);
    assert!(first.is_some());
    assert!(desk.state().asking);
    assert!(desk.press("Q1DX", None).asking);
    assert_eq!(desk.count(), 0);
}

/// ⛔ Nothing starts when the settings could not be read, or Nexus is closing, and the screen is told.
#[test]
fn nothing_is_sent_when_the_settings_cannot_be_read() {
    let desk = Desk::new();
    desk.may_start.set(false);
    let state = desk.press("Q0TEST", None);
    assert_eq!((state.outcome, desk.count()), (Outcome::NoAnswer, 0));
    assert!(!state.asking);
}

/// The server's wait holds every press back until it is over, whatever the computer's clock is set
/// to, and no longer than an hour.
#[test]
fn a_wait_asked_for_is_kept() {
    for (code, named, lasts) in [
        (429, Some(300), 300),
        (503, Some(300), 300),
        (429, None, WAIT_UNNAMED_S),
        (429, Some(0), WAIT_UNNAMED_S),
        (429, Some(u64::MAX), MAX_RETRY_AFTER_S),
    ] {
        let desk = Desk::new();
        // A card is held, so a band of it could be opened.
        desk.press("Q0TEST", None);
        let state = desk.ask("Q0TEST", status(code, r#"{"why":"wait"}"#, named));
        assert_eq!(
            (state.outcome, state.until),
            (Outcome::Wait, Some(T + lasts))
        );
        // The clock put a year ahead, one second before the end.
        let steady = desk.start + Duration::from_secs(lasts - 1);
        let mut card = lock(&desk.card);
        assert!(card.begin("Q0TEST", None, steady).is_none());
        assert!(card.begin("Q0TEST", Some("20m"), steady).is_none());
        assert_eq!(
            card.state(T + 31_536_000, steady).until,
            Some(T + 31_536_001)
        );
        drop(card);
        desk.now.set(T + lasts);
        assert_eq!(desk.state().until, None);
        desk.open("Q0TEST", "20m", ok(&band_for("Q0TEST")));
        assert_eq!(desk.count(), 3, "{code}: over, and the band is asked for");
    }
}

/// A wait of 0 seconds names no wait, so a 503 with one ends as a 503 without: the screen has words for
/// it, and the press never looks ignored.
#[test]
fn a_503_that_asks_for_no_wait_is_told_as_one_that_names_none() {
    for (body, outcome) in [
        (r#"{"why":"no report cards yet"}"#, Outcome::NoCards),
        ("", Outcome::NoAnswer),
    ] {
        let desk = Desk::new();
        let state = desk.ask("Q0TEST", status(503, body, Some(0)));
        assert_eq!((state.outcome, state.until), (outcome, None));
        desk.ask("Q0TEST", ok(&card_for("Q0TEST")));
        assert_eq!(desk.count(), 2, "the next press asks");
    }
}

// ---- what is kept ----

/// A 304 was never asked for, so it is an answer that cannot be read. What is held stays, with the
/// time it was read.
#[test]
fn a_304_nobody_asked_for_cannot_be_read() {
    let desk = Desk::new();
    desk.press("Q0TEST", None);
    desk.open("Q0TEST", "20m", ok(&band_for("Q0TEST")));
    desk.now.set(T + 60);
    for band in [None, Some("20m")] {
        *desk.next.borrow_mut() = status(304, "", None);
        let state = desk.press("Q0TEST", band);
        assert_eq!(state.outcome, Outcome::Unreadable, "{band:?}");
        let held = state.card.unwrap();
        assert_eq!((held.card.read_at, held.bands[0].read_at), (T, T));
    }
    let state = desk.ask("Q1DX", status(304, "", None));
    assert_eq!(state.outcome, Outcome::Unreadable);
    assert!(state.card.is_none());
}

/// ⛔ A press for another callsign drops the card and its bands, whatever comes back, and no trace of
/// the first is in what the screen is told. A failure for the same callsign costs nothing.
#[test]
fn another_callsign_drops_the_card_held() {
    let desk = Desk::new();
    desk.ask("Q1DX", ok(&card_for("Q1DX")));
    desk.open("Q1DX", "20m", ok(&band_for("Q1DX")));
    let state = desk.ask("Q1DX", None);
    assert_eq!(state.outcome, Outcome::NoAnswer);
    assert_eq!(state.card.unwrap().bands.len(), 1, "the same callsign");
    let state = desk.ask("Q0TEST", None);
    assert!(state.card.is_none());
    assert!(!json_of(&state).to_string().contains("Q1DX"));
    // Opening a band of the card that has gone asks nothing and brings nothing back.
    let sent = desk.count();
    assert!(desk.press("Q1DX", Some("20m")).card.is_none());
    assert_eq!(desk.count(), sent);
}

/// A station withheld since its card was read takes the figures held with it.
#[test]
fn a_band_that_answers_withheld_takes_the_card_with_it() {
    let desk = Desk::new();
    desk.press("Q0TEST", None);
    let mut gone = band_for("Q0TEST");
    gone["status"] = json!("withheld");
    let held = desk.open("Q0TEST", "20m", ok(&gone)).card.unwrap();
    assert_eq!(held.card.reply.status, Status::Withheld);
    assert!(held.card.reply.bands.is_empty() && held.bands.is_empty());
}

// ---- what comes back ----

/// The two examples reach the screen with every part as sent, a null as a null.
#[test]
fn the_examples_reach_the_screen_as_sent() {
    let desk = Desk::new();
    desk.ask("Q1DX", ok(&example("card")));
    let state = json_of(&desk.open("Q1DX", "20m", ok(&example("band"))));
    assert_eq!(state["outcome"], "card");
    let same = |got: &Value, sent: &Value| {
        for key in [
            "call",
            "status",
            "asOf",
            "stale",
            "days",
            "limits",
            "attribution",
        ] {
            assert_eq!(got[key], sent[key], "{key}");
        }
        for (got, sent) in got["bands"]
            .as_array()
            .unwrap()
            .iter()
            .zip(sent["bands"].as_array().unwrap())
        {
            for (key, value) in sent.as_object().unwrap() {
                let got = without_nulls(&got[key]);
                assert_eq!(
                    got.to_string(),
                    without_nulls(&floats(value)).to_string(),
                    "{key}"
                );
            }
        }
    };
    same(&state["card"]["reply"], &example("card"));
    same(&state["card"]["bands"][0]["reply"], &example("band"));
}

/// Keys with a null left out, so a part the headline reply does not name compares equal.
fn without_nulls(v: &Value) -> Value {
    match v {
        Value::Object(o) => o
            .iter()
            .filter(|(_, v)| !v.is_null())
            .map(|(k, v)| (k.clone(), without_nulls(v)))
            .collect(),
        Value::Array(a) => a.iter().map(without_nulls).collect(),
        v => v.clone(),
    }
}

/// The direction's whole numbers as the dB they are: the example writes 3 for 3.0.
fn floats(v: &Value) -> Value {
    let mut v = v.clone();
    if let Some(db) = v.get_mut("db").and_then(Value::as_array_mut) {
        for x in db {
            if let Some(n) = x.as_f64() {
                *x = json!(n);
            }
        }
    }
    v
}

/// Every status of the network's is read; a station with no card brings no rows whatever it sends.
#[test]
fn every_status_is_read() {
    for (name, rows) in [
        ("full", 3),
        ("provisional", 3),
        ("thin", 3),
        ("withheld", 0),
        ("none", 0),
    ] {
        let mut reply = card_for("Q0TEST");
        reply["status"] = json!(name);
        reply["bands"][0]["receivers"] = json!(14);
        reply["bands"][0]["sending"] =
            json!({"db": 1.4, "pm": null, "pairHours": 12, "receivers": 14});
        let held = Desk::new().ask("Q0TEST", ok(&reply)).card.unwrap();
        assert_eq!(held.card.reply.bands.len(), rows, "{name}");
        if rows > 0 {
            let row = serde_json::to_value(&held.card.reply.bands).unwrap();
            assert_eq!(row[0]["receivers"], 14, "{name}: made between daily runs");
            assert_eq!(row[1]["receivers"], Value::Null, "{name}");
        }
    }
}

/// ⛔ A reply that is not a card is not shown, in any of these ways, and the press after it asks as
/// before. CONTROL: a key nobody knows is let through and goes no further.
#[test]
fn a_reply_this_build_cannot_read_shows_nothing() {
    type Change = fn(&mut Value);
    let bad: &[(&str, Change)] = &[
        ("another version", |r| r["v"] = json!(2)),
        ("no credit", |r| {
            r.as_object_mut().unwrap().remove("attribution");
        }),
        ("a blank credit", |r| r["attribution"] = json!("  ")),
        ("a huge credit", |r| {
            r["attribution"] = json!("x".repeat(5000))
        }),
        ("no limits", |r| r["limits"] = json!([])),
        ("a thousand limits", |r| {
            r["limits"] = json!(vec!["x"; 1000])
        }),
        ("a status nobody knows", |r| r["status"] = json!("great")),
        ("another callsign", |r| r["call"] = json!("Q1DX")),
        ("markup for a callsign", |r| {
            r["call"] = json!("<img src=x>")
        }),
        ("a date past any calendar", |r| r["asOf"] = json!(u64::MAX)),
        ("a negative date", |r| r["asOf"] = json!(-1)),
        ("a huge figure", |r| {
            r["bands"][0]["sending"]["db"] = json!(1e300)
        }),
        ("text for a figure", |r| {
            r["bands"][0]["sending"]["db"] = json!("2")
        }),
        ("a huge reason", |r| {
            r["bands"][0]["why"]["hearing"] = json!("x".repeat(5000))
        }),
        ("a band nobody knows", |r| {
            r["bands"][0]["band"] = json!("2m")
        }),
        ("a mode nobody knows", |r| {
            r["bands"][0]["mode"] = json!("CW")
        }),
        ("a row twice", |r| r["bands"][1] = r["bands"][0].clone()),
        ("a band nobody opened", |r| r["band"] = json!("20m")),
    ];
    for (what, change) in bad {
        let desk = Desk::new();
        let mut reply = card_for("Q0TEST");
        change(&mut reply);
        let state = desk.ask("Q0TEST", ok(&reply));
        assert_eq!(state.outcome, Outcome::Unreadable, "{what}");
        assert!(state.card.is_none(), "{what}");
    }
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    for body in ["", "null", "[]", "{", "<html>", &deep] {
        let state = Desk::new().ask("Q0TEST", status(200, body, None));
        assert_eq!(state.outcome, Outcome::Unreadable);
    }
    let mut more = card_for("Q0TEST");
    more["next"] = json!({"open": "https://example.org"});
    let state = json_of(&Desk::new().ask("Q0TEST", ok(&more)));
    assert_eq!(state["outcome"], "card", "CONTROL");
    assert!(!state.to_string().contains("example.org"), "CONTROL");
}

/// The same for one band's parts.
#[test]
fn a_band_this_build_cannot_read_shows_nothing() {
    type Change = fn(&mut Value);
    let bad: &[(&str, Change)] = &[
        ("seven directions", |r| {
            r["direction"]["db"].as_array_mut().unwrap().pop();
        }),
        ("a direction nobody knows", |r| {
            r["pattern"]["best"] = json!("UP")
        }),
        ("another text for no pattern", |r| {
            r["pattern"] = json!("<b>")
        }),
        ("hour 24", |r| r["worstHours"]["worst"] = json!(24)),
        ("a huge swing", |r| r["worstHours"]["swing"] = json!(1e9)),
        ("a thousand weeks", |r| {
            let week = r["weekly"]["weeks"][0].clone();
            r["weekly"]["weeks"] = json!(vec![week; 1000]);
        }),
        ("another band", |r| r["band"] = json!("40m")),
    ];
    for (what, change) in bad {
        let desk = Desk::new();
        desk.press("Q0TEST", None);
        let mut reply = band_for("Q0TEST");
        change(&mut reply["bands"][0]);
        let state = desk.open("Q0TEST", "20m", ok(&reply));
        assert_eq!(state.outcome, Outcome::Unreadable, "{what}");
        assert!(state.card.unwrap().bands.is_empty(), "{what}");
    }
}

/// Each refusal says what the server said, and no more of it than a line or two.
#[test]
fn a_refusal_gives_the_servers_reason() {
    let why = |w: &str| json!({ "why": w }).to_string();
    let said = |code, body: &str| {
        let s = Desk::new().ask("Q0TEST", status(code, body, None));
        (s.outcome, s.why)
    };
    let refused = why("call: must be a callsign, at most 11 characters");
    assert_eq!(
        said(400, &refused),
        (
            Outcome::Refused,
            Some("call: must be a callsign, at most 11 characters".into())
        )
    );
    assert_eq!(
        said(503, &why("no report cards yet")),
        (Outcome::NoCards, Some("no report cards yet".into()))
    );
    assert_eq!(said(503, ""), (Outcome::NoAnswer, None));
    assert_eq!(said(500, &refused), (Outcome::NoAnswer, None));
    assert_eq!(said(400, ""), (Outcome::Unreadable, None));
    assert_eq!(said(302, ""), (Outcome::Unreadable, None), "a redirect");
    let (_, long) = said(400, &why(&"x".repeat(100_000)));
    assert_eq!(long.unwrap().len(), WHY_MAX);
}
