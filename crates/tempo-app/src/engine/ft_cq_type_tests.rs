//! The CQ word picked for Tx6 (the dock's CQ chip: CQ DX, CQ POTA, CQ NA …) reaches the engine
//! whatever the station is doing, and a POTA or SOTA activation calls its own.
//!
//! WSJT-X 3.0.2 keeps one CQ word, `m_CQtype` (`widgets/mainwindow.h` 849, `"CQ"` at launch,
//! `mainwindow.cpp` 1278), set only by finishing an edit of Tx6 (`on_tx6_editingFinished`,
//! 10075-10087) and read by `genCQMsg` (9466-9533) every time Tx6 is written again: a caller
//! answered, Clear DX, Generate, a band or frequency change. Its box is what it keys, so the word
//! picked during a contact is the word of the CQ after it. Nexus keeps the box on the screen and
//! the run in the engine, so the engine is told the word at once (`set_cq_type`), and these tests
//! hold the two to agreeing: what the next CQ is, in a contact and while calling CQ, and the 77
//! bits the packer makes of it. The activation tie is Nexus's own (WSJT-X has no activations), to
//! the operator's rulings: an activation that becomes active switches the word to its program's,
//! whatever was picked; its Stop puts the earlier word back while the word is still the
//! activation's, and leaves one the operator picked during it.

use super::contest_ft_messages_tests::{air_form, engine_for, keyed};
use super::*;
use crate::test_util::StoredLog;

const ME: &str = "W8NET";
const GRID: &str = "EN91";
const SNR: i32 = -12;

/// A station on 20 m FT8, TX on the even slots.
fn station() -> Engine {
    let mut e = Engine::new(ME, GRID, 0);
    e.set_tier(Tier::Ft8);
    e.set_frequency(14.074, "20m", "USB");
    e.set_tx_offset(1500.0);
    e
}

/// What the screen shows as the next over.
fn tx_now(e: &Engine) -> Option<String> {
    e.snapshot().qso.and_then(|q| q.tx_now)
}

/// ⭐ THE WORD PICKED DURING A CONTACT IS THE WORD OF THE CQ AFTER IT. The contact itself goes on
/// unchanged; the return to CQ calls `CQ DX`, as WSJT-X's `genCQMsg` writes Tx6 from `m_CQtype`
/// when the contact ends. (Before `set_cq_type`, the box showed CQ DX and the air sent plain CQ.)
#[test]
fn a_word_picked_during_a_contact_is_the_next_cq() {
    let mut e = station();
    e.start_cq_as_typed("CQ W8NET EN91").expect("a plain run");
    assert_eq!(keyed(&mut e, 0).as_deref(), Some("CQ W8NET EN91"));
    e.hear_for_test("W8NET K1ABC FN42", SNR, 2);
    assert_eq!(keyed(&mut e, 2).as_deref(), Some("K1ABC W8NET -12"));
    e.set_cq_type(Some("DX"))
        .expect("picked during the contact");
    assert_eq!(
        tx_now(&e).as_deref(),
        Some("K1ABC W8NET -12"),
        "the contact is untouched"
    );
    e.hear_for_test("W8NET K1ABC R-05", SNR, 4);
    assert_eq!(keyed(&mut e, 4).as_deref(), Some("K1ABC W8NET RR73"));
    e.hear_for_test("CQ N0OTH EM48", SNR, 6);
    assert_eq!(e.stored_log().len(), 1, "premise: logged");
    assert_eq!(keyed(&mut e, 6).as_deref(), Some("CQ DX W8NET EN91"));
    assert_eq!(e.snapshot().cq_type.as_deref(), Some("DX"), "the snapshot");
}

/// A word picked while calling CQ goes out at the next over, and the run's count of CQs stands:
/// a run `CQ max calls` stopped stays stopped.
#[test]
fn a_word_picked_while_calling_cq_goes_at_the_next_over_and_keeps_the_count() {
    let mut e = station();
    let mut s = e.settings().clone();
    s.cq_max_calls = Some(2);
    e.apply_settings(s);
    e.start_cq_as_typed("CQ W8NET EN91").expect("a run");
    assert_eq!(keyed(&mut e, 0).as_deref(), Some("CQ W8NET EN91"));
    e.set_cq_type(Some("POTA")).expect("picked");
    assert_eq!(tx_now(&e).as_deref(), Some("CQ POTA W8NET EN91"));
    assert_eq!(keyed(&mut e, 2).as_deref(), Some("CQ POTA W8NET EN91"));
    e.set_cq_type(Some("DX")).expect("picked at the cap");
    assert_eq!(keyed(&mut e, 4), None, "two CQs, and no more");
    // Back to plain: the next start calls plain CQ.
    e.set_cq_type(None).expect("plain");
    assert_eq!(e.snapshot().cq_type, None);
    // Not running: nothing starts.
    let mut e = station();
    e.set_cq_type(Some("DX")).expect("idle");
    assert_eq!(tx_now(&e), None, "nothing starts");
    e.set_mode("qso-run").expect("a run");
    assert_eq!(keyed(&mut e, 0).as_deref(), Some("CQ DX W8NET EN91"));
}

/// ⛔ A word the packer does not take as a CQ's is refused with the rule in words, and nothing
/// changes; so is any word for a nonstandard call, which has no directed CQ (`pack77_4`).
#[test]
fn a_word_the_packer_refuses_changes_nothing() {
    let mut e = station();
    e.set_cq_type(Some("NA")).expect("a word");
    for bad in ["14", "A1", "ABCDE", "1234", "D-X"] {
        let why = e.set_cq_type(Some(bad)).expect_err(bad);
        assert!(why.contains("1 to 4 letters"), "{bad}: {why}");
        assert_eq!(e.snapshot().cq_type.as_deref(), Some("NA"), "{bad}");
    }
    // Lower case is the word upper-cased, as the box upper-cases what is typed.
    e.set_cq_type(Some("dx")).expect("dx");
    assert_eq!(e.snapshot().cq_type.as_deref(), Some("DX"));
    e.set_cq_type(Some("040")).expect("three digits");
    assert_eq!(e.snapshot().cq_type.as_deref(), Some("040"));

    let mut e = Engine::new("PJ4/K1ABC", GRID, 0);
    e.set_tier(Tier::Ft8);
    let why = e.set_cq_type(Some("DX")).expect_err("nonstandard");
    assert!(why.contains("nonstandard"), "{why}");
    assert_eq!(e.snapshot().cq_type, None);
    e.set_cq_type(None).expect("plain is always fine");
}

/// ⭐ STARTING AN ACTIVATION SWITCHES TO ITS PROGRAM'S CQ, whatever was picked; its Stop puts the
/// earlier word back (plain, or the word picked before it) while the word is still the
/// activation's. A word the operator picks during it stays after the Stop. A station calling CQ
/// calls the new word at its next over.
#[test]
fn an_activation_calls_its_programs_cq_and_its_stop_goes_back() {
    // Plain before: POTA during, plain after.
    let mut e = station();
    e.start_cq_as_typed("CQ W8NET EN91").expect("a run");
    assert_eq!(keyed(&mut e, 0).as_deref(), Some("CQ W8NET EN91"));
    e.set_activation("POTA", "US-1234", vec![])
        .expect("started");
    assert_eq!(e.snapshot().cq_type.as_deref(), Some("POTA"));
    assert_eq!(keyed(&mut e, 2).as_deref(), Some("CQ POTA W8NET EN91"));
    e.clear_activation();
    assert_eq!(e.snapshot().cq_type, None, "plain again");
    assert_eq!(keyed(&mut e, 4).as_deref(), Some("CQ W8NET EN91"));

    // DX before: POTA during (the operator's ruling: the activation switches it), DX after.
    let mut e = station();
    e.set_cq_type(Some("DX")).expect("DX");
    e.set_activation("POTA", "US-1234", vec![])
        .expect("started");
    assert_eq!(e.snapshot().cq_type.as_deref(), Some("POTA"));
    e.clear_activation();
    assert_eq!(
        e.snapshot().cq_type.as_deref(),
        Some("DX"),
        "the earlier word"
    );

    // Picked during it: it stays.
    let mut e = station();
    e.set_activation("POTA", "US-1234", vec![])
        .expect("started");
    e.set_cq_type(Some("NA")).expect("picked during");
    e.clear_activation();
    assert_eq!(e.snapshot().cq_type.as_deref(), Some("NA"), "left alone");

    // SOTA calls CQ SOTA; a second activation over the first keeps the word from before both.
    let mut e = station();
    e.set_cq_type(Some("EU")).expect("EU");
    e.set_activation("SOTA", "W8/NE-001", vec![])
        .expect("a summit");
    assert_eq!(e.snapshot().cq_type.as_deref(), Some("SOTA"));
    e.set_activation("POTA", "US-1234", vec![]).expect("a park");
    assert_eq!(e.snapshot().cq_type.as_deref(), Some("POTA"));
    e.clear_activation();
    assert_eq!(e.snapshot().cq_type.as_deref(), Some("EU"));

    // A refused start changes nothing.
    let mut e = station();
    assert!(e.set_activation("POTA", "nonsense", vec![]).is_err());
    assert_eq!(e.snapshot().cq_type, None);
}

/// A restored activation (a restart mid-activation) changes nothing until "Still activating"
/// confirms it; the restart itself is plain CQ, as WSJT-X starts every session at `CQ` (1278).
#[test]
fn a_restored_activation_changes_nothing_until_confirmed() {
    let dir = std::env::temp_dir().join(format!("nexus-cq-type-restart-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let path = dir.join("activation.json");
    let mut before = station();
    before.set_activation_path(path.clone());
    before
        .set_activation("POTA", "US-1234", vec![])
        .expect("started");
    assert_eq!(before.snapshot().cq_type.as_deref(), Some("POTA"));
    before.journal_mark().wait();

    let mut e = station();
    e.set_activation_path(path);
    e.restore_activation();
    assert_eq!(e.snapshot().cq_type, None, "a restart is plain CQ");
    e.resume_activation().expect("Still activating");
    assert_eq!(e.snapshot().cq_type.as_deref(), Some("POTA"));
    e.clear_activation();
    assert_eq!(e.snapshot().cq_type, None);
    let _ = std::fs::remove_dir_all(&dir);
}

/// A nonstandard call's activation leaves the CQ plain: it has no directed CQ.
#[test]
fn a_nonstandard_calls_activation_leaves_the_cq_plain() {
    let mut e = Engine::new("PJ4/K1ABC", GRID, 0);
    e.set_tier(Tier::Ft8);
    e.set_activation("POTA", "US-1234", vec![])
        .expect("started");
    assert_eq!(e.snapshot().cq_type, None);
}

/// ⭐ A contest WSJT-X has an activity for calls ITS word (`genCQMsg` 9507-9526) and the word
/// picked stays underneath, back when the contest is off.
#[test]
fn a_contest_activity_wins_and_the_word_waits_underneath() {
    let mut e = engine_for("arrlfd", "FN42");
    e.set_tier(Tier::Ft8);
    let mut s = e.settings().clone();
    s.fd_active = false;
    e.apply_settings(s.clone());
    e.set_cq_type(Some("DX")).expect("DX");
    s.fd_active = true;
    e.apply_settings(s.clone());
    let snap = e.snapshot();
    assert_eq!(snap.contest_cq.as_deref(), Some("CQ FD K1ABC FN42"));
    assert_eq!(snap.cq_type.as_deref(), Some("DX"), "underneath");
    e.start_running().expect("the contest's Running");
    assert_eq!(keyed(&mut e, 0).as_deref(), Some("CQ FD K1ABC FN42"));
    e.set_mode("chat").expect("out of the contest");
    s.fd_active = false;
    e.apply_settings(s);
    let snap = e.snapshot();
    assert_eq!(snap.contest_cq, None);
    assert_eq!(snap.cq_type.as_deref(), Some("DX"), "back");
}

/// ⭐ WSJT-X PARITY: the CQ the picked word makes is the standard frame WSJT-X sends for it, and
/// reads back as typed. The chip's whole list packs as a CQ token.
#[test]
fn every_word_on_the_chip_goes_out_as_a_standard_cq() {
    for word in [
        "DX", "POTA", "SOTA", "NA", "SA", "EU", "AS", "AF", "OC", "TEST", "040",
    ] {
        let text = format!("CQ {word} {ME} {GRID}");
        assert_eq!(
            air_form(&text),
            ("i3=1".to_string(), text.clone()),
            "{word}"
        );
    }
}

/// ⛔ A NEW CQ WORD NEVER CUTS INTO AN OVER. WSJT-X's `on_tx6_editingFinished` sets no restart: the
/// word goes out at the next CQ, never by switching the over on the air. So on a run with TX on and
/// an over keyed, neither a pick nor an activation's switch asks for a mid-over switch
/// (`take_ft_restart`) or an immediate key (`take_immediate_tx`).
#[test]
fn a_new_cq_word_never_restarts_or_keys_an_over() {
    let mut e = station();
    e.start_cq_as_typed("CQ W8NET EN91").expect("a run");
    e.set_tx_enabled_by_operator(true);
    assert_eq!(
        keyed(&mut e, 0).as_deref(),
        Some("CQ W8NET EN91"),
        "premise: an over keyed"
    );
    let _ = (e.take_ft_restart(), e.take_immediate_tx());
    e.set_cq_type(Some("DX")).expect("picked mid-over");
    assert!(!e.take_ft_restart(), "a pick asks for no mid-over switch");
    assert!(!e.take_immediate_tx(), "a pick keys nothing now");
    e.set_activation("POTA", "US-1234", vec![])
        .expect("started");
    assert!(
        !e.take_ft_restart(),
        "an activation's switch asks for no mid-over switch"
    );
    assert!(
        !e.take_immediate_tx(),
        "an activation's switch keys nothing now"
    );
    assert_eq!(
        keyed(&mut e, 2).as_deref(),
        Some("CQ POTA W8NET EN91"),
        "the next CQ carries it"
    );
}
