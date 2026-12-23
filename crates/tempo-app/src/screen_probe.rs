//! Does a decode pass make the screen stutter, and when? Native probes aligned to the FT period's
//! own timeline, written to the diagnostic log. They watch; nothing reads them back into a decision.
//!
//! # Why native, and why aligned to the period
//!
//! The decoder runs at normal priority beside the window's own threads. Dragging the window while a
//! Keen or Ludicrous pass runs was seen to stutter, and a window move runs no JavaScript at all, so
//! a webview-side probe cannot see it: the stutter is native starvation. And the load is not spread
//! over the pass: a JTDX-style FT8 pass is cheapest at its start and dearest in its last cycle, which
//! runs across the period boundary (t = 0, 15.000 s), where the TX decision, the key and the
//! hand-back of the decodes to the window all land too. An average over the pass hides exactly that,
//! so nothing here averages a whole pass. The pass is cut into segments at EVENTS, never on a timer:
//!
//! | Segment | From | To |
//! |---|---|---|
//! | PRE | 1 s before the worker starts the full pass | the worker starting it (CPU only: other load) |
//! | PASS-A | the worker starting the full pass (FT8 13.824 or 14.400 s, FT4 6.048 s, FT2 2.600 s) | the period boundary, from the slot clock ([`note_boundary`]) |
//! | PASS-B | the boundary | the worker done; absent (`pass_b=none`) when the pass ended first |
//! | HANDBACK | the worker done | the result folded by the engine ([`Probe::folded`]) + [`Timing::handback`] (two 300 ms snapshot polls: the window renders it) |
//! | BASE | the end of HANDBACK, and never before the boundary + [`Timing::base_after_boundary`] (FT4's hand-back ends before its own boundary) | + [`Timing::base`]: the baseline |
//!
//! BASE is **contaminated**, and not used as a baseline, if the next pass starts inside it, or if
//! the other load in it is more than one core above PRE's.
//!
//! # The probes (each segment keeps its own peak and mean)
//!
//! 1. **Main-thread round trip**, every [`MAIN_EVERY`] from PASS-A to the end of BASE: a no-op
//!    posted to the window's main thread (the one that handles window move and resize) through the
//!    poster the desktop shell installs ([`set_main_thread_poster`]), timed until it runs. One post
//!    is outstanding at a time; a post still waiting counts its wait so far. Absent without a poster.
//! 2. **Wake latency**, every [`WAKE_STEP`] over the same span: how far a 10 ms sleep overslept.
//!    (Windows' default timer is about 15.6 ms, so its idle oversleep is several ms; BASE is what
//!    makes the number readable.)
//! 3. **CPU busy**, every [`CPU_EVERY`] while an FT mode is decoding (armed by each pass for
//!    [`Timing::keep_armed`], so PRE is already being sampled when a full pass starts): the
//!    system's busy cores, logged as **free cores** (the computer's logical cores less busy ones).
//!    Linux and Windows; elsewhere `free=unknown`.
//!
//! 4. **The webview's JavaScript thread**, from the window itself ([`note_webview`]): a 100 ms
//!    timer's lateness and each long task, timed around the pass by the slot clock and sent in
//!    batches, so a reading lands in its segment by its own moment, late or not. It sees what the
//!    native probes cannot: the decode list and the waterfall starving the page's script. Absent
//!    while the window is hidden (`webview=not-probed`). A page that is badly late says so on an
//!    ordinary line of its own ([`PageLate`]).
//!
//! Window `Moved` / `Resized` events ([`note_window_event`]) are counted per segment, so a drag
//! test's log says which segment the operator was dragging in.
//!
//! Per pass the log keeps, per probe: every segment's peak and mean; the pass's peak (PASS-A and
//! PASS-B), its segment, its offset from the boundary in ms (negative = before t = 0) and its
//! fraction of the pass; the peak and mean of the pass's last 20 % and the peak of its first 80 %;
//! and, from the main-thread and wake peaks over PASS-A, PASS-B and HANDBACK against the median of
//! the last 8 clean BASE peaks, the class under the provisional thresholds (30 ms strained, 80 ms
//! stuttering). FT8's early pass is a
//! record of its own (`kind=early`): wall time and decode count.
//!
//! # Cost and what it writes
//!
//! One thread, started at the first measured pass, blocked on a condition variable when no FT mode
//! is decoding: nothing at all then. While armed it wakes every 100 ms for one CPU reading; within a
//! pass's segments every 10 ms, with a main-thread post every 50 ms. A pass is at most a few hundred
//! samples, reduced once when BASE closes. Per pass one `decode-load` line at the DEBUG tier ("Extra
//! detail in the diagnostic log"); every [`SUMMARY_EVERY`] one INFO summary line. While the page is
//! badly late, one INFO `page-late` line at most every [`PAGE_LATE_QUIET`].

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::decode_load::PassMeasure;
use crate::settings::JtdxPreset;

/// How often the main thread is probed within a pass's segments.
pub const MAIN_EVERY: Duration = Duration::from_millis(50);
/// The wake-latency probe's sleep.
pub const WAKE_STEP: Duration = Duration::from_millis(10);
/// How often CPU busy is read while armed.
pub const CPU_EVERY: Duration = Duration::from_millis(100);
/// How often the INFO summary is written while passes run.
pub const SUMMARY_EVERY: Duration = Duration::from_secs(5 * 60);
/// The provisional screen thresholds, how far a peak sits above the baseline: past 30 ms the
/// screen is strained, past 80 ms stuttering. To be fixed from the maintainer's drag-test logs.
pub const STRAINED: Duration = Duration::from_millis(30);
pub const STUTTERING: Duration = Duration::from_millis(80);
/// How many clean baselines the one in use is the median of.
const BASELINES: usize = 8;

/// The event-relative lengths ([`Timing::APP`] in the app; a test shortens them).
#[derive(Debug, Clone, Copy)]
pub struct Timing {
    /// PRE: CPU readings this long before the worker starts the pass.
    pub pre: Duration,
    /// HANDBACK runs this long past the fold (two 300 ms snapshot polls).
    pub handback: Duration,
    /// BASE never starts before the boundary plus this (FT4's hand-back ends before its boundary).
    pub base_after_boundary: Duration,
    /// BASE's length.
    pub base: Duration,
    /// With no fold this long after the worker is done (a result nobody folded), HANDBACK runs
    /// from the worker done instead.
    pub fold_wait: Duration,
    /// With no boundary this long after HANDBACK ends, BASE starts without one.
    pub boundary_wait: Duration,
    /// The CPU sampler stays armed this long after the last pass event.
    pub keep_armed: Duration,
}

impl Timing {
    pub const APP: Timing = Timing {
        pre: Duration::from_secs(1),
        handback: Duration::from_millis(600),
        base_after_boundary: Duration::from_millis(500),
        base: Duration::from_secs(1),
        fold_wait: Duration::from_secs(5),
        boundary_wait: Duration::from_secs(4),
        keep_armed: Duration::from_secs(20),
    };
}

/// Runs a closure on the window's main thread; `false` when it could not be posted.
pub type MainPoster = Box<dyn Fn(Box<dyn FnOnce() + Send>) -> bool + Send + Sync>;
/// Where each finished record goes: a full pass's report, or an early pass's line.
pub type ReportSink = Box<dyn Fn(Record) + Send + Sync>;
/// Reads the system's CPU time: (busy, total) in any common unit, cumulative.
pub type CpuReader = Box<dyn FnMut() -> Option<(u64, u64)> + Send>;

/// A segment of a pass's timeline (the module header's table).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Seg {
    Pre,
    PassA,
    PassB,
    Handback,
    Base,
}

impl Seg {
    pub const ALL: [Seg; 5] = [Seg::Pre, Seg::PassA, Seg::PassB, Seg::Handback, Seg::Base];
    pub fn key(self) -> &'static str {
        match self {
            Seg::Pre => "pre",
            Seg::PassA => "pass_a",
            Seg::PassB => "pass_b",
            Seg::Handback => "handback",
            Seg::Base => "base",
        }
    }
    fn idx(self) -> usize {
        self as usize
    }
}

/// What a sample measures.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// Main-thread round trip, ms.
    Main,
    /// Wake-latency oversleep, ms.
    Wake,
    /// Busy cores (the system's, ours included).
    Busy,
    /// The webview's JavaScript thread: a 100 ms timer's lateness, or a long task's length, ms.
    Webview,
}

/// One reading, at its moment, in its segment.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sample {
    pub at: Instant,
    pub seg: Seg,
    pub kind: Kind,
    pub value: f64,
}

/// One full pass's timeline: its events and its samples, as the reduction reads them.
#[derive(Debug, Clone)]
pub struct Timeline {
    pub started: Instant,
    pub boundary: Option<Instant>,
    /// This window was transmitting after the boundary's TX decision.
    pub keyed: Option<bool>,
    pub done: Option<Instant>,
    pub folded: Option<Instant>,
    pub base_from: Option<Instant>,
    pub base_until: Option<Instant>,
    pub measure: Option<PassMeasure>,
    pub samples: Vec<Sample>,
    /// Decodes streamed to the engine before and after the boundary.
    pub found_before: u32,
    pub found_after: u32,
    /// Window move/resize events per segment.
    pub drags: [u32; 5],
    /// The next pass started inside BASE.
    pub overrun: bool,
    pub main_probed: bool,
    pub cpu_probed: bool,
    /// The webview reported in.
    pub webview_probed: bool,
}

impl Timeline {
    fn new(started: Instant) -> Self {
        Self {
            started,
            boundary: None,
            keyed: None,
            done: None,
            folded: None,
            base_from: None,
            base_until: None,
            measure: None,
            samples: Vec::new(),
            found_before: 0,
            found_after: 0,
            drags: [0; 5],
            overrun: false,
            main_probed: false,
            cpu_probed: false,
            webview_probed: false,
        }
    }

    /// The segment `now` falls in; `None` between HANDBACK and BASE, and after BASE.
    fn seg_at(&self, now: Instant, t: &Timing) -> Option<Seg> {
        // Before the pass: PRE, for its length (the webview's readings arrive stamped; the native
        // probes start with the pass and take PRE's CPU readings from the running sampler).
        if now < self.started {
            return (self.started.saturating_duration_since(now) <= t.pre).then_some(Seg::Pre);
        }
        // Before the worker was done (a moment in the past, for a reading that arrives late).
        let done = match self.done {
            Some(d) if now >= d => d,
            _ => {
                return Some(if self.boundary.is_some_and(|b| now >= b) {
                    Seg::PassB
                } else {
                    Seg::PassA
                })
            }
        };
        match (self.base_from, self.base_until) {
            (Some(from), Some(until)) if now >= from => return (now < until).then_some(Seg::Base),
            _ => {}
        }
        let hand_end = self.handback_end(done, now, t);
        (hand_end.is_none_or(|e| now < e)).then_some(Seg::Handback)
    }

    /// When HANDBACK ends: the fold + handback; with no fold by `fold_wait`, the worker done +
    /// handback; `None` while still waiting for the fold.
    fn handback_end(&self, done: Instant, now: Instant, t: &Timing) -> Option<Instant> {
        match self.folded {
            Some(f) => Some(f + t.handback),
            None if now >= done + t.fold_wait => Some(done + t.handback),
            None => None,
        }
    }
}

/// A finished record.
#[derive(Debug, Clone)]
pub enum Record {
    Full(Box<PassReport>),
    /// FT8's early pass: what it ran, its time and its decode count.
    Early(PassMeasure),
}

/// One probe's reduction over a pass.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Reduced {
    /// Per segment: (peak, mean), `None` with no sample in it. For [`Kind::Busy`] the "peak" is
    /// the most cores busy.
    pub segs: [Option<(f64, f64)>; 5],
    /// The pass's peak (PASS-A and PASS-B), its segment, its offset from the boundary in ms, and
    /// its fraction of the pass.
    pub peak: Option<(f64, Seg, Option<i64>, f64)>,
    /// The pass's last 20 %: (peak, mean); its first 80 %: peak.
    pub last20: Option<(f64, f64)>,
    pub first80: Option<f64>,
    /// The peak over PASS-A, PASS-B and HANDBACK: the span the screen is judged on, since the
    /// hand-back to the window (the fold and its render) lands on the window's own threads.
    pub screen_peak: Option<f64>,
}

/// One full pass, reduced.
#[derive(Debug, Clone)]
pub struct PassReport {
    pub measure: PassMeasure,
    pub cores: u32,
    /// The boundary's offset from the pass's start, ms; `None` if no boundary came.
    pub boundary_ms: Option<i64>,
    pub keyed: Option<bool>,
    /// Pass time, ms (worker start to worker done), and the fold's offset from worker done.
    pub fold_ms: Option<i64>,
    pub found_before: u32,
    pub found_after: u32,
    pub main: Option<Reduced>,
    pub wake: Reduced,
    pub busy: Option<Reduced>,
    pub webview: Option<Reduced>,
    pub drags: [u32; 5],
    /// BASE could not be trusted: why.
    pub contaminated: Option<&'static str>,
    /// The baselines in use (median of the last clean ones, this pass's included), ms.
    pub baseline_main: Option<f64>,
    pub baseline_wake: Option<f64>,
    pub class_main: ScreenClass,
    pub class_wake: ScreenClass,
}

/// The screen class a peak gives against the baseline, under the provisional thresholds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScreenClass {
    Clear,
    Strained,
    Stuttering,
    Unknown,
}

impl ScreenClass {
    pub fn key(self) -> &'static str {
        match self {
            ScreenClass::Clear => "clear",
            ScreenClass::Strained => "strained",
            ScreenClass::Stuttering => "stuttering",
            ScreenClass::Unknown => "unknown",
        }
    }
}

/// The class `peak_ms` gives against `baseline_ms`: more than [`STUTTERING`] above it stuttering,
/// more than [`STRAINED`] strained, else clear; unknown without either number.
pub fn classify(baseline_ms: Option<f64>, peak_ms: Option<f64>) -> ScreenClass {
    let (Some(b), Some(p)) = (baseline_ms, peak_ms) else {
        return ScreenClass::Unknown;
    };
    let over = p - b;
    if over > STUTTERING.as_secs_f64() * 1000.0 {
        ScreenClass::Stuttering
    } else if over > STRAINED.as_secs_f64() * 1000.0 {
        ScreenClass::Strained
    } else {
        ScreenClass::Clear
    }
}

fn peak_mean(v: impl Iterator<Item = f64>) -> Option<(f64, f64)> {
    let (mut n, mut sum, mut peak) = (0u32, 0.0, f64::MIN);
    for x in v {
        n += 1;
        sum += x;
        peak = peak.max(x);
    }
    (n > 0).then(|| (peak, sum / f64::from(n)))
}

fn ms_between(from: Instant, to: Instant) -> i64 {
    if to >= from {
        to.duration_since(from).as_millis() as i64
    } else {
        -(from.duration_since(to).as_millis() as i64)
    }
}

/// Reduce one probe's samples over the timeline: per segment, the pass's peak and where it fell,
/// the last 20 % and the first 80 %. Nothing is averaged over the whole pass.
pub fn reduce(tl: &Timeline, kind: Kind) -> Reduced {
    let mine = || tl.samples.iter().filter(move |s| s.kind == kind);
    let mut r = Reduced::default();
    for seg in Seg::ALL {
        r.segs[seg.idx()] = peak_mean(mine().filter(|s| s.seg == seg).map(|s| s.value));
    }
    let done = tl.done.unwrap_or(tl.started);
    let length = done.saturating_duration_since(tl.started).as_secs_f64();
    let in_pass = |s: &&Sample| matches!(s.seg, Seg::PassA | Seg::PassB);
    let frac = |at: Instant| {
        if length > 0.0 {
            (at.saturating_duration_since(tl.started).as_secs_f64() / length).min(1.0)
        } else {
            1.0
        }
    };
    r.peak = mine()
        .filter(in_pass)
        // The first sample at the peak: where the burst begins.
        .fold(None, |best: Option<&Sample>, s| match best {
            Some(b) if s.value <= b.value => Some(b),
            _ => Some(s),
        })
        .map(|s| {
            (
                s.value,
                s.seg,
                tl.boundary.map(|b| ms_between(b, s.at)),
                frac(s.at),
            )
        });
    // A sample is stamped at the end of what it measured, so one at exactly 80 % is the first
    // part's.
    r.last20 = peak_mean(
        mine()
            .filter(in_pass)
            .filter(|s| frac(s.at) > 0.8)
            .map(|s| s.value),
    );
    r.first80 = peak_mean(
        mine()
            .filter(in_pass)
            .filter(|s| frac(s.at) <= 0.8)
            .map(|s| s.value),
    )
    .map(|(p, _)| p);
    r.screen_peak = peak_mean(
        mine()
            .filter(|s| matches!(s.seg, Seg::PassA | Seg::PassB | Seg::Handback))
            .map(|s| s.value),
    )
    .map(|(p, _)| p);
    r
}

fn median(mut v: Vec<f64>) -> Option<f64> {
    v.sort_by(f64::total_cmp);
    v.get(v.len() / 2).copied()
}

#[derive(Default)]
struct State {
    /// The pass being followed, from its worker start to the end of its BASE.
    tl: Option<Timeline>,
    /// Recent CPU readings (busy cores), for the next pass's PRE.
    ring: std::collections::VecDeque<(Instant, f64)>,
    armed_until: Option<Instant>,
    /// The main-thread probe in flight: its id, when it was posted, its segment.
    outstanding: Option<(u64, Instant, Seg)>,
    next_id: u64,
    thread_started: bool,
    /// The last clean BASE peaks, main and wake, ms.
    base_main: std::collections::VecDeque<f64>,
    base_wake: std::collections::VecDeque<f64>,
}

impl State {
    fn arm(&mut self, now: Instant, t: &Timing) {
        self.armed_until = Some(now + t.keep_armed);
    }
    fn armed(&self, now: Instant) -> bool {
        self.armed_until.is_some_and(|u| now < u)
    }
}

/// The probes. One per process in the app ([`global`]); a test builds its own.
pub struct Probe {
    state: Mutex<State>,
    wake: Condvar,
    poster: Mutex<Option<Arc<MainPoster>>>,
    cpu: Mutex<Option<CpuReader>>,
    sink: ReportSink,
    timing: Timing,
    cores: u32,
    /// A pass is being followed: [`note_window_event`]'s fast path.
    following: AtomicBool,
}

impl Probe {
    /// Probes over `cores` logical cores that hand each record to `sink`, CPU busy read by `cpu`.
    pub fn new(sink: ReportSink, timing: Timing, cores: u32, cpu: Option<CpuReader>) -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::new(State::default()),
            wake: Condvar::new(),
            poster: Mutex::new(None),
            cpu: Mutex::new(cpu),
            sink,
            timing,
            cores,
            following: AtomicBool::new(false),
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

    fn start_thread(self: &Arc<Self>, st: &mut State) {
        if st.thread_started {
            return;
        }
        let me = Arc::clone(self);
        st.thread_started = std::thread::Builder::new()
            .name("nexus-screen-probe".into())
            .spawn(move || me.run())
            .is_ok();
    }

    /// FT8's early pass starts: arms the CPU sampler, so PRE is sampled when the full pass comes.
    pub fn early_started(self: &Arc<Self>) {
        let mut st = self.lock();
        st.arm(Instant::now(), &self.timing);
        self.start_thread(&mut st);
        drop(st);
        self.wake.notify_all();
    }

    /// FT8's early pass ended: its own record.
    pub fn early_done(&self, m: PassMeasure) {
        (self.sink)(Record::Early(m));
    }

    /// The worker starts a full pass: PRE is taken from the running sampler, PASS-A opens. The
    /// returned token ends it ([`PassToken::finish`]), or, dropped (a contained panic), abandons it.
    pub fn pass_started(self: &Arc<Self>) -> PassToken {
        let now = Instant::now();
        let closed =
            {
                let mut st = self.lock();
                st.arm(now, &self.timing);
                // A pass that starts inside the last one's HANDBACK or BASE closes it, contaminated.
                let closed = st.tl.take().and_then(|mut old| {
                    old.overrun = true;
                    old.base_until = Some(old.base_until.unwrap_or(now).min(now));
                    self.close(&mut st, old)
                });
                st.outstanding = None;
                let mut tl = Timeline::new(now);
                tl.main_probed = self.poster().is_some();
                let pre_from = now.checked_sub(self.timing.pre).unwrap_or(now);
                tl.samples
                    .extend(st.ring.iter().filter(|(at, _)| *at >= pre_from).map(
                        |&(at, value)| Sample {
                            at,
                            seg: Seg::Pre,
                            kind: Kind::Busy,
                            value,
                        },
                    ));
                st.tl = Some(tl);
                self.following.store(true, Ordering::Relaxed);
                self.start_thread(&mut st);
                closed
            };
        self.wake.notify_all();
        if let Some(r) = closed {
            (self.sink)(r);
        }
        PassToken {
            probe: Arc::clone(self),
            done: false,
        }
    }

    /// The period boundary, from the slot clock: PASS-A closes and PASS-B opens. `keyed`: this
    /// window was transmitting after the boundary's TX decision.
    pub fn boundary(&self, keyed: bool) {
        let now = Instant::now();
        let mut st = self.lock();
        if let Some(tl) = st.tl.as_mut() {
            if tl.boundary.is_none() {
                tl.boundary = Some(now);
                tl.keyed = Some(keyed);
            }
        }
        drop(st);
        self.wake.notify_all();
    }

    /// A decode the running pass has just streamed to the engine.
    pub fn decode_found(&self) {
        let mut st = self.lock();
        if let Some(tl) = st.tl.as_mut().filter(|tl| tl.done.is_none()) {
            if tl.boundary.is_some() {
                tl.found_after += 1;
            } else {
                tl.found_before += 1;
            }
        }
    }

    /// The engine has folded the pass's result: HANDBACK runs on from here.
    pub fn folded(&self) {
        let now = Instant::now();
        let mut st = self.lock();
        if let Some(tl) = st.tl.as_mut().filter(|tl| tl.done.is_some()) {
            tl.folded.get_or_insert(now);
        }
        drop(st);
        self.wake.notify_all();
    }

    /// The webview's readings at their own moments ([`note_webview`]).
    pub fn webview(&self, readings: &[(Instant, f64)]) {
        let mut st = self.lock();
        let Some(tl) = st.tl.as_mut() else {
            return;
        };
        for &(at, value) in readings {
            if let Some(seg) = tl.seg_at(at, &self.timing) {
                tl.webview_probed = true;
                tl.samples.push(Sample {
                    at,
                    seg,
                    kind: Kind::Webview,
                    value,
                });
            }
        }
    }

    /// A window was moved or resized.
    pub fn window_event(&self) {
        if !self.following.load(Ordering::Relaxed) {
            return;
        }
        let now = Instant::now();
        let mut st = self.lock();
        if let Some(tl) = st.tl.as_mut() {
            if let Some(seg) = tl.seg_at(now, &self.timing) {
                tl.drags[seg.idx()] += 1;
            }
        }
    }

    fn end_pass(&self, measure: Option<PassMeasure>) {
        let now = Instant::now();
        let mut st = self.lock();
        match measure {
            Some(m) => {
                if let Some(tl) = st.tl.as_mut().filter(|tl| tl.done.is_none()) {
                    tl.done = Some(now);
                    tl.measure = Some(m);
                }
            }
            None => {
                st.tl = None; // a contained panic: nothing to report
                st.outstanding = None;
                self.following.store(false, Ordering::Relaxed);
            }
        }
        drop(st);
        self.wake.notify_all();
    }

    /// Reduce a finished timeline into its report, keeping a clean BASE as a baseline.
    fn close(&self, st: &mut State, mut tl: Timeline) -> Option<Record> {
        // A main-thread probe still waiting has waited at least this long, and the longest wait
        // is the worst stutter: it counts in the segment it was posted in.
        if let Some((_, at, seg)) = st.outstanding.take() {
            tl.samples.push(Sample {
                at,
                seg,
                kind: Kind::Main,
                value: Instant::now().saturating_duration_since(at).as_secs_f64() * 1000.0,
            });
        }
        let measure = tl.measure?;
        let main = tl.main_probed.then(|| reduce(&tl, Kind::Main));
        let wake = reduce(&tl, Kind::Wake);
        let busy = tl.cpu_probed.then(|| reduce(&tl, Kind::Busy));
        let webview = tl.webview_probed.then(|| reduce(&tl, Kind::Webview));
        let pre_busy = busy.and_then(|b| b.segs[Seg::Pre.idx()]).map(|(_, m)| m);
        let base_busy = busy.and_then(|b| b.segs[Seg::Base.idx()]).map(|(_, m)| m);
        let contaminated = if tl.overrun {
            Some("next-pass")
        } else if tl.base_from.is_none() || wake.segs[Seg::Base.idx()].is_none() {
            Some("none")
        } else if matches!((pre_busy, base_busy), (Some(p), Some(b)) if b - p > 1.0) {
            Some("other-load")
        } else {
            None
        };
        if contaminated.is_none() {
            let base = |r: &Reduced| r.segs[Seg::Base.idx()].map(|(p, _)| p);
            for (q, v) in [
                (&mut st.base_main, main.as_ref().and_then(base)),
                (&mut st.base_wake, base(&wake)),
            ] {
                if let Some(v) = v {
                    if q.len() == BASELINES {
                        q.pop_front();
                    }
                    q.push_back(v);
                }
            }
        }
        let baseline_main = median(st.base_main.iter().copied().collect());
        let baseline_wake = median(st.base_wake.iter().copied().collect());
        let done = tl.done.unwrap_or(tl.started);
        Some(Record::Full(Box::new(PassReport {
            measure,
            cores: self.cores,
            boundary_ms: tl.boundary.map(|b| ms_between(tl.started, b)),
            keyed: tl.keyed,
            fold_ms: tl.folded.map(|f| ms_between(done, f)),
            found_before: tl.found_before,
            found_after: tl.found_after,
            main,
            wake,
            busy,
            webview,
            drags: tl.drags,
            contaminated,
            baseline_main,
            baseline_wake,
            class_main: classify(baseline_main, main.and_then(|m| m.screen_peak)),
            class_wake: classify(baseline_wake, wake.screen_peak),
        })))
    }

    /// Move the followed pass along its events; its record once BASE has closed.
    fn advance(&self, st: &mut State, now: Instant) -> Option<Record> {
        let t = &self.timing;
        let tl = st.tl.as_mut()?;
        let done = tl.done?;
        if tl.base_from.is_none() {
            let hand_end = tl.handback_end(done, now, t)?;
            if now < hand_end {
                return None;
            }
            let from = match tl.boundary {
                Some(b) => hand_end.max(b + t.base_after_boundary),
                None if now >= hand_end + t.boundary_wait => now,
                None => return None,
            };
            tl.base_from = Some(from);
            tl.base_until = Some(from + t.base);
        }
        if tl.base_until.is_some_and(|u| now >= u) {
            let tl = st.tl.take()?;
            self.following.store(false, Ordering::Relaxed);
            return self.close(st, tl);
        }
        None
    }

    fn read_cpu(&self, prev: &mut Option<(u64, u64)>) -> Option<f64> {
        let mut cpu = self.cpu.lock().unwrap_or_else(|e| e.into_inner());
        let now = (cpu.as_mut()?)()?;
        let last = prev.replace(now)?;
        let (busy, total) = (now.0.saturating_sub(last.0), now.1.saturating_sub(last.1));
        (total > 0).then(|| f64::from(self.cores) * busy as f64 / total as f64)
    }

    /// The probe thread: asleep unless armed.
    fn run(self: Arc<Self>) {
        let mut since_main = MAIN_EVERY;
        let mut since_cpu = CPU_EVERY;
        let mut cpu_prev: Option<(u64, u64)> = None;
        loop {
            let in_seg = {
                let mut st = self.lock();
                loop {
                    let now = Instant::now();
                    if st.tl.is_some() || st.armed(now) {
                        break;
                    }
                    cpu_prev = None;
                    st = self.wake.wait(st).unwrap_or_else(|e| e.into_inner());
                }
                let now = Instant::now();
                st.tl
                    .as_ref()
                    .is_some_and(|tl| tl.seg_at(now, &self.timing).is_some())
            };
            let step = if in_seg { WAKE_STEP } else { CPU_EVERY };
            let t0 = Instant::now();
            std::thread::sleep(step);
            let now = Instant::now();
            let slept = now.saturating_duration_since(t0);
            since_main += slept;
            since_cpu += slept;
            let busy = if since_cpu >= CPU_EVERY {
                since_cpu = Duration::ZERO;
                self.read_cpu(&mut cpu_prev)
            } else {
                None
            };
            let record;
            let post = {
                let mut post = None;
                let mut st = self.lock();
                if let Some(b) = busy {
                    st.ring.push_back((now, b));
                    while st.ring.front().is_some_and(|(at, _)| {
                        now.saturating_duration_since(*at) > Duration::from_secs(2)
                    }) {
                        st.ring.pop_front();
                    }
                }
                let poster = self.poster();
                let outstanding = st.outstanding;
                if let Some(tl) = st.tl.as_mut() {
                    if let Some(seg) = tl.seg_at(now, &self.timing) {
                        if in_seg {
                            tl.samples.push(Sample {
                                at: now,
                                seg,
                                kind: Kind::Wake,
                                value: slept.saturating_sub(WAKE_STEP).as_secs_f64() * 1000.0,
                            });
                        }
                        if let Some(b) = busy {
                            tl.cpu_probed = true;
                            tl.samples.push(Sample {
                                at: now,
                                seg,
                                kind: Kind::Busy,
                                value: b,
                            });
                        }
                        if since_main >= MAIN_EVERY && outstanding.is_none() {
                            if let Some(p) = poster {
                                since_main = Duration::ZERO;
                                post = Some((p, now, seg));
                            }
                        }
                    }
                }
                let post = post.map(|(p, at, seg)| {
                    let id = st.next_id;
                    st.next_id += 1;
                    st.outstanding = Some((id, at, seg));
                    (p, id, at)
                });
                record = self.advance(&mut st, now);
                post
            };
            if let Some((poster, id, at)) = post {
                let me = Arc::clone(&self);
                if !poster(Box::new(move || me.main_ran(id, at))) {
                    let mut st = self.lock();
                    if st.outstanding.is_some_and(|(o, _, _)| o == id) {
                        st.outstanding = None;
                    }
                }
            }
            if let Some(r) = record {
                (self.sink)(r);
            }
        }
    }

    /// A main-thread probe ran: its delay counts in the segment it was posted in. A probe still
    /// waiting when its pass's record closed was counted then, with its wait so far ([`Probe::close`]).
    fn main_ran(&self, id: u64, at: Instant) {
        let now = Instant::now();
        let mut st = self.lock();
        let Some((o, _, seg)) = st.outstanding else {
            return;
        };
        if o != id {
            return;
        }
        st.outstanding = None;
        if let Some(tl) = st.tl.as_mut() {
            tl.samples.push(Sample {
                at,
                seg,
                kind: Kind::Main,
                value: now.saturating_duration_since(at).as_secs_f64() * 1000.0,
            });
        }
    }
}

/// A full pass in progress ([`Probe::pass_started`]).
pub struct PassToken {
    probe: Arc<Probe>,
    done: bool,
}

impl PassToken {
    /// The worker is done with the pass: HANDBACK opens.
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

/// Periods the radio loop dropped, for the summary line.
static DROPPED: AtomicU64 = AtomicU64::new(0);

/// The app's probes: records go to the diagnostic log.
pub fn global() -> &'static Arc<Probe> {
    static GLOBAL: OnceLock<Arc<Probe>> = OnceLock::new();
    GLOBAL.get_or_init(|| {
        let summary = Mutex::new(Summary::default());
        Probe::new(
            Box::new(move |r| {
                if tempo_core::applog::debug_enabled() {
                    tempo_core::applog::debug("decode-load", &record_line(&r));
                }
                if let Record::Full(r) = r {
                    let line = summary.lock().unwrap_or_else(|e| e.into_inner()).push(
                        &r,
                        DROPPED.load(Ordering::Relaxed),
                        Instant::now(),
                    );
                    if let Some(line) = line {
                        tempo_core::applog::info("decode-load", &line);
                    }
                }
            }),
            Timing::APP,
            crate::decode_load::logical_cores(),
            system_cpu_reader(),
        )
    })
}

/// Install the app's main-thread poster (the desktop shell's `run_on_main_thread`).
pub fn set_main_thread_poster(p: MainPoster) {
    global().set_main_thread_poster(p);
}

/// The period boundary, from the radio loop's slot clock, and whether this window keyed.
pub fn note_boundary(keyed: bool) {
    if let Some(p) = GLOBAL_IF_STARTED.get() {
        p.boundary(keyed);
    }
}

/// A window was moved or resized (the desktop shell's window events).
pub fn note_window_event() {
    if let Some(p) = GLOBAL_IF_STARTED.get() {
        p.window_event();
    }
}

/// A reading this late, ms, is a page the operator feels as stuck.
///
/// What is measured is how long past its moment a 100 ms timer ran (or how long one task held the
/// page), so a page that keeps up reads a few ms, and one busy redraw some tens. Measured with the
/// processor painting the page, a keystroke took up to about 215 ms to show on a healthy computer
/// and 800 ms on a starved one. Half a second is clear of the first and well inside the second.
const PAGE_LATE_MS: f64 = 500.0;
/// This many such readings within [`PAGE_LATE_WITHIN`] make the line. One alone proves nothing: the
/// first timer after the computer slept, or after the window was hidden, reads as late as the
/// whole gap, and a single stall can be reported twice (by the timer and as a long task).
const PAGE_LATE_COUNT: usize = 3;
const PAGE_LATE_WITHIN: Duration = Duration::from_secs(60);
/// After a line, nothing more for this long.
const PAGE_LATE_QUIET: Duration = Duration::from_secs(5 * 60);

/// Says, rarely, that the page itself has been badly late. Fed by the webview's readings, so it
/// knows only what they cover: a visible window, around an FT mode's full passes.
struct PageLate {
    /// The late readings of the last [`PAGE_LATE_WITHIN`]: when each came, and how late it was.
    recent: Vec<(Instant, f64)>,
    said: Option<Instant>,
}

impl PageLate {
    const fn new() -> Self {
        Self {
            recent: Vec::new(),
            said: None,
        }
    }

    /// Take a batch that arrived at `now`; the line, when it is time for one.
    fn note(&mut self, now: Instant, readings: &[(f64, f64)]) -> Option<String> {
        if self
            .said
            .is_some_and(|t| now.duration_since(t) < PAGE_LATE_QUIET)
        {
            return None;
        }
        self.recent
            .retain(|(t, _)| now.duration_since(*t) < PAGE_LATE_WITHIN);
        self.recent.extend(
            readings
                .iter()
                .filter(|(_, ms)| ms.is_finite() && *ms >= PAGE_LATE_MS)
                .map(|&(_, ms)| (now, ms)),
        );
        if self.recent.len() < PAGE_LATE_COUNT {
            return None;
        }
        let worst = self.recent.iter().fold(0.0_f64, |a, (_, ms)| a.max(*ms));
        let line = format!(
            "the window's page ran {PAGE_LATE_MS:.0} ms or more late {} times within a minute, \
             around FT decodes (worst {worst:.0} ms)",
            self.recent.len()
        );
        self.recent.clear();
        self.said = Some(now);
        Some(line)
    }
}

/// The webview's readings, as (milliseconds since the Unix epoch, ms late or long), batched: a
/// 100 ms timer's lateness and each long task. Placed by their own moments into the pass being
/// followed; any outside it are dropped.
///
/// Whether the page is badly late is judged first, on every batch: that line must not depend on a
/// pass being followed.
pub fn note_webview(readings: &[(f64, f64)]) {
    static PAGE: Mutex<PageLate> = Mutex::new(PageLate::new());
    let late = PAGE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .note(Instant::now(), readings);
    if let Some(line) = late {
        tempo_core::applog::info("page-late", &line);
    }
    let Some(p) = GLOBAL_IF_STARTED.get() else {
        return;
    };
    let (now_i, now_ms) = (
        std::time::Instant::now(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0.0, |d| d.as_secs_f64() * 1000.0),
    );
    let at = |epoch_ms: f64| {
        let ago = now_ms - epoch_ms;
        (ago.is_finite() && (0.0..60_000.0).contains(&ago))
            .then(|| now_i.checked_sub(Duration::from_secs_f64(ago / 1000.0)))
            .flatten()
    };
    let placed: Vec<(Instant, f64)> = readings
        .iter()
        .filter(|(_, v)| v.is_finite() && *v >= 0.0)
        .filter_map(|&(e, v)| at(e).map(|i| (i, v)))
        .collect();
    p.webview(&placed);
}

/// The radio loop dropped a period.
pub fn note_dropped() {
    DROPPED.fetch_add(1, Ordering::Relaxed);
}

/// [`global`], once something has measured a pass: the boundary and window events, which come
/// in every mode, never create the probes themselves.
static GLOBAL_IF_STARTED: OnceLock<&'static Arc<Probe>> = OnceLock::new();

/// The probes for a pass ([`global`], marked started).
pub fn for_pass() -> &'static Arc<Probe> {
    let p = global();
    let _ = GLOBAL_IF_STARTED.set(p);
    p
}

/// The system's CPU time, (busy, total), cumulative: Linux and Android from `/proc/stat`, Windows
/// from `GetSystemTimes`; elsewhere none (logged `free=unknown`).
pub fn system_cpu_reader() -> Option<CpuReader> {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        Some(Box::new(|| {
            let s = std::fs::read_to_string("/proc/stat").ok()?;
            proc_stat_times(s.lines().next()?)
        }))
    }
    #[cfg(windows)]
    {
        Some(Box::new(windows_times))
    }
    #[cfg(not(any(target_os = "linux", target_os = "android", windows)))]
    {
        None
    }
}

/// `/proc/stat`'s aggregate `cpu` line as (busy, total): idle and iowait are not busy.
pub fn proc_stat_times(line: &str) -> Option<(u64, u64)> {
    let mut it = line.split_whitespace();
    if it.next()? != "cpu" {
        return None;
    }
    let v: Vec<u64> = it.filter_map(|x| x.parse().ok()).take(8).collect();
    if v.len() < 4 {
        return None;
    }
    let total: u64 = v.iter().sum();
    let idle = v[3] + v.get(4).copied().unwrap_or(0);
    Some((total.saturating_sub(idle), total))
}

#[cfg(windows)]
fn windows_times() -> Option<(u64, u64)> {
    #[repr(C)]
    #[derive(Default)]
    struct FileTime {
        low: u32,
        high: u32,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemTimes(idle: *mut FileTime, kernel: *mut FileTime, user: *mut FileTime) -> i32;
    }
    let (mut idle, mut kernel, mut user) = (
        FileTime::default(),
        FileTime::default(),
        FileTime::default(),
    );
    // SAFETY: three valid, writable FILETIME-shaped locals for the call to fill.
    let ok = unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) };
    if ok == 0 {
        return None;
    }
    let v = |f: &FileTime| (u64::from(f.high) << 32) | u64::from(f.low);
    // Kernel time includes idle time.
    let total = v(&kernel) + v(&user);
    Some((total.saturating_sub(v(&idle)), total))
}

fn preset_key(p: JtdxPreset) -> &'static str {
    match p {
        JtdxPreset::Easy => "easy",
        JtdxPreset::Keen => "keen",
        JtdxPreset::Ludicrous => "ludicrous",
        JtdxPreset::Custom => "custom",
    }
}

fn ran(m: &PassMeasure) -> String {
    let s = &m.spec;
    match s.preset {
        None => format!("tier={} decoder=standard", s.tier.label()),
        Some(p) => format!(
            "tier={} decoder=jtdx preset={} chosen={}",
            s.tier.label(),
            preset_key(p),
            preset_key(s.chosen)
        ),
    }
}

fn opt<T: std::fmt::Display>(v: Option<T>) -> String {
    v.map_or_else(|| "none".to_string(), |v| v.to_string())
}

/// `peak/mean`, ms or cores to one decimal.
fn pm((p, m): (f64, f64)) -> String {
    format!("{p:.1}/{m:.1}")
}

/// One record as the DEBUG line writes it: stable `key=value` fields.
pub fn record_line(r: &Record) -> String {
    match r {
        Record::Early(m) => format!(
            "kind=early {} took_ms={} decodes={}",
            ran(m),
            m.took.as_millis(),
            m.decodes
        ),
        Record::Full(r) => pass_line(r),
    }
}

/// A probe's fields: per segment `seg=peak/mean` (`none` with no sample), the pass's peak and where
/// it fell, its last 20 % and first 80 %.
fn probe_fields(name: &str, r: &Reduced, free_of: Option<u32>) -> String {
    // Busy cores are written as free cores: the peak is the fewest free.
    let conv = |(p, m): (f64, f64)| match free_of {
        Some(c) => (f64::from(c) - p, f64::from(c) - m),
        None => (p, m),
    };
    let mut out = Vec::new();
    for seg in Seg::ALL {
        let v = r.segs[seg.idx()].map(conv);
        out.push(format!(
            "{name}.{}={}",
            seg.key(),
            v.map_or("none".into(), pm)
        ));
    }
    match r.peak {
        Some((v, seg, off, frac)) => out.push(format!(
            "{name}.peak={:.1}@{}{} frac={frac:.2}",
            conv((v, v)).0,
            seg.key(),
            off.map_or(String::new(), |o| format!(" t0{o:+}ms")),
        )),
        None => out.push(format!("{name}.peak=none")),
    }
    out.push(format!(
        "{name}.last20={} {name}.first80={}",
        r.last20.map(conv).map_or("none".into(), pm),
        r.first80
            .map(|p| conv((p, p)).0)
            .map_or("none".into(), |p| format!("{p:.1}")),
    ));
    out.join(" ")
}

/// One full pass's DEBUG line.
pub fn pass_line(r: &PassReport) -> String {
    let m = &r.measure;
    let mut f = vec![
        format!(
            "kind=full path={} {}",
            if m.spec.deferred {
                "deferred"
            } else {
                "normal"
            },
            ran(m)
        ),
        format!("threads={} cores={}", m.spec.threads, r.cores),
        format!(
            "took_ms={} budget_ms={} late={} decodes={}",
            m.took.as_millis(),
            opt(m.spec.budget.map(|b| b.as_millis())),
            u8::from(m.late()),
            m.decodes
        ),
        format!(
            "boundary_ms={} keyed={} found_before_t0={} found_after_t0={} fold_ms={}",
            opt(r.boundary_ms),
            opt(r.keyed.map(u8::from)),
            r.found_before,
            r.found_after,
            opt(r.fold_ms)
        ),
    ];
    // PASS-B exists only when the pass ran past the boundary.
    if r.boundary_ms.is_none_or(|b| b >= m.took.as_millis() as i64) {
        f.push("pass_b=none".into());
    }
    match &r.main {
        Some(main) => f.push(probe_fields("main", main, None)),
        None => f.push("main=not-probed".into()),
    }
    f.push(probe_fields("wake", &r.wake, None));
    match &r.busy {
        Some(b) => f.push(probe_fields("free", b, Some(r.cores))),
        None => f.push("free=unknown".into()),
    }
    match &r.webview {
        Some(w) => f.push(probe_fields("webview", w, None)),
        None => f.push("webview=not-probed".into()),
    }
    f.push(format!(
        "base={} baseline_main={} baseline_wake={} class_main={} class_wake={}",
        r.contaminated
            .map_or("clean".to_string(), |w| format!("contaminated:{w}")),
        opt(r.baseline_main.map(|v| format!("{v:.1}"))),
        opt(r.baseline_wake.map(|v| format!("{v:.1}"))),
        r.class_main.key(),
        r.class_wake.key()
    ));
    f.push(format!(
        "drags={}",
        Seg::ALL
            .iter()
            .map(|s| format!("{}:{}", s.key(), r.drags[s.idx()]))
            .collect::<Vec<_>>()
            .join(",")
    ));
    f.join(" ")
}

/// The INFO summary's accounting: the passes since the last summary line.
#[derive(Default)]
pub struct Summary {
    since: Option<Instant>,
    dropped_at_start: u64,
    reports: Vec<PassReport>,
}

impl Summary {
    /// Count `r` (`dropped`: the session's dropped periods so far); the summary line when
    /// [`SUMMARY_EVERY`] has passed since the first report it covers.
    pub fn push(&mut self, r: &PassReport, dropped: u64, now: Instant) -> Option<String> {
        if self.since.is_none() {
            self.since = Some(now);
            self.dropped_at_start = dropped;
        }
        self.reports.push(r.clone());
        if now.saturating_duration_since(self.since?) < SUMMARY_EVERY {
            return None;
        }
        self.since = None;
        let reports = std::mem::take(&mut self.reports);
        Some(summary_line(
            &reports,
            dropped.saturating_sub(self.dropped_at_start),
        ))
    }
}

/// The summary of `reports` (at least one).
pub fn summary_line(reports: &[PassReport], dropped: u64) -> String {
    let Some(last) = reports.last() else {
        return String::new();
    };
    let took: Vec<f64> = reports
        .iter()
        .map(|r| r.measure.took.as_secs_f64() * 1000.0)
        .collect();
    let worst = |v: &[f64]| {
        v.iter()
            .copied()
            .fold(None, |a: Option<f64>, x| Some(a.map_or(x, |a| a.max(x))))
    };
    let main_peaks: Vec<f64> = reports
        .iter()
        .filter_map(|r| r.main.and_then(|m| m.screen_peak))
        .collect();
    let wake_peaks: Vec<f64> = reports.iter().filter_map(|r| r.wake.screen_peak).collect();
    let count = |c: ScreenClass| reports.iter().filter(|r| r.class_main == c).count();
    format!(
        "summary passes={} {} threads={} cores={} median_ms={:.0} worst_ms={:.0} late={} dropped={} \
         main_worst_ms={} wake_worst_ms={} strained={} stuttering={}",
        reports.len(),
        ran(&last.measure),
        last.measure.spec.threads,
        last.cores,
        median(took.clone()).unwrap_or_default(),
        worst(&took).unwrap_or_default(),
        reports.iter().filter(|r| r.measure.late()).count(),
        dropped,
        opt(worst(&main_peaks).map(|v| format!("{v:.0}"))),
        opt(worst(&wake_peaks).map(|v| format!("{v:.0}"))),
        count(ScreenClass::Strained),
        count(ScreenClass::Stuttering),
    )
}

#[cfg(test)]
mod tests;
