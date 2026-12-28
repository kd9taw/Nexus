//! The heard record's rules ([`super`]), with a fake poster: no test reaches the server.

use super::*;
use crate::osn::tests::{ctx, osn, Mock};
use crate::osn::{Context, Switches};
use serde_json::{json, Value};

/// An FT8 period start, in seconds (a multiple of 15).
const T0: u64 = 1_800_000_000;
const DIAL: u64 = 14_074_000;
const APP: &str = "nexus/1.2.3";
const SRC: &str = "Nexus 1.2.3";

fn h(t: u64) -> u64 {
    2 * t
}

fn dec(msg: &str, snr: i32, dt: f32, freq: f32) -> modes::Decode {
    modes::Decode {
        message: msg.into(),
        sync: 1.0,
        snr,
        dt,
        freq,
        nap: 0,
        qual: 1.0,
        rv: None,
        raw: None,
        unchecked: false,
        mode: None,
    }
}

/// An over as the engine tells it: a CQ at 1523.6 Hz, at the 50 W the radio reports as set.
fn over() -> TxFacts {
    TxFacts {
        msg: Some("CQ W9XYZ EN52".into()),
        df: Some(1523.6),
        power: Some(TxPower {
            watts: 50.0,
            src: PowerSrc::Radio,
        }),
        calls: vec!["W9XYZ".into()],
    }
}

fn builder() -> HeardBuilder {
    HeardBuilder::new("W9XYZ", "EN52", APP, SRC, 0)
}

fn values(batches: &[HeardBatch]) -> Vec<Value> {
    batches
        .iter()
        .map(|b| serde_json::to_value(b).unwrap())
        .collect()
}

/// The client with taking part as `take_part` and sending what the radio decodes as `heard`.
fn client(take_part: bool, heard: bool) -> Osn {
    let mut o = osn(take_part, false);
    o.configure(Context {
        switches: Switches {
            take_part,
            show_scores: false,
            heard,
        },
        ..ctx(take_part, false)
    });
    o
}

/// A period decoded through with one message, one decoded with nothing, one transmitted in.
fn feed(o: &mut Osn) {
    o.on_heard(
        h(T0),
        "20m",
        DIAL,
        "FT8",
        &[dec("CQ K1ABC FN42", -10, 0.2, 1234.0)],
    );
    o.on_heard_done(h(T0), "20m", DIAL, "FT8");
    o.on_heard_done(h(T0 + 15), "20m", DIAL, "FT8");
    o.on_heard_tx(h(T0 + 30), "20m", DIAL, "FT8", TxFacts::default());
}

fn dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("nexus-osn-heard-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

// ---- promise 1: nothing is built or sent unless taking part and the heard yes are both on ----

#[test]
fn nothing_is_built_or_sent_without_taking_part_and_the_heard_yes() {
    for (take_part, heard) in [(false, false), (true, false), (false, true)] {
        let mut o = client(take_part, heard);
        feed(&mut o);
        for now in [T0 + 60, T0 + 120, T0 + 3600] {
            assert!(o.heard_tick(now).is_empty(), "{take_part} {heard}: built");
            assert!(!o.begin_heard_upload(now), "{take_part} {heard}: sent");
        }
        let outbox = HeardOutbox::new(&dir(&format!("off-{take_part}-{heard}")));
        outbox.append(&["{\"v\":1}".to_string()]).unwrap();
        let m = Mutex::new(o);
        let mock = Mock::default();
        heard_tick_pass(&m, &outbox, T0 + 60);
        heard_upload_pass(&m, &outbox, &mock, "http://mock", || T0 + 60);
        assert!(
            mock.asked.borrow().is_empty(),
            "{take_part} {heard}: posted"
        );
        assert_eq!(outbox.contents(), "{\"v\":1}\n", "nothing written");
    }
    // CONTROL: both on, the same periods are built and posted.
    let mut o = client(true, true);
    feed(&mut o);
    assert_eq!(o.heard_tick(T0 + 60).len(), 1);
}

/// Settings says, on a status line with nothing to report, that station details and what the radio
/// decodes are not counted there. Both go, are taken, and leave the line empty: if one ever writes
/// on it, that sentence changes (`osn.settings.status.none`).
#[test]
fn station_details_and_decodes_that_are_taken_leave_the_status_line_empty() {
    let mut o = client(true, true);
    feed(&mut o);
    let m = Mutex::new(o);
    let outbox = HeardOutbox::new(&dir("silent"));
    let taken = || crate::osn::tests::ok(r#"{"accepted":1,"refused":[]}"#);
    let mock = Mock::answering(vec![taken(), taken()]);
    crate::osn::station_pass(&m, &mock, "", || T0 + 60);
    heard_tick_pass(&m, &outbox, T0 + 60);
    heard_upload_pass(&m, &outbox, &mock, "", || T0 + 60);
    let asked: Vec<String> = mock.asked.borrow().iter().map(|a| a.0.clone()).collect();
    assert_eq!(asked, ["/v0/station", "/v0/heard"]);
    assert_eq!(outbox.contents(), "", "taken");
    assert_eq!(m.lock().unwrap().status_line(), "");
}

/// Every case that pauses the trial pauses this too: any contest, Field Day, an Unassisted entry,
/// no consent, no identity, a callsign the network does not take. Read through the settings as
/// the shell reads them.
#[test]
fn every_pause_of_the_trial_builds_and_sends_nothing() {
    let on = |f: &dyn Fn(&mut crate::settings::Settings), contest: bool| {
        let mut s = crate::settings::Settings {
            mycall: "W9XYZ".into(),
            mygrid: "EN52".into(),
            ..Default::default()
        };
        s.osn.take_part = true;
        s.osn.consented = true;
        s.osn.send_heard = true;
        f(&mut s);
        let mut o = Osn::new("1.2.3");
        o.configure(Context {
            switches: s.osn_switches(contest),
            call: s.mycall.clone(),
            grid: s.mygrid.clone(),
            ..ctx(true, false)
        });
        feed(&mut o);
        !o.heard_tick(T0 + 60).is_empty() || o.begin_heard_upload(T0 + 60)
    };
    assert!(on(&|_| {}, false), "CONTROL: nothing forbids it");
    assert!(!on(&|_| {}, true), "a contest or Field Day session");
    assert!(!on(&|s| s.fd_active = true, false), "contest mode");
    assert!(!on(&|s| s.unassisted_mode = true, false), "Unassisted");
    assert!(!on(&|s| s.osn.consented = false, false), "no consent");
    assert!(!on(&|s| s.osn.send_heard = false, false), "no heard yes");
    assert!(!on(&|s| s.osn.take_part = false, false), "not taking part");
    assert!(!on(&|s| s.mygrid = "EN5".into(), false), "no locator");
    assert!(
        !on(&|s| s.mycall = "W9XYZ1".into(), false),
        "not an amateur callsign"
    );
}

/// Switching off forgets what was held: nothing decoded while on is sent after it comes back.
#[test]
fn switching_off_forgets_what_was_held() {
    let mut o = client(true, true);
    feed(&mut o);
    o.configure(ctx(true, false));
    o.configure(Context {
        switches: Switches {
            take_part: true,
            show_scores: false,
            heard: true,
        },
        ..ctx(true, false)
    });
    assert!(o.heard_tick(T0 + 60).is_empty());
}

/// ⛔ A period that began while a contest paused the trial is never sent, though the contest ended
/// before it did: neither what was decoded in it nor an over keyed in it. CONTROL: the period that
/// begins as the pause ends is.
#[test]
fn a_period_that_began_in_a_contest_pause_is_never_sent() {
    let mut s = crate::settings::Settings {
        mycall: "W9XYZ".into(),
        mygrid: "EN52".into(),
        ..Default::default()
    };
    (s.osn.take_part, s.osn.consented, s.osn.send_heard) = (true, true, true);
    let read = |o: &mut Osn, contest: bool, at: u64| {
        o.configure(Context {
            switches: s.osn_switches(contest),
            read_at_half: at,
            ..ctx(true, false)
        })
    };
    // A contest from a minute before T0 to nine seconds into T0's period, which the operator
    // listened in, and the same contest again with an over keyed in it.
    for over in [None, Some(over())] {
        let mut o = Osn::new("1.2.3");
        read(&mut o, false, h(T0 - 120));
        read(&mut o, true, h(T0 - 60));
        read(&mut o, false, h(T0 + 9));
        // What comes after the contest of the period it ended in, and the next period's.
        match over {
            None => o.on_heard(
                h(T0),
                "20m",
                DIAL,
                "FT8",
                &[dec("CQ K1ABC FN42", -10, 0.2, 1234.0)],
            ),
            Some(over) => o.on_heard_tx(h(T0), "20m", DIAL, "FT8", over),
        }
        o.on_heard_done(h(T0), "20m", DIAL, "FT8");
        o.on_heard_done(h(T0 + 15), "20m", DIAL, "FT8");
        let sent = values(&o.heard_tick(T0 + 60));
        assert_eq!(sent.len(), 1, "CONTROL: {sent:?}");
        assert_eq!(sent[0]["slots"], json!([{"t": T0 + 15, "dec": []}]));
    }
}

/// The first period sent is the one that begins at the moment sending began, to FT4's half second.
#[test]
fn the_first_period_sent_begins_as_sending_does() {
    // FT4's period at :07.5, 15 half seconds after T0.
    let start = h(T0) + 15;
    for (from, sent) in [(start - 1, 1), (start, 1), (start + 1, 0)] {
        let mut b = HeardBuilder::new("W9XYZ", "EN52", APP, SRC, from);
        b.finished(start, "20m", 14_080_000, "FT4");
        assert_eq!(b.tick(T0 + 60).len(), sent, "from {from}, start {start}");
    }
}

// ---- promise 2: records match the schema exactly ----

/// The request schema, byte for byte as the OSN repository publishes it (its `$id` names the
/// file), with the two changes the server has since taken too: `src` may be Nexus, and a
/// transmitting period may say what was sent, its audio offset and its power. The tests hold Nexus
/// to that schema.
const SCHEMA: &str = include_str!("../../tests/fixtures/osn/heard-request.schema.json");
/// The schema's `src`: the decoding program, Nexus among them.
const SRC_PATTERN: &str = "^(WSJT-X|JTDX|Nexus)( [!-~]{1,20})?$";

fn schema() -> Value {
    assert_eq!(
        SCHEMA.matches(SRC_PATTERN).count(),
        1,
        "the src pattern moved"
    );
    serde_json::from_str(SCHEMA).unwrap()
}

/// A change made to a good batch.
type Edit = dyn Fn(&mut Value);

/// `request` against the schema: the first thing wrong, if any.
fn check(root: &Value, request: &Value) -> Result<(), String> {
    validate(root, root, request, "")
}

/// A small JSON Schema (2020-12) reader, for exactly the keywords this schema uses. Any keyword it
/// does not know fails the test rather than passing unread.
fn validate(root: &Value, s: &Value, v: &Value, at: &str) -> Result<(), String> {
    let s = s.as_object().expect("a schema is an object");
    for (k, want) in s {
        let fail = |why: String| Err(format!("{at}: {k}: {why}"));
        match k.as_str() {
            "$schema" | "$id" | "title" | "description" | "$defs" | "then" => {}
            "dependentRequired" => {
                if let Some(o) = v.as_object() {
                    for (name, needs) in want.as_object().unwrap() {
                        for n in needs.as_array().unwrap() {
                            if o.contains_key(name) && !o.contains_key(n.as_str().unwrap()) {
                                return fail(format!("{name} without {n}"));
                            }
                        }
                    }
                }
            }
            "$ref" => {
                let path = want.as_str().unwrap().strip_prefix("#/").unwrap();
                let target = path.split('/').fold(root, |n, p| &n[p]);
                assert!(!target.is_null(), "no {path}");
                validate(root, target, v, at)?;
            }
            "type" => {
                let types: Vec<&str> = match want {
                    Value::String(t) => vec![t.as_str()],
                    Value::Array(a) => a.iter().map(|t| t.as_str().unwrap()).collect(),
                    _ => panic!("type"),
                };
                if !types.iter().any(|t| type_is(t, v)) {
                    return fail(format!("{v} is not {types:?}"));
                }
            }
            "const" if v != want => return fail(format!("{v} is not {want}")),
            "const" => {}
            "enum" if !want.as_array().unwrap().contains(v) => {
                return fail(format!("{v} not in {want}"))
            }
            "enum" => {}
            "pattern" => {
                if let Some(t) = v.as_str() {
                    if !pattern(want.as_str().unwrap(), t) {
                        return fail(format!("{t:?} does not match"));
                    }
                }
            }
            "minLength" | "maxLength" => {
                if let Some(t) = v.as_str() {
                    let n = t.chars().count() as u64;
                    let limit = want.as_u64().unwrap();
                    if (k == "minLength" && n < limit) || (k == "maxLength" && n > limit) {
                        return fail(format!("{n} characters"));
                    }
                }
            }
            "minimum" | "maximum" => {
                if let Some(n) = v.as_f64() {
                    let limit = want.as_f64().unwrap();
                    if (k == "minimum" && n < limit) || (k == "maximum" && n > limit) {
                        return fail(format!("{n}"));
                    }
                }
            }
            "multipleOf" => {
                if let Some(n) = v.as_f64() {
                    let q = n / want.as_f64().unwrap();
                    if (q - q.round()).abs() > 1e-9 {
                        return fail(format!("{n}"));
                    }
                }
            }
            "minItems" | "maxItems" => {
                if let Some(a) = v.as_array() {
                    let limit = want.as_u64().unwrap() as usize;
                    if (k == "minItems" && a.len() < limit) || (k == "maxItems" && a.len() > limit)
                    {
                        return fail(format!("{} items", a.len()));
                    }
                }
            }
            "items" => {
                for (i, item) in v.as_array().into_iter().flatten().enumerate() {
                    validate(root, want, item, &format!("{at}[{i}]"))?;
                }
            }
            "required" => {
                if let Some(o) = v.as_object() {
                    for r in want.as_array().unwrap() {
                        if !o.contains_key(r.as_str().unwrap()) {
                            return fail(format!("{r} missing"));
                        }
                    }
                }
            }
            "properties" => {
                if let Some(o) = v.as_object() {
                    for (name, sub) in want.as_object().unwrap() {
                        if let Some(x) = o.get(name) {
                            validate(root, sub, x, &format!("{at}.{name}"))?;
                        }
                    }
                }
            }
            "additionalProperties" => {
                assert_eq!(want, &Value::Bool(false));
                if let Some(o) = v.as_object() {
                    let known = s["properties"].as_object().unwrap();
                    if let Some(extra) = o.keys().find(|x| !known.contains_key(*x)) {
                        return fail(format!("{extra} is not allowed"));
                    }
                }
            }
            "oneOf" => {
                let passing = want
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter(|sub| validate(root, sub, v, at).is_ok())
                    .count();
                if passing != 1 {
                    return fail(format!("{passing} of oneOf passed"));
                }
            }
            "if" => {
                if validate(root, want, v, at).is_ok() {
                    validate(root, &s["then"], v, at)?;
                }
            }
            other => panic!("a keyword this reader does not know: {other}"),
        }
    }
    Ok(())
}

fn type_is(t: &str, v: &Value) -> bool {
    match t {
        "object" => v.is_object(),
        "array" => v.is_array(),
        "string" => v.is_string(),
        "boolean" => v.is_boolean(),
        "null" => v.is_null(),
        "number" => v.is_number(),
        "integer" => v.is_i64() || v.is_u64() || v.as_f64().is_some_and(|f| f.fract() == 0.0),
        _ => panic!("type {t}"),
    }
}

/// The schema's patterns, each read by hand: any other pattern fails the test.
fn pattern(p: &str, t: &str) -> bool {
    let printable = |c: char| (' '..='~').contains(&c);
    match p {
        "^[ -~]+$" => !t.is_empty() && t.chars().all(printable),
        "^[A-Ra-r]{2}\\d{2}$" => {
            let b = t.as_bytes();
            b.len() == 4
                && b[..2].iter().all(|c| (b'A'..=b'R').contains(&c.to_ascii_uppercase()))
                && b[2..].iter().all(u8::is_ascii_digit)
        }
        SRC_PATTERN => {
            let (name, version) = t.split_once(' ').map_or((t, None), |(n, v)| (n, Some(v)));
            ["WSJT-X", "JTDX", "Nexus"].contains(&name)
                && version.is_none_or(|v| {
                    (1..=20).contains(&v.len()) && v.chars().all(|c| ('!'..='~').contains(&c))
                })
        }
        // The callsign: 3 to 11 of A-Z 0-9 /, with one part between slashes shaped as an amateur
        // callsign: not two digits first, no run of six digits, a digit second, third or fourth,
        // and a letter last.
        "^(?=[A-Z0-9/]{3,11}$)(?:[A-Z0-9]*/)*(?![0-9]{2})(?![A-Z0-9]*[0-9]{6})[A-Z0-9]{1,3}[0-9][A-Z0-9]*[A-Z](?:/[A-Z0-9]*)*$" => {
            (3..=11).contains(&t.len())
                && t.bytes().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'/')
                && t.split('/').any(|part| {
                    let b = part.as_bytes();
                    b.len() >= 3
                        && !(b[0].is_ascii_digit() && b[1].is_ascii_digit())
                        && !part
                            .as_bytes()
                            .windows(6)
                            .any(|w| w.iter().all(u8::is_ascii_digit))
                        && (1..=3).any(|i| i < b.len() - 1 && b[i].is_ascii_digit())
                        && b[b.len() - 1].is_ascii_uppercase()
                })
        }
        other => panic!("a pattern this reader does not know: {other}"),
    }
}

/// Batches of every shape Nexus builds: FT8 with plain, a-priori and low-confidence decodes, an
/// empty period and a transmitting one; FT4 on a half-second start; two bands at once.
fn every_shape() -> Vec<HeardBatch> {
    let mut b = builder();
    let mut ap = dec("W9XYZ K1ABC -12", -18, -0.04, 800.0);
    ap.nap = 2;
    let mut lowq = dec("K1ABC W9XYZ R-05", -22, 1.26, 2100.4);
    lowq.nap = 1;
    lowq.qual = 0.1;
    b.decoded(
        h(T0),
        "20m",
        DIAL,
        "FT8",
        &[dec("CQ K1ABC FN42", -10, 0.2, 1234.0), ap, lowq],
    );
    b.finished(h(T0), "20m", DIAL, "FT8");
    b.finished(h(T0 + 15), "20m", DIAL, "FT8");
    b.transmitted(h(T0 + 30), "20m", DIAL, "FT8", over());
    // FT4: the period index 240_000_001 starts at T0 + 7.5 s.
    let ft4 = 240_000_001 * 15;
    b.decoded(
        ft4,
        "20m",
        14_080_000,
        "FT4",
        &[dec("CQ DL1AAA JO62", 3, 0.0, 600.0)],
    );
    b.finished(ft4, "20m", 14_080_000, "FT4");
    b.decoded(
        h(T0),
        "40m",
        7_074_000,
        "FT8",
        &[dec("CQ JA1XYZ PM95", -24, -4.9, 2900.0)],
    );
    b.finished(h(T0), "40m", 7_074_000, "FT8");
    b.tick(T0 + 60)
}

#[test]
fn every_batch_built_matches_the_schema() {
    let batches = every_shape();
    assert_eq!(batches.len(), 3, "one batch per band, mode and dial");
    let request = json!({ "batches": values(&batches) });
    check(&schema(), &request).unwrap();
    // With the message (its locator at four characters), the transmitting period still fits.
    let mut with_msg = request.clone();
    let ft8 = &mut with_msg["batches"][1];
    assert_eq!(
        ft8["slots"][2]["tx"], true,
        "premise: the transmitting period"
    );
    ft8["slots"][2] = serde_json::to_value(tx_slot(h(T0 + 30), &[over()], true)).unwrap();
    assert_eq!(ft8["slots"][2]["msg"], "CQ W9XYZ EN52");
    check(&schema(), &with_msg).unwrap();
    // The bytes posted are the outbox lines; they read back as the same request.
    let lines: Vec<String> = batches
        .iter()
        .map(|b| serde_json::to_string(b).unwrap())
        .collect();
    let posted: Value = serde_json::from_str(&body(&lines)).unwrap();
    assert_eq!(posted, request);
    // The FT4 period starts on the half second, as the schema wants.
    let ft4 = batches.iter().find(|b| b.mode == "FT4").unwrap();
    assert_eq!(
        serde_json::to_value(ft4).unwrap()["slots"][0]["t"],
        json!(1_800_000_007.5)
    );
}

/// The reader is shown to refuse: each kind of mistake is refused, the program names the schema
/// does not take among them.
#[test]
fn the_schema_reader_refuses_what_the_schema_refuses() {
    let good = values(&every_shape());
    let stand_in = schema();
    let ft8 = good
        .iter()
        .find(|b| b["band"] == "20m" && b["mode"] == "FT8")
        .unwrap();
    let broken = |f: &dyn Fn(&mut Value)| {
        let mut b = ft8.clone();
        f(&mut b);
        check(&stand_in, &json!({ "batches": [b] }))
    };
    assert!(broken(&|_| {}).is_ok(), "CONTROL");
    let mistakes: [(&str, &Edit); 20] = [
        ("a message on a listening period", &|b| {
            b["slots"][1]["msg"] = json!("CQ W9XYZ EN52")
        }),
        ("power without its source", &|b| {
            b["slots"][2].as_object_mut().unwrap().remove("powerSrc");
        }),
        ("a source without power", &|b| {
            b["slots"][2].as_object_mut().unwrap().remove("powerW");
        }),
        ("a measured power", &|b| {
            b["slots"][2]["powerSrc"] = json!("measured")
        }),
        ("an offset said as null", &|b| {
            b["slots"][2]["df"] = Value::Null
        }),
        ("an offset past 6000 Hz", &|b| {
            b["slots"][2]["df"] = json!(6001)
        }),
        ("another program", &|b| b["src"] = json!("MSHV 2.7")),
        ("nexus in small letters", &|b| {
            b["src"] = json!("nexus 1.2.3")
        }),
        ("Nexus and a bare space", &|b| b["src"] = json!("Nexus ")),
        ("tx with dec", &|b| b["slots"][2]["dec"] = json!([])),
        ("dec false-marked", &|b| {
            b["slots"][0]["dec"][0]["ap"] = json!(false)
        }),
        ("off the FT8 grid", &|b| b["slots"][0]["t"] = json!(T0 + 7)),
        ("a dial outside its band", &|b| b["dial"] = json!(7_074_000)),
        ("a six-character locator", &|b| b["me"] = json!("EN52wa")),
        ("an unknown key", &|b| b["extra"] = json!(1)),
        ("snr out of range", &|b| {
            b["slots"][0]["dec"][0]["snr"] = json!(-41)
        }),
        ("a long message", &|b| {
            b["slots"][0]["dec"][0]["msg"] = json!("X".repeat(41))
        }),
        ("tx false", &|b| b["slots"][1]["tx"] = json!(false)),
        ("no slots", &|b| b["slots"] = json!([])),
        ("not a callsign", &|b| b["call"] = json!("SWL")),
    ];
    for (what, f) in mistakes {
        assert!(broken(f).is_err(), "{what} passed");
    }
}

// ---- promise 3: an empty period and a transmitting period ----

#[test]
fn an_empty_period_and_a_transmitting_one_are_as_the_schema_says() {
    let mut b = builder();
    b.decoded(
        h(T0),
        "20m",
        DIAL,
        "FT8",
        &[dec("CQ K1ABC FN42", -10, 0.24, 1234.4)],
    );
    b.finished(h(T0), "20m", DIAL, "FT8");
    b.finished(h(T0 + 15), "20m", DIAL, "FT8");
    // Transmitting, and the decoder also ran over the period: only that it transmitted is said.
    b.transmitted(h(T0 + 30), "20m", DIAL, "FT8", TxFacts::default());
    b.decoded(
        h(T0 + 30),
        "20m",
        DIAL,
        "FT8",
        &[dec("W9XYZ K1ABC -10", 9, 0.0, 1500.0)],
    );
    b.finished(h(T0 + 30), "20m", DIAL, "FT8");
    // Decoded from, but never decoded through (a band change cut it): unknown, so absent.
    b.decoded(
        h(T0 + 45),
        "20m",
        DIAL,
        "FT8",
        &[dec("CQ G4AAA IO91", -3, 0.1, 900.0)],
    );
    let out = values(&b.tick(T0 + 75));
    assert_eq!(
        out,
        vec![json!({
            "v": 1, "kind": "heard", "call": "W9XYZ", "me": "EN52", "app": APP, "src": SRC,
            "band": "20m", "dial": DIAL, "mode": "FT8",
            "slots": [
                {"t": T0, "dec": [{"df": 1234, "snr": -10, "dt": 0.2, "msg": "CQ K1ABC FN42"}]},
                {"t": T0 + 15, "dec": []},
                {"t": T0 + 30, "tx": true},
            ]
        })]
    );
    // Each period goes once: later evidence about a sent one is not sent again.
    b.decoded(
        h(T0),
        "20m",
        DIAL,
        "FT8",
        &[dec("CQ JA1XYZ PM95", -20, 0.0, 300.0)],
    );
    b.finished(h(T0), "20m", DIAL, "FT8");
    assert!(b.tick(T0 + 135).is_empty());
}

#[test]
fn a_period_not_yet_ended_waits_and_batches_come_once_a_minute() {
    let mut b = builder();
    b.transmitted(h(T0), "20m", DIAL, "FT8", TxFacts::default());
    assert!(b.tick(T0 + 14).is_empty(), "the over has not ended");
    assert!(
        b.tick(T0 + 15).is_empty(),
        "a minute has not passed since the last tick"
    );
    assert_eq!(b.tick(T0 + 14 + SEND_EVERY_S).len(), 1);
}

#[test]
fn unchecked_unfit_and_past_the_cap_are_left_out() {
    let mut b = builder();
    let mut unchecked = dec("W9XYZ K1ABC FN42", -20, 0.0, 700.0);
    unchecked.unchecked = true;
    let mut many: Vec<modes::Decode> = (0..160)
        .map(|i| {
            dec(
                &format!("CQ K{i}AB FN42"),
                -30 + (i % 50),
                0.0,
                200.0 + i as f32,
            )
        })
        .collect();
    many.push(unchecked);
    many.push(dec("CQ TOOFAR", 0, 0.0, 6500.0));
    many.push(dec("", 0, 0.0, 500.0));
    b.decoded(h(T0), "20m", DIAL, "FT8", &many);
    b.finished(h(T0), "20m", DIAL, "FT8");
    let out = values(&b.tick(T0 + 60));
    let got = out[0]["slots"][0]["dec"].as_array().unwrap();
    assert_eq!(got.len(), MAX_DECODES);
    // The ten weakest: the four at -30 dB, the four at -29, two of the four at -28.
    assert!(
        got.iter().all(|d| d["snr"].as_i64().unwrap() >= -28),
        "the weakest went"
    );
    assert_eq!(got.iter().filter(|d| d["snr"] == -28).count(), 2);
    assert!(
        !out[0].to_string().contains("W9XYZ K1ABC"),
        "never an unchecked decode"
    );
    assert_eq!(b.unfit(), 2);
}

/// `lowq` only where WSJT-X prints its `?`: a decode made with a-priori information whose quality
/// is under 0.17 (WSJT-X 3.0.2 `lib/decoder.f90` sets the `?` only inside `if(nap.ne.0)`). A
/// low-quality decode made without a-priori information carries no mark there, and none here.
#[test]
fn low_confidence_is_marked_only_where_wsjtx_marks_it() {
    let sent = |nap: i32, qual: f32| {
        let mut d = dec("CQ K1ABC FN42", -10, 0.0, 1000.0);
        d.nap = nap;
        d.qual = qual;
        serde_json::to_value(HeardDecode::from_decode(&d).unwrap()).unwrap()
    };
    let plain = json!({"df": 1000, "snr": -10, "dt": 0.0, "msg": "CQ K1ABC FN42"});
    assert_eq!(sent(0, 1.0), plain, "CONTROL: a plain decode");
    assert_eq!(sent(0, 0.1), plain, "no a-priori information: no mark");
    let mut ap = plain.clone();
    ap["ap"] = json!(true);
    assert_eq!(sent(2, 0.5), ap, "a-priori, confident");
    ap["lowq"] = json!(true);
    assert_eq!(sent(2, 0.1), ap, "a-priori and under 0.17");
}

#[test]
fn only_ft8_and_ft4_on_a_band_the_server_names() {
    let mut b = builder();
    for (band, dial, mode) in [
        ("20m", DIAL, "JS8"),
        ("630m", 474_200, "FT8"),
        ("20m", 7_074_000, "FT8"),
        ("", DIAL, "FT8"),
    ] {
        b.decoded(
            h(T0),
            band,
            dial,
            mode,
            &[dec("CQ K1ABC FN42", -10, 0.0, 1000.0)],
        );
        b.finished(h(T0), band, dial, mode);
    }
    assert!(b.tick(T0 + 60).is_empty());
}

// ---- a transmitting period: what is known of the over ----

/// A transmitting period says the message that went out, its audio offset as the operator set it
/// (to the whole hertz) and the power with where it came from.
#[test]
fn a_transmitting_period_says_its_message_offset_and_power() {
    let mut b = builder();
    b.transmitted(h(T0), "20m", DIAL, "FT8", over());
    let out = values(&b.tick(T0 + 60));
    assert_eq!(
        out[0]["slots"],
        json!([{"t": T0, "tx": true, "msg": "CQ W9XYZ EN52", "df": 1524, "powerW": 50.0, "powerSrc": "radio"}])
    );
}

/// The message is built and goes only when it is let go; everything else is the same either way.
#[test]
fn the_message_goes_only_once_it_is_let_go() {
    let on = serde_json::to_value(tx_slot(h(T0), &[over()], true)).unwrap();
    let off = serde_json::to_value(tx_slot(h(T0), &[over()], false)).unwrap();
    assert_eq!(
        on,
        json!({"t": T0, "tx": true, "msg": "CQ W9XYZ EN52", "df": 1524, "powerW": 50.0, "powerSrc": "radio"})
    );
    let mut without = on.clone();
    without.as_object_mut().unwrap().remove("msg");
    assert_eq!(off, without);
}

/// More than one message in a period: neither message nor offset, as the format asks; the power
/// stays when every over had the same. Overs at different powers: no power. The same over handed
/// over twice is one message.
#[test]
fn more_than_one_message_in_a_period_says_neither_message_nor_offset() {
    let other = TxFacts {
        msg: Some("K1ABC W9XYZ -10".into()),
        ..over()
    };
    let two = serde_json::to_value(tx_slot(h(T0), &[over(), other], true)).unwrap();
    assert_eq!(
        two,
        json!({"t": T0, "tx": true, "powerW": 50.0, "powerSrc": "radio"})
    );
    let moved = TxFacts {
        df: Some(2000.0),
        ..over()
    };
    let two = serde_json::to_value(tx_slot(h(T0), &[over(), moved], true)).unwrap();
    assert!(two.get("msg").is_none() && two.get("df").is_none(), "{two}");
    let louder = TxFacts {
        power: Some(TxPower {
            watts: 100.0,
            src: PowerSrc::Radio,
        }),
        ..over()
    };
    let two = serde_json::to_value(tx_slot(h(T0), &[over(), louder], true)).unwrap();
    assert_eq!(
        two,
        json!({"t": T0, "tx": true, "msg": "CQ W9XYZ EN52", "df": 1524})
    );
    // Through the builder: the same over twice is one.
    let mut b = builder();
    b.transmitted(h(T0), "20m", DIAL, "FT8", over());
    b.transmitted(h(T0), "20m", DIAL, "FT8", over());
    let out = values(&b.tick(T0 + 60));
    assert_eq!(out[0]["slots"][0]["df"], 1524, "one over, its offset kept");
    // And two different ones lose the offset.
    let mut b = builder();
    b.transmitted(h(T0), "20m", DIAL, "FT8", over());
    b.transmitted(
        h(T0),
        "20m",
        DIAL,
        "FT8",
        TxFacts {
            msg: Some("K1ABC W9XYZ -10".into()),
            ..over()
        },
    );
    let out = values(&b.tick(T0 + 60));
    assert!(out[0]["slots"][0].get("df").is_none(), "{}", out[0]);
}

/// A value the server would refuse is left out, never bent and never null: a long or non-ASCII
/// message, an offset outside 0 to 6000 Hz, a power outside 0.01 to 2000 W (both power fields go
/// together). An over with nothing known is `tx: true` alone.
#[test]
fn what_the_server_would_refuse_is_left_out() {
    let sent = |f: TxFacts| serde_json::to_value(tx_slot(h(T0), &[f], true)).unwrap();
    let bare = json!({"t": T0, "tx": true});
    assert_eq!(sent(TxFacts::default()), bare, "nothing known");
    for msg in ["X".repeat(41), "CQ DL1ÄBC".into(), "   ".into()] {
        assert!(
            sent(TxFacts {
                msg: Some(msg.clone()),
                ..over()
            })
            .get("msg")
            .is_none(),
            "{msg:?}"
        );
    }
    for df in [6001.0, -3.0, f32::NAN] {
        assert!(
            sent(TxFacts {
                df: Some(df),
                ..over()
            })
            .get("df")
            .is_none(),
            "{df}"
        );
    }
    assert_eq!(
        sent(TxFacts {
            df: Some(0.2),
            ..over()
        })["df"],
        0,
        "CONTROL: the lowest offset"
    );
    for watts in [0.001, 2000.5, f64::NAN] {
        let v = sent(TxFacts {
            power: Some(TxPower {
                watts,
                src: PowerSrc::Radio,
            }),
            ..over()
        });
        assert!(
            v.get("powerW").is_none() && v.get("powerSrc").is_none(),
            "{watts}"
        );
    }
    let v = sent(TxFacts {
        power: Some(TxPower {
            watts: 0.01,
            src: PowerSrc::Radio,
        }),
        ..over()
    });
    assert_eq!(
        (&v["powerW"], &v["powerSrc"]),
        (&json!(0.01), &json!("radio")),
        "CONTROL: the lowest power"
    );
}

/// Power goes only with a rating the operator entered: the level the radio reports as set, as
/// watts of that rating. No rating entered, no reading, or a radio reporting zero: no power at all.
#[test]
fn the_power_only_with_a_rating() {
    let radio = |watts| {
        Some(TxPower {
            watts,
            src: PowerSrc::Radio,
        })
    };
    assert_eq!(TxPower::of_station(Some(0.5), Some(100)), radio(50.0));
    assert_eq!(TxPower::of_station(Some(0.333), Some(10)), radio(3.33));
    assert_eq!(
        TxPower::of_station(Some(0.5), None),
        None,
        "no rating entered"
    );
    assert_eq!(
        TxPower::of_station(None, Some(100)),
        None,
        "the radio reports nothing"
    );
    assert_eq!(
        TxPower::of_station(Some(f32::NAN), Some(100)),
        None,
        "a reading that is no number is none"
    );
    for rated in [Some(100), None] {
        assert_eq!(TxPower::of_station(Some(0.0), rated), None, "zero");
    }
    assert_eq!(TxPower::of_station(None, None), None, "nothing known");
}

/// The dial a period was received on: evidence for one period stamped with two dials, or a pass
/// made while the dial moved, leaves the period out, never sent at either dial. Two periods at
/// two dials, each received whole, go in a batch each.
#[test]
fn a_period_heard_on_two_dials_or_while_the_dial_moved_is_left_out() {
    let mut b = builder();
    b.decoded(
        h(T0),
        "20m",
        DIAL,
        "FT8",
        &[dec("CQ K1ABC FN42", -5, 0.1, 1500.0)],
    );
    b.finished(h(T0), "20m", 14_080_000, "FT8");
    b.decoded(
        h(T0 + 15),
        "20m",
        DIAL,
        "FT8",
        &[dec("CQ K1ABC FN42", -5, 0.1, 1500.0)],
    );
    b.dial_moved(h(T0 + 15), "20m", "FT8");
    b.finished(h(T0 + 15), "20m", DIAL, "FT8");
    b.dial_moved(h(T0 + 30), "20m", "FT8");
    b.finished(h(T0 + 30), "20m", DIAL, "FT8");
    b.transmitted(h(T0 + 45), "20m", DIAL, "FT8", over());
    b.finished(h(T0 + 45), "20m", 14_080_000, "FT8");
    // CONTROL: received whole, one at each dial.
    b.finished(h(T0 + 60), "20m", DIAL, "FT8");
    b.finished(h(T0 + 75), "20m", 14_080_000, "FT8");
    let out = values(&b.tick(T0 + 120));
    assert_eq!(
        out.iter()
            .map(|v| (v["dial"].clone(), v["slots"].clone()))
            .collect::<Vec<_>>(),
        vec![
            (json!(DIAL), json!([{"t": T0 + 60, "dec": []}])),
            (json!(14_080_000), json!([{"t": T0 + 75, "dec": []}])),
        ]
    );
    // Later evidence never brings a period left out back.
    b.finished(h(T0 + 15), "20m", DIAL, "FT8");
    assert!(b.tick(T0 + 240).is_empty());
}

/// A busy minute: eight FT4 periods of 150 decodes (about 69 KB in one batch, over the server's
/// 64 KiB cap) are split by period, each line posted alone under the cap, every period once.
#[test]
fn a_busy_minute_is_split_under_the_servers_cap() {
    let mut b = builder();
    let first = h(T0); // on FT4's grid as well
    for k in 0..8u64 {
        let decodes: Vec<modes::Decode> = (0..150)
            .map(|i| {
                dec(
                    &format!("K{i}ABC W{i}XYZ R-{:02}", i % 30),
                    -20 + (i % 40),
                    0.1,
                    100.0 + i as f32 * 20.0,
                )
            })
            .collect();
        b.decoded(first + 15 * k, "20m", 14_080_000, "FT4", &decodes);
        b.finished(first + 15 * k, "20m", 14_080_000, "FT4");
    }
    let due = b.tick(T0 + 120);
    let whole: usize = due
        .iter()
        .map(|b| serde_json::to_string(b).unwrap().len())
        .sum();
    assert!(
        whole > 65_536,
        "premise: over the cap in one batch: {whole}"
    );
    let lines = lines(due);
    assert!(lines.len() > 1);
    let mut t = Vec::new();
    for l in &lines {
        assert!(
            body(std::slice::from_ref(l)).len() <= MAX_BODY,
            "{}",
            l.len()
        );
        let v: Value = serde_json::from_str(l).unwrap();
        for s in v["slots"].as_array().unwrap() {
            assert_eq!(s["dec"].as_array().unwrap().len(), 150);
            t.push(s["t"].as_f64().unwrap());
        }
    }
    assert_eq!(
        t,
        (0..8)
            .map(|k| T0 as f64 + 7.5 * k as f64)
            .collect::<Vec<_>>()
    );
    // Through the outbox: no request over the cap.
    let o = HeardOutbox::new(&dir("busy"));
    o.append(&lines).unwrap();
    while !o.is_empty() {
        let batch = o.batch();
        assert!(body(&batch).len() <= 65_536);
        o.finish(&batch, reply(200, "{}", None)).unwrap();
    }
}

/// A period too big to go alone keeps its strongest decodes, in their order, and is still sent:
/// never written whole for the server to refuse and the outbox to delete.
#[test]
fn a_single_period_over_the_cap_keeps_its_strongest() {
    let mut b = builder();
    let decodes: Vec<modes::Decode> = (0..10)
        .map(|i| dec(&format!("CQ K{i}AB FN42"), -20 + i, 0.1, 500.0 + i as f32))
        .collect();
    b.decoded(h(T0), "20m", DIAL, "FT8", &decodes);
    b.finished(h(T0), "20m", DIAL, "FT8");
    let due = b.tick(T0 + 60);
    let whole = serde_json::to_string(&due[0]).unwrap().len();
    let out = lines_under(due, whole - 1);
    assert_eq!(out.len(), 1);
    assert!(out[0].len() < whole);
    let v: Value = serde_json::from_str(&out[0]).unwrap();
    let snr: Vec<i64> = v["slots"][0]["dec"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["snr"].as_i64().unwrap())
        .collect();
    assert_eq!(snr, (-19..=-11).collect::<Vec<_>>(), "the weakest went");
}

// ---- promise 4: its own outbox, bounded, surviving a restart, and the reply rules ----

fn heard_line(t: u64) -> String {
    format!(
        r#"{{"v":1,"kind":"heard","call":"W9XYZ","me":"EN52","app":"{APP}","src":"{SRC}","band":"20m","dial":{DIAL},"mode":"FT8","slots":[{{"t":{t},"dec":[]}}]}}"#
    )
}

#[test]
fn its_own_file_never_the_outcome_outbox() {
    let d = dir("own");
    let outcomes = crate::osn_outbox::Outbox::new(&d);
    outcomes
        .append(&["{\"kind\":\"call\"}".to_string()])
        .unwrap();
    let heard = HeardOutbox::new(&d);
    heard.append(&[heard_line(T0)]).unwrap();
    assert_ne!(FILE_NAME, crate::osn_outbox::FILE_NAME);
    assert_eq!(outcomes.contents(), "{\"kind\":\"call\"}\n", "untouched");
    assert_eq!(heard.contents(), format!("{}\n", heard_line(T0)));
    let m = Mutex::new(client(true, true));
    let mock = Mock::answering(vec![crate::osn::tests::ok(
        r#"{"accepted":1,"refused":[]}"#,
    )]);
    heard_upload_pass(&m, &heard, &mock, "http://mock", || T0 + 60);
    assert_eq!(mock.asked.borrow()[0].0, "http://mock/v0/heard");
    assert_eq!(
        outcomes.contents(),
        "{\"kind\":\"call\"}\n",
        "still untouched"
    );
}

#[test]
fn at_most_2000_batches_the_oldest_dropped_and_old_ones_pruned() {
    let o = HeardOutbox::new(&dir("cap"));
    let lines: Vec<String> = (0..2010).map(|i| heard_line(T0 + 15 * i)).collect();
    o.append(&lines[..1999]).unwrap();
    o.append(&lines[1999..]).unwrap();
    let text = o.contents();
    assert_eq!(text.lines().count(), MAX_BATCHES);
    assert_eq!(text.lines().next(), Some(lines[10].as_str()));
    let o = HeardOutbox::new(&dir("prune"));
    o.append(&[lines[10].clone(), "not json".to_string(), lines[11].clone()])
        .unwrap();
    let now = T0 + 15 * 10 + MAX_AGE_S;
    o.prune(now).unwrap();
    let kept = o.contents();
    assert_eq!(
        kept.lines().next(),
        Some(lines[10].as_str()),
        "on the edge: kept"
    );
    o.prune(now + 1).unwrap();
    assert_eq!(
        o.contents().lines().next(),
        Some(lines[11].as_str()),
        "past it: gone"
    );
    assert!(!o.contents().contains("not json"));
}

/// A client whose sharing is paused by a contest, with both switches on.
fn paused() -> Osn {
    let mut s = crate::settings::Settings {
        mycall: "W9XYZ".into(),
        mygrid: "EN52".into(),
        ..Default::default()
    };
    s.osn.take_part = true;
    s.osn.consented = true;
    s.osn.send_heard = true;
    let mut o = Osn::new("1.2.3");
    o.configure(Context {
        switches: s.osn_switches(true),
        call: s.mycall.clone(),
        grid: s.mygrid.clone(),
        ..ctx(true, false)
    });
    o
}

/// Settings' hint says the waiting decodes are "none older than about a week", and Settings
/// counts them: so a batch older than that is deleted whether sharing is on, off or paused by a
/// contest, and deleting it sends nothing. A batch younger than that waits, and once sharing is on
/// again it is the only one sent.
#[test]
fn a_batch_older_than_a_week_is_deleted_whether_sharing_is_on_off_or_paused() {
    for (name, off) in [
        ("network off", client(false, false)),
        ("decodes off", client(true, false)),
        ("contest pause", paused()),
    ] {
        let o = HeardOutbox::new(&dir(&format!("week-{}", name.replace(' ', "-"))));
        let later = T0 + 8 * 86_400;
        let young = later - 3 * 86_400;
        o.append(&[heard_line(T0), heard_line(young)]).unwrap();
        let m = Mutex::new(off);
        let mock = Mock::default();
        for now in [T0 + 60, T0 + 86_400, later] {
            heard_tick_pass(&m, &o, now);
            heard_upload_pass(&m, &o, &mock, "http://mock", || now);
        }
        assert!(mock.asked.borrow().is_empty(), "{name}: sent while off");
        assert_eq!(o.waiting().periods, 1, "{name}: Settings' waiting count");
        assert!(
            !o.contents().contains(&format!("\"t\":{T0},")),
            "{name}: the week-old batch is still on disk"
        );
        // On again: what waits is sent, and it is only the younger batch.
        let m = Mutex::new(client(true, true));
        let mock = Mock::answering(vec![crate::osn::tests::ok(
            r#"{"accepted":1,"refused":[]}"#,
        )]);
        heard_upload_pass(&m, &o, &mock, "http://mock", || later);
        let asked = mock.asked.borrow();
        assert_eq!(asked.len(), 1, "{name}: one post");
        assert!(
            asked[0].1.contains(&format!("\"t\":{young},"))
                && !asked[0].1.contains(&format!("\"t\":{T0},")),
            "{name}: posted {}",
            asked[0].1
        );
    }
}

/// The age check on the records thread's tick runs at most once an hour, so the file is not read
/// every second, and still no batch outlives the server's seven days: ticking every second, the
/// batch is kept to its last allowed second and gone by seven days.
#[test]
fn ticking_while_off_no_batch_outlives_seven_days() {
    let o = HeardOutbox::new(&dir("week-bound"));
    o.append(&[heard_line(T0)]).unwrap();
    let m = Mutex::new(client(true, false));
    heard_tick_pass(&m, &o, T0 + 60);
    let mut gone_at = None;
    for now in (T0 + MAX_AGE_S - 120)..=(T0 + OLDEST_S) {
        heard_tick_pass(&m, &o, now);
        if now <= T0 + MAX_AGE_S {
            assert!(!o.is_empty(), "deleted early, at {}", now - T0);
        }
        if gone_at.is_none() && o.is_empty() {
            gone_at = Some(now - T0);
        }
    }
    let gone_at = gone_at.expect("still kept at seven days");
    assert!(gone_at <= OLDEST_S, "gone at {gone_at}");
}

/// A clock that ran far ahead and is then set right does not hold the age check off until the
/// wrong time comes round again: a batch written after the correction is still gone by seven
/// days, with sharing off.
#[test]
fn a_clock_set_back_after_running_ahead_still_clears_within_a_week() {
    let o = HeardOutbox::new(&dir("set-back"));
    let m = Mutex::new(client(true, false));
    let ahead = T0 + 365 * 86_400;
    o.append(&[heard_line(ahead - 60)]).unwrap();
    heard_tick_pass(&m, &o, ahead);
    // Set right: the next tick reads the true time, and a batch of that time is written.
    o.append(&[heard_line(T0)]).unwrap();
    for now in (T0..=T0 + OLDEST_S).step_by(60) {
        heard_tick_pass(&m, &o, now);
    }
    assert!(
        !o.contents().contains(&format!("\"t\":{T0},")),
        "the batch of the corrected clock outlived seven days"
    );
}

#[test]
fn it_survives_a_restart() {
    let d = dir("restart");
    HeardOutbox::new(&d)
        .append(&[heard_line(T0), heard_line(T0 + 15)])
        .unwrap();
    let again = HeardOutbox::new(&d);
    let m = Mutex::new(client(true, true));
    let mock = Mock::answering(vec![crate::osn::tests::ok(
        r#"{"accepted":2,"refused":[]}"#,
    )]);
    heard_upload_pass(&m, &again, &mock, "http://mock", || T0 + 60);
    assert_eq!(
        mock.asked.borrow()[0].1,
        body(&[heard_line(T0), heard_line(T0 + 15)])
    );
    assert!(again.is_empty());
}

fn reply(status: u16, body: &str, retry_after: Option<u64>) -> Result<Reply, String> {
    Ok(Reply {
        status,
        body: body.into(),
        retry_after,
    })
}

#[test]
fn every_row_of_the_reply_table() {
    let lines = [heard_line(T0), heard_line(T0 + 15)];
    for (answer, removed) in [
        (
            reply(
                200,
                r#"{"accepted":1,"refused":[{"i":1,"why":"dial: no"}]}"#,
                None,
            ),
            true,
        ),
        (reply(400, r#"{"why":"not JSON"}"#, None), true),
        (reply(413, "", None), true),
        (reply(500, "", None), false),
        (reply(503, r#"{"why":"not collecting"}"#, None), false),
        (reply(404, "", None), false),
        (reply(422, "", None), false),
        (reply(429, "", Some(60)), false),
        (Err("connection refused".to_string()), false),
    ] {
        let o = HeardOutbox::new(&dir("table"));
        o.append(&lines).unwrap();
        let what = format!("{answer:?}");
        let m = Mutex::new(client(true, true));
        let mock = Mock::answering(vec![answer]);
        heard_upload_pass(&m, &o, &mock, "http://mock", || T0 + 60);
        assert_eq!(mock.asked.borrow().len(), 1, "{what}");
        assert_eq!(o.is_empty(), removed, "{what}");
        if !removed {
            assert_eq!(
                o.contents().lines().count(),
                2,
                "{what}: the whole batch kept"
            );
        }
    }
}

/// A 429 keeps only the batches it held back for a limit and sends nothing before its
/// `Retry-After`; a failure waits five minutes; a success a minute.
#[test]
fn a_429_holds_and_a_failure_waits() {
    let o = HeardOutbox::new(&dir("429"));
    o.append(&[heard_line(T0), heard_line(T0 + 15), heard_line(T0 + 30)])
        .unwrap();
    let m = Mutex::new(client(true, true));
    let limited =
        r#"{"accepted":1,"refused":[{"i":1,"why":"limit: 90 an hour"},{"i":2,"why":"dial: no"}]}"#;
    let mock = Mock::answering(vec![
        reply(429, limited, Some(1200)),
        Err("timed out".into()),
        crate::osn::tests::ok(r#"{"accepted":1,"refused":[]}"#),
    ]);
    let start = T0 + 60;
    for now in start..start + 1200 {
        heard_upload_pass(&m, &o, &mock, "http://mock", || now);
    }
    assert_eq!(mock.asked.borrow().len(), 1, "held for the Retry-After");
    assert_eq!(
        o.contents(),
        format!("{}\n", heard_line(T0 + 15)),
        "only the limited one kept"
    );
    heard_upload_pass(&m, &o, &mock, "http://mock", || start + 1200);
    assert_eq!(mock.asked.borrow().len(), 2, "sent again once it passed");
    for now in start + 1200..start + 1200 + UPLOAD_EVERY {
        heard_upload_pass(&m, &o, &mock, "http://mock", || now);
    }
    assert_eq!(mock.asked.borrow().len(), 2, "no reply: five minutes");
    heard_upload_pass(&m, &o, &mock, "http://mock", || start + 1200 + UPLOAD_EVERY);
    assert_eq!(mock.asked.borrow().len(), 3);
    assert!(o.is_empty());
    // Switching off does not shorten a 429's hold.
    let mut c = client(true, true);
    c.heard_upload_done(
        T0,
        &Sent::Kept {
            status: 429,
            retry_after: Some(900),
        },
    );
    c.configure(ctx(true, false));
    c.configure(Context {
        switches: Switches {
            take_part: true,
            show_scores: false,
            heard: true,
        },
        ..ctx(true, false)
    });
    assert!(!c.begin_heard_upload(T0 + 899));
    assert!(c.begin_heard_upload(T0 + 900));
}
const UPLOAD_EVERY: u64 = crate::osn::UPLOAD_EVERY_S;

#[test]
fn fifteen_batches_a_request_under_the_body_cap() {
    let o = HeardOutbox::new(&dir("per"));
    let lines: Vec<String> = (0..20).map(|i| heard_line(T0 + 15 * i)).collect();
    o.append(&lines).unwrap();
    assert_eq!(o.batch(), lines[..PER_REQUEST].to_vec());
    let big = |t: u64| {
        heard_line(t).replace(
            "\"dec\":[]",
            &format!("\"dec\":[],\"pad\":\"{}\"", "x".repeat(25_000)),
        )
    };
    let o = HeardOutbox::new(&dir("body"));
    o.append(&[big(T0), big(T0 + 15), big(T0 + 30)]).unwrap();
    assert_eq!(o.batch().len(), 2, "under {MAX_BODY} bytes");
}

// ---- promise 5: nothing waits for it ----

/// The hooks only copy into memory: with sending on, a fold of a full period of decodes into the
/// client takes no file and no request. A server that never answers holds no lock the hooks need
/// (the shell's test with the real HTTP client shows the same with its 20 s limit).
#[test]
fn the_hooks_never_wait_for_a_post() {
    struct Hangs(std::sync::mpsc::Receiver<()>);
    impl Poster for Hangs {
        fn take_present(&self, _: &Mutex<Osn>) -> bool {
            true
        }
        fn post_json(&self, _: crate::osn::Leave, _: &str, _: &str) -> Result<Reply, String> {
            let _ = self.0.recv_timeout(std::time::Duration::from_secs(10));
            Err("timed out".into())
        }
    }
    let o = HeardOutbox::new(&dir("hang"));
    o.append(&[heard_line(T0)]).unwrap();
    let m = std::sync::Arc::new(Mutex::new(client(true, true)));
    let (release, wait) = std::sync::mpsc::channel();
    let worker = {
        let m = m.clone();
        std::thread::spawn(move || {
            heard_upload_pass(&m, &o, &Hangs(wait), "http://mock", || T0 + 60)
        })
    };
    std::thread::sleep(std::time::Duration::from_millis(200));
    let started = std::time::Instant::now();
    let decodes: Vec<modes::Decode> = (0..150)
        .map(|i| dec(&format!("CQ K{i}AB FN42"), -10, 0.0, 200.0 + i as f32))
        .collect();
    lock(&m).on_heard(h(T0 + 60), "20m", DIAL, "FT8", &decodes);
    lock(&m).on_heard_done(h(T0 + 60), "20m", DIAL, "FT8");
    assert!(
        started.elapsed() < std::time::Duration::from_millis(100),
        "the hooks waited"
    );
    assert!(
        !lock(&m).begin_heard_upload(T0 + 200),
        "one post in flight at most"
    );
    release.send(()).unwrap();
    worker.join().unwrap();
}

// ---- the transmitted message: a locator goes at four characters ----

/// The message an over carried is sent (the operator's call), with every locator in it cut to its
/// first four characters, as the network's own rule for a transmitted message has it: a six-, eight-
/// or ten-character locator anywhere in the message, in any case, goes as its square, and nothing
/// else in the message changes. A four-character locator, a callsign, a report and anything that
/// only looks like a locator stay as they were.
#[test]
fn a_locator_in_the_message_goes_at_four_characters() {
    for (sent, want) in [
        // The operator's example, and a locator in each position.
        ("Q0TEST Q2DX JO22OI", "Q0TEST Q2DX JO22"),
        ("JO22OI Q0TEST Q2DX", "JO22 Q0TEST Q2DX"),
        ("Q0TEST JO22OI Q2DX", "Q0TEST JO22 Q2DX"),
        ("JO22OI", "JO22"),
        // Any case, kept as typed.
        ("q0test q2dx jo22oi", "q0test q2dx jo22"),
        ("Q0TEST Q2DX Jo22oI", "Q0TEST Q2DX Jo22"),
        // Eight and ten characters go to four as well.
        ("Q0TEST Q2DX JO22OI45", "Q0TEST Q2DX JO22"),
        ("QTH jo22oi45ab", "QTH jo22"),
        // Two in one message; one bounded by punctuation, not spaces.
        ("FN31PR JO22OI", "FN31 JO22"),
        ("QTH:JO22OI.", "QTH:JO22."),
        ("K1ABC/FN31PR", "K1ABC/FN31"),
        // A contest exchange with a six-character locator.
        (
            "PA3XYZ/P G4ABC/P R 570007 IO91NP",
            "PA3XYZ/P G4ABC/P R 570007 IO91",
        ),
        // Unchanged: four characters, callsigns, reports, and what is not a locator.
        ("CQ W9XYZ EN52", "CQ W9XYZ EN52"),
        ("K1ABC W9XYZ RR73", "K1ABC W9XYZ RR73"),
        ("K1ABC W9XYZ R-15", "K1ABC W9XYZ R-15"),
        ("CQ DX W9XYZ/R EN52", "CQ DX W9XYZ/R EN52"),
        ("QTH JO22OIX", "QTH JO22OIX"),
        ("QTH JO22OI4", "QTH JO22OI4"),
        ("QTH JO22OI45A", "QTH JO22OI45A"),
        ("QTH JO22OIAB", "QTH JO22OIAB"),
        ("QTH SA22OI", "QTH SA22OI"),
        ("QTH JO22YZ", "QTH JO22YZ"),
        ("QTH JO2OIX", "QTH JO2OIX"),
        ("TNX 73 GL", "TNX 73 GL"),
    ] {
        assert_eq!(locators_at_four(sent, &[]), want, "{sent:?}");
        let slot = serde_json::to_value(tx_slot(
            h(T0),
            &[TxFacts {
                msg: Some(sent.into()),
                ..over()
            }],
            SEND_TRANSMITTED_MESSAGE,
        ))
        .unwrap();
        // Nothing but the message's locators changes: the period, the offset and the power.
        assert_eq!(
            slot,
            json!({"t": T0, "tx": true, "msg": want, "df": 1524, "powerW": 50.0, "powerSrc": "radio"}),
            "{sent:?}"
        );
    }
}

/// `msg` as it goes in a transmitting period, from an over known to carry `calls`.
fn sent_as(msg: &str, calls: &[&str]) -> String {
    tx_slot(
        h(T0),
        &[TxFacts {
            msg: Some(msg.into()),
            calls: calls.iter().map(|c| c.to_string()).collect(),
            ..over()
        }],
        SEND_TRANSMITTED_MESSAGE,
    )
    .msg
    .expect("the message goes")
}

/// A callsign shaped like a six-character locator is a callsign, never cut: the station's own
/// call and the one it works, whole or as the base call around a `/`, and a call in FT8's hashed
/// brackets, which hold nothing but a call. Every other locator in the message is still cut, a
/// third party's call of that shape included (it carries no position either way).
#[test]
fn a_callsign_shaped_like_a_locator_is_never_cut() {
    for (sent, calls, want) in [
        // The station's own call.
        ("CQ RP80AB KO85", &["RP80AB"][..], "CQ RP80AB KO85"),
        ("CQ RP80AB KO85", &["rp80ab"][..], "CQ RP80AB KO85"),
        (
            "PA38MW/LH K1ABC -10",
            &["PA38MW/LH", "K1ABC"][..],
            "PA38MW/LH K1ABC -10",
        ),
        // The call being worked.
        (
            "W9XYZ RA27AA KO85",
            &["W9XYZ", "RA27AA"][..],
            "W9XYZ RA27AA KO85",
        ),
        (
            "RP67KE K1ABC -12",
            &["K1ABC", "RP67KE"][..],
            "RP67KE K1ABC -12",
        ),
        (
            "RP67KE/P K1ABC R-12",
            &["K1ABC", "RP67KE/P"][..],
            "RP67KE/P K1ABC R-12",
        ),
        // Every segment of a known compound call, not only its base call.
        ("CQ RP80AB/VP2E", &["RP80AB/VP2E"][..], "CQ RP80AB/VP2E"),
        (
            "CQ AB12CD/RA27AA",
            &["AB12CD/RA27AA"][..],
            "CQ AB12CD/RA27AA",
        ),
        // Inside FT8's hashed brackets, known or not.
        ("<GB22GD> W9XYZ RR73", &["W9XYZ"][..], "<GB22GD> W9XYZ RR73"),
        ("<RP80AB/P> W9XYZ 73", &["W9XYZ"][..], "<RP80AB/P> W9XYZ 73"),
        ("W9XYZ <GB22GD> -05", &["W9XYZ"][..], "W9XYZ <GB22GD> -05"),
        // Still cut: a locator beside a known call, free text, a contest exchange, a bracket
        // that never closes, and a call that is neither the station's nor its partner's.
        ("RP80AB QTH KO85AB", &["RP80AB"][..], "RP80AB QTH KO85"),
        ("QTH JO22OI", &["W9XYZ"][..], "QTH JO22"),
        ("QTH JO22OI", &["RP80AB", "RA27AA"][..], "QTH JO22"),
        (
            "PA3XYZ/P G4ABC/P R 570007 IO91NP",
            &["G4ABC/P", "PA3XYZ/P"][..],
            "PA3XYZ/P G4ABC/P R 570007 IO91",
        ),
        (
            "Q0TEST Q2DX JO22OI",
            &["Q2DX", "Q0TEST"][..],
            "Q0TEST Q2DX JO22",
        ),
        ("QTH <JO22OI", &["W9XYZ"][..], "QTH <JO22"),
        ("TNX RB27AA", &["W9XYZ"][..], "TNX RB27"),
    ] {
        assert_eq!(sent_as(sent, calls), want, "{sent:?} from {calls:?}");
    }
}

/// Every exact call of a locator's shape in the country file Nexus ships (special-event and
/// other calls the prefix rules cannot place), as the station's own call, as the call being
/// worked and in hashed brackets: never cut. Each is cut with no call known, so the sweep is
/// a sweep of calls the cut would otherwise take.
#[test]
fn no_call_of_a_locators_shape_in_the_country_file_is_cut() {
    let cty = std::fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../propagation/data/cty.dat"),
    )
    .expect("the country file");
    let calls: Vec<&str> = cty
        .split([',', ';', '\n', ' '])
        .filter_map(|e| e.trim().strip_prefix('='))
        .map(|e| &e[..e.find(['(', '[', '<', '{', '~']).unwrap_or(e.len())])
        .filter(|c| is_fine_locator(&tempo_core::message::base_call(c)))
        .collect();
    assert!(calls.len() > 400, "premise: {} such calls", calls.len());
    for call in calls {
        let own = format!("CQ {call} KO85");
        assert_ne!(
            sent_as(&own, &[]),
            own,
            "premise: {call} is cut with no call known"
        );
        assert_eq!(sent_as(&own, &[call]), own, "own call");
        let dx = format!("{call} W9XYZ -12");
        assert_eq!(sent_as(&dx, &["W9XYZ", call]), dx, "the call worked");
        let hashed = format!("<{call}> W9XYZ RR73");
        assert_eq!(sent_as(&hashed, &["W9XYZ"]), hashed, "hashed");
    }
}

/// The message goes, as the operator decided, with its locator at four characters, through the
/// builder to the bytes posted, and the batch still matches the schema.
#[test]
fn the_message_goes_with_its_locator_at_four_and_matches_the_schema() {
    let mut b = builder();
    b.transmitted(
        h(T0),
        "20m",
        DIAL,
        "FT8",
        TxFacts {
            msg: Some("Q0TEST Q2DX JO22OI".into()),
            ..over()
        },
    );
    let batches = b.tick(T0 + 60);
    let lines: Vec<String> = batches
        .iter()
        .map(|b| serde_json::to_string(b).unwrap())
        .collect();
    assert!(
        lines.iter().all(|l| !l.contains("JO22OI")),
        "the six characters never go: {lines:?}"
    );
    let posted: Value = serde_json::from_str(&body(&lines)).unwrap();
    assert_eq!(posted["batches"][0]["slots"][0]["msg"], "Q0TEST Q2DX JO22");
    check(&schema(), &posted).unwrap();
}

// ---- the counts Settings shows, and "Delete unsent" ----

/// A batch line whose periods hold `decodes` decoded messages each (`None`: a transmitting period).
fn counted_line(t: u64, periods: &[Option<usize>]) -> String {
    let slots: Vec<Value> = periods
        .iter()
        .enumerate()
        .map(|(n, p)| {
            let t = t + 15 * n as u64;
            match p {
                Some(k) => json!({"t": t, "dec": (0..*k)
                    .map(|i| json!({"df": 1000 + i, "snr": -10, "dt": 0.1, "msg": "CQ K1ABC FN42"}))
                    .collect::<Vec<_>>()}),
                None => json!({"t": t, "tx": true}),
            }
        })
        .collect();
    json!({"v":1,"kind":"heard","call":"W9XYZ","me":"EN52","app":APP,"src":SRC,"band":"20m",
        "dial":DIAL,"mode":"FT8","slots":slots})
    .to_string()
}

fn count(periods: u64, messages: u64) -> HeardCount {
    HeardCount { periods, messages }
}

/// Settings shows how many periods, and decoded messages in them, were sent and are waiting.
/// Sent is what the server took (a refused batch and one a limit held back are not sent), a
/// running total that outlives a restart; waiting is what the file holds now.
#[test]
fn the_counts_are_periods_and_decoded_messages_sent_and_waiting() {
    let d = dir("counts");
    let o = HeardOutbox::new(&d);
    assert_eq!((o.waiting(), o.counted_sent()), (count(0, 0), count(0, 0)));
    let a = counted_line(T0, &[Some(3), None]);
    let b = counted_line(T0 + 30, &[Some(0)]);
    let c = counted_line(T0 + 45, &[Some(2)]);
    o.append(&[a, b, c]).unwrap();
    assert_eq!(
        o.waiting(),
        count(4, 5),
        "a transmitting period counts, its message is no decode"
    );
    let m = Mutex::new(client(true, true));
    let mock = Mock::answering(vec![reply(
        200,
        r#"{"accepted":2,"refused":[{"i":1,"why":"dial: no"}]}"#,
        None,
    )]);
    heard_upload_pass(&m, &o, &mock, "http://mock", || T0 + 60);
    assert_eq!(
        o.counted_sent(),
        count(3, 5),
        "the refused batch is not counted"
    );
    assert_eq!(o.waiting(), count(0, 0));
    // A limit holds the first back and takes the second.
    let held = counted_line(T0 + 60, &[Some(1)]);
    let taken = counted_line(T0 + 75, &[Some(4), Some(1)]);
    o.append(&[held.clone(), taken]).unwrap();
    let mock = Mock::answering(vec![reply(
        429,
        r#"{"accepted":1,"refused":[{"i":0,"why":"limit: hour"}]}"#,
        Some(60),
    )]);
    heard_upload_pass(&m, &o, &mock, "http://mock", || T0 + 200);
    assert_eq!(o.counted_sent(), count(5, 10));
    assert_eq!(o.waiting(), count(1, 1));
    assert_eq!(o.contents(), format!("{held}\n"));
    // Kept unsent: no count moves.
    let mock = Mock::answering(vec![reply(500, "", None)]);
    heard_upload_pass(&m, &o, &mock, "http://mock", || T0 + 2000);
    assert_eq!(mock.asked.borrow().len(), 1, "CONTROL: it was posted");
    assert_eq!((o.waiting(), o.counted_sent()), (count(1, 1), count(5, 10)));
    let again = HeardOutbox::new(&d);
    assert_eq!(
        (again.waiting(), again.counted_sent()),
        (count(1, 1), count(5, 10)),
        "a restart"
    );
}

/// "Delete unsent" empties the heard outbox at once, and nothing else: what was sent stays
/// counted, and the outcome records are untouched.
#[test]
fn delete_unsent_empties_the_heard_outbox_and_only_it() {
    let d = dir("delete");
    let outcomes = crate::osn_outbox::Outbox::new(&d);
    outcomes
        .append(&["{\"kind\":\"call\"}".to_string()])
        .unwrap();
    let o = HeardOutbox::new(&d);
    o.append(&[counted_line(T0, &[Some(2)])]).unwrap();
    let m = Mutex::new(client(true, true));
    let mock = Mock::answering(vec![reply(200, r#"{"accepted":1,"refused":[]}"#, None)]);
    heard_upload_pass(&m, &o, &mock, "http://mock", || T0 + 60);
    o.append(&[
        counted_line(T0 + 60, &[Some(1)]),
        counted_line(T0 + 75, &[Some(3)]),
    ])
    .unwrap();
    assert_eq!(o.waiting(), count(2, 4), "CONTROL: something waits");
    heard_delete_unsent(&m, &o).unwrap();
    assert!(o.is_empty() && o.contents().is_empty());
    assert_eq!((o.waiting(), o.counted_sent()), (count(0, 0), count(1, 2)));
    assert_eq!(outcomes.contents(), "{\"kind\":\"call\"}\n", "untouched");
    let mock = Mock::answering(vec![]);
    heard_upload_pass(&m, &o, &mock, "http://mock", || T0 + 5000);
    assert!(mock.asked.borrow().is_empty(), "nothing left to post");
}

/// "Delete unsent decodes" also removes what a crash between writing the next file and renaming
/// it left beside the outbox: after the press no unsent decode is left on disk.
#[test]
fn delete_unsent_also_removes_a_leftover_next_file() {
    let d = dir("delete-next");
    let o = HeardOutbox::new(&d);
    o.append(&[heard_line(T0)]).unwrap();
    let next = d.join(format!("{FILE_NAME}.next"));
    std::fs::write(&next, format!("{}\n", heard_line(T0 + 15))).unwrap();
    assert!(next.exists(), "CONTROL: the leftover is there");
    heard_delete_unsent(&Mutex::new(client(true, true)), &o).unwrap();
    assert!(o.is_empty(), "the outbox");
    assert!(!next.exists(), "the leftover next file");
}

/// "Delete unsent decodes" also forgets what is still held in memory, so nothing collected before
/// the press is sent after it: periods finished but not yet ticked into the file, a period still
/// waiting for its full decode pass, and evidence for those periods that arrives after the press.
#[test]
fn delete_unsent_forgets_what_is_held_in_memory_too() {
    let run = |delete: bool| {
        let o = HeardOutbox::new(&dir(&format!("forget-{delete}")));
        let mut c = client(true, true);
        feed(&mut c);
        // A period whose full pass is still to come at the press.
        c.on_heard(
            h(T0 + 45),
            "20m",
            DIAL,
            "FT8",
            &[dec("CQ K2DEF FN31", -5, 0.1, 900.0)],
        );
        let m = Mutex::new(c);
        if delete {
            heard_delete_unsent(&m, &o).unwrap();
        }
        // After the press: the late pass of that period, then the minute's tick and a post.
        lock(&m).on_heard_done(h(T0 + 45), "20m", DIAL, "FT8");
        heard_tick_pass(&m, &o, T0 + 120);
        let mock = Mock::answering(vec![reply(200, r#"{"accepted":1,"refused":[]}"#, None)]);
        heard_upload_pass(&m, &o, &mock, "http://mock", || T0 + 120);
        let asked = mock.asked.borrow().len();
        // A period that starts after the press is collected and sent as ever.
        lock(&m).on_heard(
            h(T0 + 150),
            "20m",
            DIAL,
            "FT8",
            &[dec("CQ K3GHI FN20", -7, 0.3, 1500.0)],
        );
        lock(&m).on_heard_done(h(T0 + 150), "20m", DIAL, "FT8");
        heard_tick_pass(&m, &o, T0 + 240);
        (asked, o.waiting())
    };
    assert_eq!(
        run(false),
        (1, count(1, 1)),
        "CONTROL: without the press, what was held is posted"
    );
    assert_eq!(
        run(true),
        (0, count(1, 1)),
        "nothing from before the press is posted; a later period is"
    );
}

/// A batch the server took leaves the outbox even when the running count cannot be written: the
/// count is for display, and a batch left behind would be posted again.
#[test]
fn a_count_that_cannot_be_written_never_sends_a_batch_twice() {
    let d = dir("count-fails");
    std::fs::create_dir_all(d.join(COUNT_NAME)).unwrap();
    for (status, body) in [
        (200, r#"{"accepted":1,"refused":[]}"#),
        (429, r#"{"accepted":1,"refused":[]}"#),
    ] {
        let o = HeardOutbox::new(&d);
        o.append(&[counted_line(T0, &[Some(2)])]).unwrap();
        let m = Mutex::new(client(true, true));
        let mock = Mock::answering(vec![reply(status, body, Some(60))]);
        heard_upload_pass(&m, &o, &mock, "http://mock", || T0 + 60);
        assert_eq!(
            mock.asked.borrow().len(),
            1,
            "{status}: CONTROL: it was posted"
        );
        assert!(
            o.is_empty(),
            "{status}: the taken batch is still in the outbox"
        );
    }
}

// ---- no word of a period the radio's sound did not come in for ----

/// What a full pass is given, as [`sound_throughout`] judges it: the last second may be missing
/// (a card may be late), more may not, in FT8's full pass, the JTDX-style decoder's and FT4's.
#[test]
fn sound_is_sound_for_nearly_the_whole_period() {
    // A step of the 16 bits up and down, once a block: the quietest there is.
    let sound = |n: usize| -> Vec<f32> {
        (0..n)
            .map(|i| match i % 1_200 {
                3 => 1.0 / 32_767.0,
                600 => -1.0 / 32_767.0,
                _ => 0.0,
            })
            .collect()
    };
    for (mode, pass) in [
        ("FT8", 50 * 3_456),
        ("FT8 JTDX", 48 * 3_456),
        ("FT4", 21 * 3_456),
    ] {
        let framed = |heard: usize| {
            let mut f = sound(heard);
            f.resize(pass, 0.0);
            f
        };
        assert!(sound_throughout(&framed(pass)), "{mode}: the full pass's");
        assert!(
            sound_throughout(&framed(pass - 9_600)),
            "{mode}: 0.8 s late"
        );
        assert!(
            !sound_throughout(&framed(pass - 14_400)),
            "{mode}: 1.2 s missing"
        );
        assert!(!sound_throughout(&framed(0)), "{mode}: silence");
        // A constant, with one step of rounding on it.
        let still: Vec<f32> = (0..pass)
            .map(|i| (100.0 + (i % 2) as f32) / 32_767.0)
            .collect();
        assert!(!sound_throughout(&still), "{mode}: a frozen value");
    }
    assert!(!sound_throughout(&[]), "no audio at all");
    assert!(!sound_throughout(&[0.0; 6_000]), "half a second of silence");
}

/// Without the sound's proof an empty period is left out, one with decodes goes, and one
/// transmitted in is told as transmitting, as ever.
#[test]
fn an_empty_period_without_sound_is_left_out() {
    let mut b = builder();
    b.finished_without_sound(h(T0), "20m", DIAL, "FT8");
    b.decoded(
        h(T0 + 15),
        "20m",
        DIAL,
        "FT8",
        &[dec("CQ K1ABC FN42", -5, 0.1, 1500.0)],
    );
    b.finished_without_sound(h(T0 + 15), "20m", DIAL, "FT8");
    b.transmitted(h(T0 + 30), "20m", DIAL, "FT8", TxFacts::default());
    b.finished_without_sound(h(T0 + 30), "20m", DIAL, "FT8");
    // CONTROL: with it, a quiet band.
    b.finished(h(T0 + 45), "20m", DIAL, "FT8");
    let out = values(&b.tick(T0 + 120));
    assert_eq!(out.len(), 1, "{out:?}");
    let slots = out[0]["slots"].as_array().unwrap();
    assert_eq!(slots.len(), 3, "{slots:?}");
    assert_eq!(slots[0]["t"], json!(T0 + 15));
    assert_eq!(slots[0]["dec"].as_array().unwrap().len(), 1);
    assert_eq!(slots[1], json!({"t": T0 + 30, "tx": true}));
    assert_eq!(slots[2], json!({"t": T0 + 45, "dec": []}));
}
