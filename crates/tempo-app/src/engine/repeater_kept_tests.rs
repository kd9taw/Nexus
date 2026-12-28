//! A memory's repeater shift, offset and tone end when the operator changes band, receiver or radio, and
//! are there again on the frequency they were left on. Inside the band, and set by hand, they stand.
use super::*;
use tempo_core::doppler::{DownlinkClass, Transponder};

type Fm = (String, i64, f32);

fn fm(shift: &str, offset_hz: i64, tone_hz: f32) -> Fm {
    (shift.into(), offset_hz, tone_hz)
}

/// The 2 m machine every scene starts on, and nothing of a repeater on 70 cm.
const MACHINE: f64 = 146.940;
fn machine() -> Fm {
    fm("minus", 600_000, 103.5)
}
fn none_on_70cm() -> Fm {
    fm("simplex", 5_000_000, 0.0)
}

/// A Technician in Phone, CAT up, TX on.
fn station() -> Engine {
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_license_class("technician");
    e.set_operating_mode("phone", false);
    e.set_frequency(146.52, "2m", "FM");
    e.cat_status.0 = Some(true);
    e.rig_dial_seen = true;
    e
}

/// Settings saved as the screens save them: whole, with these fields changed.
fn save(e: &mut Engine, patch: serde_json::Value) {
    let mut all = serde_json::to_value(e.settings()).unwrap();
    for (k, v) in patch.as_object().unwrap() {
        all[k] = v.clone();
    }
    e.apply_settings(serde_json::from_value(all).unwrap());
}

/// What the Memories screen does: the memory's FM settings and where they come from, then the tune.
fn recall(e: &mut Engine, mhz: f64, shift: &str, offset_hz: i64, tone_hz: f32) {
    save(
        e,
        serde_json::json!({ "phoneMode": "fm", "rptrShift": shift, "rptrMemoryMhz": mhz,
            "rptrOffsetOverrideHz": offset_hz, "ctcssToneHz": tone_hz }),
    );
    let band = crate::bandplan::band_for_dial(mhz).unwrap_or_default();
    e.work_spot("phone", mhz, band);
}

fn recall_the_machine(e: &mut Engine) {
    recall(e, MACHINE, "minus", 600_000, 103.5);
}

/// The machine picked on the Repeaters screen.
fn pick_the_machine(e: &mut Engine) {
    e.repeater_tune(MACHINE, "minus", 600_000, 103.5).unwrap();
}

/// Shift and tone typed on Settings, Phone, and the machine's dial.
fn by_hand(e: &mut Engine) {
    save(
        e,
        serde_json::json!({ "phoneMode": "fm", "rptrShift": "minus", "rptrMemoryMhz": 0.0,
            "ctcssToneHz": 103.5 }),
    );
    e.set_frequency(MACHINE, "2m", "FM");
}

type Road = (&'static str, fn(&mut Engine));

/// Every road to 70 cm in FM.
const TO_70CM: [Road; 8] = [
    ("band button", |e| e.pick_band("70cm", Some("phone"))),
    ("dial typed", |e| e.set_frequency(446.0, "70cm", "FM")),
    ("knob", |e| e.observe_rig_freq(446_000_000)),
    ("the other VFO", |e| {
        e.observe_rig_freq_after_vfo_select(446_000_000, false)
    }),
    ("spot", |e| e.work_spot("phone", 446.0, "70cm")),
    ("by way of 20 m SSB", |e| {
        save(e, serde_json::json!({ "phoneMode": "ssb" }));
        e.set_frequency(14.25, "20m", "USB");
        save(e, serde_json::json!({ "phoneMode": "fm" }));
        e.set_frequency(446.0, "70cm", "FM");
    }),
    ("by way of FT8", |e| {
        e.set_operating_mode("digital", false);
        e.set_frequency(14.074, "20m", "USB");
        e.set_operating_mode("phone", false);
        e.set_frequency(446.0, "70cm", "FM");
    }),
    ("by way of a satellite", |e| {
        let so50 = Transponder::channel(145_850_000, 436_795_000);
        e.hold_sat_transponder(("SO-50|FM".into(), 0, so50))
            .unwrap();
        e.sat_tune_nominal(DownlinkClass::Fm, 1_000_000);
        e.set_frequency(446.0, "70cm", "FM");
    }),
];

#[test]
fn a_memorys_shift_and_tone_end_on_every_road_to_another_band() {
    for (origin, start) in [
        ("recalled", recall_the_machine as fn(&mut Engine)),
        ("picked on Repeaters", pick_the_machine),
    ] {
        for (road, go) in TO_70CM {
            let what = format!("{origin}, {road}");
            let mut e = station();
            start(&mut e);
            assert_eq!(e.fm_repeater_config(), machine(), "scene, {what}");
            go(&mut e);
            assert_eq!(e.settings.band, "70cm", "scene, {what}");
            assert_eq!(e.rig_mode_effective(), "FM", "scene, {what}");
            assert_eq!(e.fm_repeater_config(), none_on_70cm(), "{what}");
            let dial = e.settings.dial_mhz;
            assert!((e.tx_emission_mhz() - dial).abs() < 1e-9, "{what}: shown");
            // Back on 2 m it is another channel; the machine's own frequency is the machine.
            e.set_frequency(146.52, "2m", "FM");
            assert_eq!(
                e.fm_repeater_config(),
                fm("simplex", 600_000, 0.0),
                "{what}"
            );
            e.set_frequency(446.0, "70cm", "FM");
            e.set_frequency(MACHINE, "2m", "FM");
            assert_eq!(e.fm_repeater_config(), machine(), "{what}: on it again");
            assert!((e.tx_emission_mhz() - 146.340).abs() < 1e-9, "{what}");
        }
    }
}

/// 146.940 minus 600 kHz with a tone, then the knob to 421.000: the leftover shift was judged at
/// 416.000 and locked a legal dial.
#[test]
fn the_licence_check_judges_the_dial_after_the_band_change() {
    let mut e = station();
    recall(&mut e, MACHINE, "minus", 0, 103.5);
    e.observe_rig_freq(421_000_000);
    assert!((e.tx_emission_mhz() - 421.0).abs() < 1e-9);
    assert!(e.tx_allowed());
}

#[test]
fn inside_the_band_a_memorys_shift_and_tone_stand() {
    let roads: [Road; 6] = [
        ("knob", |e| e.observe_rig_freq(145_310_000)),
        ("dial typed", |e| e.set_frequency(145.31, "2m", "FM")),
        ("spot", |e| e.work_spot("phone", 145.31, "2m")),
        ("SSB and back", |e| {
            save(e, serde_json::json!({ "phoneMode": "ssb" }));
            e.set_frequency(144.2, "2m", "USB");
            save(e, serde_json::json!({ "phoneMode": "fm" }));
            e.set_frequency(145.31, "2m", "FM");
        }),
        ("APRS and back", |e| {
            e.aprs_tune(144.39).unwrap();
            e.set_frequency(145.31, "2m", "FM");
        }),
        ("over the edge into no band and back", |e| {
            e.observe_rig_freq(150_000_000);
            assert_eq!(e.fm_repeater_config(), machine(), "off the bands");
            e.observe_rig_freq(145_310_000);
        }),
    ];
    for (road, go) in roads {
        let mut e = station();
        recall_the_machine(&mut e);
        go(&mut e);
        assert_eq!(e.fm_repeater_config(), machine(), "{road}");
    }
}

#[test]
fn another_memory_brings_its_own() {
    for (mhz, shift, offset, tone) in [
        (443.5, "plus", 5_000_000, 88.5),
        (146.76, "plus", 1_000_000, 0.0),
        (53.21, "minus", 0, 100.0),
    ] {
        let mut e = station();
        recall_the_machine(&mut e);
        recall(&mut e, mhz, shift, offset, tone);
        let want = if offset > 0 { offset } else { 1_000_000 };
        assert_eq!(e.fm_repeater_config(), fm(shift, want, tone), "{mhz}");
    }
}

/// The settings of a memory on another band are saved ahead of its tune: they do not count on the
/// dial still shown.
#[test]
fn a_memory_saved_ahead_of_its_tune_does_not_shift_the_band_being_left() {
    let mut e = station();
    e.set_frequency(446.0, "70cm", "FM");
    save(
        &mut e,
        serde_json::json!({ "phoneMode": "fm", "rptrShift": "minus", "rptrMemoryMhz": MACHINE,
            "rptrOffsetOverrideHz": 600_000, "ctcssToneHz": 103.5 }),
    );
    assert_eq!(e.fm_repeater_config(), none_on_70cm());
    e.work_spot("phone", MACHINE, "2m");
    assert_eq!(e.fm_repeater_config(), machine());
}

/// A shift and tone the operator typed in Settings stay until the operator changes them, also when
/// a memory had set them before.
#[test]
fn a_shift_set_by_hand_stands_on_every_band() {
    for (road, go) in TO_70CM {
        let mut e = station();
        recall_the_machine(&mut e);
        by_hand(&mut e);
        save(&mut e, serde_json::json!({ "rptrOffsetOverrideHz": 0 }));
        go(&mut e);
        assert_eq!(
            e.fm_repeater_config(),
            fm("minus", 5_000_000, 103.5),
            "{road}"
        );
    }
}

/// Another radio put in use on another band is not given the shift; the first one is still on its
/// repeater when the operator comes back to it.
#[test]
fn a_radio_switched_to_is_not_given_the_shift_of_the_one_left() {
    let mut e = station();
    e.settings.ensure_radio_profiles();
    let first = e.settings.active_radio;
    let second = e.add_radio();
    e.settings.radio_pegged = true;
    e.set_active_radio(second);
    e.set_frequency(446.0, "70cm", "FM");
    e.set_active_radio(first);
    recall_the_machine(&mut e);
    e.set_active_radio(second);
    assert_eq!(e.settings.band, "70cm", "scene");
    assert_eq!(e.fm_repeater_config(), none_on_70cm());
    e.set_active_radio(first);
    assert_eq!(e.settings.dial_mhz, MACHINE, "scene");
    assert_eq!(e.fm_repeater_config(), machine());
}

/// A band picked that belongs to another radio is worked there without it. The first radio was not
/// turned, and still has it.
#[test]
fn a_band_change_that_goes_to_another_radio_leaves_it_with_the_first() {
    let mut e = station();
    e.settings.ensure_radio_profiles();
    let first = e.settings.active_radio;
    let second = e.add_radio();
    e.set_active_radio(second);
    e.set_frequency(446.0, "70cm", "FM");
    e.set_active_radio(first);
    e.set_radio_bands(first, vec!["2m".into()]);
    e.set_radio_bands(second, vec!["70cm".into()]);
    recall_the_machine(&mut e);
    assert_eq!(e.settings.active_radio, first, "scene");
    e.set_frequency(446.1, "70cm", "FM");
    assert_eq!(e.settings.active_radio, second, "scene: routed");
    assert_eq!(e.fm_repeater_config(), none_on_70cm());
    e.set_active_radio(first);
    assert_eq!(e.settings.dial_mhz, MACHINE, "scene");
    assert_eq!(e.fm_repeater_config(), machine());
}

/// Nexus closed on the repeater and started again: it stands, and still ends with the band.
#[test]
fn a_restart_keeps_the_repeater_and_where_it_came_from() {
    let saved = {
        let mut e = station();
        recall_the_machine(&mut e);
        serde_json::to_string(e.settings()).unwrap()
    };
    let start = || Engine::with_settings(serde_json::from_str::<Settings>(&saved).unwrap());
    let mut e = start();
    e.seed_rig_dial(146_940_000);
    assert_eq!(e.fm_repeater_config(), machine());
    e.set_frequency(446.0, "70cm", "FM");
    assert_eq!(e.fm_repeater_config(), none_on_70cm());
    // The radio was moved to another band meanwhile.
    let mut e = start();
    e.seed_rig_dial(446_000_000);
    assert_eq!(e.fm_repeater_config(), none_on_70cm());
    e.observe_rig_freq(146_520_000);
    assert_eq!(e.fm_repeater_config(), fm("simplex", 600_000, 0.0));
}

/// ⛔ Nexus closed on the other receiver and started again there: the first one still has its repeater, also
/// after a screen saved Settings that it had read before.
#[test]
fn a_restart_on_the_other_receiver_costs_the_first_one_nothing() {
    for (way, press) in PRESSES {
        let mut e = first_receiver_on_the_machine(way);
        let read_before = e.settings().clone();
        press(&mut e, true, 446.0);
        let saved = serde_json::to_string(e.settings()).unwrap();
        let mut e = Engine::with_settings(serde_json::from_str::<Settings>(&saved).unwrap());
        e.set_license_class("technician");
        e.seed_rig_dial(446_000_000);
        let stale = Settings {
            rptr_left: read_before.rptr_left,
            ..e.settings().clone()
        };
        e.apply_settings(stale);
        e.observe_rig_vfo(true);
        e.observe_rig_receiver(Some(receiver(true)));
        assert_eq!(e.fm_repeater_config(), none_on_70cm(), "{way}");
        press(&mut e, false, MACHINE);
        assert_eq!(e.fm_repeater_config(), machine(), "{way}");
    }
}

/// The radio loop drops a band change made for a receiver no longer selected: the radio is still on
/// the repeater, with its shift and tone, and so is Nexus.
#[test]
fn a_dropped_band_change_leaves_the_repeater_as_it_was() {
    let mut e = station();
    recall_the_machine(&mut e);
    assert!(e.take_immediate_retune());
    e.set_frequency(446.0, "70cm", "FM");
    assert_eq!(e.fm_repeater_config(), none_on_70cm());
    e.drop_retune_for_receiver(146_940_000, false, None);
    assert_eq!(e.fm_repeater_config(), machine());
}

/// The change is Nexus's settings only: whoever never used a repeater has them as they were.
#[test]
fn a_station_with_no_repeater_has_nothing_changed_by_a_band_change() {
    let mut e = station();
    save(&mut e, serde_json::json!({ "phoneMode": "fm" }));
    let was = e.fm_settings();
    for (_, go) in TO_70CM {
        go(&mut e);
        e.set_frequency(146.52, "2m", "FM");
    }
    assert_eq!(e.fm_settings(), was);
}

/// Radio A on the machine on 2 m, radio B on 446.000, radio C on 145.500; A in use.
fn three_radios() -> (Engine, u32, u32, u32) {
    let mut e = station();
    e.settings.ensure_radio_profiles();
    let a = e.settings.active_radio;
    let (b, c) = (e.add_radio(), e.add_radio());
    e.settings.radio_pegged = true;
    e.set_active_radio(b);
    e.set_frequency(446.0, "70cm", "FM");
    e.set_active_radio(c);
    e.set_frequency(145.5, "2m", "FM");
    e.set_active_radio(a);
    recall_the_machine(&mut e);
    (e, a, b, c)
}

/// ⛔ Another radio is used on its own dial, with no shift, also on the machine's band; back on the first one, the
/// machine has it. Chosen from afar, a radio is prepared with the same.
#[test]
fn another_radio_has_no_shift_and_the_first_one_keeps_it() {
    for left_on in [MACHINE, 145.31] {
        let (mut e, a, b, c) = three_radios();
        e.observe_rig_freq((left_on * 1e6_f64).round() as u64);
        for id in [c, a, b, c, a] {
            let ready = e.preview_radio_selection(id).unwrap();
            e.set_active_radio(id);
            let now = e.fm_repeater_config();
            assert_eq!(ready.settings().fm_repeater(), now, "{left_on}, to {id}");
            assert_eq!(now.0 == "minus", id == a, "{left_on}, on {id}");
        }
        assert_eq!(e.fm_repeater_config(), machine(), "{left_on}");
    }
}

/// The machine's settings saved ahead of a tune that never came, on 446.000.
fn a_recall_whose_tune_failed() -> Engine {
    let mut e = station();
    e.set_frequency(446.0, "70cm", "FM");
    save(
        &mut e,
        serde_json::json!({ "phoneMode": "fm", "rptrShift": "minus", "rptrMemoryMhz": MACHINE,
            "rptrOffsetOverrideHz": 600_000, "ctcssToneHz": 103.5 }),
    );
    e
}

/// ⛔ A machine that a rule sends to another radio is that radio's: the one it was picked on, on a channel of
/// the same band, has nothing of it.
#[test]
fn a_machine_sent_to_another_radio_leaves_the_first_one_simplex() {
    let mut e = station();
    e.settings.ensure_radio_profiles();
    let a = e.settings.active_radio;
    let b = e.add_radio();
    e.settings.radio_pegged = true;
    e.set_active_radio(b);
    e.set_frequency(145.5, "2m", "FM");
    e.set_active_radio(a);
    e.settings.radio_pegged = false;
    e.set_radio_bands(a, vec!["70cm".into()]);
    e.set_radio_bands(b, vec!["2m".into()]);
    pick_the_machine(&mut e);
    assert_eq!(e.settings.active_radio, b, "scene: routed");
    assert_eq!(e.fm_repeater_config(), machine());
    e.settings.radio_pegged = true;
    e.set_active_radio(a);
    assert_eq!(e.settings.dial_mhz, 146.52, "scene");
    assert_eq!(e.fm_repeater_config().0, "simplex");
    e.set_active_radio(b);
    assert_eq!(e.fm_repeater_config(), machine());
}

/// ⛔ A recall whose tune failed: its shift does not count on another channel of its band.
#[test]
fn a_recall_whose_tune_failed_shifts_no_other_channel() {
    let mut e = a_recall_whose_tune_failed();
    assert_eq!(e.fm_repeater_config(), none_on_70cm());
    e.set_frequency(146.52, "2m", "FM");
    assert_eq!(e.fm_repeater_config(), fm("simplex", 600_000, 0.0));
    let mut e = a_recall_whose_tune_failed();
    e.set_frequency(MACHINE, "2m", "FM");
    assert_eq!(e.fm_repeater_config(), machine());
}

/// ⛔ Another channel of the band, tuned while the shift still stood, is no repeater after a band change.
#[test]
fn a_channel_the_band_was_left_on_is_simplex_after_a_band_change() {
    let mut e = station();
    recall_the_machine(&mut e);
    e.set_frequency(146.52, "2m", "FM");
    e.set_frequency(446.0, "70cm", "FM");
    e.set_frequency(146.52, "2m", "FM");
    assert_eq!(e.fm_repeater_config(), fm("simplex", 600_000, 0.0));
}

/// A station that never used a repeater has none left: another VFO then sends the radio nothing for one.
#[test]
fn a_station_without_a_repeater_has_none_left_after_a_band_change() {
    let mut e = station();
    e.set_frequency(446.0, "70cm", "FM");
    e.set_frequency(146.52, "2m", "FM");
    assert_eq!(e.settings().rptr_memory_mhz, 0.0);
    e.observe_rig_vfo(false);
    e.observe_rig_vfo(true);
    assert!(!e.take_repeater_receiver_changed());
}

/// Set to simplex by hand, a machine used before does not come back on its frequency.
#[test]
fn a_simplex_set_by_hand_brings_no_machine_back() {
    let mut e = station();
    recall_the_machine(&mut e);
    e.set_frequency(446.0, "70cm", "FM");
    e.set_frequency(MACHINE, "2m", "FM");
    assert_eq!(e.fm_repeater_config(), machine(), "scene");
    save(
        &mut e,
        serde_json::json!({ "rptrShift": "simplex", "rptrMemoryMhz": 0.0, "ctcssToneHz": 0.0 }),
    );
    e.set_frequency(446.0, "70cm", "FM");
    e.set_frequency(MACHINE, "2m", "FM");
    assert_eq!(e.fm_repeater_config().0, "simplex");
}

/// The knob turned past the frequency of a repeater left behind does not put its shift on.
#[test]
fn the_knob_within_a_band_picks_up_no_repeater() {
    let mut e = station();
    recall_the_machine(&mut e);
    recall(&mut e, 145.5, "simplex", 0, 0.0);
    for khz in (146_900..=147_000).step_by(5) {
        e.observe_rig_freq(khz * 1_000);
        assert_eq!(e.fm_repeater_config().0, "simplex", "{khz}");
    }
    for khz in [146_990, 146_940, 146_890, 146_940] {
        e.observe_rig_freq(khz * 1_000);
        assert_eq!(e.fm_repeater_config().0, "simplex", "a step of 50 kHz");
    }
    // Tuned there in Nexus, it is that repeater.
    e.set_frequency(145.6, "2m", "FM");
    e.set_frequency(MACHINE, "2m", "FM");
    assert_eq!(e.fm_repeater_config(), machine());
}

/// ⛔ One read that jumps exactly onto the frequency of a repeater left behind is A or B at a radio that
/// does not tell of it, or that frequency typed there: the repeater is in force again.
#[test]
fn a_jump_onto_a_repeaters_frequency_brings_it_back() {
    for from in [146.52, 145.5, 146.889] {
        let mut e = station();
        recall_the_machine(&mut e);
        recall(&mut e, from, "simplex", 0, 0.0);
        e.observe_rig_freq(146_939_000);
        assert_eq!(e.fm_repeater_config().0, "simplex", "{from}: beside it");
        read(&mut e, from);
        e.observe_rig_freq(146_940_000);
        assert_eq!(e.fm_repeater_config(), machine(), "{from}");
        // …and one onto a simplex memory ends it.
        read(&mut e, from);
        assert_eq!(e.fm_repeater_config().0, "simplex", "{from}: back");
    }
}

/// ⛔ The other receiver was turned off its memory, and A or B is pressed at a radio that names the
/// one in use only after its dial was read: that second word changes nothing.
#[test]
fn a_press_told_after_the_jump_leaves_the_repeater_in_force() {
    for (way, press) in PRESSES {
        let mut e = first_receiver_on_the_machine(way);
        press(&mut e, true, 146.52);
        recall(&mut e, 146.52, "simplex", 0, 0.0);
        read(&mut e, 146.55);
        press(&mut e, false, MACHINE);
        assert_eq!(e.fm_repeater_config(), machine(), "{way}");
        press(&mut e, true, 146.55);
        assert_eq!(e.fm_repeater_config().0, "simplex", "{way}: and back");
    }
}

type Press = fn(&mut Engine, bool, f64);

/// The three ways an operator changes to the other receiver, as the radio loop reports them. `true` =
/// Sub or VFO B, on this dial (MHz).
const PRESSES: [(&str, Press); 4] = [
    ("A or B pressed in Nexus", |e, second, mhz| {
        e.request_vfo(second);
        assert_eq!(e.take_vfo_apply(), Some(second), "scene");
        e.observe_rig_vfo(second);
        read_after_select(e, mhz);
    }),
    ("Main or Sub, told with its dial", |e, second, mhz| {
        e.observe_rig_receiver(Some(receiver(second)));
        read_after_select(e, mhz);
    }),
    (
        "Main or Sub at the radio, told after its dial moved",
        |e, second, mhz| {
            read(e, mhz);
            e.observe_rig_receiver(Some(receiver(second)));
            e.repeater_receiver_told();
        },
    ),
    (
        "A or B at the radio, told after its dial moved",
        |e, second, mhz| {
            read(e, mhz);
            e.observe_rig_vfo(second);
            read(e, mhz);
        },
    ),
];

fn receiver(second: bool) -> crate::dualrx::ReceiverId {
    use crate::dualrx::ReceiverId::{Main, Sub};
    if second {
        Sub
    } else {
        Main
    }
}

/// The dial is read, as the radio loop reports it.
fn read(e: &mut Engine, mhz: f64) {
    let hz = (mhz * 1e6).round() as u64;
    e.rig_freq_read(hz);
    if hz != e.settings.dial_hz() {
        e.observe_rig_freq(hz);
    }
}

fn read_after_select(e: &mut Engine, mhz: f64) {
    let hz = (mhz * 1e6).round() as u64;
    e.rig_freq_read(hz);
    if hz != e.settings.dial_hz() {
        e.observe_rig_freq_after_vfo_select(hz, false);
    }
}

/// A radio that has said it is on its first receiver, with the machine recalled there.
fn first_receiver_on_the_machine(way: &str) -> Engine {
    let mut e = station();
    if way.starts_with("Main") {
        e.observe_rig_receiver(Some(receiver(false)));
    } else {
        e.observe_rig_vfo(false);
    }
    recall_the_machine(&mut e);
    e
}

/// ⛔ The second receiver is used without the first one's repeater, wherever it stands or is turned,
/// and the first one has it when the operator comes back.
#[test]
fn listening_on_the_other_receiver_costs_the_first_one_nothing() {
    type Turn = (&'static str, f64, fn(&mut Engine));
    let turned: [Turn; 7] = [
        ("nothing", 446.0, |_| {}),
        ("typed on 2 m", 146.52, |e| {
            e.set_frequency(146.52, "2m", "FM")
        }),
        ("knob on 2 m", 145.5, |e| read(e, 145.5)),
        ("spot on 2 m", 146.52, |e| {
            e.work_spot("phone", 146.52, "2m")
        }),
        ("typed on 6 m", 52.525, |e| {
            e.set_frequency(52.525, "6m", "FM")
        }),
        ("outside the ham bands, then 2 m", 146.52, |e| {
            read(e, 162.55);
            assert_eq!(e.fm_repeater_config().0, "simplex", "on 162.550");
            read(e, 146.52);
        }),
        ("20 m SSB, then 2 m FM", 146.52, |e| {
            save(e, serde_json::json!({ "phoneMode": "ssb" }));
            e.set_frequency(14.25, "20m", "USB");
            save(e, serde_json::json!({ "phoneMode": "fm" }));
            e.set_frequency(146.52, "2m", "FM");
        }),
    ];
    for (way, press) in PRESSES {
        for left_on in [MACHINE, 145.31] {
            for (what, dial, turn) in turned {
                let what = format!("{way}, {left_on}, {what}");
                let mut e = first_receiver_on_the_machine(way);
                read(&mut e, left_on);
                press(&mut e, true, 446.0);
                assert_eq!(e.fm_repeater_config(), none_on_70cm(), "{what}");
                turn(&mut e);
                assert_eq!(e.settings.dial_mhz, dial, "scene, {what}");
                let (shift, _, tone) = e.fm_repeater_config();
                assert_eq!((shift.as_str(), tone), ("simplex", 0.0), "{what}");
                assert!((e.tx_emission_mhz() - dial).abs() < 1e-9, "{what}: shown");
                press(&mut e, false, left_on);
                assert_eq!(e.fm_repeater_config(), machine(), "{what}: back");
                let input = left_on - 0.6;
                assert!((e.tx_emission_mhz() - input).abs() < 1e-9, "{what}: back");
            }
        }
    }
}

/// Each receiver has the repeater recalled on it.
#[test]
fn each_receiver_keeps_its_own_repeater() {
    let plus = fm("plus", 5_000_000, 88.5);
    for (way, press) in PRESSES {
        let mut e = first_receiver_on_the_machine(way);
        press(&mut e, true, 446.0);
        recall(&mut e, 443.5, "plus", 0, 88.5);
        for _ in 0..2 {
            press(&mut e, false, MACHINE);
            assert_eq!(e.fm_repeater_config(), machine(), "{way}");
            press(&mut e, true, 443.5);
            assert_eq!(e.fm_repeater_config(), plus, "{way}");
        }
    }
}

/// ⛔ The other receiver on the machine's own band is on a channel of its own.
#[test]
fn the_other_receiver_on_the_same_band_has_no_shift() {
    for (way, press) in PRESSES {
        let mut e = first_receiver_on_the_machine(way);
        press(&mut e, true, 146.52);
        assert_eq!(e.fm_repeater_config().0, "simplex", "{way}");
        press(&mut e, false, MACHINE);
        assert_eq!(e.fm_repeater_config(), machine(), "{way}: back");
    }
}

/// Set by hand it stands on both receivers and every band, and what was kept does not come back over
/// it. Another tone for the same memory goes with the memory.
#[test]
fn what_is_changed_in_settings_reaches_both_receivers() {
    for (way, press) in PRESSES {
        let mut e = first_receiver_on_the_machine(way);
        press(&mut e, true, 446.0);
        save(
            &mut e,
            serde_json::json!({ "rptrShift": "plus", "rptrMemoryMhz": 0.0,
                "rptrOffsetOverrideHz": 0, "ctcssToneHz": 67.0 }),
        );
        assert_eq!(e.fm_repeater_config(), fm("plus", 5_000_000, 67.0), "{way}");
        press(&mut e, false, MACHINE);
        assert_eq!(e.fm_repeater_config(), fm("plus", 600_000, 67.0), "{way}");

        // The tone alone, where the memory's counts: it is the memory's new tone.
        let mut e = first_receiver_on_the_machine(way);
        save(&mut e, serde_json::json!({ "ctcssToneHz": 67.0 }));
        press(&mut e, true, 446.0);
        assert_eq!(e.fm_repeater_config(), none_on_70cm(), "{way}: held back");
        press(&mut e, false, MACHINE);
        assert_eq!(e.fm_repeater_config(), fm("minus", 600_000, 67.0), "{way}");
    }
}

/// The radio loop drops a retune because the other receiver was selected at the radio: that one is
/// used without the repeater, and the first one has it. The same with a recall.
#[test]
fn a_retune_dropped_for_the_other_receiver_leaves_the_first_its_repeater() {
    let picks: [Road; 4] = [
        ("dial", |e| e.set_frequency(446.5, "70cm", "FM")),
        ("machine", |e| {
            e.repeater_tune(443.5, "plus", 0, 88.5).unwrap()
        }),
        ("recall", |e| recall(e, 443.5, "plus", 0, 88.5)),
        ("recall on the same band", |e| {
            recall(e, 147.3, "plus", 0, 88.5)
        }),
    ];
    for (pick, go) in picks {
        let mut e = first_receiver_on_the_machine("Main");
        assert!(e.take_immediate_retune());
        go(&mut e);
        e.observe_rig_receiver(Some(receiver(true)));
        e.drop_retune_for_receiver(145_500_000 + 300_000_000, false, None);
        assert_eq!(e.settings.dial_mhz, 445.5, "scene");
        assert_eq!(e.fm_repeater_config().2, 0.0, "{pick}");
        e.observe_rig_receiver(Some(receiver(false)));
        read_after_select(&mut e, MACHINE);
        assert_eq!(e.fm_repeater_config(), machine(), "{pick}");
    }
}

/// ⛔ Of two retunes made before the radio loop looks, a drop puts back what stood ahead of the first.
#[test]
fn a_drop_of_two_retunes_puts_back_the_first_ones_repeater() {
    let mut e = station();
    recall_the_machine(&mut e);
    assert!(e.take_immediate_retune());
    e.repeater_tune(147.3, "plus", 600_000, 88.5).unwrap();
    e.set_frequency(446.0, "70cm", "FM");
    e.drop_retune_for_receiver(146_940_000, false, None);
    assert_eq!(e.fm_repeater_config(), machine());
}
