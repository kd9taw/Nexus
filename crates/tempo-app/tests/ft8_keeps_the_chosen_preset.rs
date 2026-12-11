//! The JTDX-style FT8 decoder keeps the preset the operator chose (#583), through the engine as
//! the radio loop drives it. A full pass past 2.1 s only warns. The decoder steps down one preset
//! when 2 of its last 4 passes ran past 6 s, or when one ran so long that the next period was
//! dropped, and it tries the chosen preset again after 40 passes on time, then 80, then 160. A
//! pass the key waits behind runs no deeper than the rule before this one would have run it. The
//! pass times are injected.

use std::time::Duration;

use tempo_app::adaptive::{
    plan, step, AdaptiveState, CoresFree, Limits, Observation, PrePass, Rung,
};
use tempo_app::dto::Tier;
use tempo_app::engine::{run_decode_job, DecodePass, Engine};
use tempo_app::settings::{DecoderStyle, JtdxPreset, Settings};

const ON_TIME: u64 = 400;
/// Past 2.1 s, inside 6 s.
const SLOW: u64 = 5_000;
/// Past 6 s.
const LATE: u64 = 6_500;
/// Past the next period's end: that period was dropped.
const DROPS: u64 = 16_000;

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

/// One full pass of `ms`, the key waiting behind it or not; the preset and threads it ran on.
fn run(e: &mut Engine, ms: u64, deferred: bool) -> (JtdxPreset, u32) {
    let frame = vec![0.0f32; e.active_capture_samples()];
    let job = e.build_decode_job(frame, 1, DecodePass::Boundary);
    let job = if deferred { job.deferred() } else { job };
    let result = run_decode_job(job).with_jtdx_took(Duration::from_millis(ms));
    let spec = result.measured().expect("a measured full pass").spec;
    let _ = e.apply_decode_result(result);
    (spec.preset.expect("the JTDX-style decoder"), spec.threads)
}

fn passes(e: &mut Engine, ms: &[u64]) {
    for &ms in ms {
        run(e, ms, false);
    }
}

/// A station past its first pass, which is not counted when it is late.
fn warmed(preset: JtdxPreset) -> Engine {
    let mut e = station(preset);
    passes(&mut e, &[ON_TIME]);
    e
}

/// [`warmed`] on Ludicrous, stepped down to Easy.
fn stepped_to_easy() -> Engine {
    let mut e = warmed(JtdxPreset::Ludicrous);
    passes(&mut e, &[LATE, LATE, LATE, LATE]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Easy, "premise");
    e
}

#[test]
fn a_pass_past_2_1_s_and_inside_6_s_only_warns() {
    let mut e = warmed(JtdxPreset::Ludicrous);
    for _ in 0..100 {
        assert_eq!(run(&mut e, SLOW, false).0, JtdxPreset::Ludicrous);
    }
    let sd = e.snapshot().ft8_step_down.expect("the late pass is said");
    assert_eq!(
        (sd.seq, sd.chosen, sd.from, sd.to),
        (1, JtdxPreset::Ludicrous, JtdxPreset::Ludicrous, None),
        "said once, and nothing stepped"
    );
    assert_eq!((sd.decode_ms, sd.budget_ms), (5_000, 2_100));
}

#[test]
fn one_late_pass_keeps_the_preset() {
    let mut e = warmed(JtdxPreset::Ludicrous);
    for _ in 0..20 {
        passes(&mut e, &[LATE, SLOW, ON_TIME, SLOW]);
        assert_eq!(e.jtdx_preset_running(), JtdxPreset::Ludicrous);
    }
}

#[test]
fn six_seconds_itself_is_not_late() {
    let mut e = warmed(JtdxPreset::Ludicrous);
    passes(&mut e, &[6_000, 6_000, 6_000, 6_000]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Ludicrous);
    passes(&mut e, &[6_001, 6_001]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Keen);
}

#[test]
fn two_late_passes_of_the_last_four_step_down_one_preset() {
    let mut e = warmed(JtdxPreset::Ludicrous);
    passes(&mut e, &[LATE, ON_TIME, ON_TIME]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Ludicrous);
    passes(&mut e, &[LATE]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Keen);
    let sd = e.snapshot().ft8_step_down.expect("the step is said");
    assert_eq!(
        (sd.from, sd.to),
        (JtdxPreset::Ludicrous, Some(JtdxPreset::Keen))
    );
    assert_eq!((sd.decode_ms, sd.budget_ms), (6_500, 6_000));
    // The passes that stepped Ludicrous down say nothing of Keen: it has two of its own to run.
    passes(&mut e, &[LATE]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Keen);
    passes(&mut e, &[LATE]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Easy);
    passes(&mut e, &[LATE, LATE, LATE, LATE]);
    assert_eq!(
        e.jtdx_preset_running(),
        JtdxPreset::Easy,
        "Easy is the floor"
    );
    assert_eq!(e.settings().jtdx_preset, JtdxPreset::Ludicrous);
}

#[test]
fn a_dropped_period_steps_down_at_once() {
    let mut e = warmed(JtdxPreset::Ludicrous);
    e.note_dropped_decode();
    assert_eq!(
        e.jtdx_preset_running(),
        JtdxPreset::Ludicrous,
        "the pass that dropped it is still running"
    );
    passes(&mut e, &[DROPS]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Keen);
    let sd = e.snapshot().ft8_step_down.expect("the step is said");
    assert_eq!(
        (sd.to, sd.decode_ms),
        (Some(JtdxPreset::Keen), DROPS as u32)
    );
    // Two periods dropped by one pass are one step.
    e.note_dropped_decode();
    e.note_dropped_decode();
    passes(&mut e, &[DROPS]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Easy);
}

#[test]
fn a_dropped_period_the_pass_did_not_cause_steps_nothing() {
    // Dropped by another pass than FT8's JTDX-style full one: what lands next was on time.
    let mut e = warmed(JtdxPreset::Ludicrous);
    e.note_dropped_decode();
    passes(&mut e, &[ON_TIME, LATE]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Ludicrous);
    // Dropped before a band change or in another mode: not this context's.
    let mut e = warmed(JtdxPreset::Ludicrous);
    e.note_dropped_decode();
    e.set_frequency(7.074, "40m", "USB");
    passes(&mut e, &[ON_TIME, LATE]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Ludicrous);
    let mut e = warmed(JtdxPreset::Ludicrous);
    e.set_tier(Tier::Ft4);
    e.note_dropped_decode();
    e.set_tier(Tier::Ft8);
    passes(&mut e, &[ON_TIME, LATE]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Ludicrous);
}

#[test]
fn the_first_pass_after_a_start_or_a_change_is_not_counted_when_late() {
    let mut e = station(JtdxPreset::Ludicrous);
    e.note_dropped_decode();
    passes(&mut e, &[DROPS]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Ludicrous, "a start");
    assert!(e.snapshot().ft8_step_down.is_none(), "nothing is said");
    passes(&mut e, &[LATE]);
    e.set_frequency(7.074, "40m", "USB");
    passes(&mut e, &[LATE]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Ludicrous, "a change");
    passes(&mut e, &[LATE, LATE]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Keen);
}

#[test]
fn the_chosen_preset_is_tried_again_after_40_passes_on_time() {
    let mut e = stepped_to_easy();
    // On time is inside 6 s, so a computer that needs 3 s on Easy gets its preset back too.
    for n in 1..40 {
        run(&mut e, 3_000, false);
        assert_eq!(e.jtdx_preset_running(), JtdxPreset::Easy, "pass {n}");
    }
    run(&mut e, 3_000, false);
    assert_eq!(
        e.jtdx_preset_running(),
        JtdxPreset::Ludicrous,
        "the chosen preset itself, not the next one up"
    );
}

#[test]
fn a_late_pass_starts_the_40_over() {
    let mut e = stepped_to_easy();
    passes(&mut e, &[ON_TIME; 39]);
    passes(&mut e, &[LATE]);
    passes(&mut e, &[ON_TIME; 39]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Easy);
    passes(&mut e, &[ON_TIME]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Ludicrous);
}

#[test]
fn a_chosen_preset_that_fails_again_is_tried_less_and_less_often() {
    let mut e = stepped_to_easy();
    for want in [40, 80, 160, 160] {
        for n in 1..=want {
            assert_ne!(
                e.jtdx_preset_running(),
                JtdxPreset::Ludicrous,
                "{n} of {want}"
            );
            run(&mut e, ON_TIME, false);
        }
        assert_eq!(e.jtdx_preset_running(), JtdxPreset::Ludicrous, "{want}");
        passes(&mut e, &[LATE, LATE]);
        assert_eq!(e.jtdx_preset_running(), JtdxPreset::Keen);
    }
}

#[test]
fn a_chosen_preset_that_held_40_passes_is_tried_again_as_soon_as_the_first_time() {
    let mut e = stepped_to_easy();
    passes(&mut e, &[ON_TIME; 40]);
    passes(&mut e, &[LATE, LATE]);
    passes(&mut e, &[ON_TIME; 80]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Ludicrous, "premise");
    passes(&mut e, &[ON_TIME; 40]);
    passes(&mut e, &[LATE, LATE]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Keen);
    passes(&mut e, &[ON_TIME; 40]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Ludicrous);
}

/// The rule before this one, alone: one pass past 2.1 s steps down.
struct Before {
    state: AdaptiveState,
    limits: Limits,
}

impl Before {
    fn new() -> Before {
        let limits = Limits {
            cores: tempo_app::decode_load::logical_cores(),
            cores_free: CoresFree::Automatic,
            share: None,
            max_rung: Rung::Ludicrous,
            chosen_ceiling: true,
        };
        Before {
            state: AdaptiveState::starting_on(&limits),
            limits,
        }
    }
    fn preset(&self) -> JtdxPreset {
        match self.state.rung {
            Rung::Ludicrous => JtdxPreset::Ludicrous,
            Rung::Keen => JtdxPreset::Keen,
            _ => JtdxPreset::Easy,
        }
    }
    fn pass(&mut self, ms: f64) {
        let p = plan(&self.state, &self.limits, &PrePass::default());
        let obs = Observation {
            rung: Some(p.rung),
            threads: p.threads,
            took_ms: ms,
            budget_ms: 2_100.0,
            ..Observation::default()
        };
        step(&mut self.state, &obs, &self.limits);
    }
}

fn depth(p: JtdxPreset) -> u8 {
    match p {
        JtdxPreset::Easy => 0,
        JtdxPreset::Keen => 1,
        _ => 2,
    }
}

#[test]
fn a_pass_the_key_waits_behind_runs_no_deeper_than_the_rule_before_would_have_run_it() {
    // Computers from fast to slow, each preset's time as it is there, with a slow pass thrown in
    // every so often. At every pass the deferred one planned is no deeper than the old rule's.
    let mut shallower = 0;
    for (easy, keen, ludicrous) in [
        (300, 600, 900),
        (500, 1_200, 1_700),
        (600, 1_900, 2_600),
        (900, 2_300, 5_000),
        (1_050, 2_300, 4_900),
        (2_500, 4_000, 7_000),
    ] {
        for spike_every in [7, 50] {
            let mut e = station(JtdxPreset::Ludicrous);
            let mut before = Before::new();
            for n in 1..250 {
                let ms = |p| {
                    let ms = match p {
                        JtdxPreset::Easy => easy,
                        JtdxPreset::Keen => keen,
                        _ => ludicrous,
                    };
                    if n % spike_every == 0 {
                        ms * 3
                    } else {
                        ms
                    }
                };
                let waits = run(&mut e, 400, true).0;
                assert!(
                    depth(waits) <= depth(before.preset()),
                    "{easy}/{keen}/{ludicrous} ms, a slow pass every {spike_every}: pass {n} \
                     waits behind {waits:?}, {:?} before",
                    before.preset()
                );
                shallower += u32::from(waits != before.preset());
                let now = ms(e.jtdx_preset_running());
                run(&mut e, now, false);
                before.pass(ms(before.preset()) as f64);
            }
        }
    }
    println!("passes shallower than before: {shallower}");
}

#[test]
fn a_pass_the_key_waits_behind_is_light_while_the_chosen_preset_runs_slow() {
    let mut e = warmed(JtdxPreset::Ludicrous);
    let chosen = run(&mut e, SLOW, false);
    passes(&mut e, &[SLOW, SLOW]);
    let waits = run(&mut e, SLOW, true);
    assert_eq!(waits.0, JtdxPreset::Easy);
    assert_eq!(
        run(&mut e, SLOW, false),
        chosen,
        "only that pass: the ones the key does not wait behind keep the chosen preset"
    );
}

#[test]
fn a_pass_the_key_waits_behind_runs_the_chosen_preset_while_passes_are_on_time() {
    let mut e = station(JtdxPreset::Ludicrous);
    for _ in 0..10 {
        let chosen = run(&mut e, ON_TIME, false);
        assert_eq!(run(&mut e, ON_TIME, true), chosen);
    }
}

#[test]
fn a_pass_the_key_waits_behind_decides_nothing() {
    let mut e = warmed(JtdxPreset::Ludicrous);
    for _ in 0..10 {
        run(&mut e, LATE, true);
        assert_eq!(e.jtdx_preset_running(), JtdxPreset::Ludicrous);
    }
}
