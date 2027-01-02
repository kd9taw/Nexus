//! The `log.adi` lane of a session on the 1.13 path — SPEC-2 v3 **C19, D1-A**.
//!
//! When the logbook database cannot be used — a data folder on a network drive, a database a
//! newer build wrote — the session runs on `log.adi`, as 1.13 did. Since D1-A its log is held in
//! a store all the same: one in memory, loaded from `log.adi` at launch, so every reader of the
//! log has one implementation whichever path the session is on (the operator's choice: "Same
//! code, in-memory database"). What keeps `log.adi` on that path is this lane, and it keeps it
//! with 1.13's rules:
//!
//! - **A pure append is appended**, record by record, by 1.13's own append
//!   ([`Logbook::append_for_sync`]: the file made with a header if it is not there, each record
//!   written as the operator's own log writes it), and synced.
//! - **Anything else rewrites the whole file**, from the store, by 1.13's own save
//!   ([`Logbook::save_text`]: the dated snapshot, a temporary file of this process's synced before
//!   the rename, the folder synced after). The file is the file 1.13 wrote: [`Export`] of the
//!   store's rows is [`Logbook::adif`] of the same rows.
//! - **A change is saved when it is in the file.** [`LogFileWriter::wait_saved`] is what an
//!   operator's command waits for, as a 1.13 command returned once its write had happened — or
//!   had failed; the lane then tries again, where 1.13 waited for the next save.
//! - **The file another program wrote is never overwritten** — below.
//!
//! # A file another machine changed
//!
//! A data folder can be shared — `NEXUS_DATA_DIR` on a NAS, the two-computer setup of before the
//! shared station log (`super::share`), which is how several computers share one log now — and
//! then another Nexus appends to this `log.adi`. 1.13 took such appends in before every
//! rewrite (the station's recovery, under the engine lock, straight before the change and its
//! save), so its window for losing one was the width of that lock hold. The station still takes
//! the file in before a change; but the rewrite now happens later, on this lane. So right before
//! it replaces the file — before it reads the store, once the new text is made, and again with
//! the new file written and synced, the moment before the rename — the lane checks that the file
//! is still the one it last wrote, or the one the station last took in
//! ([`LogFileWriter::accept`]). If it is not, the lane does not replace it: it reports the file
//! ([`Status::foreign_write`]) and holds the rewrite until the station has taken the file in.
//! That narrows 1.13's window to the instant between the last check and the rename. It cannot
//! close it: only a lock shared across machines could.
//!
//! An append is 1.13's too: it is made whatever the file holds — appending loses nothing, once a
//! record an earlier write left unfinished at the end is closed ([`super::file_end`]) — and it
//! is the file's accounted state afterwards only when the file was accounted before it and grew by
//! exactly what was written.
//!
//! One thing 1.13 never had to handle: while the lane still owes the file changes, the file lags
//! the log, and a row it holds may be one the log has since edited or deleted. The lane knows
//! which rows the file held when this log last accounted for it — its own last rewrite and
//! appends, or the file the station last took in ([`LogFileWriter::holds`]) — and when the
//! station takes in a file while the lane still owes it changes, it takes in only the others:
//! what another machine added.
//!
//! What the station takes in reaches the store a moment after the station says so, for the store
//! commits on a thread of its own. So a rewrite replaces a file the station took in only once the
//! store holds every change up to then (`Status::taken`), whichever change the rewrite is for: one that
//! waited since before would write the other machine's contacts away.
//!
//! The rest of 1.13's trades with a shared file stay what they were, because the rules that make
//! them are unchanged: an edit made on the other machine arrives as the import rules treat a
//! restated contact, and a contact the other machine deleted comes back with this machine's next
//! rewrite. They are the price of a file with no ids and no tombstones that other loggers read.
//!
//! # A share that is away
//!
//! A share can be unmounted while Nexus runs, and leave its mount point: an empty folder on this
//! computer's own disk, at the same path. A `log.adi` made there would be another log, with the new
//! contact alone. So the lane remembers which folder it last had its file in
//! (`Lane::place`). Where the file is not there, or is another one, and the folder is not that
//! folder, nothing is written: the changes wait, and go to the file when it is back. Where the
//! folder is the same and only the file is gone, it was deleted, and is written again whole. The
//! look only decides; what holds is the write itself, for the share can go between the two: an
//! append opens a file that is there and never makes one, and a rewrite renames a new file that is
//! on the share, and gone with it.
//!
//! A share can come back under another number, changed by another computer. Whose log it has is told
//! by the contacts in it: more than half of those the file had, and it is this log's. Any other file
//! in another folder is another log. The station asks before it takes one in
//! ([`LogFileWriter::is_anothers`]), so nothing of it comes into this log, and nothing is written there.
//!
//! What waits longer than a moment is kept on this computer, so that no contact is in this
//! process's memory alone ([`LogFileWriter::keep_waiting_in`], [`super::waiting`]). A thread of its
//! own sees to it, because a share that hangs holds the lane. It lets go of a contact only once the
//! lane has read the file back and found it there (`Lane::prove`).
//!
//! The file can also be replaced by one that lacks contacts it had: an older copy put in its place.
//! It is taken in like any other, but it is not the whole log until the next rewrite
//! ([`LogFileWriter::whole`]).
//!
//! # Order
//!
//! Every change the station makes is handed to the lane in the order it was made: an append with
//! its rows ([`LogFileWriter::append`]), a rewrite ([`LogFileWriter::rewrite`]), or — for a change
//! whose rows are already in the file, like the station taking the file in — a note that nothing
//! needs writing ([`LogFileWriter::noted`]). Each is numbered as it is handed over, and the lane
//! works through them in that order: the `n`th is in the file once `n` are done
//! ([`LogFileWriter::wait_written`]). The numbering is the lane's own, not the store's revision,
//! because a change the store refused and is sent again keeps its revision, and is still one more
//! thing to write. A rewrite reads the store once the store holds every change up to its own, so
//! a rewrite can include a later append; the lane knows every row a rewrite wrote, and never
//! appends one of them again.
//!
//! One thing goes ahead of that order: a contact logged behind a rewrite the store cannot give
//! yet. The store in memory holds a commit off while a read is open on it, so an edit can wait
//! for a long read; 1.13 appended a logged contact at once, whatever else was going on, and so
//! does the lane — to the file as it stands, the edit still to come
//! (`Lane::append_ahead`). The contact's change is still counted done in order, once the
//! rewrite is in the file, and the rewrite never writes it twice.

use super::file_end::{is_of, FileEnd};
use super::mirror::{file_stamp, FileStamp, MirrorSource, Readiness, READY_WAIT};
use super::noted::Noted;
use super::waiting::Waiting;
use super::{adif_record_own_file, Export, ExportKind, Logbook, QsoRecord, RecordId, Saved};
use std::collections::{HashSet, VecDeque};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

/// How long the lane waits before it tries again a write it could not make — a disk that
/// refused, a file another machine changed.
const RETRY: Duration = Duration::from_millis(1_000);

/// While a rewrite waits for the store to take its change, how long the lane waits for the store
/// at a time before it looks at what it has been handed meanwhile — so a contact logged behind
/// that rewrite goes to the file at once ([`Lane::append_ahead`]), however long the store takes.
const BEHIND_POLL: Duration = Duration::from_millis(20);

/// How long a change may be on its way to the file before its contacts are kept on this computer
/// ([`LogFileWriter::keep_waiting_in`]). At once when a write has failed.
const KEEP_AFTER: Duration = Duration::from_secs(1);

/// How long a change may be on its way to the file before the operator is told that it is not saved
/// ([`Status::trouble`]). Longer than the store's writer tries a change before it gives it up (about
/// 21 s): that answer names the reason, and comes first.
const LATE: Duration = Duration::from_secs(30);

/// What the lane has done, for the station, a waiting command and the quit.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Status {
    /// How many changes have been handed to the lane — the number the newest one was given.
    pub sent: u64,
    /// How many of them are in the file, in the order they were handed over: every change
    /// numbered up to this is written.
    pub done: u64,
    /// The file changed under the lane — another machine or program wrote it since the lane last
    /// wrote it or the station last took it in — and the lane will not rewrite it until the station
    /// has taken it in ([`LogFileWriter::accept`]).
    pub foreign_write: bool,
    /// That file's stamp.
    pub foreign_stamp: Option<FileStamp>,
    /// The file as the lane last wrote it or the station last took it in: the one the lane may
    /// replace. `None` until one of them has happened, and after a write that could not account
    /// for every byte in the file.
    pub known: Option<FileStamp>,
    /// How many times the lane has begun a write of the file. The station's look at the file is
    /// made with no lock held, so the lane may write meanwhile: a count that has moved says the
    /// file it read may be the lane's own ([`LogFileWriter::accept`]).
    pub writes: u64,
    /// Why the last write failed, while none has succeeded since.
    pub last_error: Option<String>,
    /// Since when a change has been on its way with none reaching the file.
    pub owing_since: Option<Instant>,
    /// Whether contacts on their way are kept on this computer ([`LogFileWriter::keep_waiting_in`]).
    pub keeps: bool,
    /// The change up to which that has been done, or was tried and failed.
    pub kept: u64,
    /// How often that was begun, and which of them the lane has since found in the file
    /// (`Lane::prove`): the two are the same when nothing kept is still to be found there.
    keeping: u64,
    proved: u64,
    /// The change up to which the store must hold the log before the file is replaced: the last there
    /// was when the station took a file in.
    taken: u64,
    /// The file there that is another log's ([`LogFileWriter::is_anothers`]).
    pub another: Option<FileStamp>,
    /// The file is not where it was, so nothing is written (`Lane::may_write`).
    away: bool,
    /// The lane waits for the store, not for the file.
    behind: bool,
    /// How many contacts are kept on this computer; none when they could not be.
    waits: Option<u32>,
}

impl Status {
    /// Changes handed to the lane that are not in the file yet.
    pub fn pending(&self) -> bool {
        self.done < self.sent
    }

    /// How many.
    pub fn owed(&self) -> u64 {
        self.sent.saturating_sub(self.done)
    }

    /// Why a change is still not in the file, for the operator: a write failed, or it has been on its
    /// way for longer than any write should take ([`LATE`]), as on a share that hangs. None while
    /// nothing is owed, or only for a moment.
    pub fn trouble(&self) -> Option<String> {
        let waited = self.owing_since?.elapsed();
        match &self.last_error {
            // Told of once its contacts are kept, or could not be, so that it is told right.
            Some(_) if self.keeps && self.kept <= self.done && waited < LATE => None,
            Some(e) => Some(e.clone()),
            None => (waited >= LATE).then(|| why_not(self, waited)),
        }
    }
}

impl Status {
    /// While the log's folder is away, has another log in it or does not answer, and what was logged
    /// since is on this computer's disk: how many contacts that is.
    pub fn away(&self) -> Option<u32> {
        let hangs = self.last_error.is_none()
            && !self.behind
            && self.owing_since.is_some_and(|t| t.elapsed() >= LATE);
        self.waits.filter(|_| self.away || hangs)
    }
}

/// A change handed to the lane.
enum Msg {
    Append {
        rev: u64,
        rows: Vec<Arc<QsoRecord>>,
    },
    Rewrite {
        rev: u64,
    },
    Noted {
        rev: u64,
    },
    /// Look again: the station has taken a file in, and a rewrite held for it may go now.
    Wake,
    Flush(mpsc::SyncSender<Status>),
}

/// What the lane owes the file, in order.
enum Job {
    Append { rev: u64, rows: Vec<Arc<QsoRecord>> },
    Rewrite { rev: u64 },
    Noted { rev: u64 },
}

impl Job {
    fn rev(&self) -> u64 {
        match self {
            Job::Append { rev, .. } | Job::Rewrite { rev } | Job::Noted { rev } => *rev,
        }
    }
}

struct Shared {
    status: Mutex<Status>,
    changed: Condvar,
    /// The rows the file holds as this log last accounted for it: those of the lane's last
    /// rewrite and its appends since, or of the file the station last took in. What keeps an
    /// append from writing a row the file already holds, and what the station asks when it takes
    /// the file in ([`LogFileWriter::holds`]).
    file_ids: Mutex<HashSet<RecordId>>,
    /// The rows a rewrite that failed was to write. Its rename may have happened all the same, so
    /// the file may hold them: they are this log's own ([`LogFileWriter::holds`]), and still to be
    /// written.
    tried: Mutex<HashSet<RecordId>>,
    /// Every row this log's file has held since its last rewrite: what whose log a file is, and
    /// whether it is whole, are told by ([`is_ours`], [`LogFileWriter::whole`]).
    ours: Mutex<HashSet<RecordId>>,
    /// The rows kept on this computer; none while they are being written there.
    kept_ids: Mutex<Option<HashSet<RecordId>>>,
    /// The folder the file was last in.
    home: Mutex<Home>,
    /// The latest revision handed over.
    rev: AtomicU64,
    /// The handle is going away: the keeping thread ends.
    ended: AtomicBool,
    /// Told of every write to the file before it begins ([`LogFileWriter::tell`]).
    noted: std::sync::OnceLock<Arc<Noted>>,
}

fn lock(shared: &Shared) -> MutexGuard<'_, Status> {
    shared.status.lock().unwrap_or_else(PoisonError::into_inner)
}

fn file_ids(shared: &Shared) -> MutexGuard<'_, HashSet<RecordId>> {
    shared
        .file_ids
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

fn ours(shared: &Shared) -> MutexGuard<'_, HashSet<RecordId>> {
    shared.ours.lock().unwrap_or_else(PoisonError::into_inner)
}

fn tried(shared: &Shared) -> MutexGuard<'_, HashSet<RecordId>> {
    shared.tried.lock().unwrap_or_else(PoisonError::into_inner)
}

fn kept_ids(shared: &Shared) -> MutexGuard<'_, Option<HashSet<RecordId>>> {
    shared
        .kept_ids
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

fn home(shared: &Shared) -> MutexGuard<'_, Home> {
    shared.home.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Whether a file with the rows `now` is the log whose file had the rows `ours`: another computer
/// may have deleted some, and another log has few or none.
fn is_ours(ours: &HashSet<RecordId>, now: &HashSet<RecordId>) -> bool {
    ours.iter().filter(|id| now.contains(id)).count() * 2 > ours.len() || ours.is_empty()
}

/// Which folder `file` is in, told from another at the same path: the one a share leaves when it is
/// unmounted. None when it is not there.
fn folder_of(file: &Path) -> Option<FolderId> {
    let folder = std::fs::metadata(file.parent()?).ok()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some((folder.dev(), folder.ino()))
    }
    #[cfg(not(unix))]
    folder.created().ok()
}

#[cfg(unix)]
type FolderId = (u64, u64);
#[cfg(not(unix))]
type FolderId = std::time::SystemTime;

/// A folder as it was when it was asked for ([`LogFileWriter::folder`]).
#[derive(Debug, Clone, Copy)]
pub struct Folder(Option<FolderId>);

impl Folder {
    /// The folder `file` is in now. ⚠️ It looks at the disk.
    pub fn of(file: &Path) -> Folder {
        Folder(folder_of(file))
    }
}

/// The folder a log's file was last in, and whether its number changes under the file in it: some
/// servers work out the time a folder was made from its last change. Then a folder that answers is
/// the folder.
#[derive(Debug, Clone, Copy, Default)]
struct Home {
    folder: Option<FolderId>,
    drifts: bool,
}

impl Home {
    fn is(&self, folder: Option<FolderId>) -> bool {
        folder == self.folder || self.drifts && folder.is_some()
    }
}

/// The lane's thread and the handle onto it.
pub struct LogFileWriter {
    path: PathBuf,
    source: Arc<dyn MirrorSource>,
    /// Keeps what waits ([`Self::keep_waiting_in`]).
    keeper: Mutex<Option<std::thread::JoinHandle<()>>>,
    tx: Option<mpsc::Sender<Msg>>,
    shared: Arc<Shared>,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl std::fmt::Debug for LogFileWriter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LogFileWriter")
            .field("status", &self.status())
            .finish()
    }
}

impl LogFileWriter {
    /// Start the lane keeping `path` from `source`. Nothing in the file is accounted until the
    /// station says what it holds ([`Self::accept`]): the launch, for the file it loaded, or
    /// else the station's first look at it, as 1.13's first recovery read it.
    ///
    /// `folder` is the file's as it was asked before the launch read the file: a big log takes a
    /// while to load, and a share that went meanwhile would have its mount point taken for the log's
    /// folder.
    pub fn start(path: PathBuf, source: Arc<dyn MirrorSource>, folder: Folder) -> LogFileWriter {
        LogFileWriter::start_in(path, source, folder, RETRY)
    }

    /// The lane with its retry interval named — what a test shortens.
    pub fn with_retry(
        path: PathBuf,
        source: Arc<dyn MirrorSource>,
        retry: Duration,
    ) -> LogFileWriter {
        let folder = Folder::of(&path);
        LogFileWriter::start_in(path, source, folder, retry)
    }

    fn start_in(
        path: PathBuf,
        source: Arc<dyn MirrorSource>,
        Folder(folder): Folder,
        retry: Duration,
    ) -> LogFileWriter {
        let (tx, rx) = mpsc::channel::<Msg>();
        let shared = Arc::new(Shared {
            status: Mutex::new(Status::default()),
            changed: Condvar::new(),
            file_ids: Mutex::new(HashSet::new()),
            tried: Mutex::new(HashSet::new()),
            ours: Mutex::new(HashSet::new()),
            kept_ids: Mutex::new(None),
            home: Mutex::new(Home {
                folder,
                drifts: false,
            }),
            rev: AtomicU64::new(0),
            ended: AtomicBool::new(false),
            noted: std::sync::OnceLock::new(),
        });
        let lane = Arc::clone(&shared);
        let file = path.clone();
        let rows = Arc::clone(&source);
        let handle = std::thread::Builder::new()
            .name("nexus-log-file".into())
            .spawn(move || run(file, rows, rx, lane, retry))
            .ok();
        LogFileWriter {
            path,
            source,
            keeper: Mutex::new(None),
            tx: Some(tx),
            shared,
            handle,
        }
    }

    /// Tell `noted` of every write to the file from here on, before it begins. Once: a second is
    /// ignored.
    pub fn tell(&self, noted: Arc<Noted>) {
        let _ = self.shared.noted.set(noted);
    }

    /// Keep in `dir`, a folder on this computer, the contacts the file does not hold while a change
    /// is on its way to it, from here on ([`super::waiting`]). Once: a second is ignored.
    pub fn keep_waiting_in(&self, dir: PathBuf) {
        let mut keeper = self.keeper.lock().unwrap_or_else(PoisonError::into_inner);
        if keeper.is_some() {
            return;
        }
        let (shared, source) = (Arc::clone(&self.shared), Arc::clone(&self.source));
        let kept = Waiting::new(dir, self.path.parent().unwrap_or(Path::new("")));
        match std::thread::Builder::new()
            .name("nexus-log-waiting".into())
            .spawn(move || keep_waiting(&shared, &*source, kept))
        {
            Ok(thread) => {
                *keeper = Some(thread);
                lock(&self.shared).keeps = true;
            }
            Err(e) => crate::applog::error(
                "logbook",
                &format!("contacts on their way to log.adi are kept in memory only: {e}"),
            ),
        }
    }

    /// Whether the file is the log as this session knows it: the one the lane last wrote or the
    /// station last took in, with every contact it had before. Not when it is gone, or when one
    /// that lacks some was put in its place. ⚠️ It looks at the file.
    pub fn whole(&self) -> bool {
        let now = file_stamp(&self.path);
        now.is_some() && now == self.status().known && {
            let held = file_ids(&self.shared);
            ours(&self.shared).is_subset(&held)
        }
    }

    /// Hand a change over, numbered: the number it is written under. The count moves under the
    /// same lock as the send, so the numbers are the order the lane receives the changes in.
    fn hand_over(&self, rev: u64, msg: Msg) -> u64 {
        let mut st = lock(&self.shared);
        self.shared.rev.fetch_max(rev, Ordering::SeqCst);
        // Heard by the keeping thread.
        self.shared.changed.notify_all();
        if !st.pending() {
            st.owing_since = Some(Instant::now());
        }
        st.sent += 1;
        let n = st.sent;
        if let Some(tx) = &self.tx {
            let _ = tx.send(msg);
        }
        n
    }

    /// The change at `rev` appended `rows` at the end of the log: append them to the file. Never
    /// touches the disk here; returns at once, with the change's number
    /// ([`Self::wait_written`]).
    pub fn append(&self, rev: u64, rows: Vec<Arc<QsoRecord>>) -> u64 {
        self.hand_over(rev, Msg::Append { rev, rows })
    }

    /// The change at `rev` did anything but append: rewrite the file from the store, once the
    /// store holds it. Returns at once, with the change's number.
    pub fn rewrite(&self, rev: u64) -> u64 {
        self.hand_over(rev, Msg::Rewrite { rev })
    }

    /// The change at `rev` writes nothing to the file — its rows came from the file — and is in
    /// the file once every change before it is. Returns at once, with the change's number.
    pub fn noted(&self, rev: u64) -> u64 {
        self.hand_over(rev, Msg::Noted { rev })
    }

    /// The station has taken in the file with `stamp`, whose rows carry `ids`: the lane may
    /// replace it, for as long as the file keeps that stamp, and those are the rows it holds.
    /// Takes effect at once — the station's next look at the file finds it accounted — and wakes
    /// a rewrite held for it.
    ///
    /// Only the file the station read. `writes` is [`Status::writes`] from before it was read: a
    /// lane that has begun a write since leaves the file unaccounted, for the rows it wrote are
    /// not among `ids`, and the station's next look reads it again.
    ///
    /// It looks at no file, for it is made under the Engine lock, and on a network folder even a
    /// look waits for the share. Another machine may have changed the file since it was read;
    /// that is found where it matters: the lane compares the file with what it knows before every
    /// write over it, and the station at its next look.
    pub fn accept(&self, stamp: FileStamp, ids: HashSet<RecordId>, writes: u64) {
        {
            let mut st = lock(&self.shared);
            if st.writes == writes {
                st.known = Some(stamp);
                st.taken = self.shared.rev.load(Ordering::SeqCst);
                if st.foreign_stamp == Some(stamp) {
                    st.foreign_write = false;
                    st.foreign_stamp = None;
                }
                let mut held = file_ids(&self.shared);
                let mut ours = ours(&self.shared);
                if is_ours(&ours, &ids) {
                    ours.extend(&ids);
                }
                *held = ids;
                tried(&self.shared).clear();
            }
        }
        if let Some(tx) = &self.tx {
            let _ = tx.send(Msg::Wake);
        }
    }

    /// The folder the file is in now, asked before the file is read, for [`Self::is_anothers`].
    /// ⚠️ It looks at the disk.
    pub fn folder(&self) -> Folder {
        super::io_fence::off_engine_lock("a look at the folder of log.adi");
        Folder::of(&self.path)
    }

    /// Whether the file with `stamp`, which holds the rows `ids` and was read since `before` was
    /// asked, is another log's: it is not in the folder this log's file was in, and has half or fewer
    /// of the contacts that file had, or that one had none to tell it by. It is not to be taken in
    /// then, and the lane writes nothing there. ⚠️ It looks at the disk.
    pub fn is_anothers(&self, before: Folder, stamp: FileStamp, ids: &HashSet<RecordId>) -> bool {
        let after = self.folder();
        let home = *home(&self.shared);
        let at_home = home.folder.is_none() || home.is(before.0) && home.is(after.0);
        if at_home || {
            let ours = ours(&self.shared);
            !ours.is_empty() && is_ours(&ours, ids)
        } {
            return false;
        }
        {
            let mut st = lock(&self.shared);
            st.another = Some(stamp);
            if st.foreign_stamp == Some(stamp) {
                st.foreign_write = false;
                st.foreign_stamp = None;
            }
        }
        if let Some(tx) = &self.tx {
            let _ = tx.send(Msg::Wake);
        }
        true
    }

    /// Whether every contact of the changes numbered up to `n` is on a disk: in the file, or kept on
    /// this computer until it is ([`Self::keep_waiting_in`]).
    pub fn keeps(&self, n: u64) -> bool {
        let st = lock(&self.shared);
        st.done >= n || st.kept >= n && st.waits.is_some()
    }

    /// How many changes have been handed over so far: once that many are done, the file holds
    /// every one of them.
    pub fn sent(&self) -> u64 {
        lock(&self.shared).sent
    }

    /// Wait up to `deadline` for the file to hold every change numbered up to `n`, through the
    /// lane's retries — the quit's wait — and say why not when it does not. ⚠️ It waits: never
    /// call it holding a lock.
    pub fn wait_written(&self, n: u64, deadline: Duration) -> Result<(), String> {
        self.wait(n, deadline, false)
    }

    /// [`Self::wait_written`] for a command: it answers as soon as a write the change needs has
    /// failed, as 1.13's append and save reported a failure at once, and the contact is kept on this
    /// computer. The lane keeps trying all the same, and the change is in the file once the disk
    /// takes it. ⚠️ It waits: never call
    /// it holding a lock.
    pub fn wait_saved(&self, n: u64, deadline: Duration) -> Result<(), String> {
        self.wait(n, deadline, true)
    }

    fn wait(&self, n: u64, deadline: Duration, fail_fast: bool) -> Result<(), String> {
        super::io_fence::off_engine_lock("a wait for log.adi to hold a change");
        let until = Instant::now() + deadline;
        let mut st = lock(&self.shared);
        loop {
            if st.done >= n {
                return Ok(());
            }
            // The lane works in order, so the write it last failed is one this change waits on.
            let kept = !st.keeps || st.kept >= n;
            if let Some(why) = st.last_error.as_ref().filter(|_| fail_fast && kept) {
                return Err(why.clone());
            }
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(why_not(&st, deadline));
            }
            st = self
                .shared
                .changed
                .wait_timeout(st, left)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }

    /// Write anything owed now, and wait up to `deadline` for it to be in the file — the exit
    /// path, and a quit's wait. The status as it then stands.
    pub fn flush(&self, deadline: Duration) -> Status {
        let (reply, answer) = mpsc::sync_channel(1);
        if let Some(tx) = &self.tx {
            if tx.send(Msg::Flush(reply)).is_ok() {
                if let Ok(s) = answer.recv_timeout(deadline) {
                    return s;
                }
            }
        }
        self.status()
    }

    /// What the lane has done so far. Never waits on the disk.
    pub fn status(&self) -> Status {
        lock(&self.shared).clone()
    }

    /// Whether the file held the row `id` when this log last accounted for it — with the lane's
    /// last rewrite or an append since, or in the file the station last took in. What the
    /// station asks when it takes the file in while the lane still owes it changes: such a row is
    /// this log's own as it stood before those changes, since edited or deleted here, and not
    /// another machine's news. One of a rewrite that failed is too, for the file may have it.
    pub fn holds(&self, id: RecordId) -> bool {
        file_ids(&self.shared).contains(&id) || tried(&self.shared).contains(&id)
    }
}

impl Drop for LogFileWriter {
    /// Dropping the handle closes the channel: the lane makes what it still owes one last try,
    /// and ends. The thread is joined, so a write already in flight finishes rather than being cut
    /// off by the process exiting.
    fn drop(&mut self) {
        self.tx = None;
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
        {
            let _st = lock(&self.shared);
            self.shared.ended.store(true, Ordering::SeqCst);
            self.shared.changed.notify_all();
        }
        let keeper = self
            .keeper
            .get_mut()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some(h) = keeper.take() {
            let _ = h.join();
        }
    }
}

/// The keeping thread ([`LogFileWriter::keep_waiting_in`]): while a change is on its way to the file
/// for more than a moment, the contacts the log has and the file does not are in `kept`. A contact
/// deleted meanwhile is not in the log, and so not kept. They go once the lane has found them in the
/// file ([`Lane::prove`]).
fn keep_waiting(shared: &Shared, source: &dyn MirrorSource, mut kept: Waiting) {
    // Where the lane stood when they were last kept, and since when it stands where it does.
    let mut told: Option<(u64, u64)> = None;
    let mut since: Option<(u64, Instant)> = None;
    loop {
        let mut st = lock(shared);
        let ended = shared.ended.load(Ordering::SeqCst);
        if !st.pending() {
            since = None;
            if told.is_some() && st.proved == st.keeping {
                told = None;
                drop(st);
                say_kept(kept.set(&[], &HashSet::new()));
                *kept_ids(shared) = None;
                lock(shared).waits = None;
                continue;
            }
            if ended {
                return;
            }
            drop(shared.changed.wait(st));
            continue;
        }
        let began = match since {
            Some((done, began)) if done == st.done => began,
            _ => {
                since = Some((st.done, Instant::now()));
                Instant::now()
            }
        };
        let at = (st.sent, st.done);
        let due = ended || st.last_error.is_some() || began.elapsed() >= KEEP_AFTER;
        if due && told != Some(at) {
            // Taken before it is a new one, or the lane could take the old ones for it.
            let before = kept_ids(shared).take().unwrap_or_default();
            // Found in the file since: kept no longer.
            let found = st.proved == st.keeping;
            st.keeping += 1;
            drop(st);
            let still = if found {
                HashSet::new()
            } else {
                before.clone()
            };
            let now = keep_now(shared, source, &still, &mut kept);
            let made = say_kept(now.as_ref().map(drop));
            let waits = now.as_ref().ok().map(|ids| ids.len() as u32);
            *kept_ids(shared) = Some(now.unwrap_or(before));
            {
                let mut now = lock(shared);
                (now.kept, now.waits) = (at.0, waits);
            }
            shared.changed.notify_all();
            if ended {
                return;
            }
            // Not kept: again in a moment, for no change is numbered 0.
            told = Some(if made { at } else { (0, 0) });
            if made {
                continue;
            }
            st = lock(shared);
        } else if ended {
            return;
        }
        drop(shared.changed.wait_timeout(st, KEEP_AFTER));
    }
}

/// Keep the contacts of the log, as it now holds every change, that the file does not hold, and those
/// of `still`, not found in it yet. Which they are.
fn keep_now(
    shared: &Shared,
    source: &dyn MirrorSource,
    still: &HashSet<RecordId>,
    kept: &mut Waiting,
) -> std::io::Result<HashSet<RecordId>> {
    let rev = shared.rev.load(Ordering::SeqCst);
    if source.ready(rev, READY_WAIT) == Readiness::Behind {
        return Err(std::io::Error::other("the logbook is still being written"));
    }
    let mut rows = Vec::new();
    let held = file_ids(shared).clone();
    source
        .each(&mut |r| {
            if r.id
                .is_some_and(|id| !held.contains(&id) || still.contains(&id))
            {
                rows.push(r.clone());
            }
            ControlFlow::Continue(())
        })
        .map_err(std::io::Error::other)?;
    // A copy, not the lock: the station needs these under the Engine lock (`accept`), and with it
    // Stop TX, while this disk may hang.
    let log = ours(shared).clone();
    kept.set(&rows, &log)?;
    Ok(rows.iter().filter_map(|r| r.id).collect())
}

/// Whether it was kept; said when it was not.
fn say_kept(kept: Result<(), impl std::fmt::Display>) -> bool {
    if let Err(e) = &kept {
        crate::applog::error(
            "logbook",
            &format!("contacts on their way to log.adi are not kept on this computer: {e}"),
        );
    }
    kept.is_ok()
}

/// Why the file does not hold a change yet, in words for the operator's diagnostic log.
fn why_not(st: &Status, waited: Duration) -> String {
    if st.foreign_write {
        "log.adi was changed by another program or computer; Nexus writes it again once it has \
         taken that in"
            .to_string()
    } else if let Some(e) = &st.last_error {
        format!("log.adi could not be written: {e}")
    } else {
        format!(
            "log.adi was still being written after {:.1} s",
            waited.as_secs_f32()
        )
    }
}

/// What the lane knows between writes.
struct Lane {
    path: PathBuf,
    shared: Arc<Shared>,
    /// The foreign stamp last reported, so a refusal is logged once per file.
    reported: Option<FileStamp>,
    /// Whether the lane stopped last because a rewrite waits for the store ([`BEHIND_POLL`]).
    behind: bool,
    /// Whether a folder's number may change under the file in it ([`Home`]).
    may_drift: bool,
    /// The file last read back that lacked a contact ([`Lane::prove`]).
    lacking: Option<FileStamp>,
}

/// Where the lane finds its file ([`Lane::place`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Place {
    /// It is there.
    Ours,
    /// This log has none yet.
    New,
    /// Its folder is there, and the file was deleted from it.
    Deleted,
    /// Its folder is not there. Another may be in its place, with no log.
    Away,
    /// Another folder is in the place of its folder, with another log
    /// ([`LogFileWriter::is_anothers`]).
    Other,
    /// Another folder is in the place of its folder, with a `log.adi` the station has not read
    /// yet: the share back, and changed by another computer, or another log.
    Unread,
}

/// What the end of the file needs before an append ([`Lane::end_whole`]).
#[derive(Default)]
struct End {
    /// Written before the first record.
    first: Vec<u8>,
    /// How many bytes of the first record are there already.
    has: usize,
    /// `first` makes a contact of what was there, which the station has not read.
    adds_a_contact: bool,
}

impl Lane {
    fn status(&self) -> MutexGuard<'_, Status> {
        lock(&self.shared)
    }

    fn file_ids(&self) -> MutexGuard<'_, HashSet<RecordId>> {
        file_ids(&self.shared)
    }

    fn known(&self) -> Option<FileStamp> {
        self.status().known
    }

    fn set_known(&self, stamp: Option<FileStamp>) {
        self.status().known = stamp;
    }

    /// `k` more changes, the next in order, are in the file.
    fn advance(&self, k: u64) {
        let mut st = self.status();
        st.done += k;
        st.last_error = None;
        st.owing_since = st.pending().then(Instant::now);
        drop(st);
        self.shared.changed.notify_all();
    }

    fn fail(&self, why: String) {
        if self.status().last_error.as_deref() != Some(why.as_str()) {
            crate::applog::error("logbook", &why);
        }
        self.status().last_error = Some(why);
        self.shared.changed.notify_all();
    }

    /// The file is not the one the lane may replace: say so, once per file, and write nothing.
    /// Not always another machine: after a write that could not account for every byte, the
    /// lane's own file is unaccounted too until the station has read it.
    fn refuse_foreign(&mut self, now: Option<FileStamp>) {
        {
            let mut st = self.status();
            st.foreign_write = true;
            st.foreign_stamp = now;
        }
        if self.reported != now {
            self.reported = now;
            crate::applog::warn(
                "logbook",
                "log.adi is not the file Nexus last wrote or read (another program or computer \
                 may have written it); Nexus reads it in before it writes the file again",
            );
        }
        self.shared.changed.notify_all();
    }

    /// Where the file is now. The folder is taken for the lane's own once the file in it has this
    /// log's contacts, so a share mounted again counts as itself whatever number it gets.
    fn place(&mut self) -> Place {
        let place = self.look();
        let mut st = self.status();
        st.away = matches!(place, Place::Other | Place::Away);
        drop(st);
        place
    }

    fn look(&mut self) -> Place {
        let had = !self.file_ids().is_empty() || !ours(&self.shared).is_empty();
        let here = folder_of(&self.path);
        let there = file_stamp(&self.path);
        let (known, another) = {
            let st = self.status();
            (st.known, st.another)
        };
        let accounted = there.is_some() && there == known;
        let mut home = home(&self.shared);
        if self.may_drift && accounted && here.is_some() && home.folder.is_some() {
            home.drifts |= here != home.folder;
        }
        if there.is_none() {
            let is = *home;
            drop(home);
            return match is.folder {
                None if !had => Place::New,
                // Asked again: the share may have gone between the two looks.
                Some(_) if is.is(here) && is.is(folder_of(&self.path)) => {
                    if had {
                        Place::Deleted
                    } else {
                        Place::New
                    }
                }
                _ => Place::Away,
            };
        }
        if home.folder.is_some() && !home.is(here) && !accounted {
            return if there == another {
                Place::Other
            } else {
                Place::Unread
            };
        }
        home.folder = here.or(home.folder);
        Place::Ours
    }

    /// [`Self::place`], for a write: where it goes ([`Place::Ours`], [`Place::New`] or
    /// [`Place::Deleted`]), or none when it may not be made now. That is said, and it is tried again.
    fn may_write(&mut self) -> Option<Place> {
        let why = match self.place() {
            Place::Unread => {
                self.refuse_foreign(file_stamp(&self.path));
                return None;
            }
            Place::Away => "log.adi is not where Nexus had it: its folder is gone",
            Place::Other => {
                "the log in the folder is another one, or lacks most of the contacts it had"
            }
            may => return Some(may),
        };
        self.fail(why.into());
        None
    }

    /// 1.13's append of the change next in order ([`Self::append_rows`]), counted done. A
    /// `log.adi` that was deleted is written again whole first, from the store at `rev`.
    fn append(&mut self, rev: u64, rows: &[Arc<QsoRecord>], source: &dyn MirrorSource) -> bool {
        if !self.lacks(rows).is_empty() {
            let Some(place) = self.may_write() else {
                return false;
            };
            if place == Place::Deleted && !self.rewrite(rev, source) {
                return false;
            }
            if !self.append_rows(rows, place == Place::New, source) {
                return false;
            }
        }
        self.advance(1);
        true
    }

    /// 1.13's append: every row not already in the file, each written and synced; the file then
    /// accounted only if it was accounted before — or was not there, and this append made it, as it
    /// may only for a log that has none yet (`begin`) — and grew by exactly what was written.
    /// Counts nothing done: whether it can is the order's
    /// question ([`Self::work`]).
    fn append_rows(
        &mut self,
        rows: &[Arc<QsoRecord>],
        mut begin: bool,
        source: &dyn MirrorSource,
    ) -> bool {
        let mut fresh = self.lacks(rows);
        if fresh.is_empty() {
            return true;
        }
        super::io_fence::on_log_lane("an append to log.adi");
        #[cfg(test)]
        tests::before(&tests::BEFORE_APPEND, &self.path);
        let shared = Arc::clone(&self.shared);
        let _writing = shared.noted.get().map(|n| n.changing());
        let before = file_stamp(&self.path);
        if before.is_some() && before != self.known() && !tried(&self.shared).is_empty() {
            // The rename of a rewrite that failed may have happened, and these be in it: read first.
            self.refuse_foreign(before);
            return false;
        }
        let end = if before.is_some() {
            match self.end_whole(&mut fresh, before, source) {
                Some(end) => end,
                None => return false,
            }
        } else {
            End::default()
        };
        self.status().writes += 1;
        // No file: 1.13's append makes it, the header first, and it holds what is written here.
        // 1.13 left such a file unaccounted, and its next recovery read it back; the lane would
        // hold its next rewrite for a look the station makes only between writes.
        let accountable =
            begin && before.is_none() || before == self.known() && !end.adds_a_contact;
        let was = before.map_or(super::adif_header().len() as u64, |(len, _)| len);
        let mut written = 0u64;
        let (mut text, mut has) = (end.first, end.has);
        for r in fresh {
            // What is left to write of it, in one write with what the end of the file needs.
            text.extend_from_slice(&adif_record_own_file(r).as_bytes()[std::mem::take(&mut has)..]);
            let appended = if std::mem::take(&mut begin) {
                Logbook::append_for_sync(&self.path, r)
            } else {
                Logbook::append_to_existing(&self.path, &text)
            };
            match appended.and_then(|receipt| receipt.sync()) {
                Ok(()) => {
                    written += text.len() as u64;
                    text.clear();
                    if let Some(id) = r.id {
                        self.file_ids().insert(id);
                        ours(&self.shared).insert(id);
                    }
                }
                Err(e) => {
                    // Rows already appended are in `file_ids`, so a retry appends the rest.
                    self.set_known(None);
                    self.fail(format!("log.adi could not be appended to: {e}"));
                    return false;
                }
            }
        }
        let after = file_stamp(&self.path);
        self.set_known(match (accountable, after) {
            (true, Some((now, t))) if now == was + written => Some((now, t)),
            _ => None,
        });
        true
    }

    /// What the file, there with the stamp `before`, needs at its end before `fresh` is appended,
    /// for an earlier write may have been cut off ([`super::file_end`]). The one of `fresh` it was
    /// writing is put first. None when nothing may be appended now: that is said, and tried again.
    fn end_whole(
        &mut self,
        fresh: &mut [&Arc<QsoRecord>],
        before: Option<FileStamp>,
        source: &dyn MirrorSource,
    ) -> Option<End> {
        let end = match FileEnd::read(&self.path) {
            Ok(end) => end,
            Err(e) => {
                self.fail(format!("log.adi could not be read before an append: {e}"));
                return None;
            }
        };
        if let Some(first) = end.rest_of_header() {
            return Some(End {
                first,
                ..End::default()
            });
        }
        let begun = fresh.iter().enumerate().find_map(|(i, r)| {
            let has = end.begun(adif_record_own_file(r).as_bytes())?;
            Some((i, has))
        });
        if let Some((i, has)) = begun {
            fresh[..=i].rotate_right(1);
            return Some(End {
                has,
                ..End::default()
            });
        }
        let cut = match end.cut() {
            Ok(None) => return Some(End::default()),
            Ok(Some(cut)) => cut,
            Err(why) => {
                self.fail(format!("log.adi could not be appended to: {why}"));
                return None;
            }
        };
        if before != self.known() {
            // Another computer may be writing it this moment. Once the station has read the file as
            // it is, it is a record cut off.
            self.refuse_foreign(before);
            return None;
        }
        let contact = match cut.contact {
            Some((half, ended)) => {
                let mut known = fresh.iter().any(|r| is_of(&half, r));
                if let Err(why) = source.each(&mut |r| {
                    known |= is_of(&half, r);
                    if known {
                        ControlFlow::Break(())
                    } else {
                        ControlFlow::Continue(())
                    }
                }) {
                    self.fail(format!(
                        "the logbook could not be read to append to log.adi: {why}"
                    ));
                    return None;
                }
                (!known).then_some(ended)
            }
            None => None,
        };
        let adds_a_contact = contact.is_some();
        crate::applog::warn(
            "logbook",
            if adds_a_contact {
                "the last contact in log.adi was cut off while it was written; what there is of it \
                 is kept as a contact"
            } else {
                "the end of log.adi was cut off while it was written; it is closed before the next \
                 contact"
            },
        );
        Some(End {
            first: contact.unwrap_or(cut.close),
            has: 0,
            adds_a_contact,
        })
    }

    /// Those of `rows` the file does not hold.
    fn lacks<'a>(&self, rows: &'a [Arc<QsoRecord>]) -> Vec<&'a Arc<QsoRecord>> {
        let held = self.file_ids();
        rows.iter()
            .filter(|r| r.id.is_none_or(|id| !held.contains(&id)))
            .collect()
    }

    /// Whether the file is still `known`, the one the lane may replace — or there is none to lose.
    fn unchanged(&self, known: Option<FileStamp>) -> bool {
        let now = file_stamp(&self.path);
        now.is_none() || now == known
    }

    /// 1.13's save of the store's rows, once the store holds every change up to `upto` and what the
    /// station took in from the file, and only over the file the lane may replace.
    fn rewrite(&mut self, upto: u64, source: &dyn MirrorSource) -> bool {
        // Read together, and once: the station may take in a file at any moment from here on, and
        // that one is not replaced before the store was asked for what was in it.
        let (known, taken) = {
            let st = self.status();
            (st.known, st.taken)
        };
        match source.ready(upto.max(taken), BEHIND_POLL) {
            Readiness::Ready => {}
            Readiness::Behind => {
                self.behind = true;
                return false;
            }
            // A change the store refused is sent to it again. Until then the file has what another
            // computer added, and the store may not.
            Readiness::Lost(why) => {
                if matches!(source.ready(taken, Duration::ZERO), Readiness::Lost(_)) {
                    self.fail(format!("the logbook has not taken a change yet: {why}"));
                    return false;
                }
            }
        }
        if self.may_write().is_none() {
            return false;
        }
        let (folder, there) = (folder_of(&self.path), file_stamp(&self.path).is_some());
        let drifts = home(&self.shared).drifts;
        if !self.unchanged(known) {
            self.refuse_foreign(file_stamp(&self.path));
            return false;
        }
        super::io_fence::on_log_lane("a rewrite of log.adi");
        let mut text = Export::new(ExportKind::Adif {
            from: None,
            to: None,
        });
        let mut ids = HashSet::new();
        if let Err(why) = source.each(&mut |r| {
            text.add(r);
            if let Some(id) = r.id {
                ids.insert(id);
            }
            ControlFlow::Continue(())
        }) {
            self.fail(format!(
                "the logbook could not be read to write log.adi: {why}"
            ));
            return false;
        }
        let body = text.finish();
        // Again, now the text is made: reading a big log takes long enough for another machine
        // to have written meanwhile. And once more the moment before the rename, with the new
        // file written and synced — a big file on a network drive takes a while to write.
        if !self.unchanged(known) {
            self.refuse_foreign(file_stamp(&self.path));
            return false;
        }
        let still = || {
            #[cfg(test)]
            tests::before(&tests::BEFORE_RENAME, &self.path);
            // Over the file that was there, or in the folder that had none: a share can go while the
            // new file is written.
            let (now, at) = (file_stamp(&self.path), folder_of(&self.path));
            if there {
                now.is_some() && now == known
            } else {
                now.is_none() && (folder.is_none() || at == folder || drifts && at.is_some())
            }
        };
        let shared = Arc::clone(&self.shared);
        let _writing = shared.noted.get().map(|n| n.changing());
        // Only a log's first file may need its folder made.
        let ready = match self.path.parent() {
            Some(dir) if folder.is_none() => std::fs::create_dir_all(dir),
            _ => Ok(()),
        };
        self.status().writes += 1;
        match ready.and_then(|()| Logbook::save_text(&self.path, &body, &still)) {
            Ok(Saved::CalledOff) => {
                self.refuse_foreign(file_stamp(&self.path));
                false
            }
            Ok(Saved::Replaced(stamp)) => {
                self.set_known(stamp.map(|(t, len)| (len, t)));
                *ours(&self.shared) = ids.clone();
                *self.file_ids() = ids;
                tried(&self.shared).clear();
                self.reported = None;
                let mut st = self.status();
                st.foreign_write = false;
                st.foreign_stamp = None;
                true
            }
            Err(e) => {
                // Nothing was replaced: a save fails before its rename, and the rename is all or
                // nothing. So the file is still the one the lane may replace, and the lane simply
                // tries again. (1.13 dropped its fingerprint here and read the file back at its
                // next recovery; should the rename have happened after all, the lane's check
                // before its next rewrite finds a file it does not know, and the station reads
                // it.) The rows of the new picture are in no file this log knows of.
                tried(&self.shared).extend(ids);
                self.fail(format!("log.adi could not be written: {e}"));
                false
            }
        }
    }

    /// Work through what is owed, in order, until it is all done or a write cannot be made now —
    /// with one thing let ahead: a contact appended behind a rewrite the store cannot give yet is
    /// in the file at once ([`Self::append_ahead`]).
    fn work(&mut self, jobs: &mut VecDeque<Job>, source: &dyn MirrorSource) {
        self.behind = false;
        self.status().behind = false;
        while let Some(job) = jobs.front() {
            match job {
                Job::Noted { .. } => {
                    self.advance(1);
                    jobs.pop_front();
                }
                Job::Append { rev, rows } => {
                    let (rev, rows) = (*rev, rows.clone());
                    if !self.append(rev, &rows, source) {
                        return;
                    }
                    jobs.pop_front();
                }
                Job::Rewrite { .. } => {
                    // One rewrite for every rewrite and note in a row: a picture of the log is
                    // the newest state, not a journal of how it got there.
                    let run = jobs
                        .iter()
                        .take_while(|j| matches!(j, Job::Rewrite { .. } | Job::Noted { .. }))
                        .count();
                    let upto = jobs.iter().take(run).map(Job::rev).max().unwrap_or(0);
                    if source.ready(upto, Duration::ZERO) == Readiness::Behind
                        && !self.append_ahead(jobs, run, source)
                    {
                        return;
                    }
                    if !self.rewrite(upto, source) {
                        return;
                    }
                    jobs.drain(..run);
                    self.advance(run as u64);
                }
            }
        }
    }

    /// The contacts appended behind a rewrite the store cannot give yet, written to the file now,
    /// in the order they were logged — skipping `from` jobs, the rewrite's own run. 1.13 appended
    /// a logged contact the moment it was logged; on the store in memory an edit's commit waits
    /// for every read open on it, and a contact logged meanwhile must not wait in the file for
    /// that edit. Whether every one is in the file.
    ///
    /// Each stays in the queue, and nothing is counted done here: the file holds the changes IN
    /// ORDER only once the rewrite is in it ([`Status::done`]). When its turn comes after the
    /// rewrite, a contact the rewrite already wrote is not written twice — the rewrite's rows are
    /// the file's ([`Shared::file_ids`]) — and one it did not, its store read having come first,
    /// is appended again to the file the rewrite left.
    fn append_ahead(
        &mut self,
        jobs: &VecDeque<Job>,
        from: usize,
        source: &dyn MirrorSource,
    ) -> bool {
        for job in jobs.iter().skip(from) {
            if let Job::Append { rows, .. } = job {
                if self.lacks(rows).is_empty() {
                    continue;
                }
                let Some(place) = self.may_write() else {
                    return false;
                };
                if place == Place::Deleted {
                    // The rewrite these wait behind writes the file whole.
                    self.behind = true;
                    return false;
                }
                if !self.append_rows(rows, place == Place::New, source) {
                    return false;
                }
            }
        }
        true
    }

    /// Whether contacts are kept on this computer that were not found in the file yet.
    fn to_prove(&self) -> bool {
        let st = self.status();
        st.keeping != st.proved
    }

    /// With nothing owed, read the file back and look for the contacts kept on this computer: only
    /// then are they let go. One that is not there, though written, went with a file that was
    /// replaced since: the file is written again whole, once the station has read it.
    fn prove(&mut self, source: &dyn MirrorSource) {
        let at = self.status().keeping;
        let Some(ids) = kept_ids(&self.shared).clone() else {
            return;
        };
        if self.to_prove() && (ids.is_empty() || self.has(&ids, source)) {
            self.status().proved = at;
            self.shared.changed.notify_all();
        }
    }

    /// Whether the file, read back, has every one of `ids` the log still has.
    fn has(&mut self, ids: &HashSet<RecordId>, source: &dyn MirrorSource) -> bool {
        if self.place() != Place::Ours {
            return false;
        }
        let stamp = file_stamp(&self.path);
        if stamp != self.lacking {
            let Ok(text) = std::fs::read(&self.path) else {
                return false;
            };
            let there: HashSet<_> = super::file_calls_and_ids(&String::from_utf8_lossy(&text))
                .1
                .into_iter()
                .collect();
            let mut lacks = false;
            let looked = source.each(&mut |r| {
                lacks |=
                    r.id.is_some_and(|id| ids.contains(&id) && !there.contains(&id));
                ControlFlow::Continue(())
            });
            if looked.is_err() {
                return false;
            }
            if !lacks {
                return true;
            }
            self.lacking = stamp;
            self.file_ids().retain(|id| there.contains(id));
        }
        let rev = self.shared.rev.load(Ordering::SeqCst);
        self.rewrite(rev, source);
        false
    }
}

/// One message into the lane's queue. A wake-up queues nothing: taking any message makes the
/// lane look at its work again.
fn take(msg: Msg, jobs: &mut VecDeque<Job>, flushes: &mut Vec<mpsc::SyncSender<Status>>) {
    match msg {
        Msg::Append { rev, rows } => jobs.push_back(Job::Append { rev, rows }),
        Msg::Rewrite { rev } => jobs.push_back(Job::Rewrite { rev }),
        Msg::Noted { rev } => jobs.push_back(Job::Noted { rev }),
        Msg::Wake => {}
        Msg::Flush(reply) => flushes.push(reply),
    }
}

fn run(
    path: PathBuf,
    source: Arc<dyn MirrorSource>,
    rx: mpsc::Receiver<Msg>,
    shared: Arc<Shared>,
    retry: Duration,
) {
    super::io_fence::enter_log_lane();
    let mut lane = Lane {
        path,
        shared,
        reported: None,
        behind: false,
        // Elsewhere a folder is told by the time it was made (`folder_of`).
        may_drift: cfg!(not(unix)),
        lacking: None,
    };
    let mut jobs: VecDeque<Job> = VecDeque::new();
    let mut flushes: Vec<mpsc::SyncSender<Status>> = Vec::new();
    loop {
        let first = if jobs.is_empty() && !lane.to_prove() {
            match rx.recv() {
                Ok(m) => Some(m),
                Err(_) => return, // the handle went away, and nothing is owed
            }
        } else {
            match rx.recv_timeout(if lane.behind { BEHIND_POLL } else { retry }) {
                Ok(m) => Some(m),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => {
                    // The handle went away: one last try at what is owed, then stop — as patient
                    // as a write always was with a store still taking the change.
                    let until = Instant::now() + READY_WAIT;
                    lane.work(&mut jobs, &*source);
                    while lane.behind && Instant::now() < until {
                        lane.work(&mut jobs, &*source);
                    }
                    if jobs.is_empty() {
                        lane.prove(&*source);
                    }
                    return;
                }
            }
        };
        if let Some(m) = first {
            take(m, &mut jobs, &mut flushes);
        }
        while let Ok(m) = rx.try_recv() {
            take(m, &mut jobs, &mut flushes);
        }
        lane.work(&mut jobs, &*source);
        lane.status().behind = lane.behind;
        #[cfg(test)]
        if jobs.is_empty() {
            tests::before(&tests::AFTER_WORK, &lane.path);
        }
        if jobs.is_empty() {
            lane.prove(&*source);
        }
        // A flush is answered once the lane has done what it can — as patient as a write always
        // was with a store still taking the change, and still writing a contact logged meanwhile.
        let until = Instant::now() + READY_WAIT;
        while !flushes.is_empty() && lane.behind && Instant::now() < until {
            while let Ok(m) = rx.try_recv() {
                take(m, &mut jobs, &mut flushes);
            }
            lane.work(&mut jobs, &*source);
        }
        let now = lane.status().clone();
        for reply in flushes.drain(..) {
            let _ = reply.send(now.clone());
        }
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::logbook::adif_header;
    use crate::logbook::mirror::MirrorSource;

    pub(in crate::logbook) type Hook = Arc<dyn Fn() + Send + Sync>;

    /// What a test does the moment before a rewrite of `path` renames its new file over the old
    /// — where another machine's write can still land. One per path, so tests running beside
    /// each other never see each other's.
    pub(in crate::logbook) static BEFORE_RENAME: Mutex<Vec<(PathBuf, Hook)>> =
        Mutex::new(Vec::new());
    /// The same between the lane's look at the folder and its append.
    pub(super) static BEFORE_APPEND: Mutex<Vec<(PathBuf, Hook)>> = Mutex::new(Vec::new());
    /// The same once everything owed is written, before the file is read back.
    pub(super) static AFTER_WORK: Mutex<Vec<(PathBuf, Hook)>> = Mutex::new(Vec::new());
    /// The same before the contacts on their way are kept in a file, by the folder it goes in.
    pub(in crate::logbook) static BEFORE_KEEP: Mutex<Vec<(PathBuf, Hook)>> = Mutex::new(Vec::new());

    pub(in crate::logbook) fn before(hooks: &Mutex<Vec<(PathBuf, Hook)>>, path: &std::path::Path) {
        // The list is let go first: a hook that waits would hold the lanes of the other tests.
        let all = hooks.lock().unwrap_or_else(PoisonError::into_inner);
        let ours: Vec<Hook> = all
            .iter()
            .filter(|(p, _)| p == path)
            .map(|(_, h)| Arc::clone(h))
            .collect();
        drop(all);
        ours.iter().for_each(|hook| hook());
    }

    /// A folder of the test's own, gone with the value.
    struct Dir(PathBuf);
    impl Dir {
        fn new(tag: &str) -> Dir {
            use std::sync::atomic::{AtomicU64, Ordering};
            static N: AtomicU64 = AtomicU64::new(0);
            let p = std::env::temp_dir().join(format!(
                "nexus-logfile-{tag}-{}-{}",
                std::process::id(),
                N.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = std::fs::remove_dir_all(&p);
            std::fs::create_dir_all(&p).unwrap();
            Dir(p)
        }
        fn log(&self) -> PathBuf {
            self.0.join("log.adi")
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// `n` contacts as a load settles them, ids and all, from a log of `n` in `d`.
    fn rows(d: &Dir, n: usize) -> Vec<Arc<QsoRecord>> {
        let mut text = super::super::adif_header();
        for i in 0..n {
            text.push_str(&format!(
                "<CALL:{}>{}<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20260101\
                 <TIME_ON:6>{:02}{:02}{:02}<NOTES:6>note {}<EOR>\n",
                format!("K{i}ABC").len(),
                format_args!("K{i}ABC"),
                i / 3600 % 24,
                i / 60 % 60,
                i % 60,
                i % 10,
            ));
        }
        let path = d.0.join("seed.adi");
        std::fs::write(&path, text).unwrap();
        Logbook::load(&path).records().to_vec()
    }

    /// The log as a test holds it: its rows, and whether the store is behind.
    #[derive(Default)]
    struct Held {
        rows: Mutex<Vec<Arc<QsoRecord>>>,
        behind: std::sync::atomic::AtomicBool,
        /// It holds the changes up to this one only, and what it says of a later one.
        short: Mutex<Option<(u64, Readiness)>>,
        /// Run once, when a rewrite itself next asks whether the store holds a change.
        asked: Mutex<Option<Box<dyn FnOnce() + Send>>>,
    }

    impl Held {
        fn set(&self, rows: &[Arc<QsoRecord>]) {
            *self.rows.lock().unwrap() = rows.to_vec();
        }
        fn log(&self) -> Logbook {
            let mut log = Logbook::new();
            for r in self.rows.lock().unwrap().iter() {
                log.add(QsoRecord::clone(r));
            }
            log
        }
    }

    impl MirrorSource for Held {
        fn ready(&self, rev: u64, wait: Duration) -> Readiness {
            if wait == BEHIND_POLL {
                let asked = self.asked.lock().unwrap().take();
                if let Some(asked) = asked {
                    asked();
                }
            }
            let short = self.short.lock().unwrap().clone();
            if let Some((_, says)) = short.filter(|s| rev > s.0) {
                return says;
            }
            if self.behind.load(std::sync::atomic::Ordering::SeqCst) {
                Readiness::Behind
            } else {
                Readiness::Ready
            }
        }
        fn each(&self, each: &mut dyn FnMut(&QsoRecord) -> ControlFlow<()>) -> Result<(), String> {
            for r in self.rows.lock().unwrap().iter() {
                if each(r).is_break() {
                    break;
                }
            }
            Ok(())
        }
    }

    fn lane(d: &Dir, held: &Arc<Held>) -> LogFileWriter {
        LogFileWriter::with_retry(
            d.log(),
            Arc::clone(held) as Arc<dyn MirrorSource>,
            Duration::from_millis(20),
        )
    }

    /// Wait until the file holds every change up to the `n`th handed over.
    fn written(w: &LogFileWriter, n: u64) {
        w.wait_written(n, Duration::from_secs(30))
            .unwrap_or_else(|e| panic!("change {n}: {e}"));
    }

    fn file(d: &Dir) -> Vec<u8> {
        std::fs::read(d.log()).unwrap()
    }

    /// The calls `log.adi` holds, in file order — none when there is no file.
    fn calls(d: &Dir) -> Vec<String> {
        Logbook::load(&d.log())
            .records()
            .iter()
            .map(|r| r.call.clone())
            .collect()
    }

    /// Whether `f` comes true within a few seconds, polling.
    fn soon(mut f: impl FnMut() -> bool) -> bool {
        let until = Instant::now() + Duration::from_secs(10);
        while Instant::now() < until {
            if f() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        f()
    }

    /// What 1.13's own save and appends leave in a folder of their own, for the same log.
    fn saved_by_1_13(log: &Logbook) -> Vec<u8> {
        let d = Dir::new("oracle");
        log.save(&d.log()).unwrap();
        file(&d)
    }

    /// ★ THE FILE IS THE FILE 1.13 WROTE. A rewrite is 1.13's save of the same log, byte for
    /// byte, private notes and all; an append after it is 1.13's append; and a rewrite that
    /// already carried an appended contact never writes it twice.
    #[test]
    fn a_rewrite_and_an_append_leave_the_file_1_13_left() {
        let d = Dir::new("bytes");
        let held = Arc::new(Held::default());
        let all = rows(&d, 6);
        held.set(&all[..4]);
        let w = lane(&d, &held);
        w.rewrite(1);
        written(&w, 1);
        assert_eq!(
            file(&d),
            saved_by_1_13(&held.log()),
            "a rewrite is 1.13's save"
        );

        // Two contacts logged: memory first, then carried — each appended.
        held.set(&all[..6]);
        w.append(2, all[4..5].to_vec());
        w.append(3, all[5..6].to_vec());
        written(&w, 3);
        let oracle = {
            let o = Dir::new("oracle-append");
            Logbook::from_store(all[..4].iter().map(|r| QsoRecord::clone(r)).collect())
                .save(&o.log())
                .unwrap();
            for r in &all[4..6] {
                Logbook::append(&o.log(), r).unwrap();
            }
            file(&o)
        };
        assert_eq!(file(&d), oracle, "and an append 1.13's append");

        // A rewrite that reads the store once it already holds a later append: that append is
        // in the file, once.
        let more = rows(&Dir::new("more"), 8);
        let extra = Arc::new(QsoRecord {
            id: more[7].id,
            ..QsoRecord::clone(&more[7])
        });
        let mut now: Vec<Arc<QsoRecord>> = all.clone();
        now.push(Arc::clone(&extra));
        held.set(&now);
        w.rewrite(4);
        w.append(5, vec![extra]);
        written(&w, 5);
        assert_eq!(
            file(&d),
            saved_by_1_13(&held.log()),
            "the append the rewrite already carried is not written again"
        );
    }

    /// ★ A FILE SOMETHING ELSE CHANGED IS NEVER REWRITTEN — the data-loss fix D1-A adds to 1.13's
    /// rules. Another machine appends a contact after the lane's last write; the rewrite that
    /// follows would replace the file with a picture that lacks it. The lane refuses, says so,
    /// and holds the rewrite until the station has taken the file in; then it writes, and the
    /// other machine's contact is in the file.
    #[test]
    fn a_rewrite_is_held_while_the_file_holds_what_another_machine_wrote() {
        let d = Dir::new("foreign");
        let held = Arc::new(Held::default());
        let all = rows(&d, 4);
        held.set(&all[..2]);
        let w = lane(&d, &held);
        w.rewrite(1);
        written(&w, 1);
        let ours = file(&d);

        // The other machine appends, as 1.13's append does.
        Logbook::append(&d.log(), &all[2]).unwrap();
        let theirs = file(&d);
        assert_ne!(theirs, ours, "premise: the file grew");

        // A change here that rewrites: the file is not the lane's, so it is not replaced.
        w.rewrite(2);
        assert!(
            w.wait_written(2, Duration::from_millis(300)).is_err(),
            "the rewrite waits"
        );
        let st = w.status();
        assert!(st.foreign_write, "and says why: {st:?}");
        assert_eq!(
            file(&d),
            theirs,
            "the other machine's contact is still there"
        );

        // The station takes the file in: its rows now hold the other machine's contact.
        held.set(&all[..3]);
        w.accept(
            crate::logbook::mirror::file_stamp(&d.log()).unwrap(),
            HashSet::new(),
            w.status().writes,
        );
        written(&w, 2);
        assert!(!w.status().foreign_write);
        let calls: Vec<String> = Logbook::load(&d.log())
            .records()
            .iter()
            .map(|r| r.call.clone())
            .collect();
        assert_eq!(
            calls,
            ["K0ABC", "K1ABC", "K2ABC"],
            "and the rewrite keeps it"
        );
    }

    /// ★ …NOR IN THE MOMENT BEFORE THE RENAME. Writing a big file to a network drive takes a
    /// while, and another machine can append while it goes: the lane looks once more with its
    /// new file written, the moment before the rename, and calls the rewrite off — the other
    /// machine's contact stays, and nothing of the lane's is left behind.
    #[test]
    fn a_rewrite_is_called_off_when_the_file_changes_while_it_is_written() {
        use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
        let d = Dir::new("foreign-last-moment");
        let held = Arc::new(Held::default());
        let all = rows(&d, 4);
        held.set(&all[..2]);
        let w = lane(&d, &held);
        w.rewrite(1);
        written(&w, 1);

        // The other machine appends while the next rewrite is being written, once.
        let fired = Arc::new(AtomicBool::new(false));
        {
            let (fired, path, theirs) = (Arc::clone(&fired), d.log(), Arc::clone(&all[2]));
            BEFORE_RENAME.lock().unwrap().push((
                d.log(),
                Arc::new(move || {
                    if !fired.swap(true, SeqCst) {
                        Logbook::append(&path, &theirs).unwrap();
                    }
                }),
            ));
        }
        w.rewrite(2);
        let called_off = w.wait_written(2, Duration::from_millis(400)).is_err();
        BEFORE_RENAME.lock().unwrap().retain(|(p, _)| *p != d.log());
        assert!(
            fired.load(SeqCst),
            "premise: the other machine wrote in that moment"
        );
        assert!(called_off, "the rewrite is called off, and waits");
        assert!(w.status().foreign_write, "and says why: {:?}", w.status());
        let calls = |d: &Dir| -> Vec<String> {
            Logbook::load(&d.log())
                .records()
                .iter()
                .map(|r| r.call.clone())
                .collect()
        };
        assert_eq!(
            calls(&d),
            ["K0ABC", "K1ABC", "K2ABC"],
            "their contact is still there"
        );
        assert!(
            !d.log()
                .with_extension(format!("adi.{}.tmp", std::process::id()))
                .exists(),
            "and the lane's own new file is gone"
        );

        // The station takes the file in; then the rewrite goes, and keeps it.
        held.set(&all[..3]);
        w.accept(
            crate::logbook::mirror::file_stamp(&d.log()).unwrap(),
            HashSet::new(),
            w.status().writes,
        );
        written(&w, 2);
        assert_eq!(calls(&d), ["K0ABC", "K1ABC", "K2ABC"]);
    }

    /// An accept names a file: once the file has changed again, it accounts for nothing.
    #[test]
    fn an_accept_for_a_file_that_has_changed_since_accounts_for_nothing() {
        let d = Dir::new("stale-accept");
        let held = Arc::new(Held::default());
        let all = rows(&d, 3);
        held.set(&all[..1]);
        let w = lane(&d, &held);
        w.rewrite(1);
        written(&w, 1);
        Logbook::append(&d.log(), &all[1]).unwrap();
        let read = crate::logbook::mirror::file_stamp(&d.log()).unwrap();
        std::thread::sleep(Duration::from_millis(20));
        Logbook::append(&d.log(), &all[2]).unwrap();
        w.accept(read, HashSet::new(), w.status().writes);
        w.rewrite(2);
        assert!(w.wait_written(2, Duration::from_millis(300)).is_err());
        assert!(
            w.status().foreign_write,
            "the second append is still unaccounted"
        );
    }

    /// An accept looks at no file: it goes by the lane's own count of its writes. A
    /// contact the lane appended after the file was read is not among the rows read, so the file
    /// stays unaccounted, and the lane still knows it wrote that contact.
    #[test]
    fn an_accept_of_a_file_read_before_the_lane_wrote_accounts_for_nothing() {
        let d = Dir::new("accept-read");
        let held = Arc::new(Held::default());
        let all = rows(&d, 3);
        held.set(&all[..1]);
        let w = lane(&d, &held);
        w.rewrite(1);
        written(&w, 1);
        Logbook::append(&d.log(), &all[1]).unwrap();
        let writes = w.status().writes;
        let read = crate::logbook::mirror::file_stamp(&d.log()).unwrap();
        let ids: HashSet<RecordId> = all[..2].iter().filter_map(|r| r.id).collect();

        w.append(2, vec![Arc::clone(&all[2])]);
        written(&w, 2);
        w.accept(read, ids.clone(), writes);
        assert_ne!(w.status().known, Some(read), "an older file: not accounted");
        assert!(w.holds(all[2].id.unwrap()), "the lane's own row is kept");

        // The other direction: read again with the lane still, it is.
        let writes = w.status().writes;
        let read = crate::logbook::mirror::file_stamp(&d.log()).unwrap();
        w.accept(read, ids, writes);
        assert_eq!(w.status().known, Some(read));
    }

    /// Accounting for a file the station read looks at no file: it is made under the Engine lock,
    /// and on a network folder a look waits for the share. The file is gone by then, and it is
    /// accounted for all the same, by the stamp it was read with.
    #[test]
    fn accounting_for_a_file_looks_at_no_file() {
        let d = Dir::new("accept-no-look");
        let held = Arc::new(Held::default());
        let all = rows(&d, 2);
        held.set(&all[..1]);
        let w = lane(&d, &held);
        w.rewrite(1);
        written(&w, 1);
        Logbook::append(&d.log(), &all[1]).unwrap();
        let writes = w.status().writes;
        let read = crate::logbook::mirror::file_stamp(&d.log()).unwrap();
        assert_ne!(w.status().known, Some(read), "premise: not accounted yet");
        std::fs::remove_file(d.log()).unwrap();
        w.accept(read, HashSet::new(), writes);
        assert_eq!(w.status().known, Some(read), "it looked at the file");
    }

    /// An append is made whatever the file holds — appending loses nothing — and leaves the file
    /// accounted only when it grew by exactly what was written. After another machine's append
    /// it is not, and the next rewrite waits for the station.
    #[test]
    fn an_append_over_a_file_another_machine_wrote_is_made_and_leaves_it_unaccounted() {
        let d = Dir::new("append-foreign");
        let held = Arc::new(Held::default());
        let all = rows(&d, 3);
        held.set(&all[..1]);
        let w = lane(&d, &held);
        w.rewrite(1);
        written(&w, 1);
        assert!(
            w.status().known.is_some(),
            "premise: the lane's own write is accounted"
        );
        Logbook::append(&d.log(), &all[1]).unwrap();
        w.append(2, vec![Arc::clone(&all[2])]);
        written(&w, 2);
        let calls: Vec<String> = Logbook::load(&d.log())
            .records()
            .iter()
            .map(|r| r.call.clone())
            .collect();
        assert_eq!(calls, ["K0ABC", "K1ABC", "K2ABC"], "appended after theirs");
        assert_eq!(w.status().known, None, "and the file is not accounted");
    }

    /// A file the lane's own append makes — none was there — holds exactly what it wrote: it is
    /// the lane's to replace, and the rewrite that follows is not held for the station.
    #[test]
    fn a_file_the_lanes_own_append_makes_is_its_own_to_replace() {
        let d = Dir::new("made");
        let held = Arc::new(Held::default());
        let all = rows(&d, 2);
        held.set(&all[..1]);
        let w = lane(&d, &held);
        w.append(1, vec![Arc::clone(&all[0])]);
        written(&w, 1);
        assert!(w.status().known.is_some(), "accounted: {:?}", w.status());
        held.set(&all[..2]);
        w.rewrite(2);
        written(&w, 2);
        assert!(!w.status().foreign_write, "{:?}", w.status());
        assert_eq!(file(&d), saved_by_1_13(&held.log()));
    }

    /// Order: a change is counted written only once every change before it is; a note is in the
    /// file once what came before it is; and a store behind the change holds the rewrite (and
    /// everything after it) until it has caught up — all but a logged contact, which is in the
    /// file at once, as 1.13 appended it, and counted done in its turn.
    #[test]
    fn changes_are_written_in_the_order_they_were_made() {
        let d = Dir::new("order");
        let held = Arc::new(Held::default());
        let all = rows(&d, 3);
        held.set(&all[..1]);
        held.behind.store(true, std::sync::atomic::Ordering::SeqCst);
        let w = lane(&d, &held);
        w.rewrite(1);
        w.noted(2);
        w.append(3, vec![Arc::clone(&all[1])]);
        assert!(w.wait_written(1, Duration::from_millis(200)).is_err());
        let st = w.status();
        assert_eq!((st.done, st.sent), (0, 3), "nothing yet: {st:?}");
        assert!(st.pending());
        assert!(
            soon(|| calls(&d) == ["K1ABC"]),
            "but the logged contact is in the file: {:?}",
            calls(&d)
        );
        held.behind
            .store(false, std::sync::atomic::Ordering::SeqCst);
        written(&w, 3);
        assert!(!w.status().pending());
        assert_eq!(calls(&d), ["K0ABC", "K1ABC"], "and the rewrite kept it");
    }

    /// ★ A LOGGED CONTACT DOES NOT WAIT FOR AN EDIT (SPEC-2 v3 C19, D1-A). The store in memory
    /// holds an edit's commit off while a read is open on it, and the edit's rewrite waits with
    /// it; a contact logged meanwhile goes into `log.adi` at once, as 1.13 appended it, so a crash
    /// then keeps it. Nothing after the edit is counted done until the edit is in the file too,
    /// and the rewrite that writes the edit writes the contact once — or, when the store took the
    /// edit but not yet the contact, the contact is appended again to the file the rewrite left.
    /// Each case ends as 1.13 left its file: 1.13's save of the log, then its appends.
    #[test]
    fn a_contact_logged_behind_an_edit_the_store_has_not_taken_is_in_the_file_at_once() {
        for store_has_the_contact in [true, false] {
            let d = Dir::new(&format!("ahead-edit-{store_has_the_contact}"));
            let held = Arc::new(Held::default());
            let all = rows(&d, 4);
            held.set(&all[..3]);
            let w = lane(&d, &held);
            w.rewrite(1);
            written(&w, 1);

            // An edit of the first contact the store has not taken, then a contact logged.
            held.behind.store(true, std::sync::atomic::Ordering::SeqCst);
            let mut edited = QsoRecord::clone(&all[0]);
            edited.comment = Some("edited".into());
            w.rewrite(2);
            w.append(3, vec![Arc::clone(&all[3])]);
            assert!(
                soon(|| calls(&d).contains(&"K3ABC".to_string())),
                "the logged contact is in log.adi while the edit waits"
            );
            let crash = Logbook::load(&d.log());
            assert!(
                crash
                    .records()
                    .iter()
                    .all(|r| r.comment.as_deref() != Some("edited")),
                "premise: the edit is not in it yet"
            );
            assert_eq!(
                w.status().done,
                1,
                "and nothing after the edit is counted done"
            );

            // The store takes the edit, and the contact or not yet.
            let mut log = vec![Arc::new(edited), Arc::clone(&all[1]), Arc::clone(&all[2])];
            if store_has_the_contact {
                log.push(Arc::clone(&all[3]));
            }
            held.set(&log);
            held.behind
                .store(false, std::sync::atomic::Ordering::SeqCst);
            written(&w, 3);
            assert_eq!(
                calls(&d),
                ["K0ABC", "K1ABC", "K2ABC", "K3ABC"],
                "store has the contact: {store_has_the_contact}: the contact once"
            );
            if store_has_the_contact {
                assert_eq!(
                    file(&d),
                    saved_by_1_13(&held.log()),
                    "1.13's save of the log"
                );
            }
        }
    }

    /// A held DELETE, and a held PURGE, before a logged contact. While the store has not taken the
    /// removal, the file — what a crash leaves — still holds what it removes, and the contact
    /// logged after it: nothing is lost, and nothing is removed early. The rewrite then writes
    /// the log: the removed contacts gone for good, the logged one there once.
    #[test]
    fn a_held_delete_or_purge_before_a_logged_contact_leaves_the_file_whole_until_the_rewrite() {
        for purge in [false, true] {
            let d = Dir::new(&format!("ahead-removal-{purge}"));
            let held = Arc::new(Held::default());
            let all = rows(&d, 4);
            held.set(&all[..3]);
            let w = lane(&d, &held);
            w.rewrite(1);
            written(&w, 1);

            held.behind.store(true, std::sync::atomic::Ordering::SeqCst);
            w.rewrite(2);
            w.append(3, vec![Arc::clone(&all[3])]);
            assert!(
                soon(|| calls(&d) == ["K0ABC", "K1ABC", "K2ABC", "K3ABC"]),
                "purge {purge}: a crash now keeps every contact, the logged one too: {:?}",
                calls(&d)
            );

            let log: Vec<Arc<QsoRecord>> = if purge {
                vec![Arc::clone(&all[3])]
            } else {
                vec![
                    Arc::clone(&all[0]),
                    Arc::clone(&all[2]),
                    Arc::clone(&all[3]),
                ]
            };
            held.set(&log);
            held.behind
                .store(false, std::sync::atomic::Ordering::SeqCst);
            written(&w, 3);
            assert_eq!(
                file(&d),
                saved_by_1_13(&held.log()),
                "purge {purge}: the log, nothing removed come back, the logged contact once"
            );
        }
    }

    /// A change the store refused and is sent again keeps its revision — it is the same change —
    /// and is still one more thing to write: a wait for it is a wait for its own write, not for
    /// whatever already passed that revision.
    #[test]
    fn a_change_sent_again_under_an_old_revision_is_waited_for_as_its_own() {
        let d = Dir::new("resend");
        let held = Arc::new(Held::default());
        held.set(&rows(&d, 2));
        let w = lane(&d, &held);
        let first = w.rewrite(7);
        written(&w, first);
        held.behind.store(true, std::sync::atomic::Ordering::SeqCst);
        let again = w.rewrite(3);
        assert_eq!(again, first + 1, "numbered in the order it was handed over");
        assert!(
            w.wait_written(again, Duration::from_millis(200)).is_err(),
            "not written while the store is behind it"
        );
        assert!(w.status().pending());
        held.behind
            .store(false, std::sync::atomic::Ordering::SeqCst);
        written(&w, again);
    }

    /// ★ A WRITE THE DISK REFUSES IS SAID, WAITED ON AND MADE AGAIN. A waiting command hears why;
    /// the lane tries again, and once the disk takes the file the change is in it.
    #[cfg(unix)]
    #[test]
    fn a_write_the_disk_refuses_is_said_and_made_again_once_it_can_be() {
        use std::os::unix::fs::PermissionsExt;
        let d = Dir::new("refused");
        let held = Arc::new(Held::default());
        let all = rows(&d, 2);
        held.set(&all[..2]);
        let locked = std::fs::Permissions::from_mode(0o500);
        std::fs::set_permissions(&d.0, locked).unwrap();
        let w = lane(&d, &held);
        w.rewrite(1);
        let why = w
            .wait_written(1, Duration::from_millis(300))
            .expect_err("the folder refuses the file");
        assert!(why.contains("could not be written"), "{why}");
        // A command hears it at once, as 1.13's failed save said so at once — not at its deadline.
        let asked = Instant::now();
        let why = w
            .wait_saved(1, Duration::from_secs(30))
            .expect_err("a command is told");
        assert!(
            asked.elapsed() < Duration::from_secs(5),
            "at once: {:?}",
            asked.elapsed()
        );
        assert!(why.contains("could not be written"), "{why}");
        std::fs::set_permissions(&d.0, std::fs::Permissions::from_mode(0o700)).unwrap();
        written(&w, 1);
        assert_eq!(w.status().last_error, None, "and the error is gone");
        assert_eq!(file(&d), saved_by_1_13(&held.log()));
    }

    /// A rewrite the disk refuses over the file the lane knows leaves that file as it was, still
    /// the lane's to replace: the lane makes it again once the disk takes it, with no look from
    /// the station — nothing else wrote the file.
    #[cfg(unix)]
    #[test]
    fn a_rewrite_the_disk_refused_is_made_again_without_the_station() {
        use std::os::unix::fs::PermissionsExt;
        let d = Dir::new("refused-rewrite");
        let held = Arc::new(Held::default());
        let all = rows(&d, 3);
        held.set(&all[..2]);
        let w = lane(&d, &held);
        w.rewrite(1);
        written(&w, 1);
        std::fs::set_permissions(&d.0, std::fs::Permissions::from_mode(0o500)).unwrap();
        held.set(&all[..3]);
        w.rewrite(2);
        let refused = w.wait_saved(2, Duration::from_secs(30));
        std::fs::set_permissions(&d.0, std::fs::Permissions::from_mode(0o700)).unwrap();
        assert!(refused.is_err(), "premise: the folder refused the rewrite");
        written(&w, 2);
        let st = w.status();
        assert!(!st.foreign_write && st.last_error.is_none(), "{st:?}");
        assert_eq!(file(&d), saved_by_1_13(&held.log()));
    }

    /// The lane's writes are its own: the exit waits for them (`flush`), and dropping the handle
    /// makes what is owed one last try.
    #[test]
    fn a_flush_waits_for_what_is_owed_and_the_drop_writes_it() {
        let d = Dir::new("flush");
        let held = Arc::new(Held::default());
        let all = rows(&d, 2);
        held.set(&all[..1]);
        let w = lane(&d, &held);
        w.rewrite(1);
        let st = w.flush(Duration::from_secs(30));
        assert!(!st.pending(), "{st:?}");
        held.set(&all[..2]);
        w.append(2, vec![Arc::clone(&all[1])]);
        drop(w);
        assert_eq!(
            Logbook::load(&d.log()).len(),
            2,
            "the append owed at the drop is in the file"
        );
    }

    /// The share of `d` is unmounted: its mount point stays, empty. Where the share is meanwhile.
    fn unmount(d: &Dir) -> PathBuf {
        let away = d.0.with_extension("away");
        let _ = std::fs::remove_dir_all(&away);
        std::fs::rename(&d.0, &away).unwrap();
        std::fs::create_dir(&d.0).unwrap();
        away
    }

    /// A lane whose file holds the first `n` of `all`, keeping what waits in the folder returned.
    fn lane_with(
        d: &Dir,
        held: &Arc<Held>,
        all: &[Arc<QsoRecord>],
        n: usize,
    ) -> (LogFileWriter, Dir) {
        held.set(&all[..n]);
        let w = lane(d, held);
        let keeps = Dir::new("keeps");
        w.keep_waiting_in(keeps.0.clone());
        w.rewrite(1);
        written(&w, 1);
        (w, keeps)
    }

    /// The calls kept in `keeps` for a later start.
    fn kept(keeps: &Dir) -> Vec<String> {
        let mut text = String::new();
        for f in std::fs::read_dir(&keeps.0).unwrap().flatten() {
            text += &std::fs::read_to_string(f.path()).unwrap_or_default();
        }
        let rows = super::super::parse_adif(&text);
        rows.into_iter().map(|r| r.call).collect()
    }

    /// ⛔ THE SHARE GOES AWAY. Nothing is written where it was, neither under its mount point nor in
    /// a folder made again; the contact is kept on this computer, and is in the file, once, when
    /// the share is back.
    #[test]
    fn nothing_is_written_while_the_files_folder_is_away() {
        for mount_point_stays in [true, false] {
            let d = Dir::new("away");
            let held = Arc::new(Held::default());
            let all = rows(&d, 3);
            let (w, keeps) = lane_with(&d, &held, &all, 2);
            let away = unmount(&d);
            if !mount_point_stays {
                std::fs::remove_dir(&d.0).unwrap();
            }
            held.set(&all);
            w.append(2, all[2..].to_vec());
            assert!(w.wait_saved(2, Duration::from_secs(30)).is_err());
            assert_eq!(kept(&keeps), ["K2ABC"], "kept before the command answers");
            w.rewrite(3);
            assert!(w.wait_written(3, Duration::from_millis(300)).is_err());
            let there = std::fs::read_dir(&d.0).map_or(0, |f| f.count());
            assert_eq!((d.0.exists(), there), (mount_point_stays, 0));
            assert!(!w.whole());

            let _ = std::fs::remove_dir(&d.0);
            std::fs::rename(&away, &d.0).unwrap();
            written(&w, 3);
            assert_eq!(calls(&d), ["K0ABC", "K1ABC", "K2ABC"]);
            assert!(w.whole());
            assert!(soon(|| kept(&keeps).is_empty()), "the log has it");
        }
    }

    /// ⛔ Another log in the folder that stands where the share was gets nothing, not even once the
    /// station has read it. The share back, changed by another computer meanwhile, is read first.
    #[test]
    fn another_log_where_the_share_was_is_not_written_to() {
        let d = Dir::new("another");
        let held = Arc::new(Held::default());
        let all = rows(&d, 5);
        let (w, _keeps) = lane_with(&d, &held, &all, 2);
        let away = unmount(&d);
        Logbook::append(&d.log(), &all[4]).unwrap();
        let theirs = file(&d);
        w.append(2, all[2..3].to_vec());
        assert!(soon(|| w.status().foreign_write), "to be read first");
        station_reads(&w, &d);
        assert!(soon(|| w.status().last_error.is_some()), "and is another");
        w.rewrite(3);
        assert!(w.wait_written(2, Duration::from_millis(300)).is_err());
        assert_eq!(file(&d), theirs);

        std::fs::remove_dir_all(&d.0).unwrap();
        std::fs::rename(&away, &d.0).unwrap();
        Logbook::append(&d.log(), &all[3]).unwrap();
        held.set(&all[..4]);
        // The poll reads it once it is asked for, or once nothing waits.
        assert!(soon(|| w.status().foreign_write || w.status().done == 2));
        station_reads(&w, &d);
        written(&w, 3);
        assert_eq!(calls(&d), ["K0ABC", "K1ABC", "K2ABC", "K3ABC"]);
    }

    /// `log.adi` deleted from its folder is written again whole. CONTROL: a log with no contact yet
    /// is begun by its first.
    #[test]
    fn a_deleted_file_is_written_again_whole() {
        let d = Dir::new("deleted");
        let held = Arc::new(Held::default());
        let all = rows(&d, 4);
        let (w, _keeps) = lane_with(&d, &held, &all, 3);
        std::fs::remove_file(d.log()).unwrap();
        held.set(&all);
        w.append(2, all[3..].to_vec());
        written(&w, 2);
        assert_eq!(calls(&d), ["K0ABC", "K1ABC", "K2ABC", "K3ABC"]);

        let d = Dir::new("begun");
        let w = lane(&d, &held);
        w.append(1, all[..1].to_vec());
        written(&w, 1);
        assert_eq!(calls(&d), ["K0ABC"], "control");
        assert!(w.whole());
    }

    /// A contact deleted while it waits is not kept, and does not come back.
    #[test]
    fn a_contact_deleted_while_it_waits_is_not_kept() {
        let d = Dir::new("deleted-waiting");
        let held = Arc::new(Held::default());
        let all = rows(&d, 4);
        let (w, keeps) = lane_with(&d, &held, &all, 2);
        let _away = unmount(&d);
        held.set(&all);
        w.append(2, all[2..].to_vec());
        assert!(soon(|| kept(&keeps) == ["K2ABC", "K3ABC"]));
        held.set(&[&all[..2], &all[3..]].concat());
        w.rewrite(3);
        assert!(soon(|| kept(&keeps) == ["K3ABC"]), "{:?}", kept(&keeps));
        drop(w);
        assert_eq!(kept(&keeps), ["K3ABC"], "and is there for the next start");
    }

    /// ⛔ A share that hangs holds the lane in the middle of a write: a contact logged then is kept
    /// on this computer all the same, within seconds.
    #[test]
    fn a_contact_is_kept_while_the_share_hangs() {
        let d = Dir::new("hangs");
        let held = Arc::new(Held::default());
        let all = rows(&d, 3);
        let (w, keeps) = lane_with(&d, &held, &all, 2);
        let (go, hold) = mpsc::channel::<()>();
        let hold = Mutex::new(hold);
        let hook: Hook = Arc::new(move || {
            let _ = hold.lock().unwrap().recv_timeout(Duration::from_secs(60));
        });
        BEFORE_RENAME.lock().unwrap().push((d.log(), hook));
        w.rewrite(2);
        held.set(&all);
        w.append(3, all[2..].to_vec());
        let waits = soon(|| kept(&keeps) == ["K2ABC"]);
        let done = w.status().done;
        // Not before the lane is let go: a failing check would wait for it.
        drop(go);
        written(&w, 3);
        BEFORE_RENAME.lock().unwrap().retain(|(p, _)| *p != d.log());
        assert!(waits && done == 1, "kept while the lane was held");
        assert_eq!(calls(&d), ["K0ABC", "K1ABC", "K2ABC"]);
        assert!(soon(|| kept(&keeps).is_empty()));
    }

    /// The operator is told of a change that is not in the file once a write failed, or once it has
    /// waited for longer than a write takes; not of one on its way for a moment.
    #[test]
    fn a_change_that_waits_too_long_is_told_of() {
        let long_ago = Instant::now().checked_sub(LATE);
        let late = |owing_since, last_error: Option<&str>| {
            let st = Status {
                sent: 1,
                owing_since,
                last_error: last_error.map(str::to_string),
                ..Status::default()
            };
            st.trouble()
        };
        assert_eq!(late(None, None), None, "nothing owed");
        assert_eq!(late(Some(Instant::now()), None), None, "a moment");
        assert_eq!(late(Some(Instant::now()), Some("no")), Some("no".into()));
        assert!(late(long_ago, None).is_some(), "a share that hangs");
        // Where contacts are kept, a failed write is told of once they are, or once it takes long.
        let failed = |kept, owing_since| {
            let st = Status {
                sent: 1,
                last_error: Some("no".into()),
                owing_since,
                keeps: true,
                kept,
                ..Status::default()
            };
            st.trouble().is_some()
        };
        assert!(!failed(0, Some(Instant::now())), "still being kept");
        assert!(failed(1, Some(Instant::now())) && failed(0, long_ago));
        // Away is said only of contacts that are on this computer's disk.
        let away = |away, behind, waits| {
            let st = Status {
                owing_since: long_ago,
                away,
                behind,
                waits,
                ..Status::default()
            };
            st.away()
        };
        assert_eq!(away(true, false, Some(2)), Some(2));
        assert_eq!(away(true, false, None), None, "they could not be kept");
        assert_eq!(away(false, false, Some(2)), Some(2), "a share that hangs");
        assert_eq!(away(false, true, Some(2)), None, "the store is slow");

        let d = Dir::new("late");
        let held = Arc::new(Held::default());
        let all = rows(&d, 2);
        let (w, _keeps) = lane_with(&d, &held, &all, 1);
        assert_eq!(w.status().owing_since, None);
        let _away = unmount(&d);
        w.append(2, all[1..].to_vec());
        assert!(w.status().owing_since.is_some());
        assert!(soon(|| w.status().trouble().is_some()));
    }

    /// An older file put in the place of the log's is not the whole log until it is written again.
    #[test]
    fn a_file_that_lost_contacts_is_not_the_whole_log() {
        let d = Dir::new("lost");
        let held = Arc::new(Held::default());
        let all = rows(&d, 3);
        let (w, _keeps) = lane_with(&d, &held, &all, 2);
        let accept = |ids: &[usize]| {
            let stamp = super::super::mirror::file_stamp(&d.log()).unwrap();
            w.accept(
                stamp,
                ids.iter().map(|i| all[*i].id.unwrap()).collect(),
                w.status().writes,
            );
        };
        Logbook::append(&d.log(), &all[2]).unwrap();
        assert!(!w.whole(), "not read yet");
        accept(&[0, 1, 2]);
        assert!(w.whole(), "one more is no loss");
        std::fs::remove_file(d.log()).unwrap();
        Logbook::append(&d.log(), &all[0]).unwrap();
        accept(&[0]);
        assert!(!w.whole());
        held.set(&all);
        w.rewrite(2);
        written(&w, 2);
        assert!(w.whole());
    }

    /// ⛔ The share goes in the middle of a write: neither an append nor a rewrite then makes the
    /// file under its mount point.
    #[test]
    fn a_share_that_goes_during_a_write_leaves_nothing_there() {
        let d = Dir::new("during");
        let held = Arc::new(Held::default());
        let all = rows(&d, 2);
        let (w, _keeps) = lane_with(&d, &held, &all, 2);
        let (at, away) = (d.0.clone(), d.0.with_extension("away"));
        let hook: Hook = Arc::new(move || {
            if std::fs::rename(&at, &away).is_ok() {
                std::fs::create_dir(&at).unwrap();
                // Gone before the new file was made, which is then on this side.
                let new = format!("log.adi.{}.tmp", std::process::id());
                std::fs::copy(away.join(&new), at.join(&new)).unwrap();
            }
        });
        BEFORE_RENAME.lock().unwrap().push((d.log(), hook));
        w.rewrite(2);
        assert!(w.wait_saved(2, Duration::from_secs(30)).is_err());
        BEFORE_RENAME.lock().unwrap().retain(|(p, _)| *p != d.log());
        assert_eq!(std::fs::read_dir(&d.0).unwrap().count(), 0);

        assert!(Logbook::append_to_existing(&d.log(), b"<EOR>\n").is_err());
        assert!(!d.log().exists());
        std::fs::remove_dir(&d.0).unwrap();
        std::fs::rename(d.0.with_extension("away"), &d.0).unwrap();
        written(&w, 2);
        assert_eq!(calls(&d), ["K0ABC", "K1ABC"]);
    }

    #[cfg(unix)]
    fn mode(at: &std::path::Path, mode: u32) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(at, std::fs::Permissions::from_mode(mode)).unwrap();
    }

    /// What the station's look at the file does: it reads one the lane does not know.
    fn station_reads(w: &LogFileWriter, d: &Dir) {
        let folder = w.folder();
        if let Some(stamp) = file_stamp(&d.log()).filter(|s| w.status().known != Some(*s)) {
            let (_, ids) = crate::logbook::file_calls_and_ids(&String::from_utf8_lossy(&file(d)));
            let ids = ids.into_iter().collect();
            if !w.is_anothers(folder, stamp, &ids) {
                w.accept(stamp, ids, w.status().writes);
            }
        }
    }

    /// A disk that hangs at `hooks`' next stop for `path`, until the sender returned is dropped (10 s
    /// at most). The receiver hears that it does.
    fn hangs(
        hooks: &'static Mutex<Vec<(PathBuf, Hook)>>,
        path: PathBuf,
    ) -> (mpsc::Sender<()>, mpsc::Receiver<()>) {
        let ((go, wait), (at, heard)) = (mpsc::channel::<()>(), mpsc::channel());
        let once = Mutex::new(Some((at, wait)));
        let hook: Hook = Arc::new(move || {
            let first = once.lock().unwrap().take();
            if let Some((at, wait)) = first {
                let _ = at.send(());
                let _ = wait.recv_timeout(Duration::from_secs(10));
            }
        });
        hooks.lock().unwrap().push((path, hook));
        (go, heard)
    }

    /// ⛔ The station calls these under its lock, and Stop TX needs that lock: none may wait for a
    /// disk, the settings' or the log's, whatever the lane and the keeping thread are at.
    #[test]
    fn nothing_the_station_asks_under_its_lock_waits_for_a_disk() {
        for hung in ["the kept file", "an append", "a rewrite"] {
            let d = Dir::new("hung");
            let held = Arc::new(Held::default());
            let all = rows(&d, 4);
            let (w, keeps) = lane_with(&d, &held, &all, 2);
            let away = (hung == "the kept file").then(|| unmount(&d));
            let (go, heard) = match hung {
                "the kept file" => hangs(&BEFORE_KEEP, keeps.0.clone()),
                "an append" => hangs(&BEFORE_APPEND, d.log()),
                _ => hangs(&BEFORE_RENAME, d.log()),
            };
            held.set(&all[..3]);
            if hung == "a rewrite" {
                w.rewrite(2);
            } else {
                w.append(2, all[2..3].to_vec());
            }
            heard.recv_timeout(Duration::from_secs(10)).expect(hung);
            let (told, done) = mpsc::channel();
            std::thread::scope(|s| {
                s.spawn(|| {
                    let ids = all.iter().filter_map(|r| r.id).collect();
                    let st = w.status();
                    w.accept(st.known.unwrap(), ids, st.writes);
                    w.holds(all[0].id.unwrap());
                    w.keeps(1);
                    w.append(3, all[3..].to_vec());
                    w.rewrite(4);
                    w.noted(5);
                    w.sent();
                    let _ = told.send(());
                });
                let free = done.recv_timeout(Duration::from_secs(3));
                drop(go);
                assert!(free.is_ok(), "waited for {hung}");
            });
            if let Some(away) = away {
                std::fs::remove_dir_all(&away).unwrap();
            }
        }
    }

    /// ⛔ While the settings' disk takes its time over the kept file, another computer's contact is
    /// taken in and one more is logged. What is kept then is what still waits, in one file and not
    /// as it was before; and each contact is in the log once.
    #[cfg(unix)]
    #[test]
    fn what_comes_in_while_the_kept_file_is_written_is_neither_lost_nor_doubled() {
        let d = Dir::new("slow-keep");
        let held = Arc::new(Held::default());
        let all = rows(&d, 5);
        let (w, keeps) = lane_with(&d, &held, &all, 2);
        let second = Dir::new("slow-keep-second");
        w.keep_waiting_in(second.0.clone());
        let (go, heard) = hangs(&BEFORE_KEEP, keeps.0.clone());
        mode(&d.0, 0o500);
        held.set(&all[..3]);
        w.rewrite(2);
        w.append(3, all[2..3].to_vec());
        heard.recv_timeout(Duration::from_secs(10)).unwrap();
        Logbook::append(&d.log(), &all[4]).unwrap();
        assert!(soon(|| w.status().foreign_write), "premise: found");
        held.set(&all);
        station_reads(&w, &d);
        w.noted(4);
        w.append(5, all[3..4].to_vec());
        drop(go);
        assert!(
            soon(|| kept(&keeps) == ["K2ABC", "K3ABC"]),
            "{:?}",
            kept(&keeps)
        );
        assert_eq!(std::fs::read_dir(&keeps.0).unwrap().count(), 1);
        let also = std::fs::read_dir(&second.0).unwrap().count();
        assert_eq!(also, 0, "one thread keeps");
        mode(&d.0, 0o700);
        written(&w, 5);
        let mut there = calls(&d);
        there.sort();
        assert_eq!(there, ["K0ABC", "K1ABC", "K2ABC", "K3ABC", "K4ABC"]);
        assert!(soon(|| std::fs::read_dir(&keeps.0).unwrap().count() == 0));
    }

    /// ⛔ The share goes while the launch loads the log from it: its mount point is not the log's
    /// folder, and nothing is written there.
    #[test]
    fn a_share_that_goes_while_the_log_is_loaded_is_away() {
        let d = Dir::new("gone-in-load");
        let held = Arc::new(Held::default());
        let all = rows(&d, 3);
        for r in &all[..2] {
            Logbook::append(&d.log(), r).unwrap();
        }
        let (folder, stamp) = (Folder::of(&d.log()), file_stamp(&d.log()).unwrap());
        let away = unmount(&d);
        held.set(&all[..2]);
        let source: Arc<dyn MirrorSource> = held.clone();
        let w = LogFileWriter::start_in(d.log(), source, folder, Duration::from_millis(20));
        let keeps = Dir::new("gone-in-load-keeps");
        w.keep_waiting_in(keeps.0.clone());
        let ids = all[..2].iter().filter_map(|r| r.id).collect();
        w.accept(stamp, ids, w.status().writes);
        held.set(&all);
        w.append(1, all[2..].to_vec());
        assert!(soon(|| kept(&keeps) == ["K2ABC"]));
        assert!(!d.log().exists(), "nothing under the mount point");
        std::fs::remove_dir(&d.0).unwrap();
        std::fs::rename(&away, &d.0).unwrap();
        written(&w, 1);
        assert_eq!(calls(&d), ["K0ABC", "K1ABC", "K2ABC"]);
    }

    /// ⛔ `log.adi` is gone and the folder refuses the whole log (read-only, or full): the contact
    /// is not counted as saved, and stays kept until it is in a file.
    #[cfg(unix)]
    #[test]
    fn a_contact_no_disk_has_is_not_counted_as_saved() {
        let d = Dir::new("refused-whole");
        let held = Arc::new(Held::default());
        let all = rows(&d, 3);
        let (w, keeps) = lane_with(&d, &held, &all, 2);
        std::fs::remove_file(d.log()).unwrap();
        mode(&d.0, 0o500);
        held.set(&all);
        w.append(2, all[2..].to_vec());
        let saved = w.wait_written(2, Duration::from_secs(3));
        let (there, waits) = (d.log().exists(), kept(&keeps));
        mode(&d.0, 0o700);
        assert!(!there, "premise");
        assert!(saved.is_err(), "saved, and in no file");
        assert_eq!(waits, ["K2ABC"]);
        written(&w, 2);
        assert_eq!(calls(&d), ["K0ABC", "K1ABC", "K2ABC"]);
        assert!(soon(|| kept(&keeps).is_empty()));
    }

    /// ⛔ An edit the folder refuses, then two contacts: both are kept, the first too once the
    /// second is.
    #[cfg(unix)]
    #[test]
    fn every_contact_behind_a_refused_rewrite_is_kept() {
        let d = Dir::new("refused-edit");
        let held = Arc::new(Held::default());
        let all = rows(&d, 4);
        let (w, keeps) = lane_with(&d, &held, &all, 2);
        mode(&d.0, 0o500);
        w.rewrite(2);
        assert!(w.wait_saved(2, Duration::from_secs(30)).is_err(), "premise");
        held.set(&all[..3]);
        w.append(3, all[2..3].to_vec());
        let one = soon(|| kept(&keeps) == ["K2ABC"]);
        // The lane tries the rewrite again with the first contact in its picture.
        std::thread::sleep(Duration::from_millis(500));
        held.set(&all);
        w.append(4, all[3..].to_vec());
        let two = soon(|| kept(&keeps) == ["K2ABC", "K3ABC"]);
        let (last, there) = (kept(&keeps), calls(&d));
        mode(&d.0, 0o700);
        assert_eq!(there, ["K0ABC", "K1ABC"], "premise");
        assert!(one && two, "{one} {last:?}");
        written(&w, 4);
        assert_eq!(calls(&d), ["K0ABC", "K1ABC", "K2ABC", "K3ABC"]);
    }

    /// ⛔ The share is back under the same number or another, and another computer deleted a contact
    /// meanwhile: it is the station's log all the same, and what waits goes into it.
    #[test]
    fn a_share_back_with_a_contact_less_gets_what_waits() {
        for other_number in [false, true] {
            let d = Dir::new("back-less");
            let held = Arc::new(Held::default());
            let all = rows(&d, 4);
            let (w, keeps) = lane_with(&d, &held, &all, 3);
            let away = unmount(&d);
            held.set(&all);
            w.append(2, all[3..].to_vec());
            assert!(w.wait_saved(2, Duration::from_secs(30)).is_err());
            let there = away.join("log.adi");
            std::fs::remove_file(&there).unwrap();
            (1..3).for_each(|n| Logbook::append(&there, &all[n]).unwrap());
            if other_number {
                std::fs::rename(&there, d.log()).unwrap();
            } else {
                std::fs::remove_dir(&d.0).unwrap();
                std::fs::rename(&away, &d.0).unwrap();
            }
            let back = soon(|| {
                station_reads(&w, &d);
                !w.status().pending()
            });
            assert!(back, "{other_number}: {:?}", w.status().last_error);
            assert!(calls(&d).contains(&"K3ABC".into()), "{other_number}");
            assert!(soon(|| kept(&keeps).is_empty()));
        }
    }

    /// ⛔ The share goes between the lane's look and its append: no log is made under the mount
    /// point, and nothing there is taken for the log.
    #[test]
    fn a_share_that_goes_before_the_append_leaves_nothing_there() {
        let d = Dir::new("between");
        let held = Arc::new(Held::default());
        let all = rows(&d, 4);
        let (w, keeps) = lane_with(&d, &held, &all, 2);
        let (at, away) = (d.0.clone(), d.0.with_extension("away"));
        let hook: Hook = Arc::new(move || {
            if !away.exists() && std::fs::rename(&at, &away).is_ok() {
                std::fs::create_dir(&at).unwrap();
            }
        });
        BEFORE_APPEND.lock().unwrap().push((d.log(), hook));
        held.set(&all[..3]);
        w.append(2, all[2..3].to_vec());
        let first = w.wait_saved(2, Duration::from_secs(30));
        held.set(&all);
        w.append(3, all[3..].to_vec());
        let second = w.wait_saved(3, Duration::from_secs(30));
        BEFORE_APPEND.lock().unwrap().retain(|(p, _)| *p != d.log());
        assert_eq!(std::fs::read_dir(&d.0).unwrap().count(), 0);
        assert!(first.is_err() && second.is_err());
        assert_eq!(kept(&keeps), ["K2ABC", "K3ABC"]);
        std::fs::remove_dir(&d.0).unwrap();
        std::fs::rename(d.0.with_extension("away"), &d.0).unwrap();
        written(&w, 3);
        assert_eq!(calls(&d), ["K0ABC", "K1ABC", "K2ABC", "K3ABC"]);
    }

    /// ⛔ A share that goes in the last moment of a rewrite, after every look: the new file went with
    /// it, so there is nothing to put under the mount point, and the folder is not made again.
    #[test]
    fn a_share_that_goes_before_the_rename_leaves_nothing_there() {
        for mount_point_stays in [true, false] {
            let d = Dir::new("rename");
            std::fs::write(d.log(), "x").unwrap();
            let gone = || {
                let _away = unmount(&d);
                if !mount_point_stays {
                    std::fs::remove_dir(&d.0).unwrap();
                }
                true
            };
            assert!(Logbook::save_text(&d.log(), "y", &gone).is_err());
            assert!(!d.log().exists());
            assert_eq!(d.0.exists(), mount_point_stays);
        }
    }

    /// ⛔ What is kept goes only once the file, read back, has it: one another program put in its
    /// place right after the write has not. The file gets it again, and then it goes.
    #[test]
    fn what_is_kept_goes_once_the_file_read_back_has_it() {
        let d = Dir::new("read-back");
        let held = Arc::new(Held::default());
        let all = rows(&d, 3);
        let (w, keeps) = lane_with(&d, &held, &all, 2);
        let older = file(&d);
        let away = unmount(&d);
        held.set(&all);
        w.append(2, all[2..].to_vec());
        assert!(soon(|| kept(&keeps) == ["K2ABC"]));
        // Written, and at once replaced by the older one.
        let (at, once) = (d.log(), AtomicBool::new(false));
        let hook: Hook = Arc::new(move || {
            if !once.swap(true, Ordering::SeqCst) {
                std::fs::write(&at, &older).unwrap();
            }
        });
        AFTER_WORK.lock().unwrap().push((d.log(), hook));
        std::fs::remove_dir(&d.0).unwrap();
        std::fs::rename(&away, &d.0).unwrap();
        written(&w, 2);
        std::thread::sleep(Duration::from_millis(500));
        let early = kept(&keeps).is_empty() && !calls(&d).contains(&"K2ABC".into());
        let there = soon(|| {
            station_reads(&w, &d);
            calls(&d).contains(&"K2ABC".into())
        });
        AFTER_WORK.lock().unwrap().retain(|(p, _)| *p != d.log());
        assert!(!early, "gone, and not in the file");
        assert!(there, "the file gets it again");
        assert!(soon(|| kept(&keeps).is_empty()));
    }

    /// ⛔ Where a folder's number changes with each write in it, as some file servers have it, a
    /// folder that answers is not called away: its file is written, and written again once deleted.
    /// CONTROL: where numbers hold, another number and no file is a share that is gone.
    #[test]
    fn a_folder_whose_number_drifts_is_not_away() {
        for drifts in [true, false] {
            let d = Dir::new("drifts");
            let held = Arc::new(Held::default());
            let all = rows(&d, 3);
            let (w, _keeps) = lane_with(&d, &held, &all, 2);
            let mut lane = Lane {
                path: d.log(),
                shared: Arc::clone(&w.shared),
                reported: None,
                behind: false,
                may_drift: drifts,
                lacking: None,
            };
            let another = folder_of(&d.0);
            assert_ne!(another, folder_of(&d.log()), "premise: another number");
            home(&w.shared).folder = another;
            assert_eq!(lane.place(), Place::Ours, "the file is known");
            home(&w.shared).folder = another;
            std::fs::remove_file(d.log()).unwrap();
            let now = if drifts { Place::Deleted } else { Place::Away };
            assert_eq!(lane.place(), now);
        }
    }

    /// ⛔ A share comes back with a log that has none of this log's contacts: nothing is written into
    /// it, only what its own file never had is kept, and it goes into its own file when that is back.
    #[test]
    fn a_log_that_is_another_ones_is_left_alone() {
        let d = Dir::new("another-log");
        let held = Arc::new(Held::default());
        let all = rows(&d, 4);
        let (w, keeps) = lane_with(&d, &held, &all, 3);
        let away = unmount(&d);
        held.set(&all);
        w.append(2, all[3..].to_vec());
        assert!(soon(|| kept(&keeps) == ["K3ABC"]));
        let other = "<CALL:4>W1AW<QSO_DATE:8>20250101<TIME_ON:6>010101<BAND:3>40m<MODE:2>CW<EOR>\n";
        std::fs::write(d.log(), other).unwrap();
        for _ in 0..10 {
            station_reads(&w, &d);
            std::thread::sleep(Duration::from_millis(100));
        }
        assert_eq!(String::from_utf8_lossy(&file(&d)), other);
        assert!(w.status().pending() && !w.whole());
        assert_eq!(kept(&keeps), ["K3ABC"], "and not the whole log");
        std::fs::remove_dir_all(&d.0).unwrap();
        std::fs::rename(&away, &d.0).unwrap();
        assert!(soon(|| {
            station_reads(&w, &d);
            !w.status().pending()
        }));
        assert_eq!(calls(&d), ["K0ABC", "K1ABC", "K2ABC", "K3ABC"]);
        assert!(soon(|| kept(&keeps).is_empty()));
    }

    /// ⛔ A share that goes again right after a contact was written, before the file is read back: the
    /// contact is still kept when the next one has to wait.
    #[test]
    fn a_contact_not_read_back_yet_stays_kept_with_the_next() {
        let d = Dir::new("not-read-back");
        let held = Arc::new(Held::default());
        let all = rows(&d, 4);
        let (w, keeps) = lane_with(&d, &held, &all, 2);
        let away = unmount(&d);
        held.set(&all[..3]);
        w.append(2, all[2..3].to_vec());
        assert!(soon(|| kept(&keeps) == ["K2ABC"]));
        let (at, to, once) = (d.0.clone(), away.clone(), AtomicBool::new(false));
        let hook: Hook = Arc::new(move || {
            if !once.swap(true, Ordering::SeqCst) {
                std::fs::rename(&at, &to).unwrap();
                std::fs::create_dir(&at).unwrap();
            }
        });
        AFTER_WORK.lock().unwrap().push((d.log(), hook));
        std::fs::remove_dir(&d.0).unwrap();
        std::fs::rename(&away, &d.0).unwrap();
        written(&w, 2);
        assert!(soon(|| away.exists()), "premise: gone again");
        held.set(&all);
        w.append(3, all[3..].to_vec());
        assert!(w.wait_saved(3, Duration::from_secs(30)).is_err());
        assert!(soon(|| kept(&keeps) == ["K2ABC", "K3ABC"]));
        std::fs::remove_dir(&d.0).unwrap();
        std::fs::rename(&away, &d.0).unwrap();
        written(&w, 3);
        assert!(soon(|| kept(&keeps).is_empty()));
        AFTER_WORK.lock().unwrap().retain(|(p, _)| *p != d.log());
        assert_eq!(calls(&d), ["K0ABC", "K1ABC", "K2ABC", "K3ABC"]);
    }

    /// Another computer's contact, `all[4]`, is in the file of a lane that owes it the deletion of the
    /// first contact and, with `then`, a new one: the store holds both, and the contact it is to take
    /// in only up to change 3.
    fn owes_and_is_to_take_in(
        d: &Dir,
        held: &Arc<Held>,
        all: &[Arc<QsoRecord>],
        says: Readiness,
    ) -> LogFileWriter {
        held.set(&all[..3]);
        let w = lane(d, held);
        w.rewrite(1);
        written(&w, 1);
        Logbook::append(&d.log(), &all[4]).unwrap();
        held.set(&all[1..4]);
        *held.short.lock().unwrap() = Some((3, says));
        w.rewrite(2);
        w.append(3, all[3..4].to_vec());
        assert!(soon(|| w.status().foreign_write), "premise: held");
        w
    }

    /// ⛔ ANOTHER COMPUTER'S CONTACT IS NOT WRITTEN AWAY. The station takes it in while a deletion and
    /// then a new contact wait: the deletion's rewrite waits until the store has what was taken in.
    /// So it does when the store refused that contact, for as long as it does.
    #[test]
    fn what_was_taken_in_is_not_written_away_by_a_rewrite_that_waited() {
        for says in [Readiness::Behind, Readiness::Lost("full".into())] {
            let d = Dir::new("taken-in");
            let held = Arc::new(Held::default());
            let all = rows(&d, 5);
            let w = owes_and_is_to_take_in(&d, &held, &all, says.clone());
            let n = w.noted(4);
            station_reads(&w, &d);
            std::thread::sleep(Duration::from_millis(300));
            assert!(calls(&d).contains(&"K4ABC".to_string()), "{says:?}");
            held.set(&all[1..]);
            *held.short.lock().unwrap() = None;
            written(&w, n);
            assert_eq!(calls(&d), ["K1ABC", "K2ABC", "K3ABC", "K4ABC"], "{says:?}");
        }
    }

    /// ⛔ The same when the station takes it in after the rewrite has asked the store, and before it
    /// looks at the file.
    #[test]
    fn what_is_taken_in_as_a_rewrite_begins_is_not_written_away() {
        let d = Dir::new("taken-in-between");
        let held = Arc::new(Held::default());
        let all = rows(&d, 5);
        let w = Arc::new(owes_and_is_to_take_in(&d, &held, &all, Readiness::Behind));
        let (lane, log) = (Arc::downgrade(&w), d.log());
        *held.asked.lock().unwrap() = Some(Box::new(move || {
            let w = lane.upgrade().unwrap();
            w.noted(4);
            let text = std::fs::read(&log).unwrap();
            let (_, ids) = crate::logbook::file_calls_and_ids(&String::from_utf8_lossy(&text));
            let writes = w.status().writes;
            w.accept(file_stamp(&log).unwrap(), ids.into_iter().collect(), writes);
        }));
        assert!(soon(|| w.status().sent == 4), "premise: taken in there");
        std::thread::sleep(Duration::from_millis(300));
        assert!(calls(&d).contains(&"K4ABC".to_string()));
        held.set(&all[1..]);
        *held.short.lock().unwrap() = None;
        written(&w, 4);
        assert_eq!(calls(&d), ["K1ABC", "K2ABC", "K3ABC", "K4ABC"]);
    }

    /// ⛔ The file went, the folder refused the whole log, and another computer's file is there now.
    /// The station's read takes longer than the lane's pause between two tries, and is taken all the
    /// same: a try that writes nothing is no write.
    #[cfg(unix)]
    #[test]
    fn a_slow_read_is_taken_while_the_lane_tries_again() {
        let d = Dir::new("slow-read");
        let held = Arc::new(Held::default());
        let all = rows(&d, 4);
        let (w, _keeps) = lane_with(&d, &held, &all, 3);
        std::fs::remove_file(d.log()).unwrap();
        mode(&d.0, 0o500);
        held.set(&all);
        w.append(2, all[3..].to_vec());
        assert!(soon(|| w.status().last_error.is_some()), "premise: refused");
        mode(&d.0, 0o700);
        for r in &all[..3] {
            Logbook::append(&d.0.join("new"), r).unwrap();
        }
        std::fs::rename(d.0.join("new"), d.log()).unwrap();
        assert!(soon(|| {
            let writes = w.status().writes;
            let stamp = file_stamp(&d.log()).unwrap();
            let (_, ids) = crate::logbook::file_calls_and_ids(&String::from_utf8_lossy(&file(&d)));
            std::thread::sleep(Duration::from_millis(100));
            w.accept(stamp, ids.into_iter().collect(), writes);
            std::thread::sleep(Duration::from_millis(5));
            !w.status().pending()
        }));
        assert_eq!(calls(&d), ["K0ABC", "K1ABC", "K2ABC", "K3ABC"]);
    }

    /// ⛔ A log with no contact, new or emptied on purpose, has nothing to be told by: a log that
    /// stands in another folder at its path is not taken for it, and gets nothing.
    #[test]
    fn an_empty_log_is_not_taken_for_the_one_under_its_mount_point() {
        for emptied in [true, false] {
            let d = Dir::new("empty-log");
            let held = Arc::new(Held::default());
            let all = rows(&d, 3);
            let (w, keeps) = lane_with(&d, &held, &all, usize::from(emptied));
            held.set(&[]);
            w.rewrite(2);
            written(&w, 2);
            let away = unmount(&d);
            Logbook::append(&d.log(), &all[2]).unwrap();
            let theirs = file(&d);
            station_reads(&w, &d);
            held.set(&all[1..2]);
            w.append(3, all[1..2].to_vec());
            assert!(soon(|| kept(&keeps) == ["K1ABC"]));
            assert_eq!(file(&d), theirs, "emptied {emptied}");
            std::fs::remove_dir_all(&d.0).unwrap();
            std::fs::rename(&away, &d.0).unwrap();
            written(&w, 3);
            assert_eq!(calls(&d), ["K1ABC"]);
        }
    }

    // --- A file whose last write was cut off -----------------------------------------------------

    /// A record as the lane writes it.
    fn text_of(r: &QsoRecord) -> Vec<u8> {
        adif_record_own_file(r).into_bytes()
    }

    /// Three contacts, the second with a name and a note of more than ASCII.
    fn three(d: &Dir) -> Vec<Arc<QsoRecord>> {
        let mut all = rows(d, 3);
        let second = Arc::make_mut(&mut all[1]);
        second.name = Some("Zoë Ångström 日本".into());
        second.notes = Some("first contact after the storm, 5 < 9".into());
        all
    }

    /// A lane on a file of these bytes, as a session starts on it: what the file holds is in the
    /// log, and accounted for.
    fn starts_on(d: &Dir, bytes: &[u8]) -> (LogFileWriter, Arc<Held>) {
        std::fs::write(d.log(), bytes).unwrap();
        let held = Arc::new(Held::default());
        held.set(Logbook::load(&d.log()).records());
        let w = lane(d, &held);
        station_reads(&w, d);
        (w, held)
    }

    /// Log `r`, and wait until it is written.
    fn log_it(w: &LogFileWriter, held: &Held, r: &Arc<QsoRecord>) {
        held.rows.lock().unwrap().push(Arc::clone(r));
        let n = w.append(9, vec![Arc::clone(r)]);
        written(w, n);
    }

    /// How often the file, read as a start reads it, has just this contact.
    fn times(d: &Dir, r: &QsoRecord) -> usize {
        let want = text_of(r);
        let read = Logbook::load(&d.log());
        read.records().iter().filter(|q| text_of(q) == want).count()
    }

    /// ★ A CONTACT LOGGED AFTER A CUT-OFF RECORD IS KEPT, wherever the cut is. Nothing that was in
    /// the file goes, and a half that says call, band, mode and date is read as that contact.
    #[test]
    fn a_contact_logged_after_a_record_cut_anywhere_is_whole() {
        let d = Dir::new("cut");
        let all = three(&d);
        let whole = [adif_header().into_bytes(), text_of(&all[0])].concat();
        let second = text_of(&all[1]);
        let dated = {
            let date = b"<QSO_DATE:8>20260101";
            let at = second.windows(date.len()).position(|w| w == date);
            at.unwrap() + date.len()
        };
        for cut in 1..second.len() - 1 {
            let before = [&whole[..], &second[..cut]].concat();
            let (w, held) = starts_on(&d, &before);
            log_it(&w, &held, &all[2]);
            let at = String::from_utf8_lossy(&second[..cut]).into_owned();
            assert!(file(&d).starts_with(&before), "cut after {at}");
            assert_eq!(times(&d, &all[0]), 1, "cut after {at}");
            assert_eq!(times(&d, &all[2]), 1, "cut after {at}");
            let read = Logbook::load(&d.log());
            let half: Vec<_> = read
                .records()
                .iter()
                .filter(|r| r.call == all[1].call)
                .collect();
            assert_eq!(half.len(), usize::from(cut >= dated), "cut after {at}");
            assert_eq!(read.records().len(), 2 + half.len(), "cut after {at}");
            for r in half {
                assert_eq!((&r.band, &r.mode), (&all[1].band, &all[1].mode), "{at}");
                assert_eq!(r.when_unix / 86_400, all[1].when_unix / 86_400, "{at}");
                assert!(!r.time_known || r.when_unix == all[1].when_unix, "{at}");
            }
            // The station has not read that contact: until it has, the file is not replaced.
            assert_eq!(w.status().known.is_none(), cut >= dated, "cut after {at}");
        }
    }

    /// ★ The contact whose own write was cut off is written on from there: whole, and once, also
    /// when all of it was written and the disk refused only the sync.
    #[test]
    fn a_contact_whose_own_write_was_cut_off_is_in_the_file_whole_and_once() {
        let d = Dir::new("cut-own");
        let all = three(&d);
        let whole = [adif_header().into_bytes(), text_of(&all[0])].concat();
        let second = text_of(&all[1]);
        for cut in 1..=second.len() {
            let before = [&whole[..], &second[..cut]].concat();
            for (one, other) in [(1, 2), (2, 1)] {
                std::fs::write(d.log(), &before).unwrap();
                let held = Arc::new(Held::default());
                held.set(&all);
                // Nothing accounted for: a failed append leaves the file so.
                let w = lane(&d, &held);
                let both = vec![Arc::clone(&all[one]), Arc::clone(&all[other])];
                written(&w, w.append(2, both));
                assert!(file(&d).starts_with(&before), "cut after {cut} bytes");
                let sizes = [&whole[..], &second[..], &text_of(&all[2])].concat().len();
                assert_eq!(file(&d).len(), sizes, "cut after {cut} bytes");
                for r in &all {
                    assert_eq!(times(&d, r), 1, "{} cut after {cut} bytes", r.call);
                }
            }
        }
    }

    /// The first write of a log cut off in its header, or before it: the header is ended.
    #[test]
    fn a_contact_after_a_cut_off_header_is_whole() {
        let d = Dir::new("cut-header");
        let all = three(&d);
        let header = adif_header().into_bytes();
        let want = [&header[..], &text_of(&all[0])].concat();
        for cut in 0..header.len() {
            let (w, held) = starts_on(&d, &header[..cut]);
            log_it(&w, &held, &all[0]);
            assert_eq!(file(&d), want, "cut after {cut} bytes");
        }
        let other = b"Made by hand\r\n<ADIF_VER:5>3.1.0\r\n<PROGRAMID:5>Other\r\n<EOH>\r\n";
        for cut in 1..other.len() {
            let (w, held) = starts_on(&d, &other[..cut]);
            log_it(&w, &held, &all[0]);
            assert!(file(&d).starts_with(&other[..cut]), "cut after {cut} bytes");
            assert_eq!(times(&d, &all[0]), 1, "cut after {cut} bytes");
            assert_eq!(calls(&d).len(), 1, "cut after {cut} bytes");
        }
    }

    /// A file that ends on a whole record is appended to and not otherwise touched, whatever stands
    /// after that record: blank lines, another program's line ends, a line of text.
    #[test]
    fn what_stands_after_the_last_whole_record_stays_as_it_is() {
        let d = Dir::new("after-the-last");
        let all = three(&d);
        let first = String::from_utf8(text_of(&all[0])).unwrap();
        let bare = first.trim_end();
        for file_was in [
            format!("{}{first}", adif_header()),
            format!("{}{bare}", adif_header()),
            format!("{}{first}\n\n \n", adif_header()),
            format!("{}{first}", adif_header()).replace('\n', "\r\n"),
            format!("{}{first}\r\n\r\n", adif_header()),
            format!("{}{first}# kept by hand: 5 W, dipole\n", adif_header()),
            // No header, and lower-case tags.
            first.clone(),
            first.replace("<EOR>", "<eor>"),
            "a note and no record\n".to_string(),
        ] {
            let (w, held) = starts_on(&d, file_was.as_bytes());
            log_it(&w, &held, &all[2]);
            let want = [file_was.as_bytes(), &text_of(&all[2])].concat();
            assert_eq!(file(&d), want, "{file_was:?}");
            assert_eq!(times(&d, &all[2]), 1, "{file_was:?}");
            assert!(w.status().known.is_some(), "{file_was:?}");
        }
        // Text with a `<` in it would take the new record's first tag.
        let file_was = format!("{}{first}# heard < 5 stations\n", adif_header());
        let (w, held) = starts_on(&d, file_was.as_bytes());
        log_it(&w, &held, &all[2]);
        assert!(file(&d).starts_with(file_was.as_bytes()));
        assert_eq!((times(&d, &all[0]), times(&d, &all[2])), (1, 1));
        assert_eq!(calls(&d).len(), 2);
    }

    /// The half of a contact the log has, not the one being written: it is not made a second contact.
    #[test]
    fn the_half_of_a_contact_the_log_has_is_not_read_as_another() {
        let d = Dir::new("cut-known");
        let all = three(&d);
        let second = text_of(&all[1]);
        let half = &second[..second.len() - 20];
        let whole = [adif_header().into_bytes(), text_of(&all[0]), half.to_vec()].concat();
        let (w, held) = starts_on(&d, &whole);
        // It came back, and was edited, before anything was written.
        let mut edited = QsoRecord::clone(&all[1]);
        edited.notes = Some("edited".into());
        let edited = Arc::new(edited);
        held.rows.lock().unwrap().push(Arc::clone(&edited));
        log_it(&w, &held, &all[2]);
        assert_eq!(calls(&d), [all[0].call.clone(), all[2].call.clone()]);
        assert!(file(&d).starts_with(&whole));
        assert!(
            w.status().known.is_some(),
            "nothing for the station to read"
        );
        written(&w, w.append(10, vec![Arc::clone(&edited)]));
        assert_eq!(times(&d, &edited), 1);
        assert_eq!(calls(&d).len(), 3);
    }

    /// Half a record in a file the station has not read may be another computer's, being written
    /// this moment: nothing goes into the middle of it.
    #[test]
    fn a_record_another_computer_is_writing_is_waited_for() {
        let d = Dir::new("cut-other");
        let all = three(&d);
        let whole = [adif_header().into_bytes(), text_of(&all[0])].concat();
        let (w, held) = starts_on(&d, &whole);
        let second = text_of(&all[1]);
        let half = [&whole[..], &second[..60]].concat();
        std::fs::write(d.log(), &half).unwrap();
        held.rows.lock().unwrap().push(Arc::clone(&all[2]));
        let n = w.append(9, vec![Arc::clone(&all[2])]);
        assert!(soon(|| w.status().foreign_write), "{:?}", w.status());
        assert_eq!(file(&d), half);
        let theirs = [&whole[..], &second[..]].concat();
        std::fs::write(d.log(), &theirs).unwrap();
        written(&w, n);
        assert_eq!(file(&d), [&theirs[..], &text_of(&all[2])].concat());
    }

    /// The end is found however long the last record is, and a length no write could have left is
    /// said, not written after.
    #[test]
    fn a_long_record_cut_off_is_closed_and_an_impossible_length_is_said() {
        let d = Dir::new("cut-long");
        let mut all = three(&d);
        Arc::make_mut(&mut all[1]).notes = Some("long ".repeat(60_000));
        let second = text_of(&all[1]);
        let whole = [adif_header().into_bytes(), text_of(&all[0])].concat();
        let before = [&whole[..], &second[..200_000]].concat();
        let (w, held) = starts_on(&d, &before);
        log_it(&w, &held, &all[2]);
        assert_eq!((times(&d, &all[0]), times(&d, &all[2])), (1, 1));
        assert!(file(&d).starts_with(&before));

        let before = [&whole[..], b"<CALL:99999999999>K1ABC\n"].concat();
        let (w, held) = starts_on(&d, &before);
        held.rows.lock().unwrap().push(Arc::clone(&all[2]));
        let n = w.append(9, vec![Arc::clone(&all[2])]);
        let why = w.wait_saved(n, Duration::from_secs(30)).unwrap_err();
        assert!(why.contains("could not be appended to"), "{why}");
        assert_eq!(file(&d), before);
    }
}
