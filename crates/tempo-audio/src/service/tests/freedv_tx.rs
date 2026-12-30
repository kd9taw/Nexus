//! The operator's voice in FreeDV through the real loop, in a build that may transmit it: a press,
//! 16 kHz from the microphone, the modem's frames, the CAT wire and the transmit audio. The modem is
//! the real one's state with a test answering in its place, once a tick.
use super::refused_key::{rigctld_on, Key};
use super::*;
use crate::freedv_proc::protocol::{TX_BEGIN, TX_END, TX_SPEECH};
use crate::freedv_proc::tests::answers::{die, serve, served_program, AIR, END};
use tempo_app::dto::PcMicCause;
use tempo_app::engine::freedv_tx::RELEASE_TAIL_MS;
use tempo_app::freedv_native::FreedvHelper;

const DEVICE: &str = "plughw:CARD=Headset,DEV=0";
const VOICE: f32 = 0.5;

struct Scene {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    wire: Wire,
    origin: Instant,
    now: f64,
    /// What the last tick took beside its 20 ms, on a radio that takes its time.
    late: f64,
    /// The microphone was open when the last tick began, and the level it hears.
    mic_open: bool,
    voice: f32,
    mute: bool,
    /// What the program was sent, but for the radio's audio.
    sent: Vec<(u8, Vec<u8>)>,
    /// Lines on the wire and samples played, per tick, with its time.
    lines: Vec<(f64, String)>,
}

fn level(s: i16) -> f32 {
    f32::from(s) / 32_768.0
}

/// How much of `audio` is at `level`, in ms. The filter rounds the corners of a step.
fn at(audio: &[f32], level: f32) -> f64 {
    let near = audio.iter().filter(|x| (**x - level).abs() < 0.03).count();
    near as f64 / 12.0
}

impl Scene {
    /// FreeDV picked on 20 m, TX on, the program ready.
    fn new(key: Key) -> Self {
        Self::build(key, true)
    }

    /// `transmits`: in a build that may.
    fn build(key: Key, transmits: bool) -> Self {
        let (addr, wire) = rigctld_on(key, 14_236_000);
        let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN52", 0)));
        {
            let mut e = engine.lock().unwrap();
            let mut s = e.settings().clone();
            s.pc_mic_device = DEVICE.into();
            e.apply_settings(s);
            e.set_license_class("extra");
            if transmits {
                e.build_freedv_transmit_for_test();
            }
            e.freedv_link().provide(true);
            e.set_operating_mode("phone", true);
            e.set_frequency(14.236, "20m", "USB");
        }
        let origin = Instant::now();
        let mut state = loop_state();
        state.mono_origin = Some(origin);
        let link = engine.lock().unwrap().freedv_link();
        let tap = state.rx_tap.freedv_audio();
        state.freedv = Some(crate::freedvrx::FreedvRx::with(link, tap, served_program));
        let mut s = Self {
            engine,
            state,
            backend: MockBackend::new(),
            rig: Rig::rigctld(&addr),
            wire,
            origin,
            now: -20.0,
            late: 0.0,
            mic_open: false,
            voice: VOICE,
            mute: false,
            sent: vec![],
            lines: vec![],
        };
        s.ticks(10);
        s.eng(|e| {
            e.select_freedv(true);
            e.set_tx_enabled_by_operator(true);
        });
        s.ticks(5);
        // The receive thread starts the program and says so in real time.
        let since = Instant::now();
        let ready = |e: &mut Engine| {
            let shown = e.snapshot().freedv_native.unwrap();
            shown.helper == FreedvHelper::Ready
        };
        while !s.eng(ready) || s.state.freedv.as_ref().unwrap().program().is_none() {
            assert!(since.elapsed() < Duration::from_secs(60), "never ready");
            std::thread::sleep(Duration::from_millis(5));
        }
        s.ticks(5);
        s
    }

    fn eng<T>(&self, act: impl FnOnce(&mut Engine) -> T) -> T {
        act(&mut self.engine.lock().unwrap())
    }

    fn tick(&mut self) {
        let ms = 20.0 + self.late;
        self.now += ms;
        let was_open = std::mem::replace(&mut self.mic_open, self.backend.pc_mic_open);
        if self.mic_open {
            // One opened at the end of the last tick heard nothing of it.
            let ms = if was_open { ms } else { 20.0 };
            let samples = f64::from(self.backend.pc_mic_rate) * ms / 1e3;
            self.backend
                .queue_pc_mic(vec![self.voice; samples as usize]);
        }
        let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
        let mut station = StationSinks::new();
        let before = self.wire.lock().unwrap().len();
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
        let new = self.wire.lock().unwrap()[before..].to_vec();
        self.lines.extend(new.into_iter().map(|l| (self.now, l)));
        if let Some(program) = self.state.freedv.as_ref().and_then(|f| f.program()) {
            let sent = serve(&program, self.mute);
            let ours = |kind| [TX_BEGIN, TX_SPEECH, TX_END].contains(&kind);
            self.sent.extend(sent.into_iter().filter(|(k, _)| ours(*k)));
        }
    }

    fn ticks(&mut self, n: usize) {
        for _ in 0..n {
            self.tick();
        }
    }

    fn program(&self) -> Arc<crate::freedv_proc::FreedvProc> {
        self.state.freedv.as_ref().unwrap().program().unwrap()
    }

    fn kinds(&self, kind: u8) -> usize {
        self.sent.iter().filter(|(k, _)| *k == kind).count()
    }

    fn release(&mut self) {
        let at = self.origin + Duration::from_secs_f64(self.now / 1e3);
        self.eng(|e| {
            e.release_pc_mic_at(at);
            e.set_ptt(false);
        });
    }

    /// Pressed, and on the air.
    fn keyed() -> Self {
        let mut s = Self::new(Key::Accepts);
        s.eng(|e| e.set_ptt(true));
        s.ticks(25);
        assert!(s.rig.keyed, "premise: keyed");
        assert!(
            at(&s.backend.played, level(AIR)) > 200.0,
            "premise: on the air"
        );
        s
    }

    /// The first `T 0` from `from` on.
    fn up(&self, from: f64) -> Option<f64> {
        let mut lines = self.lines.iter();
        lines
            .find(|(t, l)| *t > from && l == "T 0")
            .map(|(t, _)| *t)
    }

    fn keys(&self) -> Vec<&str> {
        let lines = self.lines.iter().map(|(_, l)| l.as_str());
        lines.filter(|l| *l == "T 1" || *l == "T 3").collect()
    }

    /// Unkeyed on the next tick, flushed, and nothing more for a second though PTT is held.
    fn off_at_once(&mut self, what: &str) {
        let (from, flushed) = (self.now, self.backend.flush_calls);
        let (played, keys) = (self.backend.played.len(), self.keys().len());
        self.tick();
        assert_eq!(self.up(from), Some(from + 20.0), "{what}: T 0 on that tick");
        assert!(!self.rig.keyed, "{what}");
        assert!(self.backend.flush_calls > flushed, "{what}: not flushed");
        self.ticks(50);
        assert_eq!(self.backend.played.len(), played, "{what}: more was played");
        assert_eq!(self.keys().len(), keys, "{what}: keyed again");
        assert!(!self.backend.pc_mic_open, "{what}: the microphone is open");
    }
}

/// A whole over, and the next one: the microphone at 16 kHz only while PTT is held, the callsign once,
/// DATA on the radio before the key, one key, the modem's audio and never the microphone's, the end
/// signal whole, and off within 300 ms of the release.
#[test]
fn an_over_from_the_press_to_the_end_signal() {
    let mut s = Scene::new(Key::Accepts);
    assert!(s.backend.pc_mic_calls.is_empty() && s.sent.is_empty());
    assert!(s.keys().is_empty() && s.backend.played.is_empty());
    for over in 1..=2 {
        let (from, heard) = (s.lines.len(), s.backend.played.len());
        let speech = s.kinds(TX_SPEECH);
        s.eng(|e| e.set_ptt(true));
        s.ticks(50);
        assert!(s.rig.keyed && s.backend.pc_mic_rate == 16_000);
        let released = s.now;
        s.release();
        s.ticks(30);
        let up = s.up(released).expect("never unkeyed");
        assert!(
            up - released <= RELEASE_TAIL_MS as f64,
            "{} ms",
            up - released
        );
        assert!(!s.rig.keyed && !s.backend.pc_mic_open);

        let speech = s.kinds(TX_SPEECH) - speech;
        assert!(speech >= 22, "{speech} pieces in a second");
        assert_eq!((s.kinds(TX_BEGIN), s.kinds(TX_END)), (over, over));
        let air = &s.backend.played[heard..];
        let (voice, end) = (at(air, level(AIR)), at(air, level(END)));
        assert!((voice - speech as f64 * 40.0).abs() < 15.0, "{voice} ms");
        assert!((end - 120.0).abs() < 5.0, "{end} ms of the end signal");
        assert!(at(air, VOICE) < 2.0, "the microphone went out as it is");

        let lines: Vec<&str> = s.lines[from..].iter().map(|(_, l)| l.as_str()).collect();
        let keys = lines.iter().filter(|l| l.starts_with("T ") && **l != "T 0");
        assert_eq!(keys.count(), 1, "one key: {lines:?}");
    }
    assert!(s.sent.iter().all(|(k, p)| *k != TX_BEGIN || p == b"W9XYZ"));
    let lines: Vec<&str> = s.lines.iter().map(|(_, l)| l.as_str()).collect();
    let data = lines.iter().position(|l| l.starts_with("M PKTUSB"));
    let key = lines.iter().position(|l| *l == "T 1");
    assert!(
        data.is_some() && data < key,
        "DATA, then the key: {lines:?}"
    );
}

/// ⛔ Every stop unkeys on the next tick of the loop, while speaking, in the release, and with a
/// program that has stopped answering, and none of them plays the end signal. The program is told that
/// its over is over, unless it is gone.
#[test]
fn every_stop_unkeys_on_that_tick_whatever_the_program_does() {
    type Do = fn(&mut Scene);
    let stops: [(&str, Do); 9] = [
        ("Stop TX, Esc", |s| s.eng(|e| e.halt_tx())),
        ("TX Off", |s| s.eng(|e| e.set_tx_enabled(false))),
        ("the watchdog", |s| {
            s.eng(|e| e.trip_tx_watchdog_for_test());
        }),
        ("FreeDV left", |s| s.eng(|e| e.select_freedv(false))),
        ("CW", |s| s.eng(|e| e.set_operating_mode("cw", false))),
        ("a radio handoff", |s| s.state.handoff_deferred = true),
        ("the microphone is gone", |s| {
            s.backend.pc_mic_lost = Some("unplugged".into())
        }),
        ("the program is gone", |s| die(&s.program(), false)),
        ("and another in its place", |s| die(&s.program(), true)),
    ];
    for (what, stop) in stops {
        for (when, before) in [
            ("speaking", (|_| ()) as Do),
            ("in the release", Scene::release),
            ("the program silent", |s| {
                s.mute = true;
                s.ticks(5);
            }),
        ] {
            let mut s = Scene::keyed();
            before(&mut s);
            stop(&mut s);
            s.off_at_once(&format!("{what}, {when}"));
            assert!(at(&s.backend.played, level(END)) < 1.0, "{what}, {when}");
            if !what.contains("program") && !what.contains("another") && what != "FreeDV left" {
                assert_eq!(s.kinds(TX_END), 1, "{what}, {when}: the program goes on");
            }
        }
    }
}

/// ⛔ A program that stops answering: off the air 300 ms after its last audio, and what is left of the
/// queue goes with it. The station's own answer to it is the end of the over, not of TX.
#[test]
fn a_silent_program_ends_the_over() {
    let mut s = Scene::keyed();
    let (from, played) = (s.now, s.backend.played.len());
    s.mute = true;
    s.ticks(50);
    let after = s.up(from).expect("never unkeyed") - from;
    assert!((280.0..=380.0).contains(&after), "{after} ms");
    // What it had said plays out, and then silence until the gap ends the over.
    let more = &s.backend.played[played..];
    let said = more.iter().take_while(|x| **x != 0.0).count();
    // The lead every over plays behind, the piece it had just answered, and one tick.
    let held = tempo_app::mic::FREEDV.lead_in_ms + 40 + 20;
    assert!(said as u64 <= 12 * held, "{said} samples played after it");
    assert!(more[said..].iter().all(|x| *x == 0.0), "and then silence");
    let (on, cause) = s.eng(|e| (e.tx_enabled(), e.snapshot().radio.pc_mic_ended));
    assert!(on);
    assert_eq!(cause.map(|c| c.cause), Some(PcMicCause::Interrupted));
}

/// A release with a program that never answers it: off at the deadline.
#[test]
fn a_release_without_the_end_signal_ends_at_the_deadline() {
    let mut s = Scene::keyed();
    s.mute = true;
    let from = s.now;
    s.release();
    s.ticks(30);
    let after = s.up(from).expect("never unkeyed") - from;
    assert!(after <= RELEASE_TAIL_MS as f64, "{after} ms");
}

/// A press again in the release cuts it: the old over's audio is not in the new one, which has its own
/// key, its own callsign and its own end.
#[test]
fn a_press_in_the_release_is_a_new_over() {
    let mut s = Scene::keyed();
    s.release();
    s.tick();
    s.eng(|e| e.set_ptt(true));
    s.off_then_on();
    s.release();
    s.ticks(30);
    assert!(!s.rig.keyed);
    assert_eq!((s.kinds(TX_BEGIN), s.kinds(TX_END)), (2, 2));
    let end = at(&s.backend.played, level(END));
    assert!(
        (end - 120.0).abs() < 5.0,
        "one end signal, the new over's: {end}"
    );
}

impl Scene {
    fn off_then_on(&mut self) {
        let (from, keys) = (self.now, self.keys().len());
        self.ticks(25);
        assert_eq!(self.up(from), Some(from + 20.0));
        assert_eq!(self.keys().len(), keys + 1);
        assert!(self.rig.keyed);
    }
}

/// ⛔ A radio that refuses the key gets no audio and no second try, and the program's over ends.
#[test]
fn a_refused_key_plays_nothing() {
    let mut s = Scene::new(Key::Refuses);
    s.eng(|e| e.set_ptt(true));
    s.ticks(50);
    assert_eq!(s.keys().len(), 1);
    assert!(s.backend.played.is_empty() && !s.rig.keyed);
    assert_eq!((s.kinds(TX_BEGIN), s.kinds(TX_END)), (1, 1));
}

/// A transmit audio output that will not open keys nothing, as for the microphone.
#[test]
fn an_output_that_will_not_open_keys_nothing() {
    let mut s = Scene::new(Key::Accepts);
    s.backend.tx_open_error = Some("busy".into());
    s.eng(|e| e.set_ptt(true));
    s.ticks(50);
    assert!(s.keys().is_empty() && s.backend.played.is_empty());
}

/// A radio with a mode of its own, and the modes it was in at each key.
struct Panel {
    mode: String,
    keyed_in: Vec<String>,
    /// How long it takes over its dial or its mode.
    slow: Duration,
}

type Wire = Arc<Mutex<Vec<String>>>;

/// A rigctld in front of that radio.
fn rigctld_with_a_panel() -> (String, Wire, Arc<Mutex<Panel>>) {
    use std::io::{BufRead, BufReader, Write};
    let listener = crate::stand_in::listen();
    let addr = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
    let wire = Arc::new(Mutex::new(vec![]));
    let panel = Arc::new(Mutex::new(Panel {
        mode: "USB".into(),
        keyed_in: vec![],
        slow: Duration::ZERO,
    }));
    let (log, radio) = (wire.clone(), panel.clone());
    std::thread::spawn(move || {
        for mut stream in listener.incoming().map_while(Result::ok) {
            let reader = BufReader::new(stream.try_clone().unwrap());
            for line in reader.lines().map_while(Result::ok) {
                let mut radio = radio.lock().unwrap();
                log.lock().unwrap().push(line.clone());
                let word = line.split(' ').nth(1).unwrap_or_default();
                let reply = match line.split(' ').next().unwrap_or_default() {
                    "f" => "14236000\n".into(),
                    "m" => format!("{}\n2400\n", radio.mode),
                    "t" => "0\n".into(),
                    word_of @ ("F" | "M") => {
                        std::thread::sleep(radio.slow);
                        if word_of == "M" {
                            radio.mode = word.into();
                        }
                        "RPRT 0\n".into()
                    }
                    "T" if word != "0" => {
                        let mode = radio.mode.clone();
                        radio.keyed_in.push(mode);
                        "RPRT 0\n".into()
                    }
                    _ => "RPRT 0\n".to_string(),
                };
                if stream.write_all(reply.as_bytes()).is_err() {
                    break;
                }
            }
        }
    });
    (addr, wire, panel)
}

impl Scene {
    /// On a radio with a mode of its own, which Nexus has just put it in.
    fn with_a_panel(freedv: bool) -> (Self, Arc<Mutex<Panel>>) {
        let mut s = Self::new(Key::Accepts);
        s.eng(|e| {
            let mut set = e.settings().clone();
            set.pc_mic = true;
            e.apply_settings(set);
            e.select_freedv(freedv);
        });
        let (addr, wire, panel) = rigctld_with_a_panel();
        s.rig = Rig::rigctld(&addr);
        s.wire = wire;
        s.state.last_mode.clear();
        s.ticks(400);
        let mode = panel.lock().unwrap().mode.clone();
        assert_eq!(mode, if freedv { "PKTUSB" } else { "USB" }, "premise");
        (s, panel)
    }
}

/// ⛔ The radio's own mode key takes no FreeDV over out of DATA, where the radio may send its own
/// microphone: DATA is written before every key, however short or long ago the hand was there.
#[test]
fn a_mode_picked_at_the_radio_is_taken_back_before_the_key() {
    let (mut s, panel) = Scene::with_a_panel(true);
    for hand in ["USB", "LSB", "FM"] {
        for ticks in [5, 600] {
            panel.lock().unwrap().mode = hand.into();
            s.ticks(ticks);
            let from = s.lines.len();
            s.eng(|e| e.set_ptt(true));
            s.ticks(30);
            assert!(s.rig.keyed, "{hand}, {ticks} ticks: premise: keyed");
            let keyed_in = std::mem::take(&mut panel.lock().unwrap().keyed_in);
            assert_eq!(keyed_in, ["PKTUSB"], "{hand}, {ticks} ticks");
            let lines: Vec<&str> = s.lines[from..].iter().map(|(_, l)| l.as_str()).collect();
            let key = lines.iter().position(|l| *l == "T 1").unwrap();
            let set = |l: &&str| l.starts_with("M ") || l.starts_with("F ");
            assert!(!lines[key..].iter().any(set), "in the over: {lines:?}");
            s.release();
            s.ticks(30);
            assert!(!s.rig.keyed);
        }
    }
}

/// Plain voice from the computer microphone: a mode picked at the radio stands, as it always did.
#[test]
fn a_mode_picked_at_the_radio_stands_for_plain_voice() {
    let (mut s, panel) = Scene::with_a_panel(false);
    panel.lock().unwrap().mode = "LSB".into();
    s.ticks(600);
    let from = s.lines.len();
    s.eng(|e| e.set_ptt(true));
    s.ticks(30);
    assert!(s.rig.keyed, "premise: keyed");
    assert_eq!(panel.lock().unwrap().keyed_in, ["LSB"]);
    let set = |l: &&(f64, String)| l.1.starts_with("M ") || l.1.starts_with("F ");
    assert_eq!(s.lines[from..].iter().find(set), None);
}

/// The same for a press that waited, its microphone muted, while the hand was at the radio.
#[test]
fn a_mode_picked_while_the_press_waits_is_taken_back_too() {
    let (mut s, panel) = Scene::with_a_panel(true);
    s.voice = 0.0;
    s.eng(|e| e.set_ptt(true));
    s.ticks(75);
    assert!(!s.rig.keyed, "premise: silence keys nothing");
    panel.lock().unwrap().mode = "USB".into();
    s.voice = VOICE;
    s.ticks(30);
    assert!(s.rig.keyed);
    assert_eq!(panel.lock().unwrap().keyed_in, ["PKTUSB"]);
}

/// The mode costs no over on a slow radio, 200 ms for each command of its dial and mode: on the air
/// from the key to the release, and the end signal whole.
#[test]
fn a_radio_slow_to_take_the_mode_gets_a_whole_over() {
    let (mut s, panel) = Scene::with_a_panel(true);
    panel.lock().unwrap().slow = Duration::from_millis(200);
    s.eng(|e| e.set_ptt(true));
    for _ in 0..60 {
        let began = Instant::now();
        s.tick();
        s.late = began.elapsed().as_secs_f64() * 1e3;
    }
    s.late = 0.0;
    assert!(
        s.rig.keyed,
        "{:?}",
        s.eng(|e| e.snapshot().radio.pc_mic_ended)
    );
    let from = s.now;
    s.release();
    s.ticks(30);
    let off = s.up(from).expect("never unkeyed") - from;
    assert!(off <= RELEASE_TAIL_MS as f64, "{off} ms");
    let end = at(&s.backend.played, level(END));
    assert!((end - 120.0).abs() < 5.0, "{end} ms of the end signal");
}

/// The same for a press that waited more than a second for its first word: mode and dial are written
/// again in the tick that keys, no speech reaches the program meanwhile, and that silence is the
/// loop's own. The over goes on to the release. With a program that is silent it does not.
#[test]
fn a_press_that_waited_on_a_slow_radio_gets_a_whole_over() {
    for (slow, mute) in [(100, false), (150, false), (200, false), (200, true)] {
        let what = format!("{slow} ms a command, silent program: {mute}");
        let (mut s, panel) = Scene::with_a_panel(true);
        panel.lock().unwrap().slow = Duration::from_millis(slow);
        let run = |s: &mut Scene, until: &dyn Fn(&Scene) -> bool| {
            for _ in 0..90 {
                let began = Instant::now();
                s.tick();
                s.late = began.elapsed().as_secs_f64() * 1e3;
                if until(s) {
                    break;
                }
            }
        };
        s.voice = 0.0;
        s.eng(|e| e.set_ptt(true));
        s.ticks(75);
        assert!(!s.rig.keyed, "{what}: premise: silence keys nothing");
        let waited = s.lines.len();
        s.voice = VOICE;
        run(&mut s, &|s| s.rig.keyed);
        assert!(s.rig.keyed, "{what}: premise: keyed");
        let wrote = |l: &(f64, String)| l.1.starts_with("M PKTUSB");
        assert!(s.lines[waited..].iter().any(wrote), "{what}: premise");
        let from = s.now;
        s.mute = mute;
        run(&mut s, &|s| s.now > from + s.late + 1_500.0);
        s.late = 0.0;
        let ended = s.eng(|e| e.snapshot().radio.pc_mic_ended);
        if mute {
            let off = s.up(from).expect("never unkeyed") - from;
            let most = 2.0 * slow as f64 + 400.0 + 40.0;
            assert!(off <= most, "{what}: off after {off} ms");
            continue;
        }
        assert!(s.rig.keyed, "{what}: {ended:?}");
        assert_eq!(s.up(from), None, "{what}");
        let from = s.now;
        s.release();
        s.ticks(30);
        let off = s.up(from).expect("never unkeyed") - from;
        assert!(off <= RELEASE_TAIL_MS as f64, "{what}: {off} ms");
        let end = at(&s.backend.played, level(END));
        assert!((end - 120.0).abs() < 5.0, "{what}: {end} ms of the end");
    }
}

/// The data key, `T 3`, on a radio set to take its transmit audio from the rear, and only there.
#[test]
fn a_rear_data_radio_gets_the_data_key() {
    for (mode, key) in [(PttMode::Cat, "T 1"), (PttMode::CatData, "T 3")] {
        let mut s = Scene::new(Key::Accepts);
        let (addr, wire) = rigctld_on(Key::Accepts, 14_236_000);
        s.rig = Rig::with_control(Some(addr), mode);
        s.wire = wire;
        s.ticks(5);
        s.eng(|e| e.set_ptt(true));
        s.ticks(25);
        assert_eq!(s.keys(), [key]);
        s.eng(|e| e.halt_tx());
        s.off_at_once(key);
    }
}

/// Every build anyone has: the same press sends the radio nothing and the program nothing.
#[test]
fn without_the_feature_a_press_does_nothing() {
    let mut s = Scene::build(Key::Accepts, false);
    if s.eng(|e| e.freedv_transmits()) {
        return; // built with it
    }
    s.eng(|e| e.set_ptt(true));
    s.ticks(50);
    assert!(s.keys().is_empty() && s.sent.is_empty() && s.backend.played.is_empty());
    assert!(s.backend.pc_mic_calls.is_empty());
}
