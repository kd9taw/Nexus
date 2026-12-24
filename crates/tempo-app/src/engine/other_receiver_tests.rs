//! Two receivers, and the licence: the dial shown is the selected receiver's, and the radio may
//! transmit on the other. Every dial it may transmit on must be the operator's to use, on every
//! road that keys, and a refusal says which dial it is.
use super::*;
use crate::dualrx::ReceiverId::{Main, Sub};

/// A General on `shown` MHz in `section`, transmit on. 14.200 and 14.010 are an Extra's only.
fn station(section: &str, shown: f64, mode: &str) -> Engine {
    let mut e = Engine::new("W9XYZ", "EN52", 0);
    e.set_license_class("general");
    e.set_cw_keyer("cat", 600.0);
    e.set_operating_mode(section, false);
    e.set_frequency(shown, "20m", mode);
    let _ = e.take_split_request();
    e.set_tx_enabled(true);
    e
}

/// The radio is on Sub, and the loop read `main` on the other receiver, with its split `split`.
fn on_sub(e: &mut Engine, main: Option<f64>, split: bool) {
    e.observe_rig_receiver(Some(Sub));
    e.observe_other_receiver(Main, main.map(|mhz| ((mhz * 1e6).round() as u64, split)));
}

/// The radio took Nexus's split onto `tx`, listening on Main, and the loop read the Sub since.
fn in_nexus_split(e: &mut Engine, tx: f64, sub: f64, split: bool) {
    e.observe_rig_receiver(Some(Main));
    e.request_split(Some(tx));
    assert_eq!(e.take_split_request(), Some(Some(tx)));
    e.rig_split_applied((tx * 1e6).round() as u64);
    e.observe_other_receiver(Sub, Some(((sub * 1e6).round() as u64, split)));
}

type Key = fn(&mut Engine) -> bool;
/// Every road that keys: its section, an Extra-only dial, a General's, the mode, and the press.
const ROADS: [(&str, &str, f64, f64, &str, Key); 9] = [
    ("PTT", "phone", 14.200, 14.250, "USB", |e| e.tx_allowed()),
    ("voice keyer", "phone", 14.200, 14.250, "USB", |e| {
        e.send_voice(vec![0.1; 4800]).is_ok()
    }),
    ("picture", "phone", 14.200, 14.250, "USB", |e| {
        e.sstv_send(vec![0.1; 4800], "Scottie 1".into()).is_ok()
    }),
    (
        "another program's key",
        "phone",
        14.200,
        14.250,
        "USB",
        |e| {
            let mut s = e.settings().clone();
            s.cat_broker_ptt = true;
            e.apply_settings(s);
            e.program_may_key()
        },
    ),
    ("Tune", "phone", 14.200, 14.250, "USB", |e| {
        e.set_tune(true);
        e.tuning()
    }),
    ("CW", "cw", 14.010, 14.040, "CW", |e| {
        e.send_cw("TEST");
        e.poll_cw_one().is_some()
    }),
    ("RTTY", "rtty", 14.010, 14.085, "LSB", |e| {
        e.rtty_send_text("CQ").is_ok()
    }),
    ("PSK", "keyboard", 14.010, 14.070, "USB", |e| {
        e.psk_send_text("CQ").is_ok()
    }),
    ("FT8", "digital", 14.010, 14.074, "USB", |e| e.tx_allowed()),
];

#[test]
fn on_sub_every_road_is_refused_while_main_is_outside_the_licence() {
    for (road, section, extra, general, mode, key) in ROADS {
        let mut e = station(section, general, mode);
        assert!(key(&mut e), "control, no receiver named: {road} keys");

        let mut e = station(section, general, mode);
        on_sub(&mut e, Some(extra), false);
        assert!(!key(&mut e), "{road}: MAIN is on {extra}");

        let mut e = station(section, general, mode);
        on_sub(&mut e, None, false);
        assert!(!key(&mut e), "{road}: MAIN has not been read");

        // Nothing is lost where both are inside, nor on MAIN, whatever Sub is on.
        let mut e = station(section, general, mode);
        on_sub(&mut e, Some(general), false);
        assert!(key(&mut e), "{road}: both inside");
        let mut e = station(section, general, mode);
        e.observe_rig_receiver(Some(Main));
        assert!(key(&mut e), "{road}: MAIN selected, no split");
        assert!(!e.other_receiver_wanted(), "…and nothing more is asked");
    }
}

/// The dial shown is still judged: MAIN being fine opens nothing.
#[test]
fn on_sub_a_shown_dial_outside_the_licence_is_refused_as_before() {
    let mut e = station("phone", 14.200, "USB");
    on_sub(&mut e, Some(14.250), false);
    assert!(!e.tx_allowed());
    let radio = e.snapshot().radio;
    assert_eq!(radio.tx_other_dial, None, "the dial shown is the reason");
}

#[test]
fn a_radio_that_names_no_receiver_is_judged_and_asked_as_before() {
    let mut e = station("phone", 14.250, "USB");
    e.request_split(Some(14.255));
    let _ = e.take_split_request();
    e.rig_split_applied(14_255_000);
    assert!(e.tx_allowed());
    assert!(!e.other_receiver_wanted());
}

/// An operator whose class no frequency refuses is not stopped by a dial that was not read.
#[test]
fn an_unread_main_does_not_stop_an_operator_with_no_licence_lock() {
    let mut e = station("phone", 14.250, "USB");
    e.set_license_class("open");
    on_sub(&mut e, None, false);
    assert!(e.tx_allowed());
}

/// Nexus's own A/B press or split write leaves the selection unknown for a moment: still Sub's
/// dial on the screen. Another radio starts clean.
#[test]
fn a_selection_unknown_for_a_moment_keeps_main_judged_and_another_radio_does_not() {
    let mut e = station("phone", 14.250, "USB");
    on_sub(&mut e, Some(14.200), false);
    e.observe_rig_receiver(None);
    assert!(!e.tx_allowed(), "MAIN may be where it transmits");
    e.forget_rig_receivers();
    assert!(e.tx_allowed(), "another radio has not named Sub");
}

/// A receiver just selected is judged on nothing read before the press.
#[test]
fn what_was_read_of_the_other_receiver_goes_when_the_selection_changes() {
    let mut e = station("phone", 14.250, "USB");
    e.observe_rig_receiver(Some(Main));
    e.observe_other_receiver(Sub, Some((14_250_000, false)));
    e.observe_rig_receiver(Some(Sub));
    assert!(!e.tx_allowed(), "MAIN has not been read since");
    // …nor on what MAIN was the last time SUB was selected: it may have been tuned since.
    e.observe_other_receiver(Main, Some((14_250_000, false)));
    assert!(e.tx_allowed(), "control: MAIN read, inside");
    e.observe_rig_receiver(Some(Main));
    e.observe_rig_receiver(Some(Sub));
    assert!(!e.tx_allowed(), "MAIN has not been read since");
}

#[test]
fn a_split_whose_transmit_dial_was_turned_at_the_radio_is_judged_where_it_is_now() {
    let mut e = station("phone", 14.250, "USB");
    in_nexus_split(&mut e, 14.255, 14.255, true);
    assert!(e.tx_allowed(), "control: the split as Nexus set it");
    e.observe_other_receiver(Sub, Some((14_200_000, true)));
    assert!(!e.tx_allowed(), "the Sub was turned to 14.200");
}

/// The split Nexus set was ended at the radio: it transmits on the dial, or on MAIN.
#[test]
fn a_split_ended_at_the_radio_is_judged_as_no_split() {
    // Listening on MAIN, outside; the split's own dial was inside.
    let mut e = station("phone", 14.200, "USB");
    in_nexus_split(&mut e, 14.255, 14.255, true);
    assert!(e.tx_allowed(), "control: listening outside is no matter");
    e.observe_other_receiver(Sub, Some((14_255_000, false)));
    assert!(!e.tx_allowed(), "it transmits on 14.200 now");

    // Listening on SUB, inside; MAIN outside.
    let mut e = station("phone", 14.200, "USB");
    in_nexus_split(&mut e, 14.255, 14.255, true);
    e.observe_rig_receiver(Some(Sub));
    e.settings.dial_mhz = 14.255;
    e.observe_other_receiver(Main, Some((14_200_000, true)));
    assert!(e.tx_allowed(), "control: the split stands, SUB transmits");
    e.observe_other_receiver(Main, Some((14_200_000, false)));
    assert!(!e.tx_allowed(), "MAIN transmits now, on 14.200");
}

/// …and the way out stays open: a split pressed again is judged on its own frequency.
#[test]
fn a_new_split_is_not_refused_for_the_one_the_radio_left() {
    let mut e = station("phone", 14.200, "USB");
    in_nexus_split(&mut e, 14.255, 14.200, false);
    assert!(!e.tx_allowed());
    assert_eq!(e.request_operator_split(Some(14.260)), Ok(()));
    assert_eq!(e.take_split_request(), Some(Some(14.260)));
    e.rig_split_applied(14_260_000);
    assert!(e.tx_allowed(), "what was read before the write is dropped");
}

/// A split off Nexus wrote is newer than a "split on" read before it.
#[test]
fn a_split_nexus_ended_leaves_main_judged_on_sub() {
    let mut e = station("phone", 14.250, "USB");
    on_sub(&mut e, Some(14.200), true);
    assert!(e.tx_allowed(), "control: split at the radio, SUB transmits");
    e.rig_split_cleared();
    assert!(!e.tx_allowed());
}

/// Working a satellite, Main and Sub are the pass's own.
#[test]
fn a_satellite_pass_is_judged_as_before() {
    let mut e = station("phone", 14.250, "USB");
    on_sub(&mut e, Some(14.200), false);
    e.sat_pass_engaged = true;
    assert!(e.tx_allowed());
    assert!(!e.other_receiver_wanted());
}

/// The XIT Nexus commanded may move the other dial too.
#[test]
fn the_other_dial_is_judged_with_the_xit_and_without() {
    let mut e = station("cw", 14.040, "CW");
    on_sub(&mut e, Some(14.0255), false);
    assert!(e.tx_allowed(), "control: 14.0255 is a General's");
    e.request_xit(-1000);
    assert!(!e.tx_allowed(), "14.0245 is not");
}

/// The words name the dial, and say "license" only where the licence is the reason.
#[test]
fn a_refusal_names_the_other_dial() {
    let words = |main: Option<f64>| {
        let mut e = station("phone", 14.250, "USB");
        on_sub(&mut e, main, false);
        let told = e.snapshot().radio.tx_other_dial.expect("a reason");
        (
            told.receiver,
            told.mhz,
            e.send_voice(vec![0.1; 4800]).unwrap_err(),
        )
    };
    let (receiver, mhz, text) = words(Some(14.200));
    assert_eq!((receiver.as_str(), mhz), ("main", Some(14.2)));
    assert!(text.contains("MAIN, 14.2000 MHz"), "{text}");
    let (receiver, mhz, text) = words(None);
    assert_eq!((receiver.as_str(), mhz), ("main", None));
    assert!(text.contains("has not said"), "{text}");
    assert!(!text.contains("license"), "{text}");

    let mut e = station("phone", 14.250, "USB");
    in_nexus_split(&mut e, 14.255, 14.200, true);
    let told = e.snapshot().radio.tx_other_dial.expect("a reason");
    assert_eq!((told.receiver.as_str(), told.mhz), ("sub", Some(14.2)));
    let mut e = station("phone", 14.250, "USB");
    on_sub(&mut e, Some(14.250), false);
    assert_eq!(e.snapshot().radio.tx_other_dial, None, "nothing refused");
}

/// Words queued before SUB was pressed are dropped by the gate, and not blamed on the dial shown.
#[test]
fn cw_queued_before_the_press_is_dropped_with_the_reason() {
    let mut e = station("cw", 14.040, "CW");
    e.send_cw("TEST");
    on_sub(&mut e, Some(14.010), false);
    assert_eq!(e.poll_cw_one(), None);
    assert_eq!(e.cw_keyer_error().as_deref(), Some(REFUSED_OTHER_DIAL));
}
