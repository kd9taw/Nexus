//! THE SELECTED RECEIVER (#698). Hamlib sends a dial or mode that names no VFO to the receiver it
//! last heard is selected, and it hears that only when somebody sends `v`. On a radio that answers
//! "Main" or "Sub", the operator pressing the other receiver at the radio left Nexus, Hamlib and the
//! radio disagreeing about which one a retune was for.
//!
//! The stub below is both halves of that: the radio (a dial and a mode per receiver, and which one
//! is selected) and Hamlib 4.7.1's rule for `f`, `F`, `m` and `M` ("the current VFO", moved only by
//! `v` and `V`), as read on the wire of a real rigctld driving a fake two-receiver radio.

use super::*;
use tempo_app::dualrx::ReceiverId;

#[derive(Clone)]
struct Stub {
    /// What `v` answers for the first and the second dial; `None` = it is never answered.
    names: Option<(&'static str, &'static str)>,
    /// The radio: which receiver is selected, and each one's dial and mode.
    on_sub: bool,
    hz: [u64; 2],
    mode: [String; 2],
    /// Hamlib's current VFO.
    aimed_at_sub: bool,
    /// Dial reads fail while this is set.
    dial_silent: bool,
    /// `S 0` selects the first receiver, as Hamlib's FTDX101 does.
    split_off_selects_main: bool,
    /// Picks 14.260 from Nexus while the next dial read after a `v` is under way.
    pick_during_the_read: Option<Arc<Mutex<Engine>>>,
    /// The radio's own PTT, as `t` reads it.
    keyed: bool,
    log: Vec<String>,
}

impl Stub {
    fn answer(&mut self, line: &str) -> Option<String> {
        if line == "f" && self.log.last().is_some_and(|l| l == "v") {
            if let Some(engine) = self.pick_during_the_read.take() {
                engine.lock().unwrap().set_frequency(14.260, "20m", "USB");
            }
        }
        self.log.push(line.to_string());
        let words: Vec<&str> = line.split_whitespace().collect();
        let i = usize::from(self.aimed_at_sub);
        Some(match words.as_slice() {
            ["\\dump_caps"] => "Caps dump for model: 1\nCan set VFO:\tY\nCan get VFO:\tY\n\
                 Targetable features: FREQ MODE\nCan get Split VFO:\tY\nCan get Split Freq:\tY\n"
                .to_string(),
            ["v"] => {
                let (a, b) = self.names?;
                self.aimed_at_sub = self.on_sub;
                format!("{}\n", if self.on_sub { b } else { a })
            }
            ["V", vfo] => {
                self.on_sub = *vfo == "VFOB";
                self.aimed_at_sub = self.on_sub;
                "RPRT 0\n".into()
            }
            ["f"] if self.dial_silent => "RPRT -5\n".into(),
            ["f"] => format!("{}\n", self.hz[i]),
            ["F", hz] => {
                self.hz[i] = hz.parse().unwrap();
                "RPRT 0\n".into()
            }
            ["m"] => format!("{}\n2400\n", self.mode[i]),
            ["M", mode, _] => {
                self.mode[i] = mode.to_string();
                "RPRT 0\n".into()
            }
            ["S", "0", _] if self.split_off_selects_main => {
                self.on_sub = false;
                self.aimed_at_sub = false;
                "RPRT 0\n".into()
            }
            ["t"] => format!("{}\n", u8::from(self.keyed)),
            ["s"] => "0\nVFOA\n".into(),
            _ => "RPRT 0\n".into(),
        })
    }
}

struct Scene {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    stub: Arc<Mutex<Stub>>,
    now: f64,
}

const MAIN_HZ: u64 = 14_250_000;
const SUB_HZ: u64 = 438_500_000;

impl Scene {
    /// Phone on 20 m on the first dial; the second on 70 cm FM. Ten seconds have passed.
    fn new(names: Option<(&'static str, &'static str)>) -> Self {
        use std::io::{BufRead, BufReader, Write};
        let stub = Arc::new(Mutex::new(Stub {
            names,
            on_sub: false,
            hz: [MAIN_HZ, SUB_HZ],
            mode: ["USB".into(), "FM".into()],
            aimed_at_sub: false,
            dial_silent: false,
            split_off_selects_main: false,
            pick_during_the_read: None,
            keyed: false,
            log: Vec::new(),
        }));
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        let served = Arc::clone(&stub);
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { return };
                let served = Arc::clone(&served);
                std::thread::spawn(move || {
                    for line in BufReader::new(stream.try_clone().unwrap()).lines() {
                        let Ok(line) = line else { return };
                        let reply = served.lock().unwrap().answer(line.trim());
                        if let Some(reply) = reply {
                            if stream.write_all(reply.as_bytes()).is_err() {
                                return;
                            }
                        }
                    }
                });
            }
        });
        let engine = engine_on(0);
        {
            let mut e = engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_operating_mode("phone", false);
            e.set_frequency(14.250, "20m", "USB");
            let _ = e.take_immediate_retune();
            let _ = e.take_split_request();
        }
        let mut state = loop_state();
        state.last_mode = engine.lock().unwrap().rig_mode_effective();
        state.last_dial = MAIN_HZ;
        state.rig_asserted = true;
        state.cat_ok = Some(true);
        state.rx_ranges_probed = true;
        state.tuner_probed = true;
        state.last_rig_poll = 0.0;
        let mut s = Self {
            engine,
            state,
            backend: MockBackend::new(),
            rig: Rig::rigctld(&addr),
            stub,
            now: 1_000_000.0,
        };
        s.run_ms(10_000);
        assert_eq!(s.dial(), MAIN_HZ, "scene: on the first dial");
        assert!(
            s.lines().iter().any(|l| l == "v"),
            "scene: the radio has been asked which VFO it is on"
        );
        s.clear();
        s
    }

    fn two_receivers() -> Self {
        Self::new(Some(("Main", "Sub")))
    }

    fn run_ms(&mut self, ms: u64) {
        let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
        let mut station = StationSinks::new();
        for _ in 0..ms / 20 {
            self.now += 20.0;
            self.state
                .step(
                    &self.engine,
                    &mut self.backend,
                    &mut self.rig,
                    &sinks,
                    self.now,
                    &mut ra,
                    &mut rr,
                    &mut station,
                )
                .unwrap();
        }
    }

    /// Run to the tick after a `v`, so the next one is about three seconds away.
    fn run_past_a_read_of_the_vfo(&mut self) {
        self.clear();
        for _ in 0..400 {
            self.run_ms(20);
            if self.lines().iter().any(|l| l == "v") {
                self.clear();
                return;
            }
        }
        panic!("scene: no `v` in eight seconds");
    }

    /// The operator presses the other receiver at the radio.
    fn press_at_the_radio(&self, sub: bool) {
        self.stub.lock().unwrap().on_sub = sub;
    }
    fn lines(&self) -> Vec<String> {
        self.stub.lock().unwrap().log.clone()
    }
    fn clear(&self) {
        self.stub.lock().unwrap().log.clear();
    }
    fn radio(&self) -> ([u64; 2], [String; 2]) {
        let s = self.stub.lock().unwrap();
        (s.hz, s.mode.clone())
    }
    fn dial(&self) -> u64 {
        self.engine.lock().unwrap().settings().dial_hz()
    }
    fn pick(&self, mhz: f64, band: &str, mode: &str) {
        self.engine.lock().unwrap().set_frequency(mhz, band, mode);
    }
    /// What the screen says: the receiver, and how many retunes were dropped.
    fn shown(&self) -> (Option<String>, u32) {
        let r = self.engine.lock().unwrap().snapshot().radio;
        (r.receiver, r.receiver_moved_tick)
    }
    /// The commands that move something on the radio.
    fn writes(&self) -> Vec<String> {
        self.lines()
            .into_iter()
            .filter(|l| {
                ["F ", "M ", "S ", "I ", "X ", "V "]
                    .iter()
                    .any(|w| l.starts_with(w))
            })
            .collect()
    }
}

// ---- 1. A change of receiver is a VFO select ------------------------------------------------

#[test]
fn a_receiver_picked_at_the_radio_brings_its_dial_in_the_same_step_and_is_sent_nothing() {
    let mut s = Scene::two_receivers();
    s.press_at_the_radio(true);
    s.clear();
    // Up to and including the step that asks.
    for _ in 0..400 {
        s.run_ms(20);
        if s.lines().iter().any(|l| l == "v") {
            break;
        }
    }
    let lines = s.lines();
    let v = lines.iter().position(|l| l == "v").expect("asked");
    assert_eq!(
        lines.get(v + 1).map(String::as_str),
        Some("f"),
        "the dial is read right behind the answer: {lines:?}"
    );
    assert_eq!(s.dial(), SUB_HZ, "and is the dial, in that step");
    assert_eq!(
        s.shown(),
        (Some("sub".into()), 0),
        "a press at the radio drops nothing"
    );
    s.run_ms(6_000);
    assert!(
        s.writes().is_empty(),
        "nothing is written to it: {:?}",
        s.writes()
    );
    assert_eq!(s.radio(), ([MAIN_HZ, SUB_HZ], ["USB".into(), "FM".into()]));
    // …and back.
    s.press_at_the_radio(false);
    s.run_ms(4_000);
    assert_eq!(s.dial(), MAIN_HZ);
    assert_eq!(s.shown().0.as_deref(), Some("main"));
    assert!(s.writes().is_empty(), "{:?}", s.writes());
}

/// The band the new receiver is on has a mode Nexus would set (LSB on 40 m); the receiver is in one
/// of its own, and keeps it, whether the press was found by the read or ahead of a retune.
#[test]
fn a_receiver_picked_at_the_radio_keeps_its_own_mode() {
    for retune in [false, true] {
        let mut s = Scene::two_receivers();
        {
            let mut stub = s.stub.lock().unwrap();
            stub.hz[1] = 7_200_000;
            stub.mode[1] = "AM".into();
        }
        s.run_past_a_read_of_the_vfo();
        s.press_at_the_radio(true);
        if retune {
            s.pick(14.260, "20m", "USB");
        }
        s.run_ms(6_000);
        assert_eq!(s.dial(), 7_200_000);
        assert_eq!(s.shown(), (Some("sub".into()), u32::from(retune)));
        assert!(s.writes().is_empty(), "retune {retune}: {:?}", s.writes());
        assert_eq!(s.radio().1, ["USB", "AM"]);
    }
}

#[test]
fn a_receiver_picked_at_the_radio_leaves_the_split_standing() {
    let mut s = Scene::two_receivers();
    s.engine.lock().unwrap().request_split(Some(14.260));
    s.run_ms(1_000);
    assert_eq!(
        s.engine.lock().unwrap().split_tx_mhz(),
        Some(14.260),
        "scene"
    );
    s.press_at_the_radio(true);
    s.run_past_a_read_of_the_vfo();
    s.run_ms(2_000);
    assert_eq!(s.dial(), SUB_HZ);
    assert_eq!(
        s.engine.lock().unwrap().split_tx_mhz(),
        Some(14.260),
        "a VFO select is no knob QSY"
    );
    assert!(s.writes().is_empty(), "{:?}", s.writes());
}

#[test]
fn nexuss_own_b_button_on_such_a_radio_shows_sub_and_never_costs_the_next_retune() {
    let mut s = Scene::two_receivers();
    s.engine.lock().unwrap().request_vfo(true);
    s.run_ms(1_000);
    assert_eq!(s.dial(), SUB_HZ, "the dial follows the button");
    let (_, modes) = s.radio();
    assert_eq!(modes[1], "FM", "and the Sub keeps its mode");
    s.pick(438.600, "70cm", "USB");
    s.run_ms(40);
    assert_eq!(s.shown().1, 0, "Nexus's own select is no surprise");
    assert_eq!(s.radio().0, [MAIN_HZ, 438_600_000]);
}

// ---- 2. The check ahead of a retune ---------------------------------------------------------

#[test]
fn a_retune_after_the_receiver_changed_at_the_radio_is_dropped_and_said() {
    for to_sub in [true, false] {
        let mut s = Scene::two_receivers();
        if !to_sub {
            s.press_at_the_radio(true);
            s.run_ms(5_000);
            assert_eq!(s.dial(), SUB_HZ, "scene: on Sub");
        }
        s.run_past_a_read_of_the_vfo();
        s.press_at_the_radio(to_sub);
        let before = s.radio();
        s.pick(7.200, "40m", "LSB");
        s.run_ms(20);
        let on = if to_sub { SUB_HZ } else { MAIN_HZ };
        assert_eq!(
            s.radio(),
            before,
            "to_sub {to_sub}: neither receiver moved: {:?}",
            s.lines()
        );
        assert_eq!(
            s.dial(),
            on,
            "to_sub {to_sub}: the new dial is shown at once"
        );
        assert_eq!(s.shown().1, 1, "to_sub {to_sub}: and the operator is told");
        s.run_ms(6_000);
        assert_eq!(
            s.radio(),
            before,
            "to_sub {to_sub}: nor later: {:?}",
            s.writes()
        );
        assert_eq!(s.shown().1, 1, "once");
        // Picked again, it goes, to the receiver on screen.
        s.pick(7.200, "40m", "LSB");
        s.run_ms(40);
        let mut hz = before.0;
        hz[usize::from(to_sub)] = 7_200_000;
        assert_eq!(s.radio().0, hz);
        assert_eq!(s.shown().1, 1, "nothing more is dropped");
    }
}

#[test]
fn a_mode_pick_after_the_receiver_changed_is_dropped_too() {
    let mut s = Scene::two_receivers();
    s.run_past_a_read_of_the_vfo();
    s.press_at_the_radio(true);
    s.engine
        .lock()
        .unwrap()
        .request_sideband_override(Some("AM"));
    s.run_ms(20);
    assert_eq!(
        s.radio().1,
        ["USB".to_string(), "FM".into()],
        "{:?}",
        s.lines()
    );
    assert_eq!((s.dial(), s.shown().1), (SUB_HZ, 1));
    s.run_ms(6_000);
    assert_eq!(
        s.radio().1,
        ["USB".to_string(), "FM".into()],
        "{:?}",
        s.writes()
    );
}

#[test]
fn a_split_asked_for_with_a_dropped_retune_is_dropped_with_it() {
    let mut s = Scene::two_receivers();
    s.run_past_a_read_of_the_vfo();
    s.press_at_the_radio(true);
    s.pick(14.195, "20m", "USB");
    s.engine.lock().unwrap().request_split(Some(14.200));
    s.run_ms(1_000);
    assert_eq!(s.shown().1, 1);
    assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), None);
    assert!(s.writes().is_empty(), "{:?}", s.writes());
}

#[test]
fn a_split_the_radio_is_in_still_goes_off_with_a_dropped_retune() {
    let mut s = Scene::two_receivers();
    s.engine.lock().unwrap().request_split(Some(14.260));
    s.run_ms(1_000);
    s.run_past_a_read_of_the_vfo();
    s.press_at_the_radio(true);
    s.pick(14.195, "20m", "USB");
    s.engine.lock().unwrap().request_split(Some(14.200));
    s.run_ms(1_000);
    assert_eq!(s.shown().1, 1);
    assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), None);
    assert_eq!(
        s.writes(),
        ["S 0 VFOA"],
        "the radio and Nexus both end simplex"
    );
}

#[test]
fn a_retune_with_no_change_of_receiver_always_goes() {
    let mut s = Scene::two_receivers();
    for (i, khz) in [7_150u64, 7_200, 14_100, 14_230, 21_300, 28_400]
        .iter()
        .enumerate()
    {
        let mhz = *khz as f64 / 1000.0;
        let band = tempo_app::bandplan::band_for_dial(mhz).unwrap();
        s.pick(mhz, band, if mhz < 10.0 { "LSB" } else { "USB" });
        s.run_ms(20 + 137 * i as u64);
        assert_eq!(s.radio().0, [khz * 1000, SUB_HZ], "pick {i}");
    }
    assert_eq!(s.shown(), (Some("main".into()), 0));
}

#[test]
fn a_check_the_radio_does_not_answer_lets_the_retune_go_and_is_not_repeated() {
    let mut s = Scene::two_receivers();
    s.run_past_a_read_of_the_vfo();
    s.stub.lock().unwrap().names = None;
    s.pick(7.200, "40m", "LSB");
    let asked = std::time::Instant::now();
    s.run_ms(20);
    assert!(asked.elapsed().as_millis() < 1_500, "{:?}", asked.elapsed());
    assert_eq!(s.radio().0, [7_200_000, SUB_HZ], "{:?}", s.lines());
    assert_eq!(s.lines().iter().filter(|l| *l == "v").count(), 1);
    s.clear();
    s.run_ms(600);
    s.pick(7.210, "40m", "LSB");
    s.run_ms(20);
    assert_eq!(s.radio().0[0], 7_210_000);
    assert!(
        !s.lines().iter().any(|l| l == "v"),
        "not asked again: {:?}",
        s.lines()
    );
    assert_eq!(s.shown().1, 0);
}

#[test]
fn a_new_receiver_whose_dial_cannot_be_read_still_stops_the_retune() {
    let mut s = Scene::two_receivers();
    s.run_past_a_read_of_the_vfo();
    s.press_at_the_radio(true);
    s.stub.lock().unwrap().dial_silent = true;
    let before = s.radio();
    s.pick(7.200, "40m", "LSB");
    s.run_ms(20);
    assert_eq!(s.radio(), before, "{:?}", s.lines());
    assert_eq!(
        (s.dial(), s.shown().1),
        (MAIN_HZ, 1),
        "the last dial read stands"
    );
    s.stub.lock().unwrap().dial_silent = false;
    s.run_ms(3_000);
    assert_eq!(s.dial(), SUB_HZ, "until the radio says the new one");
    assert_eq!(s.radio(), before, "{:?}", s.writes());
}

/// A pick made while the new receiver's dial is being read was for the old one too.
#[test]
fn a_pick_made_while_the_new_dial_is_read_is_dropped_and_said() {
    let mut s = Scene::two_receivers();
    s.run_past_a_read_of_the_vfo();
    s.press_at_the_radio(true);
    s.stub.lock().unwrap().pick_during_the_read = Some(Arc::clone(&s.engine));
    let before = s.radio();
    s.run_ms(6_000);
    assert!(
        s.stub.lock().unwrap().pick_during_the_read.is_none(),
        "scene"
    );
    assert_eq!(s.radio(), before, "{:?}", s.writes());
    assert_eq!(s.dial(), SUB_HZ);
    assert_eq!(
        s.shown(),
        (Some("sub".into()), 1),
        "and the operator is told"
    );
}

/// A receiver Nexus's own split command selected is not the operator's press: nothing is dropped,
/// nothing is said, and the dial on screen is that receiver's.
#[test]
fn a_receiver_selected_by_a_split_command_of_nexus_drops_no_retune() {
    let mut s = Scene::two_receivers();
    s.stub.lock().unwrap().split_off_selects_main = true;
    s.press_at_the_radio(true);
    s.run_past_a_read_of_the_vfo();
    assert_eq!(s.shown().0.as_deref(), Some("sub"));
    s.rig.set_split(false, "VFOA").unwrap();
    s.clear();
    s.pick(14.260, "20m", "USB");
    s.run_ms(20);
    assert!(
        s.writes().iter().any(|l| l == "F 14260000"),
        "{:?}",
        s.writes()
    );
    s.run_past_a_read_of_the_vfo();
    assert_eq!(s.shown(), (Some("main".into()), 0));
    assert_eq!(s.dial(), 14_260_000);
}

// ---- 3. Never where something keys, or on a satellite pass ------------------------------------

/// Each scene has a retune waiting and a receiver changed at the radio, so a check that went out
/// would both show on the wire and drop the retune.
#[test]
fn the_check_is_never_made_with_a_key_down_or_due() {
    type Arm = fn(&mut Scene);
    let arms: [(&str, Arm); 10] = [
        ("an over", |s| s.state.tx_until_ms = Some(s.now + 60_000.0)),
        ("a tune", |s| s.state.tuning_keyed = true),
        ("a held PTT", |s| s.state.manual_ptt_applied = true),
        ("a PTT press", |s| s.engine.lock().unwrap().set_ptt(true)),
        ("a key at the radio", |s| s.state.rig_keyed = true),
        ("a CW word", |s| s.state.cw_keying_until = s.now + 60_000.0),
        ("Stop TX", |s| s.engine.lock().unwrap().halt_tx()),
        ("an armed FT over", |s| {
            let mut e = s.engine.lock().unwrap();
            e.set_operating_mode("digital", false);
            e.set_tx_enabled(true);
        }),
        ("a tuner press", |s| {
            let mut e = s.engine.lock().unwrap();
            e.observe_rig_tuner(Some(true), true);
            e.atu_tune().unwrap();
        }),
        ("a satellite pass", |s| {
            s.engine.lock().unwrap().set_sat_pass_engaged(true)
        }),
    ];
    for (what, arm) in arms {
        let mut s = Scene::two_receivers();
        s.run_past_a_read_of_the_vfo();
        s.press_at_the_radio(true);
        arm(&mut s);
        s.pick(14.260, "20m", "USB");
        s.engine
            .lock()
            .unwrap()
            .request_sideband_override(Some("AM"));
        s.run_ms(20);
        assert!(
            !s.lines().iter().any(|l| l == "v"),
            "{what}: {:?}",
            s.lines()
        );
        assert_eq!(s.shown().1, 0, "{what}: nothing was dropped");
    }
    // CONTROL: the same scene with none of them asks.
    let mut s = Scene::two_receivers();
    s.run_past_a_read_of_the_vfo();
    s.press_at_the_radio(true);
    s.pick(14.260, "20m", "USB");
    s.run_ms(20);
    assert_eq!(
        s.lines().iter().filter(|l| *l == "v").count(),
        1,
        "{:?}",
        s.lines()
    );
    assert_eq!(s.shown().1, 1);
}

#[test]
fn a_satellite_pass_keeps_its_dial_whatever_the_receiver_answer() {
    let mut s = Scene::two_receivers();
    s.engine.lock().unwrap().set_sat_pass_engaged(true);
    s.press_at_the_radio(true);
    s.clear();
    for _ in 0..400 {
        s.run_ms(20);
        if s.lines().iter().any(|l| l == "v") {
            break;
        }
    }
    let lines = s.lines();
    let v = lines.iter().position(|l| l == "v").unwrap();
    assert_ne!(lines.get(v + 1).map(String::as_str), Some("f"), "{lines:?}");
    assert_eq!(s.shown().0, None, "and no receiver is claimed");
}

// ---- 4. The screen ----------------------------------------------------------------------------

#[test]
fn the_receiver_is_shown_only_where_the_radio_names_one_and_goes_with_the_radio() {
    let mut s = Scene::two_receivers();
    assert_eq!(s.shown().0.as_deref(), Some("main"));
    s.state.reset_for_handoff();
    s.run_ms(20);
    assert_eq!(s.shown().0, None, "another radio has not said");
    let s = Scene::new(Some(("VFOA", "VFOB")));
    assert_eq!(s.shown().0, None);
}

// ---- 5. The wheel -----------------------------------------------------------------------------

#[test]
fn a_spin_of_the_wheel_asks_once_at_its_start_and_then_once_a_second() {
    let mut s = Scene::two_receivers();
    s.run_past_a_read_of_the_vfo();
    for i in 1..=25u64 {
        s.pick(14.250 + i as f64 * 0.0001, "20m", "USB");
        s.run_ms(120);
    }
    let lines = s.lines();
    assert_eq!(
        lines.iter().filter(|l| l.starts_with("F ")).count(),
        25,
        "{lines:?}"
    );
    let asked = lines.iter().filter(|l| *l == "v").count();
    assert!((3..=4).contains(&asked), "{asked} in 3 s: {lines:?}");
    assert_eq!(lines[0], "v", "first of all: {lines:?}");
    assert_eq!(s.radio().0[0], 14_252_500);
}

// ---- 6. Every other radio ---------------------------------------------------------------------

#[test]
fn a_radio_that_names_vfo_a_or_b_is_asked_nothing_before_a_retune_and_its_retunes_go() {
    let mut s = Scene::new(Some(("VFOA", "VFOB")));
    s.run_past_a_read_of_the_vfo();
    s.press_at_the_radio(true);
    s.pick(14.260, "20m", "USB");
    s.run_ms(20);
    assert_eq!(s.lines(), ["M USB -1", "F 14260000"], "as ever");
    assert_eq!(s.shown(), (None, 0));
    s.press_at_the_radio(true);
    s.run_past_a_read_of_the_vfo();
    assert_eq!(s.engine.lock().unwrap().snapshot().radio.active_vfo, "B");
}

/// The names Hamlib uses are read as what they are: a receiver is not VFO A or B.
#[test]
fn main_and_sub_are_receivers_and_never_vfo_a_or_b() {
    let s = Scene::two_receivers();
    s.press_at_the_radio(true);
    let mut s = s;
    s.run_past_a_read_of_the_vfo();
    let e = s.engine.lock().unwrap();
    assert_eq!(e.rig_receiver(), Some(ReceiverId::Sub));
    assert_eq!(
        e.snapshot().radio.active_vfo,
        "A",
        "the A/B button is the last one pressed"
    );
}
