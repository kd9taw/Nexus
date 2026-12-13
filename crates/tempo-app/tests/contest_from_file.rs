//! ⭐ **A contest that arrives as a rules-file row, with no code change**: a copy of the seed with
//! one brand-new contest in the existing vocabulary is installed, and that contest is listed for
//! the picker by its own name, named by every sentence that names a contest, started, logged,
//! shown on the club scoreboard and exported as Cabrillo under its own token. A second new row
//! that needs a newer Nexus is listed greyed and refuses to start.
//!
//! Own process, because the rules table is set once per process (`install_from`), and nothing may
//! read it before the install.

use tempo_app::contest_table;
use tempo_app::engine::Engine;
use tempo_core::fd_rules;

const SEED: &str = include_str!("../../tempo-core/src/fd_rules.seed.json");

/// The seed plus two contests no build has heard of, copied from the Ohio QSO Party's row with a
/// new id, token and meta: `zzqp` runs on this build, `yyqp` needs Nexus 99.
fn seed_with_new_contests() -> String {
    let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
    let rulesets = v["rulesets"].as_array_mut().unwrap();
    let ohqp = rulesets
        .iter()
        .find(|r| r["event"] == "ohqp")
        .expect("the seed carries ohqp")
        .clone();
    for (id, token, name, since) in [
        ("zzqp", "ZZ-QSO-PARTY", "Zed QSO Party", ""),
        ("yyqp", "YY-QSO-PARTY", "Why QSO Party", "99.0.0"),
    ] {
        let mut row = ohqp.clone();
        row["event"] = id.into();
        row["contest_id"] = token.into();
        row["meta"] = serde_json::json!({
            "name": name, "short": id.to_uppercase(), "group": "qso_party",
            "submit": "https://example.org/logs/", "min_off_minutes": 45, "since_build": since,
        });
        rulesets.push(row);
    }
    v.to_string()
}

#[test]
fn a_new_rules_file_row_is_picked_started_logged_and_exported() {
    fd_rules::set_running_build("1.26.1");
    fd_rules::install_from(&seed_with_new_contests()).expect("the file installs");

    // -- The picker's list ----------------------------------------------------------------
    let list = contest_table::list();
    let zz = list.iter().find(|c| c.id == "zzqp").expect("listed");
    assert_eq!(
        (zz.name.as_str(), zz.short.as_str(), zz.badge.as_str()),
        ("Zed QSO Party", "ZZQP", "ZZQP")
    );
    assert_eq!(zz.submit, "https://example.org/logs/");
    assert_eq!(zz.min_off_minutes, Some(45));
    assert_eq!(
        zz.club_refusal, None,
        "a QSO party in the vocabulary club sync runs"
    );
    assert_eq!(zz.needs_build, None);
    let yy = list
        .iter()
        .find(|c| c.id == "yyqp")
        .expect("listed, greyed");
    assert_eq!(yy.needs_build.as_deref(), Some("99.0.0"));
    // Its domains reach the screen with it.
    assert!(contest_table::domains()
        .iter()
        .any(|d| d.id == "oh_counties"));
    // Every sentence that names a contest names it as the picker does.
    assert_eq!(tempo_app::fdevent::picker_name("zzqp"), "Zed QSO Party");

    // -- Started, logged, on the scoreboard and in the Cabrillo -----------------------------
    let d = std::env::temp_dir().join(format!("nexus-contest-from-file-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let mut e = Engine::new("W9XYZ", "EN52", 0);
    e.set_fd_log_path(d.join("fieldday_backup_test.adi"));
    let mut s = e.settings().clone();
    s.fd_active = true;
    s.fd_event = "zzqp".into();
    s.contest_qth_state = "IL".into();
    s.contest_category_operator = "SINGLE-OP".into();
    e.apply_settings(s);
    e.set_mode("fieldday-sp").expect("the new contest starts");
    // The club scoreboard is the host's: hosting it is what the club refusal above admits.
    e.fd_host_start(d.join("club.journal"))
        .expect("club sync hosts the new contest");
    let fields = [
        ("RST".to_string(), "599".to_string()),
        ("QTH".to_string(), "FRA".to_string()),
    ];
    assert_eq!(e.contest_log_manual("K8ABC", &fields, "CW", None), Ok(true));
    e.journal_mark().wait();
    let board = e.fd_board_snapshot().expect("a board");
    let meta = tempo_app::fd_scoreboard::build_meta(&board, 1_794_614_400);
    assert!(meta.contains("\"ZZ-QSO-PARTY\""), "{meta}");
    let cbr = e.export_log("cabrillo").expect("exports");
    assert!(cbr.contains("CONTEST: ZZ-QSO-PARTY"), "{cbr}");
    assert!(
        cbr.lines()
            .any(|l| l.starts_with("QSO:") && l.contains("K8ABC")),
        "{cbr}"
    );

    // -- The unmerged-contacts merge reads a contest back only where entering it would be
    //    allowed: the too-new one is refused in the start refusal's words, and Ohio's (the
    //    control) is merged.
    let e = std::sync::Mutex::new(e);
    let (merged, _) = tempo_app::engine::contest_unmerged::merge_unmerged(&e, "ohqp");
    merged.expect("the control: another contest's contacts merge");
    let (merged, _) = tempo_app::engine::contest_unmerged::merge_unmerged(&e, "yyqp");
    assert_eq!(
        merged.expect_err("a too-new contest's contacts are not read back"),
        "Why QSO Party needs Nexus 99.0.0 or later, and this is Nexus 1.26.1. Update Nexus to run \
         it, or pick another contest."
    );
    drop(e);

    // -- The too-new row refuses to start, by name -----------------------------------------
    let mut e = Engine::new("W9XYZ", "EN52", 0);
    let mut s = e.settings().clone();
    s.fd_active = true;
    s.fd_event = "yyqp".into();
    s.contest_qth_state = "IL".into();
    e.apply_settings(s);
    let err = e.set_mode("fieldday-sp").expect_err("refused");
    assert_eq!(
        err,
        "Why QSO Party needs Nexus 99.0.0 or later, and this is Nexus 1.26.1. Update Nexus to run \
         it, or pick another contest."
    );
    assert!(
        e.snapshot().field_day.is_none(),
        "no session, and never Field Day"
    );
    // …and club sync will not host it either, in the same words: an older host would score the
    // club's log and write its Cabrillo for rules it may not understand.
    let host = e
        .fd_host_start(d.join("club-yy.journal"))
        .expect_err("club sync hosting of a too-new contest is refused");
    assert_eq!(host.to_string(), err);
    assert!(e.club_sync_refusal().is_some(), "and sync does not run it");
    let _ = std::fs::remove_dir_all(&d);
}
