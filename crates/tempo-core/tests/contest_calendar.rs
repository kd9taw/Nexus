//! The contest calendar's list: what is in it, what a bad row costs, and what the check before
//! publishing finds.
use serde_json::{json, Value};
use tempo_core::contest_calendar::{check, listed, read, runs_between, LIST};
use tempo_core::fd_rules::{
    dates::{window_from_text, window_text},
    ruleset_ids,
};

/// A list of one good row, changed by `edit`.
fn list(edit: impl FnOnce(&mut Value)) -> String {
    let mut row = json!({
        "id": "test_cw", "name": "A Test Contest", "short": "Test", "sponsor": "Nobody",
        "modes": ["CW"], "bands": ["40m", "20m"],
        "dates": { "form": "nth_full", "month": 2, "n": 1,
            "parts": [{ "start_day": -1, "start_hour_utc": 22, "duration_hours": 24 }] },
        "exchange": "Signal report and serial number", "url": "https://example.org/rules",
        "quote": "First full weekend of February", "read": "2026-12-31",
        "published": ["2027-02-05 22:00 to 2027-02-06 22:00"]
    });
    edit(&mut row);
    json!({ "contests": [row] }).to_string()
}

fn faults(edit: impl FnOnce(&mut Value)) -> String {
    check(&list(edit)).join("\n")
}

/// ⭐ **The list in the program passes its own check**, and each row of it is read. The rows stand by
/// id, so one is found and not typed twice.
#[test]
fn the_list_in_the_program_has_no_fault() {
    assert_eq!(check(LIST), [""; 0]);
    let (contests, left_out) = read(LIST).expect("a list");
    assert_eq!(left_out, [""; 0]);
    assert_eq!(listed(), contests);
    let ids: Vec<&str> = listed().iter().map(|c| c.id.as_str()).collect();
    assert!(ids.is_sorted(), "{ids:?}");
    assert_eq!(ids.len(), 66);
}

/// The dates on the sponsors' pages (named in the list, read 2026-12-31), among the contests Nexus
/// logs: the days around the New Year with their weekly tests, the last weekend of January, and
/// single contests, a party in two parts and one with a year of its own among them.
#[test]
fn what_runs_holds_the_list_and_the_contests_nexus_logs() {
    let between = |span: &str| -> Vec<String> {
        let w = window_from_text(span).expect("a span");
        runs_between(w.start_unix, w.end_unix)
            .into_iter()
            .map(|(id, w)| format!("{id} {}", window_text(w)))
            .collect()
    };
    assert_eq!(
        between("2026-12-30 14:00 to 2027-01-04 12:00"),
        [
            "cwt 2026-12-30 19:00 to 2026-12-30 20:00",
            "cwt 2026-12-31 03:00 to 2026-12-31 04:00",
            "cwt 2026-12-31 07:00 to 2026-12-31 08:00",
            "nccc_ns 2027-01-01 02:30 to 2027-01-01 03:00",
            "k1usn_sst 2027-01-01 20:00 to 2027-01-01 21:00",
            "arrl_kids_day_jan 2027-01-02 18:00 to 2027-01-03 00:00",
            "arrlrtty 2027-01-02 18:00 to 2027-01-04 00:00",
            "k1usn_sst 2027-01-04 00:00 to 2027-01-04 01:00",
        ]
    );
    assert_eq!(
        between("2027-01-29 22:00 to 2027-02-01 00:00"),
        [
            "cq160_cw 2027-01-29 22:00 to 2027-01-31 22:00",
            "ubadx_ssb 2027-01-30 13:00 to 2027-01-31 13:00",
        ]
    );
    // One contest of the list alone.
    let runs = |id: &str, span: &str| -> Vec<String> {
        let mut runs = between(span);
        runs.retain(|line| line.split(' ').next() == Some(id));
        runs
    };
    assert_eq!(
        runs("arrldx_cw", "2027-02-19 00:00 to 2027-02-22 00:00"),
        ["arrldx_cw 2027-02-20 00:00 to 2027-02-22 00:00"]
    );
    assert_eq!(
        runs("neqp", "2027-05-01 00:00 to 2027-05-03 00:00"),
        [
            "neqp 2027-05-01 20:00 to 2027-05-02 05:00",
            "neqp 2027-05-02 13:00 to 2027-05-03 00:00",
        ]
    );
    // The year the sponsor went by another weekend than its own sentence, and the year after.
    assert_eq!(
        runs("cq160_ssb", "2026-02-27 00:00 to 2026-03-02 00:00"),
        ["cq160_ssb 2026-02-27 22:00 to 2026-03-01 22:00"]
    );
    assert_eq!(
        runs("cq160_ssb", "2027-02-26 00:00 to 2027-03-01 00:00"),
        ["cq160_ssb 2027-02-26 22:00 to 2027-02-28 22:00"]
    );
}

/// ⭐ **One bad row costs one row.** A date form of a later Nexus, a value of another kind, a text
/// too long: that contest is left out, by name, and its neighbors stay.
#[test]
fn a_row_it_cannot_use_is_left_out_and_the_rest_stays() {
    let mut file: Value = serde_json::from_str(&list(|_| ())).unwrap();
    let rows = file["contests"].as_array_mut().unwrap();
    for id in ["later", "good", "long", "text", "last"] {
        let mut row = rows[0].clone();
        row["id"] = json!(id);
        rows.push(row);
    }
    rows[1]["dates"] = json!({ "form": "easter", "offset_days": -2 });
    rows[3]["name"] = json!("x".repeat(201));
    rows[4] = json!("no row at all");
    let (contests, left_out) = read(&file.to_string()).expect("still a list");
    let ids: Vec<&str> = contests.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, ["test_cw", "good", "last"]);
    assert_eq!(left_out.len(), 3, "{left_out:?}");
    assert!(left_out[0].starts_with("later: dates: form \"easter\""));
    assert!(left_out[1].starts_with("long: name"), "{left_out:?}");
    assert!(left_out[2].starts_with("contest 5: "), "{left_out:?}");
    // A name of a later build is passed over in the program; the check minds it.
    let later = list(|r| r["later"] = json!([1]));
    assert_eq!(read(&later).unwrap().1, [""; 0]);
    assert_eq!(check(&later), ["test_cw: unknown name \"later\""]);
    // What is no list at all, or too large to be one, is refused whole.
    for bad in ["", "[]", "{}", "{\"contests\": 5}"] {
        assert!(read(bad).is_err(), "{bad}");
        assert_eq!(check(bad).len(), 1, "{bad}");
    }
    assert!(read(&format!("{}{LIST}", " ".repeat(1 << 20))).is_err());
    let many = json!({ "contests": vec![json!({}); 1001] });
    assert!(read(&many.to_string()).is_err());
}

/// The check before publishing names each fault, and the good row it starts from has none.
#[test]
fn the_check_names_every_fault() {
    assert_eq!(faults(|_| ()), "");
    for (want, at, value) in [
        ("unknown name \"publshed\"", "/publshed", json!([])),
        ("dates: form \"nthfull\"", "/dates/form", json!("nthfull")),
        ("neveron", "/dates/neveron", json!({ "month": 1, "day": 1 })),
        ("month 13", "/dates/month", json!(13)),
        ("\"SSB\" is not one of", "/modes/0", json!("SSB")),
        ("\"20\" is not one of", "/bands/1", json!("20")),
        ("modes is not", "/modes", json!([])),
        ("exchange is not", "/exchange", json!("")),
        ("exchange is not", "/exchange", json!("two\nlines")),
        ("read \"31 Dec\"", "/read", json!("31 Dec")),
        ("read \"2026-02-30\"", "/read", json!("2026-02-30")),
        ("the id is not", "/id", json!("Test CW")),
        ("Nexus logs it", "/id", json!("cqww_cw")),
        ("Nexus logs it", "/name", json!("ARRL Field Day")),
        ("Nexus logs it", "/name", json!("ARRL FIELD DAY Contest")),
        ("Nexus logs it", "/short", json!("cq ww cw")),
        ("published: ", "/published/0", json!("5 February 2027")),
    ] {
        let found = faults(|row| {
            let (parent, name) = at.rsplit_once('/').unwrap();
            match row.pointer_mut(parent).expect("a place in the row") {
                Value::Array(list) => list[name.parse::<usize>().unwrap()] = value,
                place => place[name] = value,
            }
        });
        assert!(found.contains(want), "{at}: {found:?}");
        assert_eq!(found.lines().count(), 1, "{at}: {found:?}");
    }
    let twice = |id: &str, name: &str, short: &str| {
        let mut file: Value = serde_json::from_str(&list(|_| ())).unwrap();
        let mut second = file["contests"][0].clone();
        (second["id"], second["name"], second["short"]) = (json!(id), json!(name), json!(short));
        file["contests"].as_array_mut().unwrap().push(second);
        check(&file.to_string())
    };
    assert_eq!(
        twice("test_cw", "Another", "Other"),
        ["test_cw: the id is there twice"]
    );
    // One contest typed by two people under two ids; and two contests of one weekend.
    let same = ["testcw: the same contest as test_cw, by its name"];
    assert_eq!(twice("testcw", "A Test Contest", "Other"), same);
    assert_eq!(twice("testcw", "a TEST", "Other"), same);
    assert_eq!(twice("testcw", "Another", "TEST"), same);
    assert_eq!(twice("test_ssb", "Another", "Other"), [""; 0]);
}

/// Only `https://` pages with a host name are links.
#[test]
fn a_link_that_is_no_link() {
    let with = |url: &str| faults(|row| row["url"] = json!(url));
    for good in [
        "https://neqp.org/rules/",
        "https://a-b.example.org?x=1&y=%20#z",
    ] {
        assert_eq!(with(good), "", "{good}");
    }
    for bad in [
        "http://neqp.org/rules/",
        "neqp.org/rules",
        "https://",
        "https://rules",
        "https://.org/",
        "https://user@neqp.org/",
        "https://neqp.org/the rules",
        "https://neqp.org/\"onclick=",
        "javascript:alert(1)//https://neqp.org",
    ] {
        assert!(with(bad).contains("is no https:// link"), "{bad}");
    }
}

/// ⭐ **The rule against the sponsor's own dates**, both ways, and "2027 runs a week later".
#[test]
fn a_rule_that_disagrees_with_the_published_dates() {
    let later = json!(["2027-02-12 22:00 to 2027-02-13 22:00"]);
    assert_eq!(
        faults(|row| row["published"] = later.clone()),
        "test_cw: the rule does not give the published 2027-02-12 22:00 to 2027-02-13 22:00"
    );
    // The correction for that year: no fault, that year moves, the others keep the rule, and the
    // sponsor's own date counts as published without being written twice.
    let moved = list(|row| {
        row["dates"]["overrides"] = json!({ "2027": later });
        row["published"] = json!([]);
    });
    assert_eq!(check(&moved), [""; 0]);
    let contest = read(&moved).unwrap().0.remove(0);
    let starts = |year| window_text(contest.dates.windows_in(year)[0]);
    assert_eq!(starts(2027), "2027-02-12 22:00 to 2027-02-13 22:00");
    assert_eq!(starts(2028), "2028-02-04 22:00 to 2028-02-05 22:00");
    assert_eq!(contest.published, contest.dates.windows_in(2027));
    // A second part the sponsor does not name.
    let extra = faults(|row| {
        let part = json!({ "start_day": 1, "start_hour_utc": 5, "duration_hours": 1 });
        row["dates"]["parts"].as_array_mut().unwrap().push(part);
    });
    assert_eq!(
        extra,
        "test_cw: not among the published dates: 2027-02-07 05:00 to 2027-02-07 06:00"
    );
    // A weekly contest is held to the weeks it names, one over the New Year among them.
    let weekly = |published: &str| {
        faults(|row| {
            row["dates"] = json!({ "form": "weekly", "weekday": "wed",
                "parts": [{ "start_day": 1, "start_hour_utc": 3, "duration_hours": 1 }] });
            row["published"] = json!([published]);
        })
    };
    assert_eq!(weekly("2026-01-01 03:00 to 2026-01-01 04:00"), "");
    assert!(weekly("2026-01-02 03:00 to 2026-01-02 04:00").contains("does not give"));
}

/// ⭐ **A correction stands for the whole year**, so one that names only what moved loses the rest:
/// the other part of a weekend, or the other months. `[]` is a year without the contest.
#[test]
fn a_correction_that_names_only_what_moved() {
    let two_parts = |own: Value| {
        faults(|row| {
            row["dates"]["parts"] = json!([
                { "start_hour_utc": 20, "duration_hours": 9 },
                { "start_day": 1, "start_hour_utc": 13, "duration_hours": 11 }]);
            row["dates"]["overrides"] = json!({ "2027": own });
            row["published"] = json!([]);
        })
    };
    let (first, second) = (
        "2027-02-13 20:00 to 2027-02-14 05:00",
        "2027-02-14 13:00 to 2027-02-15 00:00",
    );
    assert_eq!(
        two_parts(json!([first])),
        "test_cw: overrides 2027 has 1 of the 2 windows of that year (a correction names them all)"
    );
    assert_eq!(two_parts(json!([first, second])), "");
    assert_eq!(two_parts(json!([])), "");
    let monthly = faults(|row| {
        row["dates"] = json!({ "form": "nth_weekday", "every_month": true, "weekday": "wed", "n": 4,
            "parts": [{ "start_hour_utc": 0, "duration_hours": 2 }],
            "overrides": { "2027": ["2027-03-31 00:00 to 2027-03-31 02:00"] } });
        row["published"] = json!([]);
    });
    assert!(monthly.contains("1 of the 12 windows"), "{monthly}");
}

/// The rules know the 23 contests Nexus logs, and the list none of them.
#[test]
fn no_contest_is_in_both() {
    let logged = ruleset_ids();
    assert_eq!(logged.len(), 23);
    assert!(listed().iter().all(|c| !logged.contains(&c.id.as_str())));
}
