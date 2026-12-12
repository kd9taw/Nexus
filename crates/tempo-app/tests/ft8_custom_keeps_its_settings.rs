//! The JTDX-style FT8 decoder under Custom keeps the operator's own settings by the rule Easy,
//! Keen and Ludicrous follow (`tests/ft8_keeps_the_chosen_preset.rs`, #583): a full pass past
//! 2.1 s only warns; 2 of the last 4 past 6 s, or a dropped period, step it down to Easy; the
//! operator's settings are tried again after 40 passes on time, then 80, then 160. A pass the key
//! waits behind is the exception: once one counted pass has run past 2.1 s it runs Easy until the
//! operator picks a preset, exactly as the CPU guard this rule replaced had it. The pass times are
//! injected.

use std::time::Duration;

use tempo_app::dto::Tier;
use tempo_app::engine::{run_decode_job, DecodePass, Engine};
use tempo_app::settings::{DecoderStyle, JtdxCustom, JtdxPreset, Settings};

const ON_TIME: u64 = 400;
/// Past 2.1 s, inside 6 s.
const SLOW: u64 = 5_000;
/// Past 6 s.
const LATE: u64 = 6_500;
/// Past the next period's end: that period was dropped.
const DROPS: u64 = 16_000;

/// A station on Custom, its own settings on one thread.
fn station() -> Engine {
    let mut e = Engine::with_settings(Settings {
        mycall: "KD9TAW".to_string(),
        ft8_decoder: DecoderStyle::Jtdx,
        jtdx_preset: JtdxPreset::Custom,
        jtdx_custom: JtdxCustom {
            threads: 1,
            ..JtdxCustom::default()
        },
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

fn pick(e: &mut Engine, preset: JtdxPreset) {
    let mut st = e.settings().clone();
    st.jtdx_preset = preset;
    e.apply_settings(st);
}

/// A station past its first pass, which is not counted when it is late.
fn warmed() -> Engine {
    let mut e = station();
    passes(&mut e, &[ON_TIME]);
    e
}

/// [`warmed`], stepped down to Easy.
fn stepped_to_easy() -> Engine {
    let mut e = warmed();
    passes(&mut e, &[LATE, LATE]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Easy, "premise");
    e
}

#[test]
fn a_pass_past_2_1_s_and_inside_6_s_only_warns() {
    let mut e = warmed();
    for _ in 0..50 {
        assert_eq!(run(&mut e, SLOW, false), (JtdxPreset::Custom, 1));
    }
    passes(&mut e, &[6_000, 6_000, 6_000, 6_000]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Custom, "6 s itself");
    let sd = e.snapshot().ft8_step_down.expect("the late pass is said");
    assert_eq!(
        (sd.seq, sd.chosen, sd.from, sd.to),
        (1, JtdxPreset::Custom, JtdxPreset::Custom, None),
        "said once, and nothing stepped"
    );
    assert_eq!((sd.decode_ms, sd.budget_ms), (5_000, 2_100));
}

#[test]
fn two_passes_of_the_last_four_past_6_s_step_down_to_easy() {
    let mut e = warmed();
    passes(
        &mut e,
        &[LATE, ON_TIME, ON_TIME, ON_TIME, LATE, ON_TIME, SLOW],
    );
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Custom);
    passes(&mut e, &[LATE]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Easy);
    let sd = e.snapshot().ft8_step_down.expect("the step is said");
    assert_eq!(
        (sd.chosen, sd.from, sd.to),
        (
            JtdxPreset::Custom,
            JtdxPreset::Custom,
            Some(JtdxPreset::Easy)
        )
    );
    assert_eq!((sd.decode_ms, sd.budget_ms), (6_500, 6_000));
    passes(&mut e, &[LATE, LATE, LATE, LATE]);
    assert_eq!(
        e.jtdx_preset_running(),
        JtdxPreset::Easy,
        "Easy is the floor"
    );
    assert_eq!(e.settings().jtdx_preset, JtdxPreset::Custom);
}

#[test]
fn a_dropped_period_steps_down_at_once() {
    let mut e = warmed();
    e.note_dropped_decode();
    passes(&mut e, &[ON_TIME, LATE]);
    assert_eq!(
        e.jtdx_preset_running(),
        JtdxPreset::Custom,
        "dropped by a pass that was on time: not this decoder's"
    );
    let mut e = warmed();
    e.note_dropped_decode();
    passes(&mut e, &[DROPS]);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Easy);
}

#[test]
fn the_operators_settings_are_tried_again_after_40_passes_then_80_then_160() {
    let mut e = stepped_to_easy();
    for want in [40, 80, 160, 160] {
        for n in 1..=want {
            assert_eq!(
                run(&mut e, ON_TIME, false).0,
                JtdxPreset::Easy,
                "{n} of {want}"
            );
        }
        assert_eq!(
            run(&mut e, LATE, false),
            (JtdxPreset::Custom, 1),
            "the operator's own settings after {want}"
        );
        passes(&mut e, &[LATE]);
    }
}

#[test]
fn a_band_change_keeps_what_is_running_and_a_preset_picked_starts_over() {
    let mut e = stepped_to_easy();
    e.set_frequency(7.074, "40m", "USB");
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Easy);
    pick(&mut e, JtdxPreset::Keen);
    pick(&mut e, JtdxPreset::Custom);
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Custom);
    assert_eq!(run(&mut e, ON_TIME, true), (JtdxPreset::Custom, 1));
}

/// The rule before this one, alone: the CPU guard. One pass past 2.1 s, the first since a start,
/// a band change or a preset picked aside, ran Easy until a preset was picked.
struct Before {
    easy: bool,
    grace: bool,
}

impl Before {
    fn preset(&self) -> JtdxPreset {
        if self.easy {
            JtdxPreset::Easy
        } else {
            JtdxPreset::Custom
        }
    }
    fn pass(&mut self, ms: u64, deferred: bool) {
        let grace = self.grace;
        if !deferred {
            self.grace = false;
        }
        self.easy |= ms > 2_100 && !grace;
    }
}

#[test]
fn a_pass_the_key_waits_behind_runs_exactly_what_the_rule_before_ran() {
    // Any run of passes, on time or late, waited behind or not, with periods dropped, bands
    // changed and presets picked: every pass the key waits behind runs what the CPU guard would
    // have run there.
    let mut rng = 0x2545_f491_4f6c_dd1du64;
    let mut roll = |n: u64| {
        rng ^= rng << 13;
        rng ^= rng >> 7;
        rng ^= rng << 17;
        rng % n
    };
    let (mut waited, mut on_custom, mut while_custom_kept) = (0, 0, 0);
    for _ in 0..60 {
        let mut e = station();
        let mut before = Before {
            easy: false,
            grace: true,
        };
        let mut on_40 = false;
        for _ in 0..60 {
            match roll(40) {
                0 => {
                    on_40 = !on_40;
                    let (mhz, band) = if on_40 {
                        (7.074, "40m")
                    } else {
                        (14.074, "20m")
                    };
                    e.set_frequency(mhz, band, "USB");
                    before.grace = true;
                }
                1 => {
                    pick(&mut e, JtdxPreset::Keen);
                    pick(&mut e, JtdxPreset::Custom);
                    before = Before {
                        easy: false,
                        grace: true,
                    };
                }
                2 => e.note_dropped_decode(),
                _ => {}
            }
            let ms = [ON_TIME, ON_TIME, 2_100, ON_TIME, 2_101, SLOW, LATE, DROPS][roll(8) as usize];
            let deferred = roll(3) == 0;
            let kept = e.jtdx_preset_running();
            let ran = run(&mut e, ms, deferred).0;
            if deferred {
                waited += 1;
                on_custom += u32::from(ran == JtdxPreset::Custom);
                while_custom_kept +=
                    u32::from(ran == JtdxPreset::Easy && kept == JtdxPreset::Custom);
                assert_eq!(ran, before.preset());
            }
            before.pass(ms, deferred);
        }
    }
    assert!(
        waited > 500 && on_custom > 50 && while_custom_kept > 50,
        "a vacuous run: {waited} waited behind, {on_custom} on Custom, {while_custom_kept} on \
         Easy with Custom kept"
    );
}

#[test]
fn a_late_pass_the_key_waited_behind_makes_the_next_one_easy() {
    let mut e = warmed();
    assert_eq!(run(&mut e, SLOW, true).0, JtdxPreset::Custom);
    assert_eq!(run(&mut e, ON_TIME, true).0, JtdxPreset::Easy);
    assert_eq!(
        run(&mut e, ON_TIME, false).0,
        JtdxPreset::Custom,
        "only the passes the key waits behind"
    );
    for _ in 0..250 {
        passes(&mut e, &[ON_TIME]);
    }
    e.set_frequency(7.074, "40m", "USB");
    assert_eq!(
        run(&mut e, ON_TIME, true).0,
        JtdxPreset::Easy,
        "for the session, across a band change"
    );
}
