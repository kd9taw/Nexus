//! A satellite that only sends (a weather satellite's pictures on 137 MHz): picking it moves the
//! receiver, asks for nothing of a transmission, shuts every key for as long as it is picked, and
//! leaves nothing behind.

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
        // As the command says it, from the satellite's transmitters.
        receive_only: label.starts_with("METEOR"),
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

/// Picked, with the dial left where it is: what is shut is shut for the pick, not for the frequency.
fn hold(e: &mut Engine) {
    e.set_sat_transponder(Some(("METEOR M2-4|LRPT".into(), 0, METEOR)));
    e.set_sat_receive_only(true);
}

/// The lock, and its own words everywhere the engine says them.
#[track_caller]
fn shut_for_it(e: &Engine, what: &str) {
    let radio = e.snapshot().radio;
    assert!(!e.tx_allowed() && !radio.tx_allowed, "{what}");
    assert!(radio.tx_sat_receive_only, "{what}");
    assert!(radio.tx_refusal.is_none(), "{what}: not the connection's");
    assert!(
        !radio.tx_sat_uplink_missing && radio.tx_other_dial.is_none(),
        "{what}"
    );
    assert_eq!(
        e.other_dial_lock_text().as_deref(),
        Some(SAT_RECEIVE_ONLY_LOCKED),
        "{what}"
    );
}

/// Every key that answers by keying or not: its section, and the press. True: it keys.
type Key = (&'static str, &'static str, fn(&mut Engine) -> bool);
const KEYS: [Key; 9] = [
    ("PTT", "phone", |e| {
        e.set_ptt(true);
        e.manual_ptt()
    }),
    ("Tune", "phone", |e| {
        e.set_tune(true);
        e.tuning()
    }),
    ("Tune in CW", "cw", |e| {
        e.set_tune(true);
        e.tuning()
    }),
    ("a program's key on the shared CAT port", "phone", |e| {
        e.settings.cat_broker_ptt = true;
        e.broker_ptt(true)
    }),
    ("…in the Digital section", "digital", |e| {
        e.settings.cat_broker_ptt = true;
        e.broker_ptt(true)
    }),
    ("a voice memory a program asks for", "phone", |e| {
        e.settings.cat_broker_ptt = true;
        e.program_may_start_voice_mem()
    }),
    ("Tune of a program on TCI", "phone", |e| {
        e.settings.tci_server_tx = true;
        e.tci_tune_on(1).is_ok()
    }),
    ("an FT8 over", "digital", |e| {
        e.broadcast("CQ TEST W9XYZ EN37");
        !e.poll_tx(0).is_empty()
    }),
    ("an FT4 over", "digital", |e| {
        e.set_tier(Tier::Ft4);
        e.broadcast("CQ TEST W9XYZ EN37");
        !e.poll_tx(0).is_empty()
    }),
];

/// A station whose class is not set, as Nexus starts: no frequency is outside it.
fn open_station(section: &str) -> Engine {
    let mut e = station("open");
    e.set_operating_mode(section, false);
    e
}

/// ⛔ While it is picked nothing keys, by any of them; let go with the dial left on 137 MHz, each is
/// again what it is there without the satellite.
#[test]
fn nothing_keys_while_it_is_picked_and_let_go_everything_is_as_before() {
    let mut wrong = Vec::new();
    for (what, section, key) in KEYS {
        for class in ["open", "extra"] {
            let mut e = open_station(section);
            e.set_license_class(class);
            pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("held");
            radio_answers(&mut e);
            e.set_tx_enabled(true);
            assert!((e.settings.dial_mhz - 137.9).abs() < 0.01, "scene");
            if key(&mut e) {
                wrong.push(format!("{what}, {class}: keyed while it is picked"));
            }
            // Let go, the dial where it stands.
            let mut e = open_station(section);
            e.set_license_class(class);
            pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("held");
            radio_answers(&mut e);
            e.set_sat_transponder(None);
            e.set_tx_enabled(true);
            assert!((e.settings.dial_mhz - 137.9).abs() < 0.01, "scene");
            assert!(!e.snapshot().radio.tx_sat_receive_only, "{what}, {class}");
            if key(&mut e) != (class == "open") {
                wrong.push(format!("{what}, {class}: let go, not as before"));
            }
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// ⛔ Every press that answers in words names the satellite and what to do, never the licence, with the
/// dial on a frequency where the same press is allowed without it.
#[test]
fn every_press_says_why_and_never_the_licence() {
    let mut wrong = Vec::new();
    for (press, section, legal, _, mode, before, key) in memory_channel_tests::PRESSES {
        let band = if legal > 100.0 { "2m" } else { "20m" };
        let mut e = memory_channel_tests::station(section, legal, band, mode);
        before(&mut e);
        assert!(e.tx_allowed(), "premise: {press} is allowed on {legal}");
        hold(&mut e);
        shut_for_it(&e, press);
        let said = key(&mut e);
        if !said.contains("satellite you picked is receive only")
            || !said.contains("None — leave the dial to me")
            || ["license", "licence", "memory", "SPLIT"]
                .iter()
                .any(|w| said.contains(w))
        {
            wrong.push(format!("{press}: {said}"));
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// Another reason beside it: the satellite is named first, and once it is let go the other one is.
#[test]
fn it_is_named_ahead_of_the_other_locks() {
    let mut e = memory_channel_tests::station("phone", 14.250, "20m", "USB");
    hold(&mut e);
    e.observe_rig_on_memory();
    shut_for_it(&e, "on a memory channel");
    e.request_vfo(true);
    shut_for_it(&e, "with B pressed");
    e.set_sat_transponder(None);
    assert_eq!(e.other_dial_lock_text().as_deref(), Some(VFO_B_LOCKED));
}

/// ⛔ PICKED IN THE MIDDLE OF AN OVER OR A TUNE: the pick waits, the over goes on and ends where the
/// operator ends it, and only then is the satellite there and transmit shut.
#[test]
fn picked_during_an_over_it_waits_for_its_end() {
    type Act = fn(&mut Engine);
    type Keyed = fn(&Engine) -> bool;
    let overs: [(&str, Act, Keyed, Act); 3] = [
        (
            "PTT",
            |e| e.set_ptt(true),
            |e| e.manual_ptt(),
            |e| e.set_ptt(false),
        ),
        (
            "Tune",
            |e| e.set_tune(true),
            |e| e.tuning(),
            |e| e.set_tune(false),
        ),
        (
            "a program's key",
            |e| {
                e.settings.cat_broker_ptt = true;
                assert!(e.broker_ptt(true));
            },
            |e| e.broker_ptt_active(),
            |e| {
                e.broker_ptt(false);
            },
        ),
    ];
    for (what, key, keyed, release) in overs {
        let mut e = station("extra");
        e.set_tx_enabled(true);
        key(&mut e);
        assert!(keyed(&e), "scene: {what}");
        e.hold_sat_picks(true, 1_000);
        pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("taken");
        assert!(e.sat_pick_waiting().is_some() && keyed(&e), "{what}");
        assert!(e.tx_allowed(), "{what}: nothing shut under the over");
        assert_eq!(e.settings.dial_mhz, 146.52, "{what}");
        release(&mut e);
        assert!(!keyed(&e), "{what}: it ends as ever");
        e.hold_sat_picks(false, 2_000);
        shut_for_it(&e, what);
        key_again_is_refused(&mut e, what);
    }
}

#[track_caller]
fn key_again_is_refused(e: &mut Engine, what: &str) {
    e.set_ptt(true);
    e.set_tune(true);
    assert!(!e.manual_ptt() && !e.tuning(), "{what}: the next key");
}

/// ⛔ A slot over is planned, built with the engine free, and then keyed. A pick made in between, on a
/// radio whose dial it does not move, stops that over too.
#[test]
fn an_over_being_built_is_not_keyed_once_it_is_picked() {
    for tier in [Tier::Ft8, Tier::Ft4] {
        for picked in [false, true] {
            let mut e = memory_channel_tests::station("digital", 14.074, "20m", "USB");
            e.set_tier(tier);
            e.broadcast("CQ TEST W9XYZ EN37");
            let plan = e.plan_tx(0).expect("the CQ");
            let wave = plan.waveform.build();
            if picked {
                hold(&mut e);
            }
            let keyed = !e.commit_tx(&plan, wave, 0).is_empty();
            assert_eq!(keyed, !picked, "{tier:?}, picked: {picked}");
        }
    }
}

/// ⛔ …and should the lock ever fall under a key, it ends that key as the licence does in the same
/// place: at the loop's next step, with no carrier left up. Every stop works under it.
#[test]
fn a_lock_under_a_key_ends_it_as_the_licence_does() {
    let keyed = |e: &Engine| (e.manual_ptt(), e.tuning(), e.broker_ptt_active());
    for key in 0..3 {
        let on = |e: &mut Engine| match key {
            0 => e.set_ptt(true),
            1 => e.set_tune(true),
            _ => {
                e.settings.cat_broker_ptt = true;
                assert!(e.broker_ptt(true));
            }
        };
        let scene = || {
            let mut e = memory_channel_tests::station("phone", 14.250, "20m", "USB");
            on(&mut e);
            assert_ne!(keyed(&e), (false, false, false), "scene");
            e
        };
        let (mut licence, mut satellite) = (scene(), scene());
        licence.set_license_class("technician");
        hold(&mut satellite);
        for e in [&mut licence, &mut satellite] {
            assert!(!e.tx_allowed());
            e.drop_masked_broker_key();
        }
        assert_eq!(keyed(&satellite), keyed(&licence), "key {key}");
        assert_eq!(keyed(&satellite), (false, false, false), "key {key}");
        // The releases are never refused, and nothing comes back with the lock gone.
        satellite.set_ptt(false);
        satellite.broker_ptt(false);
        satellite.set_tune(false);
        satellite.halt_tx();
        satellite.set_sat_transponder(None);
        assert_eq!(keyed(&satellite), (false, false, false), "key {key}");
    }
}

/// ⛔ Each release does its own work under the lock: pressed alone, it leaves no key behind that would
/// come up once the satellite is let go.
#[test]
fn each_release_is_taken_under_the_lock() {
    type Act = fn(&mut Engine);
    let keyed = |e: &Engine| e.manual_ptt() || e.tuning() || e.broker_ptt_active();
    let releases: [(&str, Act, Act); 6] = [
        ("PTT", |e| e.set_ptt(true), |e| e.set_ptt(false)),
        ("PTT, Stop TX", |e| e.set_ptt(true), |e| e.halt_tx()),
        (
            "PTT, TX Off",
            |e| e.set_ptt(true),
            |e| e.set_tx_enabled(false),
        ),
        ("Tune", |e| e.set_tune(true), |e| e.set_tune(false)),
        ("Tune, Stop TX", |e| e.set_tune(true), |e| e.halt_tx()),
        (
            "a program's key",
            |e| {
                e.settings.cat_broker_ptt = true;
                e.broker_ptt(true);
            },
            |e| {
                e.broker_ptt(false);
            },
        ),
    ];
    for (what, key, release) in releases {
        let mut e = memory_channel_tests::station("phone", 14.250, "20m", "USB");
        key(&mut e);
        assert!(keyed(&e), "scene: {what}");
        hold(&mut e);
        release(&mut e);
        e.set_sat_transponder(None);
        e.set_tx_enabled(true);
        assert!(!keyed(&e), "{what}: came up again");
    }
}

/// ⛔ …and each end of a TCI program's key: its own release, its Tune off, its connection lost and
/// Stop TX end the same key with the lock on as with it off, and nothing is on the air once the
/// satellite is let go.
#[test]
fn each_end_of_a_tci_programs_key_is_taken_under_the_lock() {
    use tempo_net::tci::server::{KeyKind, Mic};
    type Act = fn(&mut Engine);
    let over: Act = |e| e.tci_key(1, KeyKind::Tci, true).expect("keyed");
    let mic: Act = |e| {
        e.tci_key(1, KeyKind::Mic(Mic::Selected), false)
            .expect("keyed");
    };
    let tune: Act = |e| e.tci_tune_on(1).expect("tune");
    let release: Act = |e| {
        e.tci_release(1);
    };
    let ends: [(&str, Act, Act); 7] = [
        ("over, its release", over, release),
        ("over, connection lost", over, |e| e.tci_disconnected(1)),
        ("over, Stop TX", over, |e| e.halt_tx()),
        ("microphone key, its release", mic, release),
        ("Tune, its release", tune, release),
        ("Tune, its Tune off", tune, |e| e.tci_tune_off(1)),
        ("Tune, Stop TX", tune, |e| e.halt_tx()),
    ];
    for (what, key, end) in ends {
        for locked in [false, true] {
            let what = format!("{what}, locked: {locked}");
            let mut e = memory_channel_tests::station("phone", 14.250, "20m", "USB");
            e.settings.tci_server_tx = true;
            let usb = tempo_net::tci::wire::Word::new("usb").expect("a word");
            e.tci_note_modulation(1, &usb);
            key(&mut e);
            assert_eq!(e.tci_owner(), Some(1), "scene: {what}");
            if locked {
                hold(&mut e);
            }
            end(&mut e);
            assert_eq!(e.tci_owner(), None, "{what}: still its key");
            assert!(!e.tuning(), "{what}: still tuning");
            e.set_sat_transponder(None);
            assert!(!e.on_air(), "{what}: on the air when let go");
        }
    }
}

/// ⛔ A press made while the pick still waits, too late to key: the pick is made ahead of it and shuts
/// it out, and letting the satellite go later keys nothing by itself.
#[test]
fn letting_it_go_never_brings_up_an_older_press() {
    type Act = fn(&mut Engine);
    let presses: [(&str, Act); 3] = [
        ("PTT", |e| e.set_ptt(true)),
        ("Tune", |e| e.set_tune(true)),
        ("a program's key", |e| {
            e.settings.cat_broker_ptt = true;
            e.broker_ptt(true);
        }),
    ];
    let mut wrong = Vec::new();
    for (what, press) in presses {
        let mut e = station("open");
        e.set_tx_enabled(true);
        e.hold_sat_picks(true, 1_000);
        pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("taken");
        press(&mut e);
        assert!(e.manual_ptt() || e.tuning(), "scene: {what}");
        e.hold_sat_picks(false, 2_000);
        shut_for_it(&e, what);
        e.drop_masked_broker_key();
        assert!(!e.manual_ptt() && !e.tuning(), "{what}: under the lock");
        e.set_sat_transponder(None);
        if e.manual_ptt() || e.tuning() || e.broker_ptt_active() {
            wrong.push(what);
        }
    }
    assert!(wrong.is_empty(), "keyed by letting it go: {wrong:?}");
}

/// What is not such a satellite is as before: one to work, a beacon in an amateur band, and an
/// amateur satellite's telemetry outside them, which has no uplink either.
#[test]
fn amateur_satellites_are_as_before() {
    let beacon = |mhz: f64| Transponder {
        downlink_centre_hz: (mhz * 1e6) as u64,
        ..METEOR
    };
    for (label, bird, class, open) in [
        ("SO-50|FM voice", SO50, "extra", true),
        ("AO-7|beacon", beacon(145.9775), "extra", true),
        ("AO-7|beacon", beacon(145.9775), "open", true),
        ("CUBESAT|telemetry", beacon(401.5), "open", true),
        ("CUBESAT|telemetry", beacon(401.5), "extra", false),
    ] {
        let mut e = station(class);
        pick(&mut e, label, bird).expect("held");
        radio_answers(&mut e);
        e.set_tx_enabled(true);
        assert!(!e.snapshot().radio.tx_sat_receive_only, "{label}");
        assert_eq!(e.tx_allowed(), open, "{label}, {class}");
        e.set_ptt(true);
        assert_eq!(e.manual_ptt(), open, "{label}, {class}");
    }
}

/// Another satellite picked after it is keyed as ever.
#[test]
fn another_satellite_opens_transmit_again() {
    let mut e = station("extra");
    pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("held");
    radio_answers(&mut e);
    shut_for_it(&e, "picked");
    pick(&mut e, "SO-50|FM voice", SO50).expect("held");
    radio_answers(&mut e);
    assert!(e.tx_allowed() && !e.snapshot().radio.tx_sat_receive_only);
}

/// Tuning away and changing the section do not let it go, so they do not open transmit; the end of the
/// pass does, as the dial is handed back then.
#[test]
fn only_letting_it_go_opens_transmit() {
    let mut e = station("extra");
    pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("held");
    radio_answers(&mut e);
    e.set_frequency(14.250, "20m", "USB");
    shut_for_it(&e, "tuned away, still picked");
    e.set_operating_mode("cw", false);
    e.set_frequency(14.040, "20m", "CW");
    shut_for_it(&e, "in another section, still picked");
    e.end_sat_pass("METEOR M2-4");
    assert!(e.tx_allowed(), "the pass is over");
}

/// ⛔ Saving the settings does not let it go, so it does not open transmit.
#[test]
fn a_settings_save_does_not_open_transmit() {
    let mut e = station("extra");
    pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("held");
    radio_answers(&mut e);
    let saved = e.settings().clone();
    e.apply_settings(saved);
    assert!(e.sat_transponder_held().is_some(), "still picked");
    shut_for_it(&e, "the settings saved");
    key_again_is_refused(&mut e, "the settings saved");
}

/// ⛔ Nor does the change to another radio, or back.
#[test]
fn a_change_of_radio_does_not_open_transmit() {
    let mut e = station("extra");
    let first = e.settings.active_radio;
    let mut other = e.settings.radios[0].clone();
    other.id = 77;
    other.name = "HF".into();
    e.settings.radios.push(other);
    pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("held");
    radio_answers(&mut e);
    for radio in [77, first] {
        e.set_active_radio(radio);
        assert_eq!(e.settings.active_radio, radio, "scene");
        assert!(e.sat_transponder_held().is_some(), "still picked");
        shut_for_it(&e, "another radio");
        key_again_is_refused(&mut e, "another radio");
    }
}

/// A restart lets every satellite go, this one too: the dial stays, and transmit is what it is there
/// without it. Picked again, it is shut again.
#[test]
fn after_a_restart_it_is_not_picked_and_a_pick_shuts_again() {
    for class in ["open", "extra"] {
        let mut e = open_station("phone");
        e.set_license_class(class);
        pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("held");
        radio_answers(&mut e);
        shut_for_it(&e, class);
        let stored = serde_json::to_string(e.settings()).unwrap();
        let mut e = Engine::new("W9XYZ", "EN37", 0);
        e.apply_settings(serde_json::from_str(&stored).unwrap());
        assert!(e.sat_transponder_held().is_none(), "{class}");
        assert!((e.settings.dial_mhz - 137.9).abs() < 0.01, "{class}");
        assert!(!e.snapshot().radio.tx_sat_receive_only, "{class}");
        assert_eq!(e.tx_allowed(), class == "open", "{class}");
        pick(&mut e, "METEOR M2-4|LRPT", METEOR).expect("held");
        shut_for_it(&e, class);
    }
}
