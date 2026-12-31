//! ⛔ TX OFF DROPS A HELD PTT, AS STOP TX DOES (the operator's ruling, 2026-12-24). A press held
//! when TX goes off, whoever holds it and whatever turned TX off, is over: turning TX back on keys
//! nothing until PTT is let go and pressed again. TX On is a click on a button, and a microphone
//! must never go live from it.

use super::*;
use crate::remote_control::ptt_hold::PttHold;
use crate::remote_control::transmit::TransmitAuthority;
use tempo_net::tci::server::{KeyKind, Mic};
use tempo_net::tci::wire::Word;

const PROGRAM: u64 = 7;

/// Phone on 20 m with every privilege, TX on, and every road to PTT open.
fn phone() -> Engine {
    let mut e = Engine::new("K1ABC", "EN50", 0);
    e.set_license_class("extra");
    e.settings.cat_broker_ptt = true;
    e.settings.tci_server_tx = true;
    e.set_operating_mode("phone", false);
    e.set_frequency(14.250, "20m", "USB");
    e.tci_note_modulation(PROGRAM, &Word::new("usb").unwrap());
    e.set_remote_ptt_hold(PttHold::default());
    e.set_remote_mic_feed(crate::mic::MicFeed::default());
    let now = Instant::now();
    let presence = TransmitAuthority::default();
    let permit = presence.permit(now + std::time::Duration::from_secs(60));
    assert!(e.hold_remote_presence(permit.unwrap(), now));
    assert!(e.tx_enabled(), "premise: entering Phone arms TX");
    e
}

/// Whether anything holds PTT, its microphone over armed included.
fn held(e: &Engine) -> bool {
    e.manual_ptt() || e.mic_armed() || e.pc_mic_armed()
}

type Press = (&'static str, fn(&mut Engine));

/// Every press there is. The button, Space and Lock reach the engine as the one command.
const PRESSES: [Press; 5] = [
    ("the operator's PTT", |e| e.set_ptt(true)),
    ("a program's on the CAT port", |e| {
        e.broker_ptt(true);
    }),
    ("a TCI program's microphone key", |e| {
        let _ = e.tci_key(PROGRAM, KeyKind::Mic(Mic::Selected), false);
    }),
    ("Remote's PTT", |e| remote_press(e, "a")),
    ("the computer's microphone", |e| {
        e.settings.pc_mic = true;
        e.settings.pc_mic_device = "Desk microphone".into();
        e.set_ptt(true);
    }),
];

/// The page holds its PTT and the loop looks at it.
fn remote_press(e: &mut Engine, press: &str) {
    let now = Instant::now();
    e.remote_ptt_hold.clone().unwrap().hold(press, now);
    e.poll_remote_stream(now);
}

/// Every way TX goes off with a press held: the button, and Nexus by itself.
const OFFS: [Press; 3] = [
    ("TX Off", |e| e.set_tx_enabled_by_operator(false)),
    ("Disable Tx after sending 73", |e| e.set_tx_enabled(false)),
    ("the watchdog", |e| e.trip_tx_watchdog_for_test()),
];

/// ⭐ PTT held, TX off, TX on: nothing is held, at once or on a later tick, and a new press keys.
#[test]
fn a_press_held_when_tx_goes_off_does_not_come_back_with_tx_on() {
    let mut wrong = Vec::new();
    for (who, press) in PRESSES {
        for (how, off) in OFFS {
            let mut e = phone();
            press(&mut e);
            assert!(held(&e), "premise: {who} is held");
            off(&mut e);
            assert!(!e.tx_enabled(), "premise: {how} turned TX off");
            e.set_tx_enabled_by_operator(true);
            assert!(e.tx_enabled(), "premise: TX is on again");
            if held(&e) {
                wrong.push(format!("{who}, {how}"));
            }
            e.set_ptt(false);
            e.broker_ptt(false);
            e.tci_release(PROGRAM);
            e.set_tx_enabled_by_operator(true);
            if who.starts_with("Remote") {
                remote_press(&mut e, "a"); // the same press, still sent by the page
                assert!(!held(&e), "{who}, {how}: the old press armed again");
                remote_press(&mut e, "b");
            } else {
                press(&mut e);
            }
            assert!(held(&e), "{who}, {how}: a new press must key");
        }
    }
    assert!(wrong.is_empty(), "came back by themselves: {wrong:?}");
}

/// Leaving Phone turns TX off and coming back turns it on, with no button pressed: the same.
#[test]
fn a_press_held_through_another_screen_does_not_come_back_with_phone() {
    for (who, press) in PRESSES {
        let mut e = phone();
        press(&mut e);
        e.set_operating_mode("digital", false);
        assert!(!e.tx_enabled(), "premise: FT8 is entered with TX off");
        e.set_operating_mode("phone", false);
        assert!(e.tx_enabled(), "premise: Phone arms TX");
        assert!(!held(&e), "{who}: came back with Phone");
    }
}

/// A CW send turns TX on by itself, and brings no press back either.
#[test]
fn a_cw_send_that_turns_tx_on_brings_no_press_back() {
    let mut e = phone();
    e.set_ptt(true);
    e.trip_tx_watchdog_for_test();
    e.send_cw("TEST");
    assert!(e.tx_enabled(), "premise: the send turned TX on");
    assert!(!held(&e));
}

/// ⛔ A press made while TX is off is refused, and TX On does not bring it to life; nor a Remote
/// press the loop has not looked at yet when TX goes off, or comes on.
#[test]
fn a_press_made_while_tx_is_off_does_not_come_alive_with_tx_on() {
    for (who, press) in PRESSES {
        let mut e = phone();
        e.set_tx_enabled_by_operator(false);
        press(&mut e);
        assert!(!held(&e), "{who}: refused while TX is off");
        e.set_tx_enabled_by_operator(true);
        e.poll_remote_stream(Instant::now());
        assert!(!held(&e), "{who}: came alive with TX On");
    }
    for before in [true, false] {
        let mut e = phone();
        let hold = e.remote_ptt_hold.clone().unwrap();
        if before {
            hold.hold("a", Instant::now());
        }
        e.set_tx_enabled_by_operator(false);
        if !before {
            hold.hold("a", Instant::now());
        }
        e.set_tx_enabled_by_operator(true);
        e.poll_remote_stream(Instant::now());
        assert!(
            !held(&e),
            "a Remote press not looked at yet, before TX Off: {before}"
        );
    }
}

/// CONTROL: TX On while TX is already on (a screen re-asserting its section, a click on a station)
/// is no TX Off, and a held press goes on.
#[test]
fn tx_on_while_tx_is_on_drops_nothing() {
    for (who, press) in PRESSES {
        let mut e = phone();
        press(&mut e);
        e.set_tx_enabled_by_operator(true);
        e.set_operating_mode("phone", false);
        assert!(held(&e), "{who}: let go by a TX On that changed nothing");
        assert!(!e.ptt_dropped() && !e.ptt_must_be_pressed_again(), "{who}");
    }
}

/// The screen can say so: the press dropped under the operator's hand is known until they let go
/// or press again, for the button (Stop TX's too) and, once TX is on, for the line that says to
/// press again (TX Off's only: after Stop TX nothing is said, as ever).
#[test]
fn a_dropped_press_is_known_until_it_is_let_go() {
    let stop: Press = ("Stop TX", |e| e.halt_tx());
    for (how, off) in OFFS.into_iter().chain([stop]) {
        let says = how != "Stop TX";
        let mut e = phone();
        e.set_ptt(true);
        off(&mut e);
        e.set_tx_enabled(false);
        assert!(!e.ptt_must_be_pressed_again(), "{how}: TX is still off");
        e.set_tx_enabled_by_operator(true);
        assert!(e.ptt_dropped(), "{how}: dropped under the hand");
        assert_eq!(e.snapshot().radio.ptt_dropped, Some(true), "{how}");
        assert_eq!(e.ptt_must_be_pressed_again(), says, "{how}");
        e.set_ptt(false);
        assert!(
            !e.ptt_dropped() && !e.ptt_must_be_pressed_again(),
            "{how}: let go"
        );
        assert_eq!(e.snapshot().radio.ptt_dropped, None, "{how}: let go");
    }
    // Nobody's hand on it: nothing to let go of.
    let mut e = phone();
    e.set_ptt(true);
    e.set_ptt(false);
    e.set_tx_enabled_by_operator(false);
    e.set_tx_enabled_by_operator(true);
    assert!(!e.ptt_dropped());
}

/// TX Off drops the press there and then, not only when TX comes on again: nothing holds the
/// transmitter while TX is off.
#[test]
fn tx_off_itself_drops_the_press() {
    let mut e = phone();
    e.set_ptt(true);
    assert!(e.tx_owner().is_some(), "premise: the press holds it");
    e.set_tx_enabled_by_operator(false);
    assert!(e.ptt_dropped());
    assert!(e.tx_owner().is_none());
}

/// ⛔ TX Off still does not end a Tune, and a Tune on the air when TX comes on goes on.
#[test]
fn a_tune_rides_through_tx_off_and_tx_on() {
    let mut e = phone();
    e.set_tune(true);
    e.set_tx_enabled_by_operator(false);
    assert!(e.tuning(), "TX Off ended the tune");
    e.set_tx_enabled_by_operator(true);
    assert!(e.tuning(), "TX On ended the tune");
}
