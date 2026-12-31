//! The mail commands' own tests, moved out of `lib.rs` with the commands.

/// `folder` comes from the front end and becomes a path, so only a folder's key is a folder: the
/// six built-in names, or `u-` and an id of lowercase letters and digits.
#[test]
fn a_winlink_folder_is_a_folder_key_and_never_a_path() {
    for name in [
        "inbox",
        "outbox",
        "unconfirmed",
        "sent",
        "declined",
        "trash",
        "u-1a2b",
    ] {
        assert!(super::winlink_folder_root(name).is_ok(), "{name}");
    }
    for name in [
        "",
        "messages",
        "..",
        "../outbox",
        "outbox/..",
        "sent/../..",
        "OUTBOX",
        "folders",
        "u-",
        "u-../x",
        "u-A",
        "u-a/b",
        ".gone-u-1",
    ] {
        assert!(super::winlink_folder_root(name).is_err(), "{name}");
    }
}

fn folder_root(name: &str) -> std::path::PathBuf {
    let root = std::env::temp_dir().join(format!("wl-cmd-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    root
}

/// A received message, as the session stores it.
fn receive(root: &std::path::Path, mid: &str, subject: &str) {
    use tempo_core::winlink::{journal, mailbox, message};
    let m = message::Message {
        mid: mid.as_bytes().to_vec(),
        headers: vec![
            (b"From".to_vec(), b"W1AW".to_vec()),
            (b"Subject".to_vec(), subject.as_bytes().to_vec()),
        ]
        .into_iter()
        .collect(),
        body: b"Body\r\n".to_vec(),
        attachments: Vec::new(),
    };
    mailbox::open(root)
        .store(&m.mid, &message::assemble_b2(&m).unwrap())
        .unwrap();
    journal::open(root)
        .append(&journal::Event::Received {
            mid: m.mid.clone(),
            at: 100,
        })
        .unwrap();
}

#[test]
fn the_folder_commands_move_mark_search_and_count() {
    let root = folder_root("cmds");
    receive(&root, "AAA", "Net report");
    receive(&root, "BBB", "Other");
    let ids = |l: &[&str]| l.iter().map(|m| m.to_string()).collect::<Vec<_>>();
    let counts = |key: &str| {
        let f = super::winlink_folders_in(&root).unwrap();
        let f = f.iter().find(|f| f.key == key).unwrap();
        (f.total, f.unread)
    };
    assert_eq!(counts("inbox"), (2, 2));
    assert_eq!(
        super::winlink_mark_in(&root, "inbox", &ids(&["AAA"]), true, 1),
        Ok(1)
    );
    assert_eq!(counts("inbox"), (2, 1));
    let key = tempo_core::winlink::folders::open(&root)
        .create("Nets", 1)
        .unwrap()
        .key();
    assert_eq!(
        super::winlink_move_in(&root, "inbox", &key, &ids(&["AAA"]), 2),
        Ok(1)
    );
    assert_eq!(counts(&key), (1, 0));
    let listed = super::winlink_folder_list_in(&root, &key).unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(
        listed[0].folder, None,
        "a folder's own list does not repeat its key"
    );

    let hits = super::winlink_search_in(&root, "net report", None).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(
        hits[0].folder.as_deref(),
        Some(key.as_str()),
        "a hit names its folder"
    );
    assert!(super::winlink_search_in(&root, "net", Some("inbox"))
        .unwrap()
        .is_empty());

    // Refusals come back as the token the screen translates.
    assert_eq!(
        super::winlink_move_in(&root, "inbox", "sent", &ids(&["BBB"]), 3),
        Err("notATarget".to_string())
    );
    assert_eq!(
        super::winlink_move_in(&root, "inbox", &key, &ids(&["../x"]), 3),
        Err("that is not a usable Winlink message id".to_string()),
        "a MID is checked before any path is built"
    );
    let _ = std::fs::remove_dir_all(&root);
}

/// Deleting Unconfirmed mail while a session runs is refused: the session read Unconfirmed when it
/// started and files what it read by the server's answer.
#[test]
fn deleting_unconfirmed_mail_is_refused_while_a_session_runs() {
    let root = folder_root("unconfirmed");
    let ob = tempo_core::winlink::outbox::open(&root);
    let msg = tempo_core::winlink::compose::build(
        &tempo_core::winlink::compose::Draft {
            from: "N0CALL".into(),
            to: vec!["W1AW".into()],
            cc: Vec::new(),
            subject: "s".into(),
            body: "b".into(),
            attachments: Vec::new(),
        },
        b"UNCF".to_vec(),
        0,
    )
    .unwrap();
    ob.queue(&msg, 1).unwrap();
    ob.mark_transferring(b"UNCF", 2).unwrap();
    let mids = vec!["UNCF".to_string()];

    let slot = std::sync::Mutex::new(Some(running_feed()));
    assert_eq!(
        super::winlink_delete_in(&slot, &root, "unconfirmed", &mids, 3),
        Err("sessionRunning".to_string())
    );
    assert!(ob.is_unconfirmed(b"UNCF"), "still there");
    // Other folders are not the session's to hold.
    receive(&root, "AAA", "s");
    assert_eq!(
        super::winlink_delete_in(&slot, &root, "inbox", &["AAA".to_string()], 3),
        Ok(1)
    );

    let idle = std::sync::Mutex::new(None);
    assert_eq!(
        super::winlink_delete_in(&idle, &root, "unconfirmed", &mids, 3),
        Ok(1)
    );
    assert!(!ob.is_unconfirmed(b"UNCF"));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn composing_queues_in_the_outbox_and_a_refusal_is_a_token_the_ui_can_translate() {
    let root = std::env::temp_dir().join(format!("wl-compose-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let draft = tempo_core::winlink::compose::Draft {
        from: "N0CALL".into(),
        to: vec!["W1AW".into()],
        cc: Vec::new(),
        subject: "Hi".into(),
        body: "Hello".into(),
        attachments: Vec::new(),
    };
    let mid = super::winlink_compose_at(&root, draft.clone(), 1_700_000_000, 7).unwrap();
    let outbox = tempo_core::winlink::outbox::open(&root);
    let (pending, _) = outbox.pending().unwrap();
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].mid, mid.as_bytes());

    // The same instant again must not overwrite the first message.
    let second = super::winlink_compose_at(&root, draft.clone(), 1_700_000_000, 7).unwrap();
    assert_ne!(second, mid);
    assert_eq!(outbox.pending().unwrap().0.len(), 2);

    let refused = tempo_core::winlink::compose::Draft {
        body: "caf\u{e9}".into(),
        ..draft
    };
    assert_eq!(
        super::winlink_compose_at(&root, refused, 0, 8),
        Err("bodyNotAscii".to_string())
    );
    assert_eq!(
        outbox.pending().unwrap().0.len(),
        2,
        "a refused draft is not queued"
    );
    let _ = std::fs::remove_dir_all(&root);
}

/// The commands keep the draft in the mailbox folder, which is what the data folder's move copies.
#[test]
fn the_draft_commands_work_in_the_mailbox_folder() {
    use tempo_core::winlink::drafts::{DraftText, MailFile, DRAFT_FILE};
    let text = DraftText {
        body: "half".into(),
        ..Default::default()
    };
    let files = vec![MailFile {
        name: "a.txt".into(),
        data: "NzM=".into(),
    }];
    super::winlink_draft_save(text.clone(), Some(files.clone())).unwrap();
    assert!(super::winlink_dir().join(DRAFT_FILE).is_file());
    let kept = super::winlink_draft().unwrap();
    assert_eq!((kept.draft, kept.files), (Some(text), files));
    super::winlink_draft_remove().unwrap();
    assert_eq!(super::winlink_draft().unwrap(), Default::default());
}

/// The address book's commands work in the mailbox folder too, and a refusal crosses as its token.
#[test]
fn the_address_book_commands_work_in_the_mailbox_folder() {
    use tempo_core::winlink::contacts::{Contact, Group, CONTACTS_FILE};
    let bob = Contact {
        name: "Bob".into(),
        address: "W1AW".into(),
        note: String::new(),
    };
    let net = Group {
        name: "Net".into(),
        members: vec!["Bob".into()],
    };
    super::winlink_contact_save(None, bob.clone()).unwrap();
    assert!(super::winlink_dir().join(CONTACTS_FILE).is_file());
    let book = super::winlink_group_save(None, net.clone()).unwrap();
    assert_eq!((&book.contacts, &book.groups), (&vec![bob], &vec![net]));
    assert_eq!(super::winlink_contacts().unwrap(), book);
    let nested = Group {
        name: "All".into(),
        members: vec!["Net".into()],
    };
    assert_eq!(
        super::winlink_group_save(None, nested),
        Err("groupInGroup".to_string())
    );
    super::winlink_group_remove("Net".into()).unwrap();
    super::winlink_contact_remove("Bob".into()).unwrap();
    assert_eq!(super::winlink_contacts().unwrap(), Default::default());
}

/// The screen removes the draft once the message is in the Outbox. Queueing never does, so whatever
/// stops it, the text is still there.
#[test]
fn a_message_that_cannot_be_queued_is_still_the_draft() {
    use tempo_core::winlink::drafts::{self, DraftText};
    let root = folder_root("draft-kept");
    let text = DraftText {
        to: "W1AW".into(),
        body: "Die Brücke".into(),
        ..Default::default()
    };
    drafts::open(&root).keep(&text, None).unwrap();
    let mut draft = draft_with(Vec::new());
    draft.body = text.body.clone();
    assert_eq!(
        super::winlink_compose_at(&root, draft, 0, 1),
        Err("bodyNotAscii".to_string())
    );
    assert_eq!(drafts::open(&root).load().unwrap().draft, Some(text));
    let _ = std::fs::remove_dir_all(&root);
}

/// Taking a message back while a session runs must be refused, because the session already
/// read the outbox when it started and will offer the message anyway. Allowed, the mail
/// crosses and then lands in no folder at all: not Sent, not Unconfirmed, only one failed line
/// in the log. Once the session has ended, taking back works again.
#[test]
fn a_message_cannot_be_taken_back_while_a_session_runs() {
    use std::sync::{Arc, Mutex};
    use tempo_core::winlink::outbox::{DECLINED_DIR, OUTBOX_DIR, SENT_DIR, UNCONFIRMED_DIR};
    use tempo_net::wl2k::ByteSession;

    let root = std::env::temp_dir().join(format!("wl-cancel-race-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    let now = || 1_700_000_000;
    let draft = |subject: &str| tempo_core::winlink::compose::Draft {
        from: "N0CALL".into(),
        to: vec!["W1AW".into()],
        cc: Vec::new(),
        subject: subject.into(),
        body: "x".into(),
        attachments: Vec::new(),
    };
    let outbox = tempo_core::winlink::outbox::open(&root);
    let msg = tempo_core::winlink::compose::build(
        &draft("take me back"),
        b"CANCELME0001".to_vec(),
        now(),
    )
    .unwrap();
    outbox.queue(&msg, now()).unwrap();

    // A running session, as `winlink_connect` leaves the slot: claimed, no outcome yet.
    let outcome = Arc::new(Mutex::new(None));
    let slot = Mutex::new(Some(super::WinlinkFeed {
        stop: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        state: Arc::new(tempo_net::wl2k::SessionState::default()),
        log: Arc::new(Mutex::new(tempo_app::winlink::SessionLog::default())),
        outcome: outcome.clone(),
    }));
    let mut d = tempo_app::winlink::Driver::new(
        &tempo_core::winlink::ClientConfig {
            callsign: "N0CALL".into(),
            password: "pw".into(),
        },
        &root,
        now,
    )
    .unwrap();

    assert_eq!(
        super::winlink_outbox_cancel_in(&slot, &root, "CANCELME0001"),
        Err("sessionRunning".to_string()),
        "Take back went through while a session that had read the outbox was running"
    );

    let mut wire = Vec::new();
    for chunk in [
        &b"[WL2K-5.0-B2FWIHJM$]\r;PQ: 41913235\r"[..],
        b"FS +\r",
        b"FF\r",
    ] {
        for c in d.feed(chunk) {
            wire.extend(c);
        }
    }
    let text = String::from_utf8_lossy(&wire);
    let crossed = text.contains("CANCELME0001") || text.contains("take me back");
    let anywhere = [OUTBOX_DIR, UNCONFIRMED_DIR, SENT_DIR, DECLINED_DIR]
        .iter()
        .any(|f| {
            tempo_core::winlink::restore::restore(&root.join(f))
                .map(|s| !s.index.entries.is_empty())
                .unwrap_or(false)
        });
    assert!(
        !crossed || anywhere,
        "a message crossed and no folder records it (failed: {:?})",
        d.log().failed()
    );

    // The session has ended: taking back reaches the outbox again.
    let later =
        tempo_core::winlink::compose::build(&draft("later"), b"CANCELME0002".to_vec(), now())
            .unwrap();
    outbox.queue(&later, now()).unwrap();
    *outcome.lock().unwrap() = Some("complete".to_string());
    assert_eq!(
        super::winlink_outbox_cancel_in(&slot, &root, "CANCELME0002"),
        Ok(())
    );
    assert!(!outbox.knows(b"CANCELME0002"));
    // And with no session at all.
    outbox.queue(&later, now()).unwrap();
    assert_eq!(
        super::winlink_outbox_cancel_in(&Mutex::new(None), &root, "CANCELME0002"),
        Ok(())
    );
    let _ = std::fs::remove_dir_all(&root);
}

/// A capture holds mail, so nothing is written unless the operator asked.
#[test]
fn no_capture_file_is_opened_unless_one_was_asked_for() {
    assert!(super::winlink_capture_tap(None).is_none());
    let path = std::env::temp_dir().join(format!("wl-capture-{}.trace", std::process::id()));
    let tap = super::winlink_capture_tap(Some(path.clone().into()));
    assert!(tap.is_some());
    drop(tap);
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(text.starts_with('#'), "the provenance is a comment: {text}");
    let _ = std::fs::remove_file(&path);
}

/// A MID from the front end is a FILENAME fragment, so the traversal shapes are refused at
/// the boundary the front end actually reaches -- before any path is built.
///
/// `mailbox::mid_stem` refuses these too; this asserts it here anyway, because a later
/// refactor that routed around the mailbox would otherwise hand an unvalidated fragment to
/// the filesystem. Same class as `sstv_delete_image`'s gallery-directory check, and the same
/// reason that check exists.
#[test]
fn a_winlink_mid_that_is_not_filename_safe_is_refused_before_any_path_is_built() {
    for hostile in [
        "..",
        "../../etc/passwd",
        "a/b",
        "a\\b",
        "a.b",
        "",
        "with space",
        "\u{2026}",
    ] {
        assert!(
            super::winlink_mid_bytes(hostile).is_err(),
            "{hostile:?} was accepted as a Winlink MID"
        );
    }
    // Over the 64-byte ceiling.
    assert!(super::winlink_mid_bytes(&"A".repeat(65)).is_err());
}

/// THE POSITIVE CONTROL for the guard above. Without it, "refuses `..`" could just as well
/// be "refuses everything", and the commands would be dead with the suite still green.
#[test]
fn a_real_winlink_mid_is_accepted() {
    for ok in ["ABCDEFGHIJKL", "A", "a-b_C9", &"Z".repeat(64)] {
        assert_eq!(
            super::winlink_mid_bytes(ok).ok(),
            Some(ok.as_bytes().to_vec()),
            "{ok:?} should be a usable MID"
        );
    }
}

/// An error string must not echo the MID back: it is remote-influenced input, and an error
/// ends up in logs and toasts. `mailbox::mid_stem` has the same rule for the same reason.
#[test]
fn refusing_a_mid_does_not_echo_it() {
    let hostile = "../../SENTINEL_STRING";
    let err = super::winlink_mid_bytes(hostile).unwrap_err();
    assert!(
        !err.contains("SENTINEL"),
        "the refusal echoed remote input: {err}"
    );
}

/// The list sorts newest arrival first, with unaccountable arrivals LAST and ties broken by
/// MID -- stated once in `winlink_rows_from` and pinned here, because "None last" is the half
/// a natural `Option` ordering gets backwards (`None < Some` in Rust's derived order).
#[test]
fn the_mailbox_list_sorts_newest_first_with_unknown_arrivals_last() {
    use tempo_core::winlink::mailbox::{Index, IndexEntry};
    let entry = |mid: &[u8]| IndexEntry {
        mid: mid.to_vec(),
        date: Vec::new(),
        from: Vec::new(),
        to: Vec::new(),
        subject: Vec::new(),
        body_len: 0,
        attachments: Vec::new(),
        blob_len: 0,
        parsed: true,
    };
    let state = tempo_core::winlink::restore::MailboxState {
        index: Index {
            entries: vec![entry(b"AAA"), entry(b"BBB"), entry(b"CCC"), entry(b"DDD")],
        },
        arrived: [
            (b"AAA".to_vec(), 100i64),
            (b"BBB".to_vec(), 300),
            (b"DDD".to_vec(), 300),
        ]
        .into_iter()
        .collect(),
        unread: [b"BBB".to_vec()].into_iter().collect(),
        repairs: Default::default(),
    };
    let rows = super::winlink_rows_from(&state);
    let order: Vec<&str> = rows.iter().map(|r| r.mid.as_str()).collect();
    assert_eq!(
        order,
        vec!["BBB", "DDD", "AAA", "CCC"],
        "newest first, ties by MID ascending, unknown arrival last"
    );
    assert_eq!(rows[0].arrived_unix, Some(300));
    assert!(rows[0].unread);
    assert_eq!(rows[3].arrived_unix, None, "CCC has no accountable arrival");
    assert!(!rows[3].unread);
}

/// Every outcome the transport can return renders as one of the DTO's declared tokens.
///
/// The vocabulary is what the UI switches on; a token this map produced but the vocabulary
/// did not name would be a silent dead branch on the TS side. Exhaustive by construction:
/// `Outcome` is matched without a wildcard in `winlink_outcome_token`, so a new variant is a
/// compile error there, and this checks the values agree.
#[test]
fn every_winlink_outcome_renders_as_a_declared_token() {
    use tempo_net::wl2k::Outcome;
    let all = [
        Outcome::Complete,
        Outcome::Stopped,
        Outcome::PeerClosed,
        Outcome::Io("connection refused".into()),
    ];
    let tokens: Vec<&str> = all.iter().map(super::winlink_outcome_token).collect();
    assert_eq!(
        tokens,
        tempo_app::dto::WINLINK_OUTCOMES.to_vec(),
        "the outcome map and the declared vocabulary disagree"
    );
    // And the Io variant's own prose is NOT smuggled into the token.
    assert_eq!(
        super::winlink_outcome_token(&Outcome::Io("connection refused".into())),
        "io"
    );
}

/// A session refuses a callsign that is not one, before anything reaches the keychain or a
/// socket, so a mistyped field is a message rather than a failed login against a public
/// service.
///
/// Exercised through `winlink_callsign` and NOT through `winlink_connect`: on a machine with
/// a stored Winlink password, the command would get past this check and open a real socket to
/// the CMS. That is why the check is a separate function.
#[test]
fn a_winlink_session_refuses_something_that_is_not_a_callsign() {
    for bad in ["", "   ", "ABC", "12345", "not a call", "N0CALL!"] {
        assert!(
            super::winlink_callsign(bad).is_err(),
            "{bad:?} was accepted as a callsign"
        );
    }
    let err = super::winlink_callsign("ABC").unwrap_err();
    assert!(
        err.contains("callsign"),
        "the refusal should name the field: {err}"
    );
}

/// THE POSITIVE CONTROL for the guard above. Without it, "refuses ABC" could just as well be
/// "refuses everything", and Winlink would be unusable with the suite still green.
#[test]
fn a_real_callsign_is_accepted_and_upper_cased() {
    assert_eq!(super::winlink_callsign(" kd9taw ").as_deref(), Ok("KD9TAW"));
    assert_eq!(super::winlink_callsign("N0CALL").as_deref(), Ok("N0CALL"));
    // Upper-casing is not cosmetic: it is what goes into `;FW:`, the SID and the identity
    // line, and the CMS matches the account on it.
    assert_eq!(super::winlink_callsign("w1aw/4").as_deref(), Ok("W1AW/4"));
}

/// Two concurrent connects must not both get the session slot.
///
/// Exercised through `winlink_claim` and NOT through `winlink_connect`, for the reason that
/// function's doc gives: on a machine with a stored password, calling the command would open
/// a real socket to the public CMS. What the race costs is exactly that, twice — two live
/// sessions to Winlink's own servers under one callsign, and the loser's stop `Arc`
/// overwritten so `winlink_disconnect` can no longer reach it.
///
/// Eight threads on a barrier, so they are inside the window together rather than one after
/// another. With the check and the claim in separate critical sections this fails; the count
/// it reports is how many sockets that shape would have opened.
///
/// ⚠️ **The release half is the same test, not a second one.** `WINLINK_SESSION` is one
/// process-global slot and `cargo test` runs test functions in parallel, so two tests that
/// both take it would flake against each other rather than against the code.
#[test]
fn two_concurrent_connects_cannot_both_claim_the_winlink_session() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Barrier, Mutex};

    fn make(outcome: Option<String>) -> super::WinlinkFeed {
        super::WinlinkFeed {
            stop: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            state: Arc::new(tempo_net::wl2k::SessionState::default()),
            log: Arc::new(Mutex::new(tempo_app::winlink::SessionLog::default())),
            // `None` is what "still running" means to the claim.
            outcome: Arc::new(Mutex::new(outcome)),
        }
    }
    let feed = || make(None);

    super::winlink_release();
    let threads = 8;
    let gate = Arc::new(Barrier::new(threads));
    let claimed = Arc::new(AtomicUsize::new(0));
    let mut handles = Vec::new();
    for _ in 0..threads {
        let (gate, claimed) = (gate.clone(), claimed.clone());
        handles.push(std::thread::spawn(move || {
            gate.wait();
            if super::winlink_claim(feed()).is_ok() {
                claimed.fetch_add(1, Ordering::SeqCst);
            }
        }));
    }
    for h in handles {
        h.join().expect("claim thread");
    }
    let n = claimed.load(Ordering::SeqCst);
    super::winlink_release();
    assert_eq!(
        n, 1,
        "{n} of {threads} concurrent connects took the session slot — that is {n} sockets to \
         the public CMS, and all but the last unreachable by winlink_disconnect"
    );

    // The other direction, so the guard is not "refuses everything": the slot comes back when
    // a claim never became a session, and a finished session does not block the next connect.
    assert!(super::winlink_claim(make(None)).is_ok());
    assert!(
        super::winlink_claim(make(None)).is_err(),
        "a running session must refuse a second connect"
    );
    // What `winlink_connect` does when the keychain read or the mailbox open fails.
    super::winlink_release();
    assert!(
        super::winlink_claim(make(None)).is_ok(),
        "a claim that never became a session left the slot stuck"
    );
    // And a session that has ended leaves its feed for the status pane without blocking.
    super::winlink_release();
    assert!(super::winlink_claim(make(Some("complete".into()))).is_ok());
    assert!(
        super::winlink_claim(make(None)).is_ok(),
        "a finished session blocked the next connect"
    );
    super::winlink_release();
}

/// A session slot as `winlink_connect` leaves it while a session runs: claimed, no outcome yet.
fn running_feed() -> super::WinlinkFeed {
    use std::sync::{Arc, Mutex};
    super::WinlinkFeed {
        stop: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        state: Arc::new(tempo_net::wl2k::SessionState::default()),
        log: Arc::new(Mutex::new(tempo_app::winlink::SessionLog::default())),
        outcome: Arc::new(Mutex::new(None)),
    }
}

// ── Attachments ───────────────────────────────────────────────────────────────────────────────

fn attach_root(name: &str) -> std::path::PathBuf {
    let root = std::env::temp_dir().join(format!("wl-attach-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    root
}

/// Every file under `dir`, recursively.
fn files_under(dir: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else {
                out.push(p);
            }
        }
    }
    out
}

fn holds(dir: &std::path::Path, marker: &[u8]) -> bool {
    files_under(dir).iter().any(|p| {
        std::fs::read(p)
            .map(|b| b.windows(marker.len()).any(|w| w == marker))
            .unwrap_or(false)
    })
}

fn file(name: &str, data: &[u8]) -> super::MailFile {
    super::MailFile {
        name: name.into(),
        data: crate::b64_encode(data),
    }
}

fn draft_with(files: Vec<super::MailFile>) -> tempo_core::winlink::compose::Draft {
    tempo_core::winlink::compose::Draft {
        from: "N0CALL".into(),
        to: vec!["W1AW".into()],
        cc: Vec::new(),
        subject: "Pictures".into(),
        body: "See attached".into(),
        attachments: super::winlink_attachments_from(files).unwrap(),
    }
}

/// Stores a received message whose attachments carry whatever names a sender chose.
fn receive_files(root: &std::path::Path, mid: &[u8], names: &[&[u8]]) {
    use tempo_core::winlink::message::{assemble_b2, Attachment};
    let mut msg =
        tempo_core::winlink::compose::build(&draft_with(Vec::new()), mid.to_vec(), 0).unwrap();
    msg.attachments = names
        .iter()
        .enumerate()
        .map(|(i, n)| Attachment {
            name: n.to_vec(),
            data: format!("payload {i}").into_bytes(),
        })
        .collect();
    tempo_core::winlink::mailbox::open(root)
        .store(mid, &assemble_b2(&msg).unwrap())
        .unwrap();
}

#[test]
fn attachments_are_queued_with_the_message_and_taking_it_back_releases_them() {
    let root = attach_root("takeback");
    let marker = b"MARKER-7f3a-not-anywhere-else";
    let mut data = vec![0u8, 255, 13, 10];
    data.extend_from_slice(marker);
    let draft = draft_with(vec![file("photo.jpg", &data), file("notes.txt", b"hi")]);
    let mid = super::winlink_compose_at(&root, draft, 1_700_000_000, 7).unwrap();

    let (pending, _) = tempo_core::winlink::outbox::open(&root).pending().unwrap();
    assert_eq!(pending.len(), 1);
    let names: Vec<&[u8]> = pending[0].attachments.iter().map(|a| &a.name[..]).collect();
    assert_eq!(names, [&b"photo.jpg"[..], b"notes.txt"]);
    assert_eq!(pending[0].attachments[0].data, data);
    assert!(holds(&root, marker), "control: the attachment is on disk");

    let idle = std::sync::Mutex::new(None);
    super::winlink_outbox_cancel_in(&idle, &root, &mid).unwrap();
    assert!(
        !holds(&root, marker),
        "taken back, yet its attachment is still on disk"
    );
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn attachment_data_that_is_not_base64_is_refused() {
    let bad = super::MailFile {
        name: "a.bin".into(),
        data: "not base64!".into(),
    };
    assert!(super::winlink_attachments_from(vec![bad]).is_err());
}

#[test]
fn forward_reads_a_message_attachments_byte_for_byte() {
    let root = attach_root("forward");
    receive_files(&root, b"FWD1", &[b"a.txt", b"pic.jpg"]);
    let got = super::winlink_attachments_in(&root, "FWD1").unwrap();
    assert_eq!(
        got,
        vec![file("a.txt", b"payload 0"), file("pic.jpg", b"payload 1")]
    );
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_save_writes_cleaned_names_one_or_all_and_only_inside_the_chosen_folder() {
    let root = attach_root("save");
    receive_files(
        &root,
        b"EVIL",
        &[
            b"../../escape.sh",
            b"CON",
            b"/etc/passwd",
            b"ok.txt",
            b"ok.txt",
        ],
    );
    let all = super::winlink_save_files(&root, "EVIL", None).unwrap();
    let names: Vec<&str> = all.iter().map(|(n, _)| n.as_str()).collect();
    assert_eq!(names, ["escape.sh", "_CON", "passwd", "ok.txt", "ok-5.txt"]);
    let one = super::winlink_save_files(&root, "EVIL", Some(3)).unwrap();
    assert_eq!(one, vec![("ok.txt".to_string(), b"payload 3".to_vec())]);
    assert!(super::winlink_save_files(&root, "EVIL", Some(9)).is_err());

    let base = attach_root("save-dest");
    let dir = base.join("chosen");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("ok.txt"), b"mine").unwrap();
    let first = super::winlink_save_into(&dir, &all, None).unwrap();
    assert_eq!(first.exists, ["ok.txt"]);
    assert_eq!(std::fs::read(dir.join("ok.txt")).unwrap(), b"mine");
    for p in files_under(&base) {
        assert_eq!(p.parent(), Some(dir.as_path()), "{}", p.display());
    }
    assert_eq!(files_under(&base).len(), 5);

    // A replace writes exactly what the operator agreed to, and nothing it did not list.
    std::fs::write(dir.join("passwd"), b"also mine").unwrap();
    let again = super::winlink_save_into(&dir, &all, Some(&["ok.txt".to_string()])).unwrap();
    assert_eq!(again.saved, ["ok.txt"]);
    assert_eq!(std::fs::read(dir.join("ok.txt")).unwrap(), b"payload 3");
    assert_eq!(std::fs::read(dir.join("passwd")).unwrap(), b"also mine");
    let _ = std::fs::remove_dir_all(&root);
    let _ = std::fs::remove_dir_all(&base);
}

/// The name on the screen is the name on the disk, and the program line is judged on that name.
#[test]
fn the_reader_shows_and_judges_the_name_a_save_writes() {
    let root = attach_root("shown");
    let cut = format!("{}.exe{}", "a".repeat(116), "b".repeat(60));
    receive_files(
        &root,
        b"NAMES",
        &[
            b"run.e\x01xe",
            "photo\u{202e}gpj.exe".as_bytes(),
            cut.as_bytes(),
            b"../notes.txt",
            b"notes.txt",
            "COM\u{b9}".as_bytes(),
        ],
    );
    let shown = super::winlink_read_message(&root, "NAMES").unwrap();
    assert_eq!(shown.attachments_total, 6);
    let saved = super::winlink_save_files(&root, "NAMES", None).unwrap();
    let on_disk: Vec<&str> = saved.iter().map(|(n, _)| n.as_str()).collect();
    let on_screen: Vec<&str> = shown.attachments.iter().map(|a| a.name.as_str()).collect();
    assert_eq!(on_screen, on_disk);
    assert_eq!(on_screen[..2], ["run.exe", "photogpj.exe"]);
    assert_eq!(on_screen[3..], ["notes.txt", "notes-5.txt", "_COM\u{b9}"]);
    let programs: Vec<bool> = shown.attachments.iter().map(|a| a.program).collect();
    assert_eq!(programs, [true, true, false, false, false, false]);
    assert!(!on_screen[2].ends_with(".exe"), "{}", on_screen[2]);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_message_packed_with_attachments_lists_and_saves_only_the_first_of_them() {
    use tempo_core::winlink::attachments::MAX_ATTACHMENTS;
    let root = attach_root("flood");
    let names = vec![&b"a.txt"[..]; MAX_ATTACHMENTS + 50];
    receive_files(&root, b"FLOOD", &names);
    let shown = super::winlink_read_message(&root, "FLOOD").unwrap();
    assert_eq!(shown.attachments.len(), MAX_ATTACHMENTS);
    assert_eq!(shown.attachments_total, MAX_ATTACHMENTS + 50);
    let saved = super::winlink_save_files(&root, "FLOOD", None).unwrap();
    assert_eq!(saved.len(), MAX_ATTACHMENTS);
    assert!(super::winlink_save_files(&root, "FLOOD", Some(MAX_ATTACHMENTS)).is_err());
    let rows = super::winlink_folder_list_in(&root, "inbox").unwrap();
    assert_eq!(rows[0].attachments.len(), MAX_ATTACHMENTS);
    let _ = std::fs::remove_dir_all(&root);
}

/// One file that cannot be written is named, and the files that were saved are too. Here a folder
/// already stands under the name, which no file can replace.
#[test]
fn a_save_that_fails_part_way_says_which_files_were_saved() {
    let dir = attach_root("part");
    std::fs::create_dir_all(dir.join("b.txt")).unwrap();
    let files: Vec<(String, Vec<u8>)> = ["a.txt", "b.txt", "c.txt"]
        .map(|n| (n.to_string(), n.as_bytes().to_vec()))
        .to_vec();
    let names: Vec<String> = files.iter().map(|(n, _)| n.clone()).collect();
    let done = super::winlink_save_into(&dir, &files, Some(&names)).unwrap();
    assert_eq!(done.saved, ["a.txt", "c.txt"]);
    assert_eq!(done.failed, ["b.txt"]);
    assert!(done.why.is_some());
    assert_eq!(files_under(&dir).len(), 2, "no part of b.txt is left");
    let _ = std::fs::remove_dir_all(&dir);
}

/// A replace writes only into the folder the last save of THIS message went to. Any other message is
/// refused before its attachments are read, and nothing in that folder changes.
#[test]
fn a_replace_is_refused_for_any_message_but_the_last_one_saved() {
    let root = super::winlink_dir();
    receive_files(&root, b"LAST1", &[b"a.txt"]);
    receive_files(&root, b"OTHER1", &[b"a.txt"]);
    let dir = attach_root("replace-check");
    std::fs::write(dir.join("a.txt"), b"mine").unwrap();
    let slot = || {
        super::WINLINK_SAVE_DIR
            .lock()
            .unwrap_or_else(|e| e.into_inner())
    };
    let replace = |mid: &str| {
        super::winlink_attachment_replace("inbox".into(), mid.into(), vec!["a.txt".into()])
    };

    *slot() = None;
    assert_eq!(replace("LAST1"), Err("pick a folder first".to_string()));
    *slot() = Some(("LAST1".into(), dir.clone()));
    assert_eq!(replace("OTHER1"), Err("pick a folder first".to_string()));
    assert_eq!(std::fs::read(dir.join("a.txt")).unwrap(), b"mine");

    // Control: the message that was saved does replace, so the refusals above are the check's.
    assert_eq!(replace("LAST1").unwrap().saved, ["a.txt"]);
    assert_eq!(std::fs::read(dir.join("a.txt")).unwrap(), b"payload 0");
    *slot() = None;
    let _ = std::fs::remove_dir_all(&dir);
}

/// Nothing the Mail screen saves is opened or run: the attachment commands reach no opener, no
/// shell and no process. Control: the same scan finds the opener in `reveal_in_downloads`.
#[test]
fn the_attachment_commands_open_and_run_nothing() {
    let src = include_str!("../mail.rs");
    let start = src
        .find("// ── Attachments ──")
        .expect("the section banner");
    let end = start + src[start..].find("/// Takes a message back").unwrap();
    let section = &src[start..end];
    let forbidden = [
        "opener",
        "open_on_host",
        "Command::new",
        "open_path",
        "open_url",
        "set_permissions",
    ];
    for word in forbidden {
        assert!(!section.contains(word), "{word} in the attachment commands");
    }
    let lib = include_str!("../lib.rs");
    let reveal = &lib[lib.find("fn reveal_in_downloads").unwrap()..][..1200];
    assert!(
        forbidden.iter().any(|w| reveal.contains(w)),
        "control: the scan must find an opener where one is"
    );
}

/// A locked or absent keyring is not "no Winlink password is saved": the connect reads the saved
/// password as every other connector reads its key, so the operator is told the keyring is locked
/// and not sent to save a password that is already there. A mock credential, never the OS keychain.
#[test]
fn a_locked_keyring_is_not_reported_as_no_winlink_password() {
    use keyring::mock::MockCredential;
    let entry = keyring::Entry::new_with_credential(Box::new(MockCredential::default()));
    let lock = |e| {
        entry
            .get_credential()
            .downcast_ref::<MockCredential>()
            .expect("a mock")
            .set_error(e)
    };

    let none = super::stored_winlink_password(&entry).expect_err("nothing is stored");
    assert!(none.starts_with("no Winlink password is saved"), "{none}");

    entry
        .set_password("FAKE-WINLINK-PASSWORD")
        .expect("the mock stores it");
    for e in [
        keyring::Error::NoStorageAccess("the collection is locked".into()),
        keyring::Error::PlatformFailure(
            "org.freedesktop.DBus.Error.ServiceUnknown: no Secret Service".into(),
        ),
    ] {
        lock(e);
        let why = super::stored_winlink_password(&entry).expect_err("the keyring is down");
        assert!(
            crate::is_keyring_unavailable(&why),
            "a locked keyring read as: {why}"
        );
        assert!(
            !why.contains("FAKE-WINLINK-PASSWORD"),
            "the password leaked"
        );
    }

    assert_eq!(
        super::stored_winlink_password(&entry).as_deref(),
        Ok("FAKE-WINLINK-PASSWORD")
    );
}
