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

/// An IC-7600's answer to `25 00` sent raw through rigctld 4.7.1, where it has the command and
/// where it has not (the refusal, `FA`), as read from a real rigctld on a stand-in radio.
const HAS_25: &str = "0xfe 0xfe 0xe0 0x7a 0x25 0x00 0x00 0x00 0x25 0x14 0x00 0xfd";
const REFUSES_25: &str = "0xfe 0xfe 0xe0 0x7a 0xfa 0xfd";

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
    /// It has no answer to "keyed?".
    ptt_unread: bool,
    /// `S 0` selects the first receiver, as Hamlib's FTDX101 does.
    split_off_selects_main: bool,
    /// The radio's split, as `S` sets it and `s` reads it. (Hamlib's FTX-1 reads only the split it
    /// was sent itself: a split set at the radio is modelled by `split_off_reply`.)
    split_on: bool,
    /// The split cannot be read: the capabilities name no split read, and `s` is refused.
    split_unreadable: bool,
    /// A capabilities dump answered instead of the default one. The default reads the split and
    /// the VFO natively (`Can get Split VFO`, `Can get Split Freq` and `Can get VFO` all Y), as
    /// Hamlib 4.7.1 declares for the FTX-1 and IC-7610 (and the FT-991, `FT991_CAPS`), but NOT for
    /// the FTDX101 (`FTDX101_CAPS`) or the IC-9700 (`IC9700_CAPS`). Declared or not, a `v` that
    /// names VFO A or B is not trusted to say where the radio listens: only Main or Sub is.
    caps: Option<&'static str>,
    /// What `s` answers while the split is off, instead of "0" and the receiver selected, which
    /// is what Hamlib 4.7.1 gives for the FTX-1 (the second line read from the radio by `FT;`,
    /// whose transmitter is on the receiver selected) and for an Icom (its current VFO).
    split_off_reply: Option<&'static str>,
    /// Picks 14.260 from Nexus while the next dial read after a `v` is under way.
    pick_during_the_read: Option<Arc<Mutex<Engine>>>,
    /// The radio's own PTT, as `t` reads it.
    keyed: bool,
    /// How long `v` takes to answer. Nothing else is served meanwhile, as in rigctld.
    v_takes_ms: u64,
    /// What `v` answers instead of the side selected (a refusal, an empty line).
    v_reply: Option<&'static str>,
    /// The receiver not selected cannot be read (`\\get_vfo_info`).
    other_unreadable: bool,
    /// What the radio answers to CI-V command 25, sent raw (`\\send_raw`); `None` = no answer.
    command_25: Option<&'static str>,
    /// The cable gives every CI-V command back ahead of the answer.
    echoes: bool,
    /// How often reading the receiver not selected moved the radio: with no command 25, Hamlib
    /// selects it, reads, and goes back.
    moved: u32,
    /// What Main reads as while Hamlib has a stale dial under its name.
    stale_main: Option<u64>,
    /// The FM repeater shift the radio holds, as `R` last set it, and whether it refuses another.
    shift: String,
    refuses_shift: bool,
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
        if line.starts_with("+\\get_vfo_info") && self.command_25 != Some(HAS_25) {
            self.moved += 1;
        }
        let words: Vec<&str> = line.split_whitespace().collect();
        let i = usize::from(self.aimed_at_sub);
        Some(match words.as_slice() {
            ["\\dump_caps"] if self.caps.is_some() => self.caps.unwrap().to_string(),
            ["\\dump_caps"] if self.split_unreadable => "Caps dump for model: 1\n\
                 Can set VFO:\tY\nCan get VFO:\tY\nTargetable features: FREQ MODE\n"
                .to_string(),
            ["\\dump_caps"] => "Caps dump for model: 1\nCan set VFO:\tY\nCan get VFO:\tY\n\
                 Targetable features: FREQ MODE\nCan get Split VFO:\tY\nCan get Split Freq:\tY\n"
                .to_string(),
            ["v"] => {
                std::thread::sleep(std::time::Duration::from_millis(self.v_takes_ms));
                if let Some(reply) = self.v_reply {
                    return Some(reply.into());
                }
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
            ["S", on, _] => {
                self.split_on = *on == "1";
                if !self.split_on && self.split_off_selects_main {
                    self.on_sub = false;
                    self.aimed_at_sub = false;
                }
                "RPRT 0\n".into()
            }
            ["R", _] if self.refuses_shift => "RPRT -1\n".into(),
            ["R", shift] => {
                self.shift = shift.to_string();
                "RPRT 0\n".into()
            }
            ["t"] if self.ptt_unread => "RPRT -11\n".into(),
            ["t"] => format!("{}\n", u8::from(self.keyed)),
            ["s"] if self.split_unreadable => "RPRT -11\n".into(),
            ["s"] if self.split_on => "1\nVFOB\n".into(),
            ["s"] if self.split_off_reply.is_some() => self.split_off_reply.unwrap().into(),
            ["s"] => {
                let (a, b) = self.names.unwrap_or(("VFOA", "VFOB"));
                format!("0\n{}\n", if self.on_sub { b } else { a })
            }
            ["+\\get_vfo_info", _] if self.other_unreadable => {
                // Hamlib prints the values it does not have, and the code behind them.
                "get_vfo_info: x\nFreq: 0\nMode: None\nWidth: 0\nSplit: 0\nSatMode: 0\nRPRT -9\n".to_string()
            }
            ["+\\send_raw", until, _] => {
                // One frame ("icom"), or as many bytes as asked for; too few is a timeout.
                let echo = "0xfe 0xfe 0x7a 0xe0 0x25 0x00 0xfd";
                let answer = self.command_25.unwrap_or_default();
                let sent = if self.echoes { format!("{echo} {answer}") } else { answer.into() };
                let bytes: Vec<&str> = sent.split_whitespace().collect();
                let end = match until.parse::<usize>() {
                    Ok(n) => (bytes.len() >= n).then_some(n),
                    Err(_) => bytes.iter().position(|b| *b == "0xfd").map(|at| at + 1),
                };
                match end {
                    Some(end) => format!(
                        "send_raw: x\nSend raw answer: {} \nRPRT 0\n",
                        bytes[..end].join(" ")
                    ),
                    None => "send_raw: x\nRPRT -5\n".into(),
                }
            }
            ["+\\get_vfo_info", who] => format!(
                "get_vfo_info: {who}\nFreq: {}\nMode: None\nWidth: 0\nSplit: {}\nSatMode: 0\nRPRT 0\n",
                self.stale_main
                    .filter(|_| *who == "Main")
                    .unwrap_or(self.hz[usize::from(*who == "Sub")]),
                u8::from(self.split_on)
            ),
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
            ptt_unread: false,
            split_off_selects_main: false,
            split_on: false,
            split_unreadable: false,
            caps: None,
            split_off_reply: None,
            pick_during_the_read: None,
            keyed: false,
            v_takes_ms: 0,
            v_reply: None,
            other_unreadable: false,
            command_25: Some(HAS_25),
            echoes: false,
            moved: 0,
            stale_main: None,
            shift: "None".into(),
            refuses_shift: false,
            log: Vec::new(),
        }));
        let listener = crate::stand_in::listen();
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
    /// How many times the screen was told that the radio did not say which receiver it is on.
    fn unsaid(&self) -> u32 {
        let e = self.engine.lock().unwrap();
        e.snapshot().radio.receiver_unsaid_tick
    }
    /// The scene with the radio on the receiver the operator is about to leave.
    fn before_the_press(to_sub: bool) -> Self {
        let mut s = Self::two_receivers();
        if !to_sub {
            s.press_at_the_radio(true);
            s.run_ms(5_000);
            assert_eq!(s.dial(), SUB_HZ, "scene: on Sub");
        }
        s.run_past_a_read_of_the_vfo();
        s
    }
    /// What the screens' wheel, a digit key and a program sharing the radio send: a dial.
    fn tune_to(&self, hz: u64) {
        let mhz = hz as f64 / 1e6;
        let band = tempo_app::bandplan::band_for_dial(mhz).unwrap();
        self.pick(mhz, band, "USB");
    }
    /// A screen's retune: it names the receiver that screen showed (`seen`), as every Tauri
    /// command that tunes does, around the retune and under the same lock.
    fn pick_seen(&self, seen: &str, mhz: f64, band: &str, mode: &str) {
        let mut e = self.engine.lock().unwrap();
        let from = e.retune_from_a_screen(Some(seen));
        e.set_frequency(mhz, band, mode);
        e.retune_seen_on(from);
    }
    /// The split the screen's SPLIT button presses, as `set_split` makes it.
    fn split_seen(&self, seen: &str, tx_mhz: Option<f64>) {
        let mut e = self.engine.lock().unwrap();
        e.request_operator_split(tx_mhz).unwrap();
        e.split_seen_on(Some(seen));
    }
    /// How many times the screen was told that a split pressed on was not sent.
    fn split_dropped(&self) -> u32 {
        self.engine
            .lock()
            .unwrap()
            .snapshot()
            .radio
            .split_dropped_tick
    }
    fn tune_seen(&self, seen: &str, hz: u64) {
        let mhz = hz as f64 / 1e6;
        let band = tempo_app::bandplan::band_for_dial(mhz).unwrap();
        self.pick_seen(seen, mhz, band, "USB");
    }
    /// The commands that move something on the radio.
    fn writes(&self) -> Vec<String> {
        self.lines()
            .into_iter()
            .filter(|l| {
                ["F ", "M ", "S ", "I ", "X ", "V ", "R ", "O ", "C "]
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

/// The split the radio is in is the radio's, and the dropped retune's return to simplex is part of
/// the retune: it is dropped with it, and Nexus goes on showing the split.
#[test]
fn a_split_the_radio_is_in_stands_with_a_dropped_retune() {
    let mut s = Scene::two_receivers();
    s.engine.lock().unwrap().request_split(Some(14.260));
    s.run_ms(1_000);
    s.run_past_a_read_of_the_vfo();
    s.press_at_the_radio(true);
    s.pick(14.195, "20m", "USB");
    s.engine.lock().unwrap().request_split(Some(14.200));
    s.run_ms(1_000);
    assert_eq!(s.shown().1, 1);
    assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), Some(14.260));
    assert!(
        s.writes().is_empty(),
        "nothing at all is sent: {:?}",
        s.writes()
    );
}

/// A split standing, the operator presses Sub, then picks a band in Nexus. On the FTDX101 `S 0`
/// selects Main, and on the FTX-1 split off moves the transmitter to Main: nothing may be sent,
/// so the press stands and the split with it, on the radio and on screen.
#[test]
fn a_split_standing_and_a_press_of_sub_survive_a_dropped_pick() {
    for selects_main in [false, true] {
        let mut s = Scene::two_receivers();
        s.stub.lock().unwrap().split_off_selects_main = selects_main;
        s.engine.lock().unwrap().request_split(Some(14.260));
        s.run_ms(1_000);
        s.run_past_a_read_of_the_vfo();
        let before = s.radio();
        s.press_at_the_radio(true);
        s.pick(7.200, "40m", "LSB");
        s.run_ms(4_000);
        assert_eq!(s.radio(), before, "selects_main {selects_main}");
        assert!(
            s.stub.lock().unwrap().on_sub,
            "selects_main {selects_main}: the press of Sub was undone: {:?}",
            s.writes()
        );
        assert!(
            s.writes().is_empty(),
            "selects_main {selects_main}: {:?}",
            s.writes()
        );
        assert_eq!(
            (s.shown(), s.dial()),
            ((Some("sub".into()), 1), SUB_HZ),
            "selects_main {selects_main}"
        );
        assert_eq!(
            s.engine.lock().unwrap().split_tx_mhz(),
            Some(14.260),
            "selects_main {selects_main}: the split the radio is in is still shown"
        );
    }
}

/// A band picked a moment after the new receiver reached the screen, with nothing tuned around
/// the press, is for the new receiver: it goes, and nothing is said. (One made before any screen
/// can have shown it is dropped: `a_spin_still_under_way_never_moves_the_receiver_just_selected`.)
#[test]
fn a_pick_just_after_the_new_receiver_is_shown_goes_to_it() {
    for wait in [150u64, 300, 450] {
        let mut s = Scene::before_the_press(true);
        let start = s.dial();
        s.press_at_the_radio(true);
        while s.dial() == start {
            s.run_ms(20);
        }
        s.run_ms(wait);
        s.pick(7.200, "40m", "LSB");
        s.run_ms(20);
        assert_eq!(
            (s.radio().0, s.shown()),
            ([MAIN_HZ, 7_200_000], (Some("sub".into()), 0)),
            "wait {wait}: {:?}",
            s.writes()
        );
    }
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
    s.run_ms(600);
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

type Arm = fn(&mut Scene);

/// Everything the check and the drop keep clear of.
const NEAR_A_KEY: [(&str, Arm); 10] = [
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

/// …and those with no scene above, each the only thing holding the check off in its own.
const NEAR_A_KEY_TOO: [(&str, Arm); 7] = [
    ("the PC microphone", |s| {
        s.state.pc_mic_open = Some(("mic".into(), 0));
    }),
    ("CW being sent", |s| {
        s.engine.lock().unwrap().send_cw("TEST")
    }),
    ("something on the air", |s| {
        s.engine.lock().unwrap().app.set_transmitting(true)
    }),
    ("a Remote retune not confirmed", |s| {
        s.state.remote_retune_uncertain = true
    }),
    ("a radio handoff", |s| s.state.handoff_deferred = true),
    ("Test CAT's hold", |s| s.state.cat_hold_active = true),
    ("the CAT port held", |s| {
        s.engine.lock().unwrap().hold_cat_port()
    }),
];

/// Each scene has a retune waiting and a receiver changed at the radio, so a check that went out
/// would both show on the wire and drop the retune.
#[test]
fn the_check_is_never_made_with_a_key_down_or_due() {
    for (what, arm) in NEAR_A_KEY.into_iter().chain(NEAR_A_KEY_TOO) {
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

/// Nor is one dropped there for coming soon after a change: it goes on as it always did.
/// (A pick on another band would stop the over first.)
#[test]
fn no_retune_is_dropped_with_a_key_down_or_due() {
    for (what, arm) in NEAR_A_KEY.into_iter().chain(NEAR_A_KEY_TOO) {
        let mut s = Scene::two_receivers();
        s.run_past_a_read_of_the_vfo();
        s.press_at_the_radio(true);
        s.pick(14.260, "20m", "USB");
        s.run_ms(20);
        assert_eq!(s.shown().1, 1, "{what}: the change is found");
        arm(&mut s);
        s.tune_to(SUB_HZ + 700_000);
        let asked = s.dial();
        s.run_ms(20);
        assert_eq!((s.dial(), s.shown().1), (asked, 1), "{what}");
    }
    // CONTROL: with none of them it is dropped.
    let mut s = Scene::two_receivers();
    s.run_past_a_read_of_the_vfo();
    s.press_at_the_radio(true);
    s.pick(14.260, "20m", "USB");
    s.run_ms(20);
    s.tune_to(SUB_HZ + 700_000);
    s.run_ms(20);
    assert_eq!(s.dial(), SUB_HZ);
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

// ---- 7. What is still coming for the receiver before ------------------------------------------

/// The screens' wheel steps its own target and sends it every 120 ms or so until it rests, so one
/// spin goes on asking for the old receiver's frequencies after the receiver changed. Whichever
/// read finds the change, and whenever in the spin it came, none of them may reach the new one.
#[test]
fn a_spin_still_under_way_never_moves_the_receiver_just_selected() {
    for to_sub in [true, false] {
        // The notch the press comes before; `None` = the three-second read finds it, at rest.
        for at in [Some(0u64), Some(1), Some(6), None] {
            let mut s = Scene::before_the_press(to_sub);
            let new = usize::from(to_sub);
            let (start, before) = (s.dial(), s.radio());
            if at.is_none() {
                s.press_at_the_radio(to_sub);
                while s.dial() == start {
                    s.run_ms(20);
                }
            }
            for i in 0..25 {
                if at == Some(i) {
                    s.press_at_the_radio(to_sub);
                }
                s.tune_to(start + (i + 1) * 100);
                s.run_ms(120);
            }
            s.run_ms(4_000);
            let what = format!("to_sub {to_sub}, press at {at:?}");
            assert_eq!(s.radio().0[new], before.0[new], "{what}: {:?}", s.writes());
            assert_eq!(s.radio().1[new], before.1[new], "{what}: {:?}", s.writes());
            assert_eq!(s.dial(), before.0[new], "{what}");
            assert_eq!(s.shown().1, 1, "{what}: said once for the spin");
        }
    }
}

/// The first retune dropped also ends a split the radio is in, and that command makes the receiver
/// unknown for a moment (Hamlib's FTDX101 selects Main behind it). The spin is as old as before.
#[test]
fn a_spin_that_ends_a_split_never_moves_the_receiver_just_selected() {
    for selects_main in [false, true] {
        let mut s = Scene::two_receivers();
        s.stub.lock().unwrap().split_off_selects_main = selects_main;
        s.engine.lock().unwrap().request_split(Some(14.260));
        s.run_ms(1_000);
        s.run_past_a_read_of_the_vfo();
        let before = s.radio();
        s.press_at_the_radio(true);
        for i in 1..=25 {
            s.tune_to(MAIN_HZ + i * 100);
            s.run_ms(120);
        }
        s.run_ms(4_000);
        assert_eq!(
            s.radio(),
            before,
            "selects_main {selects_main}: {:?}",
            s.writes()
        );
    }
}

/// A program sharing the radio that sends the same frequency again and again.
#[test]
fn a_program_repeating_the_old_frequency_never_moves_the_receiver_just_selected() {
    for to_sub in [true, false] {
        let mut s = Scene::before_the_press(to_sub);
        let (start, before) = (s.dial(), s.radio());
        s.press_at_the_radio(to_sub);
        for _ in 0..60 {
            s.tune_to(start + 1_000);
            s.run_ms(200);
        }
        assert_eq!(s.radio(), before, "to_sub {to_sub}: {:?}", s.writes());
        assert_eq!(
            s.shown().1,
            2,
            "to_sub {to_sub}: said again once the notice has gone from the screen"
        );
        s.run_ms(600);
        s.tune_to(start + 1_000);
        s.run_ms(20);
        assert_eq!(
            s.radio().0[usize::from(to_sub)],
            start + 1_000,
            "to_sub {to_sub}: after a rest it is a new retune"
        );
    }
}

/// A loop held up by a slow radio sees the spin's next notch late: that is no rest.
#[test]
fn a_loop_held_up_in_the_middle_of_a_spin_is_not_the_spin_resting() {
    let mut s = Scene::before_the_press(true);
    let before = s.radio();
    s.press_at_the_radio(true);
    for i in 1..=6 {
        s.tune_to(MAIN_HZ + i * 100);
        s.run_ms(40);
        s.now += 900.0;
    }
    s.run_ms(2_000);
    assert_eq!(s.radio(), before, "{:?}", s.writes());
}

/// The wheel on the new receiver, stepping from the dial now on screen, goes at once, also when
/// the old spin ended a moment ago.
#[test]
fn a_tune_made_on_the_new_receiver_goes_out_at_once() {
    for to_sub in [true, false] {
        let new = usize::from(to_sub);
        let mut s = Scene::before_the_press(to_sub);
        let start = s.dial();
        s.press_at_the_radio(to_sub);
        for i in 1..=3 {
            s.tune_to(start + i * 100);
            s.run_ms(120);
        }
        let there = s.dial();
        for i in 1..=5 {
            s.tune_to(there + i * 100);
            s.run_ms(20);
            assert_eq!(
                s.radio().0[new],
                there + i * 100,
                "to_sub {to_sub}, notch {i}: {:?}",
                s.writes()
            );
            s.run_ms(100);
        }
        assert_eq!(s.shown().1, 1, "to_sub {to_sub}");

        // …and a band picked once the old spin has rested.
        let mut s = Scene::before_the_press(to_sub);
        s.press_at_the_radio(to_sub);
        s.tune_to(start + 100);
        s.run_ms(540);
        s.pick(7.200, "40m", "LSB");
        s.run_ms(20);
        assert_eq!(s.radio().0[new], 7_200_000, "to_sub {to_sub}");
        assert_eq!(s.shown().1, 1, "to_sub {to_sub}");
    }
}

// ---- 8. A pick dropped takes all of itself back -----------------------------------------------

type Fm = (String, String, i64, f32);
fn fm_settings(e: &Engine) -> Fm {
    let s = e.settings();
    (
        s.phone_mode.clone(),
        s.rptr_shift.clone(),
        s.rptr_offset_override_hz,
        s.ctcss_tone_hz,
    )
}

/// A repeater, an APRS or an SSTV channel sets more than a dial: FM is held there, and a repeater's
/// shift, offset and tone are in the settings. None of it may reach the other receiver, whatever
/// that one is on, nor may a key that follows at once carry it there.
#[test]
fn a_dropped_fm_channel_leaves_nothing_behind_not_even_for_the_next_key() {
    type Pick = fn(&mut Engine);
    let picks: [(&str, Pick); 3] = [
        ("repeater", |e| {
            e.repeater_tune(146.940, "minus", 600_000, 100.0).unwrap()
        }),
        ("APRS", |e| e.aprs_tune(144.390).unwrap()),
        ("SSTV", |e| e.sstv_tune(144.500, "2m", "FM")),
    ];
    for (what, pick) in picks {
        for (hz, mode) in [(SUB_HZ, "FM"), (50_125_000, "USB"), (144_200_000, "USB")] {
            for waits in [0, 2_000] {
                let mut s = Scene::two_receivers();
                {
                    let mut stub = s.stub.lock().unwrap();
                    stub.hz[1] = hz;
                    stub.mode[1] = mode.into();
                }
                s.run_past_a_read_of_the_vfo();
                let before = (s.radio(), fm_settings(&s.engine.lock().unwrap()));
                s.press_at_the_radio(true);
                pick(&mut s.engine.lock().unwrap());
                s.run_ms(20);
                let what = format!("{what}, Sub on {hz}, key after {waits} ms");
                assert_eq!(s.shown().1, 1, "{what}");
                s.run_ms(waits);
                assert!(s.writes().is_empty(), "{what}: {:?}", s.writes());
                assert_eq!(fm_settings(&s.engine.lock().unwrap()), before.1, "{what}");
                s.clear();
                {
                    let mut e = s.engine.lock().unwrap();
                    e.set_tx_enabled(true);
                    e.set_ptt(true);
                    assert!(e.tx_allowed(), "{what}: judged where the radio is");
                }
                s.run_ms(400);
                assert!(
                    s.lines().iter().any(|l| l.starts_with("T 1")),
                    "{what}: keyed: {:?}",
                    s.lines()
                );
                let w = s.writes();
                assert!(
                    !w.iter().any(|l| {
                        l.starts_with("M FM") || ["R ", "O ", "C "].iter().any(|c| l.starts_with(c))
                    }),
                    "{what}: {w:?}"
                );
                assert_eq!(s.radio().0, before.0 .0, "{what}: {w:?}");
            }
        }
    }
}

/// The machine the operator was on before comes back, not a blank. Set by hand, for the receiver
/// gone to is on another band, where a memory's shift ends. That receiver, which has a shift of its
/// own, is told the one shown; nothing of the picks is sent.
#[test]
fn a_dropped_repeater_puts_the_one_before_it_back() {
    let mut s = Scene::two_receivers();
    {
        let mut e = s.engine.lock().unwrap();
        e.repeater_tune(145.310, "plus", 500_000, 88.5).unwrap();
        let mut set = e.settings().clone();
        set.rptr_memory_mhz = 0.0;
        e.apply_settings(set);
    }
    s.run_ms(1_000);
    s.run_past_a_read_of_the_vfo();
    let was = fm_settings(&s.engine.lock().unwrap());
    let held = s.engine.lock().unwrap().fm_repeater_config();
    s.press_at_the_radio(true);
    {
        let mut e = s.engine.lock().unwrap();
        // Two picks before the loop looks: both go.
        e.repeater_tune(146.940, "minus", 600_000, 100.0).unwrap();
        e.repeater_tune(146.760, "minus", 700_000, 123.0).unwrap();
    }
    s.run_ms(1_000);
    assert_eq!(s.shown().1, 1);
    let e = s.engine.lock().unwrap();
    assert_eq!(fm_settings(&e), was);
    assert_eq!(e.fm_repeater_config(), held);
    drop(e);
    assert_eq!(s.writes(), ["R +", "O 500000", "C 885"]);
}

// ---- 9. A radio that does not say ----------------------------------------------------------------

/// The answer comes after the wait for it has ended: rigctld has asked the radio all the same, and
/// its aim is on the new receiver from then on. At 600 ms the three-second read still gets it; at
/// 2,700 ms that one gives up too, and only the dial says that the receiver is another.
#[test]
fn an_answer_that_comes_too_late_never_lands_the_retune_on_the_new_receiver() {
    for (to_sub, takes) in [(true, 600), (false, 600), (true, 2_700), (false, 2_700)] {
        let what = format!("to_sub {to_sub}, {takes} ms");
        let new = usize::from(to_sub);
        let mut s = Scene::before_the_press(to_sub);
        let before = s.radio();
        s.press_at_the_radio(to_sub);
        s.stub.lock().unwrap().v_takes_ms = takes;
        s.pick(14.260, "20m", "USB");
        let asked = std::time::Instant::now();
        s.run_ms(20);
        // 500 ms for the check, and the read behind it finds the radio still busy for its own second.
        assert!(asked.elapsed().as_millis() < 2_200, "{:?}", asked.elapsed());
        assert_eq!(s.radio(), before, "{what}");
        assert_eq!((s.unsaid(), s.shown().1), (1, 0), "{what}: said");
        // Asked again straight away: not sent either, for nobody knows yet.
        s.pick(14.265, "20m", "USB");
        s.run_ms(20);
        assert_eq!(s.radio(), before, "{what}");
        s.run_ms(3_000);
        assert_eq!(s.radio(), before, "{what}: {:?}", s.writes());
        assert_eq!(s.dial(), before.0[new], "{what}: the dial is the new one's");
        s.pick(14.260, "20m", "USB");
        s.run_ms(20);
        assert_eq!(s.radio().0[new], 14_260_000, "{what}: then it goes");
        assert_eq!(s.shown().1, 0, "{what}");
    }
}

/// The same with the wheel still turning when the answer is given up on.
#[test]
fn a_spin_under_way_while_the_radio_does_not_say_never_moves_the_new_receiver() {
    for (to_sub, takes) in [(true, 600), (false, 600), (true, 2_700), (false, 2_700)] {
        let what = format!("to_sub {to_sub}, {takes} ms");
        let mut s = Scene::before_the_press(to_sub);
        let (start, before) = (s.dial(), s.radio());
        s.press_at_the_radio(to_sub);
        s.stub.lock().unwrap().v_takes_ms = takes;
        for i in 1..=25 {
            s.tune_to(start + i * 100);
            s.run_ms(120);
        }
        s.run_ms(2_000);
        assert_eq!(s.radio(), before, "{what}: {:?}", s.writes());
        assert_eq!(s.dial(), before.0[usize::from(to_sub)], "{what}");
        assert!(s.unsaid() >= 1, "{what}: said");
    }
}

#[test]
fn a_radio_that_stops_answering_which_receiver_can_still_be_tuned() {
    let mut s = Scene::two_receivers();
    s.run_past_a_read_of_the_vfo();
    s.stub.lock().unwrap().names = None;
    s.pick(7.200, "40m", "LSB");
    s.run_ms(20);
    assert_eq!(s.radio().0, [MAIN_HZ, SUB_HZ], "{:?}", s.lines());
    assert_eq!((s.dial(), s.unsaid()), (MAIN_HZ, 1), "dropped, and said");
    // The three-second read gets no answer either, and from then on nothing waits for one.
    s.run_ms(3_000);
    s.clear();
    for khz in [7_200u64, 7_210, 14_100] {
        s.tune_to(khz * 1_000);
        s.run_ms(20);
        assert_eq!(s.radio().0[0], khz * 1_000, "{:?}", s.lines());
        assert_eq!(s.lines().iter().filter(|l| *l == "v").count(), 0);
        s.run_ms(600);
        s.clear();
    }
    assert_eq!((s.unsaid(), s.shown().1), (1, 0), "nothing more is dropped");
}

/// With no dial read since, Nexus does not know where a retune would land: it waits for the dial.
#[test]
fn a_radio_that_did_not_say_is_not_tuned_before_its_dial_is_read() {
    let mut s = Scene::before_the_press(true);
    let before = s.radio();
    s.press_at_the_radio(true);
    {
        let mut stub = s.stub.lock().unwrap();
        (stub.names, stub.aimed_at_sub, stub.dial_silent) = (None, true, true);
    }
    s.pick(14.260, "20m", "USB");
    s.run_ms(1_500);
    s.pick(14.270, "20m", "USB");
    s.run_ms(20);
    assert_eq!(s.radio(), before, "{:?}", s.writes());
    s.stub.lock().unwrap().dial_silent = false;
    s.run_ms(1_000);
    assert_eq!(s.dial(), SUB_HZ);
    assert_eq!(s.radio(), before);
    s.tune_to(438_600_000);
    s.run_ms(20);
    assert_eq!(s.radio().0[1], 438_600_000, "then it goes");
}

/// …and if that read never comes round, five seconds are the limit.
#[test]
fn a_radio_that_did_not_say_is_tunable_again_after_five_seconds_whatever_the_poll_does() {
    let mut s = Scene::two_receivers();
    s.run_past_a_read_of_the_vfo();
    s.stub.lock().unwrap().names = None;
    s.pick(7.200, "40m", "LSB");
    s.run_ms(20);
    for _ in 0..51 {
        s.state.last_rig_poll = s.now + 1_000.0;
        s.run_ms(100);
    }
    s.pick(7.200, "40m", "LSB");
    s.state.last_rig_poll = s.now + 1_000.0;
    s.run_ms(20);
    assert_eq!(s.radio().0[0], 7_200_000, "{:?}", s.lines());
}

// ---- 10. What is no retune -------------------------------------------------------------------------

/// TX On has the mode set ahead of the first key. It is no retune: it goes as ever, and nothing is
/// said to have been dropped.
#[test]
fn tx_on_just_after_the_press_is_not_called_a_change_that_was_not_sent() {
    let mut s = Scene::two_receivers();
    s.engine.lock().unwrap().set_tx_enabled(false);
    s.run_ms(100);
    s.run_past_a_read_of_the_vfo();
    s.press_at_the_radio(true);
    s.engine.lock().unwrap().set_tx_enabled(true);
    s.run_ms(20);
    assert_eq!(s.writes(), ["M USB -1"], "as ever");
    s.run_ms(4_000);
    assert_eq!((s.shown(), s.unsaid()), ((Some("sub".into()), 0), 0));
}

// ---- 10. A screen's retune names the receiver it showed ------------------------------------------

/// The screens hear of the new receiver at their next snapshot, about 300 ms after the radio loop
/// adopted it, and render after that. Until then the wheel steps from the old receiver's dial, and
/// its notch names the old receiver: it is dropped and said, however long after the change it
/// comes, and nothing is sent.
#[test]
fn a_notch_from_a_screen_still_showing_the_old_receiver_never_moves_the_new_one() {
    for to_sub in [true, false] {
        let (old, new) = if to_sub { ("main", 1) } else { ("sub", 0) };
        for wait in [0u64, 60, 120, 200, 320, 400, 600, 1_500, 3_500] {
            let what = format!("to_sub {to_sub}, {wait} ms");
            let mut s = Scene::before_the_press(to_sub);
            let (start, before) = (s.dial(), s.radio());
            s.press_at_the_radio(to_sub);
            while s.dial() == start {
                s.run_ms(20);
            }
            s.run_ms(wait);
            s.tune_seen(old, start + 100);
            s.run_ms(20);
            assert_eq!(s.radio(), before, "{what}: {:?}", s.writes());
            assert_eq!(s.dial(), before.0[new], "{what}: the new dial is shown");
            assert!(s.shown().1 >= 1, "{what}: and said");
            s.run_ms(4_000);
            assert_eq!(s.radio(), before, "{what}: nor later: {:?}", s.writes());
        }
    }
}

/// …and the same for a band picked on that screen, with no `v` asked for it.
#[test]
fn a_pick_from_a_screen_still_showing_the_old_receiver_is_dropped_without_asking() {
    let mut s = Scene::before_the_press(true);
    s.press_at_the_radio(true);
    s.run_past_a_read_of_the_vfo();
    assert_eq!(s.shown(), (Some("sub".into()), 0), "scene: Sub adopted");
    s.run_ms(200);
    let before = s.radio();
    s.clear();
    s.pick_seen("main", 7.200, "40m", "LSB");
    s.run_ms(20);
    assert_eq!(s.radio(), before);
    assert!(
        s.writes().is_empty() && !s.lines().iter().any(|l| l == "v"),
        "nothing asked, nothing sent: {:?}",
        s.lines()
    );
    assert_eq!((s.dial(), s.shown().1), (SUB_HZ, 1));
    // The screen, told, picks again: it goes, to Sub.
    s.pick_seen("sub", 7.200, "40m", "LSB");
    s.run_ms(20);
    assert_eq!(s.radio().0, [MAIN_HZ, 7_200_000]);
    assert_eq!(s.shown().1, 1);
}

/// A retune from a screen that already shows the new receiver is for it: it goes at once, even
/// while what the old spin left is still being dropped, and nothing is said of it.
#[test]
fn a_retune_from_a_screen_showing_the_new_receiver_goes_to_it_at_once() {
    for to_sub in [true, false] {
        let (now_on, new) = if to_sub { ("sub", 1) } else { ("main", 0) };
        for wait in [0u64, 20, 60, 150, 300] {
            let what = format!("to_sub {to_sub}, {wait} ms");
            let mut s = Scene::before_the_press(to_sub);
            let start = s.dial();
            s.press_at_the_radio(to_sub);
            while s.dial() == start {
                s.run_ms(20);
            }
            s.run_ms(wait);
            s.pick_seen(now_on, 7.200, "40m", "LSB");
            s.run_ms(20);
            assert_eq!(s.radio().0[new], 7_200_000, "{what}: {:?}", s.writes());
            assert_eq!(s.shown().1, 0, "{what}: nothing dropped");
        }
        // In the middle of the old spin's strays, where a band picked with no receiver named is
        // still dropped: the screen has the new dial, and its pick goes.
        let mut s = Scene::before_the_press(to_sub);
        let start = s.dial();
        s.press_at_the_radio(to_sub);
        for i in 1..=3 {
            s.tune_to(start + i * 100);
            s.run_ms(120);
        }
        assert_ne!(
            s.dial(),
            start,
            "to_sub {to_sub}: scene: the change was found"
        );
        s.pick_seen(now_on, 7.200, "40m", "LSB");
        s.run_ms(20);
        assert_eq!(s.radio().0[new], 7_200_000, "to_sub {to_sub}");
    }
}

/// A screen's retune still has the radio asked first: one from a screen that shows Main, made
/// after Sub was pressed but before anything asked the radio, is caught by that question.
#[test]
fn a_retune_naming_the_receiver_known_is_still_checked_with_the_radio() {
    let mut s = Scene::before_the_press(true);
    let before = s.radio();
    s.press_at_the_radio(true);
    s.pick_seen("main", 7.200, "40m", "LSB");
    s.run_ms(20);
    assert_eq!(s.radio(), before, "{:?}", s.writes());
    assert_eq!((s.dial(), s.shown()), (SUB_HZ, (Some("sub".into()), 1)));
}

/// A split pressed in Nexus while the receiver check for a pick waits on the radio. Split ON was
/// computed from the dial on screen, the pick's: when the pick is dropped the split goes with it,
/// nothing of it is sent (on these radios its TX dial is written into the Sub receiver's VFO, the
/// receiver just selected), the split before the pick stands, and the screen is told. Split OFF
/// carries no frequency and goes as pressed.
#[test]
fn a_split_pressed_while_a_pick_is_checked_goes_with_a_dropped_pick_unless_it_is_off() {
    for (press, want) in [(None, None), (Some(7.205), Some(14.260))] {
        let mut s = Scene::two_receivers();
        s.engine.lock().unwrap().request_split(Some(14.260));
        s.run_ms(1_000);
        s.run_past_a_read_of_the_vfo();
        s.stub.lock().unwrap().v_takes_ms = 400;
        s.press_at_the_radio(true);
        s.pick_seen("main", 7.200, "40m", "LSB");
        let engine = Arc::clone(&s.engine);
        let pressed = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(150));
            engine
                .lock()
                .unwrap()
                .request_operator_split(press)
                .unwrap();
        });
        s.run_ms(20);
        pressed.join().unwrap();
        s.run_ms(2_000);
        let what = format!("press {press:?}");
        assert_eq!(s.shown().1, 1, "{what}: the pick was dropped");
        assert_eq!(s.radio().0[1], SUB_HZ, "{what}: and Sub kept");
        assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), want, "{what}");
        match press {
            None => assert!(
                s.writes().iter().any(|l| l.starts_with("S 0")),
                "{what}: the press went: {:?}",
                s.writes()
            ),
            Some(_) => {
                assert!(
                    !s.writes()
                        .iter()
                        .any(|l| l.starts_with("S ") || l.starts_with("I ") || l.starts_with("X ")),
                    "{what}: nothing of it went: {:?}",
                    s.writes()
                );
                assert_eq!(s.split_dropped(), 1, "{what}: and it was said");
            }
        }
    }
}

/// A split pressed on from a screen that still shows the receiver before the press at the radio:
/// its TX dial is that receiver's dial plus the offset, and these radios write it into the Sub
/// receiver's VFO. It is not sent, and said. From a screen that shows the receiver selected, it
/// goes; split off goes from either, while a split stands (with none, there is nothing to send:
/// `split_off_with_no_split_on_either_side_sends_nothing_and_keeps_the_receiver`).
#[test]
fn a_split_pressed_on_a_screen_still_showing_the_old_receiver_is_not_sent() {
    for (seen, tx, sent) in [
        ("main", Some(14.255), false),
        ("sub", Some(438.505), true),
        ("main", None, true),
    ] {
        let what = format!("{seen} {tx:?}");
        let mut s = Scene::before_the_press(true);
        if tx.is_none() {
            s.engine.lock().unwrap().request_split(Some(14.260));
            s.run_ms(1_000);
            assert!(
                s.stub.lock().unwrap().split_on,
                "{what}: scene: a split stands"
            );
        }
        s.press_at_the_radio(true);
        s.run_past_a_read_of_the_vfo();
        assert_eq!(
            s.shown(),
            (Some("sub".into()), 0),
            "{what}: scene: Sub adopted"
        );
        s.run_ms(1_200);
        s.clear();
        s.split_seen(seen, tx);
        s.run_ms(200);
        let went = s
            .writes()
            .iter()
            .any(|l| l.starts_with("S ") || l.starts_with("I "));
        assert_eq!(went, sent, "{what}: {:?}", s.writes());
        assert_eq!(s.split_dropped(), u32::from(!sent), "{what}: said");
        if !sent {
            assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), None, "{what}");
            assert_eq!(s.radio().0[1], SUB_HZ, "{what}");
        }
    }
}

/// The name a screen gives a retune belongs to that retune. A program's retune made behind it in
/// the same moment (repeating the old receiver's frequency) is no retune from that screen: it is
/// judged as a program's is, and dropped while the old receiver's strays are, instead of going to
/// the new receiver under the screen's name. Nor does a screen's command that moves nothing (the
/// mode it already has) lend its name to the program's retune waiting. Its control: the program's
/// alone.
#[test]
fn a_program_retune_behind_a_screen_retune_does_not_take_its_receiver() {
    for (with_screen, after) in [(false, false), (true, false), (true, true)] {
        let mut s = Scene::before_the_press(true);
        let start = s.dial();
        s.press_at_the_radio(true);
        for i in 1..=3 {
            s.tune_to(start + i * 100);
            s.run_ms(120);
        }
        assert_ne!(s.dial(), start, "scene: the change was found");
        if with_screen && !after {
            s.pick_seen("sub", 438.6, "70cm", "FM");
        }
        s.tune_to(14_250_500);
        if after {
            let mut e = s.engine.lock().unwrap();
            let from = e.retune_from_a_screen(Some("sub"));
            e.request_sideband_override(Some("USB"));
            e.retune_seen_on(from);
        }
        s.run_ms(20);
        let what = format!("with_screen {with_screen}, after {after}");
        assert!(
            !s.writes().iter().any(|l| l == "F 14250500"),
            "{what}: {:?}",
            s.writes()
        );
        assert_eq!(s.radio().0[1], SUB_HZ, "{what}");
        assert!(s.shown().1 >= 1, "{what}: said");
    }
}

/// A retune made while the radio is being asked which receiver it is on, ahead of another, is
/// judged before the send, by the receiver its own screen showed. From a window still showing Main
/// it never reaches Sub, however late it comes.
#[test]
fn a_retune_made_while_the_radio_is_asked_is_judged_before_it_is_sent() {
    let mut s = Scene::before_the_press(true);
    s.press_at_the_radio(true);
    s.run_past_a_read_of_the_vfo();
    assert_eq!(s.shown().0.as_deref(), Some("sub"), "scene: Sub adopted");
    s.run_ms(1_200);
    s.stub.lock().unwrap().v_takes_ms = 300;
    s.clear();
    s.tune_seen("sub", SUB_HZ + 100);
    let engine = Arc::clone(&s.engine);
    let late = std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(100));
        let mut e = engine.lock().unwrap();
        let from = e.retune_from_a_screen(Some("main"));
        e.set_frequency(14.2502, "20m", "USB");
        e.retune_seen_on(from);
    });
    s.run_ms(20);
    late.join().unwrap();
    assert!(
        s.lines().iter().any(|l| l == "v"),
        "scene: the radio was asked: {:?}",
        s.lines()
    );
    s.run_ms(2_000);
    assert!(
        !s.writes().iter().any(|l| l == "F 14250200"),
        "{:?}",
        s.writes()
    );
    assert_ne!(s.radio().0[1], 14_250_200);
    assert_eq!(s.shown().1, 1, "said");
}

/// The name a screen gives a retune is spent at the tick it is made, whatever that tick does: one
/// made while the radio named no receiver never judges a later retune of the same dial. Here a
/// program's, once the radio names Sub: it is checked as a program's is, and goes.
#[test]
fn a_screen_s_name_is_spent_at_its_own_tick() {
    let mut s = Scene::new(Some(("VFOA", "VFOB")));
    s.tune_seen("main", 14_250_300);
    s.run_ms(200);
    assert!(
        s.writes().iter().any(|l| l == "F 14250300"),
        "scene: tuned: {:?}",
        s.writes()
    );
    {
        let mut stub = s.stub.lock().unwrap();
        stub.names = Some(("Main", "Sub"));
        stub.on_sub = true;
    }
    s.run_past_a_read_of_the_vfo();
    assert_eq!(s.shown().0.as_deref(), Some("sub"), "scene: Sub named");
    s.tune_to(14_250_300);
    s.run_ms(500);
    assert!(
        s.writes().iter().any(|l| l == "F 14250300"),
        "{:?}",
        s.writes()
    );
    assert_eq!(s.shown().1, 0, "nothing dropped");
}

/// A split pressed on in Nexus is checked with the radio before it goes, as a retune is: its TX
/// dial was computed from the dial on screen, and these radios write it into the Sub receiver's
/// VFO. Pressed on a screen still showing Main in the seconds after SUB was pressed at the radio,
/// before Nexus has heard of it, it is not sent, and said, whether the screen named its receiver
/// or not. Its control: with no press at the radio, the same split asks the radio and goes.
#[test]
fn a_split_pressed_before_nexus_hears_of_the_new_receiver_is_not_sent() {
    for (pressed, named, delay) in [
        (true, true, 0),
        (true, true, 200),
        (true, true, 1_000),
        (true, true, 2_000),
        (true, false, 200),
        (false, true, 0),
        (false, false, 0),
    ] {
        let what = format!("pressed {pressed}, named {named}, {delay} ms");
        let mut s = Scene::before_the_press(true);
        s.press_at_the_radio(pressed);
        s.run_ms(delay);
        assert_eq!(
            s.shown(),
            (Some("main".into()), 0),
            "{what}: scene: Nexus has not heard of the press"
        );
        s.clear();
        if named {
            s.split_seen("main", Some(14.255));
        } else {
            s.engine
                .lock()
                .unwrap()
                .request_operator_split(Some(14.255))
                .unwrap();
        }
        s.run_ms(200);
        assert!(
            s.lines().iter().any(|l| l == "v"),
            "{what}: the radio was asked: {:?}",
            s.lines()
        );
        let went = s
            .writes()
            .iter()
            .any(|l| l.starts_with("S ") || l.starts_with("I ") || l.starts_with("X "));
        assert_eq!(went, !pressed, "{what}: {:?}", s.writes());
        assert_eq!(s.split_dropped(), u32::from(pressed), "{what}: said");
        if pressed {
            assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), None, "{what}");
            assert_eq!(s.radio().0[1], SUB_HZ, "{what}: Sub kept its dial");
            assert_eq!(s.radio().1[1], "FM", "{what}: and its mode");
            assert_eq!(s.shown().0.as_deref(), Some("sub"), "{what}: Sub shown");
        }
    }
}

/// Two windows in one look: one still showing Main changes only the mode, and one that shows Sub
/// notches the dial. The mode waiting is the stale window's, so nothing of either is sent, in
/// either order, and it is said. Its control: when the window showing Sub sets the mode too,
/// nothing of the stale one is left waiting, and it goes.
#[test]
fn a_stale_window_s_mode_never_rides_with_a_caught_up_window_s_notch() {
    for (stale_first, fresh_sets_mode) in [(true, false), (false, false), (true, true)] {
        let what = format!("stale first {stale_first}, fresh sets the mode {fresh_sets_mode}");
        let mut s = Scene::before_the_press(true);
        s.press_at_the_radio(true);
        s.run_past_a_read_of_the_vfo();
        assert_eq!(s.shown().0.as_deref(), Some("sub"), "{what}: scene: Sub");
        s.run_ms(1_200);
        s.clear();
        {
            let mut e = s.engine.lock().unwrap();
            let stale = |e: &mut Engine| {
                let from = e.retune_from_a_screen(Some("main"));
                e.request_sideband_override(Some("LSB"));
                e.retune_seen_on(from);
            };
            let fresh = |e: &mut Engine| {
                let from = e.retune_from_a_screen(Some("sub"));
                e.set_frequency(438.5001, "70cm", "FM");
                if fresh_sets_mode {
                    e.request_sideband_override(Some("USB"));
                }
                e.retune_seen_on(from);
            };
            if stale_first {
                stale(&mut e);
                fresh(&mut e);
            } else {
                fresh(&mut e);
                stale(&mut e);
            }
        }
        s.run_ms(400);
        if fresh_sets_mode {
            assert!(
                s.writes().iter().any(|l| l == "F 438500100"),
                "{what}: {:?}",
                s.writes()
            );
            assert_eq!(s.shown().1, 0, "{what}: nothing dropped");
        } else {
            assert!(
                !s.writes()
                    .iter()
                    .any(|l| l.starts_with("M ") || l.starts_with("F ")),
                "{what}: {:?}",
                s.writes()
            );
            assert_eq!(s.radio().0[1], SUB_HZ, "{what}");
            assert_eq!(s.radio().1[1], "FM", "{what}");
            assert_eq!(s.shown().1, 1, "{what}: said");
        }
    }
}

/// A split pressed on when the radio does not say in time which receiver it is on is not sent
/// either, and said as a retune is: nobody knows whose dial it was worked out from. Pressed as the
/// radio is asked, and pressed while retunes are being dropped for the radio not having said.
#[test]
fn a_split_pressed_when_the_radio_does_not_say_is_not_sent() {
    for after_a_pick in [false, true] {
        let what = format!("after a pick {after_a_pick}");
        let mut s = Scene::before_the_press(true);
        s.press_at_the_radio(true);
        s.stub.lock().unwrap().v_takes_ms = 600;
        if after_a_pick {
            s.pick(14.260, "20m", "USB");
            s.run_ms(20);
            assert_eq!(s.unsaid(), 1, "{what}: scene: the pick was not sent");
        }
        s.clear();
        s.split_seen("main", Some(14.255));
        s.run_ms(200);
        assert!(
            !s.writes()
                .iter()
                .any(|l| l.starts_with("S ") || l.starts_with("I ") || l.starts_with("X ")),
            "{what}: {:?}",
            s.writes()
        );
        assert_eq!(
            s.unsaid(),
            1 + u32::from(after_a_pick),
            "{what}: said as a change not sent"
        );
        assert_eq!(
            s.split_dropped(),
            0,
            "{what}: not said as a receiver changed"
        );
        assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), None, "{what}");
        assert_eq!(s.radio().0[1], SUB_HZ, "{what}");
    }
}

/// A split pressed on within half a second of a checked notch is asked about again: the notch's
/// answer is no answer for it, since SUB may have been pressed at the radio in between, and its
/// transmit dial lands in the Sub receiver whichever receiver Hamlib is aimed at. Pressed after
/// SUB, from a screen still showing Main or from one that names none (the Remote page): not
/// sent, and said. With no press at the radio it goes in its first tick.
#[test]
fn a_split_pressed_just_after_a_checked_notch_is_asked_about_again() {
    for (pressed, named, gap) in [
        (true, true, 100),
        (true, true, 200),
        (true, true, 300),
        (true, true, 440),
        (true, true, 600),
        (true, false, 200),
        (false, true, 100),
        (false, true, 440),
        (false, false, 200),
    ] {
        let what = format!("pressed {pressed}, named {named}, {gap} ms");
        let mut s = Scene::before_the_press(true);
        s.run_ms(1_200);
        s.clear();
        s.tune_seen("main", MAIN_HZ + 100);
        s.run_ms(20);
        assert!(
            s.lines().iter().any(|l| l == "v"),
            "{what}: scene: the notch was checked"
        );
        assert_eq!(s.radio().0[0], MAIN_HZ + 100, "{what}: scene: on Main");
        s.press_at_the_radio(pressed);
        s.run_ms(gap);
        assert_eq!(
            s.shown(),
            (Some("main".into()), 0),
            "{what}: scene: Nexus has not heard of the press"
        );
        s.clear();
        if named {
            s.split_seen("main", Some(14.255));
        } else {
            s.engine
                .lock()
                .unwrap()
                .request_operator_split(Some(14.255))
                .unwrap();
        }
        s.run_ms(20);
        assert!(
            s.lines().iter().any(|l| l == "v"),
            "{what}: asked in its first tick: {:?}",
            s.lines()
        );
        let split_went = |s: &Scene| {
            s.writes()
                .iter()
                .any(|l| l.starts_with("S ") || l.starts_with("I ") || l.starts_with("X "))
        };
        assert_eq!(
            split_went(&s),
            !pressed,
            "{what}: first tick: {:?}",
            s.writes()
        );
        s.run_ms(200);
        assert_eq!(split_went(&s), !pressed, "{what}: {:?}", s.writes());
        assert_eq!(s.split_dropped(), u32::from(pressed), "{what}: said");
        if pressed {
            assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), None, "{what}");
            assert_eq!(s.radio().0[1], SUB_HZ, "{what}: Sub kept its dial");
            assert_eq!(s.radio().1[1], "FM", "{what}: and its mode");
        }
    }
}

/// A spot worked with a split ("UP 5") within half a second of a checked notch: its retune would
/// ride the notch's answer, and its split's transmit dial would land in the Sub receiver the
/// operator pressed at the radio in between. It is asked about again, and nothing of it goes,
/// said. With no press at the radio it goes in its first tick.
#[test]
fn a_spot_worked_with_a_split_just_after_a_checked_notch_is_asked_about_again() {
    for (pressed, gap) in [(true, 100), (true, 300), (true, 440), (false, 100)] {
        let what = format!("pressed {pressed}, {gap} ms");
        let mut s = Scene::before_the_press(true);
        s.run_ms(1_200);
        s.clear();
        s.tune_seen("main", MAIN_HZ + 100);
        s.run_ms(20);
        assert!(
            s.lines().iter().any(|l| l == "v"),
            "{what}: scene: the notch was checked"
        );
        s.press_at_the_radio(pressed);
        s.run_ms(gap);
        assert_eq!(
            s.shown(),
            (Some("main".into()), 0),
            "{what}: scene: Nexus has not heard of the press"
        );
        s.clear();
        {
            let mut e = s.engine.lock().unwrap();
            let from = e.retune_from_a_screen(Some("main"));
            e.work_spot_split("phone", 14.200, "20m", Some(5.0));
            e.retune_seen_on(from);
        }
        s.run_ms(20);
        assert!(
            s.lines().iter().any(|l| l == "v"),
            "{what}: asked in its first tick: {:?}",
            s.lines()
        );
        let split_went = |s: &Scene| {
            s.writes()
                .iter()
                .any(|l| l.starts_with("S 1") || l.starts_with("I ") || l.starts_with("X "))
        };
        assert_eq!(
            split_went(&s),
            !pressed,
            "{what}: first tick: {:?}",
            s.writes()
        );
        s.run_ms(200);
        if pressed {
            assert!(s.writes().is_empty(), "{what}: {:?}", s.writes());
            assert_eq!(s.shown().1, 1, "{what}: said");
            assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), None, "{what}");
            assert_eq!(
                s.radio().0,
                [MAIN_HZ + 100, SUB_HZ],
                "{what}: both dials kept"
            );
            assert_eq!(s.radio().1[1], "FM", "{what}: and Sub's mode");
        } else {
            assert_eq!(s.radio().0[0], 14_200_000, "{what}: the spot went to Main");
        }
    }
}

// ---- Split OFF with no split to end ------------------------------------------------------------

/// A two-receiver radio whose `S 0` selects Main (as Hamlib's FTDX101 does) and whose split and
/// VFO read natively (the stub's default capabilities; Hamlib 4.7.1 gives an FTDX101 other ones,
/// see `FTDX101_CAPS`), listening on Sub, Nexus simplex, and Split OFF pressed: `scene` sets up what
/// stands, and the press is made from the screen showing Sub.
fn split_off_on_sub(scene: impl Fn(&mut Scene)) -> Scene {
    split_off_on(true, scene)
}

/// [`split_off_on_sub`], listening on Sub (`sub`) or on Main.
fn split_off_on(sub: bool, scene: impl Fn(&mut Scene)) -> Scene {
    let on = if sub { "sub" } else { "main" };
    let mut s = Scene::two_receivers();
    s.stub.lock().unwrap().split_off_selects_main = true;
    scene(&mut s);
    s.press_at_the_radio(sub);
    s.run_past_a_read_of_the_vfo();
    s.run_ms(1_200);
    assert_eq!(s.shown().0.as_deref(), Some(on), "scene: Nexus shows {on}");
    s.clear();
    s.split_seen(on, None);
    s.run_ms(4_000);
    s
}

fn split_off_sent(s: &Scene) -> bool {
    s.writes().iter().any(|l| l.starts_with("S 0"))
}

#[test]
fn split_off_with_no_split_on_either_side_sends_nothing_and_keeps_the_receiver() {
    let s = split_off_on_sub(|_| {});
    assert!(s.writes().is_empty(), "nothing sent: {:?}", s.writes());
    assert!(s.stub.lock().unwrap().on_sub, "the radio stays on Sub");
    assert_eq!(s.shown(), (Some("sub".into()), 0), "and Nexus shows Sub");
    assert_eq!(s.dial(), SUB_HZ, "with Sub's dial");
    let e = s.engine.lock().unwrap();
    assert_eq!(e.split_tx_mhz(), None, "simplex");
    assert!(!e.split_unknown(), "and known simplex: the radio said so");
}

#[test]
fn split_off_with_a_split_standing_is_sent_as_before() {
    let s = split_off_on_sub(|s| {
        s.engine.lock().unwrap().request_split(Some(14.260));
        s.run_ms(1_000);
        assert!(s.stub.lock().unwrap().split_on, "scene: the radio is split");
    });
    assert!(split_off_sent(&s), "{:?}", s.writes());
    assert!(!s.stub.lock().unwrap().split_on, "the split is off");
    assert_eq!(s.engine.lock().unwrap().standing_split(), None);
}

#[test]
fn split_off_goes_when_the_radio_says_split_or_cannot_say() {
    type Arm = fn(&mut Stub);
    let cases: [(&str, Arm); 2] = [
        ("the radio reads split on", |st| st.split_on = true),
        ("the radio's split cannot be read", |st| {
            st.split_unreadable = true
        }),
    ];
    for (what, arm) in cases {
        let s = split_off_on_sub(|s| arm(&mut s.stub.lock().unwrap()));
        assert!(split_off_sent(&s), "{what}: {:?}", s.writes());
        assert!(!s.stub.lock().unwrap().split_on, "{what}: the split is off");
    }
}

#[test]
fn split_off_goes_when_nexus_does_not_know_the_split() {
    let s = split_off_on_sub(|s| s.engine.lock().unwrap().rig_split_unknown());
    assert!(split_off_sent(&s), "{:?}", s.writes());
}

/// Near a key the radio is not asked: under a held PTT the split off goes at once, as before.
#[test]
fn split_off_near_a_key_asks_nothing_and_goes_as_before() {
    let mut s = Scene::two_receivers();
    s.stub.lock().unwrap().split_off_selects_main = true;
    s.press_at_the_radio(true);
    s.run_past_a_read_of_the_vfo();
    s.run_ms(1_200);
    s.engine.lock().unwrap().set_ptt(true);
    s.run_ms(200);
    assert!(s.state.manual_ptt_applied, "scene: the PTT is held");
    s.clear();
    s.split_seen("sub", None);
    s.run_ms(200);
    assert!(
        !s.lines().iter().any(|l| l == "s"),
        "the split was not asked: {:?}",
        s.lines()
    );
    assert!(split_off_sent(&s), "{:?}", s.writes());
}

/// The FTDX-101D's capability lines that decide how its split is read, verbatim (line ends aside)
/// from Hamlib 4.7.1 (the version Nexus ships), `rigctl -m 1040 -u`: the split on/off read is
/// native, the split frequency read is emulated (E). The FTDX-101MP (1044) and FTDX-5000 (1032)
/// declare the same.
const FTDX101_CAPS: &str = "Caps dump for model: 1040\nModel name:\tFTDX-101D\n\
     Has targetable VFO: Y\n\
     Targetable features: FREQ MODE TONE FUNC LEVEL RITXIT PTT MEM BANK ANT ROOFING\n\
     Can set VFO:\tY\nCan get VFO:\tY\n\
     Can set Split Freq:\tE\nCan get Split Freq:\tE\n\
     Can set Split Mode:\tE\nCan get Split Mode:\tE\n\
     Can set Split VFO:\tY\nCan get Split VFO:\tY\n";

/// On an FTDX101 with the Hamlib Nexus ships, Split OFF with no split on either side still sends
/// `S 0`, and so still puts the radio back on Main: its split cannot be read natively in the way
/// the skip needs (the split frequency read is emulated), so it is never asked and the split off
/// goes as before. This pins today's behaviour there; it is not the fix, which reaches only radios
/// whose split reads natively.
#[test]
fn split_off_with_no_split_on_an_ftdx101_still_goes_as_before() {
    let s = split_off_on_sub(|s| s.stub.lock().unwrap().caps = Some(FTDX101_CAPS));
    assert!(
        s.lines().iter().any(|l| l == "\\dump_caps"),
        "scene: the capabilities were read: {:?}",
        s.lines()
    );
    assert!(
        !s.lines().iter().any(|l| l == "s"),
        "an emulated split read is never asked: {:?}",
        s.lines()
    );
    assert!(split_off_sent(&s), "S 0 sent as before: {:?}", s.writes());
    assert!(
        !s.stub.lock().unwrap().on_sub,
        "and the radio is back on Main, as before"
    );
}

/// Hamlib 4.7.1's FTX-1 answers `s` with a split flag of its own, set only by the `S` commands
/// that went through that rigctld, and reads only the transmitter's side from the radio (`FT;`).
/// So a split set at the radio's front panel, or left by an earlier session, reads "0" with the
/// transmitter on the other receiver. Split OFF must still go then: skipped, it would leave the
/// radio transmitting on the other receiver while Nexus shows simplex. And a second line that
/// names nothing Nexus can place, or none at all, is no "same receiver" either.
#[test]
fn split_off_goes_when_the_radio_transmits_on_another_receiver_than_the_one_selected() {
    let cases: [(&str, bool, &str); 7] = [
        ("Main selected, transmitting on Sub", false, "0\nSub\n"),
        ("Main selected, transmitting on VFO B", false, "0\nVFOB\n"),
        ("Sub selected, transmitting on Main", true, "0\nMain\n"),
        ("Sub selected, transmitting on VFO A", true, "0\nVFOA\n"),
        ("a transmitter Nexus cannot place", false, "0\nMainA\n"),
        ("no transmitter named, Main selected", false, "0\n"),
        ("no transmitter named, Sub selected", true, "0\n"),
    ];
    for (what, sub, reply) in cases {
        let s = split_off_on(sub, |s| {
            s.stub.lock().unwrap().split_off_reply = Some(reply)
        });
        assert!(
            s.lines().iter().any(|l| l == "s"),
            "{what}: scene: the split was read: {:?}",
            s.lines()
        );
        assert!(split_off_sent(&s), "{what}: S 0 sent: {:?}", s.writes());
    }
}

/// The skip the split off exists for, on either receiver: split off, and the radio transmits on
/// the receiver selected.
#[test]
fn split_off_with_no_split_and_the_transmitter_on_the_receiver_selected_sends_nothing() {
    for (what, sub, reply) in [
        ("on Main", false, "0\nMain\n"),
        ("on Sub", true, "0\nSub\n"),
    ] {
        let s = split_off_on(sub, |s| {
            s.stub.lock().unwrap().split_off_reply = Some(reply)
        });
        assert!(
            s.lines().iter().any(|l| l == "s"),
            "{what}: scene: the split was read: {:?}",
            s.lines()
        );
        assert!(
            s.writes().is_empty(),
            "{what}: nothing sent: {:?}",
            s.writes()
        );
        assert_eq!(
            s.stub.lock().unwrap().on_sub,
            sub,
            "{what}: the receiver kept"
        );
    }
}

/// A radio that answers `v` with VFO A or B: its answer may be Hamlib's own memory of the last
/// `V` it was sent rather than a read of the radio (the FT-991, below), so it never says where the
/// radio listens, and the split off goes whatever VFO the split read names.
#[test]
fn split_off_on_a_radio_that_names_vfos_goes_whatever_vfo_it_names() {
    for reply in ["0\nVFOA\n", "0\nVFOB\n"] {
        let mut s = Scene::new(Some(("VFOA", "VFOB")));
        s.stub.lock().unwrap().split_off_reply = Some(reply);
        s.run_past_a_read_of_the_vfo();
        s.split_seen("main", None);
        s.run_ms(4_000);
        assert!(
            s.lines().iter().any(|l| l == "s"),
            "{reply:?}: scene: the split was read: {:?}",
            s.lines()
        );
        assert!(split_off_sent(&s), "{reply:?}: S 0 sent: {:?}", s.writes());
    }
}

/// The FT-991's capability lines that decide the split off, verbatim (line ends aside) from
/// Hamlib 4.7.1, `rigctl -m 1035 -u`: its split and its VFO both read "natively".
const FT991_CAPS: &str = "Caps dump for model: 1035\nModel name:\tFT-991\n\
     Has targetable VFO: Y\nTargetable features: FREQ\n\
     Can set VFO:\tY\nCan get VFO:\tY\n\
     Can set Split Freq:\tY\nCan get Split Freq:\tY\n\
     Can set Split Mode:\tY\nCan get Split Mode:\tY\n\
     Can set Split VFO:\tY\nCan get Split VFO:\tY\n";

/// Hamlib 4.7.1's FT-991 answers `v` from its own memory of the last `V` it was sent (ft991.c
/// `ft991_get_vfo`, no CAT command), and its split flag compares the radio's real `FT;` with that
/// same memory. With VFO B selected through Hamlib (Nexus's VFO B, or a program on the shared CAT
/// address) the radio still receives on A, and a split set at the radio (transmitting on B) reads
/// "0" with VFO B, `v` VFO B: flag, transmitter and `v` all agree, and the radio is split. Split
/// OFF must go, on either VFO.
#[test]
fn split_off_on_an_ft991_goes_though_its_vfo_answer_agrees_with_the_transmitter() {
    for (what, memory_on_b, reply) in [
        ("Hamlib's memory on VFO B", true, "0\nVFOB\n"),
        ("Hamlib's memory on VFO A", false, "0\nVFOA\n"),
    ] {
        let mut s = Scene::new(Some(("VFOA", "VFOB")));
        s.stub.lock().unwrap().caps = Some(FT991_CAPS);
        s.state.vfo_read_native = None;
        s.state.split_detect = None;
        s.run_ms(4_000);
        assert_eq!(
            s.state.vfo_read_native,
            Some(true),
            "{what}: scene: the FT-991's capabilities read: {:?}",
            s.lines()
        );
        s.press_at_the_radio(memory_on_b);
        s.stub.lock().unwrap().split_off_reply = Some(reply);
        s.run_past_a_read_of_the_vfo();
        s.split_seen("main", None);
        s.run_ms(4_000);
        let lines = s.lines();
        assert!(
            lines.iter().any(|l| l == "s"),
            "{what}: scene: the split was read: {lines:?}"
        );
        assert_eq!(
            s.state.split_detect,
            Some(crate::baud_ladder::SplitDetect::Native),
            "{what}: scene: the FT-991's split reads natively"
        );
        assert!(split_off_sent(&s), "{what}: S 0 sent: {:?}", s.writes());
    }
}

/// A `v` that does not answer in time, is refused, or answers nothing says nothing about where the
/// radio listens: the split off goes. The first case is the control: the same scene with `v`
/// answering skips.
#[test]
fn split_off_goes_when_the_receiver_selected_does_not_answer() {
    let cases: [(&str, u64, Option<&'static str>, bool); 4] = [
        ("control: `v` answers Main", 0, None, false),
        ("`v` outlasts the half-second deadline", 900, None, true),
        ("`v` refused", 0, Some("RPRT -11\n"), true),
        ("`v` answers an empty line", 0, Some("\n"), true),
    ];
    for (what, takes_ms, reply, sent) in cases {
        let mut s = Scene::two_receivers();
        s.stub.lock().unwrap().split_off_reply = Some("0\nMain\n");
        s.run_past_a_read_of_the_vfo();
        {
            let mut stub = s.stub.lock().unwrap();
            stub.v_takes_ms = takes_ms;
            stub.v_reply = reply;
        }
        s.split_seen("main", None);
        s.run_ms(4_000);
        let lines = s.lines();
        let (split, v) = (
            lines.iter().position(|l| l == "s"),
            lines.iter().position(|l| l == "v"),
        );
        assert!(
            split.is_some() && v > split,
            "{what}: scene: the split was read, then the receiver: {lines:?}"
        );
        assert_eq!(split_off_sent(&s), sent, "{what}: {:?}", s.writes());
    }
}

/// The receiver changed at the radio since Nexus last asked, and the radio transmits on the new
/// one: `v` and the split read agree with each other, but not with Nexus. That answer is not
/// taken on the way past (the dial on screen is still the other receiver's), so the split off
/// goes, as before, and the poll asks again behind it.
#[test]
fn split_off_goes_when_the_radio_names_a_receiver_nexus_has_not_seen_yet() {
    let mut s = Scene::two_receivers();
    s.run_past_a_read_of_the_vfo();
    s.press_at_the_radio(true);
    s.split_seen("main", None);
    s.run_ms(200);
    let lines = s.lines();
    let (split, v) = (
        lines.iter().position(|l| l == "s"),
        lines.iter().position(|l| l == "v"),
    );
    assert!(
        split.is_some() && v > split,
        "scene: the split was read, then the receiver: {lines:?}"
    );
    assert!(split_off_sent(&s), "S 0 sent: {:?}", s.writes());
}

/// The IC-9700's capability lines that decide the split off, verbatim (line ends aside) from
/// Hamlib 4.7.1, `rigctl -m 3081 -u`: its split reads natively, but `v` does not (`Can get VFO: N`).
const IC9700_CAPS: &str = "Caps dump for model: 3081\nModel name:\tIC-9700\n\
     Has targetable VFO: Y\nTargetable features: FREQ MODE SPECTRUM\n\
     Can set VFO:\tY\nCan get VFO:\tN\n\
     Can set Split Freq:\tY\nCan get Split Freq:\tY\n\
     Can set Split Mode:\tY\nCan get Split Mode:\tY\n\
     Can set Split VFO:\tY\nCan get Split VFO:\tY\n";

/// A radio whose split reads natively but whose selected receiver cannot be read (the IC-9700 on
/// Hamlib 4.7.1): nothing tells Nexus that the radio transmits where it listens, so the split off
/// goes, as before. (In satellite mode the IC-9700 reads split off and transmits on Sub.)
#[test]
fn split_off_goes_where_the_receiver_selected_cannot_be_read() {
    let mut s = Scene::two_receivers();
    s.stub.lock().unwrap().caps = Some(IC9700_CAPS);
    s.stub.lock().unwrap().split_off_reply = Some("0\nMain\n");
    s.state.vfo_read_native = None;
    s.state.split_detect = None;
    s.run_ms(4_000);
    assert_eq!(
        s.state.vfo_read_native,
        Some(false),
        "scene: the capabilities were read again: {:?}",
        s.lines()
    );
    s.clear();
    s.split_seen("main", None);
    s.run_ms(4_000);
    assert!(split_off_sent(&s), "S 0 sent: {:?}", s.writes());
}

/// A General with MAIN on 14.200 (an Extra's) and SUB on 14.250, as the radio has them.
fn a_general_with_main_outside() -> Scene {
    let mut s = Scene::two_receivers();
    s.engine.lock().unwrap().set_license_class("general");
    s.pick(14.200, "20m", "USB");
    {
        let mut radio = s.stub.lock().unwrap();
        radio.hz = [14_200_000, 14_250_000];
        radio.mode = ["USB".into(), "USB".into()];
    }
    s.run_past_a_read_of_the_vfo();
    s
}

fn allowed(s: &Scene) -> bool {
    s.engine.lock().unwrap().tx_allowed()
}

/// ⛔ SUB SELECTED, THE RADIO TRANSMITS ON MAIN. An IC-7610 behind Hamlib does, and nothing it
/// answers says so. At no moment after the press may the gate pass with MAIN outside the licence.
#[test]
fn on_sub_the_gate_never_opens_while_main_is_outside_the_licence() {
    let mut s = a_general_with_main_outside();
    s.press_at_the_radio(true);
    for _ in 0..500 {
        s.run_ms(20);
        assert!(!allowed(&s), "dial {}: {:?}", s.dial(), s.lines());
    }
    assert_eq!(s.dial(), 14_250_000, "scene: SUB is shown");
    let ptt = |on| s.engine.lock().unwrap().set_ptt(on);
    ptt(true);
    s.run_ms(1_000);
    assert!(!s.lines().iter().any(|l| l == "T 1"), "{:?}", s.lines());
}

/// ⛔ …NOR ON A STALE ANSWER. Hamlib keeps a dial for about a second, and the last poll ahead of the change
/// read SUB's dial under MAIN's name: a MAIN asked for at once is SUB's dial, inside the licence.
#[test]
fn a_main_answered_with_subs_dial_just_after_the_change_does_not_open_the_gate() {
    let mut s = a_general_with_main_outside();
    // What Hamlib answers for MAIN for the first second after SUB is named.
    s.stub.lock().unwrap().stale_main = Some(14_250_300);
    s.press_at_the_radio(true);
    while s.dial() != 14_250_000 {
        s.run_ms(20);
    }
    for _ in 0..50 {
        assert!(!allowed(&s), "{:?}", s.lines());
        s.run_ms(20);
    }
    s.stub.lock().unwrap().stale_main = None;
    for _ in 0..250 {
        assert!(!allowed(&s), "{:?}", s.lines());
        s.run_ms(20);
    }
    // CONTROL: a MAIN near SUB and inside is taken when it is read again, ahead of the next `v`.
    let mut s = a_general_with_main_outside();
    s.stub.lock().unwrap().hz[0] = 14_240_000;
    s.press_at_the_radio(true);
    while s.dial() != 14_250_000 {
        s.run_ms(20);
    }
    assert!(!allowed(&s), "scene: too near to be taken at once");
    s.run_ms(2_300);
    assert!(allowed(&s), "{:?}", s.lines());
}

/// ⛔ …NOR WHERE THE SHIFT THE RADIO STILL HOLDS PUTS MAIN. It kept minus 600 kHz and refused the
/// simplex Nexus shows: MAIN on 144.390 goes out on 143.790, outside the band, while SUB on 146.520
/// is legal either way. CONTROL: with the simplex taken, the same press keys.
#[test]
fn on_sub_the_gate_stays_shut_where_the_shift_the_radio_holds_puts_main_outside() {
    for refuses in [true, false] {
        for on_sub_first in [false, true] {
            let what = format!("refuses {refuses}, SUB pressed first {on_sub_first}");
            let mut s = Scene::two_receivers();
            let tune = |s: &mut Scene, mhz, shift| {
                let mut e = s.engine.lock().unwrap();
                e.repeater_tune(mhz, shift, 600_000, 0.0).unwrap();
                drop(e);
                s.run_ms(3_000);
            };
            tune(&mut s, 146.940, "minus");
            {
                let mut radio = s.stub.lock().unwrap();
                assert_eq!(radio.shift, "-", "scene: {what}");
                radio.refuses_shift = refuses;
                radio.hz[1] = 146_550_000;
            }
            if on_sub_first {
                s.stub.lock().unwrap().hz[0] = 144_390_000;
                s.press_at_the_radio(true);
                s.run_ms(5_000);
                tune(&mut s, 146.520, "simplex");
            } else {
                tune(&mut s, 144.390, "simplex");
                assert_eq!(allowed(&s), !refuses, "scene, on MAIN: {what}");
                s.stub.lock().unwrap().hz[1] = 146_520_000;
                s.press_at_the_radio(true);
            }
            s.run_ms(6_000);
            assert_eq!(s.radio().0, [144_390_000, 146_520_000], "scene: {what}");
            assert_eq!(s.dial(), 146_520_000, "scene, SUB is shown: {what}");
            let holds = s.stub.lock().unwrap().shift.clone();
            assert_eq!(holds, if refuses { "-" } else { "None" }, "scene: {what}");
            assert_eq!(allowed(&s), !refuses, "{what}");
            s.clear();
            s.engine.lock().unwrap().set_ptt(true);
            s.run_ms(2_000);
            let keyed = s.lines().iter().any(|l| l == "T 1");
            assert_eq!(keyed, !refuses, "{what}: {:?}", s.lines());
        }
    }
}

/// CONTROL: MAIN turned inside at the radio, the gate opens and a press keys.
#[test]
fn on_sub_with_main_inside_the_licence_a_press_keys() {
    let mut s = a_general_with_main_outside();
    s.press_at_the_radio(true);
    s.run_ms(5_000);
    s.stub.lock().unwrap().hz[0] = 14_240_000;
    s.run_ms(4_000);
    assert!(allowed(&s));
    s.clear();
    s.engine.lock().unwrap().set_ptt(true);
    s.run_ms(4_000);
    let lines = s.lines();
    assert!(lines.iter().any(|l| l == "T 1"), "{lines:?}");
    let key = lines.iter().position(|l| l == "T 1").unwrap();
    assert!(
        !lines[key..].iter().any(|l| l.contains("get_vfo_info")),
        "never asked with the radio keyed: {lines:?}"
    );
    assert!(
        !lines[..key].iter().any(|l| l.contains("get_vfo_info")),
        "nor between the press and the key: {lines:?}"
    );
}

/// ⛔ NEVER WITH A KEY DOWN OR DUE, whoever asks: an IC-7600 without CI-V command 25 is read by
/// pressing MAIN and then SUB again, and that under a carrier would move it.
#[test]
fn main_is_never_asked_for_with_a_key_down_or_due() {
    let keys: [(&str, Arm); 5] = [
        ("PTT held", |s| s.engine.lock().unwrap().set_ptt(true)),
        ("the radio keyed", |s| s.rig.keyed = true),
        ("something on the air", |s| {
            s.engine.lock().unwrap().app.set_transmitting(true)
        }),
        ("CW being sent", |s| {
            s.engine.lock().unwrap().send_cw("TEST")
        }),
        ("CONTROL: nothing", |_| {}),
    ];
    for (what, arm) in keys {
        let mut s = Scene::two_receivers();
        s.stub.lock().unwrap().hz[1] = 14_300_000;
        s.press_at_the_radio(true);
        s.run_ms(6_000);
        assert_eq!(s.dial(), 14_300_000, "scene: on SUB");
        s.engine.lock().unwrap().set_tx_enabled(true);
        arm(&mut s);
        s.clear();
        s.state
            .receiver_answered(&s.engine, &mut s.rig, ReceiverId::Sub, s.now);
        let asked = s.lines().iter().any(|l| l.contains("get_vfo_info"));
        assert_eq!(
            asked,
            what.starts_with("CONTROL"),
            "{what}: {:?}",
            s.lines()
        );
    }
}

/// A MAIN that cannot be read refuses, says so without the licence, and is not asked for ever.
#[test]
fn on_sub_a_main_that_cannot_be_read_refuses() {
    let mut s = a_general_with_main_outside();
    s.stub.lock().unwrap().other_unreadable = true;
    s.press_at_the_radio(true);
    s.run_ms(5_000);
    let told = s.engine.lock().unwrap().snapshot().radio.tx_other_dial;
    assert_eq!(
        told.map(|d| (d.receiver, d.mhz)),
        Some(("main".into(), None))
    );
    s.clear();
    s.run_ms(30_000);
    let asked = |s: &Scene| {
        let lines = s.lines();
        lines.iter().filter(|l| l.contains("get_vfo_info")).count()
    };
    assert!(asked(&s) <= 2, "asked {} times in 30 s", asked(&s));
}

/// Another radio (or a new connection) starts clean: what the last one said of SUB locks nothing.
#[test]
fn another_radio_is_not_locked_by_the_sub_of_the_last_one() {
    let mut s = a_general_with_main_outside();
    s.press_at_the_radio(true);
    s.run_ms(5_000);
    assert!(!allowed(&s), "scene: locked for MAIN");
    // What the loop does as it takes the other radio up, which has one receiver.
    s.stub.lock().unwrap().names = Some(("VFOA", "VFOB"));
    s.state.receiver.forget_radio();
    s.run_ms(20);
    assert!(allowed(&s));
    s.run_ms(7_000);
    assert!(allowed(&s), "{:?}", s.lines());
}

/// The split Nexus set is ended at the radio, SUB selected: MAIN transmits.
#[test]
fn a_split_ended_at_the_radio_shuts_the_gate_when_main_is_outside() {
    let mut s = a_general_with_main_outside();
    s.split_seen("main", Some(14.255));
    s.run_ms(5_000);
    s.stub.lock().unwrap().hz[1] = 14_255_000;
    s.press_at_the_radio(true);
    s.run_ms(5_000);
    assert!(allowed(&s), "control: the split stands: {:?}", s.lines());
    s.stub.lock().unwrap().split_on = false;
    s.run_ms(5_000);
    assert!(!allowed(&s), "{:?}", s.lines());
}

/// ⛔ A RADIO WITH ONE RECEIVER IS ASKED NOTHING NEW, in split or out of it, on A or on B. Nor is
/// one with two while MAIN is selected and no split stands.
#[test]
fn the_other_receiver_is_asked_only_where_the_radio_may_transmit_on_it() {
    let asked = |s: &Scene| s.lines().iter().any(|l| l.contains("get_vfo_info"));
    let mut one = Scene::new(Some(("VFOA", "VFOB")));
    one.run_ms(7_000);
    one.press_at_the_radio(true);
    one.run_ms(7_000);
    one.engine
        .lock()
        .unwrap()
        .request_operator_split(Some(14.255))
        .unwrap();
    one.run_ms(7_000);
    assert!(!asked(&one), "{:?}", one.lines());

    let mut two = Scene::two_receivers();
    two.run_ms(7_000);
    assert!(!asked(&two), "MAIN, no split: {:?}", two.lines());
    two.press_at_the_radio(true);
    two.run_ms(5_000);
    assert!(asked(&two), "control: SUB");
}

/// ⛔ MAIN TURNED OUTSIDE DURING AN OVER, SUB SELECTED. Nothing is read while keyed, and with one short
/// over behind another the three-second round never came: the next key went out on a MAIN nobody
/// had looked at. It is looked at as soon as the over ends, whatever its length.
#[test]
fn main_turned_during_an_over_is_seen_as_soon_as_it_ends() {
    for over_ms in [4_000, 4_600, 5_200, 5_800, 6_400] {
        let mut s = a_general_with_main_outside();
        s.stub.lock().unwrap().hz[0] = 14_240_000;
        s.press_at_the_radio(true);
        s.run_ms(8_000);
        assert!(allowed(&s), "scene: both inside: {:?}", s.lines());
        s.engine.lock().unwrap().set_ptt(true);
        s.run_ms(over_ms / 2);
        assert!(s.state.manual_ptt_applied, "scene: on the air");
        s.stub.lock().unwrap().hz[0] = 14_200_000;
        s.run_ms(over_ms / 2);
        s.engine.lock().unwrap().set_ptt(false);
        s.run_ms(1_000);
        assert!(!allowed(&s), "an over of {over_ms} ms: {:?}", s.lines());
    }
}

/// ⛔ THE LINK LOST AND BACK, THE SAME RADIO: at no moment does the lock MAIN put on open. The link
/// is given up on and taken up again as in the app: nothing answers for ten seconds.
#[test]
fn a_link_lost_and_back_does_not_open_the_gate() {
    let mut s = a_general_with_main_outside();
    s.press_at_the_radio(true);
    s.run_ms(5_000);
    assert!(!allowed(&s), "scene: locked for MAIN");
    let silent = |s: &Scene, on: bool| {
        let mut radio = s.stub.lock().unwrap();
        radio.dial_silent = on;
        radio.v_reply = on.then_some("RPRT -5\n");
        radio.other_unreadable = on;
    };
    silent(&s, true);
    s.run_ms(10_000);
    assert_eq!(s.state.cat_ok, Some(false), "scene: the link is given up");
    silent(&s, false);
    let mut unread = false;
    for _ in 0..2_000 {
        s.run_ms(20);
        assert!(!allowed(&s), "dial {}: {:?}", s.dial(), s.lines());
        unread |= s.engine.lock().unwrap().rig_receiver().is_none();
    }
    assert!(unread, "scene: the new link started with no receiver named");
    assert_eq!(s.state.cat_ok, Some(true), "scene: the link is back");
    // CONTROL: MAIN turned inside, it opens.
    s.stub.lock().unwrap().hz[0] = 14_240_000;
    s.run_ms(5_000);
    assert!(allowed(&s), "{:?}", s.lines());
}

/// Hamlib makes up a "VFOA" for an Icom whose answer it did not read. Under a retune that is no
/// other radio, and it does not open the lock.
#[test]
fn a_made_up_vfo_under_a_retune_does_not_open_the_gate() {
    let mut s = a_general_with_main_outside();
    s.press_at_the_radio(true);
    s.run_ms(5_000);
    s.stub.lock().unwrap().v_reply = Some("VFOA\n");
    s.pick(14.260, "20m", "USB");
    for _ in 0..500 {
        s.run_ms(20);
        assert!(!allowed(&s), "dial {}: {:?}", s.dial(), s.lines());
    }
}

/// ⛔ A SPLIT SET IN NEXUS, ITS TRANSMIT DIAL TURNED OUTSIDE AT THE RADIO, AND THEN SUB PRESSED: the
/// dial now shown is the one that transmits.
#[test]
fn a_split_dial_turned_outside_stays_locked_when_sub_is_pressed() {
    let mut s = a_general_with_main_outside();
    s.stub.lock().unwrap().hz[0] = 14_250_000;
    s.run_ms(3_000);
    s.split_seen("main", Some(14.262));
    s.run_ms(5_000);
    s.stub.lock().unwrap().hz[1] = 14_262_000;
    s.run_ms(4_000);
    assert!(
        allowed(&s),
        "control: the split as Nexus set it: {:?}",
        s.lines()
    );
    s.stub.lock().unwrap().hz[1] = 14_200_000;
    s.run_ms(4_000);
    assert!(!allowed(&s), "SUB was turned to 14.200");
    s.press_at_the_radio(true);
    for _ in 0..500 {
        s.run_ms(20);
        assert!(!allowed(&s), "dial {}: {:?}", s.dial(), s.lines());
    }
    assert_eq!(s.dial(), 14_200_000, "scene: SUB is shown");
}

/// The scene above as an IC-7600, which answers command 25 with `command_25`.
fn an_ic7600(command_25: Option<&'static str>) -> Scene {
    let mut s = a_general_with_main_outside();
    s.stub.lock().unwrap().command_25 = command_25;
    s.rig.set_hamlib_model(3063);
    s
}

/// ⛔ AN IC-7600 OR IC-7800 WITH NO COMMAND 25 IS NEVER MOVED. Hamlib reads its other receiver by
/// selecting it and going back, which the operator hears and sees. So MAIN is not read there, and
/// with SUB selected it keys only in split, where SUB transmits.
#[test]
fn a_radio_that_would_have_to_move_is_never_asked_for_its_other_receiver() {
    for (command_25, echoes) in [
        (Some(REFUSES_25), false),
        (Some(REFUSES_25), true),
        (None, false),
        (None, true),
    ] {
        let mut s = an_ic7600(command_25);
        s.stub.lock().unwrap().echoes = echoes;
        s.press_at_the_radio(true);
        for _ in 0..3_000 {
            s.run_ms(20);
            assert!(!allowed(&s), "dial {}", s.dial());
        }
        assert_eq!(s.dial(), 14_250_000, "scene: SUB is shown");
        let told = s.engine.lock().unwrap().snapshot().radio.tx_other_dial;
        assert_eq!(
            told.map(|d| (d.receiver, d.mhz)),
            Some(("main".into(), None)),
            "the lock says why"
        );
        let asked = s.lines();
        let asked = asked.iter().filter(|l| l.contains(":x25:x00:")).count();
        assert!((1..=4).contains(&asked), "asked {asked} times in a minute");
        // In split SUB transmits, the dial shown.
        s.stub.lock().unwrap().split_on = true;
        s.run_ms(4_000);
        assert!(allowed(&s), "{:?}", s.lines());
        s.stub.lock().unwrap().split_on = false;
        s.run_ms(4_000);
        assert!(!allowed(&s), "{:?}", s.lines());
        // A split set in Nexus from MAIN, and ended at the radio.
        s.press_at_the_radio(false);
        s.run_ms(4_000);
        s.split_seen("main", Some(14.262));
        s.run_ms(6_000);
        assert!(
            allowed(&s),
            "listening outside, sending inside: {:?}",
            s.lines()
        );
        s.stub.lock().unwrap().split_on = false;
        s.run_ms(4_000);
        assert!(!allowed(&s), "it transmits on 14.200 now: {:?}", s.lines());
        assert_eq!(s.stub.lock().unwrap().moved, 0, "the radio was moved");
    }
}

/// CONTROL: one that has it is read like an IC-7610, asked for the command once.
#[test]
fn an_ic7600_with_command_25_has_its_main_read() {
    for (echoes, times) in [(false, 1), (true, 2)] {
        let mut s = an_ic7600(Some(HAS_25));
        s.stub.lock().unwrap().echoes = echoes;
        s.press_at_the_radio(true);
        s.run_ms(8_000);
        let told = s.engine.lock().unwrap().snapshot().radio.tx_other_dial;
        assert_eq!(told.map(|d| d.mhz), Some(Some(14.2)), "echo {echoes}");
        s.stub.lock().unwrap().hz[0] = 14_240_000;
        s.run_ms(20_000);
        assert!(allowed(&s), "{:?}", s.lines());
        let asked = s.lines();
        let asked = asked.iter().filter(|l| l.contains(":x25:x00:")).count();
        assert_eq!(asked, times, "echo {echoes}: no more once it has said");
    }
}

// ---- The Moon steers the receiver, on a radio that names one ----------------------------------

const SKED: u64 = 50_190_000;
/// Another frequency on Sub, on the same band.
const SUB_SKED: u64 = 50_290_000;

/// 1500 Hz up; the second one from about there on, 1 Hz a second more.
fn moon_still(_: &str, _: Option<&str>, _: f64, _: i64) -> Option<(f64, Option<f64>)> {
    Some((3_000.0, None))
}
fn moon_moving(_: &str, _: Option<&str>, _: f64, unix: i64) -> Option<(f64, Option<f64>)> {
    // The scenes begin a thousand seconds into the clock; a pick asks for the figure of the real one.
    Some((1_000.0 + 2.0 * (unix % 3_600) as f64, None))
}

impl Scene {
    /// JT65 on 6 m on the first dial, with the second on [`SUB_SKED`], and a Doppler method picked.
    fn steered(
        names: (&'static str, &'static str),
        figures: tempo_app::engine::moon_steer::MoonFigures,
    ) -> Self {
        let mut s = Self::new(Some(names));
        s.stub.lock().unwrap().hz[1] = SUB_SKED;
        {
            let mut e = s.engine.lock().unwrap();
            e.set_operating_mode("digital", false);
            e.set_tier(Tier::Jt65);
            e.set_frequency(SKED as f64 / 1e6, "6m", "USB");
        }
        s.run_ms(10_000);
        assert_eq!((s.dial(), s.radio().0[0]), (SKED, SKED), "scene: on it");
        let constant = tempo_app::engine::moon_steer::MoonMethod::Constant;
        let picked = s
            .engine
            .lock()
            .unwrap()
            .moon_pick(Some(constant), "", figures);
        assert_eq!(picked, Ok(()), "scene");
        s.run_ms(5_000);
        s.assert_steered(0, SKED, "scene");
        s
    }

    /// The sked frequency is `sked`, and the radio's dial `side` stands the Moon's figure above it.
    fn assert_steered(&self, side: usize, sked: u64, what: &str) {
        assert_eq!(self.dial(), sked, "{what}: sked");
        let up = self.radio().0[side] as i64 - sked as i64;
        assert!((1_500..1_800).contains(&up), "{what}: {up} Hz above it");
        let says = self.engine.lock().unwrap().snapshot().radio.moon_steer;
        assert_eq!(says.unwrap().state, "follows", "{what}");
    }

    fn moon_none(&self) {
        let mut e = self.engine.lock().unwrap();
        e.moon_pick(None, "", moon_still).unwrap();
    }
}

/// While the steered dial was held against the sked frequency it looked like a retune waiting, all
/// the time: `v` went out more than once a second, and one lost answer walked the sked frequency and
/// the radio away by the figure at every step.
#[test]
fn a_radio_that_does_not_say_its_receiver_never_moves_the_sked() {
    for (figures, lost_ms) in [
        (moon_still as tempo_app::engine::moon_steer::MoonFigures, 0),
        (moon_moving, 0),
        (moon_moving, 20_000),
    ] {
        let mut s = Scene::steered(("Main", "Sub"), figures);
        s.clear();
        s.run_ms(12_000);
        let asked = s.lines().iter().filter(|l| *l == "v").count();
        // One answer lost, or none for a while.
        let names = s.stub.lock().unwrap().names.take();
        s.clear();
        while !s.lines().iter().any(|l| l == "v") {
            s.run_ms(20);
        }
        s.run_ms(lost_ms);
        s.stub.lock().unwrap().names = names;
        for _ in 0..30 {
            s.run_ms(500);
            assert_eq!(s.dial(), SKED);
        }
        s.assert_steered(0, SKED, "after it");
        assert_eq!(s.radio().0[1], SUB_SKED, "Sub is not touched");
        assert_eq!((s.shown().1, s.unsaid()), (0, 0), "nobody retuned");
        assert!(asked <= 5, "asked {asked} times in 12 s");
    }
}

/// Sub picked at the radio, a while later Main again. The Sub follows on its own frequency.
#[test]
fn the_other_receiver_picked_at_the_radio_and_back_leaves_both_skeds() {
    for figures in [
        moon_still as tempo_app::engine::moon_steer::MoonFigures,
        moon_moving,
    ] {
        let mut s = Scene::steered(("Main", "Sub"), figures);
        for lap in 0..3 {
            for (side, sked) in [(1, SUB_SKED), (0, SKED)] {
                s.press_at_the_radio(side == 1);
                s.run_ms(12_000);
                s.assert_steered(side, sked, &format!("lap {lap}, side {side}"));
            }
        }
    }
}

/// The wheel still turning for Main as Sub is picked at the radio, on a frequency nearer to it than
/// the Moon's figure: what is left of the spin is told from a step on Sub by where the radio is. The
/// same where the radio at first does not say which receiver it is on.
#[test]
fn a_spin_under_way_never_moves_a_receiver_nearer_than_the_figure() {
    // Steered, Main stands among the sked frequencies the spin goes through.
    for (sub, unsaid) in [
        (SKED - 1_000, false),
        (SKED + 1_500, false),
        (SKED + 1_500, true),
    ] {
        let what = format!("Sub on {sub}, unsaid {unsaid}");
        let mut s = Scene::steered(("Main", "Sub"), moon_still);
        s.stub.lock().unwrap().hz[1] = sub;
        let names = s.stub.lock().unwrap().names;
        for i in 1..=12 {
            if i == 3 {
                s.press_at_the_radio(true);
                s.stub.lock().unwrap().names = names.filter(|_| !unsaid);
            }
            s.tune_to(SKED + i * 100);
            s.run_ms(20);
            if s.unsaid() == 1 && s.stub.lock().unwrap().names.is_none() {
                // The slow poll says it, before the wheel's next step.
                s.stub.lock().unwrap().names = names;
                s.state.last_rig_poll = 0.0;
                s.run_ms(40);
                let on = s.engine.lock().unwrap().rig_receiver();
                assert_eq!(on, Some(ReceiverId::Sub), "premise");
            }
            s.run_ms(120);
        }
        assert_eq!(s.unsaid(), u32::from(unsaid), "premise");
        s.run_ms(5_000);
        s.assert_steered(1, sub, &what);
        // CONTROL: a step on Sub goes out.
        s.tune_to(sub + 100);
        s.run_ms(3_000);
        s.assert_steered(1, sub + 100, &format!("{what}: a step on Sub"));
    }
}

/// The A and B buttons in Nexus.
#[test]
fn nexuss_a_and_b_buttons_leave_each_vfo_its_sked() {
    for names in [("VFOA", "VFOB"), ("Main", "Sub")] {
        let mut s = Scene::steered(names, moon_moving);
        for lap in 0..3 {
            for (side, sked) in [(1, SUB_SKED), (0, SKED)] {
                s.engine.lock().unwrap().request_vfo(side == 1);
                s.run_ms(12_000);
                s.assert_steered(side, sked, &format!("{names:?}, lap {lap}, side {side}"));
            }
        }
        // None, and the other one is given back its own as it is picked.
        s.moon_none();
        s.run_ms(3_000);
        assert_eq!((s.dial(), s.radio().0[0]), (SKED, SKED), "{names:?}");
        s.engine.lock().unwrap().request_vfo(true);
        s.run_ms(12_000);
        assert_eq!(
            (s.dial(), s.radio().0[1]),
            (SUB_SKED, SUB_SKED),
            "{names:?}"
        );
    }
}

/// B made equal to A at the radio, a moment before it is selected: it stands for A's sked frequency
/// too, but for the hertz the Moon moved since. A keeps its own, and nothing of it adds up.
#[test]
fn a_vfo_made_equal_to_the_steered_one_stands_for_the_same_sked() {
    let mut s = Scene::steered(("VFOA", "VFOB"), moon_moving);
    {
        let mut stub = s.stub.lock().unwrap();
        stub.hz[1] = stub.hz[0];
    }
    for on_b in [true, false, true, false] {
        s.engine.lock().unwrap().request_vfo(on_b);
        s.run_ms(12_000);
        let sked = if on_b { s.dial() } else { SKED };
        assert!(sked.abs_diff(SKED) <= 2, "{sked}");
        s.assert_steered(usize::from(on_b), sked, &format!("on B: {on_b}"));
    }
}

/// A frequency tuned in Nexus and None picked, each at the moment the radio does not say which
/// receiver it is on: the first is dropped and said, as with None; the way back to the sked
/// frequency goes out once it has said it.
#[test]
fn a_retune_and_none_with_the_receiver_unsaid_leave_the_sked() {
    let mut s = Scene::steered(("Main", "Sub"), moon_moving);
    let names = s.stub.lock().unwrap().names.take();
    s.pick(50.195, "6m", "USB");
    s.run_ms(1_000);
    assert_eq!((s.dial(), s.unsaid()), (SKED, 1), "dropped, and said");
    s.stub.lock().unwrap().names = names;
    s.run_ms(12_000);
    s.assert_steered(0, SKED, "after it");
    // CONTROL: said, it goes out, steered.
    s.pick(50.195, "6m", "USB");
    s.run_ms(5_000);
    s.assert_steered(0, 50_195_000, "tuned");

    let names = s.stub.lock().unwrap().names.take();
    s.moon_none();
    s.run_ms(1_000);
    assert_eq!(s.dial(), 50_195_000);
    s.stub.lock().unwrap().names = names;
    s.run_ms(12_000);
    assert_eq!((s.dial(), s.radio().0[0]), (50_195_000, 50_195_000));
}

/// With None picked everything here goes by the dial, as it did before there was a Doppler method.
#[test]
fn with_none_picked_the_dial_asked_of_the_radio_is_the_dial() {
    let mut s = Scene::two_receivers();
    let same = |s: &Scene, what: &str| {
        let e = s.engine.lock().unwrap();
        assert_eq!(e.rig_dial_asked_hz(), e.settings().dial_hz(), "{what}");
    };
    same(&s, "at rest");
    s.pick(14.260, "20m", "USB");
    same(&s, "a retune waiting");
    s.run_ms(1_000);
    same(&s, "sent");
    s.press_at_the_radio(true);
    s.run_ms(5_000);
    same(&s, "on the other receiver");
    s.moon_none();
    same(&s, "None picked again");
}

/// The knob passed B's frequency while A was steered. None is picked, and later B: it is on its own.
#[test]
fn with_none_a_vfo_on_a_dial_the_knob_passed_is_on_its_own() {
    let mut s = Scene::steered(("VFOA", "VFOB"), moon_moving);
    for i in 1..=20 {
        s.stub.lock().unwrap().hz[0] = SKED + 2_000 + 100 * i;
        s.run_ms(200);
    }
    s.run_ms(3_000);
    s.moon_none();
    s.run_ms(3_000);
    s.pick(50.313, "6m", "USB");
    s.run_ms(3_000);
    let b = SKED + 3_000;
    s.stub.lock().unwrap().hz[1] = b;
    s.engine.lock().unwrap().request_vfo(true);
    s.run_ms(6_000);
    assert_eq!((s.dial(), s.radio().0[1]), (b, b));
}

/// The A and B buttons pressed at every moment between two writes: the VFO just selected keeps its
/// dial until it has been read, and is never written with the other one's.
#[test]
fn a_vfo_just_selected_is_never_written_with_the_other_ones_frequency() {
    for ptt_unread in [false, true] {
        let mut s = Scene::steered(("VFOA", "VFOB"), moon_moving);
        s.stub.lock().unwrap().ptt_unread = ptt_unread;
        s.state.reads_ptt = !ptt_unread;
        for moment in 0..55 {
            let on_b = moment % 2 == 0;
            s.clear();
            while !s.lines().iter().any(|l| l.starts_with("F ")) {
                s.run_ms(20);
            }
            // The buttons wait for the next slow poll: it is due `moment` ticks after the write.
            for _ in 0..moment {
                s.state.last_rig_poll = s.now;
                s.run_ms(20);
            }
            s.engine.lock().unwrap().request_vfo(on_b);
            s.state.last_rig_poll = 0.0;
            s.run_ms(4_000);
            let sked = if on_b { SUB_SKED } else { SKED };
            let what = format!("no PTT read {ptt_unread}, moment {moment}");
            assert_eq!(s.state.reads_ptt, !ptt_unread, "premise");
            assert_eq!(s.dial(), sked, "{what}");
            let up = s.radio().0[usize::from(on_b)] - sked;
            assert!((1_500..2_100).contains(&up), "{what}: {up} Hz above it");
        }
    }
}

/// …and a frequency tuned in Nexus before that reading goes to the VFO selected, as with None.
#[test]
fn a_frequency_tuned_just_after_b_was_picked_is_bs_new_sked() {
    let mut s = Scene::steered(("VFOA", "VFOB"), moon_still);
    s.engine.lock().unwrap().request_vfo(true);
    while s.state.vfo_select_unread.is_none() {
        s.run_ms(20);
    }
    s.pick(50.295, "6m", "USB");
    s.run_ms(4_000);
    s.assert_steered(1, 50_295_000, "tuned on B");
    assert_eq!(s.radio().0[0], SKED + 1_500, "A is left where it was");
}

/// Minutes of steering with everything an operator does in a random order, against a book kept
/// beside it: the knob, A and B, a frequency typed, answers missing, None and again.
#[test]
fn in_any_order_each_vfo_keeps_its_sked() {
    for seed in 1..=2 {
        let mut state = 0x9E37_79B9_7F4A_7C15 ^ (seed * 0x1234_5677);
        let mut below = |n: u64| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state >> 11) % n
        };
        let names = [("VFOA", "VFOB"), ("Main", "Sub")][seed as usize % 2];
        let mut s = Scene::steered(names, moon_moving);
        let (mut sked, mut on, mut did) = ([SKED, SUB_SKED], 0, Vec::new());
        for _ in 0..40 {
            let what = below(6);
            let some = below(15);
            did.push((what, some));
            match what {
                0 | 1 => {
                    for _ in 0..5 + some {
                        while s.state.moon_asked_ptt {
                            s.run_ms(20);
                        }
                        let was = s.radio().0[on];
                        let at = was / 100;
                        let to = 100 * if what == 0 { at + 1 } else { at - 1 };
                        s.stub.lock().unwrap().hz[on] = to;
                        sked[on] = sked[on] + to - was;
                        s.run_ms(200);
                    }
                }
                2 => {
                    on = 1 - on;
                    s.engine.lock().unwrap().request_vfo(on == 1);
                }
                3 => {
                    sked[on] += 500 * (1 + some);
                    s.tune_to(sked[on]);
                }
                4 => {
                    let names = s.stub.lock().unwrap().names.take();
                    s.run_ms(400 * some);
                    s.stub.lock().unwrap().names = names;
                    s.stub.lock().unwrap().dial_silent = true;
                    s.run_ms(200 * (some / 2));
                    s.stub.lock().unwrap().dial_silent = false;
                }
                _ => {
                    s.moon_none();
                    s.run_ms(4_000);
                    assert!(s.dial().abs_diff(sked[on]) <= 3, "{seed}, None: {did:?}");
                    let constant = tempo_app::engine::moon_steer::MoonMethod::Constant;
                    let mut e = s.engine.lock().unwrap();
                    e.moon_pick(Some(constant), "", moon_moving).unwrap();
                }
            }
            s.run_ms(6_000 + 200 * some);
            let figure = 500 + (s.now / 1e3) as u64 % 3_600;
            let (off, up) = (s.dial().abs_diff(sked[on]), s.radio().0[on] - s.dial());
            assert!(off <= 3, "{seed}: sked {off} Hz off: {did:?}");
            assert!(
                up.abs_diff(figure) <= 8,
                "{seed}: {up}, not {figure}: {did:?}"
            );
        }
    }
}
