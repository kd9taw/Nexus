//! The folder actions, one promise at a time. The crash-at-any-point property is in `proptests.rs`.

use super::*;
use crate::winlink::journal::{self, Event};
use crate::winlink::mailbox;
use crate::winlink::message::{assemble_b2, Message};
use crate::winlink::outbox;

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("wl-folders-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn message(mid: &str, from: &str, to: &str, subject: &str, body: &str) -> Message {
    Message {
        mid: mid.as_bytes().to_vec(),
        headers: vec![
            (b"Date".to_vec(), b"2026/12/01 12:00".to_vec()),
            (b"From".to_vec(), from.as_bytes().to_vec()),
            (b"To".to_vec(), to.as_bytes().to_vec()),
            (b"Subject".to_vec(), subject.as_bytes().to_vec()),
        ]
        .into_iter()
        .collect(),
        body: body.as_bytes().to_vec(),
        attachments: Vec::new(),
    }
}

/// What the session driver does with a received message: store it, then journal its arrival.
fn receive(root: &Path, mid: &str, at: i64) {
    let m = message(mid, "W1AW", "N0CALL", &format!("Subject {mid}"), "Body\r\n");
    mailbox::open(root)
        .store(&m.mid, &assemble_b2(&m).unwrap())
        .unwrap();
    journal::open(root)
        .append(&Event::Received {
            mid: m.mid.clone(),
            at,
        })
        .unwrap();
}

/// A message filed in `sent`, `declined` or `unconfirmed` the way the session files it.
fn file_outbound(root: &Path, mid: &str, to: Folder) {
    let ob = outbox::open(root);
    ob.queue(&message(mid, "N0CALL", "W1AW", "Out", "Out\r\n"), 100)
        .unwrap();
    match to {
        Folder::Sent => ob.mark_sent(mid.as_bytes(), 200).unwrap(),
        Folder::Declined => ob.mark_declined(mid.as_bytes(), 200).unwrap(),
        Folder::Unconfirmed => ob.mark_transferring(mid.as_bytes(), 200).unwrap(),
        Folder::Outbox => {}
        other => panic!("not an outbound folder: {other:?}"),
    }
}

fn mids(f: &Folders, folder: &Folder) -> Vec<Vec<u8>> {
    f.state(folder)
        .unwrap()
        .index
        .entries
        .into_iter()
        .map(|e| e.mid)
        .collect()
}

fn ids(list: &[&str]) -> Vec<Vec<u8>> {
    list.iter().map(|m| m.as_bytes().to_vec()).collect()
}

fn info<'a>(list: &'a [FolderInfo], folder: &Folder) -> &'a FolderInfo {
    list.iter()
        .find(|i| &i.folder == folder)
        .unwrap_or_else(|| panic!("{folder:?} is not in the folder list: {list:?}"))
}

fn refused<T: std::fmt::Debug>(r: Result<T, FolderError>) -> &'static str {
    match r {
        Err(FolderError::Refused(token)) => token,
        other => panic!("expected a refusal, got {other:?}"),
    }
}

#[test]
fn folder_keys_round_trip_and_nothing_else_parses() {
    let all = [
        Folder::Inbox,
        Folder::Outbox,
        Folder::Unconfirmed,
        Folder::Sent,
        Folder::Declined,
        Folder::Trash,
        Folder::User("u-1a2b3c".into()),
    ];
    for f in all {
        assert_eq!(Folder::parse(&f.key()), Some(f.clone()), "{f:?}");
    }
    for bad in [
        "",
        "Inbox",
        "u-",
        "u-../x",
        "u-A/B",
        "folders",
        "u-has space",
        "../trash",
    ] {
        assert_eq!(Folder::parse(bad), None, "{bad:?} must not name a folder");
    }
}

// ── 1. Delete moves to Trash from every folder, Sent included. ──────────────────────────────────

#[test]
fn delete_moves_to_trash_from_every_folder_sent_included() {
    let root = tmp("delete-all");
    let f = open(&root);
    receive(&root, "INBOX1", 100);
    file_outbound(&root, "SENT1", Folder::Sent);
    file_outbound(&root, "DECL1", Folder::Declined);
    file_outbound(&root, "UNCF1", Folder::Unconfirmed);
    let user = f.create("Nets", 1).unwrap();
    receive(&root, "INBOX2", 150);
    f.move_to(&Folder::Inbox, &user, &ids(&["INBOX2"]), 160)
        .unwrap();

    for (from, mid) in [
        (Folder::Inbox, "INBOX1"),
        (Folder::Sent, "SENT1"),
        (Folder::Declined, "DECL1"),
        (Folder::Unconfirmed, "UNCF1"),
        (user.clone(), "INBOX2"),
    ] {
        let before = mailbox::open(&f.root_of(&from))
            .read(mid.as_bytes())
            .unwrap();
        assert_eq!(f.delete(&from, &ids(&[mid]), 300).unwrap(), 1, "{from:?}");
        assert!(
            !mids(&f, &from).contains(&mid.as_bytes().to_vec()),
            "{from:?} still holds it"
        );
        let kept = mailbox::open(&f.root_of(&Folder::Trash))
            .read(mid.as_bytes())
            .unwrap();
        assert_eq!(
            kept, before,
            "the message in Trash is the message, byte for byte"
        );
    }
    assert_eq!(mids(&f, &Folder::Trash).len(), 5);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_deleted_message_keeps_its_arrival_and_its_read_state() {
    let root = tmp("delete-carry");
    let f = open(&root);
    receive(&root, "AAA", 100);
    receive(&root, "BBB", 200);
    f.mark(&Folder::Inbox, &ids(&["AAA"]), true, 250).unwrap();
    f.delete(&Folder::Inbox, &ids(&["AAA", "BBB"]), 300)
        .unwrap();
    let trash = f.state(&Folder::Trash).unwrap();
    assert_eq!(trash.arrived.get(&b"AAA"[..]), Some(&100));
    assert_eq!(trash.arrived.get(&b"BBB"[..]), Some(&200));
    assert_eq!(trash.unread.iter().collect::<Vec<_>>(), [&b"BBB".to_vec()]);
    let _ = std::fs::remove_dir_all(&root);
}

// ── 2. Delete in Trash is permanent (the confirm and its count are the UI's). ────────────────────

#[test]
fn delete_in_trash_is_refused_and_purge_is_permanent() {
    let root = tmp("purge");
    let f = open(&root);
    receive(&root, "AAA", 100);
    receive(&root, "BBB", 200);
    f.delete(&Folder::Inbox, &ids(&["AAA", "BBB"]), 300)
        .unwrap();
    assert_eq!(
        refused(f.delete(&Folder::Trash, &ids(&["AAA"]), 400)),
        "trashIsPermanent",
        "Delete in Trash is the permanent one and goes by its own name"
    );
    assert_eq!(f.purge(&ids(&["AAA"])).unwrap(), 1);
    assert_eq!(mids(&f, &Folder::Trash), ids(&["BBB"]));
    assert!(mailbox::open(&f.root_of(&Folder::Trash))
        .read(b"AAA")
        .is_err());
    assert!(!f.received_mids().unwrap().contains(&b"AAA"[..]));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn emptying_trash_removes_everything_in_it_and_says_how_many() {
    let root = tmp("empty");
    let f = open(&root);
    for (i, mid) in ["AAA", "BBB", "CCC"].iter().enumerate() {
        receive(&root, mid, 100 + i as i64);
    }
    f.delete(&Folder::Inbox, &ids(&["AAA", "BBB"]), 300)
        .unwrap();
    assert_eq!(f.empty_trash().unwrap(), 2);
    assert!(mids(&f, &Folder::Trash).is_empty());
    assert_eq!(
        mids(&f, &Folder::Inbox),
        ids(&["CCC"]),
        "nothing else is touched"
    );
    assert_eq!(
        f.empty_trash().unwrap(),
        0,
        "an empty Trash empties to nothing"
    );
    let _ = std::fs::remove_dir_all(&root);
}

// ── 3. An Outbox message is taken back, never deleted while queued. ─────────────────────────────

#[test]
fn an_outbox_message_is_never_deleted_or_moved() {
    let root = tmp("outbox");
    let f = open(&root);
    file_outbound(&root, "QUEUED", Folder::Outbox);
    let user = f.create("Nets", 1).unwrap();
    assert_eq!(
        refused(f.delete(&Folder::Outbox, &ids(&["QUEUED"]), 300)),
        "outboxTakeBack"
    );
    assert_eq!(
        refused(f.move_to(&Folder::Outbox, &user, &ids(&["QUEUED"]), 300)),
        "notMovable"
    );
    assert_eq!(mids(&f, &Folder::Outbox), ids(&["QUEUED"]));
    assert!(mids(&f, &Folder::Trash).is_empty());
    let _ = std::fs::remove_dir_all(&root);
}

// ── 5. A user folder can be made, renamed and removed; removing one moves its mail to Trash. ───

#[test]
fn a_user_folder_is_made_renamed_and_removed_and_its_mail_goes_to_trash() {
    let root = tmp("user");
    let f = open(&root);
    let nets = f.create("  Nets  ", 1).unwrap();
    assert!(matches!(nets, Folder::User(_)));
    assert_eq!(info(&f.list().unwrap(), &nets).name, "Nets", "trimmed");

    f.rename(&nets, "Weekly nets").unwrap();
    assert_eq!(info(&f.list().unwrap(), &nets).name, "Weekly nets");

    receive(&root, "AAA", 100);
    receive(&root, "BBB", 200);
    f.move_to(&Folder::Inbox, &nets, &ids(&["AAA", "BBB"]), 300)
        .unwrap();
    assert_eq!(f.remove(&nets, 440).unwrap(), 2);
    let list = f.list().unwrap();
    assert!(list.iter().all(|i| i.folder != nets), "gone from the list");
    assert!(!f.root_of(&nets).exists(), "gone from the disk");
    assert_eq!(mids(&f, &Folder::Trash), ids(&["AAA", "BBB"]));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn folder_names_are_checked() {
    let root = tmp("names");
    let f = open(&root);
    assert_eq!(refused(f.create("   ", 1)), "folderNameEmpty");
    assert_eq!(
        refused(f.create(&"x".repeat(FOLDER_NAME_MAX + 1), 1)),
        "folderNameLong"
    );
    assert!(f.create(&"x".repeat(FOLDER_NAME_MAX), 1).is_ok());
    assert_eq!(refused(f.create("bad\nname", 2)), "folderNameEmpty");
    let a = f.create("Nets", 3).unwrap();
    assert_eq!(refused(f.create("nets", 4)), "folderNameTaken");
    let b = f.create("Traffic", 5).unwrap();
    assert_eq!(refused(f.rename(&b, "NETS")), "folderNameTaken");
    f.rename(&a, "NETS").unwrap(); // its own name in another case is not taken
    assert_eq!(refused(f.rename(&Folder::Inbox, "x")), "noSuchFolder");
    assert_eq!(refused(f.remove(&Folder::Trash, 0)), "noSuchFolder");
    assert_eq!(
        refused(f.rename(&Folder::User("u-nothere".into()), "x")),
        "noSuchFolder"
    );
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_folder_made_twice_with_the_same_seed_gets_two_ids() {
    let root = tmp("seed");
    let f = open(&root);
    let a = f.create("One", 7).unwrap();
    let b = f.create("Two", 7).unwrap();
    assert_ne!(a, b);
    let _ = std::fs::remove_dir_all(&root);
}

// ── 6. Move works on a multi-selection. ──────────────────────────────────────────────────────────

#[test]
fn move_works_on_a_selection_and_carries_arrival_and_read_state() {
    let root = tmp("move");
    let f = open(&root);
    receive(&root, "AAA", 100);
    receive(&root, "BBB", 200);
    receive(&root, "CCC", 300);
    f.mark(&Folder::Inbox, &ids(&["AAA"]), true, 350).unwrap();
    let nets = f.create("Nets", 1).unwrap();
    assert_eq!(
        f.move_to(&Folder::Inbox, &nets, &ids(&["AAA", "BBB", "NOTHERE"]), 400)
            .unwrap(),
        2,
        "a MID the folder does not hold is not counted"
    );
    assert_eq!(mids(&f, &Folder::Inbox), ids(&["CCC"]));
    let there = f.state(&nets).unwrap();
    assert_eq!(there.arrived.get(&b"AAA"[..]), Some(&100));
    assert_eq!(there.arrived.get(&b"BBB"[..]), Some(&200));
    assert_eq!(there.unread.iter().collect::<Vec<_>>(), [&b"BBB".to_vec()]);

    // And back again.
    f.move_to(&nets, &Folder::Inbox, &ids(&["AAA"]), 500)
        .unwrap();
    assert_eq!(mids(&f, &Folder::Inbox), ids(&["AAA", "CCC"]));
    assert_eq!(
        f.state(&Folder::Inbox).unwrap().arrived.get(&b"AAA"[..]),
        Some(&100)
    );
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn mail_moves_only_into_the_inbox_or_a_folder_of_the_operators() {
    let root = tmp("targets");
    let f = open(&root);
    receive(&root, "AAA", 100);
    file_outbound(&root, "UNCF", Folder::Unconfirmed);
    let nets = f.create("Nets", 1).unwrap();
    for to in [
        Folder::Outbox,
        Folder::Unconfirmed,
        Folder::Sent,
        Folder::Declined,
        Folder::Trash,
    ] {
        assert_eq!(
            refused(f.move_to(&Folder::Inbox, &to, &ids(&["AAA"]), 200)),
            "notATarget",
            "{to:?}"
        );
    }
    assert_eq!(
        refused(f.move_to(
            &Folder::Inbox,
            &Folder::User("u-nothere".into()),
            &ids(&["AAA"]),
            200
        )),
        "noSuchFolder"
    );
    // Unconfirmed mail is offered again next session; moving it would end that without the
    // warning Delete gives.
    assert_eq!(
        refused(f.move_to(&Folder::Unconfirmed, &nets, &ids(&["UNCF"]), 200)),
        "notMovable"
    );
    assert_eq!(mids(&f, &Folder::Inbox), ids(&["AAA"]));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn sent_mail_moved_to_a_folder_does_not_arrive_unread() {
    let root = tmp("sent-move");
    let f = open(&root);
    file_outbound(&root, "SENT1", Folder::Sent);
    let nets = f.create("Nets", 1).unwrap();
    f.move_to(&Folder::Sent, &nets, &ids(&["SENT1"]), 300)
        .unwrap();
    assert!(f.state(&nets).unwrap().unread.is_empty());
    let _ = std::fs::remove_dir_all(&root);
}

// ── 7. Search: sender, recipient, subject and body, case-insensitively, one folder or all. ──────

#[test]
fn search_matches_sender_recipient_subject_and_body_in_any_case() {
    let root = tmp("search");
    let f = open(&root);
    let put = |mid: &str, from: &str, to: &str, subject: &str, body: &str| {
        let m = message(mid, from, to, subject, body);
        mailbox::open(&root)
            .store(&m.mid, &assemble_b2(&m).unwrap())
            .unwrap();
    };
    put("FROM1", "K2ABC", "N0CALL", "one", "plain");
    put(
        "TO0001",
        "W1AW",
        "SMTP:Net.Control@example.com",
        "two",
        "plain",
    );
    put("SUBJ01", "W1AW", "N0CALL", "Field Day plans", "plain");
    put(
        "BODY01",
        "W1AW",
        "N0CALL",
        "four",
        "Meet at the REPEATER at noon",
    );
    put("NONE01", "W1AW", "N0CALL", "five", "nothing to see");
    let hits = |q: &str, scope: Option<&Folder>| -> Vec<Vec<u8>> {
        let mut v: Vec<Vec<u8>> = f
            .search(q, scope)
            .unwrap()
            .into_iter()
            .map(|h| h.entry.mid)
            .collect();
        v.sort();
        v
    };
    assert_eq!(hits("k2abc", None), ids(&["FROM1"]));
    assert_eq!(hits("net.control", None), ids(&["TO0001"]));
    assert_eq!(hits("FIELD DAY", None), ids(&["SUBJ01"]));
    assert_eq!(hits("repeater", Some(&Folder::Inbox)), ids(&["BODY01"]));
    assert_eq!(hits("no such words", None), Vec::<Vec<u8>>::new());
    assert_eq!(
        hits("   ", None),
        Vec::<Vec<u8>>::new(),
        "a blank search finds nothing"
    );

    // One folder, or all of them.
    let nets = f.create("Nets", 1).unwrap();
    f.move_to(&Folder::Inbox, &nets, &ids(&["BODY01"]), 10)
        .unwrap();
    file_outbound(&root, "SENTRPT", Folder::Sent);
    assert_eq!(
        hits("repeater", Some(&Folder::Inbox)),
        Vec::<Vec<u8>>::new()
    );
    assert_eq!(hits("repeater", Some(&nets)), ids(&["BODY01"]));
    let all = f.search("repeater", None).unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].folder, nets, "a hit says which folder it is in");
    assert_eq!(
        hits("out", None),
        ids(&["SENTRPT"]),
        "outbound folders are searched too"
    );
    let _ = std::fs::remove_dir_all(&root);
}

// ── 9. Mark unread survives a restart. ───────────────────────────────────────────────────────────

#[test]
fn mark_unread_survives_a_restart() {
    let root = tmp("unread");
    let f = open(&root);
    receive(&root, "AAA", 100);
    f.mark(&Folder::Inbox, &ids(&["AAA"]), true, 200).unwrap();
    assert!(f.state(&Folder::Inbox).unwrap().unread.is_empty());
    f.mark(&Folder::Inbox, &ids(&["AAA"]), false, 300).unwrap();
    drop(f);
    // A restart: nothing in memory, the state read back from the disk.
    let again = open(&root);
    again.recover().unwrap();
    assert!(again
        .state(&Folder::Inbox)
        .unwrap()
        .unread
        .contains(&b"AAA"[..]));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn outbound_mail_is_never_unread_and_cannot_be_marked() {
    let root = tmp("outbound-unread");
    let f = open(&root);
    file_outbound(&root, "SENT1", Folder::Sent);
    assert!(f.state(&Folder::Sent).unwrap().unread.is_empty());
    assert_eq!(info(&f.list().unwrap(), &Folder::Sent).unread, 0);
    assert_eq!(
        refused(f.mark(&Folder::Sent, &ids(&["SENT1"]), false, 300)),
        "notMarkable"
    );
    let _ = std::fs::remove_dir_all(&root);
}

// ── 11. A mailbox written by 1.26.1 opens with nothing lost. ─────────────────────────────────────

fn copy_tree(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for e in std::fs::read_dir(from).unwrap() {
        let e = e.unwrap();
        let dest = to.join(e.file_name());
        if e.file_type().unwrap().is_dir() {
            copy_tree(&e.path(), &dest);
        } else {
            std::fs::copy(e.path(), dest).unwrap();
        }
    }
}

fn tree(root: &Path) -> std::collections::BTreeMap<PathBuf, Vec<u8>> {
    let mut out = std::collections::BTreeMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for e in std::fs::read_dir(&dir).unwrap() {
            let e = e.unwrap();
            if e.file_type().unwrap().is_dir() {
                stack.push(e.path());
            } else {
                out.insert(
                    e.path().strip_prefix(root).unwrap().to_path_buf(),
                    std::fs::read(e.path()).unwrap(),
                );
            }
        }
    }
    out
}

#[test]
fn a_mailbox_written_by_1_26_1_opens_with_nothing_lost() {
    let fixture =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/winlink-mailbox-1.26.1/mailbox");
    let root = tmp("fixture-1261");
    copy_tree(&fixture, &root);
    let before = tree(&root);
    assert_eq!(
        before.len(),
        19,
        "the fixture is all there: {:?}",
        before.keys()
    );

    let f = open(&root);
    assert_eq!(
        f.recover().unwrap(),
        0,
        "a 1.26.1 mailbox has nothing to finish"
    );
    let list = f.list().unwrap();
    let count = |folder: &Folder| {
        let i = info(&list, folder);
        (i.total, i.unread)
    };
    assert_eq!(count(&Folder::Inbox), (5, 2));
    assert_eq!(count(&Folder::Outbox), (1, 0));
    assert_eq!(count(&Folder::Unconfirmed), (1, 0));
    assert_eq!(count(&Folder::Sent), (1, 0));
    assert_eq!(count(&Folder::Declined), (1, 0));
    assert_eq!(count(&Folder::Trash), (0, 0));
    assert_eq!(list.len(), 6, "no folder of the operator's is invented");

    let inbox = f.state(&Folder::Inbox).unwrap();
    assert_eq!(
        inbox.unread.iter().cloned().collect::<Vec<_>>(),
        ids(&["INBOXNEW0002", "INBOXNEW0003"])
    );
    assert_eq!(
        inbox.arrived.get(&b"INBOXREAD001"[..]),
        Some(&1_790_000_100)
    );
    assert_eq!(inbox.arrived.get(&b"NOJOURNAL004"[..]), None);
    let unreadable = inbox
        .index
        .entries
        .iter()
        .find(|e| e.mid == b"UNREADABLE05")
        .expect("the unreadable file is still listed");
    assert!(!unreadable.parsed);
    assert_eq!(
        crate::winlink::drafts::open(&root).load().unwrap(),
        Default::default(),
        "it has no message being written"
    );
    assert_eq!(
        crate::winlink::contacts::open(&root).load().unwrap(),
        Default::default(),
        "and an empty address book"
    );
    assert_eq!(
        tree(&root),
        before,
        "opening and listing a 1.26.1 mailbox writes nothing"
    );

    // And the new actions work on it.
    f.delete(&Folder::Inbox, &ids(&["INBOXREAD001"]), 1_800_000_000)
        .unwrap();
    f.mark(&Folder::Inbox, &ids(&["INBOXNEW0002"]), true, 1_800_000_001)
        .unwrap();
    let list = f.list().unwrap();
    assert_eq!(info(&list, &Folder::Inbox).total, 4);
    assert_eq!(info(&list, &Folder::Inbox).unread, 1);
    assert_eq!(info(&list, &Folder::Trash).total, 1);
    let blob = |p: &str| before.get(Path::new(p)).unwrap().clone();
    assert_eq!(
        mailbox::open(&root.join(TRASH_DIR))
            .read(b"INBOXREAD001")
            .unwrap(),
        blob("messages/INBOXREAD001.b2f")
    );
    let _ = std::fs::remove_dir_all(&root);
}

// ── 12. Unread counts are right after each action. ───────────────────────────────────────────────

#[test]
fn unread_counts_are_right_after_each_action() {
    let root = tmp("counts");
    let f = open(&root);
    receive(&root, "AAA", 100);
    receive(&root, "BBB", 200);
    receive(&root, "CCC", 300);
    let unread = |folder: &Folder| info(&f.list().unwrap(), folder).unread;
    assert_eq!(unread(&Folder::Inbox), 3);
    f.mark(&Folder::Inbox, &ids(&["AAA"]), true, 400).unwrap();
    assert_eq!(unread(&Folder::Inbox), 2);
    f.mark(&Folder::Inbox, &ids(&["AAA", "BBB"]), false, 410)
        .unwrap();
    assert_eq!(unread(&Folder::Inbox), 3);
    let nets = f.create("Nets", 1).unwrap();
    assert_eq!(unread(&nets), 0);
    f.move_to(&Folder::Inbox, &nets, &ids(&["AAA", "BBB"]), 420)
        .unwrap();
    assert_eq!((unread(&Folder::Inbox), unread(&nets)), (1, 2));
    f.delete(&nets, &ids(&["AAA"]), 430).unwrap();
    assert_eq!((unread(&nets), unread(&Folder::Trash)), (1, 1));
    f.remove(&nets, 440).unwrap();
    assert_eq!(unread(&Folder::Trash), 2);
    f.purge(&ids(&["AAA"])).unwrap();
    assert_eq!(unread(&Folder::Trash), 1);
    f.empty_trash().unwrap();
    assert_eq!(unread(&Folder::Trash), 0);
    assert_eq!(unread(&Folder::Inbox), 1);
    let _ = std::fs::remove_dir_all(&root);
}

// ── The session's `have`: received mail is held wherever the operator filed it. ────────────────

#[test]
fn received_mail_is_held_in_the_inbox_trash_and_every_folder_but_not_outbound() {
    let root = tmp("held");
    let f = open(&root);
    receive(&root, "INBOX1", 100);
    receive(&root, "MOVED1", 100);
    receive(&root, "TRASH1", 100);
    file_outbound(&root, "SENT1", Folder::Sent);
    let nets = f.create("Nets", 1).unwrap();
    f.move_to(&Folder::Inbox, &nets, &ids(&["MOVED1"]), 200)
        .unwrap();
    f.delete(&Folder::Inbox, &ids(&["TRASH1"]), 200).unwrap();
    let held = f.received_mids().unwrap();
    assert_eq!(
        held.into_iter().collect::<Vec<_>>(),
        ids(&["INBOX1", "MOVED1", "TRASH1"])
    );
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_mid_moved_out_of_the_inbox_is_still_known_to_compose() {
    let root = tmp("knows");
    let f = open(&root);
    receive(&root, "AAA", 100);
    receive(&root, "BBB", 100);
    let nets = f.create("Nets", 1).unwrap();
    f.move_to(&Folder::Inbox, &nets, &ids(&["AAA"]), 200)
        .unwrap();
    f.delete(&Folder::Inbox, &ids(&["BBB"]), 200).unwrap();
    let ob = outbox::open(&root);
    assert!(
        ob.knows(b"AAA"),
        "a new message must not reuse a MID filed in a folder"
    );
    assert!(ob.knows(b"BBB"), "or one in Trash");
    let _ = std::fs::remove_dir_all(&root);
}

// ── Reading while an action is unfinished. ──────────────────────────────────────────────────────

#[test]
fn a_folder_list_finishes_an_action_a_crash_left_half_done() {
    // The list commands read one folder through `state`. They take the lock and finish the action
    // first, as the header says, so a message caught mid-move is shown once, where it ends up.
    let root = tmp("list-recovers");
    receive(&root, "AAA", 100);
    assert!(Folders::crashing_after(&root, 3)
        .delete(&Folder::Inbox, &ids(&["AAA"]), 200)
        .is_err());
    let blob = |dir: &Path| dir.join(MESSAGES_DIR).join("AAA.b2f").exists();
    assert!(blob(&root) && blob(&root.join(TRASH_DIR)), "half done");
    let f = open(&root);
    assert!(
        mids(&f, &Folder::Inbox).is_empty(),
        "the inbox list shows a message the action had moved"
    );
    assert_eq!(mids(&f, &Folder::Trash), ids(&["AAA"]));
    assert!(!root.join(ACTIONS_FILE).exists());
    let _ = std::fs::remove_dir_all(&root);
}

/// An action on record that cannot be finished: a move into a folder whose directory has become a
/// plain file, so every redo fails the same way until the file goes.
fn stuck(root: &Path) -> (Folders, Folder) {
    receive(root, "AAA", 100);
    let f = open(root);
    let nets = f.create("Nets", 1).unwrap();
    let begin = Row::Begin {
        id: 1,
        op: Op::Move {
            from: Folder::Inbox.key(),
            to: nets.key(),
            items: vec![Item {
                mid: b"AAA".to_vec(),
                arrived: Some(100),
                unread: true,
            }],
            at: 200,
        },
    };
    let dir = f.root_of(&nets);
    std::fs::remove_dir_all(&dir).unwrap();
    std::fs::write(&dir, b"not a folder").unwrap();
    std::fs::write(
        root.join(ACTIONS_FILE),
        format!("{}\n", serde_json::to_string(&begin).unwrap()),
    )
    .unwrap();
    (f, nets)
}

#[test]
fn an_action_that_cannot_be_finished_hides_no_mail_and_says_what_is_stuck() {
    let root = tmp("stuck");
    let (f, nets) = stuck(&root);
    // It is really stuck: recovery fails, and says what failed and where its record is.
    let why = f.recover().unwrap_err().to_string();
    assert!(
        why.contains(ACTIONS_FILE),
        "the failure names the record: {why}"
    );
    // Reading still works, from the disk as it stands: no list, count or search goes blank.
    assert_eq!(mids(&f, &Folder::Inbox), ids(&["AAA"]));
    assert_eq!(info(&f.list().unwrap(), &Folder::Inbox).total, 1);
    assert_eq!(f.search("Subject", None).unwrap().len(), 1);
    // And a session is still told the station has the message, so it is not fetched again.
    assert!(f.received_mids().unwrap().contains(b"AAA".as_slice()));
    // A change still waits for the action: it is refused with the same reason.
    match f.mark(&Folder::Inbox, &ids(&["AAA"]), true, 300) {
        Err(FolderError::Io(e)) => assert!(e.to_string().contains(ACTIONS_FILE), "{e}"),
        other => panic!("a change ran over an unfinished action: {other:?}"),
    }
    // The control: once the cause goes, the next read finishes the action.
    std::fs::remove_file(f.root_of(&nets)).unwrap();
    std::fs::create_dir_all(f.root_of(&nets)).unwrap();
    assert!(mids(&f, &Folder::Inbox).is_empty());
    assert_eq!(mids(&f, &nets), ids(&["AAA"]));
    assert!(!root.join(ACTIONS_FILE).exists());
    let _ = std::fs::remove_dir_all(&root);
}

// ── 14. 2,000 messages: measured, run by hand (`--ignored --nocapture`). ─────────────────────────

#[test]
#[ignore = "a measurement, not a gate: run with --ignored --nocapture"]
fn two_thousand_messages_list_search_and_move_measured() {
    let root = tmp("two-thousand");
    let f = open(&root);
    let t0 = std::time::Instant::now();
    for i in 0..2000 {
        receive(&root, &format!("M{i:011}"), i);
    }
    eprintln!("store 2000: {:?}", t0.elapsed());
    let t = std::time::Instant::now();
    let list = f.list().unwrap();
    eprintln!("folder list (counts): {:?}", t.elapsed());
    assert_eq!(info(&list, &Folder::Inbox).total, 2000);
    let t = std::time::Instant::now();
    let state = f.state(&Folder::Inbox).unwrap();
    eprintln!("one folder's state: {:?}", t.elapsed());
    assert_eq!(state.index.entries.len(), 2000);
    let t = std::time::Instant::now();
    let hits = f.search("body", None).unwrap();
    eprintln!("search every body: {:?} ({} hits)", t.elapsed(), hits.len());
    let nets = f.create("Nets", 1).unwrap();
    let some: Vec<Vec<u8>> = (0..200).map(|i| format!("M{i:011}").into_bytes()).collect();
    let t = std::time::Instant::now();
    f.move_to(&Folder::Inbox, &nets, &some, 9).unwrap();
    eprintln!("move 200: {:?}", t.elapsed());
    let _ = std::fs::remove_dir_all(&root);
}
