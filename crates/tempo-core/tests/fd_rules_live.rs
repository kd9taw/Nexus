//! `fd_rules::install_live` — a newer rules file put in use while the app runs.
//!
//! Its own process on purpose, as `fd_rules_install.rs` is: the live layer is process-wide, so a
//! unit test installing a file would change what every other test in the crate reads. One `#[test]`
//! fn, run strictly in order, because each install must be newer than the one before it.
//!
//! What it holds down:
//! - a contest that arrives in a newer file is offered at once, with no restart;
//! - a contest that is running is never changed or dropped under it: the whole file is refused,
//!   and the running contest keeps the very ruleset it started with;
//! - a contest the file leaves alone keeps the very ruleset it had, not an equal copy;
//! - an older file, an invalid one, and the file already in use change nothing.

use tempo_core::fd_rules::{self, LiveInstall, LiveRefusal, CURRENT_RULES_YEAR};

const SEED: &str = include_str!("../src/fd_rules.seed.json");

fn seed() -> serde_json::Value {
    serde_json::from_str(SEED).unwrap()
}

/// A copy of the seed with a later stamp.
fn newer(stamp: &str) -> serde_json::Value {
    let mut v = seed();
    v["generated"] = stamp.into();
    v
}

/// A new contest, `id`, cut from the Tennessee QSO Party's ruleset.
fn add_contest(v: &mut serde_json::Value, id: &str, contest_id: &str) {
    let mut row = v["rulesets"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["event"] == "tnqp")
        .unwrap()
        .clone();
    row["event"] = id.into();
    row["contest_id"] = contest_id.into();
    v["rulesets"].as_array_mut().unwrap().push(row);
}

/// Change Ohio's points so the ruleset is no longer the one in use.
fn change_ohio(v: &mut serde_json::Value) {
    let row = v["rulesets"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|r| r["event"] == "ohqp")
        .unwrap();
    let pts = &mut row["scoring"]["points_by_mode_class"];
    let cw = pts["CW"].as_u64().unwrap();
    pts["CW"] = (cw + 7).into();
}

fn get(id: &str) -> Option<&'static fd_rules::FdRuleset> {
    fd_rules::ruleset_by_id(id, CURRENT_RULES_YEAR)
}

#[test]
fn a_newer_file_is_used_at_once_and_never_changes_a_running_contest() {
    let seed_gen = fd_rules::active_generated().to_string();
    let tn_before = get("tnqp").expect("tnqp ships");
    let oh_before = get("ohqp").expect("ohqp ships");
    assert!(get("zzqp").is_none(), "no such contest yet");

    // -- Refusals change nothing. ---------------------------------------------------------
    assert!(matches!(
        fd_rules::install_live("not json", &[]),
        Err(LiveRefusal::Invalid(_))
    ));
    let mut older = seed();
    older["generated"] = "2000-01-01T00:00:00Z".into();
    add_contest(&mut older, "zzqp", "ZZ-QSO-PARTY");
    assert!(
        matches!(
            fd_rules::install_live(&older.to_string(), &[]),
            Err(LiveRefusal::Older { .. })
        ),
        "a file older than the rules in use is refused"
    );
    assert!(get("zzqp").is_none(), "the older file added nothing");
    assert_eq!(
        fd_rules::install_live(SEED, &[]),
        Ok(LiveInstall::Unchanged),
        "the file in use is no change"
    );

    // -- A running contest the file would change: the whole file waits. -------------------
    let mut v1 = newer("2099-01-01T00:00:00Z");
    add_contest(&mut v1, "zzqp", "ZZ-QSO-PARTY");
    change_ohio(&mut v1);
    assert_eq!(
        fd_rules::install_live(&v1.to_string(), &["ohqp"]),
        Err(LiveRefusal::Running(vec!["ohqp".to_string()])),
        "Ohio is running, and the file changes it"
    );
    assert!(
        std::ptr::eq(get("ohqp").unwrap(), oh_before),
        "Ohio keeps the very ruleset it started with"
    );
    assert!(get("zzqp").is_none(), "a refused file adds nothing either");
    assert_eq!(fd_rules::active_generated(), seed_gen);

    // A file that DROPS a running contest is refused the same way.
    let mut dropped = newer("2099-01-01T00:00:00Z");
    dropped["rulesets"]
        .as_array_mut()
        .unwrap()
        .retain(|r| r["event"] != "nyqp");
    assert_eq!(
        fd_rules::install_live(&dropped.to_string(), &["nyqp"]),
        Err(LiveRefusal::Running(vec!["nyqp".to_string()]))
    );
    assert!(get("nyqp").is_some());

    // -- The same file, with Tennessee running (which it leaves alone): in use at once. ---
    match fd_rules::install_live(&v1.to_string(), &["tnqp", ""]) {
        Ok(LiveInstall::Installed {
            generated,
            added,
            changed,
            removed,
        }) => {
            assert_eq!(generated, "2099-01-01T00:00:00Z");
            assert_eq!(added, vec!["zzqp".to_string()]);
            assert_eq!(changed, vec!["ohqp".to_string()]);
            assert!(removed.is_empty());
        }
        other => panic!("expected an install, got {other:?}"),
    }
    let zz = get("zzqp").expect("the new contest is offered with no restart");
    assert_eq!(zz.contest_id, "ZZ-QSO-PARTY");
    assert!(fd_rules::ruleset_ids().contains(&"zzqp"));
    assert!(
        fd_rules::ruleset_by_contest_id("zz-qso-party", CURRENT_RULES_YEAR)
            .is_some_and(|r| std::ptr::eq(r, zz))
    );
    assert!(
        std::ptr::eq(get("tnqp").unwrap(), tn_before),
        "Tennessee, running and untouched by the file, keeps the very ruleset it started with"
    );
    assert!(
        !std::ptr::eq(get("ohqp").unwrap(), oh_before),
        "Ohio, not running, takes the changed ruleset"
    );
    assert_eq!(fd_rules::active_generated(), "2099-01-01T00:00:00Z");

    // -- Now zzqp runs: a later file that changes it waits; one that leaves it alone goes. --
    let zz_before = get("zzqp").unwrap();
    let mut v2 = v1.clone();
    v2["generated"] = "2099-02-01T00:00:00Z".into();
    for r in v2["rulesets"].as_array_mut().unwrap() {
        if r["event"] == "zzqp" {
            r["contest_id"] = "ZZ-QSO-PARTY-2".into();
        }
    }
    assert_eq!(
        fd_rules::install_live(&v2.to_string(), &["zzqp"]),
        Err(LiveRefusal::Running(vec!["zzqp".to_string()]))
    );
    assert!(std::ptr::eq(get("zzqp").unwrap(), zz_before));
    let mut v3 = v1.clone();
    v3["generated"] = "2099-03-01T00:00:00Z".into();
    add_contest(&mut v3, "yyqp", "YY-QSO-PARTY");
    assert!(matches!(
        fd_rules::install_live(&v3.to_string(), &["zzqp"]),
        Ok(LiveInstall::Installed { .. })
    ));
    assert!(
        std::ptr::eq(get("zzqp").unwrap(), zz_before),
        "a contest a later file leaves alone keeps its ruleset across installs"
    );
    assert!(get("yyqp").is_some());

    // -- A file that changes the section list waits for the next start. ------------------
    let mut v4 = v3.clone();
    v4["generated"] = "2099-04-01T00:00:00Z".into();
    v4["sections"][0]["name"] = "Renamed".into();
    assert_eq!(
        fd_rules::install_live(&v4.to_string(), &[]),
        Ok(LiveInstall::NextLaunch {
            generated: "2099-04-01T00:00:00Z".into()
        })
    );
    assert_eq!(fd_rules::active_generated(), "2099-03-01T00:00:00Z");
}
