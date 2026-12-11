//! APRS and a satellite pass held on the Satellites screen: opening APRS leaves the pass's
//! frequency alone, nothing is sent from a frequency that is not APRS's, and the ISS's second
//! (70 cm) channel.

use super::aprs_iss::IssSky;
use super::*;
use tempo_core::doppler::{DownlinkClass, Transponder};

const ISS_VHF: u64 = 145_825_000;
const ISS_UHF: u64 = 437_825_000;
const OWN: f64 = 144.390;

const APPROACHING: IssSky = IssSky::Up {
    range_rate_km_s: -6.0,
};

/// A Technician, CAT up and TX armed, on 2 m phone.
fn station() -> Engine {
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_license_class("technician");
    e.set_operating_mode("phone", false);
    e.set_frequency(146.52, "2m", "FM");
    e.cat_status.0 = Some(true);
    assert!(e.tx_enabled(), "precondition: TX is armed");
    e
}

/// The Satellites screen's pick of an FM channel `up`/`down`.
fn pick(e: &mut Engine, bird: &str, up: u64, down: u64) {
    e.hold_sat_transponder((bird.into(), 0, Transponder::channel(up, down)))
        .unwrap();
    e.sat_tune_nominal(DownlinkClass::Fm, 1_000_000);
    assert_eq!(e.settings().dial_hz(), down, "precondition: the pick tuned");
}

fn so50(e: &mut Engine) {
    pick(e, "SO-50|FM", 145_850_000, 436_795_000);
}

/// A pass held, then APRS opened with `OWN` as its channel.
fn pass_then_aprs(bird: &str, hz: u64) -> Engine {
    let mut e = station();
    pick(&mut e, bird, hz, hz);
    e.aprs_open(OWN).unwrap();
    e
}

/// The operator turns the radio's own knob to `hz`.
fn knob(e: &mut Engine, hz: u64) {
    e.rig_freq_read(hz);
    e.observe_rig_freq(hz);
    assert_eq!(
        e.settings().dial_hz(),
        hz,
        "precondition: the knob moved it"
    );
}

/// Two radios, on the first; the second's id too.
fn two_radios() -> (Engine, u32, u32) {
    let mut e = station();
    e.settings.ensure_radio_profiles();
    e.settings.sync_active_from_flat();
    let here = e.settings.active_radio;
    let other = e.add_radio();
    e.set_active_radio(here);
    (e, here, other)
}

/// Both Doppler drivers run through a whole pass: does the dial ever leave `hz`?
fn the_dial_parks(e: &mut Engine, hz: u64) {
    let t0 = Instant::now();
    for (i, rate) in [-6.0, -3.0, 0.5, 3.0, 6.0].into_iter().enumerate() {
        let i = i as u64;
        e.sat_doppler_tick(rate, 9_000_000 + i * 10_000, false);
        e.aprs_iss_tick(
            IssSky::Up {
                range_rate_km_s: rate,
            },
            t0 + Duration::from_secs(10 * (i + 1)),
            false,
        );
        assert_eq!(e.settings().dial_hz(), hz, "moved at {rate} km/s");
    }
}

fn beacon(e: &mut Engine) -> Result<(), String> {
    e.aprs_beacon(41.9, -87.6, '/', '>', "test", &[])
}

/// Neither the operator's packet nor an automatic ack leaves the station from here.
fn nothing_keys(e: &mut Engine) {
    assert_eq!(beacon(e), Err(APRS_REFUSED_PASS.to_string()));
    assert!(e.aprs_send_message("N0CALL-7", "hello").is_err());
    e.set_aprs_arm(AprsArm::Explicit);
    e.aprs_auto_ack("N0CALL-7", "W9XYZ", "042");
    assert!(e.aprs_tx_queue.is_empty(), "a frame was queued");
    assert!(e.poll_aprs_tx().is_none());
}

/// Control: the same two sends do key.
fn both_key(e: &mut Engine) {
    beacon(e).unwrap();
    e.set_aprs_arm(AprsArm::Explicit);
    e.aprs_auto_ack("N0CALL-7", "W9XYZ", "042");
    assert_eq!(e.aprs_tx_queue.len(), 2);
    assert!(e.poll_aprs_tx().is_some());
    e.aprs_tx_queue.clear();
}

/// The report: a pass armed on 437.825, APRS opened, and the radio went to the local channel.
#[test]
fn opening_aprs_leaves_a_held_pass_where_it_is() {
    for hz in [ISS_VHF, ISS_UHF] {
        let mut e = pass_then_aprs("ISS|packet", hz);
        assert_eq!(e.settings().dial_hz(), hz, "opening APRS moved the radio");
        assert!(e.sat_dial_owner().is_some(), "the hold stays");
        the_dial_parks(&mut e, hz);
        nothing_keys(&mut e);
        // Leaving for another screen and coming back is no different.
        e.set_operating_mode("phone", true);
        assert_eq!(e.settings().dial_hz(), hz);
        e.aprs_open(OWN).unwrap();
        assert_eq!(e.settings().dial_hz(), hz);
        nothing_keys(&mut e);
    }
}

/// With nothing held, or with a hold that tuned nothing or was tuned away from, opening APRS
/// tunes to its channel as it always has.
#[test]
fn opening_aprs_with_no_pass_on_the_dial_tunes_its_channel() {
    let mut e = station();
    e.aprs_open(OWN).unwrap();
    assert_eq!(e.settings().dial_hz(), 144_390_000);
    both_key(&mut e);

    let mut e = station();
    e.settings.sat_doppler_off = true;
    e.hold_sat_transponder((
        "ISS|packet".into(),
        0,
        Transponder::channel(ISS_UHF, ISS_UHF),
    ))
    .unwrap();
    e.sat_tune_nominal(DownlinkClass::Fm, 1_000_000);
    e.aprs_open(OWN).unwrap();
    assert_eq!(e.settings().dial_hz(), 144_390_000);

    let mut e = station();
    pick(&mut e, "ISS|packet", ISS_UHF, ISS_UHF);
    e.set_frequency(146.52, "2m", "FM");
    e.aprs_open(OWN).unwrap();
    assert_eq!(e.settings().dial_hz(), 144_390_000);
}

/// A linear bird is a pass like any other: its dial, its sideband and its hold stay.
#[test]
fn opening_aprs_leaves_a_linear_pass_alone() {
    let mut e = station();
    e.set_sat_transponder(Some((
        "RS-44|linear".into(),
        0,
        Transponder {
            uplink_centre_hz: 145_965_000,
            downlink_centre_hz: 435_640_000,
            invert: true,
            half_width_hz: 30_000,
        },
    )));
    e.sat_tune_nominal(DownlinkClass::Usb, 1_000_000);
    let mode = e.rig_mode_effective();
    e.aprs_open(OWN).unwrap();
    assert_eq!(e.settings().dial_hz(), 435_640_000);
    assert_eq!(e.rig_mode_effective(), mode);
    nothing_keys(&mut e);
}

/// When the pass is on the channel APRS is set to, APRS works it there as ever: FM simplex with
/// no tone, the dial parked for the whole pass, and packets go out.
#[test]
fn a_pass_on_the_aprs_channel_is_worked_there() {
    for hz in [ISS_VHF, ISS_UHF] {
        let mut e = station();
        pick(&mut e, "ISS|packet", hz, hz);
        for _ in 0..2 {
            e.aprs_open(hz as f64 / 1e6).unwrap();
            assert_eq!(e.settings().dial_hz(), hz);
            assert!(e.sat_dial_owner().is_some(), "the hold stays");
            assert_eq!(e.rig_mode_effective(), "FM");
            assert_eq!(e.fm_repeater_config(), ("simplex".to_string(), 0, 0.0));
            the_dial_parks(&mut e, hz);
        }
        both_key(&mut e);
        // Released after the bird sets: still on the channel, so it still sends there.
        e.set_sat_transponder(None);
        e.aprs_iss_tick(
            IssSky::BelowHorizon,
            Instant::now() + Duration::from_secs(99),
            false,
        );
        assert_eq!(e.settings().dial_hz(), hz);
        both_key(&mut e);
    }
}

/// The routing is not asked on the way in: the radio the pass is on keeps it, each time APRS is
/// opened. Control: with no pass held the same station hands APRS to its FM radio.
#[test]
fn opening_aprs_never_hands_a_held_pass_to_another_radio() {
    let route = |e: &mut Engine, fm: u32| {
        e.set_routing_rules(vec![crate::settings::RoutingRule {
            bands: vec!["2m".into(), "70cm".into()],
            mode: Some(crate::settings::RouteMode::Fm),
            context: None,
            radio: fm,
        }])
    };
    let (mut e, here, fm) = two_radios();
    pick(&mut e, "ISS|packet", ISS_VHF, ISS_VHF);
    route(&mut e, fm);
    for _ in 0..2 {
        e.aprs_open(145.825).unwrap();
        assert_eq!(e.settings().active_radio, here);
    }
    let (mut e, _, fm) = two_radios();
    route(&mut e, fm);
    e.aprs_open(145.825).unwrap();
    assert_eq!(e.settings().active_radio, fm, "control");
}

/// SO-50 held: APRS takes nothing of it over and sends nothing on it, not after its own Re-tune
/// (the pass takes the dial back), and not after the pass is released.
#[test]
fn nothing_is_sent_on_another_birds_frequency() {
    let mut e = station();
    so50(&mut e);
    e.aprs_open(OWN).unwrap();
    assert_eq!(e.settings().dial_hz(), 436_795_000);
    assert!(!e.aprs_fm);
    assert_eq!(e.fm_repeater_config().2, 67.0, "the bird's own tone stays");
    nothing_keys(&mut e);
    // Re-tune: on its channel it sends…
    e.aprs_tune(OWN).unwrap();
    both_key(&mut e);
    // …until the pass takes the dial back, with a frame already queued.
    beacon(&mut e).unwrap();
    assert!(e.sat_doppler_tick(-6.0, 9_000_000, false).is_some());
    assert!(e.settings().dial_hz() > 436_000_000, "precondition");
    assert!(e.poll_aprs_tx().is_none(), "keyed on the bird");
    assert_eq!(e.aprs_tx_notice(), Some(APRS_REFUSED_PASS));
    nothing_keys(&mut e);
    e.set_sat_transponder(None);
    nothing_keys(&mut e);
    e.aprs_tune(OWN).unwrap();
    both_key(&mut e);
}

/// A decoder left armed by the operator, away from the APRS screen, acks nothing on a bird.
#[test]
fn an_armed_decoder_acks_nothing_on_a_bird_picked_later() {
    let mut e = station();
    e.aprs_tune(OWN).unwrap();
    both_key(&mut e);
    so50(&mut e);
    nothing_keys(&mut e);
}

/// A packet waiting when the operator picks another bird on the same band is dropped, never sent
/// there.
#[test]
fn a_waiting_packet_does_not_key_on_another_bird() {
    let mut e = station();
    e.aprs_tune(437.825).unwrap();
    beacon(&mut e).unwrap();
    so50(&mut e);
    assert_eq!(e.aprs_tx_queue.len(), 1, "precondition: it still waits");
    assert!(e.poll_aprs_tx().is_none());
    assert!(e.aprs_tx_queue.is_empty());
    assert_eq!(e.aprs_tx_notice(), Some(APRS_REFUSED_PASS));
}

/// A pass that ends by itself, or is released part-way, leaves the radio where it is and sends
/// nothing from there until APRS is tuned; opening APRS again tunes it.
#[test]
fn after_the_pass_nothing_is_sent_until_aprs_is_tuned() {
    for engaged in [false, true] {
        let mut e = station();
        pick(&mut e, "ISS|packet", ISS_UHF, ISS_UHF);
        e.set_sat_pass_engaged(engaged);
        e.aprs_open(OWN).unwrap();
        e.sat_doppler_tick(-6.0, 9_000_000, false);
        e.set_sat_transponder(None);
        assert_eq!(e.settings().dial_hz(), ISS_UHF, "a release moves nothing");
        nothing_keys(&mut e);
        e.aprs_open(OWN).unwrap();
        assert_eq!(e.settings().dial_hz(), 144_390_000);
        both_key(&mut e);
    }
}

/// The operator's own pick of a channel still tunes mid-pass, and opening APRS again keeps it.
#[test]
fn picking_another_channel_mid_pass_tunes_it() {
    let mut e = pass_then_aprs("ISS|packet", ISS_UHF);
    e.aprs_tune(OWN).unwrap();
    the_dial_parks(&mut e, 144_390_000);
    e.aprs_open(OWN).unwrap();
    assert_eq!(e.settings().dial_hz(), 144_390_000);
    both_key(&mut e);
    // …and the pass's own channel, picked on APRS, sends there.
    let mut e = pass_then_aprs("ISS|packet", ISS_UHF);
    nothing_keys(&mut e);
    e.aprs_tune(437.825).unwrap();
    both_key(&mut e);
}

/// Another packet bird on 145.825 gets no correction from the ISS's geometry.
#[test]
fn another_bird_on_145_825_is_not_steered_by_the_iss() {
    let mut e = station();
    pick(&mut e, "NO-84|Mode V APRS", ISS_VHF, ISS_VHF);
    e.aprs_open(145.825).unwrap();
    the_dial_parks(&mut e, ISS_VHF);
    assert_eq!(e.aprs_iss_doppler().unwrap().why_off, Some("satTracker"));
}

/// Leaving APRS mid-pass, for any section, and releasing the pass there: the radio is on the
/// channel itself, never left shifted.
#[test]
fn leaving_aprs_mid_pass_leaves_the_dial_on_the_channel() {
    for hz in [ISS_VHF, ISS_UHF] {
        for mode in ["phone", "digital", "cw"] {
            for follow in [false, true] {
                let mut e = station();
                pick(&mut e, "ISS|packet", hz, hz);
                e.aprs_open(hz as f64 / 1e6).unwrap();
                the_dial_parks(&mut e, hz);
                e.set_operating_mode(mode, follow);
                the_dial_parks(&mut e, hz);
                e.set_sat_transponder(None);
                assert_eq!(e.settings().dial_hz(), hz, "{mode} {follow}");
            }
        }
    }
}

/// The ISS's 70 cm channel is FM simplex on 70 cm, at the published frequency for the whole pass:
/// the 2 m channel's Doppler correction does not reach it. Control: 145.825 is corrected.
#[test]
fn the_uhf_channel_is_fm_simplex_and_never_steered() {
    let mut e = station();
    e.settings.rptr_shift = "minus".into();
    e.aprs_tune(437.825).unwrap();
    assert_eq!(e.settings().band, "70cm");
    assert_eq!(e.rig_mode_effective(), "FM");
    assert_eq!(e.fm_repeater_config(), ("simplex".to_string(), 0, 0.0));
    assert_eq!(
        e.route_mode("70cm", 437.825),
        crate::settings::RouteMode::Fm
    );
    the_dial_parks(&mut e, ISS_UHF);
    assert!(e.aprs_iss_doppler().is_none());
    both_key(&mut e);
    e.set_operating_mode("phone", false);
    assert_eq!(e.settings().dial_hz(), ISS_UHF);
    e.aprs_tune(145.825).unwrap();
    assert!(e.aprs_iss_tick(APPROACHING, Instant::now() + Duration::from_secs(99), false));
}

/// APRS-FM holds on the band APRS was put on alone: a knob QSY off 70 cm leaves it behind.
#[test]
fn uhf_aprs_fm_does_not_follow_the_knob_off_70_cm() {
    let mut e = station();
    e.aprs_tune(437.825).unwrap();
    e.observe_rig_freq(144_200_000);
    assert_eq!(e.settings().band, "2m");
    assert_ne!(e.rig_mode_effective(), "FM");
    assert_ne!(e.route_mode("2m", 144.2), crate::settings::RouteMode::Fm);
}

/// The gates at the key judge 70 cm as they judge 2 m: a Novice has no 70 cm, TX off refuses.
#[test]
fn the_uhf_channel_is_held_to_the_licence_and_the_tx_latch() {
    let mut e = station();
    e.aprs_tune(437.825).unwrap();
    assert!(e.tx_allowed(), "a Technician has 70 cm");
    assert!(e.set_license_class("novice"));
    assert!(beacon(&mut e).is_err(), "a Novice beaconed on 70 cm");
    e.set_license_class("technician");
    e.set_tx_enabled(false);
    assert!(beacon(&mut e).is_err());
    assert!(!e.tx_enabled(), "nothing here arms TX");
}

/// A radio with no 70 cm refuses 437.825 and says which kind of radio it takes.
#[test]
fn the_uhf_channel_is_refused_on_a_radio_without_70_cm() {
    let mut e = station();
    e.rig_rx_ranges = Some(vec![(144_000_000, 148_000_000)]);
    let refused = e.aprs_tune(437.825).unwrap_err();
    assert!(refused.contains("UHF"), "{refused}");
    assert_eq!(e.settings().dial_hz(), 146_520_000);
}

/// Turning the radio's own knob well away from a held pass is tuning away from it: opening APRS
/// then tunes to its channel. A nudge is not, and the pass keeps the radio.
#[test]
fn turning_the_knob_well_away_from_a_pass_lets_aprs_tune() {
    for away in [7_100_000, 144_200_000, ISS_VHF + 26_000] {
        let mut e = station();
        pick(&mut e, "ISS|packet", ISS_VHF, ISS_VHF);
        knob(&mut e, away);
        e.aprs_open(OWN).unwrap();
        assert_eq!(e.settings().dial_hz(), 144_390_000, "from {away}");
        both_key(&mut e);
    }
    let mut e = station();
    pick(&mut e, "ISS|packet", ISS_UHF, ISS_UHF);
    knob(&mut e, ISS_UHF + 10_000);
    e.aprs_open(OWN).unwrap();
    assert_eq!(e.settings().dial_hz(), ISS_UHF + 10_000);
    nothing_keys(&mut e);
}

/// With the pass released and APRS still open, the knob turned well away ends the refusal: APRS
/// sends where it is, as it does with no pass. Nudges off another bird, however many, do not.
#[test]
fn turning_the_knob_away_after_a_pass_ends_the_refusal() {
    let mut e = station();
    pick(&mut e, "SO-50|FM", 145_850_000, 436_795_000);
    e.aprs_open(OWN).unwrap();
    e.set_sat_transponder(None);
    for nudge in [436_785_000, 436_805_000, 436_815_000] {
        knob(&mut e, nudge);
        nothing_keys(&mut e);
    }
    knob(&mut e, 145_825_000);
    both_key(&mut e);

    // A fast spin read in small steps is the same knob: it is judged from where the pass was.
    let mut e = station();
    so50(&mut e);
    e.set_sat_transponder(None);
    for step in 1..=3 {
        knob(&mut e, 436_795_000 + step * 10_000);
    }
    both_key(&mut e);
}

/// A linear pass tuned across its passband is still that pass: the knob is judged from where it
/// was last tuned there, so a nudge after release reopens nothing.
#[test]
fn a_nudge_after_a_linear_pass_worked_off_centre_reopens_nothing() {
    let mut e = station();
    e.set_sat_transponder(Some((
        "RS-44|linear".into(),
        0,
        Transponder {
            uplink_centre_hz: 145_965_000,
            downlink_centre_hz: 435_640_000,
            invert: true,
            half_width_hz: 30_000,
        },
    )));
    e.sat_tune_nominal(DownlinkClass::Usb, 1_000_000);
    e.sat_doppler_tick(0.0, 2_000_000, false);
    knob(&mut e, 435_668_000);
    e.set_sat_transponder(None);
    knob(&mut e, 435_669_000);
    nothing_keys(&mut e);
}

/// The "uplink only" mapping moves the transmit split and never the dial. The split outlives the
/// pass, so nothing is sent with it on the bird's uplink, though the dial is on the APRS channel.
#[test]
fn nothing_is_sent_on_the_uplink_an_uplink_only_pass_left() {
    let uplink_only = || {
        let mut e = station();
        e.settings.sat_vfo_map = crate::settings::SatVfoMap::UplinkOnly;
        e.settings.sat_uplink_radios = Some(vec![e.settings.active_radio]);
        e.hold_sat_transponder((
            "SO-50|FM".into(),
            0,
            Transponder::channel(145_850_000, 436_795_000),
        ))
        .unwrap();
        e
    };
    let left_split = |e: &mut Engine| {
        assert_eq!(e.settings().dial_hz(), 144_390_000, "precondition");
        assert!(e.split_tx_mhz.is_some_and(|tx| tx > 145.8), "precondition");
        nothing_keys(e);
        e.set_sat_transponder(None);
        assert!(e.split_tx_mhz.is_some(), "precondition: the split stays");
        nothing_keys(e);
        e.aprs_tune(OWN).unwrap();
        both_key(e);
    };
    // Put there by the pick…
    let mut e = uplink_only();
    e.set_frequency(OWN, "2m", "FM");
    e.sat_tune_nominal(DownlinkClass::Fm, 1_000_000);
    e.aprs_channel_hz = Some(144_390_000);
    left_split(&mut e);
    // …and by a Doppler step, after APRS's own tune had cleared it.
    let mut e = uplink_only();
    e.aprs_tune(OWN).unwrap();
    assert!(e.sat_doppler_tick(-6.0, 9_000_000, false).is_some());
    left_split(&mut e);
}

/// Going to another radio and back finds the first where the pass left it. The other radio, where
/// no pass put it, is free.
#[test]
fn another_radio_and_back_is_still_where_the_pass_left_it() {
    let (mut e, here, other) = two_radios();
    so50(&mut e);
    e.aprs_open(OWN).unwrap();
    e.set_sat_transponder(None);
    e.set_active_radio(other);
    e.aprs_tune(OWN).unwrap();
    both_key(&mut e);
    e.set_active_radio(here);
    assert_eq!(e.settings().dial_hz(), 436_795_000, "precondition");
    nothing_keys(&mut e);
    e.aprs_tune(OWN).unwrap();
    both_key(&mut e);

    // Held: the other radio was not put anywhere by the pass, so opening APRS there tunes it.
    let (mut e, here, other) = two_radios();
    so50(&mut e);
    e.set_active_radio(other);
    e.aprs_open(OWN).unwrap();
    assert_eq!(e.settings().active_radio, other);
    assert_eq!(e.settings().dial_hz(), 144_390_000);
    e.set_active_radio(here);
    e.aprs_open(OWN).unwrap();
    assert_eq!(e.settings().dial_hz(), 436_795_000);
}

/// What counts as on the channel: 5 kHz on 2 m, and 12 kHz on 70 cm, where a pass followed by hand
/// sits up to about 11 kHz off the published frequency.
#[test]
fn a_pass_followed_by_hand_is_still_on_its_channel() {
    for (hz, on, off) in [(ISS_VHF, 5_000, 5_100), (ISS_UHF, 11_900, 12_100)] {
        let mut e = station();
        pick(&mut e, "ISS|packet", hz, hz);
        e.aprs_open(hz as f64 / 1e6).unwrap();
        knob(&mut e, hz + on);
        both_key(&mut e);
        knob(&mut e, hz - off);
        nothing_keys(&mut e);
    }
}
