//! Trash and the operator's own folders, and every action that moves mail between folders.
//!
//! [`super::outbox`] set the shape: every folder is a whole [`super::mailbox`] with its own blobs,
//! index and journal, so everything that module and [`super::restore`] promise about a folder holds
//! for each of them without a second implementation. This module adds two kinds:
//!
//! ```text
//! <root>/trash/                       deleted, until the operator empties it
//! <root>/folders/u-<id>/              one of the operator's own folders
//! <root>/folders/u-<id>/folder.json   its name, {"name": "..."}
//! <root>/actions.ndjson               the action log (below); absent when nothing is in progress
//! ```
//!
//! A folder's id is fixed when it is made and never shown; its name lives in `folder.json`, so a
//! rename rewrites one small file and moves nothing. A directory under `folders/` whose name file
//! cannot be read is still listed, under its key: mail is never hidden because a name was lost.
//!
//! # What may go where
//!
//! | action | from | to | refused with |
//! |---|---|---|---|
//! | Move | Inbox, Sent, Declined, Trash, own folders | Inbox, own folders | `notMovable` from Outbox or Unconfirmed; `notATarget` into anything else, or into where it is |
//! | Delete | every folder but Outbox and Trash | Trash | `outboxTakeBack` (the outbox's take-back is the way out); `trashIsPermanent` |
//! | Purge, Empty Trash | Trash | gone for good | — |
//! | Mark read/unread | Inbox, Trash, own folders | — | `notMarkable` for the four outbound folders, where nothing is ever unread |
//!
//! Unconfirmed mail is offered again next session, so moving it would quietly end that; Delete is
//! the way out, and the screen warns first that it may have been delivered. Sent mail may be
//! deleted like any other: a delete goes to Trash, and only the operator empties Trash.
//!
//! A moved or deleted message keeps its arrival time and its read state: both are written into the
//! destination's journal as they stood in the source.
//!
//! # The action log: every action finishes, even across a crash
//!
//! A move is several disk effects in a row (copy the blob, journal it, remove the original), and a
//! folder removal is a move per message and then a directory. A crash between two of them must not
//! leave a message in two folders, or a half-removed folder. So each action is written to
//! `actions.ndjson` **before** its first effect, as a `begin` row carrying everything it needs (the
//! messages, their arrival and read state, the folder names), and a `done` row after its last. On
//! the next start, and before every action, [`Folders::recover`] redoes every `begin` with no
//! `done`. Each effect is idempotent, so redoing a half-done action finishes it: a blob already
//! copied is copied again byte for byte, a journal row written twice says the same thing twice
//! (first arrival wins, last mark wins), and a blob already removed is not an error.
//!
//! A crash before the `begin` row is durable leaves the action never begun. So after any crash the
//! mailbox is the action not begun, or the action finished, never between: the property test
//! `every_action_cut_short_at_any_point_replays_to_before_or_after` cuts each action at every one of
//! its effects to hold that. When nothing is in progress the log is removed, so a torn line from a
//! crash never sits in front of the next action's rows.
//!
//! This log is not [`super::journal`]: that file records two facts about a message (when it came,
//! whether it was read) and is never deleted. This one records intentions, and once they are
//! carried out nothing in it is worth keeping.
//!
//! # Concurrency
//!
//! One process-local lock serialises every action and every recovery, with
//! [`super::mailbox`]'s limit: a second Nexus process on the same mailbox is not covered. Readers
//! that list take it too, and finish what is on record first, so a list never shows an action half
//! done.
//!
//! # An action that cannot be finished
//!
//! A redo can fail every time: a read-only disk, or on Windows a folder an indexer or a virus
//! scanner holds a file open in. Then every change is refused with one sentence that says so and
//! names the record ([`ACTIONS_FILE`]); each change tries again first, so it heals when the cause
//! goes. Reading never waits on it: [`Folders::state`], [`Folders::list`], [`Folders::search`] and
//! [`Folders::received_mids`] read the disk as it stands, where a message caught mid-move can be in
//! both folders. Hiding mail, or stopping a session, over an action that only moves it would cost
//! the operator more than seeing a message twice. A session is still told it has the message,
//! because a move writes the destination before it removes the source.
//!
//! A session storing received
//! mail into the inbox does not take it; the mailbox's own lock serialises its index writes against
//! a move's. That a running session has the Outbox and Unconfirmed to itself is the app's guard,
//! not this module's: it refuses those actions while a session runs, as it does a take-back.
//!
//! # Search
//!
//! Sender, recipients, subject and body, matched case-insensitively for ASCII letters. The fields
//! are the sender's bytes (see [`super::mailbox`] on Latin-1), so a non-ASCII letter matches only
//! itself. The body is read from the blob; a blob that is not a message is matched on its index
//! row alone.
//!
//! No clock and no socket here: every time comes from the caller.

use std::collections::BTreeSet;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};

use super::journal::{self, Event};
use super::mailbox::{self, IndexEntry, MESSAGES_DIR};
use super::message::parse_b2;
use super::outbox::{DECLINED_DIR, OUTBOX_DIR, SENT_DIR, UNCONFIRMED_DIR};
use super::restore::{self, MailboxState};

/// The trash folder under the mailbox root.
pub const TRASH_DIR: &str = "trash";
/// Where the operator's own folders live, one directory each, under the mailbox root.
pub const USER_DIR: &str = "folders";
/// A user folder's name file, inside its directory.
pub const FOLDER_FILE: &str = "folder.json";
/// The action log, at the mailbox root. See the module header.
pub const ACTIONS_FILE: &str = "actions.ndjson";
/// The longest folder name, in characters.
pub const FOLDER_NAME_MAX: usize = 40;

/// Every user folder's key starts with this; the rest is its id.
const USER_PREFIX: &str = "u-";
/// The longest id after [`USER_PREFIX`].
const USER_ID_MAX: usize = 32;
/// A removed folder's directory is renamed to this prefix and its key before it is deleted, so it
/// leaves the list in one step. Listing skips anything that does not parse as a key.
const GONE_PREFIX: &str = ".gone-";

/// Every [`FolderError::Refused`] token, so the UI's sentences can be checked against them.
pub const FOLDER_ERROR_TOKENS: [&str; 9] = [
    "folderNameEmpty",
    "folderNameLong",
    "folderNameTaken",
    "noSuchFolder",
    "outboxTakeBack",
    "notMovable",
    "notATarget",
    "trashIsPermanent",
    "notMarkable",
];

/// Serialises every action and recovery in this process. See the module header.
static FOLDERS_LOCK: Mutex<()> = Mutex::new(());

/// Takes [`FOLDERS_LOCK`], ignoring poisoning, for [`super::mailbox`]'s reason: the guarded value is
/// `()`, and the action log finishes whatever a panic left half done.
fn lock() -> MutexGuard<'static, ()> {
    FOLDERS_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

/// Every place a message can be.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Folder {
    /// Received mail, at the mailbox root.
    Inbox,
    /// Composed and waiting.
    Outbox,
    /// Started crossing, not confirmed.
    Unconfirmed,
    /// A server has it.
    Sent,
    /// A server would not take it.
    Declined,
    /// Deleted, until the operator empties it.
    Trash,
    /// One of the operator's own folders, by its key (`u-` and its id).
    User(String),
}

impl Folder {
    /// The built-in folders, in the order the screen shows them.
    pub const BUILT_IN: [Folder; 6] = [
        Folder::Inbox,
        Folder::Outbox,
        Folder::Unconfirmed,
        Folder::Sent,
        Folder::Declined,
        Folder::Trash,
    ];

    /// The folder a key names, or `None`. A key comes from the front end and becomes a path, so a
    /// user folder's id is held to lowercase ASCII letters and digits.
    pub fn parse(key: &str) -> Option<Folder> {
        Some(match key {
            "inbox" => Folder::Inbox,
            OUTBOX_DIR => Folder::Outbox,
            UNCONFIRMED_DIR => Folder::Unconfirmed,
            SENT_DIR => Folder::Sent,
            DECLINED_DIR => Folder::Declined,
            TRASH_DIR => Folder::Trash,
            _ => {
                let id = key.strip_prefix(USER_PREFIX)?;
                let ok = !id.is_empty()
                    && id.len() <= USER_ID_MAX
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
                if !ok {
                    return None;
                }
                Folder::User(key.to_string())
            }
        })
    }

    /// The key the front end uses, which [`Folder::parse`] reads back.
    pub fn key(&self) -> String {
        match self {
            Folder::Inbox => "inbox".into(),
            Folder::Outbox => OUTBOX_DIR.into(),
            Folder::Unconfirmed => UNCONFIRMED_DIR.into(),
            Folder::Sent => SENT_DIR.into(),
            Folder::Declined => DECLINED_DIR.into(),
            Folder::Trash => TRASH_DIR.into(),
            Folder::User(key) => key.clone(),
        }
    }

    /// The four folders of mail this station wrote. Nothing in them is ever unread.
    pub fn is_outbound(&self) -> bool {
        matches!(
            self,
            Folder::Outbox | Folder::Unconfirmed | Folder::Sent | Folder::Declined
        )
    }
}

/// One folder as the folder list shows it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FolderInfo {
    /// Which folder.
    pub folder: Folder,
    /// The operator's name for it; empty for the built-in folders, whose names are the screen's.
    pub name: String,
    /// Messages in it.
    pub total: usize,
    /// Unread messages in it.
    pub unread: usize,
}

/// A search hit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Found {
    /// The folder it is in.
    pub folder: Folder,
    /// Its row.
    pub entry: IndexEntry,
    /// When it arrived, in that folder's journal, if known.
    pub arrived: Option<i64>,
    /// Whether it is unread.
    pub unread: bool,
}

/// Why an action did not happen.
#[derive(Debug)]
pub enum FolderError {
    /// Refused before anything was done, with one of [`FOLDER_ERROR_TOKENS`].
    Refused(&'static str),
    /// The disk said no. Whatever was begun is finished by the next [`Folders::recover`].
    Io(io::Error),
}

impl From<io::Error> for FolderError {
    fn from(e: io::Error) -> Self {
        FolderError::Io(e)
    }
}

/// A message as an action carries it: its state where it was, written into where it goes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Item {
    #[serde(with = "super::mailbox::byte_str")]
    mid: Vec<u8>,
    arrived: Option<i64>,
    unread: bool,
}

/// One action, as the log records it: everything needed to finish it without asking again.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
enum Op {
    /// Messages from one folder to another (a delete is a move into Trash).
    Move {
        from: String,
        to: String,
        items: Vec<Item>,
        at: i64,
    },
    /// Messages out of Trash for good.
    Purge {
        #[serde(with = "super::mailbox::byte_str_list")]
        mids: Vec<Vec<u8>>,
    },
    /// A new folder.
    Create { key: String, name: String },
    /// A folder's new name.
    Rename { key: String, name: String },
    /// A folder's mail to Trash, then the folder.
    Remove {
        key: String,
        items: Vec<Item>,
        at: i64,
    },
    /// Messages marked read or unread.
    Mark {
        folder: String,
        #[serde(with = "super::mailbox::byte_str_list")]
        mids: Vec<Vec<u8>>,
        read: bool,
        at: i64,
    },
}

/// One line of the action log.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "ev", rename_all = "lowercase")]
enum Row {
    Begin { id: u64, op: Op },
    Done { id: u64 },
}

/// The name file's shape.
#[derive(Serialize, Deserialize)]
struct NameFile {
    name: String,
}

/// The folders of the mailbox rooted at a directory. Holds only a path, like [`mailbox::Mailbox`].
#[derive(Debug, Clone)]
pub struct Folders {
    root: PathBuf,
    /// Test only: how many more disk effects may happen before the injected crash.
    #[cfg(test)]
    crash: Option<std::sync::Arc<std::sync::atomic::AtomicUsize>>,
}

/// Names the folders of the mailbox rooted at `root`. Creates nothing.
pub fn open(root: &Path) -> Folders {
    Folders {
        root: root.to_path_buf(),
        #[cfg(test)]
        crash: None,
    }
}

impl Folders {
    /// A folder's own root: a whole mailbox.
    pub fn root_of(&self, f: &Folder) -> PathBuf {
        match f {
            Folder::Inbox => self.root.clone(),
            Folder::User(key) => self.root.join(USER_DIR).join(key),
            other => self.root.join(other.key()),
        }
    }

    /// Whether the folder exists. The built-in ones always do, made or not.
    fn exists(&self, f: &Folder) -> bool {
        match f {
            Folder::User(_) => self.root_of(f).is_dir(),
            _ => true,
        }
    }

    /// Finishes every action a crash interrupted, and returns how many. Writes nothing when
    /// nothing was in progress.
    pub fn recover(&self) -> io::Result<usize> {
        let _g = lock();
        self.recover_locked()
    }

    /// A folder's state, from the disk, with any unfinished action finished first. A folder never
    /// written to has an empty state, and reading it creates nothing. Nothing in an outbound folder
    /// is unread.
    pub fn state(&self, f: &Folder) -> io::Result<MailboxState> {
        let _g = lock();
        self.settle_locked();
        self.read_state(f)
    }

    /// [`Folders::state`] with [`FOLDERS_LOCK`] held and the log already settled.
    fn read_state(&self, f: &Folder) -> io::Result<MailboxState> {
        let root = self.root_of(f);
        if !root.join(MESSAGES_DIR).is_dir() {
            return Ok(MailboxState::default());
        }
        let mut state = restore::restore(&root)?;
        if f.is_outbound() {
            state.unread.clear();
        }
        Ok(state)
    }

    /// Every folder with its counts: the built-in ones in order, then the operator's by name.
    pub fn list(&self) -> io::Result<Vec<FolderInfo>> {
        let _g = lock();
        self.settle_locked();
        let mut out = Vec::new();
        let named = Folder::BUILT_IN
            .iter()
            .map(|f| (f.clone(), String::new()))
            .chain(self.user_folders()?);
        for (folder, name) in named {
            let state = self.read_state(&folder)?;
            out.push(FolderInfo {
                folder,
                name,
                total: state.index.entries.len(),
                unread: state.unread.len(),
            });
        }
        Ok(out)
    }

    /// Every root a message can be under, the operator's folders included.
    pub fn every_root(&self) -> io::Result<Vec<PathBuf>> {
        let mut roots: Vec<PathBuf> = Folder::BUILT_IN.iter().map(|f| self.root_of(f)).collect();
        roots.extend(self.user_folders()?.iter().map(|(f, _)| self.root_of(f)));
        Ok(roots)
    }

    /// Makes a folder named `name` (trimmed). `seed` picks its id; a taken one is skipped.
    pub fn create(&self, name: &str, seed: u128) -> Result<Folder, FolderError> {
        let _g = lock();
        self.recover_locked()?;
        let name = check_name(name)?;
        self.refuse_taken(&name, None)?;
        let user = self.root.join(USER_DIR);
        let key = (0u128..)
            .map(|n| {
                let id = seed.wrapping_add(n) & 0xffff_ffff_ffff;
                format!("{USER_PREFIX}{id:012x}")
            })
            .find(|key| {
                !user.join(key).exists() && !user.join(format!("{GONE_PREFIX}{key}")).exists()
            })
            .expect("an unbounded range always finds a free id");
        self.run(Op::Create {
            key: key.clone(),
            name,
        })?;
        Ok(Folder::User(key))
    }

    /// Renames one of the operator's folders.
    pub fn rename(&self, f: &Folder, name: &str) -> Result<(), FolderError> {
        let _g = lock();
        self.recover_locked()?;
        let key = self.user_key(f)?;
        let name = check_name(name)?;
        self.refuse_taken(&name, Some(f))?;
        self.run(Op::Rename { key, name })?;
        Ok(())
    }

    /// Removes one of the operator's folders, its mail to Trash first. Returns how many messages
    /// went to Trash.
    pub fn remove(&self, f: &Folder, now: i64) -> Result<usize, FolderError> {
        let _g = lock();
        self.recover_locked()?;
        let key = self.user_key(f)?;
        let items = self.items(f, None)?;
        let n = items.len();
        self.run(Op::Remove {
            key,
            items,
            at: now,
        })?;
        Ok(n)
    }

    /// Moves the named messages the folder holds; a MID it does not hold is skipped. Returns how
    /// many moved.
    pub fn move_to(
        &self,
        from: &Folder,
        to: &Folder,
        mids: &[Vec<u8>],
        now: i64,
    ) -> Result<usize, FolderError> {
        let _g = lock();
        self.recover_locked()?;
        if !self.exists(from) || !self.exists(to) {
            return Err(FolderError::Refused("noSuchFolder"));
        }
        if matches!(from, Folder::Outbox | Folder::Unconfirmed) {
            return Err(FolderError::Refused("notMovable"));
        }
        if !matches!(to, Folder::Inbox | Folder::User(_)) || from == to {
            return Err(FolderError::Refused("notATarget"));
        }
        self.move_items(from, to, mids, now)
    }

    /// Deletes the named messages to Trash. Returns how many went.
    pub fn delete(&self, from: &Folder, mids: &[Vec<u8>], now: i64) -> Result<usize, FolderError> {
        let _g = lock();
        self.recover_locked()?;
        if !self.exists(from) {
            return Err(FolderError::Refused("noSuchFolder"));
        }
        match from {
            Folder::Outbox => Err(FolderError::Refused("outboxTakeBack")),
            Folder::Trash => Err(FolderError::Refused("trashIsPermanent")),
            _ => self.move_items(from, &Folder::Trash, mids, now),
        }
    }

    /// Deletes the named messages from Trash for good. Returns how many.
    pub fn purge(&self, mids: &[Vec<u8>]) -> Result<usize, FolderError> {
        let _g = lock();
        self.recover_locked()?;
        let held: Vec<Vec<u8>> = self
            .items(&Folder::Trash, Some(mids))?
            .into_iter()
            .map(|i| i.mid)
            .collect();
        self.purge_held(held)
    }

    /// Deletes everything in Trash for good. Returns how many.
    pub fn empty_trash(&self) -> Result<usize, FolderError> {
        let _g = lock();
        self.recover_locked()?;
        let held: Vec<Vec<u8>> = self
            .items(&Folder::Trash, None)?
            .into_iter()
            .map(|i| i.mid)
            .collect();
        self.purge_held(held)
    }

    /// Marks the named messages read or unread. Returns how many it held.
    pub fn mark(
        &self,
        f: &Folder,
        mids: &[Vec<u8>],
        read: bool,
        now: i64,
    ) -> Result<usize, FolderError> {
        let _g = lock();
        self.recover_locked()?;
        if !self.exists(f) {
            return Err(FolderError::Refused("noSuchFolder"));
        }
        if f.is_outbound() {
            return Err(FolderError::Refused("notMarkable"));
        }
        let held: Vec<Vec<u8>> = self
            .items(f, Some(mids))?
            .into_iter()
            .map(|i| i.mid)
            .collect();
        if held.is_empty() {
            return Ok(0);
        }
        let n = held.len();
        self.run(Op::Mark {
            folder: f.key(),
            mids: held,
            read,
            at: now,
        })?;
        Ok(n)
    }

    /// Every message whose sender, recipients, subject or body contains `query`, in one folder or
    /// (with `None`) all of them. A blank query finds nothing.
    pub fn search(&self, query: &str, scope: Option<&Folder>) -> io::Result<Vec<Found>> {
        let _g = lock();
        self.settle_locked();
        let needle = query.trim().as_bytes().to_ascii_lowercase();
        if needle.is_empty() {
            return Ok(Vec::new());
        }
        let folders: Vec<Folder> = match scope {
            Some(f) => vec![f.clone()],
            None => Folder::BUILT_IN
                .iter()
                .cloned()
                .chain(self.user_folders()?.into_iter().map(|(f, _)| f))
                .collect(),
        };
        let has = |hay: &[u8]| {
            hay.len() >= needle.len()
                && hay
                    .windows(needle.len())
                    .any(|w| w.eq_ignore_ascii_case(&needle))
        };
        let mut out = Vec::new();
        for folder in folders {
            let state = self.read_state(&folder)?;
            let mb = mailbox::open(&self.root_of(&folder));
            for e in &state.index.entries {
                let hit = has(&e.from)
                    || e.to.iter().any(|t| has(t))
                    || has(&e.subject)
                    || (e.parsed
                        && mb
                            .read(&e.mid)
                            .ok()
                            .and_then(|b| parse_b2(&b).ok())
                            .is_some_and(|m| has(&m.body)));
                if hit {
                    out.push(Found {
                        folder: folder.clone(),
                        entry: e.clone(),
                        arrived: state.arrived.get(&e.mid).copied(),
                        unread: state.unread.contains(&e.mid),
                    });
                }
            }
        }
        Ok(out)
    }

    /// Every MID of received mail, wherever the operator filed it: the inbox, Trash and their own
    /// folders. A session answers the server's offers from this, so mail moved out of the inbox is
    /// not fetched again. The outbound folders are left out: they hold what this station wrote.
    /// An action that cannot be finished does not fail it (module header).
    pub fn received_mids(&self) -> io::Result<BTreeSet<Vec<u8>>> {
        let _g = lock();
        self.settle_locked();
        let mut out = BTreeSet::new();
        let held = [Folder::Inbox, Folder::Trash]
            .into_iter()
            .chain(self.user_folders()?.into_iter().map(|(f, _)| f));
        for f in held {
            out.extend(
                self.read_state(&f)?
                    .index
                    .entries
                    .into_iter()
                    .map(|e| e.mid),
            );
        }
        Ok(out)
    }

    // ── the parts every action shares ──────────────────────────────────────────────────────────

    /// The operator's folders, by name then key. A directory whose name file will not read is
    /// listed under its key.
    fn user_folders(&self) -> io::Result<Vec<(Folder, String)>> {
        let dir = self.root.join(USER_DIR);
        let entries = match std::fs::read_dir(&dir) {
            Ok(e) => e,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        let mut out = Vec::new();
        for e in entries {
            let e = e?;
            if !e.file_type()?.is_dir() {
                continue;
            }
            let Some(folder @ Folder::User(_)) = e.file_name().to_str().and_then(Folder::parse)
            else {
                continue;
            };
            let name = std::fs::read(e.path().join(FOLDER_FILE))
                .ok()
                .and_then(|b| serde_json::from_slice::<NameFile>(&b).ok())
                .map(|n| n.name)
                .unwrap_or_else(|| folder.key());
            out.push((folder, name));
        }
        out.sort_by(|a, b| {
            a.1.to_lowercase()
                .cmp(&b.1.to_lowercase())
                .then_with(|| a.0.cmp(&b.0))
        });
        Ok(out)
    }

    /// The key of one of the operator's folders that exists.
    fn user_key(&self, f: &Folder) -> Result<String, FolderError> {
        match f {
            Folder::User(key) if self.exists(f) => Ok(key.clone()),
            _ => Err(FolderError::Refused("noSuchFolder")),
        }
    }

    /// Refuses a name another of the operator's folders has, in any case.
    fn refuse_taken(&self, name: &str, except: Option<&Folder>) -> Result<(), FolderError> {
        let lower = name.to_lowercase();
        let taken = self
            .user_folders()?
            .iter()
            .any(|(f, n)| Some(f) != except && n.to_lowercase() == lower);
        if taken {
            return Err(FolderError::Refused("folderNameTaken"));
        }
        Ok(())
    }

    /// The messages a folder holds, as an action carries them, in index order; only the named ones
    /// when `only` is given.
    fn items(&self, f: &Folder, only: Option<&[Vec<u8>]>) -> io::Result<Vec<Item>> {
        let state = self.read_state(f)?;
        Ok(state
            .index
            .entries
            .iter()
            .filter(|e| only.is_none_or(|o| o.contains(&e.mid)))
            .map(|e| Item {
                mid: e.mid.clone(),
                arrived: state.arrived.get(&e.mid).copied(),
                unread: state.unread.contains(&e.mid),
            })
            .collect())
    }

    fn move_items(
        &self,
        from: &Folder,
        to: &Folder,
        mids: &[Vec<u8>],
        now: i64,
    ) -> Result<usize, FolderError> {
        let items = self.items(from, Some(mids))?;
        if items.is_empty() {
            return Ok(0);
        }
        let n = items.len();
        self.run(Op::Move {
            from: from.key(),
            to: to.key(),
            items,
            at: now,
        })?;
        Ok(n)
    }

    fn purge_held(&self, mids: Vec<Vec<u8>>) -> Result<usize, FolderError> {
        if mids.is_empty() {
            return Ok(0);
        }
        let n = mids.len();
        self.run(Op::Purge { mids })?;
        Ok(n)
    }

    // ── the action log ─────────────────────────────────────────────────────────────────────────

    fn log_path(&self) -> PathBuf {
        self.root.join(ACTIONS_FILE)
    }

    /// The actions begun and not done, in file order, and the highest id on file. A line that will
    /// not parse is skipped: a torn `begin` is an action that never began.
    fn read_log(&self) -> io::Result<(Vec<(u64, Op)>, u64)> {
        let raw = match std::fs::read(self.log_path()) {
            Ok(r) => r,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok((Vec::new(), 0)),
            Err(e) => return Err(e),
        };
        let mut begun: Vec<(u64, Op)> = Vec::new();
        let mut done = BTreeSet::new();
        let mut max = 0;
        for line in raw.split(|&b| b == b'\n') {
            match serde_json::from_slice::<Row>(line) {
                Ok(Row::Begin { id, op }) => {
                    max = max.max(id);
                    begun.push((id, op));
                }
                Ok(Row::Done { id }) => {
                    max = max.max(id);
                    done.insert(id);
                }
                Err(_) => {}
            }
        }
        begun.retain(|(id, _)| !done.contains(id));
        Ok((begun, max))
    }

    fn append_row(&self, row: &Row) -> io::Result<()> {
        let line =
            serde_json::to_vec(row).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
        journal::append_line(&self.log_path(), line)
    }

    /// Removes the log once nothing in it is in progress.
    fn clear_log(&self) -> io::Result<()> {
        if !self.log_path().exists() {
            return Ok(());
        }
        self.step()?;
        match std::fs::remove_file(self.log_path()) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }

    /// [`Folders::recover`] with [`FOLDERS_LOCK`] held. A failure says what it is and where its
    /// record is, because every change is refused with it until it heals (module header).
    fn recover_locked(&self) -> io::Result<usize> {
        self.finish_pending().map_err(|e| {
            io::Error::new(
                e.kind(),
                format!(
                    "an earlier Mail action could not be finished ({e}), so the folders cannot \
                     be changed until it is; it is tried again before every change (its record \
                     is {})",
                    self.log_path().display()
                ),
            )
        })
    }

    /// Before a read: finishes what is on record, or, when that cannot be done, leaves it for the
    /// next change to report and reads the disk as it stands (module header). Called with
    /// [`FOLDERS_LOCK`] held.
    fn settle_locked(&self) {
        let _ = self.recover_locked();
    }

    /// Redoes every `begin` with no `done`, then clears the log.
    fn finish_pending(&self) -> io::Result<usize> {
        let (pending, _) = self.read_log()?;
        for (id, op) in &pending {
            self.redo(op)?;
            self.step()?;
            self.append_row(&Row::Done { id: *id })?;
        }
        self.clear_log()?;
        Ok(pending.len())
    }

    /// Records an action, does it, and records it done. Called with [`FOLDERS_LOCK`] held and the
    /// log already recovered.
    fn run(&self, op: Op) -> io::Result<()> {
        let (_, max) = self.read_log()?;
        let id = max + 1;
        self.step()?;
        self.append_row(&Row::Begin { id, op: op.clone() })?;
        self.redo(&op)?;
        self.step()?;
        self.append_row(&Row::Done { id })?;
        self.clear_log()
    }

    /// Carries out an action from the start, or finishes it from wherever a crash left it. Every
    /// effect is idempotent (module header). Checks nothing: the checks were made before the
    /// `begin` row was written, and the mailbox may now be half way.
    fn redo(&self, op: &Op) -> io::Result<()> {
        match op {
            Op::Move {
                from,
                to,
                items,
                at,
            } => {
                let (Some(from), Some(to)) = (Folder::parse(from), Folder::parse(to)) else {
                    return Ok(());
                };
                for item in items {
                    self.move_one(&self.root_of(&from), &self.root_of(&to), item, *at)?;
                }
            }
            Op::Purge { mids } => {
                let trash = mailbox::open(&self.root_of(&Folder::Trash));
                for mid in mids {
                    self.step()?;
                    trash.remove(mid)?;
                }
            }
            Op::Create { key, name } => {
                let dir = self.root.join(USER_DIR).join(key);
                self.step()?;
                std::fs::create_dir_all(&dir)?;
                self.write_name(&dir, name)?;
            }
            Op::Rename { key, name } => {
                let dir = self.root.join(USER_DIR).join(key);
                if dir.is_dir() {
                    self.write_name(&dir, name)?;
                }
            }
            Op::Remove { key, items, at } => {
                let user = self.root.join(USER_DIR);
                let dir = user.join(key);
                let gone = user.join(format!("{GONE_PREFIX}{key}"));
                if dir.is_dir() {
                    let trash = self.root_of(&Folder::Trash);
                    for item in items {
                        self.move_one(&dir, &trash, item, *at)?;
                    }
                    if gone.exists() {
                        self.step()?;
                        std::fs::remove_dir_all(&gone)?;
                    }
                    self.step()?;
                    std::fs::rename(&dir, &gone)?;
                }
                if gone.exists() {
                    self.step()?;
                    std::fs::remove_dir_all(&gone)?;
                }
            }
            Op::Mark {
                folder,
                mids,
                read,
                at,
            } => {
                let Some(folder) = Folder::parse(folder) else {
                    return Ok(());
                };
                let j = journal::open(&self.root_of(&folder));
                for mid in mids {
                    self.step()?;
                    j.append(&mark(mid, *read, *at))?;
                }
            }
        }
        Ok(())
    }

    /// One message from one folder root to another, with its arrival and read state: copy, journal,
    /// then remove, each step safe to repeat. A message no longer in the source was moved already.
    fn move_one(&self, from: &Path, to: &Path, item: &Item, at: i64) -> io::Result<()> {
        let src = mailbox::open(from);
        let blob = match src.read(&item.mid) {
            Ok(b) => b,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e),
        };
        self.step()?;
        mailbox::open(to).store(&item.mid, &blob)?;
        let j = journal::open(to);
        if let Some(arrived) = item.arrived {
            self.step()?;
            j.append(&Event::Received {
                mid: item.mid.clone(),
                at: arrived,
            })?;
        }
        self.step()?;
        j.append(&mark(&item.mid, !item.unread, at))?;
        self.step()?;
        src.remove(&item.mid)
    }

    /// Writes a folder's name file, atomically.
    fn write_name(&self, dir: &Path, name: &str) -> io::Result<()> {
        let json = serde_json::to_vec(&NameFile {
            name: name.to_string(),
        })
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
        let path = dir.join(FOLDER_FILE);
        let tmp = path.with_extension(format!("tmp.{}", std::process::id()));
        self.step()?;
        {
            let mut f = std::fs::File::create(&tmp)?;
            std::io::Write::write_all(&mut f, &json)?;
            f.sync_all()?;
        }
        std::fs::rename(&tmp, &path)
    }

    /// One disk effect is about to happen. In a test this is where the injected crash lands.
    fn step(&self) -> io::Result<()> {
        #[cfg(test)]
        if let Some(left) = &self.crash {
            use std::sync::atomic::Ordering;
            if left
                .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1))
                .is_err()
            {
                return Err(io::Error::other("injected crash"));
            }
        }
        Ok(())
    }
}

/// A Read or Unread row.
fn mark(mid: &[u8], read: bool, at: i64) -> Event {
    let mid = mid.to_vec();
    if read {
        Event::Read { mid, at }
    } else {
        Event::Unread { mid, at }
    }
}

/// A folder name, trimmed, or the refusal. Control characters are refused with the empty-name
/// token: a name is one line of plain text.
fn check_name(name: &str) -> Result<String, FolderError> {
    let name = name.trim();
    if name.is_empty() || name.chars().any(char::is_control) {
        return Err(FolderError::Refused("folderNameEmpty"));
    }
    if name.chars().count() > FOLDER_NAME_MAX {
        return Err(FolderError::Refused("folderNameLong"));
    }
    Ok(name.to_string())
}

#[cfg(test)]
impl Folders {
    /// The same folders, with a crash after `steps` disk effects (test only).
    fn crashing_after(root: &Path, steps: usize) -> Folders {
        Folders {
            root: root.to_path_buf(),
            crash: Some(std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(
                steps,
            ))),
        }
    }

    /// How many disk effects are left before the injected crash (test only), so a test can count
    /// an action's effects by running it under a budget it cannot exhaust.
    fn steps_left(&self) -> usize {
        self.crash
            .as_ref()
            .map_or(usize::MAX, |c| c.load(std::sync::atomic::Ordering::SeqCst))
    }
}

#[cfg(test)]
mod proptests;
#[cfg(test)]
mod tests;
