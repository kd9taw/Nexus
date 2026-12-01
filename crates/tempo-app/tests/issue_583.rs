//! GitHub #583 through the product path (the Engine, as the radio loop drives it), not the
//! controller alone: one late JTDX-style FT8 pass must not cost the chosen preset for the
//! session, and Easy must not run on one thread. The slow pass is injected
//! (`DecodeResult::with_jtdx_took`).
use std::time::Duration;

use tempo_app::adaptive::auto_threads;
use tempo_app::decode_load::logical_cores;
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

/// One full pass that took `took`; the threads it ran on, as the decode readout shows them.
fn full_pass(e: &mut Engine, slot: u64, took: Duration) -> u32 {
    let frame = vec![0.0f32; e.active_capture_samples()];
    let job = e.build_decode_job(frame, slot, DecodePass::Boundary);
    let result = run_decode_job(job).with_jtdx_took(took);
    let _ = e.apply_decode_result(result);
    e.snapshot().decode_load.map_or(0, |d| d.threads)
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

#[test]
fn rv583_easy_runs_on_wsjtx_automatic_threads() {
    // What the decoder actually runs on, not the preset's knobs: WSJT-X's automatic count, never
    // the last core.
    let mut e = station(JtdxPreset::Easy);
    let cores = logical_cores();
    let want = auto_threads(cores).min(cores.saturating_sub(1).max(1));
    assert_eq!(
        full_pass(&mut e, 1, Duration::from_millis(400)),
        want,
        "#583 item 2: Easy does not run on WSJT-X's automatic thread count"
    );
}

#[test]
fn rv583_a_chosen_preset_keeps_its_threads_through_on_time_passes() {
    // Passes well inside the budget must not trim the chosen preset's threads: fewer threads
    // push the full pass toward the period boundary, and a busy band then steps it down.
    for preset in [JtdxPreset::Keen, JtdxPreset::Ludicrous] {
        let mut e = station(preset);
        let first = full_pass(&mut e, 1, Duration::from_millis(400));
        for slot in 2..=100 {
            let threads = full_pass(&mut e, slot, Duration::from_millis(400));
            assert_eq!(
                (e.jtdx_preset_running(), threads),
                (preset, first),
                "{preset:?}: the chosen preset changed after {slot} on-time passes"
            );
        }
    }
}
