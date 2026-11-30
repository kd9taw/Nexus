//! GitHub #583 through the product path (the Engine, as the radio loop drives it), not the
//! controller alone: one late JTDX-style FT8 pass must not cost the chosen preset for the
//! session, and Easy must not run on one thread. The slow pass is injected
//! (`DecodeResult::with_jtdx_took`).
use std::time::Duration;

use tempo_app::dto::Tier;
use tempo_app::engine::{run_decode_job, DecodePass, Engine};
use tempo_app::settings::{DecoderStyle, JtdxCustom, JtdxPreset, Settings};

fn station(preset: JtdxPreset) -> Engine {
    let mut e = Engine::with_settings(Settings {
        mycall: "KD9TAW".to_string(),
        ft8_decoder: DecoderStyle::Jtdx,
        jtdx_preset: preset,
        ..Settings::default()
    });
    e.set_tier(Tier::Ft8);
    e.set_frequency(14.074, "20m", "USB");
    e
}

fn full_pass(e: &mut Engine, slot: u64, took: Duration) {
    let frame = vec![0.0f32; e.active_capture_samples()];
    let job = e.build_decode_job(frame, slot, DecodePass::Boundary);
    let result = run_decode_job(job).with_jtdx_took(took);
    let _ = e.apply_decode_result(result);
}

#[test]
fn rv583_one_late_pass_then_an_hour_on_time_returns_to_the_chosen_preset() {
    let mut e = station(JtdxPreset::Ludicrous);
    full_pass(&mut e, 1, Duration::from_millis(3_000));
    for slot in 2..242 {
        full_pass(&mut e, slot, Duration::from_millis(400));
    }
    assert_eq!(
        e.jtdx_preset_running(),
        JtdxPreset::Ludicrous,
        "#583 item 1: one late pass still costs the session"
    );
}

#[test]
fn rv583_easy_is_not_single_threaded() {
    assert_ne!(
        JtdxPreset::Easy.knobs(&JtdxCustom::default()).threads,
        1,
        "#583 item 2: Easy still runs on one thread"
    );
}
