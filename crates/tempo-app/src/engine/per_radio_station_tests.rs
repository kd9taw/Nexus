//! The station fields that are each radio's own: its PTT keying lines, keyers, devices, split,
//! scope and power caps (the CAT broker, JS8 API and TCI server stay the station's). A radio
//! switch brings the new radio's, a radio never takes another radio's keying lines, and a settings
//! file from before they were per radio keeps every radio's transmit power exactly where it was.

use super::*;
use crate::settings::{CwKeyerBackend, OperatingMode, Settings, SplitMode};

/// Radio 0, with this cable, keyer, ports and caps, set through its own (flat) form.
fn radio_a(e: &mut Engine) {
    let s = &mut e.settings;
    s.ptt_method = "rts".into();
    s.cat_rts_keys_ptt = true;
    s.cat_ptt_line_state = "low".into();
    s.cat_rts_state = "high".into();
    s.cat_dtr_state = "untouched".into();
    s.cat_serial_handshake = "none".into();
    s.cw_keyer = CwKeyerBackend::WinKeyer;
    s.winkeyer_port = "COM6".into();
    s.cw_key_port = "COM7".into();
    s.rtty_fsk_port = "COM8".into();
    s.rtty_backend = "fsk".into();
    s.monitor_device = "Headphones A".into();
    s.voice_mic_device = "Mic A".into();
    s.split_mode = SplitMode::Rig;
    s.scope_source = "sdrconnect".into();
    s.cat_broker_port = 4600;
    s.js8_api_tcp_port = 2443;
    s.max_power_digital = Some(0.8);
    s.max_power_phone = Some(0.9);
    s.tune_power_pct = Some(20);
    s.sstv_tx_power_pct = Some(40);
    s.sync_active_from_flat();
}

/// What a fresh radio's cable says: nothing of radio A's.
fn assert_no_cable_of_a(s: &Settings, why: &str) {
    let d = Settings::default();
    assert_eq!(s.ptt_method, "vox", "{why}: PTT method");
    assert!(!s.cat_rts_keys_ptt, "{why}: RTS keys PTT");
    assert_eq!(
        s.cat_ptt_line_state, d.cat_ptt_line_state,
        "{why}: keying line idle state"
    );
    assert_eq!(s.cat_rts_state, d.cat_rts_state, "{why}: RTS");
    assert_eq!(s.cat_dtr_state, d.cat_dtr_state, "{why}: DTR");
    assert_eq!(
        s.cat_serial_handshake, d.cat_serial_handshake,
        "{why}: handshake"
    );
    assert_eq!(s.cw_keyer, d.cw_keyer, "{why}: CW keyer");
    assert_eq!(s.winkeyer_port, "", "{why}: WinKeyer port");
    assert_eq!(s.cw_key_port, "", "{why}: CW key port");
    assert_eq!(s.rtty_fsk_port, "", "{why}: FSK port");
    assert_eq!(s.rtty_backend, d.rtty_backend, "{why}: RTTY backend");
}

/// ★ A SWITCH BRINGS THE RADIO'S OWN KEYING LINES, KEYERS AND CAPS. Radio A keys on RTS with its
/// WinKeyer on COM6 and its digital cap at 80 %; radio B is set up through its own form with other
/// values. Each switch puts the radio's own in force, both ways. (Flat-only,
/// these stayed radio A's on radio B, and B's edits overwrote A's: that is how this test was first
/// seen red.)
#[test]
fn a_switch_brings_the_radios_own_keying_lines_ports_and_caps() {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.settings.ensure_radio_profiles();
    radio_a(&mut e);
    let b = e.add_radio();
    e.set_active_radio(b);
    assert_no_cable_of_a(&e.settings, "radio B on its first switch");
    // B's own, through its own form.
    e.settings.ptt_method = "cat".into();
    e.settings.winkeyer_port = "COM9".into();
    // The station's, moved while B is in use.
    e.settings.cat_broker_port = 4700;
    e.settings.js8_api_tcp_port = 2444;
    e.settings.monitor_device = "Headphones B".into();
    e.settings.split_mode = SplitMode::FakeIt;
    e.settings.max_power_digital = Some(0.3);
    e.settings.tune_power_pct = Some(10);
    e.settings.sync_active_from_flat();

    e.set_active_radio(0);
    let s = &e.settings;
    assert_eq!(
        (
            s.ptt_method.as_str(),
            s.cat_rts_keys_ptt,
            s.cat_ptt_line_state.as_str()
        ),
        ("rts", true, "low"),
        "radio A's keying lines are back"
    );
    assert_eq!(s.winkeyer_port, "COM6");
    assert_eq!(
        (s.cat_broker_port, s.js8_api_tcp_port),
        (4700, 2444),
        "the CAT broker and JS8 API stay the station's: a switch does not move them"
    );
    assert_eq!(s.monitor_device, "Headphones A");
    assert_eq!(s.split_mode, SplitMode::Rig);
    assert_eq!(s.scope_source, "sdrconnect");
    assert_eq!(
        (
            s.max_power_digital,
            s.max_power_phone,
            s.tune_power_pct,
            s.sstv_tx_power_pct
        ),
        (Some(0.8), Some(0.9), Some(20), Some(40)),
        "radio A's caps"
    );

    e.set_active_radio(b);
    let s = &e.settings;
    assert_eq!((s.ptt_method.as_str(), s.cat_rts_keys_ptt), ("cat", false));
    assert_eq!(s.winkeyer_port, "COM9");
    assert_eq!(
        (s.cat_broker_port, s.js8_api_tcp_port),
        (4700, 2444),
        "still the station's"
    );
    assert_eq!(s.monitor_device, "Headphones B");
    assert_eq!(s.split_mode, SplitMode::FakeIt);
    assert_eq!(
        (s.max_power_digital, s.tune_power_pct),
        (Some(0.3), Some(10))
    );
}

/// A settings file written before these fields were per radio: two radios with none of them,
/// radio 0 in use, and the flat fields saying radio 0's cable keys RTS with its caps set.
fn old_file() -> Settings {
    let dir = std::env::temp_dir().join(format!(
        "nexus-per-radio-old-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("settings.json");
    let json = serde_json::json!({
        "mycall": "KD9TAW",
        "mygrid": "EN52",
        "activeRadio": 0,
        "pttMethod": "rts",
        "catRtsKeysPtt": true,
        "catPttLineState": "low",
        "catRtsState": "high",
        "winkeyerPort": "COM6",
        "catBrokerPtt": false,
        "catBrokerPort": 4600,
        "splitMode": "rig",
        "maxPowerPhone": 0.5,
        "maxPowerCw": 0.6,
        "maxPowerDigital": 0.2,
        "maxPowerAm": 0.25,
        "tunePowerPct": 30,
        "sstvTxPowerPct": 40,
        "ratedWatts": 100,
        "radios": [
            { "id": 0, "name": "FTdx10", "pttMethod": "rts", "ratedWatts": 100 },
            { "id": 1, "name": "IC-705", "pttMethod": "cat", "ratedWatts": 10 }
        ]
    });
    std::fs::write(&path, serde_json::to_vec(&json).unwrap()).unwrap();
    let s = Settings::load(&path);
    let _ = std::fs::remove_dir_all(&dir);
    s
}

/// The settings with radio `id` in use, as a switch leaves them.
fn on_radio(mut s: Settings, id: u32) -> Settings {
    s.sync_active_from_flat();
    s.active_radio = id;
    s.sync_flat_from_active();
    s
}

/// ★ RADIO B NEVER TAKES RADIO A'S PTT. Neither a radio added to the roster nor one in a file from
/// before the fields were per radio: radio A's cable keys RTS (and holds it low, and lets Nexus
/// drop the handshake), and on radio B that would key B's transmitter from the moment its port
/// opened, or never key it.
#[test]
fn radio_b_never_inherits_radio_as_ptt_method_or_keying_lines() {
    // Added to the roster while radio A is set up.
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.settings.ensure_radio_profiles();
    radio_a(&mut e);
    let b = e.add_radio();
    e.set_active_radio(b);
    assert_no_cable_of_a(&e.settings, "a radio added after radio A");

    // In a file from before the fields were per radio.
    let s = on_radio(old_file(), 1);
    assert_eq!(s.ptt_method, "cat", "radio 1 keeps its own PTT method");
    assert!(
        !s.cat_rts_keys_ptt,
        "radio 1 does not take radio 0's RTS keying"
    );
    assert_eq!(
        s.cat_ptt_line_state, "auto",
        "nor its keying line's idle state"
    );
    assert_eq!(
        s.cat_rts_state,
        Settings::default().cat_rts_state,
        "nor its RTS"
    );
    assert_eq!(s.winkeyer_port, "", "nor its WinKeyer port");
    // What is not its cable it takes from the station, as it had until now (and the CAT broker,
    // the station's, stays on its port).
    assert_eq!(
        (s.cat_broker_port, s.split_mode),
        (4600, SplitMode::Rig),
        "the station's broker port and split, as before"
    );

    // …while radio 0, the one the flat fields always described, keeps all of them.
    let s = on_radio(old_file(), 0);
    assert_eq!(
        (
            s.ptt_method.as_str(),
            s.cat_rts_keys_ptt,
            s.cat_ptt_line_state.as_str()
        ),
        ("rts", true, "low")
    );
    assert_eq!(
        (s.cat_rts_state.as_str(), s.winkeyer_port.as_str()),
        ("high", "COM6")
    );
}

/// The power a cap allows on a radio, in watts: the ceiling (a fraction of the radio's full
/// power) times the radio's rating.
fn watts(s: &Settings, mode: OperatingMode) -> f32 {
    let mut s = s.clone();
    s.operating_mode = mode;
    s.rf_power_ceiling() * s.rated_watts as f32
}

/// ★ THE MIGRATION KEEPS EVERY RADIO'S TRANSMIT POWER WHERE IT WAS. Before, one set of caps applied
/// to whichever radio was in use: 50 % phone, 60 % CW, 20 % digital, AM at a quarter, tune at
/// 30 % and SSTV at 40 %, of the 100 W FTdx10 and of the 10 W IC-705 alike. After the migration
/// each radio's own caps give the same watts on each radio.
#[test]
fn the_migration_keeps_each_radios_effective_watts() {
    for (id, rated) in [(0u32, 100.0f32), (1, 10.0)] {
        let s = on_radio(old_file(), id);
        assert_eq!(s.rated_watts as f32, rated, "premise: radio {id}'s rating");
        for (mode, before) in [
            (OperatingMode::Phone, 0.5),
            (OperatingMode::Cw, 0.6),
            (OperatingMode::Digital, 0.2),
            (OperatingMode::Rtty, 0.2),
        ] {
            assert_eq!(
                watts(&s, mode),
                before * rated,
                "radio {id}, {mode:?}: the watts its cap allowed before"
            );
        }
        let mut am = s.clone();
        am.operating_mode = OperatingMode::Phone;
        assert_eq!(
            am.rf_power_ceiling_am() * rated,
            0.25 * rated,
            "radio {id}, AM"
        );
        assert_eq!(
            (s.tune_power_pct, s.sstv_tx_power_pct),
            (Some(30), Some(40)),
            "radio {id}: tune and SSTV power"
        );
    }
}

/// ★ A RADIO WITH NO CAPS OF ITS OWN IS NEVER UNCAPPED BY IT. A profile from before the caps were
/// per radio, and a radio added to the roster, take the caps the station has now — the ones that
/// applied to them until now — and never a default of "no cap", which would be full power. The
/// switch that lets a program on the CAT broker key PTT is the station's: off stays off on them.
#[test]
fn a_radio_without_caps_of_its_own_takes_the_stricter_never_uncapped() {
    let s = on_radio(old_file(), 1);
    assert_eq!(
        (
            s.max_power_phone,
            s.max_power_cw,
            s.max_power_digital,
            s.max_power_am
        ),
        (Some(0.5), Some(0.6), Some(0.2), Some(0.25)),
        "a profile with no caps takes the station's, not none"
    );
    let mut digital = s.clone();
    digital.operating_mode = OperatingMode::Digital;
    assert_eq!(
        digital.rf_power_ceiling(),
        0.2,
        "and its ceiling is that cap, not 1.0"
    );
    assert!(!s.cat_broker_ptt, "the broker's PTT stays off");

    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.settings.ensure_radio_profiles();
    e.settings.max_power_digital = Some(0.25);
    e.settings.cat_broker_ptt = false;
    e.settings.sync_active_from_flat();
    let b = e.add_radio();
    e.set_active_radio(b);
    assert_eq!(
        e.settings.max_power_digital,
        Some(0.25),
        "an added radio is capped too"
    );
    assert!(!e.settings.cat_broker_ptt, "and its broker PTT stays off");
}

/// ★ THE TRANSMIT CEILING IS THE RADIO IN USE'S. Radio A's digital cap is 80 %, radio B's 30 %:
/// the `set_rf_power` chokepoint holds each radio to its own, and a level commanded on radio A is
/// never commanded to radio B. B is brought down to its own cap by its first reading, and one that
/// cannot read its power out gets the cap itself.
#[test]
fn the_tx_power_ceiling_is_the_bound_radios_own_cap() {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.settings.ensure_radio_profiles();
    e.settings.max_power_digital = Some(0.8);
    e.settings.sync_active_from_flat();
    let b = e.add_radio();
    e.set_active_radio(b);
    e.settings.max_power_digital = Some(0.3);
    e.settings.sync_active_from_flat();
    e.set_operating_mode("digital", false);

    e.set_rf_power(1.0);
    assert_eq!(e.rf_power(), Some(0.3), "radio B: its own cap");
    e.set_active_radio(0);
    e.set_rf_power(1.0);
    assert_eq!(e.rf_power(), Some(0.8), "radio A: its own cap");

    // A's level, then a switch to B with nothing read back from B.
    e.observe_rig_power(0.8);
    e.set_active_radio(b);
    assert_eq!((e.rf_power(), e.rig_rf_power), (None, None));
    assert_eq!(
        e.rf_power_to_command(),
        None,
        "radio A's 80 % is never commanded to radio B"
    );
    e.set_operating_mode("digital", false);
    assert_eq!(e.rf_power_to_command(), None, "nor a cap it may be under");
    e.observe_rig_power(0.2);
    assert_eq!(e.rf_power_to_command(), None, "under its cap: its own");
    e.observe_rig_power(0.9);
    assert_eq!(e.rf_power_to_command(), Some((0.3, true)), "over it");
    e.set_active_radio(0);
    e.rf_power_cannot_be_read();
    assert_eq!(e.rf_power_to_command(), Some((0.8, false)), "never known");
}

/// ⛔ "KEEP MY RF POWER WHEN THE BAND OR MODE CHANGES" IS EACH RADIO'S OWN, AND NEVER GOES ON BY ITSELF
/// (#707): an amplifier can be overdriven by it. A station from before it has it off; a radio added
/// while radio A has it on starts without it; a switch brings each radio's own; and a radio given
/// another model loses it, by the form of the radio in use and by another radio's edit alike.
/// CONTROL: a save that leaves the model alone keeps it.
#[test]
fn keeping_the_set_power_is_each_radios_own_and_never_starts_by_itself() {
    assert!(old_file().radios.iter().all(|r| !r.keep_set_power));
    assert!(!old_file().keep_set_power);
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.settings.ensure_radio_profiles();
    let form = |e: &mut Engine, change: &dyn Fn(&mut Settings)| {
        let mut s = e.settings().clone();
        change(&mut s);
        e.apply_settings(s);
    };
    form(&mut e, &|s| s.rig_model = 1035);
    form(&mut e, &|s| s.keep_set_power = true);
    let b = e.add_radio();
    let on = |e: &Engine| {
        let r = &e.settings.radios;
        (
            e.settings.keep_set_power,
            r[0].keep_set_power,
            r[1].keep_set_power,
        )
    };
    assert_eq!(on(&e), (true, true, false), "a radio added beside it");
    e.set_active_radio(b);
    assert_eq!(on(&e), (false, true, false), "radio B in use");
    let edit = page_edit(&e, b, &[("rigModel", 1035.into())]);
    e.update_radio_profile(b, edit).unwrap();
    let edit = page_edit(&e, b, &[("keepSetPower", true.into())]);
    e.update_radio_profile(b, edit).unwrap();
    assert_eq!(on(&e), (true, true, true), "radio B's own switch");
    e.set_active_radio(0);

    form(&mut e, &|s| s.cw_wpm = 22);
    assert_eq!(on(&e), (true, true, true), "CONTROL: another save");
    let edit = page_edit(&e, b, &[("rigModel", 1042.into())]);
    e.update_radio_profile(b, edit).unwrap();
    assert_eq!(on(&e), (true, true, false), "radio B is another model now");
    form(&mut e, &|s| s.rig_model = 1042);
    assert_eq!(on(&e), (false, false, false), "and so is radio A");
    form(&mut e, &|s| s.rig_model = 1035);
    assert_eq!(on(&e), (false, false, false), "nor back by the old model");
}

/// ⛔ THE HELD POWER IS THE OPERATOR'S OWN SET, FOR THE RADIO IN USE (#707). Every other road writes
/// the commanded power beside it: a tune's reading, a mode's limit on entry and over a reading, a
/// Remote change of radio, SSTV's own power. Another program only lowers it. It goes with a change
/// of radio, there and back too, and with a radio that does not answer.
#[test]
fn only_the_operators_own_set_is_held() {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.settings.ensure_radio_profiles();
    let b = e.add_radio();
    e.set_operating_mode("phone", false);
    type Road = fn(&mut Engine);
    let roads: [(&str, Road); 6] = [
        ("a tune's reading", |e| {
            assert!(e.adopt_rig_power(0.9));
        }),
        ("a radio over the limit", |e| {
            e.settings.max_power_phone = Some(0.7);
            e.observe_rig_power(1.0);
            assert_eq!(e.rf_power_to_command(), Some((0.7, true)));
            e.settings.max_power_phone = None;
        }),
        ("a mode's limit", |e| {
            e.settings.max_power_digital = Some(0.8);
            e.set_operating_mode("digital", false);
            e.set_operating_mode("phone", false);
        }),
        ("a Remote change of radio", |e| e.carry_rf_power(0.9)),
        ("SSTV's own", |e| e.set_rf_power_once(0.9)),
        ("the loop", |e| {
            e.rf_power_to_hold();
        }),
    ];
    for (what, road) in roads {
        e.forget_held_rf_power();
        road(&mut e);
        assert_eq!(e.held_rf_power(), None, "{what}: made none");
        e.set_rf_power(0.3);
        road(&mut e);
        assert_eq!(e.held_rf_power(), Some(0.3), "{what}: moved none");
    }
    e.tci_set_drive(20).unwrap();
    assert_eq!(e.held_rf_power(), Some(0.2), "a program lowers it");
    assert!(e.tci_set_drive(50).is_err());
    assert_eq!(e.held_rf_power(), Some(0.2), "and never raises it");

    // Under the limit in force, and itself again outside it.
    e.set_rf_power(0.6);
    e.settings.max_power_phone = Some(0.4);
    assert_eq!(e.held_rf_power(), Some(0.4));
    e.settings.max_power_phone = None;
    assert_eq!(e.held_rf_power(), Some(0.6));

    e.set_active_radio(b);
    assert_eq!(e.held_rf_power(), None, "radio B");
    e.set_active_radio(0);
    assert_eq!(e.held_rf_power(), None, "and back");
    e.set_rf_power(0.6);
    e.forget_held_rf_power();
    assert_eq!((e.held_rf_power(), e.take_rf_power_asked()), (None, None));
}

/// A POWER SET AND NOT SENT YET IS FOR THE RADIO IT WAS SET ON (#707): it goes with a change of
/// radio, there and back too. The operator's slider stays the slider's when SSTV's own power follows
/// it before the radio loop has looked, and SSTV's alone is not one.
#[test]
fn a_waiting_power_goes_with_its_radio() {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.settings.ensure_radio_profiles();
    let b = e.add_radio();
    e.set_operating_mode("phone", false);
    e.set_rf_power(0.6);
    assert_eq!(e.take_rf_power_asked(), Some((0.6, true)), "CONTROL");
    assert_eq!(e.take_rf_power_asked(), None, "once");
    e.set_rf_power_once(0.9);
    assert_eq!(e.take_rf_power_asked(), Some((0.9, false)));
    e.set_rf_power(0.6);
    e.set_rf_power_once(0.9);
    assert_eq!(e.take_rf_power_asked(), Some((0.9, true)));

    for set in [Engine::set_rf_power, Engine::set_rf_power_once] {
        set(&mut e, 0.6);
        e.set_active_radio(b);
        assert_eq!(e.take_rf_power_asked(), None, "radio B");
        set(&mut e, 0.6);
        e.set_active_radio(0);
        assert_eq!(e.take_rf_power_asked(), None, "and back");
    }
}

/// ⛔ NO LIMIT GOES OUT ABOVE WHAT THE OPERATOR SET (#707): the lowest power they had set when the
/// link was lost, or set while it was, is the most a mode's limit is sent as. Until they set one with
/// the radio there, or change radio. Only where the power is held: any other radio gets the limit.
#[test]
fn a_limit_is_sent_at_no_more_than_the_power_set_before_the_link_was_lost() {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.settings.rig_model = 1035;
    e.settings.ensure_radio_profiles();
    let b = e.add_radio();
    e.set_operating_mode("phone", false);
    e.settings.keep_set_power = true;
    e.settings.max_power_phone = Some(0.7);
    let limit = |e: &mut Engine| e.rf_power_to_hold().2;
    assert_eq!(limit(&mut e), 0.7, "CONTROL: nothing set");
    for (before, while_down, most) in [(0.5, 0.1, 0.1), (0.1, 0.5, 0.1), (0.5, 0.9, 0.5)] {
        e.set_rf_power(before);
        assert_eq!(e.rf_power_to_hold(), (Some(before), 0.7, 0.7));
        e.forget_held_rf_power();
        e.set_rf_power(while_down);
        e.forget_held_rf_power();
        e.forget_held_rf_power();
        assert_eq!(e.rf_power_to_hold(), (None, 0.7, most), "{before}");
        assert_eq!(e.rf_power_under(0.6), most.min(0.6), "on entering a mode");
        e.settings.keep_set_power = false;
        assert_eq!(limit(&mut e), 0.7, "the switch off");
        e.settings.keep_set_power = true;
    }
    e.set_rf_power(0.6);
    assert_eq!(e.rf_power_to_hold(), (Some(0.6), 0.7, 0.7), "set anew");
    e.forget_held_rf_power();
    assert_eq!(limit(&mut e), 0.6);
    e.set_active_radio(b);
    e.settings.keep_set_power = true;
    e.settings.max_power_phone = Some(0.7);
    assert_eq!(limit(&mut e), 0.7, "another radio");
}

/// WHERE A TUNE LEFT THE RADIO IS SAID until a power is set, the radio reads another, it is changed,
/// or its link is lost (#707). Not while the tune is on, and an answer of 0 % is no reading.
#[test]
fn where_a_tune_left_the_radio_is_said_until_it_is_known_better() {
    let left = |e: &mut Engine| {
        e.left_at_the_tune_power(0.1);
        let r = e.snapshot().radio;
        assert_eq!((r.tune_left_at_pct, r.rf_power), (Some(10), Some(0.1)));
    };
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.settings.ensure_radio_profiles();
    let b = e.add_radio();
    e.set_operating_mode("phone", false);
    assert_eq!(e.snapshot().radio.tune_left_at_pct, None, "CONTROL");
    type Road = fn(&mut Engine);
    let ends: [(&str, Road); 5] = [
        ("the slider", |e| e.set_rf_power(0.1)),
        ("SSTV's own", |e| e.set_rf_power_once(0.4)),
        ("a knob", |e| e.observe_rig_power(0.6)),
        ("a lost link", |e| e.forget_held_rf_power()),
        ("a change of radio", |e| {
            e.set_active_radio(e.settings.active_radio ^ 1);
        }),
    ];
    assert_eq!((e.settings.active_radio, b), (0, 1), "premise");
    for (what, end) in ends {
        e.rf_power = None;
        e.rig_rf_power = None;
        left(&mut e);
        end(&mut e);
        assert_eq!(e.snapshot().radio.tune_left_at_pct, None, "{what}");
    }
    e.rf_power = None;
    e.rig_rf_power = None;
    left(&mut e);
    e.observe_rig_power(0.1);
    e.observe_rig_power(0.0);
    assert_eq!(e.snapshot().radio.tune_left_at_pct, Some(10), "still there");
    e.tuning = true;
    assert_eq!(e.snapshot().radio.tune_left_at_pct, None, "while tuning");
}

/// THAT A TUNE WENT OUT AT THE POWER SET ON THE RADIO IS SAID while it is on, however long, and for some
/// seconds from its key where it was a short one (#707); a new press, and another radio, end it.
#[test]
fn a_tune_at_the_radios_own_power_is_said_during_it_and_a_little_after() {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.settings.ensure_radio_profiles();
    e.add_radio();
    e.set_license_class("extra");
    e.set_operating_mode("phone", false);
    e.set_frequency(14.250, "20m", "USB");
    let said = |e: &Engine| e.snapshot().radio.tune_power_not_settable;
    assert!(!said(&e), "CONTROL");
    e.set_tune(true);
    assert!(e.tuning(), "premise");
    e.tuned_at_the_radios_own_power();
    assert!(said(&e), "during it");
    e.set_tune(false);
    assert!(said(&e), "a short one, still readable");
    e.set_tune(true);
    assert!(!said(&e), "a new press answers anew");

    let long_ago = Instant::now().checked_sub(Duration::from_secs(TUNED_UNSET_SECS + 1));
    e.tuned_unset_at = Some(long_ago.expect("the clock is that old"));
    assert!(said(&e), "a long tune, to its end");
    e.set_tune(false);
    assert!(!said(&e), "and no longer");

    e.tuned_at_the_radios_own_power();
    e.set_active_radio(1);
    assert!(!said(&e), "another radio");
}

/// ★ A KEYER PICKED IN THE CW COCKPIT SURVIVES THE NEXT SAVE. The cockpit's keyer pick writes the
/// radio in use's keyer; the Settings form reads the radio's own (the read re-mirrors the active
/// profile) and saves it back with whatever else it changed. Written to the flat field alone, the
/// pick was in force until that save put the radio's old keyer back.
#[test]
fn a_keyer_picked_in_the_cockpit_survives_the_next_save() {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.settings.ensure_radio_profiles();
    e.settings.sync_active_from_flat();
    assert_eq!(e.settings.cw_keyer, CwKeyerBackend::Cat, "premise: CAT");
    e.set_cw_keyer("winkeyer", 0.0);
    // The form, as a settings read hands it over, saved with another change.
    let mut form = e.settings().clone();
    form.sync_flat_from_active();
    form.cw_wpm = 22;
    e.apply_settings(form);
    assert_eq!(e.settings.cw_wpm, 22, "the save landed");
    assert_eq!(
        e.settings.cw_keyer,
        CwKeyerBackend::WinKeyer,
        "the cockpit's keyer pick is still in force"
    );
    assert_eq!(
        e.settings.active_profile().map(|p| p.cw_keyer),
        Some(CwKeyerBackend::WinKeyer),
        "and is the radio's own"
    );
}

/// The settings of the Radio page that a radio not in use takes through its own edit, each with a
/// value no radio of these tests starts with: the keying lines, split, scope source and headphone
/// monitor.
fn page_settings() -> Vec<(&'static str, serde_json::Value)> {
    use serde_json::json;
    vec![
        ("catRtsKeysPtt", json!(true)),
        ("catSerialHandshake", json!("hardware")),
        ("catPttLineState", json!("high")),
        ("splitMode", json!("fakeit")),
        ("splitDetectEnabled", json!(true)),
        ("scopeSource", json!("radio")),
        ("sdrconnectHost", json!("192.0.2.7")),
        ("sdrconnectPort", json!(6001)),
        ("sdrconnectFollow", json!("scroll")),
        ("monitorEnabled", json!(true)),
        ("monitorDevice", json!("Headphones B")),
        ("monitorLevel", json!(2.0)),
    ]
}

/// The edit Settings sends for radio `id`: its fields as stored, without the page settings above
/// the operator did not touch, and `changed`.
fn page_edit(
    e: &Engine,
    id: u32,
    changed: &[(&str, serde_json::Value)],
) -> crate::settings::RadioProfilePatch {
    let p = e.settings.radios.iter().find(|p| p.id == id).unwrap();
    let mut all = serde_json::to_value(p).unwrap();
    let fields = all.as_object_mut().unwrap();
    for (name, _) in page_settings() {
        fields.remove(name);
    }
    for (name, value) in changed {
        fields.insert((*name).into(), value.clone());
    }
    serde_json::from_value(all).unwrap()
}

/// Radio `id` as it is stored, by name on the wire.
fn stored(e: &Engine, id: u32) -> serde_json::Value {
    serde_json::to_value(e.settings.radios.iter().find(|p| p.id == id).unwrap()).unwrap()
}

/// Radio A in use with its own cable, and radio B, never set up.
fn a_in_use_and_b() -> (Engine, u32) {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.settings.ensure_radio_profiles();
    radio_a(&mut e);
    let b = e.add_radio();
    (e, b)
}

/// ★ EACH SETTING OF THE RADIO PAGE IS SAVED ON THE RADIO PICKED, AND ON NO OTHER. Radio A is in
/// use; each setting in turn is saved for radio B. B has it, everything else of B's and all of A's
/// is as it was, what the radio loop and the transmit gates read (the flat fields) has not moved,
/// and an over planned before the save still goes out.
#[test]
fn a_setting_saved_for_a_radio_not_in_use_is_that_radios_and_touches_nothing_live() {
    for (name, value) in page_settings() {
        let (mut e, b) = a_in_use_and_b();
        e.broadcast_queue.push_back("CQ KD9TAW".into());
        e.tx_queue.push_back("KD9TAW TEST".into());
        let before = (
            e.settings.active_radio,
            serde_json::to_value(&e.settings).unwrap(),
        );
        let (a_was, mut b_was, gate) = (stored(&e, 0), stored(&e, b), e.tx_gate_gen);
        assert_ne!(b_was[name], value, "{name}: premise, B has another value");

        let edit = page_edit(&e, b, &[(name, value.clone())]);
        e.update_radio_profile(b, edit).unwrap();

        b_was[name] = value.clone();
        assert_eq!(stored(&e, b), b_was, "{name}: B has it, and only it");
        assert_eq!(
            stored(&e, 0),
            a_was,
            "{name}: the radio in use keeps its own"
        );
        let mut flat = serde_json::to_value(&e.settings).unwrap();
        flat["radios"] = before.1["radios"].clone();
        assert_eq!(flat, before.1, "{name}: nothing the radio loop reads moved");
        assert_eq!(e.settings.active_radio, before.0, "{name}: no switch");
        assert_eq!(e.tx_gate_gen, gate, "{name}: a planned over still keys");
        assert_eq!(
            (e.broadcast_queue.len(), e.tx_queue.len()),
            (1, 1),
            "{name}: what waited to go out still waits"
        );
    }
}

/// ★ MADE ACTIVE, THE RADIO WORKS AS IF THE SETTINGS HAD BEEN MADE ON IT WHILE IN USE. Set for radio
/// B while A is in use and then switched to, or set through B's own form while B is in use: the
/// same settings, whole.
#[test]
fn a_radio_set_up_while_not_in_use_works_as_if_set_up_in_use() {
    let changed = page_settings();
    let (mut away, b) = a_in_use_and_b();
    let edit = page_edit(&away, b, &changed);
    away.update_radio_profile(b, edit).unwrap();
    away.set_active_radio(b);

    let (mut inuse, b2) = a_in_use_and_b();
    inuse.set_active_radio(b2);
    let mut form = serde_json::to_value(&inuse.settings).unwrap();
    for (name, value) in &changed {
        form[*name] = value.clone();
    }
    inuse.apply_settings(serde_json::from_value(form).unwrap());

    let all = |e: &Engine| serde_json::to_value(&e.settings).unwrap();
    for (name, value) in &changed {
        assert_eq!(&all(&away)[*name], value, "{name} is in force on B");
    }
    // The dial apart: it is noted on the radio in use as it goes, and only one of the two was in use.
    let radio = |e: &Engine, id: u32| {
        let mut p = stored(e, id);
        for dial in ["lastBand", "lastDialMhz", "lastSideband"] {
            p.as_object_mut().unwrap().remove(dial);
        }
        p
    };
    assert_eq!(radio(&away, b), radio(&inuse, b2));
    let (mut x, mut y) = (all(&away), all(&inuse));
    for s in [&mut x, &mut y] {
        s.as_object_mut().unwrap().remove("radios");
    }
    assert_eq!(x, y);
}

/// ⛔ AN EDIT THAT SAYS NOTHING OF A KEYING LINE WRITES NONE. Another window ticked "Interface keys
/// RTS on the CAT port" for radio B, and set its handshake and keying line; this window, opened
/// before, saves B's baud. B keeps all three: a default written over them could hold the radio in
/// transmit. The same for the other way round, and for a payload from before the fields.
#[test]
fn an_edit_of_another_setting_never_writes_a_keying_line() {
    let lines = ["catRtsKeysPtt", "catSerialHandshake", "catPttLineState"];
    let (mut e, b) = a_in_use_and_b();
    let mut stale = page_edit(&e, b, &[]);
    stale.baud = 4800;
    let set = page_settings();
    let edit = page_edit(&e, b, &set);
    e.update_radio_profile(b, edit).unwrap();
    e.update_radio_profile(b, stale).unwrap();
    assert_eq!(stored(&e, b)["baud"], 4800, "the stale window's own change");
    for (name, value) in &set {
        assert_eq!(&stored(&e, b)[*name], value, "{name} kept");
    }
    // One line changed leaves the other two.
    let edit = page_edit(&e, b, &[("catRtsKeysPtt", serde_json::json!(false))]);
    e.update_radio_profile(b, edit).unwrap();
    assert_eq!(
        lines.map(|l| stored(&e, b)[l].clone()),
        [
            serde_json::json!(false),
            serde_json::json!("hardware"),
            serde_json::json!("high")
        ]
    );
}

/// ★ A SECOND RADIO THAT NEVER HAD ITS OWN KEEPS ACTING AS IT DOES TODAY. In a file whose radios
/// have none of these settings (up to 1.26.4's own upgrade of an older one), radio 1 has no RTS
/// keying, the handshake and keying line on Auto, and the station's split, whatever radio 0's cable
/// is. Loading the file and editing something else of radio 1 leaves that so; ticking RTS for it
/// sets radio 1's and leaves radio 0's lines alone.
#[test]
fn a_second_radio_without_its_own_lines_acts_as_before_until_they_are_set() {
    let mut e = Engine::with_settings(old_file());
    let own = |e: &Engine, id: u32| {
        let p = stored(e, id);
        (
            p["catRtsKeysPtt"].clone(),
            p["catSerialHandshake"].clone(),
            p["catPttLineState"].clone(),
            p["splitMode"].clone(),
        )
    };
    let fresh = (
        serde_json::json!(false),
        serde_json::json!("auto"),
        serde_json::json!("auto"),
        serde_json::json!("rig"),
    );
    assert_eq!(own(&e, 1), fresh);
    let radio0 = own(&e, 0);
    assert_eq!(
        (&radio0.0, &radio0.2),
        (&serde_json::json!(true), &serde_json::json!("low"))
    );

    let mut edit = page_edit(&e, 1, &[]);
    edit.baud = 4800;
    e.update_radio_profile(1, edit).unwrap();
    assert_eq!(own(&e, 1), fresh, "an edit of the baud");

    let edit = page_edit(&e, 1, &[("catRtsKeysPtt", serde_json::json!(true))]);
    e.update_radio_profile(1, edit).unwrap();
    assert_eq!(own(&e, 1).0, serde_json::json!(true), "ticked for radio 1");
    assert_eq!((own(&e, 1).1, own(&e, 1).2), (fresh.1, fresh.2));
    assert_eq!(own(&e, 0), radio0, "radio 0's lines");
}

/// Every key an edit of a radio can carry, as the profile writes it.
fn editable_keys(e: &Engine) -> Vec<String> {
    let all = page_settings();
    let edit = serde_json::to_value(page_edit(e, 0, &all)).unwrap();
    edit.as_object().unwrap().keys().cloned().collect()
}

/// Radio `id` edited so that `key` alone changes to a value it did not have: what
/// `(the over planned before it, what waited)` came to, or `None` where no value was taken.
fn after_an_edit_of(key: &str, in_use: bool) -> Option<(bool, bool)> {
    let start = || {
        let (mut e, plan, wave) = super::settings_save_tests::with_an_over_planned();
        e.settings.ensure_radio_profiles();
        e.settings.sync_active_from_flat();
        let b = e.add_radio();
        // Written as it is, so that an edit of nothing has nothing of its own to put right.
        let as_is = page_edit(&e, b, &[]);
        e.update_radio_profile(b, as_is).unwrap();
        (e, plan, wave, if in_use { 0 } else { b })
    };
    let (e, _, _, id) = start();
    let was = stored(&e, id);
    let now = was.get(key).cloned().unwrap_or(serde_json::Value::Null);
    super::settings_save_tests::other_values(&now)
        .into_iter()
        .find_map(|value| {
            let (mut e, plan, wave, id) = start();
            let mut all = was.clone();
            all[key] = value;
            let edit = serde_json::from_value(all).ok()?;
            e.update_radio_profile(id, edit).ok()?;
            if stored(&e, id).get(key) == was.get(key) {
                return None;
            }
            let waits = (e.tx_queue.len(), e.broadcast_queue.len());
            assert!(waits == (1, 1) || waits == (0, 0), "{key}: {waits:?}");
            let keys = !e.commit_tx(&plan, wave, plan.slot).is_empty();
            Some((keys, waits == (1, 1)))
        })
}

/// ⛔ PROMISE: whatever an edit changes on the radio IN USE, an over planned before it does not key
/// and what waited is dropped, as a form save of the same setting does. Every key an edit carries,
/// read off the edit itself, one added later included. For a radio not in use the same edit drops
/// nothing.
#[test]
fn an_edit_of_the_radio_in_use_drops_what_waits_whatever_it_changes() {
    let (e, _) = a_in_use_and_b();
    let keys = editable_keys(&e);
    assert!(keys.len() > 60, "read only {} keys", keys.len());
    let (mut kept, mut dropped, mut untried) = (vec![], vec![], vec![]);
    for key in &keys {
        match (after_an_edit_of(key, true), after_an_edit_of(key, false)) {
            (Some(used), Some(other)) => {
                if used != (false, false) {
                    kept.push(key.as_str());
                }
                if other != (true, true) {
                    dropped.push(key.as_str());
                }
            }
            _ => untried.push(key.as_str()),
        }
    }
    assert!(untried.is_empty(), "no value was taken: {untried:?}");
    assert!(dropped.is_empty(), "radio not in use, dropped: {dropped:?}");
    assert!(kept.is_empty(), "radio in use, still keys: {kept:?}");
}

/// PROMISE: an edit that changes nothing drops nothing, on the radio in use too, and the dial moved
/// since the last save is no change of the edit's.
#[test]
fn an_edit_that_changes_nothing_keeps_what_waits() {
    for id in [0, 1] {
        let (mut e, plan, wave) = super::settings_save_tests::with_an_over_planned();
        e.settings.ensure_radio_profiles();
        e.settings.sync_active_from_flat();
        assert_eq!(e.add_radio(), 1);
        // As after a dial move: only a save writes the dial into the radio's profile.
        e.settings.radios[0].last_dial_mhz = 7.074;
        assert_eq!((e.settings.active_radio, e.settings.dial_mhz), (0, 14.074));
        let edit = page_edit(&e, id, &[]);
        e.update_radio_profile(id, edit).unwrap();
        assert_eq!((e.tx_queue.len(), e.broadcast_queue.len()), (1, 1), "{id}");
        assert!(!e.commit_tx(&plan, wave, plan.slot).is_empty(), "{id}");
    }
}

/// ⛔ PROMISE: an edit of another radio that moves the radio in use, by the port repair, counts as a
/// change of the radio in use. Radio 1 is in use; radio 0 is given its rigctld port, so radio 1's
/// moves to a free one.
#[test]
fn an_edit_of_another_radio_that_moves_the_one_in_use_drops_what_waits() {
    let (mut e, b) = a_in_use_and_b();
    e.set_active_radio(b);
    let port = e.settings.rigctld_port;
    e.tx_queue.push_back("KD9TAW TEST".into());
    e.broadcast_queue.push_back("CQ KD9TAW".into());
    let gate = e.tx_gate_gen;
    let mut edit = page_edit(&e, 0, &[]);
    edit.rigctld_port = port;
    e.update_radio_profile(0, edit).unwrap();
    assert_ne!(
        e.settings.rigctld_port, port,
        "premise: the repair moved it"
    );
    assert_ne!(e.tx_gate_gen, gate);
    assert_eq!((e.tx_queue.len(), e.broadcast_queue.len()), (0, 0));
}
