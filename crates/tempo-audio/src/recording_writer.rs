//! The recordings' own writer: a QSO recording (the REC button) and the saved received periods
//! (Settings, "Save received periods") reach the disk on a thread of their own.
//!
//! # Why a thread
//!
//! The radio loop used to write them itself: the REC file on every 20 ms tick, a period's file
//! under the Engine lock just after our own over had keyed. The loop is what ends a transmission,
//! so while the recordings folder did not answer (a network share gone, a disk asleep), Stop TX,
//! letting go of PTT, the TX watchdog and Tune off all waited for it. Now the loop hands the audio
//! over, in memory, and goes on.
//!
//! # What does not change
//!
//! The files: the same names, the same samples in the same order, the REC file's header brought up
//! to date about once a second ([`WavSink`]). One thread takes everything in the order it was
//! handed over.
//!
//! # A disk that cannot keep up
//!
//! What waits is bounded. A folder that comes back within [`REC_WAITS`] of audio costs a recording
//! nothing; past that the recording STOPS, and says so, rather than go on with a hole in it. What
//! was handed over before still goes to the file when the disk answers. A received period that does
//! not fit in [`PERIODS_WAIT`] is not saved, and that is said too. A write the disk refuses ends the
//! recording the same way. The radio loop reads the words with [`RecordingWriter::news`].
//!
//! # Closing Nexus
//!
//! The radio loop ends its recording before it tells the quit it has stopped, and the quit then
//! waits, bounded, for everything handed over to be in its file ([`settle`]). The Windows update
//! waits the same way with the recording still running: its file is whole up to then.

use crate::voice::WavSink;
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant};

/// How much of a QSO recording may wait for the disk, in 12 kHz samples: 5 minutes (14 MB).
const REC_WAITS: usize = 5 * 60 * crate::voice::VOICE_RATE as usize;

/// How much received audio may wait to be saved as periods: 10 minutes (29 MB). One period always
/// may, however long.
const PERIODS_WAIT: usize = 10 * 60 * crate::voice::VOICE_RATE as usize;

/// Something for the operator to read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct News {
    /// The recording ([`RecordingWriter::start`]) that is over because of it, if one is.
    pub ended: Option<u32>,
    pub words: String,
}

enum Op {
    /// Create the file of recording `id`.
    Start { id: u32, path: PathBuf },
    /// Audio of recording `id`.
    Audio { id: u32, samples: Vec<f32> },
    /// Recording `id` is over: close its file.
    End { id: u32 },
    /// One received period, a file of its own.
    Period { path: PathBuf, samples: Vec<f32> },
}

#[derive(Default)]
struct State {
    ops: VecDeque<Op>,
    /// Samples handed over and not yet written, of the recordings and of the periods.
    rec_waiting: usize,
    periods_waiting: usize,
    news: VecDeque<News>,
    /// The recording stopped for want of a disk: nothing more of it is taken.
    given_up: Option<u32>,
    /// How many times [`settle`] has asked, and the newest ask answered.
    asked: u64,
    answered: u64,
    /// The radio loop is gone: write what is left, close the file, end.
    closing: bool,
    /// The thread has ended (or could never start): there is nothing to wait for.
    over: bool,
}

impl State {
    /// Kept for the radio loop, and in the diagnostic log: news of a recording's end can come
    /// after the loop has gone.
    fn say(&mut self, ended: Option<u32>, words: String) {
        tempo_core::applog::warn("recording", &words);
        self.news.push_back(News { ended, words });
    }
}

#[derive(Default)]
struct Shared {
    state: Mutex<State>,
    /// The thread waits here for work.
    work: Condvar,
    /// [`settle`] waits here for its answer.
    written: Condvar,
}

/// Every writer in the process, for [`settle`]. A thread keeps its own alive until it ends.
static WRITERS: Mutex<Vec<Weak<Shared>>> = Mutex::new(Vec::new());

/// The radio loop's end of it. No thread exists until there is something to write. Nothing here
/// touches a disk or waits for one.
#[derive(Default)]
pub(crate) struct RecordingWriter {
    shared: Option<Arc<Shared>>,
    last_id: u32,
}

impl RecordingWriter {
    /// Start a recording into a new file at `path`. A file that cannot be made is [`Self::news`].
    pub fn start(&mut self, path: impl Into<PathBuf>) -> u32 {
        self.last_id += 1;
        let id = self.last_id;
        let path = path.into();
        self.submit(|st| {
            if st.over {
                st.say(Some(id), "Could not start QSO recording: no writer".into());
                return;
            }
            st.ops.push_back(Op::Start { id, path });
        });
        id
    }

    /// The next audio of recording `id`, 12 kHz mono.
    pub fn audio(&mut self, id: u32, samples: &[f32]) {
        if samples.is_empty() {
            return;
        }
        self.submit(|st| {
            if st.given_up == Some(id) {
                return;
            }
            if st.over || st.rec_waiting + samples.len() > REC_WAITS {
                st.given_up = Some(id);
                st.say(
                    Some(id),
                    format!(
                        "QSO recording stopped: the recordings folder did not keep up, and {} \
                         minutes of audio were waiting for it. They are saved if it answers again.",
                        REC_WAITS / (60 * crate::voice::VOICE_RATE as usize)
                    ),
                );
                return;
            }
            st.rec_waiting += samples.len();
            st.ops.push_back(Op::Audio {
                id,
                samples: samples.to_vec(),
            });
        });
    }

    /// Recording `id` is over: its file is closed once everything before this is in it.
    pub fn end(&mut self, id: u32) {
        self.submit(|st| st.ops.push_back(Op::End { id }));
    }

    /// Save one received period as a file at `path`.
    pub fn period(&mut self, path: PathBuf, samples: Vec<f32>) {
        self.submit(|st| {
            let full = st.periods_waiting > 0 && st.periods_waiting + samples.len() > PERIODS_WAIT;
            if st.over || full {
                let words = "period WAV save failed: the recordings folder is not keeping up, and \
                             this period was not saved";
                st.say(None, words.into());
                return;
            }
            st.periods_waiting += samples.len();
            st.ops.push_back(Op::Period { path, samples });
        });
    }

    /// The oldest thing to tell the operator, once.
    pub fn news(&self) -> Option<News> {
        lock(&self.shared.as_ref()?.state).news.pop_front()
    }

    /// Hand something over under the state's lock, which the thread never holds across a write.
    fn submit(&mut self, change: impl FnOnce(&mut State)) {
        let shared = self.shared.get_or_insert_with(start_thread);
        change(&mut lock(&shared.state));
        shared.work.notify_one();
    }
}

impl Drop for RecordingWriter {
    /// The thread writes what it was given, closes the file and ends. Not waited for here: the
    /// radio loop drops this. [`settle`] is the wait.
    fn drop(&mut self) {
        if let Some(shared) = &self.shared {
            lock(&shared.state).closing = true;
            shared.work.notify_one();
        }
    }
}

/// Wait until everything handed over so far, by every radio loop in this process, is in its file
/// and the files are whole, for at most `within`; whether it is. For a quit and for the Windows
/// update. Never on the radio loop, and never holding the Engine lock.
pub fn settle(within: Duration) -> bool {
    let writers = lock(&WRITERS).iter().filter_map(Weak::upgrade).collect();
    settle_these(writers, within)
}

fn settle_these(writers: Vec<Arc<Shared>>, within: Duration) -> bool {
    let deadline = Instant::now() + within;
    // All are asked before any is waited for, so they share the time.
    let asked: Vec<(Arc<Shared>, u64)> = writers
        .into_iter()
        .map(|shared| {
            let mut st = lock(&shared.state);
            st.asked += 1;
            let ask = st.asked;
            drop(st);
            shared.work.notify_one();
            (shared, ask)
        })
        .collect();
    asked.into_iter().all(|(shared, ask)| {
        let left = deadline.saturating_duration_since(Instant::now());
        let (st, _) = shared
            .written
            .wait_timeout_while(lock(&shared.state), left, |st| {
                st.answered < ask && !st.over
            })
            .unwrap_or_else(PoisonError::into_inner);
        st.answered >= ask || st.over
    })
}

fn start_thread() -> Arc<Shared> {
    let shared = Arc::new(Shared::default());
    let mut all = lock(&WRITERS);
    all.retain(|w| w.strong_count() > 0);
    all.push(Arc::downgrade(&shared));
    drop(all);
    let theirs = Arc::clone(&shared);
    if let Err(e) = std::thread::Builder::new()
        .name("nexus-recordings".into())
        .spawn(move || run(&theirs))
    {
        tempo_core::applog::warn("recording", &format!("no thread to write recordings: {e}"));
        lock(&shared.state).over = true;
    }
    shared
}

/// Says the thread is over however it ends, so nobody waits for one that is gone.
struct Over<'a>(&'a Shared);
impl Drop for Over<'_> {
    fn drop(&mut self) {
        lock(&self.0.state).over = true;
        self.0.written.notify_all();
    }
}

fn run(shared: &Shared) {
    let _over = Over(shared);
    let mut open: Option<(u32, WavSink)> = None;
    loop {
        // Everything waiting, and the newest ask made by then: what was handed over before an ask
        // is in the batch taken with it, or in an earlier one.
        let (batch, ask, asked, closing) = {
            let mut st = shared
                .work
                .wait_while(lock(&shared.state), |st| {
                    st.ops.is_empty() && st.asked == st.answered && !st.closing
                })
                .unwrap_or_else(PoisonError::into_inner);
            let batch = std::mem::take(&mut st.ops);
            (batch, st.asked, st.asked > st.answered, st.closing)
        };
        for op in batch {
            write(shared, &mut open, op);
        }
        if closing {
            finish(shared, open.take());
        }
        if asked {
            let checked = open.as_mut().map(|(id, sink)| (*id, sink.checkpoint()));
            if let Some((id, Err(e))) = checked {
                open = None;
                stopped(shared, id, &e);
            }
        }
        let mut st = lock(&shared.state);
        st.answered = st.answered.max(ask);
        let done = closing && st.ops.is_empty();
        drop(st);
        shared.written.notify_all();
        if done {
            return;
        }
    }
}

/// One thing handed over, written.
fn write(shared: &Shared, open: &mut Option<(u32, WavSink)>, op: Op) {
    match op {
        Op::Start { id, path } => {
            finish(shared, open.take());
            match WavSink::create(&path) {
                Ok(sink) => *open = Some((id, sink)),
                Err(e) => tell(
                    shared,
                    Some(id),
                    format!("Could not start QSO recording: {e}"),
                ),
            }
        }
        Op::Audio { id, samples } => {
            let wrote = match open {
                Some((now, sink)) if *now == id => sink.write(&samples),
                _ => Ok(()), // the recording is over: said already
            };
            lock(&shared.state).rec_waiting -= samples.len();
            if let Err(e) = wrote {
                *open = None;
                stopped(shared, id, &e);
            }
        }
        Op::End { id } => {
            if open.as_ref().is_some_and(|(now, _)| *now == id) {
                finish(shared, open.take());
            }
        }
        Op::Period { path, samples } => {
            let wrote = crate::voice::write_wav_12k(&path, &samples);
            lock(&shared.state).periods_waiting -= samples.len();
            if let Err(e) = wrote {
                tell(shared, None, format!("period WAV save failed: {e}"));
            }
        }
    }
}

/// Close a recording's file.
fn finish(shared: &Shared, open: Option<(u32, WavSink)>) {
    if let Some((id, sink)) = open {
        if let Err(e) = sink.finish() {
            let words = format!("The end of the QSO recording may be missing: {e}");
            tell(shared, Some(id), words);
        }
    }
}

/// The disk refused audio of recording `id`.
fn stopped(shared: &Shared, id: u32, e: &std::io::Error) {
    let words = format!("QSO recording stopped, its file could not be written: {e}");
    tell(shared, Some(id), words);
}

fn tell(shared: &Shared, ended: Option<u32>, words: String) {
    lock(&shared.state).say(ended, words);
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests;
