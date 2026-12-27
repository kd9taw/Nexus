//! SPLIT on with a satellite held is the uplink, decided here and not from the number the screen
//! sends; and with SPLIT off during a pass nothing transmits on the downlink. The same on the real
//! radio loop: `service/tests/vfo_b_satellites/split_on.rs` in tempo-audio.
use super::tx_gate_table::{loop_applies_sat_split, sat_pass, RS44};
use super::*;
use crate::settings::SatVfoMap;
use tempo_core::doppler::{tuning, DopplerState, Transponder};

/// A satellite whose downlink is the dial `e` is on and whose uplink is 6 kHz above it, up now, with
/// its uplink on the radio.
pub(super) fn pass_on_this_dial(e: &mut Engine) {
    let dial = e.settings.dial_hz();
    let bird = Transponder {
        uplink_centre_hz: dial + 6_000,
        downlink_centre_hz: dial,
        invert: false,
        half_width_hz: 0,
    };
    e.settings.ensure_radio_profiles();
    e.confirm_sat_uplink(None, Some(SatVfoMap::ADownBUp));
    e.set_sat_transponder(Some(("TEST|channel".into(), 0, bird)));
    e.set_sat_pass_engaged(true);
    e.request_operator_split(Some(e.settings.dial_mhz + 0.005))
        .unwrap();
    assert_eq!(
        e.take_split_request(),
        Some(Some((dial + 6_000) as f64 / 1e6)),
        "SPLIT on is the uplink"
    );
    e.rig_split_applied(dial + 6_000);
}

/// [`pass_on_this_dial`], then SPLIT off, which the radio took.
pub(super) fn on_a_downlink(e: &mut Engine) {
    pass_on_this_dial(e);
    off(e);
}

/// PTT and Tune, which answer from the snapshot, and an FT8 over at its slot: none goes out, and each
/// does again once the uplink is back.
#[test]
fn ptt_tune_and_ft8_do_not_key_the_downlink() {
    for (section, dial) in [("phone", 14.250), ("digital", 14.074), ("cw", 14.040)] {
        let mut e = Engine::new("W9XYZ", "EN52", 0);
        e.set_license_class("general");
        e.set_operating_mode(section, false);
        e.set_frequency(dial, "20m", "USB");
        let _ = e.take_split_request();
        on_a_downlink(&mut e);
        e.set_tx_enabled(true);
        for open in [false, true] {
            if open {
                e.request_operator_split(Some(dial + 0.005)).unwrap();
                let _ = e.take_split_request();
                e.rig_split_applied(e.settings.dial_hz() + 6_000);
            }
            assert_eq!(locked(&e), !open, "{section}");
            if section == "digital" {
                e.broadcast("CQ TEST W9XYZ EN52");
                assert_eq!(!e.poll_tx(0).is_empty(), open, "FT8");
            }
            e.set_ptt(true);
            assert!(open || !e.manual_ptt(), "{section}");
            assert!(e.manual_ptt() || !open || section != "phone", "control");
            e.set_ptt(false);
            if section != "digital" {
                e.set_tune(true);
                assert_eq!(e.tuning(), open, "{section}");
                e.set_tune(false);
            }
        }
    }
}

/// RS-44 worked at 5 km/s, its uplink on the radio, then SPLIT off, which the radio took.
fn split_off_in_a_pass(section: &str) -> Engine {
    let mut e = sat_pass(3081, "general", section, RS44);
    e.set_tx_enabled(true);
    e.set_sat_pass_engaged(true);
    e.sat_doppler_tick(5.0, 2_000_000, false);
    loop_applies_sat_split(&mut e, SatCatBackend::NativeCiv);
    let _ = e.take_split_request();
    assert!(e.tx_allowed(), "scene: on the uplink");
    off(&mut e);
    e
}

fn off(e: &mut Engine) {
    e.request_operator_split(None).unwrap();
    assert_eq!(e.take_split_request(), Some(None));
    e.rig_split_cleared();
}

fn uplink(offset_hz: i64, rate: f64) -> f64 {
    tuning(&RS44, DopplerState { offset_hz }, rate).uplink_hz as f64 / 1e6
}

/// Locked by the downlink and by nothing else.
fn locked(e: &Engine) -> bool {
    let radio = e.snapshot().radio;
    assert_eq!(radio.tx_allowed, !radio.tx_on_downlink);
    radio.tx_on_downlink
}

/// A screen just opened holds the usual +5, which on this satellite asked for 435.652.
#[test]
fn split_on_is_the_uplink_whatever_the_screen_asks_for() {
    for khz in [5.0, -90.0, 0.0] {
        let mut e = split_off_in_a_pass("phone");
        let asked = e.settings.dial_mhz + khz / 1000.0;
        assert_eq!(e.request_operator_split(Some(asked)), Ok(()));
        let up = uplink(0, 5.0);
        assert_eq!(e.take_split_request(), Some(Some(up)), "{khz}");
        let hz = (up * 1e6).round() as u64;
        assert_eq!(e.sat_split_tx_vfo(hz, SatCatBackend::NativeCiv), Ok("Sub"));
        assert_eq!(e.sat_tx_mode_for_split(hz).as_deref(), Some("LSB"));
        assert!(e.snapshot().radio.split_uplink_steered);
    }
}

/// Tuned 3 kHz up meanwhile, in Nexus or at the radio: the satellite inverts, so its uplink is 3 kHz
/// down, and the next correction leaves both where they are.
#[test]
fn split_on_follows_the_dial_tuned_by_hand() {
    for at_the_radio in [false, true] {
        let mut e = split_off_in_a_pass("phone");
        let dial = e.settings.dial_hz() + 3_000;
        if at_the_radio {
            e.observe_rig_freq(dial);
        } else {
            e.set_frequency(dial as f64 / 1e6, "70cm", "USB");
            let _ = e.take_split_request();
        }
        let _ = e.request_operator_split(Some(435.652));
        let asked = e.take_split_request().flatten().expect("a split");
        assert!(
            (asked - uplink(3_000, 5.0)).abs() < 3e-6,
            "{at_the_radio}: {asked}, not {}",
            uplink(3_000, 5.0)
        );
        e.sat_doppler_tick(5.0, 2_100_000, false);
        assert_eq!(e.settings.dial_hz(), dial, "{at_the_radio}: the dial stays");
        assert!(!e.split_dirty, "{at_the_radio}: and so does the uplink");
    }
}

/// The Doppler shift of now, not of the last correction, and not of the last satellite.
#[test]
fn split_on_uses_the_shift_of_this_moment() {
    let mut e = split_off_in_a_pass("phone");
    // Too small a change for a correction of either leg: SPLIT off is not undone by it.
    assert!(e.sat_doppler_tick(5.005, 2_100_000, false).is_none());
    e.request_operator_split(Some(435.652)).unwrap();
    assert_eq!(e.take_split_request(), Some(Some(uplink(0, 5.005))));
    // Picked, not up yet: the nominal uplink, whatever the rate of a pass before.
    e.set_sat_pass_engaged(false);
    e.sat_tune_nominal_unjudged(tempo_core::doppler::DownlinkClass::Usb, 3_000_000);
    let _ = e.take_split_request();
    off(&mut e);
    e.sat_last_rate = Some(5.0);
    assert!(!locked(&e), "no pass, no lock");
    e.request_operator_split(Some(435.652)).unwrap();
    assert_eq!(e.take_split_request(), Some(Some(uplink(0, 0.0))));
}

/// No uplink of the satellite is known: refused with the reason, not sent onto the downlink.
#[test]
fn split_on_without_an_uplink_is_refused() {
    let beacon = Transponder {
        uplink_centre_hz: 0,
        ..RS44
    };
    for up in [false, true] {
        let mut e = sat_pass(3081, "general", "phone", beacon);
        e.set_sat_pass_engaged(up);
        let _ = e.take_split_request();
        assert_eq!(
            e.request_operator_split(Some(435.652)),
            Err(SPLIT_NO_UPLINK.to_string())
        );
        assert_eq!(e.take_split_request(), None);
        // On another band the split is the operator's own.
        e.set_frequency(14.250, "20m", "USB");
        let _ = e.take_split_request();
        assert_eq!(e.request_operator_split(Some(14.255)), Ok(()));
    }
}

/// An uplink the licence refuses is refused, nothing is sent, and transmit stays locked.
#[test]
fn split_on_an_uplink_outside_the_licence_is_refused() {
    let mut e = split_off_in_a_pass("phone");
    e.set_license_class("novice");
    // The Doppler shift has moved on since: the refused uplink is another one than the last sent.
    e.sat_last_rate = Some(4.0);
    let sent = e.sat_tune.as_ref().unwrap().sent;
    assert_eq!(
        e.request_operator_split(Some(435.652)),
        Err(SPLIT_REFUSED_PRIVILEGES.to_string())
    );
    assert_eq!(e.take_split_request(), None);
    assert_eq!(e.sat_tune.as_ref().unwrap().sent, sent);
    assert!(!e.tx_allowed());
}

/// Only SPLIT itself turns the split on: − and + from a screen that has not seen it go off say why,
/// and a digit's late step does nothing.
#[test]
fn no_step_turns_the_split_on_in_a_pass() {
    let mut e = split_off_in_a_pass("phone");
    for (by, why) in [
        (SplitBy::Button, SPLIT_STEERED),
        (SplitBy::Digit, SPLIT_STEP_DROPPED),
    ] {
        assert_eq!(
            e.request_operator_split_by(Some(145.966), by),
            Err(why.to_string())
        );
        assert_eq!((e.take_split_request(), e.split_tx_mhz()), (None, None));
    }
}

/// ⛔ Locked from the press of SPLIT off, and open again by every way out. Nothing about it is kept.
#[test]
fn the_lock_begins_with_the_press_and_every_way_out_opens_it() {
    type Way = (&'static str, fn(&mut Engine));
    let ways: [Way; 6] = [
        ("the satellite let go", |e| e.set_sat_transponder(None)),
        ("the end of the pass", |e| e.set_sat_pass_engaged(false)),
        ("Doppler off", |e| e.settings.sat_doppler_off = true),
        ("another band", |e| e.set_frequency(14.25, "20m", "USB")),
        ("SPLIT on", |e| {
            e.request_operator_split(Some(435.652)).unwrap();
            assert!(locked(e), "until the radio has it");
            loop_applies_sat_split(e, SatCatBackend::NativeCiv);
        }),
        ("the next correction", |e| {
            e.sat_doppler_tick(4.0, 2_100_000, false);
            assert!(locked(e), "until the radio has it");
            loop_applies_sat_split(e, SatCatBackend::NativeCiv);
        }),
    ];
    for (what, way) in ways {
        let mut e = split_off_in_a_pass("phone");
        assert!(locked(&e), "{what}");
        way(&mut e);
        assert!(!locked(&e) && e.tx_allowed(), "{what}");
    }
    // From the press on, also where the radio's own word was that it is split.
    let mut e = split_off_in_a_pass("phone");
    e.settings.split_detect_enabled = true;
    e.request_operator_split(Some(435.652)).unwrap();
    loop_applies_sat_split(&mut e, SatCatBackend::NativeCiv);
    let _ = e.take_split_request();
    e.observe_rig_split(true, Some(145_965_000));
    assert!(!locked(&e));
    e.request_operator_split(None).unwrap();
    assert!(locked(&e));
    // Picked again while locked: still locked, until the uplink is on the radio.
    let mut e = split_off_in_a_pass("phone");
    e.set_sat_transponder(Some(("TEST|linear".into(), 0, RS44)));
    assert!(locked(&e));
}

/// ⛔ A new satellite whose uplink the radio never took is locked as one whose uplink is off again: not
/// sent yet, refused, or lost with a change of radio. Not where Nexus cannot set it: the operator
/// works the pass in the radio's own satellite mode, by hand; a correction asked for since, and SPLIT
/// off, change nothing there, and the next pick asks anew.
#[test]
fn an_uplink_the_radio_never_took_locks_unless_it_is_set_by_hand() {
    for by_hand in [false, true] {
        let mut e = sat_pass(3081, "general", "phone", RS44);
        e.set_tx_enabled(true);
        e.set_sat_pass_engaged(true);
        assert!(locked(&e), "picked, not sent yet");
        let up = e.split_tx_mhz().unwrap();
        let _ = e.take_split_request();
        if by_hand {
            e.sat_uplink_is_by_hand(up + 0.005);
            assert!(locked(&e), "of another split than the uplink");
            e.sat_uplink_is_by_hand(up);
        }
        e.split_rejected(up);
        assert_eq!(locked(&e), !by_hand, "refused");
        e.sat_doppler_tick(5.0, 2_000_000, false);
        assert_eq!(locked(&e), !by_hand, "the next correction on its way");
        off(&mut e);
        assert_eq!(locked(&e), !by_hand, "SPLIT off");
        // Nexus can set it after all, with another mapping chosen: from the first one the radio takes on.
        e.request_operator_split(Some(435.652)).unwrap();
        loop_applies_sat_split(&mut e, SatCatBackend::NativeCiv);
        assert!(!locked(&e), "on the uplink");
        off(&mut e);
        assert!(locked(&e), "SPLIT off once the radio took it");
        e.set_sat_transponder(Some(("RS-44|again".into(), 1, RS44)));
        assert!(locked(&e), "picked again");
    }
}

/// The radio changed between the pick and the uplink: it went to neither, and the one come back to is
/// on the downlink. SPLIT on is the way out.
#[test]
fn a_change_of_radio_ahead_of_the_uplink_locks() {
    let mut e = sat_pass(3081, "general", "phone", RS44);
    e.set_tx_enabled(true);
    e.set_sat_pass_engaged(true);
    let first = e.settings.active_radio;
    let other = e.add_radio();
    e.set_active_radio(other);
    e.set_active_radio(first);
    while e.take_split_request().is_some() {}
    e.rig_split_cleared();
    assert!(e.dial_on_sat_downlink(), "scene");
    assert!(locked(&e));
    e.request_operator_split(Some(435.652)).unwrap();
    loop_applies_sat_split(&mut e, SatCatBackend::NativeCiv);
    assert!(!locked(&e));
}

/// Without a satellite: a digit's step after SPLIT off, or into a keyed radio, is dropped; − and +
/// and SPLIT are what they were.
#[test]
fn a_late_digit_is_dropped_and_the_buttons_are_as_they_were() {
    let mut e = Engine::new("W9XYZ", "EN52", 0);
    e.set_license_class("general");
    e.set_operating_mode("phone", false);
    e.set_frequency(14.25, "20m", "USB");
    let step = |e: &mut Engine, tx| e.request_operator_split_by(Some(tx), SplitBy::Digit);
    e.request_operator_split(Some(14.255)).unwrap();
    let _ = e.take_split_request();
    e.rig_split_applied(14_255_000);
    assert_eq!(step(&mut e, 14.256), Ok(()));
    let _ = e.take_split_request();
    e.rig_split_applied(14_256_000);
    // The radio's own mic.
    e.observe_rig_ptt(true);
    assert_eq!(step(&mut e, 14.257), Err(SPLIT_STEP_DROPPED.to_string()));
    assert_eq!(e.take_split_request(), None);
    assert_eq!(e.split_tx_mhz(), Some(14.256));
    e.observe_rig_ptt(false);
    assert_eq!(step(&mut e, 14.257), Ok(()));
    off(&mut e);
    assert_eq!(step(&mut e, 14.258), Err(SPLIT_STEP_DROPPED.to_string()));
    assert_eq!((e.take_split_request(), e.split_tx_mhz()), (None, None));
    assert_eq!(
        e.request_operator_split_by(Some(14.258), SplitBy::Button),
        Ok(())
    );
    assert_eq!(e.take_split_request(), Some(Some(14.258)));
}

/// An over on VFO B, off the satellite, with a correction in it: the dial shown is the downlink, and the
/// radio stays on B until the key is up. That over alone goes on: not the next key, not with SPLIT off
/// asked for, not one on VFO A.
#[test]
fn only_the_over_on_b_goes_on_through_a_correction() {
    for (what, on_b, key_down, waiting, locks) in [
        ("the over on B", true, true, Some(14.256), false),
        ("the next key", true, false, Some(14.256), true),
        ("SPLIT off asked for", true, true, None, true),
        ("an over on A", false, true, Some(14.256), true),
    ] {
        let mut e = Engine::new("W9XYZ", "EN52", 0);
        e.set_license_class("general");
        e.set_operating_mode("phone", false);
        e.set_frequency(14.25, "20m", "USB");
        let _ = e.take_split_request();
        on_a_downlink(&mut e);
        if on_b {
            e.vfo_select_written(true, VfoSelect::Taken);
        }
        assert!(e.downlink_locks_tx(), "{what}: scene");
        e.hold_split_changes(true);
        e.hold_observed_split_age(key_down);
        e.queue_split(waiting);
        assert_eq!(e.downlink_locks_tx(), locks, "{what}");
        assert!(!locks || !e.tx_allowed(), "{what}");
    }
}
