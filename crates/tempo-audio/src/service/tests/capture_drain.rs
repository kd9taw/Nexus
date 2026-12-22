//! One capture ends, whatever the sound card does, and the decodes do not change for it.
//!
//! The radio loop drains the capture ring every tick, and the same tick unkeys. The drain takes
//! what was queued as it began; a sample that arrives while it runs is the next tick's. These
//! tests drive the real `RadioLoop::step` over the real `CpalBackend::capture`, with no card.

use super::*;
use crate::monitor::SpscRing;
use crate::refilling_ring::RefillingRing;

fn no_reopen(_: &Transport) -> Result<CpalBackend, String> {
    Err("no card in a test".into())
}

/// With a source that refills the ring as fast as it is emptied, a tick still ends, and an over
/// whose time is up is unkeyed in it.
#[test]
fn a_tick_ends_and_unkeys_while_the_card_refills_the_ring() {
    let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
    let ring = Arc::new(SpscRing::new(4096));
    let mut backend = CpalBackend::without_a_card(ring.clone(), 12_000);
    let mut rig = Rig::vox();
    rig.ptt(true).unwrap();
    let mut state = loop_state();
    state.tx_until_ms = Some(50.0);
    let mut station = StationSinks::new();
    let source = RefillingRing::start(ring.clone());
    state
        .step(
            &engine,
            &mut backend,
            &mut rig,
            &no_sinks(),
            100.0,
            &mut no_reopen,
            &mut mock_reopen_rig(),
            &mut station,
        )
        .unwrap();
    assert_eq!(
        source.taken(),
        ring.capacity(),
        "the tick took what was queued as it began, and went on"
    );
    assert!(!rig.keyed, "the over's unkey happened in that tick");
    assert!(state.tx_until_ms.is_none());
}

/// One recorded period, 12 kHz mono.
fn recording(path: &str) -> Vec<f32> {
    let b = std::fs::read(format!("{}/../{path}", env!("CARGO_MANIFEST_DIR"))).expect(path);
    let at = b.windows(4).position(|w| w == b"data").expect("data") + 8;
    b[at..]
        .chunks_exact(2)
        .map(|c| f32::from(i16::from_le_bytes([c[0], c[1]])) / 32768.0)
        .collect()
}

/// `(pass, time into the period (ms), [(message, Hz, DT)])` of every decode pass over the
/// recording's period: silence, the recording, silence, delivered at 48 kHz in 20 ms blocks before
/// each 20 ms tick. The block of the tick at `late_ms` arrives as that tick's drain ends, so the
/// next tick gets it.
type Passes = Vec<(DecodePass, f64, Vec<(String, f32, f32)>)>;
fn passes(tier: Tier, audio: &[f32], late_ms: Option<f64>) -> Passes {
    const TICK: f64 = 20.0;
    const BLOCK: usize = 960;
    let engine = wsjt_engine(tier);
    let period = engine.lock().unwrap().active_slot_secs() * 1000.0;
    let t0 = 1_764_720_000_000.0;
    let per = (period * 48.0) as usize;
    // Half a second more than the period, so the resampler's tail is audio and not the end.
    let mut card = vec![0.0f32; per];
    card.extend(crate::capture_resample::CaptureResampler::new(12_000, 48_000).process(audio));
    card.resize(3 * per, 0.0);

    let ring = Arc::new(SpscRing::new(1 << 16));
    let mut backend = CpalBackend::without_a_card(ring.clone(), 48_000);
    let mut rig = Rig::vox();
    let mut state = loop_state();
    let (job_tx, jobs) = std::sync::mpsc::channel::<WorkerJob>();
    let (results, result_rx) = std::sync::mpsc::channel::<WorkerOut>();
    state.decode = DecodeWorker {
        job_tx: Some(job_tx),
        result_rx,
        handle: None,
    };
    // This run's own decoder memory, and no give-up on the computer's clock: the same audio gives
    // the same decodes however loaded the computer is and whatever other tests decode.
    let ctx = Arc::new(Mutex::new(tempo_fast::DecoderCtx::new()));
    let hour = Instant::now() + Duration::from_secs(3600);
    let mut station = StationSinks::new();
    let mut seen = Vec::new();
    for (i, block) in card.chunks(BLOCK).enumerate() {
        let ms = (i + 1) as f64 * TICK - period;
        let late = late_ms == Some(ms);
        if !late {
            ring.push_slice(block);
        }
        state
            .step(
                &engine,
                &mut backend,
                &mut rig,
                &no_sinks(),
                t0 + ms,
                &mut no_reopen,
                &mut mock_reopen_rig(),
                &mut station,
            )
            .unwrap();
        if late {
            ring.push_slice(block);
        }
        while let Ok(job) = jobs.try_recv() {
            let WorkerJob::Slot(job) = job else {
                continue;
            };
            let job = job
                .with_ctx(ctx.clone())
                .with_give_up_at(hour)
                .with_rescue_give_up_at(hour);
            let (pass, mut lines) = (job.pass(), Vec::new());
            run_worker_job(WorkerJob::Slot(Box::new(job)), &mut |out| {
                if let WorkerOut::Found(d) = &out {
                    let d = d.decode();
                    lines.push((d.message.trim().to_string(), d.freq, d.dt));
                }
                results.send(out).unwrap();
            });
            if (0.0..period).contains(&ms) {
                seen.push((pass, ms, lines));
            }
        }
    }
    seen
}

/// Where a period closes: FT8's full pass reads it at 14.40 s and FT4's only pass at 6.048 s, on
/// the first tick at or past that moment, and the tones ended 1.2 s and 0.5 s before. So a last
/// block that waits one tick holds no part of a signal that is on time: the same stations are
/// decoded, by the same passes at the same moments, and their DT moves by no more than the block.
#[test]
fn a_last_block_that_waits_one_tick_costs_no_decode() {
    for (tier, file, closes) in [
        (Tier::Ft8, "ft8/tests/fixtures/ft8_sample.wav", 14_400.0),
        (Tier::Ft4, "ft4/tests/fixtures/ft4_sample.wav", 6_060.0),
    ] {
        let audio = recording(file);
        let on_time = passes(tier, &audio, None);
        let late = passes(tier, &audio, Some(closes));
        eprintln!("{tier:?} on time {on_time:#?}\n{tier:?} late {late:#?}");
        let last = on_time.last().expect("a pass ran");
        assert_eq!(
            (last.0, last.1),
            (DecodePass::Boundary, closes),
            "{tier:?}: the period closes here"
        );
        assert!(!last.2.is_empty(), "{tier:?}: and it decodes");
        assert_eq!(on_time.len(), late.len(), "{tier:?}: the same passes");
        for (a, b) in on_time.iter().zip(&late) {
            assert_eq!((a.0, a.1), (b.0, b.1), "{tier:?}: at the same moments");
            let names = |p: &[(String, f32, f32)]| {
                let mut n: Vec<_> = p.iter().map(|l| l.0.clone()).collect();
                n.sort();
                n
            };
            assert_eq!(names(&a.2), names(&b.2), "{tier:?} {:?}", a.0);
            for (msg, _, dt) in &a.2 {
                let other = b.2.iter().find(|l| l.0 == *msg).unwrap().2;
                assert!((dt - other).abs() <= 0.03, "{msg}: DT {dt} and {other}");
            }
        }
    }
}
