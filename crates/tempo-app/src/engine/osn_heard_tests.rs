//! What the radio decodes, as the trial's heard record is told it by the decode fold
//! ([`Engine::fold_decodes`] and the full pass's result): each decode once across the stream and
//! both passes, a period decoded through with nothing in it said as such, a period cut by a band
//! change left out, and nothing told while sending is off. The fold's cost with it on is measured
//! against the same fold with it off.

use super::*;
use crate::osn::{Context, Osn, OsnShared, Switches};
use serde_json::json;

/// The period index a result for the period starting at `T0` carries: the audio's slot plus one.
const T0: u64 = 1_800_000_000;
const SLOT: u64 = T0 / 15 + 1;

fn station(heard: bool) -> (Engine, OsnShared) {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.set_tier(Tier::Ft8);
    e.set_frequency(14.074, "20m", "USB");
    let osn = Osn::shared("1.2.3");
    crate::osn::lock(&osn).configure(Context {
        switches: Switches {
            take_part: true,
            show_scores: false,
            heard,
        },
        call: "KD9TAW".into(),
        grid: "EN52".into(),
        band: Some("20m".into()),
        mode: "FT8".into(),
        ..Context::default()
    });
    e.set_osn(osn.clone());
    (e, osn)
}

fn decode(message: &str, snr: i32, freq: f32) -> modes::Decode {
    modes::Decode {
        message: message.into(),
        sync: 10.0,
        snr,
        dt: 0.1,
        freq,
        nap: 0,
        qual: 1.0,
        rv: None,
        raw: None,
        unchecked: false,
        mode: Some(modes::ModeKind::Ft8),
    }
}

fn result(e: &Engine, decodes: Vec<modes::Decode>, pass: DecodePass, slot: u64) -> DecodeResult {
    DecodeResult {
        decodes,
        frame: vec![0.0; 180_000],
        pass,
        slot,
        epoch: e.decode_epoch,
        heard_on: None,
        failed: false,
        logged_adif: Vec::new(),
        jtdx_took: None,
        measured: None,
    }
}

fn found(e: &Engine, message: &str, pass: DecodePass) -> StreamedDecode {
    StreamedDecode {
        decode: decode(message, -5, 1500.0),
        pass,
        slot: SLOT,
        epoch: e.decode_epoch,
    }
}

fn batches(osn: &OsnShared, now: u64) -> Vec<serde_json::Value> {
    crate::osn::lock(osn)
        .heard_tick(now)
        .iter()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect()
}

const A: &str = "CQ K1ABC FN31";
const B: &str = "CQ W2XYZ FN20";
const C: &str = "CQ N3QQ FM19";
const D: &str = "CQ K4ZZ EM73";

#[test]
fn each_decode_is_told_once_and_an_empty_period_is_said() {
    let (mut e, osn) = station(true);
    e.apply_streamed_decode(found(&e, A, DecodePass::Early));
    let early = result(
        &e,
        vec![decode(A, -5, 1500.0), decode(B, -7, 900.0)],
        DecodePass::Early,
        SLOT,
    );
    e.apply_decode_result(early);
    assert!(
        batches(&osn, T0 + 60).is_empty(),
        "the full pass has not run"
    );
    e.apply_streamed_decode(found(&e, C, DecodePass::Boundary));
    let full = result(
        &e,
        [A, B, C, D].iter().map(|m| decode(m, -9, 1200.0)).collect(),
        DecodePass::Boundary,
        SLOT,
    );
    e.apply_decode_result(full);
    // The next period: the full pass found nothing.
    let quiet = result(&e, Vec::new(), DecodePass::Boundary, SLOT + 1);
    e.apply_decode_result(quiet);
    let out = batches(&osn, T0 + 120);
    assert_eq!(out.len(), 1, "{out:?}");
    let b = &out[0];
    assert_eq!(
        (&b["call"], &b["me"], &b["band"], &b["dial"], &b["mode"]),
        (
            &json!("KD9TAW"),
            &json!("EN52"),
            &json!("20m"),
            &json!(14_074_000),
            &json!("FT8")
        )
    );
    assert_eq!(b["src"], "Nexus 1.2.3");
    assert_eq!(b["slots"][0]["t"], T0);
    let mut msgs: Vec<&str> = b["slots"][0]["dec"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["msg"].as_str().unwrap())
        .collect();
    msgs.sort();
    let mut want = vec![A, B, C, D];
    want.sort();
    assert_eq!(msgs, want, "each once");
    assert_eq!(b["slots"][1], json!({"t": T0 + 15, "dec": []}));
}

/// A band change while a period is still decoding: its result is shown as heard before the change,
/// but the trial is told nothing of it, so the period is left out (unknown), never sent empty.
#[test]
fn a_period_cut_by_a_band_change_is_left_out() {
    let (mut e, osn) = station(true);
    e.apply_streamed_decode(found(&e, A, DecodePass::Boundary));
    let stale = result(&e, vec![decode(A, -5, 1500.0)], DecodePass::Boundary, SLOT);
    e.set_frequency(7.074, "40m", "USB");
    e.apply_decode_result(stale);
    assert!(batches(&osn, T0 + 120).is_empty());
}

#[test]
fn with_sending_off_nothing_is_told() {
    let (mut e, osn) = station(false);
    let full = result(&e, vec![decode(A, -5, 1500.0)], DecodePass::Boundary, SLOT);
    e.apply_decode_result(full);
    assert!(batches(&osn, T0 + 120).is_empty());
    // CONTROL: the same fold with it on is told.
    let (mut e, osn) = station(true);
    let full = result(&e, vec![decode(A, -5, 1500.0)], DecodePass::Boundary, SLOT);
    e.apply_decode_result(full);
    assert_eq!(batches(&osn, T0 + 120).len(), 1);
}

/// The fold of a full period of decodes, with sending on and off: the hook only copies them, so
/// it adds next to nothing to the fold. Measured here and printed; held to a bound far above the
/// measurement, so a hook that did I/O or waited would show.
#[test]
fn the_fold_costs_next_to_nothing_more_with_it_on() {
    const RUNS: u64 = 20;
    let fold = |heard: bool| {
        let (mut e, _osn) = station(heard);
        let decodes: Vec<modes::Decode> = (0..150)
            .map(|i| decode(&format!("CQ K{i}AB FN42"), -10, 200.0 + i as f32))
            .collect();
        let mut took = std::time::Duration::ZERO;
        for k in 0..RUNS {
            let r = result(&e, decodes.clone(), DecodePass::Boundary, SLOT + k);
            let started = std::time::Instant::now();
            e.apply_decode_result(r);
            took += started.elapsed();
        }
        took / RUNS as u32
    };
    // Warm both paths once, then measure.
    let _ = (fold(false), fold(true));
    let (off, on) = (fold(false), fold(true));
    println!("fold of 150 decodes: off {off:?}, on {on:?}");
    assert!(
        on <= off + std::time::Duration::from_millis(5),
        "off {off:?}, on {on:?}"
    );
}
