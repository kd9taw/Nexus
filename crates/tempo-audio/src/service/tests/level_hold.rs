//! POWER AND MIC GAIN AFTER A BAND OR MODE CHANGE ON AN FT-991A (#707), through the radio loop.
//!
//! The operator's report: the radio puts an old power or microphone gain back from its band stack
//! when the band or the mode changes, and the loop, which had written its own value once and seen it
//! taken, never sent it again. The stand-in below does what the report says; that the radio does so
//! is the operator's finding on their own FT-991A, not something read in a manual.
//!
//! What each test asks: what stands on the RADIO at the end, and whether any level line went out
//! while it was keyed.
//!
//! The microphone gain comes back by itself; the POWER only with the radio's own switch on
//! (`Settings::keep_set_power`), which ships off. The scenes have it on; the tests from
//! `switched_off_no_power_is_ever_sent_again` down are about it off, and about turning it.

use super::cw_stop::step;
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
    /// It leaves a power sent to it unanswered, and does not take it.
    silent_on_power: bool,
    /// …and then says nothing at all for this long, in ms.
    quiet_after: u64,
    /// Nothing it said has gone out since that power.
    quiet: bool,
    /// It has no power setting (or says so): the answer to a power sent, and whether its list of
    /// what it can set names one (`None`: it gives no list).
    no_power_setting: Option<(&'static str, Option<bool>)>,
    /// It does not say whether it is keyed.
    mute_about_the_key: bool,
    /// It cannot say what power it is on.
    mute_about_its_power: bool,
    /// It answers 0 when asked for its power, whatever it is on.
    says_zero: bool,
    /// How long it takes to say what power it is on, in ms.
    slow_to_say: u64,
    /// It misses this many questions about its power, with no answer at all or with an error.
    misses: usize,
    misses_silently: bool,
    /// The power it was on at each key.
    carriers: Vec<f32>,
    /// The link is lost: nothing is answered.
    dead: bool,
    /// How long it takes over each line, in ms.
    slow: u64,
    /// Every line, and whether the radio was keyed when it came.
    log: Vec<(String, bool)>,
    /// When each level write came.
    wrote: Vec<std::time::Instant>,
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
        if line.starts_with("L ") {
            self.wrote.push(std::time::Instant::now());
        }
        let ok = "RPRT 0\n".to_string();
        let p: Vec<&str> = line.split_whitespace().collect();
        let voice = !self.mode.starts_with("CW") && !self.mode.starts_with("RTTY");
        match p.as_slice() {
            ["f"] => format!("{}\n", self.hz),
            ["t"] if self.mute_about_the_key => "RPRT -5\n".to_string(),
            ["t"] => format!("{}\n", u8::from(self.keyed)),
            ["m"] => format!("{}\n2400\n", self.mode),
            ["T", on] => {
                self.keyed = *on != "0";
                if self.keyed {
                    self.carriers.push(self.power);
                }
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
            ["l", "RFPOWER"] if self.misses > 0 => {
                self.misses -= 1;
                let say = if self.misses_silently {
                    ""
                } else {
                    "RPRT -5\n"
                };
                say.to_string()
            }
            ["l", "RFPOWER"] if self.mute_about_its_power => "RPRT -11\n".to_string(),
            ["l", "RFPOWER"] if self.says_zero => "0.000000\n".to_string(),
            ["l", "RFPOWER"] => {
                self.read_level();
                format!("{:.6}\n", self.power)
            }
            // Hamlib's driver for this radio asks nothing in CW and RTTY and answers 0.
            ["l", "MICGAIN"] => format!("{:.6}\n", if voice { self.mic } else { 0.0 }),
            ["L", ..] if self.refuse => "RPRT -9\n".to_string(),
            ["L", "RFPOWER", _] if self.silent_on_power => {
                self.quiet = true;
                String::new()
            }
            ["L", "RFPOWER", _] if self.no_power_setting.is_some() => {
                format!("{}\n", self.no_power_setting.unwrap().0)
            }
            ["\\dump_state"] if matches!(self.no_power_setting, Some((_, Some(_)))) => {
                let lists = matches!(self.no_power_setting, Some((_, Some(true))));
                let sets = if lists { "0x1000" } else { "0x4000" };
                format!(
                    "1\n1\n0\n30000 60000000 0x1ff -1 -1 0x3 0x3\n0 0 0 0 0 0 0\n0 0 0 0 0 0 0\n\
                     0 0\n0 0\n0\n0\n0\n0\n\n\n0x0\n0x0\n0x1000\n{sets}\n0x0\n0x0\n"
                )
            }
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
    addr: String,
    t: f64,
    /// How often the loop opened a connection of its own.
    opened: u32,
}

impl Scene {
    /// Phone on 20 m, the radio on Hamlib model `model`, whose stack holds 100 % and mic 0.9 for
    /// 40 m, for 2 m and for its CW and FM modes.
    fn new(model: u32) -> Self {
        let mut s = Self::just_started(model);
        s.run(6_000.0);
        s
    }
    /// The same, before the loop's first tick.
    fn just_started(model: u32) -> Self {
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
                    if served.lock().unwrap().dead {
                        break;
                    }
                    let slow = {
                        let r = served.lock().unwrap();
                        let say = line.trim() == "l RFPOWER";
                        r.slow + if say { r.slow_to_say } else { 0 }
                    };
                    std::thread::sleep(std::time::Duration::from_millis(slow));
                    let reply = served.lock().unwrap().answer(line.trim());
                    if out.write_all(reply.as_bytes()).is_err() {
                        break;
                    }
                    if !reply.is_empty() {
                        served.lock().unwrap().quiet = false;
                    } else if line.starts_with("L RFPOWER") {
                        let after = served.lock().unwrap().quiet_after;
                        std::thread::sleep(std::time::Duration::from_millis(after));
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
            // After the model, as an operator does: a radio given another model starts with it off.
            let mut s = e.settings().clone();
            s.keep_set_power = true;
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
        Scene {
            engine,
            state,
            rig,
            backend: MockBackend::new(),
            station: StationSinks::new(),
            radio,
            addr,
            t,
            opened: 0,
        }
    }
    /// The operator's own levels: 50 % and mic 0.4, taken by the radio and read back.
    fn with_levels(model: u32) -> Self {
        let mut s = Self::new(model);
        s.set(0.5, 0.4);
        s
    }
    /// The same, with the power switch off, as it ships.
    fn switched_off(model: u32) -> Self {
        let mut s = Self::with_levels(model);
        s.keep_power(false);
        s.run(1_500.0);
        s.radio().log.clear();
        s
    }
    /// The radio's own switch, saved from Settings.
    fn keep_power(&mut self, on: bool) {
        let mut e = self.eng();
        let mut set = e.settings().clone();
        set.keep_set_power = on;
        e.apply_settings(set);
    }
    /// The power the screens show.
    fn shown(&self) -> f32 {
        self.eng()
            .snapshot()
            .radio
            .rf_power
            .expect("a power is shown")
    }
    fn power_writes(&self) -> Vec<String> {
        self.writes()
            .into_iter()
            .map(|(l, _)| l)
            .filter(|l| l.starts_with("L RFPOWER"))
            .collect()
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
        let (sinks, mut ra) = (no_sinks(), mock_reopen_audio());
        // A second radio, once switched to, is this same stand-in.
        let addr = self.addr.clone();
        let opened = std::cell::Cell::new(self.opened);
        let mut rr = |_: &Transport, _: bool| {
            opened.set(opened.get() + 1);
            let mut rig = Rig::rigctld(&addr);
            rig.set_slow_transport(false);
            (rig, None, CatProbe::status(Some(true), "connected"))
        };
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
        self.opened = opened.get();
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
    /// Tune at 10 %, as Settings has it.
    fn tune_at_ten(&mut self) {
        let mut e = self.eng();
        let mut set = e.settings().clone();
        set.tune_power_pct = Some(10);
        e.apply_settings(set);
        e.set_tx_enabled(true);
    }
    fn tune(&mut self) {
        self.eng().set_tx_enabled(true);
        self.eng().set_tune(true);
        self.run(1_500.0);
        assert!(self.radio().keyed, "premise: the tune is on the air");
        assert_eq!(self.radio().power, 0.1, "premise: at the tune's power");
        self.eng().set_tune(false);
        self.run(4_000.0);
    }
    /// The operator's power limits for Phone and for the digital modes.
    fn limits(&mut self, phone: Option<f32>, digital: Option<f32>) {
        let mut e = self.eng();
        let mut set = e.settings().clone();
        set.max_power_phone = phone;
        set.max_power_digital = digital;
        e.apply_settings(set);
    }
    /// A second radio of the same model beside this one, its switch off.
    fn second_radio(&mut self) -> u32 {
        let mut e = self.eng();
        let b = e.add_radio();
        let mut p = serde_json::to_value(&e.settings().radios[0]).unwrap();
        p["keepSetPower"] = serde_json::json!(false);
        e.update_radio_profile(b, serde_json::from_value(p).unwrap())
            .unwrap();
        b
    }
    /// As the loop hands over between two connected radios.
    fn change_to(&mut self, id: u32) {
        self.eng().set_active_radio(id);
        self.state.give_back_after_a_tune(&mut self.rig);
        self.state.reset_for_handoff();
    }
    /// The same, to a radio already connected beside this one: nothing is opened anew.
    fn change_warm(&mut self, id: u32) {
        self.change_to(id);
        let now = Transport::from_settings(self.eng().settings());
        self.state.applied = now;
    }
    /// The real hand-over to a radio with no connection yet.
    fn change_cold(&mut self, id: u32) {
        let mut from = self.eng().settings().active_radio;
        self.eng().set_active_radio(id);
        let pool: MonitorPool = Arc::new(MonitorConnections::new(vec![]));
        handoff_if_switched(
            &self.engine,
            &pool,
            &mut self.rig,
            &mut self.backend,
            &mut self.state,
            &mut from,
            &std::sync::atomic::AtomicBool::new(false),
        );
        assert_eq!(from, id, "premise: handed over");
    }
    /// The link is lost for a while, and back.
    fn lose_the_link(&mut self) {
        self.radio().dead = true;
        self.run(8_000.0);
        assert_eq!(self.state.cat_ok, Some(false), "premise: the link is down");
        self.radio().dead = false;
    }
    /// Tune pressed for a second and a half, and let go of: the powers it was keyed at.
    fn press_tune(&mut self) -> Vec<f32> {
        self.radio().carriers.clear();
        self.eng().set_tx_enabled(true);
        self.eng().set_tune(true);
        self.run(1_500.0);
        self.eng().set_tune(false);
        self.run(6_000.0);
        assert!(!self.radio().keyed, "the tune is over");
        std::mem::take(&mut self.radio().carriers)
    }
    /// The power the screen says a Tune left the radio on, in percent.
    fn said_left_at(&self) -> Option<u64> {
        let radio = serde_json::to_value(self.eng().snapshot().radio).unwrap();
        radio["tuneLeftAtPct"].as_u64()
    }
    /// Whether the screen says that Nexus cannot set this radio's power.
    fn said_not_settable(&self) -> bool {
        let radio = serde_json::to_value(self.eng().snapshot().radio).unwrap();
        radio["tunePowerNotSettable"] == true
    }
    fn ft8_on_20m(&mut self) {
        let mut e = self.eng();
        e.set_operating_mode("digital", false);
        e.set_tier(Tier::Ft8);
        e.set_frequency(14.074, "20m", "USB");
    }
    /// ⛔ THE RULE: with the switch on, no power goes out above the one the operator set.
    fn none_above(&self, set: f32, what: &str) {
        for line in self.power_writes() {
            let sent: f32 = line.rsplit(' ').next().unwrap().parse().unwrap();
            assert!(sent <= set + 0.001, "{what}: {line}, where {set} was set");
        }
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
    // The last ones are a radio that answers slowly, its levels due as the slot begins.
    let quick = [0.0, 3_000.0, 6_000.0, 9_000.0, 10_500.0, 12_000.0, 14_000.0];
    let slow = [13_600.0, 13_800.0, 14_000.0, 14_200.0].map(|start| (start, 25));
    for (start, slow) in quick.map(|start| (start, 0)).into_iter().chain(slow) {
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
        s.radio().slow = slow;
        for _ in 0..500 {
            // A band change at the radio turns TX off; the operator has it on again at once.
            let armed = s.eng().tx_enabled();
            if !armed {
                s.eng().set_tx_enabled(true);
            }
            s.radio().wrote.clear();
            let tick = std::time::Instant::now();
            s.run(50.0);
            let first = s.radio().wrote.first().copied();
            if let Some(first) = first {
                sent += 1;
                s.radio().slow = 0;
                // The loop goes by the moment of the write, the tick's own time included: a tick
                // that begins 950 ms into the slot can rightly write after 1,000. So the moment is
                // the one the radio got it.
                let phase = s.t.rem_euclid(15_000.0);
                let at = phase + first.duration_since(tick).as_secs_f64() * 1_000.0;
                assert!(
                    at > 1_000.0 && phase <= 11_000.0,
                    "start {start}: written {at:.0} ms into the slot: {:?}",
                    s.writes()
                );
            }
        }
        let want = s.eng().rf_power().unwrap();
        assert_eq!(s.on_radio().0, want, "start {start}: {:?}", s.writes());
    }
    assert!(sent >= 11, "premise: levels did go again ({sent})");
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

/// ⭐ SWITCHED OFF, AS IT SHIPS: NOT ONE POWER WRITE, whatever brought the radio's own power back, and
/// the screens show the power the radio is on, never the one Nexus set before. The microphone gain
/// comes back all the same (except in CW, which has none).
#[test]
fn switched_off_no_power_is_ever_sent_again() {
    type Change = fn(&mut Scene);
    let changes: [(&str, Change, f32, bool); 8] = [
        (
            "band in Nexus",
            |s| s.eng().set_frequency(7.200, "40m", "LSB"),
            1.0,
            true,
        ),
        (
            "band, put back late",
            |s| {
                s.radio().late = 1;
                s.eng().set_frequency(7.200, "40m", "LSB");
            },
            1.0,
            true,
        ),
        (
            "less power there",
            |s| s.eng().set_frequency(18.130, "17m", "USB"),
            0.3,
            true,
        ),
        (
            "FM in Nexus",
            |s| s.eng().request_sideband_override(Some("FM")),
            1.0,
            true,
        ),
        (
            "CW in Nexus",
            |s| {
                s.eng().set_operating_mode("cw", false);
            },
            1.0,
            false,
        ),
        ("band key", |s| s.radio().tune(7_200_000), 1.0, true),
        ("mode key", |s| s.radio().set_mode("FM"), 1.0, true),
        (
            "memory",
            |s| {
                let mut r = s.radio();
                r.tune(146_520_000);
                r.set_mode("FM");
            },
            1.0,
            true,
        ),
    ];
    for (what, change, own, voice) in changes {
        for wait in [0.0, 750.0, 1_500.0, 2_250.0] {
            let mut s = Scene::switched_off(FT991);
            s.run(wait);
            change(&mut s);
            s.run(8_000.0);
            assert_eq!(s.power_writes(), Vec::<String>::new(), "{what}, {wait} ms");
            assert_eq!(
                s.on_radio().0,
                own,
                "{what}, {wait} ms: the radio's own power"
            );
            assert_eq!(s.shown(), own, "{what}, {wait} ms: the power shown");
            if voice {
                assert_eq!(s.on_radio().1, 0.4, "{what}, {wait} ms: {:?}", s.writes());
            }
        }
    }
}

/// …and it is shown soon: at the first reading after the change, under a second.
#[test]
fn switched_off_the_radios_own_power_shows_within_a_second() {
    for wait in [0.0, 250.0, 500.0] {
        let mut s = Scene::switched_off(FT991);
        s.run(wait);
        s.eng().set_frequency(7.200, "40m", "LSB");
        s.run(1_000.0);
        assert_eq!(s.shown(), 1.0, "{wait} ms");
    }
}

/// Switched off, with FT8 transmission armed and with a key held across the change: still nothing.
#[test]
fn switched_off_no_power_is_sent_around_an_over() {
    let mut s = Scene::switched_off(FT991);
    {
        let mut e = s.eng();
        e.set_operating_mode("digital", false);
        e.set_tier(Tier::Ft8);
        e.set_frequency(14.074, "20m", "USB");
        e.set_tx_enabled(true);
    }
    s.run(30_000.0);
    s.radio().stack = vec![("40m", 0.2, 0.9)];
    s.radio().log.clear();
    s.radio().tune(7_074_000);
    for _ in 0..30 {
        s.run(1_000.0);
        s.eng().set_tx_enabled(true);
    }
    assert_eq!((s.on_radio().0, s.shown()), (0.2, 0.2), "FT8");
    assert_eq!(s.power_writes(), Vec::<String>::new(), "FT8");

    let mut s = Scene::switched_off(FT991);
    {
        let mut r = s.radio();
        r.tune(7_200_000);
        r.keyed = true;
    }
    s.run(3_000.0);
    s.radio().keyed = false;
    s.run(6_000.0);
    s.none_into_a_key();
    assert_eq!((s.on_radio().0, s.shown()), (1.0, 1.0), "microphone");
    assert_eq!(s.power_writes(), Vec::<String>::new(), "microphone");
}

/// Switched off, a tune at reduced power right after a band change gives the radio ITS power back, as
/// Nexus always did, and not the one set in Nexus on the band before.
#[test]
fn switched_off_a_tune_gives_the_radios_own_power_back() {
    for wait in [100.0, 800.0, 3_000.0] {
        let mut s = Scene::switched_off(FT991);
        {
            let mut e = s.eng();
            let mut set = e.settings().clone();
            set.tune_power_pct = Some(10);
            e.apply_settings(set);
            e.set_tx_enabled(true);
        }
        s.run(3_000.0);
        s.radio().stack = vec![("40m", 0.3, 0.9)];
        s.eng().set_frequency(7.200, "40m", "LSB");
        s.run(wait);
        s.eng().set_tune(true);
        s.run(2_000.0);
        assert!(s.radio().keyed, "premise: the tune is on the air");
        assert_eq!(s.radio().power, 0.1, "wait {wait}: the tune's level");
        s.eng().set_tune(false);
        s.run(5_000.0);
        assert_eq!(
            (s.on_radio().0, s.shown()),
            (0.3, 0.3),
            "wait {wait}: {:?}",
            s.writes()
        );
    }
}

/// ⭐ TURNING THE SWITCH SENDS NOTHING. On, at any moment around a band change: the radio's own power
/// stands, also over the next changes, until the operator sets the power in Nexus; then it holds.
/// Turned on while the radio is on Nexus's power, it holds from the next change.
#[test]
fn turning_the_switch_on_sends_nothing() {
    for after in [0.0, 50.0, 400.0, 750.0, 1_500.0, 5_000.0] {
        let mut s = Scene::switched_off(FT991);
        s.eng().set_frequency(7.200, "40m", "LSB");
        s.run(after);
        s.keep_power(true);
        s.run(8_000.0);
        assert_eq!(s.power_writes(), Vec::<String>::new(), "{after} ms after");
        s.eng().set_frequency(18.130, "17m", "USB");
        s.run(5_000.0);
        assert_eq!(
            s.power_writes(),
            Vec::<String>::new(),
            "{after} ms: next band"
        );
        assert_eq!(s.shown(), 0.3, "{after} ms: the radio's own on 17 m");
        s.set(0.6, 0.4);
        s.eng().set_frequency(14.250, "20m", "USB");
        s.run(5_000.0);
        assert_eq!(s.on_radio().0, 0.6, "{after} ms: held once set");
    }
    let mut s = Scene::switched_off(FT991);
    s.keep_power(true);
    s.run(3_000.0);
    assert_eq!(s.power_writes(), Vec::<String>::new());
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(5_000.0);
    assert_eq!(s.on_radio().0, 0.5, "on Nexus's power when turned on: held");
}

/// …nor does turning it on or off during an over: nothing goes out then, and a power that was waiting
/// for the key to end is not sent after all once the switch is off.
#[test]
fn turning_the_switch_in_an_over_sends_nothing() {
    for on in [true, false] {
        // The change comes at each tenth of the poll's round.
        for step in 0..10 {
            let mut s = Scene::with_levels(FT991);
            s.keep_power(!on);
            s.run(1_500.0 + f64::from(step) * 100.0);
            s.radio().log.clear();
            {
                let mut r = s.radio();
                r.tune(7_200_000);
                r.keyed = true;
            }
            s.run(3_000.0);
            s.keep_power(on);
            s.run(2_000.0);
            assert_eq!(
                s.power_writes(),
                Vec::<String>::new(),
                "on {on}, step {step}: keyed"
            );
            s.radio().keyed = false;
            if !on {
                s.run(6_000.0);
                assert_eq!(
                    s.power_writes(),
                    Vec::<String>::new(),
                    "step {step}: after the key"
                );
                assert_eq!(s.on_radio().0, 1.0, "step {step}: the radio's own");
            }
        }
    }
}

/// A power held back for the FT8 period about to start is not sent after all once the switch is off,
/// also where TX goes off with it, between two readings: the switch is looked at as it goes.
#[test]
fn a_power_held_back_is_dropped_with_the_switch() {
    let held_back = |step: u32, switch_off: bool| {
        let mut s = Scene::with_levels(FT991);
        {
            let mut e = s.eng();
            e.set_operating_mode("digital", false);
            e.set_tier(Tier::Ft8);
            e.set_frequency(14.074, "20m", "USB");
            e.set_tx_enabled(true);
        }
        s.run(30_000.0);
        // Under three seconds to the next period: read, and held back.
        s.run(15_000.0 - s.t % 15_000.0 + 12_000.0);
        // Under the digital cap: a level above it is brought down at once, as it always was.
        s.radio().stack = vec![("40m", 0.2, 0.9)];
        s.radio().log.clear();
        s.radio().tune(7_074_000);
        for _ in 0..30 + step {
            // A band change at the radio turns TX off; the operator has it on again at once.
            let armed = s.eng().tx_enabled();
            if !armed {
                s.eng().set_tx_enabled(true);
            }
            s.run(50.0);
        }
        assert_eq!(s.power_writes(), Vec::<String>::new(), "premise: held back");
        assert!(s.state.power_hold.again(), "premise: and waiting to go");
        if switch_off {
            s.keep_power(false);
        }
        s.eng().set_tx_enabled(false);
        s.run(3_000.0);
        s.power_writes()
    };
    for step in 0..15 {
        assert_eq!(held_back(step, true), Vec::<String>::new(), "step {step}");
    }
    // CONTROL: with the switch left on it goes as soon as TX is off.
    assert_eq!(held_back(0, false).len(), 1);
}

/// ⭐ THE SLIDER ALWAYS REACHES THE RADIO. The radio went to its own power, and the operator puts the
/// slider on exactly the value Nexus sent last: it goes out, once, and the screen follows the radio.
/// Without it the slider stood on a power the radio did not have. In an over it waits for the end.
#[test]
fn the_slider_on_the_value_sent_last_reaches_the_radio() {
    for on in [false, true] {
        for keyed in [false, true] {
            let mut s = Scene::switched_off(FT991);
            s.eng().set_frequency(7.200, "40m", "LSB");
            s.run(4_000.0);
            s.keep_power(on);
            s.run(2_000.0);
            assert_eq!(s.shown(), 1.0, "premise: the radio's own is shown");
            if keyed {
                let mut e = s.eng();
                e.set_tx_enabled(true);
                e.set_ptt(true);
            }
            s.run(500.0);
            s.eng().set_rf_power(0.5);
            s.run(3_000.0);
            if keyed {
                assert!(s.radio().keyed, "premise: keyed");
                assert_eq!(s.power_writes(), Vec::<String>::new(), "not into the over");
                s.eng().set_ptt(false);
                s.run(3_000.0);
            }
            s.none_into_a_key();
            assert_eq!(
                s.power_writes(),
                ["L RFPOWER 0.500"],
                "on {on}, keyed {keyed}"
            );
            assert_eq!((s.on_radio().0, s.shown()), (0.5, 0.5));
        }
    }
    // Set right after the change, before Nexus has read the radio's own: it goes out too, once, and
    // no later change sends it again.
    let mut s = Scene::switched_off(FT991);
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(100.0);
    s.eng().set_rf_power(0.5);
    s.run(3_000.0);
    assert_eq!((s.on_radio().0, s.shown()), (0.5, 0.5), "at once");
    s.eng().set_frequency(18.130, "17m", "USB");
    s.run(5_000.0);
    assert_eq!(s.power_writes(), ["L RFPOWER 0.500"], "once");
    // Set where the radio already is: nothing is left over for a later change.
    let mut s = Scene::switched_off(FT991);
    s.eng().set_rf_power(0.5);
    s.run(2_000.0);
    s.radio().log.clear();
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(5_000.0);
    assert_eq!(s.power_writes(), Vec::<String>::new(), "already there");
    assert_eq!(s.shown(), 1.0, "already there: the radio's own");
    // CONTROL: any other radio takes a value set again as before, not at all.
    for model in [1042, 3073, 0] {
        let mut s = Scene::switched_off(model);
        s.eng().set_frequency(7.200, "40m", "LSB");
        s.run(4_000.0);
        s.eng().set_rf_power(0.5);
        s.run(3_000.0);
        assert_eq!(s.power_writes(), Vec::<String>::new(), "model {model}");
    }
}

/// Two FT-991As, each with its own switch: the one in use decides.
#[test]
fn each_radio_has_its_own_switch() {
    let mut s = Scene::with_levels(FT991);
    let b = {
        let mut e = s.eng();
        let b = e.add_radio();
        let mut p = serde_json::to_value(&e.settings().radios[0]).unwrap();
        p["keepSetPower"] = serde_json::json!(false);
        e.update_radio_profile(b, serde_json::from_value(p).unwrap())
            .unwrap();
        b
    };
    // As the loop hands over between two connected radios.
    s.eng().set_active_radio(b);
    s.state.reset_for_handoff();
    s.run(8_000.0);
    s.radio().log.clear();
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(6_000.0);
    assert_eq!(
        s.on_radio().1,
        0.4,
        "premise: radio B is driven, its mic gain is back"
    );
    assert_eq!(s.power_writes(), Vec::<String>::new(), "radio B's is off");
    s.eng().set_active_radio(0);
    s.state.reset_for_handoff();
    s.run(8_000.0);
    // Its power went with the change of radio: set again, it holds.
    s.set(0.5, 0.4);
    s.eng().set_frequency(18.130, "17m", "USB");
    s.run(6_000.0);
    assert_eq!(s.on_radio().0, 0.5, "radio A's is on: {:?}", s.writes());
}

// ⛔ WHAT IS HELD IS WHAT THE OPERATOR SET, FOR THIS RADIO, AND NOTHING ELSE. Too much power can
// destroy an amplifier, and a held power is sent on every band. One test for each other road by
// which a power gets into Nexus.

/// A TUNE at reduced power gives the radio back what it was on, and that is never held: not where no
/// power was ever set in Nexus, and not where the radio was on more than the operator set.
#[test]
fn a_tune_never_makes_a_power_to_hold() {
    // Nothing ever set in Nexus.
    let mut s = Scene::new(FT991);
    s.tune_at_ten();
    s.radio().power = 0.8;
    s.radio().stack = vec![("40m", 0.2, 0.9)];
    s.run(3_000.0);
    s.tune();
    assert_eq!(s.on_radio().0, 0.8, "back on the radio's own");
    s.radio().log.clear();
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(5_000.0);
    assert_eq!(s.on_radio().0, 0.2, "never set: {:?}", s.power_writes());
    assert_eq!(s.power_writes(), Vec::<String>::new(), "never set");

    // 50 % set, and the switch turned on while the radio is on its own 100 %.
    let mut s = Scene::switched_off(FT991);
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(5_000.0);
    s.keep_power(true);
    s.tune_at_ten();
    s.run(2_000.0);
    s.tune();
    s.eng().set_frequency(18.130, "17m", "USB");
    s.run(5_000.0);
    s.none_above(0.5, "turned on at 100 %");
    assert!(s.on_radio().0 <= 0.5, "{:?}", s.power_writes());

    // 50 % set, and a mode key at the radio, which brings 100 %, just before the tune.
    for wait in [100.0, 400.0, 800.0, 1_600.0, 2_400.0] {
        let mut s = Scene::with_levels(FT991);
        s.tune_at_ten();
        s.run(3_000.0);
        s.radio().stack = vec![("FM", 1.0, 0.9), ("17m", 0.2, 0.2)];
        s.radio().set_mode("FM");
        s.run(wait);
        s.tune();
        s.none_above(0.5, "mode key");
        s.eng().set_frequency(18.130, "17m", "USB");
        s.run(5_000.0);
        s.none_above(0.5, "mode key, then 17 m");
        assert_eq!(s.on_radio().0, 0.5, "{wait} ms: {:?}", s.power_writes());
    }
}

/// …and a knob turned DOWN at the radio comes back after a tune as it was, and stays the knob's.
#[test]
fn a_tune_gives_a_knob_turned_down_back() {
    let mut s = Scene::with_levels(FT991);
    s.tune_at_ten();
    s.radio().stack.clear();
    s.radio().power = 0.2;
    s.run(8_000.0);
    s.tune();
    assert_eq!(s.on_radio().0, 0.2, "{:?}", s.power_writes());
    s.radio().log.clear();
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(5_000.0);
    assert_eq!(s.power_writes(), Vec::<String>::new(), "the knob's");
}

/// A Tune power above the held one: the tune goes out at the held one, with the knob higher too.
#[test]
fn a_tune_is_never_above_the_power_held() {
    let mut s = Scene::with_levels(FT991);
    s.tune_at_ten();
    {
        let mut e = s.eng();
        let mut set = e.settings().clone();
        set.tune_power_pct = Some(60);
        e.apply_settings(set);
    }
    s.radio().stack.clear();
    s.radio().power = 0.8;
    s.run(8_000.0);
    s.radio().log.clear();
    s.eng().set_tune(true);
    s.run(1_500.0);
    assert!(s.radio().keyed, "premise: tuning");
    assert_eq!(s.on_radio().0, 0.5, "{:?}", s.power_writes());
    s.eng().set_tune(false);
    s.run(4_000.0);
    s.none_above(0.5, "a tune at 60 %");
}

/// A change of band during the tune: with nothing set, the last band's power is not put on this one.
#[test]
fn a_tune_ended_by_a_band_change_sends_no_power_of_the_last_band() {
    for at_the_radio in [false, true] {
        let mut s = Scene::new(FT991);
        s.tune_at_ten();
        s.radio().power = 0.8;
        s.radio().stack = vec![("40m", 0.2, 0.9)];
        s.run(3_000.0);
        s.eng().set_tune(true);
        s.run(1_500.0);
        assert!(s.radio().keyed, "premise: tuning");
        s.radio().log.clear();
        if at_the_radio {
            s.radio().tune(7_200_000);
            s.eng().set_tune(false);
        } else {
            s.eng().set_frequency(7.200, "40m", "LSB");
        }
        s.run(6_000.0);
        assert!(!s.radio().keyed, "premise: the tune is over");
        assert_eq!(
            s.on_radio().0,
            0.2,
            "at the radio {at_the_radio}: {:?}",
            s.power_writes()
        );
    }
}

/// A MODE'S POWER LIMIT brings the radio to the operator's own power where that is lower, and never
/// up to the limit; the next band gets the operator's too. FT8, Phone, and AM as shipped.
#[test]
fn a_limit_never_becomes_the_power_held() {
    let then_17m = |s: &mut Scene, what: &str| {
        s.none_above(0.1, what);
        assert_eq!(s.on_radio().0, 0.1, "{what}: {:?}", s.power_writes());
        s.eng().set_frequency(18.100, "17m", "USB");
        s.run(6_000.0);
        s.none_above(0.1, what);
        assert_eq!(s.on_radio().0, 0.1, "{what}, 17 m: {:?}", s.power_writes());
    };
    let mut s = Scene::with_levels(FT991);
    s.limits(None, Some(0.5));
    s.ft8_on_20m();
    s.run(4_000.0);
    s.eng().set_rf_power(0.1);
    s.run(4_000.0);
    s.radio().stack = vec![("40m", 1.0, 0.9), ("17m", 0.05, 0.2)];
    s.radio().log.clear();
    s.eng().set_frequency(7.074, "40m", "USB");
    s.run(6_000.0);
    then_17m(&mut s, "FT8");

    let mut s = Scene::with_levels(FT991);
    s.set(0.1, 0.4);
    s.limits(Some(0.6), None);
    s.run(1_000.0);
    s.radio().stack = vec![("40m", 1.0, 0.9), ("17m", 0.05, 0.2)];
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(6_000.0);
    then_17m(&mut s, "Phone");

    let mut s = Scene::with_levels(FT991);
    s.set(0.1, 0.4);
    s.radio().stack = vec![("AM", 1.0, 0.9), ("USB", 0.05, 0.2), ("17m", 0.05, 0.2)];
    s.eng().request_sideband_override(Some("AM"));
    s.run(6_000.0);
    assert_eq!(s.radio().mode, "AM", "premise");
    assert_eq!(s.on_radio().0, 0.1, "AM: {:?}", s.power_writes());
    s.eng().request_sideband_override(None);
    s.run(6_000.0);
    then_17m(&mut s, "AM and back");
}

/// …and a power set above a mode's limit goes out as the limit there, and as set again outside it.
#[test]
fn a_limit_holds_over_a_higher_power_and_ends_with_its_mode() {
    let mut s = Scene::with_levels(FT991);
    s.set(0.8, 0.4);
    s.limits(None, Some(0.5));
    s.ft8_on_20m();
    s.run(6_000.0);
    s.none_above(0.5, "FT8");
    assert_eq!(s.on_radio().0, 0.5, "FT8: {:?}", s.power_writes());
    s.eng().set_operating_mode("phone", false);
    s.run(6_000.0);
    assert_eq!(s.on_radio().0, 0.8, "Phone: {:?}", s.power_writes());
}

/// WITH NOTHING SET IN NEXUS, entering a mode with a limit makes nothing to hold, does not raise a
/// radio that is under it, and brings one that is over it down to it, there and only there.
#[test]
fn a_limit_with_no_power_set_only_ever_lowers() {
    // Under the limit.
    let mut s = Scene::new(FT991);
    s.limits(None, Some(0.9));
    s.radio().power = 0.8;
    s.radio().stack = vec![("17m", 0.05, 0.2)];
    s.run(3_000.0);
    s.radio().log.clear();
    s.eng().set_operating_mode("digital", false);
    s.run(6_000.0);
    s.eng().set_frequency(18.100, "17m", "USB");
    s.run(6_000.0);
    s.none_above(0.8, "under the limit");
    assert_eq!(s.on_radio().0, 0.05, "17 m: {:?}", s.power_writes());
    // Over it.
    let mut s = Scene::new(FT991);
    s.limits(None, Some(0.5));
    s.radio().power = 1.0;
    s.radio().stack = vec![("17m", 0.05, 0.2)];
    s.run(3_000.0);
    s.radio().log.clear();
    s.eng().set_operating_mode("digital", false);
    s.run(6_000.0);
    assert_eq!(s.on_radio().0, 0.5, "brought down: {:?}", s.power_writes());
    s.radio().log.clear();
    s.eng().set_frequency(18.100, "17m", "USB");
    s.run(6_000.0);
    assert_eq!(s.power_writes(), Vec::<String>::new(), "17 m");
}

/// ⛔ CHOOSING A MODE WITH A LIMIT NEVER TURNS A RADIO UP: one turned down to 10 % at its own knob stays
/// there, whatever Nexus sent it before. CONTROL: one above the limit comes down to it, and one that
/// reads out 0 % gets the power set in Nexus.
#[test]
fn choosing_a_mode_with_a_limit_turns_no_radio_up() {
    for (knob, zero, then) in [(0.1, false, 0.1), (0.9, false, 0.5), (0.1, true, 0.5)] {
        let mut s = Scene::with_levels(1042);
        s.keep_power(false);
        s.radio().stack.clear();
        s.limits(None, Some(0.5));
        s.eng().set_rf_power(0.8);
        s.run(3_000.0);
        s.radio().power = knob;
        s.radio().says_zero = zero;
        s.radio().log.clear();
        s.run(3_000.0);
        s.ft8_on_20m();
        s.run(6_000.0);
        let what = format!("on {knob}, says 0 % {zero}: {:?}", s.power_writes());
        assert_eq!(s.on_radio().0, then, "{what}");
    }
}

/// What brings a limit into force without a mode being chosen: AM picked in Phone, a picture, a limit typed in
/// Settings. Gives back the limit.
fn a_limit_starts(s: &mut Scene, by: &str) -> f32 {
    match by {
        "AM" => s.eng().request_sideband_override(Some("AM")),
        "a picture" => {
            let mut e = s.eng();
            e.set_tx_enabled(true);
            e.sstv_send(vec![0.1; 48_000], "Robot36".into()).unwrap();
        }
        _ => s.limits(Some(0.5), Some(0.5)),
    }
    if by == "AM" {
        0.25
    } else {
        0.5
    }
}

/// ⛔ NOR DOES A LIMIT THAT STARTS IN ANY OTHER WAY: the radio turned down to 10 % at its own knob stays there,
/// also for the picture. CONTROL: one above the limit comes down to it, and one that cannot
/// say its power, or reads out 0 %, gets the limit.
#[test]
fn no_limit_that_starts_within_a_mode_turns_a_radio_up() {
    for model in [FT991, 1042] {
        for by in ["AM", "a picture", "Settings"] {
            for (knob, says) in [(0.1, "it"), (0.9, "it"), (0.1, "0 %"), (0.1, "nothing")] {
                let mut s = Scene::just_started(model);
                s.keep_power(false);
                s.radio().stack.clear();
                s.radio().mute_about_its_power = says == "nothing";
                s.limits(None, Some(0.5));
                s.run(6_000.0);
                s.eng().set_rf_power(0.8);
                s.run(3_000.0);
                s.radio().power = knob;
                s.radio().says_zero = says == "0 %";
                s.radio().log.clear();
                s.run(3_000.0);
                assert_eq!(s.on_radio().0, knob, "premise: left alone");
                let limit = a_limit_starts(&mut s, by);
                s.run(8_000.0);
                let then = if says == "it" { knob.min(limit) } else { limit };
                let what = format!("{model}, {by}, on {knob}, says {says}");
                assert_eq!(s.on_radio().0, then, "{what}: {:?}", s.power_writes());
                s.none_above(then, &what);
                if by == "a picture" {
                    assert_eq!(s.radio().carriers, [then], "{what}: on the air");
                }
                s.none_into_a_key();
            }
        }
    }
}

/// THE SLIDER STILL SENDS WHAT IT SAYS under such a limit, up to it, on a radio that stayed lower.
#[test]
fn the_slider_moves_a_radio_that_stayed_under_a_limit() {
    for by in ["AM", "Settings"] {
        let mut s = Scene::with_levels(1042);
        s.keep_power(false);
        s.radio().stack.clear();
        s.eng().set_rf_power(0.8);
        s.run(3_000.0);
        s.radio().power = 0.1;
        s.run(3_000.0);
        let limit = a_limit_starts(&mut s, by);
        s.run(3_000.0);
        for (slider, then) in [(0.2, 0.2), (0.9, limit), (0.05, 0.05)] {
            s.eng().set_rf_power(slider);
            s.run(3_000.0);
            assert_eq!(s.on_radio().0, then, "{by}, slider {slider}");
        }
    }
}

/// …NOR WITH THE SWITCH ON: a radio turned down at its own knob since the power was set stays there.
#[test]
fn with_the_switch_on_a_limit_turns_no_radio_up_either() {
    for by in ["AM", "a picture", "Settings", "FT8"] {
        let mut s = Scene::with_levels(FT991);
        s.radio().stack.clear();
        s.limits(None, Some(0.3));
        s.radio().power = 0.1;
        s.run(3_000.0);
        if by == "FT8" {
            s.ft8_on_20m();
        } else {
            a_limit_starts(&mut s, by);
        }
        s.run(8_000.0);
        assert_eq!(s.on_radio().0, 0.1, "{by}: {:?}", s.power_writes());
    }
}

/// ANOTHER RADIO'S POWER is never sent to one with its switch on: not at the change of radio, not on
/// the next band, and not after a change there and back. A power set after the change holds.
#[test]
fn another_radios_power_is_never_held() {
    let mut s = Scene::with_levels(FT991);
    s.set(0.9, 0.4);
    let b = {
        let mut e = s.eng();
        let b = e.add_radio();
        let mut p = serde_json::to_value(&e.settings().radios[0]).unwrap();
        p["keepSetPower"] = serde_json::json!(true);
        // The model first, then the switch, as an operator does.
        for _ in 0..2 {
            e.update_radio_profile(b, serde_json::from_value(p.clone()).unwrap())
                .unwrap();
        }
        b
    };
    for id in [b, 0] {
        s.radio().log.clear();
        s.radio().power = 0.1;
        s.radio().stack = vec![("40m", 0.1, 0.9), ("17m", 0.05, 0.9)];
        s.eng().set_active_radio(id);
        s.state.reset_for_handoff();
        s.run(6_000.0);
        assert!(
            s.eng().settings().keep_set_power,
            "premise: its switch is on"
        );
        assert_eq!(s.power_writes(), Vec::<String>::new(), "radio {id}");
        s.eng().set_frequency(18.130, "17m", "USB");
        s.run(6_000.0);
        s.eng().set_frequency(7.200, "40m", "LSB");
        s.run(6_000.0);
        assert_eq!(s.power_writes(), Vec::<String>::new(), "radio {id}: bands");
    }
    s.set(0.6, 0.4);
    s.eng().set_frequency(18.130, "17m", "USB");
    s.run(6_000.0);
    assert_eq!(s.on_radio().0, 0.6, "set on this radio: held");
}

/// ANOTHER PROGRAM may only lower the power: a held one comes down with it and stays down, and it
/// makes none where the operator set none.
#[test]
fn another_program_lowers_a_held_power_and_makes_none() {
    let mut s = Scene::with_levels(FT991);
    s.eng().tci_set_drive(30).unwrap();
    s.run(3_000.0);
    assert_eq!(s.on_radio().0, 0.3);
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(5_000.0);
    assert_eq!(s.on_radio().0, 0.3, "{:?}", s.power_writes());

    let mut s = Scene::new(FT991);
    s.radio().power = 0.7;
    s.radio().stack = vec![("40m", 0.2, 0.9)];
    s.run(3_000.0);
    s.eng().tci_set_drive(50).unwrap();
    s.run(3_000.0);
    assert_eq!(s.on_radio().0, 0.5, "it does lower the radio");
    s.radio().log.clear();
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(5_000.0);
    assert_eq!(s.power_writes(), Vec::<String>::new(), "and is not held");
}

/// A LINK THAT WAS LOST: a slider value still waiting is dropped, with the switch off too, and what
/// comes back gets no power set before. The next one set holds again.
#[test]
fn a_lost_link_drops_the_power_that_waited() {
    for on in [true, false] {
        for touched in [true, false] {
            let mut s = Scene::with_levels(FT991);
            s.keep_power(on);
            s.run(1_500.0);
            s.radio().log.clear();
            s.radio().dead = true;
            s.run(6_000.0);
            if touched {
                s.eng().set_rf_power(0.5);
            }
            s.run(6_000.0);
            assert_eq!(s.state.cat_ok, Some(false), "premise: the link is down");
            {
                let mut r = s.radio();
                r.tune(7_200_000);
                r.power = 0.1;
                r.dead = false;
            }
            s.run(40_000.0);
            assert_eq!(s.state.cat_ok, Some(true), "premise: it is back");
            assert_eq!(
                s.power_writes(),
                Vec::<String>::new(),
                "on {on}, touched {touched}"
            );
            s.set(0.6, 0.4);
            s.eng().set_frequency(18.130, "17m", "USB");
            s.run(5_000.0);
            assert_eq!(s.on_radio().0, if on { 0.6 } else { 0.3 }, "set again");
        }
    }
}

/// THE MICROPHONE GAIN IS FOR VOICE. In FT8, and in any DATA mode of the radio, nothing is sent; back
/// in Phone it stands again.
#[test]
fn mic_gain_is_not_sent_in_a_data_mode() {
    let mic = |s: &Scene| {
        s.writes()
            .into_iter()
            .filter(|(l, _)| l.starts_with("L MICGAIN"))
            .count()
    };
    let mut s = Scene::with_levels(FT991);
    s.ft8_on_20m();
    s.run(8_000.0);
    assert_eq!(s.radio().mode, "PKTUSB", "premise");
    s.eng().set_frequency(7.074, "40m", "USB");
    s.run(8_000.0);
    assert_eq!(mic(&s), 0, "FT8: {:?}", s.writes());
    s.eng().set_operating_mode("phone", false);
    s.run(6_000.0);
    assert_eq!(s.on_radio().1, 0.4, "Phone again: {:?}", s.writes());
    // FT8 in plain USB, for an interface at the mic jack.
    let mut s = Scene::with_levels(FT991);
    {
        let mut e = s.eng();
        let mut set = e.settings().clone();
        set.data_modes_plain_ssb = true;
        e.apply_settings(set);
    }
    s.ft8_on_20m();
    s.run(8_000.0);
    assert_eq!(s.radio().mode, "USB", "premise");
    s.eng().set_frequency(7.074, "40m", "USB");
    s.run(8_000.0);
    assert_eq!(mic(&s), 0, "FT8 in USB: {:?}", s.writes());
    // A DATA mode picked at the radio.
    let mut s = Scene::with_levels(FT991);
    s.radio().set_mode("PKTUSB");
    s.run(8_000.0);
    assert_eq!(mic(&s), 0, "DATA at the radio: {:?}", s.writes());
}

/// ⛔ NO ANSWER TO "ARE YOU KEYED?" COUNTS AS KEYED: nothing is sent, however often it is asked.
#[test]
fn a_radio_that_does_not_say_whether_it_is_keyed_gets_nothing() {
    let mut s = Scene::with_levels(FT991);
    s.radio().mute_about_the_key = true;
    let asked = |s: &Scene| s.radio().log.iter().filter(|(l, _)| l == "t").count();
    let before = asked(&s);
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(8_000.0);
    assert!(asked(&s) > before, "premise: it was asked");
    assert_eq!(s.writes(), vec![], "no answer is not a no");
    // CONTROL: it says so again, and the next change is put right.
    s.radio().mute_about_the_key = false;
    s.eng().set_frequency(18.130, "17m", "USB");
    s.run(5_000.0);
    assert_eq!(s.on_radio(), (0.5, 0.4), "{:?}", s.writes());
}

/// THE SWITCH TURNED DURING A TUNE at reduced power, either way: the radio does not stay on the
/// tune's power, and nothing else is sent.
#[test]
fn a_tune_ends_right_with_the_switch_turned_in_it() {
    for on in [true, false] {
        for power_set in [true, false] {
            let mut s = Scene::new(FT991);
            if power_set {
                s.set(0.5, 0.4);
            }
            s.keep_power(!on);
            s.tune_at_ten();
            s.run(3_000.0);
            let was = s.on_radio().0;
            s.radio().log.clear();
            s.eng().set_tune(true);
            s.run(1_500.0);
            assert_eq!(s.radio().power, 0.1, "premise: tuning");
            s.keep_power(on);
            s.run(500.0);
            s.eng().set_tune(false);
            s.run(4_000.0);
            assert_eq!(
                s.on_radio().0,
                was,
                "to {on}, set {power_set}: {:?}",
                s.power_writes()
            );
            assert_eq!(s.power_writes().len(), 2, "{:?}", s.power_writes());
        }
    }
}

/// TURNING THE SWITCH OFF SENDS NOTHING either, where a mode's limit had the radio on less than was
/// set, and where the radio is on a power of its own.
#[test]
fn turning_the_switch_off_sends_nothing() {
    for after in [0.0_f64, 50.0, 800.0, 5_000.0] {
        let mut s = Scene::with_levels(FT991);
        s.set(0.8, 0.4);
        s.limits(None, Some(0.5));
        s.ft8_on_20m();
        s.run(6_000.0);
        assert_eq!(s.on_radio().0, 0.5, "premise: at the limit");
        s.radio().stack.clear();
        s.eng().set_operating_mode("phone", false);
        s.run(after.min(800.0));
        s.keep_power(false);
        s.radio().log.clear();
        s.run(6_000.0);
        assert_eq!(s.power_writes(), Vec::<String>::new(), "limit");

        let mut s = Scene::with_levels(FT991);
        s.eng().set_frequency(18.130, "17m", "USB");
        s.run(after);
        s.keep_power(false);
        s.radio().log.clear();
        s.run(6_000.0);
        assert_eq!(s.power_writes(), Vec::<String>::new(), "{after} ms");
    }
}

/// SSTV'S OWN POWER FROM SETTINGS goes out with the picture, and is not what the next band gets.
#[test]
fn sstvs_own_power_is_not_held() {
    let mut s = Scene::with_levels(FT991);
    s.eng().set_rf_power_once(0.9);
    s.run(3_000.0);
    assert_eq!(s.on_radio().0, 0.9, "above: {:?}", s.power_writes());
    s.eng().set_rf_power_once(0.3);
    s.run(3_000.0);
    assert_eq!(s.on_radio().0, 0.3, "below: {:?}", s.power_writes());
    s.eng().set_frequency(7.200, "40m", "LSB");
    s.run(5_000.0);
    assert_eq!(s.on_radio().0, 0.5, "the held one: {:?}", s.power_writes());
}

/// A CONNECTION OPENED ANEW: nothing set before goes to what answers there.
#[test]
fn a_connection_opened_anew_holds_nothing_set_before() {
    let mut s = Scene::with_levels(FT991);
    {
        let mut e = s.eng();
        let mut set = e.settings().clone();
        set.baud = 9_600;
        e.apply_settings(set);
    }
    s.run(6_000.0);
    s.radio().log.clear();
    s.eng().set_frequency(18.130, "17m", "USB");
    s.run(5_000.0);
    assert_eq!(s.on_radio(), (0.3, 0.4), "{:?}", s.writes());
}

// A CHANGE OF RADIO, every model (operator, 2026-12-26: "Send nothing").

/// ⛔ THE RADIO CHANGED TO KEEPS ITS OWN POWER, and the slider shows it: nothing goes out, not at the
/// change, not on the next bands, not there and back. The operator's next set does, also at the very
/// value the radio before was sent last.
#[test]
fn a_change_of_radio_sends_no_power() {
    for model in [FT991, 1042, 3073] {
        let mut s = Scene::with_levels(model);
        s.keep_power(false);
        s.set(0.9, 0.4);
        let b = s.second_radio();
        s.radio().stack.clear();
        for id in [b, 0] {
            s.radio().power = 0.1;
            s.radio().log.clear();
            s.change_to(id);
            assert_ne!(s.eng().snapshot().radio.rf_power, Some(0.9), "not shown");
            s.run(6_000.0);
            s.eng().set_frequency(7.200, "40m", "LSB");
            s.run(4_000.0);
            s.eng().set_frequency(14.250, "20m", "USB");
            s.run(4_000.0);
            assert_eq!(s.power_writes(), Vec::<String>::new(), "{model}, {id}");
            assert_eq!(s.shown(), 0.1, "{model}, {id}: its own is shown");
        }
        s.eng().set_rf_power(0.9);
        s.run(2_000.0);
        assert_eq!(s.on_radio().0, 0.9, "{model}: the operator's own set");
    }
}

/// THE MOST POWER FOR A MODE STILL APPLIES to it, and never raises it: a radio over the limit is
/// brought down to it, one under it is left alone, also where the mode changes with the radio.
#[test]
fn a_change_of_radio_keeps_the_modes_limit() {
    for (own, then) in [(1.0, 0.5), (0.1, 0.1)] {
        for into_ft8_with_it in [false, true] {
            let mut s = Scene::with_levels(1042);
            s.limits(None, Some(0.5));
            let b = s.second_radio();
            s.radio().stack.clear();
            if !into_ft8_with_it {
                s.ft8_on_20m();
            }
            s.run(6_000.0);
            s.radio().power = own;
            s.radio().log.clear();
            s.change_to(b);
            if into_ft8_with_it {
                s.eng().set_operating_mode("digital", false);
            }
            s.run(6_000.0);
            let what = format!("on {own}, mode with it {into_ft8_with_it}");
            assert_eq!(s.on_radio().0, then, "{what}: {:?}", s.power_writes());
            if own < 0.5 {
                assert_eq!(s.power_writes(), Vec::<String>::new(), "{what}");
            }
        }
    }
    // One that cannot say its power is sent nothing: the limit could be more than it is on. It gets
    // the limit as a mode is chosen.
    for own in [1.0, 0.1] {
        let mut s = Scene::with_levels(1042);
        s.limits(None, Some(0.5));
        let b = s.second_radio();
        s.ft8_on_20m();
        s.run(6_000.0);
        {
            let mut r = s.radio();
            r.mute_about_its_power = true;
            r.power = own;
            r.log.clear();
        }
        s.change_to(b);
        s.run(10_000.0);
        assert_eq!(s.power_writes(), Vec::<String>::new(), "on {own}");
        s.eng().set_operating_mode("digital", false);
        s.run(3_000.0);
        assert_eq!(s.on_radio().0, 0.5, "on {own}: {:?}", s.power_writes());
    }
}

/// ⛔ AWAY AND BACK, WITH A LIMIT OF 50 %: 10 % set in Nexus on a radio that cannot say its power stays
/// 10 %. Nexus put it up to the limit by itself a few seconds after the change, and FT8 went out at
/// that. CONTROL: a radio that says its power, in the same steps.
#[test]
fn a_radio_that_cannot_say_its_power_is_not_raised_by_coming_back_to_it() {
    for (model, mute) in [(2031, true), (1042, false)] {
        for warm in [true, false] {
            let mut s = Scene::with_levels(model);
            s.radio().mute_about_its_power = mute;
            s.radio().stack.clear();
            s.limits(None, Some(0.5));
            let b = s.second_radio();
            s.ft8_on_20m();
            s.run(3_000.0);
            let go = |s: &mut Scene, id: u32, own: f32| {
                if warm {
                    s.change_warm(id);
                } else {
                    s.change_cold(id);
                }
                s.radio().power = own;
                s.radio().log.clear();
                s.run(8_000.0);
            };
            go(&mut s, b, 0.4);
            s.eng().set_rf_power(0.1);
            s.run(3_000.0);
            assert_eq!(s.on_radio().0, 0.1, "premise: his slider");
            go(&mut s, 0, 0.4);
            go(&mut s, b, 0.1);
            let what = format!("{model}, kept connected {warm}");
            assert_eq!(s.on_radio().0, 0.1, "{what}: {:?}", s.power_writes());
            assert_eq!(s.power_writes(), Vec::<String>::new(), "{what}");
        }
    }
}

/// A RADIO LEFT DURING A TUNE at reduced power gets its own back as it is left: nothing sends it one
/// when it is changed back to.
#[test]
fn a_radio_left_during_a_tune_is_not_left_on_its_power() {
    for model in [FT991, 1042] {
        let mut s = Scene::with_levels(model);
        s.keep_power(false);
        let b = s.second_radio();
        s.tune_at_ten();
        s.run(3_000.0);
        s.eng().set_tune(true);
        s.run(1_500.0);
        assert_eq!(s.radio().power, 0.1, "premise: tuning");
        s.eng().set_tune(false);
        s.eng().set_active_radio(b);
        // The hand-over itself, before the loop's next tick.
        s.state.tuning_keyed = false;
        s.rig.ptt(false).unwrap();
        s.state.give_back_after_a_tune(&mut s.rig);
        assert_eq!(s.on_radio().0, 0.5, "{model}");
        s.state.reset_for_handoff();
        s.radio().log.clear();
        s.run(6_000.0);
        assert_eq!(s.power_writes(), Vec::<String>::new(), "{model}: radio B");
    }
}

/// …and the radio changed and changed back during a tune, before the loop had left it: nothing is
/// commanded any more, so it stays at the tune's power, and that is said.
#[test]
fn a_radio_changed_and_back_during_a_tune_is_said_to_be_left_on_its_power() {
    for model in [FT991, 1042] {
        let mut s = Scene::with_levels(model);
        s.keep_power(false);
        let a = s.eng().settings().active_radio;
        let b = s.second_radio();
        s.tune_at_ten();
        s.run(3_000.0);
        s.eng().set_tune(true);
        s.run(1_500.0);
        assert_eq!(s.radio().power, 0.1, "premise: tuning");
        s.eng().set_active_radio(b);
        s.eng().set_active_radio(a);
        s.eng().set_tune(false);
        assert_eq!(s.eng().rf_power(), None, "premise: nothing is commanded");
        s.run(6_000.0);
        assert!(!s.radio().keyed, "premise: the tune is over");
        assert_eq!(s.on_radio().0, 0.1, "{model}: {:?}", s.power_writes());
        assert_eq!(s.said_left_at(), Some(10), "{model}");
        s.none_into_a_key();
    }
}

// ⛔ WITH A TUNE POWER SET, NO TUNE IS KEYED AT A LEVEL NEXUS DOES NOT KNOW TO BE AT OR BELOW IT.

/// What the radio says of its power, and does with one sent.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Says {
    Its,
    Nothing,
    Zero,
    /// …and it refuses the power sent.
    ItsAndRefuses,
    NothingAndRefuses,
    ZeroAndRefuses,
    /// …it has no power setting: the set is not available, and its list names none.
    ItsAndHasNone,
    NothingAndHasNone,
    /// …the set is not available, but its list names one: nobody can tell.
    ItsAndContradicts,
}
/// When Tune is pressed.
#[derive(Clone, Copy, Debug, PartialEq)]
enum When {
    Standing,
    ChangedCold,
    ChangedWarm,
    Started,
    Reconnected,
}

/// Every radio, every answer and every moment: the power it is keyed at, and the one it is left on.
#[test]
fn no_tune_is_keyed_at_a_level_above_the_tune_power_or_unknown() {
    use {Says::*, When::*};
    for (model, on) in [(FT991, true), (FT991, false), (1042, false), (2031, false)] {
        for says in [
            Its,
            Nothing,
            Zero,
            ItsAndRefuses,
            NothingAndRefuses,
            ZeroAndRefuses,
            ItsAndHasNone,
            NothingAndHasNone,
            ItsAndContradicts,
        ] {
            for when in [Standing, ChangedCold, ChangedWarm, Started, Reconnected] {
                for wait in [100.0, 10_000.0] {
                    if when == Reconnected && wait < 1_000.0 {
                        continue; // the link is not back yet
                    }
                    // What a radio can set is asked the same way on every model: two of them do.
                    let of_what_it_can_set =
                        matches!(says, ItsAndHasNone | NothingAndHasNone | ItsAndContradicts);
                    if of_what_it_can_set && !matches!((model, on), (FT991, true) | (1042, _)) {
                        continue;
                    }
                    let what = format!("{model}, switch {on}, {says:?}, {when:?}, {wait} ms");
                    let mut s = if when == Started {
                        Scene::just_started(model)
                    } else {
                        Scene::with_levels(model)
                    };
                    s.keep_power(on);
                    s.tune_at_ten();
                    if when != Started {
                        s.run(1_500.0);
                    }
                    let b = s.second_radio();
                    {
                        let mut r = s.radio();
                        r.stack.clear();
                        r.power = 0.8;
                        r.mute_about_its_power =
                            matches!(says, Nothing | NothingAndRefuses | NothingAndHasNone);
                        r.says_zero = matches!(says, Zero | ZeroAndRefuses);
                        r.refuse =
                            matches!(says, ItsAndRefuses | NothingAndRefuses | ZeroAndRefuses);
                        r.no_power_setting = match says {
                            ItsAndHasNone | NothingAndHasNone => Some(("RPRT -11", Some(false))),
                            ItsAndContradicts => Some(("RPRT -11", Some(true))),
                            _ => None,
                        };
                    }
                    match when {
                        Standing | Started => {}
                        ChangedCold => s.change_cold(b),
                        ChangedWarm => s.change_warm(b),
                        Reconnected => s.lose_the_link(),
                    }
                    s.run(wait);
                    let before = s.on_radio().0;
                    let keyed_at = s.press_tune();
                    let has_none = matches!(says, ItsAndHasNone | NothingAndHasNone);
                    assert_eq!(s.said_not_settable(), has_none, "{what}: the notice");
                    if has_none {
                        // As with no Tune power set, but said: nothing Nexus sends changes its power.
                        assert_eq!(keyed_at, [before], "{what}: {:?}", s.power_writes());
                        assert_eq!(s.on_radio().0, before, "{what}, after");
                        assert_eq!(s.said_left_at(), None, "{what}");
                        s.none_into_a_key();
                        continue;
                    }
                    if matches!(
                        says,
                        ItsAndRefuses | NothingAndRefuses | ZeroAndRefuses | ItsAndContradicts
                    ) {
                        assert_eq!(keyed_at, [0.0; 0], "{what}: not taken, not keyed");
                        let e = s.eng().snapshot().radio.audio_error.unwrap_or_default();
                        // (Right after a change the sound card's own line is up: no samples come here.)
                        let changed = matches!(when, ChangedCold | ChangedWarm);
                        let card = changed && e.starts_with("Audio device reopened");
                        let said = e.starts_with("Tune not keyed: ") || card;
                        assert!(said, "{what}, said: {e:?}");
                        assert_eq!(s.said_left_at(), None, "{what}");
                        continue;
                    }
                    assert_eq!(keyed_at, [0.1], "{what}: {:?}", s.power_writes());
                    // Nexus's own value for this radio: the slider's, where it still stands.
                    let set = match when {
                        Standing => Some(0.5),
                        // One that has told its power before, and not since, may be on any.
                        Reconnected => (says != Nothing).then_some(0.5),
                        _ => None,
                    };
                    let (then, left) = match (says, set) {
                        (Its, _) => (if on && when == Standing { 0.5 } else { before }, None),
                        (_, Some(set)) => (set, None),
                        (_, None) => (0.1, Some(10)),
                    };
                    assert_eq!(
                        s.on_radio().0,
                        then,
                        "{what}, after: {:?}",
                        s.power_writes()
                    );
                    assert_eq!(s.said_left_at(), left, "{what}: said");
                    s.none_into_a_key();
                }
            }
        }
    }
}

/// A radio already on less than the Tune power, and which takes no power over CAT, is tuned as it is.
#[test]
fn a_radio_known_to_be_below_the_tune_power_is_tuned_though_it_takes_none() {
    let mut s = Scene::new(1042);
    s.tune_at_ten();
    {
        let mut r = s.radio();
        r.power = 0.05;
        r.refuse = true;
    }
    s.run(3_000.0);
    assert_eq!(s.press_tune(), [0.05]);
}

/// What makes a radio one without a power setting: it says so of the set, and its list of what it can
/// set, asked then, names none. One without the other, or any other answer, is no Tune.
#[test]
fn a_radio_is_without_a_power_setting_only_on_both_its_words() {
    for (answer, lists, tunes) in [
        ("RPRT -11", Some(false), true),
        ("RPRT -4", Some(false), true),
        ("RPRT -11", Some(true), false),
        ("RPRT -4", Some(true), false),
        ("RPRT -11", None, false),
        ("RPRT -9", Some(false), false),
        ("RPRT -5", Some(false), false),
        ("RPRT -1", Some(false), false),
        ("", Some(false), false),
    ] {
        let what = format!("{answer:?}, lists it: {lists:?}");
        let mut s = Scene::new(1042);
        s.tune_at_ten();
        s.radio().no_power_setting = Some((answer, lists));
        s.run(3_000.0);
        let before = s.on_radio().0;
        let keyed_at = s.press_tune();
        assert_eq!(keyed_at, vec![before; usize::from(tunes)], "{what}");
        assert_eq!(s.said_not_settable(), tunes, "{what}");
    }
}

/// Nothing is remembered of it: after a reconnect the radio there is asked anew, either way round.
#[test]
fn a_radio_changed_over_a_reconnect_is_asked_anew() {
    let none = Some(("RPRT -11", Some(false)));
    let mut s = Scene::new(1042);
    s.tune_at_ten();
    s.radio().no_power_setting = none;
    s.run(3_000.0);
    let before = s.on_radio().0;
    assert_eq!(s.press_tune(), [before], "it has none");
    assert!(s.said_not_settable());

    s.lose_the_link();
    s.radio().no_power_setting = None;
    s.radio().refuse = true;
    s.run(10_000.0);
    assert_eq!(s.press_tune(), [0.0; 0], "it has one, and refuses");
    assert!(!s.said_not_settable(), "not said of a refusal");

    s.lose_the_link();
    s.radio().refuse = false;
    s.radio().no_power_setting = none;
    s.run(10_000.0);
    let before = s.on_radio().0;
    assert_eq!(s.press_tune(), [before], "it has none again");
    assert!(s.said_not_settable());

    s.lose_the_link();
    s.radio().no_power_setting = None;
    s.run(10_000.0);
    assert_eq!(s.press_tune(), [0.1], "it takes the Tune power");
    assert!(!s.said_not_settable());
}

/// Stop TX, or Tune let go of, while the radio's list is read: nothing is keyed after it.
#[test]
fn a_tune_stopped_while_the_list_is_read_is_not_keyed() {
    for stop in [true, false] {
        let mut s = Scene::new(1042);
        s.tune_at_ten();
        s.radio().no_power_setting = Some(("RPRT -11", Some(false)));
        s.run(3_000.0);
        s.radio().carriers.clear();
        s.radio().log.clear();
        s.eng().set_tune(true);
        let (engine, radio) = (Arc::clone(&s.engine), Arc::clone(&s.radio));
        let stopper = std::thread::spawn(move || {
            let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
            while !(radio.lock().unwrap().log.iter()).any(|(l, _)| l == "\\dump_state") {
                assert!(std::time::Instant::now() < until, "premise: it is asked");
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
            let mut e = engine.lock().unwrap();
            if stop {
                e.halt_tx();
            } else {
                e.set_tune(false);
            }
        });
        s.run(1_500.0);
        stopper.join().unwrap();
        assert_eq!(s.radio().carriers, [0.0; 0], "stop {stop}");
        assert!(!s.said_not_settable(), "stop {stop}");
    }
}

/// NO CAT AT ALL (a radio keyed by VOX, or on a keying line alone): Tune goes out, and the screen says
/// at what power. A radio set up with CAT whose connection is down is not one of these: it may have a
/// power setting, and what it is on is not known.
#[cfg(feature = "serial")]
#[test]
fn a_radio_without_cat_is_tuned_and_the_screen_says_at_what_power() {
    use crate::control_line::fake_ports;
    const PORT: &str = "/dev/tempo-test-tune-line-only";
    // (the radio model set up, PTT, whether it is tuned with a Tune power set)
    for (model, ptt, tunes) in [
        (0, "vox", true),
        (0, "rts", true),
        (1042, "vox", false),
        (1042, "rts", false),
    ] {
        for tune_power in [Some(10), None] {
            let what = format!("model {model}, {ptt}, Tune power {tune_power:?}");
            fake_ports::install(PORT);
            let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
            {
                let mut e = engine.lock().unwrap();
                let mut s = e.settings().clone();
                s.rig_model = model;
                s.ptt_method = ptt.into();
                s.ptt_serial_port = PORT.into();
                s.tune_power_pct = tune_power;
                e.apply_settings(s);
                e.set_license_class("extra");
                e.set_operating_mode("phone", false);
                e.set_frequency(14.250, "20m", "USB");
            }
            let mut state = loop_state_for(&engine);
            state.applied = Transport::from_settings(engine.lock().unwrap().settings());
            let mut rig = match ptt {
                "rts" => Rig::serial(PORT, crate::rig::SerialLine::Rts),
                _ => Rig::vox(),
            };
            let mut backend = MockBackend::new();
            let mut t = 1_000.0;
            let mut run = |n: u32| {
                for _ in 0..n {
                    t += 50.0;
                    step(&mut state, &engine, &mut backend, &mut rig, t);
                }
                !std::mem::take(&mut backend.played).is_empty()
            };
            run(4);
            let said = || {
                let radio = engine.lock().unwrap().snapshot().radio;
                serde_json::to_value(radio).unwrap()["tunePowerNotSettable"] == true
            };
            assert!(!said(), "not before a Tune");
            engine.lock().unwrap().set_tune(true);
            let on_the_air = tunes || tune_power.is_none();
            assert_eq!(run(6), on_the_air, "{what}");
            let line = fake_ports::state(PORT).rts;
            assert_eq!(line, on_the_air && ptt == "rts", "{what}: the line");
            assert_eq!(said(), tunes && tune_power.is_some(), "{what}");
            engine.lock().unwrap().set_tune(false);
            run(2);
            assert!(!run(10), "{what}: let go of");
            assert!(!fake_ports::state(PORT).rts, "{what}: unkeyed");
        }
    }
}

/// THE POWER READ TOO LATE, after the loop has given up on the answer: the one last known here counts.
#[test]
fn a_power_read_too_late_is_no_level() {
    for set in [false, true] {
        let mut s = Scene::new(1042);
        s.tune_at_ten();
        if set {
            s.set(0.5, 0.4);
        }
        s.radio().power = 0.8;
        s.radio().slow_to_say = 1_400;
        // Not a tick of the loop between: the press comes before the next poll.
        s.radio().log.clear();
        let keyed_at = s.press_tune();
        assert_eq!(keyed_at, [0.1], "{set}: {:?}", s.power_writes());
        assert_eq!(s.on_radio().0, if set { 0.5 } else { 0.7 }, "{set}, after");
    }
}

/// …and where the last reading was lower than the power Nexus sent last, a knob turned down since is
/// not turned up by a Tune whose own read fails.
#[test]
fn a_tune_that_cannot_read_never_turns_a_knob_up() {
    for (model, on) in [(FT991, true), (FT991, false), (1042, false)] {
        let mut s = Scene::with_levels(model);
        s.keep_power(on);
        s.tune_at_ten();
        s.radio().stack.clear();
        s.radio().power = 0.2;
        s.run(8_000.0);
        s.radio().mute_about_its_power = true;
        assert_eq!(s.press_tune(), [0.1], "{model}, {on}");
        assert_eq!(s.on_radio().0, 0.2, "{model}, {on}: {:?}", s.power_writes());
    }
}

/// THE FIRST KEY OF A START PUTS THE MODE ON THE RADIO, and a radio with a power for each mode then
/// brings that one back: the power goes out after it.
#[test]
fn the_first_tune_sends_its_power_after_the_mode() {
    for says in [true, false] {
        let mut s = Scene::just_started(FT991);
        s.keep_power(false);
        s.tune_at_ten();
        s.radio().mute_about_its_power = !says;
        s.run(1_500.0);
        {
            let mut r = s.radio();
            r.mode = "LSB".into();
            r.power = 0.3;
            r.stack = vec![("USB", 1.0, 0.9)];
            r.log.clear();
        }
        // Nothing asserted yet, as after a launch: the mode is owed to the first key.
        s.state.rig_asserted = false;
        // (Not `press_tune`: its TX On writes the mode by itself.)
        s.radio().carriers.clear();
        s.eng().set_tune(true);
        s.run(1_500.0);
        s.eng().set_tune(false);
        s.run(6_000.0);
        let keyed_at = std::mem::take(&mut s.radio().carriers);
        assert_eq!(keyed_at, [0.1], "says {says}: {:?}", s.writes());
        assert_eq!(s.radio().mode, "USB", "premise: the mode went out");
        assert_eq!(s.on_radio().0, if says { 1.0 } else { 0.1 }, "says {says}");
    }
}

/// A radio left on the Tune power because it cannot say its own is not put UP to a mode's limit
/// afterwards; the operator's next power goes out, and ends the line on the screen.
#[test]
fn a_radio_left_at_the_tune_power_stays_there_until_a_power_is_set() {
    for (model, on) in [(FT991, true), (FT991, false), (1042, false)] {
        for wait in [100.0, 10_000.0] {
            let mut s = Scene::with_levels(model);
            s.keep_power(on);
            s.tune_at_ten();
            let b = s.second_radio();
            {
                let mut r = s.radio();
                r.stack.clear();
                r.power = 1.0;
                r.mute_about_its_power = true;
            }
            s.change_warm(b);
            s.run(wait);
            assert_eq!(s.press_tune(), [0.1], "{model}, {wait}");
            s.limits(Some(0.8), Some(0.5));
            s.run(6_000.0);
            s.ft8_on_20m();
            s.run(6_000.0);
            let what = format!("{model}, switch {on}, {wait} ms");
            assert_eq!(s.on_radio().0, 0.1, "{what}: {:?}", s.power_writes());
            // (The Tune was in Phone: of a radio that says nothing, nothing is said in FT8.)
            assert_eq!(s.said_left_at(), None, "{what}");
            s.eng().set_operating_mode("phone", false);
            s.run(3_000.0);
            assert_eq!(s.said_left_at(), Some(10), "{what}");
            s.eng().set_rf_power(0.4);
            s.run(3_000.0);
            assert_eq!(s.on_radio().0, 0.4, "{what}: the operator's");
            assert_eq!(s.said_left_at(), None, "{what}: said no more");
        }
    }
}

/// A limit lowered while a Tune is on the air: what goes back is under it.
#[test]
fn a_limit_lowered_in_a_tune_caps_what_goes_back() {
    for held in [true, false] {
        let mut s = if held {
            Scene::with_levels(FT991)
        } else {
            Scene::new(FT991)
        };
        s.tune_at_ten();
        s.radio().stack.clear();
        s.radio().power = 0.9;
        s.run(3_000.0);
        s.eng().set_tune(true);
        s.run(1_000.0);
        assert!(s.radio().keyed, "premise: tuning");
        s.limits(Some(0.3), None);
        s.run(500.0);
        s.radio().log.clear();
        s.eng().set_tune(false);
        s.run(6_000.0);
        assert_eq!(s.on_radio().0, 0.3, "held {held}");
        assert_eq!(s.power_writes(), ["L RFPOWER 0.300"], "held {held}");
    }
}

// A POWER THAT WAITS, AND THE RADIO'S OWN KNOB.

/// A power is TAKEN on the radio's word alone: `RPRT 0`. A refusal, a blank answer, none at all, a
/// line closed on the command and a radio without CAT control are not that.
#[test]
fn a_power_is_taken_only_on_the_radios_word() {
    use std::io::{BufRead, BufReader, Write};
    for (answer, taken) in [
        ("RPRT 0\n", true),
        ("RPRT -1\n", false),
        ("\n", false),
        ("", false),
        ("hangs up", false),
    ] {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut out) = stream else { break };
                let Ok(input) = out.try_clone() else { continue };
                for line in BufReader::new(input).lines() {
                    if answer == "hangs up" {
                        out.shutdown(std::net::Shutdown::Both).ok();
                        break;
                    }
                    if line.is_err() || out.write_all(answer.as_bytes()).is_err() {
                        break;
                    }
                }
            }
        });
        let mut rig = Rig::rigctld(&addr);
        rig.set_slow_transport(false);
        let word = rig.set_power_taken(0.1).ok();
        assert_eq!(
            word,
            taken.then_some(crate::rig::PowerSet::Taken),
            "{answer:?}"
        );
    }
    assert!(Rig::vox().set_power_taken(0.1).is_err(), "no CAT control");
}

/// ⛔ THE MODE'S LIMIT CAPS A TUNE WHERE NO LEVEL IS KNOWN: Tune power 60 %, limit 30 %.
#[test]
fn an_unknown_power_is_tuned_at_no_more_than_the_limit() {
    for (model, on) in [(FT991, true), (FT991, false), (1042, false), (2031, false)] {
        let mut s = Scene::just_started(model);
        s.keep_power(on);
        s.tune_at_ten();
        let mut set = s.eng().settings().clone();
        set.tune_power_pct = Some(60);
        s.eng().apply_settings(set);
        s.limits(Some(0.3), None);
        s.radio().mute_about_its_power = true;
        s.run(100.0);
        assert_eq!(
            s.press_tune(),
            [0.3],
            "{model}, {on}: {:?}",
            s.power_writes()
        );
    }
}

/// …and SSTV's power still brings a radio down that stands above it, though it was the one sent last.
#[test]
fn sstvs_own_power_brings_down_a_radio_turned_up() {
    for on in [true, false] {
        let mut s = Scene::with_levels(FT991);
        s.keep_power(on);
        s.run(1_500.0);
        s.radio().power = 1.0;
        s.run(8_000.0);
        s.eng().set_rf_power_once(0.5);
        s.run(1_000.0);
        assert_eq!(s.on_radio().0, 0.5, "on {on}");
    }
}

/// A CHANGE TO A RADIO ALREADY CONNECTED, with the switch on for both: nothing the last one had, set,
/// waiting or sent, goes to it, there and back, and on no band.
#[test]
fn a_warm_change_of_radio_sends_nothing_of_the_last_one() {
    for waiting in [false, true] {
        let mut s = Scene::with_levels(FT991);
        s.set(0.9, 0.4);
        let b = s.second_radio();
        let mut p = serde_json::to_value(&s.eng().settings().radios[1]).unwrap();
        p["keepSetPower"] = serde_json::json!(true);
        s.eng()
            .update_radio_profile(b, serde_json::from_value(p).unwrap())
            .unwrap();
        for id in [b, 0] {
            if waiting {
                s.eng().set_rf_power(0.95);
            }
            {
                let mut r = s.radio();
                r.log.clear();
                r.power = 0.1;
                r.stack = vec![("40m", 0.1, 0.9), ("17m", 0.05, 0.9)];
            }
            let opened = s.opened;
            s.change_warm(id);
            s.run(6_000.0);
            for (mhz, band) in [(18.130, "17m"), (7.200, "40m")] {
                s.eng().set_frequency(mhz, band, "USB");
                s.run(6_000.0);
            }
            assert!(s.eng().settings().keep_set_power, "premise: its switch");
            assert_eq!(s.opened, opened, "premise: nothing was opened anew");
            let what = format!("waiting {waiting}, radio {id}");
            assert_eq!(s.power_writes(), Vec::<String>::new(), "{what}");
        }
    }
}

/// A CHANGE TO A RADIO NOT CONNECTED YET, by the real hand-over: the value the last radio was sent
/// last goes out when the operator sets it here, and what a Tune took goes back first.
#[test]
fn a_cold_change_of_radio_keeps_nothing_of_the_last_one() {
    for model in [FT991, 1042] {
        let mut s = Scene::with_levels(model);
        s.keep_power(false);
        s.set(0.9, 0.4);
        let b = s.second_radio();
        s.radio().stack.clear();
        s.change_cold(b);
        assert_eq!(s.state.last_rf_power, None, "{model}: nothing sent to it");
        s.radio().power = 0.1;
        s.radio().log.clear();
        s.eng().set_rf_power(0.9);
        s.run(6_000.0);
        assert_eq!(s.on_radio().0, 0.9, "{model}: {:?}", s.power_writes());
    }
}

// ⛔ A POWER READ FROM THE RADIO BELONGS TO THE BAND AND MODE IT WAS READ IN.

/// How a radio that has said its power fails to say it at the next Tune.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Fails {
    Silent,
    TooLate,
    Zero,
    /// It stopped answering long before the change, so it is not asked any more.
    LongSilent,
}

impl Scene {
    fn tune_on(model: u32, on: bool, own: f32) -> Self {
        let mut s = Scene::before_a_tune(model, on, own);
        assert_eq!(s.press_tune(), [0.1], "premise: tuned here");
        assert_eq!(s.on_radio().0, own, "premise: and given back");
        s
    }
    fn before_a_tune(model: u32, on: bool, own: f32) -> Self {
        let mut s = Scene::new(model);
        s.keep_power(on);
        s.tune_at_ten();
        s.radio().stack.retain(|(name, ..)| *name != "FM");
        s.radio().stack.push(("FM", 0.3, 0.2));
        s.radio().power = own;
        s.run(3_000.0);
        s
    }
    fn fails(&mut self, how: Fails) {
        let mut r = self.radio();
        r.mute_about_its_power = matches!(how, Fails::Silent | Fails::LongSilent);
        r.says_zero = how == Fails::Zero;
        r.slow_to_say = if how == Fails::TooLate { 1_400 } else { 0 };
    }
    /// To 17 m, or to FM, where the radio keeps 30 %.
    fn elsewhere(&mut self, mode: bool) {
        let mut e = self.eng();
        if mode {
            e.request_sideband_override(Some("FM"));
        } else {
            e.set_frequency(18.130, "17m", "USB");
        }
    }
}

/// THE REPORTED FAULT: 90 % on 20 m, 30 % on 17 m, a Tune on each, and the power not read at the
/// second. It never leaves the radio on the first band's; it stays at the Tune power, and says so.
#[test]
fn no_tune_gives_back_the_power_of_another_band() {
    no_tune_gives_back_the_power_of_elsewhere(false);
}

/// …and the same between two modes on one band.
#[test]
fn no_tune_gives_back_the_power_of_another_mode() {
    no_tune_gives_back_the_power_of_elsewhere(true);
}

fn no_tune_gives_back_the_power_of_elsewhere(mode: bool) {
    // `set`: the operator's own, on the band before.
    for (model, set) in [(1042, false), (FT991, false), (1042, true), (FT991, true)] {
        for (how, wait) in [
            (Fails::Silent, 100.0),
            (Fails::Silent, 500.0),
            (Fails::TooLate, 100.0),
            (Fails::Zero, 500.0),
            (Fails::LongSilent, 500.0),
        ] {
            let what = format!("{model}, set {set}, {how:?}, mode {mode}, {wait} ms");
            let mut s = Scene::tune_on(model, false, 0.9);
            if set {
                s.set(0.8, 0.4);
            }
            if how == Fails::LongSilent {
                s.fails(how);
                s.run(10_000.0);
            }
            s.fails(how);
            s.elsewhere(mode);
            s.run(wait);
            assert_eq!(s.on_radio().0, 0.3, "premise, {what}: its own there");
            assert_eq!(s.press_tune(), [0.1], "{what}");
            assert_eq!(s.on_radio().0, 0.1, "{what}: {:?}", s.power_writes());
            assert_eq!(s.said_left_at(), Some(10), "{what}");
            // The operator's next set goes out, the value sent last too.
            s.eng().set_rf_power(0.9);
            s.run(3_000.0);
            assert_eq!(s.on_radio().0, 0.9, "{what}: set again");
            assert_eq!(s.said_left_at(), None, "{what}: said no more");
        }
    }
}

/// …with the switch on and nothing set, the same.
#[test]
fn no_tune_gives_back_another_bands_power_with_the_switch_on() {
    let mut s = Scene::tune_on(FT991, true, 0.9);
    s.fails(Fails::Silent);
    s.elsewhere(false);
    s.run(500.0);
    assert_eq!(s.press_tune(), [0.1]);
    assert_eq!(s.on_radio().0, 0.1, "{:?}", s.power_writes());
    assert_eq!(s.said_left_at(), Some(10));
}

/// Read or set on the new band, it is known there: that one is given back, the last of the two.
#[test]
fn a_power_read_or_set_on_the_new_band_is_given_back_there() {
    for model in [1042, FT991] {
        for set in [None, Some(0.6)] {
            let mut s = Scene::tune_on(model, false, 0.9);
            s.set(0.8, 0.4);
            s.elsewhere(false);
            s.run(5_000.0);
            if let Some(p) = set {
                s.eng().set_rf_power(p);
                s.run(3_000.0);
            }
            s.fails(Fails::Silent);
            assert_eq!(s.press_tune(), [0.1], "{model}, {set:?}");
            let then = set.unwrap_or(0.3);
            assert_eq!(
                s.on_radio().0,
                then,
                "{model}, {set:?}: {:?}",
                s.power_writes()
            );
            assert_eq!(s.said_left_at(), None, "{model}, {set:?}");
        }
    }
}

/// A radio that has never said its power: the operator's own set for it, on every band, as ever.
#[test]
fn a_radio_that_never_says_its_power_gets_the_operators_back_on_every_band() {
    for (model, zero) in [(2031, false), (1042, false), (1042, true)] {
        let mut s = Scene::just_started(model);
        s.keep_power(false);
        s.tune_at_ten();
        s.fails(if zero { Fails::Zero } else { Fails::Silent });
        s.run(6_000.0);
        s.eng().set_rf_power(0.5);
        s.run(3_000.0);
        s.elsewhere(false);
        s.run(500.0);
        assert_eq!(s.press_tune(), [0.1], "{model}, {zero}");
        assert_eq!(
            s.on_radio().0,
            0.5,
            "{model}, {zero}: {:?}",
            s.power_writes()
        );
        assert_eq!(s.said_left_at(), None, "{model}, {zero}");
    }
}

/// THERE AND BACK, the radio silent since: its knob can have moved meanwhile.
#[test]
fn a_power_read_before_the_band_was_left_is_not_given_back_after_it() {
    for model in [1042, FT991] {
        let mut s = Scene::tune_on(model, false, 0.9);
        s.fails(Fails::Silent);
        s.radio().stack.clear();
        s.elsewhere(false);
        s.run(3_000.0);
        s.radio().power = 0.3;
        s.eng().set_frequency(14.250, "20m", "USB");
        s.run(500.0);
        assert_eq!(s.press_tune(), [0.1], "{model}");
        assert_eq!(s.on_radio().0, 0.1, "{model}: {:?}", s.power_writes());
        assert_eq!(s.said_left_at(), Some(10), "{model}");
    }
}

/// THE BAND CHANGED WHILE THE TUNE IS ON THE AIR, in Nexus or on the radio: the first band's power is
/// not put on the second. A radio with one power for all bands stays at the Tune power, and it is said.
#[test]
fn a_tune_ended_by_a_band_change_never_sends_the_radios_own_to_the_next() {
    for model in [1042, 3073, FT991] {
        for at_the_radio in [false, true] {
            for its_own_there in [true, false] {
                let what = format!("{model}, at the radio {at_the_radio}, {its_own_there}");
                let mut s = Scene::tune_on(model, false, 0.9);
                if !its_own_there {
                    s.radio().stack.clear();
                }
                s.eng().set_tune(true);
                s.run(1_500.0);
                assert!(s.radio().keyed, "premise: tuning");
                s.radio().log.clear();
                if at_the_radio {
                    s.radio().tune(18_130_000);
                    s.eng().set_tune(false);
                } else {
                    s.elsewhere(false);
                }
                s.run(200.0);
                let said = s.said_left_at();
                s.run(6_000.0);
                assert!(!s.radio().keyed, "premise: the tune is over");
                let then = if its_own_there { 0.3 } else { 0.1 };
                assert_eq!(s.on_radio().0, then, "{what}: {:?}", s.power_writes());
                assert_eq!(s.power_writes(), Vec::<String>::new(), "{what}");
                assert_eq!(said, Some(10), "{what}: said at once");
                let still = (!its_own_there).then_some(10);
                assert_eq!(s.said_left_at(), still, "{what}: until it reads its own");
            }
        }
    }
}

/// …the operator's own set goes with them, as ever.
#[test]
fn a_tune_ended_by_a_band_change_gives_the_operators_own_set_back() {
    for model in [1042, FT991] {
        let mut s = Scene::tune_on(model, false, 0.9);
        s.set(0.5, 0.4);
        s.radio().stack.clear();
        s.eng().set_tune(true);
        s.run(1_500.0);
        s.elsewhere(false);
        s.run(6_000.0);
        assert_eq!(s.on_radio().0, 0.5, "{model}: {:?}", s.power_writes());
        assert_eq!(s.said_left_at(), None, "{model}");
    }
}

/// THE LINK LOST, after a Tune or in one: what comes back may stand anywhere, and gets no power that
/// was read before.
#[test]
fn a_lost_link_ends_the_power_read_from_the_radio() {
    for model in [1042, FT991] {
        for in_the_tune in [false, true] {
            let mut s = Scene::tune_on(model, false, 0.9);
            if in_the_tune {
                s.eng().set_tune(true);
                s.run(1_500.0);
                s.radio().dead = true;
                s.eng().set_tune(false);
                s.run(8_000.0);
                assert_eq!(s.state.cat_ok, Some(false), "premise: the link is down");
                s.radio().dead = false;
            } else {
                s.lose_the_link();
            }
            s.fails(Fails::Silent);
            {
                let mut r = s.radio();
                (r.power, r.keyed) = (0.3, false);
                r.log.clear();
            }
            s.run(40_000.0);
            let what = format!("{model}, in the tune {in_the_tune}");
            assert_eq!(
                s.power_writes(),
                Vec::<String>::new(),
                "{what}: at the return"
            );
            assert_eq!(s.press_tune(), [0.1], "{what}");
            assert_eq!(s.on_radio().0, 0.1, "{what}: {:?}", s.power_writes());
        }
    }
}

/// ANOTHER PROGRAM MAY ONLY LOWER the power: against what the radio is on here, not on the band before.
#[test]
fn another_program_never_raises_a_radio_by_the_last_bands_power() {
    for model in [1042, FT991] {
        let mut s = Scene::tune_on(model, false, 0.9);
        s.elsewhere(false);
        s.run(5_000.0);
        assert_eq!(s.on_radio().0, 0.3, "premise: its own there");
        assert!(s.eng().tci_set_drive(80).is_err(), "{model}: above it");
        s.run(3_000.0);
        assert_eq!(s.on_radio().0, 0.3, "{model}: {:?}", s.power_writes());
    }
}

/// A LIMIT NEVER RAISES A RADIO LEFT AT THE TUNE POWER, though it last read above that limit.
#[test]
fn a_limit_never_raises_a_radio_left_at_the_tune_power() {
    for (model, on) in [(1042, false), (FT991, false), (FT991, true)] {
        let mut s = Scene::tune_on(model, on, 0.9);
        s.fails(Fails::Silent);
        s.elsewhere(false);
        s.run(500.0);
        assert_eq!(s.press_tune(), [0.1], "{model}, {on}");
        s.radio().stack.clear();
        s.limits(Some(0.5), Some(0.5));
        s.run(6_000.0);
        s.ft8_on_20m();
        s.run(6_000.0);
        let w = s.power_writes();
        assert_eq!(s.on_radio().0, 0.1, "{model}, {on}: {w:?}");
    }
}

/// The switch turned off in a Tune, then the band changed: what the radio read on the first is still
/// the radio's own there, and nobody's set.
#[test]
fn the_switch_turned_off_in_a_tune_makes_no_power_for_the_next_band() {
    let mut s = Scene::tune_on(FT991, true, 0.9);
    s.eng().set_tune(true);
    s.run(1_000.0);
    s.keep_power(false);
    s.run(500.0);
    assert!(s.radio().keyed, "premise: tuning");
    s.radio().log.clear();
    s.elsewhere(false);
    s.run(6_000.0);
    assert_eq!(s.on_radio().0, 0.3, "{:?}", s.power_writes());
    assert_eq!(s.power_writes(), Vec::<String>::new());
}

/// With the switch on and nothing set, a band changed during the Tune is said too.
#[test]
fn a_tune_ended_by_a_band_change_is_said_with_the_switch_on() {
    let mut s = Scene::tune_on(FT991, true, 0.9);
    s.radio().stack.clear();
    s.eng().set_tune(true);
    s.run(1_500.0);
    s.elsewhere(false);
    s.run(6_000.0);
    assert_eq!(s.on_radio().0, 0.1, "{:?}", s.power_writes());
    assert_eq!(s.said_left_at(), Some(10));
}

/// THE RADIO CHANGED AND BACK in a Tune, or left after one, with the band changed as well: what it was
/// on goes back only on the band it was read on.
#[test]
fn a_radio_left_and_changed_band_gets_no_power_of_the_other_band() {
    for model in [1042, FT991] {
        for back in [true, false] {
            let mut s = Scene::tune_on(model, false, 0.9);
            let a = s.eng().settings().active_radio;
            let b = s.second_radio();
            s.eng().set_tune(true);
            s.run(1_500.0);
            assert!(s.radio().keyed, "premise: tuning");
            s.radio().log.clear();
            if back {
                s.eng().set_active_radio(b);
                s.eng().set_active_radio(a);
                s.elsewhere(false);
                s.run(6_000.0);
            } else {
                // The hand-over itself, with the radio already on the new band.
                s.eng().set_tune(false);
                s.state.tuning_keyed = false;
                s.rig.ptt(false).unwrap();
                s.radio().tune(18_130_000);
                s.state.last_dial = 18_130_000;
                s.state.give_back_after_a_tune(&mut s.rig);
            }
            let w = s.power_writes();
            assert_eq!(s.on_radio().0, 0.3, "{model}, back {back}: {w:?}");
            assert_eq!(w, Vec::<String>::new(), "{model}, back {back}");
        }
    }
}

/// …also where the loss is seen while the Tune is still on the air.
#[test]
fn a_link_lost_on_the_air_ends_the_power_read_from_the_radio() {
    for model in [1042, FT991] {
        let mut s = Scene::tune_on(model, false, 0.9);
        s.eng().set_tune(true);
        s.run(1_500.0);
        assert!(s.radio().keyed, "premise: tuning");
        s.state.cat_ok = Some(false);
        s.run(50.0);
        s.radio().power = 0.3;
        s.radio().log.clear();
        s.eng().set_tune(false);
        s.run(8_000.0);
        assert_eq!(s.state.cat_ok, Some(true), "premise: the link is back");
        assert_eq!(s.power_writes(), Vec::<String>::new(), "{model}");
        assert_eq!(s.on_radio().0, 0.3, "{model}");
    }
}

// ⛔ ONE ANSWER MISSED ON A NEW BAND: THE RADIO STAYS AT THE TUNE POWER, AND IT IS SAID.

impl Scene {
    /// 80 % set on 20 m (or nothing), then to 17 m or FM, where the radio keeps 30 %, and the next
    /// `misses` questions about its power are missed. No poll has read it there yet.
    fn missed_elsewhere(model: u32, on: bool, set: bool, mode: bool, misses: usize) -> Self {
        let mut s = Scene::tune_on(model, on, 0.9);
        if set {
            s.set(0.8, 0.4);
        }
        s.elsewhere(mode);
        s.run(100.0);
        assert_eq!(s.on_radio().0, 0.3, "premise: its own there");
        s.radio().misses = misses;
        s.radio().log.clear();
        s
    }
}

/// It stays at the Tune power. Once the radio answers again it says the Tune power, which
/// is no power of its own, so nothing goes out later, whatever the operator keys, nothing is asked in
/// front of a key, and the line stands until they set a power.
#[test]
fn nothing_goes_out_late_to_a_radio_left_at_the_tune_power() {
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Then {
        Waits,
        Ptt,
        Tune,
        Ft8,
        Stop,
    }
    use Then::*;
    for model in [1042, FT991] {
        for then in [Waits, Ptt, Tune, Ft8, Stop] {
            let what = format!("{model}, {then:?}");
            // `left`: at the Tune power. The other is the same, with its power read: the measure.
            let scene = |left: bool| {
                let mut s =
                    Scene::missed_elsewhere(model, false, true, false, if left { 1 } else { 0 });
                s.eng().set_tx_enabled(true);
                s.eng().set_tune(true);
                s.run(1_500.0);
                assert!(s.radio().keyed, "premise, {what}: tuning");
                if then == Stop {
                    s.eng().halt_tx();
                } else {
                    s.eng().set_tune(false);
                }
                s.run(500.0);
                assert!(!s.radio().keyed, "{what}: over");
                s.radio().log.clear();
                match then {
                    Waits | Stop => {}
                    Ptt => {
                        let mut e = s.eng();
                        e.set_tx_enabled(true);
                        e.set_ptt(true);
                    }
                    Tune => s.eng().set_tune(true),
                    Ft8 => {
                        let mut e = s.eng();
                        e.set_operating_mode("digital", false);
                        e.set_tier(Tier::Ft8);
                        e.set_frequency(18.100, "17m", "USB");
                    }
                }
                s.run(1_500.0);
                let key: Vec<String> = {
                    let r = s.radio();
                    let lines = r.log.iter().map(|(l, _)| l.clone());
                    lines.take_while(|l| !l.starts_with("T 1")).collect()
                };
                s.eng().set_ptt(false);
                s.eng().set_tune(false);
                s.run(8_000.0);
                (s, key)
            };
            let (mut s, key) = scene(true);
            let (_, known) = scene(false);
            if matches!(then, Ptt | Tune) {
                assert_eq!(key, known, "{what}: nothing more in front of the key");
            }
            for line in s.power_writes() {
                assert_eq!(line, "L RFPOWER 0.100", "{what}: only a second Tune's");
            }
            assert_eq!(s.power_writes().is_empty(), then != Tune, "{what}");
            // (FT8 brings the radio's own for that mode with it.)
            if then != Ft8 {
                assert_eq!(s.on_radio().0, 0.1, "{what}");
                assert_eq!(s.shown(), 0.1, "{what}: and the slider shows it");
                assert_eq!(s.said_left_at(), Some(10), "{what}");
            }
            s.none_into_a_key();
            s.radio().log.clear();
            s.eng().set_rf_power(0.6);
            s.run(3_000.0);
            assert_eq!(s.power_writes(), ["L RFPOWER 0.600"], "{what}: set");
            assert_eq!(s.said_left_at(), None, "{what}");
        }
    }
}

/// THE RADIO READS ANOTHER POWER LATER (its knob, or its own brought back): that stands, the line goes.
#[test]
fn another_power_on_a_radio_left_at_the_tune_power_stands() {
    let mut s = Scene::missed_elsewhere(1042, false, true, false, 1);
    assert_eq!(s.press_tune(), [0.1]);
    assert_eq!(s.said_left_at(), Some(10));
    s.radio().log.clear();
    s.radio().power = 0.4;
    s.run(3_000.0);
    assert_eq!((s.on_radio().0, s.said_left_at()), (0.4, None));
    assert_eq!(s.power_writes(), Vec::<String>::new());
}

/// KEEP MY RF POWER ON: the operator asked for their power on every band, so a Tune that cannot read
/// the radio gives it back there, under the mode's limit.
#[test]
fn with_the_switch_on_the_operators_power_is_given_back_on_every_band() {
    for how in [
        Fails::Silent,
        Fails::TooLate,
        Fails::Zero,
        Fails::LongSilent,
    ] {
        for (limit, mode) in [
            (None, false),
            (None, true),
            (Some(0.5), false),
            (Some(0.5), true),
        ] {
            let what = format!("{how:?}, limit {limit:?}, mode {mode}");
            let mut s = Scene::tune_on(FT991, true, 0.9);
            s.set(0.8, 0.4);
            if how == Fails::LongSilent {
                s.fails(how);
                s.run(10_000.0);
            }
            s.limits(limit, None);
            s.fails(how);
            s.elsewhere(mode);
            s.run(100.0);
            assert_eq!(s.press_tune(), [0.1], "{what}");
            let then = limit.unwrap_or(0.8);
            assert_eq!(s.on_radio().0, then, "{what}: {:?}", s.power_writes());
            assert_eq!(s.said_left_at(), None, "{what}");
        }
    }
}

/// ⛔ …AND A LOST LINK DOES NOT MAKE IT FORGOTTEN: a mode's limit entered after it does not put the radio
/// up to that limit, and the line stands. The link goes in the Tune, just after it, or a minute after
/// with the radio silent about its power.
#[test]
fn a_radio_left_at_the_tune_power_stays_there_over_a_lost_link() {
    for (model, on) in [(1042, false), (FT991, false), (FT991, true)] {
        for set in [true, false] {
            for lost in ["in the Tune", "just after", "a minute after"] {
                let what = format!("{model}, on {on}, set {set}, {lost}");
                let mut s = Scene::tune_on(model, on, 0.2);
                if set {
                    s.set(0.2, 0.4);
                }
                s.limits(None, Some(0.5));
                s.radio().stack.clear();
                s.elsewhere(false);
                s.run(100.0);
                s.fails(Fails::Silent);
                s.eng().set_tx_enabled(true);
                s.eng().set_tune(true);
                s.run(500.0);
                assert_eq!(s.on_radio().0, 0.1, "premise, {what}: tuning");
                if lost != "in the Tune" {
                    s.eng().set_tune(false);
                    s.run(if lost == "just after" {
                        300.0
                    } else {
                        60_000.0
                    });
                }
                s.radio().log.clear();
                s.radio().dead = true;
                s.run(1_000.0);
                s.eng().set_tune(false);
                while s.state.cat_ok != Some(false) {
                    s.run(1_000.0);
                }
                {
                    let mut r = s.radio();
                    (r.keyed, r.dead) = (false, false);
                }
                s.run(5_000.0);
                if !(on && set) {
                    assert_eq!(s.said_left_at(), Some(10), "{what}: said");
                }
                {
                    let mut e = s.eng();
                    e.set_operating_mode("digital", false);
                    e.set_frequency(18.100, "17m", "USB");
                }
                s.run(20_000.0);
                s.none_above(0.2, &what);
                assert!(s.on_radio().0 <= 0.2, "{what}: {:?}", s.power_writes());
            }
        }
    }
}

/// A Tune pressed soon after the link is back, before the radio's power is read again, is said too.
#[test]
fn a_tune_just_after_the_link_is_back_says_where_it_left_the_radio() {
    for (model, on) in [(1042, false), (FT991, false), (FT991, true)] {
        for wait in [0.0, 300.0, 1_000.0, 4_000.0] {
            let mut s = Scene::new(model);
            s.keep_power(on);
            s.tune_at_ten();
            s.radio().dead = true;
            s.run(8_000.0);
            s.radio().dead = false;
            s.fails(Fails::Silent);
            s.run(wait);
            s.press_tune();
            s.run(20_000.0);
            let said = s.said_left_at();
            assert_eq!(
                said.is_some(),
                s.on_radio().0 == 0.1,
                "{model}, {on}, {wait}"
            );
        }
    }
}

/// ⛔ A POWER LIMIT ABOVE WHAT THE RADIO IS ON makes nobody's power of it: entering Phone with one, then
/// a band or a mode changed in the Tune, or the question missed after it, sends no power of the first.
#[test]
fn a_limit_makes_the_radios_own_power_nobody_elses() {
    for model in [1042, FT991] {
        for mode in [false, true] {
            for in_the_tune in [true, false] {
                let what = format!("{model}, mode {mode}, in the Tune {in_the_tune}");
                let mut s = Scene::before_a_tune(model, false, 0.9);
                assert_eq!(s.eng().rf_power(), None, "premise, {what}");
                s.limits(Some(0.95), None);
                s.radio().stack.retain(|(name, ..)| *name != "PKTUSB");
                s.eng().set_operating_mode("digital", false);
                s.run(3_000.0);
                s.eng().set_operating_mode("phone", false);
                assert_eq!(s.eng().rf_power(), Some(0.9), "premise, {what}");
                s.run(3_000.0);
                s.radio().log.clear();
                if in_the_tune {
                    s.eng().set_tune(true);
                    s.run(1_500.0);
                    s.elsewhere(mode);
                    s.eng().set_tune(false);
                    s.run(6_000.0);
                    assert_eq!(s.on_radio().0, 0.3, "{what}: {:?}", s.power_writes());
                } else {
                    s.elsewhere(mode);
                    s.run(100.0);
                    s.radio().misses = 1;
                    assert_eq!(s.press_tune(), [0.1], "{what}");
                    assert_eq!(s.said_left_at(), Some(10), "{what}");
                }
                assert!(s.on_radio().0 <= 0.3, "{what}: {:?}", s.power_writes());
            }
        }
    }
}

/// THE LINE AND THE SLIDER ARE FOR THE BAND AND MODE OF THAT TUNE: on another, where a radio that does
/// not say its power can be on 90 %, neither says 10 %.
#[test]
fn where_a_tune_left_the_radio_is_not_said_of_another_band() {
    for model in [1042, 2031] {
        for mode in [false, true] {
            let what = format!("{model}, mode {mode}");
            let mut s = Scene::just_started(model);
            s.keep_power(false);
            s.tune_at_ten();
            s.fails(Fails::Silent);
            s.run(6_000.0);
            assert_eq!(s.press_tune(), [0.1], "{what}");
            assert_eq!((s.said_left_at(), s.shown()), (Some(10), 0.1), "{what}");
            {
                let mut r = s.radio();
                r.stack = vec![("17m", 0.9, 0.2), ("FM", 0.9, 0.2)];
            }
            s.elsewhere(mode);
            s.run(6_000.0);
            assert_eq!(s.on_radio().0, 0.9, "premise, {what}");
            let shown = s.eng().snapshot().radio.rf_power;
            assert_eq!((s.said_left_at(), shown), (None, None), "{what}");
        }
    }
}

// AN SSTV PICTURE WAITS FOR ITS POWER LIMIT.

impl Scene {
    /// Phone on 20 m with TX on and a Digital limit of 50 %, on a radio that stands on `knob`; no
    /// power set in Nexus.
    fn for_a_picture(model: u32, knob: f32) -> Self {
        let mut s = Self::just_started(model);
        s.keep_power(false);
        s.limits(None, Some(0.5));
        s.radio().stack.clear();
        s.radio().power = knob;
        s.eng().set_tx_enabled(true);
        s.run(6_000.0);
        assert_eq!(s.on_radio().0, knob, "premise: left alone in Phone");
        s.radio().log.clear();
        s
    }
    /// A picture of one second is sent.
    fn send_picture(&mut self) {
        let sent = self.eng().sstv_send(vec![0.1; 12_000], "Robot 36".into());
        sent.expect("premise: the picture is accepted");
    }
    /// …and plays to its end: the power it went out on.
    fn picture(&mut self) -> f32 {
        self.radio().carriers.clear();
        self.send_picture();
        self.played()
    }
    /// Five seconds from now it is over, and went out on one key.
    fn played(&mut self) -> f32 {
        self.run(5_000.0);
        assert!(!self.radio().keyed, "premise: the picture is over");
        assert_eq!(self.radio().carriers.len(), 1, "one key a picture");
        self.radio().carriers[0]
    }
}

/// ⛔ NO PICTURE GOES OUT ABOVE THE DIGITAL LIMIT, whatever put the power above it. The limit starts with
/// the picture itself, and went out only behind it: up to 290 s at 90 % where 50 % was set.
#[test]
fn a_picture_goes_out_at_its_power_limit() {
    type Before = fn(&mut Scene);
    let scenes: [(&str, Before); 8] = [
        ("the radio on 90 %", |_| {}),
        ("the slider on 90 %", |s| {
            s.eng().set_rf_power(0.9);
            s.run(3_000.0);
        }),
        ("SSTV's own power on 90 %", |s| {
            s.eng().set_rf_power_once(0.9);
            s.run(50.0);
        }),
        ("SSTV's own power, no pass before the picture", |s| {
            s.eng().set_rf_power_once(0.9);
        }),
        ("a limit typed on the SSTV screen", |s| {
            s.limits(None, None);
            s.eng().sstv_tune(14.230, "20m", "USB");
            s.run(3_000.0);
            s.limits(None, Some(0.5));
            s.run(3_000.0);
        }),
        ("turned up at the knob", |s| {
            s.radio().power = 0.9;
            s.run(3_000.0);
        }),
        ("another radio, connected", |s| {
            let b = s.second_radio();
            s.change_warm(b);
            s.radio().power = 0.9;
            s.run(6_000.0);
        }),
        ("another radio, not connected yet", |s| {
            let b = s.second_radio();
            s.change_cold(b);
            s.radio().power = 0.9;
            s.run(6_000.0);
        }),
    ];
    for model in [FT991, 1042, 3073] {
        for (what, before) in scenes {
            let mut s = Scene::for_a_picture(model, 0.9);
            // The first after Phone, and one after a picture that brought the radio down.
            for nth in ["first", "second"] {
                before(&mut s);
                assert_eq!(s.picture(), 0.5, "{model}, {what}, {nth} picture");
            }
            s.none_into_a_key();
        }
    }
}

/// SSTV'S OWN POWER IS WHAT THE PICTURE GOES OUT ON, up to the limit, also where the radio was last read
/// lower; with none set, a radio turned down to 10 % sends its picture on 10 %.
#[test]
fn a_picture_goes_out_at_sstvs_own_power_up_to_the_limit() {
    for (own, then) in [(Some(0.9), 0.5), (Some(0.3), 0.3), (None, 0.1)] {
        for pass_between in [true, false] {
            let mut s = Scene::for_a_picture(1042, 0.1);
            if let Some(own) = own {
                s.eng().set_rf_power_once(own);
            }
            if pass_between {
                s.run(50.0);
            }
            assert_eq!(s.picture(), then, "own {own:?}, a pass {pass_between}");
        }
    }
}

/// …and it speaks for a picture alone: a radio turned down at its knob since stays there in FT8.
#[test]
fn sstvs_own_power_turns_no_radio_up_in_another_mode() {
    for picture in [false, true] {
        let mut s = Scene::for_a_picture(1042, 0.3);
        s.eng().set_rf_power_once(0.9);
        s.run(3_000.0);
        if picture {
            assert_eq!(s.picture(), 0.5, "premise: on the limit");
        }
        s.radio().power = 0.1;
        s.run(3_000.0);
        s.radio().log.clear();
        s.ft8_on_20m();
        s.run(6_000.0);
        let sent = s.power_writes();
        assert_eq!(s.on_radio().0, 0.1, "after a picture {picture}: {sent:?}");
        s.none_above(0.1, "FT8");
    }
}

/// THE PICTURE WAITS ONE PASS, AND ONLY WHERE A POWER IS TO BE SENT: with no limit, or on a radio at or
/// under it, it keys in the pass it always did.
#[test]
fn a_picture_waits_one_pass_and_only_for_a_power() {
    for (what, limit, knob, passes) in [
        ("no limit", None, 0.9, 1),
        ("on the limit", Some(0.5), 0.5, 1),
        ("under the limit", Some(0.5), 0.3, 1),
        ("above the limit", Some(0.5), 0.9, 2),
    ] {
        for slider in [false, true] {
            let mut s = Scene::for_a_picture(1042, knob);
            s.limits(None, limit);
            if slider {
                s.eng().set_rf_power(knob);
            }
            s.run(3_000.0);
            s.send_picture();
            let mut took = 0;
            while !s.radio().keyed && took < 40 {
                s.run(50.0);
                took += 1;
            }
            assert_eq!(took, passes, "{what}, slider {slider}");
        }
    }
}

/// A RADIO THAT REFUSES THE POWER, OR DOES NOT ANSWER IT, still sends the picture, on the power it is on,
/// after one try and no longer than that one answer is waited for.
#[test]
fn a_picture_is_not_held_by_a_power_the_radio_does_not_take() {
    for silent in [false, true] {
        let mut s = Scene::for_a_picture(1042, 0.9);
        s.radio().refuse = !silent;
        s.radio().silent_on_power = silent;
        s.send_picture();
        let begun = Instant::now();
        let mut passes = 0;
        while !s.radio().keyed && passes < 40 {
            s.run(50.0);
            passes += 1;
        }
        let took = begun.elapsed();
        println!("silent {silent}: keyed on pass {passes} after {took:?}");
        assert!(s.radio().keyed, "silent {silent}: it goes out");
        assert_eq!(s.radio().carriers, [0.9], "silent {silent}: as it stands");
        assert_eq!(s.power_writes().len(), 1, "silent {silent}: one try");
        assert_eq!(passes, 2, "silent {silent}");
        // The next one does not wait for what the radio did not take.
        s.run(5_000.0);
        s.send_picture();
        s.run(50.0);
        assert!(s.radio().keyed, "silent {silent}: the next in its own pass");
        assert_eq!(s.power_writes().len(), 1, "silent {silent}: not again");
    }
}

/// ⛔ STOPPED WHILE IT WAITS, A PICTURE IS NEVER SENT: not then, and not by itself once TX is on again.
/// CONTROL: left alone, the same picture keys. Its power is the limit's, or SSTV's own with no limit.
#[test]
fn a_picture_stopped_while_it_waits_for_its_power_is_never_sent() {
    type Act = fn(&mut Scene);
    let acts: [(&str, Act, usize); 6] = [
        ("nothing", |_| {}, 1),
        ("Stop TX or Esc", |s| s.eng().halt_tx(), 0),
        ("the SSTV screen's Stop", |s| s.eng().sstv_stop(), 0),
        ("TX Off", |s| s.eng().set_tx_enabled(false), 0),
        (
            "another radio, connected",
            |s| {
                let b = s.second_radio();
                s.change_warm(b);
            },
            0,
        ),
        (
            "another radio, not connected yet",
            |s| {
                let b = s.second_radio();
                s.change_cold(b);
            },
            0,
        ),
    ];
    let of_its_own = [false, true];
    for ((what, act, keys), own) in acts.into_iter().flat_map(|a| of_its_own.map(|o| (a, o))) {
        let mut s = if own {
            Scene::knob_after_a_picture(1042, 0.9)
        } else {
            Scene::for_a_picture(1042, 0.9)
        };
        if own {
            s.radio().carriers.clear();
            s.eng().set_rf_power_once(0.3);
        }
        s.send_picture();
        s.run(50.0);
        assert!(!s.radio().keyed, "premise: it waits");
        assert!(s.eng().sstv_sending(), "premise: it waits");
        act(&mut s);
        s.run(5_000.0);
        s.eng().set_tx_enabled(true);
        s.run(10_000.0);
        assert_eq!(s.radio().carriers.len(), keys, "{what}, own {own}");
        assert!(!s.eng().sstv_sending(), "{what}: nothing waits");
    }
}

/// ⛔ …NOR WHERE THE STOP COMES WHILE THE RADIO IS STILL TAKING THE POWER.
#[test]
fn a_picture_stopped_while_the_radio_takes_its_power_is_never_sent() {
    type Stop = fn(&mut Engine);
    let stops: [(&str, Stop); 3] = [
        ("Stop TX or Esc", |e| e.halt_tx()),
        ("the SSTV screen's Stop", |e| e.sstv_stop()),
        ("TX Off", |e| e.set_tx_enabled(false)),
    ];
    for (what, stop) in stops {
        let mut s = Scene::for_a_picture(1042, 0.9);
        s.send_picture();
        let (engine, radio) = (Arc::clone(&s.engine), Arc::clone(&s.radio));
        s.radio().slow = 150;
        let stopper = std::thread::spawn(move || {
            let begun = Instant::now();
            while !radio
                .lock()
                .unwrap()
                .log
                .iter()
                .any(|(l, _)| l.starts_with("L RFPOWER"))
            {
                assert!(begun.elapsed() < Duration::from_secs(20), "no power came");
                std::thread::sleep(Duration::from_millis(1));
            }
            stop(&mut engine.lock().unwrap());
        });
        s.run(50.0);
        stopper.join().unwrap();
        s.radio().slow = 0;
        s.run(5_000.0);
        s.eng().set_tx_enabled(true);
        s.run(5_000.0);
        assert_eq!(s.radio().carriers, Vec::<f32>::new(), "{what}");
    }
}

/// ⛔ A POWER SET BELOW THE LIMIT IS WHAT THE PICTURE GOES OUT ON, also right after voice at 90 %: the last
/// power read is from before it was set, and by that one the limit went out behind it, before the key.
#[test]
fn a_picture_just_after_voice_goes_out_at_the_power_set_for_it() {
    type By = fn(&mut Engine, f32);
    let setters: [(&str, By); 3] = [
        ("SSTV's own power", Engine::set_rf_power_once),
        ("the slider", Engine::set_rf_power),
        ("SSTV's own power, the slider held on 90 %", |e, power| {
            let mut set = e.settings().clone();
            set.keep_set_power = true;
            e.apply_settings(set);
            e.set_rf_power(0.9);
            e.set_rf_power_once(power);
        }),
    ];
    let mut wrong = Vec::new();
    for model in [FT991, 1042, 3073] {
        for (by, set) in setters {
            for (power, then) in [(0.3, 0.3), (0.5, 0.5), (0.9, 0.5)] {
                for wait in [0.0, 100.0, 400.0, 800.0] {
                    let mut s = Scene::for_a_picture(model, 0.9);
                    set(&mut s.eng(), power);
                    s.run(wait);
                    let on = s.picture();
                    if on != then {
                        wrong.push(format!("{model}, {by} on {power}, {wait} ms: {on}"));
                    }
                    s.none_into_a_key();
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}: {wrong:#?}", wrong.len());
}

/// …AND SO DO THIRTY IN A ROW, with voice at 90 % between them, turned up in Nexus or at the knob, with a
/// power limit and with none.
#[test]
fn thirty_pictures_with_voice_between_go_out_at_sstvs_own_power() {
    let radios = [FT991, 1042, 3073];
    for (model, limit) in radios.into_iter().flat_map(|m| [(m, Some(0.5)), (m, None)]) {
        let mut s = Scene::for_a_picture(model, 0.9);
        s.limits(None, limit);
        let mut wrong = Vec::new();
        for i in 0..30u8 {
            match i % 3 {
                0 => {}
                1 => s.eng().set_rf_power(0.9),
                _ => s.radio().power = 0.9,
            }
            s.run(1_000.0 + f64::from(i % 4) * 500.0);
            s.eng().set_ptt(true);
            s.run(500.0);
            s.eng().set_ptt(false);
            s.run(100.0 + f64::from(i * 7 % 30) * 50.0);
            s.eng().set_rf_power_once(0.3);
            s.run(f64::from(i % 8) * 50.0);
            let on = s.picture();
            if on != 0.3 {
                wrong.push((i, on));
            }
        }
        assert!(wrong.is_empty(), "{model}, limit {limit:?}: {wrong:?}");
        s.none_into_a_key();
    }
}

/// SSTV'S OWN POWER SPEAKS FOR THE PICTURE IT WAS SET FOR: not once the slider was moved, and not for a
/// later picture sent without one. A radio turned down to 10 % at its knob since stays there.
#[test]
fn sstvs_own_power_ends_with_its_picture_and_with_the_slider() {
    type Since = fn(&mut Scene);
    let scenes: [(&str, Since); 2] = [
        ("the slider moved", |s| s.eng().set_rf_power(0.9)),
        ("its picture sent, then a lower limit", |s| {
            assert_eq!(s.picture(), 0.5, "premise: on the limit");
            s.limits(None, Some(0.3));
        }),
    ];
    for (what, since) in scenes {
        let mut s = Scene::for_a_picture(1042, 0.9);
        s.eng().set_rf_power_once(0.9);
        since(&mut s);
        s.run(3_000.0);
        s.radio().power = 0.1;
        s.run(3_000.0);
        assert_eq!(s.picture(), 0.1, "{what}: {:?}", s.power_writes());
    }
}

/// …AND ONLY A POWER THAT WAS SET, AND ONLY FOR A PICTURE: a radio turned up to 90 % at its knob comes down
/// to the limit, not to the 10 % it was once read on, nor in FT8 to a slider left on 30 %.
#[test]
fn a_radio_turned_up_comes_down_to_the_limit_and_no_further() {
    let mut s = Scene::for_a_picture(1042, 0.9);
    s.eng().set_rf_power(0.9);
    s.run(3_000.0);
    s.radio().power = 0.1;
    s.run(3_000.0);
    assert_eq!(s.picture(), 0.1, "premise: turned down at its knob");
    s.radio().power = 0.9;
    s.run(3_000.0);
    assert_eq!(s.picture(), 0.5, "a picture: {:?}", s.power_writes());

    let mut s = Scene::for_a_picture(1042, 0.9);
    s.eng().set_rf_power(0.3);
    s.ft8_on_20m();
    s.run(3_000.0);
    s.radio().power = 0.9;
    s.run(3_000.0);
    assert_eq!(s.on_radio().0, 0.5, "FT8: {:?}", s.power_writes());
}

// SSTV'S OWN POWER WITH NO POWER LIMIT SET.

impl Scene {
    /// No limit, and a picture has gone out at SSTV's own 30 %; then the radio's own knob is turned to
    /// `knob` for voice.
    fn knob_after_a_picture(model: u32, knob: f32) -> Self {
        let mut s = Self::for_a_picture(model, 0.9);
        s.limits(None, None);
        assert_eq!(s.picture_at(0.3), 0.3, "premise: the first picture");
        s.radio().power = knob;
        s.run(3_000.0);
        s.radio().log.clear();
        s
    }
    /// Send with an RF power of SSTV's own in Settings, as its screen does it.
    fn picture_at(&mut self, own: f32) -> f32 {
        self.eng().set_rf_power_once(own);
        self.picture()
    }
    /// The same on a radio that may leave the power unanswered. No key goes out until it answers
    /// again: real time, which passes of the loop do not count, so the picture's 5 s run from its key.
    /// ⛔ Only the radio's silence may hold that key: with an answer out, it comes within a second.
    fn picture_once_heard(&mut self, own: f32) -> f32 {
        self.eng().set_rf_power_once(own);
        self.radio().carriers.clear();
        self.send_picture();
        let begun = Instant::now();
        let mut unexplained = 0;
        while self.radio().carriers.is_empty() {
            let quiet = self.radio().quiet;
            if quiet || self.rig.last_unanswered() {
                // At the pace of the real clock: the radio has its time to answer in.
                std::thread::sleep(Duration::from_millis(50));
            }
            unexplained += u32::from(!quiet);
            assert!(unexplained <= 20, "the radio has answered: it is keyed");
            assert!(begun.elapsed() < Duration::from_secs(20), "it is keyed");
            self.run(50.0);
        }
        self.played()
    }
}

/// ⛔ THE KNOB TURNED SINCE THE LAST PICTURE does not carry the next one: it goes out at SSTV's own power,
/// sent once and before the key. Nexus had sent that power for the last picture and took it to stand.
#[test]
fn a_picture_goes_out_at_sstvs_own_power_whatever_the_knob_is_on() {
    for model in [FT991, 1042, 3073] {
        for knob in [0.9, 0.1, 0.3] {
            for wait in [0.0, 50.0, 800.0] {
                let what = format!("{model}, knob on {knob}, {wait} ms");
                let mut s = Scene::knob_after_a_picture(model, knob);
                s.eng().set_rf_power_once(0.3);
                s.run(wait);
                assert_eq!(s.picture(), 0.3, "{what}: {:?}", s.power_writes());
                s.none_above(0.3, &what);
                s.none_into_a_key();
            }
        }
    }
}

/// …AND THE KNOB IS THE OPERATOR'S AGAIN ONCE THE PICTURE IS OVER: nothing is sent in voice, in FT8 or for
/// a picture without a power of SSTV's own.
#[test]
fn sstvs_own_power_is_sent_for_its_own_picture_alone() {
    for model in [1042, 3073] {
        for knob in [0.9, 0.1] {
            let what = format!("{model}, knob on {knob}");
            let mut s = Scene::knob_after_a_picture(model, knob);
            s.eng().set_ptt(true);
            s.run(2_000.0);
            s.eng().set_ptt(false);
            s.run(3_000.0);
            assert_eq!(s.picture(), knob, "{what}: none of SSTV's own");
            s.ft8_on_20m();
            s.run(6_000.0);
            assert_eq!(s.on_radio().0, knob, "{what}");
            assert_eq!(s.power_writes(), Vec::<String>::new(), "{what}");
        }
    }
}

/// A radio that does not take SSTV's own power still sends the picture, after one try for each; and once it
/// takes it again, the next picture is right.
#[test]
fn a_picture_is_not_held_by_a_power_of_sstvs_own_the_radio_does_not_take() {
    // The last says nothing for 2 s: longer than the loop waits for the power and for one poll.
    for (silent, quiet) in [(false, 0), (true, 0), (true, 2_000)] {
        let mut s = Scene::knob_after_a_picture(1042, 0.9);
        s.radio().refuse = !silent;
        s.radio().silent_on_power = silent;
        s.radio().quiet_after = quiet;
        for nth in ["first", "second"] {
            let what = format!("silent {silent}, {quiet} ms, {nth}");
            s.radio().log.clear();
            assert_eq!(s.picture_once_heard(0.3), 0.9, "{what}: as it is");
            assert_eq!(s.power_writes(), ["L RFPOWER 0.300"], "{what}: one try");
        }
        s.radio().refuse = false;
        s.radio().silent_on_power = false;
        let on = s.picture_once_heard(0.3);
        assert_eq!(on, 0.3, "silent {silent}, {quiet} ms: taken again");
    }
}

/// The same on Nexus's own CI-V: the power each of three pictures goes out on, the knob turned to 90 %
/// after the first and to 10 % after the second; and with none of SSTV's own, the knob's.
#[test]
fn a_picture_on_nexus_s_own_civ_goes_out_at_sstvs_own_power() {
    const POWER: u8 = 0x0A;
    for (own, then) in [(Some(0.3_f32), [76, 76, 76]), (None, [230, 230, 26])] {
        let (d, rig, regs) = civ_daemon_rig_at(0x94, crate::civ::commands::IcomModel::Ic7300);
        let engine = engine_on(3073);
        {
            let mut e = engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_operating_mode("phone", false);
            e.set_frequency(14.230, "20m", "USB");
            e.set_tx_enabled(true);
        }
        {
            let mut r = regs.lock().unwrap();
            r.ack_ptt = true;
            r.levels.insert(POWER, 230);
        }
        let went_out = Arc::new(Mutex::new(Vec::new()));
        let (e2, r2, w2) = (
            Arc::clone(&engine),
            Arc::clone(&regs),
            Arc::clone(&went_out),
        );
        let mut tick = 0;
        ticks_20ms(&engine, rig, Some(CatDaemon::Native(d)), 1_000, move |_| {
            let mut r = r2.lock().unwrap();
            let mut w = w2.lock().unwrap();
            while w.len() < r.keyed_hz.len() {
                w.push(r.levels[&POWER]);
            }
            match tick {
                350 => drop(r.levels.insert(POWER, 230)),
                650 => drop(r.levels.insert(POWER, 26)),
                100 | 400 | 700 => {
                    let mut e = e2.lock().unwrap();
                    if let Some(own) = own {
                        e.set_rf_power_once(own);
                    }
                    e.sstv_send(vec![0.1; 12_000], "Robot 36".into()).unwrap();
                }
                _ => {}
            }
            tick += 1;
        });
        assert_eq!(*went_out.lock().unwrap(), then, "own {own:?}");
    }
}
