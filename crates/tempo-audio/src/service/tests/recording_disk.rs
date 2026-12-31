//! The recordings folder and the radio loop: whatever that folder does, an over ends when the
//! operator ends it, and what is recorded is what was heard. The folder that does not answer is a
//! FIFO nobody reads: opening it for writing waits, as a write to a network share gone away does.

use super::*;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::time::Instant;

fn scratch(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("nexus-rec-disk-{label}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Make `path` a file whose opening waits until [`answer`].
fn stall(path: &Path) {
    let made = tempo_core::process::command("mkfifo")
        .arg(path)
        .status()
        .expect("mkfifo runs");
    assert!(made.success(), "premise: a file that does not answer");
}

/// The disk answers: whoever waits on `path` goes on.
fn answer(path: &Path) {
    let path = path.to_path_buf();
    std::thread::spawn(move || {
        let mut all = Vec::new();
        if let Ok(mut f) = std::fs::File::open(&path) {
            let _ = std::io::Read::read_to_end(&mut f, &mut all);
        }
    });
}

fn until(what: &str, mut yes: impl FnMut() -> bool) {
    let t = Instant::now();
    while !yes() {
        assert!(
            t.elapsed() < Duration::from_secs(10),
            "10 s without: {what}"
        );
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// The audio the stand-in card delivers in one pass.
fn heard(n: usize) -> Vec<f32> {
    (0..240)
        .map(|i| ((n * 240 + i) as f32 * 0.03).sin() * 0.4)
        .collect()
}

/// A phone station whose loop runs on its own thread, a tick every 20 ms.
struct Station {
    engine: Arc<Mutex<Engine>>,
    wire: Arc<Mutex<Vec<String>>>,
    quit: Arc<AtomicBool>,
    /// The loop notes something in the CI-V log on every tick.
    notes: Arc<AtomicBool>,
    looped: Option<std::thread::JoinHandle<()>>,
}

impl Station {
    fn new() -> Station {
        let (addr, _port, wire) = mock_logging_rigctld();
        let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
        {
            let mut e = engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_operating_mode("phone", false);
            e.set_frequency(14.250, "20m", "USB");
            e.set_tx_enabled(true);
        }
        let quit = Arc::new(AtomicBool::new(false));
        let notes = Arc::new(AtomicBool::new(false));
        let looped = {
            let (engine, quit, notes) = (engine.clone(), quit.clone(), notes.clone());
            std::thread::spawn(move || {
                let mut state = loop_state_for(&engine);
                let mut backend = MockBackend::new();
                let mut rig = Rig::rigctld(&addr);
                let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
                let mut station = StationSinks::new();
                let mut n = 0;
                while !quit.load(SeqCst) {
                    backend.queue_capture(heard(n));
                    n += 1;
                    if notes.load(SeqCst) {
                        crate::civ::diag::note("the loop's own");
                    }
                    state
                        .step(
                            &engine,
                            &mut backend,
                            &mut rig,
                            &sinks,
                            now_unix_ms(),
                            &mut ra,
                            &mut rr,
                            &mut station,
                        )
                        .unwrap();
                    std::thread::sleep(Duration::from_millis(20));
                }
            })
        };
        Station {
            engine,
            wire,
            quit,
            notes,
            looped: Some(looped),
        }
    }

    fn sent(&self, line: &str) -> usize {
        let wire = self.wire.lock().unwrap();
        wire.iter().filter(|l| l.trim() == line).count()
    }

    fn key(&self) {
        let before = self.sent("T 1") + self.sent("T 3");
        engine_lock(&self.engine).set_ptt(true);
        until("the key", || self.sent("T 1") + self.sent("T 3") > before);
    }

    /// Within how long the radio was told to unkey, once `stop` was pressed.
    fn unkeyed_after(&self, stop: impl FnOnce(&mut Engine)) -> Option<Duration> {
        let before = self.sent("T 0");
        let pressed = Instant::now();
        stop(&mut engine_lock(&self.engine));
        while self.sent("T 0") == before {
            if pressed.elapsed() > Duration::from_secs(3) {
                return None;
            }
            std::thread::sleep(Duration::from_millis(2));
        }
        Some(pressed.elapsed())
    }

    /// End the loop, and with it the recording's file.
    fn close(mut self) {
        self.quit.store(true, SeqCst);
        self.looped.take().unwrap().join().unwrap();
    }
}

/// ⛔ REC INTO A FOLDER THAT DOES NOT ANSWER HOLDS UP NO STOP. The radio loop, which ends every
/// over, used to open and write the recording itself.
#[test]
fn a_recordings_folder_that_does_not_answer_holds_up_no_stop() {
    let dir = scratch("rec");
    let file = dir.join("qso-1.wav");
    stall(&file);
    let s = Station::new();
    s.key();
    engine_lock(&s.engine).start_qso_recording(file.to_str().unwrap());
    std::thread::sleep(Duration::from_millis(200)); // several ticks with REC on
    let stop = s.unkeyed_after(|e| e.halt_tx());
    let ptt = stop.and_then(|_| {
        engine_lock(&s.engine).set_tx_enabled(true);
        s.key();
        s.unkeyed_after(|e| e.set_ptt(false))
    });
    let rec = engine_lock(&s.engine).is_qso_recording();
    answer(&file);
    s.close();
    assert!(stop.is_some(), "Stop TX waited for the recordings folder");
    assert!(
        ptt.is_some(),
        "letting go of PTT waited for the recordings folder"
    );
    assert!(rec, "a folder slow to answer does not end the recording");
    let _ = std::fs::remove_dir_all(&dir);
}

/// ⛔ NOR DOES THE CI-V BUS LOG. The loop writes its own notes there, and an unkey the radio's link
/// failed is one of them: it was written before the next try at the unkey.
#[cfg(target_os = "linux")]
#[test]
fn a_ci_v_log_that_does_not_answer_holds_up_no_stop() {
    use crate::civ::diag::stuck;
    const ME: &str =
        "service::tests::recording_disk::a_ci_v_log_that_does_not_answer_holds_up_no_stop";
    if !stuck::alone(ME) {
        return;
    }
    let s = Station::new();
    s.key();
    let log = stuck::start("loop");
    // What the loop itself notes on every tick here, standing for any note it makes.
    s.notes.store(true, SeqCst);
    std::thread::sleep(Duration::from_millis(200));
    let stop = s.unkeyed_after(|e| e.halt_tx());
    let written = log.answer();
    s.close();
    assert!(stop.is_some(), "Stop TX waited for the CI-V log");
    assert!(written.contains("the loop's own"), "premise: it noted");
}

/// ⛔ A RECEIVED PERIOD IS SAVED WITHOUT HOLDING THE ENGINE. The save runs under the lock Stop
/// needs, just after our own over has keyed.
#[test]
fn saving_a_received_period_waits_for_no_disk() {
    let dir = scratch("period");
    // 2026-01-01 00:00:15 UTC, on 20 m
    let now = 1_767_225_615_000.0;
    let file = dir.join("20260101_000015_20m.wav");
    stall(&file);
    let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
    {
        let mut e = engine.lock().unwrap();
        e.set_frequency(14.074, "20m", "USB");
        let mut s = e.settings().clone();
        s.save_wav = "all".into();
        e.apply_settings(s);
        e.set_periods_dir(dir.to_str().unwrap());
    }
    let (tx, rx) = std::sync::mpsc::channel();
    let theirs = engine.clone();
    std::thread::spawn(move || {
        let mut state = loop_state_for(&theirs);
        let period = |state: &mut RadioLoop, now: f64| {
            let mut eng = engine_lock(&theirs);
            let dial = eng.settings().dial_hz();
            state
                .emit_boundary_housekeeping(
                    &mut eng,
                    &no_sinks(),
                    &mut StationSinks::new(),
                    now,
                    dial,
                    true,
                    true,
                    Some(heard(7)),
                )
                .unwrap();
        };
        period(&mut state, now);
        let _ = tx.send(());
        period(&mut state, now + 30_000.0);
    });
    let went_on = rx.recv_timeout(Duration::from_secs(3)).is_ok();
    answer(&file);
    assert!(
        went_on,
        "the Engine lock was held while the period was written"
    );
    // CONTROL: the disk answers, and the next period is there as it always was, byte for byte.
    let next = dir.join("20260101_000045_20m.wav");
    let as_ever = dir.join("as-ever.wav");
    crate::voice::write_wav_12k(&as_ever, &heard(7)).unwrap();
    let want = std::fs::read(&as_ever).unwrap();
    until("the next period's file", || {
        std::fs::read(&next).is_ok_and(|got| got == want)
    });
    let _ = std::fs::remove_dir_all(&dir);
}

/// The recording is what the shared input heard, from REC on to REC off, on a disk that answers.
/// Closing Nexus with REC on (the loop goes, nobody pressed REC off) keeps all of it too.
#[test]
fn a_recording_holds_what_was_heard_from_rec_on_to_its_end() {
    let dir = scratch("whole");
    for closing in [false, true] {
        let file = dir.join(format!("qso-{closing}.wav"));
        let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
        let mut backend = MockBackend::new();
        let mut state = loop_state();
        let mut heard_on = Vec::new();
        engine_lock(&engine).start_qso_recording(file.to_str().unwrap());
        for n in 0..60 {
            backend.queue_capture(heard(n));
            quiet_step(&engine, &mut state, &mut backend, n as f64 * 20.0);
            if n > 0 {
                heard_on.extend(heard(n)); // the first tick with REC on opens the file
            }
        }
        if !closing {
            engine_lock(&engine).stop_qso_recording();
            quiet_step(&engine, &mut state, &mut backend, 1_300.0);
        }
        drop(state);
        let want = dir.join("want.wav");
        crate::voice::write_wav_12k(&want, &heard_on).unwrap();
        let want = std::fs::read(&want).unwrap();
        until("the whole recording", || {
            std::fs::read(&file).is_ok_and(|got| got == want)
        });
        assert_eq!(engine_lock(&engine).snapshot().radio.audio_error, None);
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// A recording the disk ends comes off the screen with its reason, and never over the line that
/// says the radio may still be on the air: that one stays, and the reason is told after it.
#[cfg(target_os = "linux")]
#[test]
fn a_recording_the_disk_ends_says_so_but_not_over_an_unconfirmed_unkey() {
    let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
    let mut backend = MockBackend::new();
    let mut state = loop_state();
    let on_air = (AudioErrorKind::UnkeyUnconfirmed, "still keyed?".to_string());
    {
        let mut e = engine_lock(&engine);
        e.set_audio_error(Some(on_air));
        e.start_qso_recording("/dev/full");
    }
    let mut n = 0;
    until("REC off", || {
        backend.queue_capture(heard(n));
        n += 1;
        quiet_step(&engine, &mut state, &mut backend, 0.0);
        let e = engine_lock(&engine);
        assert_eq!(e.audio_error_kind(), Some(AudioErrorKind::UnkeyUnconfirmed));
        !e.is_qso_recording()
    });
    engine_lock(&engine).set_audio_error(None);
    quiet_step(&engine, &mut state, &mut backend, 0.0);
    let e = engine_lock(&engine);
    assert_eq!(e.audio_error_kind(), Some(AudioErrorKind::Recording));
    let said = e.snapshot().radio.audio_error.unwrap_or_default();
    assert!(said.starts_with("QSO recording stopped"), "{said}");
}
