use super::*;
use crate::rig::remote_tests::level_peer;
use tempo_app::engine::remote_radio::RadioLevel;

#[test]
fn remote_levels_actual_owner_adopts_each_setting_and_never_replays_unconfirmed_work() {
    for level in [
        RadioLevel::Power,
        RadioLevel::MicGain,
        RadioLevel::NoiseReduction,
        RadioLevel::Compression,
        RadioLevel::NotchFrequency,
    ] {
        for confirmed in [false, true] {
            let before = if level == RadioLevel::NotchFrequency {
                600.0
            } else {
                0.5
            };
            let target = if level == RadioLevel::NotchFrequency {
                1500.0
            } else {
                0.35
            };
            let peer = level_peer(level, before, move |line, _, _| {
                (!confirmed && line.starts_with("L ")).then(|| "RPRT 0\n".into())
            });
            let mut station = Station::configured(&peer, |settings| {
                settings.operating_mode = tempo_app::settings::OperatingMode::Phone;
                settings.ensure_radio_profiles();
            });
            let read = station.state.remote_read(&station.engine).unwrap();
            let receipt = {
                let mut e = engine_lock(&station.engine);
                match level {
                    RadioLevel::Power => e.observe_rig_power(before),
                    RadioLevel::MicGain => e.observe_rig_mic_gain(before),
                    RadioLevel::NoiseReduction => e.observe_rig_nr_level(before),
                    RadioLevel::Compression => e.observe_rig_comp_level(before),
                    RadioLevel::NotchFrequency => e.observe_rig_notch_freq_hz(before),
                    RadioLevel::AfGain => e.observe_rig_af_gain(before),
                    RadioLevel::RfGain => e.observe_rig_rf_gain(before),
                    RadioLevel::Squelch => e.observe_rig_squelch(before),
                }
                e.remote_observe_mode(Some(&read), Some("LSB"));
                let connection = e
                    .remote_monitor_observation()
                    .radio
                    .readings
                    .cat
                    .unwrap()
                    .connection_generation;
                e.queue_remote_level(
                    "phone",
                    level,
                    before,
                    target,
                    connection,
                    station.authority.permit(unexpired_deadline()).unwrap(),
                )
                .unwrap()
            };
            station.step();
            assert_eq!(
                matches!(
                    receipt.outcome(),
                    Outcome::Applied {
                        evidence: Evidence::RadioReadback
                    }
                ),
                confirmed,
                "{level:?}"
            );
            if !confirmed {
                assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
            }
            for _ in 0..3 {
                station.step();
            }
            let commands = peer.lines.lock().unwrap();
            let changes: Vec<_> = commands.iter().filter(|s| s.starts_with("L ")).collect();
            assert_eq!(changes.len(), 1, "{level:?} {confirmed} {changes:?}");
            assert!(!engine_lock(&station.engine).tx_enabled());
        }
    }
}

/// The middle byte of compressor step `step` on Icom's `14 0E` (`0000=0 to 0255=10`, eleven equal
/// parts of the byte): what an IC-7300 answers with while its knob is on that step (#633).
fn icom_comp_byte(step: u16) -> u16 {
    let first = (256 * step).div_ceil(11);
    let last = (256 * (step + 1)).div_ceil(11) - 1;
    (first + last) / 2
}

/// An IC-7300's compressor level behind Hamlib's Icom backend (#633): the radio keeps a STEP, a
/// write lands on the step its byte falls in (`icom_set_level` sends `val.f * 255`, truncated),
/// and a read answers with the middle byte of the step over 255, printed `%f` as rigctld does.
fn icom_comp_peer(step: u16) -> crate::rig::remote_tests::Peer {
    level_peer(
        RadioLevel::Compression,
        f32::from(step),
        |line, _, stored| {
            if line == "l COMP" {
                let step = *stored.lock().unwrap() as u16;
                return Some(format!("{:.6}\n", f32::from(icom_comp_byte(step)) / 255.0));
            }
            let value: f32 = line.strip_prefix("L COMP ")?.parse().unwrap();
            let byte = (value * 255.0) as u16;
            *stored.lock().unwrap() = f32::from((byte * 11 / 256).min(10));
            Some("RPRT 0\n".into())
        },
    )
}

/// An IC-7300 (Hamlib model 3073) station, its CAT link opened the way every link is.
fn icom_station(peer: &crate::rig::remote_tests::Peer) -> Station {
    let mut station = Station::configured(peer, |settings| {
        settings.operating_mode = tempo_app::settings::OperatingMode::Phone;
        settings.rig_model = 3073;
        settings.ensure_radio_profiles();
    });
    assert_eq!(station.state.applied.rig_model, 3073);
    let applied = station.state.applied.clone();
    let _ = probe_cat(&mut station.rig, &applied);
    station.read_now();
    // The peer's radio is on LSB, as `level_peer` starts it.
    let read = station.state.remote_read(&station.engine).unwrap();
    engine_lock(&station.engine).remote_observe_mode(Some(&read), Some("LSB"));
    station
}

/// #633: a Remote compression change on an Icom is judged on the scale the operator sees. The
/// browser sends the step it shows as the prior state, the worker's own prior-state read must
/// agree with it, the write's read-back must confirm it, and what the station shows afterwards
/// is the step, never the byte over 255. Every step 0..10 is the starting point once and the
/// target once.
#[test]
fn a_remote_compression_change_on_an_icom_is_accepted_at_every_step() {
    for from in 0..=10u16 {
        let to = (from + 1) % 11;
        let (shown, wanted) = (f32::from(from) / 10.0, f32::from(to) / 10.0);
        let peer = icom_comp_peer(from);
        let mut station = icom_station(&peer);
        let receipt = {
            let mut e = engine_lock(&station.engine);
            // What the heavy poll shows for this radio on step `from`
            // (`comp_level::an_icom_compressor_level_reads_as_the_radios_own_step`).
            e.observe_rig_comp_level(shown);
            let connection = e
                .remote_monitor_observation()
                .radio
                .readings
                .cat
                .unwrap()
                .connection_generation;
            e.queue_remote_level(
                "phone",
                RadioLevel::Compression,
                shown,
                wanted,
                connection,
                station.authority.permit(unexpired_deadline()).unwrap(),
            )
            .unwrap()
        };
        station.step();
        assert!(
            matches!(
                receipt.outcome(),
                Outcome::Applied {
                    evidence: Evidence::RadioReadback
                }
            ),
            "step {from} -> {to}: {:?}",
            receipt.outcome()
        );
        let after = engine_lock(&station.engine).snapshot().radio.comp_level;
        assert_eq!(after, Some(wanted), "step {from} -> {to}: shown after");
    }
}

/// #633: a radio handoff reads the incoming Icom's compressor level through the same seam, so
/// what it hands the station to show is the step, not the byte over 255.
#[test]
fn a_handoff_reads_an_icoms_compressor_level_as_its_step() {
    use crate::rig::remote::{Handoff, Position, Retune};
    for step in [0u16, 2, 5, 10] {
        let wanted = f32::from(step) / 10.0;
        let peer = icom_comp_peer((step + 3) % 11);
        let mut rig = Rig::rigctld(&peer.address);
        let mut settings = test_settings();
        settings.rig_model = 3073;
        let _ = probe_cat(&mut rig, &Transport::from_settings(&settings));
        let (permission, _) = crate::rig::remote_tests::permission(
            &tempo_app::remote_control::Revocation::default(),
            &tempo_app::remote_control::Revocation::default(),
        );
        let handoff = Handoff::new(
            Retune::new(
                Position::new(14_074_000, "LSB").unwrap(),
                Position::new(14_200_000, "USB").unwrap(),
            ),
            vec![(RadioLevel::Compression, wanted)],
            None,
            None,
        )
        .unwrap();
        let read = rig.remote_handoff(handoff, &permission);
        let read = read.unwrap_or_else(|e| panic!("step {step}: {e:?}"));
        assert_eq!(
            read.levels(),
            [(RadioLevel::Compression, wanted)],
            "step {step}"
        );
    }
}
