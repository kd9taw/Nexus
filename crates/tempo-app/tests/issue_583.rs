//! GitHub #583 through the product path (the Engine, as the radio loop drives it), not the
//! controller alone: late JTDX-style FT8 passes must not cost the chosen preset for the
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

/// One full pass the key waited behind (dispatched at the period boundary) that took `took`.
fn deferred_pass(e: &mut Engine, slot: u64, took: Duration) {
    let frame = vec![0.0f32; e.active_capture_samples()];
    let job = e
        .build_decode_job(frame, slot, DecodePass::Boundary)
        .deferred();
    let result = run_decode_job(job).with_jtdx_took(took);
    let _ = e.apply_decode_result(result);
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
fn rv583_late_passes_then_an_hour_on_time_returns_to_the_chosen_preset() {
    let mut e = station(JtdxPreset::Ludicrous);
    // The first pass after a start is the grace (below); the late passes are the ones after it.
    full_pass(&mut e, 1, ON_TIME);
    full_pass(&mut e, 2, LATE);
    full_pass(&mut e, 2, LATE);
    assert_eq!(
        e.jtdx_preset_running(),
        JtdxPreset::Keen,
        "the late passes stepped"
    );
    for slot in 3..243 {
        full_pass(&mut e, slot, Duration::from_millis(400));
    }
    assert_eq!(
        e.jtdx_preset_running(),
        JtdxPreset::Ludicrous,
        "#583 item 1: late passes still cost the session"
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

/// Two of these in four passes step the preset down.
const LATE: Duration = Duration::from_millis(6_500);
const ON_TIME: Duration = Duration::from_millis(400);

/// The first counted pass after a start, a band or mode change or a preset picked again is late
/// on a cold decoder and is not counted; the two late passes after it step down as before.
fn first_late_pass_is_forgiven(e: &mut Engine, slot: u64, chosen: JtdxPreset, then: JtdxPreset) {
    full_pass(e, slot, LATE);
    assert_eq!(
        e.jtdx_preset_running(),
        chosen,
        "the first pass stepped the preset down"
    );
    assert!(
        e.snapshot().ft8_step_down.is_none(),
        "nothing is told about a pass not counted"
    );
    full_pass(e, slot + 1, LATE);
    assert_eq!(
        e.jtdx_preset_running(),
        chosen,
        "the first pass was counted"
    );
    full_pass(e, slot + 2, LATE);
    assert_eq!(
        e.jtdx_preset_running(),
        then,
        "the next two late passes step down"
    );
}

#[test]
fn rv583_a_late_first_pass_after_a_start_keeps_the_chosen_preset() {
    let mut e = station(JtdxPreset::Ludicrous);
    first_late_pass_is_forgiven(&mut e, 1, JtdxPreset::Ludicrous, JtdxPreset::Keen);
}

#[test]
fn rv583_a_late_first_pass_after_a_band_change_keeps_the_preset() {
    let mut e = station(JtdxPreset::Ludicrous);
    for slot in 1..=4 {
        full_pass(&mut e, slot, ON_TIME);
    }
    e.set_frequency(7.074, "40m", "USB");
    first_late_pass_is_forgiven(&mut e, 5, JtdxPreset::Ludicrous, JtdxPreset::Keen);
}

#[test]
fn rv583_a_late_first_pass_after_a_mode_change_keeps_the_preset() {
    let mut e = station(JtdxPreset::Ludicrous);
    for slot in 1..=4 {
        full_pass(&mut e, slot, ON_TIME);
    }
    e.set_tier(Tier::Ft4);
    e.set_tier(Tier::Ft8);
    first_late_pass_is_forgiven(&mut e, 5, JtdxPreset::Ludicrous, JtdxPreset::Keen);
}

#[test]
fn rv583_a_late_first_pass_after_a_preset_is_picked_again_keeps_it() {
    let mut e = station(JtdxPreset::Ludicrous);
    full_pass(&mut e, 1, ON_TIME);
    full_pass(&mut e, 2, LATE);
    full_pass(&mut e, 2, LATE);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Keen);
    for preset in [JtdxPreset::Keen, JtdxPreset::Ludicrous] {
        let mut st = e.settings().clone();
        st.jtdx_preset = preset;
        e.apply_settings(st);
    }
    first_late_pass_is_forgiven(&mut e, 3, JtdxPreset::Ludicrous, JtdxPreset::Keen);
}

#[test]
fn rv583_a_late_first_pass_on_easy_raises_no_running_late_notice() {
    // Easy is the floor, so a late pass there steps nothing and is said instead; the first pass
    // after a start or a band change is not counted when late, so nothing is said about it.
    let mut e = station(JtdxPreset::Easy);
    full_pass(&mut e, 1, LATE);
    assert!(
        e.snapshot().ft8_step_down.is_none(),
        "a late first pass after a start on Easy was said"
    );
    full_pass(&mut e, 2, ON_TIME);
    e.set_frequency(7.074, "40m", "USB");
    full_pass(&mut e, 3, LATE);
    assert!(
        e.snapshot().ft8_step_down.is_none(),
        "a late first pass after a band change on Easy was said"
    );
    full_pass(&mut e, 4, LATE);
    let said = e.snapshot().ft8_step_down;
    assert!(
        matches!(&said, Some(sd) if sd.to.is_none()),
        "the next late pass on Easy is said as before: {said:?}"
    );
}

#[test]
fn rv583_a_deferred_late_pass_on_easy_is_still_said() {
    // The grace forgives only the first pass after a start or a change; a late pass the key
    // waited behind is said on Easy as it was before it.
    let mut e = station(JtdxPreset::Easy);
    full_pass(&mut e, 1, ON_TIME);
    deferred_pass(&mut e, 2, LATE);
    let said = e.snapshot().ft8_step_down;
    assert!(
        matches!(&said, Some(sd) if sd.to.is_none()),
        "a deferred late pass on Easy was not said: {said:?}"
    );
}

#[test]
fn late_passes_on_easy_take_one_thread_and_on_time_passes_give_it_back() {
    // The step under Easy: one thread fewer, by the same rule as a preset (2 late of the last 4),
    // given back after 40 passes on time in a row. Not a new preset: said as a late Easy pass is.
    let mut e = station(JtdxPreset::Easy);
    let own = full_pass(&mut e, 1, ON_TIME);
    assert!(
        own > 1,
        "this test needs a computer where Easy has threads to give"
    );
    assert_eq!(full_pass(&mut e, 2, LATE), own);
    assert_eq!(full_pass(&mut e, 3, LATE), own);
    let said = e.snapshot().ft8_step_down;
    assert!(
        matches!(&said, Some(sd) if sd.from == JtdxPreset::Easy && sd.to.is_none()),
        "said as a late pass on Easy, no new preset: {said:?}"
    );
    for slot in 4..=43 {
        assert_eq!(
            full_pass(&mut e, slot, ON_TIME),
            own - 1,
            "pass {slot}: one thread fewer until 40 on time"
        );
        assert_eq!(e.jtdx_preset_running(), JtdxPreset::Easy);
    }
    assert_eq!(
        full_pass(&mut e, 44, ON_TIME),
        own,
        "the thread is given back"
    );
}

#[test]
fn the_decoders_automatic_count_is_the_ladders() {
    // Two places resolve automatic: the decoder for a `0` (Custom, and Easy under Custom), and the
    // presets' ladder (`auto_threads`). Run under `taskset -c 0-3` this is the 4-thread case.
    assert_eq!(
        modes::jtdx::threads_for(0) as u32,
        auto_threads(logical_cores()),
        "{} logical cores",
        logical_cores()
    );
}
