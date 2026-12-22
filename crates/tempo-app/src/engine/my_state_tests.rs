//! Your state on a contact (ADIF `MY_STATE`) from Settings ▸ Station ▸ State, which is free text.
//!
//! In the United States and Canada a contact carries it only as a two-letter state or province
//! code, upper-cased (`ok` → `OK`); anything else there (`OKL`, `Oklahoma`) puts no `MY_STATE` on
//! the contact, because an award checker reads that field and a wrong one costs the other station
//! its credit. Any other country's subdivision goes on as typed, as before. The CW `{MYSTATE}`
//! macro keeps keying what was typed.

use super::*;
use crate::settings::StationProfile;
use crate::test_util::StoredLog;
use tempo_core::logbook::extra_field;

/// The country file, as the command layer injects it, for the prefixes these tests use.
fn engine(call: &str, state: &str) -> Engine {
    let mut e = Engine::new(call, "EM15", 0);
    e.set_dxcc_resolver(|call| {
        // An affix that names a place decides, as in the country file.
        let place = |p: &str| call.split('/').count() > 1 && call.split('/').any(|s| s == p);
        let entity = if place("KP4") {
            "Puerto Rico"
        } else if place("KL7") {
            "Alaska"
        } else if call.starts_with("VE") {
            "Canada"
        } else if call.starts_with("KL7") {
            "Alaska"
        } else if call.starts_with("KP4") {
            "Puerto Rico"
        } else if call.starts_with('K') || call.starts_with('W') {
            "United States"
        } else if call.starts_with("DL") {
            "Fed. Rep. of Germany"
        } else if call.starts_with('G') {
            "England"
        } else if call.starts_with("JA") {
            "Japan"
        } else {
            return None;
        };
        Some(entity.to_string())
    });
    e.settings.op_state = state.into();
    e
}

fn my_state(e: &mut Engine, call: &str) -> Option<String> {
    let rec = e.qso_record(call.into(), None, Some(-5));
    e.log_qso(rec);
    let log = e.stored_log();
    let r = log.iter().find(|r| r.call == call).expect("logged");
    extra_field(r, "MY_STATE").map(str::to_string)
}

/// A US station whose State box says `OKL` puts no `MY_STATE` on its contacts: not a code an
/// award checker can read, and the field it would have been is left for the other station's
/// lookup rather than filled with a wrong one.
#[test]
fn a_us_station_typing_okl_stamps_no_my_state() {
    let mut e = engine("K5ABC", "OKL");
    assert_eq!(my_state(&mut e, "W1AW"), None);
    let mut e = engine("K5ABC", "Oklahoma");
    assert_eq!(my_state(&mut e, "W1AW"), None);
}

/// A US station typing the code in lower case gets it upper-cased; an Alaskan or Hawaiian
/// state counts for a US call too (a W call can live in Alaska), and so does DC.
#[test]
fn a_us_station_typing_ok_stamps_ok() {
    let mut e = engine("K5ABC", " ok ");
    assert_eq!(my_state(&mut e, "W1AW").as_deref(), Some("OK"));
    let mut e = engine("W1ABC", "AK");
    assert_eq!(my_state(&mut e, "W1AW").as_deref(), Some("AK"));
    let mut e = engine("KL7ABC", "ak");
    assert_eq!(my_state(&mut e, "W1AW").as_deref(), Some("AK"));
    let mut e = engine("W3ABC", "DC");
    assert_eq!(my_state(&mut e, "W1AW").as_deref(), Some("DC"));
}

/// A Canadian station stamps its province code; a spelling ADIF does not use stamps nothing.
#[test]
fn a_canadian_station_typing_on_stamps_on() {
    let mut e = engine("VE3ABC", "ON");
    assert_eq!(my_state(&mut e, "W1AW").as_deref(), Some("ON"));
    let mut e = engine("VE3ABC", "ONT");
    assert_eq!(my_state(&mut e, "W1AW"), None);
    let mut e = engine("VE3ABC", "OK");
    assert_eq!(
        my_state(&mut e, "W1AW"),
        None,
        "a US state is not a province"
    );
}

/// Anywhere else the subdivision goes on as typed (upper-cased), exactly as before: nothing a
/// DX station's log needs is dropped. And with no country file (a station Nexus cannot place),
/// the same.
#[test]
fn a_dx_stations_typed_subdivision_is_stamped_as_before() {
    let mut e = engine("DL1ABC", "by");
    assert_eq!(my_state(&mut e, "W1AW").as_deref(), Some("BY"));
    let mut e = engine("DL1ABC", "Bavaria");
    assert_eq!(my_state(&mut e, "W1AW").as_deref(), Some("BAVARIA"));
    let mut e = Engine::new("K5ABC", "EM15", 0);
    e.settings.op_state = "OKL".into();
    assert_eq!(
        my_state(&mut e, "W1AW").as_deref(),
        Some("OKL"),
        "no country file: unchanged"
    );
}

/// The CW `{MYSTATE}` macro keys what was typed, whatever the log takes from it.
#[test]
fn the_mystate_macro_still_keys_what_was_typed() {
    let mut e = engine("K5ABC", "OKL");
    e.select_peer("K2DEF");
    assert_eq!(e.preview_cw("! UR 5NN {MYSTATE} BK"), "K2DEF UR 5NN OKL BK");
    let mut e = engine("K5ABC", "ok");
    e.select_peer("K2DEF");
    assert_eq!(e.preview_cw("! UR 5NN {MYSTATE} BK"), "K2DEF UR 5NN ok BK");
}

/// A station profile on its own park stamps the state the same way: a US profile whose State
/// says `OKL` puts no `MY_STATE` on the park's contacts.
#[test]
fn a_parks_profile_stamps_only_a_state_code_too() {
    let mut e = engine("K5ABC", "OK");
    let profile = StationProfile {
        name: "Park".into(),
        call: "K5ABC".into(),
        grid: "EM15".into(),
        state: "okl".into(),
        park: "US-1234".into(),
        ..StationProfile::default()
    };
    e.save_station_profile(profile).unwrap();
    e.set_activation("POTA", "US-1234", Vec::new()).unwrap();
    assert_eq!(e.settings.op_state, "OKL", "premise: the profile is on");
    assert_eq!(my_state(&mut e, "W1AW"), None);
}

/// `MY_CNTY` from the active station profile's county, with the state it is placed in.
fn my_cnty(call: &str, state: &str, county: &str) -> Option<String> {
    let mut e = engine(call, "");
    let profile = StationProfile {
        name: "Portable".into(),
        call: call.into(),
        grid: "EM15".into(),
        state: state.into(),
        county: county.into(),
        ..StationProfile::default()
    };
    let id = e.save_station_profile(profile).unwrap();
    e.switch_station_profile(&id).unwrap();
    let rec = e.qso_record("W1AW".into(), None, Some(-5));
    e.log_qso(rec);
    let log = e.stored_log();
    let r = log.iter().find(|r| r.call == "W1AW").expect("logged");
    extra_field(r, "MY_CNTY").map(str::to_string)
}

/// A US profile whose State says `OKL` writes no `MY_CNTY`: ADIF writes a US county as
/// `state,county`, so a county with no valid state in front of it is not one an award checker
/// can read either.
#[test]
fn a_us_profile_typing_okl_writes_no_okl_county() {
    assert_eq!(my_cnty("K5ABC", "OKL", "Tulsa"), None);
}

/// A US profile typing the code in lower case writes the county behind the upper-cased code.
#[test]
fn a_us_profile_typing_ok_writes_ok_and_its_county() {
    assert_eq!(my_cnty("K5ABC", "ok", "Tulsa").as_deref(), Some("OK,Tulsa"));
}

/// A country ADIF gives no county list writes no `MY_CNTY`, with or without a State, and however
/// the county is typed: TQSL refuses a contact that carries one (#730).
#[test]
fn a_country_with_no_adif_county_list_writes_no_county() {
    for (call, state, county) in [
        ("G4ABC", "England", "Surrey"),
        ("G4ABC", "", "Surrey"),
        ("G4ABC", "", "ENGLAND,SURREY"),
        ("DL1ABC", "by", "Oberbayern"),
        ("DL1ABC", "", "Oberbayern"),
        ("VE3ABC", "", "York"),
        ("VE3ABC", "on", "York"),
    ] {
        assert_eq!(
            my_cnty(call, state, county),
            None,
            "{call} {state} {county}"
        );
    }
}

/// Leaving the county off the contact leaves it in the profile, as the operator typed it.
#[test]
fn a_county_left_off_the_contact_stays_in_the_profile() {
    let mut e = engine("G4ABC", "");
    let id = e
        .save_station_profile(StationProfile {
            name: "Portable".into(),
            call: "G4ABC".into(),
            grid: "IO91".into(),
            state: "England".into(),
            county: "Surrey".into(),
            ..StationProfile::default()
        })
        .unwrap();
    e.switch_station_profile(&id).unwrap();
    let rec = e.qso_record("W1AW".into(), None, Some(-5));
    e.log_qso(rec);
    assert_eq!(
        extra_field(&e.stored_log()[0], "MY_CNTY"),
        None,
        "premise: left off"
    );
    let kept = e.settings.active_station_profile().expect("the profile");
    assert_eq!(kept.county, "Surrey");
}

/// A country outside the US that has a list writes the county alone, with or without a State: TQSL
/// takes what stands before a comma for a US state and refuses the contact. One typed with a comma
/// is therefore not written.
#[test]
fn a_dx_country_with_an_adif_county_list_writes_the_county_alone() {
    assert_eq!(my_cnty("JA1ABC", "", "100101").as_deref(), Some("100101"));
    assert_eq!(my_cnty("JA1ABC", "10", "1001").as_deref(), Some("1001"));
    assert_eq!(my_cnty("JA1ABC", "", "10,1001"), None);
    assert_eq!(my_cnty("JA1ABC", "10", "10,1001"), None);
}

/// A US call whose affix puts the station somewhere else keeps no county of its home state: TQSL
/// compares the state in front with the Station Location's US state, which is that place's own
/// (Alaska, Hawaii, or none on the other islands). An affix that names no place changes nothing.
#[test]
fn a_us_call_operating_from_somewhere_else_writes_no_home_county() {
    for (call, state, county, written) in [
        ("K1ABC/KP4", "WI", "Dane", None),
        ("KP4/K1ABC", "WI", "Dane", None),
        ("KP4/K1ABC", "", "WI,Dane", None),
        ("KP4ABC/KP4", "FL", "Orange", None),
        ("KP4ABC", "FL", "Orange", Some("FL,Orange")),
        ("KP4ABC/4", "FL", "Orange", Some("FL,Orange")),
        ("KP4ABC/P", "FL", "Orange", Some("FL,Orange")),
        ("W1ABC/KL7", "WI", "Dane", None),
        ("W1ABC/KL7", "AK", "Anchorage", Some("AK,Anchorage")),
        ("KL7ABC", "WI", "Dane", Some("WI,Dane")),
        ("KL7ABC/KP4", "AK", "Anchorage", None),
        ("K1ABC/4", "WI", "Dane", Some("WI,Dane")),
    ] {
        assert_eq!(
            my_cnty(call, state, county).as_deref(),
            written,
            "{call} {state} {county}"
        );
    }
}

/// A call of a US possession may live in one of the states: with a US state it writes the county
/// as a US call does, and with none it writes nothing.
#[test]
fn a_us_possession_call_living_in_a_state_writes_its_county() {
    for (state, county, written) in [
        ("fl", "Orange", Some("FL,Orange")),
        ("", "fl,Orange", Some("FL,Orange")),
        ("", "Orange", None),
        ("PR", "Orange", None),
        ("", "PR,Adjuntas", None),
    ] {
        assert_eq!(
            my_cnty("KP4ABC", state, county).as_deref(),
            written,
            "{state} {county}"
        );
    }
}

/// A station in no country (`/MM`, at sea) has no county list either.
#[test]
fn a_station_in_no_country_writes_no_county() {
    let mut p = StationProfile {
        county: "Tulsa".into(),
        state: "OK".into(),
        ..StationProfile::default()
    };
    assert_eq!(p.my_cnty("K5ABC/MM", None), None);
    p.county = "OK,Tulsa".into();
    assert_eq!(p.my_cnty("K5ABC/MM", None), None);
}

/// A US profile with no State writes no `MY_CNTY` rather than a bare county: ADIF writes a US
/// county as `state,county`, and `Tulsa` alone names no county an award checker can place.
#[test]
fn a_us_profile_with_no_state_writes_no_bare_county() {
    assert_eq!(my_cnty("K5ABC", "", "Tulsa"), None);
}

/// A US county typed with its state in front is kept when that is a state code, and written as
/// nothing when it is not.
#[test]
fn a_us_county_typed_with_its_state_is_checked_like_the_state() {
    assert_eq!(
        my_cnty("K5ABC", "", "OK,Tulsa").as_deref(),
        Some("OK,Tulsa")
    );
    assert_eq!(
        my_cnty("K5ABC", "OK", "ok,Tulsa").as_deref(),
        Some("OK,Tulsa")
    );
    assert_eq!(my_cnty("K5ABC", "", "OKL,Tulsa"), None);
}
