//! Promise: every folder action, cut short by a crash at ANY of its disk effects, comes back after a
//! restart as either the action never begun or the action finished, and never anything in between:
//! no message lost, none in two folders, none with its arrival or read state changed.
//!
//! Two mailboxes start alike, and drawn actions run on both. On the first, each action runs whole
//! under a budget it cannot exhaust, which counts its disk effects. Then, for EVERY cut point from
//! before its first effect to before its last, a copy of the second is cut there and restarted: a
//! recovery that may itself be cut short, then one that is not. The copy must then match the first
//! after the action, or match it before, in which case the operator does it again and it must match
//! after. The second then takes the action whole and the next one is drawn. Folder ids are seeded
//! alike on both sides, so "the same state" is plain equality.
//!
//! Exhaustive on purpose: an earlier version drew the cut point from a fixed range, most of which lay
//! past the end of a short action, and it let a log written after the effects through on one run in
//! two. Every cut point of every drawn action is now tried.

use super::*;
use crate::winlink::journal::{self, Event};
use crate::winlink::mailbox;
use crate::winlink::message::{assemble_b2, Message};
use crate::winlink::outbox;
use proptest::prelude::*;
use std::collections::BTreeMap;

/// One folder's contents: every message with its bytes, arrival and read state.
type Contents = BTreeMap<Vec<u8>, (Vec<u8>, Option<i64>, bool)>;
/// The whole mailbox: every folder's key, name and contents.
type Snapshot = BTreeMap<String, (String, Contents)>;

fn snapshot(root: &Path) -> Snapshot {
    let f = open(root);
    let mut out = Snapshot::new();
    for i in f.list().unwrap() {
        let state = f.state(&i.folder).unwrap();
        let mb = mailbox::open(&f.root_of(&i.folder));
        let contents = state
            .index
            .entries
            .iter()
            .map(|e| {
                (
                    e.mid.clone(),
                    (
                        mb.read(&e.mid).unwrap(),
                        state.arrived.get(&e.mid).copied(),
                        state.unread.contains(&e.mid),
                    ),
                )
            })
            .collect();
        out.insert(i.folder.key(), (i.name, contents));
    }
    out
}

fn seed_mailbox(root: &Path, inbox: usize, read: &[bool]) {
    for i in 0..inbox {
        let mid = format!("IN{i:04}").into_bytes();
        let m = Message {
            mid: mid.clone(),
            headers: vec![(b"Subject".to_vec(), format!("s{i}").into_bytes())]
                .into_iter()
                .collect(),
            body: format!("body {i}\r\n").into_bytes(),
            attachments: Vec::new(),
        };
        mailbox::open(root)
            .store(&mid, &assemble_b2(&m).unwrap())
            .unwrap();
        let j = journal::open(root);
        j.append(&Event::Received {
            mid: mid.clone(),
            at: 100 + i as i64,
        })
        .unwrap();
        if read.get(i).copied().unwrap_or(false) {
            j.append(&Event::Read { mid, at: 500 }).unwrap();
        }
    }
    let ob = outbox::open(root);
    let sent = Message {
        mid: b"SENT0001".to_vec(),
        headers: vec![(b"Subject".to_vec(), b"out".to_vec())]
            .into_iter()
            .collect(),
        body: b"out\r\n".to_vec(),
        attachments: Vec::new(),
    };
    ob.queue(&sent, 50).unwrap();
    ob.mark_sent(b"SENT0001", 60).unwrap();
}

/// An action, as drawn. Folder and message choices are indexes, resolved against the mailbox as it
/// stands when the action runs, so every drawn action names something real.
#[derive(Debug, Clone)]
enum Act {
    Create(u8),
    Rename(u8, u8),
    Remove(u8),
    Move(u8, u8, Vec<u8>),
    Delete(u8, Vec<u8>),
    Purge(Vec<u8>),
    Empty,
    Mark(u8, Vec<u8>, bool),
}

fn act() -> impl Strategy<Value = Act> {
    let pick = proptest::collection::vec(any::<u8>(), 1..4);
    prop_oneof![
        any::<u8>().prop_map(Act::Create),
        (any::<u8>(), any::<u8>()).prop_map(|(a, b)| Act::Rename(a, b)),
        any::<u8>().prop_map(Act::Remove),
        (any::<u8>(), any::<u8>(), pick.clone()).prop_map(|(a, b, p)| Act::Move(a, b, p)),
        (any::<u8>(), pick.clone()).prop_map(|(a, p)| Act::Delete(a, p)),
        pick.clone().prop_map(Act::Purge),
        Just(Act::Empty),
        (any::<u8>(), pick, any::<bool>()).prop_map(|(a, p, r)| Act::Mark(a, p, r)),
    ]
}

/// A drawn action made concrete against the mailbox at `root`.
#[derive(Debug, Clone)]
enum Call {
    Create(String, u128),
    Rename(Folder, String),
    Remove(Folder),
    Move(Folder, Folder, Vec<Vec<u8>>),
    Delete(Folder, Vec<Vec<u8>>),
    Purge(Vec<Vec<u8>>),
    Empty,
    Mark(Folder, Vec<Vec<u8>>, bool),
}

fn resolve(root: &Path, a: &Act, n: usize) -> Call {
    let f = open(root);
    let list = f.list().unwrap();
    let users: Vec<Folder> = list
        .iter()
        .filter(|i| matches!(i.folder, Folder::User(_)))
        .map(|i| i.folder.clone())
        .collect();
    let user = |i: u8| users.get(i as usize % users.len().max(1)).cloned();
    // Where mail may be moved or deleted from, and into.
    let mut sources = vec![Folder::Inbox, Folder::Sent];
    sources.extend(users.iter().cloned());
    let mut targets = vec![Folder::Inbox];
    targets.extend(users.iter().cloned());
    let held = |folder: &Folder, pick: &[u8]| -> Vec<Vec<u8>> {
        let all: Vec<Vec<u8>> = f
            .state(folder)
            .unwrap()
            .index
            .entries
            .into_iter()
            .map(|e| e.mid)
            .collect();
        if all.is_empty() {
            return Vec::new();
        }
        let mut v: Vec<Vec<u8>> = pick
            .iter()
            .map(|p| all[*p as usize % all.len()].clone())
            .collect();
        v.sort();
        v.dedup();
        v
    };
    match a {
        Act::Create(s) => Call::Create(format!("Folder {n} {s}"), n as u128 * 1000 + *s as u128),
        Act::Rename(i, s) => match user(*i) {
            Some(u) => Call::Rename(u, format!("Renamed {n} {s}")),
            None => Call::Empty,
        },
        Act::Remove(i) => match user(*i) {
            Some(u) => Call::Remove(u),
            None => Call::Empty,
        },
        Act::Move(a, b, p) => {
            let from = sources[*a as usize % sources.len()].clone();
            let to = targets[*b as usize % targets.len()].clone();
            let mids = held(&from, p);
            Call::Move(from, to, mids)
        }
        Act::Delete(a, p) => {
            let from = sources[*a as usize % sources.len()].clone();
            let mids = held(&from, p);
            Call::Delete(from, mids)
        }
        Act::Purge(p) => Call::Purge(held(&Folder::Trash, p)),
        Act::Empty => Call::Empty,
        Act::Mark(a, p, r) => {
            let mut markable = vec![Folder::Inbox, Folder::Trash];
            markable.extend(users.iter().cloned());
            let folder = markable[*a as usize % markable.len()].clone();
            let mids = held(&folder, p);
            Call::Mark(folder, mids, *r)
        }
    }
}

/// Runs a call. `Err` is either a refusal (the same on both sides) or the injected crash.
fn run(f: &Folders, c: &Call) -> Result<(), FolderError> {
    let now = 9_000;
    match c {
        Call::Create(name, seed) => f.create(name, *seed).map(|_| ()),
        Call::Rename(u, name) => f.rename(u, name),
        Call::Remove(u) => f.remove(u, now).map(|_| ()),
        Call::Move(from, to, mids) => f.move_to(from, to, mids, now).map(|_| ()),
        Call::Delete(from, mids) => f.delete(from, mids, now).map(|_| ()),
        Call::Purge(mids) => f.purge(mids).map(|_| ()),
        Call::Empty => f.empty_trash().map(|_| ()),
        Call::Mark(folder, mids, read) => f.mark(folder, mids, *read, now).map(|_| ()),
    }
}

fn fresh(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("wl-folders-prop-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// The positive control for the property: the injected crash fires, stops the action where it is,
/// and the restart finishes it. If `crashing_after` did nothing, the property would pass on any
/// implementation at all.
#[test]
fn the_injected_crash_fires_and_the_restart_finishes_the_action() {
    let root = fresh("control");
    seed_mailbox(&root, 3, &[false; 3]);
    let before = snapshot(&root);
    let all = vec![b"IN0000".to_vec(), b"IN0001".to_vec(), b"IN0002".to_vec()];
    assert!(Folders::crashing_after(&root, 0)
        .delete(&Folder::Inbox, &all, 9_000)
        .is_err());
    assert_eq!(
        snapshot(&root),
        before,
        "nothing happens before the first effect"
    );
    // Cut after the action is on record and one message has started moving.
    assert!(Folders::crashing_after(&root, 3)
        .delete(&Folder::Inbox, &all, 9_000)
        .is_err());
    // Read straight off the disk: `snapshot` lists, and listing finishes the action first.
    let blob = |dir: &Path| dir.join(MESSAGES_DIR).join("IN0000.b2f").exists();
    assert!(
        blob(&root) && blob(&root.join(TRASH_DIR)),
        "half done: in both folders"
    );
    assert!(root.join(ACTIONS_FILE).exists(), "and on record as begun");
    assert_eq!(
        open(&root).recover().unwrap(),
        1,
        "the restart finishes one action"
    );
    assert!(!root.join(ACTIONS_FILE).exists(), "and clears the record");
    let after = snapshot(&root);
    assert!(after[&Folder::Inbox.key()].1.is_empty());
    assert_eq!(after[&Folder::Trash.key()].1.len(), 3);
    let _ = std::fs::remove_dir_all(&root);
}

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

proptest! {
    #![proptest_config(ProptestConfig { cases: 32, ..ProptestConfig::default() })]

    #[test]
    fn every_action_cut_short_at_any_point_replays_to_before_or_after(
        inbox in 1usize..6,
        read in proptest::collection::vec(any::<bool>(), 6),
        acts in proptest::collection::vec((act(), 0usize..12), 1..6),
    ) {
        let whole = fresh("whole");
        let cut = fresh("cut");
        let trial = fresh("trial");
        seed_mailbox(&whole, inbox, &read);
        seed_mailbox(&cut, inbox, &read);
        prop_assert_eq!(snapshot(&whole), snapshot(&cut));

        for (n, (a, k2)) in acts.iter().enumerate() {
            let call = resolve(&whole, a, n);
            let before = snapshot(&whole);
            const BUDGET: usize = 1_000_000;
            let counter = Folders::crashing_after(&whole, BUDGET);
            let refused = run(&counter, &call).is_err();
            let steps = BUDGET - counter.steps_left();
            let after = snapshot(&whole);
            if refused {
                prop_assert_eq!(&before, &after, "a refused action changed something: {:?}", call);
                prop_assert_eq!(steps, 0, "a refused action touched the disk: {:?}", call);
                prop_assert!(run(&open(&cut), &call).is_err(), "refused on one side only: {:?}", call);
                continue;
            }
            for k in 0..steps {
                let _ = std::fs::remove_dir_all(&trial);
                copy_tree(&cut, &trial);
                prop_assert!(
                    run(&Folders::crashing_after(&trial, k), &call).is_err(),
                    "a cut at step {} of {} did not stop {:?}", k, steps, call
                );
                // The restart: a recovery cut short too, then one that is not.
                let _ = Folders::crashing_after(&trial, *k2).recover();
                open(&trial).recover().unwrap();
                let now = snapshot(&trial);
                if now != after {
                    prop_assert_eq!(
                        &now, &before,
                        "after a crash at step {} of {} of {:?} the mailbox is neither before nor after",
                        k, steps, call
                    );
                    run(&open(&trial), &call).unwrap();
                    prop_assert_eq!(snapshot(&trial), after.clone(), "the retry of {:?}", call);
                }
            }
            run(&open(&cut), &call).unwrap();
            prop_assert_eq!(snapshot(&cut), after.clone(), "{:?} whole", call);
        }
        let _ = std::fs::remove_dir_all(&whole);
        let _ = std::fs::remove_dir_all(&cut);
        let _ = std::fs::remove_dir_all(&trial);
    }
}
