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

/// …with SUB selected as well: the split writes the very dial that is shown. Asking is judged on the
/// split's own frequency; keying waits until the radio shows it.
#[test]
fn a_new_split_on_sub_is_not_refused_for_the_dial_it_replaces() {
    let mut e = station("phone", 14.200, "USB");
    on_sub(&mut e, Some(14.250), false);
    assert!(!e.tx_allowed(), "scene: SUB is shown outside");
    assert_eq!(e.request_operator_split(Some(14.260)), Ok(()));
    assert_eq!(e.take_split_request(), Some(Some(14.260)));
    e.rig_split_applied(14_260_000);
    assert!(!e.tx_allowed(), "the dial shown has not followed yet");
    assert!(
        e.request_operator_split(Some(14.200)).is_err(),
        "control: a split outside is refused"
    );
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

/// A two-receiver radio with no split transmits on MAIN (IC-7610) or on the receiver selected
/// (FTX-1); in split, on SUB.
struct Radio {
    hz: [f64; 2],
    on_sub: bool,
    split: bool,
}

impl Radio {
    /// What the radio loop reads and tells the engine, until nothing more follows from it.
    fn told(&mut self, e: &mut Engine) {
        let hz = |mhz: f64| (mhz * 1e6).round() as u64;
        for _ in 0..4 {
            let (on, other) = if self.on_sub {
                (Sub, Main)
            } else {
                (Main, Sub)
            };
            let shown = hz(self.hz[usize::from(self.on_sub)]);
            let selected = e.rig_receiver() != Some(on);
            e.observe_rig_receiver(Some(on));
            if hz(e.settings.dial_mhz) != shown {
                if selected {
                    e.observe_rig_freq_after_vfo_select(shown, false);
                } else {
                    e.observe_rig_freq(shown);
                }
            }
            if e.other_receiver_wanted() {
                let read = hz(self.hz[usize::from(!self.on_sub)]);
                e.observe_other_receiver(other, Some((read, self.split)));
            }
            if e.take_split_request() != Some(None) {
                return;
            }
            // A dial turned under Nexus's split ends it, and that selects MAIN on an Icom.
            self.split = false;
            self.on_sub = false;
            e.rig_split_cleared();
        }
        panic!("the split off never settles");
    }
}

/// ⛔ EVERY DIAL THE RADIO MAY TRANSMIT ON IS JUDGED, THE ONE SHOWN INCLUDED, whichever receiver is
/// selected, whoever set the split, and whether a dial was turned before SUB was pressed or after.
/// And nothing else is: a dial it cannot transmit on refuses nobody.
#[test]
fn every_dial_the_radio_may_transmit_on_is_judged() {
    let mut wrong = Vec::new();
    for split in [
        "off",
        "Nexus's",
        "Nexus's, ended at the radio",
        "the radio's",
    ] {
        for case in 0..16 {
            let [press_sub, main_out, sub_out, turned_first] =
                [8, 4, 2, 1].map(|bit| case & bit != 0);
            let mut e = station("phone", 14.250, "USB");
            let mut radio = Radio {
                hz: [14.250, 14.255],
                on_sub: false,
                split: false,
            };
            radio.told(&mut e);
            if split.starts_with("Nexus") {
                e.request_operator_split(Some(14.255)).unwrap();
                assert_eq!(e.take_split_request(), Some(Some(14.255)));
                e.rig_split_applied(14_255_000);
                radio.split = true;
                radio.told(&mut e);
            }
            radio.split = split == "the radio's" || split == "Nexus's";
            radio.told(&mut e);
            assert!(e.tx_allowed(), "scene: both dials inside, split {split}");
            for turn in [turned_first, !turned_first] {
                if turn {
                    radio.hz = [
                        if main_out { 14.200 } else { 14.250 },
                        if sub_out { 14.180 } else { 14.255 },
                    ];
                } else {
                    radio.on_sub = press_sub;
                }
                radio.told(&mut e);
            }
            let inside = if radio.split && !radio.on_sub && split == "the radio's" {
                // KNOWN GAP, as it always was: a split set at the radio with MAIN selected is seen
                // only with "Follow the radio's split" on.
                !main_out
            } else if radio.split {
                !sub_out
            } else {
                !main_out && (!radio.on_sub || !sub_out)
            };
            if e.tx_allowed() != inside {
                wrong.push(format!(
                    "split {split}, SUB pressed {press_sub}, MAIN outside {main_out}, SUB outside \
                     {sub_out}, turned first {turned_first}: allowed {}",
                    e.tx_allowed()
                ));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// ⛔ THE SAME RADIO BACK AFTER A LOST LINK is still on SUB as far as anybody knows, and its MAIN
/// has not been read: the lock stands until it has.
#[test]
fn a_lost_link_leaves_sub_selected_and_main_unread() {
    let mut e = station("phone", 14.250, "USB");
    on_sub(&mut e, Some(14.240), false);
    assert!(e.tx_allowed(), "control: MAIN read, inside");
    e.rig_receivers_unread();
    assert!(!e.tx_allowed(), "MAIN may have been turned meanwhile");
    on_sub(&mut e, Some(14.200), true);
    assert!(e.tx_allowed(), "control: split at the radio, SUB transmits");
    e.rig_receivers_unread();
    assert!(!e.tx_allowed(), "the split may have ended meanwhile");
    on_sub(&mut e, Some(14.240), false);
    assert!(e.tx_allowed(), "read again");
    e.rig_receivers_unread();
    e.observe_rig_receiver(Some(Main));
    assert!(e.tx_allowed(), "back on MAIN: the dial shown is the one");
}

/// A radio whose MAIN cannot be read without moving it says only whether it is in split.
#[test]
fn on_sub_with_main_unreadable_only_a_split_keys() {
    let mut e = station("phone", 14.250, "USB");
    e.observe_rig_receiver(Some(Sub));
    e.observe_radio_split_alone(Main, true);
    assert!(e.tx_allowed(), "in split SUB transmits, the dial shown");
    e.observe_radio_split_alone(Main, false);
    assert!(
        !e.tx_allowed(),
        "MAIN transmits, and nobody knows where it is"
    );
    let told = e.snapshot().radio.tx_other_dial.expect("a reason");
    assert_eq!((told.receiver.as_str(), told.mhz), ("main", None));
}

/// ⛔ A lock on the split's transmit dial does not open for want of a reading: not when SUB is
/// pressed and then MAIN again, nor when the link is lost and back.
#[test]
fn a_lock_on_the_split_dial_stands_until_it_is_read_inside() {
    let mut e = station("phone", 14.250, "USB");
    in_nexus_split(&mut e, 14.255, 14.255, true);
    e.observe_other_receiver(Sub, Some((14_200_000, true)));
    assert!(!e.tx_allowed(), "scene: the Sub was turned to 14.200");
    e.observe_other_receiver(Sub, None);
    assert!(!e.tx_allowed(), "it could not be read");
    e.rig_receivers_unread();
    assert!(!e.tx_allowed(), "the link is lost");
    e.observe_rig_receiver(Some(Main));
    assert!(!e.tx_allowed(), "…and back, the Sub not read yet");
    e.observe_rig_receiver(Some(Sub));
    e.observe_rig_freq_after_vfo_select(14_200_000, false);
    assert!(!e.tx_allowed(), "SUB pressed");
    e.observe_rig_receiver(Some(Main));
    e.observe_rig_freq_after_vfo_select(14_250_000, false);
    assert!(!e.tx_allowed(), "MAIN pressed again, the Sub not read yet");
    e.observe_other_receiver(Sub, Some((14_255_000, true)));
    assert!(e.tx_allowed(), "control: turned back inside");
}

/// …nor does the one of a split ended at the radio, on SUB with MAIN outside.
#[test]
fn a_split_known_to_have_ended_is_not_taken_for_standing_after_a_lost_link() {
    let mut e = station("phone", 14.200, "USB");
    in_nexus_split(&mut e, 14.255, 14.255, true);
    e.observe_rig_receiver(Some(Sub));
    e.observe_rig_freq_after_vfo_select(14_255_000, false);
    e.observe_other_receiver(Main, Some((14_200_000, false)));
    assert!(!e.tx_allowed(), "scene: MAIN transmits, on 14.200");
    e.observe_other_receiver(Main, None);
    assert!(!e.tx_allowed(), "it could not be read");
    e.rig_receivers_unread();
    assert!(!e.tx_allowed(), "the link is lost");
    e.observe_rig_receiver(Some(Sub));
    assert!(!e.tx_allowed(), "…and back, MAIN not read yet");
}

/// ⛔ THE OTHER DIAL IS JUDGED WITH THE SHIFT THE RADIO STILL HOLDS TOO, not only with the one shown:
/// minus 600 kHz kept under a simplex on screen sends MAIN's 144.390 out on 143.790. The refusal
/// names the frequency that is outside.
#[test]
fn the_other_dial_is_judged_with_the_shift_the_radio_holds() {
    let mut e = station("phone", 14.250, "USB");
    e.repeater_tune(146.520, "simplex", 0, 0.0).unwrap();
    on_sub(&mut e, Some(144.390), false);
    assert!(e.tx_allowed(), "control: nothing else held");
    let holds = |e: &mut Engine, shifts_hz: Vec<Option<i64>>| {
        let shown = e.fm_repeater_config();
        e.observe_radio_holds(Some(RadioHolds {
            shown_dial_hz: 146_520_000,
            shown,
            dial_hz: 146_520_000,
            shifts_hz,
        }));
    };
    holds(&mut e, vec![Some(0), Some(-600_000)]);
    assert!(!e.tx_allowed(), "MAIN would go out on 143.790");
    let told = e.snapshot().radio.tx_other_dial.expect("a reason");
    assert_eq!(told.receiver, "main");
    assert!((told.mhz.unwrap() - 143.790).abs() < 1e-6, "{:?}", told.mhz);
    on_sub(&mut e, Some(145.390), false);
    assert!(e.tx_allowed(), "control: 144.790 is inside");
    on_sub(&mut e, Some(144.390), false);
    e.observe_radio_holds(None);
    assert!(e.tx_allowed(), "control: the radio took the simplex");
}
