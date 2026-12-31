//! Contacts on their way to a `log.adi` that cannot be written, kept on this computer meanwhile.
//!
//! A log on a network folder is kept in `log.adi` alone ([`super::logfile`]). While its share is
//! away, or refuses a write, a contact is in this process's memory and nowhere else: a kill or a
//! power cut would lose it. So the ones the file does not hold are kept in a file beside the
//! settings, never in the log's own folder, and the file is gone once the log, read back, has them.
//! One left by a Nexus that is gone is read by the next start with a log open ([`left`]). It says
//! which log its contacts are for ([`Whose`]), and they go into no other.
//!
//! Each change of what is kept is a new file, on the disk before the one before it goes. A cut
//! between the two leaves both, and the ids make them one. A file has its name only once it is whole:
//! one cut off while it was made goes, for its contacts were never said to be kept.

use super::{adif_header, adif_record_own_log, sync_parent_dir, QsoRecord, RecordId};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// The log that kept contacts are for: a `log.adi` has no name of its own, so it is told by its
/// folder and by some of the contacts in it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Whose {
    pub folder: String,
    /// The ids of some of its contacts; none for a log that had no contact yet.
    pub ids: Vec<String>,
}

/// How many of a log's contacts [`Whose`] names.
const NAMED: usize = 16;
/// What a file's name ends in while it is made.
const MAKING: &str = "new";
/// What the first line of the file, before the ADIF, begins with.
const FOR: &str = "Nexus keeps these contacts for this log: ";

/// A file of kept contacts, held open and locked: how one in use is told from one left.
#[derive(Debug)]
pub struct Kept {
    file: File,
    path: PathBuf,
}

impl Kept {
    /// A new file in `dir`, with no name another has, and none that is read until it is whole.
    fn new(dir: &Path) -> std::io::Result<Kept> {
        std::fs::create_dir_all(dir)?;
        let pid = std::process::id();
        for n in 0..1_000 {
            let path = dir.join(format!("{pid}-{n}.{MAKING}"));
            if path.with_extension("adi").exists() {
                continue;
            }
            let file = match File::options().write(true).create_new(true).open(&path) {
                Ok(file) => file,
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e),
            };
            // Another Nexus may have taken it for one left before it was locked.
            if file.try_lock().is_err() || !path.exists() {
                continue;
            }
            return Ok(Kept { file, path });
        }
        Err(std::io::Error::other("no free name for it"))
    }

    /// Its rows are on the disk: it is to be read, by its name, from here on.
    fn is_whole(&mut self) -> std::io::Result<()> {
        self.file.sync_all()?;
        let to = self.path.with_extension("adi");
        std::fs::rename(&self.path, &to)?;
        self.path = to;
        sync_parent_dir(&self.path);
        Ok(())
    }

    /// The log its contacts are for, or none where it does not say; and what it holds, as ADIF.
    pub fn read(&mut self) -> std::io::Result<(Option<Whose>, String)> {
        let mut bytes = Vec::new();
        self.file.read_to_end(&mut bytes)?;
        let text = String::from_utf8_lossy(&bytes).into_owned();
        let whose = text
            .lines()
            .next()
            .and_then(|line| serde_json::from_str(line.strip_prefix(FOR)?).ok());
        Ok((whose, text))
    }

    /// Where it is.
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// The log has every contact in it, some under another id: the file stays, and is not read again.
    /// Where it is now.
    pub fn set_aside(self) -> std::io::Result<PathBuf> {
        let to = (0..1_000)
            .map(|n| self.path.with_extension(format!("{n}.in-the-log")))
            .find(|p| !p.exists())
            .ok_or_else(|| std::io::Error::other("no free name for it"))?;
        std::fs::rename(&self.path, &to)?;
        Ok(to)
    }

    /// The log has every contact in it.
    pub fn clear(self) {
        if let Err(e) = std::fs::remove_file(&self.path) {
            crate::applog::warn(
                "logbook",
                &format!("{} could not be removed: {e}", self.path.display()),
            );
        }
        // A power cut would bring it back, and with it a contact deleted since.
        sync_parent_dir(&self.path);
    }
}

/// Let go by name, not only by closing the file: a program being started at that moment holds a copy
/// of it, and with it the lock.
impl Drop for Kept {
    fn drop(&mut self) {
        let _ = self.file.unlock();
    }
}

/// This Nexus' contacts on their way.
#[derive(Debug)]
pub struct Waiting {
    dir: PathBuf,
    /// The log's folder.
    folder: String,
    kept: Option<(Kept, String)>,
}

impl Waiting {
    /// None yet, to be kept in `dir` for the log in `folder`.
    pub fn new(dir: PathBuf, folder: &Path) -> Waiting {
        Waiting {
            dir,
            folder: folder.to_string_lossy().into_owned(),
            kept: None,
        }
    }

    /// `rows`, and no others, are on their way to the log that holds the contacts `log`: on the disk
    /// when this returns.
    pub fn set(&mut self, rows: &[QsoRecord], log: &HashSet<RecordId>) -> std::io::Result<()> {
        let text: String = rows.iter().map(adif_record_own_log).collect();
        if self.kept.as_ref().map_or("", |(_, t)| t) == text {
            return Ok(());
        }
        let next = if rows.is_empty() {
            None
        } else {
            #[cfg(test)]
            {
                use super::logfile::tests::{before, BEFORE_KEEP};
                before(&BEFORE_KEEP, &self.dir);
            }
            let mut kept = Kept::new(&self.dir)?;
            let whose = Whose {
                folder: self.folder.clone(),
                ids: log.iter().take(NAMED).map(RecordId::to_string).collect(),
            };
            // No tag of ADIF may come before its header's.
            let whose = serde_json::to_string(&whose)?.replace('<', "\\u003c");
            let written = write!(kept.file, "{FOR}{whose}\n{}{text}", adif_header());
            if let Err(e) = written.and_then(|()| kept.is_whole()) {
                kept.clear();
                return Err(e);
            }
            Some((kept, text))
        };
        if let Some((before, _)) = std::mem::replace(&mut self.kept, next) {
            before.clear();
        }
        Ok(())
    }
}

/// The files in `dir` of each Nexus that is gone. One it was still making is taken away.
pub fn left(dir: &Path) -> Vec<Kept> {
    let Ok(all) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let gone = |path: PathBuf| {
        let file = File::options().read(true).write(true).open(&path).ok()?;
        file.try_lock().ok()?;
        Some(Kept { file, path })
    };
    let (making, rest): (Vec<_>, Vec<_>) = all
        .flatten()
        .map(|f| f.path())
        .partition(|p| p.extension().is_some_and(|e| e == MAKING));
    making
        .into_iter()
        .filter_map(gone)
        .for_each(|cut_off| cut_off.clear());
    rest.into_iter()
        .filter(|p| p.extension().is_some_and(|e| e == "adi"))
        .filter_map(gone)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(call: &str) -> QsoRecord {
        let text = format!(
            "<CALL:{}>{call}<QSO_DATE:8>20260101<BAND:3>20m<EOR>",
            call.len()
        );
        super::super::parse_adif(&text).remove(0)
    }

    /// What is kept is what was last said, one file at a time, and none once nothing waits. One in
    /// use is not taken for one left; after its Nexus is gone it is there until cleared.
    #[test]
    fn what_waits_is_on_the_disk_until_the_log_has_it() {
        let dir = std::env::temp_dir().join(format!("nexus-waiting-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let id: RecordId = "~0123456789abcdef".parse().unwrap();
        let log = HashSet::from([id]);
        let files = || std::fs::read_dir(&dir).map_or(0, |d| d.count());
        let mut w = Waiting::new(dir.clone(), Path::new("/a <EOH> b"));
        w.set(&[], &log).unwrap();
        assert_eq!(files(), 0, "nothing waits");
        w.set(&[row("K1ONE")], &log).unwrap();
        w.set(&[row("K1ONE"), row("K2TWO")], &log).unwrap();
        assert_eq!(files(), 1);
        assert!(left(&dir).is_empty(), "in use");
        w.set(&[], &log).unwrap();
        assert_eq!(files(), 0, "the log has them");

        w.set(&[row("K3TRE")], &log).unwrap();
        // A program being started holds a copy of every open file for a moment.
        let _starting = w.kept.as_ref().unwrap().0.file.try_clone().unwrap();
        drop(w);
        let mut next = Waiting::new(dir.clone(), Path::new("/a <EOH> b"));
        next.set(&[row("K4FOR")], &log).unwrap();
        let mut gone = left(&dir);
        assert_eq!(gone.len(), 1, "and not the running one's");
        let (whose, text) = gone[0].read().unwrap();
        let whose = whose.expect("it says whose they are");
        assert_eq!(whose.folder, "/a <EOH> b");
        assert_eq!(whose.ids, [id.to_string()]);
        assert_eq!(super::super::parse_adif(&text).len(), 1);
        assert!(text.contains("K3TRE") && !text.contains("K4FOR"), "{text}");
        gone.remove(0).clear();
        assert!(left(&dir).is_empty());
        assert_eq!(files(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// ⛔ Cut off while a file is being made: nothing of it is left, for its contacts were never said
    /// to be kept.
    #[test]
    fn a_file_cut_off_at_its_making_is_not_left_for_ever() {
        let dir = std::env::temp_dir().join(format!("nexus-waiting-cut-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        drop(Kept::new(&dir).unwrap());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "premise");
        assert!(left(&dir).is_empty(), "it holds no contact");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
