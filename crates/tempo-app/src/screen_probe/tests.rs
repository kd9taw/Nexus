//! The screen probes: the reduction keeps the peak and where it fell (the load is at the END of a
//! pass, and an average would hide it), the segments follow the events, and BASE is trusted only
//! when nothing overlapped it.

use super::*;
use crate::decode_load::{PassKind, PassSpec};
use crate::dto::Tier;
use std::sync::mpsc;

fn spec() -> PassSpec {
    PassSpec {
        kind: PassKind::Full,
        tier: Tier::Ft8,
        preset: Some(JtdxPreset::Keen),
        chosen: JtdxPreset::Keen,
        threads: 6,
        budget: Some(crate::engine::JTDX_FULL_PASS_BUDGET),
        deferred: false,
    }
}

fn measure(ms: u64) -> PassMeasure {
    PassMeasure {
        spec: spec(),
        took: Duration::from_millis(ms),
        decodes: 14,
    }
}

const FAST: Timing = Timing {
    pre: Duration::from_secs(1),
    handback: Duration::from_millis(100),
    base_after_boundary: Duration::from_millis(50),
    base: Duration::from_millis(250),
    fold_wait: Duration::from_secs(1),
    boundary_wait: Duration::from_millis(300),
    keep_armed: Duration::from_secs(3),
};

/// A CPU whose busy share a test sets (0.0-1.0), read as cumulative (busy, total) ticks.
fn fake_cpu() -> (CpuReader, Arc<Mutex<f64>>) {
    let share = Arc::new(Mutex::new(0.1));
    let s = Arc::clone(&share);
    let mut acc = (0u64, 0u64);
    (
        Box::new(move || {
            let busy = (*s.lock().unwrap() * 1000.0) as u64;
            acc = (acc.0 + busy, acc.1 + 1000);
            Some(acc)
        }),
        share,
    )
}

fn probe(cpu: Option<CpuReader>) -> (Arc<Probe>, mpsc::Receiver<Record>) {
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let p = Probe::new(
        Box::new(move |r| {
            let _ = tx.lock().unwrap().send(r);
        }),
        FAST,
        16,
        cpu,
    );
    (p, rx)
}

/// A stand-in for the window's main thread: runs what is posted, in order; held busy on demand.
fn fake_main_thread() -> (MainPoster, Arc<Mutex<()>>) {
    let busy = Arc::new(Mutex::new(()));
    let (tx, rx) = mpsc::channel::<Box<dyn FnOnce() + Send>>();
    let held = Arc::clone(&busy);
    std::thread::spawn(move || {
        for f in rx {
            let _g = held.lock().unwrap();
            f();
        }
    });
    let tx = Mutex::new(tx);
    (Box::new(move |f| tx.lock().unwrap().send(f).is_ok()), busy)
}

fn full(rx: &mpsc::Receiver<Record>) -> PassReport {
    match rx.recv_timeout(Duration::from_secs(10)).expect("a record") {
        Record::Full(r) => *r,
        Record::Early(m) => panic!("expected a full pass, got the early one {m:?}"),
    }
}

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

/// A 1 s pass across a boundary at 0.6 s, CPU busy sampled every 100 ms: 2 cores for its first
/// 80 %, then the end-weighted burst, 15.5 of 16 cores, in its last fifth.
fn end_weighted() -> Timeline {
    let t0 = Instant::now();
    let mut tl = Timeline::new(t0);
    tl.boundary = Some(t0 + ms(600));
    tl.done = Some(t0 + ms(1_000));
    tl.cpu_probed = true;
    for i in 1..=10u64 {
        let at = t0 + ms(i * 100);
        let seg = if at < t0 + ms(600) {
            Seg::PassA
        } else {
            Seg::PassB
        };
        let value = if i >= 9 { 15.5 } else { 2.0 };
        tl.samples.push(Sample {
            at,
            seg,
            kind: Kind::Busy,
            value,
        });
    }
    tl
}

#[test]
fn the_peak_of_an_end_weighted_pass_is_kept_where_it_fell_not_averaged_away() {
    let tl = end_weighted();
    let r = reduce(&tl, Kind::Busy);
    let (peak, seg, off, frac) = r.peak.expect("a peak");
    assert_eq!(peak, 15.5, "the peak itself, not a mean of the pass");
    assert_eq!(seg, Seg::PassB, "after t = 0");
    assert_eq!(
        off,
        Some(300),
        "300 ms after the boundary: the first burst sample"
    );
    assert!(frac >= 0.8, "in the pass's last fifth: {frac}");
    assert_eq!(r.last20, Some((15.5, 15.5)));
    assert_eq!(r.first80, Some(2.0));
    // An implementation that averaged the pass would say about 4.7 cores: nowhere near the burst.
    let mean: f64 = tl.samples.iter().map(|s| s.value).sum::<f64>() / tl.samples.len() as f64;
    assert!(peak - mean > 10.0, "mean {mean}");
    // PASS-A's peak is the quiet part; PASS-B's is the burst.
    assert_eq!(r.segs[Seg::PassA.idx()], Some((2.0, 2.0)));
    assert_eq!(r.segs[Seg::PassB.idx()].map(|(p, _)| p), Some(15.5));
    // Written as free cores: the fewest free, in PASS-B.
    let mut report_line = probe_fields("free", &r, Some(16));
    report_line.push(' ');
    assert!(
        report_line.contains("free.peak=0.5@pass_b t0+300ms frac=0.90 "),
        "{report_line}"
    );
    assert!(
        report_line.contains("free.last20=0.5/0.5 free.first80=14.0"),
        "{report_line}"
    );
}

#[test]
fn a_peak_before_the_boundary_has_a_negative_offset() {
    let mut tl = end_weighted();
    for s in tl.samples.iter_mut() {
        s.value = if s.at == tl.started + ms(300) {
            9.0
        } else {
            1.0
        };
    }
    let (_, seg, off, _) = reduce(&tl, Kind::Busy).peak.unwrap();
    assert_eq!((seg, off), (Seg::PassA, Some(-300)));
}

#[test]
fn the_class_is_the_peak_against_the_baseline() {
    assert_eq!(classify(Some(10.0), Some(40.0)), ScreenClass::Clear);
    assert_eq!(classify(Some(10.0), Some(40.1)), ScreenClass::Strained);
    assert_eq!(classify(Some(10.0), Some(90.0)), ScreenClass::Strained);
    assert_eq!(classify(Some(10.0), Some(90.1)), ScreenClass::Stuttering);
    assert_eq!(classify(None, Some(500.0)), ScreenClass::Unknown);
    assert_eq!(classify(Some(10.0), None), ScreenClass::Unknown);
}

#[test]
fn proc_stat_reads_busy_and_total() {
    assert_eq!(
        proc_stat_times("cpu  100 5 50 800 40 3 2 0 0 0"),
        Some((160, 1000))
    );
    assert_eq!(
        proc_stat_times("cpu0 1 2 3 4"),
        None,
        "only the aggregate line"
    );
    assert_eq!(proc_stat_times("cpu 1 2"), None);
}

#[test]
fn the_segments_follow_the_events_and_a_stall_after_t0_lands_in_pass_b() {
    let (cpu, share) = fake_cpu();
    let (p, rx) = probe(Some(cpu));
    let (poster, main) = fake_main_thread();
    p.set_main_thread_poster(poster);
    p.early_started();
    std::thread::sleep(ms(500)); // the sampler runs: PRE will have readings
    let token = p.pass_started();
    p.decode_found();
    std::thread::sleep(ms(150));
    p.boundary(true);
    p.decode_found();
    p.decode_found();
    *share.lock().unwrap() = 0.95;
    // Any probe posted before t = 0 runs now, while the main thread is free.
    std::thread::sleep(ms(20));
    {
        // The window's main thread is held 250 ms just after t = 0.
        let _g = main.lock().unwrap();
        std::thread::sleep(ms(250));
    }
    std::thread::sleep(ms(100));
    *share.lock().unwrap() = 0.1;
    token.finish(measure(500));
    p.folded();
    p.window_event(); // in HANDBACK
    let r = full(&rx);
    assert_eq!(r.keyed, Some(true));
    assert_eq!((r.found_before, r.found_after), (1, 2));
    assert!(
        r.boundary_ms.is_some_and(|b| (140..400).contains(&b)),
        "{r:?}"
    );
    let main = r.main.expect("probed");
    let (peak, seg, off, _) = main.peak.expect("a main-thread peak");
    assert_eq!(seg, Seg::PassB, "{main:?}");
    assert!(peak >= 150.0 && off.is_some_and(|o| o >= 0), "{main:?}");
    for seg in [Seg::PassA, Seg::Handback, Seg::Base] {
        assert!(
            main.segs[seg.idx()].is_some(),
            "main probed in {seg:?}: {main:?}"
        );
        assert!(r.wake.segs[seg.idx()].is_some(), "wake probed in {seg:?}");
    }
    let busy = r.busy.expect("cpu probed");
    assert!(
        busy.segs[Seg::Pre.idx()].is_some(),
        "PRE from the running sampler"
    );
    assert!(
        busy.segs[Seg::PassB.idx()].unwrap().0 > 12.0,
        "the burst after t0: {busy:?}"
    );
    assert_eq!(r.contaminated, None, "{r:?}");
    assert!(r.baseline_main.is_some());
    assert_eq!(r.class_main, ScreenClass::Stuttering, "{r:?}");
    assert_eq!(r.drags[Seg::Handback.idx()], 1);
    let line = pass_line(&r);
    assert!(
        line.starts_with("kind=full path=normal tier=FT8 "),
        "{line}"
    );
    assert!(!line.contains("pass_b=none"), "{line}");
    assert!(
        line.contains("keyed=1 found_before_t0=1 found_after_t0=2"),
        "{line}"
    );
    assert!(line.contains("class_main=stuttering"), "{line}");
    assert!(
        line.contains("drags=pre:0,pass_a:0,pass_b:0,handback:1,base:0"),
        "{line}"
    );
}

#[test]
fn a_pass_done_before_the_boundary_has_no_pass_b_and_base_waits_for_the_boundary() {
    let (p, rx) = probe(None);
    let token = p.pass_started();
    std::thread::sleep(ms(50));
    token.finish(measure(50));
    p.folded();
    // HANDBACK ends 100 ms after the fold; the boundary comes at 300 ms, so BASE starts 50 ms
    // after it, never straddling it (FT4's case).
    std::thread::sleep(ms(250));
    p.boundary(false);
    let boundary = Instant::now();
    let r = full(&rx);
    assert!(Instant::now() >= boundary + FAST.base_after_boundary + FAST.base);
    assert_eq!(r.keyed, Some(false));
    assert!(r.wake.segs[Seg::PassB.idx()].is_none());
    let line = pass_line(&r);
    assert!(line.contains(" pass_b=none "), "{line}");
    assert!(line.contains("wake.pass_b=none"), "{line}");
    assert!(line.contains("main=not-probed"), "{line}");
    assert!(line.contains("free=unknown"), "{line}");
}

#[test]
fn a_pass_starting_inside_base_contaminates_it() {
    let (p, rx) = probe(None);
    let t = p.pass_started();
    p.boundary(false);
    t.finish(measure(10));
    p.folded();
    std::thread::sleep(ms(200)); // into BASE
    let next = p.pass_started();
    let r = full(&rx);
    assert_eq!(r.contaminated, Some("next-pass"));
    assert_eq!(r.baseline_wake, None, "a contaminated BASE is no baseline");
    assert_eq!(r.class_wake, ScreenClass::Unknown);
    assert!(pass_line(&r).contains("base=contaminated:next-pass"));
    drop(next);
}

#[test]
fn with_no_boundary_base_starts_after_waiting_for_one() {
    let (p, rx) = probe(None);
    let t = p.pass_started();
    t.finish(measure(10));
    p.folded();
    let r = full(&rx);
    assert_eq!((r.boundary_ms, r.keyed), (None, None));
    assert_eq!(r.contaminated, None);
    assert!(pass_line(&r).contains("boundary_ms=none keyed=none"));
}

#[test]
fn a_pass_that_panicked_reports_nothing_and_the_next_one_reports() {
    let (p, rx) = probe(None);
    drop(p.pass_started());
    assert!(rx.recv_timeout(ms(800)).is_err());
    let t = p.pass_started();
    t.finish(measure(10));
    p.folded();
    assert_eq!(full(&rx).measure, measure(10));
}

#[test]
fn the_early_pass_is_its_own_record() {
    let (p, rx) = probe(None);
    p.early_started();
    p.early_done(PassMeasure {
        spec: PassSpec {
            kind: PassKind::Early,
            preset: None,
            threads: 1,
            budget: None,
            ..spec()
        },
        took: ms(640),
        decodes: 9,
    });
    let r = rx.recv_timeout(Duration::from_secs(2)).unwrap();
    assert_eq!(
        record_line(&r),
        "kind=early tier=FT8 decoder=standard took_ms=640 decodes=9"
    );
}

#[test]
fn the_summary_is_written_every_five_minutes_of_passes() {
    let mut s = Summary::default();
    let t0 = Instant::now();
    let r = |took| {
        let mut tl = Timeline::new(t0);
        tl.done = Some(t0 + ms(took));
        tl.measure = Some(measure(took));
        let p = Probe::new(Box::new(|_| {}), FAST, 16, None);
        let mut st = State::default();
        match p.close(&mut st, tl) {
            Some(Record::Full(r)) => *r,
            _ => unreachable!(),
        }
    };
    assert!(s.push(&r(800), 3, t0).is_none());
    assert!(s.push(&r(3_000), 4, t0 + Duration::from_secs(15)).is_none());
    let line = s
        .push(&r(900), 5, t0 + SUMMARY_EVERY)
        .expect("five minutes after the first pass");
    assert!(
        line.starts_with("summary passes=3 tier=FT8 decoder=jtdx preset=keen chosen=keen threads=6 cores=16 median_ms=900 worst_ms=3000 late=1 dropped=2 "),
        "{line}"
    );
    assert!(line.contains("main_worst_ms=none"), "{line}");
    assert!(s
        .push(&r(800), 5, t0 + SUMMARY_EVERY + Duration::from_secs(15))
        .is_none());
}

#[test]
fn a_main_thread_that_never_answers_counts_its_wait_when_the_pass_closes() {
    let (p, rx) = probe(None);
    // Accepts every post and never runs one: the window's main thread is frozen.
    let kept = Arc::new(Mutex::new(Vec::<Box<dyn FnOnce() + Send>>::new()));
    let k = Arc::clone(&kept);
    p.set_main_thread_poster(Box::new(move |f| {
        k.lock().unwrap().push(f);
        true
    }));
    let token = p.pass_started();
    std::thread::sleep(ms(150));
    p.boundary(true);
    std::thread::sleep(ms(150));
    token.finish(measure(300));
    p.folded();
    let r = full(&rx);
    assert_eq!(
        kept.lock().unwrap().len(),
        1,
        "one post outstanding, never a flood"
    );
    let main = r.main.expect("probed");
    // The one post went out at the start of PASS-A and waited until the record closed, after
    // HANDBACK and BASE: the whole wait is its delay, in the segment it was posted in.
    let (peak, mean) = main.segs[Seg::PassA.idx()].expect("counted in PASS-A");
    assert!(peak >= 500.0 && peak == mean, "{main:?}");
    assert_eq!(main.peak.map(|p| p.1), Some(Seg::PassA));
    assert_eq!(main.screen_peak, Some(peak));
}

#[test]
fn a_post_still_waiting_when_the_next_pass_overruns_base_is_counted() {
    let (p, rx) = probe(None);
    let (poster, main) = fake_main_thread();
    p.set_main_thread_poster(poster);
    let t = p.pass_started();
    p.boundary(false);
    t.finish(measure(10));
    p.folded();
    std::thread::sleep(ms(150)); // HANDBACK over, into BASE
    let held = main.lock().unwrap(); // the main thread freezes inside BASE
    std::thread::sleep(ms(80));
    let next = p.pass_started(); // the next pass arrives inside BASE
    let r = full(&rx);
    drop(held);
    assert_eq!(r.contaminated, Some("next-pass"));
    let base = r.main.unwrap().segs[Seg::Base.idx()].expect("a BASE probe");
    assert!(
        base.0 >= 20.0,
        "the frozen post's wait so far counted: {base:?}"
    );
    drop(next);
}

#[test]
fn the_class_counts_the_handback_too() {
    let t0 = Instant::now();
    let mut tl = Timeline::new(t0);
    tl.boundary = Some(t0 + ms(600));
    tl.done = Some(t0 + ms(1_000));
    for (at, seg, v) in [
        (300, Seg::PassA, 5.0),
        (800, Seg::PassB, 8.0),
        // The fold and the window's render of it: the stall is in the hand-back.
        (1_200, Seg::Handback, 140.0),
        (2_000, Seg::Base, 300.0),
    ] {
        tl.samples.push(Sample {
            at: t0 + ms(at),
            seg,
            kind: Kind::Main,
            value: v,
        });
    }
    let r = reduce(&tl, Kind::Main);
    assert_eq!(
        r.peak.map(|p| p.0),
        Some(8.0),
        "the pass's own peak is PASS-A and PASS-B"
    );
    assert_eq!(
        r.screen_peak,
        Some(140.0),
        "the screen is judged over the hand-back too, not BASE"
    );
    assert_eq!(classify(Some(5.0), r.screen_peak), ScreenClass::Stuttering);
}

#[test]
fn other_load_rising_in_base_contaminates_it() {
    let (cpu, share) = fake_cpu();
    let (p, rx) = probe(Some(cpu));
    p.early_started();
    std::thread::sleep(ms(500)); // PRE: 0.1 of 16 cores busy
    let t = p.pass_started();
    p.boundary(false);
    std::thread::sleep(ms(100));
    t.finish(measure(100));
    p.folded();
    // Another program takes half the machine just as BASE opens: 8 cores, 6.4 above PRE.
    *share.lock().unwrap() = 0.5;
    let r = full(&rx);
    let busy = r.busy.expect("cpu probed");
    assert!(busy.segs[Seg::Pre.idx()].is_some() && busy.segs[Seg::Base.idx()].is_some());
    assert_eq!(r.contaminated, Some("other-load"), "{busy:?}");
    assert_eq!(r.baseline_wake, None, "not used as a baseline");
    assert!(pass_line(&r).contains("base=contaminated:other-load"));
}

#[test]
fn webview_readings_land_in_their_own_segments_even_when_they_arrive_late() {
    let (p, rx) = probe(None);
    let t = p.pass_started();
    let start = Instant::now();
    std::thread::sleep(ms(60));
    p.boundary(true);
    std::thread::sleep(ms(60));
    t.finish(measure(120));
    p.folded();
    // The webview's batch arrives after the worker is done: a reading from PASS-A, a 180 ms long
    // task in PASS-B, one from the second before the pass (PRE) and one from before that
    // (dropped).
    p.webview(&[
        (start + ms(20), 4.0),
        (start + ms(90), 180.0),
        (start.checked_sub(ms(500)).unwrap(), 30.0),
        (start.checked_sub(ms(1_500)).unwrap(), 999.0),
    ]);
    let r = full(&rx);
    let w = r.webview.expect("the webview reported in");
    assert_eq!(
        w.segs[Seg::Pre.idx()],
        Some((30.0, 30.0)),
        "PRE kept, the older one dropped"
    );
    assert_eq!(w.segs[Seg::PassA.idx()], Some((4.0, 4.0)));
    assert_eq!(w.segs[Seg::PassB.idx()], Some((180.0, 180.0)));
    assert_eq!(w.peak.map(|p| (p.0, p.1)), Some((180.0, Seg::PassB)));
    let line = pass_line(&r);
    assert!(line.contains("webview.pass_b=180.0/180.0"), "{line}");
}

#[test]
fn without_webview_readings_the_line_says_so() {
    let (p, rx) = probe(None);
    let t = p.pass_started();
    t.finish(measure(10));
    p.folded();
    assert!(pass_line(&full(&rx)).contains("webview=not-probed"));
}

/// A batch of readings, each this many ms late (the moment is not what [`PageLate`] reads).
fn late(ms: &[f64]) -> Vec<(f64, f64)> {
    ms.iter().map(|&v| (0.0, v)).collect()
}

#[test]
fn a_badly_late_page_is_said_once_and_not_again_inside_its_window() {
    let mut page = PageLate::new();
    let t0 = Instant::now();
    let after = |s: u64| t0 + Duration::from_secs(s);
    assert_eq!(page.note(t0, &late(&[3.0, 600.0])), None);
    assert_eq!(page.note(after(1), &late(&[500.0])), None);
    assert_eq!(
        page.note(after(2), &late(&[930.4])).as_deref(),
        Some(
            "the window's page ran 500 ms or more late 3 times within a minute, around FT decodes \
             (worst 930 ms)"
        )
    );
    // Still late all through the quiet stretch: nothing.
    for s in 3..302 {
        assert_eq!(page.note(after(s), &late(&[900.0, 900.0])), None, "{s} s");
    }
    // Past it, and still late: once more.
    assert_eq!(page.note(after(302), &late(&[900.0, 900.0])), None);
    assert!(page.note(after(303), &late(&[900.0])).is_some());
    assert_eq!(page.note(after(304), &late(&[900.0; 5])), None);
}

#[test]
fn a_healthy_page_writes_no_late_line() {
    let mut page = PageLate::new();
    let t0 = Instant::now();
    // An hour of batches: a page that keeps up, with busy redraws just under the threshold, and
    // one long gap every two minutes (the computer slept, or the window was hidden), reported by
    // the timer and as a long task both.
    for i in 0..7_200u64 {
        let now = t0 + Duration::from_millis(500 * i);
        let batch = if i % 240 == 0 {
            late(&[60_000.0, 60_000.0])
        } else {
            late(&[0.0, 4.0, 60.0, 215.0, 499.0])
        };
        assert_eq!(page.note(now, &batch), None, "batch {i}");
    }
    // Readings that are no measurement count for nothing.
    assert_eq!(
        page.note(t0, &late(&[f64::NAN, f64::INFINITY, -900.0])),
        None
    );
}
