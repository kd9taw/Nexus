//! LoTW's STATE for a contact it confirms. LoTW's QSL detail carries the state the other station
//! signed with; a LoTW download fills it into a contact whose State is empty, so the WAS counts
//! the confirmation. A State the log already holds is kept as entered, as the log's own DXCC is
//! (`reconcile::keep_lotw_dxcc` keeps LoTW's beside it and never replaces it). Where LoTW's
//! state differs from the logged one, LoTW's is kept beside it in `APP_NEXUS_LOTW_STATE`, as
//! LoTW's DXCC is kept in `APP_NEXUS_LOTW_DXCC`.

use tempo_core::logbook::{adif_record, LogOp, Logbook, QsoEdit, QsoRecord};

/// The field LoTW's state is kept in beside the log's, spelled out: it is a persisted ADIF name.
const KEPT: &str = "APP_NEXUS_LOTW_STATE";

/// What the contact keeps beside its State, as its ADIF holds it.
fn kept(r: &QsoRecord) -> Vec<&str> {
    r.extra
        .iter()
        .filter(|(k, _)| k == KEPT)
        .map(|(_, v)| v.as_str())
        .collect()
}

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

/// ★ LoTW's state, where it differs from the logged one, is kept beside it; the logged State
/// stays as entered. It rides the log's own ADIF (an export and a re-import keep it), survives an
/// edit of the contact and a second LoTW download, and a LoTW row that agrees clears it.
#[test]
fn a_lotw_state_that_differs_is_kept_beside_the_logged_one() {
    let mut lb = held("NM");
    lb.merge_lotw_report(&lotw("AZ"), Some("N0CALL"));
    assert_eq!(
        rec(&lb).state.as_deref(),
        Some("NM"),
        "the logged state stays"
    );
    assert_eq!(kept(rec(&lb)), ["AZ"], "LoTW's beside it");

    // Export and import.
    let written = adif_record(rec(&lb));
    assert!(written.contains("<APP_NEXUS_LOTW_STATE:2>AZ"), "{written}");
    let mut again = Logbook::new();
    again.import_adif(&format!("<EOH>\n{written}"));
    assert_eq!(kept(&again.records()[0]), ["AZ"], "an export re-imported");
    assert_eq!(again.records()[0].state.as_deref(), Some("NM"));

    // An edit of the contact that leaves State alone.
    let stored = QsoRecord::clone(rec(&lb));
    let id = stored.id.expect("an id");
    let mut edit = QsoEdit::project(&stored);
    edit.comment = Some("Arizona, portable".into());
    lb.apply(LogOp::Edit {
        id,
        rec: Box::new(edit.record(&stored)),
    });
    assert_eq!(
        rec(&lb).comment.as_deref(),
        Some("Arizona, portable"),
        "control: the edit landed"
    );
    assert_eq!(kept(rec(&lb)), ["AZ"], "an edit keeps it");

    // A second download of the same confirmation keeps one, not two.
    let s = lb.merge_lotw_report(&lotw("AZ"), Some("N0CALL"));
    assert_eq!(s.matched, 1, "control: the row matched again");
    assert_eq!(kept(rec(&lb)), ["AZ"], "a re-sync keeps exactly one");
    assert_eq!(rec(&lb).state.as_deref(), Some("NM"));

    // LoTW agreeing with the log keeps nothing beside it.
    lb.merge_lotw_report(&lotw("NM"), Some("N0CALL"));
    assert!(kept(rec(&lb)).is_empty(), "an agreeing row clears it");
}

/// A LoTW state that agrees with the logged one (in any case), or fills an empty one, keeps
/// nothing beside it: the log already holds LoTW's.
#[test]
fn a_lotw_state_that_agrees_or_fills_keeps_nothing_beside_it() {
    let mut lb = held("az");
    lb.merge_lotw_report(&lotw("AZ"), Some("N0CALL"));
    assert!(kept(rec(&lb)).is_empty(), "agrees");
    let mut lb = held("");
    lb.merge_lotw_report(&lotw("AZ"), Some("N0CALL"));
    assert_eq!(rec(&lb).state.as_deref(), Some("AZ"), "control: filled");
    assert!(kept(rec(&lb)).is_empty(), "filled");
}

/// A value in the field that is not one of WAS's fifty codes (an imported ADIF can carry
/// anything) is not a state LoTW confirmed: the Logbook's statistics count the logged state, as
/// the Awards do (they read only a WAS code from it), so the two never disagree on it.
#[test]
fn a_kept_value_that_is_not_a_was_state_counts_the_logged_one() {
    for junk in ["ON", "ZZ", "N.M."] {
        let mut lb = Logbook::new();
        lb.import_adif(&format!(
            "<EOH>\n<CALL:5>K7ABC<DXCC:3>291<BAND:3>15m<MODE:3>SSB<QSO_DATE:8>19860510\
<TIME_ON:6>150000<STATE:2>NM<{KEPT}:{}>{junk}<EOR>\n",
            junk.len()
        ));
        assert_eq!(
            kept(rec(&lb)),
            [junk],
            "premise: the field rides the import"
        );
        assert_eq!(
            tempo_core::logbook::counted_state(rec(&lb)),
            Some("NM"),
            "{junk}: the logged state counts"
        );
    }
    // Control: a WAS code there is LoTW's, and counts.
    let mut lb = Logbook::new();
    lb.import_adif(&format!(
        "<EOH>\n<CALL:5>K7ABC<DXCC:3>291<BAND:3>15m<MODE:3>SSB<QSO_DATE:8>19860510\
<TIME_ON:6>150000<STATE:2>NM<{KEPT}:2>az<EOR>\n"
    ));
    assert_eq!(
        tempo_core::logbook::counted_state(rec(&lb))
            .map(str::to_ascii_uppercase)
            .as_deref(),
        Some("AZ")
    );
}
