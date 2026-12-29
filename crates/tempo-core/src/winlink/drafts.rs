//! The message being written, kept until it is queued or discarded.
//!
//! There is one, as there is one message on the Mail screen. It lives in two files at the mailbox
//! root, so it moves with the data folder like the mail:
//!
//! ```text
//! <root>/draft.json        the addresses, the subject and the text, as typed
//! <root>/draft-files.json  the files on it, as names and base64 bytes
//! ```
//!
//! Two, because the screen saves while the operator types: the text is small and changes all the
//! time, the files can be megabytes and hardly ever do. `draft.json` is the draft. Without it there
//! is none, and a files file left behind by a crash belongs to nothing: it is not read, and the next
//! draft takes it away.
//!
//! Nothing is checked here. A draft may hold an address that is not one yet, or a letter the wire
//! cannot carry: [`super::compose`] judges a message when it is queued.
//!
//! [`super::json_file`] says what holds for a crash in the middle of a write and for a file that
//! cannot be read. A second Nexus process on the same mailbox is not covered, as in
//! [`super::mailbox`]: the last one to save wins.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use super::json_file;

/// The draft's text, under the mailbox root.
pub const DRAFT_FILE: &str = "draft.json";
/// The draft's files, under the mailbox root.
pub const DRAFT_FILES_FILE: &str = "draft-files.json";

/// A save and a removal each touch both files, and commands run on threads of their own.
static DRAFT_LOCK: Mutex<()> = Mutex::new(());

/// One file on a message, as the screen holds it: its name, and its bytes as standard base64.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MailFile {
    /// The name it goes by.
    pub name: String,
    /// Its bytes, as standard base64.
    pub data: String,
}

/// What the operator has typed so far.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct DraftText {
    /// The To box, as typed.
    pub to: String,
    /// The Cc box, as typed.
    pub cc: String,
    /// The subject.
    pub subject: String,
    /// The text.
    pub body: String,
}

/// The draft as [`Drafts::load`] found it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Loaded {
    /// The text, or `None` when there is no draft.
    pub draft: Option<DraftText>,
    /// The files on it, in order.
    pub files: Vec<MailFile>,
    /// The names of files that could not be understood and were set aside.
    pub damaged: Vec<String>,
}

/// The draft of the mailbox rooted at a directory. Holds only a path, like [`super::mailbox::Mailbox`].
#[derive(Debug, Clone)]
pub struct Drafts {
    root: PathBuf,
}

/// Names the draft of the mailbox rooted at `root`. Creates nothing.
pub fn open(root: &Path) -> Drafts {
    Drafts {
        root: root.to_path_buf(),
    }
}

impl Drafts {
    /// The draft, if there is one. Writes nothing, except to set a damaged file aside.
    pub fn load(&self) -> io::Result<Loaded> {
        let _g = DRAFT_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let text = json_file::read::<DraftText>(&self.root.join(DRAFT_FILE))?;
        let mut out = Loaded {
            draft: text.value,
            files: Vec::new(),
            damaged: text.set_aside.into_iter().collect(),
        };
        if out.draft.is_some() {
            let files = json_file::read(&self.root.join(DRAFT_FILES_FILE))?;
            out.files = files.value.unwrap_or_default();
            out.damaged.extend(files.set_aside);
        }
        Ok(out)
    }

    /// Keeps the text, and with `Some` the files too; `None` leaves the files as they were last
    /// kept for this draft.
    pub fn save(&self, text: &DraftText, files: Option<&[MailFile]>) -> io::Result<()> {
        let _g = DRAFT_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let (draft_path, files_path) =
            (self.root.join(DRAFT_FILE), self.root.join(DRAFT_FILES_FILE));
        match files {
            Some(files) if !files.is_empty() => json_file::write(&files_path, files)?,
            None if draft_path.exists() => {}
            _ => json_file::remove(&files_path)?,
        }
        json_file::write(&draft_path, text)
    }

    /// Removes the draft: it was queued, or the operator discarded it. The text goes first, because
    /// without it there is no draft.
    pub fn remove(&self) -> io::Result<()> {
        let _g = DRAFT_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        json_file::remove(&self.root.join(DRAFT_FILE))?;
        json_file::remove(&self.root.join(DRAFT_FILES_FILE))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("wl-draft-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        root
    }

    fn text(body: &str) -> DraftText {
        DraftText {
            to: "W1AW, ".into(),
            cc: String::new(),
            subject: "Bridge".into(),
            body: body.into(),
        }
    }

    fn file(name: &str, data: &str) -> MailFile {
        MailFile {
            name: name.into(),
            data: data.into(),
        }
    }

    #[test]
    fn a_draft_comes_back_as_typed_with_its_files() {
        let root = tmp("round");
        let d = open(&root);
        assert_eq!(d.load().unwrap(), Loaded::default(), "no draft yet");
        assert!(!root.exists(), "and looking for one makes nothing");
        // Half an address and letters the wire cannot carry: a draft is not judged.
        let files = [file("a.txt", "NzM="), file("b.bin", "AAE=")];
        d.save(&text("Die Brücke ist"), Some(&files)).unwrap();
        // Another handle, as another launch has.
        let again = open(&root).load().unwrap();
        assert_eq!(again.draft, Some(text("Die Brücke ist")));
        assert_eq!(again.files, files);
        assert!(again.damaged.is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn saving_the_text_alone_keeps_the_files() {
        let root = tmp("text-only");
        let d = open(&root);
        let files = [file("a.txt", "NzM=")];
        d.save(&text("one"), Some(&files)).unwrap();
        d.save(&text("one two"), None).unwrap();
        let now = d.load().unwrap();
        assert_eq!(now.draft, Some(text("one two")));
        assert_eq!(now.files, files);
        // The last file taken off the message is off the draft.
        d.save(&text("one two"), Some(&[])).unwrap();
        assert!(d.load().unwrap().files.is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_removed_draft_leaves_nothing_for_the_next_one() {
        let root = tmp("remove");
        let d = open(&root);
        d.save(&text("private"), Some(&[file("a.txt", "NzM=")]))
            .unwrap();
        d.remove().unwrap();
        assert_eq!(d.load().unwrap(), Loaded::default());
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
        d.remove().expect("removing none is not an error");
        // A crash between the two removals leaves the files: they join no other draft.
        std::fs::write(
            root.join(DRAFT_FILES_FILE),
            br#"[{"name":"old.txt","data":"NzM="}]"#,
        )
        .unwrap();
        assert!(
            d.load().unwrap().files.is_empty(),
            "files with no draft are none"
        );
        d.save(&text("new"), None).unwrap();
        assert!(d.load().unwrap().files.is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_write_that_cannot_finish_leaves_the_old_draft_whole() {
        let root = tmp("crash");
        let d = open(&root);
        d.save(&text("old"), None).unwrap();
        let old = std::fs::read(root.join(DRAFT_FILE)).unwrap();
        // The scratch file cannot be made, which stops the write before the rename, as a crash does.
        let scratch = root.join(format!("draft.tmp.{}", std::process::id()));
        std::fs::create_dir(&scratch).unwrap();
        assert!(d.save(&text("new and longer"), None).is_err());
        assert_eq!(std::fs::read(root.join(DRAFT_FILE)).unwrap(), old);
        std::fs::remove_dir(&scratch).unwrap();
        // Half a scratch file, as a crash leaves it, is not the draft.
        std::fs::write(&scratch, br#"{"to":"W1A"#).unwrap();
        assert_eq!(d.load().unwrap().draft, Some(text("old")));
        d.save(&text("new"), None).unwrap();
        assert_eq!(d.load().unwrap().draft, Some(text("new")));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_damaged_draft_is_set_aside_and_named_and_never_written_over() {
        let root = tmp("damaged");
        std::fs::create_dir_all(&root).unwrap();
        let d = open(&root);
        for (damage, name) in [
            (&b"{\"to\":\"W1AW\",\"bo"[..], "draft-damaged.json"),
            (&b""[..], "draft-damaged-2.json"),
        ] {
            std::fs::write(root.join(DRAFT_FILE), damage).unwrap();
            let got = d.load().unwrap();
            assert_eq!(got.draft, None);
            assert_eq!(got.damaged, [name]);
            assert_eq!(std::fs::read(root.join(name)).unwrap(), damage);
        }
        assert_eq!(d.load().unwrap(), Loaded::default(), "said once");
        // Damaged files cost the files, not the text.
        d.save(&text("kept"), None).unwrap();
        std::fs::write(root.join(DRAFT_FILES_FILE), b"[{").unwrap();
        let got = d.load().unwrap();
        assert_eq!(got.draft, Some(text("kept")));
        assert_eq!(got.damaged, ["draft-files-damaged.json"]);
        let _ = std::fs::remove_dir_all(&root);
    }
}
