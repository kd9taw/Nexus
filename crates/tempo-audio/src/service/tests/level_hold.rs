//! POWER AND MIC GAIN AFTER A BAND OR MODE CHANGE ON AN FT-991A (#707), through the radio loop.
//!
//! The operator's report: the radio puts an old power or microphone gain back from its band stack
//! when the band or the mode changes, and the loop, which had written its own value once and seen it
//! taken, never sent it again. The stand-in below does what the report says; that the radio does so
//! is the operator's finding on their own FT-991A, not something read in a manual.
//!
//! What each test asks: what stands on the RADIO at the end, and whether any level line went out
//! while it was keyed.

use super::*;

/// The stand-in's state: what the radio is on, and what its band stack puts back.
#[derive(Default)]
struct Set {
    hz: u64,
    mode: String,
    power: f32,
    mic: f32,
    /// What a change onto this band (or into this mode) puts back: `(name, power, mic)`.
    stack: Vec<(&'static str, f32, f32)>,
    /// The band stack answers a level read with the old value for this many reads first.
    late: usize,
    pending: Option<(usize, f32, f32)>,
    /// The most power it can make here: a write above it is taken as this much.
    most: f32,
    keyed: bool,
    /// It refuses every level write.
    refuse: bool,
    /// Every line, and whether the radio was keyed when it came.
    log: Vec<(String, bool)>,
}

impl Set {
    fn recall(&mut self, name: &str) {
        let Some(&(_, p, m)) = self.stack.iter().find(|(n, ..)| *n == name) else {
            return;
        };
        if self.late == 0 {
            (self.power, self.mic) = (p, m);
        } else {
            self.pending = Some((self.late, p, m));
        }
    }
    fn tune(&mut self, hz: u64) {
        let band = |hz: u64| tempo_app::bandplan::band_for_dial(hz as f64 / 1e6).unwrap_or("?");
        let (from, to) = (band(self.hz), band(hz));
        self.hz = hz;
        if from != to {
            self.recall(to);
        }
    }
    fn set_mode(&mut self, mode: &str) {
        if self.mode != mode {
            self.mode = mode.to_string();
            self.recall(mode);
        }
    }
    fn read_level(&mut self) {
        if let Some((n, p, m)) = self.pending.take() {
            if n == 0 {
                (self.power, self.mic) = (p, m);
            } else {
                self.pending = Some((n - 1, p, m));
            }
        }
    }
    fn answer(&mut self, line: &str) -> String {
        self.log.push((line.to_string(), self.keyed));
        let ok = "RPRT 0\n".to_string();
        let p: Vec<&str> = line.split_whitespace().collect();
        let voice = !self.mode.starts_with("CW") && !self.mode.starts_with("RTTY");
        match p.as_slice() {
            ["f"] => format!("{}\n", self.hz),
            ["t"] => format!("{}\n", u8::from(self.keyed)),
            ["m"] => format!("{}\n2400\n", self.mode),
            ["T", on] => {
                self.keyed = *on != "0";
                ok
            }
            ["F", hz] => {
                self.tune(hz.parse::<f64>().unwrap() as u64);
                ok
            }
            ["M", mode, ..] => {
                self.set_mode(mode);
                ok
            }
            ["l", "RFPOWER"] => {
                self.read_level();
                format!("{:.6}\n", self.power)
            }
            // Hamlib's driver for this radio asks nothing in CW and RTTY and answers 0.
            ["l", "MICGAIN"] => format!("{:.6}\n", if voice { self.mic } else { 0.0 }),
            ["L", ..] if self.refuse => "RPRT -9\n".to_string(),
            ["L", "RFPOWER", v] => {
                self.power = v.parse::<f32>().unwrap().min(self.most);
                ok
            }
            ["L", "MICGAIN", v] => {
                if voice {
                    self.mic = v.parse().unwrap();
                }
                ok
            }
            _ => ok,
        }
    }
}

struct Scene {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    rig: Rig,
    backend: MockBackend,
    station: StationSinks,
    radio: Arc<Mutex<Set>>,
    t: f64,
}

impl Scene {
    /// Phone on 20 m, the radio on Hamlib model `model`, whose stack holds 100 % and mic 0.9 for
    /// 40 m, for 2 m and for its CW and FM modes.
    fn new(model: u32) -> Self {
        use std::io::{BufRead, BufReader, Write};
        let radio = Arc::new(Mutex::new(Set {
            hz: 14_250_000,
            mode: "USB".into(),
            power: 0.7,
            mic: 0.6,
            most: 1.0,
            stack: vec![
                ("20m", 0.9, 0.8),
                ("40m", 1.0, 0.9),
                ("17m", 0.3, 0.2),
                ("2m", 0.5, 0.9),
                ("CW", 1.0, 0.9),
                ("FM", 1.0, 0.9),
                ("PKTUSB", 1.0, 0.9),
            ],
            ..Default::default()
        }));
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
        let served = Arc::clone(&radio);
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut out) = stream else { break };
                let Ok(input) = out.try_clone() else { continue };
                for line in BufReader::new(input).lines() {
                    let Ok(line) = line else { break };
                    let reply = served.lock().unwrap().answer(line.trim());
                    if out.write_all(reply.as_bytes()).is_err() {
                        break;
                    }
                }
            }
        });
        let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
        {
            let mut e = engine.lock().unwrap();
            let mut s = e.settings().clone();
            s.rig_model = model;
            e.apply_settings(s);
            e.set_license_class("extra");
            e.set_operating_mode("phone", false);
            e.set_frequency(14.250, "20m", "USB");
        }
        let mut state = loop_state_for(&engine);
        state.rx_ranges_probed = true;
        state.tuner_probed = true;
        let mut rig = Rig::rigctld(&addr);
        rig.set_slow_transport(false);
        // An even FT8 boundary ahead of the real clock.
        let t = ((now_unix_ms() + 30_000.0) / 30_000.0).ceil() * 30_000.0;
        let mut s = Scene {
            engine,
            state,
            rig,
            backend: MockBackend::new(),
            station: StationSinks::new(),
            radio,
            t,
        };
        s.run(6_000.0);
        s
    }
    /// The operator's own levels: 50 % and mic 0.4, taken by the radio and read back.
    fn with_levels(model: u32) -> Self {
        let mut s = Self::new(model);
        s.set(0.5, 0.4);
        s
    }
    fn set(&mut self, power: f32, mic: f32) {
        {
            let mut e = self.eng();
            e.set_rf_power(power);
            e.set_mic_gain(mic);
        }
        self.run(4_000.0);
        assert_eq!(
            self.on_radio(),
            (power, mic),
            "premise: the radio took both"
        );
        self.radio().log.clear();
    }
    fn eng(&self) -> std::sync::MutexGuard<'_, Engine> {
        self.engine.lock().unwrap()
    }
    fn radio(&self) -> std::sync::MutexGuard<'_, Set> {
        self.radio.lock().unwrap()
    }
    fn on_radio(&self) -> (f32, f32) {
        let r = self.radio();
        (r.power, r.mic)
    }
    /// `ms` of loop time, in 50 ms ticks.
    fn run(&mut self, ms: f64) {
        let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
        let end = self.t + ms;
        while self.t < end {
            self.t += 50.0;
            self.state
                .step(
                    &self.engine,
                    &mut self.backend,
                    &mut self.rig,
                    &sinks,
                    self.t,
                    &mut ra,
                    &mut rr,
                    &mut self.station,
                )
                .unwrap();
        }
    }
    /// The level writes so far: the line, and whether the radio was keyed.
    fn writes(&self) -> Vec<(String, bool)> {
        self.radio()
            .log
            .iter()
            .filter(|(l, _)| l.starts_with("L RFPOWER") || l.starts_with("L MICGAIN"))
            .cloned()
            .collect()
    }
    fn none_into_a_key(&self) {
        let w = self.writes();
        assert!(
            w.iter().all(|(_, keyed)| !keyed),
            "a level written into a key: {w:?}"
        );
    }
}

const FT991: u32 = 1035;

/// ⭐ PROMISE 1: a band change made in Nexus, there and back.
#[test]
fn power_and_mic_gain_stand_after_a_band_change_in_nexus() {
    let mut s = Scene::with_levels(FT991);
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(4_000.0);
    assert_eq!(s.radio().hz, 7_200_000, "premise: the radio is on 40 m");
    assert_eq!(s.on_radio(), (0.5, 0.4), "40 m: {:?}", s.writes());
    s.eng().set_frequency(14.250, "20m", "USB");
    s.run(4_000.0);
    assert_eq!(s.on_radio(), (0.5, 0.4), "20 m: {:?}", s.writes());
    // …and a band with the same mode on it, so the band alone is the reason.
    s.eng().set_frequency(18.130, "17m", "USB");
    s.run(4_000.0);
    assert_eq!(s.radio().hz, 18_130_000, "premise: the radio is on 17 m");
    assert_eq!(s.on_radio(), (0.5, 0.4), "17 m: {:?}", s.writes());
}

/// …and one put back late, after the first reading had still shown Nexus's level.
#[test]
fn a_band_stack_that_acts_late_is_caught_too() {
    let mut s = Scene::with_levels(FT991);
    s.radio().late = 1;
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(5_000.0);
    assert_eq!(s.on_radio(), (0.5, 0.4), "{:?}", s.writes());
}

/// ⭐ PROMISE 2: a mode change made in Nexus: to FM and back, and to CW, where the microphone gain is
/// left alone (the radio's driver has none there) and stands again back in USB.
#[test]
fn power_and_mic_gain_stand_after_a_mode_change_in_nexus() {
    let mut s = Scene::with_levels(FT991);
    s.eng().request_sideband_override(Some("FM"));
    s.run(5_000.0);
    assert_eq!(s.radio().mode, "FM", "premise");
    assert_eq!(s.on_radio(), (0.5, 0.4), "FM: {:?}", s.writes());
    s.eng().request_sideband_override(None);
    s.run(5_000.0);
    s.radio().log.clear();
    s.eng().set_operating_mode("cw", false);
    s.run(5_000.0);
    assert_eq!(s.radio().mode, "CW", "premise");
    assert_eq!(s.on_radio().0, 0.5, "CW: {:?}", s.writes());
    assert!(
        !s.writes().iter().any(|(l, _)| l.starts_with("L MICGAIN")),
        "no microphone gain in CW: {:?}",
        s.writes()
    );
    s.eng().set_operating_mode("phone", false);
    s.run(5_000.0);
    assert_eq!(s.on_radio(), (0.5, 0.4), "USB again: {:?}", s.writes());
}

/// …and at the first reading after it, as after a band change, wherever in the four polls between two
/// mode reads it comes: Nexus knows its own mode change and does not wait to read it back.
#[test]
fn a_mode_change_in_nexus_is_put_right_at_the_first_reading() {
    for wait in [0.0, 750.0, 1_500.0, 2_250.0] {
        let mut s = Scene::with_levels(FT991);
        s.run(wait);
        s.eng().request_sideband_override(Some("FM"));
        s.run(1_000.0);
        assert_eq!(s.radio().mode, "FM", "premise");
        assert_eq!(s.on_radio(), (0.5, 0.4), "{wait} ms: {:?}", s.writes());
    }
}

/// ⭐ PROMISE 3: a band key, a mode key or a memory pressed on the radio itself. The mode is read back
/// every fourth poll only, so the level is seen to move up to three seconds before the mode is.
#[test]
fn power_and_mic_gain_stand_after_a_change_at_the_radio() {
    type Press = fn(&mut Set);
    let presses: [(&str, Press); 3] = [
        ("band key", |r| r.tune(7_200_000)),
        ("mode key", |r| r.set_mode("FM")),
        ("memory", |r| {
            r.tune(146_520_000);
            r.set_mode("FM");
        }),
    ];
    for (what, press) in presses {
        // Pressed at every point of the four-poll round.
        for wait in [0.0, 750.0, 1_500.0, 2_250.0] {
            let mut s = Scene::with_levels(FT991);
            s.run(wait);
            press(&mut s.radio());
            s.run(8_000.0);
            assert_eq!(
                s.on_radio(),
                (0.5, 0.4),
                "{what}, {wait} ms: {:?}",
                s.writes()
            );
        }
    }
}

/// ⭐ PROMISE 4: a level turned on the radio's own knob is the operator's. Nexus writes nothing over
/// it, not at once and not after the next band or mode change; the next move of the slider in Nexus
/// takes the level back.
#[test]
fn a_level_turned_at_the_radio_is_left_alone() {
    let mut s = Scene::with_levels(FT991);
    {
        let mut r = s.radio();
        (r.power, r.mic) = (0.2, 0.1);
        r.stack.clear();
    }
    s.run(8_000.0);
    s.radio().set_mode("AM");
    s.run(5_000.0);
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(4_000.0);
    s.eng().request_sideband_override(Some("FM"));
    s.run(5_000.0);
    assert_eq!(s.on_radio(), (0.2, 0.1));
    assert_eq!(s.writes(), vec![], "nothing over the operator's knob");
    s.radio().stack = vec![("20m", 1.0, 0.9)];
    s.set(0.3, 0.5);
    s.eng().set_frequency(14.250, "20m", "USB");
    s.run(5_000.0);
    assert_eq!(
        s.on_radio(),
        (0.3, 0.5),
        "the slider's again: {:?}",
        s.writes()
    );
}

/// …and a knob turned a moment before a band change counts as the knob, not as the band stack.
#[test]
fn a_knob_turned_just_before_a_band_change_is_left_alone() {
    let mut s = Scene::with_levels(FT991);
    s.radio().stack.clear();
    s.radio().power = 0.2;
    s.run(1_000.0);
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(5_000.0);
    assert_eq!(s.on_radio().0, 0.2, "{:?}", s.writes());
}

/// ⭐ PROMISE 5: never into a key. The microphone at the radio is pressed right after the band key,
/// before the loop has asked whether it is; and PTT in Nexus is held across a change on the radio.
/// Both are put right once the key is up.
#[test]
fn no_level_is_written_into_a_key() {
    for at_the_radio in [true, false] {
        // The change comes at each tenth of the poll's round.
        for step in 0..10 {
            let mut s = Scene::with_levels(FT991);
            s.run(f64::from(step) * 100.0);
            {
                let mut r = s.radio();
                r.tune(7_200_000);
                r.keyed = at_the_radio;
            }
            if !at_the_radio {
                let mut e = s.eng();
                e.set_tx_enabled(true);
                e.set_ptt(true);
            }
            s.run(3_000.0);
            s.none_into_a_key();
            assert!(s.radio().keyed, "premise: keyed all the while");
            if at_the_radio {
                s.radio().keyed = false;
            } else {
                s.eng().set_ptt(false);
            }
            s.run(6_000.0);
            s.none_into_a_key();
            assert_eq!(
                s.on_radio(),
                (0.5, 0.4),
                "at the radio {at_the_radio}, step {step}: after the key: {:?}",
                s.writes()
            );
        }
    }
}

/// ⭐ PROMISE 6: a tune at reduced power keeps its level while it is keyed, and the operator's level
/// stands after it, a band change just before the tune included.
#[test]
fn a_tune_at_reduced_power_keeps_its_level() {
    for wait in [100.0, 800.0, 3_000.0] {
        let mut s = Scene::with_levels(FT991);
        {
            let mut e = s.eng();
            let mut set = e.settings().clone();
            set.tune_power_pct = Some(10);
            e.apply_settings(set);
            e.set_tx_enabled(true);
        }
        s.run(3_000.0);
        s.radio().stack = vec![("40m", 1.0, 0.9)];
        s.eng().set_frequency(7.200, "40m", "LSB");
        s.run(wait);
        s.eng().set_tune(true);
        s.run(2_000.0);
        assert!(s.radio().keyed, "premise: the tune is on the air");
        assert_eq!(s.radio().power, 0.1, "wait {wait}: the tune's level");
        s.eng().set_tune(false);
        s.run(5_000.0);
        s.none_into_a_key();
        assert_eq!(s.on_radio(), (0.5, 0.4), "wait {wait}: {:?}", s.writes());
    }
}

/// ⭐ PROMISE 7: with FT8 transmission armed, a level goes again only well clear of a boundary: never in
/// the last four seconds before one, so it can hold no over's start up.
#[test]
fn an_armed_slot_is_never_held_up() {
    let mut sent = 0;
    for start in [0.0, 3_000.0, 6_000.0, 9_000.0, 10_500.0, 12_000.0, 14_000.0] {
        let mut s = Scene::with_levels(FT991);
        {
            let mut e = s.eng();
            e.set_operating_mode("digital", false);
            e.set_tier(Tier::Ft8);
            e.set_frequency(14.074, "20m", "USB");
            e.set_tx_enabled(true);
        }
        s.run(30_000.0);
        // Under the digital cap: a level above it is brought down at once, as it always was.
        s.radio().stack = vec![("40m", 0.2, 0.9)];
        assert!(s.eng().tx_enabled(), "premise: transmission is armed");
        let into = s.t.rem_euclid(15_000.0);
        s.run((start - into).rem_euclid(15_000.0));
        s.radio().log.clear();
        s.radio().tune(7_074_000);
        let mut seen = 0;
        for _ in 0..500 {
            // A band change at the radio turns TX off; the operator has it on again at once.
            let armed = s.eng().tx_enabled();
            if !armed {
                s.eng().set_tx_enabled(true);
            }
            s.run(50.0);
            let n = s.writes().len();
            if n > seen {
                seen = n;
                sent += 1;
                let phase = s.t.rem_euclid(15_000.0);
                assert!(
                    (1_000.0..=11_000.0).contains(&phase),
                    "start {start}: written {phase} ms into the slot: {:?}",
                    s.writes()
                );
            }
        }
        let want = s.eng().rf_power().unwrap();
        assert_eq!(s.on_radio().0, want, "start {start}: {:?}", s.writes());
    }
    assert!(sent >= 7, "premise: levels did go again ({sent})");
}

/// ⭐ PROMISE 8: every other radio byte for byte as before, one that puts old levels back included; and
/// so is an FT-991A whose operator never set a level in Nexus.
#[test]
fn another_radio_and_an_untouched_station_get_nothing_new() {
    for (model, touched) in [(1042, true), (3073, true), (0, true), (FT991, false)] {
        let mut s = if touched {
            Scene::with_levels(model)
        } else {
            Scene::new(model)
        };
        s.radio().log.clear();
        s.eng().set_frequency(7.200, "40m", "LSB");
        s.run(5_000.0);
        s.radio().set_mode("FM");
        s.run(5_000.0);
        assert_eq!(s.writes(), vec![], "model {model}, touched {touched}");
        assert_eq!(s.on_radio(), (1.0, 0.9), "model {model}: the radio's own");
    }
}

/// ⭐ PROMISE 9: a radio that will not go to the level (2 m makes half of what 20 m does) is asked
/// twice after a change and then left; back on 20 m the operator's level stands again.
#[test]
fn a_band_with_less_power_is_not_asked_for_ever() {
    let mut s = Scene::with_levels(FT991);
    s.set(0.8, 0.4);
    s.radio().most = 0.5;
    s.eng().set_frequency(144.200, "2m", "USB");
    s.run(20_000.0);
    let n = s
        .writes()
        .iter()
        .filter(|(l, _)| l.starts_with("L RFPOWER"))
        .count();
    assert!((1..=2).contains(&n), "{n} writes: {:?}", s.writes());
    s.radio().most = 1.0;
    s.eng().set_frequency(14.250, "20m", "USB");
    s.run(5_000.0);
    assert_eq!(s.on_radio(), (0.8, 0.4), "{:?}", s.writes());
}

/// …and one that refuses the write is not asked about its key on every tick for the rest of the day.
#[test]
fn a_refused_level_costs_no_storm() {
    let mut s = Scene::with_levels(FT991);
    s.radio().refuse = true;
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(10_000.0);
    let keys_asked = s.radio().log.iter().filter(|(l, _)| l == "t").count();
    assert!(s.writes().len() <= 4, "{:?}", s.writes());
    assert!(keys_asked <= 16, "asked {keys_asked} times in ten seconds");
}
