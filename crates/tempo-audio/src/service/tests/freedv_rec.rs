//! REC through the real loop and into the file: with RADEV2 on, the voice that comes out of the radio's
//! audio and not that audio, and in every other mode the radio's audio as ever.
use super::*;
use crate::freedv_proc::tests::answers::{serve_station, served_program};
use std::path::PathBuf;
use tempo_app::freedv_native::FreedvHelper;

/// What the radio gives in 20 ms, at 12 kHz.
const TICK: usize = 240;
/// The level of the radio's own audio, and that of the voice, at their peaks.
const RADIO: f32 = 0.1;
const VOICE: f32 = 0.5;

fn radio(n: usize) -> Vec<f32> {
    (0..TICK)
        .map(|i| ((n * TICK + i) as f32 * 0.03).sin() * RADIO)
        .collect()
}

struct Scene {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    file: PathBuf,
    /// The card as the receivers beside the loop hear it.
    card: crate::rxtap::RxSource,
    due: Instant,
    /// What the card gave on each tick of the recording.
    gave: Vec<f32>,
    /// A station is there.
    station: bool,
    /// Samples of its voice so far, at 48 kHz.
    said: usize,
}

impl Scene {
    fn new(name: &str) -> Self {
        let (addr, _port, _wire) = mock_logging_rigctld();
        let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
        {
            let mut e = engine.lock().unwrap();
            e.set_license_class("extra");
            e.freedv_link().provide(true);
            e.set_operating_mode("phone", false);
            // Where the stand-in radio is: another frequency is another station.
            e.set_frequency(14.250, "20m", "USB");
        }
        let mut state = loop_state_for(&engine);
        let ring = Arc::new(crate::monitor::SpscRing::new(64));
        state.rx_tap.publish_card(ring, 12_000);
        let card = state.rx_tap.current().unwrap();
        let link = engine.lock().unwrap().freedv_link();
        let audio = state.rx_tap.freedv_audio();
        state.freedv = Some(crate::freedvrx::FreedvRx::with(link, audio, served_program));
        let file = format!("nexus-radev2-rec-{name}-{}.wav", std::process::id());
        Scene {
            engine,
            state,
            backend: MockBackend::new(),
            rig: Rig::rigctld(&addr),
            file: std::env::temp_dir().join(file),
            card,
            due: Instant::now(),
            gave: vec![],
            station: false,
            said: 0,
        }
    }

    fn eng<T>(&self, act: impl FnOnce(&mut Engine) -> T) -> T {
        act(&mut self.engine.lock().unwrap())
    }

    /// 20 ms, by the clock: the receive thread has its own.
    fn tick(&mut self) {
        let audio = radio(self.gave.len() / TICK);
        self.state.rx_tap.publish_audio(&self.card, &audio);
        if self.state.qso_recording.is_some() {
            self.gave.extend_from_slice(&audio);
        }
        self.backend.queue_capture(audio);
        let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
        self.state
            .step(
                &self.engine,
                &mut self.backend,
                &mut self.rig,
                &sinks,
                now_unix_ms(),
                &mut ra,
                &mut rr,
                &mut StationSinks::new(),
            )
            .unwrap();
        if let Some(program) = self.state.freedv.as_ref().and_then(|f| f.program()) {
            // 1 kHz, 40 whole cycles in a piece.
            let tone = |n: usize| (n as f32 * std::f32::consts::TAU / 48.0).sin();
            let voice: Vec<i16> = (0..1_920)
                .map(|n| (tone(n) * VOICE * 32_768.0) as i16)
                .collect();
            self.said += serve_station(&program, self.station.then_some(&voice[..]));
        }
        self.due = (self.due + Duration::from_millis(20)).max(Instant::now());
        std::thread::sleep(self.due.saturating_duration_since(Instant::now()));
    }

    /// `n` ticks. Where they begin in the recording.
    fn ticks(&mut self, n: usize) -> usize {
        let from = self.gave.len();
        (0..n).for_each(|_| self.tick());
        from
    }

    fn radev2(&mut self, on: bool) {
        self.eng(|e| e.select_freedv(on));
    }

    /// Ticks until the program has started, which it does in its own time.
    fn ready(&mut self) {
        let since = Instant::now();
        loop {
            self.tick();
            let shown = self.eng(|e| e.snapshot().freedv_native.unwrap());
            if shown.helper == FreedvHelper::Ready {
                return;
            }
            assert!(since.elapsed() < Duration::from_secs(60), "never ready");
        }
    }

    fn rec(&mut self) {
        let path = self.file.to_str().unwrap().to_string();
        self.eng(|e| e.start_qso_recording(&path));
        self.tick();
        assert!(self.state.qso_recording.is_some());
    }

    /// REC off. The file, and what a file of the radio's audio would be, both as they lie on the disk.
    fn stop(&mut self) -> (Vec<u8>, Vec<u8>) {
        self.eng(|e| e.stop_qso_recording());
        let gave = self.gave.len();
        self.tick();
        self.gave.truncate(gave);
        assert!(crate::recording_writer::settle(Duration::from_secs(20)));
        let file = std::fs::read(&self.file).unwrap();
        crate::voice::write_wav_12k(&self.file, &self.gave).unwrap();
        let radio = std::fs::read(&self.file).unwrap();
        let _ = std::fs::remove_file(&self.file);
        (file, radio)
    }
}

/// What comes before the samples: the rate, the length and the rest of what makes it a whole file.
const HEAD: usize = 44;

fn samples(file: &[u8]) -> Vec<i16> {
    let pairs = file[HEAD..].chunks_exact(2);
    pairs.map(|b| i16::from_le_bytes([b[0], b[1]])).collect()
}

/// RADEV2 picked in the middle of a recording, a station that comes and goes, and RADEV2 left again: one
/// good file, as long as it took, with the radio, silence, the voice, silence and the radio. There is no
/// speaker here at all: REC needs none.
#[test]
fn rec_writes_the_decoded_voice_and_not_the_radio() {
    let mut s = Scene::new("voice");
    s.rec();
    let usb = s.ticks(25);
    s.radev2(true);
    let on = s.gave.len();
    s.ready();
    let nobody = s.ticks(25);
    s.station = true;
    let came = s.gave.len();
    while s.said < 48_000 {
        s.tick();
        assert!(s.gave.len() < came + 60 * 12_000, "said {}", s.said);
    }
    s.station = false;
    let gone = s.ticks(25);
    let silent = s.ticks(25);
    s.radev2(false);
    let off = s.ticks(25);
    let (file, radio) = s.stop();
    assert_eq!(file[..HEAD], radio[..HEAD], "one whole file");
    let (file, radio) = (samples(&file), samples(&radio));

    assert_eq!(file.len(), s.gave.len(), "as long as it took");
    // The mode is read once a tick, so it may be that of the tick before.
    let late = 3 * TICK;
    assert_eq!(file[usb..on], radio[usb..on], "USB before");
    let quiet = |from: usize, to: usize| file[from..to].iter().all(|x| *x == 0);
    assert!(quiet(on + late, came), "RADEV2 with nobody there");
    assert!(nobody > on, "premise");
    assert!(quiet(silent, off), "the station has gone");
    assert_eq!(file[off + late..], radio[off + late..], "USB after");

    // What was said, at its own pitch and speed: a second or a little more of 1 kHz, but for the 100 ms
    // that can stay behind where a busy computer brings the last of it late.
    let voice = &file[came..silent];
    let first = voice.iter().position(|x| *x != 0).expect("no voice");
    assert!(gone > came && first < 60 * TICK, "{first}");
    let written = voice.iter().filter(|x| **x != 0).count();
    let said = s.said / 4;
    assert!(
        (said - 1_300..said + 100).contains(&written),
        "{written} of {said}"
    );
    let up = voice.windows(2).filter(|w| w[0] < 0 && w[1] >= 0).count();
    let cycles = written / 12;
    assert!(
        up.abs_diff(cycles) <= cycles / 50 + 1,
        "{up} cycles, not {cycles}"
    );
    let peak = voice.iter().map(|x| x.unsigned_abs()).max().unwrap();
    assert!((15_000..18_500).contains(&peak), "{peak}");
}

/// In every other mode the file is what it has always been, to the last byte.
#[test]
fn rec_in_every_other_mode_is_the_radio_byte_for_byte() {
    type Pick = fn(&mut Engine);
    let modes: [(&str, Pick); 5] = [
        ("usb", |_| {}),
        ("lsb", |e| e.set_frequency(7.2, "40m", "LSB")),
        ("cw", |e| e.set_operating_mode("cw", false)),
        ("rtty", |e| e.set_operating_mode("rtty", false)),
        ("ft8", |e| e.set_operating_mode("digital", false)),
    ];
    for (mode, pick) in modes {
        let mut s = Scene::new(mode);
        s.eng(pick);
        s.ticks(3);
        s.rec();
        s.ticks(60);
        let (file, radio) = s.stop();
        assert_eq!(samples(&file).len(), 60 * TICK, "{mode}");
        assert!(file == radio, "{mode}: another file");
    }
}
