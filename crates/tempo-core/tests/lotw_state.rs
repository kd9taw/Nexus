//! LoTW's STATE for a contact it confirms. LoTW's QSL detail carries the state the other station
//! signed with; a LoTW download fills it into a contact whose State is empty, so the WAS counts
//! the confirmation. A State the log already holds is kept as entered, as the log's own DXCC is
//! (`reconcile::keep_lotw_dxcc` keeps LoTW's beside it and never replaces it).

use tempo_core::logbook::{adif_record, Logbook, QsoRecord};

/// The contact as logged: a US station, the state's name only in the comment, and `state` in
/// STATE when it is not empty.
fn held(state: &str) -> Logbook {
    let st = if state.is_empty() {
        String::new()
    } else {
        format!("<STATE:{}>{state}", state.len())
    };
    let mut lb = Logbook::new();
    lb.import_adif(&format!(
        "<EOH>\n<CALL:5>K7ABC<DXCC:3>291<BAND:3>15m<MODE:3>SSB<QSO_DATE:8>19860510\
<TIME_ON:6>150000<COMMENT:7>Arizona{st}<EOR>\n"
    ));
    assert_eq!(lb.records().len(), 1, "premise: one held contact");
    assert!(!lb.records()[0].award_confirmed, "premise: unconfirmed");
    lb
}

/// LoTW's QSL detail (`qso_qsldetail=yes`) confirming it, from a station signing in `state`.
fn lotw(state: &str) -> String {
    format!(
        "ARRL Logbook of the World Status Report\nfor n0call\n\
<PROGRAMID:4>LoTW\n<APP_LoTW_LASTQSL:19>2026-10-01 00:00:00\n<eoh>\n\
<STATION_CALLSIGN:6>N0CALL<CALL:5>K7ABC<BAND:3>15M<MODE:3>SSB<QSO_DATE:8>19860510\
<TIME_ON:6>150000<QSL_RCVD:1>Y<QSLRDATE:8>20220301<DXCC:3>291\
<COUNTRY:24>UNITED STATES OF AMERICA<STATE:{}>{state}<eor>\n<APP_LoTW_EOF>\n",
        state.len()
    )
}

fn rec(lb: &Logbook) -> &QsoRecord {
    &lb.records()[0]
}

#[test]
fn a_lotw_confirmation_fills_an_empty_state() {
    let mut lb = held("");
    let s = lb.merge_lotw_report(&lotw("AZ"), Some("N0CALL"));
    assert_eq!(
        s.newly_confirmed, 1,
        "control: the row confirmed the contact"
    );
    assert_eq!(rec(&lb).state.as_deref(), Some("AZ"), "LoTW's state filled");
    assert!(
        adif_record(rec(&lb)).contains("<STATE:2>AZ"),
        "and it rides the log's own ADIF"
    );
    assert_eq!(
        rec(&lb).comment.as_deref(),
        Some("Arizona"),
        "the comment stays as entered"
    );
}

#[test]
fn a_lotw_confirmation_keeps_a_logged_state_as_entered() {
    let mut lb = held("NM");
    let s = lb.merge_lotw_report(&lotw("AZ"), Some("N0CALL"));
    assert_eq!(
        s.newly_confirmed, 1,
        "control: the row confirmed the contact"
    );
    assert_eq!(
        rec(&lb).state.as_deref(),
        Some("NM"),
        "the logged state stays"
    );
}
