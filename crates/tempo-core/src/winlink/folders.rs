//! Trash and the operator's own folders (STUB: the tests come first).

use std::collections::BTreeSet;
use std::io;
use std::path::{Path, PathBuf};

use super::mailbox::IndexEntry;
use super::restore::MailboxState;

/// The trash folder under the mailbox root.
pub const TRASH_DIR: &str = "trash";
/// Where the operator's own folders live, one directory each, under the mailbox root.
pub const USER_DIR: &str = "folders";
/// The longest folder name, in characters.
pub const FOLDER_NAME_MAX: usize = 40;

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
    /// One of the operator's own folders, by its id.
    User(String),
}

impl Folder {
    /// The folder a key names.
    pub fn parse(_key: &str) -> Option<Folder> {
        None
    }
    /// The key the front end uses.
    pub fn key(&self) -> String {
        String::new()
    }
}

/// One folder as the folder list shows it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FolderInfo {
    /// Which folder.
    pub folder: Folder,
    /// The operator's name for it; empty for the built-in folders.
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
    /// When it arrived, if known.
    pub arrived: Option<i64>,
    /// Whether it is unread.
    pub unread: bool,
}

/// Why an action did not happen.
#[derive(Debug)]
pub enum FolderError {
    /// Refused, with one of [`FOLDER_ERROR_TOKENS`].
    Refused(&'static str),
    /// The disk said no.
    Io(io::Error),
}

/// The folders of the mailbox rooted at a directory.
#[derive(Debug, Clone)]
pub struct Folders {
    root: PathBuf,
}

/// Names the folders of the mailbox rooted at `root`. Creates nothing.
pub fn open(root: &Path) -> Folders {
    Folders {
        root: root.to_path_buf(),
    }
}

#[allow(unused_variables)]
impl Folders {
    /// A folder's own root.
    pub fn root_of(&self, f: &Folder) -> PathBuf {
        let _ = f;
        self.root.clone()
    }
    /// Finishes every action a crash interrupted.
    pub fn recover(&self) -> io::Result<usize> {
        Ok(0)
    }
    /// A folder's state.
    pub fn state(&self, f: &Folder) -> io::Result<MailboxState> {
        Ok(MailboxState::default())
    }
    /// Every folder.
    pub fn list(&self) -> io::Result<Vec<FolderInfo>> {
        Ok(Vec::new())
    }
    /// Makes a folder.
    pub fn create(&self, name: &str, seed: u128) -> Result<Folder, FolderError> {
        Err(FolderError::Refused("noSuchFolder"))
    }
    /// Renames a folder.
    pub fn rename(&self, f: &Folder, name: &str) -> Result<(), FolderError> {
        Ok(())
    }
    /// Removes a folder, its mail to Trash.
    pub fn remove(&self, f: &Folder) -> Result<usize, FolderError> {
        Ok(0)
    }
    /// Moves messages.
    pub fn move_to(
        &self,
        from: &Folder,
        to: &Folder,
        mids: &[Vec<u8>],
        now: i64,
    ) -> Result<usize, FolderError> {
        Ok(0)
    }
    /// Deletes to Trash.
    pub fn delete(&self, from: &Folder, mids: &[Vec<u8>], now: i64) -> Result<usize, FolderError> {
        Ok(0)
    }
    /// Deletes from Trash for good.
    pub fn purge(&self, mids: &[Vec<u8>]) -> Result<usize, FolderError> {
        Ok(0)
    }
    /// Empties Trash.
    pub fn empty_trash(&self) -> Result<usize, FolderError> {
        Ok(0)
    }
    /// Marks read or unread.
    pub fn mark(
        &self,
        f: &Folder,
        mids: &[Vec<u8>],
        read: bool,
        now: i64,
    ) -> Result<usize, FolderError> {
        Ok(0)
    }
    /// Searches.
    pub fn search(&self, query: &str, scope: Option<&Folder>) -> io::Result<Vec<Found>> {
        Ok(Vec::new())
    }
    /// Every MID of received mail, wherever it was filed.
    pub fn received_mids(&self) -> io::Result<BTreeSet<Vec<u8>>> {
        Ok(BTreeSet::new())
    }
}

#[cfg(test)]
impl Folders {
    /// The same folders, with a crash after `steps` disk effects (test only).
    fn crashing_after(root: &Path, steps: usize) -> Folders {
        let _ = steps;
        open(root)
    }
}

#[cfg(test)]
mod proptests;
#[cfg(test)]
mod tests;
