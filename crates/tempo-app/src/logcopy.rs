//! An automatic copy of the log, as one ADIF file in a folder the operator picks (#700).
//!
//! A folder a sync program or a NAS already keeps elsewhere makes the file a copy off this
//! computer. Nexus itself signs in to nothing and sends nothing: it writes a file.
//!
//! # What is written, and from where
//!
//! The Logbook's own full export ([`crate::logexport::export_backup`]) — the file that loads back
//! into Nexus — read from the logbook store with the Engine lock released. There is no second
//! writer here to drift from it. The log, its database and `log.adi` are only ever read.
//!
//! # The promises
//!
//! - **Off is off.** With the copy off (the default) no thread runs and nothing is written, the
//!   data folder included. On, a look every [`TICK`] reads two counters under a lock it only
//!   tries for; the log is read when a copy is due and never otherwise.
//! - **A copy is whole or it is not there.** It is written beside the last one, flushed, checked,
//!   and renamed over it. Whatever goes wrong — a full disk, a folder gone or read-only, the file
//!   held open by another program — the last copy stays and the reason is kept for the screen.
//!   A folder that is gone is never created: an unplugged drive must not become a folder on the
//!   disk it was mounted on.
//! - **A good copy is never replaced by an empty or much smaller log** ([`much_smaller`]). The
//!   copy is first renamed to a dated name, and the screen says so. Every such file stays:
//!   nothing here deletes a copy. The one file this module removes is its own unfinished
//!   temporary one, by its exact name.
//! - **A file Nexus does not know is never replaced.** [`State::files`] holds what each file was
//!   when this station wrote it ([`Written`]). A file under our name that is not that one — a data
//!   folder cloned to another computer, a file restored or edited — is left alone, and the station
//!   takes a new id, so a new name.
//! - **Two stations never share a file.** The name carries the call and an id drawn once per data
//!   folder ([`file_name`]). A changed call starts a new file and leaves the old one as it was.
//!
//! # What is kept, and why it is not a setting
//!
//! [`CONFIG_NAME`] (on, and the folder) and [`STATE_NAME`] live beside the log they are about, so
//! every window on one data folder agrees, and a settings backup restored on another computer
//! does not start writing there. No path ever comes from a page: the shell's own folder dialog is
//! the one way to set it.
//!
//! ⚠️ Everything here but [`counters`] is disk work: never call it under the Engine lock.

use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::engine::{engine_lock, engine_try_lock, Engine};

/// Whether a copy is kept, and where. Written by the operator's own choice only.
pub const CONFIG_NAME: &str = "log-copy.json";
/// What this station has written, and how the last try went.
pub const STATE_NAME: &str = "log-copy-state.json";
/// Held while a copy is made or [`STATE_NAME`] changes: two windows share one data folder.
pub const LOCK_NAME: &str = "log-copy.lock";

/// How often a station that keeps a copy looks for a change.
pub const TICK: Duration = Duration::from_secs(5);
/// A copy is made once the log has been left alone this long…
pub const QUIET: Duration = Duration::from_secs(2 * 60);
/// …or this long after the first change it lacks, however busy the log is.
pub const LONGEST: Duration = Duration::from_secs(15 * 60);
/// At least this long between two tries, whether they worked or not.
pub const SPACING: Duration = Duration::from_secs(10 * 60);
/// How long a quit waits for a copy that is due. One it leaves unmade is made at the next start.
pub const AT_EXIT: Duration = Duration::from_secs(10);
/// How long Copy now waits for a copy another window is making.
pub const BUSY_WAIT: Duration = Duration::from_secs(20);

// ── what is kept ──────────────────────────────────────────────────────────────────────────────

/// The operator's choice.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub on: bool,
    pub folder: Option<PathBuf>,
}

/// Why a copy was not made, or a folder not taken: a word for the screen to put in the operator's
/// language.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Why {
    /// No folder has been picked.
    NoFolder,
    /// The folder is not there: unplugged, renamed, or its share is away.
    FolderGone,
    /// The folder is Nexus's own, or inside it.
    NexusFolder,
    /// The folder may not be written to.
    ReadOnly,
    /// The disk, or the quota, is full.
    Full,
    /// Another program holds the last copy open.
    Held,
    /// The logbook could not be read.
    LogUnread,
    /// Another window is making a copy.
    Busy,
    /// Anything else: the system's words say it.
    Other,
}

/// A copy, or a folder, refused: why, and the system's own words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Refused {
    pub why: Why,
    pub detail: String,
}

impl Refused {
    fn new(why: Why, detail: impl Into<String>) -> Refused {
        Refused {
            why,
            detail: detail.into(),
        }
    }
}

/// The last good copy.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Made {
    /// Unix seconds.
    pub at: u64,
    pub contacts: u64,
    pub path: PathBuf,
}

/// The newest try, when it failed. Gone once one works.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Failed {
    pub at: u64,
    pub why: Why,
    pub detail: String,
}

/// A copy set aside under a dated name because the log had become empty or much smaller.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Kept {
    pub at: u64,
    pub path: PathBuf,
    /// The contacts in the file set aside, and in the log that replaced it.
    pub had: u64,
    pub has: u64,
}

/// A file as this station wrote it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Written {
    path: PathBuf,
    len: u64,
    /// Its modification time as the folder gave it back, Unix nanoseconds.
    modified: u64,
    sha256: String,
    contacts: u64,
}

/// What [`STATE_NAME`] holds.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct State {
    /// This data folder's part of the file name.
    id: String,
    /// The log has changed since the last copy read it. On disk, so a crash leaves it owed.
    due: bool,
    /// When the last copy began to read the log, Unix milliseconds.
    read_at: u64,
    /// The store's own counters then ([`Backup::marks`]): how a start knows whether it moved.
    marks: Option<(u64, u64)>,
    last: Option<Made>,
    failed: Option<Failed>,
    kept: Option<Kept>,
    /// The newest version of each file written: one per call and folder.
    files: Vec<Written>,
    /// The version about to be renamed into place: known already if the process dies between the
    /// rename and the line that records it.
    pending: Option<Written>,
}

/// What Settings shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub on: bool,
    pub folder: Option<PathBuf>,
    pub last: Option<Made>,
    pub failed: Option<Failed>,
    pub kept: Option<Kept>,
}

/// The folders this works between.
#[derive(Debug, Clone)]
pub struct Places {
    /// The data folder: the log, and this module's own small files.
    pub data: PathBuf,
    /// Folders a copy may not go in, beside `data`: the settings' and the program's.
    pub refused: Vec<PathBuf>,
}

/// The log as a copy writes it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Backup {
    /// The whole file.
    pub text: String,
    pub contacts: u64,
    /// Changes still on their way to the store, so not in `text`: the copy stays due.
    pub saving: usize,
    /// The store's change counter and row count.
    pub marks: (u64, u64),
}

/// What a try came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Tried {
    /// The copy is off.
    Off,
    /// A copy that read the log since `since` is there already: another window made it.
    Covered,
    /// The log is copied, or the copy already holds exactly this. `behind`: some changes were
    /// still on their way to the store, so one is still owed.
    Copied { behind: bool },
    /// It is not, and the last copy is as it was.
    Refused(Refused),
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// The operator's choice as `data` keeps it: off where nothing was ever chosen. A file that
/// cannot be understood is off too, and the next choice writes it again.
pub fn config(data: &Path) -> Config {
    std::fs::read(data.join(CONFIG_NAME))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn set_config(data: &Path, c: &Config) -> Result<(), Refused> {
    serde_json::to_vec_pretty(c)
        .map_err(std::io::Error::other)
        .and_then(|b| crate::scp::write_atomic(&data.join(CONFIG_NAME), &b))
        .map_err(|e| Refused::new(Why::Other, format!("{CONFIG_NAME}: {e}")))
}

/// Turn the copy on or off. On needs a folder; off keeps it, for the next time.
pub fn set_on(places: &Places, on: bool) -> Result<(), Refused> {
    let mut c = config(&places.data);
    if on {
        let folder = c
            .folder
            .as_deref()
            .ok_or_else(|| Refused::new(Why::NoFolder, ""))?;
        check_folder(folder, places)?;
    }
    c.on = on;
    set_config(&places.data, &c)
}

/// Take `folder` for the copy, and turn it on. A refused folder changes nothing.
pub fn set_folder(places: &Places, folder: &Path) -> Result<(), Refused> {
    check_folder(folder, places)?;
    set_config(
        &places.data,
        &Config {
            on: true,
            folder: Some(folder.to_path_buf()),
        },
    )
}

/// What Settings shows. Takes no lock: a copy stuck on a share that is away cannot hold it.
pub fn view(data: &Path) -> View {
    let c = config(data);
    let s = read_state(data);
    View {
        on: c.on,
        folder: c.folder,
        last: s.last,
        failed: s.failed,
        kept: s.kept,
    }
}

/// A state that cannot be read is a new one: a new id, so nothing written before is touched.
fn read_state(data: &Path) -> State {
    std::fs::read(data.join(STATE_NAME))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn write_state(data: &Path, s: &State) -> Result<(), Refused> {
    serde_json::to_vec_pretty(s)
        .map_err(std::io::Error::other)
        .and_then(|b| crate::scp::write_atomic(&data.join(STATE_NAME), &b))
        .map_err(|e| Refused::new(Why::Other, format!("{STATE_NAME}: {e}")))
}

/// [`LOCK_NAME`], held until dropped, or `None` when another holds it past `wait`.
fn lock(data: &Path, wait: Duration) -> Result<Option<std::fs::File>, Refused> {
    let other = |e: std::io::Error| Refused::new(Why::Other, format!("{LOCK_NAME}: {e}"));
    let file = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(data.join(LOCK_NAME))
        .map_err(other)?;
    let start = Instant::now();
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(Some(file)),
            Err(std::fs::TryLockError::WouldBlock) if start.elapsed() < wait => {
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(std::fs::TryLockError::WouldBlock) => return Ok(None),
            // A data folder on a share that keeps no locks: the write is whole either way.
            Err(std::fs::TryLockError::Error(e)) if e.kind() == std::io::ErrorKind::Unsupported => {
                return Ok(Some(file))
            }
            Err(std::fs::TryLockError::Error(e)) => return Err(other(e)),
        }
    }
}

// ── the copy ──────────────────────────────────────────────────────────────────────────────────

/// May a copy go in `folder`? It must be there, and not be Nexus's own or inside it: compared as
/// the disk names them, so a link or another spelling of the data folder is still it.
pub fn check_folder(folder: &Path, places: &Places) -> Result<(), Refused> {
    let gone = |e: String| Refused::new(Why::FolderGone, e);
    let real = folder.canonicalize().map_err(|e| gone(e.to_string()))?;
    if !real.is_dir() {
        return Err(gone(String::new()));
    }
    let own = std::iter::once(&places.data)
        .chain(&places.refused)
        .filter_map(|p| p.canonicalize().ok())
        .any(|p| real.starts_with(p));
    if own {
        return Err(Refused::new(Why::NexusFolder, ""));
    }
    Ok(())
}

/// The copy's name: `Nexus log W9XYZ 3f9a1c.adi`. A call's `/` is a `-`, as is anything else a
/// file name cannot hold on some system.
pub fn file_name(call: &str, id: &str) -> String {
    let call: String = call
        .trim()
        .to_uppercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    if call.is_empty() {
        format!("Nexus log {id}.adi")
    } else {
        format!("Nexus log {call} {id}.adi")
    }
}

/// A new id: six hex digits, from the number a history run is named by.
fn new_id() -> String {
    let run = crate::loghistory::new_run();
    crate::fdevent::sha256_hex(&run)[..6].to_string()
}

/// Is a log of `now` contacts too small to replace a copy of `before` without keeping it? Empty,
/// or more than a tenth fewer.
pub fn much_smaller(now: u64, before: u64) -> bool {
    before > 0 && (now == 0 || now.saturating_mul(10) < before.saturating_mul(9))
}

/// `path` with `suffix` after its whole name.
fn beside(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// A name for the copy at `path` set aside at `at`, that nothing has yet.
fn kept_name(path: &Path, at: u64) -> PathBuf {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let when = tempo_core::logbook::query::fmt_utc(at).replace([':', 'Z'], "");
    (1..)
        .map(|n| match n {
            1 => path.with_file_name(format!("{stem} kept {when}.adi")),
            n => path.with_file_name(format!("{stem} kept {when} ({n}).adi")),
        })
        .find(|p| {
            p.symlink_metadata()
                .is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
        })
        .unwrap_or_else(|| beside(path, " kept"))
}

fn stamp(path: &Path) -> std::io::Result<(u64, u64)> {
    let m = std::fs::metadata(path)?;
    let modified = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos() as u64);
    Ok((m.len(), modified))
}

/// What stands at a copy's name.
enum There {
    Nothing,
    /// The file this station wrote, unchanged.
    Ours(Written),
    /// A file this station cannot account for.
    Unknown,
}

/// What stands at `path`: by length and time, and by content where only the time moved (a sync
/// program may set it).
fn there(s: &State, path: &Path) -> std::io::Result<There> {
    let (len, modified) = match stamp(path) {
        Ok(found) => found,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(There::Nothing),
        Err(e) => return Err(e),
    };
    let known: Vec<&Written> = s
        .files
        .iter()
        .chain(&s.pending)
        .filter(|w| w.path == path && w.len == len)
        .collect();
    if let Some(w) = known.iter().find(|w| w.modified == modified) {
        return Ok(There::Ours((*w).clone()));
    }
    if known.is_empty() {
        return Ok(There::Unknown);
    }
    let sha = crate::fdevent::sha256_hex(&String::from_utf8_lossy(&std::fs::read(path)?));
    Ok(match known.iter().find(|w| w.sha256 == sha) {
        Some(w) => There::Ours((*w).clone()),
        None => There::Unknown,
    })
}

/// A disk's refusal, sorted for the screen.
fn sorted(e: std::io::Error) -> Refused {
    use std::io::ErrorKind as K;
    // Windows: another program has the file open and shares neither its name nor its bytes.
    let held = cfg!(windows) && matches!(e.raw_os_error(), Some(32 | 33));
    let why = match e.kind() {
        _ if held => Why::Held,
        K::ResourceBusy => Why::Held,
        K::NotFound | K::NotADirectory => Why::FolderGone,
        K::PermissionDenied | K::ReadOnlyFilesystem => Why::ReadOnly,
        K::StorageFull | K::QuotaExceeded => Why::Full,
        _ => Why::Other,
    };
    Refused::new(why, e.to_string())
}

/// [`sorted`], for a rename over or of the last copy. The temporary file beside it has just been
/// written, so the folder takes files: a refusal here is about the copy itself, which on Windows
/// is another program holding it (it answers "access denied" as often as "in use").
fn sorted_rename(e: std::io::Error) -> Refused {
    let denied = cfg!(windows) && e.kind() == std::io::ErrorKind::PermissionDenied;
    let r = sorted(e);
    if denied {
        Refused::new(Why::Held, r.detail)
    } else {
        r
    }
}

/// Make a copy of the log `read` gives, if the copy is on, waiting `wait` for another window's.
/// `since`: when the change it is for was seen (Unix milliseconds) — a copy that read the log
/// after it, made by another window meanwhile, answers for this one. `None` copies whatever.
///
/// How it went is kept for the screen ([`view`]), and whether one is still owed for the next start.
pub fn copy(
    places: &Places,
    call: &str,
    since: Option<u64>,
    wait: Duration,
    read: impl FnOnce() -> Result<Backup, String>,
) -> Tried {
    let c = config(&places.data);
    if !c.on {
        return Tried::Off;
    }
    let held = match lock(&places.data, wait) {
        Ok(Some(held)) => held,
        Ok(None) => return Tried::Refused(Refused::new(Why::Busy, "")),
        Err(r) => return Tried::Refused(r),
    };
    let mut s = read_state(&places.data);
    if since.is_some_and(|t| !s.due && s.read_at >= t) {
        return Tried::Covered;
    }
    let began = now_ms();
    s.due = true;
    let made = c
        .folder
        .as_deref()
        .ok_or_else(|| Refused::new(Why::NoFolder, ""))
        .and_then(|folder| write_copy(places, folder, call, began / 1000, &mut s, read));
    let tried = match made {
        Ok((made, saving, marks)) => {
            s.last = Some(made);
            s.failed = None;
            s.due = saving > 0;
            s.read_at = began;
            s.marks = Some(marks);
            Tried::Copied { behind: s.due }
        }
        Err(r) => {
            // Once per reason: a folder away for a week is one line, not a thousand.
            if s.failed.as_ref().is_none_or(|f| f.why != r.why) {
                tempo_core::applog::warn(
                    "logbook",
                    &format!("the log was not copied: {:?} {}", r.why, r.detail),
                );
            }
            s.failed = Some(Failed {
                at: began / 1000,
                why: r.why,
                detail: r.detail.clone(),
            });
            Tried::Refused(r)
        }
    };
    if let Err(r) = write_state(&places.data, &s) {
        tempo_core::applog::warn("logbook", &format!("the log copy's record: {}", r.detail));
    }
    drop(held);
    tried
}

/// The copy itself: see the module header for the order and why it is this one.
fn write_copy(
    places: &Places,
    folder: &Path,
    call: &str,
    at: u64,
    s: &mut State,
    read: impl FnOnce() -> Result<Backup, String>,
) -> Result<(Made, usize, (u64, u64)), Refused> {
    check_folder(folder, places)?;
    if s.id.is_empty() {
        s.id = new_id();
    }
    let mut path = folder.join(file_name(call, &s.id));
    loop {
        match there(s, &path).map_err(sorted)? {
            There::Nothing => break,
            There::Ours(w) => {
                // Also when only the unfinished record of a killed run knows it: this copy's own
                // record is about to take that one's place.
                s.files.retain(|f| f.path != path);
                s.files.push(w);
                break;
            }
            There::Unknown => {
                s.id = new_id();
                path = folder.join(file_name(call, &s.id));
            }
        }
    }

    // The folder first, the log after: one that takes no file costs no read of the log.
    let tmp = beside(&path, ".tmp");
    let file = std::fs::File::create(&tmp).map_err(sorted)?;
    let done = finish_copy(&path, &tmp, file, at, s, places, read);
    if done.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    done
}

fn finish_copy(
    path: &Path,
    tmp: &Path,
    mut file: std::fs::File,
    at: u64,
    s: &mut State,
    places: &Places,
    read: impl FnOnce() -> Result<Backup, String>,
) -> Result<(Made, usize, (u64, u64)), Refused> {
    let b = read().map_err(|e| Refused::new(Why::LogUnread, e))?;
    let sha256 = crate::fdevent::sha256_hex(&b.text);
    let answer = (
        Made {
            at,
            contacts: b.contacts,
            path: path.to_path_buf(),
        },
        b.saving,
        b.marks,
    );
    if matches!(there(s, path).map_err(sorted)?, There::Ours(w) if w.sha256 == sha256) {
        // The copy is this log already: nothing for a sync program to send again.
        drop(file);
        std::fs::remove_file(tmp).map_err(sorted)?;
        return Ok(answer);
    }
    file.write_all(b.text.as_bytes()).map_err(sorted)?;
    file.sync_all().map_err(sorted)?;
    drop(file);
    let (len, modified) = stamp(tmp).map_err(sorted)?;
    if len != b.text.len() as u64 {
        return Err(Refused::new(
            Why::Other,
            format!("{len} of {} bytes were written", b.text.len()),
        ));
    }
    let new = Written {
        path: path.to_path_buf(),
        len,
        modified,
        sha256,
        contacts: b.contacts,
    };
    s.pending = Some(new.clone());
    write_state(&places.data, s)?;

    // Asked again, now: the read above took a while, and a sync program may have been here.
    let old = match there(s, path).map_err(sorted)? {
        There::Nothing => None,
        There::Ours(w) => Some(w),
        There::Unknown => {
            return Err(Refused::new(Why::Held, "the last copy changed meanwhile"));
        }
    };
    let set_aside = match old {
        Some(w) if much_smaller(b.contacts, w.contacts) => {
            let kept = kept_name(path, at);
            std::fs::rename(path, &kept).map_err(sorted_rename)?;
            Some(Kept {
                at,
                path: kept,
                had: w.contacts,
                has: b.contacts,
            })
        }
        _ => None,
    };
    if let Err(e) = std::fs::rename(tmp, path) {
        if let Some(k) = &set_aside {
            let _ = std::fs::rename(&k.path, path);
        }
        return Err(sorted_rename(e));
    }
    // The rename itself on disk, where a folder can be flushed. Best effort: the file is whole.
    #[cfg(unix)]
    if let Some(dir) = path.parent() {
        let _ = std::fs::File::open(dir).and_then(|d| d.sync_all());
    }
    if let Some(kept) = set_aside {
        tempo_core::applog::warn(
            "logbook",
            &format!(
                "the log has {} contacts and its copy had {}: that copy is kept as {}",
                kept.has,
                kept.had,
                kept.path.display()
            ),
        );
        s.kept = Some(kept);
    }
    s.files.retain(|w| w.path != path);
    s.files.push(new);
    s.pending = None;
    Ok(answer)
}

// ── when ──────────────────────────────────────────────────────────────────────────────────────

/// When a copy is due, from the changes seen and the tries made.
#[derive(Debug, Default)]
pub struct Clock {
    first: Option<Instant>,
    last: Option<Instant>,
    /// Owed with nothing to wait for but the spacing: a try that failed, or a start that found one.
    owed: bool,
    tried: Option<Instant>,
}

impl Clock {
    /// The log changed at `now`.
    pub fn changed(&mut self, now: Instant) {
        self.first.get_or_insert(now);
        self.last = Some(now);
    }

    pub fn owe(&mut self) {
        self.owed = true;
    }

    pub fn due(&self, now: Instant) -> bool {
        let past = |t: Option<Instant>, d: Duration| t.is_some_and(|t| now - t >= d);
        let spaced = self.tried.is_none_or(|t| now - t >= SPACING);
        spaced && (self.owed || past(self.last, QUIET) || past(self.first, LONGEST))
    }

    /// A try begins at `now`, for every change seen so far.
    pub fn trying(&mut self, now: Instant) {
        *self = Clock {
            tried: Some(now),
            ..Clock::default()
        };
    }
}

/// The two counters that move when the log changes: this window's changes and other windows'.
/// `None` when the Engine is busy — this only tries for its lock, so nothing ever waits on it.
pub fn counters(engine: &Mutex<Engine>) -> Option<(u64, u64)> {
    let writer = match engine_try_lock(engine) {
        Ok(e) => e.log_store_writer(),
        Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner().log_store_writer(),
        Err(std::sync::TryLockError::WouldBlock) => return None,
    };
    Some((writer.submitted_rev(), writer.foreign_commits()))
}

/// The store's own counters, which a restart does not reset ([`Backup::marks`]).
fn marks(engine: &Mutex<Engine>) -> Option<(u64, u64)> {
    let reads = engine_lock(engine).log_store_reads();
    reads
        .read(crate::logstore::READ_WAIT, |db| {
            Ok((db.index_seq()?, db.row_count()?))
        })
        .ok()
        .map(|(m, _)| m)
}

/// The log as `engine` holds it, for [`copy`], and the call it is kept under. Handles under the
/// lock; the log itself is read by the closure, with it released.
fn source(engine: &Mutex<Engine>) -> (String, impl FnOnce() -> Result<Backup, String> + '_) {
    let (call, from) = {
        let e = engine_lock(engine);
        (
            e.settings().mycall.clone(),
            crate::logexport::Source::of(&e),
        )
    };
    let read = move || {
        // Before the log: a change between the two is copied again, never missed.
        let marks = marks(engine).unwrap_or_default();
        let (file, contacts) = crate::logexport::export_backup(&from)?;
        Ok(Backup {
            text: file.text,
            contacts,
            saving: file.saving,
            marks,
        })
    };
    (call, read)
}

/// Copy the log `engine` holds now, whatever is due: Copy now, a folder just picked.
pub fn copy_now(places: &Places, engine: &Mutex<Engine>) -> Tried {
    let (call, read) = source(engine);
    copy(places, &call, None, BUSY_WAIT, read)
}

/// One window's look-out for changes, [`TICK`] by [`TICK`].
#[derive(Debug, Default)]
pub struct Lookout {
    seen: Option<(u64, u64)>,
    clock: Clock,
    /// When the oldest change not copied was seen, Unix milliseconds.
    since: Option<u64>,
    /// The change is marked on disk ([`State::due`]).
    marked: bool,
}

impl Lookout {
    /// One look at `now`. `false`: the copy is off, and there is nothing more to look for.
    pub fn look(&mut self, places: &Places, engine: &Mutex<Engine>, now: Instant) -> bool {
        if !config(&places.data).on {
            return false;
        }
        let Some(counted) = counters(engine) else {
            return true;
        };
        match self.seen {
            None => {
                // The first look: what an earlier run, or a build without this, left uncopied.
                let s = read_state(&places.data);
                if s.due || s.marks.is_none() || marks(engine) != s.marks {
                    self.clock.owe();
                }
            }
            Some(seen) if seen != counted => {
                self.clock.changed(now);
                self.since.get_or_insert_with(now_ms);
                self.marked = false;
            }
            Some(_) => {}
        }
        self.seen = Some(counted);
        if self.since.is_some() && !self.marked {
            self.marked = mark_due(&places.data);
        }
        if self.clock.due(now) {
            self.clock.trying(now);
            let (call, read) = source(engine);
            match copy(places, &call, self.since, Duration::ZERO, read) {
                Tried::Refused(_) | Tried::Copied { behind: true } => self.clock.owe(),
                Tried::Off | Tried::Covered | Tried::Copied { .. } => self.since = None,
            }
        }
        true
    }
}

/// Mark the log changed since its copy, on disk. `false` when another window holds the record.
fn mark_due(data: &Path) -> bool {
    let Ok(Some(_held)) = lock(data, Duration::ZERO) else {
        return false;
    };
    let mut s = read_state(data);
    if s.due {
        return true;
    }
    s.due = true;
    write_state(data, &s).is_ok()
}

/// The quit's copy, if one is due, waited for at most `cap`: a share that has gone away must not
/// hold an exit. One not made stays marked due. Call it once the logbook is saved.
///
/// `counted` is what the look-out last saw ([`Lookout::seen`]): a change since then is due too.
pub fn at_exit(
    places: &Places,
    engine: &std::sync::Arc<Mutex<Engine>>,
    counted: Option<(u64, u64)>,
    cap: Duration,
) {
    if !config(&places.data).on {
        return;
    }
    let (places, engine) = (places.clone(), std::sync::Arc::clone(engine));
    let (tx, done) = std::sync::mpsc::channel();
    let spawned = std::thread::Builder::new()
        .name("nexus-log-copy-exit".into())
        .spawn(move || {
            if read_state(&places.data).due || counters(&engine) != counted {
                mark_due(&places.data);
                let (call, read) = source(&engine);
                copy(&places, &call, None, cap, read);
            }
            let _ = tx.send(());
        });
    if spawned.is_ok() && done.recv_timeout(cap).is_err() {
        tempo_core::applog::warn(
            "logbook",
            "the log's copy was not finished when Nexus quit; the next start makes it",
        );
    }
}

impl Lookout {
    /// The counters at the last look.
    pub fn seen(&self) -> Option<(u64, u64)> {
        self.seen
    }
}

#[cfg(test)]
mod tests;
