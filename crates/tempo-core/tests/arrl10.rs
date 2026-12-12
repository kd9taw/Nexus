//! ⭐ **The ARRL 10-Meter Contest, end to end.**
//!
//! Every expected number comes from the sponsor's own current sources, read 2026-12-11:
//! <https://www.arrl.org/10-meter>, the rules PDF it links ("ARRL 10-Meter Contest Rules Version
//! 2.0", 2026), the contest calendar (<https://contests.arrl.org/10m/cal/>) and the ARRL Contest
//! Multipliers List (<https://contests.arrl.org/contestmultipliers.php>, US, VE and XE pages).
//! The sentence each assertion rests on is quoted at it.
//!
//! What it has that the other contests do not: one band, two modes that each count every station
//! and every multiplier once, and a W/VE side that takes in Mexico: a station in the US (Alaska
//! and Hawaii included), Canada or Mexico sends its state or province, everyone else a serial.
//!
//! ⚠️ **The country file here is a STUB**, as in `tests/arrl_rtty.rs`: the real resolver lives
//! in a crate that depends on this one. Every callsign is an example call.
use tempo_core::contest::{install_call_resolver, CallLocation, ContestSession, StationData};
use tempo_core::fd_rules::{ruleset_by_id, validate, CURRENT_RULES_YEAR};
use tempo_core::fieldday::FieldDayLog;

const SEED: &str = include_str!("../src/fd_rules.seed.json");
const GOLDEN: &str = "tests/fixtures/cabrillo-goldens/arrl10.cbr";

/// Prefix → (entity, continent); the longest prefix wins.
const TABLE: &[(&str, &str, &str)] = &[
    ("KL7", "Alaska", "NA"),
    ("KH6", "Hawaii", "OC"),
    ("KP4", "Puerto Rico", "NA"),
    ("XE", "Mexico", "NA"),
    ("VE", "Canada", "NA"),
    ("VO", "Canada", "NA"),
    ("VY", "Canada", "NA"),
    ("W", "United States", "NA"),
    ("K", "United States", "NA"),
    // Twenty DXCC entities, for the sponsor's worked example.
    ("DL", "Fed. Rep. of Germany", "EU"),
    ("G", "England", "EU"),
    ("F", "France", "EU"),
    ("I", "Italy", "EU"),
    ("EA", "Spain", "EU"),
    ("CT", "Portugal", "EU"),
    ("ON", "Belgium", "EU"),
    ("PA", "Netherlands", "EU"),
    ("OH", "Finland", "EU"),
    ("SM", "Sweden", "EU"),
    ("LA", "Norway", "EU"),
    ("OZ", "Denmark", "EU"),
    ("HB", "Switzerland", "EU"),
    ("OE", "Austria", "EU"),
    ("JA", "Japan", "AS"),
    ("VK", "Australia", "OC"),
    ("ZL", "New Zealand", "OC"),
    ("PY", "Brazil", "SA"),
    ("LU", "Argentina", "SA"),
    ("ZS", "South Africa", "AF"),
];

/// The twenty DXCC prefixes above, in order.
const DX: [&str; 20] = [
    "DL", "G", "F", "I", "EA", "CT", "ON", "PA", "OH", "SM", "LA", "OZ", "HB", "OE", "JA", "VK",
    "ZL", "PY", "LU", "ZS",
];

fn place(call: &str) -> Option<CallLocation> {
    let up = call.trim().to_ascii_uppercase();
    let mut best: Option<(usize, &'static str, &'static str)> = None;
    for (p, entity, cont) in TABLE {
        if up.starts_with(p) && best.is_none_or(|(n, _, _)| p.len() > n) {
            best = Some((p.len(), entity, cont));
        }
    }
    best.map(|(_, entity, continent)| CallLocation {
        entity,
        continent,
        cq_zone: None,
    })
}

fn resolver() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        install_call_resolver(place).expect("the first install in this test binary");
    });
}

/// A station: my call and my state or province as Settings holds it.
fn station(mycall: &str, qth: &str) -> StationData {
    StationData {
        mycall: mycall.to_string(),
        contest_qth_state: qth.to_string(),
        contest_category_operator: "SINGLE-OP".to_string(),
        contest_category_power: "LOW".to_string(),
        contest_category_assisted: "NON-ASSISTED".to_string(),
        ..Default::default()
    }
}

fn select(st: &StationData) -> ContestSession {
    resolver();
    let rs = ruleset_by_id("arrl10", CURRENT_RULES_YEAR).expect("arrl10 is a shipped ruleset");
    ContestSession::for_ruleset(rs, st).unwrap_or_else(|e| panic!("arrl10 session refused: {e}"))
}

fn log_for(mycall: &str, qth: &str) -> FieldDayLog {
    FieldDayLog::new(mycall, select(&station(mycall, qth)), "10m")
}

fn composing(s: &ContestSession) -> Vec<(&'static str, String)> {
    s.my_exchange
        .iter()
        .map(|v| (v.key, v.raw.clone()))
        .collect()
}

fn fields(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
    pairs
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

/// 2026-12-12 00:00:00Z, this running's first second.
const START: u64 = 1_797_033_600;

/// Log one contact on 10 m in mode class `class` (`CW` or `PH`), `sec` seconds into the contest.
fn work(log: &mut FieldDayLog, class: &str, call: &str, ex: &[(&str, &str)], sec: u64) -> bool {
    log.band = "10m".to_string();
    let submode = if class == "PH" { "USB" } else { "" };
    log.log_fields_at(call, &fields(ex), class, submode, 0, START + sec)
}

fn score(log: &FieldDayLog) -> (u32, u32, Option<u32>, u32) {
    log.ruleset().scoring.score(log.score_rows(), 1)
}

fn mults(log: &FieldDayLog) -> Vec<(&'static str, usize)> {
    log.ruleset().scoring.mult_counts(log.score_rows())
}

// ---------------------------------------------------------------------------
// The data
// ---------------------------------------------------------------------------

/// The publish gate (`fd_rules::validate`, what `.github/workflows/fd-rules.yml` runs) takes the
/// seed with the row in it, and the row names the sponsor's token and its one band. Rules p.1:
/// *"Use only the 28-MHz band."*
#[test]
fn the_publish_gate_takes_the_seed_and_the_row_is_the_sponsors() {
    validate(SEED).expect("the shipped seed passes the publish gate");
    let rs = ruleset_by_id("arrl10", CURRENT_RULES_YEAR).expect("shipped");
    assert_eq!(rs.contest_id, "ARRL-10");
    assert_eq!(
        tempo_core::contest::cabrillo_contest_token(rs.contest_id),
        "ARRL-10"
    );
    assert_eq!(rs.bands, ["10m"]);
    assert!(!rs.transmitter_column);
}

// ---------------------------------------------------------------------------
// Roles and the exchange
// ---------------------------------------------------------------------------

/// ⭐ **Who sends what.** Rules p.1: *"All stations send a signal report. W/VE stations,
/// including Alaska and Hawaii) send their state or province. (District of Columbia stations send
/// "DC".) Mexican stations send their state or province. DX stations send a serial number."*
/// Special Rules 4.2: *"Hawaii (KH6) and Alaska (KL7) operate as US stations and not DX
/// stations."* 4.3: *"DX stations also send a serial number."*
#[test]
fn a_w_ve_or_mexican_station_sends_its_state_and_a_dx_station_a_serial() {
    let il = select(&station("W9XYZ", "IL"));
    assert_eq!(il.contest_id, "ARRL-10");
    assert_eq!(il.role().id, "w_ve");
    assert_eq!(
        composing(&il),
        vec![("RST", "599".into()), ("QTH", "IL".into())]
    );
    for (call, qth) in [
        ("KL7XYZ", "AK"),
        ("KH6XYZ", "HI"),
        ("W3XYZ", "DC"),
        ("VE3XYZ", "ON"),
        ("VO2XYZ", "LB"),
        ("VY0XYZ", "NU"),
        // The ARRL Contest Multipliers List's Mexican codes.
        ("XE1XYZ", "JAL"),
        ("XE1XYZ", "CMX"),
        ("XE2XYZ", "BAC"),
    ] {
        let s = select(&station(call, qth));
        assert_eq!(s.role().id, "w_ve", "{qth}");
        assert_eq!(
            composing(&s),
            vec![("RST", "599".into()), ("QTH", qth.into())],
            "{qth}"
        );
        assert_eq!(s.location_warning, None, "{qth} is listed");
    }
    // Canada Post's NL is the list's NF; Mexico City's old DF is the list's CMX.
    assert_eq!(select(&station("VO1XYZ", "NL")).field("QTH"), "NF");
    assert_eq!(select(&station("XE1XYZ", "DF")).field("QTH"), "CMX");

    let dl = select(&station("DL9XYZ", ""));
    assert_eq!(dl.role().id, "dx");
    let sent: Vec<&str> = dl.my_exchange.iter().map(|v| v.key).collect();
    assert_eq!(sent, vec!["RST", "NR"], "a DX station sends no state");
    // CONTROL: a DX station with a state left in its settings is still DX.
    assert_eq!(select(&station("JA1XYZ", "TOKYO")).role().id, "dx");
}

/// ⭐ **…and a DX station's serial starts at 1 and counts up.** Rules p.2's example: *"CQer:
/// PY5EG 59 CT / Answer: 59 1256"*.
#[test]
fn a_dx_station_sends_a_serial_from_one() {
    let mut log = log_for("DL9XYZ", "");
    for (n, call) in ["W9ABC", "K2DEF"].iter().enumerate() {
        let tx = log
            .session
            .compose_for(call, START + 60 * n as u64)
            .tx
            .clone();
        let tx: Vec<(&str, &str)> = tx.iter().map(|v| (v.key, v.raw.as_str())).collect();
        let nr = (n + 1).to_string();
        assert_eq!(tx, vec![("RST", "599"), ("NR", nr.as_str())]);
        assert!(work(
            &mut log,
            "CW",
            call,
            &[("RST", "599"), ("QTH", "IL")],
            60 * n as u64
        ));
    }
}

/// ⭐ **Every station receives a state or a serial**: *"All stations may contact any other
/// station on both CW and Phone"*, so what arrives depends on where the OTHER station is.
/// Neither box can be required.
#[test]
fn every_role_receives_a_state_or_a_serial() {
    for st in [station("W9XYZ", "IL"), station("DL9XYZ", "")] {
        let s = select(&st);
        assert_eq!(
            s.role().receives.to_vec(),
            vec!["RST", "QTH", "NR"],
            "{}",
            s.role().id
        );
    }
    let rs = ruleset_by_id("arrl10", CURRENT_RULES_YEAR).expect("shipped");
    for key in ["QTH", "NR"] {
        assert!(
            !rs.exchange.field(key).expect(key).required,
            "{key} is optional"
        );
    }
    assert!(rs.exchange.field("RST").expect("RST").required);
}

/// ⭐ **The window.** Rules p.1: *"Second full weekend in December. Begins 0000 UTC Saturday and
/// runs through 2359 UTC Sunday."* The sponsor's calendar prints 2026 Dec 12-13, 2027 Dec 11-12,
/// 2028 Dec 9-10, 2029 Dec 8-9, 2030 Dec 14-15 and 2031 Dec 13-14: 2029's December opens on a
/// Saturday (its first full weekend is the 1st), 2030's on a Sunday (its first is the 7th).
#[test]
fn the_window_is_the_second_full_weekend_of_december() {
    let rs = ruleset_by_id("arrl10", CURRENT_RULES_YEAR).expect("shipped");
    for (year, start) in [
        (2026, START),
        (2027, 1_828_483_200),
        (2028, 1_859_932_800),
        (2029, 1_891_382_400),
        (2030, 1_923_436_800),
        (2031, 1_954_886_400),
    ] {
        let w = rs.event_window(year);
        assert_eq!(w.start_unix, start, "{year} starts 0000Z Saturday");
        assert_eq!(w.end_unix - w.start_unix, 48 * 3600, "{year} runs 48 hours");
    }
}

// ---------------------------------------------------------------------------
// Points, dupes and multipliers
// ---------------------------------------------------------------------------

/// ⭐ **A station counts once per MODE.** Rules p.1: *"Contact stations only once per mode."*
/// Special Rules 2.2: *"Mixed-Mode entrants may contact stations for contest credit once on phone
/// and once on CW."* 5.1: *"Each phone contact counts for two (2) QSO points. Each CW contact
/// counts for four (4) QSO points."*
#[test]
fn a_station_is_a_dupe_only_on_the_same_mode() {
    let mut log = log_for("W9XYZ", "IL");
    let ny = [("RST", "599"), ("QTH", "NY")];
    assert!(work(&mut log, "CW", "K2DEF", &ny, 1));
    assert_eq!(score(&log).0, 4, "a CW contact is 4 points");
    // The same station on phone is a new contact.
    assert!(work(
        &mut log,
        "PH",
        "K2DEF",
        &[("RST", "59"), ("QTH", "NY")],
        2
    ));
    assert!(!log.qsos().last().expect("phone row").dupe);
    assert_eq!(score(&log).0, 6, "a phone contact is 2 points");
    // THE DUPE: the same station on CW again — logged, marked, worth nothing.
    assert!(work(&mut log, "CW", "K2DEF", &ny, 3));
    assert!(log.qsos().last().expect("the dupe row").dupe);
    assert_eq!(score(&log).0, 6, "the dupe adds nothing");
    // …and on phone again.
    assert!(work(
        &mut log,
        "PH",
        "K2DEF",
        &[("RST", "59"), ("QTH", "NY")],
        4
    ));
    assert!(log.qsos().last().expect("the phone dupe").dupe);
    assert_eq!(score(&log).0, 6);
    assert_eq!(log.qsos().len(), 4, "every contact is kept");
}

/// ⭐ **Multipliers count once on phone and once on CW.** Special Rules 5.2.1: *"Multipliers
/// count once on phone and once on CW."*
#[test]
fn multipliers_count_once_per_mode() {
    let mut log = log_for("W9XYZ", "IL");
    assert!(work(
        &mut log,
        "CW",
        "K2DEF",
        &[("RST", "599"), ("QTH", "NY")],
        1
    ));
    assert!(work(
        &mut log,
        "CW",
        "K2GHI",
        &[("RST", "599"), ("QTH", "NY")],
        2
    ));
    assert!(work(
        &mut log,
        "CW",
        "JA1ABC",
        &[("RST", "599"), ("NR", "5")],
        3
    ));
    assert!(work(
        &mut log,
        "CW",
        "JA2ABC",
        &[("RST", "599"), ("NR", "6")],
        4
    ));
    assert_eq!(
        mults(&log),
        vec![("qth", 1), ("dxcc", 1)],
        "NY and Japan once on CW"
    );
    // The same two on phone count again.
    assert!(work(
        &mut log,
        "PH",
        "K2DEF",
        &[("RST", "59"), ("QTH", "NY")],
        5
    ));
    assert!(work(
        &mut log,
        "PH",
        "JA1ABC",
        &[("RST", "59"), ("NR", "9")],
        6
    ));
    assert_eq!(
        mults(&log),
        vec![("qth", 2), ("dxcc", 2)],
        "…and once more on phone"
    );
    let (qso, _, m, total) = score(&log);
    assert_eq!((qso, m), (4 * 4 + 2 * 2, Some(4)));
    assert_eq!(total, qso * 4);
}

/// ⭐ **Alaska and Hawaii are states, Mexico is its states; the US, Canada and Mexico are not
/// DXCC multipliers, and every other entity is.** Special Rules 5.2.2: *"W/VE and Mexican states,
/// the District of Columbia (DC), and Canadian Provinces and Territories plus Labrador"*; 5.2.2.1
/// *"Hawaii (KH6) and Alaska (KL7) count as US states"*; 5.2.3 *"DXCC entities"*. The sponsor's
/// worked example counts its Mexican stations as *"3 Mexican states"* beside *"20 DXCC entities"*:
/// a station that sends a state is counted by its state, as a W or a VE is.
#[test]
fn alaska_hawaii_and_mexico_count_by_state_and_other_dx_by_entity() {
    let mut log = log_for("W9XYZ", "IL");
    let rows: [(&str, &str, &str); 7] = [
        ("KL7ABC", "QTH", "AK"),
        ("KH6ABC", "QTH", "HI"),
        ("XE1ABC", "QTH", "JAL"),
        ("XE2ABC", "QTH", "BAC"),
        ("VO2ABC", "QTH", "LB"),
        ("KP4ABC", "NR", "15"),
        ("G3ABC", "NR", "200"),
    ];
    for (i, (call, key, value)) in rows.iter().enumerate() {
        assert!(work(
            &mut log,
            "CW",
            call,
            &[("RST", "599"), (key, value)],
            i as u64
        ));
    }
    // States AK, HI, JAL, BAC, LB; entities Puerto Rico and England only.
    assert_eq!(mults(&log), vec![("qth", 5), ("dxcc", 2)]);
    // A value the list does not hold (an ARRL section) logs and counts nothing.
    assert!(work(
        &mut log,
        "CW",
        "W1ABC",
        &[("RST", "599"), ("QTH", "EMA")],
        20
    ));
    assert_eq!(log.qso_count(), 8);
    assert_eq!(mults(&log), vec![("qth", 5), ("dxcc", 2)]);
    // POSITIVE CONTROL: the state it means counts.
    assert!(work(
        &mut log,
        "CW",
        "W1DEF",
        &[("RST", "599"), ("QTH", "MA")],
        21
    ));
    assert_eq!(mults(&log), vec![("qth", 6), ("dxcc", 2)]);
}

/// ⭐ **Only CW and phone count — and nothing else is refused.** Rules p.1: *"Both Phone and CW
/// may be used."* A contact in FT8 or RTTY is LOGGED and kept, and scores no point and no
/// multiplier.
#[test]
fn a_digital_contact_is_logged_and_scores_nothing() {
    let rs = ruleset_by_id("arrl10", CURRENT_RULES_YEAR).expect("shipped");
    for mode in ["FT8", "FT4", "RTTY", "PSK31", "JTTY", "JS8", "SSTV"] {
        assert!(rs.mode_banned(mode), "{mode} is not allowed");
    }
    for mode in ["USB", "LSB", "SSB", "FM", "AM", "CW"] {
        assert!(!rs.mode_banned(mode), "{mode} is phone or CW");
    }
    let mut log = log_for("W9XYZ", "IL");
    let ny = [("RST", "599"), ("QTH", "NY")];
    log.band = "10m".to_string();
    assert!(log.log_fields_at("K2AAA", &fields(&ny), "DIG", "FT8", 0, START + 1));
    assert!(log.log_fields_at("K2BBB", &fields(&ny), "DIG", "RTTY", 0, START + 2));
    assert_eq!(log.qsos().len(), 2, "both kept");
    assert_eq!(log.qso_count(), 0, "neither counts");
    assert_eq!(score(&log).0, 0);
    assert_eq!(mults(&log), vec![("qth", 0), ("dxcc", 0)]);
    // POSITIVE CONTROL: the same exchange in CW counts.
    assert!(work(&mut log, "CW", "K2CCC", &ny, 3));
    assert_eq!((score(&log).0, mults(&log)[0]), (4, ("qth", 1)));
}

/// ⭐ **ARRL's own worked example.** Rules p.2: *"KA1RWY makes 2235 contacts including 1305 phone
/// QSOs, and 930 CW QSOs, for a total of 6330 QSO points. On phone, she works 49 states, 10
/// Canadian provinces, 3 Mexican states, 20 DXCC entities and a maritime mobile station in Region 2
/// for a total of 49+10+3+20+1 = 83 phone multipliers. On CW she works 30 states, 8 Canadian
/// provinces, 1 Mexican state, and 18 DXCC entities for a total of 30+8+1+18 = 57 CW multipliers.
/// Her final score = 6330 QSO points x (83+57) multipliers = 6330 x 140 = 886,200 points."*
///
/// ⚠️ **One of the 140 is not counted here, and the screen says so.** A maritime mobile sends its
/// ITU region where a DX station sends a serial (4.4), and nothing in the exchange tells the two
/// apart, so the region is logged as sent (the file carries it, and ARRL's checker counts it) and
/// scores no multiplier in this build. Every other number of the example is computed.
#[test]
fn arrls_worked_example_scores_as_the_rules_say() {
    const US: [&str; 51] = [
        "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DC", "DE", "FL", "GA", "HI", "ID", "IL", "IN",
        "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH",
        "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT",
        "VT", "VA", "WA", "WV", "WI", "WY",
    ];
    const VE: [&str; 10] = ["AB", "BC", "MB", "NB", "NF", "NS", "ON", "PE", "QC", "SK"];
    const XE: [&str; 3] = ["JAL", "CMX", "NLE"];
    let mut log = log_for("KA1RWY", "CT");
    let mut sec = 0;
    let mut serial_call = 0u32;
    // A US call no other row uses: K, a digit and three letters.
    let mut next_call = || {
        serial_call += 1;
        let n = serial_call;
        let l = |k: u32| char::from(b'A' + (k % 26) as u8);
        format!("K{}{}{}{}", n % 10, l(n / 10), l(n / 260), l(n / 6760))
    };
    let mut work_n = |log: &mut FieldDayLog, class: &str, call: &str, ex: &[(&str, &str)]| {
        sec += 1;
        assert!(work(log, class, call, ex, sec), "{class} {call} {ex:?}");
    };
    for (class, rst, states, ves, xes, dxs, total) in [
        ("PH", "59", 49, 10, 3, 20, 1305),
        ("CW", "599", 30, 8, 1, 18, 930),
    ] {
        let mut n = 0;
        for st in &US[..states] {
            work_n(&mut log, class, &next_call(), &[("RST", rst), ("QTH", st)]);
            n += 1;
        }
        for (i, pv) in VE[..ves].iter().enumerate() {
            let call = format!("VE{}A{}", i % 10, class);
            work_n(&mut log, class, &call, &[("RST", rst), ("QTH", pv)]);
            n += 1;
        }
        for (i, st) in XE[..xes].iter().enumerate() {
            let call = format!("XE{}A{}", i + 1, class);
            work_n(&mut log, class, &call, &[("RST", rst), ("QTH", st)]);
            n += 1;
        }
        for (i, p) in DX[..dxs].iter().enumerate() {
            let call = format!("{p}1A{class}");
            work_n(
                &mut log,
                class,
                &call,
                &[("RST", rst), ("NR", &(i + 1).to_string())],
            );
            n += 1;
        }
        if class == "PH" {
            // The maritime mobile, in Region 2: logged as sent, counted as a contact.
            work_n(&mut log, class, "W1MAR/MM", &[("RST", rst), ("NR", "2")]);
            n += 1;
        }
        // The rest of her contacts: more stations in states she already has.
        while n < total {
            work_n(
                &mut log,
                class,
                &next_call(),
                &[("RST", rst), ("QTH", "CT")],
            );
            n += 1;
        }
    }
    assert_eq!(log.qso_count(), 2235, "2235 contacts");
    assert!(log.qsos().iter().all(|q| !q.dupe), "none of them a dupe");
    let (qso, _, m, total) = score(&log);
    assert_eq!(qso, 6330, "1305 × 2 + 930 × 4");
    // States, provinces and Mexican states: (49 + 10 + 3) on phone + (30 + 8 + 1) on CW;
    // DXCC entities 20 + 18.
    assert_eq!(mults(&log), vec![("qth", 62 + 39), ("dxcc", 20 + 18)]);
    assert_eq!(m, Some(139), "140 less the maritime mobile's region");
    assert_eq!(total, 6330 * 139);
    // …and with the one multiplier the build leaves to ARRL's checker, ARRL's own total.
    assert_eq!(qso * (m.expect("a multiplier contest") + 1), 886_200);
    // The screen says what is left out.
    let rs = ruleset_by_id("arrl10", CURRENT_RULES_YEAR).expect("shipped");
    assert_eq!(rs.score_note_key, "settings.contestScore.maritimeRegion");
}

// ---------------------------------------------------------------------------
// The Cabrillo log
// ---------------------------------------------------------------------------

/// ⭐ **The whole file, byte for byte**, from a W/VE station working both modes: CW and phone
/// written `CW` and `PH` (WWROF's mode tokens), 599 on CW and 59 on phone, a state or a serial
/// received, and the entry's mode read off the log (*"Single Operator and Single Operator
/// Unlimited stations in any power category can enter as Mixed-Mode, CW-Only, or Phone-Only"*):
/// both modes worked is `MIXED`. `CONTEST: ARRL-10` is the sponsor's token. No claimed score: the
/// score leaves the maritime mobile regions to ARRL's checker, and says so.
#[test]
fn the_cabrillo_file_matches_its_golden() {
    let mut st = station("W9XYZ", "IL");
    st.fd_section = "IL".to_string();
    let mut log = FieldDayLog::new("W9XYZ", select(&st), "10m");
    // (mode class, dial kHz, call, what it sent)
    type Row = (
        &'static str,
        u32,
        &'static str,
        &'static [(&'static str, &'static str)],
    );
    let rows: [Row; 4] = [
        ("CW", 28_030, "K2DEF", &[("RST", "599"), ("QTH", "NY")]),
        ("CW", 28_031, "JA1ABC", &[("RST", "599"), ("NR", "12")]),
        ("PH", 28_400, "K2DEF", &[("RST", "59"), ("QTH", "NY")]),
        ("PH", 28_410, "XE1ABC", &[("RST", "59"), ("QTH", "JAL")]),
    ];
    for (i, (class, khz, call, ex)) in rows.iter().enumerate() {
        log.dial_khz = *khz;
        assert!(work(&mut log, class, call, ex, 60 * (i as u64 + 1)));
    }
    let got = log.cabrillo(28_030).expect("one entry");
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(GOLDEN);
    let want = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{GOLDEN}: {e}"));
    assert_eq!(got, want, "the ARRL 10-Meter Cabrillo file changed");
}

/// ⭐ **CATEGORY-MODE is the entry's: CW-only, phone-only or mixed**, read off the log.
#[test]
fn category_mode_is_cw_ssb_or_mixed_as_the_log_is() {
    for (classes, want) in [
        (&["CW", "CW"][..], "CATEGORY-MODE: CW"),
        (&["PH", "PH"][..], "CATEGORY-MODE: SSB"),
        (&["CW", "PH"][..], "CATEGORY-MODE: MIXED"),
    ] {
        let mut log = log_for("W9XYZ", "IL");
        for (i, class) in classes.iter().enumerate() {
            let call = format!("K2A{}", char::from(b'A' + i as u8));
            assert!(work(
                &mut log,
                class,
                &call,
                &[("RST", "599"), ("QTH", "NY")],
                i as u64
            ));
        }
        let cab = log.cabrillo(28_030).expect("one entry");
        assert!(cab.lines().any(|l| l == want), "{classes:?}: {cab}");
    }
}

/// ⭐ **CATEGORY-MODE names one of the contest's three entry modes, read off the contacts that
/// count.** Special Rules 3.2: *"Single Operator and Single Operator Unlimited stations in any power
/// category can enter as Mixed-Mode, CW-Only, or Phone-Only"* — FM is phone (2.2: *"once on phone
/// and once on CW"*), and a contact in a mode the contest does not take is logged and scores nothing,
/// so it is no part of which entry this is. A log with no CW or phone contact claims no mode.
#[test]
fn category_mode_reads_the_scoring_contacts_and_fm_is_phone() {
    type Row = (&'static str, &'static str);
    let cases: [(&[Row], Option<&str>); 7] = [
        (&[("PH", "USB"), ("PH", "FM")], Some("SSB")),
        (&[("PH", "FM")], Some("SSB")),
        (&[("CW", ""), ("DIG", "FT8")], Some("CW")),
        (&[("PH", "USB"), ("DIG", "RTTY")], Some("SSB")),
        (&[("CW", ""), ("PH", "FM")], Some("MIXED")),
        (&[("CW", ""), ("DIG", "FT8"), ("PH", "LSB")], Some("MIXED")),
        (&[("DIG", "FT8")], None),
    ];
    for (rows, want) in cases {
        let mut log = log_for("W9XYZ", "IL");
        log.band = "10m".to_string();
        for (i, (class, submode)) in rows.iter().enumerate() {
            let call = format!("K2A{}", char::from(b'A' + i as u8));
            let ex = fields(&[("RST", "599"), ("QTH", "NY")]);
            assert!(log.log_fields_at(&call, &ex, class, submode, 0, START + i as u64));
        }
        let cab = log.cabrillo(28_030).expect("one entry");
        let got = cab.lines().find_map(|l| l.strip_prefix("CATEGORY-MODE: "));
        assert_eq!(got, want, "{rows:?}: {cab}");
    }
}

/// ⭐ **A multi-operator entry is Mixed-Mode, whatever it worked.** Special Rules 3.3:
/// *"Multioperator stations may only enter as Mixed-Mode."*
#[test]
fn a_multi_operator_entry_is_mixed_mode() {
    let entry = |operator: &str| {
        let mut st = station("W9XYZ", "IL");
        st.contest_category_operator = operator.to_string();
        let mut log = FieldDayLog::new("W9XYZ", select(&st), "10m");
        assert!(work(
            &mut log,
            "CW",
            "K2AAA",
            &[("RST", "599"), ("QTH", "NY")],
            1
        ));
        log.cabrillo(28_030).expect("one entry")
    };
    let cab = entry("MULTI-OP");
    assert!(
        cab.lines().any(|l| l == "CATEGORY-OPERATOR: MULTI-OP"),
        "{cab}"
    );
    assert!(cab.lines().any(|l| l == "CATEGORY-MODE: MIXED"), "{cab}");
    // CONTROL: the same CW-only log from a single operator is a CW-only entry.
    let cab = entry("SINGLE-OP");
    assert!(cab.lines().any(|l| l == "CATEGORY-MODE: CW"), "{cab}");
}

/// ⭐ **An Alaskan, Hawaiian or Mexican call with no state set is warned before it sends the DX
/// exchange**, as a US or Canadian one is. Rules p.1: *"W/VE stations, including Alaska and
/// Hawaii) send their state or province. ... Mexican stations send their state or province."* The
/// role follows the state the operator set, so a blank one lands on the DX side and sends a serial.
#[test]
fn an_alaskan_hawaiian_or_mexican_call_without_a_state_is_warned() {
    let warning = |call: &str, qth: &str| select(&station(call, qth)).location_warning;
    for call in ["KL7XYZ", "KH6XYZ", "XE1XYZ", "W9XYZ", "VE3XYZ"] {
        let w = warning(call, "").unwrap_or_else(|| panic!("{call} with no state is warned"));
        assert_eq!(w.typed, "", "{call}");
        assert_eq!(
            select(&station(call, "")).role().id,
            "dx",
            "a warning, not a refusal"
        );
    }
    let xe = warning("XE1XYZ", "GDL").expect("an unlisted value is warned");
    assert_eq!((xe.typed.as_str(), xe.entity), ("GDL", "Mexico"));
    assert_eq!(warning("KL7XYZ", "").expect("warned").entity, "Alaska");
    // CONTROLS: a listed state, and a DX call, are not warned.
    assert_eq!(warning("XE1XYZ", "JAL"), None);
    assert_eq!(warning("KH6XYZ", "HI"), None);
    assert_eq!(warning("DL9XYZ", ""), None);
    assert_eq!(warning("KP4XYZ", ""), None);
}

/// ⭐ **LOCATION is the ARRL/RAC section for a W/VE entry, and DX for everyone else** — Mexico
/// included. The Cabrillo header specification: *"For USA and Canada stations LOCATION must be the
/// ARRL section abbreviation. For foreign stations LOCATION must be 'DX'."*
#[test]
fn location_is_the_section_for_w_ve_and_dx_for_mexico_and_dx() {
    let entry = |st: StationData, call: &str| {
        let mut log = FieldDayLog::new(&st.mycall.clone(), select(&st), "10m");
        log.session.compose_for(call, START + 1);
        assert!(work(
            &mut log,
            "CW",
            call,
            &[("RST", "599"), ("QTH", "IL")],
            1
        ));
        log.cabrillo(28_030).expect("one entry")
    };
    let mut ma = station("W1XYZ", "MA");
    ma.fd_section = "EMA".to_string();
    assert!(entry(ma, "W9ABC").lines().any(|l| l == "LOCATION: EMA"));
    let xe = station("XE1XYZ", "JAL");
    let cab = entry(xe, "W9ABC");
    assert!(cab.lines().any(|l| l == "LOCATION: DX"), "{cab}");
    assert!(
        cab.lines()
            .any(|l| l.ends_with("XE1XYZ 599 JAL W9ABC 599 IL")),
        "a Mexican station sends its state: {cab}"
    );
    let cab = entry(station("DL9XYZ", ""), "W9ABC");
    assert!(cab.lines().any(|l| l == "LOCATION: DX"), "{cab}");
}
