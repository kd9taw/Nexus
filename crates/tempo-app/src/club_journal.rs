//! The host's club journal: one line per contact or change of the club, in the order the club took
//! them, written by a thread of its own.
//!
//! ⛔ **The Engine lock never waits for this file.** The radio loop takes that lock every tick and is
//! what unkeys, so Stop TX waits for whoever holds it. The club log is changed under it, so a line is
//! only handed over there, in memory ([`Writer::line`]); this thread writes and fsyncs it. A host
//! that starts reads the journal back before it takes the lock (`fdbridge::start_hosting`).
//!
//! **Nobody is told a contact is in before it is.** Whoever changed the club calls
//! [`ClubJournal::sync`] once the lock is let go: the bridge before it acks a laptop's contact, the
//! import before it says how many it added. A disk that refuses, or does not answer for
//! [`ANSWER_WITHIN`], is an error there, and the laptop keeps the contact and sends it again.
//!
//! No line is dropped meanwhile: what the disk did not take is tried again every [`RETRY`] and at
//! every `sync`, before anything newer. The lines are the club's own contacts, which the club log
//! holds in memory as well, so they need no bound of their own.
//!
//! What the Nexus before left counts too. It may have ended inside a line, or between a write and
//! its sync, and the club was just read back from that file: opening it ends such a line and syncs
//! the file, and the first `sync` waits for that as for a line of its own.

use std::io::{Read as _, Seek as _, SeekFrom, Write as _};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant};

/// How long [`ClubJournal::sync`] waits for the disk. Under the time a laptop gives a silent host
/// (`tempo_net::fdsync::DEAD_SECS`), so it hears why its contact is not in.
pub(crate) const ANSWER_WITHIN: Duration = Duration::from_secs(8);

/// How long after a failure the lines are tried again when nobody asks.
const RETRY: Duration = Duration::from_secs(1);

/// What a wait of [`ANSWER_WITHIN`] says.
pub(crate) const NO_ANSWER: &str = "the disk does not answer";

/// How long the host's screen says that the disk takes the contacts again ([`DiskSays::Again`]).
const AGAIN_SHOWN: Duration = Duration::from_secs(60);

/// The journals of this process whose thread still runs, for [`settle`].
static RUNNING: Mutex<Vec<Weak<Shared>>> = Mutex::new(Vec::new());

fn locked<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A host's club journal, held so it can be waited on once the Engine lock is let go.
#[derive(Clone, Debug)]
pub struct ClubJournal(Arc<Shared>);

/// The club log's own hold on its journal. Dropped with the club log: the thread writes what is
/// left and ends.
#[derive(Debug)]
pub(crate) struct Writer(ClubJournal);

#[derive(Debug)]
struct Shared {
    path: PathBuf,
    state: Mutex<State>,
    /// Something to do, for the thread.
    work: Condvar,
    /// A try ended, for those who wait.
    tried: Condvar,
}

/// How the journal's disk is doing, for the host's own screen ([`ClubJournal::disk`]).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DiskSays {
    /// Nothing to say.
    Fine,
    /// It does not take the club's contacts, and why.
    Refuses(String),
    /// It did not, and has taken them all since, within the last [`AGAIN_SHOWN`].
    Again,
}

#[derive(Debug, Default)]
struct State {
    /// Lines the thread has not taken yet.
    new: Vec<u8>,
    /// How many lines were handed over, and how many of them are on the disk. The file as it was
    /// opened is the first of them.
    queued: u64,
    safe: u64,
    /// Tries begun, and the last one that failed, with its reason.
    begun: u64,
    failed: u64,
    why: String,
    /// The last try failed; since when one runs; and when a disk that failed took them again.
    refuses: bool,
    trying: Option<Instant>,
    again: Option<Instant>,
    /// Somebody waits: try now, whatever [`RETRY`] says.
    asked: bool,
    closing: bool,
    over: bool,
}

impl Writer {
    /// Open the journal at `path` for appending and start its thread.
    pub(crate) fn open(path: &Path) -> std::io::Result<Writer> {
        let file = std::fs::OpenOptions::new()
            .create(true)
            .read(true)
            .append(true)
            .open(path)?;
        let cut = ends_inside_a_line(&file);
        let shared = Arc::new(Shared {
            path: path.to_path_buf(),
            state: Mutex::new(State {
                queued: 1,
                ..State::default()
            }),
            work: Condvar::new(),
            tried: Condvar::new(),
        });
        let mine = Arc::clone(&shared);
        std::thread::Builder::new()
            .name("nexus-club-log".into())
            .spawn(move || {
                let _over = Over(&mine);
                write_lines(&mine, file, cut);
            })?;
        let mut running = locked(&RUNNING);
        running.retain(|j| j.strong_count() > 0);
        running.push(Arc::downgrade(&shared));
        Ok(Writer(ClubJournal(shared)))
    }

    /// Hand one line over, after every line before it. Never waits for the disk.
    pub(crate) fn line(&self, json: &str) {
        let shared = &self.0 .0;
        let mut st = locked(&shared.state);
        st.new.extend_from_slice(json.as_bytes());
        st.new.push(b'\n');
        st.queued += 1;
        shared.work.notify_one();
    }

    pub(crate) fn journal(&self) -> ClubJournal {
        self.0.clone()
    }
}

impl Drop for Writer {
    fn drop(&mut self) {
        let shared = &self.0 .0;
        locked(&shared.state).closing = true;
        shared.work.notify_one();
    }
}

impl ClubJournal {
    /// How the disk is doing. Never waits for it.
    pub fn disk(&self) -> DiskSays {
        let st = locked(&self.0.state);
        if st.refuses {
            DiskSays::Refuses(st.why.clone())
        } else if st.trying.is_some_and(|t| t.elapsed() >= ANSWER_WITHIN) {
            DiskSays::Refuses(NO_ANSWER.into())
        } else if st.again.is_some_and(|t| t.elapsed() < AGAIN_SHOWN) {
            DiskSays::Again
        } else {
            DiskSays::Fine
        }
    }

    /// Wait until every line handed over before this call is on the disk. `Err` says why one is
    /// not: the disk refused it, or did not answer in time. The lines are kept and tried again
    /// either way.
    pub fn sync(&self) -> Result<(), String> {
        self.sync_within(ANSWER_WITHIN)
    }

    fn sync_within(&self, within: Duration) -> Result<(), String> {
        tempo_core::logbook::io_fence::off_engine_lock("a sync of the club journal");
        let until = Instant::now() + within;
        let mut st = locked(&self.0.state);
        let (lines, tries) = (st.queued, st.begun);
        loop {
            if st.safe >= lines {
                return Ok(());
            }
            if st.over {
                return Err("the journal's writer has stopped".into());
            }
            // A try begun before this call may not have had these lines, or this disk.
            if st.failed > tries {
                return Err(st.why.clone());
            }
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(NO_ANSWER.into());
            }
            st.asked = true;
            self.0.work.notify_one();
            st = self
                .0
                .tried
                .wait_timeout(st, left)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }
}

/// The journal at `path` as text, for a host about to start on it: empty when there is none yet. As
/// bytes: a line cut inside a letter is one line that cannot be read, not a file.
pub(crate) fn read(path: &Path) -> std::io::Result<String> {
    #[cfg(test)]
    seam::read(path)?;
    match std::fs::read(path) {
        Ok(bytes) => Ok(String::from_utf8_lossy(&bytes).into_owned()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e),
    }
}

/// Wait, at most `within` in all, until every line handed to a journal of this process is on the
/// disk: `only` the one at that path, or every one. A club that stopped hosting still writes its
/// last lines, so this is what a quit waits on, and a host about to read a journal again.
pub fn settle(only: Option<&Path>, within: Duration) -> Result<(), String> {
    let until = Instant::now() + within;
    let running: Vec<_> = locked(&RUNNING).iter().filter_map(Weak::upgrade).collect();
    for shared in running {
        if only.is_none_or(|p| p == shared.path) {
            ClubJournal(shared).sync_within(until.saturating_duration_since(Instant::now()))?;
        }
    }
    Ok(())
}

/// Marks the thread ended however it ends, so nobody waits for it in vain.
struct Over<'a>(&'a Shared);

impl Drop for Over<'_> {
    fn drop(&mut self) {
        locked(&self.0.state).over = true;
        self.0.tried.notify_all();
    }
}

/// Does the file end inside a line, as a full disk or a power cut leaves it? One whose end cannot be
/// read may: an empty line too many costs nothing, a line on the end of half a one is lost.
fn ends_inside_a_line(mut file: &std::fs::File) -> bool {
    let mut last = [0];
    let read = file.metadata().and_then(|m| {
        if m.len() == 0 {
            return Ok(b'\n');
        }
        file.seek(SeekFrom::End(-1))?;
        file.read_exact(&mut last)?;
        Ok(last[0])
    });
    !matches!(read, Ok(b'\n'))
}

/// The thread: everything handed over, in order, until the club log is gone and it is all written.
/// `cut`: the file as opened ends inside a line.
fn write_lines(shared: &Shared, file: std::fs::File, cut: bool) {
    let mut out = Out {
        file,
        path: &shared.path,
        kept: Vec::new(),
        put: 0,
        cut,
        unsure: false,
        folder_synced: false,
    };
    let mut failing = false;
    loop {
        let (upto, this_try) = {
            let mut st = locked(&shared.state);
            let retry_at = Instant::now() + RETRY;
            loop {
                let left = retry_at.saturating_duration_since(Instant::now());
                let waiting = st.queued > st.safe;
                if waiting && (!failing || st.asked || left.is_zero()) {
                    break;
                }
                if st.closing && !waiting {
                    return;
                }
                st = if waiting {
                    let woken = shared.work.wait_timeout(st, left);
                    woken.unwrap_or_else(PoisonError::into_inner).0
                } else {
                    let woken = shared.work.wait(st);
                    woken.unwrap_or_else(PoisonError::into_inner)
                };
            }
            out.kept.append(&mut st.new);
            st.asked = false;
            st.begun += 1;
            st.trying = Some(Instant::now());
            (st.queued, st.begun)
        };
        let done = out.put_on_disk();
        let mut st = locked(&shared.state);
        let took = st.trying.take().map_or(Duration::ZERO, |t| t.elapsed());
        match &done {
            Ok(()) => {
                st.safe = upto;
                if st.refuses || took >= ANSWER_WITHIN {
                    st.again = Some(Instant::now());
                }
            }
            Err(e) => {
                st.failed = this_try;
                st.why = e.to_string();
            }
        }
        st.refuses = done.is_err();
        drop(st);
        shared.tried.notify_all();
        // Once per failure that lasts, not once per try.
        match &done {
            Err(e) if !failing => tempo_core::applog::warn(
                "club-sync",
                &format!(
                    "the club's contacts could not be saved to {}: {e}. They are kept, and tried \
                     again every second",
                    shared.path.display()
                ),
            ),
            Ok(()) if failing => tempo_core::applog::info(
                "club-sync",
                "the club's contacts are saved to the disk again",
            ),
            _ => {}
        }
        failing = done.is_err();
    }
}

/// The file, and the lines not known to be on the disk.
struct Out<'a> {
    file: std::fs::File,
    path: &'a Path,
    /// Whole lines, oldest first.
    kept: Vec<u8>,
    /// How much of `kept` the file took, always up to the end of a line.
    put: usize,
    /// The file may end inside a line: the next one starts on a line of its own. A replay skips
    /// the broken one and an empty one.
    cut: bool,
    /// The last sync failed: what it left on the disk is unknown.
    unsure: bool,
    /// The folder is synced once, after the first sync, so a new journal's own entry in it
    /// survives a power cut.
    folder_synced: bool,
}

impl Out<'_> {
    /// Write what is left of `kept` and fsync it all.
    fn put_on_disk(&mut self) -> std::io::Result<()> {
        if self.unsure {
            // A sync can succeed without what a failed one lost, so these lines are written
            // again. Not before the disk syncs at all: one that never does would only fill up
            // with them. A replay takes a line twice as once.
            self.sync()?;
            self.unsure = false;
            self.put = 0;
            self.cut = true;
        }
        if self.cut {
            self.write(b"\n")
                .and_then(|n| if n == 1 { Ok(()) } else { Err(full()) })?;
            self.cut = false;
        }
        let from = self.put;
        let mut at = from;
        let written = loop {
            if at == self.kept.len() {
                break Ok(());
            }
            match self.write(&self.kept[at..]) {
                Ok(0) => break Err(full()),
                Ok(n) => at += n,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(e) => break Err(e),
            }
        };
        let whole = self.kept[from..at].iter().rposition(|b| *b == b'\n');
        self.put = whole.map_or(from, |i| from + i + 1);
        self.cut = self.put != at;
        written?;
        if let Err(e) = self.sync() {
            self.unsure = true;
            return Err(e);
        }
        self.kept.clear();
        self.put = 0;
        if !self.folder_synced {
            self.folder_synced = true;
            // Windows has no folder handle to sync.
            #[cfg(unix)]
            if let Some(dir) = self.path.parent() {
                if let Ok(d) = std::fs::File::open(dir) {
                    let _ = d.sync_all();
                }
            }
        }
        #[cfg(test)]
        seam::synced(self.path);
        Ok(())
    }

    fn sync(&self) -> std::io::Result<()> {
        #[cfg(test)]
        seam::sync(self.path)?;
        self.file.sync_data()
    }

    fn write(&self, bytes: &[u8]) -> std::io::Result<usize> {
        #[cfg(test)]
        let bytes = &bytes[..seam::takes(self.path, bytes.len())];
        (&self.file).write(bytes)
    }
}

fn full() -> std::io::Error {
    std::io::Error::other("the disk took no more")
}

/// A journal's disk as a test makes it, by the journal's path: every write to it asks here first.
#[cfg(test)]
pub(crate) mod seam {
    use std::collections::HashMap;
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;

    /// What the disk under one journal does.
    #[derive(Clone, Copy, PartialEq, Eq)]
    pub(crate) enum Disk {
        /// It takes every write.
        Works,
        /// It does not answer until it is something else.
        Hangs,
        /// It takes nothing.
        Refuses,
        /// It takes this many bytes of the next write and refuses everything after them.
        Tears(usize),
        /// It takes every write, and fails the sync after it.
        FailsSync,
        /// It takes every write, and cannot read the file back.
        FailsRead,
    }

    static DISKS: Mutex<Option<HashMap<PathBuf, Disk>>> = Mutex::new(None);

    pub(crate) fn set(path: &Path, disk: Disk) {
        let mut all = DISKS.lock().unwrap();
        all.get_or_insert_default().insert(path.into(), disk);
    }

    fn now(path: &Path) -> Disk {
        let all = DISKS.lock().unwrap();
        all.as_ref()
            .and_then(|all| all.get(path).copied())
            .unwrap_or(Disk::Works)
    }

    /// How many of `len` bytes the disk takes now, once it answers.
    pub(crate) fn takes(path: &Path, len: usize) -> usize {
        loop {
            match now(path) {
                Disk::Works | Disk::FailsSync | Disk::FailsRead => return len,
                Disk::Hangs => std::thread::sleep(std::time::Duration::from_millis(5)),
                Disk::Refuses => return 0,
                Disk::Tears(n) => {
                    set(path, Disk::Refuses);
                    return n.min(len);
                }
            }
        }
    }

    /// Whether the file can be read now, once the disk answers.
    pub(super) fn read(path: &Path) -> std::io::Result<()> {
        while now(path) == Disk::Hangs {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        match now(path) {
            Disk::FailsRead => Err(std::io::Error::other("the disk cannot read it")),
            _ => Ok(()),
        }
    }

    pub(super) fn sync(path: &Path) -> std::io::Result<()> {
        match now(path) {
            Disk::FailsSync => Err(std::io::Error::other("the disk lost it")),
            _ => Ok(()),
        }
    }

    static SYNCED: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

    pub(super) fn synced(path: &Path) {
        SYNCED.lock().unwrap().push(path.to_path_buf());
    }

    /// How many syncs of the journal at `path` were made.
    pub(crate) fn count(path: &Path) -> usize {
        let all = SYNCED.lock().unwrap();
        all.iter().filter(|p| p.as_path() == path).count()
    }
}
