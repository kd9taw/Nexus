//! Transmit locked says why: the mode, the band or the class (`engine/lock_reason.rs`).
//!
//! Two things are held, for every class, on and around every edge any class has, in every section,
//! on either sideband. What a sentence says is true by the FCC's own table, written out here from
//! 47 CFR 97.301, .303, .305 and .307 and not read from `privileges.rs`. And its advice, followed
//! to the letter, ends on a dial and mode where the gate itself, `Engine::tx_allowed`, allows the
//! over.

use super::tx_gate_table::station;
use super::*;
use crate::dto::{TxLockAlso, TxLockMode, TxLockReason, TxLockWay, TxLockWhy};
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
            "why": "wrongMode", "mode": "phone", "here": ["cw", "digital"], "hereForClass": false,
            "class": "extra", "needs": null, "way": "startsAt", "wayMhz": 7.125,
            "wayForClass": false, "also": null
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
            (OutsideBands, SixtyPhone, None, None),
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
            (PastAnEdge, TuneUp, Some(7.175), None),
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

/// The review's three, and the two beside them: `(class, section, dial, pick)`, what is said, and
/// whether it is said of the class.
#[test]
fn near_an_edge_the_signal_sent_and_the_class_are_named_as_they_are() {
    use LicenseClass::{Extra, General, Technician};
    let facts = |e: &Engine| {
        let r = e.snapshot().radio.tx_lock_reason.expect("locked");
        (r.why, r.also, r.way, r.way_mhz, r.way_for_class, r.needs)
    };
    use TxLockWay::*;
    use TxLockWhy::*;
    // A General on 7.176 LSB: the dial is General phone (97.301(d)), the voice reaches below 7.175,
    // and that edge is the General's own, phone itself starts at 7.125 (97.305(c)).
    assert_eq!(
        facts(&at("general", "phone", 7.176, None)),
        (PastAnEdge, None, TuneUp, Some(7.175), true, None)
    );
    // RADEV2 is always USB: from 3.800 it goes up, inside General phone. The gate also checks LSB until
    // the radio has said that it is on USB.
    for dial in [3.800, 7.177] {
        let mut e = at("general", "phone", dial, None);
        e.freedv_link().provide(true);
        e.build_freedv_transmit_for_test();
        e.select_freedv(true);
        assert_eq!(e.tx_mode_effective(), "PKTUSB", "precondition");
        assert!(!e.tx_allowed_but_for_freedv(), "precondition");
        let (why, also, way, _, own, needs) = facts(&e);
        assert_eq!(
            (why, also, way, own, needs),
            (PastAnEdge, Some(TxLockAlso::Lsb), TuneUp, true, None),
            "{dial}"
        );
    }
    // CW inside a 60 m channel and off its center (97.303(h)(3)); by soundcard no dial there keys.
    let mut cw = at("extra", "cw", 5.3325, None);
    assert_eq!(facts(&cw).2, SixtyCw);
    cw.settings.cw_keyer = crate::settings::CwKeyerBackend::Soundcard;
    assert_eq!(facts(&cw).2, SixtySoundcardCw);
    // The soundcard keyer's tone is inside and the dial is not.
    let mut cw = at("general", "cw", 14.0247, None);
    cw.settings.cw_keyer = crate::settings::CwKeyerBackend::Soundcard;
    assert_eq!(
        facts(&cw),
        (
            PastAnEdge,
            Some(TxLockAlso::Dial),
            TuneUp,
            Some(14.025),
            true,
            None
        )
    );
    // FM on 29.600: a Technician's phone on 10 m is one sideband (97.307(f)(10)), so 28.500 is no
    // way out. In SSB it is.
    let technician = |pick| facts(&at("technician", "phone", 29.600, Some(pick)));
    assert_eq!(
        technician("FM"),
        (ClassTooLow, None, TenMeterSsb, None, false, Some(General))
    );
    assert_eq!(
        technician("USB"),
        (ClassTooLow, None, EndsAt, Some(28.5), true, Some(General))
    );
    // "CW only" is the Technician's rule on 7.1136, and everybody's on 50.050.
    let here = |class: &str, section: &str, dial| {
        let r = at(class, section, dial, None)
            .snapshot()
            .radio
            .tx_lock_reason
            .unwrap();
        (r.here, r.here_for_class, r.class)
    };
    let cw_only = vec![TxLockMode::Cw];
    assert_eq!(
        here("technician", "phone", 7.1136),
        (cw_only.clone(), true, Technician)
    );
    assert_eq!(here("extra", "phone", 50.050), (cw_only, false, Extra));
}

/// SSTV, JTTY, APRS and the voice keyer show what the engine refused a send with. The screen knows
/// its license sentence by these words (`refusalWords` in `ui/src/features/txOtherDial.ts`) and says
/// the reason instead.
#[test]
fn the_screen_knows_the_license_sentence_by_its_words() {
    let mut e = at("extra", "phone", 7.1136, None);
    e.set_tx_enabled(true);
    let said = [
        e.sstv_tx_gate().unwrap_err(),
        e.aprs_tx_gate().unwrap_err(),
        e.send_voice(vec![0.0; 1200]).unwrap_err(),
    ];
    for words in said {
        assert!(words.starts_with("TX locked — "), "{words}");
        assert!(words.contains("outside your license privileges"), "{words}");
    }
    assert!(include_str!("../../../../ui/src/features/txOtherDial.ts")
        .contains("/^TX locked — .*outside your license privileges/"));
}

/// Where a class may send a mode, from the FCC's text (ecfr.gov, 28 Dec 2026), contiguous US.
fn law(class: LicenseClass, mode: TxLockMode) -> Vec<(f64, f64)> {
    use LicenseClass::*;
    /// 97.301(a): every class but the Novice.
    const VHF_UP: [(f64, f64); 12] = [
        (50.0, 54.0),
        (144.0, 148.0),
        (222.0, 225.0),
        (420.0, 450.0),
        (902.0, 928.0),
        (1240.0, 1300.0),
        (2300.0, 2310.0),
        (2390.0, 2450.0),
        (5650.0, 5925.0),
        (10_000.0, 10_500.0),
        (24_000.0, 24_250.0),
        (47_000.0, 47_000.0),
    ];
    /// 97.301(b), (c) and (d) alike.
    const HF_ALIKE: [(f64, f64); 7] = [
        (0.1357, 0.1378),
        (0.472, 0.479),
        (1.8, 2.0),
        (10.1, 10.15),
        (18.068, 18.168),
        (24.89, 24.99),
        (28.0, 29.7),
    ];
    let mut spans: Vec<(f64, f64)> = match class {
        // 97.301(e), one table for both; above 30 MHz the Novice has only its two rows.
        Novice | Technician => vec![(3.525, 3.6), (7.025, 7.125), (21.025, 21.2), (28.0, 28.5)],
        // 97.301(d)
        General => vec![
            (3.525, 3.6),
            (3.8, 4.0),
            (7.025, 7.125),
            (7.175, 7.3),
            (14.025, 14.15),
            (14.225, 14.35),
            (21.025, 21.2),
            (21.275, 21.45),
        ],
        // 97.301(c)
        Advanced => vec![
            (3.525, 3.6),
            (3.7, 4.0),
            (7.025, 7.3),
            (14.025, 14.15),
            (14.175, 14.35),
            (21.025, 21.2),
            (21.225, 21.45),
        ],
        // 97.301(b)
        Extra => vec![(3.5, 4.0), (7.0, 7.3), (14.0, 14.35), (21.0, 21.45)],
        Open => unreachable!("no US class"),
    };
    let held = !matches!(class, Novice | Technician);
    if held {
        spans.extend(HF_ALIKE);
    }
    match class {
        Novice => spans.extend([(222.0, 225.0), (1270.0, 1295.0)]),
        _ => spans.extend(VHF_UP),
    }
    // 97.305(c): where phone and where RTTY and data may go; CW goes everywhere (97.305(a)).
    const PHONE: [(f64, f64); 12] = [
        (0.1357, 0.1378),
        (0.472, 0.479),
        (1.8, 2.0),
        (3.6, 4.0),
        (7.125, 7.3),
        (14.15, 14.35),
        (18.11, 18.168),
        (21.2, 21.45),
        (24.93, 24.99),
        (28.3, 29.7),
        (50.1, 54.0),
        (144.1, f64::MAX),
    ];
    const DATA: [(f64, f64); 13] = [
        (0.1357, 0.1378),
        (0.472, 0.479),
        (1.8, 2.0),
        (3.5, 3.6),
        (7.0, 7.125),
        (10.1, 10.15),
        (14.0, 14.15),
        (18.068, 18.11),
        (21.0, 21.2),
        (24.89, 24.93),
        (28.0, 28.3),
        (50.1, 54.0),
        (144.1, f64::MAX),
    ];
    // 97.307(f)(9): a Novice's and a Technician's 80, 40 and 15 m are CW only.
    let data = if held { &DATA[..] } else { &DATA[10..] };
    let cut = |rows: &[(f64, f64)]| {
        let both = |&(a, b): &(f64, f64)| {
            rows.iter()
                .map(move |&(lo, hi)| (a.max(lo), b.min(hi)))
                .filter(|(lo, hi)| lo < hi)
        };
        spans.iter().flat_map(both).collect::<Vec<_>>()
    };
    let mut out = match mode {
        TxLockMode::Cw => spans.clone(),
        TxLockMode::Phone => cut(&PHONE),
        TxLockMode::Digital => cut(data),
    };
    // 97.303(h): 60 m, General and up. CW on a channel's center (the gate takes 5 Hz), a phone
    // carrier 1.5 kHz below it, and nothing wider than the channel's 2.8 kHz.
    if held {
        out.push((5.3515, 5.3665));
        out.extend([5.332, 5.348, 5.373, 5.405].map(|center| match mode {
            TxLockMode::Cw => (center - 5.5e-6, center + 5.5e-6),
            TxLockMode::Phone => (center - 0.0015, center + 0.0014),
            TxLockMode::Digital => (center - 0.0014, center + 0.0014),
        }));
    }
    out.iter().map(|&(lo, hi)| (tidy(lo), tidy(hi))).collect()
}

const MODES: [TxLockMode; 3] = [TxLockMode::Cw, TxLockMode::Digital, TxLockMode::Phone];

/// To a tenth of a hertz, so a sum and a literal name one edge.
fn tidy(mhz: f64) -> f64 {
    (mhz * 1e7).round() / 1e7
}

pub(super) fn lawful(class: LicenseClass, mode: TxLockMode, (lo, hi): (f64, f64)) -> bool {
    let (lo, hi) = (tidy(lo), tidy(hi));
    law(class, mode)
        .iter()
        .any(|&(start, end)| lo >= start && hi < end)
}

/// The stretches of spectrum the over would really occupy from the dial, by the mode the radio is
/// commanded. FM's width is not known to Nexus, and no FM voice is narrower than AM's.
fn on_the_air(e: &Engine, dial: f64) -> Vec<(f64, f64)> {
    let word = e.tx_mode_effective();
    let below = word.contains("LSB");
    let beside = |below: bool, near: f64, far: f64| {
        if below {
            (dial - far / 1e6, dial - near / 1e6)
        } else {
            (dial + near / 1e6, dial + far / 1e6)
        }
    };
    match e.settings.operating_mode {
        OperatingMode::Phone if below || word.contains("USB") => vec![beside(below, 0.0, 2800.0)],
        OperatingMode::Phone => vec![beside(true, 0.0, 2800.0), beside(false, 0.0, 2800.0)],
        OperatingMode::Cw if e.cw_soundcard() => {
            let pitch = f64::from(e.cw_pitch_hz());
            vec![beside(below, pitch, pitch)]
        }
        OperatingMode::Cw => vec![(dial, dial)],
        OperatingMode::Digital => {
            let f = e.tx_data_frame();
            vec![beside(below, f.f0_hz, f.f0_hz + f.bw_hz)]
        }
        OperatingMode::Keyboard => {
            let (near, far) = e.keyboard_emission_span_hz();
            vec![beside(below, near, far)]
        }
        OperatingMode::Rtty => {
            let mark = e.rtty_mark_from_dial_hz();
            let far = mark + f64::from(e.rtty_air().shift_hz);
            vec![beside(below, mark, far)]
        }
    }
}

/// What is untrue in the sentence `r` makes for a station on `dial`. Empty = nothing.
fn untrue(e: &Engine, dial: f64, r: &TxLockReason) -> Vec<String> {
    use LicenseClass::Extra;
    let (class, mode) = (e.settings.license_class, r.mode);
    let sent = on_the_air(e, dial);
    // "This frequency": the dial, and for a tone beside it the lowest frequency sent.
    let here = match e.settings.operating_mode {
        OperatingMode::Phone => dial,
        _ => sent[0].0,
    };
    let may = |class, mode| lawful(class, mode, (here, here));
    let all = |class| -> Vec<TxLockMode> { MODES.into_iter().filter(|&m| may(class, m)).collect() };
    let fits = sent.iter().all(|&s| lawful(class, mode, s));
    let mut wrong = Vec::new();
    let mut claim = |ok: bool, what: &str| {
        if !ok {
            wrong.push(what.to_string());
        }
    };
    claim(r.class == class, "the class set");
    match r.why {
        TxLockWhy::WrongMode => {
            claim(!may(Extra, mode), "the mode is wrong for everybody");
            claim(r.here == all(class), "what may be sent here");
            claim(!all(Extra).is_empty(), "something may be sent here");
            claim(
                r.here_for_class == (all(class) != all(Extra)),
                "the class is named where it is the class's rule",
            );
        }
        TxLockWhy::OutsideBands => claim(all(Extra).is_empty(), "outside the bands"),
        TxLockWhy::ClassTooLow => {
            claim(!may(class, mode), "not the class's frequency");
            let lowest = US_CLASSES.into_iter().find(|&c| may(c, mode));
            claim(r.needs.is_some() && r.needs == lowest, "the lowest class");
        }
        TxLockWhy::PastAnEdge => {
            claim(
                r.also.is_some() == fits,
                "which signal reaches past the edge",
            );
            let voice = SSB_HZ / 1e6;
            let checked = match r.also {
                Some(TxLockAlso::Dial) => (dial, dial),
                Some(TxLockAlso::Lsb) => (dial - voice, dial),
                Some(TxLockAlso::Usb) => (dial, dial + voice),
                None => sent[0],
            };
            claim(
                r.also.is_none() || !lawful(class, mode, checked),
                "what is checked beside the signal is past the edge",
            );
        }
    }
    claim(
        r.why == TxLockWhy::PastAnEdge || (r.also.is_none() && !fits),
        "a signal that may go out is called so",
    );
    // The edge: it is the class's, on the side named, and everybody's or the class's own as said.
    if let Some(edge) = r.way_mhz {
        let starts = matches!(r.way, TxLockWay::StartsAt | TxLockWay::TuneUp);
        let is_edge = |c| {
            let found = |&(start, end): &(f64, f64)| (if starts { start } else { end }) == edge;
            law(c, mode).iter().any(found)
        };
        claim(is_edge(class), "the class's edge");
        claim(r.way_for_class != is_edge(Extra), "whose edge it is");
    }
    let band = crate::bandplan::band_for_dial(here);
    if r.way == TxLockWay::OtherBand {
        let on_it = |s: &(f64, f64)| crate::bandplan::band_for_dial(s.0) == band;
        claim(
            band.is_some() && !law(class, mode).iter().any(on_it),
            "no segment",
        );
    }
    wrong
}
const SSB_HZ: f64 = 2800.0;

/// Do what the sentence says, and again what the next one says, to the letter. `Err` = where it
/// ended with transmit still locked.
fn follow(e: &mut Engine, mut dial: f64, sideband: &str, pick: Option<&str>) -> Result<(), String> {
    const STEP: f64 = 0.00025;
    let tune = |e: &mut Engine, mhz: f64, pick: Option<&str>| {
        e.set_frequency(
            mhz,
            crate::bandplan::band_for_dial(mhz).unwrap_or(""),
            sideband,
        );
        e.request_sideband_override(pick);
        e.tx_allowed()
    };
    for _ in 0..60 {
        let Some(r) = e.licence_lock_reason() else {
            return if e.tx_allowed() {
                Ok(())
            } else {
                Err(format!("no reason on {dial:.6}"))
            };
        };
        let edge = r.way_mhz.unwrap_or(0.0);
        dial = match r.way {
            TxLockWay::StartsAt if dial < edge => edge,
            TxLockWay::EndsAt if dial > edge => edge,
            TxLockWay::StartsAt | TxLockWay::TuneUp => dial + STEP,
            TxLockWay::EndsAt | TxLockWay::TuneDown => dial - STEP,
            // Each of these names its frequencies: every one of them must do.
            way => {
                let (named, pick): (&[f64], _) = match way {
                    TxLockWay::SixtyPhone => (
                        &[5.3305, 5.3465, 5.3715, 5.4035, 5.3515, 5.3636],
                        Some("USB"),
                    ),
                    TxLockWay::SixtyCw => (&[5.332, 5.348, 5.373, 5.405, 5.3515, 5.3664], pick),
                    TxLockWay::SixtySoundcardCw => (&[5.353, 5.365], pick),
                    TxLockWay::SixtyMeters => (&[5.359], pick),
                    TxLockWay::TenMeterSsb => (&[28.303, 28.400, 28.497], Some("USB")),
                    // Another band is the operator's pick: nothing here to follow.
                    _ => return Ok(()),
                };
                let shut = named.iter().find(|&&mhz| !tune(e, mhz, pick));
                return shut.map_or(Ok(()), |mhz| Err(format!("{way:?}: locked on {mhz}")));
            }
        };
        tune(e, dial, pick);
    }
    Err(format!("still locked on {dial:.6}"))
}

/// Class x band edge x mode x sideband.
#[test]
fn every_sentence_is_true_and_its_advice_unlocks() {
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
        // Not the ends of the gate's 5 Hz around a 60 m center, where rounding decides: the centers.
        .filter(|edge| (edge * 1e4 - (edge * 1e4).round()).abs() < 1e-3)
        .chain([5.332, 5.348, 5.373, 5.405])
        .collect();
    edges.sort_by(f64::total_cmp);
    edges.dedup_by(|a, b| (*a - *b).abs() < 1e-9);
    let around = [
        -9000.0, -2900.0, -1400.0, -510.0, -40.0, 0.0, 40.0, 510.0, 1400.0, 2900.0, 9000.0,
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
    let (mut wrong, mut seen) = (
        std::collections::BTreeMap::<String, (usize, String)>::new(),
        std::collections::BTreeMap::new(),
    );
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
            for dial in edges
                .iter()
                .flat_map(|e| around.map(|hz| tidy(e + hz / 1e6)))
            {
                if dial < 0.13 {
                    continue;
                }
                let band = crate::bandplan::band_for_dial(dial).unwrap_or("");
                for &pick in picks {
                    for sideband in ["USB", "LSB"] {
                        for class in US_CLASSES {
                            e.settings.license_class = class;
                            e.set_frequency(dial, band, sideband);
                            e.request_sideband_override(pick);
                            let got = e.licence_lock_reason();
                            // 60 m's USB rule and 10 m's single-sideband rule have their own words.
                            let own_words = e.phone_ssb_only_refused() || e.phone_mode_refused();
                            let mut faults = Vec::new();
                            if got.is_some() == (e.tx_allowed() || own_words) {
                                faults.push("a reason exactly where the gate refuses".to_string());
                            }
                            if let Some(r) = &got {
                                *seen.entry(format!("{:?}", r.why)).or_insert(0usize) += 1;
                                faults.extend(untrue(&e, dial, r));
                                // A named limit: nothing as wide as a voice fits 2200 m's 2.1 kHz,
                                // and RTTY barely does.
                                if dial > 0.2 {
                                    faults.extend(follow(&mut e, dial, sideband, pick).err());
                                }
                            }
                            for fault in faults {
                                let at = format!("{class:?} {section} {pick:?} {sideband} {dial:.6} soundcard {soundcard_cw}: {got:?}");
                                wrong.entry(fault).or_insert((0, at)).0 += 1;
                            }
                        }
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
    assert_eq!(seen.len(), 4, "every kind was met: {seen:?}");
    assert!(seen.values().all(|&n| n > 50), "{seen:?}");
}
