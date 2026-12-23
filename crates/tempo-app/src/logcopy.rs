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
//! - **On stays on.** Only a choice that was read, and says off, ends the look-out: one that
//!   cannot be read is asked for again. The choice is the data folder's, so a window finds out
//!   that another turned the copy on ([`Window::look_out`]). A refusal the record could not take
//!   is held in memory for the screen ([`UNRECORDED`]).
//! - **A copy is whole or it is not there.** It is written beside the last one, flushed, checked,
//!   and renamed over it. Whatever goes wrong — a full disk, a folder gone or read-only, the file
//!   held open by another program — the last copy stays and the reason is kept for the screen.
//!   A folder that is gone is never created: an unplugged drive must not become a folder on the
//!   disk it was mounted on. One whose empty mount point stays behind cannot be told from an
//!   emptied folder, so the copy is made there and the screen says the earlier one was missing
//!   ([`Missing`]).
//! - **A good copy is never replaced by an empty or much smaller log** ([`much_smaller`]). The
//!   copy is first renamed to a dated name, and the screen says so. Every such file stays:
//!   nothing here deletes a copy. What this module removes is its own unfinished files, by the
//!   names it drew and recorded before it made them ([`State::unfinished`]).
//! - **A file Nexus does not know is never replaced.** [`State::files`] holds what each file was
//!   when this station wrote it ([`Written`]). A file under our name that is not that one — a data
//!   folder cloned to another computer, a file restored or edited — is left alone, and the station
//!   takes a new id, so a new name. A link is never ours, wherever it leads, and nothing is
//!   written through one: the unfinished file is only ever a new one ([`create`]). The folder
//!   itself may be a link: that is the operator's choice.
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

use std::collections::BTreeMap;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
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

/// The last copy was not in its folder when the next one was made: deleted, or a drive or share
/// that was not there behind its empty mount point.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Missing {
    pub at: u64,
    pub path: PathBuf,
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
    missing: Option<Missing>,
    /// The newest version of each file written: one per call and folder.
    files: Vec<Written>,
    /// The version about to be renamed into place: known already if the process dies between the
    /// rename and the line that records it.
    pending: Option<Written>,
    /// Unfinished files begun and not known to be gone, oldest first: each name is drawn at random
    /// and recorded before the file is made, so one a crash leaves behind is known to be ours.
    unfinished: Vec<PathBuf>,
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
    /// In the folder chosen now only: a warning about another folder is no use there.
    pub missing: Option<Missing>,
    /// Changes the logbook refused, which this window holds in memory and no copy has.
    pub held: usize,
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
    /// It is not, and the last copy is as it was; or it is, and its record could not be kept.
    Refused(Refused),
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// The operator's choice as `data` keeps it: off where nothing was ever chosen. A file that
/// cannot be understood is off too, and the next choice writes it again. One that is there and
/// cannot be read is an error, never "off".
pub fn config(data: &Path) -> Result<Config, Refused> {
    match std::fs::read(data.join(CONFIG_NAME)) {
        Ok(b) => Ok(serde_json::from_slice(&b).unwrap_or_default()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Config::default()),
        Err(e) => Err(Refused::new(Why::Other, format!("{CONFIG_NAME}: {e}"))),
    }
}

/// Is the copy known to be off?
fn is_off(data: &Path) -> bool {
    config(data).is_ok_and(|c| !c.on)
}

fn set_config(data: &Path, c: &Config) -> Result<(), Refused> {
    serde_json::to_vec_pretty(c)
        .map_err(std::io::Error::other)
        .and_then(|b| crate::scp::write_atomic(&data.join(CONFIG_NAME), &b))
        .map_err(|e| Refused::new(Why::Other, format!("{CONFIG_NAME}: {e}")))
}

/// Turn the copy on or off. On needs a folder; off keeps it, for the next time.
pub fn set_on(places: &Places, on: bool) -> Result<(), Refused> {
    let mut c = config(&places.data)?;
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
pub fn view(data: &Path) -> Result<View, Refused> {
    let c = config(data)?;
    let s = read_state(data);
    let unrecorded = unrecorded()
        .get(data)
        // Another window's copy since then answers for it.
        .filter(|f| s.last.as_ref().is_none_or(|l| l.at <= f.at))
        .cloned();
    Ok(View {
        on: c.on,
        failed: unrecorded.or(s.failed),
        last: s.last,
        kept: s.kept,
        missing: s.missing.filter(|m| m.path.parent() == c.folder.as_deref()),
        folder: c.folder,
        held: 0,
    })
}

/// The newest try's refusal where [`STATE_NAME`] could not take it, by data folder: the screen
/// still says it ([`view`]). Gone once a try is recorded.
static UNRECORDED: Mutex<BTreeMap<PathBuf, Failed>> = Mutex::new(BTreeMap::new());

fn unrecorded() -> std::sync::MutexGuard<'static, BTreeMap<PathBuf, Failed>> {
    UNRECORDED.lock().unwrap_or_else(PoisonError::into_inner)
}

/// `r`, refused at `at` (Unix seconds), held for the screen because the record cannot take it.
fn refused_unrecorded(data: &Path, at: u64, r: Refused) -> Tried {
    warn_once(data, None, &r);
    let failed = Failed {
        at,
        why: r.why,
        detail: r.detail.clone(),
    };
    unrecorded().insert(data.to_path_buf(), failed);
    Tried::Refused(r)
}

/// Once per reason: a folder away for a week is one line in the diagnostic log, not a thousand.
fn warn_once(data: &Path, recorded: Option<&Failed>, r: &Refused) {
    let said = |f: Option<&Failed>| f.is_some_and(|f| f.why == r.why);
    if !said(recorded) && !said(unrecorded().get(data)) {
        tempo_core::applog::warn(
            "logbook",
            &format!("the log was not copied: {:?} {}", r.why, r.detail),
        );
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

/// A lock held. Given back by name when dropped: closing the file is not enough while a program that
/// another thread is just starting still has a copy of it.
#[derive(Debug)]
struct Held(std::fs::File);

impl Drop for Held {
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

/// [`LOCK_NAME`], held until dropped, or `None` when another holds it past `wait`.
fn lock(data: &Path, wait: Duration) -> Result<Option<Held>, Refused> {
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
            Ok(()) => return Ok(Some(Held(file))),
            Err(std::fs::TryLockError::WouldBlock) if start.elapsed() < wait => {
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(std::fs::TryLockError::WouldBlock) => return Ok(None),
            // A data folder on a share that keeps no locks: the write is whole either way.
            Err(std::fs::TryLockError::Error(e)) if e.kind() == std::io::ErrorKind::Unsupported => {
                return Ok(Some(Held(file)))
            }
            Err(std::fs::TryLockError::Error(e)) => return Err(other(e)),
        }
    }
}

// ── the copy ──────────────────────────────────────────────────────────────────────────────────

/// May a copy go in `folder`? It must be there, and not be Nexus's own or inside it: compared as
/// the disk names them, so a link or another spelling of the data folder is still it.
pub fn check_folder(folder: &Path, places: &Places) -> Result<(), Refused> {
    check_folder_by(folder, places, |p| p.canonicalize())
}

/// [`check_folder`], with what asks the disk for a path's own name. Some virtual drives on Windows
/// cannot say it and work otherwise: a folder there is compared as it is spelled.
fn check_folder_by(
    folder: &Path,
    places: &Places,
    resolve: impl Fn(&Path) -> std::io::Result<PathBuf>,
) -> Result<(), Refused> {
    let real = match resolve(folder) {
        Ok(real) => real,
        Err(_) if folder.is_dir() => folder.to_path_buf(),
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => return Err(sorted(e)),
        Err(e) => return Err(Refused::new(Why::FolderGone, e.to_string())),
    };
    if !real.is_dir() {
        return Err(Refused::new(Why::FolderGone, ""));
    }
    let real = spelled(&real);
    let own = std::iter::once(&places.data)
        .chain(&places.refused)
        .flat_map(|p| [resolve(p).ok(), Some(p.clone())])
        .flatten()
        .any(|p| real.starts_with(spelled(&p)));
    if own {
        return Err(Refused::new(Why::NexusFolder, ""));
    }
    Ok(())
}

/// `p` in the one spelling two paths can be compared in: whole, and on Windows, where letter case
/// does not count, in lower case and without the mark a resolved path begins with.
fn spelled(p: &Path) -> PathBuf {
    let whole = std::path::absolute(p).unwrap_or_else(|_| p.to_path_buf());
    if !cfg!(windows) {
        return whole;
    }
    let s = whole.to_string_lossy().to_lowercase();
    PathBuf::from(match s.strip_prefix(r"\\?\unc\") {
        Some(share) => format!(r"\\{share}"),
        None => s.strip_prefix(r"\\?\").unwrap_or(&s).to_string(),
    })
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

/// The length and time of the file at `path`, or `None` where something else stands there: a link is
/// not followed.
fn stamp(path: &Path) -> std::io::Result<Option<(u64, u64)>> {
    let m = std::fs::symlink_metadata(path)?;
    if !m.is_file() {
        return Ok(None);
    }
    let modified = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos() as u64);
    Ok(Some((m.len(), modified)))
}

/// What stands at a copy's name.
enum There {
    Nothing,
    /// The file this station wrote, unchanged.
    Ours(Written),
    /// A file this station cannot account for, or no file: a link, a folder.
    Unknown,
}

/// What stands at `path`: by length and time, and by content where only the time moved (a sync
/// program may set it).
fn there(s: &State, path: &Path) -> std::io::Result<There> {
    let (len, modified) = match stamp(path) {
        Ok(Some(found)) => found,
        Ok(None) => return Ok(There::Unknown),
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

/// How many [`State::unfinished`] names are kept. One whose file is on a drive that is away stays
/// listed until the drive is back, so the list needs an end.
const UNFINISHED_KEPT: usize = 32;

/// A name for the unfinished copy that becomes `path`: beside it, and not to be guessed.
fn unfinished_name(path: &Path) -> PathBuf {
    let drawn = crate::fdevent::sha256_hex(&crate::loghistory::new_run());
    beside(path, &format!(".{}.tmp", &drawn[..16]))
}

/// How many unfinished files that cannot be removed may stand in a folder before no more is made. A
/// few, not one: a scanner may hold a file for a moment.
const LEFT_STANDING: usize = 3;

/// Is `p` a name [`unfinished_name`] draws? No other is ever removed, whatever the record says.
fn drawn_here(p: &Path) -> bool {
    p.file_name()
        .and_then(|n| n.to_str())
        .filter(|n| n.starts_with("Nexus log "))
        .and_then(|n| n.strip_suffix(".tmp"))
        .and_then(|n| n.rsplit_once('.'))
        .is_some_and(|(copy, drawn)| {
            let hex = |c: char| matches!(c, '0'..='9' | 'a'..='f');
            copy.ends_with(".adi") && drawn.len() == 16 && drawn.chars().all(hex)
        })
}

/// Names for the unfinished copy that becomes `path`, once [`clear_unfinished`] has been through its
/// folder: a recorded one that nothing has, as a kill leaves it, before new ones.
fn unfinished_names(s: &State, path: &Path) -> Vec<PathBuf> {
    let free = |p: &&PathBuf| {
        let nothing = |e: std::io::Error| e.kind() == std::io::ErrorKind::NotFound;
        p.parent() == path.parent() && p.symlink_metadata().is_err_and(nothing)
    };
    let again = s.unfinished.iter().find(free).cloned();
    let new = std::iter::repeat_with(|| unfinished_name(path)).take(3);
    again.into_iter().chain(new).collect()
}

fn remove(p: &Path) -> std::io::Result<()> {
    #[cfg(test)]
    if let Some(e) = tests::refuses_to_let_go(p) {
        return Err(e);
    }
    std::fs::remove_file(p)
}

fn rename(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(test)]
    if let Some(e) = tests::refuses_to_let_go(from) {
        return Err(e);
    }
    std::fs::rename(from, to)
}

/// A new file at `tmp`. Whatever stands there already, a link that leads nowhere included, is left
/// as it is and answered with "already exists".
fn create(tmp: &Path) -> std::io::Result<std::fs::File> {
    #[cfg(test)]
    if let Some(answer) = tests::create_answer(tmp) {
        return answer;
    }
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(tmp)
}

/// Begin the unfinished copy, under the first of `names` that nothing has, recorded before it is
/// made.
fn begin(
    data: &Path,
    s: &mut State,
    names: impl Iterator<Item = PathBuf>,
) -> Result<(PathBuf, std::fs::File), Refused> {
    let mut taken = Refused::new(Why::Other, "");
    for tmp in names {
        let again = s.unfinished.contains(&tmp);
        if !again {
            let over = (s.unfinished.len() + 1).saturating_sub(UNFINISHED_KEPT);
            s.unfinished.drain(..over);
            s.unfinished.push(tmp.clone());
            write_state(data, s)?;
        }
        match create(&tmp) {
            Ok(file) => return Ok((tmp, file)),
            Err(e) => {
                // Not made by us, so not ours to remove.
                if !again {
                    s.unfinished.pop();
                }
                let exists = e.kind() == std::io::ErrorKind::AlreadyExists;
                taken = sorted(e);
                if !exists {
                    break;
                }
            }
        }
    }
    Err(taken)
}

/// Remove this station's unfinished files from `folder`. One that is not there stays listed: its
/// drive may be away. Anything else than a plain file under a name drawn here is not ours: it is left,
/// and forgotten. The answer: how many could not be removed, and why the last could not.
fn clear_unfinished(s: &mut State, folder: &Path) -> (usize, Option<std::io::Error>) {
    let (mut standing, mut reason) = (0, None);
    s.unfinished.retain(|p| {
        if !drawn_here(p) {
            return false;
        }
        if p.parent() != Some(folder) {
            return true;
        }
        match p.symlink_metadata() {
            Ok(m) if m.is_file() => match remove(p) {
                Ok(()) => false,
                Err(e) => {
                    standing += 1;
                    reason = Some(e);
                    true
                }
            },
            Ok(_) => false,
            Err(_) => true,
        }
    });
    (standing, reason)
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

/// The copy's bytes to the disk, as far as the disk can. On a Mac the full flush is one that a
/// network volume may not know; the ordinary flush is then what there is, and a volume without that
/// one either has no more to give: the length is checked after this, and the rename is still whole.
/// Any other refusal is a write that failed.
fn flush(file: &std::fs::File) -> std::io::Result<()> {
    match full_flush(file) {
        Err(e) if unsupported(&e) => match plain_flush(file) {
            Err(e) if unsupported(&e) => Ok(()),
            answer => answer,
        },
        answer => answer,
    }
}

/// "Not supported". macOS has two numbers for it, and the standard library sorts only the other.
fn unsupported(e: &std::io::Error) -> bool {
    const APPLE_ENOTSUP: i32 = 45;
    e.kind() == std::io::ErrorKind::Unsupported
        || (cfg!(target_vendor = "apple") && e.raw_os_error() == Some(APPLE_ENOTSUP))
}

fn full_flush(file: &std::fs::File) -> std::io::Result<()> {
    #[cfg(test)]
    if let Some(answer) = tests::flush_answer() {
        return answer;
    }
    file.sync_all()
}

/// The ordinary flush where [`full_flush`] is a stronger one; elsewhere they are the same, and it
/// has already been refused.
fn plain_flush(file: &std::fs::File) -> std::io::Result<()> {
    #[cfg(test)]
    if let Some(answer) = tests::flush_answer() {
        return answer;
    }
    #[cfg(target_vendor = "apple")]
    {
        use std::os::fd::AsRawFd as _;
        extern "C" {
            fn fsync(fd: std::ffi::c_int) -> std::ffi::c_int;
        }
        loop {
            // SAFETY: `fsync` takes a descriptor and touches no memory; `file` keeps it open.
            if unsafe { fsync(file.as_raw_fd()) } == 0 {
                return Ok(());
            }
            let e = std::io::Error::last_os_error();
            if e.kind() != std::io::ErrorKind::Interrupted {
                return Err(e);
            }
        }
    }
    #[cfg(not(target_vendor = "apple"))]
    {
        let _ = file;
        Ok(())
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
    let c = match config(&places.data) {
        Ok(c) if c.on => c,
        Ok(_) => return Tried::Off,
        Err(r) => return Tried::Refused(r),
    };
    let began = now_ms();
    let held = match lock(&places.data, wait) {
        Ok(Some(held)) => held,
        Ok(None) => return Tried::Refused(Refused::new(Why::Busy, "")),
        Err(r) => return refused_unrecorded(&places.data, began / 1000, r),
    };
    let mut s = read_state(&places.data);
    if since.is_some_and(|t| !s.due && s.read_at >= t) {
        unrecorded().remove(&places.data);
        return Tried::Covered;
    }
    let began = now_ms();
    s.due = true;
    let made = c
        .folder
        .as_deref()
        .ok_or_else(|| Refused::new(Why::NoFolder, ""))
        .and_then(|folder| {
            write_copy(places, folder, call, began / 1000, &mut s, read).map_err(|r| {
                // A name inside the folder that was not there is not the folder gone.
                let there = r.why == Why::FolderGone && folder.is_dir();
                Refused {
                    why: if there { Why::Other } else { r.why },
                    ..r
                }
            })
        });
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
            warn_once(&places.data, s.failed.as_ref(), &r);
            s.failed = Some(Failed {
                at: began / 1000,
                why: r.why,
                detail: r.detail.clone(),
            });
            Tried::Refused(r)
        }
    };
    let tried = match write_state(&places.data, &s) {
        Ok(()) => {
            unrecorded().remove(&places.data);
            tried
        }
        // A copy whose record is lost is a failed one too: the screen would show the one before.
        Err(lost) => {
            let r = match tried {
                Tried::Refused(r) => r,
                _ => lost,
            };
            refused_unrecorded(&places.data, began / 1000, r)
        }
    };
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
    // First: what a crash left may be the room this copy needs.
    if let (LEFT_STANDING.., Some(e)) = clear_unfinished(s, folder) {
        // A folder that takes files and lets none go would gain one more at every try.
        return Err(sorted(e));
    }
    if s.id.is_empty() {
        s.id = new_id();
    }
    let mut path = folder.join(file_name(call, &s.id));
    let mut missing = false;
    loop {
        match there(s, &path).map_err(sorted)? {
            There::Nothing => {
                missing = s.files.iter().any(|f| f.path == path);
                break;
            }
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
    let names = unfinished_names(s, &path);
    let before = s.unfinished.clone();
    let (tmp, file) = begin(&places.data, s, names.into_iter())?;
    let done = finish_copy(&path, &tmp, file, at, s, places, read);
    // Whatever was not renamed into place.
    clear_unfinished(s, folder);
    if before.contains(&tmp) {
        // A name used again may be that of a file on a drive that is away, too: it stays listed.
        if !s.unfinished.contains(&tmp) {
            s.unfinished.push(tmp);
        }
    } else if done.is_ok() && tmp.symlink_metadata().is_err() {
        s.unfinished.retain(|p| *p != tmp);
    }
    if done.is_ok() && missing {
        tempo_core::applog::warn(
            "logbook",
            &format!("the log's last copy was not there: {}", path.display()),
        );
        s.missing = Some(Missing { at, path });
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
        return Ok(answer);
    }
    file.write_all(b.text.as_bytes()).map_err(sorted)?;
    flush(&file).map_err(sorted)?;
    drop(file);
    let Some((len, modified)) = stamp(tmp).map_err(sorted)? else {
        return Err(Refused::new(
            Why::Other,
            "the unfinished copy was replaced by something else",
        ));
    };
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
            rename(path, &kept).map_err(sorted_rename)?;
            Some(Kept {
                at,
                path: kept,
                had: w.contacts,
                has: b.contacts,
            })
        }
        _ => None,
    };
    if let Err(e) = rename(tmp, path) {
        if let Some(k) = &set_aside {
            let _ = rename(&k.path, path);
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
        match config(&places.data) {
            Ok(c) if c.on => {}
            Ok(_) => return false,
            // Not known: asked again at the next look, and nothing seen is lost meanwhile.
            Err(_) => return true,
        }
        let Some(counted) = counters(engine) else {
            return true;
        };
        match self.seen {
            None => {
                // The first look: what an earlier run, or a build without this, left uncopied.
                if left_owed(&places.data, engine) {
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

/// Does the log hold what its last copy does not, by the record and the store's own counters?
fn left_owed(data: &Path, engine: &Mutex<Engine>) -> bool {
    let s = read_state(data);
    s.due || s.marks.is_none() || marks(engine) != s.marks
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
/// `None`, no look-out saw anything: the record and the store say.
pub fn at_exit(
    places: &Places,
    engine: &Arc<Mutex<Engine>>,
    counted: Option<(u64, u64)>,
    cap: Duration,
) {
    if is_off(&places.data) {
        return;
    }
    let (places, engine) = (places.clone(), Arc::clone(engine));
    let (tx, done) = std::sync::mpsc::channel();
    let spawned = std::thread::Builder::new()
        .name("nexus-log-copy-exit".into())
        .spawn(move || {
            let due = match counted {
                Some(_) => read_state(&places.data).due || counters(&engine) != counted,
                None => left_owed(&places.data, &engine),
            };
            if due {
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

// ── one window ────────────────────────────────────────────────────────────────────────────────

#[derive(Debug)]
struct Running {
    /// This window has its log open. Never so in one that drives another station: it keeps no log.
    log: bool,
    /// The look-out's thread runs.
    on: bool,
    /// The log's counters at its last look.
    seen: Option<(u64, u64)>,
}

/// One window's part in the copy: its look-out, and what the screen and the quit ask of it.
#[derive(Debug)]
pub struct Window(Mutex<Running>);

impl Default for Window {
    fn default() -> Window {
        Window::new()
    }
}

impl Window {
    pub const fn new() -> Window {
        Window(Mutex::new(Running {
            log: false,
            on: false,
            seen: None,
        }))
    }

    fn running(&self) -> std::sync::MutexGuard<'_, Running> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The launch has attached the log: look out from now on. Until this is said, nothing here
    /// looks or copies at a quit.
    pub fn log_open(&'static self, places: &Places, engine: &Arc<Mutex<Engine>>) {
        self.running().log = true;
        self.look_out(places, engine);
    }

    /// Look for changes from now on, unless the copy is off or a thread looks already. Off, there
    /// is no thread: the one that runs ends at its next look. Asked again now and then, because
    /// another window on this data folder can turn the copy on.
    pub fn look_out(&'static self, places: &Places, engine: &Arc<Mutex<Engine>>) {
        let mut r = self.running();
        if !r.log || r.on || is_off(&places.data) {
            return;
        }
        let (places, engine) = (places.clone(), Arc::clone(engine));
        let spawned = std::thread::Builder::new()
            .name("nexus-log-copy".into())
            .spawn(move || {
                let mut lookout = Lookout::default();
                loop {
                    let on = lookout.look(&places, &engine, Instant::now());
                    let mut r = self.running();
                    r.seen = lookout.seen();
                    // Asked again under the lock `look_out` takes: a copy turned back on since the
                    // look is either seen here or finds no thread and starts one.
                    if !on && is_off(&places.data) {
                        r.on = false;
                        r.seen = None;
                        return;
                    }
                    drop(r);
                    std::thread::sleep(TICK);
                }
            });
        match spawned {
            Ok(_) => r.on = true,
            Err(e) => tempo_core::applog::warn("logbook", &format!("the log's copy: {e}")),
        }
    }

    /// How the copy stands, for Settings.
    pub fn view(
        &'static self,
        places: &Places,
        engine: &Arc<Mutex<Engine>>,
    ) -> Result<View, Refused> {
        self.look_out(places, engine);
        let mut v = view(&places.data)?;
        // What the Logbook's Export counts as refused, as it is now.
        let unsaved = engine_lock(engine).log_unsaved();
        v.held = unsaved.stored().refused;
        Ok(v)
    }

    /// Copy the log now and say how the copy stands. A copy that failed is in the answer, beside
    /// the last good one; only one never tried is an error.
    pub fn copy_now(
        &'static self,
        places: &Places,
        engine: &Arc<Mutex<Engine>>,
    ) -> Result<View, Refused> {
        self.look_out(places, engine);
        match copy_now(places, engine) {
            Tried::Refused(r) if r.why == Why::Busy => Err(r),
            _ => self.view(places, engine),
        }
    }

    /// The quit's copy, when one is due ([`at_exit`]), whether or not this window's look-out runs.
    pub fn at_exit(&self, places: &Places, engine: &Arc<Mutex<Engine>>, cap: Duration) {
        let seen = {
            let r = self.running();
            if !r.log {
                return;
            }
            r.seen
        };
        at_exit(places, engine, seen, cap);
    }
}

#[cfg(test)]
mod tests;
