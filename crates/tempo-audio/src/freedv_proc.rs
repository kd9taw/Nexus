//! Starts `nexus-radev2`, the program that runs FreeDV's modem, watches it and ends it.
//!
//! [`protocol`] is what the two say to each other. This is Nexus's side of it, and it trusts nothing
//! the program says:
//!
//! * Every answer must have the right length and name a frame that was sent and is not answered yet,
//!   in the order they were sent. Anything else, or too much of anything, and the program is ended.
//! * Modem audio is handed on only as the answer to speech given to [`FreedvProc::tx_speech`] within
//!   the over [`FreedvProc::tx_begin`] began: 40 ms for 40 ms. Nothing the program does can begin an
//!   over or make one longer.
//! * An over ends with the program that carried it. A program started in its place knows of none, and
//!   speech is refused until the next [`FreedvProc::tx_begin`].
//!
//! **Nothing here can key a radio.** It moves samples between its caller and a pipe. It knows no
//! radio, no sound device and no engine, and a test holds its list of what it uses to that.
//!
//! **No call here waits** for the program, a pipe or a disk. Calls leave their frame in a queue and
//! take answers from one, and both are bounded.
//!
//! When the program stops it is started again after 1, 5 and 30 seconds, and then not until
//! [`FreedvProc::start_again`]. It is noticed at once when it ends or says something wrong, and
//! within about a second when it ends while a program of its own holds its pipes. When it only falls
//! silent that takes up to six seconds, so whoever puts modem audio on the air has to watch for audio
//! that does not come. A program that is not there is [`Helper::Absent`]: this build of Nexus has no
//! FreeDV, and nothing is tried again.
//!
//! The program gets three pipes, no environment and a working directory that says nothing about the
//! user. It ends when its stdin closes, so it goes when Nexus goes. Should it be stuck then, the
//! Windows job object or the Unix ledger of [`crate::proc_util`] ends it. It stays on that ledger
//! until it has been seen to be gone.

use std::collections::VecDeque;
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ExitStatus, Stdio};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TrySendError};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

#[path = "../../freedv-helper/src/protocol.rs"]
pub mod protocol;
use protocol::*;

/// The program's file name without `.exe`, and its name in the ledger.
const NAME: &str = "nexus-radev2";

/// Frames of audio that may be without an answer before the next is refused, and frames of any kind.
/// The program gives up at [`MAX_WAITING`].
const MAX_AUDIO_UNANSWERED: usize = 200;
const MAX_UNANSWERED: usize = 250;

/// Answers of one direction kept for a caller that does not take them. The oldest go first.
const MAX_KEPT: usize = 256;

/// Radio audio that may still turn into speech, in samples. See [`Run::credit`].
const MAX_CREDIT: usize = 4_096;

/// What one program may write to stderr in a second. There is no limit for its life: the library
/// may say a line or two whenever an over begins or the station is forgotten, about 100 bytes, and
/// that may go on for days. This is ten thousand times that, each second.
const MAX_STDERR: usize = 1_048_576;

/// How often it is looked whether the program still runs, whatever its pipes say.
const LOOK: Duration = Duration::from_millis(500);

/// The most that is shown of a signal, either way: dB, and Hz of the 4,000 that 8 kHz audio has.
const MAX_SNR_DB: f32 = 99.0;
const MAX_OFFSET_HZ: f32 = 4_000.0;

/// The longest [`Report::last_words`].
const MAX_WORDS: usize = 200;

/// How FreeDV's program is doing.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Helper {
    /// FreeDV is not in use. A [`FreedvProc`] never says this: it is what there is without one.
    #[default]
    Off,
    Starting,
    Ready,
    /// It stopped, and starts again in [`Report::retry_in_secs`].
    Restarting,
    /// It stopped too often and stays off until [`FreedvProc::start_again`].
    GaveUp,
    /// This build of Nexus has no such program, or only the stand-in for one.
    Absent,
}

/// Why the program stopped the last time.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stopped {
    /// The system did not start it.
    NotStarted,
    /// It ended by itself.
    Ended,
    /// It runs but does not answer.
    Silent,
    /// It said something the protocol does not allow, or too much.
    Wrong,
    /// It said what the matter is, and ended.
    Fatal,
}

/// What the screen shows about the program.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Report {
    pub helper: Helper,
    /// While [`Helper::Restarting`]: seconds until the next start, at least 1.
    pub retry_in_secs: Option<u32>,
    /// Which try this is or will be, 1 to [`Self::tries`]: "try 2 of 3". 0 when nothing has stopped
    /// lately. With [`Helper::GaveUp`] how many were made, "did not come back after 3 tries"; then 0
    /// means that this computer could not even begin to try.
    ///
    /// It does **not** say how often the program stopped: that is once more than it was tried again.
    pub attempt: u32,
    /// How many tries there are before it stays off.
    pub tries: u32,
    /// Why it stopped the last time. Stays after it is back.
    pub stopped: Option<Stopped>,
    /// What it said when it stopped the last time, or else a sentence for [`Self::stopped`].
    pub last_words: String,
    /// What it said about itself. Only while [`Helper::Ready`].
    pub ready: Option<Ready>,
    /// Frames of radio audio and of speech it has thrown away since it was started, because this
    /// computer did not keep up.
    pub lost: [u32; 2],
}

/// Why a frame was not sent.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NotSent {
    /// There is no program that is ready.
    NotRunning,
    /// It has too much to answer already.
    Behind,
    /// An over is running: no second one, and no radio audio, which would be thrown away.
    OnAir,
    /// No over is running, or it ended with the program that carried it.
    NoOver,
    /// Not a text the signal can carry.
    BadCall,
    /// No samples, or more than one frame holds.
    BadLength,
}

/// An answer to [`FreedvProc::rx_audio`]. `asked` is what that returned.
#[derive(Clone, Debug, PartialEq)]
pub struct RxAnswer {
    pub asked: u32,
    pub what: Received,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Received {
    /// 40 ms at [`Ready::speech_rate`].
    Speech(Vec<i16>),
    /// Heard under the signal. **Nobody has checked it**, and it can be the call of the station
    /// before, also when [`Status::in_sync`] never went off. `uncertain` is the
    /// [`Status::call_uncertain`] of the same answer. A later status that has it speaks of this text
    /// as well, and when that goes off again the doubt stays: only the same call, heard twice without
    /// it, takes that away. See rule 10 in [`protocol`].
    Heard { text: String, uncertain: bool },
    /// The last answer to each frame.
    Status(Status),
}

/// Audio at 8 kHz to put on the air: the answer to [`FreedvProc::tx_speech`] or
/// [`FreedvProc::tx_end`]. `asked` is what that returned.
#[derive(Clone, Debug, PartialEq)]
pub struct TxAnswer {
    pub asked: u32,
    pub audio: Vec<i16>,
    /// The end-of-over signal. Nothing comes after it.
    pub last: bool,
}

struct Times {
    /// How often it is asked whether it is still there.
    tick: Duration,
    /// Ticks it may take to get ready, and to answer once it is. Ticks and not a time: a computer
    /// that sleeps in between counts none.
    start_ticks: u32,
    answer_ticks: u32,
    /// How long before each new start in a row.
    restart: [Duration; 3],
    /// Ready for this long, and the stops are counted from the beginning again. See [`State::fail`].
    healthy: Duration,
    /// To end by itself after its stdin closes.
    goodbye: Duration,
}

const TIMES: Times = Times {
    tick: Duration::from_secs(1),
    // A virus scanner may look at a new program first.
    start_ticks: 15,
    answer_ticks: 5,
    restart: [
        Duration::from_secs(1),
        Duration::from_secs(5),
        Duration::from_secs(30),
    ],
    healthy: Duration::from_secs(600),
    goodbye: Duration::from_millis(500),
};

/// What is started, and how it is greeted.
struct Launch {
    /// `None`: look for the one that came with Nexus.
    program: Option<PathBuf>,
    args: Vec<String>,
    widening: bool,
}

/// FreeDV's program while FreeDV is in use. Dropping this ends it.
pub struct FreedvProc {
    shared: Arc<Shared>,
}

impl FreedvProc {
    /// Start the program that came with Nexus. `widening`: speech at 48 kHz instead of 16.
    pub fn start(widening: bool) -> Self {
        Self::launch(None, widening)
    }

    /// Start this program instead.
    pub fn start_program(program: PathBuf, widening: bool) -> Self {
        Self::launch(Some(program), widening)
    }

    fn launch(program: Option<PathBuf>, widening: bool) -> Self {
        let launch = Launch {
            program,
            args: Vec::new(),
            widening,
        };
        Self::with(launch, TIMES)
    }

    fn with(launch: Launch, times: Times) -> Self {
        let it = Self {
            shared: Arc::new(Shared {
                launch,
                state: Mutex::new(State::new(times)),
                changed: Condvar::new(),
            }),
        };
        it.supervise();
        it
    }

    fn supervise(&self) {
        let its = self.shared.clone();
        let started = thread("supervisor", move || supervise(&its));
        let mut s = self.shared.lock();
        s.supervised = started.is_ok();
        if let Err(e) = started {
            s.helper = Helper::GaveUp;
            s.last_words_are(Stopped::NotStarted, &e.to_string());
        }
    }

    pub fn report(&self) -> Report {
        self.shared.lock().report()
    }

    /// A line about the receiver in the diagnostic log, beside those about the program.
    pub fn note(&self, words: &str) {
        tempo_core::applog::info("radev2", words);
    }

    /// Try again after [`Helper::GaveUp`] or [`Helper::Absent`]. Otherwise nothing.
    pub fn start_again(&self) {
        let mut s = self.shared.lock();
        if matches!(s.helper, Helper::GaveUp | Helper::Absent) {
            s.helper = Helper::Starting;
            s.attempt = 0;
            s.overs_cut = 0;
            let supervised = s.supervised;
            drop(s);
            if !supervised {
                self.supervise();
            }
            self.shared.changed.notify_all();
        }
    }

    /// 1 to 2048 samples from the radio at 8 kHz, best 20 or 40 ms at a time. Not while an over is
    /// running: the program does not listen until [`Self::tx_end`].
    ///
    /// * Call this from a worker thread, never from a sound card's callback: it takes a lock and
    ///   allocates.
    /// * [`NotSent::OnAir`] for longer than an over lasts means a [`Self::tx_end`] that never went.
    /// * No status for a second while audio is given: show no sync and no call, and say that FreeDV
    ///   does not answer. [`Self::report`] still says ready, for ever if only [`PING`] is answered.
    pub fn rx_audio(&self, audio: &[i16]) -> Result<u32, NotSent> {
        if audio.is_empty() || audio.len() * 2 > MAX_PAYLOAD {
            return Err(NotSent::BadLength);
        }
        let mut s = self.shared.lock();
        if s.running()?.over {
            return Err(NotSent::OnAir);
        }
        s.send(RX_AUDIO, &to_bytes(audio))
    }

    /// Forget the station, after a change of frequency. Answers to earlier audio no longer come, also
    /// when this is refused. The program has not forgotten the station then: ask again.
    pub fn rx_reset(&self) -> Result<(), NotSent> {
        let mut s = self.shared.lock();
        s.received.clear();
        let next = s.sequence.wrapping_add(1);
        let run = s.running()?;
        run.rx_from = next;
        // Turning the dial asks for this again and again. Once is enough with nothing sent since.
        if run.unanswered.back().is_none_or(|l| l.kind != RX_RESET) {
            s.send(RX_RESET, &[])?;
        }
        Ok(())
    }

    /// An over begins. Answers to an earlier over no longer come. Answers to radio audio given before
    /// it still do: do not play them during the over.
    /// The number that comes back is the program's that carries it ([`Self::carries`]).
    ///
    /// **Nothing here unkeys a radio.** Whoever keys one for this over has to
    ///
    /// * keep a clock of its own and unkey when no audio has come for a few hundred ms: silence is
    ///   noticed here only after seconds, or never while [`PING`] is still answered;
    /// * unkey at any [`NotSent::NotRunning`] or [`NotSent::NoOver`]. [`Self::report`] will not do for
    ///   that: after a new start it says ready again;
    /// * keep the transmit watchdog: nothing here ends an over that goes on too long;
    /// * to stop, unkey and stop playing first, then call [`Self::tx_end`] and throw away what comes,
    ///   up to a second of speech;
    /// * when Nexus quits, unkey first and then drop this.
    pub fn tx_begin(&self, call: &str) -> Result<u32, NotSent> {
        if !can_be_carried(call.as_bytes()) {
            return Err(NotSent::BadCall);
        }
        let mut s = self.shared.lock();
        if s.running()?.over {
            return Err(NotSent::OnAir);
        }
        let from = s.send(TX_BEGIN, call.as_bytes())?;
        let run = s.running()?;
        run.tx_from = from;
        run.over = true;
        let program = run.number;
        s.to_send.clear();
        Ok(program)
    }

    /// The program that an over began with still runs, as far as is known. `false` for good once it
    /// has failed, also when another has taken its place.
    pub fn carries(&self, program: u32) -> bool {
        let mut s = self.shared.lock();
        s.running().is_ok_and(|run| run.number == program)
    }

    /// 40 ms of speech at 16 kHz.
    ///
    /// [`NotSent::Behind`] is no early warning: it comes after 8 s without an answer. The program
    /// itself throws speech away that is a second late, and only [`Report::lost`] tells of it.
    pub fn tx_speech(&self, speech: &[i16; SPEECH_SAMPLES]) -> Result<u32, NotSent> {
        self.shared.lock().in_over(TX_SPEECH, &to_bytes(speech))
    }

    /// The over ends. The answer is its end-of-over signal, after those to the speech before it.
    /// There is nothing faster: whoever has to stop at once calls this and throws away what comes.
    ///
    /// [`NotSent::Behind`] leaves the over open and the receiver silent. Ask again, or drop this. A
    /// new one counts its tries from the beginning, so do not make that a habit.
    ///
    /// Take the end-of-over signal before this is dropped: a program that is closed answers no more.
    /// The last audio takes 120 ms to play: hold the transmitter for it.
    pub fn tx_end(&self) -> Result<u32, NotSent> {
        let mut s = self.shared.lock();
        let asked = s.in_over(TX_END, &[])?;
        s.running()?.over = false;
        Ok(asked)
    }

    /// Every answer to radio audio since the last call. Take them often, at least every 5 s: of more
    /// than 256 the oldest go, calls and statuses with them. Take a call off the screen when
    /// [`Status::in_sync`] goes off.
    pub fn take_received(&self) -> Vec<RxAnswer> {
        self.shared.lock().received.drain(..).collect()
    }

    /// All the audio for the air since the last call.
    pub fn take_to_send(&self) -> Vec<TxAnswer> {
        self.shared.lock().to_send.drain(..).collect()
    }
}

impl Drop for FreedvProc {
    /// Its stdin closes, which ends it. The supervisor sees to it that it has gone.
    fn drop(&mut self) {
        let mut s = self.shared.lock();
        s.closed = true;
        s.run = None;
        drop(s);
        self.shared.changed.notify_all();
    }
}

struct Shared {
    launch: Launch,
    state: Mutex<State>,
    /// The program failed, FreeDV was closed, or it is to be started again.
    changed: Condvar,
}

impl Shared {
    /// Held for as long as it takes to move a frame, never while anything waits.
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn wait<'a>(&self, s: MutexGuard<'a, State>, until: Instant) -> MutexGuard<'a, State> {
        let left = until.saturating_duration_since(Instant::now());
        let waited = self.changed.wait_timeout(s, left);
        waited.unwrap_or_else(|e| e.into_inner()).0
    }

    /// The program of this number is no good any more: no frame to it and none from it from here on.
    fn fail(&self, number: u32, why: Stopped, words: &str) {
        let mut s = self.lock();
        if s.run.as_ref().is_some_and(|r| r.number == number) {
            s.fail(why, words);
            drop(s);
            self.changed.notify_all();
        }
    }
}

struct State {
    times: Times,
    /// There is a thread to start the program.
    supervised: bool,
    closed: bool,
    helper: Helper,
    attempt: u32,
    /// Stops in the middle of an over since one was last carried to its end.
    overs_cut: u32,
    /// When a [`Helper::Restarting`] is over.
    retry_at: Instant,
    stopped: Option<Stopped>,
    last_words: String,
    lost: [u32; 2],
    /// The program that frames go to and come from. `None` from the moment it fails.
    run: Option<Run>,
    /// How the last one failed, until it has been dealt with.
    failure: Option<Failure>,
    /// Counts on from one program to the next, so that no number means two frames.
    sequence: u32,
    received: VecDeque<RxAnswer>,
    to_send: VecDeque<TxAnswer>,
}

struct Failure {
    why: Stopped,
    words: String,
    /// It had been ready, so the caller has been told already.
    was_ready: bool,
    /// It had sent a frame.
    spoke: bool,
}

/// One program, from its start until it fails.
struct Run {
    number: u32,
    /// To the thread that writes to its stdin, which closes with this.
    stdin: SyncSender<Vec<u8>>,
    unanswered: VecDeque<Sent>,
    ready: Option<(Instant, Ready)>,
    widening: bool,
    spoke: bool,
    /// Ticks since it was asked something it has to answer, a [`HELLO`] or a [`PING`].
    asked: Option<u32>,
    over: bool,
    /// Answers to earlier frames than these are not wanted any more.
    rx_from: u32,
    tx_from: u32,
    /// Samples of radio audio it has reported on and that may still turn into speech: 320 for each
    /// 40 ms. A quarter more than was sent, because a station's clock may run fast.
    credit: usize,
}

impl Run {
    /// And the frames for its stdin, no more waiting than it may have without an answer.
    fn new(number: u32, widening: bool) -> (Self, Receiver<Vec<u8>>) {
        let (stdin, frames) = sync_channel(MAX_WAITING);
        let run = Self {
            number,
            stdin,
            unanswered: VecDeque::new(),
            ready: None,
            widening,
            spoke: false,
            asked: Some(0),
            over: false,
            rx_from: 0,
            tx_from: 0,
            credit: MODEM_SAMPLES,
        };
        (run, frames)
    }
}

struct Sent {
    sequence: u32,
    kind: u8,
    samples: usize,
    /// The first of several answers has come.
    begun: bool,
    /// Kept until the status that says how certain it is.
    heard: Option<String>,
}

impl State {
    fn new(times: Times) -> Self {
        Self {
            times,
            supervised: false,
            closed: false,
            helper: Helper::Starting,
            attempt: 0,
            overs_cut: 0,
            retry_at: Instant::now(),
            stopped: None,
            last_words: String::new(),
            lost: [0; 2],
            run: None,
            failure: None,
            sequence: 0,
            received: VecDeque::new(),
            to_send: VecDeque::new(),
        }
    }

    fn report(&self) -> Report {
        let left = self.retry_at.saturating_duration_since(Instant::now());
        let ready = self.run.as_ref().and_then(|r| r.ready.as_ref());
        Report {
            helper: self.helper,
            retry_in_secs: (self.helper == Helper::Restarting)
                .then(|| (left.as_secs_f32().ceil() as u32).max(1)),
            attempt: self.attempt,
            tries: self.times.restart.len() as u32,
            stopped: self.stopped,
            last_words: self.last_words.clone(),
            ready: ready.map(|(_, r)| r.clone()),
            lost: self.lost,
        }
    }

    /// The program, if it can be given anything but a [`HELLO`].
    fn running(&mut self) -> Result<&mut Run, NotSent> {
        self.run
            .as_mut()
            .filter(|r| r.ready.is_some())
            .ok_or(NotSent::NotRunning)
    }

    fn in_over(&mut self, kind: u8, payload: &[u8]) -> Result<u32, NotSent> {
        if !self.running()?.over {
            return Err(NotSent::NoOver);
        }
        self.send(kind, payload)
    }

    fn send(&mut self, kind: u8, payload: &[u8]) -> Result<u32, NotSent> {
        let audio = matches!(kind, RX_AUDIO | TX_SPEECH);
        let run = self.run.as_mut().ok_or(NotSent::NotRunning)?;
        let most = match kind {
            RX_AUDIO | TX_SPEECH => MAX_AUDIO_UNANSWERED,
            // One at a time, and always: it shows whether the program is only behind.
            PING => MAX_WAITING,
            _ => MAX_UNANSWERED,
        };
        if run.unanswered.len() >= most {
            return Err(NotSent::Behind);
        }
        let sequence = self.sequence.wrapping_add(1);
        // Full only when it answers without reading. When the writer has gone, so has the program,
        // and the reader says so.
        if let Err(TrySendError::Full(_)) = run.stdin.try_send(frame(kind, sequence, payload)) {
            return Err(NotSent::Behind);
        }
        self.sequence = sequence;
        run.unanswered.push_back(Sent {
            sequence: self.sequence,
            kind,
            samples: if audio { payload.len() / 2 } else { 0 },
            begun: false,
            heard: None,
        });
        Ok(self.sequence)
    }

    /// Ask whether it is there, or see how long it has not answered.
    fn tick(&mut self) {
        let times = (self.times.start_ticks, self.times.answer_ticks);
        let Some(run) = self.run.as_mut() else {
            return;
        };
        let most = if run.ready.is_some() {
            times.1
        } else {
            times.0
        };
        match run.asked.as_mut() {
            Some(ticks) => {
                *ticks += 1;
                if *ticks >= most {
                    self.fail(Stopped::Silent, "");
                }
            }
            None => {
                run.asked = Some(0);
                let _ = self.send(PING, &[]);
            }
        }
    }

    /// The program is no good any more. When it stays off is counted like this:
    ///
    /// 1. Every stop counts, and the one after three tries is the last.
    /// 2. Ten minutes of being ready set that count back to nothing.
    /// 3. Stops in the middle of an over are counted besides, only an over carried to its end sets
    ///    those back, and at a stop in an over the higher count holds.
    ///
    /// So one that dies in every over goes off however far apart the overs are, and one that dies once
    /// a day while it receives does not.
    fn fail(&mut self, why: Stopped, words: &str) {
        let Some(run) = self.run.take() else {
            return;
        };
        self.received.clear();
        self.to_send.clear();
        self.failure = Some(Failure {
            why,
            words: words.into(),
            was_ready: run.ready.is_some(),
            spoke: run.spoke,
        });
        if let Some((since, _)) = run.ready {
            if since.elapsed() >= self.times.healthy {
                self.attempt = 0;
            }
            if run.over || run.unanswered.iter().any(|s| s.kind == TX_END) {
                self.attempt = self.attempt.max(self.overs_cut);
                self.overs_cut += 1;
            }
            self.has_stopped(why, words);
        }
    }

    /// Off, or on again soon.
    fn has_stopped(&mut self, why: Stopped, words: &str) {
        self.helper = Helper::GaveUp;
        if let Some(wait) = self.times.restart.get(self.attempt as usize) {
            self.attempt += 1;
            self.retry_at = Instant::now() + *wait;
            self.helper = Helper::Restarting;
        }
        self.last_words_are(why, words);
    }

    fn last_words_are(&mut self, why: Stopped, words: &str) {
        self.stopped = Some(why);
        self.last_words = plain(words);
        if self.last_words.is_empty() {
            self.last_words = match why {
                Stopped::NotStarted => "RADEV2's program did not start.",
                Stopped::Ended => "RADEV2's program ended.",
                Stopped::Silent => "RADEV2's program stopped answering.",
                Stopped::Wrong => "RADEV2's program sent something wrong.",
                Stopped::Fatal => "RADEV2's program gave up.",
            }
            .into();
        }
    }

    /// The program is gone: `code` is what it ended with by itself, `stderr` its best line there.
    fn settle(&mut self, code: Option<i32>, stderr: &str) {
        let Some(f) = self.failure.take() else {
            return;
        };
        let words = if f.words.is_empty() { stderr } else { &f.words };
        // A program that works says what the matter is before it ends with 2. The stand-in built
        // where FreeDV is left out has only stderr to say it.
        if f.why == Stopped::Ended && !f.spoke && code == Some(2) {
            self.helper = Helper::Absent;
            self.last_words_are(f.why, words);
        } else if f.was_ready {
            self.last_words_are(f.why, words);
        } else {
            self.has_stopped(f.why, words);
        }
        tempo_core::applog::info(
            "radev2",
            &format!("stopped ({:?}, code {code:?}): {}", f.why, self.last_words),
        );
    }

    /// Take one frame from the program. `Err`: it is not one that may come now.
    fn answer(&mut self, kind: u8, sequence: u32, payload: &[u8]) -> Result<(), String> {
        let Some(run) = self.run.as_mut() else {
            return Ok(());
        };
        let wrong = |what: &str| Err(format!("frame {kind:#04x} {what}"));
        if !run.unanswered.iter().any(|s| s.sequence == sequence) {
            return wrong("answers nothing");
        }
        // What was sent before it gets no answer any more, and that is right for some only.
        // Refused before it is taken off the list: [`State::fail`] looks for a [`TX_END`] there.
        while run.unanswered[0].sequence != sequence {
            let passed = &run.unanswered[0];
            if passed.begun || !matches!(passed.kind, RX_AUDIO | RX_RESET | TX_BEGIN | TX_SPEECH) {
                return wrong("came too early");
            }
            run.unanswered.pop_front();
        }
        let sent = &mut run.unanswered[0];
        let fits = match sent.kind {
            HELLO => kind == READY,
            RX_AUDIO => {
                kind == RX_STATUS || (sent.heard.is_none() && matches!(kind, RX_SPEECH | RX_HEARD))
            }
            TX_SPEECH => kind == TX_MODEM,
            TX_END => kind == TX_EOO,
            PING => kind == PONG,
            _ => false,
        };
        if !fits {
            return wrong("is no answer to what was sent");
        }
        if sent.kind == RX_AUDIO && !sent.begun {
            sent.begun = true;
            run.credit = (run.credit + sent.samples * 5 / 4).min(MAX_CREDIT);
        }

        let mut heard = None;
        let received = match kind {
            READY => {
                let mut ready = Ready::decode(payload).ok_or("short")?;
                let rate = if run.widening { 48_000 } else { 16_000 };
                if (ready.protocol, ready.speech_rate) != (VERSION, rate) {
                    return Err(format!("not the program for this Nexus: {ready:?}"));
                }
                ready.program = plain(&ready.program);
                run.ready = Some((Instant::now(), ready));
                run.asked = None;
                self.helper = Helper::Ready;
                None
            }
            PONG => {
                run.asked = None;
                let n = |i: usize| u32::from_le_bytes(payload[i..i + 4].try_into().unwrap());
                self.lost = [n(0), n(4)];
                None
            }
            TX_MODEM | TX_EOO => {
                if kind == TX_EOO {
                    self.overs_cut = 0;
                }
                if sequence >= run.tx_from {
                    let answer = TxAnswer {
                        asked: sequence,
                        audio: to_samples(payload),
                        last: kind == TX_EOO,
                    };
                    keep(&mut self.to_send, answer);
                }
                None
            }
            RX_SPEECH => {
                let samples = SPEECH_SAMPLES * if run.widening { 3 } else { 1 };
                if payload.len() != samples * 2 {
                    return wrong("has the other speech rate");
                }
                if run.credit < MODEM_SAMPLES {
                    return wrong("is more speech than there was audio for");
                }
                run.credit -= MODEM_SAMPLES;
                Some(Received::Speech(to_samples(payload)))
            }
            RX_HEARD => {
                if !can_be_carried(payload) {
                    return wrong("has a text that cannot be carried");
                }
                sent.heard = Some(String::from_utf8_lossy(payload).into_owned());
                None
            }
            _ => {
                // Bits this Nexus does not know are no fault: a later program may use them.
                let mut status = Status::decode(payload).ok_or("short")?;
                let numbers = status.snr_db.is_finite() && status.offset_hz.is_finite();
                if status.mistuned.abs() > 1 || !numbers {
                    return Err(format!("not a status: {status:?}"));
                }
                status.snr_db = status.snr_db.clamp(-MAX_SNR_DB, MAX_SNR_DB);
                status.offset_hz = status.offset_hz.clamp(-MAX_OFFSET_HZ, MAX_OFFSET_HZ);
                let uncertain = status.call_uncertain;
                heard = sent
                    .heard
                    .take()
                    .map(|text| Received::Heard { text, uncertain });
                Some(Received::Status(status))
            }
        };
        if sequence >= run.rx_from {
            for what in heard.into_iter().chain(received) {
                let answer = RxAnswer {
                    asked: sequence,
                    what,
                };
                keep(&mut self.received, answer);
            }
        }
        if !matches!(kind, RX_SPEECH | RX_HEARD) {
            run.unanswered.pop_front();
        }
        Ok(())
    }
}

fn keep<T>(answers: &mut VecDeque<T>, answer: T) {
    if answers.len() >= MAX_KEPT {
        answers.pop_front();
    }
    answers.push_back(answer);
}

/// Text from the program, fit to be shown on one line.
fn plain(text: &str) -> String {
    let one_line = text.replace(|c: char| c.is_control(), " ");
    one_line.trim().chars().take(MAX_WORDS).collect()
}

fn thread(what: &str, work: impl FnOnce() + Send + 'static) -> std::io::Result<()> {
    let named = std::thread::Builder::new().name(format!("freedv-{what}"));
    named.spawn(work).map(drop)
}

/// The supervisor's thread: start the program, see it end, and again.
fn supervise(shared: &Arc<Shared>) {
    for number in 0.. {
        match shared.launch.program.clone().or_else(bundled) {
            Some(program) => run(shared, &program, number),
            None => shared.lock().helper = Helper::Absent,
        }
        let mut s = shared.lock();
        loop {
            if s.closed {
                return;
            }
            let until = match s.helper {
                Helper::Restarting if s.retry_at <= Instant::now() => {
                    s.helper = Helper::Starting;
                    break;
                }
                Helper::Restarting => s.retry_at,
                Helper::Starting => break,
                _ => Instant::now() + Duration::from_secs(3_600),
            };
            s = shared.wait(s, until);
        }
    }
}

/// One program from its start to its end.
fn run(shared: &Arc<Shared>, program: &Path, number: u32) {
    let launch = &shared.launch;
    let mut process = match Process::start(program, &launch.args) {
        Ok(process) => process,
        Err(e) => {
            tempo_core::applog::info("radev2", &format!("not started: {e}"));
            let mut s = shared.lock();
            // The system also says "not found" when something the program needs is not there.
            if e.kind() == std::io::ErrorKind::NotFound && !program.exists() {
                s.helper = Helper::Absent;
            } else {
                let words = format!("RADEV2's program is there and does not start: {e}");
                s.has_stopped(Stopped::NotStarted, &words);
            }
            return;
        }
    };
    let (new, frames) = Run::new(number, launch.widening);
    {
        let mut s = shared.lock();
        if s.closed {
            return;
        }
        s.lost = [0; 2];
        s.run = Some(new);
        let [a, b] = VERSION.to_le_bytes();
        let _ = s.send(HELLO, &[a, b, u8::from(launch.widening)]);
    }
    let said = Arc::new(Mutex::new(Said::default()));
    if let Err(e) = process.connect(shared, number, frames, &said) {
        shared.fail(number, Stopped::NotStarted, &e.to_string());
    }

    let mut s = shared.lock();
    let mut tick = Instant::now() + s.times.tick;
    let (mut look, mut ended) = (Instant::now() + LOOK, false);
    while !s.closed && s.run.is_some() {
        if Instant::now() >= tick {
            s.tick();
            tick = Instant::now() + s.times.tick;
        } else if Instant::now() >= look {
            // Its pipes tell first, and why, unless a program of its own holds them. By the second
            // look they have been read.
            if ended {
                s.fail(Stopped::Ended, "");
            }
            ended = process.has_ended();
            look = Instant::now() + LOOK;
        } else {
            s = shared.wait(s, tick.min(look));
        }
    }
    // By itself it ends when it is told to, or when its stdout has ended already.
    let by_itself =
        matches!(&s.failure, Some(f) if matches!(f.why, Stopped::Ended | Stopped::Fatal));
    let patience = if s.closed || by_itself {
        s.times.goodbye
    } else {
        Duration::ZERO
    };
    drop(s);
    let status = process.end(patience);
    // Its last line may still be on the way.
    let late = Instant::now() + Duration::from_millis(200);
    while !said.lock().is_ok_and(|s| s.complete) && Instant::now() < late {
        std::thread::sleep(Duration::from_millis(1));
    }
    let words = said.lock().map(|s| s.best.1.clone()).unwrap_or_default();
    shared.lock().settle(status.and_then(|s| s.code()), &words);
}

/// What it wrote to stderr: of the lines that say most the newest, and whether that was all.
#[derive(Default)]
struct Said {
    best: (u8, String),
    complete: bool,
}

/// How much a line says, 0 for nothing. When Rust code panics, the message is the second of three
/// lines. The library tells its sizes each time it is opened, and that is no reason to stop.
fn says(line: &str) -> u8 {
    match line {
        "" => 0,
        l if l.starts_with("rade_open: ") && !l.contains("failed") => 0,
        l if l.starts_with("note: ") => 1,
        l if l.starts_with("thread '") => 2,
        _ => 3,
    }
}

/// The program as the system sees it. Dropping this kills it.
struct Process {
    child: Child,
    #[cfg(unix)]
    recorded: bool,
    #[cfg(windows)]
    job: isize,
}

impl Process {
    fn start(program: &Path, args: &[String]) -> std::io::Result<Self> {
        let mut command = tempo_core::process::command(program);
        command
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .env_clear();
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            // Not the path it was started by, which may lead through the user's home.
            command.arg0(NAME).current_dir("/");
        }
        // Where Windows itself is: some of its libraries do not load without it.
        #[cfg(windows)]
        if let Some(windows) = std::env::var_os("SystemRoot") {
            command.env("SystemRoot", &windows).current_dir(&windows);
        }
        let child = command.spawn()?;
        #[cfg(windows)]
        let job = crate::proc_util::assign_kill_on_close_job(&child);
        #[cfg(unix)]
        crate::proc_util::orphan_ledger::record(child.id(), NAME);
        Ok(Self {
            child,
            #[cfg(unix)]
            recorded: true,
            #[cfg(windows)]
            job,
        })
    }

    /// Does not wait, and leaves its number its own: see [`Self::reap`].
    fn has_ended(&mut self) -> bool {
        #[cfg(unix)]
        return crate::proc_util::child_has_ended(self.child.id(), false);
        #[cfg(not(unix))]
        self.child.try_wait().is_ok_and(|s| s.is_some())
    }

    /// Wait for its end, then take it off the ledger, and only then take note of how it ended. Until
    /// it is gone the next Nexus has to know of it, should this one go first. Once its end has been
    /// noted, its number may be another program's.
    fn reap(&mut self) -> Option<ExitStatus> {
        #[cfg(unix)]
        if std::mem::take(&mut self.recorded) {
            crate::proc_util::child_has_ended(self.child.id(), true);
            crate::proc_util::orphan_ledger::forget(self.child.id());
        }
        self.child.wait().ok()
    }

    /// A thread for each pipe. They end when the program does.
    fn connect(
        &mut self,
        shared: &Arc<Shared>,
        number: u32,
        frames: Receiver<Vec<u8>>,
        said: &Arc<Mutex<Said>>,
    ) -> std::io::Result<()> {
        if let Some(mut stdin) = self.child.stdin.take() {
            thread("stdin", move || {
                let _ = frames.iter().try_for_each(|f| stdin.write_all(&f));
            })?;
        }
        if let Some(stderr) = self.child.stderr.take() {
            let (shared, said) = (shared.clone(), said.clone());
            thread("stderr", move || {
                watch_stderr(stderr, &shared, number, &said);
            })?;
        }
        if let Some(stdout) = self.child.stdout.take() {
            let shared = shared.clone();
            thread("stdout", move || {
                let (why, words) = read_stdout(stdout, &shared, number);
                shared.fail(number, why, &words);
            })?;
        }
        Ok(())
    }

    /// Give it so long to end by itself, then end it. How it ended, if by itself.
    fn end(mut self, patience: Duration) -> Option<ExitStatus> {
        let until = Instant::now() + patience;
        while !self.has_ended() {
            if Instant::now() >= until {
                return None;
            }
            std::thread::sleep(Duration::from_millis(2));
        }
        self.reap()
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        // Neither does anything to a program whose end has been noted.
        let _ = self.child.kill();
        self.reap();
        #[cfg(windows)]
        if self.job != 0 {
            // SAFETY: the handle is the job's, made for this program and closed only here.
            unsafe {
                windows_sys::Win32::Foundation::CloseHandle(self.job as *mut core::ffi::c_void);
            }
        }
    }
}

/// Every frame the program sends, until one is wrong or there are no more.
fn read_stdout(stdout: impl Read, shared: &Shared, number: u32) -> (Stopped, String) {
    let mut from = BufReader::new(stdout);
    loop {
        let mut head = [0; HEADER];
        if from.read_exact(&mut head).is_err() {
            return (Stopped::Ended, String::new());
        }
        if let Some(run) = shared.lock().run.as_mut().filter(|r| r.number == number) {
            run.spoke = true;
        }
        let (kind, length, sequence) = match header(head, from_program) {
            Ok(good) => good,
            Err(problem) => return (Stopped::Wrong, problem),
        };
        let mut payload = vec![0; length];
        if from.read_exact(&mut payload).is_err() {
            return (Stopped::Ended, String::new());
        }
        if kind == FATAL {
            return (Stopped::Fatal, String::from_utf8_lossy(&payload).into());
        }
        let mut s = shared.lock();
        // Another one has taken its place, or none is wanted.
        if s.run.as_ref().is_none_or(|r| r.number != number) {
            return (Stopped::Ended, String::new());
        }
        if let Err(problem) = s.answer(kind, sequence, &payload) {
            return (Stopped::Wrong, problem);
        }
    }
}

/// The pipe closes only after the report. The program ends when it does, and its end would be taken
/// for the reason.
fn watch_stderr(mut stderr: impl Read, shared: &Shared, number: u32, said: &Mutex<Said>) {
    if read_stderr(&mut stderr, said) {
        shared.fail(number, Stopped::Wrong, "Too much on stderr.");
    }
}

/// Read all it writes there, for as long as it runs: it would stand still otherwise. `true` when
/// that is too much at a time. No line is kept longer than can be shown.
fn read_stderr(mut stderr: impl Read, said: &Mutex<Said>) -> bool {
    let keep = |line: &mut Vec<u8>| {
        let text = String::from_utf8_lossy(line).trim().to_string();
        line.clear();
        if let Ok(mut said) = said.lock() {
            if says(&text) >= said.best.0.max(1) {
                said.best = (says(&text), text);
            }
        }
    };
    let (mut line, mut some) = (Vec::new(), [0; 4_096]);
    let (mut since, mut read) = (Instant::now(), 0);
    let mut too_much = false;
    while let Ok(n @ 1..) = stderr.read(&mut some) {
        for &byte in &some[..n] {
            if byte == b'\n' {
                keep(&mut line);
            } else if line.len() < MAX_WORDS * 4 {
                line.push(byte);
            }
        }
        if since.elapsed() >= Duration::from_secs(1) {
            (since, read) = (Instant::now(), 0);
        }
        read += n;
        if read > MAX_STDERR {
            too_much = true;
            break;
        }
    }
    keep(&mut line);
    if let Ok(mut said) = said.lock() {
        said.complete = true;
    }
    too_much
}

/// Whether this build of Nexus has the program. It may still turn out to be the stand-in for one.
pub fn in_this_build() -> bool {
    bundled().is_some()
}

/// The program that came with Nexus.
fn bundled() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    bundled_in(exe.parent()?, exe.file_stem()?.to_str()?)
}

/// It has a folder of its own beside the one with the Hamlib programs, wherever a package puts that.
fn bundled_in(dir: &Path, exe_name: &str) -> Option<PathBuf> {
    crate::proc_util::bundled_candidates(exe_name, NAME)
        .iter()
        .map(|place| dir.join(place.replace("hamlib/", "freedv/")))
        .find(|p| p.is_file())
}

#[cfg(test)]
pub(crate) mod tests;
