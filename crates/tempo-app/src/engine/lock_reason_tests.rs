//! Transmit locked says why: the mode, the band or the class (`engine/lock_reason.rs`).
//!
//! The rule under test: where an Extra would be blocked too it is the mode or the band, otherwise it
//! is the class. The sweep asks the gate itself, `Engine::tx_allowed`, of every class, on and around
//! every edge any class has, in every section, and holds the words to its answers: a reason exactly
//! where the gate refuses, "class" exactly where the gate would let an Extra, and the lowest class
//! it would let. So the words can neither promise what the gate refuses nor blame the wrong thing.

use super::tx_gate_table::station;
use super::*;
use crate::dto::{TxLockMode, TxLockWay, TxLockWhy};
use crate::privileges::{allowed_spans, US_CLASSES};
use crate::settings::{LicenseClass, OperatingMode};
use serde_json::{json, Value};

/// What the screens read: the snapshot's `txLockReason`, null when there is none.
fn told(e: &Engine) -> Value {
    let radio = serde_json::to_value(e.snapshot().radio).expect("the snapshot serializes");
    radio.get("txLockReason").cloned().unwrap_or(Value::Null)
}

/// A station as `class` in `section` at `dial`, with the Phone screen's pick where there is one.
fn at(class: &str, section: &str, dial: f64, pick: Option<&str>) -> Engine {
    let band = crate::bandplan::band_for_dial(dial).unwrap_or("");
    let mut e = station(3073, class, section, dial, band, "USB");
    if pick.is_some() {
        e.request_sideband_override(pick);
    }
    assert!((e.settings.dial_mhz - dial).abs() < 1e-9, "on {dial}");
    e
}

/// The report: an Extra in LSB on 7.1136 MHz. The frequency is theirs; phone is not allowed there.
#[test]
fn an_extra_talking_in_the_cw_part_of_40_m_is_told_it_is_the_mode() {
    let e = at("extra", "phone", 7.1136, None);
    assert!(!e.tx_allowed());
    assert_eq!(
        told(&e),
        json!({
            "why": "wrongMode", "mode": "phone", "here": ["cw", "digital"], "class": "extra",
            "needs": null, "way": "startsAt", "wayMhz": 7.125
        })
    );
}

/// `(class, section, dial, pick)` and what is said: why, the way out with its edge, the class needed
/// and what may be sent there instead.
#[test]
fn each_lock_says_what_is_wrong_and_the_way_out() {
    use LicenseClass::{Advanced, Extra, General, Technician};
    use TxLockMode::{Cw, Digital, Phone};
    use TxLockWay::*;
    use TxLockWhy::*;
    type Case = (
        (&'static str, &'static str, f64, Option<&'static str>),
        (TxLockWhy, TxLockWay, Option<f64>, Option<LicenseClass>),
        &'static [TxLockMode],
    );
    let cases: [Case; 19] = [
        // The mode: an Extra is blocked there too. The way out is the operator's own segment.
        (
            ("general", "phone", 7.1136, None),
            (WrongMode, StartsAt, Some(7.175), None),
            &[Cw, Digital],
        ),
        (
            ("technician", "phone", 7.1136, None),
            (WrongMode, OtherBand, None, None),
            &[Cw],
        ),
        (
            ("general", "phone", 7.010, None),
            (WrongMode, StartsAt, Some(7.175), None),
            &[],
        ),
        (
            ("extra", "phone", 10.120, None),
            (WrongMode, OtherBand, None, None),
            &[Cw, Digital],
        ),
        (
            ("extra", "digital", 14.200, None),
            (WrongMode, EndsAt, Some(14.150), None),
            &[Cw, Phone],
        ),
        (
            ("extra", "rtty", 14.200, None),
            (WrongMode, EndsAt, Some(14.150), None),
            &[Cw, Phone],
        ),
        (
            ("extra", "keyboard", 50.050, None),
            (WrongMode, StartsAt, Some(50.1), None),
            &[Cw],
        ),
        // The class: an Extra would key, and so would the class named.
        (
            ("general", "phone", 14.160, None),
            (ClassTooLow, StartsAt, Some(14.225), Some(Extra)),
            &[],
        ),
        (
            ("general", "phone", 14.180, None),
            (ClassTooLow, StartsAt, Some(14.225), Some(Advanced)),
            &[],
        ),
        (
            ("general", "cw", 14.010, None),
            (ClassTooLow, StartsAt, Some(14.025), Some(Extra)),
            &[],
        ),
        (
            ("technician", "digital", 7.074, None),
            (ClassTooLow, OtherBand, None, Some(General)),
            &[Cw],
        ),
        (
            ("technician", "digital", 5.357, None),
            (ClassTooLow, OtherBand, None, Some(General)),
            &[],
        ),
        (
            ("novice", "digital", 50.313, None),
            (ClassTooLow, OtherBand, None, Some(Technician)),
            &[],
        ),
        // The band: nobody may send anything there.
        (
            ("extra", "phone", 7.350, None),
            (OutsideBands, PickABand, None, None),
            &[],
        ),
        (
            ("extra", "digital", 70.154, None),
            (OutsideBands, PickABand, None, None),
            &[],
        ),
        (
            ("extra", "phone", 5.340, None),
            (OutsideBands, SixtyMeters, None, None),
            &[],
        ),
        // The dial is inside and the voice reaches past the edge, or starts before it.
        (
            ("extra", "phone", 7.1265, None),
            (PastAnEdge, TuneUp, Some(7.125), None),
            &[Cw, Phone],
        ),
        (
            ("extra", "phone", 14.349, None),
            (PastAnEdge, TuneDown, Some(14.350), None),
            &[Cw, Phone],
        ),
        (
            ("general", "phone", 7.1765, None),
            (ClassTooLow, TuneUp, Some(7.175), Some(Advanced)),
            &[Cw, Phone],
        ),
    ];
    let mut wrong = Vec::new();
    for ((class, section, dial, pick), want, here) in cases {
        let e = at(class, section, dial, pick);
        let got = e.snapshot().radio.tx_lock_reason;
        let said = got.as_ref().map(|r| (r.why, r.way, r.way_mhz, r.needs));
        if said != Some(want) || got.as_ref().map(|r| &r.here[..]) != Some(here) {
            wrong.push(format!("{class} {section} {dial}: {got:?}"));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// No reason where transmit is allowed, for a class no US rule describes, or where the lock has its
/// own words already.
#[test]
fn other_locks_keep_their_own_words() {
    assert_eq!(told(&at("extra", "phone", 7.150, None)), Value::Null);
    assert_eq!(told(&at("open", "phone", 7.1136, None)), Value::Null);
    // 60 m's USB rule, and 10 m's single-sideband rule for a Technician.
    // At 5.353 the LSB voice would also reach below the segment: the rule is still the whole reason.
    for dial in [5.360, 5.353] {
        let usb_only = at("extra", "phone", dial, Some("LSB"));
        assert!(!usb_only.tx_allowed() && usb_only.phone_mode_refused());
        assert_eq!(told(&usb_only), Value::Null, "{dial}");
    }
    let ssb_only = at("technician", "phone", 28.400, Some("AM"));
    assert!(!ssb_only.tx_allowed() && ssb_only.phone_ssb_only_refused());
    assert_eq!(told(&ssb_only), Value::Null);
    // A connection that only receives.
    let mut lan = at("extra", "phone", 7.1136, None);
    assert_ne!(told(&lan), Value::Null, "control");
    lan.settings.rig_conn = "icomlan".into();
    assert!(lan.connection_tx_refusal().is_some(), "precondition");
    assert_eq!(told(&lan), Value::Null);
}

/// A split is judged where it transmits, and so is the reason.
#[test]
fn a_split_is_explained_where_it_transmits() {
    let mut e = at("extra", "phone", 7.200, None);
    assert!(e.tx_allowed(), "control");
    e.tx_split_confirmed_hz = Some(7_113_600);
    assert!(!e.tx_allowed());
    let radio = e.snapshot().radio;
    assert_eq!(radio.tx_emission_mhz, Some(7.1136));
    assert_eq!(radio.tx_lock_reason.unwrap().why, TxLockWhy::WrongMode);
}

/// RADEV2's own refusal is the license's, and the same reason stands beside it.
#[test]
fn radev2_has_the_same_reason() {
    let mut e = at("extra", "phone", 7.1136, None);
    e.select_freedv(true);
    assert_eq!(told(&e)["why"], "wrongMode");
}

#[test]
fn the_words_agree_with_the_gate_for_every_class_section_and_band_edge() {
    let mut edges: Vec<f64> = US_CLASSES
        .iter()
        .flat_map(|&c| {
            [
                OperatingMode::Cw,
                OperatingMode::Digital,
                OperatingMode::Phone,
            ]
            .map(|m| allowed_spans(c, m).unwrap())
        })
        .flatten()
        .flat_map(|(lo, hi)| [lo, hi])
        .collect();
    edges.sort_by(f64::total_cmp);
    edges.dedup_by(|a, b| (*a - *b).abs() < 1e-9);
    let around = [
        -9000.0, -2900.0, -1400.0, -40.0, 0.0, 40.0, 1400.0, 2900.0, 9000.0,
    ];
    let sections = [
        ("cw", &[None][..]),
        ("digital", &[None]),
        ("rtty", &[None]),
        ("keyboard", &[None]),
        (
            "phone",
            &[None, Some("USB"), Some("LSB"), Some("AM"), Some("FM")],
        ),
    ];
    let (mut wrong, mut seen) = (Vec::new(), std::collections::BTreeMap::new());
    for (section, picks) in sections {
        let mut e = station(3073, "extra", section, 14.1, "20m", "USB");
        for soundcard_cw in [false, true] {
            if soundcard_cw && section != "cw" {
                continue;
            }
            e.settings.cw_keyer = if soundcard_cw {
                crate::settings::CwKeyerBackend::Soundcard
            } else {
                crate::settings::CwKeyerBackend::Cat
            };
            for dial in edges.iter().flat_map(|e| around.map(|hz| e + hz / 1e6)) {
                if dial < 0.13 {
                    continue;
                }
                let band = crate::bandplan::band_for_dial(dial).unwrap_or("");
                for &pick in picks {
                    for sideband in ["USB", "LSB"] {
                        e.set_frequency(dial, band, sideband);
                        e.request_sideband_override(pick);
                        // 60 m is upper sideband only for every class, whatever the frequency.
                        if band == "60m" && matches!(pick, Some("LSB" | "AM" | "FM")) {
                            continue;
                        }
                        let keys = US_CLASSES.map(|c| {
                            e.settings.license_class = c;
                            e.tx_allowed()
                        });
                        let lowest = (0..5).find(|&i| keys[i]).map(|i| US_CLASSES[i]);
                        for (i, class) in US_CLASSES.into_iter().enumerate() {
                            e.settings.license_class = class;
                            let got = e.licence_lock_reason();
                            let own_words = e.phone_ssb_only_refused();
                            // FM by that rule, a hair above 28.3 MHz where LSB would not fit
                            // either: no reason, so the general sentence.
                            let fm_by_ssb_rule = pick == Some("FM")
                                && crate::privileges::cw_and_ssb_voice_only(class, dial);
                            let ok = match &got {
                                None => keys[i] || own_words || fm_by_ssb_rule,
                                Some(r) => {
                                    *seen.entry(format!("{:?}", r.why)).or_insert(0usize) += 1;
                                    !keys[i]
                                        && !own_words
                                        && (r.why == TxLockWhy::ClassTooLow) == keys[4]
                                        && r.needs == lowest
                                }
                            };
                            if !ok {
                                wrong.push(format!(
                                    "{class:?} {section} {pick:?} {sideband} {dial:.6} {keys:?}: {got:?}"
                                ));
                            }
                        }
                    }
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong: {:#?}",
        wrong.len(),
        &wrong[..wrong.len().min(25)]
    );
    assert_eq!(seen.len(), 4, "every kind was met: {seen:?}");
    assert!(seen.values().all(|&n| n > 50), "{seen:?}");
}
