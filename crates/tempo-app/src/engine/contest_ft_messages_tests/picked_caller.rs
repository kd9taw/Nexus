//! ⭐ A double-click on a station answering the contest's Running CQ, in the shipped contests'
//! own FT8 messages: ARRL Field Day (WSJT-X's Field Day activity) and an ARRL VHF contest (its NA
//! VHF activity). Two stations answer in one period, the run takes the first it heard, and the
//! operator double-clicks the other: the run answers the one clicked with the over it would have
//! sent it had it been heard first, stays the contest's Running, and logs the contact in the
//! contest log. And a caller's rogered exchange, clicked, is logged on the click with the same row
//! and the same next over as when the run hears that line by itself.
//!
//! Driven through `work_station`, the verb the cockpit's double-click calls.

use super::*;

/// The second caller.
const OTHER: &str = "N0AAA";

/// The contest's Running on FT8, its CQ keyed, TX on.
fn running(contest: &str) -> Engine {
    let mut e = engine_for(contest, MY_GRID);
    e.set_tier(Tier::Ft8);
    e.start_running().expect("the run starts");
    e.set_tx_enabled(true);
    keyed(&mut e, 0).expect("the CQ");
    e
}

/// Two callers in one period, `first` heard first; the operator double-clicks `theirs`. What the
/// run keys next, and the mode after.
fn pick(e: &mut Engine, first: &str, theirs: &str) -> Option<String> {
    e.ingest_decodes_for_test(&[heard(first), heard(theirs)], 2);
    let r = e.work_station(OTHER, None, Some(theirs), Some(DX_SNR), Some(1720.0));
    assert_eq!(r, Ok(()), "{theirs}");
    assert!(
        matches!(e.mode, Mode::FieldDay { running: true, .. }),
        "still the contest's Running: {}",
        mode_line(e)
    );
    keyed(e, 2)
}

/// ARRL Field Day, FT8: the clicked caller's exchange is rogered with mine
/// (`N0AAA K1ABC R 2B EMA`, WSJT-X's Field Day Tx3); its RR73 logs it with its class and section
/// and is answered with 73, as WSJT-X's Field Day runner answers it.
#[test]
fn field_day_answers_and_logs_the_clicked_caller() {
    let mut e = running("arrlfd");
    let over = pick(&mut e, "K1ABC W9XYZ 1D WI", "K1ABC N0AAA 3A IL");
    assert_eq!(over.as_deref(), Some("N0AAA K1ABC R 2B EMA"));
    e.ingest_decodes_for_test(&[heard("K1ABC N0AAA RR73")], 4);
    assert_eq!(rows_of(&e), ["N0AAA CLASS=3A,SECTION=IL"]);
    assert_eq!(keyed(&mut e, 4).as_deref(), Some("N0AAA K1ABC 73"));
    assert!(e.stored_log().is_empty(), "nothing went to the Logbook");
}

/// An ARRL VHF contest, FT8 (NA VHF messages): the clicked caller's grid is rogered with mine
/// (`N0AAA K1ABC R FN42`, WSJT-X's NA VHF Tx3); its RR73 logs its grid and is answered with 73.
#[test]
fn an_arrl_vhf_contest_answers_and_logs_the_clicked_caller() {
    let mut e = running("arrlvhf_jan");
    let over = pick(&mut e, "K1ABC W9XYZ EN37", "K1ABC N0AAA EM48");
    assert_eq!(over.as_deref(), Some("N0AAA K1ABC R FN42"));
    e.ingest_decodes_for_test(&[heard("K1ABC N0AAA RR73")], 4);
    assert_eq!(rows_of(&e), ["N0AAA GRID=EM48"]);
    assert_eq!(keyed(&mut e, 4).as_deref(), Some("N0AAA K1ABC 73"));
    assert!(e.stored_log().is_empty(), "nothing went to the Logbook");
}

/// ⭐ Field Day: a caller's ROGERED exchange, double-clicked, is logged on the click and closed
/// with RR73 — exactly the row and the over the run makes when it hears that same line by itself
/// (the control, run in a fresh engine).
#[test]
fn a_clicked_rogered_exchange_logs_on_the_click_as_the_run_logs_it_heard() {
    let rogered = "K1ABC N0AAA R 3A IL";

    let mut clicked = running("arrlfd");
    let over = pick(&mut clicked, "K1ABC W9XYZ 1D WI", rogered);

    let mut heard_alone = running("arrlfd");
    heard_alone.ingest_decodes_for_test(&[heard(rogered)], 2);
    let over_alone = keyed(&mut heard_alone, 2);

    assert_eq!(
        over_alone.as_deref(),
        Some("N0AAA K1ABC RR73"),
        "the control"
    );
    assert_eq!(
        rows_of(&heard_alone),
        ["N0AAA CLASS=3A,SECTION=IL"],
        "the control"
    );
    assert_eq!(over, over_alone, "the click sends what the run sends");
    assert_eq!(
        rows_of(&clicked),
        rows_of(&heard_alone),
        "and logs the same row"
    );
}
