//! Back on a radio that was left with XIT on, Nexus only remembers that XIT: the radio may have lost it.
//! Until it has taken one again, transmit is open only where every offset it may have is legal. A
//! General on 20 m phone, USB: the carrier may stand on 14.225 to about 14.347.
use super::*;
use crate::settings::RoutingRule;
use XitAnswer::{Lost, Refused, Taken};

/// Three radios, the first in use on `dial`. Pegged: only the operator changes radio.
fn station(dial: f64) -> (Engine, [u32; 3]) {
    let mut e = Engine::new("W9XYZ", "EN37", 0);
    e.settings.ensure_radio_profiles();
    let mut ids = [0; 3];
    for (i, model) in [1042, 3073, 1035].into_iter().enumerate() {
        if i > 0 {
            ids[i] = e.add_radio();
            e.set_active_radio(ids[i]);
        }
        e.settings.rig_model = model;
        e.settings.sync_active_from_flat();
    }
    e.set_radio_pegged(true);
    e.set_active_radio(0);
    e.set_license_class("general");
    e.set_operating_mode("phone", true);
    e.set_frequency(dial, "20m", "USB");
    (e, ids)
}

fn xit(e: &mut Engine, hz: i32, answer: XitAnswer) {
    e.request_xit(hz);
    assert_eq!(e.take_xit_apply(), Some(hz), "scene");
    e.xit_written(hz, answer);
}

fn away_and_back(e: &mut Engine, by: u32) {
    let home = e.settings.active_radio;
    e.set_active_radio(by);
    assert_eq!(e.settings.active_radio, by, "scene");
    e.set_active_radio(home);
    assert_eq!(e.settings.active_radio, home, "scene");
}

/// Does transmit open, and is the lock told as the remembered XIT's?
fn says(e: &mut Engine) -> (bool, bool) {
    let r = e.snapshot().radio;
    let told = e.other_dial_lock_text().as_deref() == Some(REMEMBERED_XIT_LOCKED);
    assert_eq!(
        told, r.tx_xit_remembered,
        "the screen and a press say one thing"
    );
    assert_eq!(e.tx_allowed(), r.tx_allowed);
    (r.tx_allowed, told)
}
const OPEN: (bool, bool) = (true, false);
/// Locked, and the words are the licence's for the frequency shown.
const OUTSIDE: (bool, bool) = (false, false);
const REMEMBERED: (bool, bool) = (false, true);

#[test]
fn an_xit_the_radio_may_have_lost_does_not_open_transmit() {
    let (mut e, ids) = station(14.223);
    assert_eq!(says(&mut e), OUTSIDE, "scene: 14.223");
    xit(&mut e, 3_000, Taken);
    assert_eq!(says(&mut e), OPEN, "14.226, and the radio said so");
    away_and_back(&mut e, ids[1]);
    assert_eq!(e.snapshot().radio.xit_hz, 3_000);
    assert_eq!(says(&mut e), REMEMBERED);
    // A press opens it when the radio has taken it, and not before.
    e.request_xit(3_010);
    assert_eq!(says(&mut e), REMEMBERED, "asked for");
    assert_eq!(e.take_xit_apply(), Some(3_010));
    assert_eq!(says(&mut e), REMEMBERED, "on its way");
    e.xit_written(3_010, Lost);
    assert_eq!(says(&mut e), REMEMBERED, "no answer");
    xit(&mut e, 3_020, Refused);
    assert_eq!(says(&mut e), REMEMBERED, "refused");
    xit(&mut e, 3_020, Taken);
    assert_eq!(says(&mut e), OPEN);
    // Off, the dial shown is the reason.
    away_and_back(&mut e, ids[1]);
    xit(&mut e, 0, Taken);
    assert_eq!(says(&mut e), OUTSIDE);
}

#[test]
fn an_xit_that_leads_out_locks_until_the_radio_has_turned_it_off() {
    let (mut e, ids) = station(14.346);
    xit(&mut e, 5_000, Taken);
    away_and_back(&mut e, ids[1]);
    assert_eq!(says(&mut e), OUTSIDE, "14.351 is what is shown");
    e.request_xit(0);
    assert_eq!(says(&mut e), REMEMBERED, "it may still have it");
    assert_eq!(e.take_xit_apply(), Some(0));
    e.xit_written(0, Refused);
    assert_eq!(e.snapshot().radio.xit_hz, 5_000, "it still has it");
    assert_eq!(says(&mut e), OUTSIDE, "and 14.351 is what is shown again");
    xit(&mut e, 0, Taken);
    assert_eq!(says(&mut e), OPEN);
}

/// Two writes nobody answered: the radio may have either, or what it had before them.
#[test]
fn every_xit_it_may_have_is_judged() {
    for (first, second, third) in [(5_000, 100, 200), (100, 5_000, 200), (100, 200, 5_000)] {
        let (mut e, ids) = station(14.346);
        xit(&mut e, first, Taken);
        xit(&mut e, second, Lost);
        xit(&mut e, third, Lost);
        away_and_back(&mut e, ids[1]);
        assert_eq!(e.snapshot().radio.xit_hz, third, "the one last sent");
        assert!(!says(&mut e).0, "{first} {second} {third}");
        away_and_back(&mut e, ids[2]);
        assert!(!says(&mut e).0, "and again");
        xit(&mut e, 100, Taken);
        assert_eq!(says(&mut e), OPEN);
    }
}

#[test]
fn where_every_offset_is_legal_nothing_locks() {
    let (mut e, ids) = station(14.250);
    xit(&mut e, 5_000, Taken);
    away_and_back(&mut e, ids[1]);
    assert_eq!(says(&mut e), OPEN);
    e.set_frequency(14.223, "20m", "USB");
    assert_eq!(says(&mut e), REMEMBERED, "tuned to the edge");
    e.set_frequency(14.250, "20m", "USB");
    assert_eq!(says(&mut e), OPEN, "and away again");
}

/// ⛔ Every other station keys as it did: no change of radio, RIT alone, a radio with no XIT, and one
/// that has never taken an XIT.
#[test]
fn a_radio_that_is_not_left_with_xit_is_judged_as_before() {
    let (mut e, ids) = station(14.223);
    for answer in [Taken, Lost, Refused] {
        xit(&mut e, 3_000, answer);
        assert_eq!(says(&mut e), OPEN, "no change of radio: {answer:?}");
    }
    let (mut e, _) = station(14.225);
    e.request_rit(-3_000);
    assert_eq!(e.take_rit_apply(), Some(-3_000));
    away_and_back(&mut e, ids[1]);
    assert_eq!(e.snapshot().radio.rit_hz, -3_000);
    assert_eq!(says(&mut e), OPEN, "RIT moves no transmitter");

    // It refuses XIT: it is shown without, and a press after that is as with one radio.
    let (mut e, _) = station(14.346);
    xit(&mut e, 5_000, Refused);
    away_and_back(&mut e, ids[1]);
    assert_eq!(e.snapshot().radio.xit_hz, 0);
    assert_eq!(says(&mut e), OPEN);
    xit(&mut e, 100, Lost);
    assert_eq!(says(&mut e), OPEN);

    // An IC-9700 has none, and OmniRig cannot set one: neither can have what is remembered.
    let (mut e, _) = station(14.225);
    e.settings.rig_model = 3081;
    e.settings.sync_active_from_flat();
    e.request_xit(-3_000);
    assert_eq!(e.take_xit_apply(), None);
    away_and_back(&mut e, ids[1]);
    assert_eq!(says(&mut e), OPEN);
    let (mut e, _) = station(14.346);
    xit(&mut e, 5_000, Taken);
    away_and_back(&mut e, ids[1]);
    assert_eq!(says(&mut e), OUTSIDE, "control");
    e.settings.rig_conn = "omnirig".into();
    assert!(!e.xit_supported(), "scene");
    assert_eq!(says(&mut e), OPEN);
    let (mut e, _) = station(14.228);
    xit(&mut e, 5_000, Taken);
    away_and_back(&mut e, ids[1]);
    e.settings.rig_conn = "omnirig".into();
    assert_eq!(
        says(&mut e),
        OPEN,
        "5 kHz below the dial is no offset it may have"
    );
}

/// Each radio its own: an answer of one says nothing of another.
#[test]
fn three_radios_each_remember_their_own() {
    let (mut e, ids) = station(14.223);
    xit(&mut e, 3_000, Taken);
    for id in &ids[1..] {
        e.set_active_radio(*id);
        e.set_operating_mode("phone", true);
        e.set_frequency(14.223, "20m", "USB");
        assert_eq!(says(&mut e), OUTSIDE);
        xit(&mut e, 4_000, Taken);
        assert_eq!(says(&mut e), OPEN);
    }
    for id in ids {
        e.set_active_radio(id);
        e.set_frequency(14.223, "20m", "USB");
        assert_eq!(says(&mut e), REMEMBERED, "radio {id}");
        xit(&mut e, 3_500, Taken);
        assert_eq!(says(&mut e), OPEN, "radio {id}");
    }
}

/// Under split the XIT rides the split's dial, and the one shown there may be gone too.
#[test]
fn a_split_is_judged_with_every_xit_it_may_have() {
    let (mut e, ids) = station(14.250);
    xit(&mut e, 5_000, Taken);
    away_and_back(&mut e, ids[1]);
    let split = |e: &mut Engine| {
        e.request_split(Some(14.346));
        assert_eq!(e.take_split_request(), Some(Some(14.346)));
        e.rig_split_applied(14_346_000);
    };
    split(&mut e);
    assert!(!e.tx_allowed(), "14.351");
    e.request_xit(0);
    assert_eq!(says(&mut e), REMEMBERED, "it may still have it");
    assert_eq!(e.take_xit_apply(), Some(0));
    e.xit_written(0, Taken);
    assert_eq!(says(&mut e), OPEN);
}

/// The other receiver's dial, which the radio may transmit on, with every XIT it may have.
#[test]
fn the_other_dial_is_judged_with_every_xit_it_may_have() {
    use crate::dualrx::ReceiverId::{Main, Sub};
    let (mut e, ids) = station(14.250);
    xit(&mut e, 5_000, Taken);
    away_and_back(&mut e, ids[1]);
    e.observe_rig_receiver(Some(Sub));
    e.observe_other_receiver(Main, Some((14_346_000, false)));
    e.request_xit(0);
    assert_eq!(says(&mut e), REMEMBERED, "MAIN with the XIT: 14.351");
    assert_eq!(e.take_xit_apply(), Some(0));
    e.xit_written(0, Taken);
    assert_eq!(says(&mut e), OPEN);
}

/// A VFO the radio has not confirmed is told first: the frequency itself is not known then.
#[test]
fn the_vfo_lock_is_told_ahead_of_it() {
    let (mut e, ids) = station(14.223);
    xit(&mut e, 3_000, Taken);
    away_and_back(&mut e, ids[1]);
    e.request_vfo(true);
    assert_eq!(e.other_dial_lock_text().as_deref(), Some(VFO_B_LOCKED));
    let r = e.snapshot().radio;
    assert!(r.tx_vfo_b_unconfirmed && !r.tx_xit_remembered);
}

/// A satellite whose uplink is not on the radio is told first too: the XIT opens nothing there. Back on
/// a radio left with both, the uplink is asked for again, and with it on the radio the XIT is judged
/// from it.
#[test]
fn a_satellite_s_missing_uplink_is_told_ahead_of_it() {
    let bird = tempo_core::doppler::Transponder::channel(145_900_000, 144_098_000);
    let (mut e, ids) = station(14.250);
    e.confirm_sat_uplink(None, Some(crate::settings::SatVfoMap::ADownBUp));
    e.set_frequency(144.098, "2m", "USB");
    xit(&mut e, 3_000, Taken);
    assert_eq!(says(&mut e), OPEN, "scene: 144.101");
    away_and_back(&mut e, ids[1]);
    assert_eq!(says(&mut e), REMEMBERED, "scene");
    let missing = |e: &mut Engine, when: &str| {
        assert_eq!(
            e.other_dial_lock_text().as_deref(),
            Some(SAT_UPLINK_LOCKED),
            "{when}"
        );
        let r = e.snapshot().radio;
        assert!(
            r.tx_sat_uplink_missing && !r.tx_xit_remembered && !r.tx_allowed,
            "{when}"
        );
    };
    let takes = |e: &mut Engine| {
        while let Some(asked) = e.take_split_request() {
            match asked {
                Some(mhz) => e.rig_split_applied((mhz * 1e6).round() as u64),
                None => e.rig_split_cleared(),
            }
        }
    };
    e.set_sat_transponder(Some(("BIRD|t".into(), 0, bird)));
    e.sat_tune_nominal(tempo_core::doppler::DownlinkClass::Usb, 1_000);
    missing(&mut e, "picked");
    takes(&mut e);
    assert_eq!(e.standing_split().map(|s| s.0), Some(145_900_000));
    assert_eq!(says(&mut e), OPEN, "145.900 and 145.903");
    away_and_back(&mut e, ids[1]);
    missing(&mut e, "back on it");
    takes(&mut e);
    assert_eq!(e.standing_split().map(|s| s.0), Some(145_900_000));
    assert_eq!(says(&mut e), OPEN, "back on it, with its uplink");
    // SPLIT off: on the downlink the XIT in doubt would refuse the over by itself.
    e.request_operator_split(None).unwrap();
    takes(&mut e);
    assert_eq!(e.standing_split(), None, "scene");
    missing(&mut e, "SPLIT off");
    e.set_sat_transponder(None);
    assert_eq!(says(&mut e), REMEMBERED, "let go: now it is the XIT's word");
}

fn rule(e: &mut Engine, band: &str, radio: u32) {
    e.set_routing_rules(vec![RoutingRule {
        bands: vec![band.into()],
        mode: None,
        context: None,
        radio,
    }]);
}

/// A rule that changes radio by itself, and back.
#[test]
fn a_rule_that_changes_radio_remembers_it_too() {
    let (mut e, ids) = station(14.223);
    e.set_radio_pegged(false);
    rule(&mut e, "15m", ids[1]);
    xit(&mut e, 3_000, Taken);
    e.set_frequency(21.300, "15m", "USB");
    assert_eq!(e.settings.active_radio, ids[1], "scene: the rule");
    rule(&mut e, "20m", ids[0]);
    e.set_frequency(14.223, "20m", "USB");
    assert_eq!(e.settings.active_radio, ids[0], "scene: the rule");
    assert_eq!(says(&mut e), REMEMBERED);
}

/// The other roads that key, or that say why not.
#[test]
fn a_send_is_refused_in_the_same_words() {
    let (mut e, ids) = station(14.223);
    xit(&mut e, 3_000, Taken);
    e.set_tx_enabled(true);
    e.set_tune(true);
    assert!(e.tuning(), "control: 14.226");
    e.set_tune(false);
    away_and_back(&mut e, ids[1]);
    e.set_tx_enabled(true);
    e.set_tune(true);
    assert!(!e.tuning());
    e.set_ptt(true);
    assert!(!e.manual_ptt());
    assert_eq!(e.refused_dial_words("usual"), REFUSED_REMEMBERED_XIT);
    let said = e.send_voice(vec![0.1; 4800]).expect_err("not a key");
    assert!(said.contains("XIT"), "{said}");
}
