//! Reading stdin, and what waits to be dealt with.
//!
//! The reading thread never waits for the working one. It can then always see stdin close, which
//! ends the program there and then, also while the other thread is in the middle of a frame or
//! stuck on a stdout that nobody reads. The price is that something must give when too much comes:
//! see "Too slow, too much, wrong" in [`crate::protocol`].

use crate::end::end;
use crate::protocol::*;
use std::collections::VecDeque;
use std::io::{self, Read};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};

/// Audio that may wait in one direction: one second, in milliseconds.
const MAX_WAIT_MS: usize = 1_000;

/// A frame from Nexus, its length checked and nothing else.
pub enum Message {
    Hello { protocol: u16, rest: Vec<u8> },
    RxAudio(Vec<i16>),
    RxReset,
    TxBegin(Vec<u8>),
    TxSpeech(Vec<i16>),
    TxEnd,
    Ping,
}

/// The two directions audio comes in, as indexes.
const RADIO: usize = 0;
const SPEECH: usize = 1;

impl Message {
    /// `payload` has a length [`to_program`] allows for `kind`.
    fn new(kind: u8, payload: Vec<u8>) -> Self {
        match (kind, &payload[..]) {
            (HELLO, &[a, b, ref rest @ ..]) => Self::Hello {
                protocol: u16::from_le_bytes([a, b]),
                rest: rest.to_vec(),
            },
            (RX_AUDIO, audio) => Self::RxAudio(to_samples(audio)),
            (TX_BEGIN, _) => Self::TxBegin(payload),
            (TX_SPEECH, speech) => Self::TxSpeech(to_samples(speech)),
            (TX_END, _) => Self::TxEnd,
            (RX_RESET, _) => Self::RxReset,
            _ => Self::Ping,
        }
    }

    /// The direction of a frame of audio, and its samples in a millisecond and in all.
    fn audio(&self) -> Option<(usize, usize, usize)> {
        match self {
            Self::RxAudio(a) => Some((RADIO, 8, a.len())),
            Self::TxSpeech(a) => Some((SPEECH, 16, a.len())),
            _ => None,
        }
    }
}

pub enum Next {
    Message(u32, Message),
    /// What went wrong, after the last good frame. It stays that way.
    Broken(String),
}

#[derive(Default)]
struct Waiting {
    messages: VecDeque<(u32, Message)>,
    /// Samples of audio in `messages`, by direction.
    samples: [usize; 2],
    lost: [u32; 2],
    broken: Option<String>,
}

impl Waiting {
    /// `false` when it does not fit.
    fn add(&mut self, sequence: u32, message: Message) -> bool {
        if let Some((way, per_ms, samples)) = message.audio() {
            if self.samples[way] + samples > MAX_WAIT_MS * per_ms {
                self.throw_away(way);
            }
        }
        if self.messages.len() >= MAX_WAITING {
            self.throw_away(RADIO);
            self.throw_away(SPEECH);
        }
        if self.messages.len() >= MAX_WAITING {
            return false;
        }
        if let Some((way, _, samples)) = message.audio() {
            self.samples[way] += samples;
        }
        self.messages.push_back((sequence, message));
        true
    }

    fn throw_away(&mut self, way: usize) {
        let before = self.messages.len();
        self.messages
            .retain(|(_, m)| m.audio().is_none_or(|(w, ..)| w != way));
        let gone = (before - self.messages.len()) as u32;
        self.lost[way] = self.lost[way].saturating_add(gone);
        self.samples[way] = 0;
    }

    fn take(&mut self) -> Option<Next> {
        if let Some((sequence, message)) = self.messages.pop_front() {
            if let Some((way, _, samples)) = message.audio() {
                self.samples[way] -= samples;
            }
            return Some(Next::Message(sequence, message));
        }
        self.broken.clone().map(Next::Broken)
    }
}

/// The working thread's side.
pub struct Inbox(Arc<(Mutex<Waiting>, Condvar)>);

impl Inbox {
    /// Start reading stdin. The program ends when it closes.
    pub fn start() -> Self {
        let shared = Arc::new((Mutex::new(Waiting::default()), Condvar::new()));
        let inbox = Self(shared.clone());
        std::thread::spawn(move || {
            let mut stdin = io::stdin().lock();
            // Only a frame that cannot be right ends this with words. An error on the pipe is as
            // good as its end.
            if let Ok(problem) = read_all(&mut stdin, &shared) {
                lock(&shared.0).broken = Some(problem);
                shared.1.notify_one();
                // The working thread says so and ends the program, unless nobody reads its stdout.
                let _ = io::copy(&mut stdin, &mut io::sink());
            }
            end(0);
        });
        inbox
    }

    /// The next frame, waiting for one if need be.
    pub fn next(&self) -> Next {
        let (waiting, arrived) = &*self.0;
        let mut waiting = lock(waiting);
        loop {
            if let Some(next) = waiting.take() {
                return next;
            }
            waiting = arrived.wait(waiting).unwrap_or_else(|e| e.into_inner());
        }
    }

    /// Frames of audio thrown away so far, [`RX_AUDIO`] and [`TX_SPEECH`].
    pub fn lost(&self) -> [u32; 2] {
        lock(&self.0 .0).lost
    }
}

/// A panic anywhere ends the program, so no lock is ever left poisoned for somebody.
fn lock(waiting: &Mutex<Waiting>) -> MutexGuard<'_, Waiting> {
    waiting.lock().unwrap_or_else(|e| e.into_inner())
}

/// Read frames until one is wrong or too many: `Ok` with what the matter is. `Err` when the pipe ends.
fn read_all(from: &mut impl Read, shared: &(Mutex<Waiting>, Condvar)) -> io::Result<String> {
    loop {
        let mut head = [0; HEADER];
        from.read_exact(&mut head)?;
        let (kind, length, sequence) = match header(head, to_program) {
            Ok(good) => good,
            Err(problem) => return Ok(problem),
        };
        let mut payload = vec![0; length];
        from.read_exact(&mut payload)?;
        if !lock(&shared.0).add(sequence, Message::new(kind, payload)) {
            return Ok(format!("more than {MAX_WAITING} frames waiting"));
        }
        shared.1.notify_one();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn audio(ms: usize) -> Message {
        Message::RxAudio(vec![0; ms * 8])
    }

    fn numbers(w: &mut Waiting) -> Vec<u32> {
        std::iter::from_fn(|| match w.take() {
            Some(Next::Message(n, _)) => Some(n),
            _ => None,
        })
        .collect()
    }

    /// Radio audio that waits too long goes, all of it, and nothing else does.
    #[test]
    fn only_late_audio_of_the_one_direction_is_thrown_away() {
        let mut w = Waiting::default();
        assert!(w.add(0, Message::TxSpeech(vec![0; SPEECH_SAMPLES])));
        for n in 1..=25 {
            assert!(w.add(n, audio(40)));
        }
        assert!(w.add(26, Message::RxReset));
        assert_eq!(w.lost, [0, 0], "one second may wait");
        assert!(w.add(27, audio(40)));
        assert_eq!(w.lost, [25, 0]);
        assert_eq!(numbers(&mut w), [0, 26, 27]);
        assert_eq!(w.samples, [0, 0]);
    }

    /// Many short frames of audio make room for what cannot be thrown away. That alone, too many
    /// times over, does not fit.
    #[test]
    fn a_full_inbox_gives_up_audio_first() {
        let mut w = Waiting::default();
        for n in 0..MAX_WAITING as u32 {
            assert!(w.add(n, audio(1)));
        }
        assert!(w.add(1_000, Message::TxEnd));
        assert_eq!(w.lost, [MAX_WAITING as u32, 0]);
        for n in 1..MAX_WAITING as u32 {
            assert!(w.add(n, Message::Ping));
        }
        assert!(!w.add(0, Message::Ping));
        assert!(!w.add(0, audio(1)));
        assert_eq!(numbers(&mut w).len(), MAX_WAITING);
    }

    /// Ten thousand random headers, most of them made nearly right: what is let through is short
    /// enough, of a known type, and never of the other direction.
    #[test]
    fn random_headers_are_let_through_only_when_right() {
        let mut x = 1u64;
        let mut good = 0;
        for n in 0..10_000 {
            x = x.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            let mut head = (x >> 3).to_le_bytes();
            if n % 4 > 0 {
                head[0] %= 9;
                head[1] = 0;
                head[3] %= 18;
            }
            if let Ok((kind, length, _)) = header(head, to_program) {
                good += 1;
                assert!((HELLO..=PING).contains(&kind) && length <= MAX_PAYLOAD);
                assert!(!from_program(kind, length));
                // And a payload of that length is taken without a panic.
                Message::new(kind, vec![0xff; length]);
            }
        }
        assert!((500..9_000).contains(&good), "{good}");
    }
}
