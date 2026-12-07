//! The Open Spotting Network client contract, held against `tests/fixtures/osn/contract.json`.
//!
//! That file states, from the OSN repository at the commit it records, what the trial server
//! takes (routes, fields, limits) and how the reference client paces itself. These tests hold
//! every request Nexus builds to it: each body must pass the server's checks as the file states
//! them, and Nexus's limits and pacing must equal the reference client's. When OSN changes,
//! `scripts/osn-parity` says what moved; the module header of `crate::osn` says how to follow.
//!
//! [`Server`] is the server's field checks, written again here from the fixture's words, not
//! from Nexus's own builders: a builder checked against itself would prove nothing. It is shown
//! to refuse what the fixture says the server refuses before anything is judged by it.

use super::tests::{ctx, ok, Mock, APP, REPLY};
use super::*;
use serde_json::Value;

fn contract() -> Value {
    serde_json::from_str(include_str!("../../tests/fixtures/osn/contract.json"))
        .expect("the contract fixture is JSON")
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .expect("a list")
        .iter()
        .map(|s| s.as_str().expect("a string").to_string())
        .collect()
}

fn range(v: &Value) -> (f64, f64) {
    (v[0].as_f64().unwrap(), v[1].as_f64().unwrap())
}

/// The server's checks, as the fixture states them.
struct Server(Value);

/// Characters the server's note rule refuses that are not control characters: format characters
/// (they change how text is drawn or split without being seen) and line and paragraph separators.
fn invisible(c: char) -> bool {
    matches!(c,
        '\u{00ad}' | '\u{061c}' | '\u{180e}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}'
        | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206f}' | '\u{feff}' | '\u{fff9}'..='\u{fffb}')
}

fn is_call(v: &Value) -> bool {
    v.as_str().is_some_and(|s| {
        (3..=11).contains(&s.len())
            && s.bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'/')
            && s.bytes().any(|b| b.is_ascii_uppercase())
            && s.bytes().any(|b| b.is_ascii_digit())
    })
}

fn is_grid(v: &Value, six: bool) -> bool {
    v.as_str().is_some_and(|s| {
        let b = s.as_bytes();
        let field = |c: &u8| (b'A'..=b'R').contains(c);
        let sub = |c: &u8| (b'A'..=b'X').contains(&c.to_ascii_uppercase());
        (b.len() == 4 || (six && b.len() == 6))
            && b[..2].iter().all(field)
            && b[2..4].iter().all(u8::is_ascii_digit)
            && b[4..].iter().all(sub)
    })
}

fn within(v: &Value, (lo, hi): (f64, f64)) -> bool {
    v.as_f64().is_some_and(|x| x >= lo && x <= hi)
}

fn whole(v: &Value, (lo, hi): (f64, f64)) -> bool {
    within(v, (lo, hi)) && v.as_f64().is_some_and(|x| x.fract() == 0.0)
}

/// A program's name as the fixture's `_app` states it.
fn is_app(v: &Value, max: &Value) -> bool {
    let max = max.as_u64().unwrap() as usize;
    v.as_str().is_some_and(|a| {
        (1..=max).contains(&a.len()) && a.bytes().all(|c| (0x20..=0x7e).contains(&c))
    })
}

fn one_of(v: &Value, list: &Value) -> bool {
    v.as_str()
        .is_some_and(|s| strings(list).iter().any(|x| x == s))
}

impl Server {
    fn new() -> Self {
        Server(contract())
    }

    /// The object's known fields, each passing `test`, or the first that does not. A missing
    /// field reads as null, and null passes only where `nullable` says.
    fn fields(
        json: &Value,
        keys: &Value,
        nullable: &Value,
        test: impl Fn(&str, &Value) -> bool,
    ) -> Result<(), String> {
        let obj = json.as_object().ok_or("not an object")?;
        let keys = strings(keys);
        let nullable = strings(nullable);
        if let Some(k) = obj.keys().find(|k| !keys.contains(k)) {
            return Err(format!("{k}: not a known field"));
        }
        for k in &keys {
            let v = obj.get(k).unwrap_or(&Value::Null);
            let null_allowed = v.is_null() && nullable.contains(k);
            if !null_allowed && !test(k, v) {
                return Err(format!("{k}: refused ({v})"));
            }
        }
        Ok(())
    }

    fn station(&self, body: &str) -> Result<(), String> {
        let json: Value = serde_json::from_str(body).map_err(|e| e.to_string())?;
        let st = &self.0["station"];
        let a = &st["antenna"];
        let note_max = a["noteMaxUtf16"].as_u64().unwrap() as usize;
        let antenna = |v: &Value| {
            Self::fields(v, &a["keys"], &a["nullable"], |k, v| match k {
                "kind" => one_of(v, &a["kinds"]),
                "note" => v.as_str().is_some_and(|n| {
                    n.encode_utf16().count() <= note_max
                        && !n.chars().any(|c| c.is_control() || invisible(c))
                }),
                "heightM" => within(v, range(&a["heightM"])),
                "direction" => one_of(v, &a["directions"]),
                "gainDbi" => within(v, range(&a["gainDbi"])),
                "mount" => one_of(v, &a["mounts"]),
                "radials" => whole(v, range(&a["radials"])),
                _ => false,
            })
            .is_ok()
        };
        Self::fields(&json, &st["keys"], &st["nullable"], |k, v| match k {
            "v" => v.as_f64() == Some(1.0),
            "call" => is_call(v),
            "powerW" => within(v, range(&st["powerW"])),
            "antenna" => antenna(v),
            "grid" => is_grid(v, true),
            "app" => is_app(v, &self.0["appMax"]),
            _ => false,
        })
    }

    fn score(&self, body: &str) -> Result<(), String> {
        let json: Value = serde_json::from_str(body).map_err(|e| e.to_string())?;
        let sc = &self.0["score"];
        let max = sc["maxTargets"].as_u64().unwrap() as usize;
        Self::fields(&json, &sc["keys"], &sc["nullable"], |k, v| match k {
            "v" => v.as_f64() == Some(1.0),
            "call" => is_call(v),
            "grid" => is_grid(v, true),
            "band" => v.as_str().is_some_and(|b| {
                (1..=8).contains(&b.len()) && b.bytes().all(|c| (0x20..=0x7e).contains(&c))
            }),
            "mode" => one_of(v, &sc["modes"]),
            "targets" => v.as_array().is_some_and(|t| {
                t.len() <= max
                    && t.iter().all(|item| {
                        is_call(item)
                            || item.as_object().is_some_and(|o| {
                                o.keys().all(|k| k == "call" || k == "snr")
                                    && o.get("call").is_some_and(is_call)
                                    && o.get("snr").is_none_or(|db| {
                                        db.is_null() || whole(db, range(&sc["targetSnr"]))
                                    })
                            })
                    })
            }),
            "keep" => v.is_boolean(),
            "app" => is_app(v, &self.0["appMax"]),
            _ => false,
        })
    }

    fn record_keys(&self, line: &str) -> (String, Vec<String>, Vec<String>) {
        let json: Value = serde_json::from_str(line).unwrap();
        let kind = json["kind"].as_str().unwrap().to_string();
        let mut want = strings(&self.0["outcome"][format!("{kind}Keys")]);
        let mut got: Vec<String> = json.as_object().unwrap().keys().cloned().collect();
        want.sort();
        got.sort();
        (kind, want, got)
    }
}

#[test]
fn the_fixture_names_the_commit_it_was_written_from() {
    let c = contract();
    let commit = c["osnCommit"].as_str().unwrap();
    assert!(
        commit.len() == 40 && commit.bytes().all(|b| b.is_ascii_hexdigit()),
        "a full commit hash: {commit}"
    );
    assert!(c["_provenance"].as_str().unwrap().contains("Apache-2.0"));
}

/// The stand-in for the server's checks refuses what the server refuses and takes what it takes,
/// both read from the fixture, before any of Nexus's bodies is judged by it.
#[test]
fn the_checks_take_what_the_server_takes_and_refuse_what_it_refuses() {
    let server = Server::new();
    let st = &server.0["station"];
    for body in strings(&st["accepted"]) {
        assert_eq!(server.station(&body), Ok(()), "{body}");
    }
    for body in strings(&st["refused"]) {
        assert!(server.station(&body).is_err(), "should be refused: {body}");
    }
    let good = r#"{"v":1,"call":"W9XYZ","grid":"EN52","band":"20m","mode":"FT8","targets":["K1ABC"],"keep":true}"#;
    assert_eq!(server.score(good), Ok(()));
    for bad in [
        good.replace("K1ABC", "k1abc"),
        good.replace("FT8", "JT65"),
        good.replace(r#""keep":true"#, r#""keep":true,"id":"x""#),
        good.replace("EN52", "EN5"),
    ] {
        assert!(server.score(&bad).is_err(), "should be refused: {bad}");
    }
    // A program's name, or none; never empty, longer than 40 or outside printable ASCII.
    let named = good.replace(r#""keep":true"#, r#""keep":true,"app":"APP""#);
    let station =
        r#"{"v":1,"call":"W9XYZ","powerW":null,"antenna":null,"grid":"EN52","app":"APP"}"#;
    for app in ["nexus/1.26.0-beta7", &"x".repeat(40)] {
        assert_eq!(server.score(&named.replace("APP", app)), Ok(()), "{app}");
        assert_eq!(
            server.station(&station.replace("APP", app)),
            Ok(()),
            "{app}"
        );
    }
    assert_eq!(server.score(&named.replace(r#""APP""#, "null")), Ok(()));
    for app in ["", &"x".repeat(41), "nexus/1.2.3\\n", "nexus/1.2.3\u{e9}"] {
        assert!(server.score(&named.replace("APP", app)).is_err(), "{app}");
        assert!(
            server.station(&station.replace("APP", app)).is_err(),
            "{app}"
        );
    }
    // An item may carry the operator's dB, whole and within the range, and nothing else.
    for db in [r#"-40"#, r#"60"#, r#"-12"#, r#"null"#] {
        let item = good.replace(
            r#""K1ABC""#,
            &format!(r#"{{"call":"K1ABC","snr":{db}}},"K2ABC""#),
        );
        assert_eq!(server.score(&item), Ok(()), "{item}");
    }
    for item in [
        r#"{"call":"K1ABC","snr":-41}"#,
        r#"{"call":"K1ABC","snr":61}"#,
        r#"{"call":"K1ABC","snr":-12.5}"#,
        r#"{"call":"K1ABC","snr":"-12"}"#,
        r#"{"call":"k1abc","snr":-12}"#,
        r#"{"call":"K1ABC","snr":-12,"age":10}"#,
        r#"{"snr":-12}"#,
    ] {
        let bad = good.replace(r#""K1ABC""#, item);
        assert!(server.score(&bad).is_err(), "should be refused: {bad}");
    }
}

#[test]
fn every_station_body_nexus_makes_passes_the_servers_checks() {
    let server = Server::new();
    let texts = [
        "",
        "Dipole at 10 m",
        "Hustler 6BTV vertical",
        "3-el Yagi",
        "Delta loop",
        "Magnetic loop",
        "EFHW",
        "Wire in the attic",
        "  tabs\tand\nnewlines  ",
        "a\u{200b}b\u{202e}c\u{2028}d\u{0085}e\u{feff}f\u{00ad}g",
        "アンテナ 20m ñ é̀ 45° ½λ",
        "\u{1d400}\u{1f4e1} emoji and maths",
        &"long ".repeat(40),
        &format!("{}\u{1d400}", "x".repeat(79)),
    ];
    let mut kinds = std::collections::BTreeSet::new();
    // Not chosen (the kind read from the words), then each type a station profile can choose.
    let chosen = std::iter::once(None).chain(ANTENNA_KINDS.iter().copied().map(Some));
    for (text, antenna_kind) in chosen.flat_map(|k| texts.iter().map(move |t| (t, k))) {
        for power in [
            None,
            Some(0.0),
            Some(0.01),
            Some(100.0),
            Some(2000.0),
            Some(1e6),
            Some(f64::NAN),
        ] {
            for gain in [0.0, -30.0, 2.15, 40.0, 41.0, f64::INFINITY] {
                for rotator in [false, true] {
                    let facts = StationFacts {
                        power_w: power,
                        antenna: text.to_string(),
                        antenna_kind,
                        gain_dbi: gain,
                        rotator,
                    };
                    let body = station_body("W9XYZ", "EN52wa", APP, &facts).unwrap();
                    assert_eq!(server.station(&body), Ok(()), "{body}");
                    if let Some(k) =
                        serde_json::from_str::<Value>(&body).unwrap()["antenna"]["kind"].as_str()
                    {
                        kinds.insert(k.to_string());
                    }
                }
            }
        }
    }
    let mut want = strings(&server.0["station"]["antenna"]["kinds"]);
    want.sort();
    assert_eq!(
        ANTENNA_KINDS
            .iter()
            .map(|k| k.to_string())
            .collect::<std::collections::BTreeSet<_>>(),
        want.iter().cloned().collect()
    );
    assert_eq!(
        kinds.into_iter().collect::<Vec<_>>(),
        want,
        "every kind the server takes can be sent, and no other"
    );
    assert_eq!(
        NOTE_MAX as u64,
        server.0["station"]["antenna"]["noteMaxUtf16"]
            .as_u64()
            .unwrap()
    );
}

#[test]
fn the_station_body_has_the_reference_clients_fields_and_app_and_no_others() {
    let server = Server::new();
    let st = &server.0["station"];
    let body: Value = serde_json::from_str(
        &station_body(
            "W9XYZ",
            "EN52",
            APP,
            &StationFacts {
                antenna: "Yagi".into(),
                ..Default::default()
            },
        )
        .unwrap(),
    )
    .unwrap();
    let keys = |v: &Value| {
        let mut k: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
        k.sort();
        k
    };
    let sorted = |v: &Value| {
        let mut k = strings(v);
        k.sort();
        k
    };
    assert_eq!(keys(&body), sorted(&st["keys"]));
    assert_eq!(keys(&body["antenna"]), sorted(&st["antenna"]["keys"]));
    // Every field present, as the reference client sends it: the first accepted example is its
    // own test's body. Nexus adds `app`, which the public guide asks of every station description
    // and the reference client does not send.
    let reference: Value = serde_json::from_str(&strings(&st["accepted"])[0]).unwrap();
    let mut without_app = keys(&body);
    without_app.retain(|k| k != "app");
    assert_eq!(without_app, keys(&reference));
    assert_eq!(keys(&body["antenna"]), keys(&reference["antenna"]));
}

#[test]
fn the_score_request_passes_the_servers_checks_with_the_most_targets() {
    let server = Server::new();
    let mut o = Osn::new("1.2.3");
    o.configure(ctx(true, true));
    for i in 0..150u64 {
        o.on_decoded(1000 + i, &format!("CQ K{i}AB FN42"), -3, "20m", "FT8");
    }
    o.on_decoded(1000, "CQ <...> FN42", -3, "20m", "FT8");
    let body = o.score_request(1200).unwrap().body;
    assert_eq!(server.score(&body), Ok(()), "{body}");
    assert_eq!(
        MAX_TARGETS as u64,
        server.0["score"]["maxTargets"].as_u64().unwrap()
    );
    // And the reply the server gives is read.
    o.score_done(1201, ok(server.0["score"]["reply"].as_str().unwrap()));
    assert_eq!(o.status_line(), "Scores received 00:20 UTC");
}

#[test]
fn outcome_lines_carry_exactly_the_servers_fields() {
    let server = Server::new();
    let mut o = Osn::new("1.2.3");
    o.configure(ctx(true, true));
    o.on_decoded(1000, "CQ K1ABC FN42", -3, "20m", "FT8");
    o.score_request(1000).unwrap();
    o.score_done(1000, ok(REPLY));
    o.on_keyed(1010, "K1ABC W9XYZ EN52", "20m", "FT8");
    o.on_keyed(1040, "K1ABC W9XYZ R-12", "20m", "FT8");
    o.on_logged(1100, "K1ABC", "20m", "FT8");
    let lines = o.tick(1110);
    assert_eq!(lines.len(), 1);
    // A band change, from the shared library directly (its hook is the engine's).
    let mut tr = ::osn_outcome::Tracker::new("W9XYZ", "EN52", "nexus/1.2.3");
    tr.on_band_click(1000, "JA1ZZZ", "17m", "FT8", "needed", "nearRx", None);
    let qsy: Vec<String> = tr
        .tick(1900)
        .iter()
        .map(|r| serde_json::to_string(r).unwrap())
        .collect();
    assert_eq!(qsy.len(), 1);
    let mut seen = Vec::new();
    for line in lines.iter().chain(&qsy) {
        let (kind, want, got) = server.record_keys(line);
        assert_eq!(got, want, "{kind}: {line}");
        seen.push(kind);
    }
    assert_eq!(seen, ["call", "qsy"]);
}

#[test]
fn nexus_paces_and_limits_itself_as_the_reference_client_does() {
    let c = contract();
    let client = &c["client"];
    let n = |v: &Value| v.as_u64().unwrap();
    assert_eq!(SCORE_EVERY_S, n(&client["scoreEveryS"]));
    assert_eq!(LONGEST_WAIT_S, n(&client["longestWaitS"]));
    assert_eq!(UPLOAD_EVERY_S, n(&client["uploadEveryS"]));
    assert_eq!(FRESH_REPLY_S, n(&client["replyFreshS"]));
    assert_eq!(RECENT_S, n(&client["recentS"]));
    assert_eq!(REQUEST_TIMEOUT_S, n(&client["timeoutS"]));
    assert_eq!(crate::osn_outbox::BATCH as u64, n(&client["batch"]));
    assert_eq!(
        crate::osn_outbox::BATCH as u64,
        n(&c["outcome"]["maxRecords"])
    );
    assert!(crate::osn_outbox::MAX_AGE_S < n(&c["outcome"]["oldestS"]));
    // Station details: never more than the server's hourly allowance from one address.
    assert!(3600 / UPLOAD_EVERY_S <= n(&c["station"]["perHourFromOneAddress"]));
    // Score requests: never more than the server answers in an hour from one address.
    assert!(3600 / SCORE_EVERY_S <= n(&c["score"]["perHourFromOneAddress"]));
}

/// The count shown in Settings is every record the server accepted, a known, intended difference
/// from the reference client, which counts only some (its rule is kept in `countRule`): every
/// example line, the ones it leaves out included, is counted once the server accepts it.
#[test]
fn the_count_is_every_accepted_record_a_known_difference_from_the_reference_client() {
    let c = contract();
    let known = c["knownDifferences"].as_array().unwrap();
    assert!(
        known
            .iter()
            .any(|d| d["what"] == "the count of records sent"
                && d["nexus"].as_str().unwrap().starts_with("every record")),
        "the count is recorded as a known difference"
    );
    let examples = c["countRule"]["examples"].as_array().unwrap();
    assert!(examples.iter().any(|e| e["counts"] == false), "premise");
    let lines: Vec<String> = examples
        .iter()
        .map(|e| e["line"].as_str().unwrap().to_string())
        .collect();
    let dir = std::env::temp_dir().join(format!("nexus-osn-count-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let outbox = crate::osn_outbox::Outbox::new(&dir);
    outbox.append(&lines).unwrap();
    outbox
        .finish(&lines, ok(r#"{"accepted":7,"refused":[]}"#))
        .unwrap();
    assert_eq!(outbox.counted_sent() as usize, lines.len());
    let _ = std::fs::remove_dir_all(&dir);
}

/// The reference client's cap of 100 is a known, intended difference: Nexus has none. Past any
/// number of accepted records, Nexus still asks the server to keep its replies and still keeps
/// records, while taking part.
#[test]
fn the_companions_cap_is_a_known_difference_and_nexus_has_none() {
    let c = contract();
    let known = c["knownDifferences"].as_array().unwrap();
    assert!(
        known.iter().any(|d| d["what"] == "the cap on records"
            && d["nexus"].as_str().unwrap().starts_with("no cap")),
        "the cap is recorded as a known difference"
    );
    assert!(
        c["client"].get("allowance").is_none(),
        "and not as pacing Nexus must equal"
    );
    let mut o = Osn::new("1.2.3");
    o.configure(ctx(true, false));
    for i in 0..300u64 {
        let t = 1000 + i * 400;
        let dx = format!("K{i}AB");
        o.on_decoded(t, &format!("CQ {dx} FN42"), -3, "20m", "FT8");
        let body: Value = serde_json::from_str(&o.score_request(t).unwrap().body).unwrap();
        assert_eq!(body["keep"], true, "request {i}");
        o.score_done(t, ok(REPLY));
        o.on_keyed(t + 10, &format!("{dx} W9XYZ EN52"), "20m", "FT8");
        o.on_keyed(t + 40, &format!("{dx} W9XYZ R-12"), "20m", "FT8");
        o.on_logged(t + 100, &dx, "20m", "FT8");
        assert_eq!(o.tick(t + 110).len(), 1, "record {i}");
    }
}

/// Each request goes to the route the server serves it on.
#[test]
fn each_request_goes_to_its_route() {
    let c = contract();
    let route = |k: &str| c["routes"][k].as_str().unwrap().to_string();
    let mock = Mock::answering(vec![
        ok(REPLY),
        Ok(Reply {
            status: 204,
            ..Default::default()
        }),
    ]);
    let m = Mutex::new(Osn::new("1.2.3"));
    lock(&m).configure(Context {
        station: StationFacts {
            power_w: Some(5.0),
            ..Default::default()
        },
        ..ctx(true, false)
    });
    lock(&m).on_decoded(1000, "CQ K1ABC FN42", -3, "20m", "FT8");
    score_pass(&m, &mock, "http://mock", || 1000);
    station_pass(&m, &mock, "http://mock", || 1000);
    let dir = std::env::temp_dir().join(format!("nexus-osn-contract-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let outbox = crate::osn_outbox::Outbox::new(&dir);
    outbox
        .append(&[r#"{"kind":"call","t":1000}"#.to_string()])
        .unwrap();
    crate::osn_outbox::upload_pass(&m, &outbox, &mock, "http://mock", || 1000);
    let _ = std::fs::remove_dir_all(&dir);
    let urls: Vec<String> = mock.asked.borrow().iter().map(|(u, _)| u.clone()).collect();
    assert_eq!(
        urls,
        [
            format!("http://mock{}", route("score")),
            format!("http://mock{}", route("station")),
            format!("http://mock{}", route("outcome")),
        ]
    );
}
