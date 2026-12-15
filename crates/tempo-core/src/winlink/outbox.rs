//! Mail on its way out: the outbox, what may have crossed, sent copies, and what a server refused.
//!
//! Four folders beside the received mail, each a whole [`super::mailbox`] with its own blobs, index
//! and journal, so everything that module and [`super::restore`] promise about a folder holds here
//! without a second implementation:
//!
//! ```text
//! <root>/messages/              received mail
//! <root>/outbox/messages/       composed, and not yet sent to anyone
//! <root>/unconfirmed/messages/  started crossing, and the server has not said it got it
//! <root>/sent/messages/         a server has it
//! <root>/declined/messages/     a server would not take it
//! ```
//!
//! Each folder's journal `Received` row is when the message arrived in *that folder*.
//!
//! **`unconfirmed` is a state of knowledge, and the reason `declined` can be trusted.** A message
//! moves there *before* its bytes are written ([`Outbox::mark_transferring`]), because FBB's
//! acknowledgement is the peer's next line and a socket can drop before it. From then on nobody on
//! this side knows whether it arrived. It is offered again next session under the same MID, and the
//! server's answer settles it:
//!
//! | answer | never sent by us | in `unconfirmed` |
//! |---|---|---|
//! | `+` | it crosses | it crosses again |
//! | `-` (does not want it) | `declined`: it cannot be our delivery | `sent`: it has what we sent |
//! | `R` (refused) | `declined` | `declined` |
//! | `=` (later) | stays put | stays put |
//!
//! Without the middle column, `-` meant two opposite things and delivered mail read as refused.
//!
//! **Nothing that may have crossed is ever deleted by this module.** §97.309(b)(3) lets a Regional
//! Director require a record of what a station sent, so the copy in `sent`, `declined` or
//! `unconfirmed` stays. [`Outbox::cancel`] removes only what is still in the outbox, which never
//! left this computer. The operator may still delete a copy to Trash and empty Trash
//! ([`super::folders`]); that is their decision, made with a confirm, never one taken for them.
//!
//! Every move is copy, then journal, then remove: a crash leaves the message in two folders, and
//! the next session offers it once and files it again under the same name. Mail cannot be lost in
//! any of the gaps, and a message found in both `outbox` and `unconfirmed` counts as unconfirmed.

use std::io;
use std::path::{Path, PathBuf};

use super::journal::{self, Event};
use super::mailbox::{self, Mailbox};
use super::message::{assemble_b2, parse_b2, Message};
use super::restore;

/// The outbox folder under the mailbox root.
pub const OUTBOX_DIR: &str = "outbox";
/// The folder for what started crossing and has not been confirmed, under the mailbox root.
pub const UNCONFIRMED_DIR: &str = "unconfirmed";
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

    /// The folder of what may have crossed, as a mailbox.
    fn unconfirmed_box(&self) -> Mailbox {
        mailbox::open(&self.folder(UNCONFIRMED_DIR))
    }

    /// Whether this MID is already used by any message on this station, in any folder: Trash and
    /// the operator's own folders included. A folder list that cannot be read counts as known, so a
    /// new message never takes a MID that might be in use.
    pub fn knows(&self, mid: &[u8]) -> bool {
        match super::folders::open(&self.root).every_root() {
            Ok(roots) => roots
                .iter()
                .any(|root| mailbox::open(root).read(mid).is_ok()),
            Err(_) => true,
        }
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

    /// Everything to offer: what may already have crossed first, then what is waiting, each oldest
    /// first, and how many blobs could not be read as messages.
    ///
    /// Unconfirmed mail goes first because the operator is waiting to hear about it. A blob that will
    /// not parse is counted and left alone. It is on disk and it is the operator's, and refusing to
    /// send the rest over it would be worse.
    pub fn pending(&self) -> io::Result<(Vec<Message>, usize)> {
        let mut out: Vec<Message> = Vec::new();
        let mut unreadable = 0;
        for name in [UNCONFIRMED_DIR, OUTBOX_DIR] {
            let root = self.folder(name);
            let state = restore::restore(&root)?;
            let folder = mailbox::open(&root);
            let mut mids: Vec<&Vec<u8>> = state.index.entries.iter().map(|e| &e.mid).collect();
            mids.sort_by_key(|mid| (state.arrived.get(*mid).copied(), mid.as_slice()));
            for mid in mids {
                if out.iter().any(|m| &m.mid == mid) {
                    continue;
                }
                match folder.read(mid).ok().and_then(|b| parse_b2(&b).ok()) {
                    Some(msg) => out.push(msg),
                    None => unreadable += 1,
                }
            }
        }
        Ok((out, unreadable))
    }

    /// Records that this message is about to cross. Call it **before** writing any of its bytes.
    /// A message already unconfirmed stays as it is, keeping the time it first crossed.
    pub fn mark_transferring(&self, mid: &[u8], now: i64) -> io::Result<()> {
        let unconfirmed = self.unconfirmed_box();
        if unconfirmed.read(mid).is_ok() {
            return self.queue_box().remove(mid);
        }
        let blob = self.queue_box().read(mid)?;
        unconfirmed.store(mid, &blob)?;
        journal::open(&self.folder(UNCONFIRMED_DIR)).append(&Event::Received {
            mid: mid.to_vec(),
            at: now,
        })?;
        self.queue_box().remove(mid)
    }

    /// Whether this message has started crossing in some session and has not been settled.
    pub fn is_unconfirmed(&self, mid: &[u8]) -> bool {
        self.unconfirmed_box().read(mid).is_ok()
    }

    /// Files a message the server has under `sent`.
    pub fn mark_sent(&self, mid: &[u8], now: i64) -> io::Result<()> {
        self.file(mid, SENT_DIR, now)
    }

    /// Files a message the server would not take under `declined`.
    pub fn mark_declined(&self, mid: &[u8], now: i64) -> io::Result<()> {
        self.file(mid, DECLINED_DIR, now)
    }

    /// Moves a message to where it ends up, from wherever it is. See the module header for the order.
    fn file(&self, mid: &[u8], folder: &str, now: i64) -> io::Result<()> {
        let queue = self.queue_box();
        let unconfirmed = self.unconfirmed_box();
        let blob = unconfirmed.read(mid).or_else(|_| queue.read(mid))?;
        let root = self.folder(folder);
        mailbox::open(&root).store(mid, &blob)?;
        journal::open(&root).append(&Event::Received {
            mid: mid.to_vec(),
            at: now,
        })?;
        unconfirmed.remove(mid)?;
        queue.remove(mid)
    }

    /// Takes back a message that has not gone. It is removed outright: nothing crossed, so there
    /// is nothing a record would be a record of. An unconfirmed message cannot be taken back: it may
    /// have crossed, and this reaches only the outbox.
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
                attachments: Vec::new(),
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
    fn a_message_that_may_have_crossed_moves_out_of_the_outbox_and_is_offered_first() {
        let root = tmp("unconfirmed");
        let outbox = open(&root);
        outbox.queue(&message(b"AAA"), 100).unwrap();
        outbox.queue(&message(b"BBB"), 200).unwrap();
        outbox.mark_transferring(b"BBB", 300).unwrap();
        assert_eq!(mids(&root, OUTBOX_DIR), [b"AAA".to_vec()]);
        assert_eq!(mids(&root, UNCONFIRMED_DIR), [b"BBB".to_vec()]);
        assert!(outbox.is_unconfirmed(b"BBB"));
        assert!(!outbox.is_unconfirmed(b"AAA"));
        let (pending, _) = outbox.pending().unwrap();
        let order: Vec<&[u8]> = pending.iter().map(|m| m.mid.as_slice()).collect();
        assert_eq!(order, [&b"BBB"[..], b"AAA"]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn crossing_again_keeps_the_time_it_first_crossed() {
        let root = tmp("again");
        let outbox = open(&root);
        outbox.queue(&message(b"AAA"), 100).unwrap();
        outbox.mark_transferring(b"AAA", 200).unwrap();
        outbox.mark_transferring(b"AAA", 300).unwrap();
        let state = restore::restore(&root.join(UNCONFIRMED_DIR)).unwrap();
        assert_eq!(state.arrived.get(&b"AAA"[..]), Some(&200));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_crash_between_the_copy_and_the_remove_offers_it_once_and_files_it_from_both() {
        let root = tmp("both");
        let outbox = open(&root);
        let msg = message(b"AAA");
        outbox.queue(&msg, 100).unwrap();
        mailbox::open(&root.join(UNCONFIRMED_DIR))
            .store(b"AAA", &assemble_b2(&msg).unwrap())
            .unwrap();
        assert_eq!(outbox.pending().unwrap().0.len(), 1, "offered twice");
        outbox.mark_sent(b"AAA", 200).unwrap();
        assert!(mids(&root, OUTBOX_DIR).is_empty());
        assert!(mids(&root, UNCONFIRMED_DIR).is_empty());
        assert_eq!(mids(&root, SENT_DIR), [b"AAA".to_vec()]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn an_unconfirmed_message_cannot_be_taken_back() {
        let root = tmp("nocancel");
        let outbox = open(&root);
        outbox.queue(&message(b"AAA"), 100).unwrap();
        outbox.mark_transferring(b"AAA", 200).unwrap();
        outbox.cancel(b"AAA").unwrap();
        assert_eq!(mids(&root, UNCONFIRMED_DIR), [b"AAA".to_vec()]);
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
