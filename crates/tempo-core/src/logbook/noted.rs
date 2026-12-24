//! Whether what is remembered of a log, somewhere else than beside it, is as new as the log.
//!
//! The launch goes by a note of the log it last had open to tell whether the log it finds is all
//! of it, or an older copy or a part (`log_folder` in the app). A note written now and then cannot
//! say that by itself: a kill or a power cut after the last contact leaves a note that looks as
//! good as any and does not know the contact. So each Nexus with a log open holds a small file,
//! its [`Noted`], that says which it is:
//!
//! - **behind** (an empty file): the log may hold a change the note does not. It is so from
//!   before the log is opened, and again from before the first write of any change after a note.
//! - **noted** (one byte): the last change in the log is in the note.
//!
//! The log's own threads say when they write ([`Noted::changing`]): the database's writer
//! ([`super::writer`]) and, where the log is kept in `log.adi` alone, that file's lane
//! ([`super::logfile`]). Every change goes through one of the two, whoever made it. The file is
//! synced before the write begins, and nothing of it is touched again until the next note, so a
//! run of contacts costs one small sync. It is emptied rather than written, which a full disk
//! allows too.
//!
//! The note is made on another thread, whenever it suits ([`Noted::settle`]), and counts only if
//! no write was under way from before the log was read until after. A file left by a Nexus that is
//! gone stays as that one left it, until another has opened the log and noted it
//! ([`Noted::left`]).

use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

/// One Nexus' own file, and what it says (see the module header).
#[derive(Debug)]
pub struct Noted {
    /// Held open and locked for as long as this Nexus runs: how another tells it from one left.
    file: File,
    path: PathBuf,
    now: Mutex<Now>,
    moved: Condvar,
}

#[derive(Debug)]
struct Now {
    behind: bool,
    /// Writes begun.
    begun: u64,
    /// Writes under way.
    under_way: u32,
}

/// A write to the log under way ([`Noted::changing`]).
#[derive(Debug)]
pub struct Changing<'a>(&'a Noted);

impl Drop for Changing<'_> {
    fn drop(&mut self) {
        self.0.now().under_way -= 1;
        self.0.moved.notify_all();
    }
}

/// How long a note waits for a write under way to end.
const WRITE_WAIT: Duration = Duration::from_secs(5);

impl Noted {
    /// This Nexus' file in `dir`, behind. Before the log is opened.
    pub fn start(dir: &Path) -> std::io::Result<Noted> {
        std::fs::create_dir_all(dir)?;
        let pid = std::process::id();
        for n in 0..1_000 {
            let path = dir.join(format!("{pid}-{n}"));
            // Never one that is there: a Nexus of the same number, before a restart of the computer
            // perhaps, may have left it, and what it says is still to be heard.
            let file = match File::options().write(true).create_new(true).open(&path) {
                Ok(file) => file,
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e),
            };
            // Another Nexus may have taken it for one left, and cleared it, before it was locked.
            if file.try_lock().is_err() || !path.exists() {
                continue;
            }
            file.sync_all()?;
            super::sync_parent_dir(&path);
            return Ok(Noted {
                file,
                path,
                now: Mutex::new(Now {
                    behind: true,
                    begun: 0,
                    under_way: 0,
                }),
                moved: Condvar::new(),
            });
        }
        Err(std::io::Error::other("no free name for it"))
    }

    fn now(&self) -> MutexGuard<'_, Now> {
        self.now.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A write to the log begins, and lasts until this is dropped. On the log's own thread, never
    /// under the Engine lock: the first one after a note syncs the file.
    pub fn changing(&self) -> Changing<'_> {
        let mut now = self.now();
        now.begun += 1;
        now.under_way += 1;
        if !now.behind {
            now.behind = true;
            if let Err(e) = self.file.set_len(0).and_then(|()| self.file.sync_all()) {
                crate::applog::warn(
                    "logbook",
                    &format!("could not say that the note of the log is behind: {e}"),
                );
            }
        }
        drop(now);
        self.moved.notify_all();
        Changing(self)
    }

    /// Note the log with `note`, which answers whether it did and the note is on the disk. Whether
    /// the note holds the last change: not when a write began meanwhile, which is for the next.
    pub fn settle(&self, note: impl FnOnce() -> bool) -> bool {
        let begun = {
            let (now, _) = self
                .moved
                .wait_timeout_while(self.now(), WRITE_WAIT, |now| now.under_way > 0)
                .unwrap_or_else(PoisonError::into_inner);
            if !now.behind {
                return true;
            }
            if now.under_way > 0 {
                return false;
            }
            now.begun
        };
        if !note() {
            return false;
        }
        let mut now = self.now();
        if now.begun != begun {
            return false;
        }
        match self.file.set_len(1).and_then(|()| self.file.sync_all()) {
            Ok(()) => now.behind = false,
            Err(e) => crate::applog::warn(
                "logbook",
                &format!("could not say that the log is noted: {e}"),
            ),
        }
        !now.behind
    }

    /// Wait until the note is behind.
    pub fn wait_behind(&self) {
        drop(
            self.moved
                .wait_while(self.now(), |now| !now.behind)
                .unwrap_or_else(PoisonError::into_inner),
        );
    }

    /// Whether any Nexus' file in `dir` says that a note is behind, that of one running or of one
    /// gone. One that cannot be looked at counts as behind.
    pub fn any_behind(dir: &Path) -> bool {
        match std::fs::read_dir(dir) {
            Ok(all) => all
                .into_iter()
                .any(|f| f.and_then(|f| f.metadata()).map_or(true, |m| m.len() == 0)),
            Err(e) => e.kind() != std::io::ErrorKind::NotFound,
        }
    }

    /// The files beside this one of each Nexus that is gone.
    pub fn left(&self) -> Vec<Left> {
        let Some(all) = self.path.parent().and_then(|d| std::fs::read_dir(d).ok()) else {
            return Vec::new();
        };
        all.flatten()
            .map(|f| f.path())
            .filter(|p| *p != self.path)
            .filter_map(|path| {
                let file = File::options().write(true).open(&path).ok()?;
                file.try_lock().ok()?;
                let behind = file.metadata().map_or(true, |m| m.len() == 0);
                Some(Left { file, path, behind })
            })
            .collect()
    }
}

/// Let go by name, not only by closing the file: a program being started at that moment holds a copy
/// of it, and with it the lock.
impl Drop for Noted {
    fn drop(&mut self) {
        let _ = self.file.unlock();
    }
}

/// The file of a Nexus that is gone ([`Noted::left`]).
#[derive(Debug)]
pub struct Left {
    /// Locked until it is cleared, so that no Nexus starting now takes it for its own.
    file: File,
    path: PathBuf,
    pub behind: bool,
}

/// As [`Noted`]'s: the next look must not take it for one in use.
impl Drop for Left {
    fn drop(&mut self) {
        let _ = self.file.unlock();
    }
}

impl Left {
    /// The log was opened and noted since: the file has said what it had to.
    pub fn clear(self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Write `bytes` at `path` whole or not at all, on the disk when it returns.
pub fn write_synced(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut part = path.as_os_str().to_owned();
    part.push(format!(".{}.tmp", std::process::id()));
    let part = PathBuf::from(part);
    super::write_sync(&part, bytes)?;
    std::fs::rename(&part, path)?;
    super::sync_parent_dir(path);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Dir(PathBuf);

    impl Dir {
        fn new(name: &str) -> Dir {
            let dir =
                std::env::temp_dir().join(format!("nexus-noted-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            Dir(dir)
        }
    }

    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// ⛔ Behind from the start, noted after a note, and behind on the disk again before a write
    /// goes on: a Nexus cut off at any of these leaves what is true.
    #[test]
    fn the_file_says_behind_before_a_write_goes_on() {
        let dir = Dir::new("order");
        assert!(!Noted::any_behind(&dir.0), "none has run");
        let noted = Noted::start(&dir.0).unwrap();
        assert!(Noted::any_behind(&dir.0), "from the start");
        assert!(noted.settle(|| true));
        assert!(!Noted::any_behind(&dir.0), "noted");
        let write = noted.changing();
        assert!(Noted::any_behind(&dir.0), "before the write");
        drop(write);
        assert!(Noted::any_behind(&dir.0), "and after it, until noted");
        assert!(!noted.settle(|| false), "a note that could not be made");
        assert!(Noted::any_behind(&dir.0));
        assert!(noted.settle(|| true));
        assert!(!Noted::any_behind(&dir.0));
    }

    /// ⛔ A note made while a write began, or that began during one, does not count.
    #[test]
    fn a_note_beside_a_write_does_not_count() {
        let dir = Dir::new("beside");
        let noted = Noted::start(&dir.0).unwrap();
        assert!(!noted.settle(|| {
            drop(noted.changing());
            true
        }));
        assert!(Noted::any_behind(&dir.0));
        // Begun before the note, and ended while it waited: the note is made after it.
        let write = noted.changing();
        std::thread::scope(|s| {
            let (told, hears) = std::sync::mpsc::channel();
            let settled = s.spawn(|| {
                noted.settle(move || {
                    told.send(()).unwrap();
                    true
                })
            });
            let early = hears.recv_timeout(Duration::from_millis(200));
            assert!(early.is_err(), "the log is not read under a write");
            drop(write);
            assert!(settled.join().unwrap());
        });
        assert!(!Noted::any_behind(&dir.0));
    }

    /// The file of a Nexus that is gone is told from that of one running, says what it said, and
    /// is there until cleared.
    #[test]
    fn a_file_left_is_told_from_one_in_use() {
        let dir = Dir::new("left");
        let (gone, running) = (Noted::start(&dir.0).unwrap(), Noted::start(&dir.0).unwrap());
        let mine = Noted::start(&dir.0).unwrap();
        assert!(mine.settle(|| true) && running.settle(|| true));
        assert!(mine.left().is_empty(), "both run");
        // A program being started holds a copy of every open file for a moment, and with it the lock.
        let _starting = gone.file.try_clone().unwrap();
        drop(gone);
        let next = Noted::start(&dir.0).unwrap();
        assert!(next.settle(|| true));
        let left = mine.left();
        assert_eq!(left.len(), 1, "not taken by a Nexus of the same number");
        assert!(left[0].behind && Noted::any_behind(&dir.0));
        left.into_iter().for_each(Left::clear);
        assert!(!Noted::any_behind(&dir.0));
        assert!(mine.left().is_empty());
    }
}
