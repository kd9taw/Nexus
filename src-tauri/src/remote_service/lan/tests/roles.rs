//! Roles on the paired list (the operator's ruling of 2026-11-30, the separate roles entry): a
//! computer may OPERATE the station, LOG to its shared station log, or both, each its own press
//! at the shack. The failure this guards against is a logging-only computer given control of the
//! station; the opposite one is a working Remote computer left without control after the upgrade.
//! Both are pinned here, with the downgrade and the upgrade, over real TCP where a connection is
//! what is in question.
use super::super::book::{Role, MAX_PAIRED};
use super::super::pairing::{self as proofs, Side};
use super::ceremony::{dial_pairing, hex, nonce, shown_code, Pairing};
use super::*;

/// The computer's half of a pairing that ASKS for `asked`, its proofs over the transcript for
/// `bound` (an honest computer: the same; a machine in the middle that rewrote the role: not).
pub(super) async fn prove_as(
    p: &mut Pairing,
    computer: &Computer,
    typed: &[u8; 8],
    asked: Option<&str>,
    bound: Role,
) -> Value {
    let ours = nonce();
    let mut ask = json!({"type":"pair","protocol":VERSIONS.0,"stream":VERSIONS.1,
        "operation":VERSIONS.2,"name":"Den PC","nonce":hex(&ours)});
    if let Some(role) = asked {
        ask["role"] = json!(role);
    }
    send(&mut p.socket, ask).await;
    let theirs = next(&mut p.socket).await;
    if theirs["type"] != "pairProof" {
        return theirs;
    }
    let shack_nonce = proofs::hex32(theirs["nonce"].as_str().unwrap()).unwrap();
    let t = proofs::transcript_for(
        bound,
        &p.shack,
        &computer.spki,
        &ours,
        &shack_nonce,
        &p.exporter,
    );
    let k = proofs::code_key(typed).unwrap();
    let shack_proof = proofs::hex32(theirs["proof"].as_str().unwrap()).unwrap();
    if !proofs::holds(&k, Side::Station, &t, &shack_proof) {
        return json!({"shackProofFailed": true});
    }
    send(
        &mut p.socket,
        json!({"type":"pairProof","proof":hex(&proofs::proof(&k, Side::Computer, &t))}),
    )
    .await;
    next(&mut p.socket).await
}

/// ★ THE PIN for the grant: a computer paired for LOGGING is in the roles entry and nowhere the
/// station's control reads. It is never what the hello admits or the operations authority grants:
/// connecting to the Remote lane with its pinned key, it is refused before any message of
/// Remote's — a grant request included — can be read. CONTROL: the shack's operating computer, on
/// the same station, is welcomed.
#[tokio::test]
async fn a_computer_paired_to_log_is_never_granted_control() {
    let s = shack(home());
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    let logger = Computer::new();
    let (_stop, stop) = watch::channel(false);
    book.open_for(Instant::now(), 0, Role::Log).unwrap();
    assert_eq!(
        book.view(Instant::now()).pairing.unwrap().role,
        Role::Log,
        "the window says what it pairs for"
    );
    let code = shown_code(&book);
    let (_task, p) = dial_pairing(&s, &logger.key, "192.168.1.40:50000", stop.clone()).await;
    let answer = prove_as(&mut p.unwrap(), &logger, &code, Some("log"), Role::Log).await;
    assert_eq!(
        answer,
        json!({"type":"paired","deviceId":logger.device,"stationId":STATION,"role":"log"})
    );
    assert_eq!(book.logs(&logger.pin), Some(logger.device.clone()));
    assert_eq!(book.paired(&logger.pin), None, "never admitted to operate");
    assert!(!book.ids().contains(&logger.device), "never granted");
    assert!(book.log_ids().contains(&logger.device));
    // Kept in the roles entry, and only there.
    let kept = book_on(&s.store);
    assert_eq!(kept.logs(&logger.pin), Some(logger.device.clone()));
    assert_eq!(kept.paired(&logger.pin), None);

    // On the Remote lane, with its pinned key, a grant request in hand: refused at the handshake
    // or the hello, never welcomed, so the request is never read.
    let (_task, socket) = dial(&s, &logger.key, "192.168.1.40:50001", stop.clone()).await;
    if let Ok(mut socket) = socket {
        let welcome = hello(&mut socket, VERSIONS).await;
        assert_ne!(
            welcome["type"], "welcome",
            "a logging-only computer welcomed: {welcome}"
        );
        send(
            &mut socket,
            json!({"type":"operationRequest","request":{"type":"grant"}}),
        )
        .await;
    }
    assert!(!book.ids().contains(&logger.device), "still never granted");
    // CONTROL: the operating computer is welcomed.
    let (_task, socket) = dial(&s, &s.computer.key, "192.168.1.41:50000", stop).await;
    let welcome = hello(&mut socket.unwrap(), VERSIONS).await;
    assert_eq!(welcome["type"], "welcome", "{welcome}");
}

/// ★ A code made for one role never pairs the other: asked for the other, the shack says so by
/// name before any proof, and the window stays open (not a wrong code). CONTROL: asked for its
/// own role, the same code pairs.
#[tokio::test]
async fn a_code_for_one_role_never_pairs_the_other() {
    for (window, asked, reason) in [
        (Role::Log, None, "codeForLogging"),
        (Role::Log, Some("operate"), "codeForLogging"),
        (Role::Operate, Some("log"), "codeForOperating"),
    ] {
        let s = shack(home());
        let book = s.shared.desk.as_ref().unwrap().book.clone();
        let (_stop, stop) = watch::channel(false);
        book.open_for(Instant::now(), 0, window).unwrap();
        let code = shown_code(&book);
        let newcomer = Computer::new();
        let bound = if asked == Some("log") {
            Role::Log
        } else {
            Role::Operate
        };
        let (task, p) = dial_pairing(&s, &newcomer.key, "192.168.1.40:50000", stop.clone()).await;
        let answer = prove_as(&mut p.unwrap(), &newcomer, &code, asked, bound).await;
        assert_eq!(
            answer,
            json!({"type":"refused","reason":reason}),
            "{window:?} {asked:?}"
        );
        task.await.unwrap();
        assert!(book.paired(&newcomer.pin).is_none() && book.logs(&newcomer.pin).is_none());
        assert!(book.pairing(Instant::now()), "not counted as a wrong code");
        // CONTROL.
        let own = match window {
            Role::Log => Some("log"),
            Role::Operate => None,
        };
        let (_task, p) = dial_pairing(&s, &newcomer.key, "192.168.1.40:50001", stop).await;
        let answer = prove_as(&mut p.unwrap(), &newcomer, &code, own, window).await;
        assert_eq!(answer["type"], "paired", "control: {answer}");
    }
}

/// ★ The role is bound into the proofs: a machine in the middle that rewrites a computer's ask
/// from operating to logging (or back) breaks the shack's proof for that computer, which then
/// leaves without a word and pairs nobody.
#[tokio::test]
async fn the_role_is_bound_into_the_proofs() {
    let s = shack(home());
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    let (_stop, stop) = watch::channel(false);
    book.open_for(Instant::now(), 0, Role::Log).unwrap();
    let code = shown_code(&book);
    let victim = Computer::new();
    let (_task, p) = dial_pairing(&s, &victim.key, "192.168.1.40:50000", stop).await;
    // Asked as log (rewritten in flight); the computer itself meant to operate.
    let answer = prove_as(&mut p.unwrap(), &victim, &code, Some("log"), Role::Operate).await;
    assert_eq!(answer, json!({"shackProofFailed": true}));
    assert!(book.paired(&victim.pin).is_none() && book.logs(&victim.pin).is_none());
}

/// ★ Roles never add each other, a press at the shack gives or takes one, and removing a computer
/// takes both — out of memory, then out of both entries.
#[test]
fn roles_are_separate_presses_and_removal_takes_both() {
    let station_key = fixture_key();
    let operator = Computer::new();
    let store = LanStore::holding(&station_key, STATION, &[(&operator.pin, "Shack laptop")]);
    let book = book_on(&store);
    let view = |b: &Book| {
        b.view(Instant::now())
            .devices
            .iter()
            .map(|d| (d.name.clone(), d.operate, d.log))
            .collect::<Vec<_>>()
    };
    assert_eq!(view(&book), [("Shack laptop".into(), true, false)]);
    // Give it the log role: it now holds both, operating exactly as before.
    book.grant(&operator.device, Role::Log).unwrap();
    assert_eq!(view(&book), [("Shack laptop".into(), true, true)]);
    assert_eq!(book.paired(&operator.pin), Some(operator.device.clone()));
    // A logging-only computer, paired by its code.
    let logger = Computer::new();
    book.add_as(logger.pin, "Op PC 2", STATION, Role::Log)
        .unwrap();
    assert_eq!(book.paired(&logger.pin), None, "logging adds no operating");
    // Take the log role from the first: it keeps operating.
    assert!(book.revoke(&operator.device, Role::Log).unwrap());
    assert_eq!(book.paired(&operator.pin), Some(operator.device.clone()));
    assert_eq!(book.logs(&operator.pin), None);
    // Give the second operating, then remove it: both roles go, from memory and the store.
    book.grant(&logger.device, Role::Operate).unwrap();
    assert_eq!(book.paired(&logger.pin), Some(logger.device.clone()));
    assert!(book.forget(&logger.device));
    assert_eq!(
        (book.paired(&logger.pin), book.logs(&logger.pin)),
        (None, None)
    );
    book.keep().unwrap();
    let again = book_on(&store);
    assert_eq!(
        (again.paired(&logger.pin), again.logs(&logger.pin)),
        (None, None)
    );
    assert_eq!(again.paired(&operator.pin), Some(operator.device.clone()));
    assert_eq!(book.grant("not-a-device", Role::Log), Err("notPaired"));
}

/// A credential store as an older Nexus sees it: Remote's entries, and no roles entry at all.
#[derive(Clone)]
struct OlderBuild(LanStore);

impl LanVault for OlderBuild {
    fn lan_key(&self) -> Result<Option<LanKey>, &'static str> {
        self.0.lan_key()
    }
    fn save_lan_key(&self, key: &LanKey) -> Result<(), &'static str> {
        self.0.save_lan_key(key)
    }
    fn lan_devices(&self) -> Result<Option<LanDevices>, &'static str> {
        self.0.lan_devices()
    }
    fn save_lan_devices(&self, devices: &LanDevices) -> Result<(), &'static str> {
        self.0.save_lan_devices(devices)
    }
    fn remove_lan_devices(&self) -> Result<(), &'static str> {
        self.0.remove_lan_devices()
    }
}

/// ★ Upgrade and downgrade fail safe both ways. Upgrading: every computer already paired keeps
/// operating, and logs nowhere until given the role. Rolled back to a build that never reads the
/// roles entry: a logging-only computer is not paired at all, the operating one still operates,
/// and that build's own writes leave the roles entry alone — so rolled forward again, the log role
/// is still there. A roles entry that does not read admits nobody to the log, takes nothing from
/// operating, and is never written over.
#[test]
fn moving_between_builds_fails_safe_both_ways() {
    let station_key = fixture_key();
    let operator = Computer::new();
    let store = LanStore::holding(&station_key, STATION, &[(&operator.pin, "Shack laptop")]);
    // Upgrade: today's list reads as operate, and only operate.
    let book = book_on(&store);
    assert_eq!(book.paired(&operator.pin), Some(operator.device.clone()));
    assert_eq!(book.logs(&operator.pin), None);
    let logger = Computer::new();
    book.add_as(logger.pin, "Op PC 2", STATION, Role::Log)
        .unwrap();

    // Downgrade: an older build reads Remote's list alone.
    let older = Arc::new(Book::new(Arc::new(OlderBuild(store.clone()))));
    older.load();
    assert_eq!(older.paired(&logger.pin), None, "logging-only: not paired");
    assert_eq!(older.logs(&logger.pin), None);
    assert_eq!(older.paired(&operator.pin), Some(operator.device.clone()));
    assert!(!older.ids().contains(&logger.device), "never granted");
    // That build removes nobody but rewrites its list (a press at the shack): the roles entry stays.
    older.keep().unwrap();
    let roles = store.loggers.lock().unwrap().clone();
    assert!(roles.is_some(), "the roles entry survives the older build");

    // Forward again: the log role is still there, and still only the log role.
    let again = book_on(&store);
    assert_eq!(again.logs(&logger.pin), Some(logger.device.clone()));
    assert_eq!(again.paired(&logger.pin), None);

    // A roles entry that does not read: nobody logs, operating is untouched, and it is kept.
    *store.loggers.lock().unwrap() = Some("{not a list".into());
    let broken = book_on(&store);
    assert_eq!(broken.logs(&logger.pin), None);
    assert_eq!(broken.paired(&operator.pin), Some(operator.device.clone()));
    assert_eq!(
        broken.open_for(Instant::now(), 0, Role::Log),
        Err("credentialStoreUnavailable"),
        "no pairing for the log over an entry that does not read"
    );
    broken.keep().unwrap();
    assert_eq!(
        store.loggers.lock().unwrap().as_deref(),
        Some("{not a list"),
        "never written over"
    );
}

/// ★ The paired list's bound counts the computers of both roles together, one per key.
#[test]
fn the_bound_counts_both_roles_together() {
    let station_key = fixture_key();
    let store = LanStore::holding(&station_key, STATION, &[]);
    let book = book_on(&store);
    let computers: Vec<Computer> = (0..MAX_PAIRED).map(|_| Computer::new()).collect();
    for (i, c) in computers.iter().enumerate() {
        let role = if i % 2 == 0 { Role::Operate } else { Role::Log };
        book.add_as(c.pin, &format!("PC {i}"), STATION, role)
            .unwrap();
    }
    // Both roles on one already counted computer stays within the bound.
    book.grant(&computers[0].device, Role::Log).unwrap();
    let one_more = Computer::new();
    assert_eq!(
        book.add_as(one_more.pin, "PC 9", STATION, Role::Log),
        Err("pairingFull")
    );
    assert_eq!(
        book.add_as(one_more.pin, "PC 9", STATION, Role::Operate),
        Err("pairingFull")
    );
    assert_eq!(book.open_for(Instant::now(), 0, Role::Log), Err("lanFull"));
}

/// ★ STOPPING A COMPUTER'S OPERATING ENDS ITS CONTROL AT ONCE, WHATEVER THE STORE SAYS: as Remove
/// does, out of memory and its control released before the credential store is written, so a store
/// that refuses the write leaves no control behind. Its logging stays.
#[tokio::test]
async fn stopping_operating_ends_control_even_when_the_store_refuses() {
    use super::ceremony::{acquire_as_paired, controls, lan_on};
    let s = shack(home());
    let scratch = Scratch::new();
    let lan = lan_on(&s, &scratch);
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    book.grant(&s.device, Role::Log).unwrap();
    let (_stop, stop) = watch::channel(false);
    let (mut socket, _, acquired) = acquire_as_paired(&s, &s.computer, PEER, stop).await;
    assert_eq!(
        acquired["value"]["phase"], "controlling",
        "premise: {acquired}"
    );
    assert!(controls(&s, &s.device), "premise");
    s.store.locked.store(true, Ordering::SeqCst);
    let _ = lan.revoke_role(&s.device, Role::Operate);
    assert!(
        !controls(&s, &s.device),
        "control outlived stopping its operating"
    );
    assert!(
        next(&mut socket).await["closed"].is_string(),
        "the session outlived stopping its operating"
    );
    assert_eq!(book.paired(&s.computer.pin), None);
    assert_eq!(
        book.logs(&s.computer.pin),
        Some(s.device.clone()),
        "its logging stays"
    );
}

/// ★ THE SWEEP TAKES ONLY OPERATING: a computer whose operating was stopped (its key kept as
/// removed) keeps its logging through the sweep that runs at launch and after each list.
#[test]
fn the_removed_key_sweep_takes_only_operating() {
    let station_key = fixture_key();
    let operator = Computer::new();
    let store = LanStore::holding(&station_key, STATION, &[(&operator.pin, "Shack laptop")]);
    let book = book_on(&store);
    book.grant(&operator.device, Role::Log).unwrap();
    let vault = crate::remote_service::tests::MemoryVault::default();
    let enrolment = super::super::enrol::Enrolment::kept_in(Arc::new(vault), || 1_800_000_000);
    enrolment.load();
    enrolment
        .remove(&[tempo_client::hex(&operator.pin)])
        .unwrap();
    // A key kept as removed that still operates (its removal not kept by the book): the sweep
    // takes its operating, and only that.
    let authority = Authority::default();
    super::super::expire(&book, &authority, &enrolment);
    assert_eq!(book.paired(&operator.pin), None, "operating taken");
    assert_eq!(
        book.logs(&operator.pin),
        Some(operator.device.clone()),
        "the sweep took its logging"
    );
    let kept = book_on(&store);
    assert_eq!(kept.logs(&operator.pin), Some(operator.device.clone()));
    assert_eq!(kept.paired(&operator.pin), None);
}

/// ★ TAKING THE LOG ROLE IS KEPT EVEN WHEN THE OPERATE ENTRY DOES NOT READ: the roles entry is
/// written on its own, so a restart does not bring a removed logger back.
#[test]
fn a_log_revoke_is_kept_when_the_operate_entry_does_not_read() {
    let station_key = fixture_key();
    let operator = Computer::new();
    let store = LanStore::holding(&station_key, STATION, &[(&operator.pin, "Shack laptop")]);
    let book = book_on(&store);
    let logger = Computer::new();
    book.add_as(logger.pin, "Op PC 2", STATION, Role::Log)
        .unwrap();
    *store.devices.lock().unwrap() = Some("{not a list".into());
    let broken = book_on(&store);
    assert_eq!(
        broken.logs(&logger.pin),
        Some(logger.device.clone()),
        "premise"
    );
    assert!(broken.revoke(&logger.device, Role::Log).unwrap());
    assert_eq!(
        book_on(&store).logs(&logger.pin),
        None,
        "back after a restart"
    );
    assert_eq!(
        store.devices.lock().unwrap().as_deref(),
        Some("{not a list"),
        "the operate entry that does not read is never written over"
    );
}

/// An unknown role closes the connection and pairs nothing, for either role, and does not burn the
/// window.
#[tokio::test]
async fn an_unknown_role_never_pairs() {
    let s = shack(home());
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    let (_stop, stop) = watch::channel(false);
    book.open_for(Instant::now(), 0, Role::Operate).unwrap();
    let c = Computer::new();
    for bad in ["Operate", "LOG", "both", ""] {
        let (_task, p) = dial_pairing(&s, &c.key, "192.168.1.40:50000", stop.clone()).await;
        let mut p = p.unwrap();
        let ours = nonce();
        send(
            &mut p.socket,
            json!({"type":"pair","protocol":VERSIONS.0,"stream":VERSIONS.1,
                "operation":VERSIONS.2,"name":"Den PC","nonce":hex(&ours),"role":bad}),
        )
        .await;
        let _ = tokio::time::timeout(std::time::Duration::from_secs(3), async {
            let _ = next(&mut p.socket).await;
        })
        .await;
        assert!(
            book.paired(&c.pin).is_none() && book.logs(&c.pin).is_none(),
            "{bad}"
        );
    }
    assert!(book.pairing(Instant::now()), "window not burnt");
}

/// ★ A REMOVAL FROM THE LOG HOLDS EVEN WHEN THE ROLES ENTRY WILL NOT TAKE IT: Remove (and taking the
/// log role away) write a marker of their own first, so a roles entry whose write and delete are both
/// refused does not bring the computer's logging back after a restart. Pairing it for logging again
/// at the shack lifts the marker.
#[test]
fn a_removal_from_the_log_holds_when_the_roles_entry_will_not_take_it() {
    let station_key = fixture_key();
    let operator = Computer::new();
    let store = LanStore::holding(&station_key, STATION, &[(&operator.pin, "Shack laptop")]);
    let book = book_on(&store);
    let logger = Computer::new();
    book.add_as(logger.pin, "Op PC 2", STATION, Role::Log)
        .unwrap();
    store.loggers_locked.store(true, Ordering::SeqCst);
    assert!(book.forget(&logger.device));
    let _ = book.keep();
    assert_eq!(book.logs(&logger.pin), None, "in this run");
    let restarted = book_on(&store);
    assert_eq!(
        restarted.logs(&logger.pin),
        None,
        "the roles entry still lists it, and it is refused"
    );
    assert_eq!(
        restarted.paired(&operator.pin),
        Some(operator.device.clone()),
        "operating untouched"
    );
    // The same for taking the log role away.
    store.loggers_locked.store(false, Ordering::SeqCst);
    let other = Computer::new();
    restarted
        .add_as(other.pin, "Op PC 3", STATION, Role::Log)
        .unwrap();
    store.loggers_locked.store(true, Ordering::SeqCst);
    assert!(restarted.drop_role(&other.device, Role::Log));
    let _ = restarted.keep();
    assert_eq!(book_on(&store).logs(&other.pin), None);
    // Paired for logging again at the shack: the shack's word lifts it.
    store.loggers_locked.store(false, Ordering::SeqCst);
    let again = book_on(&store);
    again
        .add_as(logger.pin, "Op PC 2", STATION, Role::Log)
        .unwrap();
    assert_eq!(again.logs(&logger.pin), Some(logger.device.clone()));
    assert_eq!(
        book_on(&store).logs(&logger.pin),
        Some(logger.device.clone())
    );
}
