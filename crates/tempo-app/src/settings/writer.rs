//! `settings.json`'s own writer: a thread that writes the newest snapshot handed to it, so a change
//! to a setting no longer holds the radio loop while the file is written.
//!
//! # Why a thread
//!
//! About sixty commands change a setting and then rewrite the whole file ([`Settings::save`]: a
//! temporary file written and fsynced, renamed over `settings.json`, the folder fsynced), and they
//! did it holding the Engine lock, which the radio loop takes on every 20 ms tick. So the loop
//! waited on the disk each time a setting changed: a few milliseconds on an SSD, far longer on a
//! slow disk or behind an antivirus scan. Now the command hands the writer a snapshot (a clone, no
//! I/O) and lets go of the lock; the writer's thread writes it.
//!
//! # What does not change
//!
//! - **The change itself.** The caller makes it under the lock, exactly where it always did, so
//!   everything that reads the setting (the transmit gates included) sees it at the same moment.
//! - **What is written, and how.** The thread calls [`Settings::save`]: the same bytes, the same
//!   temporary file, the same fsyncs and rename.
//! - **The order.** A snapshot is numbered as it is handed over, and it is handed over under the
//!   Engine lock, so the numbers follow the order the Engine made its changes in.
//!
//! # The newest wins
//!
//! Each snapshot is the whole configuration, so a newer one supersedes an older one still waiting:
//! the thread writes only the newest it holds, and an older snapshot never lands over a newer
//! file. A slider that sends forty changes while one write is on the disk costs one more write,
//! not forty.
//!
//! # One writer per file, one write at a time
//!
//! [`SettingsWriter::of`] hands every caller in the process the same writer for the same file:
//! the commands' snapshots, Remote's saves and the base profile's mirrors meet there. Every write
//! of the file, by the thread or by a caller, holds the writer's file lock, because
//! [`Settings::tmp_path`] is per PROCESS: two writes of one file at once in this process would
//! share one temporary file and could publish a mixture of both, invalid JSON that the next launch
//! reads as defaults (`license_class` back to `Open`, the Part 97 lockout gone).
//!
//! # Who still waits
//!
//! - **A save whose result decides the change**, Remote's save-then-publish: it stays synchronous
//!   ([`SettingsWriter::save_now`]), under the Engine lock as before. Being newer than anything
//!   waiting, a successful one supersedes it.
//! - **A read-modify-write whose caller needs the answer** (a radio window's claim of its WSJT-X
//!   id, a computer driving a station keeping its own two switches): [`SettingsWriter::rewrite`]
//!   writes whatever is waiting first, then reads. Never under the Engine lock.
//!
//! # A change to a file another window writes too
//!
//! A radio window's changes for the base profile's file (its radios, their names, the routing
//! table, simultaneous radios) are read-modify-writes as well, made by commands that hold the
//! Engine lock. They used to wait there for the disk, and up to two seconds for another window, and
//! Stop TX waited with them. Now the command hands the change over ([`SettingsWriter::change`]) and
//! the thread makes it:
//!
//! - **In order.** Changes are handed over under the Engine lock and made in that order, all that
//!   are waiting in one read and one write.
//! - **Again, for a while.** While another window keeps the file busy, or the disk refuses the
//!   write, the thread tries again, holding nothing between two tries, until [`CHANGE_PATIENCE`]
//!   after the last one was handed over. Only then is the caller told that it failed.
//! - **The last press stays.** A change can land seconds after its press, behind a newer one of
//!   another window's. So each one made leaves the time of its press, per setting, in a small file
//!   beside the settings, `<file name>.presses` ([`Notes`]), and one that finds a newer press noted
//!   is not made: its caller is told. [`Press::decides`] is the one rule, for every setting.
//! - **The notes are a help, never a gate.** Without them (missing, damaged, not writable), and for
//!   a writer that leaves none (an older Nexus, a whole snapshot), the file itself is compared: as
//!   the press found it with as it is now, both without this window's own changes still waiting.
//!   Where the setting differs, another window has been there since. Only a change made and undone
//!   by such a writer cannot be seen.
//!
//! # Several processes, one file
//!
//! The base profile's `settings.json` is rewritten by every radio window (its roster, routing
//! table and simultaneous-radios flag), and each window is its own process with its own writer:
//! the file lock above keeps nothing of another process out. So a rewrite also holds an exclusive
//! OS lock on `<file name>.lock` beside the file from its read to its write
//! ([`hold_across_processes`]); otherwise one window reads, another writes, and the first writes
//! back what it read, losing the second's change.
//!
//! - **A crashed window never locks the file out.** The OS drops a process's locks when it ends,
//!   however it ends (`flock` on Unix, `LockFileEx` on Windows, through std's `File::lock`), as the
//!   radio claims and the profile lock rely on. The file left behind means nothing.
//! - **The wait is bounded** ([`CROSS_PROCESS_PATIENCE`] for a rewrite, [`CHANGE_PATIENCE`] for a
//!   change). Out of patience, it fails rather than write unlocked, and its caller must say so:
//!   the change is not in the file. One write stuck on a busy disk can outlast either.
//! - **It fails open only where the filesystem cannot lock**, as the radio claims do: refusing
//!   every rewrite there would be worse than the hazard.
//!
//! Only a rewrite and a change take it. A plain save writes a whole snapshot without reading the file, so
//! no lock can keep a change it never read; a lost update there is the shared store's to solve.
//! - **A command whose answer is the save's result**: [`Ticket::wait`], once the lock is released.
//! - **A quit, a restart, a relaunch and the Windows installer**: [`SettingsWriter::flush`], so
//!   the last change reaches the disk before the process goes.
//!
//! A snapshot still on its way when the process dies without any of those (a crash, a power cut)
//! is lost, and the file holds the one before it: [`Settings::save`]'s rename keeps it whole.

use super::Settings;
use std::collections::{BTreeMap, HashMap};
use std::fs::{File, OpenOptions, TryLockError};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, LazyLock, Mutex, MutexGuard, OnceLock, PoisonError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// How a snapshot reaches the disk: [`Settings::save`] in the app, a stand-in in the tests.
type Write = Arc<dyn Fn(&Settings, &Path) -> io::Result<()> + Send + Sync>;

/// What a caller says when the write carrying its change fails.
type OnFailure = Box<dyn FnOnce(&io::Error) + Send>;

/// When the newest press of each setting was made (microseconds since 1970), by the name the change
/// gives it ([`Press::decides`]).
type Notes = BTreeMap<String, u64>;

/// The computer's clock, in the notes' unit. A stand-in in the tests, which step it.
type Clock = Arc<dyn Fn() -> u64 + Send + Sync>;

/// The settings file and its notes, as one look found them.
struct Look {
    settings: Settings,
    notes: Notes,
}

/// A change being made in the file: what decides whether it still may be, setting by setting.
pub struct Press<'a> {
    /// The file as the press found it; `None` when it could not be read.
    seen: Option<&'a Look>,
    /// …and as it is now, without the changes made before this one in the same write.
    file: &'a Look,
    at: u64,
    now: u64,
    notes: &'a mut Notes,
    /// Why some of it was not made, for the caller to be told.
    kept: Option<&'static str>,
    /// Why the disk stopped it: nothing is written, and it is tried again.
    failed: Option<io::Error>,
}

/// What a caller is told when its change gave way to a newer one.
const OUTDONE: &str = "another Nexus window has changed it since, and that change was kept";

impl Press<'_> {
    /// ⛔ THE ONE RULE: may this press still change `setting`? True when it is the newest press of
    /// it, and the caller then makes the change. `as_wanted`: the setting is already as the press
    /// wants it, so there is nothing to make and nothing to lose. `differs`: another window changed
    /// the setting from the first of the two files to the second.
    ///
    /// A setting that belongs to a radio is named `<what> <radio id>`; its note goes with the radio.
    pub fn decides(
        &mut self,
        setting: &str,
        as_wanted: bool,
        differs: impl Fn(&Settings, &Settings) -> bool,
    ) -> bool {
        let (newer_press, came_since) = self.noted(setting);
        let changed_unnoted = !came_since
            && self
                .seen
                .is_some_and(|s| differs(&s.settings, &self.file.settings));
        if !newer_press && (as_wanted || !changed_unnoted) {
            self.notes.insert(setting.to_string(), self.at);
            return !as_wanted;
        }
        if !as_wanted {
            self.refuse(OUTDONE);
        }
        false
    }

    /// The change may not be made, or not all of it: the caller is told `why`, and it is not tried
    /// again.
    pub fn refuse(&mut self, why: &'static str) {
        self.kept.get_or_insert(why);
    }

    /// The disk refused something the change needs first. Nothing is written, and the change is
    /// tried again as after a refused write.
    pub fn fail(&mut self, e: io::Error) {
        self.failed.get_or_insert(e);
    }

    /// Whether a newer press of `setting`, one that this change is a part of, is noted. The change
    /// is then not made, and the caller is told, unless all is `as_wanted` already.
    pub fn outdone(&mut self, setting: &str, as_wanted: bool) -> bool {
        let (newer_press, _) = self.noted(setting);
        if newer_press && !as_wanted {
            self.refuse(OUTDONE);
        }
        newer_press
    }

    /// Whether the note of `setting` is of a newer press than this one, and whether it came while
    /// this one waited.
    fn noted(&self, setting: &str) -> (bool, bool) {
        let note = self.file.notes.get(setting);
        let came_since = note.is_some() && note != self.seen.and_then(|s| s.notes.get(setting));
        // A note from the future is one from before the clock was put back. Unless it came while
        // this press waited, it is an old one, and must not hold the setting for good.
        let newer_press = note.is_some_and(|&n| n > self.at && (n <= self.now || came_since));
        (newer_press, came_since)
    }
}

/// A change, called once for each try with the file to make it in.
type Edit = Box<dyn Fn(&mut Press, &mut Settings) + Send>;

/// A change handed over and not yet in the file.
struct Change {
    edit: Edit,
    /// When it was pressed, by the computer's clock and by one nobody can set.
    pressed: (u64, Instant),
    /// The file when the thread first saw the change, before any change still waiting.
    seen: Option<Arc<Look>>,
    on_failure: OnFailure,
}

impl Change {
    /// The time of the press, seen from `now`. When the clock was set while the change waited, the
    /// earlier of the press by the old setting and by the new one: taken for too old, it is
    /// refused and said; taken for too new, it would silently replace another window's.
    fn at(&self, now: u64) -> u64 {
        let (pressed, since) = self.pressed;
        let by_now = now.saturating_sub(since.elapsed().as_micros() as u64);
        if by_now.abs_diff(pressed) < CLOCK_STEP.as_micros() as u64 {
            pressed
        } else {
            by_now.min(pressed)
        }
    }
}

/// The newest snapshot handed over and not yet written.
struct Pending {
    seq: u64,
    snapshot: Settings,
    /// Every caller whose change this snapshot carries, the superseded ones' included.
    on_failure: Vec<OnFailure>,
}

#[derive(Default)]
struct State {
    /// The last number handed out, to a queued snapshot or a synchronous save.
    issued: u64,
    /// The last number handed to a queued snapshot: what a flush waits for.
    queued: u64,
    pending: Option<Pending>,
    /// Every snapshot numbered up to here has been written, or failed with its callers told, or
    /// been superseded by a save that succeeded.
    done: u64,
    /// …and every one numbered up to here is on the disk.
    saved: u64,
    /// How the newest failed write failed, and its number.
    error: Option<(u64, io::ErrorKind, String)>,
    /// The changes handed over that the thread has not taken yet, in order.
    changes: Vec<Change>,
    /// How many changes were ever handed over, how many of those are over (in the file, or failed
    /// with their callers told), and how many there were when the last ones reached the file.
    changes_made: u64,
    changes_over: u64,
    changes_saved: u64,
    /// How the last changes that failed did.
    change_error: Option<String>,
    /// The writer is going: the thread writes what is waiting, then ends.
    closing: bool,
}

struct Shared {
    path: PathBuf,
    write: Write,
    state: Mutex<State>,
    /// The thread waits here for a snapshot.
    work: Condvar,
    /// A flush and a ticket wait here for the writes.
    written: Condvar,
    /// Held across every write of the file; see the module header.
    file: Mutex<()>,
    /// [`CHANGE_PATIENCE`], or less in a test.
    change_patience: Duration,
    clock: Clock,
}

/// What a flush found when it returned.
#[derive(Debug, PartialEq, Eq)]
pub enum Flushed {
    /// Every snapshot handed over before the flush is on the disk.
    Saved,
    /// The last write before the flush failed: its callers have been told, and the file keeps
    /// the snapshot before it. The failure, in words.
    Failed(String),
    /// Time ran out with a write still on its way.
    OutOfTime,
}

/// A write of the waiting snapshot, made and not yet recorded ([`Shared::finish`]).
struct Written {
    seq: u64,
    result: io::Result<()>,
    on_failure: Vec<OnFailure>,
}

impl Shared {
    /// Write the waiting snapshot, if there is one. The caller holds the file lock, and hands the
    /// write to [`Shared::finish`] once it has let go of it.
    fn write_pending(&self) -> Option<Written> {
        let pending = lock(&self.state).pending.take()?;
        // A panic in the write is a failed write, never a thread that dies with waiters waiting.
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            (self.write)(&pending.snapshot, &self.path)
        }))
        .unwrap_or_else(|_| Err(io::Error::other("the settings write panicked")));
        Some(Written {
            seq: pending.seq,
            result,
            on_failure: pending.on_failure,
        })
    }

    /// Record a write as done, with no lock held. A failed one tells every caller it carried
    /// FIRST, so a flush or a ticket that has returned has seen the failure reported, and a quit's
    /// last report goes out before the process does.
    fn finish(&self, written: Option<Written>) {
        let Some(Written {
            seq,
            result,
            on_failure,
        }) = written
        else {
            return;
        };
        if let Err(e) = &result {
            for tell in on_failure {
                // A report that panics must not take the writes behind it, or a waiter, with it.
                let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| tell(e)));
            }
        }
        let mut st = lock(&self.state);
        st.done = st.done.max(seq);
        match result {
            Ok(()) => st.saved = st.saved.max(seq),
            // An older failure recorded late never replaces a newer one's words.
            Err(e) if st.error.as_ref().is_none_or(|(at, ..)| *at <= seq) => {
                st.error = Some((seq, e.kind(), e.to_string()));
            }
            Err(_) => {}
        }
        drop(st);
        self.written.notify_all();
    }

    /// Note in each of `fresh` the file as it stands: what a try compares with, to see what another
    /// window did since. Only a look: a file that cannot be read or parsed is left alone, never set
    /// aside as [`Settings::load`] would.
    fn see(&self, fresh: &mut [Change]) {
        let on_disk = std::fs::read_to_string(&self.path)
            .ok()
            .and_then(|text| serde_json::from_str::<Settings>(&text).ok());
        let Some(mut settings) = on_disk else { return };
        // As a load repairs it, so the two compare alike.
        settings.ensure_radio_profiles();
        settings.ensure_routing_targets();
        let notes = self.notes();
        let look = Arc::new(Look { settings, notes });
        for change in fresh {
            change.seen = Some(Arc::clone(&look));
        }
    }

    /// The notes beside the file; none where they cannot be read.
    fn notes(&self) -> Notes {
        std::fs::read(beside(&self.path, ".presses"))
            .ok()
            .and_then(|text| serde_json::from_slice(&text).ok())
            .unwrap_or_default()
    }

    /// Put `notes` beside the file, whole or not at all. A failure is not said: the change they are
    /// about is in the file, and the notes are only a help.
    fn write_notes(&self, notes: &Notes) {
        let tmp = beside(&self.path, &format!(".presses.{}.tmp", std::process::id()));
        let written = serde_json::to_vec(notes)
            .map_err(io::Error::other)
            .and_then(|text| write_private(&tmp, &text))
            .and_then(|()| std::fs::rename(&tmp, beside(&self.path, ".presses")));
        if let Err(e) = written {
            eprintln!("tempo: couldn't note the last settings change: {e}");
        }
    }

    /// Make `changes` in the file, in order, in one read and one write, waiting at most `patience`
    /// for another process. Answers for each why it was not made, where it was not. The caller holds
    /// the file lock.
    fn make(
        &self,
        changes: &[Change],
        patience: Duration,
    ) -> io::Result<Vec<Option<&'static str>>> {
        let across = hold_across_processes(&self.path, patience)?;
        // A panic is a failed write, as in `write_pending`.
        let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let file = Look {
                settings: Settings::load(&self.path),
                notes: self.notes(),
            };
            let (mut settings, mut notes) = (file.settings.clone(), file.notes.clone());
            let now = (self.clock)();
            let mut kept = Vec::new();
            for change in changes {
                let mut press = Press {
                    seen: change.seen.as_deref(),
                    file: &file,
                    at: change.at(now),
                    now,
                    notes: &mut notes,
                    kept: None,
                    failed: None,
                };
                (change.edit)(&mut press, &mut settings);
                if let Some(e) = press.failed {
                    return Err(e);
                }
                kept.push(press.kept);
            }
            let value = |s: &Settings| serde_json::to_value(s).map_err(io::Error::other);
            if value(&settings)? != value(&file.settings)? {
                (self.write)(&settings, &self.path)?;
            }
            // After the file, so a write the disk refused never leaves a note that turns another
            // window's change away. Between the two, the comparison of the files stands in.
            let gone = |id: u32| !settings.radios.iter().any(|r| r.id == id);
            notes.retain(|name, _| {
                let radio = name.rsplit_once(' ').and_then(|(_, id)| id.parse().ok());
                !radio.is_some_and(gone)
            });
            if notes != file.notes {
                self.write_notes(&notes);
            }
            Ok(kept)
        }))
        .unwrap_or_else(|_| Err(io::Error::other("the settings write panicked")));
        drop(across);
        made
    }

    /// Record `changes` as over, with no lock held, their callers told first as in
    /// [`Self::finish`].
    fn finish_changes(&self, changes: Vec<Change>, made: io::Result<Vec<Option<&'static str>>>) {
        let over = changes.len() as u64;
        for (i, change) in changes.into_iter().enumerate() {
            let kept;
            let why = match &made {
                Err(e) => e,
                Ok(all) => match all[i] {
                    Some(why) => {
                        kept = io::Error::other(why);
                        &kept
                    }
                    None => continue,
                },
            };
            let tell = change.on_failure;
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| tell(why)));
        }
        let mut st = lock(&self.state);
        st.changes_over += over;
        match made {
            Ok(_) => st.changes_saved = st.changes_over,
            Err(e) => st.change_error = Some(e.to_string()),
        }
        drop(st);
        self.written.notify_all();
    }
}

/// The thread: write the newest snapshot waiting and make the changes waiting, until the writer
/// goes and nothing is left.
fn run(shared: Arc<Shared>) {
    // The changes taken and not yet in the file, when to try them again, and when to give up.
    let mut waiting: Vec<Change> = Vec::new();
    let mut again = Instant::now();
    let mut until = again;
    loop {
        let mut fresh = {
            let mut st = lock(&shared.state);
            while st.pending.is_none() && st.changes.is_empty() {
                if waiting.is_empty() {
                    if st.closing {
                        return;
                    }
                    st = shared.work.wait(st).unwrap_or_else(PoisonError::into_inner);
                    continue;
                }
                let left = again.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    break;
                }
                st = shared
                    .work
                    .wait_timeout(st, left)
                    .unwrap_or_else(PoisonError::into_inner)
                    .0;
            }
            std::mem::take(&mut st.changes)
        };
        let file = lock(&shared.file);
        if !fresh.is_empty() {
            // Before the snapshot is written: it can carry the same change ("use one radio").
            shared.see(&mut fresh);
            waiting.append(&mut fresh);
            until = Instant::now() + shared.change_patience;
        }
        let written = shared.write_pending();
        // One look at the lock and no wait for it, so nothing else that needs this file waits long.
        let made = (!waiting.is_empty()).then(|| shared.make(&waiting, Duration::ZERO));
        drop(file);
        shared.finish(written);
        match made {
            None => {}
            Some(Err(e)) if Instant::now() < until => {
                again = Instant::now()
                    + match e.kind() {
                        io::ErrorKind::TimedOut => BUSY_PAUSE,
                        _ => REFUSED_PAUSE,
                    };
            }
            Some(made) => shared.finish_changes(std::mem::take(&mut waiting), made),
        }
    }
}

/// The writer of one settings file. See the module header.
pub struct SettingsWriter {
    shared: Arc<Shared>,
    /// Started by the first queued snapshot; `None` inside when it could not be.
    thread: OnceLock<Option<JoinHandle<()>>>,
}

impl SettingsWriter {
    /// The one writer of the settings file at `path` in this process, made on first use. No thread
    /// is started until a snapshot is queued.
    pub fn of(path: &Path) -> Arc<SettingsWriter> {
        static WRITERS: LazyLock<Mutex<HashMap<PathBuf, Arc<SettingsWriter>>>> =
            LazyLock::new(Default::default);
        Arc::clone(lock(&WRITERS).entry(path.to_path_buf()).or_insert_with(|| {
            Arc::new(SettingsWriter::new(
                path.to_path_buf(),
                Arc::new(Settings::save),
            ))
        }))
    }

    fn new(path: PathBuf, write: Write) -> SettingsWriter {
        let clock = Arc::new(|| {
            let since = SystemTime::now().duration_since(UNIX_EPOCH);
            since.unwrap_or_default().as_micros() as u64
        });
        SettingsWriter::with_clock(path, write, CHANGE_PATIENCE, clock)
    }

    fn with_clock(
        path: PathBuf,
        write: Write,
        change_patience: Duration,
        clock: Clock,
    ) -> SettingsWriter {
        SettingsWriter {
            shared: Arc::new(Shared {
                path,
                write,
                state: Mutex::new(State::default()),
                work: Condvar::new(),
                written: Condvar::new(),
                file: Mutex::new(()),
                change_patience,
                clock,
            }),
            thread: OnceLock::new(),
        }
    }

    /// Start the thread if it is not running. False when it could not be started.
    fn started(&self) -> bool {
        self.thread
            .get_or_init(|| {
                let shared = Arc::clone(&self.shared);
                std::thread::Builder::new()
                    .name("nexus-settings".into())
                    .spawn(move || run(shared))
                    .ok()
            })
            .is_some()
    }

    /// Hand over `snapshot`, the Engine's settings as the caller's change left them, and return at
    /// once; the thread writes it. `on_failure` is told if the write that carries this change
    /// fails.
    ///
    /// ⛔ **Call it holding the Engine lock, with a snapshot taken under that same hold.** That is
    /// what numbers snapshots in the order the Engine made its changes; a snapshot handed over
    /// after the lock was let go can be numbered after a newer one, and then it wins. A debug
    /// build checks the lock is held (the `EngineGuard` count the logbook fence keeps).
    pub fn queue(
        &self,
        snapshot: Settings,
        on_failure: impl FnOnce(&io::Error) + Send + 'static,
    ) -> Ticket {
        debug_assert!(
            tempo_core::logbook::io_fence::engine_guards_held() > 0,
            "settings writer: queue without the Engine lock. A snapshot is numbered as it is \
             handed over; one handed over after the lock was let go can be numbered after a \
             newer one and win. Take the snapshot and queue it in one hold of the lock."
        );
        let started = self.started();
        let mut st = lock(&self.shared.state);
        st.issued += 1;
        let seq = st.issued;
        st.queued = seq;
        let mut callers = st
            .pending
            .take()
            .map(|superseded| superseded.on_failure)
            .unwrap_or_default();
        callers.push(Box::new(on_failure));
        st.pending = Some(Pending {
            seq,
            snapshot,
            on_failure: callers,
        });
        drop(st);
        if started {
            self.shared.work.notify_one();
        } else {
            // No thread: write it here, as every save was made before the thread existed.
            let file = lock(&self.shared.file);
            let written = self.shared.write_pending();
            drop(file);
            self.shared.finish(written);
        }
        Ticket {
            seq,
            shared: Arc::clone(&self.shared),
        }
    }

    /// Hand over a change to a file other windows write too, and return at once; the thread makes it
    /// (see "A change to a file another window writes too" in the module header). `on_failure` is
    /// told when it could not be made, or why it was refused (another window's newer one was kept).
    ///
    /// ⛔ **Call it holding the Engine lock, with values taken under that same hold**, for the
    /// reason [`Self::queue`] gives: that is the order the changes are made in. `edit` runs on the
    /// thread, once for each try, so it takes no lock and changes nothing but the settings given,
    /// and those only where [`Press::decides`] says so.
    pub fn change(
        &self,
        edit: impl Fn(&mut Press, &mut Settings) + Send + 'static,
        on_failure: impl FnOnce(&io::Error) + Send + 'static,
    ) {
        debug_assert!(
            tempo_core::logbook::io_fence::engine_guards_held() > 0,
            "settings writer: change without the Engine lock. Changes are made in the order they \
             are handed over: take the values and hand them over in one hold of the lock."
        );
        let mut change = Change {
            edit: Box::new(edit),
            pressed: ((self.shared.clock)(), Instant::now()),
            seen: None,
            on_failure: Box::new(on_failure),
        };
        let started = self.started();
        let mut st = lock(&self.shared.state);
        st.changes_made += 1;
        if started {
            st.changes.push(change);
            drop(st);
            self.shared.work.notify_one();
        } else {
            // No thread: made here, as every change was before the thread made them.
            drop(st);
            let file = lock(&self.shared.file);
            self.shared.see(std::slice::from_mut(&mut change));
            let changes = vec![change];
            let made = self.shared.make(&changes, CROSS_PROCESS_PATIENCE);
            drop(file);
            self.shared.finish_changes(changes, made);
        }
    }

    /// Write `snapshot` now, on this thread, and answer with the result: for a save whose result
    /// decides whether the change is made at all (Remote's save-then-publish).
    ///
    /// ⛔ **The snapshot must be at least as new as everything handed over before it** (taken under
    /// the Engine lock, from the Engine's settings), because a successful save supersedes the
    /// snapshot waiting: it is never written after this one. A debug build checks the lock is held.
    pub fn save_now(&self, snapshot: &Settings) -> io::Result<()> {
        debug_assert!(
            tempo_core::logbook::io_fence::engine_guards_held() > 0,
            "settings writer: save_now without the Engine lock. It supersedes the waiting \
             snapshot on the strength of its number, so it must be taken and saved in one hold \
             of the lock, after everything handed over before it."
        );
        let file = lock(&self.shared.file);
        let seq = {
            let mut st = lock(&self.shared.state);
            st.issued += 1;
            st.issued
        };
        let result = (self.shared.write)(snapshot, &self.shared.path);
        if result.is_ok() {
            let superseded = {
                let mut st = lock(&self.shared.state);
                st.done = st.done.max(seq);
                st.saved = st.saved.max(seq);
                if st.pending.as_ref().is_some_and(|p| p.seq < seq) {
                    st.pending.take()
                } else {
                    None
                }
            };
            self.shared.written.notify_all();
            // Its changes are on the disk inside this snapshot, so nobody is told anything.
            drop(superseded);
        }
        drop(file);
        result
    }

    /// Read the file, let `edit` change it, and write it back when `edit` says it did, for a caller
    /// that needs the answer. The snapshot handed over and not yet written is written first, so the
    /// read sees this process's last one, and nothing else writes the file in between.
    ///
    /// ⚠️ **Never holding the Engine lock**: it waits for the disk, and up to
    /// [`CROSS_PROCESS_PATIENCE`] for another window. The fence stops it in a debug build. A command
    /// under the lock hands a [`Self::change`] over instead.
    ///
    /// Another process's rewrite of the same file is kept out from the read to the write; see
    /// "Several processes, one file" in the module header.
    pub fn rewrite(&self, edit: impl FnOnce(&mut Settings) -> bool) -> io::Result<()> {
        tempo_core::logbook::io_fence::off_engine_lock("a rewrite of a settings file");
        let file = lock(&self.shared.file);
        let written = self.shared.write_pending();
        let result = match hold_across_processes(&self.shared.path, CROSS_PROCESS_PATIENCE) {
            Ok(across) => {
                let mut s = Settings::load(&self.shared.path);
                let result = if edit(&mut s) {
                    (self.shared.write)(&s, &self.shared.path)
                } else {
                    Ok(())
                };
                drop(across);
                result
            }
            Err(e) => Err(e),
        };
        drop(file);
        self.shared.finish(written);
        result
    }

    /// Wait until every snapshot and every change handed over so far has been written, for at most `within`, and
    /// say what was found. A quit, a restart, a relaunch and the Windows installer flush, so the
    /// last change reaches the disk before the process goes.
    ///
    /// A write that FAILS also ends the wait (it is done; its callers have been told), so the
    /// answer says which it was: [`Flushed::Saved`] when the newest change is on the disk,
    /// [`Flushed::Failed`] when the last write before the flush failed and the file keeps the
    /// snapshot before it, [`Flushed::OutOfTime`] when `within` ran out first.
    ///
    /// ⚠️ **Never holding the Engine lock**: the radio loop would wait on the disk. The fence
    /// stops it in a debug build.
    pub fn flush(&self, within: Duration) -> Flushed {
        tempo_core::logbook::io_fence::off_engine_lock("a wait for the settings writer");
        let deadline = Instant::now() + within;
        let mut st = lock(&self.shared.state);
        let (upto, changes) = (st.queued, st.changes_made);
        while st.done < upto || st.changes_over < changes {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Flushed::OutOfTime;
            }
            st = self
                .shared
                .written
                .wait_timeout(st, left)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
        // Done includes a write that failed (its callers told), so ask whether it landed.
        let error = if st.saved < upto {
            st.error.as_ref().map(|(_, _, message)| message)
        } else if st.changes_saved < changes {
            st.change_error.as_ref()
        } else {
            return Flushed::Saved;
        };
        Flushed::Failed(match error {
            Some(message) => message.clone(),
            None => "the settings were not saved".to_string(),
        })
    }
}

impl Drop for SettingsWriter {
    /// Write what is waiting, then end the thread. The process's writers live as long as it does;
    /// the tests' are dropped.
    fn drop(&mut self) {
        lock(&self.shared.state).closing = true;
        self.shared.work.notify_all();
        if let Some(Some(thread)) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// One queued snapshot, for a caller that answers with the save's result.
pub struct Ticket {
    seq: u64,
    shared: Arc<Shared>,
}

impl Ticket {
    /// Wait for the write that carried this snapshot's change (this snapshot's own, or a newer one
    /// that superseded it) and answer with its result.
    ///
    /// ⚠️ **Never holding the Engine lock**: release it first. The fence stops it in a debug build.
    pub fn wait(self) -> io::Result<()> {
        tempo_core::logbook::io_fence::off_engine_lock("a wait for a settings write");
        let mut st = lock(&self.shared.state);
        while st.done < self.seq {
            st = self
                .shared
                .written
                .wait(st)
                .unwrap_or_else(PoisonError::into_inner);
        }
        if st.saved >= self.seq {
            return Ok(());
        }
        Err(match &st.error {
            Some((_, kind, message)) => io::Error::new(*kind, message.clone()),
            None => io::Error::other("the settings were not saved"),
        })
    }
}

/// Write `text` to `path`, for the operator's account alone, as [`Settings::save`] writes.
fn write_private(path: &Path, text: &[u8]) -> io::Result<()> {
    let mut open = OpenOptions::new();
    open.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut open, 0o600);
    io::Write::write_all(&mut open.open(path)?, text)
}

/// How long a rewrite waits for another process's rewrite of the same file. A rewrite holds the
/// lock for one read and one write of a small file, milliseconds; this is for a holder that has
/// stalled, so a caller is never held for long behind it.
const CROSS_PROCESS_PATIENCE: Duration = Duration::from_secs(2);

/// How long changes are tried again after the last one was handed over. Nobody waits for them but a
/// quit, and one window's write was seen stuck for 23 s on a busy disk.
const CHANGE_PATIENCE: Duration = Duration::from_secs(30);

/// The pause before the next try when another window holds the file, and when the write failed.
const BUSY_PAUSE: Duration = Duration::from_millis(20);
const REFUSED_PAUSE: Duration = Duration::from_secs(1);

/// How far the clock and the time a change waited may drift apart before the clock was set.
const CLOCK_STEP: Duration = Duration::from_millis(50);

/// The file beside `path` whose name is `path`'s with `suffix` after it.
fn beside(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(suffix);
    path.with_file_name(name)
}

/// Take the exclusive lock every process's rewrite of `path` holds, `<file name>.lock` beside it,
/// waiting at most `patience` for another process to let go. `Ok(None)` when this filesystem
/// cannot lock (fail-open, as the radio claims are); `TimedOut` when another process still holds
/// it. Let go when the returned handle is dropped, or by the OS when the process ends.
fn hold_across_processes(path: &Path, patience: Duration) -> io::Result<Option<File>> {
    let at = beside(path, ".lock");
    if let Some(dir) = at.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let Ok(f) = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(&at)
    else {
        return Ok(None); // no lock file can be made here: fail open
    };
    let deadline = Instant::now() + patience;
    loop {
        match f.try_lock() {
            Ok(()) => return Ok(Some(f)),
            Err(TryLockError::WouldBlock) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(5));
            }
            Err(TryLockError::WouldBlock) => {
                return Err(io::Error::new(
                    io::ErrorKind::TimedOut,
                    "another Nexus window is still writing this settings file",
                ));
            }
            Err(TryLockError::Error(_)) => return Ok(None), // cannot lock here: fail open
        }
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests;
