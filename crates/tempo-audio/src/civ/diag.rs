//! CI-V bus diagnostic logger.
//!
//! An opt-in tap that records every byte the native CI-V engine writes to and reads from
//! the serial port — timestamped and best-effort decoded — to a plain-text file. It exists
//! to root-cause hardware-only symptoms (e.g. the IC-9700 PTT flicker) that can't be
//! reproduced in the test suite: with a capture, the *actual* bus traffic during the fault
//! is visible, so we can tell a repeated PTT toggle from a scope-waveform flood from a quiet
//! bus instead of guessing.
//!
//! It is **off by default and never persisted**: [`start`] opens the file and arms the tap,
//! [`stop`] disarms it and writes what is left. When disarmed the hot path is a single relaxed
//! atomic load, so leaving the two hooks compiled into the engine costs nothing in normal use.
//!
//! ⛔ **Nothing that records waits for the file.** [`log`] runs on the thread that sends the radio
//! its frames, just before each one, and [`note`] on the radio loop: the two that unkey. They hand
//! the line over in memory and a thread of the log's own writes it, in order, stamped when it was
//! recorded. A file that does not answer costs lines once [`MOST_WAITING`] is full, and the log
//! says how many and where.

use std::fmt::Write as _;
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use super::frame::{Frame, END, PREAMBLE};

/// Armed flag — a cheap relaxed load gates the hot path when logging is off.
static ENABLED: AtomicBool = AtomicBool::new(false);
/// The log being recorded to, present only while logging is armed. Held for a moment, never over
/// the file.
static LOG: Mutex<Option<Arc<Log>>> = Mutex::new(None);
/// Taken by [`start`] and [`stop`] for as long as they last, and by nothing that records: the last
/// log, whose thread may still wait for its file.
static LAST: Mutex<Option<Arc<Log>>> = Mutex::new(None);

/// The most text that waits for the file: minutes of a busy bus.
const MOST_WAITING: usize = 4 << 20;

/// How long [`stop`] waits for the last lines to be written.
const STOP_WITHIN: Duration = Duration::from_secs(5);

struct Log {
    start: Instant,
    path: PathBuf,
    waiting: Mutex<Waiting>,
    /// Something to write, or the end.
    work: Condvar,
    /// Something was written, or the thread ended.
    written: Condvar,
}

#[derive(Default)]
struct Waiting {
    text: String,
    /// Lines there was no room for, all of them after `text`.
    lost: u64,
    /// The thread is writing what it took.
    busy: bool,
    closing: bool,
    over: bool,
}

fn locked<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Which way a chunk of bytes crossed the wire.
#[derive(Clone, Copy)]
pub enum Dir {
    /// Controller → radio (a command Nexus sent).
    Tx,
    /// Radio → controller (a reply, transceive push, or scope frame — plus our own echo
    /// on the half-duplex bus).
    Rx,
}

/// True while a log is open. Cheap enough to call on every serial read/write.
pub fn is_enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

/// Open `path` for logging and arm the tap, replacing any current log. The file is
/// truncated — one capture per session is the intended workflow.
///
/// Waits for the file, so it is for a thread that may.
pub fn start(path: &Path) -> std::io::Result<()> {
    let mut last = locked(&LAST);
    end(&mut last);
    if last.is_some() {
        // Its thread would write into the new file.
        return Err(std::io::Error::other(
            "the last log's file does not answer, and its last lines still wait for it",
        ));
    }
    let mut file = File::create(path)?;
    file.write_all(
        "# Nexus CI-V bus diagnostic log\n\
         # columns: +<ms since start>  <direction>  <bytes>B  <hex>  ; <decoded>\n\
         # TX\u{2192}rig = a command Nexus sent; RX\u{2190}rig = bytes from the radio.\n\
         # Reproduce the issue, then turn logging off and send this file.\n"
            .as_bytes(),
    )?;
    let log = Arc::new(Log {
        start: Instant::now(),
        path: path.to_path_buf(),
        waiting: Mutex::default(),
        work: Condvar::new(),
        written: Condvar::new(),
    });
    let writer = Arc::clone(&log);
    std::thread::Builder::new()
        .name("nexus-civ-log".into())
        .spawn(move || write_lines(&writer, file))?;
    *locked(&LOG) = Some(log);
    // Arm only after the log is in place: a reader that sees the flag then locks it is guaranteed
    // to find it present.
    ENABLED.store(true, Ordering::Relaxed);
    Ok(())
}

/// The path of the active log, or `None` when logging is off. Lets the UI reflect the real
/// backend state (logging survives navigating away from Settings), instead of a local toggle
/// that appears to reset — and re-arming would truncate the capture.
pub fn status() -> Option<String> {
    if !is_enabled() {
        return None;
    }
    locked(&LOG).as_ref().map(|l| l.path.display().to_string())
}

/// Disarm the tap, then write what is left and close the log: for at most [`STOP_WITHIN`], after
/// which its thread goes on by itself.
pub fn stop() {
    end(&mut locked(&LAST));
}

/// Take the running log out, and leave in `last` a log whose thread is not done in time.
fn end(last: &mut Option<Arc<Log>>) {
    ENABLED.store(false, Ordering::Relaxed);
    let running = locked(&LOG).take();
    if let Some(log) = running {
        locked(&log.waiting).closing = true;
        log.work.notify_one();
        *last = Some(log);
    }
    if last
        .as_ref()
        .is_some_and(|log| log.wait(STOP_WITHIN, |w| w.over))
    {
        *last = None;
    }
}

/// Wait until what was recorded so far is written, at most `within`: `false` if it is not. For an
/// exit, after the radio is let go: its last lines are the ones that matter.
pub fn settle(within: Duration) -> bool {
    let log = locked(&LOG).clone();
    log.is_none_or(|log| log.wait(within, |w| w.over || (!w.busy && w.text.is_empty())))
}

impl Log {
    fn wait(&self, within: Duration, done: impl Fn(&Waiting) -> bool) -> bool {
        let until = Instant::now() + within;
        let mut w = locked(&self.waiting);
        while !done(&w) {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return false;
            }
            let woken = self.written.wait_timeout(w, left);
            w = woken.unwrap_or_else(PoisonError::into_inner).0;
        }
        true
    }

    fn note_line(&self, msg: &str) -> String {
        let ms = self.start.elapsed().as_millis();
        format!("+{ms:>7} ms  NOTE                                 ; {msg}\n")
    }
}

/// Hand over the line `make` gives, stamped and queued as one step so the file's times only rise.
fn record(make: impl FnOnce(&Log) -> String) {
    let Some(log) = locked(&LOG).clone() else {
        return;
    };
    let mut w = locked(&log.waiting);
    if w.closing {
        return;
    }
    let line = make(&log);
    // Once a line is lost, so is every later one until the thread takes the text: the gap is one.
    if w.lost > 0 || w.text.len() + line.len() > MOST_WAITING {
        w.lost += 1;
    } else {
        w.text.push_str(&line);
    }
    log.work.notify_one();
}

/// The log's thread: every line at once as it comes, because a fault we're chasing may hang or crash
/// immediately after, and the last lines written are the ones that matter.
fn write_lines(log: &Log, mut file: File) {
    /// Marks the thread ended however it ends, so nobody waits for it in vain.
    struct Over<'a>(&'a Log);
    impl Drop for Over<'_> {
        fn drop(&mut self) {
            locked(&self.0.waiting).over = true;
            self.0.written.notify_all();
        }
    }
    let _over = Over(log);
    loop {
        let mut w = locked(&log.waiting);
        while w.text.is_empty() {
            if w.closing {
                return;
            }
            w = log.work.wait(w).unwrap_or_else(PoisonError::into_inner);
        }
        let mut text = std::mem::take(&mut w.text);
        if w.lost > 0 {
            text.push_str(&log.note_line(&format!(
                "{} lines are missing here: the file did not take them in time",
                w.lost
            )));
            w.lost = 0;
        }
        w.busy = true;
        drop(w);
        let _ = file.write_all(text.as_bytes());
        locked(&log.waiting).busy = false;
        log.written.notify_all();
    }
}

/// Record a decision-point marker (e.g. "daemon Drop unkey", "tune release") interleaved
/// with the bus traffic by timestamp. This is what turns "a daemon was torn down mid-TX"
/// from an inference into a named code path in the capture. A no-op when disarmed.
pub fn note(msg: &str) {
    if !is_enabled() {
        return;
    }
    record(|log| log.note_line(msg));
}

/// Record one direction's bytes. A no-op (one relaxed load) when disarmed.
pub fn log(dir: Dir, bytes: &[u8]) {
    if !is_enabled() || bytes.is_empty() {
        return;
    }
    let arrow = match dir {
        Dir::Tx => "TX\u{2192}rig",
        Dir::Rx => "RX\u{2190}rig",
    };
    record(|log| {
        let ms = log.start.elapsed().as_millis();
        let (n, hex, what) = (bytes.len(), to_hex(bytes), describe(bytes));
        format!("+{ms:>7} ms  {arrow}  {n:>3}B  {hex}  ; {what}\n")
    });
}

fn to_hex(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 3);
    for (i, b) in bytes.iter().enumerate() {
        if i > 0 {
            s.push(' ');
        }
        let _ = write!(s, "{b:02X}");
    }
    s
}

/// Best-effort human label for a chunk. A read from the bus can carry several frames at
/// once (e.g. our own echo + the radio's ack), so we walk the chunk frame-by-frame — each
/// frame runs from a `FE FE` preamble to its *first* `FD` terminator — and label each part.
/// (`Frame::parse` on the whole chunk can't be used: it treats everything up to the *last*
/// `FD` as one frame's data, swallowing the boundary.) Fragments that hold no complete frame
/// fall back to hex only. The scope stream (`0x27`) can embed `FD` in waveform data, so its
/// label may fragment — the raw hex column is the ground truth.
fn describe(bytes: &[u8]) -> String {
    let mut parts = Vec::new();
    let mut i = 0;
    while i + 1 < bytes.len() {
        if bytes[i] == PREAMBLE && bytes[i + 1] == PREAMBLE {
            if let Some(rel) = bytes[i..].iter().position(|&x| x == END) {
                if let Some(f) = Frame::parse(&bytes[i..=i + rel]) {
                    parts.push(describe_frame(&f));
                }
                i += rel + 1;
                continue;
            }
        }
        i += 1;
    }
    parts.join(" + ")
}

fn describe_frame(f: &Frame) -> String {
    match (f.cmd, f.data.first().copied()) {
        (0x00, _) | (0x05, _) => "set freq".into(),
        (0x03, _) => "read freq".into(),
        (0x01, _) | (0x06, _) => "set mode".into(),
        (0x04, _) => "read mode".into(),
        (0x07, _) => "set VFO".into(),
        (0x0F, _) => "split/dup".into(),
        (0x14, _) => "set level".into(),
        (0x15, _) => "read meter".into(),
        (0x1A, Some(0x06)) => "set data-mode".into(),
        (0x1C, Some(0x00)) => match f.data.get(1) {
            Some(0) => "PTT OFF (RX)".into(),
            Some(1) => "PTT ON (TX)".into(),
            _ => "PTT ?".into(),
        },
        (0x1C, Some(0x01)) => "send/other".into(),
        (0x27, _) => "scope waveform".into(),
        // A band-directed command (`29 <band> <cmd…>`, IC-7610): name the receiver, then the
        // command it carries — the line a bench reader needs to see which band a verb hit.
        (0x29, Some(band)) if f.data.len() >= 2 => {
            let inner = Frame {
                to: f.to,
                from: f.from,
                cmd: f.data[1],
                data: f.data[2..].to_vec(),
            };
            let who = match band {
                0x00 => "MAIN",
                0x01 => "SUB",
                _ => "band ?",
            };
            format!("{who}: {}", describe_frame(&inner))
        }
        (0xFB, _) => "ACK".into(),
        (0xFA, _) => "NAK".into(),
        (c, _) => format!("cmd {c:#04X}"),
    }
}

/// A log on a file that takes nothing more, for the tests: a pipe nobody reads, full.
#[cfg(all(test, target_os = "linux"))]
pub(crate) mod stuck {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    use std::path::PathBuf;

    /// Whether this is the process in which `test` runs alone. There is one log in a process, and
    /// every CI-V engine of the tests beside this one writes to it, so a test that opens it runs
    /// again by itself: `false` once that run passed.
    pub(crate) fn alone(test: &str) -> bool {
        const ALONE: &str = "NEXUS_TEST_ALONE";
        if std::env::var_os(ALONE).is_some() {
            return true;
        }
        let run = tempo_core::process::command(std::env::current_exe().unwrap())
            .args([test, "--exact", "--nocapture"])
            .env(ALONE, "1")
            .output()
            .unwrap();
        let said = String::from_utf8_lossy(&run.stdout) + String::from_utf8_lossy(&run.stderr);
        assert!(
            run.status.success() && said.contains("1 passed"),
            "{test}, alone:\n{said}"
        );
        false
    }

    pub(crate) struct Stuck {
        pipe: std::fs::File,
        path: PathBuf,
    }

    /// Turn the log on, on such a file.
    pub(crate) fn start(label: &str) -> Stuck {
        let path =
            std::env::temp_dir().join(format!("nexus-civ-stuck-{label}-{}", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let made = tempo_core::process::command("mkfifo").arg(&path).status();
        assert!(made.expect("mkfifo runs").success(), "premise: a pipe");
        let mut pipe = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(&path)
            .unwrap();
        super::start(&path).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(50)); // its first lines are in
        for size in [4096, 1] {
            while pipe.write(&vec![b'.'; size]).is_ok() {}
        }
        Stuck { pipe, path }
    }

    impl Stuck {
        /// The file takes everything again: turn the log off, and what was written to it.
        pub(crate) fn answer(mut self) -> String {
            let off = std::thread::spawn(super::stop);
            let mut all = Vec::new();
            loop {
                let over = off.is_finished();
                let mut some = [0; 4096];
                match std::io::Read::read(&mut self.pipe, &mut some) {
                    Ok(n) => all.extend_from_slice(&some[..n]),
                    Err(_) if over => break,
                    Err(_) => std::thread::sleep(std::time::Duration::from_millis(2)),
                }
            }
            off.join().unwrap();
            let _ = std::fs::remove_file(&self.path);
            String::from_utf8_lossy(&all).replace('.', "")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_the_common_frames() {
        // PTT on/off — the frames the IC-9700 flicker turns on and off.
        let ptt_on = Frame::command(0xA2, 0x1C, &[0x00, 0x01]);
        assert_eq!(describe(&ptt_on.to_bytes()), "PTT ON (TX)");
        let ptt_off = Frame::command(0xA2, 0x1C, &[0x00, 0x00]);
        assert_eq!(describe(&ptt_off.to_bytes()), "PTT OFF (RX)");
        // A scope-waveform frame — the flood hypothesis.
        let scope = Frame::command(0xE0, 0x27, &[0x00, 0x11, 0x22]);
        assert_eq!(describe(&scope.to_bytes()), "scope waveform");
    }

    /// A band-directed frame says which receiver it named — the bench question for the IC-7610.
    #[test]
    fn labels_a_band_directed_frame_by_its_receiver() {
        let main_af = Frame::command(0x98, 0x29, &[0x00, 0x14, 0x01]);
        assert_eq!(describe(&main_af.to_bytes()), "MAIN: set level");
        let sub_smeter = Frame::command(0x98, 0x29, &[0x01, 0x15, 0x02]);
        assert_eq!(describe(&sub_smeter.to_bytes()), "SUB: read meter");
    }

    #[test]
    fn splits_a_chunk_of_two_frames() {
        // The bus echoes our command (from == controller), then the radio acks it.
        let mut chunk = Frame::command(0xA2, 0x1C, &[0x00, 0x01]).to_bytes();
        chunk.extend_from_slice(&[0xFE, 0xFE, 0xE0, 0xA2, 0xFB, 0xFD]); // ack
        assert_eq!(describe(&chunk), "PTT ON (TX) + ACK");
    }

    #[test]
    fn disabled_by_default_is_a_noop() {
        assert!(!is_enabled());
        log(Dir::Tx, &[0xFE, 0xFE, 0xA2, 0xE0, 0x03, 0xFD]); // must not panic
    }

    fn a_file(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!("nexus-civ-log-{label}-{}.log", std::process::id()))
    }

    /// The file is what it always was: its head, then each line in the order it was recorded, with
    /// its bytes and what they mean. Turned off, all of it is there.
    #[cfg(target_os = "linux")]
    #[test]
    fn the_file_holds_every_line_in_order_once_it_is_off() {
        if !stuck::alone("civ::diag::tests::the_file_holds_every_line_in_order_once_it_is_off") {
            return;
        }
        let path = a_file("order");
        start(&path).unwrap();
        assert_eq!(status(), Some(path.display().to_string()));
        for n in 0..500 {
            note(&format!("mark {n}"));
        }
        log(
            Dir::Tx,
            &Frame::command(0xA2, 0x1C, &[0x00, 0x00]).to_bytes(),
        );
        log(Dir::Rx, &[0xFE, 0xFE, 0xE0, 0xA2, 0xFB, 0xFD]);
        stop();
        note("mark after the end");
        assert_eq!(status(), None);
        let text = std::fs::read_to_string(&path).unwrap();
        let _ = std::fs::remove_file(&path);
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines[0], "# Nexus CI-V bus diagnostic log");
        assert_eq!(
            lines[3],
            "# Reproduce the issue, then turn logging off and send this file."
        );
        let ours: Vec<&str> = lines[4..]
            .iter()
            .map(|l| l.split_once(" ms  ").expect("stamped").1)
            .collect();
        let mut want: Vec<String> = (0..500)
            .map(|n| format!("NOTE                                 ; mark {n}"))
            .collect();
        want.push("TX\u{2192}rig    8B  FE FE A2 E0 1C 00 00 FD  ; PTT OFF (RX)".into());
        want.push("RX\u{2190}rig    6B  FE FE E0 A2 FB FD  ; ACK".into());
        assert_eq!(ours, want);
    }

    /// While the file does not answer, what is recorded waits, up to a bound; the file then says how
    /// many lines it is short of, in their place.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_file_that_does_not_answer_costs_only_lines_it_counts() {
        if !stuck::alone("civ::diag::tests::a_file_that_does_not_answer_costs_only_lines_it_counts")
        {
            return;
        }
        let stuck = stuck::start("full");
        let long = "x".repeat(1 << 20);
        for n in 0..8 {
            note(&format!("long {n} {long}"));
        }
        assert!(!settle(Duration::from_millis(50)), "premise: it is stuck");
        let waiting = {
            let log = locked(&LOG).clone().unwrap();
            let w = locked(&log.waiting);
            w.text.len()
        };
        assert!(waiting <= MOST_WAITING, "{waiting}");
        let text = stuck.answer();
        let there = (0..8).filter(|n| text.contains(&format!("long {n} ")));
        let there = there.count();
        assert!((3..8).contains(&there), "{there}");
        // Every place it says so, in all: the file can answer while lines still come in.
        let lost: usize = text
            .lines()
            .filter_map(|l| l.split_once(" lines are missing here"))
            .map(|gap| gap.0.rsplit("; ").next().unwrap().parse::<usize>().unwrap())
            .sum();
        assert_eq!(lost, 8 - there);
    }

    /// Turning the log off waits for a file that does not answer for a while and no longer; a new
    /// log is refused until the last one's lines are written, so no two write one file.
    #[cfg(target_os = "linux")]
    #[test]
    fn turning_it_off_waits_for_a_stuck_file_only_so_long() {
        if !stuck::alone("civ::diag::tests::turning_it_off_waits_for_a_stuck_file_only_so_long") {
            return;
        }
        let stuck = stuck::start("off");
        note("one that waits");
        let asked = Instant::now();
        stop();
        let took = asked.elapsed();
        assert!((3..8).contains(&took.as_secs()), "waited {took:?}");
        assert_eq!(status(), None);
        let next = a_file("next");
        start(&next).expect_err("the last one's thread still writes");
        assert!(!next.exists(), "and the new file is not touched");
        assert!(stuck.answer().contains("one that waits"));
        start(&next).expect("it is done now");
        stop();
        let _ = std::fs::remove_file(&next);
    }
}
