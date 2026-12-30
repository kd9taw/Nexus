//! A satellite that only sends (a weather satellite's pictures on 137 MHz): picking it moves the
//! receiver, asks for nothing of a transmission, and leaves nothing behind.

use super::*;
use crate::settings::SatVfoMap;
use tempo_core::doppler::Transponder;

/// Meteor-M2 4's picture downlink. No uplink.
const METEOR: Transponder = Transponder {
    uplink_centre_hz: 0,
    downlink_centre_hz: 137_900_000,
    invert: false,
    half_width_hz: 0,
};
const SO50: Transponder = Transponder {
    uplink_centre_hz: 145_850_000,
    downlink_centre_hz: 436_795_000,
    invert: false,
    half_width_hz: 0,
};
/// What a satellite radio for 2 m, 70 cm and 23 cm receives: not 137 MHz.
const NO_137: [(u64, u64); 3] = [
    (144_000_000, 148_000_000),
    (430_000_000, 450_000_000),
    (1_240_000_000, 1_300_000_000),
];

/// One radio on 2 m FM simplex, the satellite uplink consented on its second VFO.
fn station(class: &str) -> Engine {
    let mut e = Engine::new("W9XYZ", "EN37", 0);
    e.set_license_class(class);
    e.settings.ensure_radio_profiles();
    e.settings.rig_model = 1035;
    e.settings.rig_conn = "serial".into();
    e.settings.sync_active_from_flat();
    e.set_operating_mode("phone", false);
    e.set_frequency(146.52, "2m", "FM");
    e.confirm_sat_uplink(None, Some(SatVfoMap::ADownBUp));
    e
}

fn pick(e: &mut Engine, label: &str, transponder: Transponder) -> Result<(), String> {
    let pick = sat_pick::SatPick {
        label: label.into(),
        index: 0,
        transponder,
        alt_uplinks: Vec::new(),
        single_channel_fm: false,
        uplink_cw: false,
        uplink_sideband: None,
        class: tempo_core::doppler::DownlinkClass::Fm,
        seen: None,
    };
    e.pick_sat(pick, 1_000)
}

/// The radio takes every split request there is. What was asked, in order.
fn radio_answers(e: &mut Engine) -> Vec<Option<f64>> {
    let mut asked = Vec::new();
    while let Some(split) = e.take_split_request() {
        match split {
            Some(mhz) => e.rig_split_applied((mhz * 1e6).round() as u64),
            None => e.rig_split_cleared(),
        }
        asked.push(split);
    }
    asked
}

#[test]
fn the_last_bird_s_uplink_comes_off_and_no_uplink_tone_or_split_follows() {
    let mut e = station("extra");
    pick(&mut e, "SO-50|FM voice", SO50).expect("held");
    let up = radio_answers(&mut e);
    assert!(
        up.last()
            .is_some_and(|u| u.is_some_and(|m| (m - 145.85).abs() < 0.01)),
        "premise: the repeater's uplink is on the radio ({up:?})"
    );
    pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("held");
    assert_eq!(radio_answers(&mut e), [None], "only the old uplink's end");
    assert_eq!(e.split_tx_mhz, None);
    assert_eq!(e.sat_uplink_tone_hz(), 0.0);
    assert_eq!(e.sat_tx_mode(), None);
    assert!(e.sat_uplink_leg_undrivable());
}

#[test]
fn doppler_steers_the_receiver_through_the_pass_and_nothing_else() {
    let mut e = station("extra");
    pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("held");
    assert!((e.settings.dial_mhz - 137.9).abs() < 0.01);
    let legs = e.sat_doppler_legs();
    assert!(legs.downlink && !legs.uplink);
    // 6 km/s towards the station, then away: about 2.76 kHz above and below.
    let mut now = 100_000;
    for (rate, shift) in [(-6.0, 2_760.0), (0.0, 0.0), (6.0, -2_760.0)] {
        for _ in 0..5 {
            now += 10_000;
            e.sat_doppler_tick(rate, now, false);
        }
        let off = (e.settings.dial_mhz - 137.9) * 1e6;
        assert!((off - shift).abs() < 100.0, "at {rate} km/s: {off} Hz");
        assert!(radio_answers(&mut e).is_empty(), "no split at any point");
    }
}

#[test]
fn letting_it_go_leaves_nothing_of_it_on_the_transmitter() {
    let mut e = station("extra");
    pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("held");
    radio_answers(&mut e);
    e.set_sat_transponder(None);
    assert!(radio_answers(&mut e).is_empty());
    assert_eq!((e.split_tx_mhz, e.sat_uplink_tone_hz()), (None, 0.0));
    // The next choice of the operator's transmits as it did before.
    e.set_frequency(146.52, "2m", "FM");
    assert_eq!(
        (e.settings.dial_mhz, e.settings.band.as_str()),
        (146.52, "2m")
    );
    assert!(e.tx_allowed());
}

/// The frequency gate as it stands: a US class has nothing on 137 MHz.
#[test]
fn a_licensed_us_class_cannot_key_on_it() {
    for class in ["technician", "general", "extra"] {
        let mut e = station(class);
        pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("held");
        radio_answers(&mut e);
        e.set_tx_enabled(true);
        e.set_ptt(true);
        assert!(!e.tx_allowed() && !e.manual_ptt, "{class}");
    }
}

#[test]
fn a_radio_that_cannot_tune_137_mhz_is_sent_nothing_and_says_so() {
    let mut e = station("extra");
    e.observe_rig_rx_ranges(Some(NO_137.to_vec()));
    let before = (e.settings.dial_mhz, e.settings.sideband.clone());
    let why = pick(&mut e, "METEOR M2-4|LRPT", METEOR).unwrap_err();
    assert_eq!(
        why,
        "This radio doesn't cover 137.9000 MHz — nothing is held."
    );
    assert!(e.sat_tune.is_none(), "so no pass tries again");
    e.sat_doppler_tick(-6.0, 60_000, false);
    assert_eq!((e.settings.dial_mhz, e.settings.sideband.clone()), before);
    assert!(radio_answers(&mut e).is_empty());
}

#[test]
fn a_radio_whose_ranges_are_unknown_is_asked_and_its_refusal_is_shown() {
    let mut e = station("extra");
    pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("nobody knows, so it is tried");
    e.set_rig_refused_dial(Some(137.9));
    let note = e.sat_binding.as_ref().and_then(|b| b.note.clone());
    assert_eq!(
        note.as_deref(),
        Some("The radio refused 137.9000 MHz — the downlink was not tuned.")
    );
}
