//! Remote repeater tune: the desktop's one-step `repeater_tune` through the readback transaction,
//! with the repeater INPUT judged against the licence before anything is queued, and nothing
//! armed or keyed.
use super::*;
use crate::settings::LicenseClass;

fn link(s: &Station) -> u64 {
    s.engine
        .remote_monitor_observation()
        .radio
        .readings
        .cat
        .unwrap()
        .connection_generation
}

fn station(mode: OperatingMode, dial: f64, band: &str) -> Station {
    let mut s = Station::new(mode);
    s.engine.set_frequency(dial, band, "USB");
    s.engine.take_immediate_retune();
    s.engine.set_tx_enabled(false);
    let hz = s.engine.settings.dial_hz();
    let rig = s.engine.rig_mode_effective();
    s.sample(hz, &rig);
    s
}

fn queue(
    s: &mut Station,
    output: f64,
    shift: &str,
    offset: i64,
    tone: f32,
) -> Result<Completion, Reason> {
    let connection = link(s);
    s.engine.queue_remote_repeater(
        output,
        shift,
        offset,
        tone,
        connection,
        s.authority.permit(unexpired_deadline()).unwrap(),
    )
}

#[test]
fn repeater_commit_matches_native_repeater_tune_and_never_arms() {
    for (section, dial, band) in [
        (OperatingMode::Phone, 145.5, "2m"),
        (OperatingMode::Digital, 14.074, "20m"),
    ] {
        let mut s = station(section, dial, band);
        let mut native = station(section, dial, band);
        let before = serde_json::to_value(&s.engine.settings).unwrap();
        let receipt = queue(&mut s, 146.94, "minus", 600_000, 100.0).unwrap();
        // Admission changes nothing: no Settings, no hold, no file, no transmit state.
        assert_eq!(serde_json::to_value(&s.engine.settings).unwrap(), before);
        assert!(!s.engine.fm_channel);
        assert!(!s.path.exists());
        assert!(!s.engine.tx_enabled());
        let request = s.engine.take_remote_radio().unwrap();

        native
            .engine
            .repeater_tune(146.94, "minus", 600_000, 100.0)
            .unwrap();
        assert_eq!(
            request.target(),
            (
                native.engine.settings.dial_hz(),
                native.engine.rig_mode_effective().as_str()
            )
        );
        let config = native.engine.fm_repeater_config();
        assert_eq!(
            request.repeater(),
            Some((config.0.as_str(), config.1, config.2))
        );
        request.permission().begin_write(Instant::now()).unwrap();
        let power = request.power_limit();
        s.sample(146_940_000, "FM");
        assert!(request.commit_tuning_readback(
            &mut s.engine,
            power,
            Some(("minus", 600_000, 100.0))
        ));
        assert!(matches!(
            receipt.outcome(),
            Outcome::Applied {
                evidence: Evidence::RadioReadback
            }
        ));
        assert!(!s.engine.tx_enabled(), "a repeater tune never arms");
        assert!(s.engine.tx_owner().is_none());
        assert!(
            !s.engine.take_immediate_retune(),
            "readback consumes the sole CAT QSY"
        );
        assert_eq!(
            s.engine.tx_gate_gen, native.engine.tx_gate_gen,
            "the QSY invalidates planned overs exactly as the desktop tune does"
        );
        assert_eq!(s.engine.fm_channel, native.engine.fm_channel);
        assert_eq!(s.engine.settings.operating_mode, section);
        for field in [
            "phoneMode",
            "rptrShift",
            "rptrOffsetOverrideHz",
            "rptrMemoryMhz",
            "ctcssToneHz",
            "dialMhz",
            "band",
        ] {
            assert_eq!(
                serde_json::to_value(&s.engine.settings).unwrap()[field],
                serde_json::to_value(&native.engine.settings).unwrap()[field],
                "{field}"
            );
        }
        assert!(
            s.path.exists(),
            "the confirmed tune persists like the desktop's"
        );
    }
}

#[test]
fn repeater_readback_must_confirm_the_requested_machine() {
    for actual in [
        None,
        Some(("plus", 600_000, 100.0)),
        Some(("minus", 600_000, 88.5)),
        Some(("minus", 5_000_000, 100.0)),
    ] {
        let mut s = station(OperatingMode::Phone, 145.5, "2m");
        let receipt = queue(&mut s, 146.94, "minus", 600_000, 100.0).unwrap();
        let request = s.engine.take_remote_radio().unwrap();
        request.permission().begin_write(Instant::now()).unwrap();
        s.sample(146_940_000, "FM");
        let power = request.power_limit();
        assert!(!request.commit_tuning_readback(&mut s.engine, power, actual));
        assert!(!matches!(receipt.outcome(), Outcome::Applied { .. }));
        assert!(!s.engine.fm_channel);
        assert_eq!(s.engine.settings.dial_hz(), 145_500_000);
        assert!(!s.path.exists());
        assert!(!s.engine.tx_enabled());
    }
}

#[test]
fn the_repeater_input_is_judged_against_the_licence_before_queueing() {
    // Technician on 6 m: phone is legal from 50.1 MHz, so a machine whose INPUT lands in the
    // CW-only 50.0-50.1 slice is refused though its output is legal.
    for (output, shift, offset, allowed) in [
        (51.2, "minus", 1_000_000, true),
        (51.0, "minus", 1_000_000, false),
        // 0 = the band convention (1 MHz on 6 m), judged exactly as the rig would key it.
        (51.05, "minus", 0, false),
        (51.05, "simplex", 0, true),
        (147.3, "plus", 600_000, true),
    ] {
        let mut s = station(OperatingMode::Phone, 145.5, "2m");
        s.engine.settings.license_class = LicenseClass::Technician;
        let result = queue(&mut s, output, shift, offset, 0.0);
        if allowed {
            assert!(
                result.is_ok(),
                "{output} {shift} {offset}: {:?}",
                result.err()
            );
            assert!(s.engine.take_remote_radio().is_some());
        } else {
            assert!(
                matches!(result, Err(Reason::OutsidePrivileges)),
                "{output} {shift} {offset}"
            );
            assert!(s.engine.take_remote_radio().is_none());
        }
        assert!(!s.engine.tx_enabled());
    }
}

#[test]
fn invalid_busy_and_routed_repeater_tunes_are_refused_without_mutation() {
    let mut s = station(OperatingMode::Phone, 145.5, "2m");
    for (output, shift, offset, tone) in [
        (146.94, "up", 600_000, 0.0),
        (146.94, "minus", -1, 0.0),
        (146.94, "minus", 20_000_001, 0.0),
        (146.94, "minus", 600_000, 59.9),
        (146.94, "minus", 600_000, f32::NAN),
        (f64::NAN, "minus", 600_000, 0.0),
        // Off every band. (60.0 stood here until the band table took ADIF's 5 m, 54-69.9 MHz.)
        (47.0, "minus", 600_000, 0.0),
    ] {
        assert!(
            matches!(
                queue(&mut s, output, shift, offset, tone),
                Err(Reason::InvalidAction)
            ),
            "{output} {shift} {offset} {tone}"
        );
    }
    s.engine.set_tx_enabled(true);
    assert!(matches!(
        queue(&mut s, 146.94, "minus", 600_000, 0.0),
        Err(Reason::StationBusy)
    ));
    assert!(s.engine.take_remote_radio().is_none());
    s.engine.set_tx_enabled(false);
    s.engine.take_immediate_retune();
    let hz = s.engine.settings.dial_hz();
    let rig = s.engine.rig_mode_effective();
    s.sample(hz, &rig);
    // Positive control: the same request with the latch down is admitted.
    assert!(queue(&mut s, 146.94, "minus", 600_000, 0.0).is_ok());
    s.engine.take_remote_radio().unwrap();

    // A radio that provably cannot receive the machine is refused before any write.
    let mut hf = station(OperatingMode::Phone, 145.5, "2m");
    hf.engine.rig_rx_ranges = Some(vec![(1_800_000, 54_000_000)]);
    assert!(matches!(
        queue(&mut hf, 146.94, "minus", 600_000, 0.0),
        Err(Reason::HardwareUnavailable)
    ));
    assert!(queue(&mut hf, 51.2, "minus", 1_000_000, 0.0).is_ok());
    hf.engine.take_remote_radio().unwrap();

    let mut routed = station(OperatingMode::Phone, 145.5, "2m");
    let other = routed.engine.add_radio();
    routed.engine.set_radio_bands(other, vec!["70cm".into()]);
    assert!(matches!(
        queue(&mut routed, 442.1, "plus", 5_000_000, 0.0),
        Err(Reason::UnsupportedAction)
    ));
    assert!(routed.engine.take_remote_radio().is_none());
    assert_eq!(routed.engine.settings.dial_hz(), 145_500_000);
}

#[test]
fn a_hold_the_browser_set_does_not_strand_it_but_a_local_hold_still_refuses() {
    let mut s = station(OperatingMode::Phone, 145.5, "2m");
    queue(&mut s, 146.94, "minus", 600_000, 100.0).unwrap();
    let request = s.engine.take_remote_radio().unwrap();
    request.permission().begin_write(Instant::now()).unwrap();
    s.sample(146_940_000, "FM");
    let power = request.power_limit();
    assert!(request.commit_tuning_readback(&mut s.engine, power, Some(("minus", 600_000, 100.0))));
    assert!(s.engine.fm_channel);
    s.sample(146_940_000, "FM");
    let connection = link(&s);
    // A retune past the channel this browser set is admitted: the desktop's own QSY ends it.
    s.engine
        .queue_remote_frequency(
            146.52,
            "2m",
            "FM",
            connection,
            s.authority.permit(unexpired_deadline()).unwrap(),
        )
        .unwrap();
    s.engine.take_remote_radio().unwrap();
    // Tier selection is not a retune this rule admits.
    s.engine.settings.operating_mode = OperatingMode::Digital;
    assert!(matches!(
        s.engine.queue_remote_tier(
            crate::dto::Tier::Ft4,
            connection,
            s.authority.permit(unexpired_deadline()).unwrap()
        ),
        Err(Reason::StationBusy)
    ));
    s.engine.settings.operating_mode = OperatingMode::Phone;

    // Positive control: a hold set at the station (a different machine) still refuses.
    let mut local = station(OperatingMode::Phone, 145.5, "2m");
    local
        .engine
        .repeater_tune(147.3, "plus", 600_000, 0.0)
        .unwrap();
    local.engine.take_immediate_retune();
    local.sample(147_300_000, "FM");
    let connection = link(&local);
    assert!(matches!(
        local.engine.queue_remote_frequency(
            146.52,
            "2m",
            "FM",
            connection,
            local.authority.permit(unexpired_deadline()).unwrap()
        ),
        Err(Reason::StationBusy)
    ));
    assert!(local.engine.take_remote_radio().is_none());
}

#[test]
fn a_local_tune_to_the_same_channel_takes_the_hold_back_from_the_browser() {
    // The browser's mark matches on dial and FM configuration, so a desktop tune that lands on
    // the IDENTICAL channel would still match it unless the local verb retires the mark.
    // "channel" is the ISS auto-arm's park of the same downlink (`tune_channel`).
    for local_verb in ["repeater", "sstv", "channel"] {
        let mut s = station(OperatingMode::Phone, 145.5, "2m");
        let (output, hz, shift, offset, tone) = if local_verb == "repeater" {
            (146.94, 146_940_000, "minus", 600_000, 100.0)
        } else {
            (145.8, 145_800_000, "simplex", 0, 0.0)
        };
        queue(&mut s, output, shift, offset, tone).unwrap();
        let request = s.engine.take_remote_radio().unwrap();
        request.permission().begin_write(Instant::now()).unwrap();
        s.sample(hz, "FM");
        let power = request.power_limit();
        // The worker reports back the configuration the transaction wrote.
        let written = request
            .repeater()
            .map(|(shift, offset, tone)| (shift.to_owned(), offset, tone))
            .unwrap();
        assert!(request.commit_tuning_readback(
            &mut s.engine,
            power,
            Some((written.0.as_str(), written.1, written.2))
        ));
        let connection = link(&s);
        // Positive control: the browser's own hold admits its retune.
        s.engine
            .queue_remote_frequency(
                146.52,
                "2m",
                "FM",
                connection,
                s.authority.permit(unexpired_deadline()).unwrap(),
            )
            .unwrap();
        s.engine.take_remote_radio().unwrap();

        match local_verb {
            "repeater" => s.engine.repeater_tune(output, shift, offset, tone).unwrap(),
            "sstv" => s.engine.sstv_tune(output, "2m", "FM"),
            _ => s.engine.tune_channel(output, "2m", "FM"),
        }
        // The desktop's own Phone entry arms the latch (local manual-mode arming). Lower it here so
        // the hold is the ONLY thing left that could refuse the browser: an armed latch refuses
        // every remote retune on its own and would make this assertion pass for the wrong reason.
        s.engine.set_tx_enabled(false);
        s.engine.take_immediate_retune();
        s.sample(hz, "FM");
        let connection = link(&s);
        assert!(
            matches!(
                s.engine.queue_remote_frequency(
                    146.52,
                    "2m",
                    "FM",
                    connection,
                    s.authority.permit(unexpired_deadline()).unwrap()
                ),
                Err(Reason::StationBusy)
            ),
            "a {local_verb} tune at the station owns the hold again"
        );
        assert!(s.engine.take_remote_radio().is_none());
    }
}

/// A band change made by a computer driving the station expects back what the station would send: no
/// shift and no tone once the band is not the repeater's, the repeater's own while it is.
#[test]
fn a_band_change_from_afar_expects_no_shift_on_another_band() {
    let mut s = station(OperatingMode::Phone, 145.5, "2m");
    s.engine
        .repeater_tune(146.94, "minus", 600_000, 100.0)
        .unwrap();
    assert_eq!(
        s.engine.remote_target_repeater(145_310_000, "FM"),
        Some(("minus".into(), 600_000, 100.0))
    );
    assert_eq!(
        s.engine.remote_target_repeater(446_000_000, "FM"),
        Some(("simplex".into(), 5_000_000, 0.0))
    );
}

/// A shift held back on the radio in use is not expected on the next band, but on the memory's own
/// frequency; also where a rule sends the dial back to the radio it was held back from.
#[test]
fn a_dial_from_afar_does_not_expect_a_shift_held_back() {
    for routed in [false, true] {
        for (dial, want) in [
            (146.52, ("simplex", 600_000, 0.0)),
            (146.94, ("minus", 600_000, 100.0)),
        ] {
            let mut s = station(OperatingMode::Phone, 145.5, "2m");
            let a = s.engine.settings.active_radio;
            let b = s.engine.add_radio();
            s.engine.settings.radio_pegged = true;
            s.engine.set_active_radio(b);
            s.engine.set_frequency(446.0, "70cm", "FM");
            s.engine.set_active_radio(a);
            s.engine.settings.phone_mode = "fm".into();
            s.engine.settings.rptr_shift = "minus".into();
            s.engine.settings.ctcss_tone_hz = 100.0;
            s.engine.settings.rptr_memory_mhz = 146.94;
            s.engine.set_frequency(146.94, "2m", "FM");
            s.engine.set_active_radio(b);
            s.engine.split_dirty = false; // sent by the loop
            if routed {
                s.engine.settings.radio_pegged = false;
                s.engine.set_radio_bands(a, vec!["2m".into()]);
                s.engine.set_radio_bands(b, vec!["70cm".into()]);
                s.engine.configure_remote_selection_host(true);
            }
            s.engine.take_immediate_retune();
            s.connection = s.engine.remote_open_radio().unwrap();
            s.sample(446_000_000, "FM");
            let connection = link(&s);
            let permit = s.authority.permit(unexpired_deadline()).unwrap();
            s.engine
                .queue_remote_frequency(dial, "2m", "FM", connection, permit)
                .unwrap();
            let told = if routed {
                let request = s.engine.take_remote_radio_selection().unwrap();
                assert_eq!(request.settings().active_radio, a, "scene");
                request.settings().fm_repeater()
            } else {
                let request = s.engine.take_remote_radio().unwrap();
                let (shift, offset, tone) = request.repeater().unwrap();
                (shift.to_string(), offset, tone)
            };
            assert_eq!((told.0.as_str(), told.1, told.2), want, "{routed}, {dial}");
            s.engine.set_frequency(dial, "2m", "FM");
            assert_eq!(told, s.engine.fm_repeater_config(), "{routed}, {dial}");
        }
    }
}
