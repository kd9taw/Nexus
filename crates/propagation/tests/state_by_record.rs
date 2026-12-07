//! WAS counts a contact by LoTW's state where LoTW confirmed it with another than the log's
//! (`RecordFields::lotw_state`, kept beside the log's in `APP_NEXUS_LOTW_STATE`), as DXCC counts
//! it by LoTW's number before the log's own — in the awards, the needs model and the award status
//! alike — and the Awards summary lists the difference. A record without it counts by its logged
//! state, as it always did.

use propagation::award_status::{entity_of, AwardKind, StatusContact};
use propagation::{Awards, LogNeeds, RecordFields, StateDisagreement};

/// A US contact (DXCC 291), LoTW's state `lotw` beside the log's where given.
fn us(lotw: Option<&'static str>) -> RecordFields {
    RecordFields {
        dxcc: Some(291),
        lotw_state: lotw,
        when_unix: 516_121_200,
        ..RecordFields::default()
    }
}

/// The WAS of one confirmed 15 m SSB contact with K7ABC, logged in `logged`: which of Arizona
/// and New Mexico it counted, and the differences listed.
fn was(logged: &str, rec: RecordFields) -> (Vec<&'static str>, Vec<StateDisagreement>) {
    let mut a = Awards::new();
    a.add_qso(
        "K7ABC",
        "15m",
        "SSB",
        true,
        false,
        false,
        Some(logged),
        None,
        None,
        false,
        rec,
    );
    let s = a.summary();
    assert_eq!((s.was.worked, s.was.confirmed), (1, 1), "one state counted");
    let counted = ["AZ", "NM"]
        .into_iter()
        .filter(|st| !s.was.needed.iter().any(|n| n == st))
        .collect();
    (counted, s.state_disagreements)
}

#[test]
fn was_counts_lotws_state_and_lists_the_difference() {
    let (counted, differ) = was("NM", us(Some("AZ")));
    assert_eq!(
        counted,
        ["AZ"],
        "LoTW's state counts, the logged one does not"
    );
    assert_eq!(
        differ,
        [StateDisagreement {
            call: "K7ABC".into(),
            when_unix: 516_121_200,
            band: "15m".into(),
            mode: "SSB".into(),
            logged_state: "NM".into(),
            lotw_state: "AZ".into(),
        }]
    );
}

#[test]
fn a_record_without_lotws_state_counts_as_logged() {
    let (counted, differ) = was("NM", us(None));
    assert_eq!(counted, ["NM"]);
    assert!(differ.is_empty());
}

#[test]
fn the_needs_model_and_the_award_status_count_lotws_state() {
    let mut n = LogNeeds::new();
    n.add_qso(
        "K7ABC",
        "15m",
        "SSB",
        None,
        Some("NM"),
        true,
        false,
        us(Some("AZ")),
    );
    let states = |s: &std::collections::HashSet<(String, propagation::model::Band)>| {
        s.iter().map(|(st, _)| st.clone()).collect::<Vec<_>>()
    };
    assert_eq!(states(n.worked_states()), ["AZ"]);
    assert_eq!(states(n.confirmed_states()), ["AZ"]);

    let contact = |rec| StatusContact {
        id: "1",
        call: "K7ABC",
        when_unix: 0,
        band: "15m",
        mode: "SSB",
        award_confirmed: true,
        sat: false,
        state: Some("NM"),
        cnty: None,
        iota: None,
        rec,
        granted: &[],
        submitted: &[],
    };
    assert_eq!(
        entity_of(AwardKind::Was, &contact(us(Some("AZ")))).as_deref(),
        Some("AZ")
    );
    assert_eq!(
        entity_of(AwardKind::Was, &contact(us(None))).as_deref(),
        Some("NM"),
        "without it, as logged"
    );
}

/// The US Counties award (CQ's, which takes no LoTW) places a county named alone beside the
/// LOGGED state, never beside LoTW's: a bare `Grant` logged in New Mexico is Grant County, NM,
/// even where LoTW confirmed it from Washington, which has a Grant County too.
#[test]
fn a_bare_county_stays_in_the_logged_state() {
    use propagation::ContactExtras;
    let placed = |cnty: &'static str, logged: &str, lotw: Option<&'static str>| {
        let mut a = Awards::new();
        a.add_contact(
            "K7ABC",
            "15m",
            "SSB",
            true,
            false,
            false,
            Some(logged),
            None,
            None,
            false,
            us(lotw),
            ContactExtras {
                cnty: Some(cnty),
                ..ContactExtras::default()
            },
        );
        let mut labels: Vec<String> = a
            .counties_worked()
            .into_iter()
            .filter_map(propagation::us_counties::county)
            .map(|c| c.label())
            .collect();
        labels.sort();
        labels
    };
    assert_eq!(
        placed("Grant", "NM", None),
        ["NM,Grant"],
        "control: as logged"
    );
    assert_eq!(
        placed("Grant", "NM", Some("WA")),
        ["NM,Grant"],
        "never WA's Grant"
    );
    assert_eq!(
        placed("Bernalillo", "NM", Some("AZ")),
        ["NM,Bernalillo"],
        "not lost for want of an Arizona Bernalillo"
    );

    let contact = |rec| StatusContact {
        id: "1",
        call: "K7ABC",
        when_unix: 0,
        band: "15m",
        mode: "SSB",
        award_confirmed: true,
        sat: false,
        state: Some("NM"),
        cnty: Some("Grant"),
        iota: None,
        rec,
        granted: &[],
        submitted: &[],
    };
    assert_eq!(
        entity_of(AwardKind::Usaca, &contact(us(Some("WA")))).as_deref(),
        Some("NM,Grant"),
        "the award status places it the same way"
    );
}

/// A contact outside the US never reaches the "LoTW counts as another state" list: WAS does not
/// count it, so no state of it is counted instead of another. Western Australia's `WA` and an
/// `OR` beside it are both WAS codes, and neither is a US state here.
#[test]
fn a_contact_outside_the_us_lists_no_state_difference() {
    let mut a = Awards::new();
    a.add_qso(
        "VK6ABC",
        "15m",
        "SSB",
        true,
        false,
        false,
        Some("WA"),
        None,
        None,
        false,
        RecordFields {
            dxcc: Some(150),
            lotw_state: Some("OR"),
            ..RecordFields::default()
        },
    );
    let s = a.summary();
    assert_eq!(s.was.worked, 0, "control: WAS does not count it");
    assert!(
        s.state_disagreements.is_empty(),
        "{:?}",
        s.state_disagreements
    );
}
