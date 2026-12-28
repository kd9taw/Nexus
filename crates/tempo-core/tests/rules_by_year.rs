//! ⭐ **Which year's rules a contest is run and scored by** (`fd_rules::ruleset_at`), when the rules
//! file holds two years of it: the year the contest STARTS in, else the newest older set. At fixed
//! times, over New Year. And what follows for a log: a contact of an older year's rules is kept out
//! of it, whole.
//!
//! Own process, because the live layer is process-wide; one `#[test]`, because it installs once.

use serde_json::{json, Value};
use tempo_core::contest::{ContestSession, StationData};
use tempo_core::fd_rules::{
    self, next_rules_year, ruleset_at, ruleset_by_id, LiveInstall, RULES_LEAD_SECS,
};
use tempo_core::fieldday::FieldDayLog;

const SEED: &str = include_str!("../src/fd_rules.seed.json");
const HOUR: u64 = 3600;
const DAY: u64 = 24 * HOUR;
/// 2027-01-01 00:00 UTC.
const NEW_YEAR: u64 = 1_798_761_600;

/// `event`'s set becomes a 2026 and a 2027 one that pays twice for CW. `runs`: `(year, start)`.
fn two_sets(v: &mut Value, event: &str, runs: &[(u64, u64)]) {
    let sets = v["rulesets"].as_array_mut().unwrap();
    let row = sets.iter_mut().find(|r| r["event"] == event).unwrap();
    for (year, start) in runs {
        row["window"]["overrides"][year.to_string()] =
            json!({ "start_unix": start, "end_unix": start + DAY });
    }
    let mut newer = row.clone();
    newer["rules_year"] = 2027.into();
    let cw = &mut newer["scoring"]["points_by_mode_class"]["CW"];
    *cw = (cw.as_u64().unwrap() * 2).into();
    sets.push(newer);
}

fn log_of(event: &str, year: u16) -> FieldDayLog {
    let station = StationData {
        contest_qth_state: "IL".into(),
        contest_qth_county: "MCLN".into(),
        mycall: "W9XYZ".into(),
        ..Default::default()
    };
    let rs = ruleset_by_id(event, year).unwrap();
    assert_eq!(rs.rules_year, year);
    let session = ContestSession::for_ruleset(rs, &station).unwrap();
    FieldDayLog::new("W9XYZ", session, "20m")
}

fn work(log: &mut FieldDayLog, call: &str, when: u64) {
    let rx = [("RST", "599"), ("QTH", "COOK")].map(|(k, v)| (k.to_string(), v.to_string()));
    assert!(log.log_fields_at(call, &rx, "CW", "", 0, when));
}

fn points(log: &FieldDayLog) -> u32 {
    log.ruleset().scoring.score(log.score_rows(), 1).0
}

#[test]
fn a_contest_is_run_by_the_rules_of_the_year_it_starts_in() {
    let mut v: Value = serde_json::from_str(SEED).unwrap();
    v["generated"] = "2099-01-01T00:00:00Z".into();
    // 2 January 2027 (the RTTY Roundup, 1800Z), as the shipped rule has it.
    two_sets(&mut v, "arrlrtty", &[]);
    // 31 December 2026, over by midnight; and one that runs over midnight.
    let eve = NEW_YEAR - DAY;
    two_sets(&mut v, "tnqp", &[(2026, eve), (2027, eve + 364 * DAY)]);
    let over = NEW_YEAR - 6 * HOUR;
    two_sets(&mut v, "ilqp", &[(2026, over), (2027, over + 364 * DAY)]);
    // The year's first second, whose setup is in the old year.
    two_sets(
        &mut v,
        "nyqp",
        &[(2026, NEW_YEAR - 365 * DAY), (2027, NEW_YEAR)],
    );
    assert!(matches!(
        fd_rules::install_live(&v.to_string(), &[]),
        Ok(LiveInstall::Installed { .. })
    ));
    let at = |event: &str, when: u64| ruleset_at(event, when).unwrap().rules_year;

    let roundup = NEW_YEAR + DAY + 18 * HOUR;
    assert_eq!(
        ruleset_at("arrlrtty", roundup)
            .unwrap()
            .event_window(2027)
            .start_unix,
        roundup,
        "PREMISE: 2 January 2027, 1800Z"
    );
    for (event, when, year, what) in [
        ("arrlrtty", roundup, 2027, "its first second"),
        ("arrlrtty", roundup + 30 * HOUR, 2027, "its end"),
        (
            "arrlrtty",
            roundup - RULES_LEAD_SECS,
            2027,
            "its setup, in December",
        ),
        (
            "arrlrtty",
            roundup - RULES_LEAD_SECS - 1,
            2026,
            "last January's log",
        ),
        ("arrlrtty", roundup + 60 * DAY, 2027, "its log in March"),
        ("tnqp", eve, 2026, "31 December"),
        ("tnqp", NEW_YEAR - 1, 2026, "its last second"),
        ("tnqp", NEW_YEAR + 20 * DAY, 2026, "exported in January"),
        ("ilqp", over, 2026, "begun in the old year"),
        ("ilqp", NEW_YEAR - 1, 2026, "before midnight"),
        ("ilqp", NEW_YEAR, 2026, "after midnight"),
        (
            "ilqp",
            over + DAY - 1,
            2026,
            "its last second, on 1 January",
        ),
        ("ilqp", over + 60 * DAY, 2026, "exported in March"),
        ("nyqp", NEW_YEAR - HOUR, 2027, "set up on 31 December"),
        ("nyqp", NEW_YEAR, 2027, "at midnight"),
        // One set: whatever the year.
        (
            "cqww_cw",
            NEW_YEAR + 330 * DAY,
            2026,
            "no 2027 set: the newest older one",
        ),
        ("cqww_cw", NEW_YEAR + 1000 * DAY, 2026, "years on"),
        (
            "wfd",
            NEW_YEAR + 21 * DAY,
            2027,
            "Winter Field Day's one set",
        ),
        (
            "wfd",
            NEW_YEAR - 340 * DAY,
            2027,
            "no older set at all: the one there is",
        ),
        // A clock that is wrong picks by what it says.
        (
            "arrlrtty",
            roundup + 365 * DAY,
            2027,
            "a clock a year ahead",
        ),
        (
            "arrlrtty",
            roundup - 365 * DAY,
            2026,
            "a clock a year behind",
        ),
        ("arrlrtty", 0, 2027, "a clock at 1970: no older set"),
    ] {
        assert_eq!(at(event, when), year, "{event}: {what}");
    }

    // The contest begun last year is the one running on 1 January.
    let ilqp = ruleset_by_id("ilqp", 2026).unwrap();
    assert_eq!(ilqp.next_or_running(NEW_YEAR + HOUR).start_unix, over);
    // The reminder in Settings goes by the next contest's own set.
    assert_eq!(next_rules_year(NEW_YEAR + 7 * HOUR + 11 * HOUR), 2027);

    // A log over New Year keeps its set, and a restart after midnight gives the same one.
    let mut log = log_of("ilqp", at("ilqp", over));
    work(&mut log, "K1ABC", NEW_YEAR - HOUR);
    work(&mut log, "K2ABC", NEW_YEAR + HOUR);
    assert_eq!(points(&log), 4, "2026: two points a CW contact");
    let mut again = log_of("ilqp", at("ilqp", NEW_YEAR + 2 * HOUR));
    again.restore_journal(&log.journal_adif(), 0, NEW_YEAR + 2 * HOUR);
    assert_eq!((again.qsos().len(), points(&again)), (2, 4));

    // The next year's contest, set up thirty days ahead: last year's contacts are not in its
    // log, scored by rules they were not made under, and its journal keeps them as they were.
    let setup = over + 364 * DAY - 10 * DAY;
    let mut next = log_of("ilqp", at("ilqp", setup));
    assert_eq!(next.ruleset().rules_year, 2027);
    next.restore_journal(&log.journal_adif(), 0, setup);
    assert_eq!((next.qsos().len(), next.held()), (0, (0, 2)));
    let kept = next.journal_adif();
    let mut back = log_of("ilqp", 2026);
    back.restore_journal(&kept, 0, NEW_YEAR + 2 * HOUR);
    assert_eq!((back.qsos().len(), points(&back)), (2, 4), "kept whole");

    // A session on the older set in the next year's contest: Contest mode opened more than thirty
    // days ahead and left open. It reads the journal again at each Call CQ and S&P, and keeps
    // every contact of its own running, on the set it was opened with.
    let contest = over + 364 * DAY;
    let mut open = log_of("ilqp", at("ilqp", contest - 40 * DAY));
    assert_eq!(open.ruleset().rules_year, 2026, "PREMISE: the older set");
    work(&mut open, "K1ABC", contest + HOUR);
    work(&mut open, "K2ABC", contest + 2 * HOUR);
    assert_eq!(at("ilqp", contest + HOUR), 2027, "PREMISE: the newer year");
    let mut again = log_of("ilqp", 2026);
    again.restore_journal(&open.journal_adif(), 0, contest + 3 * HOUR);
    assert_eq!(
        (again.qsos().len(), points(&again), again.held()),
        (2, 4, (0, 0)),
        "a session begun keeps its contacts"
    );
    work(&mut again, "K1ABC", contest + 4 * HOUR);
    assert_eq!(points(&again), 4, "and knows its dupes");
}
