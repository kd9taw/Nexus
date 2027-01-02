//! ⭐ **Winter Field Day 2027, as its sponsor wrote it.**
//!
//! Every number here is the sponsor's own, from the 2027 rules PDF (*"Version 3, 04 OCT
//! 2026"*, <https://winterfieldday.org/downloads/2027-rules-v3.pdf>, read 2026-10-08), cited
//! by page. Every callsign is an example call.
//!
//! The shared fixture is one station, W9XYZ sending `3O WI`, with three contacts: CW K1ABC on
//! 20 m, phone N0XYZ on 40 m and RTTY N7OUT on 80 m — 2 + 1 + 2 = **5 QSO points** (p.5:
//! *"Phone contacts count as one point each, and all CW and digital modes count as two
//! points each"*).
use tempo_core::contest::{CabrilloEntrant, ContestSession, StationData};
use tempo_core::fd_rules::{
    active_rules_years, next_rules_year, ruleset, ruleset_by_id, CURRENT_RULES_YEAR,
};
use tempo_core::fieldday::{FdEvent, FieldDayLog};

/// Sat 23 January 2027, 18:00Z: two hours into the event (p.3: *"starts at 1600 UTC on
/// Saturday … the 23rd"*).
const DURING: u64 = 1_800_727_200;

const WFD: FdEvent = FdEvent::WinterFd;

/// The station, as `Engine::set_mode` reads it out of Settings.
fn station(class: &str, power: &str) -> StationData {
    StationData {
        mycall: "W9XYZ".into(),
        mygrid: "EN52".into(),
        fd_class: class.into(),
        fd_section: "WI".into(),
        contest_category_power: power.into(),
        ..Default::default()
    }
}

/// A session built the way mode entry builds one: `for_ruleset` over the station data.
fn session(event: &str, class: &str, power: &str) -> ContestSession {
    let rs = ruleset_by_id(event, CURRENT_RULES_YEAR).expect("a shipped ruleset");
    ContestSession::for_ruleset(rs, &station(class, power)).expect("the session starts")
}

/// The shared fixture's log under `event`. The worked stations send classes legal for that
/// event, so a control under ARRL Field Day is the same three contacts.
fn fixture(event: &str, power: &str) -> FieldDayLog {
    let (mine, theirs) = if event == "wfd" {
        ("3O", ["2O", "1H", "4I"])
    } else {
        ("3A", ["2A", "1D", "4A"])
    };
    let mut log = FieldDayLog::new("W9XYZ", session(event, mine, power), "20m");
    for ((call, section, band, mode, submode), class) in [
        ("K1ABC", "CT", "20m", "CW", ""),
        ("N0XYZ", "MN", "40m", "PH", ""),
        ("N7OUT", "AZ", "80m", "DIG", "RTTY"),
    ]
    .into_iter()
    .zip(theirs)
    {
        log.band = band.into();
        assert!(
            log.log_submode_at(call, class, section, mode, submode, 0, DURING),
            "{call} logs under {event}"
        );
    }
    log
}

/// ⭐ **The WFD ruleset is the 2027 one, and it answers for Winter Field Day alone.** The rest of
/// the shipped file is of 2026, and the newest year in it spoke for all of them: Settings said
/// "2027 rules", and its reminder about old rules could not appear in 2027. The year the reminder
/// reads is that of the contest running or next to start.
#[test]
fn wfd_rules_are_2027_and_speak_for_wfd_alone() {
    assert_eq!(
        ruleset(FdEvent::WinterFd, CURRENT_RULES_YEAR).rules_year,
        2027
    );
    assert_eq!(active_rules_years(), (2026, 2027), "(oldest, newest)");
    let wfd = ruleset(FdEvent::WinterFd, CURRENT_RULES_YEAR).event_window(2027);
    let vhf = ruleset_by_id("arrlvhf_jan", CURRENT_RULES_YEAR)
        .expect("a shipped ruleset")
        .event_window(2027);
    for (now, year, next) in [
        (
            1_798_761_600,
            2026,
            "1 January 2027, 0000Z: the RTTY Roundup",
        ),
        (vhf.end_unix - 1, 2026, "the January VHF contest, running"),
        (vhf.end_unix, 2027, "Winter Field Day, next to start"),
        (DURING, 2027, "Winter Field Day, running"),
        (wfd.end_unix, 2026, "CQ WPX SSB, in March"),
    ] {
        assert_eq!(next_rules_year(now), year, "{next}");
    }
}

/// ⭐ **Winter Field Day runs its own objectives and carries no copy of ARRL's bonus menu.**
///
/// p.5: *"an Objective Multiplier (OM) has been assigned to each objective"*; p.7: *"Total
/// score = (total QSO points) x (OM+1)"*. An ARRL bonus is not a WFD objective, so ticking
/// one under WFD scores nothing.
#[test]
fn wfd_carries_no_bonus_menu() {
    let rs = ruleset(FdEvent::WinterFd, CURRENT_RULES_YEAR);
    assert_eq!(rs.bonuses.len(), 0, "WFD's bonus menu: {:?}", rs.bonuses);
    assert_eq!(
        rs.bonus_points(&["emergency-power".to_string()]),
        0,
        "an ARRL bonus ticked under Winter Field Day"
    );
    // CONTROL: ARRL Field Day keeps its menu, so the zero above is WFD's, not the lookup's.
    assert_eq!(
        ruleset(FdEvent::ArrlFd, CURRENT_RULES_YEAR).bonus_points(&["emergency-power".to_string()]),
        100
    );
}

/// ⭐ **The WFD Cabrillo names the entrant the way the sponsor's example does** (p.10:
/// `CLUB`, `OPERATORS`, `NAME` and `EMAIL` in the header).
#[test]
fn wfd_cabrillo_names_the_entrant() {
    let me = CabrilloEntrant {
        name: "Test Operator".into(),
        email: "op@example.org".into(),
        club: "Test Club".into(),
        operators: "KB9QRS".into(),
        ..Default::default()
    };
    let cab = fixture("wfd", "LOW")
        .cabrillo_with(14_000, &me)
        .expect("one entry");
    let missing: Vec<&str> = [
        "NAME: Test Operator\n",
        "EMAIL: op@example.org\n",
        "CLUB: Test Club\n",
        "OPERATORS: KB9QRS\n",
    ]
    .into_iter()
    .filter(|line| !cab.contains(line))
    .collect();
    assert_eq!(missing, Vec::<&str>::new(), "lines missing from:\n{cab}");
    // CONTROL: ARRL Field Day's ruleset lists none of these, so the same entrant writes none.
    let cab = fixture("arrlfd", "LOW")
        .cabrillo_with(14_000, &me)
        .expect("one entry");
    for tag in ["NAME:", "EMAIL:", "CLUB:", "OPERATORS:"] {
        assert!(!cab.contains(tag), "ARRL Field Day wrote {tag}\n{cab}");
    }
}

/// Objective ids as the settings hold them.
fn ticked(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|id| id.to_string()).collect()
}

/// The shared fixture's ticks: 100% alternative power (×2, which brings "station equipment
/// on alternative power", ×1, with it) and QRP (×4) — OM 7.
const TICKED: [&str; 2] = ["wfd-alt-power-100", "wfd-qrp"];

/// ⭐ **The thirteen objectives are the sponsor's, at the sponsor's multipliers** — the
/// worksheet on p.11, OM 1, 2, 3, 1, 2, 3, 1, 1, 6, 6, 2, 4, 2. Two bring another with them:
/// 100% alternative power *"qualifies you for the 'Operate station equipment on alternative
/// power' objective"* (p.6), and of twelve bands *"The six bands from the previous objective
/// count toward this one"* (p.7).
#[test]
fn the_objectives_are_the_sponsors_thirteen() {
    let rs = ruleset(FdEvent::WinterFd, CURRENT_RULES_YEAR);
    let menu: Vec<(&str, u32)> = rs
        .objective_menu
        .iter()
        .map(|o| (o.id, o.multiplier))
        .collect();
    assert_eq!(
        menu,
        [
            ("wfd-alt-power-equipment", 1),
            ("wfd-alt-power-100", 2),
            ("wfd-away-from-home", 3),
            ("wfd-multiple-antennas", 1),
            ("wfd-sstv-image", 2),
            ("wfd-crossband-repeater", 3),
            ("wfd-winlink-email", 1),
            ("wfd-bulletin", 1),
            ("wfd-six-bands", 6),
            ("wfd-twelve-bands", 6),
            ("wfd-multiple-modes", 2),
            ("wfd-qrp", 4),
            ("wfd-six-hours", 2),
        ]
    );
    let implies: Vec<(&str, Vec<&str>)> = rs
        .objective_menu
        .iter()
        .filter(|o| !o.implies.is_empty())
        .map(|o| (o.id, o.implies.to_vec()))
        .collect();
    assert_eq!(
        implies,
        [
            ("wfd-alt-power-100", vec!["wfd-alt-power-equipment"]),
            ("wfd-twelve-bands", vec!["wfd-six-bands"]),
        ]
    );
}

/// ⭐ **The objective multiplier counts what a ticked objective comes with, once, and the total
/// is the sponsor's formula** — *"Total score = (total QSO points) x (OM+1)"* (p.7): the shared
/// fixture's 5 QSO points × (7 + 1) = 40.
#[test]
fn the_objective_total_is_the_sponsors_formula() {
    let rs = ruleset(FdEvent::WinterFd, CURRENT_RULES_YEAR);
    let om = |ids: &[&str]| rs.objective_multiplier(&ticked(ids));
    let all: Vec<&str> = rs.objective_menu.iter().map(|o| o.id).collect();
    assert_eq!(
        (
            om(&TICKED),
            om(&["wfd-alt-power-100", "wfd-alt-power-equipment", "wfd-qrp"]),
            om(&all),
            om(&["wfd-twelve-bands"]),
            om(&["emergency-power", "satellite"]),
            om(&["not-an-objective"]),
        ),
        (7, 7, 34, 12, 0, 0),
        "(the fixture's ticks, the same with the implied one ticked too, all thirteen, twelve \
         bands alone, two ARRL bonus ids, an unknown id)"
    );
    assert_eq!(
        (
            rs.objective_total(5, &ticked(&TICKED)),
            rs.claimed_total(5, 5, 0, &ticked(&TICKED)),
            rs.objective_total(5, &[]),
        ),
        (40, 40, 5),
        "(the fixture's total, the same through the one formula every surface asks, and \
         nothing ticked: \"The +1 is for participating\")"
    );
    // CONTROL: ARRL Field Day has no objectives, and its claimed total is still its powered
    // points plus its bonuses, whatever objective ids the settings hold.
    let arrl = ruleset(FdEvent::ArrlFd, CURRENT_RULES_YEAR);
    assert_eq!(
        (
            arrl.objective_menu.len(),
            arrl.claimed_total(5, 10, 100, &ticked(&TICKED))
        ),
        (0, 110)
    );
}

/// ⭐ **The WFD Cabrillo claims the sponsor's total** — `CLAIMED-SCORE` is *"your calculated
/// total score including multipliers"* (p.10): the shared fixture's 5 × (7 + 1) = 40.
#[test]
fn wfd_cabrillo_claims_the_objective_total() {
    let me = CabrilloEntrant {
        objectives: ticked(&TICKED),
        ..Default::default()
    };
    let cab = fixture("wfd", "QRP")
        .cabrillo_with(14_000, &me)
        .expect("one entry");
    let claimed = |cab: &str| {
        cab.lines()
            .find_map(|l| l.strip_prefix("CLAIMED-SCORE: "))
            .map(str::to_string)
    };
    // CONTROL: nothing ticked claims the QSO points × 1, and ARRL Field Day, whose rules list
    // no CLAIMED-SCORE, writes none whatever is ticked.
    let bare = fixture("wfd", "QRP")
        .cabrillo_with(14_000, &CabrilloEntrant::default())
        .expect("one entry");
    let arrl = fixture("arrlfd", "QRP")
        .cabrillo_with(14_000, &me)
        .expect("one entry");
    assert_eq!(
        (claimed(&cab), claimed(&bare), claimed(&arrl)),
        (Some("40".to_string()), Some("5".to_string()), None),
        "(ticked, nothing ticked, ARRL Field Day):\n{cab}"
    );
}

/// ⭐ **The WFD header carries the sponsor's X-EXCHANGE and a power it takes** — p.10's example
/// log heads `X-EXCHANGE: 3O` and `CATEGORY-POWER: QRP (≤5W DIG/CW or ≤10W PH) or LOW (≤100W)`.
/// The power is the one Settings declares, written only when it is QRP or LOW: Winter Field Day
/// has no high-power entry (*"All stations are limited to a maximum of 100 Watts PEP"*, p.8), so
/// a station left at HIGH claims nothing rather than a category the sponsor does not have.
#[test]
fn wfd_cabrillo_header_has_the_exchange_and_a_power_the_sponsor_takes() {
    let line = |cab: &str, tag: &str| {
        cab.lines()
            .find_map(|l| l.strip_prefix(tag))
            .map(str::to_string)
    };
    let cab = |event: &str, power: &str| {
        fixture(event, power)
            .cabrillo_with(14_000, &CabrilloEntrant::default())
            .expect("one entry")
    };
    let (qrp, low, high) = (cab("wfd", "QRP"), cab("wfd", "LOW"), cab("wfd", "HIGH"));
    let arrl = cab("arrlfd", "QRP");
    assert_eq!(
        (
            line(&qrp, "X-EXCHANGE: "),
            line(&qrp, "CATEGORY-POWER: "),
            line(&low, "CATEGORY-POWER: "),
            line(&high, "CATEGORY-POWER: "),
            line(&arrl, "X-EXCHANGE: "),
            line(&arrl, "CATEGORY-POWER: "),
        ),
        (
            Some("3O".to_string()),
            Some("QRP".to_string()),
            Some("LOW".to_string()),
            None,
            None,
            None
        ),
        "(X-EXCHANGE, QRP declared, LOW declared, HIGH declared, then ARRL Field Day's two, \
         which its rules ask for neither of):\n{qrp}"
    );
}

/// ⭐ **`X-EXCHANGE` is the class the entry is set to now, once a contact was sent with it** — a
/// class put right after the first contact heads the file, and the contact lines stay as they were
/// sent. A class no contact was sent with (June's `3A`, next year's `4O`, none at all) is not this
/// log's, and the file heads the first contact's.
#[test]
fn wfd_x_exchange_is_the_entrys_class_now_and_never_one_it_did_not_send() {
    let file = |sent: [&str; 3], now: &str| {
        let mut log = FieldDayLog::new("W9XYZ", ContestSession::field_day(WFD, now, "WI"), "20m");
        for (call, class) in ["K1ABC", "N0XYZ", "N7OUT"].into_iter().zip(sent) {
            log.session = ContestSession::field_day(WFD, class, "WI");
            assert!(log.log_submode_at(call, "1H", "MN", "CW", "", 0, DURING));
        }
        log.session = ContestSession::field_day(WFD, now, "WI");
        let cab = log.cabrillo(14_000).expect("one entry");
        let head = cab.lines().find_map(|l| l.strip_prefix("X-EXCHANGE: "));
        let lines: Vec<String> = cab
            .lines()
            .filter(|l| l.starts_with("QSO:"))
            .filter_map(|l| l.split_once("W9XYZ ")?.1.split_once("WI "))
            .map(|(class, _)| class.trim().to_string())
            .collect();
        assert_eq!(lines, sent, "the contact lines stay as sent:\n{cab}");
        head.map(str::to_string)
    };
    let late = ["2O", "3O", "3O"];
    for (sent, now, want, why) in [
        (late, "3O", "3O", "put right after the first contact"),
        (late, " 3o ", "3O", "however it was typed"),
        (
            late,
            "2O",
            "2O",
            "the class the first contact was sent with",
        ),
        (late, "4O", "2O", "next year's class, sent by no contact"),
        (
            late,
            "3A",
            "2O",
            "ARRL Field Day's class, sent by no contact",
        ),
        (late, "", "2O", "no class set"),
        (
            ["", "3O", "3O"],
            "",
            "3O",
            "no class set, and the first contact has none",
        ),
    ] {
        assert_eq!(file(sent, now).as_deref(), Some(want), "{now:?}: {why}");
    }
}

/// The SO-50 contact the satellite tests log: phone on 70 cm through a single-channel FM bird.
fn so50() -> tempo_core::fieldday::SatLeg {
    tempo_core::fieldday::SatLeg {
        band: "70cm".into(),
        down_hz: 436_795_000,
        bird: "SAUDISAT 1C (SO-50)".into(),
        name: Some("SO-50".into()),
        single_channel_fm: true,
    }
}

/// ⭐ **A satellite contact counts for nothing at Winter Field Day, and stands in the way of
/// nothing.** p.5: *"Cross-band, repeated, relayed, meshed, and/or internet-linked contacts do
/// not count. Do not log any such contacts."*; p.3: *"Satellite objectives are gone"*. The
/// contact is still logged and kept (the journal holds it, and the general log and LoTW get it
/// at the merge), but it scores nothing, is left out of the files the entry submits, and does
/// not make the same station on 70 cm phone without the bird a duplicate.
#[test]
fn a_satellite_contact_counts_for_nothing_at_wfd() {
    let run = |event: &str, class: &str| {
        let mut log = fixture(event, "LOW");
        let theirs = vec![
            ("CLASS".to_string(), class.to_string()),
            ("SECTION".to_string(), "STX".to_string()),
        ];
        assert!(log.log_satellite_at("W5SAT", &theirs, "PH", "FM", &so50(), DURING + 600));
        let after_the_pass = log.qso_points();
        log.band = "70cm".into();
        let terrestrial = log.log_submode_at("W5SAT", class, "STX", "PH", "FM", 0, DURING + 1200);
        let cab = log
            .cabrillo_with(14_000, &CabrilloEntrant::default())
            .expect("one entry");
        (
            after_the_pass,
            terrestrial,
            log.qso_points(),
            log.qso_count(),
            cab.matches(" W5SAT ").count(),
            log.submission_adif().matches("<CALL:5>W5SAT").count(),
            log.adif().matches("<CALL:5>W5SAT").count(),
        )
    };
    assert_eq!(
        run("wfd", "1O"),
        (5, true, 6, 4, 1, 1, 2),
        "Winter Field Day: (points after the pass, the terrestrial contact logged, points, \
         contacts counted, W5SAT's Cabrillo lines, its submitted ADIF rows, its journal rows)"
    );
    // CONTROL: ARRL Field Day credits the pass (7.3.8) and lists the bird as its own band, so
    // both contacts count and both are filed.
    assert_eq!(
        run("arrlfd", "1A"),
        (6, true, 7, 5, 2, 2, 2),
        "ARRL Field Day"
    );
}

/// ⭐ **A contact in a WSJT mode is logged and filed, and counts for nothing at Winter Field
/// Day.** The sponsor's rules page (read 2026-10-08): *"All modes, except WSJT modes"* may be
/// used, and *"WSJT modes include: FT2, FST4, FT4, FT8, JT4, JT9, JT65, Q65, MSK144, WSPR,
/// FST4W, and Echo."* Each of the twelve, whatever case it was recorded in, adds a row to the
/// log and a line to the file and nothing to the points, the contacts or the sections, as a
/// logged duplicate does. RTTY, which the sponsor keeps legal as digital, counts.
#[test]
fn a_wsjt_mode_contact_is_logged_and_filed_and_counts_for_nothing_at_wfd() {
    let run = |event: &str, class: &str, submodes: &[String]| {
        let mut log = fixture(event, "LOW");
        log.band = "20m".into();
        for (i, submode) in submodes.iter().enumerate() {
            let call = format!("K1W{}", char::from(b'A' + i as u8));
            assert!(
                log.log_submode_at(&call, class, "ENY", "DIG", submode, 0, DURING + 60),
                "{call} on {submode} is logged under {event}"
            );
        }
        let cab = log
            .cabrillo_with(14_000, &CabrilloEntrant::default())
            .expect("one entry");
        (
            log.qsos().len(),
            log.qso_count(),
            log.qso_points(),
            log.worked_sections().join(" "),
            cab.matches(" K1W").count(),
        )
    };
    let wfd = ruleset_by_id("wfd", CURRENT_RULES_YEAR).expect("shipped");
    let wsjt: Vec<String> = wfd
        .banned_modes
        .iter()
        .map(|m| m.to_ascii_lowercase())
        .collect();
    assert_eq!(wsjt.len(), 12, "PREMISE: the sponsor's twelve");
    assert_eq!(
        run("wfd", "1H", &wsjt),
        (15, 3, 5, "AZ CT MN".to_string(), 12),
        "Winter Field Day: (rows, contacts counted, QSO points, sections, the twelve's \
         Cabrillo lines)"
    );
    // RTTY counts: one more contact, 2 more points, and its section.
    assert_eq!(
        run("wfd", "1H", &["RTTY".to_string()]),
        (4, 4, 7, "AZ CT ENY MN".to_string(), 1)
    );
    // CONTROL: ARRL Field Day bans no mode, so the same FT2 contact counts there.
    assert_eq!(
        run("arrlfd", "1D", &["FT2".to_string()]),
        (4, 4, 7, "AZ CT ENY MN".to_string(), 1),
        "ARRL Field Day"
    );
}
