//! The Open Spotting Network's worked cases (`examples/v0/cases/` of its repository), played
//! through Nexus's own use of the shared library: the engine's hooks on [`Osn`] with the texts the
//! engine hands them, Nexus's score replies, and the records [`Osn::tick`] keeps. Every program
//! taking part must give exactly the records each case expects; this holds Nexus to them, but for
//! the band-change records (`qsy`), which Nexus does not make: it must give none where a case
//! expects one.
//!
//! The cases are read from the library's own checkout at the commit `tempo-app`'s `Cargo.toml`
//! pins, which cargo fetched to build it, so they always belong to the rules Nexus links and are
//! never copied into this repository.
//!
//! How each event reaches Nexus: `tx` is an over handed to the radio addressed to the station
//! (`Osn::on_keyed`), `cq` a CQ over, `decode` a decode from the station (addressed to the
//! operator or a CQ), `signOff` a decoded RR73 addressed to the operator (in Nexus that is a
//! decode too), `logged` a log entry, `bandClick` nothing (Nexus does not report one), and
//! `scoreReply` a successful score reply through `Osn::score_request` and `Osn::score_done`: one
//! request for each band and mode the case transmits on, naming every station it transmits to
//! there, since Nexus keeps a call record only with a request on its band and mode that named the
//! station (the guide's pairing rule; a case's `scoreReply` names neither). A case's score at a
//! transmission is the score Nexus holds for that station then; it is put in the held scores as a
//! reply would leave it. The case's `app` is replaced with Nexus's own.

use super::*;
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::PathBuf;

/// The pinned commit of `osn-outcome`, read from `tempo-app`'s `Cargo.toml`.
fn pinned_rev() -> String {
    let manifest = include_str!("../../Cargo.toml");
    let line = manifest
        .lines()
        .find(|l| l.starts_with("osn-outcome"))
        .expect("osn-outcome in Cargo.toml");
    let rev = line.split("rev = \"").nth(1).expect("a pinned rev");
    rev[..rev.find('"').expect("a quoted rev")].to_string()
}

/// `examples/v0/cases` in cargo's checkout of the pinned commit.
fn cases_dir() -> PathBuf {
    let home = std::env::var_os("CARGO_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".cargo")))
        .expect("CARGO_HOME or HOME");
    let short = &pinned_rev()[..7];
    let checkouts = home.join("git").join("checkouts");
    std::fs::read_dir(&checkouts)
        .unwrap_or_else(|e| panic!("{}: {e}", checkouts.display()))
        .filter_map(|d| d.ok())
        .filter(|d| {
            d.file_name()
                .to_string_lossy()
                .starts_with("open-spotting-network-")
        })
        .map(|d| d.path().join(short).join("examples/v0/cases"))
        .find(|p| p.is_dir())
        .unwrap_or_else(|| {
            panic!(
                "no checkout of the OSN repository at {short} under {}",
                checkouts.display()
            )
        })
}

fn text<'a>(e: &'a Value, key: &str) -> &'a str {
    e[key]
        .as_str()
        .unwrap_or_else(|| panic!("{key} must be text in {e}"))
}

/// The case's score at this event, held for `station` on `band` in `mode` as a score reply
/// leaves it.
fn hold(o: &mut Osn, e: &Value, t: u64, station: &str, band: &str, mode: &str) {
    if let Some(s) = e.get("score") {
        o.held.insert(
            (
                base_call(station),
                band.to_string(),
                reported_mode(mode).expect("a case's mode is FT8 or FT4"),
            ),
            Held {
                p: s["p"].as_f64().expect("score.p") as f32,
                show: s["shown"].as_bool().expect("score.shown"),
                until: t + 120,
            },
        );
    }
}

/// Plays one case through Nexus. What went wrong, or nothing.
fn play(case: &Value) -> Result<(), String> {
    let me = &case["station"];
    let ctx = Context {
        switches: Switches {
            take_part: true,
            show_scores: true,
            heard: false,
        },
        call: text(me, "call").to_string(),
        grid: text(me, "locator").to_string(),
        band: Some("20m".into()),
        mode: "FT8".into(),
        selected: None,
        station: StationFacts::default(),
        read_at_half: 0,
    };
    let mut o = Osn::new("9.9.9");
    o.configure(ctx.clone());
    let (my_call, my_grid) = my_identity(&ctx.call, &ctx.grid).ok_or("not an identity")?;
    let my = base_call(&my_call);
    // The stations the case transmits to, by band and mode: what its score replies name.
    let mut calls_on: BTreeMap<(String, &'static str), Vec<String>> = BTreeMap::new();
    for e in case["events"].as_array().expect("events") {
        if text(e, "event") == "tx" {
            let band = e["band"].as_str().unwrap_or("20m").to_string();
            let mode = reported_mode(e["mode"].as_str().unwrap_or("FT8")).expect("FT8 or FT4");
            calls_on
                .entry((band, mode))
                .or_default()
                .push(text(e, "to").to_string());
        }
    }
    if calls_on.is_empty() {
        calls_on.insert(("20m".into(), "FT8"), Vec::new());
    }
    for e in case["events"].as_array().expect("events") {
        let t = e["t"].as_u64().expect("t");
        let band = e["band"].as_str().unwrap_or("20m");
        let mode = e["mode"].as_str().unwrap_or("FT8");
        match text(e, "event") {
            "cq" => o.on_keyed(t, &format!("CQ {my} {my_grid}"), band, mode),
            "tx" => {
                let to = text(e, "to");
                hold(&mut o, e, t, to, band, mode);
                o.on_keyed(t, &format!("{to} {my} -10"), band, mode);
            }
            "decode" => {
                let from = text(e, "from");
                let snr = e["snr"].as_i64().expect("snr") as i32;
                let msg = if e["toMe"].as_bool().expect("toMe") {
                    format!("{my} {from} -05")
                } else {
                    format!("CQ {from} FN42")
                };
                o.on_decoded(t, &msg, snr, band, mode);
            }
            "signOff" => {
                let from = text(e, "from");
                o.on_decoded(t, &format!("{my} {from} RR73"), -10, band, mode);
            }
            "logged" => o.on_logged(t, text(e, "call"), band, mode),
            "bandClick" => {}
            "scoreReply" => {
                for ((band, mode), calls) in &calls_on {
                    // Each station decoded here a moment ago, so the request names it; Q9ZZ too, so
                    // there is something to ask about. Put back as it was after.
                    let mut asked: Vec<String> = calls.clone();
                    asked.push("Q9ZZ".into());
                    let keys: Vec<_> = asked
                        .iter()
                        .map(|c| (c.clone(), band.clone(), *mode))
                        .collect();
                    let before: Vec<_> = keys.iter().map(|k| o.heard.get(k).copied()).collect();
                    for k in &keys {
                        o.heard.insert(k.clone(), (t, None));
                    }
                    o.ctx.band = Some(band.clone());
                    o.ctx.mode = mode.to_string();
                    o.next_score_at = 0;
                    o.score_request(t)
                        .ok_or(format!("no score request due at {t} on {band} {mode}"))?;
                    o.score_done(
                        t,
                        Ok(Reply {
                            status: 200,
                            body: r#"{"v":1,"asOf":1,"ttl":120,"me":null,"scores":[],"attribution":""}"#
                                .into(),
                            ..Default::default()
                        }),
                    );
                    for (k, was) in keys.into_iter().zip(before) {
                        match was {
                            Some(v) => o.heard.insert(k, v),
                            None => o.heard.remove(&k),
                        };
                    }
                }
                o.ctx.band = ctx.band.clone();
                o.ctx.mode = ctx.mode.clone();
            }
            "tick" => {
                let got: Vec<Value> = o
                    .tick(t)
                    .iter()
                    .map(|l| serde_json::from_str(l).unwrap())
                    .collect();
                let mut want = e["expect"].as_array().expect("expect").clone();
                want.retain(|r| r["kind"] != "qsy");
                for r in &mut want {
                    r["app"] = Value::String(o.app.clone());
                }
                if got != want {
                    return Err(format!(
                        "tick at {t}: expected {}, got {}",
                        Value::Array(want),
                        Value::Array(got)
                    ));
                }
            }
            other => return Err(format!("unknown event {other}")),
        }
    }
    Ok(())
}

/// All 25 cases of the pinned commit give exactly the call records they expect, and no others,
/// played through Nexus.
#[test]
fn every_worked_case_gives_exactly_its_call_records_through_nexus() {
    let dir = cases_dir();
    let mut paths: Vec<PathBuf> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|f| f.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    paths.sort();
    assert_eq!(paths.len(), 25, "the cases in {}", dir.display());
    let failed: Vec<String> = paths
        .iter()
        .filter_map(|p| {
            let case: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
            play(&case)
                .err()
                .map(|why| format!("{}: {why}", p.file_name().unwrap().to_string_lossy()))
        })
        .collect();
    assert!(failed.is_empty(), "{}", failed.join("\n"));
}
