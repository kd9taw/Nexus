//! THE BAND CHANGED ON A REPEATER, THROUGH THE RADIO LOOP: the radio is told no shift and no tone
//! before the next key, never during one, and a radio that will not take it can still transmit
//! where Nexus shows. Another receiver, or another radio, is keyed on its own dial, and costs the first nothing.

use super::*;

const NEW_DIAL: f64 = 446.000;

fn on_the_repeater((_, model, takes, caps): (&str, u32, Takes, &'static str)) -> Scene {
    let mut s = Scene::new(model, takes, caps);
    s.in_phone();
    s.steps(4);
    assert!(
        (s.radio_transmits_on() - 144.710).abs() < 1e-6,
        "scene: on the machine's input"
    );
    assert_eq!(s.tone(), Some(1035), "scene");
    s
}

impl Scene {
    fn change_to_70cm(&mut self, knob: bool) {
        if knob {
            self.at_the_radio((NEW_DIAL * 1e6) as u64, "FM");
            self.steps(6);
        } else {
            let mut e = self.engine.lock().unwrap();
            e.set_frequency(NEW_DIAL, "70cm", "FM");
        }
    }
    /// The frequency on screen is the radio's own, or a dash where it never said which it is.
    fn shows_where_the_radio_transmits(&self, what: &str) {
        use tempo_app::dto::RepeaterNotTaken::Unknown;
        let radio = self.engine.lock().unwrap().snapshot().radio;
        let unsaid = !self.radio.silent.lock().unwrap().is_empty();
        assert_eq!(radio.repeater_not_taken == Some(Unknown), unsaid, "{what}");
        if unsaid {
            return;
        }
        let (shown, on) = (self.transmits_on().0, self.radio_transmits_on());
        assert!((shown - on).abs() < 1e-6, "{what}: shows {shown}, on {on}");
    }
}

/// The lines that end a repeater, by the way the radio's tone is switched off.
fn no_repeater(takes: Takes) -> Vec<&'static str> {
    let mut lines = vec!["R None", "O 5000000"];
    if takes == Takes::Both {
        lines.push("C 0");
    } else {
        lines.extend(["U TONE 0", "U TSQL 0"]);
    }
    lines
}

/// ⛔ The next key goes out on the dial, with no shift and no tone, however the band was changed.
#[test]
fn the_radio_is_told_no_shift_and_no_tone_before_the_next_key() {
    for at in RADIOS {
        for knob in [false, true] {
            let what = format!("{}, knob {knob}", at.0);
            let mut s = on_the_repeater(at);
            let mark = s.mark();
            s.change_to_70cm(knob);
            s.keys_on_mhz(NEW_DIAL, &what);
            assert_eq!(s.sent(mark), no_repeater(at.2), "{what}");
            assert_eq!(s.tone(), None, "{what}");
            s.shows_where_the_radio_transmits(&what);
        }
    }
}

/// ⛔ …also with the key pressed right behind the band change, before the radio was told anything.
#[test]
fn a_key_right_behind_the_band_change_waits_for_no_shift() {
    for at in RADIOS {
        let mut s = on_the_repeater(at);
        s.change_to_70cm(false);
        s.arm();
        s.engine.lock().unwrap().set_ptt(true);
        s.steps_of(5, 20.0);
        let told = (446_000_000, "None".to_string(), "5000000".to_string(), 0);
        assert_eq!(first_over(&s, 0), Some(told), "{}", at.0);
    }
}

/// Recalled again, the machine has its shift, offset and tone in the radio again before the key.
#[test]
fn the_machine_picked_again_is_keyed_with_its_shift_and_tone() {
    for at in RADIOS {
        let mut s = on_the_repeater(at);
        s.change_to_70cm(false);
        s.steps(4);
        assert_eq!(s.tone(), None, "{}", at.0);
        s.pick(FIRST);
        s.keys_on_mhz(144.710, at.0);
        assert_eq!(s.tone(), Some(1035), "{}", at.0);
    }
}

/// ⛔ Keyed when the band is changed: nothing of it goes out between the key and the unkey.
#[test]
fn nothing_goes_out_into_a_key() {
    for at in RADIOS {
        for tune in [false, true] {
            let what = format!("{}, tune {tune}", at.0);
            let mut s = on_the_repeater(at);
            s.arm();
            let mark = s.mark();
            {
                let mut e = s.engine.lock().unwrap();
                if tune {
                    e.set_tune(true);
                } else {
                    e.set_ptt(true);
                }
            }
            s.steps_of(6, 20.0);
            assert!(s.rig.keyed, "scene: {what}");
            s.change_to_70cm(false);
            s.steps_of(10, 20.0);
            let h = s.radio.heard.lock().unwrap();
            let key = |l: &String| l.starts_with("T ") && l != "T 0";
            let from = mark + h.lines[mark..].iter().position(key).expect("keyed");
            let unkey = h.lines[from..].iter().position(|l| l == "T 0");
            let under = &h.lines[from..from + unkey.expect("the band change unkeys")];
            let set = |l: &&String| {
                ["F ", "M ", "R ", "O ", "C ", "U "]
                    .iter()
                    .any(|p| l.starts_with(p))
            };
            assert_eq!(under.iter().find(set), None, "{what}: {under:?}");
            drop(h);
            s.steps(4);
            assert_eq!(s.sent(mark), no_repeater(at.2), "{what}: and then it does");
        }
    }
}

/// ⛔ A radio that refuses `R`, or never answers it, keeps the old shift: no key until it has been
/// told three times, and then only where the licence allows the frequency it really transmits on,
/// which is the one shown.
#[test]
fn a_radio_that_will_not_drop_the_shift_is_judged_and_shown_where_it_transmits() {
    for at in RADIOS {
        for silent in [false, true] {
            // Refused, the radio still takes 70 cm's offset after it; one line without an answer ends
            // the push.
            let offset = if silent { 0.6 } else { 5.0 };
            for (dial, legal) in [(446.000, true), (420.200, false)] {
                let what = format!("{}, silent {silent}, {dial}", at.0);
                let mut s = on_the_repeater(at);
                if silent {
                    s.silent(&["R "]);
                } else {
                    s.refuse(Some("R "));
                }
                let mark = s.mark();
                s.engine.lock().unwrap().set_frequency(dial, "70cm", "FM");
                if legal {
                    s.keys_on_mhz(dial - offset, &what);
                    let h = s.radio.heard.lock().unwrap();
                    let key = |l: &&String| l.starts_with("T ") && *l != "T 0";
                    let before = h.lines[mark..].iter().take_while(|l| !key(l));
                    let told = before.filter(|l| *l == "R None").count();
                    assert_eq!(told, FM_PUSH_MISS_LIMIT as usize, "{what}: tries");
                    drop(h);
                } else {
                    s.steps(8);
                    s.nothing_keys(&what);
                }
                s.shows_where_the_radio_transmits(&what);
                // The way out: the radio takes it at the next pick.
                s.silent(&[]);
                s.refuse(None);
                s.engine.lock().unwrap().set_frequency(dial, "70cm", "FM");
                s.steps(2);
                s.keys_on_mhz(dial, &format!("{what}, taken"));
                s.shows_where_the_radio_transmits(&what);
            }
        }
    }
}

/// Inside the band the radio is sent the dial and nothing else of the repeater, by knob or by pick.
#[test]
fn inside_the_band_nothing_of_the_repeater_is_sent() {
    for at in RADIOS {
        let mut s = on_the_repeater(at);
        let mark = s.mark();
        s.engine.lock().unwrap().set_frequency(145.330, "2m", "FM");
        s.keys_on_mhz(144.730, at.0);
        let again: &[&str] = if at.3 == IC705 { &["U TONE 1"] } else { &[] };
        assert_eq!(s.sent(mark), again, "{}", at.0);
        assert_eq!(s.tone(), Some(1035), "{}", at.0);
    }
}

/// Radio A and radio B, each a stand-in with a dial, a shift and a tone of its own, the switch and
/// the radio loop between them the real ones. A is on the machine on 2 m, B was left on 446.000.
struct Two {
    a: Radio,
    b: Radio,
    b_id: u32,
    engine: Arc<Mutex<Engine>>,
    pool: MonitorPool,
    rig: Rig,
    state: RadioLoop,
    backend: MockBackend,
    active: u32,
    now: f64,
}

impl Two {
    fn new() -> Self {
        let (a, b) = (radio(Takes::Both, FT991), radio(Takes::Both, FT991));
        let port = |r: &Radio| r.addr.rsplit(':').next().unwrap().parse().unwrap();
        let (engine, pool, rig, mut state, b_id) =
            w0_scene((&a.addr, port(&a)), (&b.addr, port(&b)), false);
        {
            let mut e = engine.lock().unwrap();
            e.set_radio_pegged(true);
            e.set_active_radio(b_id);
            e.set_frequency(NEW_DIAL, "70cm", "FM");
            e.set_active_radio(0);
            e.repeater_tune(145.310, "minus", 600_000, 103.5).unwrap();
        }
        state.rx_ranges_probed = true;
        state.tuner_probed = true;
        let mut s = Two {
            a,
            b,
            b_id,
            engine,
            pool,
            rig,
            state,
            backend: MockBackend::new(),
            active: 0,
            now: 5_000.0,
        };
        s.run(3_000.0);
        s.keys(0, 144.710, Some(1035), "scene: A on the machine");
        s
    }
    fn run(&mut self, ms: f64) {
        for _ in 0..(ms / 20.0) as u32 {
            self.now += 20.0;
            loop_tick(
                &self.engine,
                &self.pool,
                &mut self.rig,
                &mut self.state,
                &mut self.active,
                &mut self.backend,
                self.now,
            );
        }
    }
    fn to(&mut self, id: u32) {
        self.engine.lock().unwrap().set_active_radio(id);
    }
    /// Radio `id` is keyed at once, on this frequency with this tone, which is what is shown.
    fn keys(&mut self, id: u32, mhz: f64, tone: Option<u32>, what: &str) {
        let radio = if id == 0 { &self.a } else { &self.b };
        let heard = Arc::clone(&radio.heard);
        let before = heard.lock().unwrap().overs.len();
        {
            let mut e = self.engine.lock().unwrap();
            if !e.tx_enabled() {
                e.set_tx_enabled(true);
            }
            e.set_ptt(true);
        }
        for _ in 0..100 {
            self.run(20.0);
            if self.rig.keyed {
                break;
            }
        }
        assert_eq!(
            heard.lock().unwrap().overs.len(),
            before + 1,
            "{what}: keyed"
        );
        let radio = if id == 0 { &self.a } else { &self.b };
        let on = radio.transmits_on();
        assert!((on - mhz).abs() < 1e-6, "{what}: on {on}");
        let sent = heard.lock().unwrap().overs[before].3;
        assert_eq!((sent > 0).then_some(sent), tone, "{what}: tone");
        let shown = self.engine.lock().unwrap().snapshot().radio.tx_emission_mhz;
        assert!((shown.unwrap() - mhz).abs() < 1e-6, "{what}: {shown:?}");
        self.engine.lock().unwrap().set_ptt(false);
        self.run(1_000.0);
        assert!(!self.rig.keyed, "{what}: let go");
    }
}

/// ⛔ Two radios: on the second one the first one's shift and tone never go out, neither on the
/// band it is on nor on the next, by hand or by its own knob; the first one still has them.
#[test]
fn the_second_radio_is_never_keyed_on_the_first_ones_shift() {
    for knob in [false, true] {
        let mut s = Two::new();
        let b = s.b_id;
        s.to(b);
        s.keys(b, NEW_DIAL, None, "B on 70 cm");
        s.to(0);
        s.keys(0, 144.710, Some(1035), "A again");
        s.to(b);
        s.run(1_000.0);
        if knob {
            s.b.heard.lock().unwrap().dial = 145_500_000;
            s.run(6_000.0);
        } else {
            let mut e = s.engine.lock().unwrap();
            e.set_frequency(145.500, "2m", "FM");
        }
        s.keys(b, 145.500, None, &format!("B on 2 m, knob {knob}"));
    }
}

/// The way out of a radio that took minus and refuses "no shift": the operator clears the shift at
/// the radio, which Nexus cannot read, and starts Nexus again.
#[test]
fn a_shift_cleared_at_the_radio_is_gone_after_a_restart() {
    let mut s = on_the_repeater(RADIOS[3]);
    s.refuse(Some("R None"));
    s.engine.lock().unwrap().set_frequency(420.2, "70cm", "FM");
    s.steps(8);
    s.nothing_keys("shift still in the radio");
    s.radio.heard.lock().unwrap().shift = "None".into();
    let saved = s.engine.lock().unwrap().settings().clone();
    let mut again = Scene::on(RADIOS[3].1, s.radio);
    {
        let mut engine = Engine::with_settings(saved);
        engine.seed_rig_dial(420_200_000);
        again.engine = Arc::new(Mutex::new(engine));
    }
    again.steps(8);
    again.keys_on_mhz(420.2, "after the restart");
}

/// ⛔ …also when it stands outside the ham bands, on a weather channel: then turned to 2 m it is keyed on
/// its dial, and the first one still has its shift and tone.
#[test]
fn a_second_radio_on_a_weather_channel_is_never_keyed_on_the_first_ones_shift() {
    for knob in [false, true] {
        let mut s = Two::new();
        let b = s.b_id;
        s.to(b);
        s.run(1_000.0);
        s.b.heard.lock().unwrap().dial = 162_550_000;
        s.run(6_000.0);
        s.to(0);
        s.keys(0, 144.710, Some(1035), "A again");
        // As B's monitor reads it.
        s.engine.lock().unwrap().observe_radio_freq(b, 162_550_000);
        s.to(b);
        s.run(1_000.0);
        if knob {
            s.b.heard.lock().unwrap().dial = 146_520_000;
            s.run(6_000.0);
        } else {
            let mut e = s.engine.lock().unwrap();
            e.set_frequency(146.520, "2m", "FM");
        }
        s.keys(b, 146.520, None, &format!("B on 2 m, knob {knob}"));
        s.to(0);
        s.keys(0, 144.710, Some(1035), &format!("A at last, knob {knob}"));
    }
}

const TWO_RECEIVERS: [(&str, u32, Takes, &str); 2] = [
    ("FTX-1, Main and Sub", 1051, Takes::Both, FTX1),
    ("FT-450, VFO A and B", 1027, Takes::Both, FT450),
];

/// On the machine with the first receiver; the second one is left on `other` (MHz), FM.
fn with_two_receivers(at: (&str, u32, Takes, &'static str), other: f64) -> Scene {
    let mut s = on_the_repeater(at);
    s.radio.heard.lock().unwrap().other = OneReceiver {
        dial: (other * 1e6) as u64,
        mode: "FM".into(),
        ..OneReceiver::default()
    };
    s.steps(14);
    s
}

impl Scene {
    /// The other receiver is put in use, in Nexus or at the radio's own panel.
    fn press(&mut self, second: bool, at_the_radio: bool) {
        if at_the_radio {
            self.radio.heard.lock().unwrap().press(second);
        } else {
            self.engine.lock().unwrap().request_vfo(second);
        }
        self.steps(14);
        let on = self.radio.heard.lock().unwrap().second;
        assert_eq!(on, second, "scene: the receiver in use");
    }
    /// A key goes out on this frequency with this tone, and that frequency is the one shown.
    fn keys_as_shown(&mut self, mhz: f64, tone: Option<u32>, what: &str) {
        self.keys_on_mhz(mhz, what);
        assert_eq!(self.tone(), tone, "{what}: tone");
        self.shows_where_the_radio_transmits(what);
    }
}

fn each_two_receivers(mut run: impl FnMut((&'static str, u32, Takes, &'static str), bool, &str)) {
    for at in TWO_RECEIVERS {
        for panel in [false, true] {
            run(at, panel, &format!("{}, at the radio {panel}", at.0));
        }
    }
}

/// ⛔ The second receiver is keyed on its own dial wherever it stands or is turned, and back on the
/// first one the machine is keyed with its shift and tone.
#[test]
fn the_other_receiver_is_keyed_on_its_dial_and_the_first_keeps_its_repeater() {
    each_two_receivers(|at, panel, what| {
        for other in [446.000, 162.550] {
            let mut s = with_two_receivers(at, other);
            s.press(true, panel);
            if other == 446.000 {
                s.keys_as_shown(446.000, None, &format!("{what}: the second"));
            }
            for (to, band) in [(145.500, "2m"), (446.100, "70cm")] {
                s.engine.lock().unwrap().set_frequency(to, band, "FM");
                s.steps(2);
                s.keys_as_shown(to, None, &format!("{what}: the second on {to}"));
            }
            s.press(false, panel);
            s.keys_as_shown(144.710, Some(1035), &format!("{what}: the first"));
        }
    });
}

/// ⛔ The first receiver is turned to 70 cm at the radio while the second is used. The second was told
/// "no shift" and the first was not: it is told so before its next key.
#[test]
fn the_first_receiver_turned_meanwhile_is_told_no_shift() {
    each_two_receivers(|at, panel, what| {
        let mut s = with_two_receivers(at, 446.000);
        s.press(true, panel);
        s.keys_as_shown(446.000, None, what);
        s.radio.heard.lock().unwrap().other.dial = 440_000_000;
        s.press(false, panel);
        s.keys_as_shown(440.000, None, what);
        s.at_the_radio(145_500_000, "FM");
        s.steps(14);
        s.keys_as_shown(145.500, None, what);
    });
}

/// A look at the second receiver at the radio's panel, over before the radio told of it: the dial moved
/// and is back, and the first receiver has its repeater still.
#[test]
fn a_short_look_at_the_other_receiver_costs_the_first_nothing() {
    for at in TWO_RECEIVERS {
        for ms in [200, 400, 800, 1_600] {
            let what = format!("{}, {ms} ms", at.0);
            let mut s = with_two_receivers(at, 446.000);
            s.radio.heard.lock().unwrap().press(true);
            s.steps_of(ms / 20, 20.0);
            let seen = s.engine.lock().unwrap().settings().dial_mhz;
            assert_eq!(seen, 446.0, "scene: {what}");
            s.radio.heard.lock().unwrap().press(false);
            s.steps(14);
            s.keys_as_shown(144.710, Some(1035), &what);
        }
    }
}

/// ⛔ Each receiver is keyed with the repeater recalled on it, and on one band the second is keyed on its
/// own dial. Where the radio may transmit on Main, 5 MHz up from its
/// 2 m dial is outside the band, and 70 cm's machine on Sub is not keyed.
#[test]
fn each_receiver_is_keyed_with_the_repeater_it_shows() {
    each_two_receivers(|at, panel, what| {
        let on_70cm = |s: &mut Scene| {
            if at.3 == FTX1 {
                s.nothing_keys(what);
            } else {
                s.keys_as_shown(448.500, Some(885), what);
            }
        };
        let mut s = with_two_receivers(at, 446.000);
        s.press(true, panel);
        s.engine
            .lock()
            .unwrap()
            .repeater_tune(443.500, "plus", 5_000_000, 88.5)
            .unwrap();
        on_70cm(&mut s);
        s.press(false, panel);
        s.keys_as_shown(144.710, Some(1035), what);
        s.press(true, panel);
        on_70cm(&mut s);

        let mut s = with_two_receivers(at, 145.500);
        s.press(true, panel);
        s.keys_as_shown(145.500, None, &format!("{what}: one band"));
        s.press(false, panel);
        s.keys_as_shown(144.710, Some(1035), &format!("{what}: one band, back"));
    });
}

/// ⛔ B pressed in Nexus during an over: nothing of it reaches the radio before the unkey.
#[test]
fn the_other_receiver_pressed_in_an_over_waits_for_its_end() {
    for at in TWO_RECEIVERS {
        let mut s = with_two_receivers(at, 446.000);
        s.arm();
        let mark = s.mark();
        s.engine.lock().unwrap().set_ptt(true);
        s.steps_of(6, 20.0);
        assert!(s.rig.keyed, "scene: {}", at.0);
        s.engine.lock().unwrap().request_vfo(true);
        s.steps_of(20, 100.0);
        assert!(s.rig.keyed, "scene: {}", at.0);
        s.engine.lock().unwrap().set_ptt(false);
        s.steps(14);
        {
            let h = s.radio.heard.lock().unwrap();
            let lines = &h.lines[mark..];
            let key = lines.iter().position(|l| l == "T 1").expect("keyed");
            let up = key + lines[key..].iter().position(|l| l == "T 0").unwrap();
            let set = |l: &&String| {
                ["F ", "M ", "R ", "O ", "C ", "U ", "V "]
                    .iter()
                    .any(|p| l.starts_with(p))
            };
            assert_eq!(lines[key..up].iter().find(set), None, "{}", at.0);
        }
        s.keys_as_shown(446.000, None, at.0);
    }
}

/// Whoever never used a repeater is sent nothing more for changing receivers.
#[test]
fn a_change_of_receiver_without_a_repeater_sends_nothing_of_one() {
    for at in TWO_RECEIVERS {
        let mut s = with_two_receivers(at, 446.000);
        // As if it had never had one.
        s.engine.lock().unwrap().set_frequency(446.0, "70cm", "FM");
        s.edit(|set| set.rptr_memory_mhz = 0.0);
        s.steps(4);
        let mark = s.mark();
        for second in [true, false] {
            s.press(second, false);
        }
        assert_eq!(s.sent(mark), Vec::<String>::new(), "{}", at.0);
    }
}

const PLUS: Machine = (147.150, "plus", 600_000, 88.5);

/// ⛔ Split pressed on the second receiver, on a radio that Nexus puts on VFO A for it: the dial on
/// screen is written there, and goes out with its own shift and tone, not with those VFO A had.
#[test]
fn a_split_pressed_on_the_second_receiver_keeps_its_repeater() {
    each_two_receivers(|at, panel, what| {
        for own in [true, false] {
            let what = format!("{what}, its own repeater {own}");
            let mut s = with_two_receivers(at, 446.000);
            s.press(true, panel);
            if own {
                s.pick(PLUS);
            } else {
                let mut e = s.engine.lock().unwrap();
                e.set_frequency(146.520, "2m", "FM");
            }
            s.steps(6);
            s.engine.lock().unwrap().request_split(Some(146.560));
            s.steps(6);
            s.arm();
            let from = s.radio.heard.lock().unwrap().overs.len();
            s.engine.lock().unwrap().set_ptt(true);
            s.steps_of(20, 20.0);
            let want = if own {
                (147_150_000, "+".to_string(), "600000".to_string(), 885)
            } else {
                (146_520_000, "None".to_string(), "600000".to_string(), 0)
            };
            assert_eq!(first_over(&s, from), Some(want), "{what}");
            s.engine.lock().unwrap().set_ptt(false);
            s.steps(4);
            if !own {
                continue; // on the band of the first one, and given what it has
            }
            // The split over, each receiver has what its own dial has.
            s.engine.lock().unwrap().request_split(None);
            s.steps(6);
            let on = s.radio.heard.lock().unwrap().second;
            s.press(!on, panel);
            s.press(on, panel);
            let dial = s.radio.heard.lock().unwrap().dial as f64 / 1e6;
            s.keys_as_shown(dial + 0.6, Some(885), &format!("{what}: split off"));
        }
    });
}

/// Nexus closed and started again on the same radio, with the settings it had stored.
fn started_again(mut s: Scene, model: u32) -> Scene {
    let stored = serde_json::to_string(s.engine.lock().unwrap().settings()).unwrap();
    s.engine = Arc::new(Mutex::new(Engine::with_settings(
        serde_json::from_str(&stored).unwrap(),
    )));
    {
        let mut e = s.engine.lock().unwrap();
        e.set_license_class("extra");
        e.set_operating_mode("phone", false);
    }
    s.state = loop_state_for(&s.engine);
    (s.state.rx_ranges_probed, s.state.tuner_probed) = (true, true);
    s.rig = Rig::rigctld(&s.radio.addr);
    let opened = Transport::from_settings(&Settings {
        rig_model: model,
        ..test_settings()
    });
    assert_eq!(probe_cat(&mut s.rig, &opened).ok, Some(true));
    s
}

/// ⛔ Started again on the second receiver, the first one goes out where Nexus shows it: the radio still
/// has the shift that one was told before.
#[test]
fn after_a_restart_on_the_second_receiver_the_first_is_keyed_where_shown() {
    each_two_receivers(|at, panel, what| {
        for meanwhile in ["nothing", "a simplex memory", "another band", "by hand"] {
            for at_once in [false, true] {
                if at_once && panel {
                    continue; // pressed before the radio was asked: no change that Nexus can see
                }
                let what = format!("{what}, {meanwhile}, pressed at once {at_once}");
                let mut s = with_two_receivers(at, 446.000);
                s.press(true, panel);
                match meanwhile {
                    "a simplex memory" => s.pick((146.580, "simplex", 0, 0.0)),
                    "another band" => {
                        let mut e = s.engine.lock().unwrap();
                        e.set_frequency(52.525, "6m", "FM");
                        e.set_frequency(146.520, "2m", "FM");
                    }
                    "by hand" => s.edit(|set| {
                        (set.rptr_shift, set.rptr_memory_mhz) = ("simplex".into(), 0.0);
                        set.ctcss_tone_hz = 0.0;
                    }),
                    _ => {}
                }
                s.steps(8);
                let mut s = started_again(s, at.1);
                s.steps(if at_once { 1 } else { 16 });
                s.press(false, panel);
                s.arm();
                let from = s.radio.heard.lock().unwrap().overs.len();
                s.engine.lock().unwrap().set_ptt(true);
                s.steps_of(20, 20.0);
                assert!(first_over(&s, from).is_some(), "{what}: keyed");
                s.shows_where_the_radio_transmits(&what);
                s.engine.lock().unwrap().set_ptt(false);
                s.steps(2);
            }
        }
    });
}

/// ⛔ …also on a radio that takes an A or B press and never says which one is in use: started again on
/// VFO B, and A pressed in Nexus.
#[test]
fn after_a_restart_a_vfo_the_radio_does_not_name_is_keyed_where_shown() {
    let at = TWO_RECEIVERS[1];
    let mut s = with_two_receivers(at, 446.000);
    s.press(true, false);
    {
        let mut e = s.engine.lock().unwrap();
        e.set_frequency(52.525, "6m", "FM");
        e.set_frequency(146.520, "2m", "FM");
    }
    s.steps(8);
    let mut s = started_again(s, at.1);
    s.refuse(Some("v"));
    s.steps(16);
    s.keys_as_shown(146.520, None, "VFO B");
    s.press(false, false);
    s.keys_as_shown(144.710, Some(1035), "VFO A");
}

/// ⛔ …and with no restart, where B was pressed at the radio, which to Nexus is the knob.
#[test]
fn a_vfo_pressed_in_nexus_after_one_the_radio_did_not_name_is_keyed_where_shown() {
    let mut s = with_two_receivers(TWO_RECEIVERS[1], 446.000);
    s.refuse(Some("v"));
    s.press(false, false);
    s.keys_as_shown(144.710, Some(1035), "scene");
    s.press(true, true);
    s.engine.lock().unwrap().set_frequency(146.520, "2m", "FM");
    s.keys_as_shown(146.520, None, "VFO B");
    s.press(false, false);
    s.keys_as_shown(144.710, Some(1035), "VFO A");
}

/// ⛔ B is pressed in Nexus: the VFO left behind keeps no shift. A radio that never names its VFO would go
/// out with it unseen, where A is pressed at the radio and turned before its dial is read. Read on the
/// repeater's own frequency, A has the repeater again: shift and tone go out before the key.
#[test]
fn the_vfo_left_behind_in_nexus_keeps_no_shift() {
    for at in [
        ("IC-705", 3085, Takes::Icom, IC705),
        ("IC-7100", 3070, Takes::Icom, IC7100),
        ("IC-9700", 3081, Takes::Icom, IC9700),
    ] {
        let what = at.0;
        let mut s = with_two_receivers(at, 146.520);
        let mark = s.mark();
        s.press(true, false);
        {
            let h = s.radio.heard.lock().unwrap();
            assert_eq!(h.other.shift, "None", "{what}");
            let at = |line: &str| h.lines[mark..].iter().position(|l| l == line);
            assert!(at("R None").unwrap() < at("V VFOB").unwrap(), "{what}");
        }
        s.keys_as_shown(146.520, None, &format!("{what}, VFO B"));
        s.press(false, true);
        s.keys_as_shown(144.710, Some(1035), &format!("{what}, A at the radio"));
    }
}
