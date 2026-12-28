//! ⭐ **A contest is scored by the rules of the year it starts in**, by this station's log, its
//! club log, the club's scoreboard and the files, when the rules file holds two years of it.
//!
//! The file is built round this computer's clock, so the test says the same on any day: a contest
//! that starts in six days (the setup week) and one that ran forty days ago (its log opened again
//! to export). In both, the newer of the two sets pays twice for a CW contact.
//!
//! Own process, because the live layer is process-wide; one `#[test]`, because each part reads the
//! one file installed.

use serde_json::{json, Value};
use std::sync::Mutex;
use tempo_app::engine::{contest_unmerged, Engine};
use tempo_app::fd_scoreboard::{build_data_core, build_meta};
use tempo_app::test_util::StoredLog;
use tempo_core::contest::{ContestSession, StationData};
use tempo_core::fd_rules::{self, LiveInstall};
use tempo_core::fieldday::FieldDayLog;
use tempo_net::fdsync::WireQso;

const SEED: &str = include_str!("../../tempo-core/src/fd_rules.seed.json");
const DAY: u64 = 86_400;

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

/// The UTC year of `unix`: the calendar's 400 years are 146,097 days.
fn year(unix: u64) -> u64 {
    let day_of = |y: u64| (y - 1) * 365 + (y - 1) / 4 - (y - 1) / 100 + (y - 1) / 400;
    let day = unix / DAY + day_of(1970);
    (1970..).find(|&y| day < day_of(y + 1)).unwrap()
}

/// `event`'s one set in `v` becomes two, of `older` and the year after it. The second pays twice
/// for CW and bans RTTY, and `runs` says when the contest is in a year.
fn two_sets(v: &mut Value, event: &str, older: u64, runs: &[(u64, u64)]) {
    let sets = v["rulesets"].as_array_mut().unwrap();
    let row = sets.iter_mut().find(|r| r["event"] == event).unwrap();
    for (year, start) in runs {
        row["window"]["overrides"][year.to_string()] =
            json!({ "start_unix": start, "end_unix": start + DAY });
    }
    row["rules_year"] = older.into();
    let mut newer = row.clone();
    newer["rules_year"] = (older + 1).into();
    let cw = &mut newer["scoring"]["points_by_mode_class"]["CW"];
    *cw = (cw.as_u64().unwrap() * 2).into();
    let banned = newer["banned_modes"].as_array_mut().unwrap();
    banned.push("RTTY".into());
    sets.push(newer);
}

/// An engine on `event`, Contest mode on, its contest journal in `dir`.
fn engine(dir: &std::path::Path, event: &str) -> Engine {
    let mut e = Engine::new("W9XYZ", "EN52", 0);
    e.set_fd_log_path(dir.join(format!("journal-{event}.adi")));
    let mut s = e.settings().clone();
    s.fd_active = true;
    s.fd_event = event.into();
    s.fd_class = "2A".into();
    s.fd_section = "IL".into();
    s.contest_qth_state = "IL".into();
    s.contest_qth_county = "MCLN".into();
    e.apply_settings(s);
    e.set_mode("fieldday-sp").expect("the contest starts");
    e
}

fn fields(event: &str) -> Vec<(String, String)> {
    let f = match event {
        "" => [("CLASS", "2A"), ("SECTION", "EMA")],
        _ => [("RST", "599"), ("QTH", "COOK")],
    };
    f.map(|(k, v)| (k.to_string(), v.to_string())).to_vec()
}

/// What a restarted Nexus says of `event`: its contacts' points and the year its file names.
fn reopened(dir: &std::path::Path, event: &str) -> (u32, String) {
    let e = engine(dir, event);
    let file = e.export_log("cabrillo").expect("exports");
    let year = file
        .lines()
        .find_map(|l| l.strip_prefix("X-NEXUS-RULES-YEAR: "))
        .expect("the file names its rules year")
        .to_string();
    (e.fd_score().expect("a contest").0, year)
}

/// A contest session opened while `event`'s older set was the one in use, on `year`'s (Contest mode
/// opened more than thirty days ahead and left open), worked under the newer: `host` hosts a club.
/// It keeps its contacts, score, dupes and file through Call CQ, S&P and a laptop's file.
fn begun_on_the_older_set(mut e: Engine, dir: &std::path::Path, event: &str, year: u64) {
    let id = if event.is_empty() { "arrlfd" } else { event };
    for call in ["K1ABC", "K2ABC", "K3ABC"] {
        let logged = e.contest_log_manual(call, &fields(event), "CW", None);
        assert_eq!(logged, Ok(true));
    }
    let said = |e: &Engine| {
        let file = e.export_log("cabrillo").expect("exports");
        let qsos = file.lines().filter(|l| l.starts_with("QSO:")).count();
        (e.fd_score().unwrap().0, qsos, file)
    };
    let before = said(&e);
    assert_eq!((before.0, before.1), (6, 3), "{id}: the older set's points");
    assert!(
        before.2.contains(&format!("X-NEXUS-RULES-YEAR: {year}")),
        "PREMISE: {id} is on the older set"
    );
    for (mode, press) in [("fieldday-run", "Call CQ"), ("fieldday-sp", "S&P")] {
        e.set_mode(mode).expect(press);
        assert_eq!(said(&e), before, "{id}: after {press}");
        let kept = serde_json::to_value(e.snapshot().field_day).unwrap();
        assert_eq!(kept["keptOut"], Value::Null, "{id}: after {press}");
    }
    // One worked before is still a dupe: it earns nothing.
    e.contest_log_manual("K1ABC", &fields(event), "CW", None)
        .expect("logged");
    assert_eq!(e.fd_score().unwrap().0, 6, "{id}: a dupe is known");

    // The laptop opened later, on the newer set: the host takes its file whole.
    let laptop = dir.join("laptop");
    std::fs::create_dir_all(&laptop).unwrap();
    let mut other = engine(&laptop, event);
    for call in ["N1ABC", "N2ABC", "N3ABC"] {
        let logged = other.contest_log_manual(call, &fields(event), "CW", None);
        assert_eq!(logged, Ok(true));
    }
    let file = other.field_day_log_adif().expect("the laptop's file");
    let took = e.fd_club_import(&file, "bbbb0001").expect("imports");
    assert_eq!((took.added, took.other_running), (3, 0), "{id}: {took:?}");
}

/// The contest journal of a station that never merged `event`'s last two years, `(set, when)`: two
/// contacts of each, as the session of that year left them.
fn never_merged(event: &str, years: [(u64, u64); 2]) -> String {
    let station = StationData {
        contest_qth_state: "IL".into(),
        mycall: "W9XYZ".into(),
        ..Default::default()
    };
    let mut text = String::new();
    for ((year, when), calls) in years
        .into_iter()
        .zip([["K1OLD", "K2OLD"], ["K1NEW", "K2NEW"]])
    {
        let rs = fd_rules::ruleset_by_id(event, year as u16).unwrap();
        assert_eq!(rs.rules_year, year as u16, "PREMISE: {event} has its set");
        let session = ContestSession::for_ruleset(rs, &station).unwrap();
        let mut log = FieldDayLog::new("W9XYZ", session, "20m");
        // The newer year's exchange has no RST.
        let rx: Vec<(String, String)> = [("RST", "579"), ("QTH", "DAL")]
            .into_iter()
            .filter(|(k, _)| rs.exchange.fields.iter().any(|f| f.key == *k))
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        for (call, at) in calls.into_iter().zip([when, when + 60]) {
            assert!(log.log_fields_at(call, &rx, "CW", "", 0, at));
        }
        let journal = log.journal_adif();
        let rows = journal.find("<EOH>").unwrap() + 5;
        text += if text.is_empty() {
            &journal
        } else {
            &journal[rows..]
        };
    }
    text
}

/// The contest screen of another contest offers the four of `event`, one press merges each year's
/// by that year's rules, and a second press merges nothing. With `too_new`, whose newer set this
/// build will not enter, the press is refused whole, and the four stay as they were.
fn merged_in_one_press(dir: &std::path::Path, event: &str, too_new: bool) {
    let e = Mutex::new(engine(dir, "tnqp"));
    let offered = || -> Vec<(String, usize)> {
        let offer = contest_unmerged::unmerged(&e).expect("the contest runs");
        offer
            .iter()
            .map(|u| (u.event.to_string(), u.count))
            .collect()
    };
    let press = || {
        contest_unmerged::merge_unmerged(&e, event)
            .0
            .map(|r| (r.added(), r.already, r.refused))
    };
    let in_the_logbook = || -> Vec<(String, Option<String>)> {
        let log = e.lock().unwrap().stored_log();
        log.iter()
            .map(|r| (r.call.clone(), r.rst_rcvd.clone()))
            .collect()
    };
    assert_eq!(offered(), [(event.to_string(), 4)]);
    if too_new {
        for _ in 0..2 {
            let why = press().expect_err("the newer year is not read back");
            assert!(why.contains("needs Nexus 99.0.0"), "{why}");
            assert_eq!(in_the_logbook(), [], "nothing is written by half");
            assert_eq!(offered(), [(event.to_string(), 4)], "and nothing is lost");
        }
        return;
    }
    assert_eq!(press(), Ok((4, 0, 0)), "the count told is the count merged");
    let told = |call: &str, rst: Option<&str>| (call.to_string(), rst.map(str::to_string));
    let merged = [
        told("K1OLD", Some("579")),
        told("K2OLD", Some("579")),
        told("K1NEW", None),
        told("K2NEW", None),
    ];
    assert_eq!(in_the_logbook(), merged, "each year's exchange whole");
    assert_eq!(offered(), [], "nothing left to offer");
    assert_eq!(press(), Ok((0, 0, 0)), "a second press");
    assert_eq!(in_the_logbook(), merged, "merges nothing twice");
}

#[test]
fn a_contest_is_scored_by_the_rules_of_the_year_it_starts_in() {
    let dir = std::env::temp_dir().join(format!("nexus-rules-year-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let (soon, past) = (now() + 6 * DAY, now() - 40 * DAY);
    let mut v: Value = serde_json::from_str(SEED).unwrap();
    v["generated"] = "2099-01-01T00:00:00Z".into();
    // Two that start in six days, in the year of the newer set.
    for event in ["ilqp", "arrlfd"] {
        two_sets(&mut v, event, year(soon) - 1, &[(year(soon), soon)]);
    }
    // One of forty days ago, in the year of the older set, and next year's is in the file.
    let old = year(past);
    let runs = [(old, past), (old + 1, past + 365 * DAY)];
    two_sets(&mut v, "tnqp", old, &runs);
    // Two that ran forty days ago and the year before, each year by its own set. The newer has no
    // RST; and the second's newer asks for a newer Nexus.
    let last = past - 365 * DAY;
    fd_rules::set_running_build("1.27.0");
    for event in ["ohqp", "txqp"] {
        two_sets(&mut v, event, old - 1, &[(old - 1, last), (old, past)]);
        let newer = v["rulesets"].as_array_mut().unwrap().last_mut().unwrap();
        let no_rst = |list: &mut Value| list.as_array_mut().unwrap().retain(|k| k != "RST");
        let fields = newer["exchange"]["fields"].as_array_mut().unwrap();
        fields.retain(|f| f["key"] != "RST");
        for role in newer["exchange"]["roles"].as_array_mut().unwrap() {
            no_rst(&mut role["sends"]);
            no_rst(&mut role["receives"]);
        }
        if event == "txqp" {
            newer["meta"]["since_build"] = "99.0.0".into();
        }
    }

    // First the same file without the newer sets of the two that start in six days, as it was
    // when their contest screens were opened; then the whole one.
    let mut first = v.clone();
    first["generated"] = "2098-01-01T00:00:00Z".into();
    first["rulesets"].as_array_mut().unwrap().retain(|r| {
        !(["ilqp", "arrlfd"].iter().any(|e| r["event"] == *e) && r["rules_year"] == year(soon))
    });
    let install = |v: &Value| {
        assert!(matches!(
            fd_rules::install_live(&v.to_string(), &[]),
            Ok(LiveInstall::Installed { .. })
        ));
    };
    install(&first);
    let begun = dir.join("begun");
    std::fs::create_dir_all(&begun).unwrap();
    let begun_sessions = ["ilqp", ""].map(|event| {
        let mut e = engine(&begun, event);
        e.fd_host_start(begun.join(format!("club-{event}.jsonl")))
            .expect("the club starts");
        (event, e)
    });
    install(&v);
    for (event, e) in begun_sessions {
        begun_on_the_older_set(e, &begun, event, year(soon) - 1);
    }
    for (event, too_new) in [("ohqp", false), ("txqp", true)] {
        let d = dir.join(event);
        std::fs::create_dir_all(&d).unwrap();
        let journal = never_merged(event, [(old - 1, last + 600), (old, past + 600)]);
        std::fs::write(d.join("journal-tnqp.adi"), journal).unwrap();
        merged_in_one_press(&d, event, too_new);
    }

    // The setup week: "" is ARRL Field Day, as a station that never picked a contest has it.
    for (event, id) in [("ilqp", "ilqp"), ("", "arrlfd")] {
        let mut e = engine(&dir, event);
        assert_eq!(
            e.contest_log_manual("K1ABC", &fields(event), "CW", None),
            Ok(true)
        );
        assert_eq!(e.fd_score().unwrap().0, 4, "{id}: this year's points");
        e.journal_mark().wait();
        drop(e);
        assert_eq!(
            reopened(&dir, event),
            (4, year(soon).to_string()),
            "{id}: and after a restart"
        );

        // The club this station hosts, and its scoreboard.
        let mut host = engine(&dir, event);
        host.fd_host_start(dir.join(format!("club-{id}.jsonl")))
            .expect("the club starts");
        let wire = |rows: &[(String, String)]| {
            rows.iter()
                .map(|(k, r)| json!({ "k": k, "r": r }))
                .collect::<Vec<_>>()
        };
        let mut q = json!({
            "pos": "aaaa0001", "seq": 1, "call": "K1ABC", "band": "20m", "mode": "CW",
            "when": now(), "op": "W9XYZ", "class": "", "sect": "",
        });
        if event.is_empty() {
            (q["class"], q["sect"]) = ("2A".into(), "EMA".into());
        } else {
            q["ex"] = wire(&fields(event)).into();
        }
        let mut q: WireQso = serde_json::from_value(q).expect("a wire row");
        // One under last year's rules, by its date, in the same journal: a host opened again
        // starts this year's club without it.
        (q.seq, q.when) = (2, now() - 40 * DAY);
        host.fd_club_merge(0, &q).expect("merged");
        (q.seq, q.when) = (1, now());
        host.fd_club_merge(0, &q).expect("merged");
        host.fd_club_journal().unwrap().sync().expect("on disk");
        let mut host = engine(&dir, event);
        host.fd_host_start(dir.join(format!("club-{id}.jsonl")))
            .expect("the club starts again");
        let held: Vec<u64> = (host.fd_club_log().unwrap().rows().iter())
            .map(|r| r.seq)
            .collect();
        assert_eq!(held, [1], "{id}: the club's own year");
        // One in a mode only this year's rules ban: worth nothing anywhere.
        (q.seq, q.call, q.mode, q.sub) = (3, "K2ABC".into(), "DIG".into(), "RTTY".into());
        host.fd_club_merge(0, &q).expect("merged");
        let board = host.fd_board_snapshot().expect("a board");
        let meta: Value = serde_json::from_str(&build_meta(&board, now())).unwrap();
        assert_eq!(meta["rules_year"], year(soon), "{id}: the scoreboard");
        let data: Value = serde_json::from_str(&build_data_core(&board, now())).unwrap();
        assert_eq!(data["score"]["qso_points"], 4, "{id}: {data}");
        let club = host.fd_club_export(true).expect("the club's file");
        assert!(
            club.contains(&format!("X-NEXUS-RULES-YEAR: {}", year(soon))),
            "{id}: the club's file\n{club}"
        );
    }

    // A log of forty days ago, opened again to export, with next year's rules in the file too.
    let station = StationData {
        contest_qth_state: "IL".into(),
        mycall: "W9XYZ".into(),
        ..Default::default()
    };
    let rs = fd_rules::ruleset_by_id("tnqp", old as u16).unwrap();
    let session = ContestSession::for_ruleset(rs, &station).unwrap();
    let mut log = FieldDayLog::new("W9XYZ", session, "20m");
    let rx = [("RST", "599"), ("QTH", "DAVI")].map(|(k, v)| (k.to_string(), v.to_string()));
    assert!(log.log_fields_at("K1ABC", &rx, "CW", "", 0, past + 600));
    std::fs::write(dir.join("journal-tnqp.adi"), log.journal_adif()).unwrap();
    assert_eq!(
        reopened(&dir, "tnqp"),
        (3, old.to_string()),
        "the year it was run in, not the newest"
    );
    std::fs::remove_dir_all(&dir).ok();
}
