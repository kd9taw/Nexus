//! ⭐ **A rules file put in use while the app runs reaches the contest list, its names and its
//! value lists**, not only the lookups by id.
//!
//! The signed check installs a newer file with `fd_rules::install_live`, with no restart; the
//! screen's contest table (`list_contests`, `contest_domains`) is built by [`contest_table`] from
//! `fd_rules::rulesets()`. Both must read the one source of rulesets in use, or a contest the file
//! adds is startable by id and missing from the picker, and a renamed contest or a corrected
//! county list stays as the app started with it.
//!
//! Own process, because the live layer is process-wide.

use tempo_app::contest_table;
use tempo_core::fd_rules::{self, LiveInstall};

const SEED: &str = include_str!("../../tempo-core/src/fd_rules.seed.json");

/// A later copy of the seed in which the Ohio QSO Party has a new name and one more county, and
/// `zzqp`, a copy of that row under a new id, token and name, is added.
fn newer_file() -> String {
    let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
    v["generated"] = "2099-01-01T00:00:00Z".into();
    let rulesets = v["rulesets"].as_array_mut().unwrap();
    let oh = rulesets
        .iter_mut()
        .find(|r| r["event"] == "ohqp")
        .expect("the seed carries ohqp");
    oh["meta"]["name"] = "Ohio QSO Party, renamed".into();
    let counties = oh["domains"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|d| d["id"] == "oh_counties")
        .expect("ohqp declares oh_counties");
    counties["values"]
        .as_array_mut()
        .unwrap()
        .push(serde_json::json!({ "code": "ZZZZ", "label": "Zed" }));
    let mut zz = oh.clone();
    zz["event"] = "zzqp".into();
    zz["contest_id"] = "ZZ-QSO-PARTY".into();
    zz["meta"]["name"] = "Zed QSO Party".into();
    zz["meta"]["short"] = "ZZQP".into();
    rulesets.push(zz);
    v.to_string()
}

fn name_of(id: &str) -> Option<String> {
    contest_table::list()
        .into_iter()
        .find(|c| c.id == id)
        .map(|c| c.name)
}

fn oh_county_codes() -> Vec<String> {
    contest_table::domains()
        .into_iter()
        .find(|d| d.id == "oh_counties")
        .expect("oh_counties is served")
        .groups
        .into_iter()
        .flat_map(|g| g.values.into_iter().map(|v| v.code))
        .collect()
}

#[test]
fn a_file_installed_live_changes_the_contest_list_names_and_value_lists() {
    // Before: what the app started with.
    assert_eq!(name_of("ohqp").as_deref(), Some("Ohio QSO Party"));
    assert_eq!(name_of("zzqp"), None);
    assert!(!oh_county_codes().contains(&"ZZZZ".to_string()));

    match fd_rules::install_live(&newer_file(), &[]) {
        Ok(LiveInstall::Installed { added, changed, .. }) => {
            assert_eq!(added, vec!["zzqp".to_string()]);
            assert_eq!(changed, vec!["ohqp".to_string()]);
        }
        other => panic!("the newer file is put in use: {other:?}"),
    }

    // The lookup by id saw a live file before the join; the list, names and value lists must too.
    assert!(fd_rules::ruleset_by_id("zzqp", fd_rules::CURRENT_RULES_YEAR).is_some());
    assert!(
        fd_rules::rulesets().iter().any(|r| r.event == "zzqp"),
        "rulesets() lists the contest the live file added"
    );
    assert!(fd_rules::ruleset_ids().contains(&"zzqp"));
    assert_eq!(
        name_of("zzqp").as_deref(),
        Some("Zed QSO Party"),
        "the picker lists the added contest by its own name"
    );
    assert_eq!(
        name_of("ohqp").as_deref(),
        Some("Ohio QSO Party, renamed"),
        "a changed contest is named as the live file names it"
    );
    assert!(
        oh_county_codes().contains(&"ZZZZ".to_string()),
        "the value list is the live file's"
    );
}
