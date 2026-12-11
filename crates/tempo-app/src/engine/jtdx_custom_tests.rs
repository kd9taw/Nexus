//! What the JTDX-style decoders are asked for under Custom while its full passes run long (#583):
//! FT8's the operator's own knobs, and Easy's for a pass the key waits behind; FT4's the
//! operator's Decode depth and SWL for as long as Custom runs.

use super::*;
use crate::settings::{DecoderStyle, JtdxCustom, JtdxPreset};

const MINE: JtdxCustom = JtdxCustom {
    cycles: 3,
    sensitivity: 1,
    rx_freq_sensitivity: 2,
    threads: 1,
    wide_dx_search: false,
    cand_thin: 60,
    swl: true,
};

/// A station on Custom with [`MINE`] and Decode depth 2, past its first FT8 pass.
fn station() -> Engine {
    let mut e = Engine::new("K2DEF", "FN31", 0);
    let mut st = e.settings().clone();
    st.ft8_decoder = DecoderStyle::Jtdx;
    st.ft4_decoder = DecoderStyle::Jtdx;
    st.jtdx_preset = JtdxPreset::Custom;
    st.jtdx_custom = MINE;
    st.decode_depth = 2;
    e.apply_settings(st);
    e.set_tier(Tier::Ft8);
    e.set_frequency(14.074, "20m", "USB");
    full_pass(&mut e, 400);
    e
}

fn job(e: &Engine) -> DecodeJob {
    let frame = vec![0.0; e.active_capture_samples()];
    e.build_decode_job(frame, 1, DecodePass::Boundary)
}

fn full_pass(e: &mut Engine, ms: u64) {
    let took = std::time::Duration::from_millis(ms);
    let result = run_decode_job(job(e)).with_jtdx_took(took);
    let _ = e.apply_decode_result(result);
}

fn asked(job: DecodeJob) -> modes::JtdxRequest {
    job.jtdx.expect("the JTDX-style decoder")
}

fn knobs(k: JtdxCustom) -> modes::JtdxKnobs {
    k.into()
}

fn easy() -> modes::JtdxKnobs {
    knobs(JtdxPreset::Easy.knobs(&MINE))
}

#[test]
fn ft8_runs_the_operators_knobs_after_a_slow_pass_and_again_after_a_step_down() {
    let mut e = station();
    full_pass(&mut e, 5_000);
    assert_eq!(asked(job(&e)).knobs, knobs(MINE), "a slow pass");
    full_pass(&mut e, 6_500);
    full_pass(&mut e, 6_500);
    assert_eq!(asked(job(&e)).knobs, easy(), "stepped down");
    for _ in 0..40 {
        full_pass(&mut e, 400);
    }
    assert_eq!(asked(job(&e)).knobs, knobs(MINE), "tried again");
}

#[test]
fn ft8_a_pass_the_key_waits_behind_runs_easys_knobs_once_one_ran_slow() {
    let mut e = station();
    assert_eq!(asked(job(&e).deferred()).knobs, knobs(MINE), "on time");
    full_pass(&mut e, 2_101);
    assert_eq!(asked(job(&e).deferred()).knobs, easy());
}

#[test]
fn ft4_keeps_the_decode_depth_and_swl_while_custom_runs() {
    let mut e = station();
    full_pass(&mut e, 5_000);
    e.set_tier(Tier::Ft4);
    let r = asked(job(&e));
    assert_eq!((r.ft4_depth, r.knobs.swl), (2, true));
    // A pass the key waits behind: no deeper than the depth 3 without SWL it ran before.
    let r = asked(job(&e).deferred());
    assert_eq!((r.ft4_depth, r.knobs), (2, easy()));
    // Stepped down, FT4 runs Easy's: JTDX's depth 3, without SWL, as before.
    e.set_tier(Tier::Ft8);
    for ms in [400, 6_500, 6_500] {
        full_pass(&mut e, ms);
    }
    e.set_tier(Tier::Ft4);
    let r = asked(job(&e));
    assert_eq!((r.ft4_depth, r.knobs.swl), (3, false));
}
