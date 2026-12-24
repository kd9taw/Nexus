//! The calls over the waterfall are the whole period's: what a period's second decode pass finds
//! adds to and corrects what its first pass showed, and the next period starts afresh
//! ([`Engine::show_decodes`], `AppSnapshot::earlier_decodes`).

use super::*;
use crate::settings::{DecoderStyle, JtdxPreset};

fn station(tier: Tier) -> Engine {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.set_tier(tier);
    e.set_frequency(14.074, "20m", "USB");
    e
}

fn decode(message: &str, freq: f32, dt: f32) -> modes::Decode {
    modes::Decode {
        message: message.into(),
        sync: 10.0,
        snr: -8,
        dt,
        freq,
        nap: 0,
        qual: 1.0,
        rv: None,
        raw: None,
        unchecked: false,
        mode: Some(modes::ModeKind::Ft8),
    }
}

/// `pass` finds `d` while it runs.
fn find(e: &mut Engine, d: modes::Decode, pass: DecodePass, slot: u64) {
    let epoch = e.decode_epoch;
    e.apply_streamed_decode(StreamedDecode {
        decode: d,
        pass,
        slot,
        epoch,
        heard_on: None,
    });
}

/// `pass` ends with `decodes`.
fn end(e: &mut Engine, decodes: Vec<modes::Decode>, pass: DecodePass, slot: u64) {
    let result = DecodeResult {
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
    };
    e.apply_decode_result(result);
}

/// The senders the snapshot gives the waterfall, sorted.
fn calls(e: &Engine) -> Vec<String> {
    let s = e.snapshot();
    let mut calls: Vec<String> = s
        .recent_decodes
        .iter()
        .chain(&s.earlier_decodes)
        .filter(|r| !r.mine)
        .filter_map(|r| r.from.clone())
        .collect();
    calls.sort();
    calls
}

const EARLY: DecodePass = DecodePass::Early;
const FULL: DecodePass = DecodePass::Boundary;

/// The first pass of period 4 shows K1ABC and W2XYZ.
fn after_the_first_pass() -> Engine {
    let mut e = station(Tier::Ft8);
    let found = [
        decode("CQ K1ABC FN31", 700.0, 0.1),
        decode("CQ W2XYZ FN20", 1500.0, 0.2),
    ];
    for d in found.clone() {
        find(&mut e, d, EARLY, 4);
    }
    end(&mut e, found.to_vec(), EARLY, 4);
    assert_eq!(calls(&e), ["K1ABC", "W2XYZ"], "premise: the first pass");
    e
}

#[test]
fn the_second_pass_adds_to_the_first_ones_calls() {
    let mut e = after_the_first_pass();
    let new = decode("CQ N3QQ FM19", 2100.0, 0.0);
    find(&mut e, new.clone(), FULL, 4);
    assert_eq!(calls(&e), ["K1ABC", "N3QQ", "W2XYZ"], "at its first find");
    let whole = vec![
        decode("CQ K1ABC FN31", 700.0, 0.1),
        decode("CQ W2XYZ FN20", 1500.0, 0.2),
        new,
        decode("CQ K4ZZ EM73", 2500.0, 0.0),
    ];
    end(&mut e, whole, FULL, 4);
    assert_eq!(calls(&e), ["K1ABC", "K4ZZ", "N3QQ", "W2XYZ"], "at its end");
    // Band Activity, the alerts and the loggers still get each decode once, as the pass's own.
    let shown: Vec<_> = e.last_decodes().iter().map(|d| d.freq).collect();
    assert_eq!(shown, [2100.0, 2500.0]);
}

#[test]
fn a_second_pass_with_nothing_new_leaves_the_first_ones_calls() {
    let mut e = after_the_first_pass();
    end(&mut e, vec![], FULL, 4);
    assert_eq!(calls(&e), ["K1ABC", "W2XYZ"]);
}

#[test]
fn a_call_the_second_pass_reads_differently_is_replaced_not_doubled() {
    // Another call at the same place and time is the same signal, read again.
    let mut e = after_the_first_pass();
    find(&mut e, decode("CQ K1ABD FN31", 701.0, 0.12), FULL, 4);
    assert_eq!(calls(&e), ["K1ABD", "W2XYZ"], "another call");
    // The same station with another text stands once.
    let mut e = after_the_first_pass();
    find(&mut e, decode("CQ DX K1ABC FN31", 702.0, 0.4), FULL, 4);
    assert_eq!(calls(&e), ["K1ABC", "W2XYZ"], "another text");
    // Also when it is not the first thing the second pass finds, or only its end brings it.
    let mut e = after_the_first_pass();
    let new = decode("CQ N3QQ FM19", 2100.0, 0.0);
    let (again, last) = (
        decode("CQ K1ABD FN31", 701.0, 0.12),
        decode("CQ W2XYA FN20", 1499.0, 0.2),
    );
    find(&mut e, new.clone(), FULL, 4);
    find(&mut e, again.clone(), FULL, 4);
    assert_eq!(calls(&e), ["K1ABD", "N3QQ", "W2XYZ"], "a later find");
    end(&mut e, vec![new, again, last], FULL, 4);
    assert_eq!(calls(&e), ["K1ABD", "N3QQ", "W2XYA"], "at its end");
}

/// A reading that passed its error check takes the place of one accepted without it.
#[test]
fn a_checked_call_replaces_an_unchecked_one() {
    let mut e = station(Tier::Ft8);
    let mut guess = decode("CQ G0GUESS IO91", 700.0, 0.1);
    guess.unchecked = true;
    find(&mut e, guess, EARLY, 4);
    assert_eq!(calls(&e), ["G0GUESS"], "premise: the unchecked reading");
    find(&mut e, decode("CQ K1ABC FN31", 701.0, 0.1), FULL, 4);
    assert_eq!(calls(&e), ["K1ABC"]);
}

#[test]
fn a_station_near_another_or_read_without_a_check_replaces_nobody() {
    // Close by in pitch but not in time, and the other way round: two stations.
    for near in [
        decode("CQ N3QQ FM19", 701.0, 0.9),
        decode("CQ N3QQ FM19", 720.0, 0.1),
    ] {
        let mut e = after_the_first_pass();
        find(&mut e, near, FULL, 4);
        assert_eq!(calls(&e), ["K1ABC", "N3QQ", "W2XYZ"]);
    }
    // A decode accepted without its error check does not take a checked one's place.
    let mut e = after_the_first_pass();
    let mut guess = decode("CQ N3QQ FM19", 700.0, 0.1);
    guess.unchecked = true;
    find(&mut e, guess, FULL, 4);
    assert!(calls(&e).contains(&"K1ABC".to_string()));
    // Both go to the window, the guess marked: it draws only the checked one there.
    let s = e.snapshot();
    let marks = |rows: &[DecodeRow]| -> Vec<_> {
        rows.iter().map(|r| (r.from.clone(), r.unchecked)).collect()
    };
    assert_eq!(marks(&s.recent_decodes), [(Some("N3QQ".into()), true)]);
    assert!(marks(&s.earlier_decodes).contains(&(Some("K1ABC".into()), false)));
}

#[test]
fn the_next_period_and_a_band_change_clear_the_calls() {
    let both = || {
        let mut e = after_the_first_pass();
        find(&mut e, decode("CQ N3QQ FM19", 2100.0, 0.0), FULL, 4);
        assert_eq!(calls(&e).len(), 3, "premise: both passes' calls");
        e
    };
    let mut e = both();
    find(&mut e, decode("CQ K4ZZ EM73", 900.0, 0.0), EARLY, 5);
    assert_eq!(calls(&e), ["K4ZZ"], "the next period's first find");
    let mut e = both();
    end(&mut e, vec![], FULL, 5);
    assert!(calls(&e).is_empty(), "an empty next period");
    let mut e = both();
    e.set_frequency(21.074, "15m", "USB");
    assert!(calls(&e).is_empty(), "another band");
}

/// A period's pass that ends after the next period has begun never mixes the two periods' calls.
#[test]
fn a_late_pass_of_the_period_before_does_not_mix_the_calls() {
    let mut e = after_the_first_pass();
    find(&mut e, decode("CQ K4ZZ EM73", 900.0, 0.0), EARLY, 5);
    assert_eq!(calls(&e), ["K4ZZ"], "premise: the next period has begun");
    end(&mut e, vec![decode("CQ N3QQ FM19", 2100.0, 0.0)], FULL, 4);
    assert_eq!(calls(&e), ["N3QQ"], "the late pass's own");
    find(&mut e, decode("CQ K5ZZ EM10", 1300.0, 0.0), FULL, 5);
    assert_eq!(calls(&e), ["K5ZZ"], "the next period's again");
}

/// The operator's Decode button (F6) is one more pass over the same period.
#[test]
fn a_redecode_adds_to_the_calls() {
    let mut e = after_the_first_pass();
    end(&mut e, vec![], FULL, 4);
    let result = DecodeResult {
        decodes: vec![decode("CQ N3QQ FM19", 2100.0, 0.0)],
        frame: Vec::new(),
        pass: DecodePass::Redecode,
        slot: 4,
        epoch: e.decode_epoch,
        heard_on: None,
        failed: false,
        logged_adif: Vec::new(),
        jtdx_took: None,
        measured: None,
    };
    assert_eq!(e.apply_redecode(result), 1);
    assert_eq!(calls(&e), ["K1ABC", "N3QQ", "W2XYZ"]);
}

/// Every decoder, for real: a station the first pass decodes keeps its call when the second pass
/// finds another, in FT8 and FT4 with either decoder (and every preset of the JTDX-style one) and
/// in FT2. FT8 and FT2 decode a period early and at its end; FT4 decodes it once, and again when
/// the operator presses Decode.
#[test]
fn every_decoder_keeps_the_first_passs_calls() {
    use DecoderStyle::{Jtdx, Standard};
    let kinds = [
        (Tier::Ft8, modes::ModeKind::Ft8, Standard, JtdxPreset::Easy),
        (Tier::Ft8, modes::ModeKind::Ft8, Jtdx, JtdxPreset::Easy),
        (Tier::Ft8, modes::ModeKind::Ft8, Jtdx, JtdxPreset::Keen),
        (Tier::Ft8, modes::ModeKind::Ft8, Jtdx, JtdxPreset::Ludicrous),
        (Tier::Ft4, modes::ModeKind::Ft4, Standard, JtdxPreset::Easy),
        (Tier::Ft4, modes::ModeKind::Ft4, Jtdx, JtdxPreset::Easy),
        (Tier::Ft2, modes::ModeKind::Ft2, Standard, JtdxPreset::Easy),
    ];
    for (i, (tier, kind, style, preset)) in kinds.into_iter().enumerate() {
        let what = format!("{tier:?} {style:?} {preset:?}");
        let mode = modes::make_mode(kind);
        // A little noise, as a receiver gives: the decoders measure signals against it.
        let mut seed = 1u32;
        let mut frame: Vec<f32> = std::iter::repeat_with(|| {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            0.01 * ((seed >> 16) as f32 / 32_768.0 - 1.0)
        })
        .take(mode.frame_samples())
        .collect();
        let add = |message: &str, hz: f32, frame: &mut Vec<f32>| {
            let wave = mode.gen_wave(&mode.encode(message), 12_000.0, hz);
            for (s, v) in frame.iter_mut().zip(wave) {
                *s += 0.05 * v;
            }
        };
        add("CQ K1ABC FN31", 800.0, &mut frame);
        let first = frame.clone();
        add("CQ W2XYZ FN20", 1700.0, &mut frame);
        let mut e = station(tier);
        e.settings.ft8_decoder = style;
        e.settings.ft4_decoder = style;
        e.settings.jtdx_preset = preset;
        // The audio is received on this mode and dial, as `ingest` says of a frame it is handed.
        e.capture_epoch = e.decode_epoch;
        let slot = 100 + 10 * i as u64;
        let (one, two) = match tier {
            Tier::Ft4 => (FULL, DecodePass::Redecode),
            _ => (EARLY, FULL),
        };
        for (audio, pass, want) in [
            (first, one, vec!["K1ABC"]),
            (frame, two, vec!["K1ABC", "W2XYZ"]),
        ] {
            let mut found = Found(Vec::new());
            let job = e.build_decode_job(audio, slot, pass);
            let result = run_decode_job_streaming(job, &mut found);
            for d in found.0 {
                e.apply_streamed_decode(d);
            }
            if pass == DecodePass::Redecode {
                e.apply_redecode(result);
            } else {
                e.apply_decode_result(result);
            }
            assert_eq!(calls(&e), want, "{what}, {pass:?}");
        }
    }
}

struct Found(Vec<StreamedDecode>);
impl DecodeProgress for Found {
    fn found(&mut self, d: StreamedDecode) {
        self.0.push(d);
    }
}
