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

/// `(pass, time into the period (ms), [(message, Hz, DT)])` of every decode pass over the
/// middle one of three periods: silence, `audio` (12 kHz), silence. The card delivers at 48 kHz, a
/// 20 ms block before each 20 ms tick; the block of the tick at `late_ms` arrives as that tick's
/// drain ends, so the next tick gets it.
type Passes = Vec<(DecodePass, f64, Vec<(String, f32, f32)>)>;
fn passes(tier: Tier, audio: &[f32], late_ms: Option<f64>) -> Passes {
    const TICK: f64 = 20.0;
    const BLOCK: usize = 960;
    let engine = wsjt_engine(tier);
    let period = engine.lock().unwrap().active_slot_secs() * 1000.0;
    let t0 = 1_764_720_000_000.0;
    let per = (period * 48.0) as usize;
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
    // No give-up on the computer's clock: a loaded computer finds what an idle one does.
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
            let job = job.with_give_up_at(hour).with_rescue_give_up_at(hour);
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
/// the first tick at or past that moment, and the tones of a station on time ended 1.2 s and 0.5 s
/// before. So a last block that waits one tick holds no part of its signal: the same passes run at
/// the same moments and decode it, and its DT moves by no more than the block.
#[test]
fn a_last_block_that_waits_one_tick_costs_no_decode() {
    use tempo_core::modes::ModeKind;
    const CQ: &str = "CQ K1ABC FN42";
    for (tier, kind, closes) in [
        (Tier::Ft8, ModeKind::Ft8, 14_400.0),
        (Tier::Ft4, ModeKind::Ft4, 6_060.0),
    ] {
        let audio = wsjt_slot_audio(kind, CQ, kind.capture_samples());
        let on_time = passes(tier, &audio, None);
        let late = passes(tier, &audio, Some(closes));
        let when = |p: &Passes| p.iter().map(|x| (x.0, x.1)).collect::<Vec<_>>();
        assert_eq!(when(&on_time), when(&late), "{tier:?}: the same passes");
        assert_eq!(
            when(&on_time).last(),
            Some(&(DecodePass::Boundary, closes)),
            "{tier:?}: the period closes here"
        );
        let dt = |p: &Passes| {
            let heard = p.iter().flat_map(|x| &x.2).find(|l| l.0 == CQ);
            heard.map(|l| l.2)
        };
        let (a, b) = (dt(&on_time), dt(&late));
        let (Some(a), Some(b)) = (a, b) else {
            panic!("{tier:?}: decoded on time {a:?}, with the late block {b:?}");
        };
        assert!((a - b).abs() <= 0.03, "{tier:?}: DT {a} and {b}");
    }
}
