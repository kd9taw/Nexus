//! "Count new modes by class": with the setting on, a new mode is one of CW, Phone and Digital, as
//! the DXCC mode awards count, and every answer made from the needs model says so: the Needed
//! board's rows, an activator's and a watched station's own rows, the Pounce alert, and the
//! DXpedition cards with the modes they name. Off (as it ships), `needs_each_mode.rs` holds.
//!
//! The log throughout is a mixed one: The Gambia on 20 m SSB (confirmed) and 40 m FT8.

use propagation::needalert::{rank, score_slots, watched_alert, Heard, NeedAlert};
use propagation::pounce::{PounceGate, PounceThreshold};
use propagation::{
    activation_alert, Band, DxpeditionPlan, DxpeditionTracker, LogNeeds, NeedKind, NeedTag,
    OperatorNeeds, OtaSpot, PropAdvisor, SpaceWx,
};
use serde_json::Value;

const NOW: i64 = 1_780_000_000;

fn log(contacts: &[(&str, &str, &str, bool)], by_class: bool) -> LogNeeds {
    let mut n = LogNeeds::new();
    n.count_new_mode_by_class(by_class);
    for (call, band, mode, confirmed) in contacts {
        n.add(call, band, mode, None, None, *confirmed);
    }
    n
}

fn mixed(by_class: bool) -> LogNeeds {
    log(
        &[
            ("C56YK", "20m", "SSB", true),
            ("C5AAA", "40m", "FT8", false),
        ],
        by_class,
    )
}

fn ssb_only(by_class: bool) -> LogNeeds {
    log(&[("C56YK", "20m", "SSB", true)], by_class)
}

fn is_new_mode(a: &NeedAlert) -> bool {
    a.tags.contains(&NeedTag::NewMode)
}

/// The table the desktop's windows are held to as well (`modeKeys.shared.test.ts`): the engine's
/// row for the heard station, field by field, or no row at all.
#[test]
fn each_scenario_is_answered_as_the_table_says() {
    let t: Value = serde_json::from_str(include_str!(
        "../../../ui/src/features/__fixtures__/mode-keys.json"
    ))
    .expect("mode-keys.json parses");
    let rows = t["byClassScenarios"].as_array().expect("byClassScenarios");
    assert!(!rows.is_empty());
    let text = |v: &Value| v.as_str().expect("text").to_string();
    for s in rows {
        let name = text(&s["name"]);
        let mut n = LogNeeds::new();
        n.count_new_mode_by_class(true);
        for q in s["log"].as_array().expect("log") {
            let confirmed = q["confirmed"].as_bool().expect("confirmed");
            n.add(
                &text(&q["call"]),
                &text(&q["band"]),
                &text(&q["mode"]),
                None,
                None,
                confirmed,
            );
        }
        let h = &s["heard"];
        let (call, band, mode) = (text(&h["call"]), text(&h["band"]), text(&h["mode"]));
        let row = score_slots(&call, &band, &mode, None, None, &n, &n.slots());
        match s["alert"].as_object() {
            None => assert!(row.is_none(), "{name}: expected no row, got {row:?}"),
            Some(want) => {
                let got = serde_json::to_value(row.expect(&name)).expect("serializes");
                for (field, value) in want {
                    assert_eq!(&got[field], value, "{name}: {field} of {got}");
                }
            }
        }
    }
}

/// The Needed board: C5R heard on RTTY, FT4 and CW. Each mode on its own, all three are new; by
/// class only CW is, and its row says so on the wire. Off, the wire has no such field.
#[test]
fn the_board_lists_only_the_classes_never_worked() {
    let heard: Vec<Heard> = ["RTTY", "FT4", "CW"]
        .iter()
        .map(|mode| Heard {
            call: "C5R".into(),
            band: "20m".into(),
            mode: (*mode).into(),
            freq_mhz: None,
            admitted_at: None,
            rule: "",
            evidence: None,
            grid: None,
            us_state: None,
            iota: None,
        })
        .collect();
    let board = |by_class: bool| -> Vec<NeedAlert> {
        let n = mixed(by_class);
        rank(&heard, &n, &n.slots())
    };
    let new = |rows: &[NeedAlert]| -> Vec<String> {
        let mut v: Vec<String> = rows
            .iter()
            .filter(|a| is_new_mode(a))
            .map(|a| a.headline.clone())
            .collect();
        v.sort();
        v
    };
    assert_eq!(
        new(&board(false)),
        [
            "New mode — CW The Gambia (any band)",
            "New mode — FT4 The Gambia (any band)",
            "New mode — RTTY The Gambia (any band)",
        ]
    );
    assert_eq!(
        new(&board(true)),
        ["New mode — CW The Gambia (any band)"],
        "Digital is worked, on FT8"
    );
    assert!(board(true).iter().all(|a| a.new_mode_by_class));
    let off = serde_json::to_string(&board(false)).expect("serializes");
    assert!(!off.contains("newModeByClass"), "{off}");
    // The flag is about the New mode need: a row without one does not carry it.
    let n = log(&[("C56YK", "20m", "FT8", false)], true);
    let confirm = score_slots("C5R", "20m", "RTTY", None, None, &n, &n.slots()).expect("a row");
    assert_eq!(confirm.tags, [NeedTag::Confirm]);
    assert!(!confirm.new_mode_by_class);
}

/// A POTA/SOTA activator's own row, and a watched station's.
#[test]
fn an_activators_row_and_a_watched_stations_row_follow_the_class() {
    let park = |n: &LogNeeds, mode: &str| {
        let spot = OtaSpot {
            program: "POTA".into(),
            reference: "C5-0001".into(),
            name: String::new(),
            activator: "C5R".into(),
            freq_khz: 14_080.0,
            mode: mode.into(),
            spotter: None,
            comment: None,
            grid: None,
            lat: None,
            lon: None,
            spot_time_unix: Some(NOW),
            states: Vec::new(),
        };
        activation_alert(&spot, n, &n.slots(), false, true).expect("always a row")
    };
    let watched =
        |n: &LogNeeds, mode: &str| watched_alert("C5R", "20m", mode, None, n, &n.slots(), true);
    assert!(is_new_mode(&park(&mixed(false), "RTTY")), "control");
    assert!(is_new_mode(&watched(&mixed(false), "RTTY")), "control");
    let n = mixed(true);
    assert!(!is_new_mode(&park(&n, "RTTY")));
    assert!(!is_new_mode(&watched(&n, "RTTY")));
    assert!(is_new_mode(&park(&n, "CW")));
    assert!(is_new_mode(&watched(&n, "CW")));
    let row = park(&ssb_only(true), "RTTY");
    assert_eq!(
        row.headline,
        "New mode — Digital The Gambia (any band) · POTA C5-0001"
    );
}

/// The Pounce alert carries the reasons of the row it fired from. It never fires for a new mode
/// alone, so the row here is a new zone as well.
#[test]
fn a_pounce_names_a_new_mode_only_when_its_class_is_new() {
    let fired = |by_class: bool, mode: &str| -> Vec<NeedTag> {
        let n = mixed(by_class);
        let none = std::collections::HashSet::new();
        let slots = propagation::needalert::AwardSlots {
            worked_zones: &none,
            ..n.slots()
        };
        let row = score_slots("C5R", "20m", mode, None, None, &n, &slots).expect("a new zone");
        PounceGate::new()
            .admit(&row, PounceThreshold::AtnoOrZone, NOW, NOW)
            .expect("a new zone fires")
            .tags
    };
    use NeedTag::{NewMode, NewZone};
    assert_eq!(fired(false, "RTTY"), [NewZone, NewMode]);
    assert_eq!(fired(true, "RTTY"), [NewZone]);
    assert_eq!(fired(true, "CW"), [NewZone, NewMode]);
}

/// The DXpedition views: the work-now card's need, and the "On the air now" row's with the modes it
/// names as new.
#[test]
fn a_dxpeditions_card_and_the_modes_it_names_follow_the_class() {
    let views = |n: &LogNeeds, modes: &[&str]| {
        let plan = DxpeditionPlan {
            call: "C5R".into(),
            entity: "The Gambia".into(),
            grid: Some("IK13".into()),
            start_unix: NOW - 100,
            end_unix: NOW + 100,
            bands: vec![Band::B20],
            modes: modes.iter().map(|m| m.to_string()).collect(),
            ft8_mode: None,
            most_wanted_rank: None,
            website: None,
        };
        let wx = SpaceWx::default();
        let advisory = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &[], &wx);
        let dash = DxpeditionTracker::new("EN52").dashboard(NOW, &[plan], n, &advisory, &wx);
        let row = dash.on_air.first().expect("C5R is on the air");
        (
            dash.workable_now.first().map(|c| c.need),
            row.need,
            row.new_modes.clone(),
        )
    };
    let new = Some(NeedKind::NewMode);
    let all = ["CW", "SSB", "FT8", "RTTY"];
    let (card, row, named) = views(&mixed(false), &all);
    assert_eq!((card, row), (new, new));
    assert_eq!(named, ["CW", "RTTY"], "control: each mode on its own");
    let (card, row, named) = views(&mixed(true), &all);
    assert_eq!((card, row), (new, new));
    assert_eq!(named, ["CW"], "Digital is worked, on FT8");
    // Every announced class worked: no card at all.
    let (card, row, named) = views(&mixed(true), &["SSB", "FT8", "RTTY"]);
    assert_eq!((card, row), (None, Some(NeedKind::Satisfied)));
    assert!(named.is_empty(), "{named:?}");
}

/// Only the mode question moves: a new entity, a new band and a confirmation answer as before, and
/// a station heard in a class alone is judged by class either way.
#[test]
fn no_other_need_follows_the_setting() {
    for by_class in [false, true] {
        let n = mixed(by_class);
        assert_eq!(n.need("Japan", Band::B20, "RTTY"), NeedKind::Atno);
        assert_eq!(n.need("The Gambia", Band::B15, "RTTY"), NeedKind::NewBand);
        assert_eq!(n.need("The Gambia", Band::B40, "FT8"), NeedKind::Confirm);
        assert_eq!(n.need("The Gambia", Band::B20, "SSB"), NeedKind::Satisfied);
        assert_eq!(
            n.need("The Gambia", Band::B20, "Digital"),
            NeedKind::Satisfied
        );
        assert_eq!(n.need("The Gambia", Band::B20, "CW"), NeedKind::NewMode);
    }
}
