//! The Settings screen's one list of defaults is the station's own.
//!
//! `ui/src/settings/defaults.json` is `Settings::default()` as it goes over the wire, written by this test. The
//! screen marks a setting as changed, and puts one back, by that list alone; it is never typed by hand. A default
//! changed in `settings.rs` fails here until the file is written again (`NEXUS_BLESS_SETTINGS_DEFAULTS=1`), and the
//! diff is the review.

use tempo_app::settings::Settings;

#[test]
fn the_screens_defaults_are_the_stations() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../ui/src/settings/defaults.json");
    let want = serde_json::to_string_pretty(&serde_json::to_value(Settings::default()).unwrap())
        .unwrap()
        + "\n";
    if std::env::var_os("NEXUS_BLESS_SETTINGS_DEFAULTS").is_some() {
        std::fs::write(&path, &want).expect("write the list");
    }
    let have = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        have == want,
        "{} is not what a new station starts with: run this test with \
         NEXUS_BLESS_SETTINGS_DEFAULTS=1 and review the diff",
        path.display()
    );
}
