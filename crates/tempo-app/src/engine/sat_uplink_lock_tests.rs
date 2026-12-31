//! ⛔ NO KEY ON A SATELLITE'S DOWNLINK, whatever took its uplink off the radio
//! (`engine/sat_uplink_lock.rs`). Each test makes a STATE and asks the gate at the key; how the
//! state came about is only the scene.

use super::*;
use crate::settings::SatVfoMap;
use tempo_core::doppler::Transponder;

/// 2 m up and 2 m down.
const ISS: Transponder = Transponder {
    uplink_centre_hz: 144_490_000,
    downlink_centre_hz: 145_800_000,
    invert: false,
    half_width_hz: 0,
};
/// 2 m up and 70 cm down: Doppler moves the downlink three times as far as the uplink.
const SO50: Transponder = Transponder {
    uplink_centre_hz: 145_850_000,
    downlink_centre_hz: 436_795_000,
    invert: false,
    half_width_hz: 0,
};
/// A station on Phone with a radio Nexus sets the uplink of.
fn station(model: u32) -> Engine {
    let mut e = Engine::new("W9XYZ", "EN37", 0);
    e.set_license_class("extra");
    e.settings.ensure_radio_profiles();
    e.settings.rig_model = model;
    e.settings.rig_conn = "serial".into();
    e.settings.sync_active_from_flat();
    e.set_operating_mode("phone", false);
    e.set_frequency(146.52, "2m", "FM");
    e.confirm_sat_uplink(None, Some(SatVfoMap::ADownBUp));
    e
}

fn pick(e: &mut Engine, label: &str, transponder: Transponder) {
    let pick = sat_pick::SatPick {
        label: format!("{label}|FM voice"),
        index: 0,
        transponder,
        alt_uplinks: Vec::new(),
        single_channel_fm: false,
        uplink_cw: false,
        uplink_sideband: None,
        receive_only: false,
        class: tempo_core::doppler::DownlinkClass::Fm,
        seen: None,
    };
    e.pick_sat(pick, 1_000).expect("held");
}

/// The radio takes the split asked for, as the radio loop reports it.
fn radio_takes(e: &mut Engine) -> Option<u64> {
    match e.take_split_request()? {
        Some(mhz) => {
            let hz = (mhz * 1e6).round() as u64;
            e.rig_split_applied(hz);
            Some(hz)
        }
        None => {
            e.rig_split_cleared();
            None
        }
    }
}

/// The pass being worked, on its uplink.
fn on_the_uplink(bird: Transponder) -> Engine {
    let mut e = station(1035);
    pick(&mut e, "BIRD", bird);
    e.set_sat_pass_engaged(true);
    assert_eq!(radio_takes(&mut e), Some(bird.uplink_centre_hz), "scene");
    assert!(e.tx_allowed(), "scene: on the uplink");
    e.sat_doppler_tick(3.0, 10_000, false).expect("a step");
    radio_takes(&mut e).expect("scene: corrected");
    assert!(e.tx_allowed(), "scene: corrected");
    e
}

#[track_caller]
fn shut_with_the_reason(e: &Engine, what: &str) {
    assert!(
        !e.tx_allowed(),
        "{what}: a key on {:?}",
        e.tx_freq_verdict()
    );
    assert_eq!(
        e.other_dial_lock_text().as_deref(),
        Some(SAT_UPLINK_LOCKED),
        "{what}"
    );
    assert!(e.snapshot().radio.tx_sat_uplink_missing, "{what}");
}

/// Every way the uplink is off the radio with the dial still on the bird.
#[test]
fn whatever_took_the_uplink_off_the_radio_the_key_is_shut() {
    type Act = fn(&mut Engine);
    let ways: [(&str, Act); 9] = [
        ("SPLIT off pressed", |e| {
            e.request_operator_split(None).unwrap();
        }),
        ("SPLIT off taken", |e| {
            e.request_operator_split(None).unwrap();
            assert_eq!(radio_takes(e), None);
        }),
        ("read as off at the radio", |e| {
            e.observe_rig_split(false, None)
        }),
        ("tuned to the downlink", |e| {
            e.set_frequency(436.795, "70cm", "FM");
            radio_takes(e);
        }),
        ("typed 5 kHz beside it", |e| {
            e.set_frequency(436.800, "70cm", "FM");
            radio_takes(e);
        }),
        ("the knob, 5 kHz", |e| {
            e.observe_rig_freq(436_800_000);
            radio_takes(e);
        }),
        ("the edge of the Doppler shift and an FM channel", |e| {
            e.set_frequency(436.826, "70cm", "FM");
            radio_takes(e);
        }),
        ("an ordinary split", |e| {
            e.request_split(Some(436.9));
            radio_takes(e);
        }),
        ("a split off the radio did not confirm", |e| {
            e.request_operator_split(None).unwrap();
            e.take_split_request();
            e.rig_split_unknown();
        }),
    ];
    let mut open = Vec::new();
    for (what, act) in ways {
        let mut e = on_the_uplink(SO50);
        act(&mut e);
        if e.tx_allowed() {
            open.push(what);
        } else {
            shut_with_the_reason(&e, what);
        }
    }
    assert!(open.is_empty(), "a key goes out: {open:?}");
}

/// ⭐ THE UPLINK IS ASKED FOR AGAIN BY THE NEXT DOPPLER STEP, also by one that moves the downlink
/// only: at 0.03 km/s it moves by 44 Hz and the uplink by 15, less than is worth a write.
#[test]
fn a_step_of_the_downlink_alone_asks_for_the_uplink_that_is_gone() {
    type Act = fn(&mut Engine);
    let ways: [(&str, Act); 4] = [
        ("tuned to the downlink", |e| {
            e.set_frequency(436.795, "70cm", "FM");
        }),
        ("the knob", |e| {
            e.observe_rig_freq(436_800_000);
        }),
        ("SPLIT off", |e| {
            e.request_operator_split(None).unwrap();
        }),
        ("read as off at the radio", |e| {
            e.observe_rig_split(false, None)
        }),
    ];
    let mut wrong = Vec::new();
    for (what, act) in ways {
        let mut e = on_the_uplink(SO50);
        act(&mut e);
        radio_takes(&mut e);
        e.sat_doppler_tick(3.03, 20_000, false);
        let shut = !e.tx_allowed();
        let taken = radio_takes(&mut e);
        if !shut || taken.is_none_or(|hz| hz.abs_diff(SO50.uplink_centre_hz) >= 4_000) {
            wrong.push((what, shut, taken));
        } else {
            assert!(e.tx_allowed(), "{what}: open once taken");
        }
    }
    assert!(wrong.is_empty(), "{wrong:?}");
}

/// …and no step asks twice while the first is on its way, nor hammers a radio that refuses it: that
/// one is asked again when Doppler has a step to write.
#[test]
fn an_uplink_on_its_way_or_refused_is_not_asked_every_second() {
    let mut e = on_the_uplink(SO50);
    e.request_operator_split(None).unwrap();
    radio_takes(&mut e);
    e.sat_doppler_tick(3.0, 20_000, false);
    let asked = e.take_split_request().flatten().expect("asked");
    e.sat_doppler_tick(3.0, 23_000, false);
    assert_eq!(e.take_split_request(), None, "on its way");
    e.split_rejected(asked);
    e.sat_doppler_tick(3.0, 26_000, false);
    assert_eq!(e.take_split_request(), None, "refused, nothing to write");
    assert!(!e.tx_allowed());
    assert_eq!(
        e.other_dial_lock_text().as_deref(),
        Some(SAT_UPLINK_REFUSED_LOCKED),
        "refused, so SPLIT on is no way out"
    );
    e.sat_doppler_tick(3.03, 29_000, false).expect("a step");
    assert!(e.take_split_request().flatten().is_some(), "with the step");
}

/// ⭐ SPLIT ON OPENS IT AT ONCE, on the uplink as it is now, whatever TX dial the press names: the
/// screen counts from the receive dial, there the downlink.
#[test]
fn split_on_with_the_bird_held_is_its_uplink() {
    let mut e = on_the_uplink(SO50);
    let stood = e.standing_split().expect("scene").0;
    e.request_operator_split(None).unwrap();
    radio_takes(&mut e);
    e.request_operator_split(Some(436.8)).unwrap();
    shut_with_the_reason(&e, "asked for, and not taken yet");
    let up = radio_takes(&mut e).expect("asked");
    assert!(up.abs_diff(stood) < 5, "{up} {stood}");
    assert!(e.tx_allowed());
    // Tuned well away, SPLIT is the operator's own again before the pass.
    e.set_sat_pass_engaged(false);
    e.set_frequency(14.2, "20m", "USB");
    radio_takes(&mut e);
    e.request_operator_split(Some(14.205)).unwrap();
    assert_eq!(radio_takes(&mut e), Some(14_205_000));
    assert!(e.tx_allowed());
}

/// The ways out: the bird let go, Doppler off, "downlink only", tuned away.
#[test]
fn every_way_out_opens_it() {
    type Act = fn(&mut Engine);
    let ways: [(&str, Act); 5] = [
        ("let go", |e| e.set_sat_transponder(None)),
        ("Doppler off", |e| {
            let mut s = e.settings().clone();
            s.sat_doppler_off = true;
            e.apply_settings(s);
        }),
        ("Doppler off in a backup", |e| {
            let mut s = e.settings().clone();
            s.sat_doppler_off = true;
            e.apply_restored_settings(s);
        }),
        ("downlink only", |e| {
            e.confirm_sat_uplink(None, Some(SatVfoMap::DownlinkOnly))
        }),
        ("tuned away", |e| e.set_frequency(146.52, "2m", "FM")),
    ];
    for (what, way) in ways {
        for in_doubt in [false, true] {
            let mut e = on_the_uplink(ISS);
            e.request_operator_split(None).unwrap();
            e.take_split_request();
            if in_doubt {
                e.rig_split_unknown();
            } else {
                e.rig_split_cleared();
            }
            shut_with_the_reason(&e, what);
            way(&mut e);
            radio_takes(&mut e);
            assert!(e.tx_allowed(), "{what}, in doubt {in_doubt}");
            assert!(!e.snapshot().radio.tx_sat_uplink_missing, "{what}");
        }
    }
}

/// Keys that are right stay open: the ISS's APRS channel is 25 kHz from its voice downlink; a bird of
/// one frequency, a beacon and "downlink only" leave the dial to the operator; and on a radio
/// Nexus does not control it sets no uplink.
#[test]
fn a_key_that_is_not_on_the_downlink_stays_open() {
    let mut e = on_the_uplink(ISS);
    e.set_frequency(145.825, "2m", "FM");
    radio_takes(&mut e);
    assert!(e.tx_allowed(), "the channel next to the downlink");
    // 12.5 kHz below the downlink an FM signal still reaches into it.
    e.set_frequency(145.7875, "2m", "FM");
    radio_takes(&mut e);
    shut_with_the_reason(&e, "the repeater output below the downlink");

    for (what, bird) in [
        (
            "one frequency",
            Transponder::channel(145_825_000, 145_825_000),
        ),
        ("a beacon", Transponder::channel(0, 145_825_000)),
    ] {
        let mut e = station(1035);
        pick(&mut e, "BIRD", bird);
        radio_takes(&mut e);
        assert!(e.tx_allowed(), "{what}");
    }

    let mut e = station(1035);
    e.confirm_sat_uplink(None, Some(SatVfoMap::DownlinkOnly));
    pick(&mut e, "BIRD", ISS);
    radio_takes(&mut e);
    assert!(e.tx_allowed(), "downlink only");

    let mut e = station(0);
    pick(&mut e, "BIRD", ISS);
    assert!(e.tx_allowed(), "no rig control");
}

/// ⛔ ON THE DIGITAL SCREEN TOO: FT8 sends nothing on the downlink. One gate serves every section, and
/// no test held this one to it.
#[test]
fn a_digital_section_is_shut_as_well() {
    for section in ["digital", "phone", "cw", "rtty"] {
        let mut e = on_the_uplink(SO50);
        e.set_operating_mode(section, false);
        radio_takes(&mut e);
        if !e.tx_allowed() {
            e.sat_doppler_tick(3.5, 60_000, false);
            radio_takes(&mut e);
        }
        e.set_tx_enabled(true);
        assert!(e.tx_allowed(), "{section}: scene");
        e.request_operator_split(None).unwrap();
        radio_takes(&mut e);
        shut_with_the_reason(&e, section);
        assert_eq!(e.refused_dial_words("licence"), REFUSED_SAT_UPLINK);
    }
}

/// ⛔ An over on a dial the operator tuned to stays there: Doppler takes the dial back to the bird when
/// the key is up, and not into the over.
#[test]
fn a_doppler_step_does_not_take_an_over_to_the_downlink() {
    let mut e = on_the_uplink(ISS);
    e.set_frequency(146.52, "2m", "FM");
    radio_takes(&mut e);
    e.hold_sat_picks(true, 20_000);
    assert_eq!(e.sat_doppler_tick(4.0, 21_000, false), None);
    assert_eq!(e.settings().dial_hz(), 146_520_000);
    assert!(e.tx_allowed(), "the over goes on");
    e.hold_sat_picks(false, 24_000);
    e.sat_doppler_tick(4.0, 25_000, false).expect("a step");
    assert!(radio_takes(&mut e).is_some());
    assert!(e.tx_allowed(), "on the uplink");
}

/// An uplink just above the 2 m CW segment: a General on Phone may use it as picked, not once Doppler
/// has moved it down.
const EDGE: Transponder = Transponder {
    uplink_centre_hz: 144_101_500,
    downlink_centre_hz: 145_800_000,
    invert: false,
    half_width_hz: 0,
};

/// THE OPERATOR'S DECISION (2026-11-18): an uplink the licence does not cover is not waited for. That is the
/// ONE case that opens on the downlink, and only while the licence is what stands in the way.
#[test]
fn only_an_uplink_outside_the_licence_leaves_transmit_open() {
    // The uplink stands, the next step of it is refused for the licence, and then SPLIT goes off.
    let mut e = station(1035);
    e.set_license_class("general");
    pick(&mut e, "BIRD", EDGE);
    e.set_sat_pass_engaged(true);
    assert_eq!(radio_takes(&mut e), Some(EDGE.uplink_centre_hz), "scene");
    let refused_step = |e: &mut Engine, at: u64| {
        e.sat_doppler_tick(-7.0, at, false).expect("a step");
        assert_eq!(e.take_split_request(), None, "refused for the licence");
    };
    refused_step(&mut e, 10_000);
    assert!(e.tx_allowed(), "the uplink on the radio stands");
    e.request_operator_split(None).unwrap();
    radio_takes(&mut e);
    shut_with_the_reason(&e, "SPLIT off, with an uplink that stood");
    // Asked for again, it is the licence that stands in the way.
    assert_eq!(
        e.request_operator_split(Some(145.805)),
        Err(SPLIT_REFUSED_PRIVILEGES.to_string())
    );
    assert!(e.tx_allowed(), "SPLIT on refused for the licence");
    // Back inside it: shut from the moment it is asked for until the radio has it.
    e.sat_doppler_tick(3.0, 40_000, false).expect("a step");
    shut_with_the_reason(&e, "asked for");
    assert!(radio_takes(&mut e).is_some());
    assert!(e.tx_allowed(), "on the uplink");
}

/// …so another class, or another section, that may use the uplink shuts it until the radio has it.
#[test]
fn a_licence_that_covers_the_uplink_after_all_shuts_until_it_is_set() {
    let below = Transponder {
        uplink_centre_hz: 144_050_000,
        ..EDGE
    };
    type Act = fn(&mut Engine);
    let changes: [(&str, Act, bool); 5] = [
        (
            "Extra",
            |e| {
                e.set_license_class("extra");
            },
            false,
        ),
        (
            "Advanced",
            |e| {
                e.set_license_class("advanced");
            },
            false,
        ),
        (
            "no licence set",
            |e| {
                e.set_license_class("open");
            },
            true,
        ),
        (
            "no licence set, in Settings",
            |e| {
                let mut s = e.settings().clone();
                s.license_class = crate::settings::LicenseClass::Open;
                e.apply_settings(s);
            },
            true,
        ),
        ("CW", |e| e.set_operating_mode("cw", false), true),
    ];
    for (what, act, covered) in changes {
        let mut e = station(1035);
        e.set_license_class("general");
        pick(&mut e, "BIRD", below);
        radio_takes(&mut e);
        assert!(e.tx_allowed(), "scene: outside the licence, open");
        act(&mut e);
        while e.take_split_request().is_some() {
            e.rig_split_cleared();
        }
        assert_eq!(e.tx_allowed(), !covered, "{what}");
        if covered {
            shut_with_the_reason(&e, what);
            e.request_operator_split(Some(145.805)).unwrap();
            assert_eq!(radio_takes(&mut e), Some(144_050_000), "{what}");
            assert!(e.tx_allowed(), "{what}: on the uplink");
        }
    }
}

/// ⛔ A PTT IN THE SAME INSTANT AS A PICK: the uplink of the bird before is still on the radio, and is no
/// transmit frequency any more from the pick on.
#[test]
fn from_the_pick_on_the_uplink_of_the_bird_before_is_not_keyed() {
    for engaged in [true, false] {
        let mut e = on_the_uplink(SO50);
        e.set_tx_enabled(true);
        e.set_sat_pass_engaged(engaged);
        pick(&mut e, "NEXT", ISS);
        e.set_ptt(true);
        assert!(
            !e.manual_ptt(),
            "engaged {engaged}: a key on SO-50's uplink"
        );
        shut_with_the_reason(&e, "picked");
        while !e.tx_allowed() {
            assert!(
                e.split_request_pending(),
                "engaged {engaged}: nothing is asked for"
            );
            radio_takes(&mut e);
        }
        assert_eq!(e.standing_split().expect("taken").0, ISS.uplink_centre_hz);
        e.set_ptt(true);
        assert!(e.manual_ptt(), "engaged {engaged}: control");
    }
}

/// The pass over with the bird still picked, and no uplink on the radio: shut as before the pass. The end
/// of the pass that Nexus makes at the horizon lets the bird go, and that opens it with no click.
#[test]
fn the_end_of_the_pass_opens_and_a_bird_still_picked_does_not() {
    let mut e = on_the_uplink(ISS);
    e.request_operator_split(None).unwrap();
    radio_takes(&mut e);
    e.set_sat_pass_engaged(false);
    shut_with_the_reason(&e, "below the horizon, still picked");
    e.end_sat_pass("BIRD");
    radio_takes(&mut e);
    assert!(e.tx_allowed(), "the end of the pass");
    assert!(!e.snapshot().radio.tx_sat_uplink_missing);
}

/// ⛔ SET BY HAND AT ONE RADIO IS NOT SET AT ANOTHER: its satellite mode opens transmit there alone, and
/// says nothing of the next radio, nor of the same one on the way back.
#[test]
fn satellite_mode_by_hand_counts_for_that_radio_alone() {
    let mut e = station(3081);
    let first = e.settings().active_radio;
    let other = e.add_radio();
    e.confirm_sat_uplink(Some(other), None);
    pick(&mut e, "BIRD", ISS);
    let _ = e.take_split_request();
    e.split_rejected(ISS.uplink_centre_hz as f64 / 1e6);
    e.observe_satellite_mode(true);
    assert!(e.tx_allowed(), "scene: by hand at the first");
    for to in [other, first] {
        e.set_active_radio(to);
        e.settings.rig_model = 3081;
        e.set_frequency(145.8, "2m", "FM");
        assert!(e.sat_doppler_legs().uplink, "scene");
        assert!(!e.tx_allowed(), "radio {to}");
        assert!(e.snapshot().radio.tx_sat_uplink_missing, "radio {to}");
    }
}

/// ⛔ A DEAD LINK IS NOT "NO RIG CONTROL": the radio is on the downlink, or on the last bird's uplink, and with
/// the link down nobody can put it right.
#[test]
fn a_link_that_is_down_locks_as_a_live_one_does() {
    for cat in [Some(false), None, Some(true)] {
        let mut e = station(1035);
        e.set_cat_status(cat, "no answer".into());
        pick(&mut e, "BIRD", ISS);
        shut_with_the_reason(&e, "picked");
        e.sat_doppler_tick(3.0, 10_000, false);
        shut_with_the_reason(&e, "a step later");
    }
}
