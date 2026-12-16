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

/// Decodes a WSJT-X or JTDX running beside Nexus sends over UDP are that program's, not Nexus's,
/// and every batch names Nexus as the program that decoded it: they are not told.
#[test]
fn a_companion_programs_decodes_are_not_told() {
    let (mut e, osn) = station(true);
    e.settings.companion_addr = "127.0.0.1:0".into();
    e.set_source(SourceKind::Companion).unwrap();
    let full = result(&e, vec![decode(A, -5, 1500.0)], DecodePass::Boundary, SLOT);
    e.apply_decode_result(full);
    key_a_cq(&mut e);
    assert!(
        batches(&osn, T0 + 120).is_empty(),
        "a companion's decodes, or an over"
    );
    // CONTROL: back on Nexus's own decoder, the next period is told.
    e.set_source(SourceKind::Native).unwrap();
    let full = result(
        &e,
        vec![decode(B, -5, 900.0)],
        DecodePass::Boundary,
        SLOT + 1,
    );
    e.apply_decode_result(full);
    let out = batches(&osn, T0 + 180);
    assert_eq!(out.len(), 1, "{out:?}");
    assert_eq!(
        out[0]["slots"],
        json!([{"t": T0 + 15, "dec": [{"df": 900, "snr": -5, "dt": 0.1, "msg": B}]}])
    );
}

/// Key one CQ in the period that starts at `T0` (period index `T0 / 15`).
fn key_a_cq(e: &mut Engine) -> TxPlan {
    e.set_tx_enabled(true);
    e.broadcast("CQ KD9TAW EN52");
    let plan = e.plan_tx(T0 / 15).expect("the CQ");
    let wave = plan.waveform.build();
    assert!(!e.commit_tx(&plan, wave, T0 / 15).is_empty(), "keyed");
    plan
}

/// An over is told with its audio offset as the operator set it, not the tone Split Operation
/// moved it to, and the power the radio reports as set, as watts of the radio's rating.
#[test]
fn an_over_is_told_with_its_offset_as_set_and_the_radios_power() {
    let (mut e, osn) = station(true);
    e.settings.split_mode = crate::settings::SplitMode::Rig;
    e.set_tx_offset(2600.0);
    e.observe_rig_power(0.25);
    let plan = key_a_cq(&mut e);
    assert!(
        matches!(plan.waveform, TxWaveform::Native { f0, .. } if f0 == 1600.0),
        "premise: Split Operation moved the tone"
    );
    let out = batches(&osn, T0 + 60);
    assert_eq!(
        out[0]["slots"],
        json!([{"t": T0, "tx": true, "df": 2600, "powerW": 25.0, "powerSrc": "radio"}])
    );
}

/// No reading from the radio: Settings ▸ Station power, said as typed. A radio reporting zero: no
/// power at all.
#[test]
fn without_the_radios_reading_the_typed_power_and_at_zero_none() {
    let (mut e, osn) = station(true);
    e.settings.station_power_w = Some(40.0);
    key_a_cq(&mut e);
    let out = batches(&osn, T0 + 60);
    assert_eq!(
        (
            &out[0]["slots"][0]["powerW"],
            &out[0]["slots"][0]["powerSrc"]
        ),
        (&json!(40.0), &json!("typed"))
    );
    let (mut e, osn) = station(true);
    e.settings.station_power_w = Some(40.0);
    e.observe_rig_power(0.0);
    key_a_cq(&mut e);
    let out = batches(&osn, T0 + 60);
    assert_eq!(
        out[0]["slots"],
        json!([{"t": T0, "tx": true, "df": e.tx_offset_hz().round() as u32}])
    );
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
