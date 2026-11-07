//! Mail on its way out: the outbox, the sent copies, and what a server declined.
//!
//! Three folders beside the received mail, each a whole [`super::mailbox`] with its own blobs,
//! index and journal, so everything that module and [`super::restore`] promise about a folder holds
//! here without a second implementation:
//!
//! ```text
//! <root>/messages/            received mail
//! <root>/outbox/messages/     composed and not yet taken by a server
//! <root>/sent/messages/       taken by a server
//! <root>/declined/messages/   a server said it already has it, or refuses it
//! ```
//!
//! Each folder's journal `Received` row is when the message arrived in *that folder*.
//!
//! **Why `declined` is not `sent`.** FBB has one character for both "I already have it" and "I
//! refuse it". A message that crossed in a session whose acknowledgement was lost comes back as `-`
//! the next time it is offered, and so does one a server will not take, and only the operator can
//! read which from the message. Filing the second kind under Sent would be telling them it went.
//!
//! **Nothing that crossed is ever deleted.** §97.309(b)(3) lets a Regional Director require a record
//! of what a station sent, so the copy in `sent` or `declined` stays. [`Outbox::cancel`] removes
//! only a message that is still in the outbox, which never left this computer as far as this
//! station knows.
//!
//! The order in [`Outbox::file`] is copy, then journal, then remove: a crash leaves the message in
//! both folders, and the next session offers it again and files it again under the same name.
//! Mail cannot be lost in any of the gaps.

use std::io;
use std::path::{Path, PathBuf};

use super::journal::{self, Event};
use super::mailbox::{self, Mailbox};
use super::message::{assemble_b2, parse_b2, Message};
use super::restore;

/// The outbox folder under the mailbox root.
pub const OUTBOX_DIR: &str = "outbox";
/// The sent folder under the mailbox root.
pub const SENT_DIR: &str = "sent";
/// The declined folder under the mailbox root.
pub const DECLINED_DIR: &str = "declined";

/// The outbox and its two destinations. Holds only a path, like [`Mailbox`].
#[derive(Debug, Clone)]
pub struct Outbox {
    /// The mailbox root.
    root: PathBuf,
}

/// Names the outbox of the mailbox rooted at `root`. Creates nothing.
pub fn open(root: &Path) -> Outbox {
    Outbox {
        root: root.to_path_buf(),
    }
}

impl Outbox {
    /// A folder's own root.
    fn folder(&self, name: &str) -> PathBuf {
        self.root.join(name)
    }

    /// The outbox as a mailbox.
    fn queue_box(&self) -> Mailbox {
        mailbox::open(&self.folder(OUTBOX_DIR))
    }

    /// Whether this MID is already used by any message on this station, in any folder.
    pub fn knows(&self, mid: &[u8]) -> bool {
        [
            self.root.clone(),
            self.folder(OUTBOX_DIR),
            self.folder(SENT_DIR),
            self.folder(DECLINED_DIR),
        ]
        .iter()
        .any(|root| mailbox::open(root).read(mid).is_ok())
    }

    /// Puts a composed message in the outbox, at `now`.
    pub fn queue(&self, msg: &Message, now: i64) -> io::Result<()> {
        let blob = assemble_b2(msg)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, format!("{e:?}")))?;
        self.queue_box().store(&msg.mid, &blob)?;
        journal::open(&self.folder(OUTBOX_DIR)).append(&Event::Received {
            mid: msg.mid.clone(),
            at: now,
        })
    }

    /// Everything waiting to go, oldest first, and how many blobs could not be read as messages.
    ///
    /// A blob that will not parse is counted and left alone. It is on disk and it is the operator's,
    /// and refusing to send the rest of the outbox over it would be worse.
    pub fn pending(&self) -> io::Result<(Vec<Message>, usize)> {
        let root = self.folder(OUTBOX_DIR);
        let state = restore::restore(&root)?;
        let queue = self.queue_box();
        let mut mids: Vec<&Vec<u8>> = state.index.entries.iter().map(|e| &e.mid).collect();
        mids.sort_by_key(|mid| (state.arrived.get(*mid).copied(), mid.as_slice()));
        let mut unreadable = 0;
        let mut out = Vec::with_capacity(mids.len());
        for mid in mids {
            match queue.read(mid).ok().and_then(|b| parse_b2(&b).ok()) {
                Some(msg) => out.push(msg),
                None => unreadable += 1,
            }
        }
        Ok((out, unreadable))
    }

    /// Files a message the server took under `sent`.
    pub fn mark_sent(&self, mid: &[u8], now: i64) -> io::Result<()> {
        self.file(mid, SENT_DIR, now)
    }

    /// Files a message the server declined under `declined`.
    pub fn mark_declined(&self, mid: &[u8], now: i64) -> io::Result<()> {
        self.file(mid, DECLINED_DIR, now)
    }

    /// Moves a message out of the outbox. See the module header for the order.
    fn file(&self, mid: &[u8], folder: &str, now: i64) -> io::Result<()> {
        let queue = self.queue_box();
        let blob = queue.read(mid)?;
        let root = self.folder(folder);
        mailbox::open(&root).store(mid, &blob)?;
        journal::open(&root).append(&Event::Received {
            mid: mid.to_vec(),
            at: now,
        })?;
        queue.remove(mid)
    }

    /// Takes back a message that has not gone. It is removed outright: nothing crossed, so there
    /// is nothing a record would be a record of.
    pub fn cancel(&self, mid: &[u8]) -> io::Result<()> {
        self.queue_box().remove(mid)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::winlink::compose::{build, Draft};

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("wl-outbox-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn message(mid: &[u8]) -> Message {
        build(
            &Draft {
                from: "N0CALL".into(),
                to: vec!["W1AW".into()],
                cc: Vec::new(),
                subject: "s".into(),
                body: "b".into(),
            },
            mid.to_vec(),
            0,
        )
        .unwrap()
    }

    fn mids(root: &Path, folder: &str) -> Vec<Vec<u8>> {
        restore::restore(&root.join(folder))
            .unwrap()
            .index
            .entries
            .into_iter()
            .map(|e| e.mid)
            .collect()
    }

    #[test]
    fn pending_is_oldest_first_whatever_the_mids_sort_as() {
        let root = tmp("order");
        let outbox = open(&root);
        outbox.queue(&message(b"ZZZ"), 100).unwrap();
        outbox.queue(&message(b"AAA"), 200).unwrap();
        let (pending, unreadable) = outbox.pending().unwrap();
        assert_eq!(unreadable, 0);
        let order: Vec<&[u8]> = pending.iter().map(|m| m.mid.as_slice()).collect();
        assert_eq!(order, [&b"ZZZ"[..], b"AAA"]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_sent_message_leaves_the_outbox_and_its_whole_text_is_kept() {
        let root = tmp("sent");
        let outbox = open(&root);
        let msg = message(b"AAA");
        outbox.queue(&msg, 100).unwrap();
        outbox.mark_sent(b"AAA", 200).unwrap();
        assert!(outbox.pending().unwrap().0.is_empty());
        let kept = mailbox::open(&root.join(SENT_DIR)).read(b"AAA").unwrap();
        assert_eq!(parse_b2(&kept).unwrap(), msg);
        let state = restore::restore(&root.join(SENT_DIR)).unwrap();
        assert_eq!(state.arrived.get(&b"AAA"[..]), Some(&200));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_declined_message_is_not_filed_as_sent() {
        let root = tmp("declined");
        let outbox = open(&root);
        outbox.queue(&message(b"AAA"), 100).unwrap();
        outbox.mark_declined(b"AAA", 200).unwrap();
        assert!(outbox.pending().unwrap().0.is_empty());
        assert!(mids(&root, SENT_DIR).is_empty());
        assert_eq!(mids(&root, DECLINED_DIR), [b"AAA".to_vec()]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_outbox_does_not_appear_in_the_inbox() {
        let root = tmp("apart");
        let outbox = open(&root);
        outbox.queue(&message(b"AAA"), 100).unwrap();
        outbox.mark_sent(b"AAA", 200).unwrap();
        outbox.queue(&message(b"BBB"), 300).unwrap();
        assert!(restore::restore(&root).unwrap().index.entries.is_empty());
        assert!(mailbox::open(&root)
            .rebuild_index()
            .unwrap()
            .entries
            .is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A crash after the copy leaves the message in both folders. Offered and filed again, it ends
    /// up in one, and the arrival in `sent` is still the first.
    #[test]
    fn filing_twice_after_a_crash_ends_in_one_folder_with_the_first_time_kept() {
        let root = tmp("twice");
        let outbox = open(&root);
        let msg = message(b"AAA");
        outbox.queue(&msg, 100).unwrap();
        outbox.mark_sent(b"AAA", 200).unwrap();
        outbox.queue(&msg, 100).unwrap();
        outbox.mark_sent(b"AAA", 300).unwrap();
        assert!(mids(&root, OUTBOX_DIR).is_empty());
        let state = restore::restore(&root.join(SENT_DIR)).unwrap();
        assert_eq!(state.arrived.get(&b"AAA"[..]), Some(&200));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn cancelling_removes_it_and_cancelling_again_is_harmless() {
        let root = tmp("cancel");
        let outbox = open(&root);
        outbox.queue(&message(b"AAA"), 100).unwrap();
        outbox.cancel(b"AAA").unwrap();
        outbox.cancel(b"AAA").unwrap();
        assert!(outbox.pending().unwrap().0.is_empty());
        assert!(mids(&root, OUTBOX_DIR).is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_blob_that_will_not_parse_is_counted_and_the_rest_still_go() {
        let root = tmp("bad");
        let outbox = open(&root);
        outbox.queue(&message(b"AAA"), 100).unwrap();
        mailbox::open(&root.join(OUTBOX_DIR))
            .store(b"BAD", b"not a message")
            .unwrap();
        let (pending, unreadable) = outbox.pending().unwrap();
        assert_eq!(pending.len(), 1);
        assert_eq!(unreadable, 1);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_mid_in_any_folder_is_known() {
        let root = tmp("knows");
        let outbox = open(&root);
        assert!(!outbox.knows(b"AAA"));
        outbox.queue(&message(b"AAA"), 100).unwrap();
        assert!(outbox.knows(b"AAA"));
        outbox.mark_sent(b"AAA", 200).unwrap();
        assert!(outbox.knows(b"AAA"), "still known once sent");
        mailbox::open(&root).store(b"BBB", b"x").unwrap();
        assert!(outbox.knows(b"BBB"), "known from the inbox too");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_hostile_mid_cannot_leave_the_folder() {
        let root = tmp("hostile");
        let outbox = open(&root);
        assert!(outbox.cancel(b"../../etc").is_err());
        assert!(outbox.mark_sent(b"../x", 0).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }
}
