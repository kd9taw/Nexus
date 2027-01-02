//! The question at the start: the folder the log is kept in is gone, or the log in it.
//!
//! Nexus used to make the folder again and open an empty log there, and said so only in the
//! diagnostic log. Now a start that would open a NEW log where the station has one already opens
//! nothing and asks ([`ask`]): try again, choose another folder, or start a new log on purpose.
//!
//! ## When it asks
//!
//! [`judge`] looks at the folder and changes nothing. A log that is there is opened, unless it is
//! another one or falls short of what is known of it (below). One that is not is asked about, unless this start is one that makes a log: a first install, or a
//! folder the operator chose knowing it has none ([`Memory::fresh`]). A first install is never
//! asked. What it goes by is [`Memory`]: the folders a log was opened in here, kept beside the
//! default profile's settings, never in the folder that may be missing.
//!
//! ## Whose log it is
//!
//! A log is told by its contacts: the memory keeps how many there were and the ids of a few, spread
//! over the log ([`OpenedIn`]). A log that knows none of them, held now or named by its history, is
//! another one in the same place, and is asked about like a missing one. One that knows any is the
//! station's, also when every contact was deleted since.
//!
//! ## Whether it is all of it
//!
//! The memory also keeps where the log stood ([`Last`]): the last change in its history, or, for
//! `log.adi` alone, its bytes. A log without that change, or that does not begin with those bytes,
//! is an older copy or a part. The log is noted again a moment after it changes, on a thread of its
//! own ([`log_open`]), and [`Noted`] says at every moment whether the note holds the last change:
//! a Nexus that is killed, or loses its power, before it does leaves a note that is not gone by.
//!
//! A start asks about a log that lacks what a note that holds the last change knows of it
//! ([`falls_short`]): an older copy put back by hand, or a folder half synced. Once: "Open this log"
//! makes it the station's as it is ([`take_the_one_there`]). A log shortened, emptied or restored
//! inside Nexus is noted after that, or the note is known to be behind, and is never asked about.
//! "Try again" opens nothing but the whole log ([`look_again`]).
//!
//! A log kept in `log.adi` alone can lose its folder while Nexus runs: a share is unmounted, or an
//! older file is put in the log's place. The note is then left as it is
//! ([`LogFileWriter::whole`]), and what is logged meanwhile waits for the log on this computer
//! ([`tempo_core::logbook::waiting`]). The next start on
//! that same log brings it in, and no other gets it ([`bring_in_waiting`]).
//!
//! ## Nobody there
//!
//! While the question is open, [`Watch`] looks at that one folder every few seconds, and starts
//! Nexus when the station's own log is back in it WHOLE: every remembered contact, no fewer than
//! there were, the last change noted, every page of the database, and files that have stopped
//! changing. Nothing else starts it: never another folder, another log or a new one. Where the
//! last change may not have been noted, nothing does: the question says the log is back, and the
//! operator answers it. It is the same start as an answer's, so transmit is off after it as after
//! any start.
//!
//! ## Nothing runs behind it
//!
//! The question is an app of its own ([`run`]), as client mode is: `run` in `lib.rs` branches here
//! before the settings are opened for writing and before any log, Engine, radio or feed exists.
//! So nothing can transmit while it is open, and there is no transmission for a Stop to stop. The
//! answer starts Nexus again, which looks again. The one thing it opens beside its window is the
//! contact port, to KEEP what other programs log meanwhile ([`tempo_app::held_contacts`]).
//! Before it is shown, a rigctld an earlier Nexus left running is stopped, as every start does.
//!
//! ## Contacts logged after a copy
//!
//! "Copy my log and data there" takes effect at the next start, and until then this window, and
//! any radio window left open longer, goes on logging in the old folder. [`carry_over`] brings
//! those contacts into the log in use, each once, by the id it has in both.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};

use serde::{Deserialize, Serialize};
use tauri::Manager;
use tempo_app::logwrite::BroughtIn;
use tempo_core::keep_aside::keep_aside;
use tempo_core::logbook::history::LastChange;
use tempo_core::logbook::logfile::LogFileWriter;
use tempo_core::logbook::noted::{Left, Noted};
use tempo_core::logbook::sqlite::LogDb;
use tempo_core::logbook::RecordId;

use crate::{
    config_base, config_dir_for, data_folder_location, now_unix, shared_data_dir,
    station_folder_locked, Pointer, SharedEngine, LOG_FILE_NAME,
};

#[cfg(test)]
mod tests;

// --- What this computer remembers ---------------------------------------------------------------

/// [`Memory`]'s file, beside the default profile's settings.
const MEMORY_FILE: &str = "log-folders.json";
/// Where each Nexus with a log open says whether the memory holds its last change ([`Noted`]).
const NOTED_DIR: &str = "log-noted";
/// Where the contacts wait that a `log.adi` could not take ([`tempo_core::logbook::waiting`]).
const WAITING_DIR: &str = "log-waiting";
/// How long after the last contact it brought a copy's old folder is still looked at.
const CARRY_DAYS: i64 = 30;

/// What this computer remembers of the folders its log was in.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct Memory {
    /// The folders a log was opened in.
    opened: Vec<OpenedIn>,
    /// The folders a log is to be started in: chosen on purpose, or a first install's.
    fresh: Vec<PathBuf>,
    /// The copies "Copy my log and data there" made, whose old folders are still looked at.
    carries: Vec<Carry>,
    /// A file from before this one could not be read: a folder with no log that nothing here speaks
    /// of may have had one.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    lost: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenedIn {
    folder: PathBuf,
    /// How many contacts the log held.
    contacts: u64,
    /// The ids of a few of them, spread over the log.
    ids: Vec<String>,
    /// Where the log stood.
    #[serde(default)]
    last: Last,
    /// False once a Nexus that may have had this log open is gone without a note of its last change:
    /// the log is still known by its contacts, and no longer known to be all there.
    #[serde(default)]
    sure: bool,
}

/// Where a log stood: what an older copy of it, or a part, does not have.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Last {
    /// The last change in the database's history.
    change: Option<LastChange>,
    /// How many changes were made to it, those its history does not name included.
    changes: u64,
    /// Its upload stamps ([`LogDb::upload_stamps`]).
    stamps: (u64, i64),
    /// `log.adi`'s length and the SHA-256 of its bytes, for a log kept in it alone.
    file: Option<(usize, String)>,
}

/// How many contacts' ids are remembered of a log.
const IDS: i64 = 16;

/// A copy of the log from one folder to another, made while the first was in use.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Carry {
    from: PathBuf,
    to: PathBuf,
    /// The last change the copy holds, in the order of the log's history. None when the old folder
    /// keeps its log in `log.adi` alone.
    after: Option<i64>,
    /// How much of such a `log.adi` was looked at, and its hash: its later contacts come after that.
    #[serde(default)]
    file: Option<(usize, String)>,
    /// When it was copied, or last brought a contact (Unix seconds).
    since: i64,
}

impl Memory {
    /// What is remembered. A file that is there and cannot be read is not one that is not there: what
    /// was in it is lost ([`Memory::lost`]).
    fn read(base: &Path) -> Memory {
        Memory::load(base).unwrap_or(Memory {
            lost: true,
            ..Memory::default()
        })
    }

    /// The file, or why it cannot be read: [`std::io::ErrorKind::InvalidData`] when it is damaged.
    fn load(base: &Path) -> std::io::Result<Memory> {
        use std::io::ErrorKind::{InvalidData, NotFound};
        match std::fs::read_to_string(base.join(MEMORY_FILE)) {
            Ok(text) => {
                serde_json::from_str(&text).map_err(|e| std::io::Error::new(InvalidData, e))
            }
            Err(e) if e.kind() == NotFound => Ok(Memory::default()),
            Err(e) => Err(e),
        }
    }

    /// Read it, change it and keep it, one window at a time. Written only when it changed. A damaged
    /// file is set aside first; one that does not open now is left as it is. Whether it is on the disk.
    fn change(base: &Path, f: impl FnOnce(&mut Memory)) -> bool {
        let _ = std::fs::create_dir_all(base);
        let lock = std::fs::File::create(base.join("log-folders.lock")).ok();
        if let Some(lock) = &lock {
            let _ = lock.lock();
        }
        let file = base.join(MEMORY_FILE);
        let read = Memory::load(base);
        if let Err(e) = &read {
            let damaged = e.kind() == std::io::ErrorKind::InvalidData;
            if !damaged || keep_aside("logFolders", &file, now_unix(), &e.to_string()).kept_in_place
            {
                tempo_core::applog::warn("logbook", &format!("could not note the log: {e}"));
                return false;
            }
        }
        let before = Memory::read(base);
        let mut now = before.clone();
        now.lost |= read.is_err();
        f(&mut now);
        if now == before {
            return true;
        }
        let kept = serde_json::to_string_pretty(&now)
            .map_err(std::io::Error::from)
            .and_then(|text| tempo_core::logbook::noted::write_synced(&file, text.as_bytes()));
        if let Err(e) = &kept {
            tempo_core::applog::warn("logbook", &format!("could not note the log: {e}"));
        }
        kept.is_ok()
    }

    fn opened_in(&self, folder: &Path) -> Option<&OpenedIn> {
        self.opened.iter().find(|o| o.folder == folder)
    }

    /// A log is kept in `folder`, in `log.adi` alone when `in_file`: what it holds now is what the
    /// station's log there is told by. One that cannot be read leaves what is remembered of it.
    /// Whether it was read.
    fn note(&mut self, folder: &Path, in_file: bool) -> bool {
        self.fresh.retain(|f| f != folder);
        let Ok(log) = Log::read(folder, in_file) else {
            return false;
        };
        let now = OpenedIn {
            folder: folder.to_path_buf(),
            contacts: log.contacts,
            ids: log.some_ids.iter().map(RecordId::to_string).collect(),
            last: log.last(),
            sure: true,
        };
        self.opened.retain(|o| o.folder != folder);
        self.opened.push(now);
        true
    }

    /// `folder` is to start a new log: chosen on purpose, or a first install's.
    fn start_in(&mut self, folder: &Path) {
        self.opened.retain(|o| o.folder != folder);
        if !self.fresh.iter().any(|f| f == folder) {
            self.fresh.push(folder.to_path_buf());
        }
    }
}

// --- What is in a folder ------------------------------------------------------------------------

/// What a look at a folder finds. A look makes nothing.
#[derive(Debug, Clone, PartialEq)]
enum Found {
    Log,
    /// The folder is there and has no log in it.
    NoLog,
    NoFolder,
    /// The folder or its log could not be looked at, in the system's words.
    Unreadable(String),
}

fn look(folder: &Path) -> Found {
    use std::io::ErrorKind::NotFound;
    match std::fs::metadata(folder) {
        Ok(m) if m.is_dir() => {}
        Ok(_) => return Found::Unreadable("it is a file, not a folder".into()),
        Err(e) if e.kind() == NotFound => return Found::NoFolder,
        Err(e) => return Found::Unreadable(e.to_string()),
    }
    let log = folder.join(LOG_FILE_NAME);
    for file in [
        tempo_core::logbook::migrate::database_path(&log),
        log.clone(),
    ] {
        match std::fs::metadata(&file) {
            Ok(m) if m.len() > 0 => return Found::Log,
            Ok(_) => {}
            Err(e) if e.kind() == NotFound => {}
            Err(e) => return Found::Unreadable(e.to_string()),
        }
    }
    Found::NoLog
}

/// What the log in a folder holds. Read, never changed.
struct Log {
    contacts: u64,
    some_ids: Vec<RecordId>,
    held: Held,
}

enum Held {
    Database {
        db: LogDb,
        last: Last,
    },
    /// `log.adi` alone, as a folder on a network drive keeps it.
    File {
        ids: std::collections::HashSet<RecordId>,
        bytes: Vec<u8>,
    },
}

/// Whether a session on `folder` keeps its log in `log.adi` alone, as the launch decides it.
fn kept_in_file(folder: &Path) -> bool {
    let mounts = data_folder_location::mount_table();
    data_folder_location::FolderLocation::of(folder, mounts.as_deref())
        .network
        .is_some()
}

fn sha256(bytes: &[u8]) -> String {
    tempo_app::fdevent::sha256_hex(&String::from_utf8_lossy(bytes))
}

impl Log {
    /// The log in `folder`, or why it cannot be read: never taken for an empty one. The database,
    /// or `log.adi` when there is none or the log is kept in the file alone (`in_file`): a database
    /// left beside that one is not the log.
    fn read(folder: &Path, in_file: bool) -> Result<Log, String> {
        let log = folder.join(LOG_FILE_NAME);
        let db = tempo_core::logbook::migrate::database_path(&log);
        if !in_file && std::fs::metadata(&db).is_ok_and(|m| m.len() > 0) {
            let said = |e: tempo_core::logbook::sqlite::Error| e.to_string();
            let db = LogDb::open_reader(&db).map_err(said)?;
            // One picture: another window may be logging.
            let (contacts, some_ids, last) = db
                .in_one_snapshot(|db| {
                    let last = Last {
                        change: db.last_change()?,
                        changes: db.index_seq()?,
                        stamps: db.upload_stamps()?,
                        file: None,
                    };
                    Ok((db.row_count()?, db.some_ids(IDS)?, last))
                })
                .map_err(said)?;
            return Ok(Log {
                contacts,
                some_ids,
                held: Held::Database { db, last },
            });
        }
        let bytes = adif_bytes(&log)?;
        let ids = adif_ids(&bytes)?;
        let step = (ids.len() / IDS as usize).max(1);
        Ok(Log {
            contacts: ids.len() as u64,
            some_ids: ids
                .iter()
                .step_by(step)
                .chain(ids.last())
                .copied()
                .collect(),
            held: Held::File {
                ids: ids.into_iter().collect(),
                bytes,
            },
        })
    }

    /// Where it stands now.
    fn last(&self) -> Last {
        match &self.held {
            Held::Database { last, .. } => last.clone(),
            Held::File { bytes, .. } => Last {
                file: Some((bytes.len(), sha256(bytes))),
                ..Last::default()
            },
        }
    }

    /// Whether the contact is, or was, in this log.
    fn knows(&self, id: &str) -> Result<bool, String> {
        let Ok(id) = id.parse() else {
            return Ok(false);
        };
        match &self.held {
            Held::Database { db, .. } => db.knows(id).map_err(|e| e.to_string()),
            Held::File { ids, .. } => Ok(ids.contains(&id)),
        }
    }

    /// Whether this lacks a contact or a change the log `was` tells of had: what an older copy or a
    /// part of it is told by at every start. It asks less than [`Log::is_all_of`]: nothing that reads
    /// the whole database, and of `log.adi` only its contacts, for another computer that shares the
    /// file may have changed one since.
    fn lacks_of(&self, was: &OpenedIn) -> Result<bool, String> {
        for id in &was.ids {
            if !self.knows(id)? {
                return Ok(true);
            }
        }
        Ok(match (&self.held, &was.last.change) {
            (Held::Database { db, last }, change) if was.last.file.is_none() => {
                let known = match change {
                    Some(change) => db.has_change(change).map_err(|e| e.to_string())?,
                    None => true,
                };
                // Contacts deleted since are in the history, so a later change accounts for fewer.
                !known
                    || last.changes < was.last.changes
                    || last.change == was.last.change && self.contacts < was.contacts
            }
            _ => self.contacts < was.contacts,
        })
    }

    /// Whether this is all of the log `was` tells of, as it stood then or later, and neither an
    /// older copy of it nor a part still being copied or synced.
    fn is_all_of(&self, was: &OpenedIn) -> Result<bool, String> {
        let reaches = match (&self.held, &was.last.file) {
            (Held::Database { db, last }, None) => {
                let said = |e: tempo_core::logbook::sqlite::Error| e.to_string();
                let noted = match &was.last.change {
                    Some(change) => db.has_change(change).map_err(said)?,
                    None => true,
                };
                // Contacts deleted since are in the history, so a later change accounts for fewer.
                let as_then = last.change == was.last.change;
                noted
                    && last.changes >= was.last.changes
                    && (!as_then
                        || self.contacts >= was.contacts
                            && last.stamps.0 >= was.last.stamps.0
                            && last.stamps.1 >= was.last.stamps.1)
                    && db.is_whole().map_err(said)?
            }
            // What another computer appended since comes after what was there.
            (Held::File { bytes, .. }, Some((len, hash))) => {
                let end = bytes.trim_ascii_end();
                bytes.get(..*len).is_some_and(|then| sha256(then) == *hash)
                    && end.len() >= 5
                    && end[end.len() - 5..].eq_ignore_ascii_case(b"<EOR>")
            }
            // The log was kept in the other of the two files.
            _ => false,
        };
        if !reaches || self.contacts == 0 {
            return Ok(false);
        }
        for id in &was.ids {
            if !self.knows(id)? {
                return Ok(false);
            }
        }
        Ok(true)
    }
}

/// What is in an ADIF log: nothing when there is none.
fn adif_bytes(log: &Path) -> Result<Vec<u8>, String> {
    match std::fs::read(log) {
        Ok(bytes) => Ok(bytes),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e.to_string()),
    }
}

/// The ids of the contacts in an ADIF log, in its order. An error for a file with something in it
/// and no contact Nexus can read.
fn adif_ids(bytes: &[u8]) -> Result<Vec<RecordId>, String> {
    let text = String::from_utf8_lossy(bytes);
    let ids = tempo_core::logbook::file_calls_and_ids(&text).1;
    let upper = text.to_ascii_uppercase();
    let body = upper.split_once("<EOH>").map_or(&*upper, |(_, body)| body);
    if ids.is_empty() && !body.trim().is_empty() {
        return Err("log.adi holds no contact Nexus can read".into());
    }
    Ok(ids)
}

/// [`adif_ids`] of the file `log`.
fn file_ids(log: &Path) -> Result<Vec<RecordId>, String> {
    adif_ids(&adif_bytes(log)?)
}

/// Whether the log in `folder` holds a contact. A log that cannot be read is taken to: its own
/// opening says what is wrong with it.
fn holds_contacts(folder: &Path) -> bool {
    Log::read(folder, false).map_or(true, |log| log.contacts > 0)
        || file_ids(&folder.join(LOG_FILE_NAME)).map_or(true, |ids| !ids.is_empty())
}

/// Whether there is a log with contacts in `folder`, or one that cannot be read.
pub(crate) fn has_contacts(folder: &Path) -> bool {
    look(folder) == Found::Log && holds_contacts(folder)
}

// --- A copy onto a folder ------------------------------------------------------------------------

/// In a folder from before a copy of the log and data goes into it until all of it is there and
/// checked: found later, the copy was cut off.
const COPYING: &str = "copy-not-finished.txt";

/// A copy into `folder` begins, which has no log a copy would replace ([`log_there`]).
pub(crate) fn copy_begins(folder: &Path) -> Result<(), String> {
    std::fs::create_dir_all(folder)
        .and_then(|()| {
            tempo_core::logbook::noted::write_synced(
                &folder.join(COPYING),
                b"Nexus is copying a log into this folder. If Nexus is not running, the copy was cut \
off, and the log here may not be complete. The log it was copied from is unchanged.\n",
            )
        })
        .map_err(|e| format!("Could not write in {}: {e}", folder.display()))
}

/// Nothing of a copy is left in `folder`, or all of it is there and on the disk.
pub(crate) fn copy_ended(folder: &Path) {
    if let Err(e) = std::fs::remove_file(folder.join(COPYING)) {
        tempo_core::applog::warn("logbook", &format!("{COPYING} could not be removed: {e}"));
    }
}

fn copy_was_cut_off(folder: &Path) -> bool {
    folder.join(COPYING).exists()
}

/// Why the log in `folder` is not to be used, or none: a copy into it was cut off, and it may be a
/// part of the one it was copied from.
pub(crate) fn not_to_use(folder: &Path) -> Option<String> {
    (copy_was_cut_off(folder) && look(folder) == Found::Log).then(|| {
        format!(
            "{} has a log from a copy that was cut off, and it may not be complete. Your log is \
             still in the folder it was copied from. Choose another folder.",
            folder.display()
        )
    })
}

/// What a copy of the log would replace in a folder: the copy is then not made.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "what", content = "contacts")]
pub(crate) enum LogThere {
    Contacts(u64),
    /// A log that cannot be read, which is never taken for an empty one.
    Unreadable,
    /// Another Nexus has it open, or was not closed properly there.
    InUse,
    /// From a copy that was cut off: perhaps a part of the log it was copied from.
    CutOff,
    /// An empty log, with contacts deleted from it or safety copies that can still be put back.
    Remains,
}

/// The log in `folder` a copy would replace, or none. An EMPTY log is none: it has nothing to
/// lose, and the folder of a drive that was away often has one an older Nexus made.
pub(crate) fn log_there(folder: &Path) -> Option<LogThere> {
    match look(folder) {
        Found::NoFolder => return None,
        // The folder itself: `validate_data_dir_target` says what is wrong with it.
        Found::Unreadable(_) => return folder.is_dir().then_some(LogThere::Unreadable),
        Found::Log if copy_was_cut_off(folder) => return Some(LogThere::CutOff),
        Found::Log | Found::NoLog => {}
    }
    let file = folder.join(LOG_FILE_NAME);
    let db = tempo_core::logbook::migrate::database_path(&file);
    // Beside a database only while it is open, or after a crash. Asked before it is opened here.
    if ["-wal", "-shm"].iter().any(|end| {
        let mut name = db.clone().into_os_string();
        name.push(end);
        Path::new(&name).exists()
    }) {
        return Some(LogThere::InUse);
    }
    let read = Log::read(folder, false).and_then(|log| {
        let deleted = match &log.held {
            Held::Database { db, .. } => db.history_deleted(1).map_err(|e| e.to_string())?.len(),
            Held::File { .. } => 0,
        };
        Ok((log.contacts.max(file_ids(&file)?.len() as u64), deleted))
    });
    match read {
        Err(_) => Some(LogThere::Unreadable),
        Ok((0, deleted)) => {
            let copies = tempo_core::logbook::Logbook::data_files(&file).files;
            let kept = |f: &PathBuf| *f != file && file_ids(f).map_or(true, |ids| !ids.is_empty());
            (deleted > 0 || copies.iter().any(kept)).then_some(LogThere::Remains)
        }
        Ok((contacts, _)) => Some(LogThere::Contacts(contacts)),
    }
}

/// The refusal in words, for a caller that has no screen of its own for it.
pub(crate) fn not_copied(folder: &Path, there: LogThere) -> String {
    let why = match there {
        LogThere::Contacts(n) => format!(
            "has a log with {n} contacts already, and the copy would replace it. To have both in \
             one log, use the log that is there and import the other into it."
        ),
        LogThere::Unreadable => {
            "has a log already (log.adi or log.sqlite3), and Nexus cannot read it. Choose an empty \
             folder."
                .into()
        }
        LogThere::InUse => "has a log that another Nexus has open, or that was not closed \
                            properly. Choose an empty folder."
            .into(),
        LogThere::CutOff => "has a log from a copy that was cut off, and it may not be complete. \
                             Choose an empty folder."
            .into(),
        LogThere::Remains => "has an empty log whose deleted contacts or backup copies are still \
                              there. Choose an empty folder."
            .into(),
    };
    format!("Nothing was copied. {} {why}", folder.display())
}

// --- The judgement ------------------------------------------------------------------------------

/// Where this start keeps its log, and who says so.
#[derive(Debug, Clone, PartialEq)]
enum Home {
    /// `NEXUS_DATA_DIR`.
    Variable(PathBuf),
    /// Chosen in Settings.
    Chosen(PathBuf),
    /// Chosen in Settings, in a file that can no longer be read.
    Lost,
    Standard(PathBuf),
}

impl Home {
    fn folder(&self) -> Option<&Path> {
        match self {
            Home::Variable(f) | Home::Chosen(f) | Home::Standard(f) => Some(f),
            Home::Lost => None,
        }
    }
}

fn home_now(base: &Path) -> Home {
    #[cfg(not(test))]
    if let Some(d) = std::env::var_os("NEXUS_DATA_DIR").filter(|s| !s.is_empty()) {
        return Home::Variable(PathBuf::from(d));
    }
    match crate::data_dir_pointer_in(base) {
        Pointer::To(folder) => Home::Chosen(folder),
        Pointer::Damaged => Home::Lost,
        Pointer::None => Home::Standard(config_base().join("tempo")),
    }
}

/// Why the log is not opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Why {
    /// The folder is not there.
    Missing,
    /// The folder is there, and the log that was in it is not.
    NoLog,
    /// The log there is empty, and the one last opened there held contacts.
    Emptied,
    /// The log there has contacts, and none of those in the one last opened there.
    Another,
    /// The station's log, or a part of it, and not all of it: an older copy, or a folder still being
    /// synced.
    NotWhole,
    /// All Nexus knows of the station's log is there, and it cannot be sure that it knows the last
    /// contacts. Never said at a start, which opens such a log: only once a question is open.
    NotSure,
    Unreadable,
    /// Which folder it is can no longer be read.
    Lost,
}

/// What stops this start from opening a log, or none. `ran_before`: this computer has run Nexus
/// already. Looks only: nothing is made or changed.
fn judge(home: &Home, memory: &Memory, ran_before: bool) -> Option<Why> {
    let folder = match home {
        Home::Lost => return Some(Why::Lost),
        Home::Variable(f) | Home::Chosen(f) | Home::Standard(f) => f,
    };
    let opened = memory.opened_in(folder);
    let gone = match look(folder) {
        Found::Log => {
            return opened
                .filter(|o| o.contacts > 0)
                .and_then(|o| stands_in(folder, o))
        }
        Found::Unreadable(_) => return Some(Why::Unreadable),
        Found::NoFolder => Why::Missing,
        Found::NoLog => Why::NoLog,
    };
    if memory.fresh.contains(folder) {
        return None;
    }
    let had_a_log = opened.is_some()
        || memory.lost
        || match home {
            Home::Chosen(_) => true,
            Home::Variable(_) => ran_before,
            Home::Standard(_) | Home::Lost => false,
        };
    had_a_log.then_some(gone)
}

/// Whether the log in `folder` is another than the one remembered there. One that cannot be read
/// is opened: its own opening says what is wrong with it.
fn stands_in(folder: &Path, was: &OpenedIn) -> Option<Why> {
    let log = Log::read(folder, was.last.file.is_some()).ok()?;
    if was.ids.iter().any(|id| log.knows(id).unwrap_or(true)) {
        return None;
    }
    if !holds_contacts(folder) {
        return Some(Why::Emptied);
    }
    (!was.ids.is_empty()).then_some(Why::Another)
}

/// Whether what is remembered of the log in `folder` holds the last change made to it, so that the
/// log can be told to be all there.
fn is_sure(base: &Path, folder: &Path) -> bool {
    !Noted::any_behind(&base.join(NOTED_DIR))
        && Memory::read(base)
            .opened_in(folder)
            .is_some_and(|was| was.sure)
}

/// What the log in `folder`, one this start would open, lacks of what is surely remembered of it, or
/// none: an older copy or a part of it was put in its place. A log changed inside Nexus is noted
/// after it, and not sure before that.
fn falls_short(base: &Path, folder: &Path) -> Option<Why> {
    // Asked before the memory is read: another window may be noting the log.
    if !is_sure(base, folder) {
        return None;
    }
    let memory = Memory::read(base);
    let was = memory.opened_in(folder).filter(|was| was.contacts > 0)?;
    // One that cannot be read is opened: its own opening says what is wrong with it.
    let lacks = look(folder) == Found::Log
        && Log::read(folder, was.last.file.is_some())
            .and_then(|log| log.lacks_of(was))
            .unwrap_or(false);
    // Another window may have changed the log, and noted it, since the memory was read.
    (lacks && is_sure(base, folder) && Memory::read(base) == memory).then_some(Why::NotWhole)
}

/// Whether the log in `folder` is all of the one remembered there, and known to be: none, or what it
/// is instead. None too where nothing is remembered to tell it by.
fn how_whole(base: &Path, folder: &Path) -> Result<Option<Why>, String> {
    // Asked before the memory is read: another window may be noting the log.
    let sure = is_sure(base, folder);
    let memory = Memory::read(base);
    let Some(was) = memory.opened_in(folder).filter(|was| was.contacts > 0) else {
        return Ok(None);
    };
    let whole = Log::read(folder, was.last.file.is_some())?.is_all_of(was)?;
    Ok(match (whole, sure) {
        (true, true) => None,
        (true, false) => Some(Why::NotSure),
        (false, _) => Some(Why::NotWhole),
    })
}

/// What this start asks before it opens any log, or none. The question is about the station's log:
/// a window on a profile's own logbook ([`crate::own_logbook`], which stops with its own words) does
/// not open that one, so it neither waits for it nor answers for it.
pub(crate) fn ask() -> Option<Question> {
    if crate::log_in_use().own.is_some() {
        return None;
    }
    let base = config_dir_for(None);
    let (home, memory) = (home_now(&base), Memory::read(&base));
    let ran_before = base.join("settings.json").exists() || memory != Memory::default();
    let why = judge(&home, &memory, ran_before)
        .or_else(|| home.folder().and_then(|f| falls_short(&base, f)));
    if why.is_none() && !ran_before {
        // A first install. Should this start be cut off before its log is made, the next is not
        // asked about it either.
        if let Home::Variable(folder) = &home {
            Memory::change(&base, |m| m.start_in(folder));
        }
    }
    Some(Question::of(&home, why?))
}

/// "Try again": what stops Nexus from starting on the log that is there now, or none. More is asked
/// of it than of a log at a start: it must be all of the station's, and be known to be. Any other is
/// opened by its own button alone ([`take_the_one_there`]).
fn look_again() -> Option<Question> {
    ask().or_else(|| {
        let base = config_dir_for(None);
        let home = home_now(&base);
        let why = home
            .folder()
            .and_then(|f| how_whole(&base, f).unwrap_or(Some(Why::NotWhole)));
        Some(Question::of(&home, why?))
    })
}

/// What the screen says and offers.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Question {
    why: Why,
    /// The folder the log was in; none when that can no longer be read.
    folder: Option<String>,
    /// The system's words for a folder it could not look at.
    detail: Option<String>,
    /// Why this window may not choose another folder ([`station_folder_locked`]), or none.
    locked: Option<&'static str>,
    /// Where "Start a new log" starts it; none when the operator picks the folder, the standard
    /// one having a log already.
    new_log_in: Option<String>,
    /// The standard folder, when it has a log and is not the one that is missing.
    log_in_standard: Option<String>,
    /// How many contacts from other programs wait for a log.
    kept: usize,
    /// Nexus looks again by itself, and starts when the station's own log is back ([`Watch`]).
    watching: bool,
}

impl Question {
    fn of(home: &Home, why: Why) -> Question {
        let standard = config_base().join("tempo");
        let folder = home.folder().map(Path::to_path_buf);
        let text = |p: &Path| p.to_string_lossy().into_owned();
        let standard_has_one = has_contacts(&standard);
        let new_log_in = match home {
            Home::Variable(f) => (!has_contacts(f)).then(|| text(f)),
            _ => (!standard_has_one).then(|| text(&standard)),
        };
        let detail = folder.as_deref().and_then(|f| match look(f) {
            Found::Unreadable(e) => Some(e),
            _ => None,
        });
        Question {
            why,
            folder: folder.as_deref().map(text),
            detail,
            locked: station_folder_locked(),
            new_log_in,
            log_in_standard: (standard_has_one
                && folder.as_deref() != Some(&standard)
                && not_to_use(&standard).is_none())
            .then(|| text(&standard)),
            kept: 0,
            watching: false,
        }
    }
}

// --- The answers --------------------------------------------------------------------------------

/// What choosing a folder came to.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "did", content = "folder")]
pub(crate) enum Chose {
    /// It is the station's folder from now on.
    Taken,
    /// It has no log: nothing changed, and the operator is asked whether to start one there.
    NoLog(String),
    /// Asked to start a new log in a folder that has one: nothing changed.
    HasLog(String),
}

/// Take `target` for the station's folder: with the log it has, or, on purpose, for a new one.
fn choose(
    base: &Path,
    target: &Path,
    new_log: bool,
    install: Option<&Path>,
    mounts: Option<&str>,
) -> Result<Chose, String> {
    let text = |p: &Path| p.to_string_lossy().into_owned();
    let found = match look(target) {
        // An empty log is no log to go on with, and one to start a new one in.
        Found::Log if !holds_contacts(target) => Found::NoLog,
        found => found,
    };
    match (found, new_log) {
        (Found::Log, true) => return Ok(Chose::HasLog(text(target))),
        (Found::NoLog, false) => return Ok(Chose::NoLog(text(target))),
        (Found::NoFolder, false) => return Err(format!("{} is not there.", target.display())),
        (Found::Log, false) => {
            if let Some(why) = not_to_use(target) {
                return Err(why);
            }
        }
        _ => {}
    }
    let folder = crate::validate_data_dir_target(target, install, mounts)?;
    if new_log {
        Memory::change(base, |m| {
            m.start_in(target);
            m.start_in(&folder);
        });
    } else {
        note_opened_in(base, &folder);
    }
    crate::write_data_dir_pointer_in(base, &folder)?;
    Ok(Chose::Taken)
}

/// Start a new log where the question said it would: the folder the variable names, or the
/// standard one.
fn start_new(base: &Path, home: &Home) -> Result<Chose, String> {
    let standard = config_base().join("tempo");
    let folder = match home {
        Home::Variable(f) => f.clone(),
        _ => standard,
    };
    // An empty log where the last one held contacts is the new log.
    if has_contacts(&folder) {
        return Ok(Chose::HasLog(folder.to_string_lossy().into_owned()));
    }
    std::fs::create_dir_all(&folder)
        .map_err(|e| format!("Could not create {}: {e}", folder.display()))?;
    Memory::change(base, |m| m.start_in(&folder));
    if !matches!(home, Home::Variable(_)) {
        crate::clear_data_dir_pointer_in(base)?;
    }
    Ok(Chose::Taken)
}

/// Open the log that is there, which is not the one last opened there, or not known to be all of it:
/// it is the station's now, as it is.
fn take_the_one_there(base: &Path, home: &Home) -> Result<(), String> {
    match home {
        Home::Variable(f) | Home::Chosen(f) | Home::Standard(f) if holds_contacts(f) => {
            note_opened_in(base, f);
            Ok(())
        }
        _ => Err("There is no log there now.".into()),
    }
}

// --- Nobody there -------------------------------------------------------------------------------

/// How often the folder is looked at while the question is open.
const LOOK_EVERY: std::time::Duration = std::time::Duration::from_secs(5);
/// How many looks in a row must find the same files before the log in them is read.
const STILL: u8 = 3;

/// The log's files as a look finds them: each one's length and when it was last written.
type Files = Vec<Option<(u64, Option<std::time::SystemTime>)>>;

/// The one folder the question is about, looked at until the station's own log is back in it.
struct Watch {
    home: Home,
    folder: PathBuf,
    last: Files,
    same: u8,
}

/// What a look came to.
#[derive(Debug, PartialEq)]
enum Look {
    /// The station's own log, whole: start.
    Back,
    /// Something else has come to rest there: what the question says of it now.
    Now(Option<Why>),
    /// As before, or still changing.
    Wait,
}

impl Watch {
    /// None when nothing is remembered of the log: Nexus could not tell it from another.
    fn on(home: &Home, memory: &Memory) -> Option<Watch> {
        let (Home::Variable(folder) | Home::Chosen(folder) | Home::Standard(folder)) = home else {
            return None;
        };
        let was = memory.opened_in(folder)?;
        (was.contacts > 0 && !was.ids.is_empty()).then(|| Watch {
            home: home.clone(),
            folder: folder.clone(),
            last: Files::new(),
            same: 0,
        })
    }

    /// Whether the log can be told to be all there: only then does this start Nexus.
    fn sure(&self, base: &Path) -> bool {
        is_sure(base, &self.folder)
    }

    fn files(&self) -> Files {
        let log = self.folder.join(LOG_FILE_NAME);
        let db = tempo_core::logbook::migrate::database_path(&log);
        let mut wal = db.clone().into_os_string();
        wal.push("-wal");
        [log, db, wal.into()]
            .iter()
            .map(|f| {
                let m = std::fs::metadata(f).ok()?;
                Some((m.len(), m.modified().ok()))
            })
            .collect()
    }

    /// Look once. Only sizes and times are read until the files have come to rest, and the log in
    /// them once each time they do.
    fn look(&mut self, base: &Path) -> Look {
        let now = self.files();
        if now != self.last {
            (self.last, self.same) = (now, 1);
            return Look::Wait;
        }
        if self.same >= STILL {
            return Look::Wait;
        }
        self.same += 1;
        if self.same < STILL {
            return Look::Wait;
        }
        // Another window may have been answered meanwhile.
        if home_now(base) != self.home {
            return Look::Wait;
        }
        let memory = Memory::read(base);
        let why = judge(&self.home, &memory, true);
        if why.is_some() {
            return Look::Now(why);
        }
        // Forgotten, or emptied by another window: nothing to tell it by.
        if memory
            .opened_in(&self.folder)
            .is_none_or(|was| was.contacts == 0)
        {
            return Look::Wait;
        }
        let whole = how_whole(base, &self.folder);
        // Reading a database may tidy its `-wal` away: that is no change.
        self.last = self.files();
        match whole {
            Ok(None) => Look::Back,
            Ok(why) => Look::Now(why),
            Err(_) => {
                // Perhaps only held by another program for a moment: read again at the next look.
                self.same -= 1;
                Look::Now(Some(Why::NotWhole))
            }
        }
    }
}

/// Look every few seconds until the station's own log is back, on a thread of its own: a folder on
/// a drive that is away can be slow to answer.
fn keep_looking(app: tauri::AppHandle, mut watch: Watch) {
    let spawned = std::thread::Builder::new()
        .name("nexus-log-folder-watch".into())
        .spawn(move || loop {
            let base = config_dir_for(None);
            let asking = app.state::<Asking>();
            match watch.look(&base) {
                Look::Back => {
                    let answered = asking.answering();
                    if !*answered && home_now(&base) == watch.home {
                        tempo_core::applog::info(
                            "startup",
                            "the station's own log is back in its folder, whole",
                        );
                        start_again(&app, answered);
                    }
                    return;
                }
                Look::Now(Some(why)) => {
                    let now = Question {
                        watching: watch.sure(&base),
                        ..Question::of(&watch.home, why)
                    };
                    *asking.question.lock().unwrap_or_else(|e| e.into_inner()) = now;
                }
                Look::Now(None) | Look::Wait => {}
            }
            std::thread::sleep(LOOK_EVERY);
        });
    if let Err(e) = spawned {
        tempo_core::applog::error("startup", &format!("the log's folder is not watched: {e}"));
    }
}

// --- The question's own app ---------------------------------------------------------------------

/// What the question's window shows, and the contacts kept behind it.
struct Asking {
    question: Mutex<Question>,
    kept: Arc<AtomicUsize>,
    /// Whether it has been answered: once, by the operator or by [`Watch`]. Held while an answer is
    /// carried out, so that two never are.
    answered: Mutex<bool>,
}

type Answered<'a> = std::sync::MutexGuard<'a, bool>;

impl Asking {
    fn answering(&self) -> Answered<'_> {
        self.answered.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn now(&self) -> Question {
        let mut q = self
            .question
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        q.kept = self.kept.load(Ordering::SeqCst);
        q
    }
}

fn start_again(app: &tauri::AppHandle, mut answered: Answered<'_>) {
    *answered = true;
    tempo_core::applog::info("startup", "the log's folder is settled: Nexus starts again");
    tempo_core::applog::flush();
    // The next start finds this window's profile still held for a moment, and must read that as
    // one on its way out, not as a window to bring forward.
    crate::QUIT_CLEANUP_RAN.store(true, Ordering::SeqCst);
    app.request_restart();
}

fn may_choose() -> Result<(), String> {
    crate::may_change_station_folder()
}

/// The question, as it stands.
#[tauri::command(async)]
fn log_folder_question(asking: tauri::State<'_, Asking>) -> Question {
    asking.now()
}

/// Look again: the log is there and Nexus starts, or the question as it now stands.
#[tauri::command(async)]
fn log_folder_try_again(
    app: tauri::AppHandle,
    asking: tauri::State<'_, Asking>,
) -> Option<Question> {
    let answered = asking.answering();
    if *answered {
        return None;
    }
    match look_again() {
        None => {
            start_again(&app, answered);
            None
        }
        Some(question) => {
            let mut shown = asking.question.lock().unwrap_or_else(|e| e.into_inner());
            *shown = Question {
                watching: shown.watching,
                ..question
            };
            drop(shown);
            Some(asking.now())
        }
    }
}

/// The system's own folder dialog. `None`: it was cancelled. The callback form, for the reason
/// `pick_data_folder` gives.
#[tauri::command(async)]
async fn log_folder_pick(app: tauri::AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |picked| {
        let _ = tx.send(picked);
    });
    let folder = rx.await.ok().flatten()?.into_path().ok()?;
    Some(folder.to_string_lossy().into_owned())
}

/// Use `folder`, with the log it has or for a new one.
#[tauri::command(async)]
fn log_folder_use(
    app: tauri::AppHandle,
    asking: tauri::State<'_, Asking>,
    folder: String,
    new_log: bool,
) -> Result<Chose, String> {
    may_choose()?;
    let answered = asking.answering();
    if *answered {
        return Ok(Chose::Taken);
    }
    let install = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf));
    let chose = choose(
        &config_dir_for(None),
        Path::new(folder.trim()),
        new_log,
        install.as_deref(),
        data_folder_location::mount_table().as_deref(),
    )?;
    if chose == Chose::Taken {
        start_again(&app, answered);
    }
    Ok(chose)
}

/// Open the log that is there as it is: another one, or one that is not known to be whole.
#[tauri::command(async)]
fn log_folder_open_there(
    app: tauri::AppHandle,
    asking: tauri::State<'_, Asking>,
) -> Result<(), String> {
    let answered = asking.answering();
    if !*answered {
        let base = config_dir_for(None);
        take_the_one_there(&base, &home_now(&base))?;
        start_again(&app, answered);
    }
    Ok(())
}

/// Start a new log where the question says ([`Question::new_log_in`]).
#[tauri::command(async)]
fn log_folder_start_new(
    app: tauri::AppHandle,
    asking: tauri::State<'_, Asking>,
) -> Result<Chose, String> {
    let answered = asking.answering();
    if *answered {
        return Ok(Chose::Taken);
    }
    let base = config_dir_for(None);
    let home = home_now(&base);
    if !matches!(home, Home::Variable(_)) {
        may_choose()?;
    }
    let chose = start_new(&base, &home)?;
    if chose == Chose::Taken {
        start_again(&app, answered);
    }
    Ok(chose)
}

/// What the app's page is asked for, to show the question and nothing else (`ui/src/main.tsx`).
const ASK: &str = "ask=log-folder";

/// Ask, and open nothing else until it is answered (see the header).
pub(crate) fn run(mut question: Question) {
    tempo_core::applog::warn(
        "startup",
        &format!(
            "no log is opened: {:?}, folder {}; asking",
            question.why,
            question.folder.as_deref().unwrap_or("unknown")
        ),
    );
    let base = config_dir_for(None);
    let mut watch = Watch::on(&home_now(&base), &Memory::read(&base));
    question.watching = watch.as_ref().is_some_and(|w| w.sure(&base));
    let (stop, kept) = (
        Arc::new(AtomicBool::new(false)),
        // Those an earlier question kept and no log has taken yet wait too.
        Arc::new(AtomicUsize::new(tempo_app::held_contacts::waiting(
            &held_path(),
        ))),
    );
    let mut listening = tempo_app::held_contacts::listen(
        &held_path(),
        &tempo_app::settings::Settings::look(&crate::settings_path()),
        &stop,
        &kept,
    );
    let built = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(crate::browser_keys::init())
        .manage(Asking {
            question: Mutex::new(question),
            kept,
            answered: Mutex::new(false),
        })
        .invoke_handler(tauri::generate_handler![
            log_folder_question,
            log_folder_try_again,
            log_folder_pick,
            log_folder_use,
            log_folder_open_there,
            log_folder_start_new,
        ])
        .setup(move |app| {
            if let Some(watch) = watch.take() {
                keep_looking(app.handle().clone(), watch);
            }
            let _ = crate::TV_APP.set(app.handle().clone());
            if let Some(main) = app.get_webview_window("main") {
                let waiting = main.url()?;
                let mut url = crate::app_address(&waiting)
                    .ok_or_else(|| format!("no app address beside {waiting}"))?;
                url.set_query(Some(ASK));
                main.navigate(url)?;
                main.show()?;
                let _ = main.set_focus();
            }
            if let Some(splash) = app.get_webview_window("splashscreen") {
                let _ = splash.close();
            }
            crate::startup_reached_window();
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the question ends Nexus, with nothing opened and nothing changed.
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { .. } = event {
                    window.app_handle().exit(0);
                }
            }
        })
        .build(crate::context());
    let app = match built {
        Ok(app) => app,
        Err(e) => {
            let why = format!("the question about the log's folder could not be shown: {e}");
            tempo_core::applog::error("startup", &why);
            crate::show_startup_failure(&why);
            return;
        }
    };
    app.run(move |handle, event| {
        if let tauri::RunEvent::Exit = event {
            // What is still in the sockets is kept before they close.
            stop.store(true, Ordering::SeqCst);
            for thread in listening.drain(..) {
                let _ = thread.join();
            }
        }
        crate::appimage_restart::follow(handle, &event);
    });
}

// --- Once a log is open -------------------------------------------------------------------------

fn held_path() -> PathBuf {
    config_dir_for(None).join(tempo_app::held_contacts::FILE_NAME)
}

/// This Nexus' word on whether the memory holds the last change of the log it has open.
static NOTED: OnceLock<Arc<Noted>> = OnceLock::new();
/// The log this Nexus has open, once it is attached: its folder, and what keeps it when it is kept in
/// `log.adi` alone.
static OPEN: OnceLock<(PathBuf, Option<Weak<LogFileWriter>>)> = OnceLock::new();

/// The launch is about to open the log: until it is noted, what is remembered may be behind it.
pub(crate) fn log_opens() {
    let base = config_dir_for(None);
    match Noted::start(&base.join(NOTED_DIR)) {
        Ok(noted) => {
            let _ = NOTED.set(Arc::new(noted));
        }
        Err(e) => {
            tempo_core::applog::warn(
                "logbook",
                &format!("a missing log will not be opened by itself: {e}"),
            );
            Memory::change(&base, |m| m.opened.iter_mut().for_each(|o| o.sure = false));
        }
    }
}

/// The log is attached: hear of every write to it from here on, and keep on this computer what a
/// `log.adi` cannot take.
pub(crate) fn hear_of_writes(engine: &tempo_app::engine::Engine) {
    if let Some(file) = engine.log_file_writer() {
        file.keep_waiting_in(config_dir_for(None).join(WAITING_DIR));
    }
    if let Some(noted) = NOTED.get() {
        engine.tell_of_log_writes(Arc::clone(noted));
    }
}

/// Note the log this Nexus has open, unless it is noted as it stands. At the quit, once the log is
/// saved, and by [`log_open`]'s thread.
pub(crate) fn note_now() {
    let (Some(noted), Some((folder, file))) = (NOTED.get(), OPEN.get()) else {
        return;
    };
    let base = config_dir_for(None);
    match file.as_ref().map(Weak::upgrade) {
        None => note_with(noted, &base, folder, None),
        Some(Some(file)) => note_with(noted, &base, folder, Some(&file)),
        // The log is closed, and was noted before that or not at all.
        Some(None) => false,
    };
}

/// [`note_now`] at the quit, on a thread of its own: a share that hangs holds the exit for a moment
/// and no more. A note not made in time leaves the log known as not surely noted.
pub(crate) fn note_at_quit() {
    let (done, noted) = std::sync::mpsc::channel();
    let spawned = std::thread::Builder::new()
        .name("log-folder-quit".into())
        .spawn(move || {
            note_now();
            let _ = done.send(());
        });
    if spawned.is_ok() {
        let _ = noted.recv_timeout(tempo_app::logcopy::AT_EXIT);
    }
}

/// Note the log in `folder`, kept by `file` when it is in `log.adi` alone, and say with `noted`
/// whether that holds its last change. Whether it does. A `log.adi` that is not the whole log is
/// not noted: the log that lost its contacts is not the one to go by.
fn note_with(noted: &Noted, base: &Path, folder: &Path, file: Option<&LogFileWriter>) -> bool {
    let whole = || file.is_none_or(LogFileWriter::whole);
    if !whole() {
        return false;
    }
    noted.settle(|| {
        // Before the log is read: what a Nexus that is gone wrote is in it.
        let left = noted.left();
        let cut_off = left.iter().any(|l| l.behind);
        let mut read = false;
        let kept = Memory::change(base, |m| {
            // Before its first contact a log kept in `log.adi` alone is no file yet.
            let before = m.clone();
            read = look(folder) == Found::Log && m.note(folder, file.is_some());
            if read && !whole() {
                // Another was put in its place while it was read.
                (*m, read) = (before, false);
            }
            if read && cut_off {
                // It may have had another log open than this one.
                let others = m.opened.iter_mut().filter(|o| o.folder != folder);
                others.for_each(|o| o.sure = false);
            }
        });
        if read && kept {
            left.into_iter().for_each(Left::clear);
        }
        read && kept
    })
}

/// Note the log in `folder`, chosen for the station's and opened by the next start.
fn note_opened_in(base: &Path, folder: &Path) {
    if look(folder) == Found::Log {
        let in_file = kept_in_file(folder);
        Memory::change(base, |m| {
            m.note(folder, in_file);
        });
    }
}

/// How long the log is left alone between two notes, the last of which took `took`: a big `log.adi`
/// on a slow share is read whole for one, and must not be read all the time.
fn note_pause(took: std::time::Duration) -> std::time::Duration {
    use std::time::Duration;
    (took * 50).clamp(Duration::from_secs(2), Duration::from_secs(300))
}

/// The launch has attached the log: note it, bring in what was logged in the old folder since a
/// copy, log what other programs sent while the question was open, and from then on note the log a
/// moment after it changes. On a thread of its own, for the disks it reads.
pub(crate) fn log_open(engine: &SharedEngine) {
    let engine = Arc::clone(engine);
    let spawned = std::thread::Builder::new()
        .name("nexus-log-folder".into())
        .spawn(move || {
            let (writer, file) = {
                let e = crate::engine_lock(&engine);
                (e.log_store_writer(), e.log_file_writer())
            };
            // A write begun before the writer told of its writes ends before the first note.
            let _ = writer.flush(std::time::Duration::from_secs(60));
            drop(writer);
            let _ = OPEN.set((shared_data_dir(), file.map(|f| Arc::downgrade(&f))));
            let note = || {
                let began = std::time::Instant::now();
                note_now();
                began.elapsed()
            };
            let mut took = note();
            look_out(&engine);
            log_what_was_held(&engine);
            drop(engine);
            let Some(noted) = NOTED.get() else {
                return;
            };
            loop {
                noted.wait_behind();
                std::thread::sleep(note_pause(took));
                took = note();
            }
        });
    if let Err(e) = spawned {
        tempo_core::applog::error(
            "logbook",
            &format!("the log's folder is not looked at: {e}"),
        );
    }
}

/// Log what other programs sent while the question was open, into the log now open.
///
/// ⛔ They were sent for the station's log. A window on a profile's own logbook leaves them where
/// they wait, for the next window on the station's.
pub(crate) fn log_what_was_held(engine: &Mutex<tempo_app::engine::Engine>) {
    if crate::log_in_use().own.is_some() {
        return;
    }
    let line = |who: &'static str| -> tempo_app::freedv::Note {
        Arc::new(move |level, msg| crate::conn_log(who, level, msg))
    };
    let read = tempo_app::held_contacts::log_them(
        engine,
        &held_path(),
        &line("FreeDV"),
        &line("Other programs"),
    );
    match read {
        Ok(0) => {}
        Ok(n) => tempo_core::applog::info(
            "logbook",
            &format!("{n} contacts other programs sent while no log was open: read back"),
        ),
        Err(e) => tempo_core::applog::error(
            "logbook",
            &format!("contacts other programs sent could not be read back, kept: {e}"),
        ),
    }
}

/// Bring the contacts a Nexus that is gone could not put in its `log.adi` into that log, once it is
/// the one open: each once, by its id. With another log open they stay as they are, and that is said.
/// A file of them goes once the log, read back, has every one; one that holds a contact the log has
/// under another id is kept beside, not read again, and named on the screen. When the log's folder
/// refuses them they are kept with what else waits for it, and the file goes all the same.
fn bring_in_waiting(engine: &Mutex<tempo_app::engine::Engine>, base: &Path) {
    let mut others: Vec<tempo_app::dto::LogWaits> = Vec::new();
    for mut kept in tempo_core::logbook::waiting::left(&base.join(WAITING_DIR)) {
        let brought = kept
            .read()
            .map_err(|e| e.to_string())
            .and_then(|(whose, text)| {
                let whose = whose.unwrap_or_default();
                let contacts = tempo_core::logbook::parse_adif(&text).len() as u32;
                match bring_into_its_log(engine, base, &whose, &text)? {
                    None => {
                        let folder = whose.folder;
                        match others.iter_mut().find(|o| o.folder == folder) {
                            Some(o) => o.contacts += contacts,
                            None => others.push(tempo_app::dto::LogWaits { folder, contacts }),
                        }
                        Ok(())
                    }
                    Some(BroughtIn { added, there, in_log }) => {
                        let there = there.len();
                        let mut said = format!("{added} contacts that waited for the log's folder: added to the log");
                        if !in_log {
                            said += ", and kept on this computer until its folder takes them";
                        }
                        if there == 0 {
                            kept.clear();
                        } else {
                            let at = kept.set_aside().map_err(|e| e.to_string())?;
                            tempo_core::keep_aside::note_kept("contactsInLog", &at);
                            said += &format!("; {there} the log has already, logged another way: not added again, and kept in {}", at.display());
                        }
                        tempo_core::applog::info("logbook", &said);
                        Ok(())
                    }
                }
            });
        if let Err(e) = brought {
            tempo_core::applog::warn(
                "logbook",
                &format!("contacts that waited for the log's folder are not in the log yet: {e}"),
            );
        }
    }
    others.sort();
    // Said in the log file once, not at every look; on the screen for as long as they wait.
    if crate::engine_lock(engine).set_log_waits(others.clone()) {
        for o in &others {
            tempo_core::applog::warn(
                "logbook",
                &format!(
                    "{} contacts wait for the log in {}, which is not the one open: kept",
                    o.contacts, o.folder
                ),
            );
        }
    }
}

/// The contacts in `text`, which are for the log `whose`, into the log now open when it is that one:
/// what became of them, once all are read back in it or kept on this computer until its folder takes
/// them. None when another log is open.
fn bring_into_its_log(
    engine: &Mutex<tempo_app::engine::Engine>,
    base: &Path,
    whose: &tempo_core::logbook::waiting::Whose,
    text: &str,
) -> Result<Option<BroughtIn>, String> {
    let (folder, in_file) = {
        let e = crate::engine_lock(engine);
        let folder = e.log_path().and_then(Path::parent).map(Path::to_path_buf);
        (folder, e.log_file_writer().is_some())
    };
    let folder = folder.ok_or("no log is open")?;
    let from = Path::new(&whose.folder);
    let copied = |c: &Carry| same(&c.from, from) && same(&c.to, &folder);
    if whose.folder.is_empty()
        || !(same(from, &folder) || Memory::read(base).carries.iter().any(copied))
        || look(&folder) != Found::Log
    {
        return Ok(None);
    }
    // The folder may have another log in it since: told by the contacts, in the folder and in what
    // this session holds, for the two can differ while a share comes and goes.
    let log = Log::read(&folder, in_file)?;
    let mut known = 0;
    for id in &whose.ids {
        known += usize::from(log.knows(id)?);
    }
    if in_file {
        let ids: Vec<RecordId> = whose.ids.iter().filter_map(|id| id.parse().ok()).collect();
        known = known.min(tempo_app::logwrite::holds(engine, &ids)?);
    }
    // A log with no contact yet could name none: one that has some is not known to be it.
    let is_it = match whose.ids.len() {
        0 => log.contacts == 0,
        named => known * 2 > named,
    };
    if !is_it {
        return Ok(None);
    }
    // One this log had and deleted since does not come back.
    let mut ids = Vec::new();
    let mut new = String::new();
    for row in tempo_core::logbook::parse_adif(text) {
        let Some(id) = row.id else {
            return Err("a contact in it has no id".into());
        };
        if !log.knows(&id.to_string())? {
            new += &tempo_core::logbook::adif_record_own_log(&row);
            ids.push(id);
        }
    }
    if ids.is_empty() {
        return Ok(Some(BroughtIn {
            added: 0,
            there: Vec::new(),
            in_log: true,
        }));
    }
    let brought = tempo_app::logwrite::bring_in(engine, &new)?;
    if brought.in_log {
        let log = Log::read(&folder, in_file)?;
        for id in ids.iter().filter(|id| !brought.there.contains(id)) {
            // One deleted since is in neither.
            if !log.knows(&id.to_string())? && tempo_app::logwrite::holds(engine, &[*id])? > 0 {
                return Err("read back, the log lacks one of them".into());
            }
        }
    }
    Ok(Some(brought))
}

/// Now and then: a window still open on the old folder may have logged a contact there, or one that
/// is gone may have left contacts its log could not take.
pub(crate) fn look_out(engine: &SharedEngine) {
    bring_in_waiting(engine, &config_dir_for(None));
    match carry_over(
        engine,
        &config_dir_for(None),
        &shared_data_dir(),
        now_unix(),
    ) {
        Ok(0) => {}
        Ok(n) => tempo_core::applog::info(
            "logbook",
            &format!("{n} contacts logged in the old folder after the copy: added to this log"),
        ),
        Err(e) => tempo_core::applog::warn(
            "logbook",
            &format!("the old folder's later contacts are not in this log yet: {e}"),
        ),
    }
}

/// Settings chose `to`. `copied_from` when the log was copied there from the folder in use. Called
/// before the choice is written, so that a choice is never without what it needs.
pub(crate) fn note_choice(base: &Path, to: &Path, copied_from: Option<&Path>, now: i64) {
    let after = tempo_core::logbook::migrate::database_path(&to.join(LOG_FILE_NAME));
    // Read from the copy: whatever was logged while it was being made is after it.
    let after = after
        .is_file()
        .then(|| LogDb::open_reader(&after).and_then(|db| db.history_last_seq()))
        .and_then(Result::ok);
    let file = match after {
        Some(_) => None,
        None => adif_bytes(&to.join(LOG_FILE_NAME))
            .ok()
            .map(|copy| looked_at(&copy)),
    };
    let starts_new = look(to) != Found::Log;
    let in_file = kept_in_file(to);
    Memory::change(base, |m| {
        if starts_new {
            m.start_in(to);
        } else {
            m.note(to, in_file);
        }
        let Some(from) = copied_from else {
            return;
        };
        // A window may still be open on a folder an earlier copy was made from.
        let earlier: Vec<Carry> = m
            .carries
            .iter()
            .filter(|c| same(&c.to, from) && !same(&c.from, to))
            .map(|c| Carry {
                to: to.to_path_buf(),
                ..c.clone()
            })
            .collect();
        m.carries.retain(|c| !same(&c.to, to));
        m.carries.extend(earlier);
        m.carries.push(Carry {
            from: from.to_path_buf(),
            to: to.to_path_buf(),
            after,
            file,
            since: now,
        });
    });
}

/// How far a `log.adi` was looked at: up to its last whole contact, for a window may be writing one.
fn looked_at(bytes: &[u8]) -> (usize, String) {
    let end = bytes
        .windows(5)
        .rposition(|tag| tag.eq_ignore_ascii_case(b"<EOR>"))
        .map_or(0, |at| at + 5);
    (end, sha256(&bytes[..end]))
}

/// Whether two paths are one folder.
pub(crate) fn same(a: &Path, b: &Path) -> bool {
    let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
    real(a) == real(b)
}

/// Bring the contacts added in the old folder since the copy into the log in use, in `folder`:
/// each under the id it has there, so none comes in twice, and never one deleted here since. The
/// old folder is only read. How many it added.
fn carry_over(
    engine: &Mutex<tempo_app::engine::Engine>,
    base: &Path,
    folder: &Path,
    now: i64,
) -> Result<usize, String> {
    let mut added = 0;
    for carry in Memory::read(base).carries {
        if same(&carry.to, folder) {
            added += carry_from(engine, base, folder, &carry, now)?;
        }
    }
    Ok(added)
}

/// [`carry_over`] for one old folder.
fn carry_from(
    engine: &Mutex<tempo_app::engine::Engine>,
    base: &Path,
    folder: &Path,
    carry: &Carry,
    now: i64,
) -> Result<usize, String> {
    if look(&carry.from) != Found::Log {
        return Ok(0);
    }
    let log = carry.from.join(LOG_FILE_NAME);
    let db = tempo_core::logbook::migrate::database_path(&log);
    let (rows, after, file) = if db.is_file() {
        LogDb::open_reader(&db)
            .and_then(|db| {
                db.in_one_snapshot(|db| {
                    let after = db.history_last_seq()?;
                    let rows = match carry.after {
                        Some(at) => {
                            let ids: Vec<_> = db.history_touched_after(at)?.into_keys().collect();
                            db.rows_by_ids(&ids)?
                        }
                        // Copied as `log.adi` alone, and made a database since.
                        None => db.load_all()?,
                    };
                    Ok((rows, Some(after), None))
                })
            })
            .map_err(|e| e.to_string())?
    } else {
        let bytes = std::fs::read(&log).map_err(|e| e.to_string())?;
        // `log.adi` has no history to tell a contact deleted here since from a new one there: what was
        // looked at before is not looked at again. Only a file written anew is, whole.
        let before = match &carry.file {
            Some((len, hash)) if bytes.get(..*len).is_some_and(|then| sha256(then) == *hash) => {
                *len
            }
            _ => 0,
        };
        let rows = tempo_core::logbook::parse_adif(&String::from_utf8_lossy(&bytes[before..]));
        (rows, None, Some(looked_at(&bytes)))
    };
    let here = tempo_core::logbook::migrate::database_path(&folder.join(LOG_FILE_NAME));
    let deleted_here: std::collections::HashSet<_> = if rows.is_empty() || !here.is_file() {
        Default::default()
    } else {
        // One that cannot be read brings nothing in now, rather than a contact deleted here.
        LogDb::open_reader(&here)
            .and_then(|db| db.history_deleted(usize::MAX >> 1))
            .map(|gone| gone.into_iter().map(|e| e.qso_id).collect())
            .map_err(|e| e.to_string())?
    };
    let text: String = rows
        .iter()
        .filter(|r| r.id.is_some_and(|id| !deleted_here.contains(&id)))
        .map(tempo_core::logbook::adif_record_own_log)
        .collect();
    let added = if text.is_empty() {
        0
    } else {
        tempo_app::logwrite::carry_over(engine, &text)?
    };
    Memory::change(base, |m| {
        let this = |c: &Carry| c.to == carry.to && c.from == carry.from;
        if let Some(c) = m.carries.iter_mut().find(|c| this(c)) {
            c.after = after.or(c.after);
            c.file = file;
            if added > 0 {
                c.since = now;
            }
        }
        m.carries
            .retain(|c| !this(c) || now - c.since <= CARRY_DAYS * 86_400);
    });
    Ok(added)
}
