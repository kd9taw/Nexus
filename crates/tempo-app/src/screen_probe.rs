//! Does a decode pass make the screen stutter? Two native probes that watch, during each measured
//! full pass and for a short while after it, and write what they saw to the diagnostic log.
//!
//! # Why native
//!
//! The decoder runs at normal priority beside the window's own threads. Dragging the window while a
//! Keen or Ludicrous pass runs was seen to stutter, and a window move runs no JavaScript at all, so
//! a webview-side probe cannot see it: the stutter is native starvation. Two probes, both cheap:
//!
//! 1. **Main-thread round trip.** Every [`MAIN_EVERY`] a no-op is posted to the window's main
//!    thread (the one that handles window move and resize messages) through a poster the desktop
//!    shell installs ([`set_main_thread_poster`]), and the time until it runs is the delay. One
//!    post is outstanding at a time, so a stalled main thread is not flooded; a post still waiting
//!    counts its wait so far. Without a poster (a headless station, a test) this probe is simply
//!    absent.
//! 2. **Wake latency.** The probe thread sleeps [`WAKE_STEP`] in a loop and records how far it
//!    overslept. A machine with no free core shows it at once. (Windows' default timer is coarse,
//!    about 15.6 ms, so its idle oversleep is several ms; the baseline below is what makes the
//!    number readable.)
//!
//! Each pass's worst delays are compared with a **baseline**: the same probes for [`BASELINE`]
//! right after the pass ends, the same machine minus the decode, so a slow computer or a window
//! being dragged anyway is not read as the decoder's doing.
//!
//! # Cost
//!
//! One thread, started at the first measured pass, blocked on a condition variable whenever no pass
//! or baseline is running: nothing at all when idle. During a pass it wakes every 10 ms for a clock
//! read and posts a no-op to the main thread every 50 ms. It never touches the engine, the decoder
//! or the audio, and nothing reads its result back into a decision: it changes nothing about what
//! is decoded or when.
//!
//! # What it writes
//!
//! Per pass, a `decode-load` line at the DEBUG tier ("Extra detail in the diagnostic log"), which is
//! where per-period decode detail belongs; and every [`SUMMARY_EVERY`] while passes run, one INFO
//! summary line, so a log sent in without the extra detail still says how the decoder and the
//! screen fared.

use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::decode_load::PassMeasure;
use crate::settings::JtdxPreset;

/// How often the main thread is probed during a pass.
pub const MAIN_EVERY: Duration = Duration::from_millis(50);
/// The wake-latency probe's sleep.
pub const WAKE_STEP: Duration = Duration::from_millis(10);
/// How long after a pass the same probes run as its baseline.
pub const BASELINE: Duration = Duration::from_secs(1);
/// How often the INFO summary is written while passes run.
pub const SUMMARY_EVERY: Duration = Duration::from_secs(5 * 60);

/// Runs a closure on the window's main thread; `false` when it could not be posted.
pub type MainPoster = Box<dyn Fn(Box<dyn FnOnce() + Send>) -> bool + Send + Sync>;
/// Where a finished pass's report goes.
pub type ReportSink = Box<dyn Fn(PassReport) + Send + Sync>;

/// What the probes saw in one window (the pass, or its baseline).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Stats {
    /// Main-thread probes answered (or still waiting when the window closed), and the worst delay.
    pub main_n: u32,
    pub main_worst: Duration,
    /// Wake-latency samples, and the worst oversleep.
    pub wake_n: u32,
    pub wake_worst: Duration,
}

impl Stats {
    fn main(&mut self, d: Duration) {
        self.main_n += 1;
        self.main_worst = self.main_worst.max(d);
    }
    fn wake(&mut self, d: Duration) {
        self.wake_n += 1;
        self.wake_worst = self.wake_worst.max(d);
    }
}

/// One measured pass and what the screen probes saw during it and after it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PassReport {
    pub measure: PassMeasure,
    pub pass: Stats,
    pub baseline: Stats,
    /// A main-thread poster was installed: without one, `main_*` is empty by construction.
    pub main_probed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Window {
    Pass,
    Baseline,
}

#[derive(Default)]
struct State {
    /// Passes running (one, in practice: the radio loop runs one decode at a time).
    active: u32,
    pass: Stats,
    baseline: Stats,
    /// The finished pass waiting for its baseline to end.
    pending: Option<PassMeasure>,
    baseline_until: Option<Instant>,
    /// The main-thread probe in flight: its id, when it was posted, and for which window.
    outstanding: Option<(u64, Instant, Window)>,
    next_id: u64,
    thread_started: bool,
}

impl State {
    fn stats(&mut self, w: Window) -> &mut Stats {
        match w {
            Window::Pass => &mut self.pass,
            Window::Baseline => &mut self.baseline,
        }
    }

    /// Close the pending pass's report (its baseline over, or cut short by the next pass).
    fn take_report(&mut self, main_probed: bool, now: Instant) -> Option<PassReport> {
        let measure = self.pending.take()?;
        // A main-thread probe still waiting has waited at least this long: that counts.
        if let Some((_, at, w)) = self.outstanding.take() {
            self.stats(w).main(now.saturating_duration_since(at));
        }
        self.baseline_until = None;
        Some(PassReport {
            measure,
            pass: std::mem::take(&mut self.pass),
            baseline: std::mem::take(&mut self.baseline),
            main_probed,
        })
    }
}

/// The probes. One per process in the app ([`global`]); a test builds its own.
pub struct Probe {
    state: Mutex<State>,
    wake: Condvar,
    poster: Mutex<Option<Arc<MainPoster>>>,
    sink: ReportSink,
    baseline: Duration,
}

impl Probe {
    /// Probes that hand each finished pass's report to `sink`, with a baseline of `baseline`.
    pub fn new(sink: ReportSink, baseline: Duration) -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::new(State::default()),
            wake: Condvar::new(),
            poster: Mutex::new(None),
            sink,
            baseline,
        })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn poster(&self) -> Option<Arc<MainPoster>> {
        self.poster
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    /// Install the main-thread poster (the desktop shell, once at startup).
    pub fn set_main_thread_poster(&self, p: MainPoster) {
        *self.poster.lock().unwrap_or_else(|e| e.into_inner()) = Some(Arc::new(p));
    }

    /// A measured pass starts. The returned token ends it: [`PassToken::finish`] with what it
    /// measured, or dropped (a contained panic) with nothing reported.
    pub fn pass_started(self: &Arc<Self>) -> PassToken {
        let report = {
            let mut st = self.lock();
            let report = if st.active == 0 {
                // A pass that starts inside the last one's baseline closes that report early.
                let r = st.take_report(self.poster().is_some(), Instant::now());
                st.pass = Stats::default();
                r
            } else {
                None
            };
            st.active += 1;
            if !st.thread_started {
                st.thread_started = true;
                let me = Arc::clone(self);
                let spawned = std::thread::Builder::new()
                    .name("nexus-screen-probe".into())
                    .spawn(move || me.run());
                if spawned.is_err() {
                    st.thread_started = false; // try again next pass; nothing is probed this one
                }
            }
            report
        };
        self.wake.notify_all();
        if let Some(r) = report {
            (self.sink)(r);
        }
        PassToken {
            probe: Arc::clone(self),
            done: false,
        }
    }

    fn end_pass(&self, measure: Option<PassMeasure>) {
        let mut st = self.lock();
        st.active = st.active.saturating_sub(1);
        if let Some(m) = measure {
            st.pending = Some(m);
            st.baseline = Stats::default();
            st.baseline_until = Some(Instant::now() + self.baseline);
        }
        drop(st);
        self.wake.notify_all();
    }

    /// The probe thread: asleep unless a pass or a baseline is running.
    fn run(self: Arc<Self>) {
        let mut since_main = Duration::ZERO;
        loop {
            {
                let mut st = self.lock();
                while st.active == 0 && st.baseline_until.is_none() {
                    since_main = MAIN_EVERY; // probe the main thread at once when the next pass starts
                    st = self.wake.wait(st).unwrap_or_else(|e| e.into_inner());
                }
            }
            let t0 = Instant::now();
            std::thread::sleep(WAKE_STEP);
            let now = Instant::now();
            let slept = now.saturating_duration_since(t0);
            since_main += slept;
            let mut report = None;
            let mut post = None;
            {
                let mut st = self.lock();
                let window = if st.active > 0 {
                    Window::Pass
                } else {
                    Window::Baseline
                };
                st.stats(window).wake(slept.saturating_sub(WAKE_STEP));
                if st.active == 0 && st.baseline_until.is_some_and(|until| now >= until) {
                    report = st.take_report(self.poster().is_some(), now);
                } else if since_main >= MAIN_EVERY && st.outstanding.is_none() {
                    if let Some(p) = self.poster() {
                        since_main = Duration::ZERO;
                        let id = st.next_id;
                        st.next_id += 1;
                        st.outstanding = Some((id, now, window));
                        post = Some((p, id, now));
                    }
                }
            }
            if let Some((poster, id, at)) = post {
                let me = Arc::clone(&self);
                let sent = poster(Box::new(move || me.main_ran(id, at)));
                if !sent {
                    let mut st = self.lock();
                    if st.outstanding.is_some_and(|(o, _, _)| o == id) {
                        st.outstanding = None;
                    }
                }
            }
            if let Some(r) = report {
                (self.sink)(r);
            }
        }
    }

    /// A main-thread probe ran: its delay counts for the window it was posted in, unless that
    /// window's report has already closed (it then counted its wait so far).
    fn main_ran(&self, id: u64, at: Instant) {
        let now = Instant::now();
        let mut st = self.lock();
        if let Some((o, _, w)) = st.outstanding {
            if o == id {
                st.outstanding = None;
                st.stats(w).main(now.saturating_duration_since(at));
            }
        }
    }
}

/// A measured pass in progress ([`Probe::pass_started`]).
pub struct PassToken {
    probe: Arc<Probe>,
    done: bool,
}

impl PassToken {
    /// The pass finished: report it with `measure` once its baseline has run.
    pub fn finish(mut self, measure: PassMeasure) {
        self.done = true;
        self.probe.end_pass(Some(measure));
    }
}

impl Drop for PassToken {
    fn drop(&mut self) {
        if !self.done {
            self.probe.end_pass(None);
        }
    }
}

/// The app's probes: reports go to the diagnostic log ([`log_report`]).
pub fn global() -> &'static Arc<Probe> {
    static GLOBAL: OnceLock<Arc<Probe>> = OnceLock::new();
    GLOBAL.get_or_init(|| {
        let summary = Mutex::new(Summary::default());
        Probe::new(
            Box::new(move |r| {
                log_report(&r);
                let line = summary
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .push(&r, Instant::now());
                if let Some(line) = line {
                    tempo_core::applog::info("decode-load", &line);
                }
            }),
            BASELINE,
        )
    })
}

/// Install the app's main-thread poster (the desktop shell's `run_on_main_thread`).
pub fn set_main_thread_poster(p: MainPoster) {
    global().set_main_thread_poster(p);
}

/// Write one pass's report at the DEBUG tier (formatted only when that tier is on).
fn log_report(r: &PassReport) {
    if tempo_core::applog::debug_enabled() {
        tempo_core::applog::debug("decode-load", &pass_line(r));
    }
}

fn ms(d: Duration) -> u128 {
    d.as_millis()
}

/// What a pass ran, as the log says it: "FT8 Keen", "FT8 Easy (stepped down from Keen)",
/// "FT8 standard decoder".
fn ran(m: &PassMeasure) -> String {
    let name = |p: JtdxPreset| match p {
        JtdxPreset::Easy => "Easy",
        JtdxPreset::Keen => "Keen",
        JtdxPreset::Ludicrous => "Ludicrous",
        JtdxPreset::Custom => "Custom",
    };
    let tier = m.spec.tier.label();
    match m.spec.preset {
        None => format!("{tier} standard decoder"),
        Some(p) if p != m.spec.chosen => {
            format!(
                "{tier} {} (stepped down from {})",
                name(p),
                name(m.spec.chosen)
            )
        }
        Some(p) => format!("{tier} {}", name(p)),
    }
}

fn screen(s: &Stats, main_probed: bool) -> String {
    let main = if main_probed {
        format!(
            "main thread worst {} ms ({} probes)",
            ms(s.main_worst),
            s.main_n
        )
    } else {
        "main thread not probed".to_string()
    };
    format!(
        "{main}, wake worst {} ms ({} samples)",
        ms(s.wake_worst),
        s.wake_n
    )
}

/// One pass's DEBUG line.
pub fn pass_line(r: &PassReport) -> String {
    let m = &r.measure;
    format!(
        "{} on {} of {} cores: {} ms of {} ms{}; screen during the pass: {}; after it: {}",
        ran(m),
        m.spec.threads,
        crate::decode_load::logical_cores(),
        ms(m.took),
        ms(m.spec.budget),
        if m.late() { " (LATE)" } else { "" },
        screen(&r.pass, r.main_probed),
        screen(&r.baseline, r.main_probed),
    )
}

/// The INFO summary's accounting: the passes since the last summary line.
#[derive(Default)]
pub struct Summary {
    since: Option<Instant>,
    reports: Vec<PassReport>,
}

impl Summary {
    /// Count `r`; the summary line when [`SUMMARY_EVERY`] has passed since the first report it
    /// covers.
    pub fn push(&mut self, r: &PassReport, now: Instant) -> Option<String> {
        let since = *self.since.get_or_insert(now);
        self.reports.push(*r);
        if now.saturating_duration_since(since) < SUMMARY_EVERY {
            return None;
        }
        self.since = None;
        Some(summary_line(&std::mem::take(&mut self.reports)))
    }
}

fn median(mut v: Vec<Duration>) -> Duration {
    v.sort();
    v.get(v.len() / 2).copied().unwrap_or_default()
}

/// The summary of `reports` (at least one).
pub fn summary_line(reports: &[PassReport]) -> String {
    let Some(last) = reports.last() else {
        return String::new();
    };
    let col = |f: fn(&PassReport) -> Duration| reports.iter().map(f).collect::<Vec<_>>();
    let worst = |f: fn(&PassReport) -> Duration| col(f).into_iter().max().unwrap_or_default();
    let late = reports.iter().filter(|r| r.measure.late()).count();
    let main = if reports.iter().any(|r| r.main_probed) {
        format!(
            "main thread worst {} ms, typical pass worst {} ms against {} ms after the pass",
            ms(worst(|r| r.pass.main_worst)),
            ms(median(col(|r| r.pass.main_worst))),
            ms(median(col(|r| r.baseline.main_worst))),
        )
    } else {
        "main thread not probed".to_string()
    };
    format!(
        "{} passes, last {} on {} of {} cores: typical {} ms, worst {} ms, budget {} ms, {late} late; \
         screen: {main}; wake worst {} ms, typical pass worst {} ms against {} ms after the pass",
        reports.len(),
        ran(&last.measure),
        last.measure.spec.threads,
        crate::decode_load::logical_cores(),
        ms(median(col(|r| r.measure.took))),
        ms(worst(|r| r.measure.took)),
        ms(last.measure.spec.budget),
        ms(worst(|r| r.pass.wake_worst)),
        ms(median(col(|r| r.pass.wake_worst))),
        ms(median(col(|r| r.baseline.wake_worst))),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::decode_load::PassSpec;
    use crate::dto::Tier;
    use std::sync::mpsc;

    fn measure(ms: u64) -> PassMeasure {
        PassMeasure {
            spec: PassSpec {
                tier: Tier::Ft8,
                preset: Some(JtdxPreset::Keen),
                chosen: JtdxPreset::Keen,
                threads: 6,
                budget: crate::engine::JTDX_FULL_PASS_BUDGET,
            },
            took: Duration::from_millis(ms),
        }
    }

    fn probe_with_channel(baseline: Duration) -> (Arc<Probe>, mpsc::Receiver<PassReport>) {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let p = Probe::new(
            Box::new(move |r| {
                let _ = tx.lock().unwrap().send(r);
            }),
            baseline,
        );
        (p, rx)
    }

    /// A stand-in for the window's main thread: runs what is posted to it, in order, and can be
    /// held busy (a window being dragged while the decoder takes every core).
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

    #[test]
    fn a_stalled_main_thread_during_a_pass_is_seen_and_the_baseline_is_not() {
        let (p, rx) = probe_with_channel(Duration::from_millis(300));
        let (poster, busy) = fake_main_thread();
        p.set_main_thread_poster(poster);
        let token = p.pass_started();
        std::thread::sleep(Duration::from_millis(60));
        {
            // The main thread is held for 250 ms in the middle of the pass.
            let _g = busy.lock().unwrap();
            std::thread::sleep(Duration::from_millis(250));
        }
        std::thread::sleep(Duration::from_millis(100));
        token.finish(measure(410));
        let r = rx
            .recv_timeout(Duration::from_secs(5))
            .expect("the pass is reported after its baseline");
        assert_eq!(r.measure, measure(410));
        assert!(r.main_probed);
        assert!(
            r.pass.main_worst >= Duration::from_millis(150),
            "the stall shows: {:?}",
            r.pass
        );
        assert!(r.pass.main_n >= 1 && r.baseline.main_n >= 1, "{r:?}");
        assert!(
            r.baseline.main_worst < r.pass.main_worst,
            "the baseline ran with the main thread free: {r:?}"
        );
        assert!(r.pass.wake_n >= 5 && r.baseline.wake_n >= 5, "{r:?}");
    }

    #[test]
    fn a_main_thread_that_never_answers_counts_its_wait() {
        let (p, rx) = probe_with_channel(Duration::from_millis(100));
        // Accepts every post and never runs one.
        let kept = Arc::new(Mutex::new(Vec::<Box<dyn FnOnce() + Send>>::new()));
        let k = Arc::clone(&kept);
        p.set_main_thread_poster(Box::new(move |f| {
            k.lock().unwrap().push(f);
            true
        }));
        let token = p.pass_started();
        std::thread::sleep(Duration::from_millis(300));
        token.finish(measure(300));
        let r = rx.recv_timeout(Duration::from_secs(5)).expect("reported");
        let waited = r.pass.main_worst.max(r.baseline.main_worst);
        assert!(waited >= Duration::from_millis(250), "{r:?}");
        assert_eq!(
            kept.lock().unwrap().len(),
            1,
            "one post outstanding at a time, never a flood"
        );
    }

    #[test]
    fn without_a_poster_only_the_wake_probe_runs() {
        let (p, rx) = probe_with_channel(Duration::from_millis(50));
        let token = p.pass_started();
        std::thread::sleep(Duration::from_millis(80));
        token.finish(measure(80));
        let r = rx.recv_timeout(Duration::from_secs(5)).expect("reported");
        assert!(!r.main_probed);
        assert_eq!(r.pass.main_n + r.baseline.main_n, 0);
        assert!(r.pass.wake_n >= 1);
        assert!(pass_line(&r).contains("main thread not probed"));
    }

    #[test]
    fn a_pass_that_panicked_reports_nothing_and_the_next_one_reports() {
        let (p, rx) = probe_with_channel(Duration::from_millis(50));
        drop(p.pass_started());
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
        p.pass_started().finish(measure(500));
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap().measure,
            measure(500)
        );
    }

    #[test]
    fn a_pass_inside_the_last_ones_baseline_closes_that_report_first() {
        let (p, rx) = probe_with_channel(Duration::from_secs(30));
        p.pass_started().finish(measure(100));
        let second = p.pass_started();
        let first = rx
            .recv_timeout(Duration::from_secs(5))
            .expect("closed early");
        assert_eq!(first.measure, measure(100));
        drop(second);
    }

    #[test]
    fn the_pass_line_reads_plainly() {
        let r = PassReport {
            measure: PassMeasure {
                spec: PassSpec {
                    chosen: JtdxPreset::Ludicrous,
                    ..measure(0).spec
                },
                took: Duration::from_millis(2_400),
            },
            pass: Stats {
                main_n: 40,
                main_worst: Duration::from_millis(180),
                wake_n: 200,
                wake_worst: Duration::from_millis(31),
            },
            baseline: Stats {
                main_n: 20,
                main_worst: Duration::from_millis(9),
                wake_n: 95,
                wake_worst: Duration::from_millis(4),
            },
            main_probed: true,
        };
        let line = pass_line(&r);
        assert!(
            line.starts_with("FT8 Keen (stepped down from Ludicrous) on 6 of "),
            "{line}"
        );
        assert!(line.contains(": 2400 ms of 2100 ms (LATE); screen during the pass: main thread worst 180 ms (40 probes), wake worst 31 ms (200 samples); after it: main thread worst 9 ms (20 probes), wake worst 4 ms (95 samples)"), "{line}");
    }

    #[test]
    fn the_summary_is_written_every_five_minutes_of_passes() {
        let mut s = Summary::default();
        let t0 = Instant::now();
        let r = |ms| PassReport {
            measure: measure(ms),
            pass: Stats::default(),
            baseline: Stats::default(),
            main_probed: false,
        };
        assert!(s.push(&r(800), t0).is_none());
        assert!(s.push(&r(3_000), t0 + Duration::from_secs(15)).is_none());
        let line = s
            .push(&r(900), t0 + SUMMARY_EVERY)
            .expect("five minutes after the first pass");
        assert!(
            line.starts_with("3 passes, last FT8 Keen on 6 of "),
            "{line}"
        );
        assert!(
            line.contains("typical 900 ms, worst 3000 ms, budget 2100 ms, 1 late"),
            "{line}"
        );
        assert!(line.contains("main thread not probed"), "{line}");
        // And it starts over.
        assert!(s
            .push(&r(800), t0 + SUMMARY_EVERY + Duration::from_secs(15))
            .is_none());
    }
}
