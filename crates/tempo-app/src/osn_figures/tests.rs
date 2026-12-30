//! The band figures' rules against a stand-in getter and a clock the test sets. The replies are
//! `tests/fixtures/osn/figures.json`, written by hand from the published shapes.

use super::*;
use crate::settings::OsnSettings;
use serde_json::json;
use std::cell::RefCell;

/// The `asOf` of every fixture reply: a quarter hour and a whole hour.
const T: u64 = 1_797_300_000;

fn fixture() -> Value {
    serde_json::from_str(include_str!("../../tests/fixtures/osn/figures.json"))
        .expect("the fixture is JSON")
}

fn key(route: Route) -> &'static str {
    match route {
        Route::Bands => "bands",
        Route::Dxcc => "dxcc",
        Route::Reach => "reach",
    }
}

const ROUTES: [Route; 3] = [Route::Bands, Route::Dxcc, Route::Reach];

fn fixture_reply(route: Route) -> Value {
    fixture()[key(route)]["reply"].clone()
}

/// A station taking part, with the band figures' text accepted. Notices off, so that only a box
/// asks, unless a test turns them on.
fn station() -> Settings {
    Settings {
        mycall: "W9XYZ".into(),
        mygrid: "EN52wa".into(),
        band: "20m".into(),
        osn: OsnSettings {
            take_part: true,
            show_scores: false,
            consented: true,
            figures: true,
            notices: false,
            watch_fields: None,
            send_heard: false,
        },
        ..Default::default()
    }
}

fn with(f: impl FnOnce(&mut Settings)) -> Context {
    let mut s = station();
    f(&mut s);
    Context::from_settings(&s, false)
}

fn figures(ctx: Context) -> Figures {
    let mut f = Figures::new(|_| 0);
    f.steady_in_step();
    f.configure(ctx);
    f
}

fn look(f: &mut Figures, route: Route, now: u64) -> View {
    f.read(route, Some("20m"), now)
}

fn ok(body: &Value) -> Result<Reply, String> {
    status(200, &body.to_string(), None)
}

fn status(status: u16, body: &str, retry_after: Option<u64>) -> Result<Reply, String> {
    Ok(Reply {
        status,
        body: body.to_string(),
        retry_after,
    })
}

/// Looks at the box, makes the request that is due and answers it.
fn answer(f: &mut Figures, route: Route, now: u64, result: Result<Reply, String>) {
    look(f, route, now);
    let r = f.next_request(now).expect("a request is due");
    assert_eq!(r.route, route);
    f.done(&r, now, result);
}

/// The first second from `from` on at which a request is made, the box being looked at throughout.
fn next_at(f: &mut Figures, route: Route, from: u64) -> u64 {
    (from..from + 3 * 3600)
        .find(|now| {
            look(f, route, *now);
            f.next_request(*now).is_some()
        })
        .expect("a request within three hours")
}

// ---- the gate ----

type Change = fn(&mut Settings);

/// Draws the spread, as [`Figures::new`] takes it.
type Draw = fn(u64) -> u64;

/// Every case in which nothing may be asked, and what the boxes are told in it.
const OFF_CASES: [(&str, Gate, bool, Change); 12] = [
    ("both switches off", Gate::Off, false, |s| {
        s.osn.take_part = false;
    }),
    ("not consented", Gate::Off, false, |s| {
        s.osn.consented = false;
    }),
    ("the text not accepted", Gate::NotInUse, false, |s| {
        s.osn.figures = false;
    }),
    ("not accepted, in a contest", Gate::NotInUse, true, |s| {
        s.osn.figures = false;
    }),
    ("a contest session", Gate::Paused, true, |_| {}),
    ("Field Day", Gate::Paused, false, |s| s.fd_active = true),
    ("Unassisted", Gate::Paused, false, |s| {
        s.unassisted_mode = true;
    }),
    ("no callsign", Gate::Off, false, |s| s.mycall.clear()),
    ("no locator", Gate::Off, false, |s| s.mygrid.clear()),
    ("a two-letter locator", Gate::Off, false, |s| {
        s.mygrid = "EN".into();
    }),
    ("not a locator", Gate::Off, false, |s| {
        s.mygrid = "5N52".into();
    }),
    ("a fresh install", Gate::Off, false, |s| {
        *s = Settings::default();
    }),
];

/// ⛔ No request is built in any off case, with every box looked at and the notices on, at any
/// time, and nothing reaches the getter. CONTROL: the same station with nothing in the way asks
/// for all three.
#[test]
fn no_request_is_built_in_any_off_case() {
    let asked = |change: Change, contest: bool| {
        let mut s = station();
        s.osn.notices = true;
        change(&mut s);
        let mut f = figures(Context::from_settings(&s, contest));
        let gate = f.state().gate;
        let getter = Canned::default();
        let m = Mutex::new(f);
        for now in (T..T + 7200).step_by(30) {
            for route in ROUTES {
                let view = look(&mut lock(&m), route, now);
                assert_eq!(view.gate, gate);
                if gate != Gate::On {
                    assert_eq!(
                        (view.phase, view.reply, view.why),
                        (Phase::None, None, None)
                    );
                }
            }
            pass(&m, &getter, "http://unused", || now);
        }
        f = m.into_inner().unwrap();
        assert!(f.in_flight.is_none());
        (gate, getter.asked.into_inner())
    };
    for (name, gate, contest, change) in OFF_CASES {
        assert_eq!(asked(change, contest), (gate, vec![]), "{name}");
    }
    let (gate, urls) = asked(|_| {}, false);
    assert_eq!(gate, Gate::On, "CONTROL");
    for part in ["/v0/bands/now", "/v0/dxcc/next", "/v0/reach"] {
        assert!(urls.iter().any(|u| u.contains(part)), "CONTROL: {part}");
    }
    // CONTROL: either switch is taking part.
    let (gate, urls) = asked(
        |s| {
            s.osn.take_part = false;
            s.osn.show_scores = true;
        },
        false,
    );
    assert!(gate == Gate::On && !urls.is_empty(), "CONTROL: show scores");
}

/// The gate shutting drops what is held, an answer on its way included; opening again never asks
/// sooner than the figures change, and a held figure from before is not shown.
#[test]
fn the_gate_shutting_drops_everything_and_opening_it_brings_no_request_forward() {
    for (name, _, contest, change) in OFF_CASES {
        let shut = || {
            let mut s = station();
            change(&mut s);
            Context::from_settings(&s, contest)
        };
        let mut f = figures(with(|_| {}));
        answer(
            &mut f,
            Route::Bands,
            T + 100,
            ok(&fixture_reply(Route::Bands)),
        );
        assert_eq!(
            look(&mut f, Route::Bands, T + 101).phase,
            Phase::Current,
            "CONTROL"
        );
        look(&mut f, Route::Reach, T + 101);
        let flying = f.next_request(T + 101).expect("reach is due");
        f.configure(shut());
        f.done(&flying, T + 102, ok(&fixture_reply(Route::Reach)));
        assert!(f.held.is_empty(), "{name}");
        assert_eq!(look(&mut f, Route::Bands, T + 103).reply, None, "{name}");
        f.configure(with(|_| {}));
        for route in [Route::Bands, Route::Reach] {
            assert_eq!(look(&mut f, route, T + 104).reply, None, "{name}");
        }
        assert_eq!(next_at(&mut f, Route::Bands, T + 104), T + 960, "{name}");
    }
}

/// A file without the key reads as not accepted, whatever it says of the network, and an earlier
/// yes to the network never sets it. A file that has it keeps it.
#[test]
fn an_earlier_yes_never_accepts_the_band_figures() {
    let dir = std::env::temp_dir().join(format!("nexus-osn-figures-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("settings.json");
    let load = |osn: Value| {
        let mut v = serde_json::to_value(station()).unwrap();
        v["osn"] = osn;
        std::fs::write(&path, v.to_string()).unwrap();
        Settings::load(&path)
    };
    // As the version before this one wrote it, and as the one before the consent screen did.
    for osn in [
        json!({"takePart": true, "showScores": true, "consented": true}),
        json!({"takePart": true, "showScores": true}),
    ] {
        let s = load(osn);
        assert!(s.osn_switches(false).any(), "CONTROL: the earlier yes");
        assert!(!s.osn.figures);
        assert!(s.osn.notices, "the notices are on once the figures are");
        assert_eq!(s.osn.watch_fields, None);
        assert_eq!(s.osn_figures(false), Gate::NotInUse);
        s.save(&path).unwrap();
        assert_eq!(Settings::load(&path).osn_figures(false), Gate::NotInUse);
    }
    // No build that knew of the figures wrote a file with no consent key.
    let s = load(json!({"takePart": true, "showScores": true, "figures": true}));
    assert_eq!(s.osn_figures(false), Gate::NotInUse);
    let s = load(
        json!({"takePart": true, "showScores": false, "consented": true, "figures": true,
               "notices": false, "watchFields": ["JO", "PM"]}),
    );
    assert_eq!(s.osn_figures(false), Gate::On, "CONTROL: accepted");
    assert!(!s.osn.notices);
    assert_eq!(
        s.osn.watch_fields,
        Some(vec!["JO".to_string(), "PM".to_string()])
    );
    s.save(&path).unwrap();
    assert_eq!(Settings::load(&path).osn, s.osn, "kept by a save");
    let _ = std::fs::remove_dir_all(&dir);
}

/// A wrong watch list costs its wrong entries, never the settings around it.
#[test]
fn a_wrong_watch_list_is_read_leniently() {
    let read = |list: Value| {
        let mut v = serde_json::to_value(station()).unwrap();
        v["osn"]["watchFields"] = list;
        let s: Settings = serde_json::from_value(v).unwrap();
        assert!(s.osn.figures);
        s.osn.watch_fields
    };
    assert_eq!(read(Value::Null), None);
    assert_eq!(read(json!("JO")), None);
    assert_eq!(read(json!([])), Some(vec![]), "the operator's empty list");
    assert_eq!(
        read(json!(["jo", "JO", "ZZ", "J", "JO52", 7, "PM"])),
        Some(vec!["JO".to_string(), "PM".to_string()])
    );
}

// ---- what is sent ----

/// ⛔ Every request, for every band, carries the fixture's parameters and nothing else: the two
/// letters and, for reach, a small-letter band. No callsign, no locator digit, no `offset`.
#[test]
fn a_request_carries_the_field_and_for_reach_the_band_and_nothing_else() {
    let fx = fixture();
    let names: Vec<&str> = fx["bandNames"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b.as_str().unwrap())
        .collect();
    assert_eq!(names, BANDS);
    let mut seen = 0;
    for route in ROUTES {
        for band in BANDS {
            let mut f = figures(with(|s| s.mygrid = "en52WA".into()));
            // A box may name the band in either case; the server takes small letters alone.
            f.read(route, Some(&format!(" {} ", band.to_uppercase())), T);
            let r = f.next_request(T).expect("a request");
            let (path, query) = r.path.split_once('?').unwrap();
            assert_eq!(path, fx[key(route)]["path"]);
            let sent: Vec<(&str, &str)> = query
                .split('&')
                .map(|p| p.split_once('=').unwrap())
                .collect();
            let keys: Vec<&str> = sent.iter().map(|(k, _)| *k).collect();
            assert_eq!(json!(keys), fx[key(route)]["params"]);
            assert_eq!(sent[0].1, "EN");
            if route == Route::Reach {
                assert_eq!(sent[1].1, band);
            }
            assert!(!r.path.to_uppercase().contains("W9XYZ") && !r.path.contains("52"));
            assert!(!r.path.contains("offset"));
            seen += 1;
        }
    }
    assert_eq!(seen, 33);
}

#[test]
fn a_band_without_figures_or_a_locator_past_r_asks_nothing() {
    for band in [
        None,
        Some(""),
        Some("2m"),
        Some("630m"),
        Some("20m&offset=3"),
    ] {
        let mut f = figures(with(|_| {}));
        assert_eq!(f.read(Route::Reach, band, T).phase, Phase::None);
        assert_eq!(f.next_request(T), None, "{band:?}");
    }
    for (grid, asks) in [("ZZ52", false), ("RR52", true)] {
        let mut f = figures(with(|s| s.mygrid = grid.into()));
        for route in ROUTES {
            look(&mut f, route, T);
        }
        assert_eq!(f.next_request(T).is_some(), asks, "{grid}");
    }
}

/// A route is asked for while a box reads it, and 90 seconds after; with the notices on,
/// `bands/now` is asked for with no box at all. Reach is asked for the band read, no other.
#[test]
fn only_what_is_in_use_is_asked_for() {
    let mut f = figures(with(|_| {}));
    assert_eq!(f.next_request(T), None, "no box, no notices");
    for route in ROUTES {
        look(&mut f, route, T);
        assert_eq!(f.next_request(T + 90), None, "{route:?} 90 s later");
        look(&mut f, route, T);
        let r = f.next_request(T + 89).expect("CONTROL: 89 s later");
        assert_eq!(r.route, route);
        f.done(&r, T + 89, ok(&fixture_reply(route)));
        assert_eq!(f.next_request(T + 89), None, "{route:?}: that route alone");
    }
    let mut f = figures(with(|s| s.osn.notices = true));
    let r = f.next_request(T).expect("the notices ask");
    assert_eq!(r.route, Route::Bands);
    f.done(&r, T, ok(&fixture_reply(Route::Bands)));
    assert_eq!(f.next_request(T + 1), None, "and for nothing else");
}

#[test]
fn one_request_at_a_time_and_each_band_of_reach_keeps_its_own_reply() {
    let mut f = figures(with(|_| {}));
    look(&mut f, Route::Bands, T);
    look(&mut f, Route::Reach, T);
    let first = f.next_request(T).unwrap();
    assert_eq!(f.next_request(T), None, "one in flight");
    f.done(&first, T, ok(&fixture_reply(Route::Bands)));
    let reach = f.next_request(T).unwrap();
    f.done(&reach, T, ok(&fixture_reply(Route::Reach)));
    // A band change asks at once for the new band, and switching back asks nothing.
    f.read(Route::Reach, Some("15m"), T + 10);
    let other = f.next_request(T + 10).expect("the new band");
    assert!(other.path.ends_with("band=15m"));
    let mut body = fixture_reply(Route::Reach);
    body["band"] = json!("15m");
    f.done(&other, T + 10, ok(&body));
    assert_eq!(
        look(&mut f, Route::Reach, T + 20).reply,
        Some(fixture_reply(Route::Reach))
    );
    assert_eq!(f.read(Route::Reach, Some("15m"), T + 20).reply, Some(body));
    assert_eq!(f.next_request(T + 20), None);
}

// ---- the pace ----

#[test]
fn the_pace_table_is_the_servers() {
    let fx = fixture();
    for route in ROUTES {
        assert_eq!(json!(route.pace().period_s), fx[key(route)]["periodS"]);
        assert_eq!(json!(route.pace().too_old_s), fx[key(route)]["goneAtS"]);
        let r = fixture_reply(route);
        let span = r["nextAsOf"].as_u64().unwrap() - r["asOf"].as_u64().unwrap();
        assert_eq!(span, route.pace().period_s);
    }
}

/// The next request follows the reply's `nextAsOf`, never sooner and not later for anything a
/// cache says: 14400 seconds on a good reply changes nothing. (The cache header itself has no way
/// in: a [`Reply`] has these three fields.)
#[test]
fn the_next_request_follows_next_as_of_and_no_cache_header() {
    for (route, settle, spread) in [
        (Route::Bands, 60, 20),
        (Route::Reach, 60, 20),
        (Route::Dxcc, 600, 60),
    ] {
        let body = fixture_reply(route);
        let next = body["nextAsOf"].as_u64().unwrap();
        let draws: [(Draw, u64); 2] = [(|_| 0, 0), (|max| max, spread)];
        for (draw, late) in draws {
            let mut f = figures(with(|_| {}));
            f.spread = draw;
            let reply = Reply {
                status: 200,
                body: body.to_string(),
                retry_after: Some(14_400),
            };
            answer(&mut f, route, T + 120, Ok(reply));
            assert_eq!(
                next_at(&mut f, route, T + 121),
                next + settle + late,
                "{route:?}"
            );
        }
    }
    let drawn: Vec<u64> = (0..200).map(|_| random_up_to(20)).collect();
    assert!(drawn.iter().all(|d| *d <= 20), "{drawn:?}");
    assert!(drawn.iter().any(|d| *d != drawn[0]), "drawn, not fixed");
}

/// The waits after each of `n` answers the same, each request being made as soon as it may.
fn waits(route: Route, n: usize, mut answer: impl FnMut(u64) -> Result<Reply, String>) -> Vec<u64> {
    let mut f = figures(with(|_| {}));
    let mut now = T + 1000;
    look(&mut f, route, now);
    let mut r = f.next_request(now).unwrap();
    (0..n)
        .map(|_| {
            f.done(&r, now, answer(now));
            let from = now;
            now = (from..)
                .find(|t| {
                    look(&mut f, route, *t);
                    f.next_request(*t).is_some_and(|next| {
                        r = next;
                        true
                    })
                })
                .unwrap();
            now - from
        })
        .collect()
}

/// 60 seconds, doubling to 15 minutes: no reply, a 503, a 429 and any other failure, and a reply
/// whose successor was already due. A `Retry-After` on a 429 or 503 is never undercut, and is
/// capped; on anything else it is not read.
#[test]
fn failures_and_late_figures_back_off_and_retry_after_is_followed() {
    let doubling = vec![60, 120, 240, 480, 900, 900];
    for route in ROUTES {
        assert_eq!(waits(route, 6, |_| Err("no network".into())), doubling);
        for code in [429, 503, 500, 404, 302] {
            assert_eq!(
                waits(route, 6, |_| status(code, "", None)),
                doubling,
                "{code}"
            );
        }
        for code in [429, 503] {
            let asked = waits(route, 6, |_| status(code, "", Some(300)));
            assert_eq!(asked, [300, 600, 900, 900, 900, 900], "{code}");
            assert_eq!(waits(route, 1, |_| status(code, "", Some(90_000))), [3600]);
        }
        assert_eq!(waits(route, 1, |_| status(500, "", Some(300))), [60]);
        // Figures whose next set was due an hour ago.
        let mut old = fixture_reply(route);
        old["asOf"] = json!(T - 7200);
        old["nextAsOf"] = json!(T - 3600);
        assert_eq!(waits(route, 6, |_| ok(&old)), doubling, "{route:?}");
    }
}

/// ⛔ The operator is told this: no retry comes sooner than 60 seconds, and each one waits longer
/// than the last up to 15 minutes, whatever mix of failures and old figures is answered. A
/// `Retry-After` may ask for longer, never for less.
#[test]
fn every_retry_waits_longer_than_the_last_whatever_went_wrong() {
    type Answer = fn(&Value) -> Result<Reply, String>;
    let wrong: [Answer; 6] = [
        |_| Err("no network".into()),
        |old| ok(old),
        |_| status(503, "", None),
        |_| status(503, "", Some(5)),
        |_| status(429, "", Some(200)),
        |_| status(500, "", None),
    ];
    for route in ROUTES {
        let mut old = fixture_reply(route);
        old["asOf"] = json!(T - 7200);
        old["nextAsOf"] = json!(T - 3600);
        // Every order of three of them, over and over.
        for order in 0..wrong.len().pow(3) {
            let turn = std::cell::Cell::new(0);
            let waited = waits(route, 8, |_| {
                let i = turn.replace(turn.get() + 1) % 3;
                wrong[order / wrong.len().pow(i) % wrong.len()](&old)
            });
            assert!(waited[0] >= 60, "{waited:?}");
            for pair in waited.windows(2) {
                let longer = pair[1] > pair[0] || pair == [900, 900];
                assert!(longer && pair[1] <= 900, "{route:?} {order}: {waited:?}");
            }
        }
        let mut turns = [status(200, "<html>", None), Err("no network".into())].into_iter();
        let waited = waits(route, 2, |_| turns.next().unwrap());
        assert_eq!(waited[1], 900, "{route:?}: after an unreadable reply");
    }
}

/// `route`'s fixture reply, dated `as_of` and with its next set due at `next`.
fn dated(route: Route, as_of: u64, next: u64) -> Value {
    let mut body = fixture_reply(route);
    body["asOf"] = json!(as_of);
    body["nextAsOf"] = json!(next);
    body
}

thread_local! {
    /// What the next [`growing`] and [`shrinking`] draws start from.
    static DRAWN: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

fn growing(max: u64) -> u64 {
    DRAWN.with(|d| d.replace(d.get() + 1)) * 7 % (max + 1)
}

fn shrinking(max: u64) -> u64 {
    max - growing(max)
}

/// ⛔ The same figures again are late whatever spread is drawn: a spread larger than the one that
/// timed the request never makes them new. Every retry waits a minute or more and longer than the
/// last, up to 15 minutes, and switching the figures off and on does not start the count again.
#[test]
fn late_figures_back_off_whatever_spread_is_drawn() {
    let doubling = [60, 120, 240, 480, 900, 900];
    let draws: [(&str, Draw); 5] = [
        ("none", |_| 0),
        ("the longest", |max| max),
        ("growing", growing),
        ("shrinking", shrinking),
        ("at random", random_up_to),
    ];
    for route in ROUTES {
        let body = fixture_reply(route);
        for (name, draw) in draws {
            for shut_between in [false, true] {
                for start in 0..20 {
                    DRAWN.with(|d| d.set(start));
                    // The first request is timed with no spread, so that any draw is larger.
                    let mut f = figures(with(|_| {}));
                    answer(&mut f, route, T + 100, ok(&body));
                    f.spread = draw;
                    let mut now = next_at(&mut f, route, T + 101);
                    let waited = doubling.map(|_| {
                        let from = now;
                        let r = f.in_flight.clone().unwrap();
                        f.done(&r, now, ok(&body));
                        if shut_between {
                            f.configure(Context::default());
                            f.configure(with(|_| {}));
                        }
                        now = next_at(&mut f, route, from);
                        now - from
                    });
                    assert_eq!(waited, doubling, "{route:?}, {name}, {shut_between}");
                }
            }
        }
    }
}

/// ⛔ No answer brings the next request under a minute: new figures whose own next set was due
/// already are late too, and a server that always names a moment just ahead is asked less and less.
#[test]
fn no_answer_is_followed_within_a_minute() {
    for route in ROUTES {
        // A newer `asOf` every time, and the set after it should have been there already.
        let settle = route.pace().settle_s;
        let behind = |now: u64| ok(&dated(route, now - settle - 100, now - settle));
        assert_eq!(waits(route, 6, behind), [60, 120, 240, 480, 900, 900]);
        // The same figures every time, their next set always a second away.
        let ahead = |now: u64| ok(&dated(route, T + 500, now + 1));
        assert_eq!(
            waits(route, 7, ahead),
            [settle + 1, 60, 120, 240, 480, 900, 900],
            "{route:?}"
        );
        // New figures met just before the set after them should be there: a minute all the same.
        let nearly = |now: u64| ok(&dated(route, now - settle - 100, now - settle + 1));
        assert_eq!(waits(route, 1, nearly), [60], "{route:?}");
        // CONTROL: figures on time are asked for once a period.
        let p = route.pace().period_s;
        let on_time = |now: u64| {
            let as_of = (now - route.pace().settle_s) / p * p;
            ok(&dated(route, as_of, as_of + p))
        };
        assert_eq!(waits(route, 4, on_time)[1..], [p, p, p]);
    }
}

/// New figures on time end the back-off: the next failure waits a minute again. Old ones do not.
#[test]
fn a_success_ends_the_back_off() {
    let mut f = figures(with(|_| {}));
    answer(&mut f, Route::Bands, T, Err("down".into()));
    answer(&mut f, Route::Bands, T + 60, Err("down".into()));
    answer(
        &mut f,
        Route::Bands,
        T + 180,
        ok(&fixture_reply(Route::Bands)),
    );
    // Due at nextAsOf + 60; twice still the old figures, then the new ones.
    answer(
        &mut f,
        Route::Bands,
        T + 960,
        ok(&fixture_reply(Route::Bands)),
    );
    answer(
        &mut f,
        Route::Bands,
        T + 1020,
        ok(&fixture_reply(Route::Bands)),
    );
    assert_eq!(next_at(&mut f, Route::Bands, T + 1021), T + 1140);
    f.in_flight = None;
    let mut newer = fixture_reply(Route::Bands);
    newer["asOf"] = json!(T + 900);
    newer["nextAsOf"] = json!(T + 1800);
    answer(&mut f, Route::Bands, T + 1140, ok(&newer));
    answer(&mut f, Route::Bands, T + 1860, ok(&newer));
    answer(&mut f, Route::Bands, T + 1920, Err("down".into()));
    assert_eq!(next_at(&mut f, Route::Bands, T + 1921), T + 2040);
    f.in_flight = None;
    newer["asOf"] = json!(T + 1800);
    newer["nextAsOf"] = json!(T + 2700);
    answer(&mut f, Route::Bands, T + 2040, ok(&newer));
    answer(&mut f, Route::Bands, T + 2760, Err("down".into()));
    assert_eq!(next_at(&mut f, Route::Bands, T + 2761), T + 2820);
}

/// A 429 holds all three routes; a 503 holds its own.
#[test]
fn a_429_holds_every_route_and_a_503_its_own() {
    for (code, others_wait) in [(429, true), (503, false)] {
        let mut f = figures(with(|_| {}));
        answer(&mut f, Route::Bands, T, status(code, "", Some(600)));
        look(&mut f, Route::Dxcc, T + 1);
        assert_eq!(f.next_request(T + 1).is_none(), others_wait, "{code}");
        f.in_flight = None;
        // Switching off and on does not lift it.
        f.configure(Context::default());
        f.configure(with(|_| {}));
        assert_eq!(next_at(&mut f, Route::Bands, T + 2), T + 600, "{code}");
    }
}

/// A 400 is logged once with its reason, and that request is never made again; one that differs is.
#[test]
fn a_400_is_logged_once_and_not_retried_until_its_inputs_change() {
    let mut f = figures(with(|_| {}));
    let refusal = r#"{"why":"field: must be\na field"}"#;
    answer(&mut f, Route::Bands, T, status(400, refusal, None));
    for now in (T..T + 2 * 86_400).step_by(60) {
        let view = look(&mut f, Route::Bands, now);
        assert_eq!((view.phase, view.why), (Phase::None, None));
        assert_eq!(f.next_request(now), None);
    }
    f.configure(Context::default());
    f.configure(with(|_| {}));
    look(&mut f, Route::Bands, T + 3 * 86_400);
    assert_eq!(f.next_request(T + 3 * 86_400), None, "nor after off and on");
    let log = f.take_log_lines();
    assert_eq!(log.len(), 1, "{log:?}");
    assert!(log[0].ends_with("field: must bea field"), "{log:?}");
    f.configure(with(|s| s.mygrid = "JO62".into()));
    look(&mut f, Route::Bands, T + 3 * 86_400);
    assert!(
        f.next_request(T + 3 * 86_400).is_some(),
        "CONTROL: another field"
    );
}

/// The real seconds from an answer to the next request on its path, the box being looked at all the
/// while. The answer comes at `T + 100`; from each `(second, offset)` on, the computer's clock is
/// that far from the right time, and the steady clock runs on.
fn wait_through(route: Route, result: Result<Reply, String>, clock: &[(u64, i64)]) -> u64 {
    RUN_S.set(0);
    let mut f = figures(with(|_| {}));
    f.steady = steady;
    answer(&mut f, route, T + 100, result);
    (1..100)
        .chain((100..4 * 3600).step_by(10))
        .find(|run| {
            RUN_S.set(*run);
            let off = clock.iter().rev().find(|(from, _)| run >= from);
            let now = (T + 100 + run).checked_add_signed(off.map_or(0, |o| o.1));
            look(&mut f, route, now.unwrap());
            f.next_request(now.unwrap()).is_some()
        })
        .expect("a request within four hours")
}

/// ⛔ After any answer its path rests for 60 real seconds, and for all of a 429's or a 503's
/// `Retry-After`, whatever the computer's clock does meanwhile: forward or back, a little or a lot,
/// once or over and over. Nor does a jump make any wait longer than it was.
#[test]
fn no_jump_of_the_clock_brings_a_request_forward_or_holds_it_for_hours() {
    let mut clocks: Vec<Vec<(u64, i64)>> = Vec::new();
    for size in [20, 61, 600, 3000, 3600, 5000, 86_400, 30 * 86_400] {
        for jump in [size, -size] {
            clocks.push(vec![(5, jump)]);
            clocks.push(vec![(5, jump), (10, 0)]);
            clocks.push(vec![(5, jump), (30, -jump), (70, jump), (400, 2 * jump)]);
            clocks.push((1..200).map(|k| (k * 7, jump * k as i64)).collect());
        }
    }
    type Answer = fn(Route) -> Result<Reply, String>;
    let answers: [(&str, u64, Answer); 10] = [
        ("figures", 60, |r| ok(&fixture_reply(r))),
        ("old figures", 60, |r| ok(&dated(r, T - 7200, T - 3600))),
        ("unreadable", 60, |_| status(200, "<html>", None)),
        ("no reply", 60, |_| Err("no network".into())),
        ("500", 60, |_| status(500, "", None)),
        ("503", 60, |_| status(503, "", None)),
        ("503, a short hold", 60, |_| status(503, "", Some(5))),
        ("503, held", 700, |_| status(503, "", Some(700))),
        ("429", 60, |_| status(429, "", None)),
        ("429, held", 3600, |_| status(429, "", Some(3600))),
    ];
    for route in ROUTES {
        for (what, least, answer) in answers {
            let still = wait_through(route, answer(route), &[]);
            assert!(still >= least, "CONTROL: {route:?}, {what}: {still}");
            for clock in &clocks {
                let waited = wait_through(route, answer(route), clock);
                let jumps = &clock[..clock.len().min(4)];
                assert!(waited >= least, "{route:?}, {what}, {jumps:?}: {waited}");
                assert!(waited <= still, "{route:?}, {what}, {jumps:?}: {waited}");
            }
        }
    }
}

/// A 429's hold is on every path, and it too is kept in full through a jump and a switch off and on.
#[test]
fn a_429s_hold_on_the_other_paths_outlasts_a_jump_of_the_clock() {
    for jump in [86_400i64, 5000, -5000, -86_400] {
        RUN_S.set(0);
        let mut f = figures(with(|_| {}));
        f.steady = steady;
        answer(&mut f, Route::Bands, T, status(429, "", Some(3600)));
        f.configure(Context::default());
        f.configure(with(|_| {}));
        for (run, asks) in [(5, false), (3599, false), (3600, true)] {
            RUN_S.set(run);
            let now = (T + run).checked_add_signed(jump).unwrap();
            look(&mut f, Route::Dxcc, now);
            assert_eq!(f.next_request(now).is_some(), asks, "{jump} at {run}");
        }
    }
}

// ---- how old ----

/// Current to `nextAsOf`, aged after it, and gone at 45 minutes (75 for the entities), whether or
/// not a newer reply came.
#[test]
fn figures_age_at_next_as_of_and_go_at_their_limit() {
    for route in ROUTES {
        let body = fixture_reply(route);
        let Pace {
            period_s,
            too_old_s,
            ..
        } = route.pace();
        let mut f = figures(with(|_| {}));
        assert_eq!(look(&mut f, route, T).phase, Phase::Asking);
        let r = f.next_request(T).unwrap();
        assert_eq!(look(&mut f, route, T).phase, Phase::Asking);
        f.done(&r, T, ok(&body));
        for (age, phase) in [
            (0, Phase::Current),
            (period_s - 1, Phase::Current),
            (period_s, Phase::Aged),
            (too_old_s - 1, Phase::Aged),
            (too_old_s, Phase::None),
        ] {
            let view = look(&mut f, route, T + age);
            assert_eq!(view.phase, phase, "{route:?} at {age}");
            assert_eq!(view.reply.is_some(), phase != Phase::None);
        }
        // A reply already that old when it comes is never shown.
        let mut f = figures(with(|_| {}));
        answer(&mut f, route, T + too_old_s, ok(&body));
        assert_eq!(look(&mut f, route, T + too_old_s).phase, Phase::None);
    }
}

/// A clock a day slow cannot keep old figures up: they go 45 minutes (75) after they came, however
/// young the clock says they are, and until then nobody can tell their age.
#[test]
fn figures_go_at_their_limit_after_they_came_on_a_slow_clock() {
    for route in ROUTES {
        let limit = route.pace().too_old_s;
        let start = T - 86_400;
        let mut f = figures(with(|_| {}));
        answer(&mut f, route, start, ok(&fixture_reply(route)));
        let phase = look(&mut f, route, start + limit - 1).phase;
        assert_eq!(phase, Phase::Aged, "CONTROL: {route:?}");
        for after in [limit, 12 * 3600] {
            let view = look(&mut f, route, start + after);
            assert_eq!((view.phase, view.reply), (Phase::None, None), "{route:?}");
        }
        // The same figures sent again are no newer for it.
        answer(&mut f, route, start + limit, ok(&fixture_reply(route)));
        let phase = look(&mut f, route, start + limit + 1).phase;
        assert_eq!(phase, Phase::None, "{route:?}: sent again");
    }
}

thread_local! {
    /// How far [`steady`] has run, in seconds.
    static RUN_S: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

/// A steady clock the test moves.
fn steady(_: u64) -> Instant {
    in_step(RUN_S.get())
}

/// Nor can a clock set back, once or over and over: the limit is counted on a clock nobody can set,
/// from when the figures first came, and the same ones sent again after a pause are no younger.
#[test]
fn a_clock_set_back_does_not_keep_old_figures() {
    for route in ROUTES {
        let limit = route.pace().too_old_s;
        for back in [0, 600, 86_400] {
            RUN_S.set(0);
            let mut f = figures(with(|_| {}));
            f.steady = steady;
            answer(&mut f, route, T + 100, ok(&fixture_reply(route)));
            let now = T + 100 - back;
            RUN_S.set(limit - 1);
            let phase = look(&mut f, route, now).phase;
            // Set back, the clock is behind the date of figures that were good when they came.
            let held = [Phase::Current, Phase::Aged][usize::from(back > 0)];
            assert_eq!(phase, held, "CONTROL: {route:?} {back}");
            RUN_S.set(limit);
            let phase = look(&mut f, route, now).phase;
            assert_eq!(phase, Phase::None, "{route:?} {back}");
            f.configure(Context::default());
            f.configure(with(|_| {}));
            RUN_S.set(limit + 3600);
            answer(&mut f, route, now, ok(&fixture_reply(route)));
            let phase = look(&mut f, route, now).phase;
            assert_eq!(phase, Phase::None, "{route:?} {back}: sent again");
        }
    }
}

/// A computer that slept, its steady clock standing still meanwhile: figures past their limit are
/// gone on waking, and they are asked for again once the minute has been counted awake, however long
/// the rest of the wait was.
#[test]
fn a_wait_ends_by_the_computers_clock_after_a_sleep() {
    for route in ROUTES {
        RUN_S.set(0);
        let mut f = figures(with(|_| {}));
        f.steady = steady;
        answer(&mut f, route, T + 100, ok(&fixture_reply(route)));
        let wake = T + 100 + 8 * 3600;
        for (run, asks) in [(5, false), (59, false), (60, true)] {
            RUN_S.set(run);
            let phase = look(&mut f, route, wake + run).phase;
            assert_eq!(phase, Phase::None, "{route:?}: gone on waking");
            let asked = f.next_request(wake + run).is_some();
            assert_eq!(asked, asks, "{route:?}, {run} s awake");
        }
    }
}

/// The same on a clock a day slow, which makes the figures look young: they are gone on waking, and
/// the same ones sent again are no younger.
#[test]
fn a_slow_clock_does_not_keep_old_figures_over_a_sleep() {
    for route in ROUTES {
        RUN_S.set(0);
        let mut f = figures(with(|_| {}));
        f.steady = steady;
        let start = T - 86_400;
        answer(&mut f, route, start, ok(&fixture_reply(route)));
        let wake = start + 8 * 3600;
        RUN_S.set(100);
        let phase = look(&mut f, route, wake).phase;
        assert_eq!(phase, Phase::None, "{route:?}: gone on waking");
        answer(&mut f, route, wake, ok(&fixture_reply(route)));
        let phase = look(&mut f, route, wake + 1).phase;
        assert_eq!(phase, Phase::None, "{route:?}: sent again");
    }
}

/// On a clock ten days slow every reply's next set looks days off, and still each set is asked for:
/// no good answer puts the next request off for longer than a period and its margins.
#[test]
fn a_clock_days_slow_does_not_hold_the_next_request_for_days() {
    for route in ROUTES {
        let period = route.pace().period_s;
        let mut f = figures(with(|_| {}));
        let mut asked = 0;
        for real in T + 700..T + 700 + 6 * 3600 {
            let now = real - 10 * 86_400;
            look(&mut f, route, now);
            if let Some(r) = f.next_request(now) {
                asked += 1;
                let as_of = (real - 20) / period * period;
                f.done(&r, now, ok(&dated(route, as_of, as_of + period)));
            }
        }
        assert!(asked >= 5, "{route:?}: {asked} in six hours");
    }
}

/// A reply whose date or next set cannot be right is never called current, however long it is held,
/// and the figures after it come when they would have come after a good one. A computer clock up to
/// five minutes slow still sees good figures as current.
#[test]
fn a_reply_with_a_wrong_date_is_aged_and_delays_nothing() {
    for route in ROUTES {
        let p = route.pace().period_s;
        // Asked for in the middle of a period, so that a whole period's wait would show.
        let came = T + p / 2;
        let next = T + p + route.pace().settle_s;
        let wrong = [
            ("301 s ahead", came + 301, came + 301 + p),
            ("600 s ahead", came + 600, came + 600 + p),
            ("1000 s ahead", came + 1000, came + 1000 + p),
            ("just past the next set", T + p + 20, T + 2 * p + 20),
            ("a day ahead", T + 86_400, T + 86_400 + p),
            ("ten years ahead", T + 315_360_000, T + 315_360_000 + p),
            ("the end of time", u64::MAX - 1, u64::MAX),
            ("a next set one second late", T, T + p + 1),
            ("a next set far off", T, T + 9_000_000),
        ];
        for (what, as_of, next_as_of) in wrong {
            let mut f = figures(with(|_| {}));
            answer(&mut f, route, came, ok(&dated(route, as_of, next_as_of)));
            for now in came..next {
                let view = look(&mut f, route, now);
                assert_eq!(view.phase, Phase::Aged, "{route:?}, {what}");
                assert!(view.reply.is_some());
            }
            assert_eq!(next_at(&mut f, route, came + 1), next, "{route:?}, {what}");
            f.in_flight = None;
            // The same again is no better, though the clock has come nearer to its date.
            answer(&mut f, route, next, ok(&dated(route, as_of, next_as_of)));
            assert_eq!(look(&mut f, route, next).phase, Phase::Aged, "{what}");
            let again = next_at(&mut f, route, next + 1);
            f.in_flight = None;
            answer(&mut f, route, again, ok(&dated(route, T + p, T + 2 * p)));
            let view = look(&mut f, route, again);
            assert_eq!(view.phase, Phase::Current, "{route:?}, {what}");
            assert_eq!(view.reply.unwrap()["asOf"], json!(T + p), "{what}");
            // Nor does a wrong one then take the good one's place.
            let later = next_at(&mut f, route, again + 1);
            assert_eq!(later, next + p, "{route:?}, {what}");
        }
        // The same set with its next time put right is good.
        let mut f = figures(with(|_| {}));
        answer(&mut f, route, T + 100, ok(&dated(route, T, T + p + 1)));
        let r = request(route, "EN", Some("20m")).unwrap();
        f.in_flight = Some(r.clone());
        f.done(&r, T + 200, ok(&dated(route, T, T + p)));
        assert_eq!(look(&mut f, route, T + 200).phase, Phase::Current);
        // And a wrong one does not take the place of good figures that are still current.
        f.in_flight = Some(r.clone());
        f.done(&r, T + 300, ok(&dated(route, T + 86_400, T + 86_400 + p)));
        let view = look(&mut f, route, T + 301);
        assert_eq!(view.phase, Phase::Current, "{route:?}");
        assert_eq!(view.reply.unwrap()["asOf"], json!(T), "{route:?}");
        // CONTROL: a clock up to five minutes slow, good figures fresh from the server.
        for slow in [0, 30, 120, 300] {
            let mut f = figures(with(|_| {}));
            answer(&mut f, route, T - slow, ok(&fixture_reply(route)));
            let phase = look(&mut f, route, T - slow).phase;
            assert_eq!(phase, Phase::Current, "{route:?}, {slow} s slow");
        }
    }
}

/// No notice, opening or closing, comes from figures whose next set is overdue by more than the
/// settle and the longest spread, nor from a reply whose age its own dates leave unknown.
#[test]
fn no_notice_comes_from_figures_whose_next_set_is_overdue() {
    let closing = |at: u64| out(at, &[("JO", "20m", Some(true), Some(0.1))]);
    let opening = |at: u64| out(at, &[("JO", "20m", Some(false), Some(0.9))]);
    for (age, made) in [
        (20, 1),
        (900, 1),
        (980, 1),
        (981, 0),
        (1000, 0),
        (1800, 0),
        (2600, 0),
        (2699, 0),
    ] {
        let mut f = noticing(|_| {});
        answer(&mut f, Route::Bands, T + age, ok(&closing(T)));
        assert_eq!(f.notices(0).len(), made, "closing, {age} s old");
        // The second of two in a row is the one that is old.
        let mut f = noticing(|_| {});
        answer(&mut f, Route::Bands, T + 20, ok(&opening(T)));
        let now = T + 900 + age.max(60);
        answer(&mut f, Route::Bands, now, ok(&opening(T + 900)));
        assert_eq!(f.notices(0).len(), made, "opening, {age} s old");
        if made == 0 {
            // It has no part in the rule: the next on time is the first of a new run.
            let next = T + 900 * (now - T).div_ceil(900);
            for (k, made) in [(1, 0), (2, 1)] {
                let at = next + 900 * k;
                answer(&mut f, Route::Bands, at + 60, ok(&opening(at)));
                assert_eq!(f.notices(0).len(), made, "{age}: {k} after");
            }
        }
    }
    for (as_of, next) in [(T + 1000, T + 1900), (T - 1800, T + 9_000_000)] {
        let mut body = closing(as_of);
        body["nextAsOf"] = json!(next);
        let mut f = noticing(|_| {});
        answer(&mut f, Route::Bands, T + 100, ok(&body));
        assert!(f.notices(0).is_empty(), "{as_of} to {next}");
    }
}

/// One reply dated far ahead does not hold its place, or the notices, against the next good one.
#[test]
fn a_reply_dated_ahead_gives_way_to_the_next() {
    let shut = |at: u64| out(at, &[("JO", "20m", Some(false), Some(0.9))]);
    for ahead in [1800, 86_400, 10 * 365 * 86_400] {
        let mut f = noticing(|_| {});
        answer(&mut f, Route::Bands, T + 100, ok(&shut(T + ahead)));
        let first = next_at(&mut f, Route::Bands, T + 101);
        f.in_flight = None;
        let at = first / 900 * 900;
        answer(&mut f, Route::Bands, first, ok(&shut(at)));
        let view = look(&mut f, Route::Bands, first);
        assert_eq!(view.reply.unwrap()["asOf"], json!(at), "{ahead}");
        // New figures, so the next are asked for at their own time.
        let next = next_at(&mut f, Route::Bands, first + 1);
        f.in_flight = None;
        assert_eq!(next, at + 960, "{ahead}");
        // The rule started afresh: the good reply was its first, and the next makes two.
        assert!(f.notices(0).is_empty(), "{ahead}");
        answer(&mut f, Route::Bands, next, ok(&shut(at + 900)));
        assert_eq!(f.notices(0).len(), 1, "{ahead}");
    }
}

/// A computer clock wrong either way, then put right: the figures come back within a period and
/// the same reply read again never makes a second notice (the hour's memory set aside).
#[test]
fn a_wrong_clock_put_right_neither_repeats_a_notice_nor_loses_the_figures() {
    for off in [
        -30 * 86_400i64,
        -86_400,
        -7200,
        -600,
        600,
        7200,
        86_400,
        30 * 86_400,
    ] {
        let right = T + 5 * 900 + 450;
        let mut f = noticing(|_| {});
        f.steady = steady;
        let mut given = 0;
        let mut sent_after = Vec::new();
        for real in (T + 100..T + 3 * 3600).step_by(5) {
            RUN_S.set(real - T);
            let now = if real < right {
                real.checked_add_signed(off).unwrap()
            } else {
                real
            };
            look(&mut f, Route::Bands, now);
            if let Some(r) = f.next_request(now) {
                f.given.clear();
                let as_of = (real - 20) / 900 * 900;
                // Closing once, and then for ever about to: one notice, whatever is asked twice.
                let body = out(as_of, &[("JO", "20m", Some(true), Some(0.1))]);
                f.done(&r, now, ok(&body));
                if real >= right {
                    sent_after.push(real);
                }
            }
            if real == right - 5 {
                given = f.notices(0).len();
                // Further off, and by this clock every reply is dated ahead or overdue.
                assert_eq!(given, usize::from(off.abs() == 600), "{off}");
            }
            if real > right + 2 * 900 {
                let view = look(&mut f, Route::Bands, now);
                assert_ne!(view.phase, Phase::None, "{off} at {}", real - T);
            }
        }
        assert!(sent_after.windows(2).all(|w| w[1] - w[0] >= 60), "{off}");
        // A clock put right can skip a set, which starts the rule afresh: at most one more.
        assert!(f.notices(0).len() <= given + 1, "{off}");
    }
    // The same figures on both sides of the correction are one reply. From a clock a day slow they
    // are doubtful, and stay so.
    for (start, made) in [(T - 86_400, 0), (T - 200, 1), (T + 100, 1)] {
        let closing = out(T, &[("JO", "20m", Some(true), Some(0.1))]);
        let mut f = noticing(|_| {});
        answer(&mut f, Route::Bands, start, ok(&closing));
        f.given.clear();
        for now in [start + 980, T + 1400] {
            look(&mut f, Route::Bands, now);
            if let Some(r) = f.next_request(now) {
                f.done(&r, now, ok(&closing));
            }
        }
        assert_eq!(f.notices(0).len(), made);
    }
}

/// Figures stay, with their age, while newer ones cannot be had; the 503's own words show only
/// once there is nothing else to show.
#[test]
fn a_503s_reason_shows_when_there_are_no_figures() {
    let refusal = r#"{"why":"figures are being built","asOf":null}"#;
    let mut f = figures(with(|_| {}));
    answer(&mut f, Route::Bands, T, ok(&fixture_reply(Route::Bands)));
    answer(
        &mut f,
        Route::Bands,
        T + 960,
        status(503, refusal, Some(60)),
    );
    let view = look(&mut f, Route::Bands, T + 961);
    assert_eq!((view.phase, view.why), (Phase::Aged, None));
    let view = look(&mut f, Route::Bands, T + 2700);
    assert_eq!(view.phase, Phase::None);
    assert_eq!(view.why.as_deref(), Some("figures are being built"));
    // No network has no words of its own.
    let mut f = figures(with(|_| {}));
    answer(&mut f, Route::Bands, T, Err("no network".into()));
    let view = look(&mut f, Route::Bands, T + 1);
    assert_eq!((view.phase, view.why), (Phase::None, None));
}

// ---- what a reply means ----

/// The reply goes on as received, its credit byte for byte and every null still a null.
#[test]
fn a_reply_is_handed_on_as_received() {
    for route in ROUTES {
        let sent = fixture_reply(route);
        let mut f = figures(with(|_| {}));
        answer(&mut f, route, T, ok(&sent));
        let view = look(&mut f, route, T);
        assert_eq!(view.phase, Phase::Current);
        let got = view.reply.unwrap();
        assert_eq!(got, sent);
        assert_eq!(got["attribution"].as_str(), sent["attribution"].as_str());
    }
}

/// Every null the server may send is read and passed on; none of them is a notice.
#[test]
fn every_null_is_an_answer() {
    let cases: [(Route, &str, Value); 10] = [
        (Route::Bands, "/regions/0/out/0/open", Value::Null),
        (Route::Bands, "/regions/0/out/0/next", Value::Null),
        (Route::Bands, "/regions/0/best", Value::Null),
        (Route::Bands, "/regions/0/highest", Value::Null),
        (Route::Dxcc, "/entities/0/bands/0/heard", Value::Null),
        (Route::Dxcc, "/entities/0/bands/0/next", Value::Null),
        (Route::Dxcc, "/entities/0/name", Value::Null),
        (Route::Dxcc, "/nextWhy", json!("withheld by the server")),
        (Route::Reach, "/fields/1/chance", Value::Null),
        (Route::Reach, "/fields/1/receivers", Value::Null),
    ];
    for (route, at, value) in cases {
        let mut body = fixture_reply(route);
        *body.pointer_mut(at).unwrap() = value;
        let mut f = figures(with(|s| s.osn.notices = true));
        f.ctx.notices = route == Route::Bands;
        answer(&mut f, route, T, ok(&body));
        let view = look(&mut f, route, T);
        assert_eq!(
            (view.phase, view.reply),
            (Phase::Current, Some(body)),
            "{at}"
        );
        assert!(f.notices(0).is_empty(), "{at}");
    }
    // The hour was not measured: an answer, and no entities in it.
    let mut body = fixture_reply(Route::Dxcc);
    body["measured"] = json!(false);
    body["entities"] = json!([]);
    let mut f = figures(with(|_| {}));
    answer(&mut f, Route::Dxcc, T, ok(&body));
    assert_eq!(look(&mut f, Route::Dxcc, T).reply, Some(body));
}

/// An empty list is no figures, never an empty set of figures, and takes the older ones away. The
/// next request still waits for the next figures.
#[test]
fn an_empty_list_is_no_figures() {
    for (route, list) in [
        (Route::Bands, "regions"),
        (Route::Dxcc, "entities"),
        (Route::Reach, "fields"),
    ] {
        let period = route.pace().period_s;
        let mut f = figures(with(|_| {}));
        answer(&mut f, route, T, ok(&fixture_reply(route)));
        assert_eq!(look(&mut f, route, T).phase, Phase::Current, "CONTROL");
        let mut body = fixture_reply(route);
        body["asOf"] = json!(T + period);
        body["nextAsOf"] = json!(T + 2 * period);
        body[list] = json!([]);
        let due = next_at(&mut f, route, T + 1);
        f.in_flight = None;
        answer(&mut f, route, due, ok(&body));
        let view = look(&mut f, route, due);
        assert_eq!(
            (view.phase, view.reply, view.why),
            (Phase::None, None, None)
        );
        let next = T + 2 * period + route.pace().settle_s;
        assert_eq!(next_at(&mut f, route, due + 1), next);
    }
}

/// A shape this build does not know is no figures: logged once, asked again only when the next
/// figures are due, and what was held before is left to age.
#[test]
fn a_reply_that_cannot_be_read_is_no_figures() {
    let bad: [(Route, &str, Value); 11] = [
        (Route::Bands, "/v", json!(2)),
        (Route::Dxcc, "/v", json!(2)),
        (Route::Reach, "/v", json!(2)),
        (Route::Bands, "/attribution", json!(" ")),
        (Route::Bands, "/nextAsOf", json!(T)),
        (Route::Bands, "/field", json!("JO")),
        (Route::Reach, "/band", json!("15m")),
        (Route::Reach, "/fields/1/chance", json!(54)),
        (Route::Dxcc, "/entities/0/bands/0/next", json!(-0.1)),
        (Route::Bands, "/regions/0/out/0/open", json!("yes")),
        (Route::Dxcc, "/entities", json!({})),
    ];
    for (route, at, value) in bad {
        let mut body = fixture_reply(route);
        *body.pointer_mut(at).unwrap() = value;
        let mut f = figures(with(|_| {}));
        answer(&mut f, route, T, ok(&body));
        assert_eq!(look(&mut f, route, T).phase, Phase::None, "{at}");
        let again = next_at(&mut f, route, T + 1);
        assert_eq!(again, T + route.pace().period_s, "{at}");
        f.in_flight = None;
        answer(&mut f, route, again, ok(&body));
        assert_eq!(f.take_log_lines().len(), 1, "{at}: once");
    }
    let waited = waits(Route::Bands, 2, |_| status(200, "<html>", None));
    assert_eq!(waited, [900, 900]);
    // CONTROL: a key this build does not know is let through.
    let mut body = fixture_reply(Route::Bands);
    body["more"] = json!(1);
    let mut f = figures(with(|_| {}));
    answer(&mut f, Route::Bands, T, ok(&body));
    assert_eq!(look(&mut f, Route::Bands, T).reply, Some(body));
}

#[test]
fn one_log_line_per_change_of_state_and_none_names_the_station() {
    let mut f = figures(with(|_| {}));
    let mut now = T;
    for result in [
        Err("down".to_string()),
        Err("down".to_string()),
        status(503, "", None),
        status(503, "", None),
        ok(&fixture_reply(Route::Bands)),
    ] {
        answer(&mut f, Route::Bands, now, result);
        now += 900;
    }
    let log = f.take_log_lines();
    assert_eq!(log.len(), 3, "{log:?}");
    assert!(log
        .iter()
        .all(|l| !l.contains("W9XYZ") && !l.contains("EN5")));
    assert!(f.take_log_lines().is_empty());
}

// ---- the notices ----

/// `bands/now` at `as_of` with these outbound figures, `(area, band, open, next)`.
fn out(as_of: u64, figures: &[(&str, &str, Option<bool>, Option<f64>)]) -> Value {
    let regions: Vec<Value> = figures
        .iter()
        .map(|(area, band, open, next)| {
            let entry = json!({"band": band, "open": open, "next": next, "usual": 0, "days": 0});
            // The inbound side always reads as a closing about to happen: it must never count.
            let inbound = json!({"band": band, "open": true, "next": 0.01, "usual": 0, "days": 0});
            json!({"field": area, "out": [entry], "in": [inbound], "best": null, "highest": null})
        })
        .collect();
    let mut body = fixture_reply(Route::Bands);
    body["asOf"] = json!(as_of);
    body["nextAsOf"] = json!(as_of + 900);
    body["regions"] = json!(regions);
    body
}

fn noticing(change: Change) -> Figures {
    figures(with(|s| {
        s.osn.notices = true;
        change(s);
    }))
}

/// Gives the rule one reply, 100 seconds after its `asOf`, and returns the notices it made.
fn feed(f: &mut Figures, body: &Value) -> Vec<Notice> {
    let before = f.last_id;
    let now = body["asOf"].as_u64().unwrap() + 100;
    let r = f.next_request(now).expect("the notices ask");
    f.done(&r, now, ok(body));
    f.notices(before)
}

/// Runs JO on 20 m through `steps`, one reply every 15 minutes, and says which made a notice.
fn run(steps: &[(Option<bool>, Option<f64>)]) -> Vec<(usize, NoticeKind)> {
    let mut f = noticing(|_| {});
    let mut made = Vec::new();
    for (i, (open, next)) in steps.iter().enumerate() {
        // The hour's memory is a rule of its own, tested below.
        f.given.clear();
        let body = out(T + 900 * i as u64, &[("JO", "20m", *open, *next)]);
        made.extend(feed(&mut f, &body).into_iter().map(|n| (i, n.kind)));
    }
    made
}

#[test]
fn the_notice_rules_thresholds_and_re_arming() {
    use NoticeKind::{Closing, Opening};
    let shut = |next: f64| (Some(false), Some(next));
    let open = |next: f64| (Some(true), Some(next));
    // Opening: 0.70, twice in a row.
    assert_eq!(run(&[shut(0.70), shut(0.70)]), [(1, Opening)]);
    assert_eq!(run(&[shut(0.70)]), []);
    assert_eq!(run(&[shut(0.69), shut(0.69), shut(0.69)]), []);
    assert_eq!(run(&[shut(0.9), shut(0.69), shut(0.9)]), [], "in a row");
    // Not repeated until the chance falls under 0.60, or the band has been open.
    assert_eq!(run(&[shut(0.9); 5]), [(1, Opening)]);
    let dip = |to: f64| run(&[shut(0.9), shut(0.9), shut(to), shut(0.9), shut(0.9)]);
    assert_eq!(dip(0.60), [(1, Opening)]);
    assert_eq!(dip(0.59), [(1, Opening), (4, Opening)]);
    assert_eq!(
        run(&[shut(0.9), shut(0.9), open(0.9), shut(0.9), shut(0.9)]),
        [(1, Opening), (4, Opening)]
    );
    // Closing: 0.15, once.
    assert_eq!(run(&[open(0.15)]), [(0, Closing)]);
    assert_eq!(run(&[open(0.16)]), []);
    // Not repeated until the chance rises over 0.25, or the band has been closed.
    assert_eq!(run(&[open(0.1); 4]), [(0, Closing)]);
    assert_eq!(run(&[open(0.1), open(0.25), open(0.1)]), [(0, Closing)]);
    assert_eq!(
        run(&[open(0.1), open(0.26), open(0.1)]),
        [(0, Closing), (2, Closing)]
    );
    assert_eq!(
        run(&[open(0.1), shut(0.1), open(0.1)]),
        [(0, Closing), (2, Closing)]
    );
    // A null says nothing, and breaks a run of two.
    let (no_open, no_next) = ((None, Some(0.9)), (Some(false), None));
    assert_eq!(run(&[shut(0.9), no_open, shut(0.9)]), []);
    assert_eq!(run(&[shut(0.9), no_next, shut(0.9)]), []);
    assert_eq!(run(&[(None, None), (Some(true), None)]), []);
}

/// A reply that does not follow the last by exactly 900 seconds starts afresh, and one that is not
/// newer is not read at all.
#[test]
fn a_gap_resets_the_rule_and_an_old_reply_is_ignored() {
    let body = |at: u64| out(at, &[("JO", "20m", Some(false), Some(0.9))]);
    let mut f = noticing(|_| {});
    assert!(feed(&mut f, &body(T)).is_empty());
    assert!(feed(&mut f, &body(T + 1800)).is_empty(), "a missed reply");
    assert_eq!(feed(&mut f, &body(T + 2700)).len(), 1, "CONTROL: in step");
    let mut f = noticing(|_| {});
    feed(&mut f, &body(T));
    // The same figures again, when the new ones were due: not a second reply in a row.
    for now in [T + 960, T + 1020] {
        let r = f.next_request(now).unwrap();
        f.done(&r, now, ok(&body(T)));
    }
    assert!(f.notices(0).is_empty());
    let r = f.next_request(T + 1140).unwrap();
    f.done(&r, T + 1140, ok(&body(T + 900)));
    assert_eq!(f.notices(0).len(), 1, "CONTROL: the next figures are");
    // Nor does reading it twice arm the rule again (the hour's memory set aside).
    let mut f = noticing(|_| {});
    let closing = out(T, &[("JO", "20m", Some(true), Some(0.1))]);
    for now in [T + 100, T + 960] {
        f.given.clear();
        let r = f.next_request(now).unwrap();
        f.done(&r, now, ok(&closing));
    }
    assert_eq!(f.notices(0).len(), 1);
    // A pause, the notices switched off, and another field each start afresh.
    let resets: [Context; 3] = [
        Context::default(),
        with(|s| s.osn.notices = false),
        with(|s| {
            s.osn.notices = true;
            s.mygrid = "FN42".into();
        }),
    ];
    for other in resets {
        let mut f = noticing(|_| {});
        feed(&mut f, &body(T));
        f.configure(other);
        f.configure(with(|s| s.osn.notices = true));
        assert!(feed(&mut f, &body(T + 900)).is_empty());
    }
}

/// Two replies in a row both name the area and the band: one that leaves either out, or lists
/// nothing, breaks the run. One reply counts once, however often it lists the pair.
#[test]
fn a_reply_that_leaves_an_area_out_breaks_the_run_and_one_counts_once() {
    const SHUT: (Option<bool>, Option<f64>) = (Some(false), Some(0.9));
    let with_jo = |at: u64| out(at, &[("JO", "20m", SHUT.0, SHUT.1)]);
    let gaps = [
        out(T + 900, &[]),
        out(T + 900, &[("PM", "20m", SHUT.0, SHUT.1)]),
        out(T + 900, &[("JO", "15m", SHUT.0, SHUT.1)]),
    ];
    for gap in gaps {
        let mut f = noticing(|_| {});
        feed(&mut f, &with_jo(T));
        assert!(feed(&mut f, &gap).is_empty());
        assert!(feed(&mut f, &with_jo(T + 1800)).is_empty(), "{gap}");
        let made = feed(&mut f, &with_jo(T + 2700));
        assert_eq!(made.len(), 1, "CONTROL: two in a row");
    }
    let twice = |at: u64| out(at, &[("JO", "20m", SHUT.0, SHUT.1); 2]);
    let mut f = noticing(|_| {});
    assert!(feed(&mut f, &twice(T)).is_empty(), "one reply");
    let made = feed(&mut f, &twice(T + 900));
    assert_eq!(made.len(), 1, "CONTROL: two replies");
    assert_eq!(made[0].areas, ["JO"]);
}

/// One notice per band and kind, naming its areas; the chance only where it is one area's.
#[test]
fn notices_are_grouped_by_band_and_kind() {
    let at = |t: u64| {
        out(
            t,
            &[
                ("GG", "15m", Some(false), Some(0.8)),
                ("JO", "20m", Some(false), Some(0.74)),
                ("JO", "15m", Some(false), Some(0.9)),
                ("PM", "20m", Some(true), Some(0.12)),
                ("QF", "20m", Some(true), Some(0.5)),
                ("AA", "20m", Some(true), Some(0.1)),
            ],
        )
    };
    let mut f = noticing(|_| {});
    let closing = feed(&mut f, &at(T));
    let notice = |id, at, kind, band, areas: &[&str], pct| Notice {
        id,
        at,
        kind,
        band,
        areas: areas.iter().map(|a| a.to_string()).collect(),
        pct,
    };
    assert_eq!(
        closing,
        [notice(
            1,
            T + 100,
            NoticeKind::Closing,
            "20m",
            &["PM"],
            Some(12)
        )]
    );
    let opening = feed(&mut f, &at(T + 900));
    let now = T + 1000;
    assert_eq!(
        opening,
        [
            notice(2, now, NoticeKind::Opening, "20m", &["JO"], Some(74)),
            notice(3, now, NoticeKind::Opening, "15m", &["GG", "JO"], None),
        ],
        "AA is not watched"
    );
    assert_eq!(f.notices(0).len(), 3);
    assert_eq!(f.notices(2), opening[1..]);
    f.configure(Context::default());
    assert!(f.notices(0).is_empty(), "gone with the gate");
}

/// Openings on My bands alone and closings on the radio's band alone. A notice left out changes
/// nothing in the rule: it does not come later when the band is shown or the radio moves there.
#[test]
fn openings_keep_to_my_bands_and_closings_to_the_radios_band() {
    let opens = |t: u64| out(t, &[("JO", "15m", Some(false), Some(0.9))]);
    let closes = |t: u64| out(t, &[("JO", "15m", Some(true), Some(0.1))]);
    for (hidden, made) in [(true, 0), (false, 1)] {
        let mut f = noticing(|s| s.hidden_bands = vec!["15m".into()]);
        if !hidden {
            f = noticing(|_| {});
        }
        feed(&mut f, &opens(T));
        assert_eq!(
            feed(&mut f, &opens(T + 900)).len(),
            made,
            "hidden: {hidden}"
        );
        f.configure(with(|s| s.osn.notices = true));
        assert!(feed(&mut f, &opens(T + 1800)).is_empty(), "nor later");
    }
    let mut f = noticing(|_| {});
    assert!(feed(&mut f, &closes(T)).is_empty(), "the radio is on 20 m");
    let on_15 = |s: &mut Settings| {
        s.osn.notices = true;
        s.band = "15m".into();
    };
    f.configure(with(on_15));
    assert!(feed(&mut f, &closes(T + 900)).is_empty(), "nor later");
    let mut f = figures(with(on_15));
    assert_eq!(feed(&mut f, &closes(T)).len(), 1, "CONTROL: on 15 m");
}

/// The same notice is not given twice within an hour, across a pause, a missed reply and a
/// restart; another kind, area or band is its own, and so is the same one an hour on.
#[test]
fn a_notice_is_not_repeated_within_the_hour_even_after_a_restart() {
    let closes = |t: u64, area: &str| out(t, &[(area, "20m", Some(true), Some(0.1))]);
    let mut f = noticing(|_| {});
    assert_eq!(f.take_given_to_save(T), None, "nothing given");
    assert_eq!(feed(&mut f, &closes(T, "JO")).len(), 1);
    let saved = f.take_given_to_save(T + 100).expect("a file to write");
    assert_eq!(f.take_given_to_save(T + 100), None, "once");
    assert_eq!(
        serde_json::from_str::<Value>(&saved).unwrap(),
        json!([{"kind": "closing", "area": "JO", "band": "20m", "at": T + 100}]),
        "areas, bands and times only"
    );
    // A missed reply re-arms the rule.
    assert!(feed(&mut f, &closes(T + 1800, "JO")).is_empty());
    let restarted = || {
        let mut f = noticing(|_| {});
        f.load_given(&saved);
        f
    };
    assert!(feed(&mut restarted(), &closes(T + 2700, "JO")).is_empty());
    assert_eq!(feed(&mut restarted(), &closes(T + 2700, "PM")).len(), 1);
    assert_eq!(feed(&mut restarted(), &closes(T + 3600, "JO")).len(), 1);
    assert_eq!(
        feed(&mut noticing(|_| {}), &closes(T + 2700, "JO")).len(),
        1,
        "CONTROL: without the file"
    );
    // Each write keeps the last hour's alone, and a file that cannot be read is an empty one.
    let mut f = restarted();
    f.load_given("not json");
    feed(&mut f, &closes(T + 4500, "PM"));
    let saved = f.take_given_to_save(T + 4600).unwrap();
    assert!(saved.contains("PM") && !saved.contains("JO"), "{saved}");
}

/// The default watch list is the fields of the DX regions' anchor points, less the operator's own;
/// the operator's list is theirs.
#[test]
fn the_default_watch_list_is_the_regions_anchor_fields() {
    let source = include_str!("../../../propagation/src/pathday.rs");
    let table = source
        .split_once("pub const PATH_REGIONS: [PathRegion; 11] = [")
        .and_then(|(_, rest)| rest.split_once("\n];"))
        .expect("the regions' table")
        .0;
    let values = |name: &str| -> Vec<f64> {
        table
            .lines()
            .filter_map(|l| l.trim().strip_prefix(name)?.strip_suffix(',')?.parse().ok())
            .collect()
    };
    let letter = |n: f64| char::from(b'A' + n as u8);
    let fields: Vec<String> = values("lon: ")
        .iter()
        .zip(values("lat: "))
        .map(|(lon, lat)| {
            let (x, y) = ((lon + 180.0) / 20.0, (lat + 90.0) / 10.0);
            format!("{}{}", letter(x), letter(y))
        })
        .collect();
    assert_eq!(fields, DEFAULT_WATCH);
    let state = figures(with(|s| s.mygrid = "JO62".into()).with_north_america(true)).state();
    assert!(state.watch_is_default);
    assert_eq!(state.watch, DEFAULT_WATCH[1..], "less their own");
    let mine = figures(with(|s| s.osn.watch_fields = Some(vec!["AA".into()]))).state();
    assert_eq!(
        (mine.watch, mine.watch_is_default),
        (vec!["AA".into()], false)
    );
}

/// The notices watch the operator's own list once they changed it (`settings.osn.watchFields`, which
/// a box's star writes): an area on it gives one, and one of the default ten left off gives none.
/// CONTROL: the default list gives the other.
#[test]
fn the_notices_watch_the_list_in_the_settings() {
    let opening = |mut f: Figures| {
        let both = [
            ("JO", "20m", Some(false), Some(0.8)),
            ("CM", "20m", Some(false), Some(0.8)),
        ];
        feed(&mut f, &out(T, &both));
        let notices = feed(&mut f, &out(T + 900, &both));
        notices
            .into_iter()
            .flat_map(|n| n.areas)
            .collect::<Vec<_>>()
    };
    assert_eq!(opening(noticing(|_| {})), ["JO"], "CONTROL");
    let mine = noticing(|s| s.osn.watch_fields = Some(vec!["CM".into()]));
    assert_eq!(opening(mine), ["CM"]);
}

// ---- the surface ----

/// The names the screens are built on.
#[test]
fn the_surfaces_read_the_agreed_shapes() {
    let mut f = noticing(|_| {});
    assert_eq!(
        serde_json::to_value(f.state()).unwrap(),
        json!({"gate": "on", "field": "EN", "notices": true,
               "watch": ["JO", "PM", "QF", "RH", "GG", "KI", "FK", "LL", "ML", "GC"],
               "watchIsDefault": true, "northAmerica": false})
    );
    assert_eq!(
        serde_json::to_value(look(&mut f, Route::Bands, T)).unwrap(),
        json!({"gate": "on", "phase": "asking", "reply": null, "why": null})
    );
    let body = out(T, &[("JO", "20m", Some(true), Some(0.1))]);
    let made = feed(&mut f, &body);
    assert_eq!(
        serde_json::to_value(made).unwrap(),
        json!([{"id": 1, "at": T + 100, "kind": "closing", "band": "20m", "areas": ["JO"], "pct": 10}])
    );
    let words = |v: Vec<Value>| json!(v);
    assert_eq!(
        words(
            [Gate::Off, Gate::NotInUse, Gate::Paused]
                .map(|g| json!(g))
                .to_vec()
        ),
        json!(["off", "notInUse", "paused"])
    );
    assert_eq!(
        words(
            [Phase::Current, Phase::Aged, Phase::None]
                .map(|p| json!(p))
                .to_vec()
        ),
        json!(["current", "aged", "none"])
    );
}

/// ⛔ These figures change no band, frequency, list or transmission: the module uses nothing of
/// Nexus but the settings, the OSN rules and itself, and the engine does not know it.
#[test]
fn the_module_reaches_nothing_that_tunes_or_transmits() {
    let used = |source: &str| -> HashSet<String> {
        source
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
            .flat_map(|l| l.split("crate::").skip(1))
            .map(|rest| {
                let end = rest.find(|c: char| !(c.is_alphanumeric() || c == '_'));
                rest[..end.unwrap_or(rest.len())].to_string()
            })
            .collect()
    };
    let expected: HashSet<String> = ["osn", "settings"].map(String::from).into();
    let source = include_str!("../osn_figures.rs");
    assert_eq!(used(source), expected);
    assert!(!source.contains("super::"));
    let engine = include_str!("../engine.rs");
    assert!(
        used(engine).contains("osn"),
        "CONTROL: the scan finds a use"
    );
    assert!(!engine.contains("osn_figures"));
}

// ---- one pass ----

/// The server's stand-in: every address asked for, each answered with the fixture's reply.
#[derive(Default)]
struct Canned {
    asked: RefCell<Vec<String>>,
}

/// Its settings are the ones the test gave the figures.
impl Getter for Canned {
    fn take_present(&self, _: &Mutex<Figures>) -> bool {
        true
    }
    fn get(&self, _: Leave, url: &str) -> Result<Reply, String> {
        self.asked.borrow_mut().push(url.to_string());
        let route = match url {
            u if u.contains("/v0/bands/now?") => Route::Bands,
            u if u.contains("/v0/dxcc/next?") => Route::Dxcc,
            _ => Route::Reach,
        };
        ok(&fixture_reply(route))
    }
}

#[test]
fn a_pass_asks_the_server_and_takes_its_answer() {
    let m = Mutex::new(figures(with(|_| {})));
    let getter = Canned::default();
    assert!(!pass(&m, &getter, "https://test.example", || T));
    look(&mut lock(&m), Route::Reach, T);
    assert!(pass(&m, &getter, "https://test.example", || T));
    assert_eq!(
        getter.asked.into_inner(),
        ["https://test.example/v0/reach?square=EN&band=20m"]
    );
    assert_eq!(look(&mut lock(&m), Route::Reach, T).phase, Phase::Current);
}

/// Settings says of the band figures that a callsign the network does not take leaves them alone,
/// and, on a status line with nothing to report, that they are not counted there. So both are held:
/// they are asked for under such a callsign, in CW, where no score is, and before anything was
/// decoded, and none of it reaches the line. If they ever stop, those sentences change
/// (`osn.settings.status.notAmateur` and `.none`).
#[test]
fn a_refused_callsign_or_a_silent_status_line_does_not_stop_them() {
    for (call, mode, refused) in [
        ("W9XYZ1", "FT8", true),
        ("W9XYZ", "CW", false),
        ("W9XYZ", "FT8", false),
    ] {
        let mut s = station();
        s.mycall = call.into();
        let mut o = crate::osn::Osn::new("1.2.3");
        o.configure(crate::osn::Context {
            switches: s.osn_switches(false),
            call: s.mycall.clone(),
            grid: s.mygrid.clone(),
            band: Some("20m".into()),
            mode: mode.into(),
            ..Default::default()
        });
        assert_eq!(o.stopped_for().is_some(), refused, "{call} {mode}");
        assert_eq!(o.status_line().is_empty(), !refused, "{call} {mode}");
        assert!(o.score_request(T).is_none(), "{call} {mode}: no score");

        let m = Mutex::new(figures(Context::from_settings(&s, false)));
        for route in ROUTES {
            look(&mut lock(&m), route, T);
        }
        let getter = Canned::default();
        for now in [T, T + 1, T + 2] {
            pass(&m, &getter, "", || now);
        }
        let mut asked = getter.asked.into_inner();
        asked.sort();
        assert_eq!(
            asked,
            [
                "/v0/bands/now?field=EN",
                "/v0/dxcc/next?field=EN",
                "/v0/reach?square=EN&band=20m"
            ],
            "{call} {mode}"
        );
    }
}
