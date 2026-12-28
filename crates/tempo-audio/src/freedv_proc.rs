//! Starts `nexus-freedv`, the program that runs FreeDV's modem, watches it and ends it.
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
//! [`FreedvProc::start_again`]. It is noticed at once when it ends or says something wrong. When it
//! only falls silent that takes up to six seconds, so whoever puts modem audio on the air has to
//! watch for audio that does not come. A program that is not there is [`Helper::Absent`]: this build
//! of Nexus has no FreeDV, and nothing is tried again.
//!
//! The program gets three pipes, no environment and a working directory that says nothing about the
//! user. It ends when its stdin closes, so it goes when Nexus goes. Should it be stuck then, the
//! Windows job object or the Unix ledger of [`crate::proc_util`] ends it.

use std::collections::VecDeque;
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ExitStatus, Stdio};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

#[path = "../../freedv-helper/src/protocol.rs"]
pub mod protocol;
use protocol::*;

/// The program's file name without `.exe`, and its name in the ledger.
const NAME: &str = "nexus-freedv";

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
    /// Which start in a row this is or will be, 1 to 3. 0 when none has failed lately.
    pub attempt: u32,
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
    /// before, also when [`Status::in_sync`] never went off.
    Heard(String),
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
    /// Ready for this long, and the starts are counted from the beginning again.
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
        let shared = Arc::new(Shared {
            state: Mutex::new(State::new(times)),
            changed: Condvar::new(),
        });
        let its = shared.clone();
        if let Err(e) = thread("supervisor", move || supervise(&its, &launch)) {
            let mut s = shared.lock();
            s.helper = Helper::GaveUp;
            s.stopped = Some(Stopped::NotStarted);
            s.last_words = e.to_string();
        }
        Self { shared }
    }

    pub fn report(&self) -> Report {
        self.shared.lock().report()
    }

    /// Try again after [`Helper::GaveUp`] or [`Helper::Absent`]. Otherwise nothing.
    pub fn start_again(&self) {
        let mut s = self.shared.lock();
        if matches!(s.helper, Helper::GaveUp | Helper::Absent) {
            s.helper = Helper::Starting;
            s.attempt = 0;
            drop(s);
            self.shared.changed.notify_all();
        }
    }

    /// 1 to 2048 samples from the radio at 8 kHz, best 20 or 40 ms at a time. Not while an over is
    /// running: the program does not listen until [`Self::tx_end`].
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

    /// Forget the station, after a change of frequency. Answers to earlier audio no longer come.
    pub fn rx_reset(&self) -> Result<(), NotSent> {
        let mut s = self.shared.lock();
        // Turning the dial asks for this again and again. Once is enough with nothing sent since.
        let last = s.running()?.unanswered.back();
        if last.is_none_or(|l| l.kind != RX_RESET) {
            let from = s.send(RX_RESET, &[])?;
            s.running()?.rx_from = from;
        }
        s.received.clear();
        Ok(())
    }

    /// An over begins. Answers to an earlier over no longer come.
    pub fn tx_begin(&self, call: &str) -> Result<(), NotSent> {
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
        s.to_send.clear();
        Ok(())
    }

    /// 40 ms of speech at 16 kHz.
    pub fn tx_speech(&self, speech: &[i16; SPEECH_SAMPLES]) -> Result<u32, NotSent> {
        self.shared.lock().in_over(TX_SPEECH, &to_bytes(speech))
    }

    /// The over ends. The answer is its end-of-over signal, after those to the speech before it.
    /// There is nothing faster: whoever has to stop at once calls this and throws away what comes.
    pub fn tx_end(&self) -> Result<u32, NotSent> {
        let mut s = self.shared.lock();
        let asked = s.in_over(TX_END, &[])?;
        s.running()?.over = false;
        Ok(asked)
    }

    /// Every answer to radio audio since the last call.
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
    closed: bool,
    helper: Helper,
    attempt: u32,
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
    stdin: Sender<Vec<u8>>,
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

struct Sent {
    sequence: u32,
    kind: u8,
    samples: usize,
    /// The first of several answers has come.
    begun: bool,
    heard: bool,
}

impl State {
    fn new(times: Times) -> Self {
        Self {
            times,
            closed: false,
            helper: Helper::Starting,
            attempt: 0,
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
        let most = [MAX_UNANSWERED, MAX_AUDIO_UNANSWERED][usize::from(audio)];
        if run.unanswered.len() >= most {
            return Err(NotSent::Behind);
        }
        self.sequence = self.sequence.wrapping_add(1);
        run.unanswered.push_back(Sent {
            sequence: self.sequence,
            kind,
            samples: if audio { payload.len() / 2 } else { 0 },
            begun: false,
            heard: false,
        });
        // When the writer has gone, so has the program, and the reader says so.
        let _ = run.stdin.send(frame(kind, self.sequence, payload));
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
                Stopped::NotStarted => "FreeDV's program did not start.",
                Stopped::Ended => "FreeDV's program ended.",
                Stopped::Silent => "FreeDV's program stopped answering.",
                Stopped::Wrong => "FreeDV's program sent something wrong.",
                Stopped::Fatal => "FreeDV's program gave up.",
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
            "freedv",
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
        while run.unanswered[0].sequence != sequence {
            let passed = run.unanswered.pop_front();
            if !passed.is_some_and(|s| {
                !s.begun && matches!(s.kind, RX_AUDIO | RX_RESET | TX_BEGIN | TX_SPEECH)
            }) {
                return wrong("came too early");
            }
        }
        let sent = &mut run.unanswered[0];
        let fits = match sent.kind {
            HELLO => kind == READY,
            RX_AUDIO => kind == RX_STATUS || (!sent.heard && matches!(kind, RX_SPEECH | RX_HEARD)),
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
        sent.heard |= kind == RX_HEARD;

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
                Some(Received::Heard(
                    String::from_utf8_lossy(payload).into_owned(),
                ))
            }
            _ => {
                let status = Status::decode(payload).ok_or("short")?;
                let numbers = status.snr_db.is_finite() && status.offset_hz.is_finite();
                if payload[0] > 3 || status.mistuned.abs() > 1 || !numbers {
                    return Err(format!("not a status: {status:?}"));
                }
                Some(Received::Status(status))
            }
        };
        if let Some(what) = received.filter(|_| sequence >= run.rx_from) {
            let answer = RxAnswer {
                asked: sequence,
                what,
            };
            keep(&mut self.received, answer);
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
fn supervise(shared: &Arc<Shared>, launch: &Launch) {
    for number in 0.. {
        match launch.program.clone().or_else(bundled) {
            Some(program) => run(shared, launch, &program, number),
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
fn run(shared: &Arc<Shared>, launch: &Launch, program: &Path, number: u32) {
    let mut process = match Process::start(program, &launch.args) {
        Ok(process) => process,
        Err(e) => {
            let mut s = shared.lock();
            if e.kind() == std::io::ErrorKind::NotFound {
                s.helper = Helper::Absent;
            } else {
                s.has_stopped(Stopped::NotStarted, &e.to_string());
            }
            return;
        }
    };
    let (stdin, frames) = channel();
    {
        let mut s = shared.lock();
        if s.closed {
            return;
        }
        s.lost = [0; 2];
        s.run = Some(Run {
            number,
            stdin,
            unanswered: VecDeque::new(),
            ready: None,
            widening: launch.widening,
            spoke: false,
            asked: Some(0),
            over: false,
            rx_from: 0,
            tx_from: 0,
            credit: MODEM_SAMPLES,
        });
        let [a, b] = VERSION.to_le_bytes();
        let _ = s.send(HELLO, &[a, b, u8::from(launch.widening)]);
    }
    let said = Arc::new(Mutex::new(Said::default()));
    if let Err(e) = process.connect(shared, number, frames, &said) {
        shared.fail(number, Stopped::NotStarted, &e.to_string());
    }

    let mut s = shared.lock();
    let mut tick = Instant::now() + s.times.tick;
    while !s.closed && s.run.is_some() {
        if Instant::now() >= tick {
            s.tick();
            tick = Instant::now() + s.times.tick;
        } else {
            s = shared.wait(s, tick);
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

    /// Off the ledger, once, and before it is waited for: after that its number may be another
    /// program's.
    #[cfg(unix)]
    fn forget(&mut self) {
        if std::mem::take(&mut self.recorded) {
            crate::proc_util::orphan_ledger::forget(self.child.id());
        }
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
                if read_stderr(stderr, &said) {
                    shared.fail(number, Stopped::Wrong, "Too much on stderr.");
                }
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
        #[cfg(unix)]
        self.forget();
        let until = Instant::now() + patience;
        loop {
            match self.child.try_wait() {
                Ok(None) if Instant::now() < until => {
                    std::thread::sleep(Duration::from_millis(2));
                }
                Ok(status) => return status,
                Err(_) => return None,
            }
        }
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        #[cfg(unix)]
        self.forget();
        // Neither does anything to a program that has been waited for.
        let _ = self.child.kill();
        let _ = self.child.wait();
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
mod tests;
