use super::*;
use crate::rig::remote_tests::filtering_peer;

#[test]
fn remote_filter_uses_the_actual_radio_owner_without_replaying_or_overriding_a_front_panel_mode() {
    let peer = filtering_peer(14_074_000, "LSB", 2400, |_, _, _| None);
    let mut s = Station::configured(&peer, |settings| {
        settings.operating_mode = tempo_app::settings::OperatingMode::Phone;
        settings.ensure_radio_profiles();
    });
    let canonical_mode = s.state.last_mode.clone();
    assert_ne!(
        canonical_mode, "LSB",
        "positive control for a native mode mismatch"
    );
    engine_lock(&s.engine).settings().save(&s.path).unwrap();
    s.read_now();
    let read = s.state.remote_read(&s.engine).unwrap();
    let receipt = {
        let mut e = engine_lock(&s.engine);
        e.observe_rig_passband(Some(2400));
        e.remote_observe_mode(Some(&read), Some("LSB"));
        let connection = e
            .remote_monitor_observation()
            .radio
            .readings
            .cat
            .unwrap()
            .connection_generation;
        e.queue_remote_filter_width(
            "phone",
            2400,
            2300,
            connection,
            s.authority.permit(unexpired_deadline()).unwrap(),
        )
        .unwrap()
    };
    let file = std::fs::read(&s.path).unwrap();
    s.step();
    assert!(matches!(
        receipt.outcome(),
        Outcome::Applied {
            evidence: Evidence::RadioReadback
        }
    ));
    assert_eq!(
        engine_lock(&s.engine).snapshot().radio.filter_width_hz,
        Some(2300)
    );
    assert_eq!(s.state.last_mode, canonical_mode);
    assert_eq!(writes(&peer), vec!["M LSB 2300"]);
    for _ in 0..3 {
        s.step();
    }
    assert_eq!(writes(&peer), vec!["M LSB 2300"]);
    assert_eq!(std::fs::read(&s.path).unwrap(), file);
    let mut e = engine_lock(&s.engine);
    assert_eq!(e.take_passband_request(), None);
    assert!(!e.tx_enabled());
}

/// A Remote width with the radio in DATA (pressed on the radio while Nexus is on Phone, or the
/// CW screen's soundcard keyer, which runs the radio in PKTUSB) is refused, and nothing reaches
/// the radio over the next cycles: that filter is the one FT8 decodes through, and the radio
/// loop's own width path refuses the same. The LSB test above is the control.
#[test]
fn a_remote_width_is_not_written_while_the_radio_is_in_a_data_mode() {
    for (section, soundcard) in [
        (tempo_app::settings::OperatingMode::Phone, false),
        (tempo_app::settings::OperatingMode::Cw, true),
    ] {
        let peer = filtering_peer(14_074_000, "PKTUSB", 2400, |_, _, _| None);
        let mut s = Station::configured(&peer, |settings| {
            settings.operating_mode = section;
            settings.ensure_radio_profiles();
        });
        if soundcard {
            engine_lock(&s.engine).set_cw_keyer("soundcard", 600.0);
        }
        engine_lock(&s.engine).settings().save(&s.path).unwrap();
        s.read_now();
        let read = s.state.remote_read(&s.engine).unwrap();
        let queued = {
            let mut e = engine_lock(&s.engine);
            e.observe_rig_passband(Some(2400));
            e.remote_observe_mode(Some(&read), Some("PKTUSB"));
            let connection = e
                .remote_monitor_observation()
                .radio
                .readings
                .cat
                .unwrap()
                .connection_generation;
            let section = if soundcard { "cw" } else { "phone" };
            e.queue_remote_filter_width(
                section,
                2400,
                500,
                connection,
                s.authority.permit(unexpired_deadline()).unwrap(),
            )
            .map(|_| ())
        };
        assert_eq!(queued, Err(Reason::UnsupportedAction), "{section:?}");
        for _ in 0..3 {
            s.step();
        }
        let widths: Vec<String> = writes(&peer)
            .into_iter()
            .filter(|w| w.starts_with("M ") && !w.ends_with(" -1"))
            .collect();
        assert!(widths.is_empty(), "{section:?}: {widths:?}");
    }
}
