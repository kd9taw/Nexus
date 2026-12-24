//! ⭐ **While contest mode is on, no contact goes to the logging services live.** A contest's
//! contacts reach QRZ, ClubLog, eQSL, HRDLog, Cloudlog and WRL when the contest log is merged
//! into the Logbook at the end, under the session's own upload choice, and LoTW's automatic
//! upload waits for the contest to end. A contact that reaches the Logbook another way while the
//! switch is on (the everyday log form, the Logbook's own add, a log form whose screen lost the
//! contest) is held, and sent once, paced, when contest mode is turned off.
//!
//! A CW contest operator was answered 403 by QRZ on every contact while working a contest, and
//! never outside one: the contacts were going out live, one per QSO, while the contest ran.

use super::*;
use crate::test_util::StoredLog;

/// ARRL Field Day, 3A from Wisconsin, entered in S&P with nothing queued.
fn contest_on() -> Engine {
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    let mut s = e.settings().clone();
    s.fd_active = true;
    s.fd_class = "3A".into();
    s.fd_section = "WI".into();
    e.apply_settings(s);
    e.set_mode("fieldday-sp")
        .expect("Wisconsin is a current section");
    assert!(
        e.take_pending_uploads().is_empty(),
        "premise: nothing queued"
    );
    e
}

/// A CW contact as a log form sends it.
fn cw(call: &str) -> QsoRecord {
    let adif = format!(
        "<CALL:{}>{call}<BAND:3>20m<MODE:2>CW<FREQ:6>14.025<QSO_DATE:8>20261017\
         <TIME_ON:6>120000<RST_SENT:3>599<RST_RCVD:3>599<EOR>",
        call.len()
    );
    tempo_core::logbook::parse_adif(&adif)
        .pop()
        .expect("one record")
}

fn contest_off(e: &mut Engine) {
    let mut s = e.settings().clone();
    s.fd_active = false;
    e.apply_settings(s);
}

fn calls(pending: &[PendingUpload]) -> Vec<&str> {
    pending.iter().map(|p| p.rec.call.as_str()).collect()
}

/// The contest strip's CW contact goes to the contest journal and nowhere else; the everyday
/// log form's contact, logged while the switch is on, reaches the Logbook and is not sent.
#[test]
fn a_cw_contact_in_contest_mode_is_journalled_and_nothing_is_sent_live() {
    let dir = std::env::temp_dir().join(format!(
        "nexus-contest-hold-{}-{}",
        std::process::id(),
        now_unix_secs()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let journal = dir.join("fieldday.adi");
    let mut e = contest_on();
    e.set_fd_log_path(journal.clone());

    assert!(e.fd_log_manual("K1ABC", "2A", "EMA", "CW").unwrap());
    e.journal_mark().wait();
    let text = std::fs::read_to_string(&journal).expect("the journal was written");
    assert!(
        text.contains("<CALL:5>K1ABC"),
        "the contest contact is journalled"
    );
    assert_eq!(calls(&e.take_pending_uploads()), Vec::<&str>::new());

    e.log_form_qso(cw("W1AW"), StateSource::Operator, Vec::new());
    assert_eq!(
        calls(&e.take_pending_uploads()),
        Vec::<&str>::new(),
        "a contact logged with contest mode on is not sent live"
    );
    let logged: Vec<String> = e.stored_log().iter().map(|r| r.call.clone()).collect();
    assert_eq!(logged, ["W1AW"], "it is in the Logbook all the same");
    let _ = std::fs::remove_dir_all(&dir);
}

/// The switch is what counts, not whether the screen still holds the contest: a station that
/// visited Chat with contest mode on has left the contest's session, and its CW log form logs
/// through the Logbook. That contact is not sent live either.
#[test]
fn with_the_switch_on_a_contact_logged_outside_the_contest_screen_is_not_sent_live() {
    let mut e = contest_on();
    e.set_mode("chat").unwrap();
    assert!(
        e.snapshot().field_day.is_none(),
        "premise: the contest screen is gone"
    );
    assert!(e.settings().fd_active, "premise: the switch is still on");

    e.log_qso(cw("K1ABC"));
    assert_eq!(calls(&e.take_pending_uploads()), Vec::<&str>::new());
}

/// Turning contest mode off sends what it held, once, as catch-up (paced, one slot apart); a
/// second save with it off sends nothing again, and a contact logged after goes out live.
#[test]
fn turning_contest_mode_off_sends_the_held_contacts_once_and_paced() {
    let mut e = contest_on();
    e.log_qso(cw("K1ABC"));
    e.log_qso(cw("W1AW"));
    assert!(e.take_pending_uploads().is_empty(), "premise: held");

    // A save with the switch still on sends nothing.
    let s = e.settings().clone();
    e.apply_settings(s);
    assert_eq!(calls(&e.take_pending_uploads()), Vec::<&str>::new());

    contest_off(&mut e);
    let sent = e.take_pending_uploads();
    assert_eq!(calls(&sent), ["K1ABC", "W1AW"]);
    for p in &sent {
        assert_eq!(
            p.origin,
            UploadOrigin::CatchUp,
            "{} is history, paced",
            p.rec.call
        );
        assert_eq!(
            p.legs,
            upload_legs::ALL,
            "{} owes every service",
            p.rec.call
        );
        assert_eq!(p.attempts, 0);
    }
    assert_eq!(
        sent[1].retry_after_unix - sent[0].retry_after_unix,
        CATCHUP_UPLOAD_SPACING_SECS,
        "one slot apart"
    );

    contest_off(&mut e);
    assert_eq!(
        calls(&e.take_pending_uploads()),
        Vec::<&str>::new(),
        "sent once"
    );
    // …and the next contest's end does not send them again.
    let mut s = e.settings().clone();
    s.fd_active = true;
    e.apply_settings(s);
    contest_off(&mut e);
    assert_eq!(
        calls(&e.take_pending_uploads()),
        Vec::<&str>::new(),
        "sent once, across contests"
    );

    e.log_qso(cw("N0CALL"));
    let live = e.take_pending_uploads();
    assert_eq!(
        calls(&live),
        ["N0CALL"],
        "with the switch off a contact goes out live"
    );
    assert_eq!(live[0].origin, UploadOrigin::Live);
}

/// LoTW's automatic upload waits while contest mode is on, and runs as before once it is off.
#[test]
fn the_lotw_automatic_upload_waits_while_contest_mode_is_on() {
    let mut s = Engine::new("W9XYZ", "EN61", 0).settings().clone();
    s.lotw_auto_upload = true;
    s.lotw_use_adif_location = false;
    s.lotw_station_location = "Home".into();
    s.lotw_last_auto_upload_unix = 0;
    s.fd_active = false;
    assert!(
        lotw_auto_upload_due(&s, false, 1_800_000_000),
        "premise: due"
    );
    s.fd_active = true;
    assert!(!lotw_auto_upload_due(&s, false, 1_800_000_000));
}

/// A scratch directory of this test's own, standing in for the settings directory.
fn scratch_dir(label: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "nexus-contest-held-{label}-{}-{}",
        std::process::id(),
        now_unix_secs()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// 2026-10-18 12:00:00 UTC, for the name a kept-aside file gets.
const NOW: i64 = 1_792_324_800;

/// ⭐ A restart with contest mode on keeps the held list: the contacts go out once, paced, when
/// the switch goes off after the restart, each exactly as it was held, and never again.
#[test]
fn the_held_contacts_survive_a_restart_and_go_once_when_contest_mode_is_turned_off() {
    let dir = scratch_dir("restart");
    let path = dir.join("contest_held_uploads.json");
    let mut e = contest_on();
    e.set_contest_held_uploads_path(path.clone());
    e.restore_contest_held_uploads(NOW);
    e.log_qso(cw("K1ABC"));
    e.log_qso(cw("W1AW"));
    assert!(e.take_pending_uploads().is_empty(), "premise: held");
    let held: Vec<QsoRecord> = e
        .contest_held_uploads
        .iter()
        .map(|h| h.rec.clone())
        .collect();
    assert_eq!(held.len(), 2, "premise: two held");
    drop(e);

    // The restart: a new engine, the switch still on, the list read back.
    let mut e = contest_on();
    e.set_contest_held_uploads_path(path.clone());
    e.restore_contest_held_uploads(NOW);
    assert_eq!(
        calls(&e.take_pending_uploads()),
        Vec::<&str>::new(),
        "still held while the switch is on"
    );

    contest_off(&mut e);
    let sent = e.take_pending_uploads();
    assert_eq!(calls(&sent), ["K1ABC", "W1AW"]);
    for (p, was) in sent.iter().zip(&held) {
        assert_eq!(&p.rec, was, "{} goes out as it was held", was.call);
        assert_eq!(p.origin, UploadOrigin::CatchUp);
        assert_eq!(p.legs, upload_legs::ALL);
    }
    assert_eq!(
        sent[1].retry_after_unix - sent[0].retry_after_unix,
        CATCHUP_UPLOAD_SPACING_SECS,
        "paced, one slot apart"
    );
    e.journal_mark().wait();
    assert!(path.exists(), "kept until each upload is done");
    for p in &sent {
        settle(&mut e, p, 0);
    }
    e.journal_mark().wait();
    assert!(!path.exists(), "nothing is left to send at the next launch");

    // Neither another save nor another restart sends them again.
    contest_off(&mut e);
    assert_eq!(calls(&e.take_pending_uploads()), Vec::<&str>::new());
    drop(e);
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_contest_held_uploads_path(path.clone());
    e.restore_contest_held_uploads(NOW);
    assert_eq!(calls(&e.take_pending_uploads()), Vec::<&str>::new());
    let _ = std::fs::remove_dir_all(&dir);
}

/// Contest mode was turned off while Nexus was closed (a restored backup, another copy of the
/// settings): the held contacts go out once, paced, at the launch.
#[test]
fn a_launch_with_contest_mode_off_sends_the_held_list_once() {
    let dir = scratch_dir("launch-off");
    let path = dir.join("contest_held_uploads.json");
    let mut e = contest_on();
    e.set_contest_held_uploads_path(path.clone());
    e.log_qso(cw("K1ABC"));
    drop(e);

    let mut e = Engine::new("W9XYZ", "EN61", 0);
    assert!(!e.settings().fd_active, "premise: the switch is off");
    e.set_contest_held_uploads_path(path.clone());
    e.restore_contest_held_uploads(NOW);
    let sent = e.take_pending_uploads();
    assert_eq!(calls(&sent), ["K1ABC"]);
    assert_eq!(sent[0].origin, UploadOrigin::CatchUp);
    settle(&mut e, &sent[0], 0);
    e.journal_mark().wait();
    assert!(!path.exists());
    e.restore_contest_held_uploads(NOW);
    assert_eq!(calls(&e.take_pending_uploads()), Vec::<&str>::new());
    let _ = std::fs::remove_dir_all(&dir);
}

/// A held list this build cannot read is kept aside untouched and named for the screen, never
/// cleared or written over; a contact held after it starts a new file beside it.
#[test]
fn an_unreadable_held_list_is_kept_aside_and_reported_never_cleared() {
    let wrong_count = format!(
        "{{\"version\":1,\"count\":2,\"adif\":\"{}\",\"owed\":[{all},{all}]}}",
        tempo_core::logbook::adif_record_own_log(&cw("K1ABC")).replace('\n', "\\n"),
        all = upload_legs::ALL
    );
    let short_owed = format!(
        "{{\"version\":1,\"count\":1,\"adif\":\"{}\",\"owed\":[]}}",
        tempo_core::logbook::adif_record_own_log(&cw("K1ABC")).replace('\n', "\\n")
    );
    for (label, text) in [
        ("owed", short_owed),
        (
            "torn",
            "{\"version\":1,\"count\":1,\"adif\":\"<CALL:5>K1A".to_string(),
        ),
        ("count", wrong_count),
    ] {
        let dir = scratch_dir(label);
        let path = dir.join("contest_held_uploads.json");
        std::fs::write(&path, &text).unwrap();
        let mut e = contest_on();
        e.set_contest_held_uploads_path(path.clone());
        e.restore_contest_held_uploads(NOW);
        assert!(
            e.contest_held_uploads.is_empty(),
            "{label}: nothing guessed"
        );
        let aside = tempo_core::keep_aside::kept()
            .into_iter()
            .find(|k| k.path.parent() == Some(dir.as_path()))
            .unwrap_or_else(|| panic!("{label}: the file is reported"));
        assert_eq!(aside.store, "contestHeldUploads");
        assert!(!aside.kept_in_place);
        assert_eq!(
            std::fs::read_to_string(&aside.path).unwrap(),
            text,
            "{label}: kept untouched"
        );

        e.log_qso(cw("W1AW"));
        assert_eq!(
            std::fs::read_to_string(&aside.path).unwrap(),
            text,
            "{label}: never written over"
        );
        e.journal_mark().wait();
        assert!(path.exists(), "{label}: a new list beside it");
        contest_off(&mut e);
        assert_eq!(calls(&e.take_pending_uploads()), ["W1AW"]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// What the upload worker reports for one pushed record: `failed` is the legs that failed for a
/// reason that may pass and go back on the queue; every other leg it owed is done.
fn settle(e: &mut Engine, p: &PendingUpload, failed: u8) {
    e.contest_upload_done(&p.rec, p.legs & !failed);
}

/// ⭐ Quitting part-way through the paced release loses nothing and sends nothing twice: a held
/// contact leaves the file only when its upload is done, leg by leg, so the next launch sends
/// exactly what was still owed.
#[test]
fn a_quit_part_way_through_the_release_sends_only_what_was_still_owed() {
    let dir = scratch_dir("part-way");
    let path = dir.join("contest_held_uploads.json");
    let mut e = contest_on();
    e.set_contest_held_uploads_path(path.clone());
    for call in ["K1ABC", "W1AW", "N0CALL", "K9XYZ"] {
        e.log_qso(cw(call));
    }
    contest_off(&mut e);
    let sent = e.take_pending_uploads();
    assert_eq!(calls(&sent), ["K1ABC", "W1AW", "N0CALL", "K9XYZ"]);
    // K1ABC went everywhere; W1AW reached all but Club Log, which was busy; every service
    // was busy for N0CALL; K9XYZ's slot had not come round when Nexus was closed.
    settle(&mut e, &sent[0], 0);
    settle(&mut e, &sent[1], upload_legs::CLUBLOG);
    settle(&mut e, &sent[2], upload_legs::ALL);
    // A second word on a record already done changes nothing.
    settle(&mut e, &sent[0], 0);
    e.journal_mark().wait();
    assert!(path.exists(), "three of the four are still owed");
    drop(e);

    let mut e = Engine::new("W9XYZ", "EN61", 0);
    assert!(!e.settings().fd_active, "premise: the switch is off");
    e.set_contest_held_uploads_path(path.clone());
    e.restore_contest_held_uploads(NOW);
    let again = e.take_pending_uploads();
    let owed: Vec<(&str, u8)> = again
        .iter()
        .map(|p| (p.rec.call.as_str(), p.legs))
        .collect();
    assert_eq!(
        owed,
        [
            ("W1AW", upload_legs::CLUBLOG),
            ("N0CALL", upload_legs::ALL),
            ("K9XYZ", upload_legs::ALL)
        ],
        "exactly what was still owed, and K1ABC not again"
    );
    assert!(again.iter().all(|p| p.origin == UploadOrigin::CatchUp));
    for p in &again {
        settle(&mut e, p, 0);
    }
    e.journal_mark().wait();
    assert!(!path.exists(), "all done: nothing for the next launch");
    drop(e);

    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_contest_held_uploads_path(path.clone());
    e.restore_contest_held_uploads(NOW);
    assert_eq!(calls(&e.take_pending_uploads()), Vec::<&str>::new());
    let _ = std::fs::remove_dir_all(&dir);
}

/// A contact still being released is not sent a second time by the next save with the switch
/// off, nor by the next contest's end; the list on disk still names it until it is done.
#[test]
fn a_contact_being_released_is_not_released_again_before_it_is_done() {
    let dir = scratch_dir("in-flight");
    let path = dir.join("contest_held_uploads.json");
    let mut e = contest_on();
    e.set_contest_held_uploads_path(path.clone());
    e.log_qso(cw("K1ABC"));
    contest_off(&mut e);
    let sent = e.take_pending_uploads();
    assert_eq!(calls(&sent), ["K1ABC"]);
    contest_off(&mut e);
    let mut s = e.settings().clone();
    s.fd_active = true;
    e.apply_settings(s);
    e.log_qso(cw("W1AW"));
    contest_off(&mut e);
    assert_eq!(
        calls(&e.take_pending_uploads()),
        ["W1AW"],
        "only the newly held one"
    );
    e.journal_mark().wait();
    assert!(path.exists(), "K1ABC is not done yet");
    let _ = std::fs::remove_dir_all(&dir);
}

/// A contact held during a contest is one made before a first login's answer: when the operator
/// answers "Only contacts made from now on" for QRZ mid-contest, the contest's held contacts still
/// go everywhere else when contest mode is turned off, and not to QRZ.
#[test]
fn a_held_contact_made_before_a_first_logins_answer_is_not_sent_to_that_service() {
    let mut e = contest_on();
    e.log_form_qso(cw("W1AW"), StateSource::Operator, Vec::new());
    assert!(e.take_pending_uploads().is_empty(), "premise: held");
    // 2027-01-15, after the contact's 2026-10-17.
    e.drop_waiting_before(upload_legs::QRZ, 1_800_000_000);
    contest_off(&mut e);
    let sent: Vec<(String, u8)> = e
        .take_pending_uploads()
        .into_iter()
        .map(|p| (p.rec.call, p.legs))
        .collect();
    assert_eq!(
        sent,
        [("W1AW".to_string(), upload_legs::ALL & !upload_legs::QRZ)]
    );
}

/// A held contact has never been to DXKeeper, so its release does owe it, though it goes as a
/// catch-up. Once it has gone it is spent, and a restart with a service still owed does not send it
/// again.
#[test]
fn a_held_contact_goes_to_dxkeeper_on_release_and_not_again_after_a_restart() {
    let dir = std::env::temp_dir().join(format!("nexus-held-dxkeeper-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("contest_held_uploads.json");
    let mut e = contest_on();
    e.set_contest_held_uploads_path(path.clone());
    e.log_qso(cw("W1AW"));
    contest_off(&mut e);
    let sent = e.take_pending_uploads();
    assert_eq!(sent[0].origin, UploadOrigin::CatchUp, "premise");
    assert_ne!(
        sent[0].legs & upload_legs::DXKEEPER,
        0,
        "the release owes it"
    );
    // The worker's first pass: every service down. `failed` holds service legs alone.
    settle(&mut e, &sent[0], upload_legs::ALL & !upload_legs::DXKEEPER);
    drop(e);

    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_contest_held_uploads_path(path);
    e.restore_contest_held_uploads(NOW);
    let again = e.take_pending_uploads();
    assert_eq!(again.len(), 1, "the services are still owed");
    assert_eq!(
        again[0].legs,
        upload_legs::ALL & !upload_legs::DXKEEPER,
        "and DXKeeper is not"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

/// A held list exactly as 1.23.0 wrote it: version 1, seven services and no DXKeeper bit, 127 for
/// a contact no pass has touched. 1.23.0 pushed to DXKeeper on a contact's first pass, and any
/// pass leaves a service done unless all seven failed, so what still shows all seven has not been
/// to DXKeeper and what shows fewer has. The first owes the send, and the second must not get it
/// again.
#[test]
fn a_held_list_from_1_23_0_owes_dxkeeper_only_for_contacts_that_have_not_been_sent() {
    let dir = scratch_dir("from-1-23-0");
    let path = dir.join("contest_held_uploads.json");
    std::fs::write(
        &path,
        concat!(
            r#"{"version":1,"count":2,"adif":""#,
            r#"<CALL:5>K1ABC<QSO_DATE:8>20261017<TIME_ON:6>120000<BAND:3>20m<MODE:2>CW<EOR>\n"#,
            r#"<CALL:4>W1AW<QSO_DATE:8>20261017<TIME_ON:6>120500<BAND:3>20m<MODE:2>CW<EOR>","#,
            r#""owed":[127,2]}"#
        ),
    )
    .unwrap();

    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_contest_held_uploads_path(path.clone());
    e.restore_contest_held_uploads(NOW);
    let sent = e.take_pending_uploads();
    assert_eq!(calls(&sent), ["K1ABC", "W1AW"]);
    assert_eq!(sent[0].legs, upload_legs::ALL, "never sent: it owes all");
    assert_eq!(
        sent[1].legs,
        upload_legs::CLUBLOG,
        "sent once: it owes the same"
    );

    // Once a pass has spent the leg the list is written in the new form, and a restart reads it
    // back as spent: seven services owed no longer means DXKeeper is.
    settle(&mut e, &sent[0], upload_legs::ALL & !upload_legs::DXKEEPER);
    drop(e);
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_contest_held_uploads_path(path);
    e.restore_contest_held_uploads(NOW);
    let again = e.take_pending_uploads();
    assert_eq!(again[0].legs, upload_legs::ALL & !upload_legs::DXKEEPER);
    let _ = std::fs::remove_dir_all(&dir);
}

/// Waiting for DXKeeper keeps a contact on the held list, so on disk, in order. Past the ceiling the
/// oldest that owes DXKeeper alone goes and is returned, and a contest's held contact never does.
#[test]
fn what_waits_for_dxkeeper_is_bounded_and_never_costs_a_held_contact() {
    let mut e = contest_on();
    e.log_qso(cw("W1AW"));
    assert_eq!(
        e.dxkeeper_waiting_count(),
        0,
        "held for the contest, not waiting"
    );
    let rec = |n: usize| {
        let mut r = cw("K1ABC");
        r.when_unix += n as u64;
        r
    };
    assert_eq!(e.dxkeeper_hold(&rec(0)), None);
    assert_eq!(e.dxkeeper_oldest_waiting(), Some(rec(0)));
    for n in 1..CONTEST_HELD_UPLOADS_CAP - 1 {
        assert_eq!(e.dxkeeper_hold(&rec(n)), None);
    }
    assert_eq!(e.dxkeeper_waiting_count(), CONTEST_HELD_UPLOADS_CAP - 1);
    let past = e.dxkeeper_hold(&rec(CONTEST_HELD_UPLOADS_CAP));
    assert_eq!(past, Some(rec(0)), "the oldest of those waiting");
    assert_eq!(e.dxkeeper_waiting_count(), CONTEST_HELD_UPLOADS_CAP - 1);
    assert_eq!(e.dxkeeper_oldest_waiting(), Some(rec(1)));
    contest_off(&mut e);
    assert_eq!(calls(&e.take_pending_uploads()), ["W1AW"], "it still goes");

    // A contact the list holds already waits where it is, and owes what it owed.
    let mut e = contest_on();
    e.log_qso(cw("W1AW"));
    contest_off(&mut e);
    let sent = e.take_pending_uploads();
    assert_eq!(e.dxkeeper_hold(&sent[0].rec), None);
    assert_eq!(e.dxkeeper_waiting_count(), 1);
    settle(&mut e, &sent[0], upload_legs::ALL & !upload_legs::DXKEEPER);
    assert_eq!(e.dxkeeper_waiting_count(), 0, "and it is done");
}

/// Two contacts logged and waiting for DXKeeper, as a failed connection leaves them.
fn two_waiting(e: &mut Engine) -> (QsoRecord, QsoRecord) {
    e.log_qso(cw("K1ABC"));
    e.log_qso(cw("W1AW"));
    let queued = e.take_pending_uploads();
    let (first, second) = (queued[0].rec.clone(), queued[1].rec.clone());
    assert!(
        first.id.is_some(),
        "premise: the queue's copy names its row"
    );
    for rec in [&first, &second] {
        assert_eq!(e.dxkeeper_hold(rec), None);
    }
    assert_eq!(e.dxkeeper_waiting_count(), 2, "premise");
    (first, second)
}

/// ⛔ A CONTACT DELETED WHILE IT WAITS IS NEVER SENT. It leaves the list and its file, so a restart
/// does not bring it back, and the one beside it still goes.
#[test]
fn a_contact_deleted_while_it_waits_for_dxkeeper_is_never_sent() {
    let dir = scratch_dir("delete-waiting");
    let path = dir.join("contest_held_uploads.json");
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_contest_held_uploads_path(path.clone());
    let (first, second) = two_waiting(&mut e);

    assert!(e.delete_qso(first.id.unwrap()));
    assert_eq!(e.dxkeeper_waiting_count(), 1, "the count follows at once");
    assert_eq!(e.dxkeeper_oldest_waiting(), Some(second.clone()));
    drop(e);

    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_contest_held_uploads_path(path);
    e.restore_contest_held_uploads(NOW);
    assert_eq!(e.dxkeeper_waiting_count(), 1, "and it stays gone");
    assert_eq!(e.dxkeeper_oldest_waiting(), Some(second));
    let _ = std::fs::remove_dir_all(&dir);
}

/// After a restart the list's copies are read back from the file, and a delete still finds them.
#[test]
fn a_delete_after_a_restart_finds_what_waits() {
    let dir = scratch_dir("delete-after-restart");
    let path = dir.join("contest_held_uploads.json");
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_contest_held_uploads_path(path.clone());
    let (first, second) = two_waiting(&mut e);
    e.journal_mark().wait();

    // A second engine stands for the next launch, and takes the same delete.
    let mut next = Engine::new("W9XYZ", "EN61", 0);
    next.set_contest_held_uploads_path(path);
    next.restore_contest_held_uploads(NOW);
    assert_eq!(next.dxkeeper_waiting_count(), 2, "premise");
    next.held_forget(|rec| rec.id == first.id);
    assert_eq!(
        next.dxkeeper_oldest_waiting().map(|r| r.call),
        Some(second.call)
    );
    assert_eq!(next.dxkeeper_waiting_count(), 1);
    let _ = std::fs::remove_dir_all(&dir);
}

/// A contact sent before the delete has nothing left to cancel, and nothing else changes: DXKeeper
/// keeps its copy.
#[test]
fn a_delete_after_the_send_changes_nothing_else() {
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    let (first, second) = two_waiting(&mut e);
    e.contest_upload_done(&first, upload_legs::DXKEEPER);
    assert!(e.delete_qso(first.id.unwrap()));
    assert_eq!(e.dxkeeper_waiting_count(), 1);
    assert_eq!(e.dxkeeper_oldest_waiting(), Some(second));
}

/// A purge takes everything waiting with it.
#[test]
fn a_purged_log_leaves_nothing_waiting_for_dxkeeper() {
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    two_waiting(&mut e);
    e.clear_logbook();
    assert_eq!(e.dxkeeper_waiting_count(), 0);
    assert_eq!(e.dxkeeper_oldest_waiting(), None);
}

/// A contest contact put past the ceiling can be one waiting for DXKeeper: it is named as that, for
/// the Connections log, and one that is not waiting is not.
#[test]
fn a_waiting_contact_the_contest_list_puts_out_is_named_for_dxkeeper() {
    let mut e = contest_on();
    let mut waiter = cw("K1ABC");
    waiter.when_unix -= 1;
    assert_eq!(e.dxkeeper_hold(&waiter), None);
    for n in 1..CONTEST_HELD_UPLOADS_CAP {
        let mut held = cw("W1AW");
        held.when_unix += n as u64;
        e.hold_contest_upload(held);
    }
    assert!(
        e.take_dxkeeper_evicted().is_empty(),
        "premise: the list is full"
    );
    e.hold_contest_upload(cw("N0CALL"));
    assert_eq!(e.take_dxkeeper_evicted(), [waiter]);
    assert_eq!(e.dxkeeper_waiting_count(), 0);
    e.hold_contest_upload(cw("K9XYZ"));
    assert!(
        e.take_dxkeeper_evicted().is_empty(),
        "a contest's own says nothing here"
    );
}

/// A store-less engine's contacts with what each owes on the queue, for the delete tests below.
fn queued_pair(e: &mut Engine) -> (PendingUpload, PendingUpload) {
    e.log_qso(cw("K1ABC"));
    e.log_qso(cw("W1AW"));
    let mut queued = e.take_pending_uploads();
    let second = queued.pop().unwrap();
    (queued.pop().unwrap(), second)
}

/// ⛔ A DELETED CONTACT LEAVES THE UPLOAD QUEUE, ON EVERY SERVICE. The contact beside it keeps every
/// leg, attempt and due time it had.
#[test]
fn a_deleted_contact_leaves_the_queue_and_its_neighbour_is_untouched() {
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    let (first, second) = queued_pair(&mut e);
    for p in [&first, &second] {
        e.requeue_after_failure(
            p.rec.clone(),
            upload_legs::QRZ | upload_legs::EQSL,
            3,
            500,
            p.origin,
        );
    }
    assert!(e.delete_qso(first.rec.id.unwrap()));
    let left = e.take_pending_uploads();
    assert_eq!(calls(&left), ["W1AW"]);
    assert_eq!(
        (left[0].legs, left[0].attempts, left[0].retry_after_unix),
        (upload_legs::QRZ | upload_legs::EQSL, 3, 500)
    );
    assert!(e.upload_cancelled(&first.rec));
    assert!(!e.upload_cancelled(&second.rec));
}

/// The worker holds what it drained, off the queue. What it tries to put back of a contact deleted
/// meanwhile stays out, whichever way it comes back, and the neighbour goes back as ever.
#[test]
fn what_the_worker_holds_of_a_deleted_contact_cannot_go_back_on_the_queue() {
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    let (first, second) = queued_pair(&mut e);
    assert!(e.delete_qso(first.rec.id.unwrap()));
    e.requeue_after_failure(first.rec.clone(), upload_legs::QRZ, 1, 500, first.origin);
    e.requeue_upload_at(first.rec.clone(), upload_legs::QRZ, 0, 500, first.origin);
    assert!(e.take_pending_uploads().is_empty(), "neither way back");
    e.requeue_after_failure(second.rec.clone(), upload_legs::QRZ, 1, 500, second.origin);
    assert_eq!(calls(&e.take_pending_uploads()), ["W1AW"]);
    // Nor to the wait for DXKeeper, if its connection failed as the delete went through.
    assert_eq!(e.dxkeeper_hold(&first.rec), None);
    assert_eq!(e.dxkeeper_waiting_count(), 0);
}

/// A purge cancels what the worker holds too, and only what it held: the next drain starts clean, so
/// a contact logged after the purge goes.
#[test]
fn a_purge_cancels_what_the_worker_holds_and_nothing_logged_after_it() {
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    let (first, _) = queued_pair(&mut e);
    e.log_qso(cw("N0CALL"));
    e.clear_logbook();
    assert!(e.upload_cancelled(&first.rec), "in the worker's hand");
    assert!(e.take_pending_uploads().is_empty(), "off the queue");
    assert!(!e.upload_cancelled(&first.rec), "the drain is over");
    e.log_qso(cw("K9XYZ"));
    let queued = e.take_pending_uploads();
    assert_eq!(calls(&queued), ["K9XYZ"]);
    assert_eq!(queued[0].legs, upload_legs::ALL);
}

/// HRD Logbook has its own queue. It gives up a deleted contact too, its drain's failure does not put
/// one back, and the neighbour stays.
#[test]
fn a_deleted_contact_leaves_the_hrd_queue() {
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    let mut s = e.settings().clone();
    s.hrd_logging = true;
    e.apply_settings(s);
    let (first, second) = queued_pair(&mut e);
    assert_eq!(e.snapshot().radio.hrd_queued, 2, "premise");
    assert!(e.delete_qso(first.rec.id.unwrap()));
    let left = e.take_hrd_pending();
    assert_eq!(
        left.iter().map(|r| r.call.as_str()).collect::<Vec<_>>(),
        ["W1AW"]
    );
    e.note_hrd_result(first.rec.clone(), false);
    e.note_hrd_result(second.rec.clone(), false);
    let left = e.take_hrd_pending();
    assert_eq!(
        left.iter().map(|r| r.call.as_str()).collect::<Vec<_>>(),
        ["W1AW"]
    );
}

/// The held file stays true: a deleted contest contact leaves it whole, whatever it owed, and a
/// restart neither sends it nor loses the neighbour. With nothing left, there is no file.
#[test]
fn a_deleted_contest_contact_leaves_the_held_file() {
    let dir = scratch_dir("delete-held-file");
    let path = dir.join("contest_held_uploads.json");
    let mut e = contest_on();
    e.set_contest_held_uploads_path(path.clone());
    e.log_qso(cw("K1ABC"));
    e.log_qso(cw("W1AW"));
    let id_of = |e: &Engine, call: &str| {
        e.stored_log()
            .iter()
            .find(|r| r.call == call)
            .and_then(|r| r.id)
            .unwrap()
    };
    assert!(e.delete_qso(id_of(&e, "K1ABC")));
    let kept = id_of(&e, "W1AW");
    drop(e);

    let mut next = contest_on();
    next.set_contest_held_uploads_path(path.clone());
    next.restore_contest_held_uploads(NOW);
    contest_off(&mut next);
    let sent = next.take_pending_uploads();
    assert_eq!(calls(&sent), ["W1AW"], "the neighbour, and all it owes");
    assert_eq!(sent[0].legs, upload_legs::ALL);
    assert_eq!(sent[0].rec.id, Some(kept));
    settle(&mut next, &sent[0], 0);
    next.journal_mark().wait();
    assert!(!path.exists(), "it owes nothing, and no file is left");
    let _ = std::fs::remove_dir_all(&dir);
}

/// A copy put aside by an undone correction stays aside across a restart, and comes back when the call
/// does. It is not sent meanwhile.
#[test]
fn a_copy_an_undo_put_aside_survives_a_restart_and_comes_back_with_its_call() {
    let dir = scratch_dir("put-aside-restart");
    let path = dir.join("contest_held_uploads.json");
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_contest_held_uploads_path(path.clone());
    let (first, second) = two_waiting(&mut e);
    let id = second.id.unwrap();
    e.dxkeeper_call_undone(id, &second.call, "K9NEW");
    assert_eq!(e.dxkeeper_waiting_count(), 1);
    assert_eq!(e.dxkeeper_oldest_waiting(), Some(first));
    drop(e);

    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.set_contest_held_uploads_path(path);
    e.restore_contest_held_uploads(NOW);
    assert_eq!(e.dxkeeper_waiting_count(), 1, "still aside");
    assert!(e.take_pending_uploads().is_empty());
    e.dxkeeper_call_undone(id, "K9NEW", &second.call);
    assert_eq!(e.dxkeeper_waiting_count(), 2, "its call is back");
    let _ = std::fs::remove_dir_all(&dir);
}

/// A contest-held contact: the leg put aside is not sent at the release, the services are, and it
/// comes back when the call does.
#[test]
fn a_contest_held_copy_put_aside_keeps_what_it_owes_the_services() {
    let mut e = contest_on();
    e.log_qso(cw("K1ABC"));
    let id = e.stored_log()[0].id.unwrap();
    e.dxkeeper_call_undone(id, "K1ABC", "K9NEW");
    contest_off(&mut e);
    let queued = e.take_pending_uploads();
    assert_eq!(calls(&queued), ["K1ABC"]);
    assert_eq!(queued[0].legs, upload_legs::ALL & !upload_legs::DXKEEPER);
    settle(&mut e, &queued[0], 0);
    assert_eq!(e.dxkeeper_waiting_count(), 0);
    e.dxkeeper_call_undone(id, "K9NEW", "K1ABC");
    assert_eq!(e.dxkeeper_waiting_count(), 1, "the leg is owed again");
}

/// ⛔ A contact deleted while it is in the worker's hand: its failed connection does not put it on the
/// wait after the delete, and a restart has nothing to send. Undoing the delete lifts that.
#[test]
fn a_contact_deleted_in_the_workers_hand_cannot_join_the_wait() {
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    e.log_qso(cw("K1ABC"));
    let rec = e.take_pending_uploads().pop().unwrap().rec;
    assert!(!e.upload_cancelled(&rec), "premise");
    assert!(e.delete_qso(rec.id.unwrap()));
    assert!(e.upload_cancelled(&rec));
    assert_eq!(e.dxkeeper_hold(&rec), None);
    assert_eq!(e.dxkeeper_waiting_count(), 0);
}

/// ⛔ HRD LOGBOOK'S DRAIN STOPS AT ITS FIRST FAILED SEND. What it took and did not try goes back with
/// the failed one, ahead of anything logged meanwhile, in the order it was logged.
#[test]
fn what_hrds_drain_did_not_try_goes_back_in_order() {
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    let mut s = e.settings().clone();
    s.hrd_logging = true;
    e.apply_settings(s);
    for call in ["K1ABC", "W1AW", "N0CALL"] {
        e.log_qso(cw(call));
    }
    let taken = e.take_hrd_pending();
    e.log_qso(cw("K9XYZ"));
    e.hrd_unreachable(taken);
    let back = e.take_hrd_pending();
    assert_eq!(
        back.iter().map(|r| r.call.as_str()).collect::<Vec<_>>(),
        ["K1ABC", "W1AW", "N0CALL", "K9XYZ"]
    );
}

/// ⛔ A PURGE DURING THE WORKER'S TRIP, AND HRD LOGBOOK. HRD's queue has its own drain, after the
/// upload queue's in the same trip. A contact logged after the purge is not cancelled by it there,
/// and its failed send goes back on HRD's queue; one taken before the purge is cancelled.
#[test]
fn a_contact_logged_after_a_purge_keeps_its_hrd_send() {
    let mut e = Engine::new("W9XYZ", "EN61", 0);
    let mut s = e.settings().clone();
    s.hrd_logging = true;
    e.apply_settings(s);

    // Taken by HRD's drain before the purge: cancelled.
    e.log_qso(cw("K1ABC"));
    let held = e.take_hrd_pending();
    e.take_pending_uploads();
    e.clear_logbook();
    assert!(e.hrd_cancelled(&held[0]));
    e.note_hrd_result(held[0].clone(), false);
    assert!(e.take_hrd_pending().is_empty(), "not put back");

    // The upload queue drained, then the purge, then a contact, then HRD's drain: one trip.
    e.log_qso(cw("W1AW"));
    e.take_pending_uploads();
    e.clear_logbook();
    e.log_qso(cw("N0CALL"));
    let taken = e.take_hrd_pending();
    assert_eq!(
        taken.iter().map(|r| r.call.as_str()).collect::<Vec<_>>(),
        ["N0CALL"]
    );
    assert!(!e.hrd_cancelled(&taken[0]), "logged after the purge");
    e.note_hrd_result(taken[0].clone(), false);
    assert_eq!(
        e.take_hrd_pending().len(),
        1,
        "a failed send waits for the next tick"
    );
}
