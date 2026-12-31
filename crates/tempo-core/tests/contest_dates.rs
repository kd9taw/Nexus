//! When contests run: the dates of every contest in the bundled rules, frozen, and the calendar's
//! date rules held to the dates the SPONSORS publish. Each test names the sponsor's own page.
use serde_json::json;
use tempo_core::fd_rules::dates::{contests_between, window_from_text, window_text, DateRule};
use tempo_core::fd_rules::{self, EventWindow};

/// `YYYY-MM-DD HH:MM` of a Unix time, UTC, walked day by day: deliberately not the
/// arithmetic under test.
fn utc(unix: u64) -> String {
    let (mut y, mut m, mut d) = (1970u32, 1u32, unix / 86_400);
    loop {
        let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
        let len = match m {
            2 if leap => 29,
            2 => 28,
            4 | 6 | 9 | 11 => 30,
            _ => 31,
        };
        if d < len {
            break;
        }
        d -= len;
        (y, m) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    }
    let (h, min) = (unix % 86_400 / 3600, unix % 3600 / 60);
    format!("{y:04}-{m:02}-{:02} {h:02}:{min:02}", d + 1)
}

/// The table was written by the code before the calendar's date rules came in: not one start or
/// end of a contest Nexus logs may move.
#[test]
fn the_contests_nexus_logs_keep_their_dates_for_ten_years() {
    let mut table = String::new();
    for rs in fd_rules::rulesets() {
        for year in 2026..=2035 {
            let w = rs.event_window(year);
            table += &format!(
                "{} {} to {}\n",
                rs.event,
                utc(w.start_unix),
                utc(w.end_unix)
            );
        }
    }
    assert_eq!(fd_rules::rulesets().len(), 23);
    assert_eq!(table, include_str!("fixtures/contest-dates-2026-2035.txt"));
}

fn rule(json: serde_json::Value) -> DateRule {
    DateRule::parse(&json)
        .unwrap_or_else(|e| panic!("{json}: {e}"))
        .expect("a form this build knows")
}

/// The windows of `year` as text, one per line.
fn dates(rule: &DateRule, year: u16) -> Vec<String> {
    let text = |w: EventWindow| format!("{} to {}", utc(w.start_unix), utc(w.end_unix));
    rule.windows_in(year).into_iter().map(text).collect()
}

/// Unix time of a UTC midnight, counted with [`utc`] so the tests share no arithmetic with the
/// code.
fn midnight(day: &str) -> u64 {
    (0..40_000)
        .map(|d| d * 86_400)
        .find(|u| utc(*u).starts_with(day))
        .expect("a date after 1970")
}

fn between(from: &str, to: &str, rows: &[(&str, &DateRule)]) -> Vec<String> {
    contests_between(midnight(from), midnight(to), rows)
        .into_iter()
        .map(|(id, w)| format!("{id} {} to {}", utc(w.start_unix), utc(w.end_unix)))
        .collect()
}

/// [`between`] without the contests Nexus logs: RTTY Roundup is on the first days of January too.
fn of_row(from: &str, to: &str, row: (&str, &DateRule)) -> Vec<String> {
    let mut runs = between(from, to, &[row]);
    runs.retain(|line| line.starts_with(row.0));
    runs
}

fn cq160_cw() -> DateRule {
    rule(json!({ "form": "last_full", "month": 1,
        "parts": [{ "start_day": -1, "start_hour_utc": 22, "duration_hours": 48 }] }))
}

fn cwt() -> DateRule {
    rule(json!({ "form": "weekly", "weekday": "wed", "parts": [
        { "start_hour_utc": 13, "duration_hours": 1 },
        { "start_hour_utc": 19, "duration_hours": 1 },
        { "start_day": 1, "start_hour_utc": 3, "duration_hours": 1 },
        { "start_day": 1, "start_hour_utc": 7, "duration_hours": 1 }] }))
}

/// CQ WW 160 m, cq160.com and cq160.com/rules (read 2026-12-31). CW "is always the last full
/// weekend of January", 22:00 Friday to 22:00 Sunday, with the dates 2026 to 2030 listed.
/// January 2026 has five Saturdays and the fifth is no full weekend. SSB says the same of
/// February, and the 2026 rules gave 27 February to 1 March, which is not a full weekend: the
/// one-year correction.
#[test]
fn a_start_on_the_friday_and_a_year_the_sponsor_moved() {
    let cw = cq160_cw();
    assert_eq!(dates(&cw, 2026), ["2026-01-23 22:00 to 2026-01-25 22:00"]);
    assert_eq!(dates(&cw, 2027), ["2027-01-29 22:00 to 2027-01-31 22:00"]);
    assert_eq!(dates(&cw, 2028), ["2028-01-28 22:00 to 2028-01-30 22:00"]);
    assert_eq!(dates(&cw, 2029), ["2029-01-26 22:00 to 2029-01-28 22:00"]);
    assert_eq!(dates(&cw, 2030), ["2030-01-25 22:00 to 2030-01-27 22:00"]);

    let ssb = rule(json!({ "form": "last_full", "month": 2,
        "parts": [{ "start_day": -1, "start_hour_utc": 22, "duration_hours": 48 }],
        "overrides": { "2026": ["2026-02-27 22:00 to 2026-03-01 22:00"] } }));
    assert_eq!(dates(&ssb, 2026), ["2026-02-27 22:00 to 2026-03-01 22:00"]);
    assert_eq!(dates(&ssb, 2027), ["2027-02-26 22:00 to 2027-02-28 22:00"]);
    // A leap year's February.
    assert_eq!(dates(&ssb, 2028), ["2028-02-25 22:00 to 2028-02-27 22:00"]);
    assert_eq!(dates(&ssb, 2029), ["2029-02-23 22:00 to 2029-02-25 22:00"]);
}

/// ARRL 160 m, arrl.org/160-meter and arrl.org/contest-calendar (read 2026-12-31): first full
/// weekend in December, 2200 UTC Friday to 1559 UTC Sunday; "December 2026: 4-6".
#[test]
fn a_start_on_the_friday_of_the_first_full_weekend() {
    let r = rule(json!({ "form": "nth_full", "month": 12, "n": 1,
        "parts": [{ "start_day": -1, "start_hour_utc": 22, "duration_hours": 42 }] }));
    assert_eq!(dates(&r, 2026), ["2026-12-04 22:00 to 2026-12-06 16:00"]);
}

/// ARRL Straight Key Night, arrl.org/straight-key-night (read 2026-12-31): "held every January 1
/// from 0000 UTC through 2359 UTC"; the ARRL calendar lists 1 January 2027.
#[test]
fn a_fixed_date() {
    let r = rule(json!({ "form": "date", "month": 1, "day": 1,
        "parts": [{ "start_hour_utc": 0, "duration_hours": 24 }] }));
    assert_eq!(dates(&r, 2026), ["2026-01-01 00:00 to 2026-01-02 00:00"]);
    assert_eq!(dates(&r, 2027), ["2027-01-01 00:00 to 2027-01-02 00:00"]);
}

/// ARRL RTTY Roundup, arrl.org/rtty-roundup (read 2026-12-31): "First full weekend of January,
/// but never on January 1", 1800 UTC Saturday; "January 2027: 2-3". The rules in use spell the
/// exception out year by year, so the rule must give the same windows for thirty years.
#[test]
fn a_date_the_rule_never_falls_on() {
    let r = rule(json!({ "form": "nth_full", "month": 1, "n": 1,
        "never_on": { "month": 1, "day": 1 },
        "parts": [{ "start_hour_utc": 18, "duration_hours": 30 }] }));
    assert_eq!(dates(&r, 2027), ["2027-01-02 18:00 to 2027-01-04 00:00"]);
    assert_eq!(dates(&r, 2028), ["2028-01-08 18:00 to 2028-01-10 00:00"]);
    let shipped = fd_rules::ruleset_by_id("arrlrtty", 2026).expect("shipped");
    for year in 2026..=2056 {
        assert_eq!(r.windows_in(year), [shipped.event_window(year)], "{year}");
    }
}

/// The ARRL calendar, arrl.org/contest-calendar (read 2026-12-31). Rookie Roundup CW: third
/// Sunday of December, 1800 to 2359 UTC, "December 2026: 20". Kids Day: third Saturday in June,
/// "June 2027: 19". School Club Roundup, arrl.org/school-club-roundup: 1300 UTC Monday through
/// 2359 UTC Friday, "February 8-12, 2027" and "October 18-22, 2027".
#[test]
fn the_nth_weekday_of_a_month() {
    let nth = |month: u32, weekday: &str, n: u32, hour: u32, hours: u32| {
        rule(
            json!({ "form": "nth_weekday", "month": month, "weekday": weekday, "n": n,
            "parts": [{ "start_hour_utc": hour, "duration_hours": hours }] }),
        )
    };
    let rookie = nth(12, "sun", 3, 18, 6);
    assert_eq!(
        dates(&rookie, 2026),
        ["2026-12-20 18:00 to 2026-12-21 00:00"]
    );
    let kids = nth(6, "sat", 3, 18, 6);
    assert_eq!(dates(&kids, 2027), ["2027-06-19 18:00 to 2027-06-20 00:00"]);
    let feb = nth(2, "mon", 2, 13, 107);
    assert_eq!(dates(&feb, 2027), ["2027-02-08 13:00 to 2027-02-13 00:00"]);
    let oct = nth(10, "mon", 3, 13, 107);
    assert_eq!(dates(&oct, 2027), ["2027-10-18 13:00 to 2027-10-23 00:00"]);
}

/// New England QSO Party, neqp.org/rules (read 2026-12-31): first full weekend of May, "May 2-3,
/// 2026", 2000Z Saturday to 0500Z Sunday and 1300Z to 2400Z Sunday. Pennsylvania QSO Party,
/// paqso.org: second full weekend in October, "October 9 & 10, 2027", 1600 to 0400 and 1300 to
/// 2200 UTC. SARTG WW RTTY, sartg.com/contest/wwrules.htm: third full weekend in August, "15 - 16
/// August 2026", three periods.
#[test]
fn a_weekend_in_two_or_three_parts() {
    let neqp = rule(json!({ "form": "nth_full", "month": 5, "n": 1, "parts": [
        { "start_hour_utc": 20, "duration_hours": 9 },
        { "start_day": 1, "start_hour_utc": 13, "duration_hours": 11 }] }));
    assert_eq!(
        dates(&neqp, 2026),
        [
            "2026-05-02 20:00 to 2026-05-03 05:00",
            "2026-05-03 13:00 to 2026-05-04 00:00"
        ]
    );
    let paqp = rule(json!({ "form": "nth_full", "month": 10, "n": 2, "parts": [
        { "start_hour_utc": 16, "duration_hours": 12 },
        { "start_day": 1, "start_hour_utc": 13, "duration_hours": 9 }] }));
    assert_eq!(
        dates(&paqp, 2027),
        [
            "2027-10-09 16:00 to 2027-10-10 04:00",
            "2027-10-10 13:00 to 2027-10-10 22:00"
        ]
    );
    let sartg = rule(json!({ "form": "nth_full", "month": 8, "n": 3, "parts": [
        { "start_hour_utc": 0, "duration_hours": 8 },
        { "start_hour_utc": 16, "duration_hours": 8 },
        { "start_day": 1, "start_hour_utc": 8, "duration_hours": 8 }] }));
    assert_eq!(
        dates(&sartg, 2026),
        [
            "2026-08-15 00:00 to 2026-08-15 08:00",
            "2026-08-15 16:00 to 2026-08-16 00:00",
            "2026-08-16 08:00 to 2026-08-16 16:00"
        ]
    );
}

/// CWops Test, cwops.org/cwops-tests (read 2026-12-31): every Wednesday 1300-1400z and
/// 1900-2000z, every Thursday 0300-0400z and 0700-0800z. Its 2026 schedule begins with "1
/// January" alone, the Thursday of a week whose Wednesday is in 2025, and ends with "30-31".
#[test]
fn every_week_and_over_the_new_year() {
    let cwt = cwt();
    assert_eq!(
        of_row("2025-12-31", "2026-01-07", ("cwt", &cwt)),
        [
            "cwt 2025-12-31 13:00 to 2025-12-31 14:00",
            "cwt 2025-12-31 19:00 to 2025-12-31 20:00",
            "cwt 2026-01-01 03:00 to 2026-01-01 04:00",
            "cwt 2026-01-01 07:00 to 2026-01-01 08:00",
        ]
    );
    // Asked for the new year alone, the week that began in the old one still counts.
    assert_eq!(of_row("2026-01-01", "2026-01-07", ("cwt", &cwt)).len(), 2);
    assert_eq!(of_row("2026-12-30", "2027-01-06", ("cwt", &cwt)).len(), 4);
    // 52 Wednesdays in 2026, and the Thursday of 1 January.
    assert_eq!(
        of_row("2026-01-01", "2027-01-01", ("cwt", &cwt)).len(),
        52 * 4 + 2
    );
}

/// A half hour, and a start in the last hours of the old year for a weekend in the new one.
#[test]
fn a_half_hour_and_a_friday_in_the_old_year() {
    let half = rule(json!({ "form": "weekly", "weekday": "fri", "parts": [
        { "start_hour_utc": 2, "start_minute": 30, "duration_minutes": 30 }] }));
    assert_eq!(
        of_row("2027-01-01", "2027-01-08", ("half", &half)),
        ["half 2027-01-01 02:30 to 2027-01-01 03:00"]
    );
    // 1 January 2028 is a Saturday; the question ends before the new year begins.
    let friday = rule(json!({ "form": "nth_full", "month": 1, "n": 1,
        "parts": [{ "start_day": -1, "start_hour_utc": 22, "duration_hours": 24 }] }));
    let day = midnight("2027-12-31");
    let start_unix = day + 22 * 3600;
    let runs = EventWindow {
        start_unix,
        end_unix: start_unix + 24 * 3600,
    };
    assert_eq!(
        contests_between(day, day + 23 * 3600, &[("friday", &friday)]),
        [("friday", runs)]
    );
}

/// The passed-over date holds for a weekly contest too: Friday 25 December 2026 is left out, and
/// 2027's, a Saturday, takes nothing away.
#[test]
fn a_weekly_contest_that_skips_a_date() {
    let r = rule(json!({ "form": "weekly", "weekday": "fri",
        "never_on": { "month": 12, "day": 25 },
        "parts": [{ "start_hour_utc": 2, "duration_hours": 1 }] }));
    assert_eq!(
        of_row("2026-12-18", "2027-01-02", ("r", &r)),
        [
            "r 2026-12-18 02:00 to 2026-12-18 03:00",
            "r 2027-01-01 02:00 to 2027-01-01 03:00"
        ]
    );
    assert_eq!(r.windows_in(2027).len(), 53);
}

/// SKCC, skccgroup.com (read 2026-12-31). Straight Key Sprint: "the fourth Wednesday of each
/// month", 0000 to 0200 UTC, the next on 27 January 2027. Weekend Sprintathon: 1200 UTC on "the
/// 2nd Saturday of each month" to 2359 UTC Sunday, for 2026 January 10-11 and February 14-15.
#[test]
fn a_day_of_every_month() {
    let sks = rule(
        json!({ "form": "nth_weekday", "every_month": true, "weekday": "wed",
        "n": 4, "parts": [{ "start_hour_utc": 0, "duration_hours": 2 }] }),
    );
    let year = dates(&sks, 2027);
    assert_eq!(year.len(), 12);
    assert_eq!(year[0], "2027-01-27 00:00 to 2027-01-27 02:00");
    assert_eq!(year[11], "2027-12-22 00:00 to 2027-12-22 02:00");
    let wes = rule(
        json!({ "form": "nth_weekday", "every_month": true, "weekday": "sat",
        "n": 2, "parts": [{ "start_hour_utc": 12, "duration_hours": 36 }] }),
    );
    let year = dates(&wes, 2026);
    assert_eq!(year[0], "2026-01-10 12:00 to 2026-01-12 00:00");
    assert_eq!(year[1], "2026-02-14 12:00 to 2026-02-16 00:00");
}

/// ARRL EME, arrl.org/contest-calendar (read 2026-12-31): "dates are determined year to year"; in
/// 2027 28-29 August, 25-26 September and 23-24 October are named so far. A year nobody named has
/// no dates, never made-up ones.
#[test]
fn a_contest_whose_sponsor_names_the_dates_year_by_year() {
    let eme = rule(json!({ "form": "listed", "overrides": { "2027": [
        "2027-08-28 00:00 to 2027-08-30 00:00",
        "2027-09-25 00:00 to 2027-09-27 00:00",
        "2027-10-23 00:00 to 2027-10-25 00:00"] } }));
    assert_eq!(dates(&eme, 2027).len(), 3);
    assert_eq!(dates(&eme, 2027)[1], "2027-09-25 00:00 to 2027-09-27 00:00");
    assert_eq!(dates(&eme, 2026), [""; 0]);
    assert_eq!(dates(&eme, 2028), [""; 0]);
}

/// Days a year or a month does not have: no contest then, never a date moved to a neighbor.
/// May 2026 has five Saturdays and June 2026 four.
#[test]
fn a_day_the_calendar_does_not_have() {
    let day = |form: serde_json::Value| {
        let mut form = form;
        form["parts"] = json!([{ "start_hour_utc": 0, "duration_hours": 24 }]);
        rule(form)
    };
    let leap = day(json!({ "form": "date", "month": 2, "day": 29 }));
    assert_eq!(dates(&leap, 2027), [""; 0]);
    assert_eq!(dates(&leap, 2028), ["2028-02-29 00:00 to 2028-03-01 00:00"]);
    let fifth =
        |month| day(json!({ "form": "nth_weekday", "month": month, "weekday": "sat", "n": 5 }));
    assert_eq!(
        dates(&fifth(5), 2026),
        ["2026-05-30 00:00 to 2026-05-31 00:00"]
    );
    assert_eq!(dates(&fifth(6), 2026), [""; 0]);
    // The last Saturday of a five-Saturday month whose Sunday is in the next month, and the last
    // FULL weekend, which is the one before.
    let last = day(json!({ "form": "last_weekday", "month": 1, "weekday": "sat" }));
    assert_eq!(dates(&last, 2026), ["2026-01-31 00:00 to 2026-02-01 00:00"]);
    let full = day(json!({ "form": "last_full", "month": 1 }));
    assert_eq!(dates(&full, 2026), ["2026-01-24 00:00 to 2026-01-25 00:00"]);
    // A year the sponsor did not run it.
    let mut off = json!({ "form": "date", "month": 7, "day": 1, "overrides": { "2027": [] } });
    off["parts"] = json!([{ "start_hour_utc": 0, "duration_hours": 24 }]);
    assert_eq!(dates(&rule(off.clone()), 2026).len(), 1);
    assert_eq!(dates(&rule(off), 2027), [""; 0]);
}

/// One question for the contests Nexus logs and the calendar's own rows: what runs between two
/// moments, by start. The last weekend of November 2026 is CQ WW CW (cqww.com: "November 28 - 29,
/// 2026"); one that has begun is in the answer until the second it ends.
#[test]
fn what_runs_between_two_moments_in_order() {
    let cwt = cwt();
    let rows = [("cwt", &cwt)];
    assert_eq!(
        between("2026-11-25", "2026-12-01", &rows),
        [
            "cwt 2026-11-25 13:00 to 2026-11-25 14:00",
            "cwt 2026-11-25 19:00 to 2026-11-25 20:00",
            "cwt 2026-11-26 03:00 to 2026-11-26 04:00",
            "cwt 2026-11-26 07:00 to 2026-11-26 08:00",
            "cqww_cw 2026-11-28 00:00 to 2026-11-30 00:00",
        ]
    );
    let ids = |from: u64, to: u64| -> Vec<&str> {
        contests_between(from, to, &rows)
            .into_iter()
            .map(|(id, _)| id)
            .collect()
    };
    let (start, end) = (midnight("2026-11-28"), midnight("2026-11-30"));
    assert_eq!(ids(end - 1, end + 3600), ["cqww_cw"], "still running");
    assert_eq!(ids(end, end + 3600), [""; 0], "over");
    assert_eq!(ids(start - 3600, start), [""; 0], "not begun");
    assert_eq!(ids(start - 3600, start + 1), ["cqww_cw"], "just begun");
    assert_eq!(ids(end, start), [""; 0], "backwards");
    // A whole year holds each of the 23 once.
    let year = contests_between(midnight("2026-01-01"), midnight("2027-01-01"), &[]);
    assert_eq!(year.len(), 23);
    assert!(year
        .windows(2)
        .all(|p| p[0].1.start_unix <= p[1].1.start_unix));
}

/// The one way a file writes a window, there and back. Anything else, however near, is refused.
#[test]
fn how_a_window_is_written() {
    let good = "2028-02-29 22:30 to 2028-03-01 00:00";
    let w = window_from_text(good).expect("a window");
    assert_eq!(w.end_unix - w.start_unix, 90 * 60);
    assert_eq!(window_text(w), good);
    assert_eq!(utc(w.start_unix), "2028-02-29 22:30");
    for bad in [
        "2027-02-29 22:30 to 2027-03-01 00:00",
        "2028-02-29 23:00 to 2028-02-29 24:00",
        "2028-02-29 22:60 to 2028-03-01 00:00",
        "2028-02-29T22:30 to 2028-03-01 00:00",
        "2028-2-29 022:30 to 2028-03-01 00:00",
        "2028/02/29 22:30 to 2028-03-01 00:00",
        "+028-02-29 22:30 to 2028-03-01 00:00",
        "1969-12-31 22:30 to 1970-01-01 00:00",
        "2028-02-29 22:30 to 2028-02-29 22:30",
        "2028-02-29 22:30",
        "",
    ] {
        assert!(window_from_text(bad).is_err(), "{bad}");
    }
}

/// A form of a later Nexus is "unknown", not an error, so one row is left out and the rest of
/// its file is kept. A known form with a wrong value is an error.
#[test]
fn a_form_this_build_does_not_know_and_a_wrong_value() {
    let later = json!({ "form": "easter", "offset_days": -2, "parts": "of a later kind" });
    assert_eq!(DateRule::parse(&later), Ok(None));
    let part = json!([{ "start_hour_utc": 0, "duration_hours": 24 }]);
    for (why, bad) in [
        ("no form", json!({ "month": 1, "parts": part })),
        (
            "month 13",
            json!({ "form": "last_full", "month": 13, "parts": part }),
        ),
        ("no month", json!({ "form": "last_full", "parts": part })),
        (
            "fifth full weekend",
            json!({ "form": "nth_full", "month": 1, "n": 5, "parts": part }),
        ),
        (
            "no n",
            json!({ "form": "nth_weekday", "month": 1, "weekday": "sun", "parts": part }),
        ),
        (
            "weekday",
            json!({ "form": "weekly", "weekday": "Wednesday", "parts": part }),
        ),
        (
            "30 February",
            json!({ "form": "date", "month": 2, "day": 30, "parts": part }),
        ),
        (
            "no parts",
            json!({ "form": "weekly", "weekday": "wed", "parts": [] }),
        ),
        (
            "no length",
            json!({ "form": "weekly", "weekday": "wed", "parts": [{ "start_hour_utc": 1 }] }),
        ),
        (
            "hour 24",
            json!({ "form": "weekly", "weekday": "wed",
            "parts": [{ "start_hour_utc": 24, "duration_hours": 1 }] }),
        ),
        (
            "minute 60",
            json!({ "form": "weekly", "weekday": "wed",
            "parts": [{ "start_hour_utc": 1, "start_minute": 60, "duration_hours": 1 }] }),
        ),
        (
            "parts overlap",
            json!({ "form": "weekly", "weekday": "wed", "parts": [
            { "start_hour_utc": 1, "duration_hours": 3 }, { "start_hour_utc": 2, "duration_hours": 1 }] }),
        ),
        (
            "backwards",
            json!({ "form": "last_full", "month": 1, "parts": part,
            "overrides": { "2027": ["2027-01-31 00:00 to 2027-01-30 00:00"] } }),
        ),
        (
            "31 February",
            json!({ "form": "last_full", "month": 2, "parts": part,
            "overrides": { "2027": ["2027-02-31 00:00 to 2027-03-01 00:00"] } }),
        ),
        (
            "a month too long",
            json!({ "form": "last_full", "month": 1, "parts": part,
            "overrides": { "2027": ["2027-01-30 00:00 to 2027-02-28 00:00"] } }),
        ),
        (
            "2026 under 2027",
            json!({ "form": "last_full", "month": 1, "parts": part,
            "overrides": { "2027": ["2026-01-31 00:00 to 2026-02-01 00:00"] } }),
        ),
        (
            "a month and every month",
            json!({ "form": "nth_full", "month": 1, "every_month": true, "n": 2, "parts": part }),
        ),
        (
            "a date every month",
            json!({ "form": "date", "month": 1, "day": 1, "every_month": true, "parts": part }),
        ),
        (
            "every month of a weekly",
            json!({ "form": "weekly", "weekday": "wed", "every_month": true, "parts": part }),
        ),
        ("nothing listed", json!({ "form": "listed" })),
        (
            "listed and a rule",
            json!({ "form": "listed", "parts": part,
            "overrides": { "2027": ["2027-01-30 00:00 to 2027-01-31 00:00"] } }),
        ),
        (
            "one year of a weekly",
            json!({ "form": "weekly", "weekday": "wed", "parts": part,
            "overrides": { "2027": [] } }),
        ),
    ] {
        assert!(DateRule::parse(&bad).is_err(), "{why}: {bad}");
    }
}

/// A misspelled name is refused, never passed over: the date shown would be another one than the
/// file means.
#[test]
fn a_misspelled_name_is_refused() {
    let part = json!({ "start_hour_utc": 0, "duration_hours": 24 });
    let good = json!({ "form": "nth_full", "month": 1, "n": 1, "parts": [part],
        "never_on": { "month": 1, "day": 1 } });
    assert!(DateRule::parse(&good).is_ok());
    for (at, name) in [
        ("", "neveron"),
        ("", "override"),
        ("/parts/0", "startday"),
        ("/parts/0", "start_minutes"),
        ("/never_on", "date"),
    ] {
        let mut bad = good.clone();
        bad.pointer_mut(at).expect("a place in the rule")[name] = json!(1);
        let why = DateRule::parse(&bad).expect_err(name);
        assert!(why.contains(name), "{why}");
    }
}

/// A name of another form is refused too: `nth_full` with a weekday would show the Saturday of a
/// contest that runs on a Sunday.
#[test]
fn a_name_the_form_does_not_use_is_refused() {
    let part = json!([{ "start_hour_utc": 0, "duration_hours": 24 }]);
    let full = json!({ "form": "nth_full", "month": 1, "n": 1, "parts": part });
    let last_full = json!({ "form": "last_full", "month": 1, "parts": part });
    let nth = json!({ "form": "nth_weekday", "month": 1, "weekday": "sun", "n": 1, "parts": part });
    let last = json!({ "form": "last_weekday", "month": 1, "weekday": "sun", "parts": part });
    let date = json!({ "form": "date", "month": 1, "day": 1, "parts": part });
    let weekly = json!({ "form": "weekly", "weekday": "sun", "parts": part });
    let listed = json!({ "form": "listed",
        "overrides": { "2027": ["2027-01-30 00:00 to 2027-01-31 00:00"] } });
    for (good, name, value) in [
        (&full, "weekday", json!("sun")),
        (&full, "day", json!(3)),
        (&last_full, "n", json!(1)),
        (&last_full, "weekday", json!("sun")),
        (&last_full, "day", json!(3)),
        (&nth, "day", json!(3)),
        (&last, "n", json!(1)),
        (&last, "day", json!(3)),
        (&date, "n", json!(1)),
        (&date, "weekday", json!("sun")),
        (&date, "every_month", json!(false)),
        (&weekly, "month", json!(1)),
        (&weekly, "n", json!(1)),
        (&weekly, "day", json!(3)),
        (&weekly, "overrides", json!({})),
        (&listed, "month", json!(1)),
        (&listed, "n", json!(1)),
        (&listed, "weekday", json!("sun")),
        (&listed, "never_on", json!({ "month": 1, "day": 1 })),
        (&listed, "parts", json!([])),
    ] {
        assert!(DateRule::parse(good).is_ok(), "{good}");
        let mut bad = good.clone();
        bad[name] = value;
        let why = DateRule::parse(&bad).expect_err(&format!("{name} in {good}"));
        assert!(why.contains(&format!("{name:?}")), "{why}");
    }
}

/// A PC whose clock starts at 1970 gets an answer: that week's Wednesday, 7 January.
#[test]
fn the_first_days_of_1970() {
    let cwt = cwt();
    assert_eq!(
        of_row("1970-01-01", "1970-01-08", ("cwt", &cwt)),
        [
            "cwt 1970-01-07 13:00 to 1970-01-07 14:00",
            "cwt 1970-01-07 19:00 to 1970-01-07 20:00"
        ]
    );
}

/// The rules file: a contest it logs may carry its true dates under `window.dates` beside the
/// plain weekend every released build reads. This build goes by `dates`; a one-year correction
/// still wins; a form it does not know leaves the plain weekend in charge.
#[test]
fn a_rules_file_with_a_new_form() {
    let seed: serde_json::Value =
        serde_json::from_str(include_str!("../src/fd_rules.seed.json")).unwrap();
    let with = |dates: serde_json::Value| {
        let mut file = seed.clone();
        file["rulesets"][0]["window"]["dates"] = dates;
        fd_rules::validate(&file.to_string()).map(|_| ())
    };
    let friday = json!([{ "start_day": -1, "start_hour_utc": 22, "duration_hours": 42 }]);
    assert_eq!(
        with(json!({ "form": "nth_full", "month": 12, "n": 1, "parts": friday })),
        Ok(())
    );
    assert_eq!(with(json!({ "form": "easter", "offset_days": -2 })), Ok(()));
    // A contest log is kept by the year, so a contest Nexus logs has one window in each.
    let refused = |dates| with(dates).expect_err("refused");
    let weekly = refused(json!({ "form": "weekly", "weekday": "wed", "parts": friday }));
    assert!(weekly.contains("one window"), "{weekly}");
    let leap = refused(json!({ "form": "date", "month": 2, "day": 29, "parts": friday }));
    assert!(leap.contains("one window"), "{leap}");
    let old_year = refused(json!({ "form": "date", "month": 1, "day": 1, "parts": friday }));
    assert!(old_year.contains("one window"), "{old_year}");
    let bad = refused(json!({ "form": "date", "month": 13, "day": 1, "parts": friday }));
    assert!(bad.contains("month 13"), "{bad}");
}
