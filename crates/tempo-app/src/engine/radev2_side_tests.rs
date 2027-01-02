//! RADEV2 is always sent on the upper sideband, and the license check looks at that side alone,
//! once the radio says that it is on it. Below 10 MHz it looked at the lower side too, and a General
//! was refused on 3.800, where the whole signal is theirs.
//!
//! ⛔ The radio's word, never Nexus's own: a radio that stands on LSB sends below the dial whatever
//! it was told. Until it has answered since Nexus last set it, and where the dial it transmits on may
//! be another than the one it answers for, the check is the one of every other voice.

use super::lock_reason_tests::lawful;
use super::tx_gate_table::station;
use super::*;
use crate::bandplan::band_for_dial;
use crate::dto::{TxLockAlso, TxLockMode, TxLockWay, TxLockWhy};
use crate::freedv_native::{FreedvHelper, FreedvNativeDto, FreedvTxRefusal};
use crate::privileges::US_CLASSES;
use crate::settings::LicenseClass;

/// What the gate measures a voice by, and RADEV2, whose signal is inside it.
const VOICE: f64 = 0.0028;

/// RADEV2 on `dial` in a build that sends it, ready for a press. The radio has not said its mode.
fn radev2(class: &str, dial: f64) -> Engine {
    let mut e = station(
        3073,
        class,
        "phone",
        dial,
        band_for_dial(dial).unwrap(),
        "USB",
    );
    e.settings.pc_mic_device = "Desk Microphone".into();
    e.settings.audio_in = "Radio Codec".into();
    e.set_tx_enabled(true);
    e.freedv_link().provide(true);
    e.build_freedv_transmit_for_test();
    e.select_freedv(true);
    e.freedv_link().show(FreedvNativeDto {
        helper: FreedvHelper::Ready,
        ..Default::default()
    });
    assert_eq!(e.tx_mode_effective(), "PKTUSB", "what Nexus asks for");
    e
}

fn on(class: &str, dial: f64, says: &str) -> Engine {
    let mut e = radev2(class, dial);
    e.observe_rig_mode(says.into());
    e
}

/// Does a press of PTT arm RADEV2's over? The panel's word must be the same.
fn arms(e: &mut Engine) -> bool {
    let licensed = e.freedv_press_refusal() != Some(FreedvTxRefusal::Licence);
    e.set_ptt(true);
    let armed = e.freedv_over().is_some();
    e.set_ptt(false);
    assert_eq!(armed, licensed, "the press and the panel");
    armed
}

#[test]
fn a_general_talks_on_3800_and_7175_when_the_radio_is_on_usb() {
    for says in ["PKTUSB", "USB", "DATA-U"] {
        for (class, dial, want) in [
            ("general", 3.800, true),
            ("general", 3.7999, false),
            ("general", 7.175, true),
            ("general", 7.1749, false),
            ("general", 7.174, false),
            // The top of the signal, as before.
            ("general", 7.297, true),
            ("general", 7.2975, false),
            ("advanced", 3.700, true),
            ("extra", 3.600, true),
            ("extra", 7.125, true),
            ("technician", 3.800, false),
        ] {
            assert_eq!(
                arms(&mut on(class, dial, says)),
                want,
                "{class} {dial} {says}"
            );
        }
    }
}

/// Class x dial in steps of 100 Hz on 160 to 20 m, against the FCC's own table.
#[test]
fn on_usb_it_is_allowed_exactly_where_the_signal_is_the_classs() {
    let mut e = radev2("extra", 14.2);
    let (mut wrong, mut yes, mut no) = (Vec::new(), 0, 0);
    for (lo, hi) in [
        (17_950, 20_050),
        (34_950, 40_050),
        (53_250, 54_100),
        (69_950, 73_050),
        (139_950, 143_550),
    ] {
        for k in lo..=hi {
            let dial = f64::from(k) / 1e4;
            e.set_frequency(dial, band_for_dial(dial).unwrap_or(""), "USB");
            for says in ["PKTUSB", "LSB"] {
                e.observe_rig_mode(says.into());
                for class in US_CLASSES {
                    e.settings.license_class = class;
                    let reaches = |hz: f64| (dial, dial + VOICE + hz / 1e6);
                    let up = lawful(class, TxLockMode::Phone, reaches(0.0));
                    // The top of the signal on the very end of a segment: rounding decides.
                    if lawful(class, TxLockMode::Phone, reaches(-50.0))
                        != lawful(class, TxLockMode::Phone, reaches(50.0))
                    {
                        continue;
                    }
                    let down = lawful(class, TxLockMode::Phone, (dial - VOICE, dial));
                    let allowed = e.freedv_license_allows();
                    let ok = match says {
                        "LSB" => !allowed || (up && down),
                        _ => allowed == up,
                    };
                    if !ok {
                        wrong.push(format!("{class:?} {dial} {says}: {allowed}"));
                    }
                    *(if allowed { &mut yes } else { &mut no }) += 1;
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} {:?}", wrong.len(), &wrong[..8]);
    assert!(yes > 20_000 && no > 20_000, "{yes} {no}");
}

/// ⛔ Nexus asked for USB, and that is no proof. Nothing but the radio's own word opens an edge.
#[test]
fn a_radio_that_is_not_on_usb_opens_nothing() {
    for dial in [3.800, 3.8027, 7.175, 7.1777] {
        assert!(!arms(&mut radev2("general", dial)), "{dial}: no word yet");
        for says in ["LSB", "PKTLSB", "DATA-L", "AM", "FM", "CW", "RTTY", "odd"] {
            assert!(!arms(&mut on("general", dial, says)), "{dial} {says}");
        }
        // Nexus set the radio again, or lost it: the old word is none.
        let mut e = on("general", dial, "PKTUSB");
        assert!(arms(&mut e), "control");
        e.clear_rig_mode_for_retune();
        assert!(!arms(&mut e), "{dial}: after a retune");
        e.observe_rig_mode("PKTUSB".into());
        assert!(arms(&mut e), "{dial}: it has answered");
        e.clear_rig_mode();
        assert!(!arms(&mut e), "{dial}: the link is down");
    }
    // On LSB the voice would go out below the dial, above 10 MHz too.
    for (class, dial) in [("extra", 14.1505), ("general", 14.226), ("extra", 18.111)] {
        assert!(arms(&mut on(class, dial, "PKTUSB")), "control {dial}");
        assert!(!arms(&mut on(class, dial, "PKTLSB")), "{class} {dial}");
        assert!(arms(&mut radev2(class, dial)), "{dial}: no word, as before");
    }
}

/// ⛔ A mode the radio did not say itself opens nothing either, and the list follows: answered from
/// memory, left unanswered or refused, and after a change to another radio. The radio's next word counts
/// again. Every other voice is judged as before.
#[test]
fn a_mode_the_radio_did_not_say_opens_nothing() {
    type Way = fn(&mut Engine);
    let two_radios = |e: &mut Engine| {
        let id = e.add_radio();
        e.set_active_radio(id);
        assert_eq!(e.settings.active_radio, id, "premise");
    };
    let ways: [(&str, Way); 2] = [
        ("not said", Engine::mark_rig_mode_unread),
        ("another radio", two_radios),
    ];
    for (what, way) in ways {
        for (dial, band) in [(3.800, "80m"), (7.175, "40m")] {
            let mut e = on("general", dial, "PKTUSB");
            assert!(
                e.freedv_license_allows() && e.radev2_licensed(dial),
                "control"
            );
            way(&mut e);
            e.settings.dial_mhz = dial;
            e.settings.band = band.into();
            let word = e.gate_rig_mode.clone();
            assert_eq!(
                word.as_deref(),
                Some("PKTUSB"),
                "{what}: the reading stands"
            );
            assert!(e.freedv_transmits(), "{what}: premise");
            assert!(!e.freedv_license_allows(), "{what} {dial}");
            assert!(!e.tune_allowed(), "{what} {dial}: Tune");
            assert!(!e.radev2_licensed(dial), "{what} {dial}: the list");
            e.observe_rig_mode("PKTUSB".into());
            assert!(e.freedv_license_allows(), "{what} {dial}: it has answered");
            assert!(e.radev2_licensed(dial), "{what} {dial}: and the list");
        }
    }
    for pick in [Some("USB"), Some("LSB"), None] {
        for dial in [3.800, 3.805, 14.240] {
            let mut e = on("general", dial, "USB");
            e.request_sideband_override(pick);
            e.observe_rig_mode("USB".into());
            let judged = |e: &Engine| {
                (
                    e.tx_allowed(),
                    e.tune_allowed(),
                    e.outside_key_passband_allowed(),
                )
            };
            let before = judged(&e);
            e.mark_rig_mode_unread();
            assert_eq!(judged(&e), before, "{dial} {pick:?}");
        }
    }
}

/// ⛔ The radio answers for the receiver in use. Where it may transmit on another dial, its mode there
/// is not known.
#[test]
fn a_split_and_a_second_receiver_keep_the_check_of_both_sides() {
    use crate::dualrx::ReceiverId::{Main, Sub};
    for (tx, want) in [(3.800, false), (3.803, true)] {
        let mut e = on("general", 3.810, "PKTUSB");
        e.tx_split_confirmed_hz = Some((tx * 1e6_f64).round() as u64);
        assert_eq!(e.freedv_license_allows(), want, "split {tx}");

        let mut e = on("general", 3.810, "PKTUSB");
        e.observe_rig_receiver(Some(Sub));
        e.observe_other_receiver(Main, Some(((tx * 1e6_f64).round() as u64, false)));
        e.observe_rig_mode("PKTUSB".into());
        assert_eq!(e.freedv_license_allows(), want, "Main on {tx}");
    }
}

/// Only RADEV2: every other voice on the same dial, with the same word from the radio, and every other
/// section while RADEV2 is still Phone's mode.
#[test]
fn nothing_else_is_judged_otherwise() {
    for dial in [3.800, 7.176] {
        for pick in [Some("USB"), None] {
            let mut e = on("general", dial, "USB");
            assert!(e.freedv_license_allows(), "control");
            e.request_sideband_override(pick);
            e.observe_rig_mode("USB".into());
            assert!(!e.tx_allowed(), "{dial} {pick:?}");
            assert!(e.send_voice(vec![0.1; 4_800]).is_err(), "{dial} {pick:?}");
        }
        // RADEV2 itself opens no other road.
        let mut e = on("general", dial, "PKTUSB");
        assert!(!e.tx_allowed() && e.send_voice(vec![0.1; 4_800]).is_err());
        // A build that only receives it sends nothing but Tune there, in plain USB.
        e.freedv_transmit_built = false;
        assert!(!e.tune_allowed(), "{dial}");
    }
}

/// The lock says what is refused: the signal, or the side that is checked beside it.
#[test]
fn the_sentence_is_true_for_each_word_of_the_radio() {
    use TxLockWay::*;
    let facts = |e: &Engine| {
        let r = e.licence_lock_reason().expect("locked");
        assert_eq!(r.why, TxLockWhy::PastAnEdge);
        (r.also, r.way, r.way_mhz)
    };
    // No word yet: the signal is inside, and LSB is checked.
    let lsb_too = (Some(TxLockAlso::Lsb), TuneUp, Some(3.8));
    assert_eq!(facts(&radev2("general", 3.800)), lsb_too);
    // On LSB it is the signal that reaches past the edge.
    let past = |edge| (None, TuneUp, Some(edge));
    assert_eq!(facts(&on("general", 3.800, "LSB")), past(3.8));
    assert_eq!(facts(&on("extra", 14.1505, "LSB")), past(14.15));
    // On USB nothing is locked there, and below the edge nothing else is named.
    assert_eq!(on("general", 3.800, "PKTUSB").licence_lock_reason(), None);
    assert_eq!(facts(&on("general", 3.7995, "PKTUSB")), past(3.8));
}

/// The list and a band button follow the check, on a radio that says its mode. On one that does not,
/// 3.800 would be locked once tuned: both stay as they were.
#[test]
fn a_general_is_offered_3800_where_the_radio_says_its_mode() {
    let locked = |e: &Engine| -> Vec<f64> {
        let list = e.radev2_channels().into_iter();
        list.filter(|c| c.locked.is_some()).map(|c| c.mhz).collect()
    };
    let mut e = radev2("general", 14.236);
    let before = [3.622, 3.640, 3.690, 3.694, 3.800, 7.174];
    assert_eq!(locked(&e), before);
    e.pick_band("80m", Some("phone"));
    assert!((e.settings.dial_mhz - 3.8028).abs() < 1e-9);

    let mut e = on("general", 14.236, "PKTUSB");
    let after = [3.622, 3.640, 3.690, 3.694, 7.174];
    assert_eq!(locked(&e), after);
    // Nexus's own retune does not put the lock back.
    e.clear_rig_mode_for_retune();
    assert_eq!(locked(&e), after);
    e.pick_band("80m", Some("phone"));
    assert_eq!(e.settings.dial_mhz, 3.800);
    e.observe_rig_mode("PKTUSB".into());
    assert!(arms(&mut e));
    // And it is remembered.
    e.pick_band("20m", Some("phone"));
    e.clear_rig_mode_for_retune();
    e.pick_band("80m", Some("phone"));
    assert_eq!(e.settings.dial_mhz, 3.800);
    e.settings.license_class = LicenseClass::Technician;
    assert!(locked(&e).contains(&3.800));
}
