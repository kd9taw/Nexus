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
use tempo_app::engine::Engine;
use tempo_app::fd_scoreboard::{build_data_core, build_meta};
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
    assert!(matches!(
        fd_rules::install_live(&v.to_string(), &[]),
        Ok(LiveInstall::Installed { .. })
    ));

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
