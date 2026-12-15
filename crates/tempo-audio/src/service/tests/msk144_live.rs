//! MSK144 heard on the air reaches Band Activity (#579).
//!
//! The scene runs the real `RadioLoop::step` on the wall clock, as `run_radio` does
//! (`now_unix_ms`), and feeds it audio the way an Icom's USB codec delivers it: at 48 kHz,
//! through the capture route's resampler, 20 ms at a time. The loop numbers its periods from the
//! Unix epoch; every MSK144 test before this one started its clock at zero, which is how a label
//! the decoder cannot print (see `Msk144Mode::decode_frame`) dropped every live decode unseen.

use super::*;

/// 2025-11-27 12:00:00 UTC in Unix milliseconds, on a 15 s boundary.
const WALL_CLOCK_MS: f64 = 1_764_244_800_000.0;

/// Two stations heard off meteor trails in one period.
const PINGS: [(&str, f64); 2] = [("CQ K1ABC FN42", 3.1), ("CQ W4XYZ EM84", 9.7)];

/// One 15 s period of light noise holding each of `PINGS` at its time: three 72 ms frames of
/// the station's over at 1500 Hz, a meteor ping's length.
fn period_with_pings() -> Vec<f32> {
    let mode = tempo_core::modes::make_mode(tempo_core::modes::ModeKind::MSK144_15);
    let mut x = vec![0f32; 180_000];
    let mut s = 0x5EED_0579_u64;
    for v in x.iter_mut() {
        s = s
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        *v = ((s >> 40) as f32 / (1u64 << 24) as f32 - 0.5) * 0.01;
    }
    for (msg, at_s) in PINGS {
        let over = mode.gen_wave(&mode.encode(msg), 12_000.0, 1_500.0);
        let o = (at_s * 12_000.0) as usize;
        for (v, p) in x[o..].iter_mut().zip(&over[..3 * 864]) {
            *v += 0.02 * p;
        }
    }
    x
}

/// `x` (12 kHz) at the Icom codec's 48 kHz, then back through the capture route's resampler in
/// 20 ms device callbacks, as cpal hands them over.
fn through_a_48k_codec(x: &[f32]) -> Vec<f32> {
    let mut up = crate::capture_resample::CaptureResampler::new(12_000, 48_000);
    let mut down = crate::capture_resample::CaptureResampler::new(48_000, 12_000);
    up.process(x)
        .chunks(960)
        .flat_map(|c| down.process(c))
        .collect()
}

/// ⭐ #579: pings in a receive period reach Band Activity. The period after a quiet one carries
/// them; the loop runs on through the next boundary and lets every decode it started land.
#[test]
fn msk144_pings_heard_through_a_48k_codec_reach_band_activity() {
    let engine = wsjt_engine(Tier::Msk144);
    let mut backend = MockBackend::new();
    let mut rig = Rig::vox();
    let mut state = loop_state();
    let mut station = StationSinks::new();

    let mut air = vec![0f32; 180_000];
    air.extend(through_a_48k_codec(&period_with_pings()));
    air.resize(540_000, 0.0);

    let mut now = WALL_CLOCK_MS;
    for chunk in air.chunks(240) {
        // A computer that keeps up: each decode lands before the next 20 ms of audio, so
        // every pass the schedule asks for runs (the pacing is not what is under test).
        let started = std::time::Instant::now();
        while state.decode_in_flight && started.elapsed().as_secs() < 30 {
            std::thread::sleep(std::time::Duration::from_millis(5));
            tick(
                &mut state,
                &engine,
                &mut backend,
                &mut rig,
                &mut station,
                now,
            );
        }
        backend.queue_capture(chunk.to_vec());
        tick(
            &mut state,
            &engine,
            &mut backend,
            &mut rig,
            &mut station,
            now,
        );
        now += 20.0;
    }
    assert!(
        drain_decode(
            &mut state,
            &engine,
            &mut backend,
            &mut rig,
            &mut station,
            now,
            now + 10_000.0
        ),
        "every decode the loop started landed"
    );

    let e = engine.lock().unwrap();
    let heard: Vec<String> = e
        .band_activity()
        .map(|(_, d)| d.message.trim().to_string())
        .collect();
    for (ping, _) in PINGS {
        assert!(
            heard.iter().any(|m| m == ping),
            "{ping} reached Band Activity; heard {heard:?}"
        );
    }
}

/// The loop fed `air` (12 kHz, from a period boundary) 20 ms at a time on a computer that keeps
/// up, and what Band Activity holds when the audio runs out. Nothing is drained after it: a
/// decode still in flight then has not been heard.
fn heard_by_the_end_of(air: &[f32]) -> Vec<String> {
    let engine = wsjt_engine(Tier::Msk144);
    let mut backend = MockBackend::new();
    let mut rig = Rig::vox();
    let mut state = loop_state();
    let mut station = StationSinks::new();
    let mut now = WALL_CLOCK_MS;
    for chunk in air.chunks(240) {
        let started = std::time::Instant::now();
        while state.decode_in_flight && started.elapsed().as_secs() < 30 {
            std::thread::sleep(std::time::Duration::from_millis(5));
            tick(
                &mut state,
                &engine,
                &mut backend,
                &mut rig,
                &mut station,
                now,
            );
        }
        backend.queue_capture(chunk.to_vec());
        tick(
            &mut state,
            &engine,
            &mut backend,
            &mut rig,
            &mut station,
            now,
        );
        now += 20.0;
    }
    let e = engine.lock().unwrap();
    e.band_activity()
        .map(|(_, d)| d.message.trim().to_string())
        .collect()
}

/// Each early pass decodes only what the last one had not heard in full, and no ping falls
/// between two passes: one that straddles where a pass's audio ends is heard by the next pass,
/// while the period is still running, because that pass decodes from one block before that end.
/// The ping is weak: half of it, all that either side of that end holds, decodes in neither pass,
/// so a next pass that decoded only from the end would lose it. The audio stops 7 s into the
/// period, so no boundary pass has decoded it.
#[test]
fn a_ping_across_an_early_pass_moment_is_heard_by_the_next_pass() {
    const PING: &str = "CQ K1ABC FN42";
    let mode = tempo_core::modes::make_mode(tempo_core::modes::ModeKind::MSK144_15);
    let over = mode.gen_wave(&mode.encode(PING), 12_000.0, 1_500.0);
    let mut period = vec![0f32; 180_000];
    let mut s = 0x5EED_0A11_u64;
    for v in period.iter_mut() {
        s = s
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        *v = ((s >> 40) as f32 / (1u64 << 24) as f32 - 0.5) * 0.01;
    }
    // Three 72 ms frames centred on where the 4 s pass's audio ends: 20 ms after the mark, as
    // the tick at 4 s has that tick's 20 ms of audio in.
    let end = 48_000 + 240;
    let o = end - 3 * 864 / 2;
    for (v, p) in period[o..].iter_mut().zip(&over[..3 * 864]) {
        *v += 0.002 * p;
    }
    let mut air = vec![0f32; 180_000];
    air.extend(&period[..7 * 12_000]);
    let heard = heard_by_the_end_of(&air);
    assert!(
        heard.iter().any(|m| m == PING),
        "the ping reached Band Activity before the period ended; heard {heard:?}"
    );
}

/// Every slot job the loop hands the worker, in order: its pass and the sample it decodes from.
static JOBS: std::sync::Mutex<Vec<(DecodePass, usize)>> = std::sync::Mutex::new(Vec::new());

/// The loop's own worker, noting each slot job in [`JOBS`] first.
fn run_noting_jobs(job: WorkerJob, out: &mut dyn FnMut(WorkerOut)) {
    if let WorkerJob::Slot(j) = &job {
        JOBS.lock().unwrap().push((j.pass(), j.decode_from()));
    }
    run_worker_job(job, out)
}

/// The boundary's pass decodes, as the early passes do, only from one block before where the
/// period's last early pass ended, not the whole period again: at a wide F Tol the whole period
/// cost seconds after the key, and what came in after the last early pass reached the screen and
/// the sequencer that late. Nothing at the period's end is lost by it: a ping straddling the last
/// early pass's end (14 s) and one after it are both heard, and so is one the early passes heard.
#[test]
fn the_boundary_pass_decodes_only_what_the_last_early_pass_had_not_heard_in_full() {
    // (message, sample, amplitude). W4XYZ is three frames centred on where the 14 s pass's
    // audio ends (20 ms after the mark, the tick's own), and weak: neither half decodes alone.
    const PINGS: [(&str, usize, f32); 3] = [
        ("CQ K1ABC FN42", 3 * 12_000 + 1_200, 0.02),
        ("CQ W4XYZ EM84", 14 * 12_000 + 240 - 3 * 864 / 2, 0.002),
        ("CQ N0QQQ EN34", 14 * 12_000 + 6_000, 0.02),
    ];
    let mode = tempo_core::modes::make_mode(tempo_core::modes::ModeKind::MSK144_15);
    let mut period = vec![0f32; 180_000];
    let mut s = 0x5EED_0B0D_u64;
    for v in period.iter_mut() {
        s = s
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        *v = ((s >> 40) as f32 / (1u64 << 24) as f32 - 0.5) * 0.01;
    }
    for (msg, o, amp) in PINGS {
        let over = mode.gen_wave(&mode.encode(msg), 12_000.0, 1_500.0);
        for (v, p) in period[o..].iter_mut().zip(&over[..3 * 864]) {
            *v += amp * p;
        }
    }
    let mut air = vec![0f32; 180_000];
    air.extend(&period);
    air.extend(vec![0f32; 12_000]);

    let engine = wsjt_engine(Tier::Msk144);
    let mut backend = MockBackend::new();
    let mut rig = Rig::vox();
    let mut state = loop_state();
    state.decode = DecodeWorker::spawn_with("msk144-boundary-test", run_noting_jobs);
    let mut station = StationSinks::new();
    let mut now = WALL_CLOCK_MS;
    for chunk in air.chunks(240) {
        let started = std::time::Instant::now();
        while state.decode_in_flight && started.elapsed().as_secs() < 30 {
            std::thread::sleep(std::time::Duration::from_millis(5));
            tick(
                &mut state,
                &engine,
                &mut backend,
                &mut rig,
                &mut station,
                now,
            );
        }
        backend.queue_capture(chunk.to_vec());
        tick(
            &mut state,
            &engine,
            &mut backend,
            &mut rig,
            &mut station,
            now,
        );
        now += 20.0;
    }
    assert!(
        drain_decode(
            &mut state,
            &engine,
            &mut backend,
            &mut rig,
            &mut station,
            now,
            now + 10_000.0
        ),
        "every decode the loop started landed"
    );

    let jobs = JOBS.lock().unwrap().clone();
    let from = jobs
        .iter()
        .rev()
        .find(|(pass, _)| *pass == DecodePass::Boundary)
        .map(|&(_, from)| from)
        .unwrap_or_else(|| panic!("the ping period's boundary pass ran; jobs {jobs:?}"));
    // The 14 s pass's audio ends 14 s into the period, give or take the 20 ms tick.
    let end = 14 * 12_000;
    assert!(
        (end - 7168 - 480..=end - 7168 + 480).contains(&from),
        "the boundary pass decodes from one block before 14 s, not {from}; jobs {jobs:?}"
    );

    let e = engine.lock().unwrap();
    let heard: Vec<String> = e
        .band_activity()
        .map(|(_, d)| d.message.trim().to_string())
        .collect();
    for (ping, ..) in PINGS {
        assert!(
            heard.iter().any(|m| m == ping),
            "{ping} reached Band Activity; heard {heard:?}"
        );
    }
}

/// What an early pass decodes from, and when one is held back. Places are ring positions; an
/// early pass's frame starts where the period does (ring position 1000 here).
#[test]
fn an_early_pass_decodes_from_one_block_before_the_last_ones_end() {
    let mut m = MskEarly::default();
    let p = |at: u64| 1_000 + at;
    assert_eq!(
        m.dispatch(7, p(0), p(24_000), 50),
        0,
        "the period's first pass: all of it"
    );
    assert_eq!(m.dispatch(7, p(0), p(48_000), 50), 24_000 - 7168);
    assert_eq!(
        m.dispatch(7, p(0), p(96_000), 50),
        48_000 - 7168,
        "after a pass was missed"
    );
    // The boundary's frame is the ring whole: the same place, wherever its frame starts.
    assert_eq!(m.decode_from(7, p(0) as i64), 96_000 - 7168);
    assert_eq!(
        m.decode_from(7, p(0) as i64 - 500),
        96_000 - 7168 + 500,
        "a frame starting earlier (front padding) decodes from later in it"
    );
    assert_eq!(
        m.decode_from(6, 0),
        0,
        "no early pass in that period: all of it"
    );
    assert_eq!(
        m.dispatch(8, p(0), p(24_000), 50),
        0,
        "a new period starts over"
    );
    assert_eq!(m.dispatch(8, p(0), p(30_000), 50), 24_000 - 7168);
    // Less than a block heard: from the start.
    let mut m = MskEarly::default();
    m.dispatch(1, 0, 3_000, 50);
    assert_eq!(m.dispatch(1, 0, 27_000, 50), 0);
    assert_eq!(m.decode_from(1, 0), 27_000 - 7168);
}

#[test]
fn an_early_pass_that_would_run_into_the_boundary_is_not_started() {
    let mut m = MskEarly::default();
    assert!(
        !m.would_overrun(100.0, 500),
        "nothing measured: nothing held back"
    );
    m.cost = Some((500.0, 50));
    assert!(!m.would_overrun(1_000.0, 50), "0.5 s of work, 1 s left");
    assert!(m.would_overrun(650.0, 50), "0.5 s of work, 0.65 s left");
    // F Tol widened since the measurement: the search is that much wider.
    assert!(
        m.would_overrun(1_000.0, 200),
        "four times the width, 1 s left"
    );
    assert!(
        !m.would_overrun(1_000.0, 20),
        "narrowed: the measured time stands"
    );
    // A landed pass replaces the measurement with its own.
    m.dispatch(1, 0, 24_000, 200);
    m.landed();
    let (ms, ftol) = m.cost.unwrap();
    assert!(ms < 500.0 && ftol == 200);
}
