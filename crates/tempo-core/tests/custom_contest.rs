//! ⭐ **An operator's own contest, end to end through tempo-core**: compiled from its definition,
//! installed in the user layer, found by id and by `CONTEST_ID`, duped, scored and exported like a
//! shipped contest — and on FT8/FT4 the WSJT-X contest messages its exchange matches.
//!
//! ⚠️ The user layer is process-global and these tests run in parallel, so each one installs
//! under its OWN id and Cabrillo token.
use tempo_core::contest::{ContestSession, StationData};
use tempo_core::fd_rules::custom::{self, CustomDef, CustomField, CustomWindow, FtActivity};
use tempo_core::fd_rules::{
    install_custom, remove_custom, ruleset_by_contest_id, ruleset_by_id, ruleset_ids,
    CURRENT_RULES_YEAR,
};
use tempo_core::fieldday::{FieldDayLog, FtMessages};

/// 2026-11-14T00:00Z.
const NOW: u64 = 1_794_614_400;

fn def(id: &str, token: &str, fields: &[&str]) -> CustomDef {
    CustomDef {
        format: custom::FORMAT.into(),
        version: custom::VERSION,
        id: id.into(),
        name: format!("Test {id}"),
        short: String::new(),
        cabrillo_contest: token.into(),
        modes: vec!["CW".into(), "SSB".into(), "FT8".into()],
        window: CustomWindow::Weekend {
            month: 8,
            weekend: "nth_full".into(),
            n: 2,
            start_hour_utc: 0,
            duration_hours: 48,
        },
        exchange: fields
            .iter()
            .map(|f| CustomField {
                field: f.to_string(),
                label: String::new(),
            })
            .collect(),
        ft_cq: None,
        ft_roundup: false,
        dupe: "band".into(),
        points: Default::default(),
    }
}

fn station() -> StationData {
    StationData {
        mycall: "W9XYZ".into(),
        mygrid: "EN52".into(),
        contest_qth_state: "IL".into(),
        contest_category_operator: "SINGLE-OP".into(),
        ..Default::default()
    }
}

fn install(d: &CustomDef) -> &'static tempo_core::fd_rules::FdRuleset {
    let refused = install_custom(std::slice::from_ref(d), NOW);
    assert!(refused.is_empty(), "{refused:?}");
    ruleset_by_id(&d.id, CURRENT_RULES_YEAR).expect("installed")
}

fn log_of(rs: &'static tempo_core::fd_rules::FdRuleset, band: &str) -> FieldDayLog {
    let session = ContestSession::for_ruleset(rs, &station()).expect("a session starts");
    FieldDayLog::new("W9XYZ", session, band)
}

/// The WAE shape — RST and a serial, once per band — compiles, installs, is found by its id and
/// its `CONTEST_ID`, and exports the structural three-row Cabrillo file.
#[test]
fn a_wae_shaped_contest_installs_and_exports_its_cabrillo_file() {
    let mut d = def(
        "custom_cabrillo_golden",
        "CLUB-WAE-PRACTICE",
        &["rst", "serial"],
    );
    d.modes = vec!["CW".into()];
    let rs = install(&d);
    assert!(rs.custom);
    assert!(ruleset_ids().contains(&"custom_cabrillo_golden"));
    assert!(std::ptr::eq(
        ruleset_by_contest_id("club-wae-practice", CURRENT_RULES_YEAR).expect("by CONTEST_ID"),
        rs
    ));
    let mut log = log_of(rs, "20m");
    for (i, (call, band, nr)) in [
        ("K1ABC", "20m", "1"),
        ("DL1ABC", "20m", "2"),
        ("JA1ABC", "40m", "3"),
    ]
    .iter()
    .enumerate()
    {
        log.band = band.to_string();
        let fields = [
            ("RST".to_string(), "599".to_string()),
            ("NR".to_string(), nr.to_string()),
        ];
        assert!(log.log_fields_at(call, &fields, "CW", "", 0, 1_790_380_800 + 60 * i as u64));
    }
    let got = log.cabrillo(14_000).expect("exports");
    let want = std::fs::read_to_string("tests/fixtures/cabrillo-goldens/custom_wae_shaped.cbr")
        .expect("golden");
    assert_eq!(got, want);
}

/// Re-installing an id replaces the entry, and a `&'static` taken before is still the ruleset it
/// was; removing it makes the id unknown.
#[test]
fn a_reinstall_replaces_the_entry_and_an_earlier_borrow_is_unchanged() {
    let d = def("custom_reinstall", "CLUB-REINSTALL", &["rst", "serial"]);
    let before = install(&d);
    let mut d2 = d.clone();
    d2.exchange.push(CustomField {
        field: "cq_zone".into(),
        label: String::new(),
    });
    let after = install(&d2);
    assert!(!std::ptr::eq(before, after));
    assert_eq!(
        before.exchange.fields.len(),
        2,
        "the old borrow is the old ruleset"
    );
    assert_eq!(after.exchange.fields.len(), 3);
    assert_eq!(
        ruleset_ids()
            .iter()
            .filter(|id| **id == "custom_reinstall")
            .count(),
        1,
        "one entry, replaced"
    );
    assert!(remove_custom("custom_reinstall"));
    assert!(ruleset_by_id("custom_reinstall", CURRENT_RULES_YEAR).is_none());
    assert!(!remove_custom("custom_reinstall"));
}

/// Two of the operator's contests cannot share a Cabrillo token: a journal finds its contest by it.
#[test]
fn a_second_custom_contest_may_not_reuse_a_token() {
    install(&def("custom_token_a", "CLUB-SHARED", &["rst"]));
    let refused = install_custom(&[def("custom_token_b", "CLUB-SHARED", &["rst"])], NOW);
    assert_eq!(refused.len(), 1, "{refused:?}");
    assert!(
        refused[0]
            .1
            .contains("already used by your contest \"custom_token_a\""),
        "{refused:?}"
    );
    assert!(ruleset_by_id("custom_token_b", CURRENT_RULES_YEAR).is_none());
}

/// `once`, `band` and `band_mode` dupe as named.
#[test]
fn the_three_dupe_rules_behave_as_named() {
    for (dupe, same_band, other_band, other_mode) in [
        ("once", true, true, true),
        ("band", true, false, true),
        ("band_mode", true, false, false),
    ] {
        let id = format!("custom_dupe_{dupe}");
        let mut d = def(
            &id,
            &format!("CLUB-DUPE-{}", dupe.to_uppercase().replace('_', "-")),
            &["rst"],
        );
        d.dupe = dupe.into();
        let rs = install(&d);
        let mut log = log_of(rs, "20m");
        let f = [("RST".to_string(), "599".to_string())];
        assert!(log.log_fields_at("K1ABC", &f, "CW", "", 0, 1_790_380_800));
        assert_eq!(
            log.is_dupe_mode("K1ABC", "CW"),
            same_band,
            "{dupe}: same band"
        );
        assert_eq!(
            log.is_dupe_mode("K1ABC", "PH"),
            other_mode,
            "{dupe}: other mode"
        );
        log.band = "40m".into();
        assert_eq!(
            log.is_dupe_mode("K1ABC", "CW"),
            other_band,
            "{dupe}: other band"
        );
    }
}

/// Points per mode class and nothing else: 2 CW + 1 SSB at `{CW: 2, PH: 1}` is 5.
#[test]
fn points_are_per_mode_class_with_no_multiplier() {
    let mut d = def("custom_points", "CLUB-POINTS", &["rst"]);
    d.points = custom::CustomPoints {
        cw: 2,
        ph: 1,
        dig: 1,
        per_km: false,
    };
    let rs = install(&d);
    let mut log = log_of(rs, "20m");
    for (i, (call, mode, rst)) in [
        ("K1ABC", "CW", "599"),
        ("K2ABC", "CW", "599"),
        ("K3ABC", "PH", "59"),
    ]
    .iter()
    .enumerate()
    {
        let f = [("RST".to_string(), rst.to_string())];
        assert!(log.log_fields_at(call, &f, mode, "", 0, 1_790_380_800 + i as u64));
    }
    let (qso_points, total) = rs.scoring.qso_and_powered(log.score_rows(), 1);
    assert_eq!((qso_points, total), (5, 5));
    assert!(rs.scoring.multipliers.is_empty());
}

/// ⭐ **EU VHF scoring: one point per kilometre** (IARU Region 1 VHF-and-up contest rules, §1.10.1,
/// "Scoring": *"points will be scored based on one point per kilometre, i.e. the calculated
/// distance in kilometres will be truncated to an integer value and 1 km will be added. The centre
/// of each locator square is used … a factor of 111.2 should be used when calculating distances
/// with the aid of the spherical geometry equation."*). The expected numbers were computed apart
/// from this crate (the same equation in Python): JN18EU→IO91WM 345.8 km, →JO20DB 193.0 km, the
/// same square 0 km, and a four-character JO21 is read as JO21MM (§1.9.1) at 352.1 km.
#[test]
fn a_distance_scored_contest_earns_one_point_per_km_from_my_locator() {
    let mut d = def("custom_per_km", "CLUB-PER-KM", &["rst", "serial", "grid6"]);
    d.points.per_km = true;
    let rs = install(&d);
    let mut st = station();
    st.mygrid = "JN18EU".into();
    let session = ContestSession::for_ruleset(rs, &st).expect("a session starts");
    let mut log = FieldDayLog::new("F1XYZ", session, "2m");
    for (i, (call, grid)) in [
        ("G4ABC", "IO91WM"),
        ("PA3ABC", "JO20DB"),
        ("F4ABC", "JN18EU"),
        ("DL1ABC", "JO21"),
    ]
    .iter()
    .enumerate()
    {
        let f = [
            ("RST".to_string(), "599".to_string()),
            ("NR".to_string(), format!("{}", i + 1)),
            ("GRID".to_string(), grid.to_string()),
        ];
        assert!(
            log.log_fields_at(call, &f, "CW", "", 0, 1_790_380_800 + i as u64),
            "{call} logs"
        );
    }
    let (qso_points, total) = rs.scoring.qso_and_powered(log.score_rows(), 1);
    assert_eq!(qso_points, 346 + 193 + 1 + 353);
    assert_eq!(total, qso_points, "no multiplier");
}

/// Points by distance need a locator in the exchange: without one every contact would score 0.
#[test]
fn distance_scoring_without_a_locator_in_the_exchange_is_refused() {
    let mut d = def(
        "custom_per_km_nogrid",
        "CLUB-PER-KM-NOGRID",
        &["rst", "serial"],
    );
    d.points.per_km = true;
    let refused = custom::validate(&d, NOW).expect_err("refused");
    assert!(refused.contains("locator"), "{refused}");
}

/// Points by distance need a six-character locator: IARU Region 1 measures between the centres of
/// 6-character squares (§1.10.1), and a 4-character exchange would put both ends at `..MM` centres,
/// off by up to some 100 km a contact. A grid4 exchange is refused, as one with no locator is.
#[test]
fn distance_scoring_with_a_four_character_grid_is_refused() {
    let mut d = def("custom_per_km_grid4", "CLUB-PER-KM-GRID4", &["grid4"]);
    d.points.per_km = true;
    let refused = custom::validate(&d, NOW).expect_err("refused");
    assert!(refused.contains("6-character"), "{refused}");
}

/// ⚠️ **FT PIN — what FT8/FT4 send for each custom contest shape.** A contest whose exchange
/// matches a WSJT-X contest message, with FT8 or FT4 ticked, sends that activity's messages where
/// this build has them; every other one, and every one on a tier that is not FT8 or FT4, sends the
/// standard messages — never Field Day's by the fallback a shipped contest keeps. Changing what
/// goes on the air for a custom contest is a separately signed-off change, and it changes THIS
/// table on purpose.
#[test]
fn each_custom_contest_shape_sends_the_messages_its_exchange_matches() {
    use FtMessages::*;
    /// `(id, exchange, CQ word, Roundup asked, messages on FT8/FT4 when ticked)`.
    type Shape<'a> = (&'a str, &'a [&'a str], Option<&'a str>, bool, FtMessages);
    let shapes: &[Shape] = &[
        (
            "custom_ft_fd",
            &["fd_class", "arrl_section"],
            None,
            false,
            FieldDay,
        ),
        ("custom_ft_navhf", &["grid4"], Some("TEST"), false, NaVhf),
        ("custom_ft_ww", &["grid4"], Some("WW"), false, WwDigi),
        (
            "custom_ft_ru_serial",
            &["rst", "serial"],
            None,
            true,
            RttyRoundup,
        ),
        (
            "custom_ft_ru_state",
            &["rst", "state_province"],
            None,
            false,
            Standard,
        ),
        (
            "custom_ft_ru_state_asked",
            &["rst", "state_province"],
            None,
            true,
            RttyRoundup,
        ),
        (
            "custom_ft_ru_serial_not_asked",
            &["rst", "serial"],
            None,
            false,
            Standard,
        ),
        (
            "custom_ft_euvhf",
            &["rst", "serial", "grid6"],
            None,
            false,
            EuVhf,
        ),
        ("custom_ft_none", &["rst", "cq_zone"], None, false, Standard),
    ];
    for (i, (id, fields, cq, roundup, want)) in shapes.iter().enumerate() {
        for modes in [&["FT8", "FT4"][..], &["FT4"][..], &["CW"][..]] {
            let mut d = def(id, &format!("CLUB-FT-{i}"), fields);
            d.ft_cq = cq.map(str::to_string);
            d.ft_roundup = *roundup;
            d.modes = modes.iter().map(|m| m.to_string()).collect();
            let rs = install(&d);
            let ticked = modes.iter().any(|m| m.starts_with("FT"));
            let on_ft = if ticked { *want } else { Standard };
            for mode in ["FT8", "FT4"] {
                assert_eq!(
                    FtMessages::for_contest(rs, mode),
                    on_ft,
                    "{id} on {mode}, ticked {modes:?}"
                );
                assert_eq!(
                    FtMessages::wsjtx_field_day(rs, mode),
                    on_ft == FieldDay,
                    "{id} on {mode}: the caller runs WSJT-X's Field Day activity"
                );
            }
            assert_eq!(FtMessages::of_event(id), on_ft, "{id} reports");
            for mode in ["FT2", "TempoFast", "TempoDeep", "RTTY", ""] {
                assert_eq!(
                    FtMessages::for_contest(rs, mode),
                    Standard,
                    "{id} on {mode:?}: never Field Day's by the fallback"
                );
                assert!(!FtMessages::wsjtx_field_day(rs, mode), "{id} on {mode:?}");
            }
        }
    }
    let mut d = def("custom_ft_navhf", "CLUB-FT-1", &["grid4"]);
    d.ft_cq = Some("TEST".into());
    d.modes = vec!["FT8".into()];
    assert_eq!(install(&d).ft_activity, Some(FtActivity::NaVhf));
    let mut d = def("custom_ft_ww", "CLUB-FT-2", &["grid4"]);
    d.ft_cq = Some("WW".into());
    d.modes = vec!["FT8".into()];
    assert_eq!(install(&d).ft_activity, Some(FtActivity::WwDigi));
    // The UDP Status number WSJT-X reports for each activity (NetworkMessage.hpp 190-201).
    assert_eq!(FtMessages::of_event("custom_ft_navhf").special_op(), 1);
    assert_eq!(FtMessages::of_event("custom_ft_ww").special_op(), 5);
    assert_eq!(FtMessages::of_event("custom_not_installed"), Standard);
}

/// A one-off contest's window is its one date in every year: past it reads as past, never as next
/// year's running.
#[test]
fn a_one_off_contest_never_runs_again() {
    let mut d = def("custom_once", "CLUB-ONCE", &["rst"]);
    d.window = CustomWindow::Once {
        start_utc: "2026-12-05T14:00Z".into(),
        duration_hours: 4,
    };
    let rs = install(&d);
    let w = rs.event_window(2026);
    assert_eq!(
        (w.start_unix, w.end_unix),
        (1_796_479_200, 1_796_479_200 + 4 * 3600)
    );
    assert_eq!(rs.event_window(2027), w);
    assert_eq!(rs.next_or_running(w.end_unix + 86_400 * 400), w);
}

/// ⭐ **The values an operator types reach the exchange they send** — and a blank one, a number
/// out of range or a text too long refuses the session, so nothing goes on the air.
#[test]
fn typed_values_are_sent_and_a_blank_or_bad_one_refuses_the_session() {
    let d = def(
        "custom_typed",
        "CLUB-TYPED",
        &["rst", "age", "name", "text", "text"],
    );
    let rs = install(&d);
    assert_eq!(rs.entered_slots(), ["AGE", "NAME", "TXT1", "TXT2"]);
    assert!(
        rs.sent_settings().is_empty(),
        "a typed value is not a station setting"
    );
    let with = |pairs: &[(&str, &str)]| StationData {
        entered: pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect(),
        ..station()
    };
    let full = [
        ("AGE", "42"),
        ("NAME", "alex"),
        ("TXT1", "w9/club"),
        ("TXT2", "7"),
    ];
    let s = ContestSession::for_ruleset(rs, &with(&full)).expect("starts");
    let sent: Vec<&str> = s.my_exchange.iter().map(|v| v.raw.as_str()).collect();
    assert_eq!(sent, ["599", "42", "ALEX", "W9/CLUB", "7"]);
    for (pairs, want) in [
        (&full[1..], "Your AGE is empty"),
        (
            &[("AGE", "142"), full[1], full[2], full[3]][..],
            "AGE is \"142\" — it must be a number from 0 to 99",
        ),
        (
            &[("AGE", "4x"), full[1], full[2], full[3]][..],
            "must be a number from 0 to 99",
        ),
        (
            &[full[0], ("NAME", "ALEXANDRA-JANE"), full[2], full[3]][..],
            "Your NAME is longer than 12 characters",
        ),
    ] {
        let err = ContestSession::for_ruleset(rs, &with(pairs)).expect_err("refused");
        assert!(err.contains(want), "{err}");
    }
    assert!(ContestSession::for_ruleset(rs, &with(&full[..3]))
        .expect_err("a blank text field refuses")
        .contains("Fill it in when you set up the contest"),);
}

/// ⭐ **Typed text is ONE word of letters, digits and `/`, or the contest does not start.**
/// Each case is something a looser rule let through and that keyed what the operator never
/// typed: `!` became the worked call inside the name on CW, `Ü` refused every CW F2 and was
/// dropped on RTTY, `;` ends a radio keyer's command, a control character rode PSK, and a space
/// added a column to the Cabrillo QSO line.
#[test]
fn typed_text_must_be_one_word_of_letters_digits_and_slash() {
    let rs = install(&def(
        "custom_typed_text",
        "CLUB-TYPED-TEXT",
        &["rst", "name"],
    ));
    let start = |name: &str| {
        let st = StationData {
            entered: [("NAME".to_string(), name.to_string())].into(),
            ..station()
        };
        ContestSession::for_ruleset(rs, &st)
    };
    let want = "Your NAME may only use letters, digits and / — no spaces or punctuation.";
    for bad in [
        "HI!",
        "MÜLLER",
        "A;B",
        "A\u{7}B",
        "JOHN SMITH",
        "{EXCH}",
        "A=B",
    ] {
        let err = start(bad).expect_err(bad);
        assert_eq!(err, want, "{bad:?}");
    }
    let ok = start(" k9/abc ").expect("one word of letters, digits and /");
    let sent: Vec<&str> = ok.my_exchange.iter().map(|v| v.raw.as_str()).collect();
    assert_eq!(sent, ["599", "K9/ABC"]);
}
