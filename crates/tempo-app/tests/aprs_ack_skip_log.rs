//! An automatic APRS ack that can't go out while the radio has the mic is skipped AND LOGGED
//! (operator ruling, 2026-10-04: "An auto-ack that can't go out is skipped and logged"), and so
//! is one that a satellite pass holds back.
//!
//! The ack is the app's only unattended transmission, so nobody is watching the APRS cockpit when
//! it is skipped: the diagnostic log is where an operator asking "why did my station not ack?"
//! finds the answer, beside the APRS lines the transmit path already writes there. This reads the
//! log FILE back, not a stand-in for it.
//!
//! A test binary of its own because the log is one per process (`tempo_core::applog::init` is a
//! one-shot): opening it here can reach no other suite.

use tempo_app::engine::{AprsArm, Engine};
use tempo_core::doppler::{DownlinkClass, Transponder};

#[test]
fn an_auto_ack_skipped_for_the_mic_or_a_satellite_pass_is_logged() {
    let path = std::path::Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join(format!("aprs-ack-skip-log-{}", std::process::id()))
        .join("nexus-diag.log");
    tempo_core::applog::init(path.clone());
    assert_eq!(
        tempo_core::applog::path(),
        Some(path.as_path()),
        "precondition: the log this test reads is the one the engine writes"
    );

    // Both operator acts behind the ack (Monitor armed by hand, TX on), on a radio with the mic.
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_aprs_arm(AprsArm::Explicit);
    e.set_tx_enabled(true);
    e.observe_flex_radio_has_mic(true);
    e.aprs_auto_ack("N0CALL-7", "W9XYZ", "042");
    assert!(e.poll_aprs_tx().is_none(), "nothing was queued");

    // The control: off the mic, the same ack is queued, and no skip is logged for it.
    e.observe_flex_radio_has_mic(false);
    e.aprs_auto_ack("K1ABC", "W9XYZ", "043");
    assert!(e.poll_aprs_tx().is_some(), "off the mic, the ack is queued");

    // Another bird's pass is held, and the radio is on it.
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_aprs_arm(AprsArm::Explicit);
    e.aprs_tune(144.390).unwrap();
    let so50 = Transponder::channel(145_850_000, 436_795_000);
    e.hold_sat_transponder(("SO-50|FM".into(), 0, so50))
        .unwrap();
    e.sat_tune_nominal(DownlinkClass::Fm, 1_000_000);
    e.set_tx_enabled(true); // after the tunes: a band change turns it off
    e.aprs_auto_ack("N0CALL-8", "W9XYZ", "044");
    // Transmit off is the operator's own doing, and is not logged.
    e.set_tx_enabled(false);
    e.aprs_auto_ack("N0CALL-9", "W9XYZ", "045");
    assert!(e.poll_aprs_tx().is_none(), "nothing was queued");

    tempo_core::applog::flush();
    let log = std::fs::read_to_string(&path).expect("the log was written");
    let skipped: Vec<&str> = log
        .lines()
        .filter(|l| l.contains("APRS auto-ack") && l.contains("skipped"))
        .collect();
    assert_eq!(skipped.len(), 2, "two skips, each logged once: {log}");
    assert!(
        skipped[0].contains("APRS auto-ack to N0CALL-7 skipped: the radio has the mic"),
        "the line names the station and the reason: {}",
        skipped[0]
    );
    assert!(
        skipped[1].contains("APRS auto-ack to N0CALL-8 skipped: ")
            && skipped[1].contains("satellite pass"),
        "the line names the station and the reason: {}",
        skipped[1]
    );
}
