use super::*;
use std::path::Path;

fn scratch(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("nexus-rec-writer-{label}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Tick `n` of what the radio loop hears.
fn heard(n: usize) -> Vec<f32> {
    let at = |i| ((n * 240 + i) as f32 * 0.03).sin() * 0.4;
    (0..240).map(at).collect()
}

/// The file the radio loop itself used to write for ticks `0..n`.
fn as_ever(dir: &Path, n: usize) -> Vec<u8> {
    let path = dir.join("as-ever.wav");
    let mut sink = WavSink::create(&path).unwrap();
    for i in 0..n {
        sink.write(&heard(i)).unwrap();
    }
    sink.finish().unwrap();
    std::fs::read(path).unwrap()
}

/// Everything `w` was given is in its files, within 10 s.
fn landed(w: &RecordingWriter) -> bool {
    settle_these(w.shared.iter().cloned().collect(), Duration::from_secs(10))
}

/// A file whose opening waits until [`answer`]: the disk that does not answer. The writer's thread
/// stands at it, and everything handed over after it waits.
#[cfg(unix)]
fn stalled(w: &mut RecordingWriter, dir: &Path) -> PathBuf {
    let fifo = dir.join("stall.wav");
    let made = tempo_core::process::command("mkfifo")
        .arg(&fifo)
        .status()
        .expect("mkfifo runs");
    assert!(made.success(), "premise: a file that does not answer");
    w.period(fifo.clone(), vec![0.0; 10]);
    fifo
}

#[cfg(unix)]
fn answer(fifo: PathBuf) {
    std::thread::spawn(move || {
        let _ = std::fs::read(&fifo);
    });
}

/// The same file, byte for byte, as when the radio loop wrote it; and the next one its own.
#[test]
fn a_recording_is_the_file_it_always_was() {
    let dir = scratch("same");
    let mut w = RecordingWriter::default();
    for (name, ticks) in [("a.wav", 250), ("b.wav", 90)] {
        let id = w.start(dir.join(name));
        for i in 0..ticks {
            w.audio(id, &heard(i));
        }
        w.end(id);
        assert!(landed(&w));
        assert_eq!(std::fs::read(dir.join(name)).unwrap(), as_ever(&dir, ticks));
    }
    assert_eq!(w.news(), None);
    let _ = std::fs::remove_dir_all(&dir);
}

/// A folder that comes back in time costs the recording nothing: no gap, no word.
#[cfg(unix)]
#[test]
fn a_folder_that_comes_back_leaves_no_gap() {
    let dir = scratch("back");
    let mut w = RecordingWriter::default();
    let fifo = stalled(&mut w, &dir);
    let id = w.start(dir.join("a.wav"));
    for i in 0..250 {
        w.audio(id, &heard(i));
    }
    w.end(id);
    std::thread::sleep(Duration::from_millis(100));
    assert!(!dir.join("a.wav").exists(), "premise: nothing got through");
    answer(fifo);
    assert!(landed(&w));
    assert_eq!(
        std::fs::read(dir.join("a.wav")).unwrap(),
        as_ever(&dir, 250)
    );
    let _ = std::fs::remove_dir_all(&dir);
}

/// ⛔ Past the bound the recording ends, once, with a word: never a hole in it, never more memory.
/// What was handed over before is saved when the folder answers.
#[cfg(unix)]
#[test]
fn a_folder_that_stays_away_ends_the_recording_with_a_word() {
    let dir = scratch("away");
    let mut w = RecordingWriter::default();
    let fifo = stalled(&mut w, &dir);
    let id = w.start(dir.join("a.wav"));
    let minute = vec![0.25; 60 * crate::voice::VOICE_RATE as usize];
    for _ in 0..5 {
        w.audio(id, &minute);
    }
    assert_eq!(w.news(), None, "five minutes may wait");
    w.audio(id, &heard(0));
    w.audio(id, &heard(1));
    let said = w.news().expect("it says so");
    assert_eq!(said.ended, Some(id));
    assert!(said.words.starts_with("QSO recording stopped"), "{said:?}");
    assert_eq!(w.news(), None, "once");
    w.end(id);
    // CONTROL: the next recording is taken once there is room again.
    answer(fifo);
    assert!(landed(&w));
    let kept = crate::voice::read_wav_12k(dir.join("a.wav")).unwrap();
    assert_eq!(kept.len(), 5 * minute.len(), "all of what was handed over");
    let next = w.start(dir.join("b.wav"));
    w.audio(next, &heard(0));
    w.end(next);
    assert!(landed(&w));
    assert_eq!(std::fs::read(dir.join("b.wav")).unwrap(), as_ever(&dir, 1));
    let _ = std::fs::remove_dir_all(&dir);
}

/// Saved periods are bounded too: one always may wait, however long, and one too many is refused
/// with a word that ends no recording.
#[cfg(unix)]
#[test]
fn periods_that_pile_up_are_refused_with_a_word() {
    let dir = scratch("periods");
    let mut w = RecordingWriter::default();
    let fifo = stalled(&mut w, &dir);
    w.period(dir.join("a.wav"), vec![0.1; PERIODS_WAIT - 10]);
    assert_eq!(w.news(), None);
    w.period(dir.join("b.wav"), vec![0.1; 10]);
    let said = w.news().expect("it says so");
    assert_eq!(said.ended, None);
    assert!(said.words.contains("not saved"), "{said:?}");
    answer(fifo);
    assert!(landed(&w));
    assert!(dir.join("a.wav").exists() && !dir.join("b.wav").exists());
    let mut alone = RecordingWriter::default();
    alone.period(dir.join("long.wav"), vec![0.1; PERIODS_WAIT + 1]);
    assert!(landed(&alone));
    assert_eq!(alone.news(), None);
    assert!(dir.join("long.wav").exists());
    let _ = std::fs::remove_dir_all(&dir);
}

/// A recording that cannot start says so, and so does a period; neither ends the thread.
#[test]
fn a_file_that_cannot_be_made_is_said() {
    let dir = scratch("refused");
    std::fs::write(dir.join("file"), b"in the way").unwrap();
    let mut w = RecordingWriter::default();
    let id = w.start(dir.join("file/a.wav"));
    w.audio(id, &heard(0));
    w.period(dir.join("file/p.wav"), heard(0));
    assert!(landed(&w));
    let said = w.news().unwrap();
    assert_eq!(said.ended, Some(id));
    assert!(
        said.words.starts_with("Could not start QSO recording: "),
        "{said:?}"
    );
    let said = w.news().unwrap();
    assert_eq!(said.ended, None);
    assert!(
        said.words.starts_with("period WAV save failed: "),
        "{said:?}"
    );
    let next = w.start(dir.join("b.wav"));
    w.audio(next, &heard(0));
    w.end(next);
    assert!(landed(&w));
    assert_eq!(std::fs::read(dir.join("b.wav")).unwrap(), as_ever(&dir, 1));
    let _ = std::fs::remove_dir_all(&dir);
}

/// A full disk ends the recording with a word, once.
#[cfg(target_os = "linux")]
#[test]
fn a_full_disk_ends_the_recording_with_a_word() {
    let mut w = RecordingWriter::default();
    let id = w.start("/dev/full");
    for i in 0..200 {
        w.audio(id, &heard(i));
    }
    assert!(landed(&w));
    let said = w.news().expect("it says so");
    assert_eq!(said.ended, Some(id));
    assert!(said.words.starts_with("QSO recording stopped"), "{said:?}");
    assert_eq!(w.news(), None, "once");
}

/// ⛔ A RECORDING ENDS WHOLE WHEN NEXUS CLOSES: the loop lets go of its writer with REC still on, and
/// the quit's wait covers every sample handed over. With the recording still running (the Windows
/// update), the wait leaves a file that reads whole up to then.
#[test]
fn a_recording_is_whole_once_the_quit_has_waited() {
    let dir = scratch("quit");
    let path = dir.join("a.wav");
    let mut w = RecordingWriter::default();
    let id = w.start(&path);
    for i in 0..73 {
        w.audio(id, &heard(i));
    }
    assert!(landed(&w));
    let so_far = crate::voice::read_wav_12k(&path).unwrap();
    assert_eq!(so_far.len(), 73 * 240, "whole up to then, still recording");
    for i in 73..101 {
        w.audio(id, &heard(i));
    }
    let shared = w.shared.clone().unwrap();
    drop(w);
    assert!(settle_these(vec![shared], Duration::from_secs(10)));
    assert_eq!(std::fs::read(&path).unwrap(), as_ever(&dir, 101));
    let _ = std::fs::remove_dir_all(&dir);
}

/// The quit's wait is bounded, and says when it was not enough. Nothing to write is no wait.
#[cfg(unix)]
#[test]
fn a_folder_that_does_not_answer_holds_the_quit_no_longer_than_its_bound() {
    let dir = scratch("bound");
    let mut w = RecordingWriter::default();
    let fifo = stalled(&mut w, &dir);
    let shared = w.shared.clone().unwrap();
    let t = Instant::now();
    assert!(!settle_these(vec![shared], Duration::from_millis(200)));
    assert!(t.elapsed() < Duration::from_secs(5));
    answer(fifo);
    assert!(landed(&w));
    assert!(settle_these(vec![], Duration::ZERO));
    let _ = std::fs::remove_dir_all(&dir);
}
