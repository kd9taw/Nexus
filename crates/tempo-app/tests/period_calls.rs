//! The calls over the waterfall are the whole period's, with every decoder for real: a station the
//! first pass decodes keeps its call when the second pass finds another. The engine's own half,
//! with made-up decodes, is `src/engine/period_calls_tests.rs`.
//!
//! A test process of its own, because these decodes hold the process's one modem lock for seconds:
//! beside them in the library's tests, a test that needs that lock within a second of a reading
//! from the radio is refused.

use tempo_app::dto::Tier;
use tempo_app::engine::{
    run_decode_job_streaming, DecodePass, DecodeProgress, Engine, StreamedDecode,
};
use tempo_app::settings::{DecoderStyle, JtdxPreset, Settings};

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
        let mut e = Engine::with_settings(Settings {
            mycall: "KD9TAW".into(),
            mygrid: "EN52".into(),
            ft8_decoder: style,
            ft4_decoder: style,
            jtdx_preset: preset,
            ..Settings::default()
        });
        e.set_tier(tier);
        e.set_frequency(14.074, "20m", "USB");
        // The audio is received on this mode and dial.
        e.begin_slot_capture();
        let slot = 100 + 10 * i as u64;
        if tier == Tier::Ft4 {
            // Its one pass, over a decode window that leaves W2XYZ out; then Decode with it in.
            let window = |e: &mut Engine, high: u32| {
                let mut s = e.settings().clone();
                s.decode_fhigh_hz = high;
                e.apply_settings(s);
            };
            window(&mut e, 1_300);
            decode(&mut e, frame, slot, DecodePass::Boundary);
            assert_eq!(calls(&e), ["K1ABC"], "{what}, the period's pass");
            window(&mut e, 3_000);
            assert_eq!(e.redecode(), 1, "{what}, Decode");
        } else {
            decode(&mut e, first, slot, DecodePass::Early);
            assert_eq!(calls(&e), ["K1ABC"], "{what}, the early pass");
            decode(&mut e, frame, slot, DecodePass::Boundary);
        }
        assert_eq!(calls(&e), ["K1ABC", "W2XYZ"], "{what}, both passes");
    }
}

/// One pass over `audio`, folded as the radio loop folds it: each decode as it is found, then the
/// pass's result.
fn decode(e: &mut Engine, audio: Vec<f32>, slot: u64, pass: DecodePass) {
    let mut found = Found(Vec::new());
    let result = run_decode_job_streaming(e.build_decode_job(audio, slot, pass), &mut found);
    for d in found.0 {
        e.apply_streamed_decode(d);
    }
    e.apply_decode_result(result);
}

struct Found(Vec<StreamedDecode>);
impl DecodeProgress for Found {
    fn found(&mut self, d: StreamedDecode) {
        self.0.push(d);
    }
}
