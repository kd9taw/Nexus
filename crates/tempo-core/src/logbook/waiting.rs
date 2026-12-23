//! Contacts on their way to a `log.adi` that cannot be written, kept on this computer meanwhile.
//!
//! A log on a network folder is kept in `log.adi` alone ([`super::logfile`]). While its share is
//! away, or refuses a write, a contact is in this process's memory and nowhere else: a kill or a
//! power cut would lose it. So the ones the file does not hold are kept in a file beside the
//! settings, never in the log's own folder, and the file is gone once the log has them. One left by
//! a Nexus that is gone is read by the next start with a log open ([`left`]), which brings its
//! contacts in by their ids: one the log holds already is not added again.
//!
//! Each change of what is kept is a new file, on the disk before the one before it goes. A cut
//! between the two leaves both, and the ids make them one.

use super::{adif_header, adif_record_own_log, sync_parent_dir, QsoRecord};
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// A file of kept contacts, held open and locked: how one in use is told from one left.
#[derive(Debug)]
pub struct Kept {
    file: File,
    path: PathBuf,
}

impl Kept {
    /// A new file in `dir`, with no name another has.
    fn new(dir: &Path) -> std::io::Result<Kept> {
        std::fs::create_dir_all(dir)?;
        let pid = std::process::id();
        for n in 0..1_000 {
            let path = dir.join(format!("{pid}-{n}.adi"));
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

    /// What it holds, as ADIF.
    pub fn text(&mut self) -> std::io::Result<String> {
        let mut bytes = Vec::new();
        self.file.read_to_end(&mut bytes)?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }

    /// The log has every contact in it.
    pub fn clear(self) {
        if let Err(e) = std::fs::remove_file(&self.path) {
            crate::applog::warn(
                "logbook",
                &format!("{} could not be removed: {e}", self.path.display()),
            );
        }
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
    kept: Option<(Kept, String)>,
}

impl Waiting {
    /// None yet, to be kept in `dir`.
    pub fn new(dir: PathBuf) -> Waiting {
        Waiting { dir, kept: None }
    }

    /// `rows`, and no others, are on their way: on the disk when this returns.
    pub fn set(&mut self, rows: &[QsoRecord]) -> std::io::Result<()> {
        let text: String = rows.iter().map(adif_record_own_log).collect();
        if self.kept.as_ref().map_or("", |(_, t)| t) == text {
            return Ok(());
        }
        let next = if rows.is_empty() {
            None
        } else {
            let mut kept = Kept::new(&self.dir)?;
            let written = write!(kept.file, "{}{text}", adif_header());
            if let Err(e) = written.and_then(|()| kept.file.sync_all()) {
                kept.clear();
                return Err(e);
            }
            sync_parent_dir(&kept.path);
            Some((kept, text))
        };
        if let Some((before, _)) = std::mem::replace(&mut self.kept, next) {
            before.clear();
        }
        Ok(())
    }
}

/// The files in `dir` of each Nexus that is gone.
pub fn left(dir: &Path) -> Vec<Kept> {
    let Ok(all) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    all.flatten()
        .map(|f| f.path())
        .filter(|p| p.extension().is_some_and(|e| e == "adi"))
        .filter_map(|path| {
            let file = File::options().read(true).write(true).open(&path).ok()?;
            file.try_lock().ok()?;
            Some(Kept { file, path })
        })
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
        let files = || std::fs::read_dir(&dir).map_or(0, |d| d.count());
        let mut w = Waiting::new(dir.clone());
        w.set(&[]).unwrap();
        assert_eq!(files(), 0, "nothing waits");
        w.set(&[row("K1ONE")]).unwrap();
        w.set(&[row("K1ONE"), row("K2TWO")]).unwrap();
        assert_eq!(files(), 1);
        assert!(left(&dir).is_empty(), "in use");
        w.set(&[]).unwrap();
        assert_eq!(files(), 0, "the log has them");

        w.set(&[row("K3TRE")]).unwrap();
        // A program being started holds a copy of every open file for a moment.
        let _starting = w.kept.as_ref().unwrap().0.file.try_clone().unwrap();
        drop(w);
        let mut next = Waiting::new(dir.clone());
        next.set(&[row("K4FOR")]).unwrap();
        let mut gone = left(&dir);
        assert_eq!(gone.len(), 1, "and not the running one's");
        let text = gone[0].text().unwrap();
        assert!(text.contains("K3TRE") && !text.contains("K4FOR"), "{text}");
        gone.remove(0).clear();
        assert!(left(&dir).is_empty());
        assert_eq!(files(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
