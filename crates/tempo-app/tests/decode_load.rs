//! The decoder readout (Settings ▸ FT8 and FT4 ▸ Decoder): every FT8 and FT4 full pass, and FT2's
//! complete-signal pass, is timed and shown with what it ran, and the periods the radio loop
//! dropped are counted. Measured and shown only: the decodes are the same with the measurement as
//! without it, and the controller still reads its own measurement.

use std::sync::Mutex;
use std::time::Duration;

use tempo_app::decode_load::PassKind;
use tempo_app::dto::{DecodeHeadroom, Tier};
use tempo_app::engine::{run_decode_job, DecodePass, Engine, JTDX_FULL_PASS_BUDGET};
use tempo_app::settings::{DecoderStyle, JtdxCustom, JtdxPreset, Settings};

/// The decoders keep process-global state between periods: one test at a time.
static SERIAL: Mutex<()> = Mutex::new(());

fn station(tier: Tier, style: DecoderStyle, preset: JtdxPreset) -> Engine {
    let mut e = Engine::with_settings(Settings {
        mycall: "KD9TAW".to_string(),
        band: "20m".to_string(),
        dial_mhz: 14.074,
        ft8_decoder: style,
        ft4_decoder: style,
        jtdx_preset: preset,
        ..Settings::default()
    });
    e.set_tier(tier);
    e.set_frequency(14.074, "20m", "USB");
    e
}

/// One pass of `pass` over a silent period (the decoder returns at once), its time then `took`.
fn run(e: &mut Engine, slot: u64, pass: DecodePass, took: Option<Duration>) {
    let frame = vec![0.0f32; e.active_capture_samples()];
    let job = e.build_decode_job(frame, slot, pass);
    let mut result = run_decode_job(job);
    if let Some(t) = took {
        result = result.with_pass_took(t).with_jtdx_took(t);
    }
    let _ = e.apply_decode_result(result);
}

#[test]
fn an_ft8_full_pass_is_measured_with_what_it_ran() {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let mut e = station(Tier::Ft8, DecoderStyle::Jtdx, JtdxPreset::Keen);
    assert!(e.snapshot().decode_load.is_none(), "nothing before a pass");
    let frame = vec![0.0f32; e.active_capture_samples()];
    let result = run_decode_job(e.build_decode_job(frame, 1, DecodePass::Boundary));
    let m = result.measured().expect("the full pass is measured");
    assert_eq!(m.spec.tier, Tier::Ft8);
    assert_eq!(m.spec.preset, Some(JtdxPreset::Keen));
    assert_eq!(
        m.spec.threads,
        modes::jtdx::threads_for(0) as u32,
        "Keen's automatic count, as the decoder resolves it"
    );
    assert_eq!(m.spec.budget, Some(JTDX_FULL_PASS_BUDGET));
    assert_eq!(m.spec.kind, PassKind::Full);
    let _ = e.apply_decode_result(result);
    let r = e.snapshot().decode_load.expect("shown after one pass");
    assert_eq!((r.tier, r.passes, r.budget_ms), (Tier::Ft8, 1, Some(2_100)));
    assert_eq!(r.preset, Some(JtdxPreset::Keen));
    assert_eq!(
        r.headroom,
        Some(DecodeHeadroom::RoomToSpare),
        "a silent period is quick"
    );
    assert!(r.cores >= 1 && r.threads >= 1);
}

#[test]
fn only_the_full_passes_are_measured() {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let frame = |e: &Engine| vec![0.0f32; e.active_capture_samples()];
    let mut e = station(Tier::Ft8, DecoderStyle::Jtdx, JtdxPreset::Easy);
    // FT8's early pass is its own record (the standard decoder, one thread), never shown.
    let early = run_decode_job(e.build_decode_job(frame(&e), 1, DecodePass::Early));
    let m = early.measured().expect("the early pass is timed");
    assert_eq!(
        (m.spec.kind, m.spec.preset, m.spec.threads, m.spec.budget),
        (PassKind::Early, None, 1, None)
    );
    let _ = e.apply_decode_result(early);
    assert!(e.snapshot().decode_load.is_none(), "never on the readout");
    for pass in [DecodePass::Residual, DecodePass::Redecode] {
        let r = run_decode_job(e.build_decode_job(frame(&e), 1, pass));
        assert!(r.measured().is_none(), "FT8 {pass:?} is not measured");
    }
    // FT4's full pass: single-threaded, no budget yet.
    let e = station(Tier::Ft4, DecoderStyle::Jtdx, JtdxPreset::Ludicrous);
    let m = run_decode_job(e.build_decode_job(frame(&e), 1, DecodePass::Boundary))
        .measured()
        .expect("FT4's full pass is measured");
    assert_eq!(
        (m.spec.kind, m.spec.threads, m.spec.budget),
        (PassKind::Full, 1, None)
    );
    // FT2's complete-signal pass is its early one at 2.6 s.
    let e = station(Tier::Ft2, DecoderStyle::Jtdx, JtdxPreset::Easy);
    let m = run_decode_job(e.build_decode_job(frame(&e), 1, DecodePass::Early))
        .measured()
        .expect("FT2's 2.6 s pass is measured");
    assert_eq!(
        (m.spec.preset, m.spec.threads, m.spec.budget),
        (None, 1, None)
    );
    // Not the modes without a budget.
    let e = station(Tier::Q65, DecoderStyle::Jtdx, JtdxPreset::Easy);
    let r = run_decode_job(e.build_decode_job(frame(&e), 1, DecodePass::Boundary));
    assert!(r.measured().is_none());
}

#[test]
fn the_standard_decoder_is_measured_on_one_thread_with_no_preset_and_no_budget() {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let mut e = station(Tier::Ft8, DecoderStyle::Standard, JtdxPreset::Ludicrous);
    // Its full-pass job includes the rescue pass, so even a 3 s job is not "running late".
    run(
        &mut e,
        1,
        DecodePass::Boundary,
        Some(Duration::from_millis(3_000)),
    );
    let r = e.snapshot().decode_load.expect("shown");
    assert_eq!((r.preset, r.threads, r.stepped_down), (None, 1, false));
    assert_eq!(
        (r.budget_ms, r.headroom, r.late_count),
        (None, None, 0),
        "the time alone"
    );
    assert_eq!(r.last_ms, 3_000);
}

#[test]
fn slow_passes_read_as_running_late_and_the_guard_is_unchanged() {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let mut e = station(Tier::Ft8, DecoderStyle::Jtdx, JtdxPreset::Ludicrous);
    // The first pass after a start, on time: a late one would not be counted (#583).
    run(
        &mut e,
        0,
        DecodePass::Boundary,
        Some(Duration::from_millis(1_000)),
    );
    run(
        &mut e,
        1,
        DecodePass::Boundary,
        Some(Duration::from_millis(6_500)),
    );
    run(
        &mut e,
        1,
        DecodePass::Boundary,
        Some(Duration::from_millis(6_500)),
    );
    // The guard stepped down exactly as it does without the readout.
    assert_eq!(e.jtdx_preset_running(), JtdxPreset::Keen);
    let r = e.snapshot().decode_load.expect("shown");
    assert_eq!(r.headroom, Some(DecodeHeadroom::RunningLate));
    assert_eq!((r.late_count, r.last_ms, r.median_ms), (2, 6_500, 6_500));
    assert_eq!(
        r.preset,
        Some(JtdxPreset::Ludicrous),
        "what the late pass ran"
    );
    // The next pass runs the stepped-down preset and says so.
    run(
        &mut e,
        2,
        DecodePass::Boundary,
        Some(Duration::from_millis(1_200)),
    );
    let r = e.snapshot().decode_load.expect("shown");
    assert_eq!(r.preset, Some(JtdxPreset::Keen));
    assert!(r.stepped_down);
    assert_eq!(
        (r.last_ms, r.median_ms),
        (1_200, 6_500),
        "the median of 1,000, 1,200 and two of 6,500"
    );
}

#[test]
fn a_dropped_period_reaches_the_readout() {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let mut e = station(Tier::Ft8, DecoderStyle::Jtdx, JtdxPreset::Keen);
    run(
        &mut e,
        1,
        DecodePass::Boundary,
        Some(Duration::from_millis(900)),
    );
    e.note_dropped_decode();
    let r = e.snapshot().decode_load.expect("shown");
    assert_eq!(r.dropped_count, 1);
    assert!(r.dropped_recently);
    // A mode change starts the readout over.
    e.set_tier(Tier::Ft4);
    assert!(e.snapshot().decode_load.is_none());
}

fn ft8_sample() -> Vec<f32> {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../ft8/tests/fixtures/ft8_sample.wav"
    );
    let b = std::fs::read(path).expect("read the FT8 sample");
    let mut i = 12usize;
    while i + 8 <= b.len() {
        let size = u32::from_le_bytes([b[i + 4], b[i + 5], b[i + 6], b[i + 7]]) as usize;
        if &b[i..i + 4] == b"data" {
            let end = (i + 8 + size).min(b.len());
            let mut s: Vec<f32> = b[i + 8..end]
                .chunks_exact(2)
                .map(|c| f32::from(i16::from_le_bytes([c[0], c[1]])) / 32767.0)
                .collect();
            s.resize(modes::make_mode(modes::ModeKind::Ft8).frame_samples(), 0.0);
            return s;
        }
        i += 8 + size + (size & 1);
    }
    panic!("no audio in {path}");
}

/// The sample's full pass, measured (with the screen probes running beside it, a main-thread
/// poster installed) or not.
fn decode_sample(style: DecoderStyle, measured: bool) -> Vec<modes::Decode> {
    // Easy's knobs on one thread (Custom): on several, the JTDX-style decoder hands its decodes
    // back in the order its threads finish them, a quality sometimes differing in its last digits.
    let mut e = station(Tier::Ft8, style, JtdxPreset::Custom);
    let mut st = e.settings().clone();
    st.jtdx_custom = JtdxCustom {
        threads: 1,
        ..JtdxPreset::Easy.knobs(&JtdxCustom::default())
    };
    e.apply_settings(st);
    e.set_rx_offset(1500.0);
    let job = e.build_decode_job(ft8_sample(), 1, DecodePass::Boundary);
    let job = if measured { job } else { job.without_measure() };
    let result = run_decode_job(job);
    assert_eq!(result.measured().is_some(), measured);
    result.decodes().to_vec()
}

#[test]
fn the_measurement_changes_no_decode() {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    // A main thread that answers every probe at once, as a quiet window's does.
    tempo_app::screen_probe::set_main_thread_poster(Box::new(|f| {
        std::thread::spawn(f);
        true
    }));
    // The standard decoder, and the JTDX-style one on one thread: both deterministic.
    // ft8var keeps state from period to period (`ft8::var`): the first two passes over the same
    // sample differ from each other (quality, the unchecked flag) whatever is measured, and from
    // the third on every pass is identical. So two unmeasured passes first, then measured and
    // unmeasured passes alternate, and every one of them must be the same.
    for style in [DecoderStyle::Standard, DecoderStyle::Jtdx] {
        for _ in 0..2 {
            let _warm = decode_sample(style, false);
        }
        let runs: Vec<(bool, Vec<modes::Decode>)> = [false, true, false, true]
            .into_iter()
            .map(|m| (m, decode_sample(style, m)))
            .collect();
        assert!(!runs[0].1.is_empty(), "{style:?}: the sample decodes");
        for (m, decodes) in &runs[1..] {
            assert_eq!(
                decodes, &runs[0].1,
                "{style:?}: a pass measured={m} decodes byte for byte the same"
            );
        }
    }
}

#[test]
fn a_full_pass_dispatched_at_the_boundary_is_marked_deferred_and_nothing_else_changes() {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let e = station(Tier::Ft8, DecoderStyle::Jtdx, JtdxPreset::Keen);
    let frame = vec![0.0f32; e.active_capture_samples()];
    let normal = run_decode_job(e.build_decode_job(frame.clone(), 1, DecodePass::Boundary))
        .measured()
        .expect("measured");
    let deferred = run_decode_job(
        e.build_decode_job(frame, 1, DecodePass::Boundary)
            .deferred(),
    )
    .measured()
    .expect("measured");
    assert!(!normal.spec.deferred && deferred.spec.deferred);
    assert_eq!(
        tempo_app::decode_load::PassSpec {
            deferred: false,
            ..deferred.spec
        },
        normal.spec,
        "only the mark differs"
    );
}
