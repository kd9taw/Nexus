//! What the radio decodes, as the trial's heard record is told it by the decode fold
//! ([`Engine::fold_decodes`] and the full pass's result): each decode once across the stream and
//! both passes, a period decoded through with nothing in it said as such, a period cut by a band
//! change or received while the dial moved left out, a tune carrier's periods said as
//! transmitting, and nothing told while sending is off. The fold's cost with it on is measured
//! against the same fold with it off.

use super::*;
use crate::osn::{Context, Osn, OsnShared, Switches};
use serde_json::json;

/// The period index a result for the period starting at `T0` carries: the audio's slot plus one.
const T0: u64 = 1_800_000_000;
const SLOT: u64 = T0 / 15 + 1;

fn station(heard: bool) -> (Engine, OsnShared) {
    station_as(heard, "KD9TAW", "EN52")
}

/// [`station`], under the call `call` at the locator `grid`.
fn station_as(heard: bool, call: &str, grid: &str) -> (Engine, OsnShared) {
    let mut e = Engine::new(call, grid, 0);
    e.set_tier(Tier::Ft8);
    e.set_frequency(14.074, "20m", "USB");
    // The radio loop starts each period's capture here; this one starts at 14.074.
    e.begin_slot_capture();
    let osn = Osn::shared("1.2.3");
    crate::osn::lock(&osn).configure(Context {
        switches: Switches {
            take_part: true,
            show_scores: false,
            heard,
        },
        call: call.into(),
        grid: grid.into(),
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

/// What a job built now for `pass` of `slot` says its audio was received on.
fn heard_on(e: &Engine, pass: DecodePass, slot: u64) -> Option<HeardOn> {
    e.build_decode_job(Vec::new(), slot, pass).heard_on
}

/// `pass`'s result for `slot`, as a job built now would bring it back.
fn result(e: &Engine, decodes: Vec<modes::Decode>, pass: DecodePass, slot: u64) -> DecodeResult {
    DecodeResult {
        decodes,
        frame: vec![0.0; 180_000],
        pass,
        slot,
        epoch: e.decode_epoch,
        heard_on: heard_on(e, pass, slot),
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
        heard_on: heard_on(e, pass, SLOT),
    }
}

fn batches(osn: &OsnShared, now: u64) -> Vec<serde_json::Value> {
    let due = crate::osn::lock(osn).heard_tick(now);
    crate::osn_heard::lines(due)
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

/// ⛔ The period under way at the yes is never sent: its audio was received before it, and what its
/// early pass decoded then was never told. Nor is it as a period transmitted in. CONTROL: the next
/// period is sent, whole.
#[test]
fn the_period_in_hand_at_the_yes_is_not_sent() {
    for keyed in [false, true] {
        let (mut e, osn) = station(false);
        let early = vec![decode(A, -5, 1500.0), decode(B, -7, 900.0)];
        let r = result(&e, early, DecodePass::Early, SLOT);
        e.apply_decode_result(r);
        // The yes, 12 seconds into the period.
        crate::osn::lock(&osn).configure(Context {
            switches: Switches {
                take_part: true,
                show_scores: false,
                heard: true,
            },
            call: "KD9TAW".into(),
            grid: "EN52".into(),
            band: Some("20m".into()),
            mode: "FT8".into(),
            read_at_half: 2 * (T0 + 12),
            ..Context::default()
        });
        if keyed {
            key_a_cq(&mut e);
        }
        let all = [A, B, C].map(|m| decode(m, -9, 1200.0)).to_vec();
        let r = result(&e, all, DecodePass::Boundary, SLOT);
        e.apply_decode_result(r);
        let r = result(
            &e,
            vec![decode(D, -5, 900.0)],
            DecodePass::Boundary,
            SLOT + 1,
        );
        e.apply_decode_result(r);
        let out = batches(&osn, T0 + 120);
        assert_eq!(out.len(), 1, "CONTROL, keyed {keyed}: {out:?}");
        assert_eq!(
            out[0]["slots"],
            json!([{"t": T0 + 15, "dec": [{"df": 900, "snr": -5, "dt": 0.1, "msg": D}]}]),
            "keyed {keyed}"
        );
    }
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
    e.begin_slot_capture();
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

/// The message `plan` handed to the radio, as the heard record is told it.
fn over_text(plan: &TxPlan) -> String {
    match &plan.waveform {
        TxWaveform::Native { text, .. } => text.clone(),
        _ => panic!("premise: a native over"),
    }
}

/// The active radio with its rating entered as `watts`.
fn rated(e: &mut Engine, watts: u32) {
    e.settings.radios = vec![crate::settings::RadioProfile {
        id: e.settings.active_radio,
        rated_watts: watts,
        ..Default::default()
    }];
}

/// An over is told with its audio offset as the operator set it, not the tone Split Operation
/// moved it to, and the power the radio reports as set, as watts of the rating the operator
/// entered for the radio.
#[test]
fn an_over_is_told_with_its_offset_as_set_and_the_radios_power() {
    let (mut e, osn) = station(true);
    rated(&mut e, 50);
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
        json!([{"t": T0, "tx": true, "msg": over_text(&plan), "df": 2600, "powerW": 12.5, "powerSrc": "radio"}])
    );
}

/// The calls of an over go whole even when shaped like a six-character locator, as special-event
/// calls are: the station's own and the one it works, as the sequencer holds them, in the open or
/// in FT8's hashed brackets.
#[test]
fn the_calls_of_an_over_go_whole_even_shaped_like_a_locator() {
    type Start = fn(&mut Engine);
    let cq: Start = |e| e.start_cq(None).expect("the CQ");
    let call: Start = |e| e.call_station("RA27AA");
    for (own, start, shaped) in [
        ("RP80AB", cq, &["RP80AB"][..]),
        ("KD9TAW", call, &["RA27AA"][..]),
        ("RP80AB", call, &["RP80AB", "RA27AA"][..]),
    ] {
        let (mut e, osn) = station_as(true, own, "KO85");
        e.set_license_class("extra");
        e.set_tx_enabled(true);
        start(&mut e);
        let (slot, text) = (T0 / 15..T0 / 15 + 2)
            .find_map(|slot| {
                let plan = e.plan_tx(slot)?;
                let text = over_text(&plan);
                let wave = plan.waveform.build();
                (!e.commit_tx(&plan, wave, slot).is_empty()).then_some((slot, text))
            })
            .expect("an over keyed");
        assert!(
            shaped.iter().all(|c| text.contains(c)),
            "premise: {shaped:?} in the over {text:?}"
        );
        let out = batches(&osn, slot * 15 + 60);
        assert_eq!(out[0]["slots"][0]["t"], json!(slot * 15), "{out:?}");
        assert_eq!(out[0]["slots"][0]["msg"], json!(text), "{own} {out:?}");
    }
}

/// A standard station closing to a special-event call of a locator's shape sends that call whole
/// (`RA27AA <KD9TAW> 73`, as WSJT-X does): the call the sequencer works goes whole too.
#[test]
fn the_call_worked_goes_whole_in_the_closing_over() {
    let (mut e, osn) = station_as(true, "KD9TAW", "EN52");
    e.set_license_class("extra");
    e.set_tx_enabled(true);
    e.call_station("RA27AA");
    let mut keyed = Vec::new();
    for slot in T0 / 15..T0 / 15 + 8 {
        if let Some(plan) = e.plan_tx(slot) {
            let text = over_text(&plan);
            let wave = plan.waveform.build();
            assert!(!e.commit_tx(&plan, wave, slot).is_empty(), "keyed {text:?}");
            keyed.push((slot, text));
        } else {
            let reply = match keyed.len() {
                1 => "KD9TAW <RA27AA> -10",
                _ => "KD9TAW <RA27AA> RR73",
            };
            e.ingest_decodes_for_test(&[decode(reply, -10, 1500.0)], slot);
        }
    }
    let (slot, text) = keyed
        .iter()
        .find(|(_, t)| t.starts_with("RA27AA "))
        .unwrap_or_else(|| panic!("premise: the call goes whole in a closing over, {keyed:?}"));
    let out = batches(&osn, slot * 15 + 60);
    let sent = out
        .iter()
        .flat_map(|b| b["slots"].as_array().unwrap().iter())
        .find(|s| s["t"] == json!(slot * 15))
        .unwrap_or_else(|| panic!("the over's period, {out:?}"));
    assert_eq!(sent["msg"], json!(text), "{out:?}");
}

/// The one late answer owed to a partner the run has already left ("RA27AA <KD9TAW> RR73", sent
/// again when RA27AA repeats its roger after the contact is logged) names that partner whole,
/// whatever the DX Call box holds by then: empty, or emptied after logging as "Clear DX call and
/// grid after logging" does. The sequencer has moved on to its CQ, so the partner comes from the
/// over being sent, not from the sequencer or the box.
#[test]
fn the_late_answer_to_a_partner_left_goes_whole_with_the_dx_box_empty() {
    for clear_after_log in [false, true] {
        let (mut e, osn) = station_as(true, "KD9TAW", "EN52");
        e.set_license_class("extra");
        e.set_tx_enabled(true);
        e.set_mode("qso-run").unwrap();
        let s = T0 / 15;
        let mut keyed = Vec::new();
        for slot in s..s + 12 {
            if let Some(plan) = e.plan_tx(slot) {
                let text = over_text(&plan);
                let wave = plan.waveform.build();
                if !e.commit_tx(&plan, wave, slot).is_empty() {
                    keyed.push((slot, text));
                }
                continue;
            }
            let d = match slot - s {
                1 => vec![decode("KD9TAW <RA27AA>", -8, 1500.0)],
                3 | 7 => vec![decode("KD9TAW <RA27AA> R-09", -8, 1500.0)],
                _ => vec![],
            };
            if clear_after_log {
                // The box follows the contact, and is emptied once it is logged and gone.
                let dx = e.snapshot().qso.and_then(|q| q.dxcall);
                e.set_dx_box(dx.as_deref().unwrap_or(""), "");
            }
            e.ingest_decodes_for_test(&d, slot);
        }
        let rr73: Vec<_> = keyed
            .iter()
            .filter(|(_, t)| t == "RA27AA <KD9TAW> RR73")
            .collect();
        assert_eq!(
            rr73.len(),
            2,
            "premise: the RR73 and the late one, {keyed:?}"
        );
        let out = batches(&osn, (s + 14) * 15 + 60);
        for (slot, text) in keyed {
            let sent = out
                .iter()
                .flat_map(|b| b["slots"].as_array().unwrap().iter())
                .find(|x| x["t"] == json!(slot * 15))
                .unwrap_or_else(|| panic!("the over's period, {out:?}"));
            assert_eq!(
                sent["msg"],
                json!(text),
                "clear after log {clear_after_log}: {out:?}"
            );
        }
    }
}

/// A rating nobody entered (every radio starts at 100 W) is no figure for this radio: the radio's
/// level is not turned into watts with it, and no power is said at all. The typed Station power is
/// never said in its place: power goes only with a rating the operator entered. A radio reporting
/// zero still gives none.
#[test]
fn a_rating_nobody_entered_never_makes_the_radios_power() {
    let told = |e: &mut Engine, osn: &OsnShared| {
        key_a_cq(e);
        let out = batches(osn, T0 + 60);
        (
            out[0]["slots"][0]["powerW"].clone(),
            out[0]["slots"][0]["powerSrc"].clone(),
        )
    };
    for profile in [false, true] {
        let (mut e, osn) = station(true);
        if profile {
            rated(&mut e, 100);
        }
        e.observe_rig_power(0.25);
        assert_eq!(
            told(&mut e, &osn),
            (json!(null), json!(null)),
            "profile {profile}: no rating entered, nothing typed"
        );
        let (mut e, osn) = station(true);
        if profile {
            rated(&mut e, 100);
        }
        e.observe_rig_power(0.25);
        e.settings.station_power_w = Some(40.0);
        assert_eq!(
            told(&mut e, &osn),
            (json!(null), json!(null)),
            "profile {profile}: no rating entered, a Station power typed"
        );
    }
    // CONTROL: the rating entered, the radio's own.
    let (mut e, osn) = station(true);
    rated(&mut e, 10);
    e.observe_rig_power(0.25);
    e.settings.station_power_w = Some(40.0);
    assert_eq!(told(&mut e, &osn), (json!(2.5), json!("radio")));
    // A radio reporting zero: none, whatever was typed or entered.
    let (mut e, osn) = station(true);
    rated(&mut e, 10);
    e.observe_rig_power(0.0);
    e.settings.station_power_w = Some(40.0);
    assert_eq!(told(&mut e, &osn), (json!(null), json!(null)));
}

/// No reading from the radio: no power, even with a rating entered and a Station power typed.
/// A radio reporting zero: no power at all.
#[test]
fn without_the_radios_reading_no_power_and_at_zero_none() {
    let (mut e, osn) = station(true);
    rated(&mut e, 10);
    e.settings.station_power_w = Some(40.0);
    key_a_cq(&mut e);
    let out = batches(&osn, T0 + 60);
    assert_eq!(
        (
            &out[0]["slots"][0]["powerW"],
            &out[0]["slots"][0]["powerSrc"]
        ),
        (&json!(null), &json!(null))
    );
    let (mut e, osn) = station(true);
    e.settings.station_power_w = Some(40.0);
    e.observe_rig_power(0.0);
    let plan = key_a_cq(&mut e);
    let out = batches(&osn, T0 + 60);
    assert_eq!(
        out[0]["slots"],
        json!([{"t": T0, "tx": true, "msg": over_text(&plan), "df": e.tx_offset_hz().round() as u32}])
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

// ---- the dial a period was received on ----

/// A retune inside the band between the early pass and the full pass: the early pass heard A and
/// B at 14.074, the full pass was made from audio received across the retune. Which was heard
/// where is not known, so the period is left out: never sent at the new dial, and never with the
/// early decodes lost. The next period, received whole at the new dial, is told there.
#[test]
fn a_retune_between_the_passes_leaves_the_period_out() {
    let (mut e, osn) = station(true);
    let early = result(
        &e,
        vec![decode(A, -5, 1500.0), decode(B, -7, 900.0)],
        DecodePass::Early,
        SLOT,
    );
    e.apply_decode_result(early);
    let epoch = e.decode_epoch;
    e.set_frequency(14.080, "20m", "USB");
    assert_eq!(epoch, e.decode_epoch, "premise: a retune in the band");
    let full = result(
        &e,
        [A, B, C].iter().map(|m| decode(m, -9, 1200.0)).collect(),
        DecodePass::Boundary,
        SLOT,
    );
    e.apply_decode_result(full);
    // The next period's capture starts at the new dial.
    e.begin_slot_capture();
    let next = result(
        &e,
        vec![decode(D, -3, 700.0)],
        DecodePass::Boundary,
        SLOT + 1,
    );
    e.apply_decode_result(next);
    let out = batches(&osn, T0 + 120);
    assert_eq!(out.len(), 1, "{out:?}");
    assert_eq!(out[0]["dial"], json!(14_080_000));
    assert_eq!(
        out[0]["slots"],
        json!([{"t": T0 + 15, "dec": [{"df": 700, "snr": -3, "dt": 0.1, "msg": D}]}])
    );
}

/// A retune early in the period, before either pass was made: both passes come from audio partly
/// received at the old dial, so the period is left out, not told at the new one.
#[test]
fn a_retune_before_either_pass_leaves_the_period_out() {
    let (mut e, osn) = station(true);
    e.set_frequency(14.080, "20m", "USB");
    let early = result(&e, vec![decode(A, -5, 1500.0)], DecodePass::Early, SLOT);
    e.apply_decode_result(early);
    let full = result(&e, vec![decode(B, -9, 1200.0)], DecodePass::Boundary, SLOT);
    e.apply_decode_result(full);
    assert!(batches(&osn, T0 + 120).is_empty());
}

/// A period received whole at 14.074 whose full pass lands after a retune: it is told at 14.074,
/// the dial it was received on, with every decode of both passes.
#[test]
fn a_period_received_whole_is_told_on_its_own_dial() {
    let (mut e, osn) = station(true);
    let early = result(
        &e,
        vec![decode(A, -5, 1500.0), decode(B, -7, 900.0)],
        DecodePass::Early,
        SLOT,
    );
    e.apply_decode_result(early);
    let full = result(
        &e,
        [A, B, C].iter().map(|m| decode(m, -9, 1200.0)).collect(),
        DecodePass::Boundary,
        SLOT,
    );
    e.set_frequency(14.080, "20m", "USB");
    e.apply_decode_result(full);
    let out = batches(&osn, T0 + 120);
    assert_eq!(out.len(), 1, "{out:?}");
    assert_eq!(out[0]["dial"], json!(14_074_000));
    let msgs: Vec<&str> = out[0]["slots"][0]["dec"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["msg"].as_str().unwrap())
        .collect();
    assert_eq!(msgs, vec![A, B, C]);
}

/// A period of a quiet band: noise of a few steps of a 16-bit sound card, no station in it.
fn quiet_band() -> Vec<f32> {
    let mut x = 88_172_645_463_325_252u64;
    (0..180_000)
        .map(|_| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            ((x >> 40) as f32 / (1u64 << 23) as f32 - 1.0) * 4.0 / 32_768.0
        })
        .collect()
}

/// Through the decoder itself (the synchronous driver builds and runs the job): a period of a
/// quiet band is told as listened in at the dial it was received on.
#[test]
fn a_real_pass_is_stamped_with_its_dial() {
    let (mut e, osn) = station(true);
    e.ingest(&quiet_band(), SLOT);
    assert_eq!(
        batches(&osn, T0 + 60),
        vec![
            json!({"v": 1, "kind": "heard", "call": "KD9TAW", "me": "EN52", "app": "nexus/1.2.3",
            "src": "Nexus 1.2.3", "band": "20m", "dial": 14_074_000, "mode": "FT8",
            "slots": [{"t": T0, "dec": []}]})
        ]
    );
}

/// A full pass given digital silence decoded nothing because there was nothing: the period is left
/// out, never told as a quiet band.
#[test]
fn a_period_of_digital_silence_is_not_told() {
    let (mut e, osn) = station(true);
    e.ingest(&vec![0.0; 180_000], SLOT);
    assert!(batches(&osn, T0 + 60).is_empty());
}

/// A period with decodes is its own proof: it goes, with all of them, whatever is known of the
/// sound's source; the next one, with nothing in it, does not.
#[test]
fn a_period_with_decodes_goes_though_its_source_is_not_known() {
    let (mut e, osn) = station(true);
    let mut full = result(&e, vec![decode(A, -5, 1500.0)], DecodePass::Boundary, SLOT);
    full.heard_on.as_mut().unwrap().sound = false;
    e.apply_decode_result(full);
    let mut empty = result(&e, Vec::new(), DecodePass::Boundary, SLOT + 1);
    empty.heard_on.as_mut().unwrap().sound = false;
    e.apply_decode_result(empty);
    let out = batches(&osn, T0 + 120);
    assert_eq!(out.len(), 1, "{out:?}");
    let slots = out[0]["slots"].as_array().unwrap();
    assert_eq!(slots.len(), 1, "{slots:?}");
    assert_eq!(
        (&slots[0]["t"], &slots[0]["dec"][0]["msg"]),
        (&json!(T0), &json!(A))
    );
}

// ---- a carrier with no message: Tune, the tuner's tune-up ----

/// The current FT8 period's start, in seconds, on the clock the engine numbers periods on.
fn period_now(e: &Engine) -> u64 {
    (e.osn_now_ms() / 15_000.0) as u64 * 15
}

/// A period the Tune carrier went up in is told as transmitting, never as listened in: its full
/// pass, folded while the carrier is up, does not make it a quiet period.
#[test]
fn a_period_with_the_tune_carrier_is_transmitting() {
    let (mut e, osn) = station(true);
    let t = period_now(&e);
    e.set_tune(true);
    assert!(e.tuning(), "premise: the carrier is up");
    let full = result(&e, Vec::new(), DecodePass::Boundary, t / 15 + 1);
    e.apply_decode_result(full);
    let out = batches(&osn, t + 60);
    assert_eq!(out.len(), 1, "{out:?}");
    assert_eq!(out[0]["slots"][0], json!({"t": t, "tx": true}));
    e.set_tune(false);
}

/// A carrier across several periods: every period it touched is transmitting, told as it ends.
#[test]
fn every_period_a_carrier_touched_is_transmitting() {
    let (mut e, osn) = station(true);
    e.osn_heard_carrier((T0 * 1000 + 5_000) as f64, (T0 * 1000 + 31_000) as f64);
    // Handed to the record at the next fold.
    let full = result(&e, Vec::new(), DecodePass::Boundary, SLOT);
    e.apply_decode_result(full);
    let out = batches(&osn, T0 + 120);
    assert_eq!(
        out[0]["slots"],
        json!([{"t": T0, "tx": true}, {"t": T0 + 15, "tx": true}, {"t": T0 + 30, "tx": true}])
    );
}

/// The tune carrier, up and down again: the period it ended in is transmitting too, though its
/// full pass comes after it ended.
#[test]
fn the_period_a_tune_ended_in_is_transmitting() {
    let (mut e, osn) = station(true);
    let t = period_now(&e);
    e.set_tune(true);
    e.set_tune(false);
    let end = period_now(&e);
    let full = result(&e, Vec::new(), DecodePass::Boundary, end / 15 + 1);
    e.apply_decode_result(full);
    let out = batches(&osn, end + 60);
    let slots = out[0]["slots"].as_array().unwrap();
    assert!(
        slots.iter().all(|s| s.get("dec").is_none()),
        "never listened in: {slots:?}"
    );
    assert_eq!(slots[0], json!({"t": t, "tx": true}));
    assert_eq!(slots.last().unwrap(), &json!({"t": end, "tx": true}));
}

/// The radio's own tuner keyed it for a tune-up: the period it began in is transmitting.
#[test]
fn a_tune_up_by_the_radios_tuner_is_transmitting() {
    let (mut e, osn) = station(true);
    let t = period_now(&e);
    e.note_atu_tune_started();
    let full = result(&e, Vec::new(), DecodePass::Boundary, t / 15 + 1);
    e.apply_decode_result(full);
    let out = batches(&osn, t + 120);
    assert_eq!(out[0]["slots"][0], json!({"t": t, "tx": true}));
}

/// A program on Nexus's TCI server tuning, its carrier cut off (its connection ended, a transmit
/// gate went down, a stop): every period the carrier touched is transmitting, to the one it ended
/// in, as when the operator's own Tune ends.
#[test]
fn a_programs_tune_cut_off_is_transmitting_to_its_end() {
    let (mut e, osn) = station(true);
    e.set_license_class("extra");
    e.set_operating_mode("digital", false);
    e.set_frequency(14.074, "20m", "USB");
    e.begin_slot_capture();
    e.settings.tci_server_tx = true;
    e.set_tx_enabled_by_operator(true);
    assert!(
        e.tci_tune_on(1).is_ok(),
        "premise: the program's carrier is up"
    );
    assert!(e.tuning(), "premise: the program's carrier is up");
    // It has been up for half a minute.
    let t = period_now(&e);
    e.osn_tune_from_ms = Some(((t - 30) * 1000) as f64 + 1.0);
    e.tci_disconnected(1);
    assert!(!e.tuning(), "premise: cut off");
    let end = period_now(&e);
    let full = result(&e, Vec::new(), DecodePass::Boundary, end / 15 + 1);
    e.apply_decode_result(full);
    let out = batches(&osn, end + 60);
    assert_eq!(out.len(), 1, "{out:?}");
    let slots = out[0]["slots"].as_array().unwrap();
    assert!(
        slots.iter().all(|s| s.get("dec").is_none()),
        "never listened in: {slots:?}"
    );
    for p in [t - 30, t - 15, end] {
        assert!(
            slots.contains(&json!({"t": p, "tx": true})),
            "period {p} is transmitting: {slots:?}"
        );
    }
}

/// A carrier marked while nothing else is told is handed to the record with the next over, not
/// only the next fold.
#[test]
fn a_carrier_reaches_the_record_with_the_next_over() {
    let (mut e, osn) = station(true);
    e.set_tune(true);
    e.set_tune(false);
    let t = period_now(&e);
    key_a_cq(&mut e);
    let out = batches(&osn, t + 60);
    assert_eq!(out.len(), 1, "{out:?}");
    assert!(
        out[0]["slots"]
            .as_array()
            .unwrap()
            .contains(&json!({"t": t, "tx": true})),
        "{out:?}"
    );
}

/// ⛔ Stop TX, Tune on and off and the tuner's tune-up never wait on the trial's lock: another
/// thread holds it throughout, and each returns while it is still held. What they mark reaches
/// the record afterwards, at the next fold.
#[test]
fn stop_tx_tune_and_the_tuners_tune_up_never_wait_on_the_trials_lock() {
    use std::sync::mpsc;
    use std::time::{Duration, Instant};
    let (mut e, osn) = station(true);
    let held = osn.clone();
    let (locked_tx, locked_rx) = mpsc::channel();
    let (done_tx, done_rx) = mpsc::channel::<()>();
    // Holds the lock until the engine is done, or 3 s: a path that waits on it gets it only then.
    let holder = std::thread::spawn(move || {
        let _held = crate::osn::lock(&held);
        locked_tx.send(()).unwrap();
        done_rx.recv_timeout(Duration::from_secs(3)).is_ok()
    });
    locked_rx.recv().unwrap();
    let started = Instant::now();
    e.set_tune(true);
    e.set_tune(false);
    e.set_tune(true);
    assert!(e.tuning(), "premise: a carrier up for Stop TX");
    e.halt_tx();
    e.note_atu_tune_started();
    let took = started.elapsed();
    let _ = done_tx.send(());
    assert!(
        holder.join().unwrap(),
        "a stop or tune path waited on the trial's lock ({took:?})"
    );
    assert!(!e.tuning(), "Stop TX dropped the carrier");
    let t = period_now(&e);
    let full = result(&e, Vec::new(), DecodePass::Boundary, t / 15 + 1);
    e.apply_decode_result(full);
    let out = batches(&osn, t + 60);
    assert!(
        out.iter()
            .flat_map(|b| b["slots"].as_array().unwrap())
            .any(|s| s == &json!({"t": t, "tx": true})),
        "{out:?}"
    );
}

/// Stop TX with a carrier up, timed: with another thread holding the trial's lock the whole time,
/// and with the lock free, it takes what it takes with no trial at all. Printed; held to a bound
/// far below any hold.
#[test]
fn stop_tx_in_a_tune_takes_what_it_took_before_the_trial() {
    use std::sync::mpsc;
    use std::time::{Duration, Instant};
    const RUNS: u32 = 300;
    let halts = |e: &mut Engine| {
        let mut took = Duration::ZERO;
        for _ in 0..RUNS {
            e.set_tune(true);
            let started = Instant::now();
            e.halt_tx();
            took += started.elapsed();
        }
        took / RUNS
    };
    let (mut none, _osn) = station(true);
    none.osn = None;
    let _ = halts(&mut none);
    let before = halts(&mut none);
    // The lock free: each carrier is told at once under it.
    let (mut free, _free_osn) = station(true);
    let _ = halts(&mut free);
    let uncontended = halts(&mut free);
    let (mut e, osn) = station(true);
    let held = osn.clone();
    let (locked_tx, locked_rx) = mpsc::channel();
    let (done_tx, done_rx) = mpsc::channel::<()>();
    let holder = std::thread::spawn(move || {
        let _held = crate::osn::lock(&held);
        locked_tx.send(()).unwrap();
        done_rx.recv_timeout(Duration::from_secs(10)).is_ok()
    });
    locked_rx.recv().unwrap();
    let contended = halts(&mut e);
    let _ = done_tx.send(());
    assert!(holder.join().unwrap(), "Stop TX waited on the trial's lock");
    println!(
        "Stop TX in a tune: no trial {before:?}, trial's lock free {uncontended:?}, held {contended:?}"
    );
    assert!(
        contended <= before + Duration::from_millis(1),
        "no trial {before:?}, lock held {contended:?}"
    );
    assert!(
        uncontended <= before + Duration::from_millis(1),
        "no trial {before:?}, lock free {uncontended:?}"
    );
}

/// The keying paths leave the same state with no trial, with heard records off and with them on:
/// Tune on and off, Stop TX in a tune, the tuner's tune-up and a keyed CQ, 300 rounds each.
#[test]
fn keying_is_the_same_with_no_trial_heard_off_and_heard_on() {
    let snap = |e: &Engine| {
        (
            e.tuning,
            e.tx_enabled,
            e.slot_tx_abort,
            e.manual_ptt,
            e.broker_ptt,
            e.tx_stop_hold,
            e.immediate_tx,
            e.tx_gate_gen,
        )
    };
    let run = |heard: Option<bool>| {
        let (mut e, _osn) = station(heard.unwrap_or(false));
        if heard.is_none() {
            e.osn = None;
        }
        let mut states = Vec::new();
        for _ in 0..300 {
            e.set_tune(true);
            states.push(snap(&e));
            e.set_tune(false);
            states.push(snap(&e));
            e.set_tune(true);
            e.halt_tx();
            states.push(snap(&e));
            e.note_atu_tune_started();
            states.push(snap(&e));
        }
        for k in 0..300u64 {
            e.set_tx_enabled(true);
            e.broadcast("CQ KD9TAW EN52");
            let plan = e.plan_tx(T0 / 15 + 2 * k).expect("the CQ");
            let wave = plan.waveform.build();
            let keyed = !e.commit_tx(&plan, wave, T0 / 15 + 2 * k).is_empty();
            states.push((
                keyed,
                e.tx_enabled,
                e.slot_tx_abort,
                false,
                false,
                false,
                false,
                0,
            ));
        }
        states
    };
    let (none, off, on) = (run(None), run(Some(false)), run(Some(true)));
    assert_eq!(none.len(), 1_500);
    assert_eq!(none, off, "no trial vs heard off");
    assert_eq!(off, on, "heard off vs heard on");
}

// ---- the power an over is told with ----

/// After a switch to another radio, the level the last radio reported is not this radio's: until
/// this one reports its own, no power is said, whatever Station power is typed. CONTROL: once it reports,
/// its own level times its own rating.
#[test]
fn after_a_switch_the_last_radios_level_is_never_this_radios_power() {
    let switched = |typed: Option<f64>, own: Option<f32>| {
        let (mut e, osn) = station(true);
        e.observe_rig_power(0.5); // the radio switched away from
        let b = e.add_radio();
        e.settings
            .radios
            .iter_mut()
            .find(|p| p.id == b)
            .unwrap()
            .rated_watts = 10;
        e.set_active_radio(b);
        assert_eq!(e.settings.active_radio, b, "premise: switched");
        e.set_frequency(14.074, "20m", "USB");
        e.begin_slot_capture();
        e.settings.station_power_w = typed;
        if let Some(level) = own {
            e.observe_rig_power(level);
        }
        key_a_cq(&mut e);
        let out = batches(&osn, T0 + 60);
        (
            out[0]["slots"][0]["powerW"].clone(),
            out[0]["slots"][0]["powerSrc"].clone(),
        )
    };
    assert_eq!(switched(Some(40.0), None), (json!(null), json!(null)));
    assert_eq!(switched(None, None), (json!(null), json!(null)));
    assert_eq!(
        switched(Some(40.0), Some(0.25)),
        (json!(2.5), json!("radio")),
        "CONTROL: the radio's own level"
    );
}

/// A rating field emptied (it saves 0) is no rating: no power is said, and the typed Station power
/// is not said in its place.
#[test]
fn a_cleared_rating_sends_no_power() {
    let (mut e, osn) = station(true);
    rated(&mut e, 0);
    e.observe_rig_power(0.5);
    e.settings.station_power_w = Some(40.0);
    key_a_cq(&mut e);
    let out = batches(&osn, T0 + 60);
    assert_eq!(
        (
            &out[0]["slots"][0]["powerW"],
            &out[0]["slots"][0]["powerSrc"]
        ),
        (&json!(null), &json!(null))
    );
}

/// The power an over is told with, the radio reporting a quarter of its rating, on a station
/// whose one radio is `profile`.
fn power_told_with(
    profile: crate::settings::RadioProfile,
) -> (serde_json::Value, serde_json::Value) {
    let (mut e, osn) = station(true);
    e.settings.radios = vec![crate::settings::RadioProfile {
        id: e.settings.active_radio,
        ..profile
    }];
    e.observe_rig_power(0.25);
    e.settings.station_power_w = Some(40.0);
    key_a_cq(&mut e);
    let out = batches(&osn, T0 + 60);
    (
        out[0]["slots"][0]["powerW"].clone(),
        out[0]["slots"][0]["powerSrc"].clone(),
    )
}

/// A rating of 100 W the operator typed is a rating entered, though it is the figure the field
/// shows before anyone touches it: the radio's level goes as watts of it. Untouched, the same
/// 100 is no rating, and nothing is said.
#[test]
fn a_typed_100_w_rating_is_entered_and_an_untouched_one_is_not() {
    let typed = crate::settings::RadioProfile {
        rated_watts: 100,
        rated_watts_typed: true,
        ..Default::default()
    };
    assert_eq!(power_told_with(typed), (json!(25.0), json!("radio")));
    let untouched = crate::settings::RadioProfile {
        rated_watts: 100,
        ..Default::default()
    };
    assert_eq!(power_told_with(untouched), (json!(null), json!(null)));
    // A typed mark on an emptied field is still no rating.
    let emptied = crate::settings::RadioProfile {
        rated_watts: 0,
        rated_watts_typed: true,
        ..Default::default()
    };
    assert_eq!(power_told_with(emptied), (json!(null), json!(null)));
}

/// A radio stored before the typed mark existed (an existing install, or an old backup
/// restored) loads without it: its 100 W keeps reading as not entered, and any other rating it
/// carries keeps reading as entered, exactly as before.
#[test]
fn a_radio_stored_before_the_typed_mark_keeps_its_old_reading() {
    let stored = |watts: u32| {
        let mut v = serde_json::to_value(crate::settings::RadioProfile {
            rated_watts: watts,
            rated_watts_typed: true,
            ..Default::default()
        })
        .unwrap();
        let obj = v.as_object_mut().unwrap();
        assert!(
            obj.remove("ratedWattsTyped").is_some(),
            "the mark's stored name, so removing it is a file that predates it"
        );
        assert_eq!(obj["ratedWatts"], json!(watts));
        serde_json::from_value::<crate::settings::RadioProfile>(v).unwrap()
    };
    let old_100 = stored(100);
    assert!(!old_100.rated_watts_typed);
    assert_eq!(power_told_with(old_100), (json!(null), json!(null)));
    assert_eq!(power_told_with(stored(10)), (json!(2.5), json!("radio")));
}

/// With nothing folded and nothing keyed (no decoder running), Tune pressed again and
/// again holds no more than [`OSN_CARRIERS_HELD`] carriers for the record, and the latest is
/// still handed over at the next fold.
#[test]
fn the_carriers_held_for_the_record_are_bounded() {
    let (mut e, osn) = station(true);
    for _ in 0..1_000 {
        e.set_tune(true);
        e.set_tune(false);
    }
    assert!(
        e.osn_carriers.len() <= OSN_CARRIERS_HELD,
        "{} held",
        e.osn_carriers.len()
    );
    let t = period_now(&e);
    let full = result(&e, Vec::new(), DecodePass::Boundary, t / 15 + 1);
    e.apply_decode_result(full);
    assert!(e.osn_carriers.is_empty(), "handed over at the fold");
    let out = batches(&osn, t + 60);
    assert!(
        out.iter()
            .flat_map(|b| b["slots"].as_array().unwrap())
            .any(|s| s == &json!({"t": t, "tx": true})),
        "{out:?}"
    );
}

/// The radio loop reads the level from the radio it is connected to with no engine lock held, so
/// a local switch can land between the read and its observe. The reading is stamped with the
/// radio it was read from, not the radio active when it is applied: the last radio's level never
/// becomes this radio's power. A reading from no known radio is no reading. CONTROL: this radio's
/// own reading, applied the same way, is its power.
#[test]
fn a_reading_of_the_last_radio_applied_after_the_switch_is_never_this_radios_power() {
    let switched = |read_from: fn(u32, u32) -> Option<u32>| {
        let (mut e, osn) = station(true);
        let a = e.settings.active_radio;
        let b = e.add_radio();
        e.settings
            .radios
            .iter_mut()
            .find(|p| p.id == b)
            .unwrap()
            .rated_watts = 10;
        // Read from `a`; the operator switches to `b` before the loop applies it.
        e.set_active_radio(b);
        assert_eq!(e.settings.active_radio, b, "premise: switched");
        e.set_frequency(14.074, "20m", "USB");
        e.begin_slot_capture();
        e.settings.station_power_w = Some(40.0);
        e.observe_rig_power_read_from(0.5, read_from(a, b));
        key_a_cq(&mut e);
        let out = batches(&osn, T0 + 60);
        (
            out[0]["slots"][0]["powerW"].clone(),
            out[0]["slots"][0]["powerSrc"].clone(),
        )
    };
    assert_eq!(
        switched(|a, _| Some(a)),
        (json!(null), json!(null)),
        "the last radio's level, applied after the switch"
    );
    assert_eq!(switched(|_, _| None), (json!(null), json!(null)));
    assert_eq!(
        switched(|_, b| Some(b)),
        (json!(5.0), json!("radio")),
        "CONTROL: this radio's own level"
    );
}

/// The Tune carrier, or the radio's tuner's tune-up, coming up after the period's full pass has
/// folded and before the period ends: that period is transmitting, even when the record's tick
/// runs before any further fold.
#[test]
fn a_carrier_after_the_periods_fold_makes_it_transmitting() {
    for tuner in [false, true] {
        let (mut e, osn) = station(true);
        let t = period_now(&e);
        let full = result(
            &e,
            vec![decode(A, -5, 1500.0)],
            DecodePass::Boundary,
            t / 15 + 1,
        );
        e.apply_decode_result(full);
        if tuner {
            e.note_atu_tune_started();
        } else {
            e.set_tune(true);
        }
        let out = batches(&osn, t + 15);
        e.set_tune(false);
        assert_eq!(out.len(), 1, "tuner {tuner}: {out:?}");
        assert_eq!(
            out[0]["slots"][0],
            json!({"t": t, "tx": true}),
            "tuner {tuner}"
        );
    }
}

/// While another thread holds the trial's lock, carriers wait for it, at most
/// [`OSN_CARRIERS_HELD`]; each one past that drops the oldest and is counted, and the count goes
/// with the hand-over (one log line, not one a drop).
#[test]
fn carriers_dropped_while_the_lock_is_held_are_counted_and_logged_once() {
    use std::sync::mpsc;
    use std::time::Duration;
    let (mut e, osn) = station(true);
    let held = osn.clone();
    let (locked_tx, locked_rx) = mpsc::channel();
    let (done_tx, done_rx) = mpsc::channel::<()>();
    let holder = std::thread::spawn(move || {
        let _held = crate::osn::lock(&held);
        locked_tx.send(()).unwrap();
        let _ = done_rx.recv_timeout(Duration::from_secs(10));
    });
    locked_rx.recv().unwrap();
    for _ in 0..100 {
        e.set_tune(true);
        e.set_tune(false);
    }
    let _ = done_tx.send(());
    holder.join().unwrap();
    assert_eq!(e.osn_carriers.len(), OSN_CARRIERS_HELD);
    assert_eq!(
        e.osn_carriers_dropped,
        200 - OSN_CARRIERS_HELD,
        "every drop counted"
    );
    let t = period_now(&e);
    let full = result(&e, Vec::new(), DecodePass::Boundary, t / 15 + 1);
    e.apply_decode_result(full);
    assert!(e.osn_carriers.is_empty(), "handed over at the fold");
    assert_eq!(e.osn_carriers_dropped, 0, "logged with the hand-over");
}

fn context_at(at: u64, heard: bool) -> Context {
    Context {
        switches: Switches {
            take_part: true,
            show_scores: false,
            heard,
        },
        call: "KD9TAW".into(),
        grid: "EN52".into(),
        band: Some("20m".into()),
        mode: "FT8".into(),
        read_at_half: at,
        ..Context::default()
    }
}

/// The computer's clock an hour fast when sharing began, then set right: the next period, begun
/// well after the yes, is sent, and the one in hand as the clock was set right is not.
#[test]
fn after_the_clock_is_set_back_sharing_goes_on() {
    let (mut e, osn) = station(false);
    crate::osn::lock(&osn).configure(context_at(2 * (T0 + 3600), true));
    // Set right; the shell reads the context again, every second, on the right clock.
    crate::osn::lock(&osn).configure(context_at(2 * T0, true));
    let r = result(
        &e,
        vec![decode(A, -5, 1500.0)],
        DecodePass::Boundary,
        SLOT + 1,
    );
    e.apply_decode_result(r);
    assert_eq!(
        batches(&osn, T0 + 120).len(),
        1,
        "nothing is sent for the hour"
    );
}

// ---- an empty period only where Nexus was really listening for FT8 or FT4 ----

/// What the record sends of two periods, the first with nothing decoded in it and the second with
/// one decode, after `act` was done before both.
fn told_after(act: impl Fn(&mut Engine)) -> Vec<serde_json::Value> {
    let (mut e, osn) = station(true);
    act(&mut e);
    assert_eq!(e.tier(), Tier::Ft8, "premise: still decoding FT8");
    e.begin_slot_capture();
    let quiet = result(&e, Vec::new(), DecodePass::Boundary, SLOT);
    e.apply_decode_result(quiet);
    let full = result(
        &e,
        vec![decode(A, -5, 1500.0)],
        DecodePass::Boundary,
        SLOT + 1,
    );
    e.apply_decode_result(full);
    batches(&osn, T0 + 120)
        .iter()
        .flat_map(|b| b["slots"].as_array().unwrap().clone())
        .collect()
}

fn the_decode_alone() -> Vec<serde_json::Value> {
    vec![json!({"t": T0 + 15, "dec": [{"df": 1500, "snr": -5, "dt": 0.1, "msg": A}]})]
}

fn both_periods() -> Vec<serde_json::Value> {
    let mut both = vec![json!({"t": T0, "dec": []})];
    both.extend(the_decode_alone());
    both
}

/// Works `class`'s bird, on 435.640 MHz down.
fn on_a_bird(e: &mut Engine, class: tempo_core::doppler::DownlinkClass) {
    let t = tempo_core::doppler::Transponder::channel(145_850_000, 435_640_000);
    e.set_sat_transponder(Some(("a bird".into(), 0, t)));
    e.sat_tune_nominal(class, 1_000_000);
}

/// THE FT8 DECODER RUNS ON UNDER EVERY OTHER SCREEN, at the dial that screen put the radio on.
/// Nothing decoded there says nothing about FT8 on the band: the period is left out. One with a
/// decode in it goes. CONTROL: the FT screen's own periods all go, with a linear bird held too.
#[test]
fn an_empty_period_of_another_screen_is_not_told() {
    use tempo_core::doppler::DownlinkClass;
    type Act = fn(&mut Engine);
    let others: [(&str, Act); 13] = [
        ("Phone", |e| e.set_operating_mode("phone", true)),
        ("Phone, the dial kept", |e| {
            e.set_operating_mode("phone", false)
        }),
        ("CW", |e| e.set_operating_mode("cw", true)),
        ("RTTY", |e| e.set_operating_mode("rtty", true)),
        ("PSK", |e| e.set_operating_mode("keyboard", true)),
        ("JTTY", |e| e.set_operating_mode("jtty", true)),
        ("SSTV", |e| e.sstv_tune(14.230, "20m", "USB")),
        ("SSTV, the ISS downlink", |e| {
            e.tune_channel(145.800, "2m", "FM")
        }),
        ("APRS", |e| e.aprs_tune(144.390).unwrap()),
        ("a repeater", |e| {
            e.repeater_tune(146.940, "minus", 0, 0.0).unwrap()
        }),
        ("Satellites, an FM bird", |e| {
            on_a_bird(e, DownlinkClass::Fm);
            e.set_sat_screen_shown(None);
        }),
        ("Satellites, a linear bird", |e| {
            on_a_bird(e, DownlinkClass::Usb);
            e.set_sat_screen_shown(None);
        }),
        ("Satellites, a linear bird, plain SSB", |e| {
            e.settings.data_modes_plain_ssb = true;
            on_a_bird(e, DownlinkClass::Usb);
            e.set_sat_screen_shown(None);
        }),
    ];
    let mut wrong = Vec::new();
    for (screen, act) in others {
        let told = told_after(act);
        if told != the_decode_alone() {
            wrong.push(format!("{screen}: {told:?}"));
        }
    }
    let ft: [(&str, Act); 5] = [
        ("FT8", |_| {}),
        ("back in FT8 from Phone", |e| {
            e.set_operating_mode("phone", true);
            e.set_operating_mode("digital", true);
        }),
        ("the Satellites screen, no bird held", |e| {
            e.set_sat_screen_shown(None)
        }),
        ("a linear bird on the FT screen", |e| {
            on_a_bird(e, DownlinkClass::Usb);
            e.set_operating_mode("digital", false);
        }),
        ("FT8 off the usual dial", |e| {
            e.set_frequency(14.090, "20m", "USB")
        }),
    ];
    for (screen, act) in ft {
        let told = told_after(act);
        if told != both_periods() {
            wrong.push(format!("CONTROL {screen}: {told:?}"));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// A period begun on another screen is left out too when it is empty, though the FT screen was
/// opened before it ended and the dial never moved; the next one goes.
#[test]
fn a_period_begun_on_another_screen_is_not_told_empty() {
    let (mut e, osn) = station(true);
    e.set_operating_mode("cw", false);
    e.begin_slot_capture();
    e.set_operating_mode("digital", false);
    let quiet = result(&e, Vec::new(), DecodePass::Boundary, SLOT);
    e.apply_decode_result(quiet);
    e.begin_slot_capture();
    let quiet = result(&e, Vec::new(), DecodePass::Boundary, SLOT + 1);
    e.apply_decode_result(quiet);
    let out = batches(&osn, T0 + 120);
    assert_eq!(out.len(), 1, "{out:?}");
    assert_eq!(out[0]["slots"], json!([{"t": T0 + 15, "dec": []}]));
}

/// With Single decode on Nexus searches 25 Hz either side of the receive mark: nothing found there
/// is not a quiet band.
#[test]
fn an_empty_period_under_single_decode_is_not_told() {
    let told = told_after(|e| e.settings.single_decode = true);
    assert_eq!(told, the_decode_alone());
}

/// WSJT-X IS THE SOURCE THE OPERATOR CHOSE AND ITS PORT WAS TAKEN AT START, so Nexus decodes by
/// itself, from a sound input that may not be the radio's: an empty period is not told. CONTROL:
/// the operator picks Nexus's own decoder, and they are.
#[test]
fn an_empty_period_while_the_chosen_source_could_not_be_opened_is_not_told() {
    let holder = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    let taken = holder.local_addr().unwrap().to_string();
    // As the app starts it: the choice is in the settings, the engine opens on its own decoder.
    let start = |e: &mut Engine| {
        e.settings.companion_addr = taken.clone();
        e.settings.source = SourceKind::Companion;
        assert!(e.set_source(SourceKind::Companion).is_err(), "premise");
        assert_eq!(e.source_kind(), SourceKind::Native, "premise");
    };
    assert_eq!(told_after(start), the_decode_alone());
    let own = told_after(|e| {
        start(e);
        e.set_source(SourceKind::Native).unwrap();
    });
    assert_eq!(own, both_periods(), "CONTROL");
}

/// The same start, as the operator sees it: the screen says which address could not be opened and
/// that another program had it, a settings save does not forget the choice, and opening it (the
/// port free again) or picking Nexus's own decoder ends it.
#[test]
fn a_chosen_source_that_could_not_be_opened_is_said_and_stays_the_choice() {
    let holder = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    let taken = holder.local_addr().unwrap().to_string();
    let mut e = Engine::with_settings(Settings {
        companion_addr: taken.clone(),
        source: SourceKind::Companion,
        ..Settings::default()
    });
    assert_eq!(e.snapshot().radio.companion_not_opened, None);
    assert!(e.set_source(SourceKind::Companion).is_err(), "premise");
    let said = e.snapshot().radio.companion_not_opened.expect("said");
    assert_eq!((said.addr, said.in_use), (taken, true));
    let mut st = e.settings().clone();
    st.source = SourceKind::Native;
    e.apply_settings(st);
    assert_eq!(e.settings().source, SourceKind::Companion);
    assert_eq!(e.source_kind(), SourceKind::Native, "still Nexus's own");
    drop(holder);
    e.set_source(SourceKind::Companion).unwrap();
    assert_eq!(e.snapshot().radio.companion_not_opened, None);
    e.set_source(SourceKind::Native).unwrap();
    assert_eq!(e.settings().source, SourceKind::Native);
    // CONTROL: a switch to WSJT-X that fails while Nexus's own decoder is the choice is refused to
    // the operator's face (the caller's error) and changes nothing.
    e.settings.companion_addr = "not an address".into();
    assert!(e.set_source(SourceKind::Companion).is_err());
    assert_eq!(e.snapshot().radio.companion_not_opened, None);
    assert_eq!(e.settings().source, SourceKind::Native);
}

/// ORDINARY FT8 AND FT4, whatever is set: every empty period goes as it always did, byte for byte.
#[test]
fn every_empty_period_of_ordinary_operation_goes() {
    use crate::settings::{DecoderStyle, SpecialOp, SplitMode};
    let mut x = 0x9E37_79B9_7F4A_7C15u64;
    let mut n = |m: u64| {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        (x >> 33) % m
    };
    let bands = [
        (14.074, "20m"),
        (7.074, "40m"),
        (5.357, "60m"),
        (50.313, "6m"),
        (144.174, "2m"),
    ];
    let ft4 = [(14.080, "20m"), (7.0475, "40m"), (3.575, "80m")];
    for run in 0..300 {
        let (mut e, osn) = station(true);
        let four = n(3) == 0;
        let (dial, band) = if four {
            ft4[n(3) as usize]
        } else {
            bands[n(5) as usize]
        };
        if four {
            e.set_tier(Tier::Ft4);
        }
        let mut st = e.settings().clone();
        st.ft8_decoder = [DecoderStyle::Jtdx, DecoderStyle::Standard][n(2) as usize];
        st.decode_depth = 1 + n(3) as u8;
        st.decode_flow_hz = [0, 200, 600][n(3) as usize];
        st.decode_fhigh_hz = [2_900, 4_000, 5_000][n(3) as usize];
        st.special_op = [SpecialOp::None, SpecialOp::Hound][n(2) as usize];
        st.split_mode = [SplitMode::None, SplitMode::Rig, SplitMode::FakeIt][n(3) as usize];
        st.data_modes_plain_ssb = n(2) == 0;
        st.ap_decode = n(2) == 0;
        st.companion_addr = format!("127.0.0.1:{}", n(60_000));
        st.phone_mode = ["ssb", "fm"][n(2) as usize].into();
        e.apply_settings(st);
        let offset = n(1_000) as f64 / 1e6;
        e.set_frequency(dial + offset, band, ["USB", "LSB"][n(2) as usize]);
        e.set_rx_offset(300.0 + n(2_400) as f32);
        e.begin_slot_capture();
        let halves = if four { 15 } else { 30 };
        let slot = 2 * T0 / halves + 1;
        for p in 0..3 {
            let quiet = result(&e, Vec::new(), DecodePass::Boundary, slot + p);
            e.apply_decode_result(quiet);
        }
        let lines = crate::osn_heard::lines(crate::osn::lock(&osn).heard_tick(T0 + 120));
        let t = if four {
            [
                format!("{T0}"),
                format!("{}.5", T0 + 7),
                format!("{}", T0 + 15),
            ]
        } else {
            [T0, T0 + 15, T0 + 30].map(|t| t.to_string())
        };
        let want = format!(
            r#""band":"{band}","dial":{},"mode":"{}","slots":[{{"t":{},"dec":[]}},{{"t":{},"dec":[]}},{{"t":{},"dec":[]}}]}}"#,
            dial_hz(dial + offset),
            if four { "FT4" } else { "FT8" },
            t[0],
            t[1],
            t[2],
        );
        assert_eq!(lines.len(), 1, "run {run}: {lines:?}");
        assert!(
            lines[0].ends_with(&want),
            "run {run}: {} not {want}",
            lines[0]
        );
    }
}
