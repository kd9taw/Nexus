//! The receiver follows the Moon ([`moon_steer`]): WSJT-X's Rx figure to the hertz, a sked frequency
//! only the operator moves, no key while a method is picked, and one list of reasons for a refused
//! pick and for an end. The radio loop's own tests are beside it in `tempo-audio`.

use super::moon_steer::{MoonFigures, MoonMethod};
use super::*;
use crate::settings::OperatingMode;

const SKED: u64 = 144_120_000;
/// A moment well inside a minute, for `moon_due`.
const T: f64 = 1_800_000_010_000.0;

/// SelfDop +424.6 Hz and DxDop -737.4 Hz, with a DX grid.
fn figures(own: &str, dx: Option<&str>, _: f64, _: i64) -> Option<(f64, Option<f64>)> {
    (!own.is_empty()).then_some((424.6, dx.map(|_| -737.4)))
}

/// Figures that move 1 Hz a second.
fn moving(_: &str, _: Option<&str>, _: f64, unix: i64) -> Option<(f64, Option<f64>)> {
    Some((2.0 * (unix - (T / 1e3) as i64) as f64 + 400.0, None))
}

fn station() -> Engine {
    let mut e = Engine::new("W9XYZ", "EN37", 0);
    e.set_operating_mode("digital", false);
    e.set_tier(Tier::Jt65);
    e.set_frequency(SKED as f64 / 1e6, "2m", "USB");
    e.set_cat_status(Some(true), String::new());
    e
}

fn picked(method: MoonMethod, figures: MoonFigures) -> Engine {
    let mut e = station();
    e.moon_pick(Some(method), "JN02", figures).unwrap();
    e
}

/// A radio on the other side: its dial, what it makes of a write, and whether it answers.
struct Radio {
    dial: u64,
    last: u64,
    step: u64,
    answers: bool,
    /// Of a write it does not answer: whether it took it all the same.
    takes: bool,
    writes: Vec<u64>,
}

impl Radio {
    fn new(step: u64) -> Self {
        Self {
            dial: SKED,
            last: SKED,
            step,
            answers: true,
            takes: false,
            writes: Vec::new(),
        }
    }

    /// A second of the radio loop: what is due goes out, and then the dial is read.
    fn second(&mut self, e: &mut Engine, now: f64) {
        if let Some(write) = e.moon_due(now, true, true) {
            e.moon_writes(write, now);
        }
        let dial = e.rig_dial_hz();
        if dial != self.last {
            self.writes.push(dial);
            if self.answers || self.takes {
                self.dial = (dial + self.step / 2) / self.step * self.step;
            }
            if self.answers {
                self.last = dial;
                e.rig_dial_applied(dial);
            } else {
                e.moon_not_taken();
            }
        }
        e.rig_freq_read(self.dial);
        if self.dial != self.last {
            self.last = self.dial;
            e.observe_rig_freq(self.dial);
        }
    }
}

fn state(e: &Engine) -> String {
    e.snapshot().radio.moon_steer.expect("shown").state
}

#[test]
fn the_receive_frequency_is_the_sked_plus_wsjtxs_rx_figure() {
    // astro.cpp:195-213: method 1 takes DxDop, method 2 the half of SelfDop, both whole hertz.
    let mut e = station();
    assert_eq!(e.rig_dial_hz(), SKED, "None");
    assert_eq!(e.moon_due(T, true, true), None);
    for (method, rx) in [(MoonMethod::Constant, 212), (MoonMethod::Full, -737)] {
        let mut e = picked(method, figures);
        Radio::new(1).second(&mut e, T);
        assert_eq!(e.rig_dial_hz() as i64, SKED as i64 + rx, "{method:?}");
        assert_eq!(e.settings.dial_hz(), SKED, "the dial stays the sked");
        let shown = e.snapshot().radio.moon_steer.unwrap();
        assert_eq!((shown.rx_hz, shown.state.as_str()), (rx, "follows"));
    }
    // Half of an odd figure falls towards zero on both sides, as C++ divides integers.
    let odd: MoonFigures = |_, _, _, _| Some((-425.0, None));
    let mut e = picked(MoonMethod::Constant, odd);
    Radio::new(1).second(&mut e, T);
    assert_eq!(e.rig_dial_hz(), SKED - 212);
    // None again: back on the sked frequency.
    e.moon_pick(None, "", figures).unwrap();
    assert_eq!(e.rig_dial_hz(), SKED);
    assert_eq!(e.snapshot().radio.moon_steer, None);
}

#[test]
fn an_hour_leaves_the_sked_alone_and_a_turn_of_the_knob_moves_it() {
    for step in [1, 10, 20, 50, 100] {
        let mut e = picked(MoonMethod::Constant, moving);
        let mut radio = Radio::new(step);
        for s in 0..3600 {
            // Of ten writes one is lost, and of one only the answer.
            radio.answers = s % 10 != 7 && s % 10 != 3;
            radio.takes = s % 10 == 3;
            radio.second(&mut e, T + 1e3 * f64::from(s));
            assert_eq!(e.settings.dial_hz(), SKED, "step {step}, second {s}");
        }
        assert!(radio.writes.len() > 2_000, "premise: it followed");
        radio.answers = true;
        // Read as turned before the next write, as the loop reads it.
        radio.dial += 1_000;
        radio.last = radio.dial;
        e.observe_rig_freq(radio.dial);
        for s in 3600..3700 {
            radio.second(&mut e, T + 1e3 * f64::from(s));
            assert_eq!(
                e.settings.dial_hz(),
                SKED + 1_000,
                "step {step}, second {s}"
            );
        }
    }
}

#[test]
fn a_dial_tuned_in_nexus_is_the_new_sked_and_goes_out_steered_at_once() {
    let mut e = picked(MoonMethod::Constant, figures);
    let mut radio = Radio::new(1);
    radio.second(&mut e, T);
    e.set_frequency(144.125, "2m", "USB");
    // In the second after, in the quiet end of the minute.
    let quiet = T + 47e3;
    assert_eq!((quiet / 1e3) % 60.0, 57.0);
    radio.second(&mut e, quiet);
    assert_eq!(radio.writes, [SKED + 212, SKED + 5_212]);
    assert_eq!(e.settings.dial_hz(), SKED + 5_000);
    // One the radio does not take leaves it where it was, and the dial goes back with it.
    e.set_frequency(144.130, "2m", "USB");
    radio.answers = false;
    radio.second(&mut e, T + 60e3);
    e.observe_rig_freq(radio.dial);
    assert_eq!(e.settings.dial_hz(), SKED + 5_000);
}

/// A on the sked frequency and B 40 kHz up, picked by the A and B buttons for an hour, with a
/// figure that goes on moving. Each VFO keeps its own sked frequency, on a radio that rounds too.
#[test]
fn vfo_b_and_back_leaves_each_vfo_its_own_sked() {
    const B: u64 = SKED + 40_000;
    for step in [1, 10, 100] {
        let mut e = picked(MoonMethod::Constant, moving);
        let mut radio = Radio::new(step);
        let mut other = B;
        for s in 0..3600 {
            let on_b = s / 60 % 2 == 1;
            if s > 0 && s % 60 == 0 {
                std::mem::swap(&mut radio.dial, &mut other);
                radio.last = radio.dial;
                e.observe_rig_freq_after_vfo_select(radio.dial, false);
            }
            radio.second(&mut e, T + 1e3 * f64::from(s));
            let sked = if on_b { B } else { SKED };
            assert_eq!(e.settings.dial_hz(), sked, "step {step}, second {s}");
        }
        // A knob turned nine times on B does not make the station forget A.
        std::mem::swap(&mut radio.dial, &mut other);
        radio.last = radio.dial;
        e.observe_rig_freq_after_vfo_select(radio.dial, false);
        let on = e.settings.dial_hz();
        for s in 3600..3620 {
            radio.dial += 1_000;
            radio.last = radio.dial;
            e.observe_rig_freq(radio.dial);
            radio.second(&mut e, T + 2e3 * f64::from(s));
        }
        assert_eq!(e.settings.dial_hz(), on + 20_000, "step {step}");
        // None on this VFO, and then the other one, still where it was steered to.
        e.moon_pick(None, "", moving).unwrap();
        e.observe_rig_freq_after_vfo_select(other, false);
        assert!([SKED, B].contains(&e.settings.dial_hz()), "step {step}");
        assert_ne!(e.settings.dial_hz(), on, "step {step}");
    }
}

/// B stands on the very dial A was steered to, so the select changes nothing the loop could read. A
/// is left there all the same.
#[test]
fn a_vfo_left_for_one_on_the_same_dial_keeps_its_sked() {
    let mut e = picked(MoonMethod::Constant, moving);
    let mut radio = Radio::new(1);
    radio.second(&mut e, T);
    let a = radio.dial;
    e.request_vfo(true);
    assert_eq!(e.take_vfo_apply(), Some(true));
    for s in 1..40 {
        radio.second(&mut e, T + 1e3 * f64::from(s));
        assert_eq!(e.settings.dial_hz(), SKED, "on B");
    }
    e.request_vfo(false);
    assert_eq!(e.take_vfo_apply(), Some(false));
    e.observe_rig_freq_after_vfo_select(a, false);
    assert_eq!(e.settings.dial_hz(), SKED, "back on A");
}

/// The other VFO picked at the radio, which no radio of this kind tells: it looks like a turn of the
/// knob, and back on the first one its sked frequency stands to the hertz, however long it was left.
#[test]
fn the_other_vfo_picked_at_the_radio_and_back_leaves_the_sked() {
    let mut e = picked(MoonMethod::Constant, moving);
    let mut radio = Radio::new(1);
    let mut other = SKED + 40_000;
    for s in 0..1200 {
        if s > 0 && s % 300 == 0 {
            // Read before the next write, as the loop reads it.
            std::mem::swap(&mut radio.dial, &mut other);
            radio.last = radio.dial;
            e.observe_rig_freq(radio.dial);
        }
        radio.second(&mut e, T + 1e3 * f64::from(s));
        if s / 300 % 2 == 0 {
            assert_eq!(e.settings.dial_hz(), SKED, "second {s}");
        }
    }
}

/// B was picked and A again; later the knob comes over the very dial A was left on, and stands for
/// what it was turned, not for the sked frequency of then.
#[test]
fn the_knob_on_a_dial_a_vfo_was_left_on_is_still_the_knob() {
    let mut e = picked(MoonMethod::Constant, moving);
    let mut radio = Radio::new(1);
    radio.second(&mut e, T);
    let left = radio.dial;
    for (on_b, dial) in [(true, SKED + 40_000), (false, left)] {
        e.request_vfo(on_b);
        assert_eq!(e.take_vfo_apply(), Some(on_b));
        (radio.dial, radio.last) = (dial, dial);
        e.observe_rig_freq_after_vfo_select(dial, false);
        assert_eq!(e.settings.dial_hz() == SKED, !on_b, "premise");
    }
    for s in 1..=300 {
        radio.second(&mut e, T + 1e3 * f64::from(s));
    }
    assert_eq!(radio.dial, left + 300, "premise: it followed");
    (radio.dial, radio.last) = (left, left);
    e.observe_rig_freq(left);
    assert_eq!(e.settings.dial_hz(), SKED - 300);
}

/// THE RULE: a dial Nexus steered the radio to is never the sked frequency, whoever hands it in as
/// the dial of a newly selected VFO or receiver, and as often as it comes.
#[test]
fn a_steered_dial_handed_back_is_never_the_sked() {
    let mut e = picked(MoonMethod::Constant, moving);
    let mut radio = Radio::new(1);
    for s in 0..50 {
        radio.second(&mut e, T + 1e3 * f64::from(s));
        assert_ne!(radio.dial, SKED, "premise: steered");
        e.observe_rig_freq_after_vfo_select(radio.dial, false);
        assert_eq!(e.settings.dial_hz(), SKED, "select {s}");
        e.drop_retune_for_receiver(radio.dial, false, None);
        assert_eq!(e.settings.dial_hz(), SKED, "dropped retune {s}");
    }
    // A frequency tuned in Nexus and dropped: back to the sked frequency before it.
    e.set_frequency(144.130, "2m", "USB");
    e.drop_retune_for_receiver(radio.dial, false, None);
    assert_eq!(e.settings.dial_hz(), SKED);
    // None is picked, and its way back to the sked frequency is dropped.
    radio.second(&mut e, T + 50e3);
    e.moon_pick(None, "", moving).unwrap();
    e.drop_retune_for_receiver(radio.dial, false, None);
    assert_eq!(e.settings.dial_hz(), SKED);
    // The same where it ends by itself, far from every dial left above.
    e.moon_pick(Some(MoonMethod::Constant), "", moving).unwrap();
    let mut radio = Radio::new(1);
    radio.second(&mut e, T + 2_000e3);
    assert_eq!(radio.dial, SKED + 2_200, "premise: steered");
    e.request_rit(50);
    assert_eq!(e.moon_due(T + 2_001e3, true, true), None);
    assert_eq!(state(&e), "rit", "premise");
    e.drop_retune_for_receiver(radio.dial, false, None);
    assert_eq!(e.settings.dial_hz(), SKED);
    // CONTROL: another dial is the new VFO's own.
    e.observe_rig_freq_after_vfo_select(SKED + 7_000, false);
    assert_eq!(e.settings.dial_hz(), SKED + 7_000);
}

#[test]
fn a_clock_set_back_does_not_stop_the_writes() {
    let mut e = picked(MoonMethod::Constant, moving);
    let mut radio = Radio::new(1);
    radio.second(&mut e, T);
    let back = T - 600e3;
    for s in 0..10 {
        radio.second(&mut e, back + 1e3 * f64::from(s));
    }
    assert!(radio.writes.len() >= 10, "{:?}", radio.writes);
    assert_eq!(e.settings.dial_hz(), SKED);
}

/// The mic key at the radio transmits where the radio is, so the license is judged there and not on
/// the sked frequency: at the pick, and when the figure moves across the edge.
#[test]
fn the_license_is_judged_where_the_radio_is_and_not_on_the_sked() {
    let up: MoonFigures = |_, _, _, _| Some((10_000.0, None));
    let down: MoonFigures = |_, _, _, _| Some((-10_000.0, None));
    let at = |mhz: f64, figures| {
        let mut e = station();
        e.set_license_class("extra");
        e.set_frequency(mhz, "2m", "USB");
        let picked = e.moon_pick(Some(MoonMethod::Constant), "", figures);
        (e, picked)
    };
    // Data is allowed from 144.100 on, the audio counted. The sked frequency inside, the radio out…
    assert_eq!(at(144.102, down).1, Err("license"));
    assert_eq!(at(144.102, up).1, Ok(()));
    // …and the other way round.
    assert_eq!(at(144.096, up).1, Ok(()));
    assert_eq!(at(144.096, down).1, Err("license"));
    // Under way: the figure takes the radio over the edge, and it is back on the sked frequency.
    let falling: MoonFigures = |_, _, _, unix| {
        let s = (unix - (T / 1e3) as i64).max(0);
        Some((-400.0 * s as f64, None))
    };
    let (mut e, picked) = at(144.102, falling);
    assert_eq!(picked, Ok(()));
    let mut radio = Radio::new(1);
    radio.dial = 144_102_000;
    radio.last = radio.dial;
    for s in 0..40 {
        radio.second(&mut e, T + 1e3 * f64::from(s));
        let (mhz, frame) = (radio.dial as f64 / 1e6, e.tx_data_frame());
        let allowed = e.emission_in_use_allowed_as(OperatingMode::Digital, mhz, frame);
        assert!(allowed, "second {s}: {mhz}");
    }
    assert!(radio.writes.len() > 5, "premise: it followed");
    assert_eq!(state(&e), "license");
    assert_eq!(
        (radio.dial, e.settings.dial_hz()),
        (144_102_000, 144_102_000)
    );
}

#[test]
fn a_write_without_an_answer_is_followed_by_the_one_of_its_own_second() {
    let mut e = picked(MoonMethod::Constant, moving);
    let mut radio = Radio::new(1);
    radio.second(&mut e, T);
    radio.answers = false;
    radio.second(&mut e, T + 1e3);
    assert_eq!(state(&e), "waiting");
    radio.answers = true;
    radio.second(&mut e, T + 2e3);
    assert_eq!(state(&e), "follows");
    assert_eq!(radio.writes, [SKED + 200, SKED + 201, SKED + 202]);
    assert_eq!(e.settings.dial_hz(), SKED);
    // One that never answers holds the loop three times, and then once in ten seconds.
    radio.answers = false;
    radio.writes.clear();
    for s in 3..25 {
        radio.second(&mut e, T + 1e3 * f64::from(s));
    }
    assert_eq!(radio.writes.len(), 4, "{:?}", radio.writes);
}

#[test]
fn nothing_keys_while_a_method_is_picked_and_the_words_name_none() {
    let mut e = station();
    e.set_license_class("extra");
    e.set_tx_enabled(true);
    e.start_cq(None).unwrap();
    let ready = e.poll_tx(0);
    let ready = if ready.is_empty() {
        e.poll_tx(1)
    } else {
        ready
    };
    assert!(!ready.is_empty(), "premise: with None the CQ goes out");
    e.set_tune(true);
    assert!(e.tuning, "premise: with None Tune does");
    e.set_tune(false);
    for class in ["extra", "open"] {
        let mut e = station();
        e.set_license_class(class);
        e.set_tx_enabled(true);
        let _ = e.start_cq(None);
        e.moon_pick(Some(MoonMethod::Constant), "", figures)
            .unwrap();
        assert!(!e.tx_allowed(), "{class}");
        assert!((0..4).all(|slot| e.poll_tx(slot).is_empty()), "{class}");
        e.set_tune(true);
        assert!(!e.tuning, "{class}");
        for words in [
            e.other_dial_lock_text().unwrap(),
            e.refused_dial_words("the license").to_string(),
        ] {
            assert!(words.contains("Pick None"), "{words}");
        }
        e.moon_pick(None, "", figures).unwrap();
        assert!(e.tx_allowed(), "{class}: with None as before");
        assert_eq!(e.other_dial_lock_text(), None);
    }
}

type Scene = (&'static str, fn(&mut Engine));
/// What refuses a pick, and ends the steering when it comes up in it.
const REASONS: [Scene; 9] = [
    ("mode", |e| e.set_tier(Tier::Ft8)),
    ("mode", |e| {
        // Q65 at another period than 60 s.
        let mut s = e.settings().clone();
        s.q65_period_s = 30;
        e.apply_settings(s);
        e.set_tier(Tier::Q65);
    }),
    ("mode", |e| e.set_operating_mode("phone", false)),
    ("below50", |e| e.set_frequency(28.120, "10m", "USB")),
    ("noGrid", |e| e.settings.mygrid.clear()),
    ("split", |e| e.request_split(Some(144.125))),
    ("rit", |e| e.request_rit(50)),
    ("xit", |e| e.request_xit(50)),
    ("license", |e| {
        // Where only CW is allowed: a General's data on 144.050.
        e.set_license_class("general");
        e.set_frequency(144.050, "2m", "USB");
    }),
];

#[test]
fn a_pick_is_refused_with_its_own_reason_and_the_same_reason_ends_the_steering() {
    for (why, scene) in REASONS {
        let mut e = station();
        scene(&mut e);
        let refused = e.moon_pick(Some(MoonMethod::Constant), "JN02", figures);
        assert_eq!(refused, Err(why));
        assert!(!e.moon_steering(), "{why}");

        let mut e = picked(MoonMethod::Constant, figures);
        let mut radio = Radio::new(1);
        radio.second(&mut e, T);
        assert_ne!(radio.dial, SKED);
        scene(&mut e);
        let sked = e.settings.dial_hz();
        radio.second(&mut e, T + 1e3);
        assert!(!e.moon_steering(), "{why}");
        assert_eq!((radio.dial, e.rig_dial_hz()), (sked, sked), "{why}");
        let shown = e.snapshot().radio.moon_steer.unwrap();
        assert_eq!((shown.method.as_str(), shown.state.as_str()), ("none", why));
        assert_eq!(e.other_dial_lock_text(), None, "{why}");
    }
    // At the pick alone.
    let pick = |e: &mut Engine, method, dx| e.moon_pick(Some(method), dx, figures);
    let mut e = station();
    assert_eq!(pick(&mut e, MoonMethod::Full, " "), Err("noDxGrid"));
    assert_eq!(pick(&mut e, MoonMethod::Constant, ""), Ok(()));
    let mut e = station();
    e.set_cat_status(Some(false), String::new());
    assert_eq!(pick(&mut e, MoonMethod::Full, "JN02"), Err("noCat"));
    let mut e = station();
    e.observe_rig_ptt(true);
    assert_eq!(pick(&mut e, MoonMethod::Full, "JN02"), Err("keyed"));
    // Q65-60 is WSJT-X's other moonbounce mode here.
    let mut e = station();
    let mut s = e.settings().clone();
    s.q65_period_s = 60;
    e.apply_settings(s);
    e.set_tier(Tier::Q65);
    assert_eq!(pick(&mut e, MoonMethod::Full, "JN02"), Ok(()));
}

#[test]
fn a_satellite_picked_refuses_a_pick_and_ends_the_steering() {
    let bird = tempo_core::doppler::Transponder {
        uplink_centre_hz: 145_850_000,
        downlink_centre_hz: 436_795_000,
        invert: false,
        half_width_hz: 0,
    };
    let mut e = picked(MoonMethod::Constant, figures);
    Radio::new(1).second(&mut e, T);
    e.set_sat_transponder(Some(("SO-50".into(), 0, bird)));
    assert!(e.sat_tune.is_some(), "premise: held");
    assert_eq!(e.moon_due(T + 1e3, true, true), None);
    assert_eq!(state(&e), "satellite");
    let again = e.moon_pick(Some(MoonMethod::Constant), "", figures);
    assert_eq!(again, Err("satellite"));
}

#[test]
fn another_radio_ends_the_steering_and_the_one_left_is_owed_the_sked_frequency() {
    let mut e = station();
    e.settings.ensure_radio_profiles();
    e.settings.sync_active_from_flat();
    let from = e.settings.active_radio;
    let other = e.add_radio();
    e.set_active_radio(from);
    e.set_cat_status(Some(true), String::new());
    e.moon_pick(Some(MoonMethod::Constant), "", figures)
        .unwrap();
    Radio::new(1).second(&mut e, T);
    // B is picked, on the same dial: A is left on it.
    e.request_vfo(true);
    assert_eq!(e.take_vfo_apply(), Some(true));
    assert_eq!(e.moon_vfos, [(SKED + 212, SKED)], "premise");
    e.set_active_radio(other);
    assert_eq!(e.settings.active_radio, other, "premise: changed");
    assert_eq!(state(&e), "radio");
    assert_eq!(e.take_moon_left(), Some(SKED));
    assert_eq!(e.take_moon_left(), None, "once");
    // What was left on that radio says nothing of this one's VFOs.
    e.observe_rig_freq_after_vfo_select(SKED + 212, false);
    assert_eq!(e.settings.dial_hz(), SKED + 212);
    let left = e.settings.radios.iter().find(|p| p.id == from).unwrap();
    assert_eq!((left.last_dial_mhz * 1e6).round() as u64, SKED);
}

#[test]
fn the_log_and_the_saved_dial_carry_the_sked_frequency() {
    let freq = |e: &Engine| e.log_frequencies();
    let plain = freq(&station());
    let mut e = picked(MoonMethod::Constant, figures);
    Radio::new(1).second(&mut e, T);
    assert_ne!(e.rig_dial_hz(), SKED);
    assert_eq!(freq(&e), plain);
    assert_eq!(e.snapshot().radio.dial_mhz, SKED as f64 / 1e6);
}

#[test]
fn a_start_is_on_none_and_with_none_nothing_is_done() {
    let mut e = Engine::new("W9XYZ", "EN37", 0);
    assert!(!e.moon_steering());
    assert_eq!(e.moon_due(T, true, true), None);
    assert_eq!(e.rig_dial_hz(), e.settings.dial_hz());
    assert_eq!(e.snapshot().radio.moon_steer, None);
    e.observe_rig_freq(14_080_000);
    assert_eq!(e.settings.dial_hz(), 14_080_000, "a knob is read as it was");
    assert_eq!(e.settings.operating_mode, OperatingMode::Digital);
    // A method picked is kept nowhere: the settings the next start reads do not know it.
    let e = picked(MoonMethod::Full, figures);
    let mut next = Engine::new("W9XYZ", "EN37", 0);
    next.apply_settings(e.settings().clone());
    assert!(!next.moon_steering());
}
