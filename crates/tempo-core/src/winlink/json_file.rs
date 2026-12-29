//! One small JSON file of the operator's own beside the mail ([`super::drafts`], [`super::contacts`]).
//!
//! Unlike `index.json` neither can be derived again from the messages, so two rules hold here that a
//! cache does not need. A write goes to a scratch file that is flushed and then renamed over the old
//! one, so a crash leaves the old file or the new one. And a file that is there but cannot be
//! understood is never written over: it is renamed to a name beside it that is free, and the caller
//! gets that name to show, while mail goes on opening.

use std::io;
use std::path::Path;

use serde::{de::DeserializeOwned, Serialize};

/// What reading one of these files gave.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct Read<T> {
    /// What the file holds. `None` when there is no file, or none that could be understood.
    pub value: Option<T>,
    /// The name a file that could not be understood was given.
    pub set_aside: Option<String>,
}

/// Reads the file at `path`, setting aside one that is not what it should be.
///
/// An error is a disk that would not answer, or a damaged file that could not be renamed: then
/// nothing may be written at `path`, or what it holds is lost.
pub(super) fn read<T: DeserializeOwned>(path: &Path) -> io::Result<Read<T>> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return Ok(Read {
                value: None,
                set_aside: None,
            })
        }
        Err(e) => return Err(e),
    };
    if let Ok(value) = serde_json::from_slice(&bytes) {
        return Ok(Read {
            value: Some(value),
            set_aside: None,
        });
    }
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let name = (1u32..)
        .map(|n| match n {
            1 => format!("{stem}-damaged.json"),
            n => format!("{stem}-damaged-{n}.json"),
        })
        .find(|name| !path.with_file_name(name).exists())
        .expect("an unbounded range always finds a free name");
    std::fs::rename(path, path.with_file_name(&name))?;
    Ok(Read {
        value: None,
        set_aside: Some(name),
    })
}

/// Writes `value` at `path`, whole or not at all, making the folder if it is not there yet.
pub(super) fn write<T: Serialize + ?Sized>(path: &Path, value: &T) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let json = serde_json::to_vec_pretty(value).map_err(io::Error::other)?;
    super::mailbox::write_atomic(path, &json)
}

/// Removes the file at `path`. One that is not there is not an error.
pub(super) fn remove(path: &Path) -> io::Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}
