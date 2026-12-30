//! Runs the real program and talks to it the way Nexus will.

#![allow(dead_code)] // each test file uses its own part of this

#[path = "../../src/protocol.rs"]
pub mod protocol;

use protocol::*;
use std::io::{PipeReader, PipeWriter, Read, Write};
use std::process::{Child, ChildStdin, Command, ExitStatus, Stdio};
use std::sync::mpsc::{channel, Receiver};
use std::time::{Duration, Instant};

/// Long enough for a crowded machine; only a program that hangs gets here.
pub const PATIENCE: Duration = Duration::from_secs(60);

#[derive(Clone, Debug, PartialEq)]
pub struct Frame {
    pub kind: u8,
    pub sequence: u32,
    pub payload: Vec<u8>,
}

pub fn command() -> Command {
    let mut c = Command::new(env!("CARGO_BIN_EXE_nexus-freedv"));
    c.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    c
}

/// Everything the program says, checked against the protocol, until its stdout ends.
pub fn frames(mut from: impl Read) -> impl Iterator<Item = Frame> {
    std::iter::from_fn(move || {
        let mut head = [0; HEADER];
        from.read_exact(&mut head).ok()?;
        let (kind, length, sequence) = header(head, from_program).unwrap();
        let mut payload = vec![0; length];
        from.read_exact(&mut payload).ok()?;
        Some(Frame {
            kind,
            sequence,
            payload,
        })
    })
}

pub struct Helper {
    pub child: Child,
    stdin: Option<ChildStdin>,
    said: Receiver<Frame>,
    next: u32,
}

impl Helper {
    /// Started, with nothing said yet.
    pub fn silent() -> Self {
        Self::from(command())
    }

    pub fn from(mut command: Command) -> Self {
        let mut child = command.spawn().unwrap();
        let (tell, said) = channel();
        let stdout = child.stdout.take().unwrap();
        std::thread::spawn(move || frames(stdout).try_for_each(|f| tell.send(f)));
        Self {
            stdin: child.stdin.take(),
            child,
            said,
            next: 0,
        }
    }

    /// Started and greeted.
    pub fn ready(widening: bool) -> (Self, Ready) {
        let mut h = Self::silent();
        let ready = h.greet(widening);
        (h, ready)
    }

    pub fn greet(&mut self, widening: bool) -> Ready {
        let hello = self.send(HELLO, &hello(widening));
        let answer = self.read().expect("no READY");
        assert_eq!((answer.kind, answer.sequence), (READY, hello));
        Ready::decode(&answer.payload).unwrap()
    }

    /// Returns the sequence number it went out under. A program that has gone is no error here:
    /// the test finds out from what was said.
    pub fn send(&mut self, kind: u8, payload: &[u8]) -> u32 {
        self.next += 1;
        self.raw(&frame(kind, self.next, payload));
        self.next
    }

    pub fn raw(&mut self, bytes: &[u8]) {
        let _ = self.stdin.as_mut().unwrap().write_all(bytes);
    }

    /// The next thing it says, or `None` once its stdout has ended.
    pub fn read(&mut self) -> Option<Frame> {
        match self.said.recv_timeout(PATIENCE) {
            Ok(f) => Some(f),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => None,
            Err(e) => panic!("the program says nothing and does not end: {e}"),
        }
    }

    /// Everything it says up to the answer to a PING sent now, and that answer's two counts.
    pub fn settle(&mut self) -> (Vec<Frame>, [u32; 2]) {
        let ping = self.send(PING, &[]);
        let mut all = Vec::new();
        loop {
            let f = self.read().unwrap_or_else(|| panic!("ended after {all:?}"));
            if (f.kind, f.sequence) == (PONG, ping) {
                let n = |i: usize| u32::from_le_bytes(f.payload[i..i + 4].try_into().unwrap());
                return (all, [n(0), n(4)]);
            }
            all.push(f);
        }
    }

    /// Everything it still says, and how it ended, without closing its stdin.
    pub fn until_it_ends(mut self) -> (Vec<Frame>, ExitStatus) {
        let all = std::iter::from_fn(|| self.read()).collect();
        (all, end_of(&mut self.child))
    }

    /// Closes its stdin. How long it took to end, and how it ended.
    pub fn close(mut self) -> (Duration, ExitStatus) {
        let start = Instant::now();
        drop(self.stdin.take());
        let status = end_of(&mut self.child);
        (start.elapsed(), status)
    }

    /// One over: speech in, what goes on the air out, the end-of-over signal included.
    pub fn over(&mut self, call: &str, speech: &[i16]) -> Vec<i16> {
        self.send(TX_BEGIN, call.as_bytes());
        let mut air = Vec::new();
        for forty_ms in speech.chunks_exact(SPEECH_SAMPLES) {
            let asked = self.send(TX_SPEECH, &to_bytes(forty_ms));
            let f = self.read().unwrap();
            assert_eq!((f.kind, f.sequence), (TX_MODEM, asked));
            air.extend(to_samples(&f.payload));
        }
        let asked = self.send(TX_END, &[]);
        let f = self.read().unwrap();
        assert_eq!((f.kind, f.sequence), (TX_EOO, asked));
        air.extend(to_samples(&f.payload));
        air
    }

    /// Everything it says about this radio audio, given to it 40 ms at a time.
    pub fn hear(&mut self, air: &[i16]) -> Vec<Frame> {
        let mut all = Vec::new();
        for some in air.chunks(MODEM_SAMPLES) {
            let sent = self.send(RX_AUDIO, &to_bytes(some));
            loop {
                let f = self.read().unwrap();
                assert_eq!(f.sequence, sent);
                let last = f.kind == RX_STATUS;
                all.push(f);
                if last {
                    break;
                }
            }
        }
        all
    }
}

impl Drop for Helper {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// The writing end of a pipe with no room left in it, and the end nobody reads.
pub fn full_pipe() -> (PipeReader, PipeWriter) {
    let (reader, writer) = std::io::pipe().unwrap();
    let mut filler = writer.try_clone().unwrap();
    let (tell, wrote) = channel();
    // It stays stuck in its last write until the reader has gone.
    std::thread::spawn(move || {
        while filler.write_all(b".").is_ok() {
            let _ = tell.send(());
        }
    });
    while wrote.recv_timeout(Duration::from_millis(300)).is_ok() {}
    (reader, writer)
}

/// Waits for the program to end by itself, and says so if it does not.
pub fn end_of(child: &mut Child) -> ExitStatus {
    let start = Instant::now();
    while start.elapsed() < PATIENCE {
        if let Some(status) = child.try_wait().unwrap() {
            return status;
        }
        std::thread::sleep(Duration::from_millis(1));
    }
    let _ = child.kill();
    panic!("the program does not end");
}

pub fn hello(widening: bool) -> Vec<u8> {
    let [a, b] = VERSION.to_le_bytes();
    vec![a, b, u8::from(widening)]
}

pub fn statuses(said: &[Frame]) -> Vec<Status> {
    let of = said.iter().filter(|f| f.kind == RX_STATUS);
    of.map(|f| Status::decode(&f.payload).unwrap()).collect()
}

pub fn heard(said: &[Frame]) -> Vec<String> {
    let of = said.iter().filter(|f| f.kind == RX_HEARD);
    of.map(|f| String::from_utf8(f.payload.clone()).unwrap())
        .collect()
}

pub fn spoken(said: &[Frame]) -> Vec<i16> {
    let of = said.iter().filter(|f| f.kind == RX_SPEECH);
    of.flat_map(|f| to_samples(&f.payload)).collect()
}

/// Voiced "syllables" at 16 kHz: a 120 Hz pulse train through two resonances, 300 ms on and
/// 200 ms off.
pub fn speech(seconds: usize) -> Vec<i16> {
    let rate = 16_000;
    let mut state = [[0f32; 2]; 2];
    let poles = [(500.0f32, 0.97f32), (1500.0, 0.95)];
    (0..seconds * rate)
        .map(|n| {
            let on = n % (rate / 2) < rate * 3 / 10;
            let mut x = f32::from(u8::from(on && n % (rate / 120) == 0));
            for (s, (freq, r)) in state.iter_mut().zip(poles) {
                let w = std::f32::consts::TAU * freq / rate as f32;
                let y = x + 2.0 * r * w.cos() * s[0] - r * r * s[1];
                *s = [y, s[0]];
                x = y;
            }
            (x * 1_500.0) as i16
        })
        .collect()
}

/// Three seconds of a voice far too loud, cut off at the loudest, that changes every 200 ms.
pub fn shouting() -> Vec<i16> {
    let mut number = random(15);
    let mut within = |low: f32, high: f32| low + (high - low) * (number() % 1000) as f32 / 1000.0;
    let mut state = [[0f32; 2]; 2];
    let (mut pitch, mut vowel, mut gain, mut phase) = (0.0, [0.0; 2], 0.0, 0.0);
    (0..48_000)
        .map(|n| {
            if n % 3_200 == 0 {
                pitch = within(80.0, 300.0) / 16_000.0;
                vowel = [within(250.0, 800.0), within(900.0, 2_500.0)];
                gain = within(500.0, 60_000.0);
            }
            phase += pitch;
            let mut x = 0.0;
            if phase >= 1.0 {
                phase -= 1.0;
                x = 1.0;
            }
            for (s, freq) in state.iter_mut().zip(vowel) {
                let (w, r) = (std::f32::consts::TAU * freq / 16_000.0, 0.97);
                let y = x + 2.0 * r * w.cos() * s[0] - r * r * s[1];
                *s = [y, s[0]];
                x = y * 0.5;
            }
            (x * gain) as i16
        })
        .collect()
}

/// A fixed run of numbers, the same on every machine.
pub fn random(seed: u64) -> impl FnMut() -> u64 {
    let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    move || {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        x >> 16
    }
}
