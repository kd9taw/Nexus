//! The operator's voice in FreeDV through the real loop, in a build that may transmit it: a press,
//! 16 kHz from the microphone, the modem's frames, the CAT wire and the transmit audio. The modem is
//! the real one's state with a test answering in its place, once a tick.
use super::refused_key::{rigctld_on, Key};
use super::*;
use crate::freedv_proc::protocol::{TX_BEGIN, TX_END, TX_SPEECH};
use crate::freedv_proc::tests::answers::{die, serve, served_program, AIR, END};
use std::sync::atomic::{AtomicU64, Ordering::SeqCst};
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
    /// It is open and brings nothing.
    stuck: bool,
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
            stuck: false,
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
        if self.mic_open && !self.stuck {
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
    /// SPLIT put on at the radio: it transmits on VFO B, 14.241 in USB.
    split: bool,
    dial: u64,
    /// It refuses every mode write, and it leaves the question for its mode unanswered.
    refuses: bool,
    silent: bool,
    /// How long the radio takes to answer one question, in ms on the scene's clock: Hamlib asks an
    /// FTDX10 three for a mode, two for a dial, one after a key and one for a meter.
    answer: u64,
    /// How many meters it has answered, and how long it takes for one of them alone: which, and ms.
    meters: u64,
    odd: Option<(u64, u64)>,
    /// The scene's clock: the tick's beginning, and what the radio has added to it since.
    tick: Arc<AtomicU64>,
    began: f64,
    /// When the radio got the first key and the first unkey after it.
    on: Option<f64>,
    off: Option<f64>,
}

/// What Hamlib waits after it has sent an FTDX10 its key, in ms, before it asks (off the wire).
const AFTER_KEY: u64 = 55;

type Wire = Arc<Mutex<Vec<String>>>;

/// A rigctld in front of that radio.
fn rigctld_with_a_panel(tick: Arc<AtomicU64>) -> (String, Wire, Arc<Mutex<Panel>>) {
    use std::io::{BufRead, BufReader, Write};
    let listener = crate::stand_in::listen();
    let addr = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
    let wire = Arc::new(Mutex::new(vec![]));
    let panel = Arc::new(Mutex::new(Panel {
        mode: "USB".into(),
        keyed_in: vec![],
        split: false,
        dial: 14_236_000,
        refuses: false,
        silent: false,
        answer: 0,
        meters: 0,
        odd: None,
        tick,
        began: 0.0,
        on: None,
        off: None,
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
                    "f" => format!("{}\n", radio.dial),
                    "m" if radio.silent => "RPRT -5\n".into(),
                    "M" if radio.refuses => "RPRT -9\n".into(),
                    "m" => format!("{}\n2400\n", radio.mode),
                    "t" => "0\n".into(),
                    "s" if radio.split => "1\nVFOB\n".into(),
                    "i" if radio.split => "14241000\n".into(),
                    "S" => {
                        radio.split = word == "1";
                        "RPRT 0\n".into()
                    }
                    word_of @ ("F" | "M") => {
                        let asks = if word_of == "M" { 3 } else { 2 };
                        radio.takes(asks * radio.answer);
                        if word_of == "M" {
                            radio.mode = word.into();
                        } else if let Ok(hz) = word.parse::<f64>() {
                            radio.dial = hz as u64;
                        }
                        "RPRT 0\n".into()
                    }
                    "T" if word != "0" => {
                        let mode = match radio.split {
                            true => "USB on VFO B".to_string(),
                            false => radio.mode.clone(),
                        };
                        radio.keyed_in.push(mode);
                        let at = radio.now();
                        radio.on.get_or_insert(at);
                        if radio.answer > 0 {
                            radio.takes(AFTER_KEY + radio.answer);
                        }
                        "RPRT 0\n".into()
                    }
                    "T" => {
                        let at = radio.now();
                        if radio.on.is_some() {
                            radio.off.get_or_insert(at);
                        }
                        "RPRT 0\n".into()
                    }
                    "l" => {
                        radio.meters += 1;
                        let odd = radio.odd.filter(|(which, _)| *which == radio.meters);
                        radio.takes(odd.map_or(radio.answer, |(_, ms)| ms));
                        "0.1\n".into()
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

impl Panel {
    fn now(&self) -> f64 {
        self.began + self.tick.load(SeqCst) as f64
    }

    fn takes(&self, ms: u64) {
        self.tick.fetch_add(ms, SeqCst);
    }
}

impl Scene {
    /// A tick on that radio: the loop, the microphone and the hold all wait for its answers, on the
    /// scene's own clock, so how busy this computer is changes nothing.
    fn panel_tick(&mut self, panel: &Mutex<Panel>) {
        panel.lock().unwrap().began = self.now + 20.0 + self.late;
        self.tick();
        self.late = self.state.tick_ms.swap(0, SeqCst) as f64;
    }

    /// On a radio with a mode of its own, which Nexus has just put it in.
    fn with_a_panel(freedv: bool) -> (Self, Arc<Mutex<Panel>>) {
        let mut s = Self::new(Key::Accepts);
        s.eng(|e| {
            let mut set = e.settings().clone();
            set.pc_mic = true;
            e.apply_settings(set);
            e.select_freedv(freedv);
        });
        let (addr, wire, panel) = rigctld_with_a_panel(s.state.tick_ms.clone());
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

/// ⛔ A General on 3.800, where LSB would leave their segment: the radio's own word opens it at the
/// next read of its mode, and holds it for a whole over, before which DATA is written as before every
/// key. With the radio on LSB nothing keys, and a hand on it that Nexus has not read yet is taken back.
#[test]
fn at_an_edge_a_press_goes_by_the_mode_the_radio_reports() {
    let (mut s, panel) = Scene::with_a_panel(true);
    // The mode is read on every fourth poll, so three seconds apart.
    let a_read = (4.0 * RIG_POLL_MS / 20.0) as usize + 10;
    let refused = |s: &Scene| {
        let shown = s.eng(|e| e.snapshot().freedv_native.unwrap());
        shown.refusal == Some(tempo_app::freedv_native::FreedvTxRefusal::Licence)
    };
    s.eng(|e| {
        e.set_license_class("general");
        e.set_frequency(3.800, "80m", "USB");
    });
    s.tick();
    assert!(refused(&s), "the radio has not answered since");
    s.ticks(a_read);
    assert_eq!(panel.lock().unwrap().dial, 3_800_000, "premise");
    assert!(!refused(&s), "it is on USB");
    for unread in [false, true] {
        if unread {
            panel.lock().unwrap().mode = "LSB".into();
        }
        s.eng(|e| e.set_ptt(true));
        s.ticks(30);
        assert!(s.rig.keyed, "unread {unread}");
        s.ticks(120);
        assert!(s.rig.keyed, "the whole over, unread {unread}");
        s.release();
        s.ticks(60);
        assert!(!s.rig.keyed);
        let keyed_in = std::mem::take(&mut panel.lock().unwrap().keyed_in);
        assert_eq!(keyed_in, ["PKTUSB"], "unread {unread}");
    }
    panel.lock().unwrap().mode = "LSB".into();
    s.ticks(a_read);
    assert!(refused(&s), "the radio is on LSB");
    s.eng(|e| e.set_ptt(true));
    s.ticks(60);
    assert!(!s.rig.keyed && panel.lock().unwrap().keyed_in.is_empty());
    s.release();
    panel.lock().unwrap().mode = "PKTUSB".into();
    s.ticks(a_read);
    assert!(!refused(&s), "and back");
}

/// The edges of a General's segment that lie below 10 MHz, and a dial far from any.
const EDGES: [(f64, &str); 2] = [(3.800, "80m"), (7.175, "40m")];
const INSIDE: (f64, &str) = (14.236, "20m");

/// Ticks in which the radio's mode is read at least once.
const A_READ: usize = (4.0 * RIG_POLL_MS / 20.0) as usize + 10;

/// How RADEV2 is put on the air: PTT with the computer's microphone, or Tune.
const PRESSES: [(&str, Press); 2] = [
    ("PTT", |e, on| e.set_ptt(on)),
    ("Tune", |e, on| e.set_tune(on)),
];
type Press = fn(&mut Engine, bool);

impl Scene {
    fn refused(&self) -> bool {
        let shown = self.eng(|e| e.snapshot().freedv_native.unwrap());
        shown.refusal == Some(tempo_app::freedv_native::FreedvTxRefusal::Licence)
    }

    /// A General in RADEV2 on that dial, and the radio's mode read there.
    fn general_on(&mut self, (mhz, band): (f64, &str)) {
        self.eng(|e| {
            e.set_license_class("general");
            e.set_frequency(mhz, band, "USB");
        });
        self.ticks(2 * A_READ);
    }
}

/// ⛔ A Tune, too, goes out on USB after a hand put the radio on LSB and Nexus has not read it yet, with
/// a Tune power set and without.
#[test]
fn a_tune_right_after_a_hand_on_the_mode_goes_out_on_usb() {
    for edge in EDGES {
        for power in [None, Some(10)] {
            let (mut s, panel) = Scene::with_a_panel(true);
            s.eng(|e| {
                let mut set = e.settings().clone();
                set.tune_power_pct = power;
                e.apply_settings(set);
            });
            s.general_on(edge);
            panel.lock().unwrap().mode = "LSB".into();
            s.tick();
            assert!(!s.refused(), "{edge:?}: premise: not read yet");
            s.eng(|e| e.set_tune(true));
            s.ticks(30);
            assert!(s.rig.keyed, "{edge:?} {power:?}: premise: keyed");
            s.eng(|e| e.set_tune(false));
            s.ticks(30);
            assert!(!s.rig.keyed);
            let keyed_in = &panel.lock().unwrap().keyed_in;
            assert_eq!(*keyed_in, ["PKTUSB"], "{edge:?} {power:?}");
        }
    }
}

/// ⛔ Where the radio refuses RADEV2's mode, nothing says any more which side it sends on: the license is
/// judged on both, and nothing keys at an edge. Far from one it keys, as it always did.
#[test]
fn a_mode_the_radio_refuses_keys_nothing_at_an_edge() {
    for (what, press) in PRESSES {
        for place in [EDGES[0], EDGES[1], INSIDE] {
            let (mut s, panel) = Scene::with_a_panel(true);
            s.general_on(place);
            {
                let mut radio = panel.lock().unwrap();
                radio.mode = "LSB".into();
                radio.refuses = true;
            }
            s.tick();
            assert!(!s.refused(), "{place:?}: premise: not read yet");
            s.eng(|e| press(e, true));
            s.ticks(60);
            let keyed = !panel.lock().unwrap().keyed_in.is_empty();
            assert_eq!(keyed, place == INSIDE, "{what} {place:?}");
        }
    }
}

/// The same for a press that waited for its first word: the mode was taken at the press, and refused
/// when it is written again for the key.
#[test]
fn a_mode_refused_when_the_press_has_waited_keys_nothing_at_an_edge() {
    for place in [EDGES[0], INSIDE] {
        let (mut s, panel) = Scene::with_a_panel(true);
        s.general_on(place);
        s.voice = 0.0;
        s.eng(|e| e.set_ptt(true));
        s.ticks(75);
        assert!(
            !s.rig.keyed && !s.refused(),
            "premise: silence keys nothing"
        );
        {
            let mut radio = panel.lock().unwrap();
            radio.mode = "LSB".into();
            radio.refuses = true;
        }
        s.voice = VOICE;
        s.ticks(30);
        let keyed = !panel.lock().unwrap().keyed_in.is_empty();
        assert_eq!(keyed, place == INSIDE, "{place:?}");
    }
}

/// A radio that leaves the question for its mode unanswered has not said that it is still on USB.
#[test]
fn a_mode_read_without_an_answer_closes_the_edge_until_the_next() {
    let (mut s, panel) = Scene::with_a_panel(true);
    s.general_on(EDGES[0]);
    assert!(!s.refused(), "it is on USB");
    panel.lock().unwrap().silent = true;
    s.ticks(A_READ);
    assert!(s.refused(), "it does not say");
    panel.lock().unwrap().silent = false;
    s.ticks(A_READ);
    assert!(!s.refused(), "and back");
}

/// A radio behind OmniRig: what the rig file can do with its mode, and what it was keyed in.
struct Omni {
    mode: Mutex<crate::omnirig::OmniMode>,
    dial: AtomicU64,
    reads: bool,
    writes: bool,
    keyed: Mutex<bool>,
    keyed_in: Mutex<Vec<crate::omnirig::OmniMode>>,
}

struct OmniClient(Arc<Omni>);

impl crate::omnirig::OmniRigClient for OmniClient {
    fn status(&self) -> Result<(crate::omnirig::OmniStatus, String), crate::omnirig::OmniError> {
        Ok((crate::omnirig::OmniStatus::Online, String::new()))
    }
    fn freq_hz(&self) -> Result<u64, crate::omnirig::OmniError> {
        Ok(self.0.dial.load(SeqCst))
    }
    fn set_freq_hz(&self, hz: u64) -> Result<(), crate::omnirig::OmniError> {
        self.0.dial.store(hz, SeqCst);
        Ok(())
    }
    fn mode(&self) -> Result<Option<crate::omnirig::OmniMode>, crate::omnirig::OmniError> {
        Ok(self.0.reads.then(|| *self.0.mode.lock().unwrap()))
    }
    /// OmniRig drops a write its rig file has no command for, and says nothing.
    fn set_mode(&self, m: crate::omnirig::OmniMode) -> Result<(), crate::omnirig::OmniError> {
        if self.0.writes {
            *self.0.mode.lock().unwrap() = m;
        }
        Ok(())
    }
    fn ptt(&self) -> Result<bool, crate::omnirig::OmniError> {
        Ok(*self.0.keyed.lock().unwrap())
    }
    fn set_ptt(&self, on: bool) -> Result<(), crate::omnirig::OmniError> {
        if on && !std::mem::replace(&mut *self.0.keyed.lock().unwrap(), on) {
            let mode = *self.0.mode.lock().unwrap();
            self.0.keyed_in.lock().unwrap().push(mode);
        }
        *self.0.keyed.lock().unwrap() = on;
        Ok(())
    }
    fn split(&self) -> Result<bool, crate::omnirig::OmniError> {
        Ok(false)
    }
    fn set_split(&self, _: bool) -> Result<(), crate::omnirig::OmniError> {
        Ok(())
    }
}

/// ⛔ OmniRig answers for a radio whose rig file reads no mode with the last one Nexus sent, or "USB".
/// That is not the radio's word: a General's edge stays closed there, whatever the radio is in, for good.
/// Away from an edge nothing changes, and with a file that reads the mode the edge opens.
#[test]
fn an_omnirig_file_that_reads_no_mode_opens_no_edge() {
    use crate::omnirig::{OmniDaemon, OmniMode, OmniRigClient, RigSlot};
    let mut wrong = String::new();
    for (reads, writes) in [(true, true), (false, true), (false, false)] {
        for (what, press) in PRESSES {
            for place in [EDGES[0], EDGES[1], INSIDE] {
                let scene = format!("reads {reads}, writes {writes}, {what}, {place:?}");
                let radio = Arc::new(Omni {
                    mode: Mutex::new(OmniMode::SsbU),
                    dial: AtomicU64::new(14_236_000),
                    reads,
                    writes,
                    keyed: Mutex::new(false),
                    keyed_in: Mutex::new(vec![]),
                });
                let client = OmniClient(radio.clone());
                let daemon = OmniDaemon::start_with(
                    Box::new(move || Ok(Box::new(client) as Box<dyn OmniRigClient>)),
                    RigSlot::Rig1,
                    0,
                )
                .unwrap();
                let mut s = Scene::new(Key::Accepts);
                s.eng(|e| {
                    let mut set = e.settings().clone();
                    set.pc_mic = true;
                    e.apply_settings(set);
                });
                s.rig = Rig::rigctld(&format!("127.0.0.1:{}", daemon.local_addr().port()));
                s.state.rigctld_proc = Some(CatDaemon::Omni(daemon));
                s.state.last_mode.clear();
                s.general_on(place);
                let dial = (place.0 * 1e6_f64).round() as u64;
                assert_eq!(radio.dial.load(SeqCst), dial, "{scene}: premise");
                let open = !s.refused();
                if open != (reads || place == INSIDE) {
                    wrong += &format!("{scene}: with the radio on USB, open {open}\n");
                }
                // The operator's hand, and long enough for every read after it.
                *radio.mode.lock().unwrap() = OmniMode::SsbL;
                s.ticks(2 * A_READ);
                let open = !s.refused();
                s.eng(|e| press(e, true));
                s.ticks(60);
                let keyed_in = radio.keyed_in.lock().unwrap().clone();
                if (open, !keyed_in.is_empty()) != (place == INSIDE, place == INSIDE) {
                    wrong += &format!("{scene}: on LSB, open {open}, keyed in {keyed_in:?}\n");
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong}");
}

/// Nexus's own Icom link answers a mode read the radio left unanswered with the mode of before. That is
/// not the radio's word either, until the radio answers again.
#[test]
fn an_icom_that_leaves_its_mode_unanswered_closes_the_edge_until_it_answers() {
    let (daemon, rig, regs) = civ_daemon_rig_at(0x94, crate::civ::commands::IcomModel::Ic7300);
    let mut s = Scene::new(Key::Accepts);
    s.rig = rig;
    s.state.rigctld_proc = Some(CatDaemon::Native(daemon));
    s.state.last_mode.clear();
    s.state.rx_ranges_probed = true;
    s.state.tuner_probed = true;
    // A poll's reads are on a real clock here, and the mode may wait for a later one.
    let reaches = |s: &mut Scene, refused: bool| {
        (0..20).any(|_| {
            s.ticks(A_READ);
            s.refused() == refused
        })
    };
    s.general_on(EDGES[0]);
    assert!(reaches(&mut s, false), "it is on USB");
    assert_eq!(regs.lock().unwrap().main_hz, 3_800_000, "premise");
    regs.lock().unwrap().drop_mode_reads = u32::MAX;
    assert!(reaches(&mut s, true), "it does not say");
    regs.lock().unwrap().drop_mode_reads = 0;
    assert!(reaches(&mut s, false), "and back");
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

/// The mode costs no over on a slow radio: on the air from the key to the release, and the end signal
/// after it. That over plays further behind the microphone, and the release waits no longer for it:
/// what does not fit in [`RELEASE_TAIL_MS`] is cut.
#[test]
fn a_radio_slow_to_take_the_mode_gets_a_whole_over() {
    let (mut s, panel) = Scene::with_a_panel(true);
    panel.lock().unwrap().answer = 70;
    s.eng(|e| e.set_ptt(true));
    for _ in 0..60 {
        s.panel_tick(&panel);
    }
    panel.lock().unwrap().answer = 0;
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
    assert!(end > 90.0, "{end} ms of the end signal");
}

/// A press that waited more than a second for its first word, on a radio that takes `answer` ms a
/// question, and the tick that keyed. `then`: what every question takes from the key on.
fn a_late_key(answer: u64, then: u64, silent: bool) -> (Scene, Arc<Mutex<Panel>>) {
    a_late_key_behind(0, answer, then, silent)
}

/// The same with an amplifier TX delay of `amp` ms.
fn a_late_key_behind(amp: u32, answer: u64, then: u64, silent: bool) -> (Scene, Arc<Mutex<Panel>>) {
    let (mut s, panel) = Scene::with_a_panel(true);
    s.eng(|e| {
        let mut set = e.settings().clone();
        set.amp_tx_delay_ms = amp;
        e.apply_restored_settings(set);
    });
    s.voice = 0.0;
    s.eng(|e| e.set_ptt(true));
    s.ticks(75);
    assert!(!s.rig.keyed, "premise: silence keys nothing");
    panel.lock().unwrap().answer = answer;
    let waited = s.lines.len();
    s.voice = VOICE;
    for _ in 0..90 {
        s.panel_tick(&panel);
        if s.rig.keyed {
            break;
        }
    }
    assert!(s.rig.keyed, "{answer} ms: premise: keyed");
    let wrote = |l: &(f64, String)| l.1.starts_with("M PKTUSB");
    assert!(s.lines[waited..].iter().any(wrote), "{answer} ms: premise");
    panel.lock().unwrap().answer = then;
    s.mute = silent;
    (s, panel)
}

/// Mode and dial are written again in the tick that keys, no speech reaches the program meanwhile, and
/// that silence is the radio's. The over goes on to the release.
#[test]
fn a_press_that_waited_on_a_slow_radio_gets_a_whole_over() {
    for answer in [20, 40, 60, 100] {
        let (mut s, panel) = a_late_key(answer, answer, false);
        let from = s.now;
        while s.now < from + 1_500.0 {
            s.panel_tick(&panel);
        }
        let ended = s.eng(|e| e.snapshot().radio.pc_mic_ended);
        assert!(s.rig.keyed, "{answer} ms: {ended:?}");
        assert_eq!(s.up(from), None, "{answer} ms");
        panel.lock().unwrap().answer = 0;
        s.late = 0.0;
        let from = s.now;
        s.release();
        s.ticks(30);
        let off = s.up(from).expect("never unkeyed") - from;
        assert!(off <= RELEASE_TAIL_MS as f64, "{answer} ms: {off} ms");
        let end = at(&s.backend.played, level(END));
        assert!(
            (end - 120.0).abs() < 5.0,
            "{answer} ms: {end} ms of the end"
        );
    }
}

/// ⛔ A radio slower still: every piece of speech comes back after its moment, and nothing is sent. Such
/// an over ends by itself, with a word on the screen, and not only when the operator lets go. CONTROL:
/// one that is sent with holes goes on, also where an amplifier TX delay has its first word come late.
#[test]
fn an_over_that_sends_nothing_after_a_slow_key_ends_by_itself() {
    for (amp, answer, heard) in [
        (0, 120, true),
        (500, 120, true),
        (500, 135, true),
        (0, 130, false),
        (0, 135, false),
    ] {
        let (mut s, panel) = a_late_key_behind(amp, answer, answer, false);
        let from = s.now;
        while s.rig.keyed && s.now < from + 5_000.0 {
            s.panel_tick(&panel);
        }
        let sent = at(&s.backend.played, level(AIR));
        let ended = s.eng(|e| e.snapshot().radio.pc_mic_ended);
        let radio = panel.lock().unwrap();
        let up = radio.off.unwrap_or(s.now) - radio.on.expect("keyed");
        let what = format!("{answer} ms, amplifier {amp} ms: {sent} ms sent in {up}, {ended:?}");
        println!("{what}");
        assert_eq!(s.rig.keyed, heard, "{what}");
        assert_eq!(ended.is_none(), heard, "{what}");
        assert_eq!(sent > 1_000.0, heard, "{what}");
        assert!(heard || up <= 1_700.0, "{what}");
    }
}

/// ⛔ The same key with a program that has stopped answering, or a microphone that brings nothing: the
/// radio is on the air without speech for 770 ms at most in these scenes, from the key it got to the
/// unkey, also with answers of 400 ms after the key, and with an amplifier TX delay. A key that took
/// longer than PTT is held for is off on the first tick after it: that wait is given no allowance.
///
/// 770 ms is not the worst there is: one slow meter among quick ones takes longer, below.
#[test]
fn a_slow_key_without_speech_is_off_the_air_within_the_bound() {
    const HOLD: u64 = 350;
    for (answer, then, microphone) in [
        (60, 60, false),
        (60, 400, false),
        (100, 100, false),
        (100, 400, false),
        (135, 135, false),
        (135, 400, false),
        (135, 400, true),
        (140, 140, false),
        (140, 400, false),
        (400, 400, false),
        (400, 400, true),
    ] {
        for amp in [0, 500] {
            let (mut s, panel) = a_late_key_behind(amp, answer, then, !microphone);
            s.stuck = microphone;
            let from = s.now;
            while s.rig.keyed && s.now < from + 20_000.0 {
                s.panel_tick(&panel);
            }
            let what = format!(
                "{answer} ms, then {then} ms, the microphone: {microphone}, amplifier {amp} ms"
            );
            let radio = panel.lock().unwrap();
            let air = radio.off.expect(&what) - radio.on.expect(&what);
            // What Hamlib waits after the key, its question, a meter, and the loop's own 20 ms.
            let back = AFTER_KEY + 2 * answer + 20;
            let most = if back < HOLD { 770 } else { back };
            println!("{what}: {air:.0} ms on the air");
            assert!(air <= most as f64, "{what}: {air} ms");
        }
    }
}

/// ⛔ The same where one meter alone takes 400 ms, the second or third after such a key: 920 ms was the
/// most measured. This scene asks for a meter however little of PTT's hold is left; the program asks for
/// none then, so it also gives the allowance to keys of up to 270 ms a question, and 925 ms was the
/// most measured there.
#[test]
fn one_slow_meter_after_a_slow_key_keeps_the_radio_up_under_a_second() {
    for (answer, which) in [(100, 2), (100, 3), (135, 2), (135, 3)] {
        let (mut s, panel) = a_late_key(answer, answer, true);
        {
            let mut radio = panel.lock().unwrap();
            radio.odd = Some((radio.meters + which, 400));
        }
        let from = s.now;
        while s.rig.keyed && s.now < from + 20_000.0 {
            s.panel_tick(&panel);
        }
        let what = format!("{answer} ms, meter {which} after the key 400 ms");
        let radio = panel.lock().unwrap();
        let air = radio.off.expect(&what) - radio.on.expect(&what);
        println!("{what}: {air:.0} ms on the air");
        assert!(air <= 950.0, "{what}: {air} ms");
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

/// A build without the feature: the same press sends the radio nothing and the program nothing.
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

/// The operator's split 5 kHz up from RADEV2's scene, pressed as the cockpit does.
fn split_up(e: &mut Engine) {
    e.request_operator_split(Some(14.241)).unwrap();
}

impl Scene {
    /// The commands on the wire from line `from` on that change something: not the polls.
    fn set_from(&self, from: usize) -> Vec<&str> {
        let lines = self.lines[from..].iter().map(|(_, l)| l.as_str());
        lines
            .filter(|l| l.starts_with(|c: char| c.is_ascii_uppercase()))
            .collect()
    }

    /// Phone in USB on 14.236, split on, transmitting on 14.241.
    fn in_usb_with_split() -> Self {
        let mut s = Self::new(Key::Accepts);
        s.eng(|e| e.request_sideband_override(Some("USB")));
        s.ticks(60);
        s.eng(split_up);
        s.ticks(120);
        let set = s.set_from(0);
        for line in ["S 1 VFOB", "I 14241000", "X USB -1"] {
            assert!(set.contains(&line), "premise, {line}: {set:?}");
        }
        s
    }
}

/// ⛔ A split held when RADEV2 is picked ends with the pick, and the over goes out on the dial, in
/// DATA. Left on, the radio transmitted on VFO B, still in plain USB: its own microphone went out
/// while the panel said that RADEV2 was sending.
#[test]
fn picking_radev2_lets_go_of_a_held_split() {
    let mut s = Scene::in_usb_with_split();
    let from = s.lines.len();
    s.eng(|e| e.select_freedv(true));
    s.ticks(120);
    assert_eq!(s.eng(|e| e.split_tx_mhz()), None, "the screen shows it off");
    s.eng(|e| e.set_ptt(true));
    s.ticks(60);
    let set = s.set_from(from);
    let line = |l: &str| set.iter().position(|x| x.starts_with(l));
    let key = line("T 1").unwrap_or_else(|| panic!("keyed: {set:?}"));
    assert!(line("S 0").is_some_and(|off| off < key), "{set:?}");
    assert!(line("M PKTUSB").is_some_and(|m| m < key), "{set:?}");
    assert!(line("S 1").is_none() && line("X ").is_none(), "{set:?}");
    assert!(at(&s.backend.played, level(AIR)) > 200.0, "on the air");
}

/// ⛔ The same for a split put on with the radio's own key, where Nexus reads it ("Follow the radio's
/// split"): the license allowed the key, and the radio sent its own microphone on VFO B.
#[test]
fn picking_radev2_lets_go_of_a_split_put_on_at_the_radio() {
    let (mut s, panel) = Scene::with_a_panel(false);
    s.eng(|e| {
        let mut set = e.settings().clone();
        set.split_detect_enabled = true;
        e.apply_settings(set);
    });
    s.state.split_detect = Some(crate::baud_ladder::SplitDetect::Native);
    panel.lock().unwrap().split = true;
    s.ticks(600);
    let read = s.eng(|e| (e.tx_freq_verdict(), e.split_tx_mhz()));
    let split = tempo_app::engine::TxFreqVerdict::Split(14.241);
    assert_eq!(read, (split, None), "premise");
    s.eng(|e| e.select_freedv(true));
    s.ticks(200);
    s.eng(|e| e.set_ptt(true));
    s.ticks(60);
    assert_eq!(panel.lock().unwrap().keyed_in, ["PKTUSB"]);
    assert!(at(&s.backend.played, level(AIR)) > 200.0, "on the air");
}

/// With no split there is none to let go of: the pick sends no split off.
#[test]
fn picking_radev2_without_a_split_sends_none_off() {
    let mut s = Scene::new(Key::Accepts);
    s.eng(|e| e.request_sideband_override(Some("USB")));
    s.ticks(60);
    let from = s.lines.len();
    s.eng(|e| e.select_freedv(true));
    s.ticks(120);
    let set = s.set_from(from);
    assert!(set.iter().any(|l| l.starts_with("M PKTUSB")), "{set:?}");
    assert!(!set.iter().any(|l| l.starts_with("S ")), "{set:?}");
}

/// A split put on after RADEV2 stands: VFO B is put in DATA, and the over goes out there.
#[test]
fn a_split_put_on_in_radev2_stands_and_sends_radev2() {
    let mut s = Scene::new(Key::Accepts);
    let from = s.lines.len();
    s.eng(split_up);
    s.ticks(120);
    // The button pressed again where it is on already changes nothing.
    s.eng(|e| e.select_freedv(true));
    s.eng(|e| e.set_ptt(true));
    s.ticks(60);
    let set = s.set_from(from);
    assert_eq!(s.eng(|e| e.split_tx_mhz()), Some(14.241));
    let line = |l: &str| set.iter().position(|x| x.starts_with(l));
    assert!(line("X PKTUSB").is_some(), "{set:?}");
    assert!(line("X PKTUSB") < line("T 1"), "{set:?}");
    assert!(line("S 0").is_none() && s.rig.keyed, "{set:?}");
}

/// ⛔ What is on the air at the pick stays on the frequency it is on: the split goes off only when the
/// radio has stopped transmitting. A Tune goes on to its own end, and a voice over ends as at any pick.
#[test]
fn a_split_goes_off_only_after_what_is_on_the_air_at_the_pick() {
    let mut s = Scene::in_usb_with_split();
    let from = s.lines.len();
    s.eng(|e| e.set_tune(true));
    s.ticks(25);
    assert!(s.rig.keyed, "premise: the Tune is on the air");
    let picked = s.lines.len();
    s.eng(|e| e.select_freedv(true));
    s.ticks(50);
    assert!(s.rig.keyed, "the Tune goes on");
    let set = s.set_from(picked);
    assert!(set.is_empty(), "nothing goes to the keyed radio: {set:?}");
    s.eng(|e| e.set_tune(false));
    s.ticks(60);
    let set = s.set_from(from);
    let line = |l: &str| set.iter().position(|x| x.starts_with(l));
    assert!(
        line("T 0").is_some() && line("T 0") < line("S 0"),
        "{set:?}"
    );

    let mut s = Scene::in_usb_with_split();
    s.eng(|e| e.set_ptt(true));
    s.ticks(25);
    assert!(s.rig.keyed, "premise: the over is on the air");
    let picked = s.lines.len();
    s.eng(|e| e.select_freedv(true));
    s.ticks(60);
    let set = s.set_from(picked);
    let line = |l: &str| set.iter().position(|x| x.starts_with(l));
    assert!(
        line("T 0").is_some() && line("T 0") < line("S 0"),
        "{set:?}"
    );
    assert!(!s.rig.keyed);
}

/// ⛔ The same for an over keyed at the radio's own microphone, which reports the transmit frequency
/// for its dial: nothing is written into it, and Nexus stays on its dial.
#[test]
fn a_split_goes_off_only_after_an_over_keyed_at_the_radio() {
    let mut s = SplitScene::new(0);
    s.engine.lock().unwrap().set_operating_mode("phone", false);
    s.run(4);
    assert_eq!(s.split(), Some(14.027), "premise: the split stands");
    s.key(true);
    s.run(3);
    assert!(s.inferred_keyed(), "premise: taken as keyed");
    s.clear();
    s.engine.lock().unwrap().select_freedv(true);
    s.run(8);
    let sent = s.traffic();
    assert!(!sent.iter().any(|l| l.starts_with("S ")), "{sent:?}");
    assert!(!sent.iter().any(|l| l.starts_with("F ")), "{sent:?}");
    assert_eq!(s.dial_mhz(), 14.025);
    s.key(false);
    s.run(8);
    let sent = s.traffic();
    assert!(sent.iter().any(|l| l.starts_with("S 0")), "{sent:?}");
    assert_eq!((s.split(), s.dial_mhz()), (None, 14.025));
}
