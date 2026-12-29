//! The no-power line's facts ([`super::no_power`]): there while an over puts out nothing, gone with
//! the first power or the over, silent where zero is expected, and an Icom's menu item named only
//! where the radio, the cable and the mode say it is the one.

use super::*;

/// FT8 on an IC-7300 over its USB cable, everything else as Nexus starts.
fn icom(model: u32) -> Engine {
    let mut e = Engine::new("W9XYZ", "EN37", 0);
    e.settings.rig_model = model;
    e.settings.rig_conn = "serial".into();
    e.settings.audio_out = "Speakers (USB Audio CODEC)".into();
    e
}

fn line(e: &Engine) -> (bool, Option<String>) {
    let r = e.snapshot().radio;
    (r.no_power_out, r.no_power_menu)
}

/// A reading of `w` watts from the radio's own meter.
fn po(e: &mut Engine, w: f32) {
    e.observe_rig_tx_meters(None, None, Some(w), None);
}

#[test]
fn it_stands_until_power_shows_or_the_over_ends() {
    let mut e = icom(3073);
    assert_eq!(line(&e), (false, None), "nothing before the watch speaks");
    po(&mut e, 0.0);
    assert!(
        !line(&e).0,
        "a zero reading alone is not the watch's verdict"
    );
    e.observe_no_power_out();
    po(&mut e, 0.0);
    assert_eq!(line(&e), (true, Some("DATA MOD".into())));
    po(&mut e, 25.0);
    assert_eq!(line(&e), (false, None), "power shows");

    e.observe_no_power_out();
    assert!(line(&e).0);
    e.clear_rig_tx_meters(); // the unkey
    assert_eq!(line(&e), (false, None), "the over ended");
}

/// A radio set to 0 W reads zero because it was told to, and a tune is never judged.
#[test]
fn it_is_silent_at_zero_power_and_in_a_tune() {
    let mut e = icom(3073);
    e.observe_no_power_out();
    assert!(line(&e).0, "control: the line is up");
    e.observe_rig_power(0.0);
    assert!(!line(&e).0, "the radio is set to 0 W");
    e.observe_rig_power(0.05);
    assert!(line(&e).0, "5 W is power");

    let mut e = icom(3073);
    e.set_rf_power(0.0);
    e.observe_no_power_out();
    assert!(
        !line(&e).0,
        "0 W asked for, on a radio that does not read it back"
    );

    let mut e = icom(3073);
    e.observe_no_power_out();
    e.tuning = true;
    assert_eq!(e.tx_owner(), Some(TxOwner::Tune), "scene: a tune is up");
    assert!(!line(&e).0, "a tune");
}

#[test]
fn the_menu_is_named_for_the_icoms_whose_manual_has_it() {
    let named = |model: u32| {
        let mut e = icom(model);
        e.observe_no_power_out();
        let (up, menu) = line(&e);
        assert!(up, "{model}: the line itself is for every radio");
        menu
    };
    for model in [3073, 3081, 3085, 3090, 3094] {
        assert_eq!(named(model).as_deref(), Some("DATA MOD"), "{model}");
    }
    for model in [3078, 3092] {
        assert_eq!(named(model).as_deref(), Some("DATA1 MOD"), "{model}");
    }
    // Icoms whose manual was not read, a Yaesu, a Kenwood, a Flex, none.
    for model in [
        3070, 3063, 3075, 3061, 3060, 3013, 1035, 1042, 2028, 2036, 0,
    ] {
        assert_eq!(named(model), None, "{model}");
    }
    // The operator's data mode picks the item where the radio has three; the others have one.
    for (model, item) in [(3078, "DATA2 MOD"), (3092, "DATA2 MOD"), (3073, "DATA MOD")] {
        let mut e = icom(model);
        e.settings.icom_data_mode = 2;
        e.observe_no_power_out();
        assert_eq!(line(&e).1.as_deref(), Some(item), "{model}");
    }
}

/// Audio that does not come by the radio's USB cable, or a mode the item does not serve: the line
/// without the menu.
#[test]
fn off_the_usb_cable_or_out_of_a_data_mode_no_menu_is_named() {
    let with = |change: &dyn Fn(&mut Engine)| {
        let mut e = icom(3073);
        change(&mut e);
        e.observe_no_power_out();
        line(&e)
    };
    assert_eq!(with(&|_| {}), (true, Some("DATA MOD".into())), "control");
    for conn in ["network", "icomlan", "tci", "omnirig"] {
        let got = with(&|e| e.settings.rig_conn = conn.into());
        assert_eq!(got, (true, None), "{conn}");
    }
    // The ACC socket, fed by the computer's own card or an interface; and a device not picked.
    for out in [
        "Speakers (Realtek(R) Audio)",
        "Speakers (USB PnP Sound Device)",
        "",
    ] {
        let got = with(&|e| e.settings.audio_out = out.into());
        assert_eq!(got, (true, None), "{out:?}");
    }
    // The radio's own card under its other names.
    for out in ["plughw:CARD=CODEC,DEV=0", "Speakers (IC-7300 Audio)"] {
        let got = with(&|e| e.settings.audio_out = out.into());
        assert_eq!(got.1.as_deref(), Some("DATA MOD"), "{out:?}");
    }
    // Plain sideband takes its audio from another item.
    let got = with(&|e| e.settings.data_modes_plain_ssb = true);
    assert_eq!(got, (true, None), "plain SSB");
}

/// Every other station's snapshot is what it was.
#[test]
fn without_the_line_the_snapshot_is_unchanged() {
    let json = serde_json::to_string(&icom(3073).snapshot().radio).unwrap();
    assert!(!json.contains("noPower"), "{json}");
}
