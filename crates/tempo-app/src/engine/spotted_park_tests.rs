//! An FT contact with no hunt pending for its station is logged with the ONE park or summit that
//! station is live-spotted at (operator decision, 2026-12-11). A hunt still wins, the operator's
//! own activation is untouched, a contest adds none, and nothing about what is sent changes. What
//! counts as a live spot is the command layer's (`spotted_park_at_log`); here it is injected.

use super::tests::dec_snr;
use super::*;
use crate::station::SpottedPark;
use crate::test_util::StoredLog;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

const A: &str = "W8OH";
const B: &str = "K1ABC";

fn park(program: &str, reference: &str, places: &[&str]) -> SpottedPark {
    SpottedPark {
        program: program.into(),
        reference: reference.into(),
        places: places.iter().map(|p| p.to_string()).collect(),
    }
}

/// An FT8 station with Auto-log on and the popup off, and no spots.
fn unspotted() -> Engine {
    let mut e = Engine::new("K2DEF", "FN31", 0);
    e.set_tier(Tier::Ft8);
    e.set_frequency(14.074, "20m", "USB");
    e.settings.auto_log = true;
    e.settings.prompt_to_log = false;
    e
}

/// [`unspotted`], where `call` is live at `at` and nobody else is anywhere.
fn spotted(call: &'static str, at: SpottedPark) -> Engine {
    let mut e = unspotted();
    e.set_park_at_log(move |c| tempo_core::message::same_call(c.call, call).then(|| at.clone()));
    e
}

/// Work `call` to its RR73 without a hunt, as the cockpit's Tx buttons do.
fn work(e: &mut Engine, call: &str, slot: u64) {
    e.call_station(call);
    finish(e, call, slot);
}

/// The two overs of `call`'s that complete the contact.
fn finish(e: &mut Engine, call: &str, slot: u64) {
    e.ingest_decodes_for_test(&[dec_snr(&format!("K2DEF {call} -10"), -7)], slot);
    e.ingest_decodes_for_test(&[dec_snr(&format!("K2DEF {call} RR73"), -7)], slot + 2);
}

fn logged(e: &Engine, call: &str) -> QsoRecord {
    let log = e.stored_records();
    let found: Vec<&QsoRecord> = log.iter().filter(|r| r.call == call).collect();
    assert_eq!(found.len(), 1, "one contact with {call}");
    found[0].clone()
}

/// The park the log holds for `call`, as (programme, reference).
fn logged_park(e: &Engine, call: &str) -> Option<(String, String)> {
    let r = logged(e, call);
    r.ota
        .their_ref
        .map(|reference| (r.ota.their_program.unwrap_or_default(), reference))
}

fn pota(reference: &str) -> Option<(String, String)> {
    Some(("POTA".into(), reference.into()))
}

/// REPRO (#648): the operator did not start this one from a spot, so no hunt was pending, and it
/// was logged with no park.
#[test]
fn an_ft_contact_takes_the_park_its_station_is_spotted_at() {
    for (tier, mode) in [(Tier::Ft8, "FT8"), (Tier::Ft4, "FT4")] {
        let mut e = spotted(A, park("POTA", "us-0001", &["US-ND"]));
        e.set_tier(tier);
        e.station.set_state_resolver(|_, _| Some("OH".to_string()));
        let _ = e.take_pending_uploads();
        work(&mut e, A, 1);
        assert_eq!(logged_park(&e, A), pota("US-0001"), "{mode}");
        let r = logged(&e, A);
        assert_eq!(r.mode, mode);
        assert_eq!(r.state.as_deref(), Some("ND"), "{mode}: the park's state");
        // The operator is told, and the services are sent what the log holds.
        let said = e
            .snapshot()
            .spotted_park_logged
            .expect("the UI hears of it");
        assert_eq!(
            (said.call.as_str(), said.reference.as_str()),
            (A, "US-0001")
        );
        let sent = e.take_pending_uploads().pop().expect("queued");
        let adif = tempo_core::logbook::adif_record(&sent.rec);
        assert!(adif.contains("<SIG_INFO:7>US-0001"), "{adif}");
    }
    // CONTROL: the same contact with nobody spotted has no park, and nothing is said.
    let mut e = unspotted();
    work(&mut e, A, 1);
    assert_eq!(logged_park(&e, A), None);
    assert_eq!(e.snapshot().spotted_park_logged, None);
}

/// The caller may answer OUR CQ, which is the reported case: nothing of ours starts the contact.
#[test]
fn an_activator_who_answers_our_cq_is_logged_with_the_park() {
    let mut e = spotted(A, park("POTA", "US-0001", &[]));
    e.start_cq(None).expect("the CQ starts");
    e.ingest_decodes_for_test(&[dec_snr("K2DEF W8OH EN80", -7)], 1);
    e.ingest_decodes_for_test(&[dec_snr("K2DEF W8OH R-10", -7)], 3);
    e.ingest_decodes_for_test(&[dec_snr("K2DEF W8OH 73", -7)], 5);
    assert_eq!(logged_park(&e, A), pota("US-0001"));
}

/// A portable call logs under the call worked, with the park.
#[test]
fn a_portable_call_takes_the_park_too() {
    let mut e = spotted(A, park("POTA", "US-0001", &[]));
    work(&mut e, "W8OH/P", 1);
    assert_eq!(logged_park(&e, "W8OH/P"), pota("US-0001"));
}

/// A summit is a summit: in the log, and in what is sent.
#[test]
fn a_summit_is_logged_as_sota_and_never_as_pota() {
    let mut e = spotted(A, park("SOTA", "w7a/mn-001", &[]));
    let _ = e.take_pending_uploads();
    work(&mut e, A, 1);
    assert_eq!(
        logged_park(&e, A),
        Some(("SOTA".into(), "W7A/MN-001".into()))
    );
    let sent = e.take_pending_uploads().pop().expect("queued");
    let adif = tempo_core::logbook::adif_record(&sent.rec);
    assert!(adif.contains("<SOTA_REF:10>W7A/MN-001"), "{adif}");
    assert!(!adif.contains("POTA"), "{adif}");

    // A summit filed under POTA, or anything no programme writes, is not logged at all.
    for (program, reference) in [
        ("POTA", "W7A/MN-001"),
        ("POTA", "US-12"),
        ("IOTA", "EU-001"),
    ] {
        let mut e = spotted(A, park(program, reference, &[]));
        work(&mut e, A, 1);
        assert_eq!(logged_park(&e, A), None, "{program} {reference}");
    }
}

/// The operator's own pick wins over the spot, and is spent as before.
#[test]
fn a_hunt_pending_for_the_station_still_wins() {
    let mut e = spotted(A, park("POTA", "US-0001", &["US-ND"]));
    e.set_hunt_target(A, "POTA", "US-0002", vec!["US-MT".into()])
        .unwrap();
    work(&mut e, A, 1);
    assert_eq!(logged_park(&e, A), pota("US-0002"));
    assert_eq!(logged(&e, A).state.as_deref(), Some("MT"));
    assert_eq!(e.hunt_target(), None, "spent");
    assert_eq!(
        e.snapshot().spotted_park_logged,
        None,
        "the spot added none"
    );
}

/// There is one hunt: calling B before A was logged replaced A's, and A lost its park.
#[test]
fn calling_another_activator_first_does_not_drop_the_park() {
    let mut e = spotted(A, park("POTA", "US-0001", &[]));
    e.set_hunt_target(A, "POTA", "US-0001", Vec::new()).unwrap();
    e.call_station(A);
    e.set_hunt_target(B, "POTA", "US-0009", Vec::new()).unwrap();
    finish(&mut e, A, 1);
    assert_eq!(logged_park(&e, A), pota("US-0001"));
    assert_eq!(
        e.hunt_target().map(|(_, r, c)| (r, c)),
        Some(("US-0009".into(), B.into())),
        "B's hunt is still pending"
    );
}

/// The operator's own activation is theirs: a park-to-park contact keeps both.
#[test]
fn the_operators_own_activation_is_untouched() {
    let activating = |mut e: Engine| {
        e.set_activation("POTA", "US-0500", Vec::new()).unwrap();
        work(&mut e, A, 1);
        logged(&e, A)
    };
    let with = activating(spotted(A, park("POTA", "US-0001", &["US-ND"])));
    let without = activating(unspotted());
    assert_eq!(with.ota.my_ref.as_deref(), Some("US-0500"));
    assert_eq!(with.ota.my_ref, without.ota.my_ref);
    assert_eq!(with.ota.my_program, without.ota.my_program);
    assert_eq!(with.my_grid, without.my_grid);
    let my_state = |r: &QsoRecord| r.extra.iter().find(|(k, _)| k == "MY_STATE").cloned();
    assert_eq!(my_state(&with), my_state(&without));
    assert_eq!(with.ota.their_ref.as_deref(), Some("US-0001"));
}

/// Not with contest mode on.
#[test]
fn a_contest_adds_no_park() {
    let mut e = spotted(A, park("POTA", "US-0001", &[]));
    e.settings.fd_active = true;
    let rec = e.qso_record(A.into(), None, None);
    assert_eq!(
        e.built_qso(rec.clone(), GridSource::LookedUp).spotted_park,
        None
    );
    // CONTROL: the same contact out of it has one.
    e.settings.fd_active = false;
    assert!(e
        .built_qso(rec, GridSource::LookedUp)
        .spotted_park
        .is_some());
}

/// Only contacts the FT engine finished: one typed in, or handed over by another program, is not.
#[test]
fn a_contact_from_a_form_or_another_program_is_left_alone() {
    let mut e = spotted(A, park("POTA", "US-0001", &[]));
    let rec = e.qso_record(A.into(), None, None);
    e.log_qso(rec);
    assert_eq!(logged_park(&e, A), None);
}

/// ⛔ NOTHING ON THE AIR CHANGES: the same contact, with the station spotted and not, sends the
/// same overs at the same moments, sample for sample, and the spots are not even read until the
/// contact is over.
#[test]
fn what_is_transmitted_is_the_same_with_and_without_a_spot() {
    fn run(mut e: Engine, asked: &AtomicUsize) -> Vec<(u64, String, Vec<Vec<f32>>)> {
        e.call_station(A);
        let mut sent = Vec::new();
        for slot in 1..8 {
            match slot {
                3 => e.ingest_decodes_for_test(&[dec_snr("K2DEF W8OH -10", -7)], slot),
                5 => {
                    assert_eq!(asked.load(Ordering::SeqCst), 0, "asked before it was over");
                    e.ingest_decodes_for_test(&[dec_snr("K2DEF W8OH RR73", -7)], slot)
                }
                _ => {}
            }
            let text = e.snapshot().qso.and_then(|q| q.tx_now).unwrap_or_default();
            sent.push((slot, text, e.poll_tx(slot)));
        }
        assert_eq!(logged(&e, A).call, A, "premise: the contact completed");
        sent
    }
    let asked = Arc::new(AtomicUsize::new(0));
    let mut with = unspotted();
    let count = asked.clone();
    with.set_park_at_log(move |_| {
        count.fetch_add(1, Ordering::SeqCst);
        Some(park("POTA", "US-0001", &[]))
    });
    let with = run(with, &asked);
    assert_eq!(
        asked.load(Ordering::SeqCst),
        1,
        "control: the spots were read"
    );
    let without = run(unspotted(), &AtomicUsize::new(0));
    assert!(
        with.iter().any(|(_, _, audio)| !audio.is_empty()),
        "control: something was transmitted"
    );
    assert!(with == without, "the overs differ");
}

/// The spots are asked about the contact itself.
#[test]
fn the_spots_are_asked_about_the_contact_as_made() {
    let asked = Arc::new(std::sync::Mutex::new(Vec::new()));
    let keep = asked.clone();
    let mut e = unspotted();
    e.set_park_at_log(move |c| {
        keep.lock().unwrap().push((
            c.call.to_string(),
            c.band.to_string(),
            c.mode.to_string(),
            c.ended_unix,
        ));
        None
    });
    work(&mut e, A, 1);
    let r = logged(&e, A);
    assert_eq!(
        *asked.lock().unwrap(),
        [(
            A.to_string(),
            r.band.clone(),
            r.mode.clone(),
            r.time_off_unix.unwrap_or(r.when_unix)
        )]
    );
}

// ── The popup: the park is shown, and can be taken out before anything is logged or sent ────

/// A contact with `A` waiting in the popup, spotted at US-0001 (North Dakota).
fn waiting() -> Engine {
    let mut e = spotted(A, park("POTA", "US-0001", &["US-ND"]));
    e.settings.prompt_to_log = true;
    let _ = e.take_pending_uploads();
    work(&mut e, A, 1);
    assert!(e.stored_records().is_empty(), "premise: held, not logged");
    e
}

/// Answer the popup with the record it shows, changed by `edit`.
fn confirm(e: &mut Engine, edit: impl FnOnce(&mut QsoRecord)) {
    let mut rec: QsoRecord = e.snapshot().pending_log.expect("held").into();
    edit(&mut rec);
    let key = e.pending_qso_log_key().expect("a key");
    assert!(e.confirm_pending_log(&key, rec));
}

#[test]
fn the_popup_shows_the_park_and_logs_it() {
    let mut e = waiting();
    let shown = e.snapshot().pending_log.unwrap();
    assert_eq!(shown.ota.their_program.as_deref(), Some("POTA"));
    assert_eq!(shown.ota.their_ref.as_deref(), Some("US-0001"));
    assert!(e.take_pending_uploads().is_empty(), "nothing is sent yet");
    confirm(&mut e, |_| {});
    assert_eq!(logged_park(&e, A), pota("US-0001"));
    assert_eq!(logged(&e, A).state.as_deref(), Some("ND"));
}

#[test]
fn a_park_taken_out_in_the_popup_is_not_logged_or_sent() {
    let mut e = waiting();
    confirm(&mut e, |r| {
        r.ota.their_ref = None;
        r.ota.their_program = None;
    });
    assert_eq!(logged_park(&e, A), None);
    assert_ne!(logged(&e, A).state.as_deref(), Some("ND"), "nor its state");
    let sent = e.take_pending_uploads().pop().expect("queued");
    let adif = tempo_core::logbook::adif_record(&sent.rec);
    assert!(!adif.contains("US-0001"), "{adif}");
    assert_eq!(e.snapshot().spotted_park_logged, None);
}

/// The park was the station's as decoded: a corrected call is another station.
#[test]
fn a_call_corrected_in_the_popup_drops_the_park() {
    let mut e = waiting();
    confirm(&mut e, |r| r.call = "W8OHX".into());
    assert_eq!(logged_park(&e, "W8OHX"), None);

    // So is the same operator in another country.
    let mut e = waiting();
    confirm(&mut e, |r| r.call = "VE3/W8OH".into());
    assert_eq!(logged_park(&e, "VE3/W8OH"), None);
}

/// A hunt pending for the station when it is confirmed wins there too, and the popup does not
/// show the park it will not log.
#[test]
fn a_hunt_pending_at_the_confirm_wins() {
    let mut e = waiting();
    e.set_hunt_target(A, "POTA", "US-0002", Vec::new()).unwrap();
    assert_eq!(e.snapshot().pending_log.unwrap().ota.their_ref, None);
    confirm(&mut e, |_| {});
    assert_eq!(logged_park(&e, A), pota("US-0002"));
}

/// The one-hunt gap with the popup up: A's hunt, A finished and waiting, B called.
#[test]
fn a_contact_waiting_in_the_popup_keeps_its_park_when_another_is_called() {
    let mut e = spotted(A, park("POTA", "US-0001", &[]));
    e.settings.prompt_to_log = true;
    e.set_hunt_target(A, "POTA", "US-0001", Vec::new()).unwrap();
    work(&mut e, A, 1);
    e.set_hunt_target(B, "POTA", "US-0009", Vec::new()).unwrap();
    confirm(&mut e, |_| {});
    assert_eq!(logged_park(&e, A), pota("US-0001"));
}

/// A restart keeps it: the popup's journal carries the park, and one without reads as before.
#[test]
fn a_restart_keeps_the_park_of_a_waiting_contact() {
    let text = remote_logging::pending_qso_queue_json(&waiting().pending_logs, &[]).unwrap();
    let mut e = unspotted();
    e.settings.prompt_to_log = true;
    e.load_pending_qso_json(&text);
    confirm(&mut e, |_| {});
    assert_eq!(logged_park(&e, A), pota("US-0001"));
    assert_eq!(logged(&e, A).state.as_deref(), Some("ND"));

    let mut none = unspotted();
    none.settings.prompt_to_log = true;
    work(&mut none, A, 1);
    let text = remote_logging::pending_qso_queue_json(&none.pending_logs, &[]).unwrap();
    assert!(!text.contains("spottedPark"), "{text}");
}

/// With Auto-log and the popup both off the contact waits for Log QSO, and the park is the one it
/// was made with, not where the activator is by then.
#[test]
fn a_contact_waiting_for_log_qso_keeps_the_park_it_was_made_with() {
    let mut e = spotted(A, park("POTA", "US-0001", &[]));
    e.settings.auto_log = false;
    work(&mut e, A, 1);
    e.call_station("N0OTH"); // the click that sets A's finished contact aside
    assert_eq!(e.snapshot().log_qso_waiting, 1, "premise");
    e.set_park_at_log(|_| Some(park("POTA", "US-0777", &[])));
    assert!(e.log_current_qso());
    assert_eq!(logged_park(&e, A), pota("US-0001"));
}

/// Remote's confirm logs it as the desktop's does.
#[test]
fn remotes_confirm_logs_the_park() {
    let mut e = waiting();
    let pending = e.pending_log_identity().unwrap();
    let edits = remote_logging::PendingLogEdits {
        call: A.into(),
        grid: None,
        rst_sent: Some("-07".into()),
        rst_rcvd: Some("-10".into()),
    };
    let _ = e.confirm_pending_log_for_sync(pending, edits);
    assert_eq!(logged_park(&e, A), pota("US-0001"));
}

// ── Logged late: the spots are asked about the moment the contact last moved on ─────────────

/// Ten minutes go by after the contact's last step, and the activator is spotted at US-0777 in the
/// last of them. The feed holds that spot alone, and names it only for a contact that ended after
/// it, as the command layer's reading does.
fn moves_on(mut e: Engine) -> Engine {
    e.qso_moved_unix -= 600;
    let spotted = now_unix_secs() - 60;
    e.set_park_at_log(move |c| (c.ended_unix >= spotted).then(|| park("POTA", "US-0777", &[])));
    e
}

/// With Auto-log and the popup both off, a finished contact stays the current one until Log QSO
/// is pressed. TIME_OFF is the press, as before; the park is never the one they went to since.
#[test]
fn log_qso_pressed_late_never_takes_the_park_they_moved_to() {
    let finished = || {
        let mut e = unspotted();
        e.settings.auto_log = false;
        work(&mut e, A, 1);
        e
    };
    let mut e = moves_on(finished());
    assert!(e.log_current_qso());
    assert_eq!(logged_park(&e, A), None, "Log QSO");

    let mut e = moves_on(finished());
    let _ = e.log_current_qso_for_sync();
    assert_eq!(logged_park(&e, A), None, "Remote's Log QSO");

    let mut e = moves_on(finished());
    e.call_station("N0OTH");
    assert!(e.log_current_qso());
    assert_eq!(logged_park(&e, A), None, "set aside by a late click");

    let mut e = unspotted();
    e.call_station(A);
    e.ingest_decodes_for_test(&[dec_snr("K2DEF W8OH -10", -7)], 1);
    let mut e = moves_on(e);
    assert!(e.log_current_qso());
    assert_eq!(logged_park(&e, A), None, "one whose roger never came");

    // CONTROL: pressed a minute and a half after the last step, half a minute after which the
    // spot came, it is the contact's.
    let mut e = moves_on(finished());
    e.qso_moved_unix += 510;
    assert!(e.log_current_qso());
    assert_eq!(logged_park(&e, A), pota("US-0777"));
}

/// Each step of the contact moves the time on: one that took ten minutes is not a late press.
#[test]
fn a_slow_contact_still_takes_its_park() {
    let mut e = unspotted();
    e.call_station(A);
    let mut e = moves_on(e);
    finish(&mut e, A, 1);
    assert_eq!(logged_park(&e, A), pota("US-0777"));

    // Nor is the next station called, from the call on.
    let mut e = moves_on(unspotted());
    e.call_station(B);
    let rec = e.qso_record(B.into(), None, None);
    let named = e.built_qso(rec, GridSource::LookedUp).spotted_park;
    assert_eq!(named, Some(park("POTA", "US-0777", &[])));
}

/// A call corrected from Remote to the same operator in another country is not at that park.
#[test]
fn remotes_corrected_call_drops_a_park_in_another_country() {
    for (corrected, want) in [("VE3/W8OH", None), ("W8OH/P", pota("US-0001"))] {
        let mut e = waiting();
        let pending = e.pending_log_identity().unwrap();
        let edits = remote_logging::PendingLogEdits {
            call: corrected.into(),
            grid: None,
            rst_sent: Some("-07".into()),
            rst_rcvd: Some("-10".into()),
        };
        let _ = e.confirm_pending_log_for_sync(pending, edits);
        assert_eq!(logged_park(&e, corrected), want, "{corrected}");
    }
}
