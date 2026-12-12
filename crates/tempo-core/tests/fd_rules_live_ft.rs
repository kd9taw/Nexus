//! A rules file can never choose what FT8/FT4 send.
//!
//! Which WSJT-X message set a contest's stations use is chosen in code, by the contest's id
//! (`FtMessages::of_contest`), and for an operator's own contest by its exchange. A file that
//! arrives while the app runs ([`install_live`](tempo_core::fd_rules::install_live)) brings a new
//! contest with every key an author might try for it — the operator-contest flag, an activity, a
//! special-operation number — and the contest still sends the standard messages, exactly as a
//! contest with no such keys does.
//!
//! Its own process: the live layer is process-wide (see `fd_rules_live.rs`).

use tempo_core::fd_rules::{self, LiveInstall, CURRENT_RULES_YEAR};
use tempo_core::fieldday::FtMessages;

const SEED: &str = include_str!("../src/fd_rules.seed.json");

#[test]
fn a_downloaded_contest_sends_the_standard_ft_messages_whatever_its_file_says() {
    let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
    v["generated"] = "2099-01-01T00:00:00Z".into();
    let rows = v["rulesets"].as_array_mut().unwrap();
    // Two new contests: one plain, one carrying every key that might be read as an FT choice.
    let base = rows.iter().find(|r| r["event"] == "tnqp").unwrap().clone();
    let mut plain = base.clone();
    plain["event"] = "zzplain".into();
    plain["contest_id"] = "ZZ-PLAIN".into();
    plain["banned_modes"] = serde_json::json!([]);
    let mut loaded = plain.clone();
    loaded["event"] = "zzloaded".into();
    loaded["contest_id"] = "ZZ-LOADED".into();
    loaded["custom"] = true.into();
    loaded["ft_activity"] = "field_day".into();
    loaded["ft_messages"] = "field_day".into();
    loaded["special_op"] = 3.into();
    loaded["activity"] = "na_vhf".into();
    rows.push(plain);
    rows.push(loaded);

    assert!(matches!(
        fd_rules::install_live(&v.to_string(), &[]),
        Ok(LiveInstall::Installed { .. })
    ));
    let plain = fd_rules::ruleset_by_id("zzplain", CURRENT_RULES_YEAR).unwrap();
    let loaded = fd_rules::ruleset_by_id("zzloaded", CURRENT_RULES_YEAR).unwrap();
    assert!(
        !loaded.custom,
        "a file cannot claim to be the operator's own contest"
    );
    assert_eq!(
        loaded.ft_activity, None,
        "a file cannot name an FT activity"
    );
    for mode in ["FT8", "FT4"] {
        assert_eq!(FtMessages::for_contest(plain, mode), FtMessages::Standard);
        assert_eq!(
            FtMessages::for_contest(loaded, mode),
            FtMessages::for_contest(plain, mode),
            "{mode}: the keys changed nothing"
        );
        assert!(!FtMessages::wsjtx_field_day(loaded, mode));
    }
    assert_eq!(FtMessages::of_event("zzloaded"), FtMessages::Standard);
    assert_eq!(FtMessages::of_event("zzloaded").special_op(), 0);
}
