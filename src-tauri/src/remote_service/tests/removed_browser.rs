//! A browser removed at the shack stays removed while the service has not heard of it: across a
//! relaunch that reads an old record back, a removal the service refuses, and a later healthy list.
//! Approving it again at the shack is the one way back.
use super::stream::tests::DeviceKey;
use super::*;
use crate::remote_service::vault::AccountVault;

/// The station on `vault`, its waiting removals kept there too, as in the credential store.
fn station(cloud: &FakeCloud, vault: &MemoryVault) -> Service {
    Service::with_accounts(
        cloud.origin.clone(),
        Box::new(vault.clone()),
        engine(),
        crate::remote_monitor::Publisher::default(),
        Accounts {
            vault: Arc::new(vault.clone()),
            ..Accounts::not_ready()
        },
    )
}
/// Remote on, and the browser approved with its key: it holds station control and its pin.
async fn approved(cloud: &FakeCloud, vault: &MemoryVault, key: &DeviceKey) -> Service {
    let service = station(cloud, vault);
    eventually(&service, "the pairing loaded", |s| s.station_id.is_some()).await;
    service.action(Action::Enable {}).await.unwrap();
    pending_keyed_browser(cloud, &key.public_key);
    service.action(Action::Refresh {}).await.unwrap();
    let status = approve_shown(&service, Some(hex(&key.pin()))).await;
    assert!(has_access(&status), "premise: approved");
    settle().await;
    service
}
fn remove() -> Action {
    Action::Device {
        device_id: BROWSER.into(),
        approve: false,
        key: None,
        kind: None,
    }
}
fn allow_control() -> Action {
    Action::StationPermission {
        device_id: BROWSER.into(),
        allow: true,
    }
}
/// Station control and the pinned key: together what operating, listening and the stream ask for.
fn has_access(status: &Status) -> bool {
    status.station_permissions == [BROWSER] && status.pinned_devices == [BROWSER]
}
/// Neither of the two.
fn has_none(status: &Status) -> bool {
    status.station_permissions.is_empty() && status.pinned_devices.is_empty()
}
/// The removals waiting for the service, as the store keeps them.
fn waiting(vault: &MemoryVault) -> Vec<String> {
    vault.revokes().unwrap().map_or(Vec::new(), |r| r.devices)
}
/// The browser's grant and pin as the store keeps them now.
fn stored(vault: &MemoryVault) -> [Option<String>; 2] {
    let values = vault.values.lock().unwrap();
    ["state", "pins"].map(|entry| values.get(entry).cloned())
}
/// The store as if the save that took the grant and pin out never landed.
fn lose_the_save(vault: &MemoryVault, before: &[Option<String>; 2]) {
    let mut values = vault.values.lock().unwrap();
    for (entry, old) in ["state", "pins"].into_iter().zip(before) {
        values.insert(entry.into(), old.clone().expect("premise: it was kept"));
    }
}
/// Relaunched, Remote back on by itself, and the service's list heard after it.
async fn relaunched_and_listed(cloud: &FakeCloud, vault: &MemoryVault) -> (Service, Status) {
    let service = station(cloud, vault);
    eventually(&service, "Remote back on", on).await;
    settle().await;
    let status = service.action(Action::Refresh {}).await.unwrap();
    (service, status)
}

/// ★ The save that took a removed browser's grant and pin out was lost, and the service has not
/// heard the removal: it still lists the approval. No relaunch gives the browser anything back,
/// whether the service was out of reach or refused the removal by name, and nor does the list of a
/// service that is well again, which hears the removal first. CONTROL: with no removal made, the
/// same record read back gives it both.
#[tokio::test(flavor = "multi_thread")]
async fn a_removed_browser_gets_nothing_back_from_an_old_record() {
    for refused in [None, Some(false), Some(true)] {
        let cloud = fake_cloud().await;
        let vault = paired_vault(&cloud.origin);
        let key = DeviceKey::new();
        let service = approved(&cloud, &vault, &key).await;
        let before = stored(&vault);
        if let Some(by_name) = refused {
            let down = if by_name {
                &cloud.denying_removals
            } else {
                &cloud.refusing_removals
            };
            down.store(true, Ordering::SeqCst);
            let answer = service.action(remove()).await;
            assert_eq!(answer.err(), by_name.then_some("accessDenied"));
            assert!(has_none(&service.status().unwrap()), "out at once");
            assert_eq!(waiting(&vault), [BROWSER], "by name {by_name}: it waits");
        }
        settle().await;
        drop(service);
        settle().await;
        for launch in 1..=2 {
            lose_the_save(&vault, &before);
            let (service, status) = relaunched_and_listed(&cloud, &vault).await;
            assert_eq!(status.devices[0].approved, 1, "premise: still listed");
            if refused.is_none() {
                assert!(has_access(&status), "control: an old record is read back");
                continue;
            }
            assert!(
                has_none(&status),
                "{refused:?}, launch {launch}: {}",
                serde_json::to_string(&status).unwrap()
            );
            assert_eq!(waiting(&vault), [BROWSER], "{refused:?}: still waiting");
            settle().await;
            let [state, pins] = stored(&vault);
            assert!(
                !state.unwrap().contains(BROWSER),
                "written out of the record"
            );
            assert_eq!(pins, None, "and its pin");
            drop(service);
            settle().await;
        }
        if refused.is_none() {
            continue;
        }
        cloud.refusing_removals.store(false, Ordering::SeqCst);
        cloud.denying_removals.store(false, Ordering::SeqCst);
        lose_the_save(&vault, &before);
        let (service, status) = relaunched_and_listed(&cloud, &vault).await;
        assert!(has_none(&status), "{refused:?}: a healthy list");
        assert!(status.devices.is_empty(), "the service heard it");
        assert_eq!(waiting(&vault), Vec::<String>::new());
        let again = service.action(Action::Refresh {}).await.unwrap();
        assert!(has_none(&again), "{refused:?}: and the next one");
    }
}

/// ★ Approving a removed browser again at the shack works while its removal still waits: the
/// removal is not sent after it, and a relaunch keeps the new approval. An Approve the service
/// never took changes nothing: the removal still waits.
#[tokio::test(flavor = "multi_thread")]
async fn a_removed_browser_approved_again_has_its_access_back() {
    let cloud = fake_cloud().await;
    let vault = paired_vault(&cloud.origin);
    let key = DeviceKey::new();
    let service = approved(&cloud, &vault, &key).await;
    cloud.refusing_removals.store(true, Ordering::SeqCst);
    service.action(remove()).await.unwrap();
    assert_eq!(waiting(&vault), [BROWSER], "premise");

    cloud.denying_approvals.store(true, Ordering::SeqCst);
    let approve = || Action::Device {
        device_id: BROWSER.into(),
        approve: true,
        key: Some(hex(&key.pin())),
        kind: Some(Kind::Browser),
    };
    let failed = service.action(approve()).await;
    assert_eq!(failed.err(), Some("accessDenied"), "premise");
    assert_eq!(waiting(&vault), [BROWSER], "not taken: it still waits");
    assert!(has_none(&service.status().unwrap()));

    cloud.denying_approvals.store(false, Ordering::SeqCst);
    cloud.refusing_removals.store(false, Ordering::SeqCst);
    let status = service.action(approve()).await.unwrap();
    assert!(has_access(&status), "approved again");
    assert_eq!(status.account.removals, Vec::<String>::new());
    assert_eq!(waiting(&vault), Vec::<String>::new());
    let status = service.action(Action::Refresh {}).await.unwrap();
    assert!(has_access(&status), "and after the next list");
    settle().await;
    drop(service);
    let (_service, status) = relaunched_and_listed(&cloud, &vault).await;
    assert!(has_access(&status), "and after a relaunch");
}

/// ★ The switch that allows station control is no way round a removal that waits, whether the
/// service is still being asked or could not be: only Approve is. The removal is kept before the
/// service is asked, so a quit meanwhile does not lose it. CONTROL: with none waiting the switch
/// works, and a removal the service took no longer waits.
#[tokio::test(flavor = "multi_thread")]
async fn the_control_switch_does_not_bring_a_removed_browser_back() {
    let cloud = fake_cloud().await;
    let vault = paired_vault(&cloud.origin);
    let key = DeviceKey::new();
    let service = Arc::new(approved(&cloud, &vault, &key).await);
    service.action(allow_control()).await.expect("control");

    cloud.holding_removals.store(true, Ordering::SeqCst);
    let pressed = service.clone();
    let removing = tokio::spawn(async move { pressed.action(remove()).await });
    eventually(&service, "kept while the service is asked", |s| {
        s.account.removals == [BROWSER]
    })
    .await;
    settle().await;
    assert_eq!(waiting(&vault), [BROWSER], "in the store");
    let switched = service.action(allow_control()).await;
    assert_eq!(switched.err(), Some("accessDenied"), "being asked");
    assert!(has_none(&service.status().unwrap()));

    cloud.refusing_removals.store(true, Ordering::SeqCst);
    cloud.holding_removals.store(false, Ordering::SeqCst);
    removing.await.unwrap().unwrap();
    let switched = service.action(allow_control()).await;
    assert_eq!(switched.err(), Some("accessDenied"), "waiting");
    assert!(has_none(&service.status().unwrap()));

    cloud.refusing_removals.store(false, Ordering::SeqCst);
    let told = service.action(remove()).await.unwrap();
    assert_eq!(told.account.removals, Vec::<String>::new(), "taken");
    assert_eq!(waiting(&vault), Vec::<String>::new());
}

/// While the removals that wait do not read, one may be this browser's: no remembered station
/// control comes back, and Approve at the shack gives it. The pins are left as they were read: a
/// computer's approval is as it was, and a pin alone operates nothing. CONTROL: with none kept, it
/// comes back.
#[tokio::test(flavor = "multi_thread")]
async fn unreadable_removals_give_no_browser_its_control_back() {
    for unreadable in [false, true] {
        let cloud = fake_cloud().await;
        let vault = paired_vault(&cloud.origin);
        let key = DeviceKey::new();
        drop(approved(&cloud, &vault, &key).await);
        settle().await;
        if unreadable {
            let mut values = vault.values.lock().unwrap();
            values.insert("account-revokes".into(), "{not json".into());
        }
        let (service, status) = relaunched_and_listed(&cloud, &vault).await;
        assert_eq!(status.station_permissions.is_empty(), unreadable);
        assert_eq!(status.pinned_devices, [BROWSER]);
        let status = approve_shown(&service, Some(hex(&key.pin()))).await;
        assert!(
            has_access(&status),
            "unreadable={unreadable}: approved again"
        );
    }
}

/// ★ A quit waits for what was decided to be in the store, and no longer than it is told to: on a
/// store that is slow to save, a removal pressed just before still reads as approved there until
/// the wait is over; one that is stuck holds the quit for the limit and no more. CONTROL: with
/// nothing to save, the wait is over at once.
#[tokio::test(flavor = "multi_thread")]
async fn a_quit_waits_a_bounded_time_for_the_last_save() {
    let cloud = fake_cloud().await;
    let vault = paired_vault(&cloud.origin);
    let key = DeviceKey::new();
    let service = approved(&cloud, &vault, &key).await;
    let timed = |limit: u64| {
        let from = std::time::Instant::now();
        let saved = service.saved(Duration::from_millis(limit));
        (saved, from.elapsed())
    };
    let (saved, idle) = timed(5000);
    assert!(saved && idle < Duration::from_millis(500), "idle: {idle:?}");

    vault.slow_ms.store(300, Ordering::SeqCst);
    service.action(remove()).await.unwrap();
    let [state, _] = stored(&vault);
    assert!(
        state.unwrap().contains(BROWSER),
        "premise: a quit now would lose the save"
    );
    // One more decision, made while the first is being saved.
    service.action(Action::Disable {}).await.unwrap();
    let (saved, slow) = timed(5000);
    assert!(saved, "the slow store: {slow:?}");
    let [state, pins] = stored(&vault);
    let state = state.unwrap();
    assert!(!state.contains(BROWSER), "saved: the grant is out");
    assert_eq!(pins, None, "saved: and the pin");
    assert!(
        state.contains(r#""enabled":false"#),
        "saved: and the last decision"
    );

    vault.slow_ms.store(3000, Ordering::SeqCst);
    approve_shown(&service, Some(hex(&key.pin()))).await;
    let (saved, stuck) = timed(200);
    assert!(!saved, "not saved, and said so");
    assert!(stuck < Duration::from_millis(1500), "held for {stuck:?}");
    println!(
        "quit wait: idle {idle:?}, store at 300 ms a save {slow:?}, stuck {stuck:?} of 200 ms"
    );
}

/// The quit makes that wait, once the radio is stopped: nothing here holds up taking the
/// transmitter off the air.
#[test]
fn the_quit_waits_for_the_save_after_the_unkey() {
    let src = include_str!("../../lib.rs");
    let quit = &src[src.find("\nfn quit_cleanup(").unwrap()..];
    let quit = &quit[..quit.find("\n}\n").unwrap()];
    let wait = quit.find(".saved(").expect("the quit waits for the save");
    assert!(quit.find("stop_the_radio();").unwrap() < wait);
}
