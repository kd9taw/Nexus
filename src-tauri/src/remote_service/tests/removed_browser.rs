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

// ---- Kept at the press ---------------------------------------------------------------------------
//
// The controller takes one request at a time and its queue holds one more, so a Remove can be
// pressed long before its turn. Each test below holds the service's list to put the press exactly
// there: nothing in them waits for a time to pass.

/// A second browser, approved beside the first.
const SECOND: &str = "10000000-0000-4000-8000-0000000000b2";

fn device(id: &str, approve: bool, key: Option<&DeviceKey>) -> Action {
    Action::Device {
        device_id: id.into(),
        approve,
        key: key.map(|key| hex(&key.pin())),
        kind: approve.then_some(Kind::Browser),
    }
}
fn switch(id: &str, allow: bool) -> Action {
    Action::StationPermission {
        device_id: id.into(),
        allow,
    }
}
fn holds_control(status: &Status, id: &str) -> bool {
    status.station_permissions.iter().any(|held| held == id)
}
fn holds_pin(status: &Status, id: &str) -> bool {
    status.pinned_devices.iter().any(|held| held == id)
}
/// Whether the service lists `id` as approved.
fn approved_there(cloud: &FakeCloud, id: &str) -> bool {
    let list: serde_json::Value = serde_json::from_str(&cloud.devices.lock().unwrap()).unwrap();
    list["devices"]
        .as_array()
        .unwrap()
        .iter()
        .any(|d| d["id"] == id && d["approved"] == 1)
}
/// Two browsers approved with their keys, Remote on, and two more asking (so the service's list
/// stays one of several, of which a removal takes only its own).
async fn two_approved(cloud: &FakeCloud, vault: &MemoryVault, keys: &[DeviceKey; 2]) -> Service {
    let row = |id: &str, key: Option<&DeviceKey>| {
        let mut row = json!({"id": id, "name": id, "approved": 0, "expiresAt": APPROVED_UNTIL,
            "generation": 2, "renewsUntil": null});
        if let Some(key) = key {
            row["publicKey"] = key.public_key.clone().into();
        }
        row
    };
    *cloud.devices.lock().unwrap() = json!({"devices": [
        row(BROWSER, Some(&keys[0])), row(SECOND, Some(&keys[1])),
        row("10000000-0000-4000-8000-0000000000d1", None),
        row("10000000-0000-4000-8000-0000000000d2", None)]})
    .to_string();
    let service = station(cloud, vault);
    eventually(&service, "the pairing loaded", |s| s.station_id.is_some()).await;
    service.action(Action::Enable {}).await.unwrap();
    service.action(Action::Refresh {}).await.unwrap();
    for (id, key) in [BROWSER, SECOND].into_iter().zip(keys) {
        let status = service.action(device(id, true, Some(key))).await.unwrap();
        assert!(holds_control(&status, id) && holds_pin(&status, id));
    }
    assert!(service.saved(Duration::from_secs(10)), "premise: written");
    service
}
/// The browser `id`, off the service's list since its removal was heard, asks there again.
fn asks_again(cloud: &FakeCloud, id: &str, key: &DeviceKey) {
    let mut list: serde_json::Value = serde_json::from_str(&cloud.devices.lock().unwrap()).unwrap();
    list["devices"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id": id, "name": "again",
        "approved": 0, "expiresAt": APPROVED_UNTIL, "generation": 5, "renewsUntil": null,
        "publicKey": key.public_key.clone()}));
    *cloud.devices.lock().unwrap() = list.to_string();
}
/// Polls until `done`, or fails naming `what`.
async fn until(what: &str, done: impl Fn() -> bool) {
    for _ in 0..2000 {
        if done() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("never: {what}");
}
type Press = tokio::task::JoinHandle<Result<Status, &'static str>>;
/// `action` pressed: run as far as its first wait, so what it does at the press is done, and the
/// rest left to another task.
async fn press(service: &Arc<Service>, action: Action) -> Press {
    let service = service.clone();
    let mut pressed = Box::pin(async move { service.action(action).await });
    match tokio::time::timeout(Duration::ZERO, &mut pressed).await {
        Ok(answer) => tokio::spawn(async move { answer }),
        Err(_) => tokio::spawn(pressed),
    }
}
/// `action` pressed, and the controller waiting on the service's list for it.
async fn under_way(cloud: &FakeCloud, service: &Arc<Service>, action: Action) -> Press {
    cloud.holding_lists.store(true, Ordering::SeqCst);
    let asked = cloud.lists_asked.load(Ordering::SeqCst);
    let pressed = press(service, action).await;
    until("the list asked for", || {
        cloud.lists_asked.load(Ordering::SeqCst) > asked && service.commands.capacity() == 1
    })
    .await;
    pressed
}
/// `action` pressed behind the request under way: it waits for its turn in the queue.
async fn queued(service: &Arc<Service>, action: Action) -> Press {
    let pressed = press(service, action).await;
    until("it waits in the queue", || service.commands.capacity() == 0).await;
    pressed
}
/// The store as a process that ends at this instant leaves it.
fn left_behind(vault: &MemoryVault) -> MemoryVault {
    let left = MemoryVault::default();
    *left.values.lock().unwrap() = vault.values.lock().unwrap().clone();
    left
}

/// ★ A Remove pressed while the controller waits on the service is kept there and then: shown as
/// removed, out at once, the switch no way round it, and in the store when a quit has waited, so a
/// Nexus that ends before its turn comes, its last save of the record lost or not, gives the browser
/// nothing back and still tells the service. With the queue full as well, Remove answers that it is
/// busy and is kept all the same. CONTROL: the other browser keeps everything it had throughout.
#[tokio::test(flavor = "multi_thread")]
async fn a_removal_is_kept_at_the_press_whatever_the_controller_is_doing() {
    for (full, save_lost) in [(false, false), (false, true), (true, false), (true, true)] {
        let what = format!("queue full={full}, save lost={save_lost}");
        let cloud = fake_cloud().await;
        let vault = paired_vault(&cloud.origin);
        let keys = [DeviceKey::new(), DeviceKey::new()];
        let service = Arc::new(two_approved(&cloud, &vault, &keys).await);
        let before = stored(&vault);
        let mut waits = vec![under_way(&cloud, &service, Action::Refresh {}).await];
        if full {
            waits.push(queued(&service, Action::Refresh {}).await);
            let answer = service.action(device(BROWSER, false, None)).await;
            assert_eq!(answer.err(), Some("remoteBusy"), "{what}: premise");
        } else {
            waits.push(queued(&service, device(BROWSER, false, None)).await);
        }
        let status = service.status().unwrap();
        assert_eq!(status.account.removals, [BROWSER], "{what}: shown");
        assert!(!holds_control(&status, BROWSER) && !holds_pin(&status, BROWSER));
        let switched = service.action(switch(BROWSER, true)).await;
        assert_eq!(switched.err(), Some("accessDenied"), "{what}: the switch");
        // A second press changes nothing.
        let again = service.action(device(BROWSER, false, None)).await;
        assert_eq!(again.err(), Some("remoteBusy"), "{what}");

        assert!(service.saved(Duration::from_secs(10)), "{what}: the quit");
        let left = left_behind(&vault);
        assert_eq!(waiting(&left), [BROWSER], "{what}: in the store");
        if save_lost {
            lose_the_save(&left, &before);
        }
        // The process is gone: nothing it still had to say reaches the service.
        let list = cloud.devices.lock().unwrap().clone();
        cloud.denying_removals.store(true, Ordering::SeqCst);
        cloud.holding_lists.store(false, Ordering::SeqCst);
        for pressed in waits {
            let _ = pressed.await.unwrap();
        }
        drop(service);
        *cloud.devices.lock().unwrap() = list;

        let service = station(&cloud, &left);
        eventually(&service, "the others' control back", |s| {
            holds_control(s, SECOND)
        })
        .await;
        let status = service.action(Action::Refresh {}).await.unwrap();
        assert!(approved_there(&cloud, BROWSER), "{what}: premise");
        assert!(
            !holds_control(&status, BROWSER) && !holds_pin(&status, BROWSER),
            "{what}: it came back"
        );
        assert!(holds_control(&status, SECOND) && holds_pin(&status, SECOND));
        cloud.denying_removals.store(false, Ordering::SeqCst);
        let status = service.action(Action::Refresh {}).await.unwrap();
        assert!(!approved_there(&cloud, BROWSER), "{what}: the service told");
        assert_eq!(status.account.removals, Vec::<String>::new());
        assert!(holds_control(&status, SECOND), "{what}: the control");
    }
}

/// ★ On a store that is slow to save, the removal is there before the record it takes the browser
/// out of: a Nexus that ends between the two leaves a browser known as removed.
#[tokio::test(flavor = "multi_thread")]
async fn on_a_slow_store_the_removal_is_written_before_the_record() {
    let cloud = fake_cloud().await;
    let vault = paired_vault(&cloud.origin);
    let keys = [DeviceKey::new(), DeviceKey::new()];
    let service = Arc::new(two_approved(&cloud, &vault, &keys).await);
    let refresh = under_way(&cloud, &service, Action::Refresh {}).await;
    vault.slow_ms.store(1500, Ordering::SeqCst);
    let removing = queued(&service, device(BROWSER, false, None)).await;
    until("the removal written", || waiting(&vault) == [BROWSER]).await;
    let [state, _] = stored(&vault);
    assert!(state.unwrap().contains(BROWSER), "the record came first");
    vault.slow_ms.store(0, Ordering::SeqCst);
    cloud.holding_lists.store(false, Ordering::SeqCst);
    refresh.await.unwrap().unwrap();
    removing.await.unwrap().unwrap();
    assert!(!approved_there(&cloud, BROWSER), "and the service told");
}

/// ★ An Approve pressed BEFORE a Remove of the same browser, and still on its way when the Remove is
/// pressed, gives nothing back: neither one the service is answering, nor one waiting behind another
/// request with the Remove finding the queue full. The service ends up told of the removal. An
/// Approve pressed AFTER it gives everything back, and the next list leaves it so.
#[tokio::test(flavor = "multi_thread")]
async fn only_an_approve_pressed_after_the_removal_gives_access_back() {
    for queued_first in [false, true] {
        let what = format!("the Approve in the queue={queued_first}");
        let cloud = fake_cloud().await;
        let vault = paired_vault(&cloud.origin);
        let keys = [DeviceKey::new(), DeviceKey::new()];
        let service = Arc::new(two_approved(&cloud, &vault, &keys).await);
        let approve = || device(BROWSER, true, Some(&keys[0]));
        let mut waits = Vec::new();
        if queued_first {
            waits.push(under_way(&cloud, &service, Action::Refresh {}).await);
            waits.push(queued(&service, approve()).await);
            let answer = service.action(device(BROWSER, false, None)).await;
            assert_eq!(answer.err(), Some("remoteBusy"), "{what}: premise");
        } else {
            waits.push(under_way(&cloud, &service, approve()).await);
            waits.push(queued(&service, device(BROWSER, false, None)).await);
        }
        // The removal is not told while the Approve ends: what that Approve gave would show.
        cloud
            .holding_removals
            .store(!queued_first, Ordering::SeqCst);
        cloud.holding_lists.store(false, Ordering::SeqCst);
        let approved = waits
            .remove(if queued_first { 1 } else { 0 })
            .await
            .unwrap();
        for status in approved.into_iter().chain(service.status()) {
            assert!(
                !holds_control(&status, BROWSER) && !holds_pin(&status, BROWSER),
                "{what}: given back as it ended"
            );
        }
        cloud.holding_removals.store(false, Ordering::SeqCst);
        for pressed in waits {
            let _ = pressed.await.unwrap();
        }
        let gone = service.status().unwrap();
        assert!(
            !holds_control(&gone, BROWSER) && !holds_pin(&gone, BROWSER),
            "{what}: the earlier Approve gave it back"
        );
        let switched = service.action(switch(BROWSER, true)).await;
        assert_eq!(switched.err(), Some("accessDenied"), "{what}");
        let status = service.action(Action::Refresh {}).await.unwrap();
        assert!(!approved_there(&cloud, BROWSER), "{what}: the service told");
        assert!(!holds_control(&status, BROWSER) && !holds_pin(&status, BROWSER));
        assert!(holds_control(&status, SECOND), "{what}: control");

        // Asked again there, and approved here once more.
        asks_again(&cloud, BROWSER, &keys[0]);
        let status = service.action(approve()).await.unwrap();
        assert!(holds_control(&status, BROWSER) && holds_pin(&status, BROWSER));
        let status = service.action(Action::Refresh {}).await.unwrap();
        assert!(
            holds_control(&status, BROWSER) && holds_pin(&status, BROWSER),
            "{what}: the later Approve"
        );
    }
}

/// ★ Station control taken with the switch while an Approve of that browser is still on its way
/// stays taken; the Approve still pins its key. CONTROL: given again with the switch before the
/// Approve ends, it stays given.
#[tokio::test(flavor = "multi_thread")]
async fn an_approve_under_way_does_not_give_back_control_taken_since() {
    for given_again in [false, true] {
        let cloud = fake_cloud().await;
        let vault = paired_vault(&cloud.origin);
        let keys = [DeviceKey::new(), DeviceKey::new()];
        let service = Arc::new(two_approved(&cloud, &vault, &keys).await);
        // Still listed while the Approve is on its way, so the switch can be pressed.
        let first = under_way(&cloud, &service, Action::Refresh {}).await;
        let approving = queued(&service, device(BROWSER, true, Some(&keys[0]))).await;
        service.action(switch(BROWSER, false)).await.unwrap();
        if given_again {
            service.action(switch(BROWSER, true)).await.unwrap();
        }
        cloud.holding_lists.store(false, Ordering::SeqCst);
        first.await.unwrap().unwrap();
        let status = approving.await.unwrap().unwrap();
        assert_eq!(holds_control(&status, BROWSER), given_again);
        assert!(holds_pin(&status, BROWSER), "given_again={given_again}");
        assert!(service.saved(Duration::from_secs(10)));
        let [state, _] = stored(&vault);
        assert_eq!(state.unwrap().contains(BROWSER), given_again, "kept so");
    }
}

/// ★ A store that would not give up the list of removals at launch costs no browser its control for
/// good: it is held back, the card is told, and the list is read again at each list; once it reads,
/// the browser on it is out and the other has its control back with no press. Nothing wrote over it.
#[tokio::test(flavor = "multi_thread")]
async fn a_list_of_removals_that_reads_later_gives_the_others_their_control_back() {
    let cloud = fake_cloud().await;
    let vault = paired_vault(&cloud.origin);
    let keys = [DeviceKey::new(), DeviceKey::new()];
    let service = two_approved(&cloud, &vault, &keys).await;
    let before = stored(&vault);
    cloud.refusing_removals.store(true, Ordering::SeqCst);
    service.action(device(BROWSER, false, None)).await.unwrap();
    assert!(service.saved(Duration::from_secs(10)));
    drop(service);
    settle().await;
    lose_the_save(&vault, &before);
    vault.refusing.lock().unwrap().insert("account-revokes");

    let service = station(&cloud, &vault);
    eventually(&service, "Remote back on", on).await;
    for list in 1..=2 {
        let status = service.action(Action::Refresh {}).await.unwrap();
        assert_eq!(status.station_permissions, Vec::<String>::new(), "{list}");
        assert!(status.account.waiting_removals_unreadable, "{list}: said");
    }
    let switched = service.action(switch(BROWSER, true)).await;
    assert_eq!(switched.err(), Some("accessDenied"), "unread, not allowed");

    vault.refusing.lock().unwrap().clear();
    let status = service.action(Action::Refresh {}).await.unwrap();
    assert!(!status.account.waiting_removals_unreadable, "read");
    assert_eq!(status.account.removals, [BROWSER]);
    assert!(!holds_control(&status, BROWSER) && !holds_pin(&status, BROWSER));
    assert!(holds_control(&status, SECOND) && holds_pin(&status, SECOND));
    assert_eq!(waiting(&vault), [BROWSER], "as it was");
}

/// ★ A list of removals that never reads is not written over until the operator, told of it, starts a
/// new one. Until then a Remove the service cannot hear is kept for this run and sent at the next
/// list. Starting a new list gives nobody anything back by itself; the switch then gives each browser
/// the operator wants its control, once: the next launch reads the new list and gives it back.
#[tokio::test(flavor = "multi_thread")]
async fn a_list_of_removals_that_never_reads_is_replaced_only_on_the_operators_word() {
    let cloud = fake_cloud().await;
    let vault = paired_vault(&cloud.origin);
    let keys = [DeviceKey::new(), DeviceKey::new()];
    drop(two_approved(&cloud, &vault, &keys).await);
    settle().await;
    let entry = || vault.values.lock().unwrap().get("account-revokes").cloned();
    let broken = Some("{not json".to_string());
    vault
        .values
        .lock()
        .unwrap()
        .insert("account-revokes".into(), "{not json".into());

    let service = station(&cloud, &vault);
    eventually(&service, "Remote back on", on).await;
    let status = service.action(Action::Refresh {}).await.unwrap();
    assert!(status.account.waiting_removals_unreadable, "said");
    assert_eq!(status.station_permissions, Vec::<String>::new());

    cloud.refusing_removals.store(true, Ordering::SeqCst);
    let removed = service.action(device(SECOND, false, None)).await;
    assert_eq!(removed.err(), Some("credentialStoreUnavailable"), "said");
    let status = service.action(Action::Refresh {}).await.unwrap();
    assert_eq!(status.account.removals, [SECOND], "kept for this run");
    assert!(service.saved(Duration::from_secs(10)));
    assert_eq!(entry(), broken, "not written over");

    let status = service.action(Action::RenewRemovals {}).await.unwrap();
    assert!(!status.account.waiting_removals_unreadable);
    assert_eq!(waiting(&vault), [SECOND], "the new list");
    let status = service.action(Action::Refresh {}).await.unwrap();
    assert_eq!(status.station_permissions, Vec::<String>::new(), "nobody");
    let switched = service.action(switch(SECOND, true)).await;
    assert_eq!(switched.err(), Some("accessDenied"), "removed here");
    let status = service.action(switch(BROWSER, true)).await.unwrap();
    assert_eq!(status.station_permissions, [BROWSER]);

    cloud.refusing_removals.store(false, Ordering::SeqCst);
    service.action(Action::Refresh {}).await.unwrap();
    assert!(!approved_there(&cloud, SECOND), "the service told");
    assert!(service.saved(Duration::from_secs(10)));
    drop(service);
    settle().await;
    let service = station(&cloud, &vault);
    let status = eventually(&service, "its control back by itself", |s| {
        holds_control(s, BROWSER)
    })
    .await;
    assert!(!status.account.waiting_removals_unreadable);
}

/// ★ Starting a new list reads the old one once more first: one that reads by then is kept, and its
/// browser stays out. A browser approved here while the list was unread keeps that Approve when an
/// older removal of it is found there.
#[tokio::test(flavor = "multi_thread")]
async fn starting_a_new_list_throws_nothing_away_that_reads() {
    for approved_since in [false, true] {
        let cloud = fake_cloud().await;
        let vault = paired_vault(&cloud.origin);
        let keys = [DeviceKey::new(), DeviceKey::new()];
        drop(two_approved(&cloud, &vault, &keys).await);
        settle().await;
        vault
            .save_revokes(&vault::Revokes {
                station_id: STATION.into(),
                devices: vec![BROWSER.into()],
            })
            .unwrap();
        vault.refusing.lock().unwrap().insert("account-revokes");
        cloud.denying_removals.store(true, Ordering::SeqCst);
        let service = station(&cloud, &vault);
        eventually(&service, "Remote back on", on).await;
        service.action(Action::Refresh {}).await.unwrap();
        if approved_since {
            let approve = device(BROWSER, true, Some(&keys[0]));
            let status = service.action(approve).await.unwrap();
            assert_eq!(status.station_permissions, [BROWSER], "Approve gives it");
        }
        vault.refusing.lock().unwrap().clear();
        service.action(Action::RenewRemovals {}).await.unwrap();
        let status = service.action(Action::Refresh {}).await.unwrap();
        assert_eq!(holds_control(&status, BROWSER), approved_since);
        assert_eq!(holds_pin(&status, BROWSER), approved_since);
        assert_eq!(waiting(&vault).is_empty(), approved_since);
        assert!(holds_control(&status, SECOND), "nothing thrown away");
    }
}

/// Revoke this station takes the list of removals with it, read or not: it was that pairing's, and
/// one that does not read would hold back the next pairing's browsers.
#[tokio::test(flavor = "multi_thread")]
async fn revoking_the_station_takes_an_unreadable_list_with_it() {
    let cloud = fake_cloud().await;
    let vault = paired_vault(&cloud.origin);
    vault
        .values
        .lock()
        .unwrap()
        .insert("account-revokes".into(), "{not json".into());
    let service = station(&cloud, &vault);
    let status = eventually(&service, "the pairing loaded", |s| s.station_id.is_some()).await;
    assert!(status.account.waiting_removals_unreadable, "premise");
    let status = service.action(Action::Forget {}).await.unwrap();
    assert!(!status.account.waiting_removals_unreadable);
    let values = vault.values.lock().unwrap();
    assert_eq!(values.get("account-revokes"), None);
}

/// The Windows update makes the quit's wait for the last save too: its installer ends the process
/// with no quit. Last, after everything it already saved, and for the same time at most.
#[test]
fn the_windows_update_waits_for_the_save_as_the_quit_does() {
    let src = include_str!("../../lib.rs");
    let body = |from: &str| {
        let body = &src[src.find(from).unwrap()..];
        &body[..body.find("\n}\n").unwrap()]
    };
    let update = body("\nasync fn prepare_update_install(");
    let wait = update
        .find(".saved(REMOTE_SAVE_ON_EXIT)")
        .expect("the update waits for the save");
    assert!(update.find("flush_settings();").unwrap() < wait);
    assert!(body("\nfn quit_cleanup(").contains(".saved(REMOTE_SAVE_ON_EXIT)"));
}

struct Rng(u64);
impl Rng {
    fn next(&mut self, below: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) % below
    }
}
/// ★ In random orders of everything the operator, the service and a restart can do, a browser removed
/// at the shack never holds station control or its pin again until an Approve pressed after the
/// removal, that Approve always works once the service takes it, and the service hears every removal
/// in the end. Among the orders: a Remove pressed while another request waits, and one that finds the
/// queue full, each of them followed or not by a Nexus that ends there with or without its last save.
/// `REMOVED_RUNS`, `REMOVED_STEPS` and `REMOVED_SEED` ask for more than the few run each time.
#[tokio::test(flavor = "multi_thread")]
async fn no_order_of_events_brings_a_removed_browser_back() {
    let asked = |name: &str, otherwise: u64| {
        std::env::var(name)
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(otherwise)
    };
    let (seed, runs) = (asked("REMOVED_SEED", 1), asked("REMOVED_RUNS", 6));
    let steps = asked("REMOVED_STEPS", 14);
    let ids = [BROWSER, SECOND];
    let mut bad = Vec::new();
    let mut counts = BTreeMap::<&str, u64>::new();
    for seed in seed..seed + runs {
        let mut rng = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        for _ in 0..5 {
            rng.next(2);
        }
        let cloud = fake_cloud().await;
        let mut vault = paired_vault(&cloud.origin);
        let keys = [DeviceKey::new(), DeviceKey::new()];
        let mut service = Arc::new(two_approved(&cloud, &vault, &keys).await);
        let mut old = vec![stored(&vault)];
        // Removed here, and no Approve pressed since.
        let mut out = [false; 2];
        let mut log = Vec::<String>::new();
        for _ in 0..steps {
            let x = rng.next(2) as usize;
            let well = |cloud: &FakeCloud| {
                ![
                    &cloud.refusing,
                    &cloud.refusing_removals,
                    &cloud.denying_removals,
                ]
                .iter()
                .any(|fault| fault.load(Ordering::SeqCst))
            };
            // A Nexus that ends here: what it leaves, its last saves lost or not.
            let mut ends = false;
            let step = match rng.next(15) {
                0 | 1 => {
                    let answer = service.action(device(ids[x], false, None)).await;
                    out[x] = true;
                    log.push(format!("remove {x} {:?}", answer.err()));
                    "remove"
                }
                2..=5 => {
                    // Pressed while a request waits on the service: behind it, or behind two.
                    let full = rng.next(2) == 0;
                    let approving = rng.next(2) == 0;
                    let first = if approving {
                        device(ids[x], true, Some(&keys[x]))
                    } else {
                        Action::Refresh {}
                    };
                    let asked = cloud.lists_asked.load(Ordering::SeqCst);
                    cloud.holding_lists.store(true, Ordering::SeqCst);
                    let mut waits = vec![press(&service, first).await];
                    // An Approve of one the service no longer lists asks for no list.
                    until("under way, or over", || {
                        cloud.lists_asked.load(Ordering::SeqCst) > asked || waits[0].is_finished()
                    })
                    .await;
                    let held = !waits[0].is_finished();
                    if full && held {
                        waits.push(queued(&service, Action::Refresh {}).await);
                    }
                    let removing = press(&service, device(ids[x], false, None)).await;
                    waits.push(removing);
                    out[x] = true;
                    if service.action(switch(ids[x], true)).await.is_ok() {
                        bad.push(format!("seed {seed}: the switch took: {log:?}"));
                    }
                    ends = held && rng.next(2) == 0;
                    log.push(format!(
                        "remove {x} held={held} full={full} approving={approving} ends={ends}"
                    ));
                    if ends {
                        let saved = service.saved(Duration::from_secs(10));
                        assert!(saved, "the quit's wait");
                        let left = left_behind(&vault);
                        if !waiting(&left).iter().any(|id| id == ids[x]) {
                            bad.push(format!("seed {seed}: not in the store: {log:?}"));
                        }
                        let list = cloud.devices.lock().unwrap().clone();
                        let faults = [&cloud.denying_removals, &cloud.refusing_removals]
                            .map(|fault| fault.swap(true, Ordering::SeqCst));
                        cloud.holding_lists.store(false, Ordering::SeqCst);
                        for pressed in waits {
                            let _ = pressed.await.unwrap();
                        }
                        drop(std::mem::replace(
                            &mut service,
                            Arc::new(station(&cloud, &left)),
                        ));
                        *cloud.devices.lock().unwrap() = list;
                        cloud.denying_removals.store(faults[0], Ordering::SeqCst);
                        cloud.refusing_removals.store(faults[1], Ordering::SeqCst);
                        vault = left;
                    } else {
                        cloud.holding_lists.store(false, Ordering::SeqCst);
                        for pressed in waits {
                            let _ = pressed.await.unwrap();
                        }
                    }
                    match (full && held, ends) {
                        (true, true) => "queue full, ends",
                        (true, false) => "queue full",
                        (false, true) => "queued, ends",
                        (false, false) => "queued",
                    }
                }
                6 => {
                    let answer = service.action(switch(ids[x], true)).await;
                    if out[x] && answer.is_ok() {
                        bad.push(format!("seed {seed}: the switch took: {log:?}"));
                    }
                    log.push(format!("allow {x} {:?}", answer.err()));
                    "allow"
                }
                7 => {
                    let answer = service.action(switch(ids[x], false)).await;
                    log.push(format!("restrict {x} {:?}", answer.err()));
                    "restrict"
                }
                8 | 9 => {
                    let listed = cloud.devices.lock().unwrap().contains(ids[x]);
                    if !listed {
                        // The service heard the removal: the browser asks again.
                        asks_again(&cloud, ids[x], &keys[x]);
                    }
                    let answer = service.action(device(ids[x], true, Some(&keys[x]))).await;
                    log.push(format!("approve {x} listed={listed} {:?}", answer.err()));
                    if approved_there(&cloud, ids[x]) {
                        out[x] = false;
                    }
                    let status = service.status().unwrap();
                    let on = status.observation_generation.is_some();
                    let back =
                        holds_pin(&status, ids[x]) && (holds_control(&status, ids[x]) || !on);
                    if well(&cloud) && !back {
                        bad.push(format!("seed {seed}: the Approve gave nothing: {log:?}"));
                    }
                    "approve"
                }
                10 => {
                    let fault = rng.next(4);
                    cloud.refusing.store(fault == 1, Ordering::SeqCst);
                    cloud.refusing_removals.store(fault == 2, Ordering::SeqCst);
                    cloud.denying_removals.store(fault == 3, Ordering::SeqCst);
                    log.push(format!("service {fault}"));
                    "service"
                }
                11 => {
                    let answer = service.action(Action::Refresh {}).await;
                    log.push(format!("refresh {:?}", answer.err()));
                    "refresh"
                }
                12 => {
                    let off = rng.next(2) == 0;
                    let turn = if off {
                        Action::Disable {}
                    } else {
                        Action::Enable {}
                    };
                    let answer = service.action(turn).await;
                    log.push(format!("off={off} {:?}", answer.err()));
                    "on or off"
                }
                _ => {
                    ends = true;
                    // The quit's wait, or none: a removal is in the store before its answer.
                    if rng.next(2) == 0 {
                        assert!(service.saved(Duration::from_secs(10)));
                    }
                    vault = left_behind(&vault);
                    service = Arc::new(station(&cloud, &vault));
                    log.push("relaunch".into());
                    "relaunch"
                }
            };
            *counts.entry(step).or_default() += 1;
            if ends {
                // Relaunched, on an old record or the one left.
                let lost = rng.next(3) != 0;
                if lost {
                    drop(service);
                    settle().await;
                    let left = left_behind(&vault);
                    let before = &old[rng.next(old.len() as u64) as usize];
                    lose_the_save(&left, before);
                    vault = left;
                    service = Arc::new(station(&cloud, &vault));
                    *counts.entry("save lost").or_default() += 1;
                }
                log.push(format!("lost={lost}"));
                eventually(&service, "the pairing loaded", |s| s.station_id.is_some()).await;
                let _ = service.action(Action::Refresh {}).await;
            }
            let status = service.status().unwrap();
            for i in 0..2 {
                let back = (holds_control(&status, ids[i]), holds_pin(&status, ids[i]));
                if out[i] && back != (false, false) {
                    bad.push(format!("seed {seed}: {i} came back {back:?}: {log:?}"));
                }
            }
            if !bad.is_empty() {
                break;
            }
            if !out[0] && !out[1] {
                assert!(service.saved(Duration::from_secs(10)));
                let now = stored(&vault);
                if now.iter().all(Option::is_some) {
                    old.push(now);
                }
            }
        }
        // The service well again: it hears every removal, and nothing waits.
        for fault in [
            &cloud.refusing,
            &cloud.refusing_removals,
            &cloud.denying_removals,
        ] {
            fault.store(false, Ordering::SeqCst);
        }
        let status = service.action(Action::Refresh {}).await.unwrap();
        for i in 0..2 {
            if out[i] && approved_there(&cloud, ids[i]) {
                bad.push(format!("seed {seed}: never told of {i}: {log:?}"));
            }
        }
        if !status.account.removals.is_empty() || !waiting(&vault).is_empty() {
            bad.push(format!("seed {seed}: still waiting: {log:?}"));
        }
    }
    println!("random orders: {runs} runs, {} bad, {counts:?}", bad.len());
    assert!(bad.is_empty(), "{:#?}", &bad[..bad.len().min(8)]);
}
