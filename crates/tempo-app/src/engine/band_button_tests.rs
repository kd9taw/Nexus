//! Phone's and CW's button of the band the radio is already on: the frequency stays, and nothing is
//! sent. Beside it, every press that still goes where it always went.
use super::*;

/// Nexus started in `section` with the radio on `hz`, its CAT link answering.
fn started(class: &str, section: &str, hz: u64) -> Engine {
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_license_class(class);
    e.set_operating_mode(section, false);
    e.seed_rig_dial(hz);
    e.cat_status.0 = Some(true);
    e.take_immediate_retune();
    e
}

/// The button changed nothing in the station and left nothing for the radio loop to send.
fn assert_press_does_nothing(e: &mut Engine, band: &str, section: &str, what: &str) {
    let before = serde_json::to_value(e.settings()).unwrap();
    let (over, split) = (e.sideband_override(), e.split_tx_mhz());
    e.pick_band(band, Some(section));
    assert_eq!(
        serde_json::to_value(e.settings()).unwrap(),
        before,
        "{what}"
    );
    assert_eq!(
        (e.sideband_override(), e.split_tx_mhz()),
        (over, split),
        "{what}"
    );
    assert!(e.take_split_request().is_none(), "{what}: a split was sent");
    assert!(
        !e.take_immediate_retune(),
        "{what}: the radio was sent a retune"
    );
}

#[test]
fn the_button_of_the_band_in_use_leaves_the_frequency_after_a_start() {
    for (section, band, hz) in [
        ("phone", "80m", 3_765_000),
        ("phone", "20m", 14_310_000),
        ("cw", "40m", 7_012_000),
    ] {
        let mut e = started("open", section, hz);
        assert_press_does_nothing(&mut e, band, section, section);
        assert_eq!(e.settings().dial_hz(), hz);
    }
}

#[test]
fn the_button_of_the_band_in_use_leaves_a_frequency_the_license_class_may_not_use() {
    for (section, band, start, knob) in [
        ("phone", "80m", 3_900_000, [3_765_000, 3_720_000]),
        ("cw", "40m", 7_030_000, [7_012_000, 7_210_000]),
    ] {
        let mut e = started("general", section, start);
        for hz in knob {
            e.observe_rig_freq(hz);
            assert_press_does_nothing(&mut e, band, section, section);
            assert_eq!(e.settings().dial_hz(), hz);
        }
        assert!(
            section != "phone" || !e.tx_allowed(),
            "transmit stays locked there"
        );
    }
}

#[test]
fn a_split_a_picked_mode_and_the_radios_own_mode_all_stand() {
    let mut e = started("extra", "phone", 14_195_000);
    e.request_sideband_override(Some("AM"));
    e.request_split(Some(14.205));
    assert_eq!(e.take_split_request(), Some(Some(14.205)));
    e.take_immediate_retune();
    e.observe_rig_mode("CW".into());
    assert_press_does_nothing(&mut e, "20m", "phone", "split, AM picked, radio in CW");
    assert_eq!(e.split_tx_mhz(), Some(14.205));
}

#[test]
fn another_bands_button_still_goes_to_the_last_frequency_there() {
    let mut e = started("open", "phone", 3_765_000);
    e.observe_rig_freq(3_790_000);
    e.pick_band("20m", Some("phone"));
    assert_eq!(e.settings().band, "20m");
    e.pick_band("80m", Some("phone"));
    assert_eq!(e.settings().dial_hz(), 3_790_000);
    assert!(e.take_immediate_retune());
}

/// No answer from the radio (not yet, or its link is down): where it is is not known, so the press
/// asks for the band as before.
#[test]
fn with_no_answer_from_the_radio_the_button_still_sets_the_band() {
    for cat in [None, Some(false)] {
        let mut e = started("open", "phone", 3_765_000);
        e.cat_status.0 = cat;
        e.pick_band("80m", Some("phone"));
        assert_eq!(e.settings().dial_hz(), 3_602_800, "{cat:?}");
        assert!(e.take_immediate_retune(), "{cat:?}");
    }
}

/// The radio is still in another section, as in the instant a screen opens: the press goes to this
/// screen's own frequency on the band.
#[test]
fn from_another_section_the_button_goes_to_this_screens_frequency() {
    let mut e = started("general", "cw", 14_030_000);
    e.pick_band("20m", Some("phone"));
    assert_eq!(e.settings().dial_hz(), 14_225_000);
}

/// The digital sections go to the mode's own dial on their band, by name, as before.
#[test]
fn a_digital_pick_of_the_band_in_use_goes_to_the_modes_own_dial() {
    let mut e = started("open", "digital", 14_100_000);
    e.pick_band("20m", Some("digital"));
    assert_eq!(e.settings().dial_hz(), 14_074_000);
    let mut e = started("open", "jtty", 14_100_000);
    let (jtty, _) = e.jtty_channel("20m").unwrap();
    e.pick_band("20m", Some("jtty"));
    assert!((e.settings().dial_mhz - jtty).abs() < 1e-9);
}

/// On a channel Nexus itself holds, the band button is the way back to the operator's own dial.
#[test]
fn on_a_channel_nexus_holds_the_button_still_goes_back_to_the_operators_dial() {
    type Hold = (&'static str, fn(&mut Engine));
    let holds: [Hold; 3] = [
        ("APRS", |e| e.aprs_tune(144.390).unwrap()),
        ("a repeater", |e| {
            e.repeater_tune(146.940, "minus", 600_000, 103.5).unwrap()
        }),
        ("the ISS", |e| e.tune_channel(145.800, "2m", "FM")),
    ];
    for (what, hold) in holds {
        let mut e = started("extra", "phone", 14_250_000);
        e.set_frequency(144.200, "2m", "USB");
        hold(&mut e);
        assert_ne!(e.settings().dial_hz(), 144_200_000, "scene, {what}");
        e.pick_band("2m", Some("phone"));
        assert_eq!(e.settings().dial_hz(), 144_200_000, "{what}");
    }
}

/// A band the operator gave to another radio: the press still hands over to it.
#[test]
fn a_band_that_belongs_to_another_radio_still_switches_to_it() {
    let mut e = started("extra", "phone", 14_250_000);
    e.settings.ensure_radio_profiles();
    let other = e.add_radio();
    e.set_radio_bands(other, vec!["2m".into()]);
    e.set_active_radio(0);
    e.cat_status.0 = Some(true);
    e.observe_rig_freq(144_250_000);
    assert_eq!(
        (e.settings().active_radio, e.settings().band.as_str()),
        (0, "2m")
    );
    e.pick_band("2m", Some("phone"));
    assert_eq!(e.settings().active_radio, other);
    // Locked to the radio in use, the band is its own again.
    e.set_active_radio(0);
    e.set_radio_pegged(true);
    e.cat_status.0 = Some(true);
    e.observe_rig_freq(144_310_000);
    e.take_immediate_retune();
    assert_press_does_nothing(&mut e, "2m", "phone", "locked to this radio");
}
