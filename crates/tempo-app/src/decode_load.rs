//! What each FT decode's full pass costs this computer: measured, shown, never acted on.
//!
//! This is the measuring half of adaptive decoding, built before anything adapts. Every full pass
//! of FT8 and FT4 (FT8's at [`crate::engine::Engine::ft8_full_pass_steps`], FT4's at 6.048 s), and FT2's one complete-signal pass at 2.6 s, is
//! timed start to finish on the decode worker, whichever decoder runs it, and carries what it ran:
//! the tier, the JTDX-style preset (or the standard decoder), and the threads it used. The engine
//! keeps the last [`WINDOW`] of them ([`LoadTracker`]) with the periods the radio loop had to drop
//! because the worker was still busy, and shows one line in Settings ▸ FT8 and FT4 ▸ Decoder
//! ([`crate::dto::DecodeLoad`]).
//!
//! # The contract: nothing here changes what is decoded or when
//!
//! The measurement is two clock reads around the decode the worker already runs. Nothing reads it
//! back into a decision: the controller keeps its own measurement (`DecodeResult::jtdx_took`) and
//! is untouched, no thread count, depth, priority or pass moment depends on anything in this
//! module. The screen probes that run beside a pass ([`crate::screen_probe`]) only watch and log.
//!
//! # The budget
//!
//! The JTDX-style decoder's FT8 full pass has one: [`crate::engine::JTDX_FULL_PASS_BUDGET`], 2.1 s,
//! after which, from a 14.40 s start, a late reply's over starts losing its message and not its
//! sync tones alone (a pass that starts at 13.824 s has 0.58 s in hand). "Headroom" grades the typical pass (the median of the last
//! [`WINDOW`]) against it: up to 45 % of the budget is room to spare, up to 75 % comfortable, up
//! to 100 % tight, past it running late. Nothing else has a budget yet, so its readout is the time
//! alone: FT4 and FT2, whose numbers are for a later step to settle, and the standard FT8 decoder,
//! whose full-pass job also runs its rescue pass (the full pass once more on the raw audio, which
//! may run on toward the next period's early pass), so its wall time is not the full pass's.
//!
//! # The early pass
//!
//! FT8's early pass (11.808 s, the standard decoder, stopping itself by 13.4 s) is timed too, as a
//! record of its own ([`PassKind::Early`]) for the diagnostic log. It is not a full pass and never
//! reaches the readout.
//!
//! # FT2 on Deep
//!
//! FT2's pass starts at 2.6 s of a 3.75 s period, and on Decode depth Deep a slower computer can need more
//! than the 1.15 s left: its decodes then show after the period's end, and an answer goes out a turn
//! later. A pass is late when the radio loop found it still running at that end, in real time, and it
//! found a station: with nobody on the band nothing shows late and no answer waits. When
//! [`DEEP_LATE_ON`] of the last [`WINDOW`] were late, the FT screen says so
//! ([`crate::dto::DecodeLoad::deep_late`]), until [`WINDOW`] in a row were not. Said only: the depth
//! stays the operator's.

use std::collections::VecDeque;
use std::time::{Duration, Instant};

use crate::dto::{DecodeHeadroom, DecodeLoad, Tier};
use crate::settings::JtdxPreset;

/// How many recent passes the readout's typical time is the median of.
pub const WINDOW: usize = 8;

/// How many of the last [`WINDOW`] FT2 passes on Deep must be late before it is said.
pub const DEEP_LATE_ON: usize = 4;

/// How long a dropped period keeps the readout's headroom word in the warning tone.
pub const DROPPED_RECENT: Duration = Duration::from_secs(10 * 60);

/// Which pass is measured: the one that decides the period, or FT8's early pass.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PassKind {
    /// FT8's and FT4's full pass, FT2's complete-signal pass.
    Full,
    /// FT8's early pass at 11.808 s: logged as its own record, never shown.
    Early,
}

/// What a measured pass ran, fixed when its job is built ([`crate::engine::Engine::build_decode_job`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PassSpec {
    pub kind: PassKind,
    pub tier: Tier,
    /// The JTDX-style preset the pass ran (a step down applied), `None` for the standard
    /// decoder.
    pub preset: Option<JtdxPreset>,
    /// The preset chosen in Settings when the job was built: differs from `preset` after a step
    /// down.
    pub chosen: JtdxPreset,
    /// The decoder threads the pass runs on: the JTDX-style FT8 decoder's resolved count, 1 for
    /// every other decoder (single-threaded).
    pub threads: u32,
    /// The most the pass may take: FT8's full pass only.
    pub budget: Option<Duration>,
    /// Dispatched at the period boundary rather than at its own moment (the first period, or
    /// after a busy worker): the TX decision waits behind this pass ([`crate::engine::DecodeJob::deferred`]).
    pub deferred: bool,
}

impl PassSpec {
    /// The budget a tier's full pass is graded against: FT8's only, for now.
    pub fn budget_for(tier: Tier) -> Option<Duration> {
        (tier == Tier::Ft8).then_some(crate::engine::JTDX_FULL_PASS_BUDGET)
    }
}

/// One measured pass: what it ran and how long it took, wall clock, start to finish.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PassMeasure {
    pub spec: PassSpec,
    pub took: Duration,
    /// How many decodes the pass returned.
    pub decodes: u32,
}

impl PassMeasure {
    /// Whether the pass ran past its budget (never, without one).
    pub fn late(&self) -> bool {
        self.spec.budget.is_some_and(|b| self.took > b)
    }
}

/// The logical cores this computer reports, read once (0 is reported as 1).
pub fn logical_cores() -> u32 {
    static CORES: std::sync::OnceLock<u32> = std::sync::OnceLock::new();
    *CORES.get_or_init(|| {
        std::thread::available_parallelism().map_or(1, |n| u32::try_from(n.get()).unwrap_or(1))
    })
}

/// The headroom word for a typical pass `typical` against `budget`.
pub fn headroom(typical: Duration, budget: Duration) -> DecodeHeadroom {
    let b = budget.as_secs_f64();
    if b <= 0.0 {
        return DecodeHeadroom::RunningLate;
    }
    let f = typical.as_secs_f64() / b;
    if f <= 0.45 {
        DecodeHeadroom::RoomToSpare
    } else if f <= 0.75 {
        DecodeHeadroom::Comfortable
    } else if f <= 1.0 {
        DecodeHeadroom::Tight
    } else {
        DecodeHeadroom::RunningLate
    }
}

/// The engine's record of the current tier's recent passes and dropped periods. A tier change
/// starts it over: an FT4 pass says nothing about FT8's.
#[derive(Debug, Default)]
pub struct LoadTracker {
    tier: Option<Tier>,
    recent: VecDeque<PassMeasure>,
    /// Passes over budget since this tier began.
    late: u32,
    /// Periods dropped since this tier began, and when the last one was.
    dropped: u32,
    dropped_at: Option<Instant>,
    /// A period ended with the pass that lands next still running.
    overran: bool,
    /// FT2 on Deep: whether each of the last passes was late, and whether that is said.
    deep: VecDeque<bool>,
    deep_late: bool,
}

impl LoadTracker {
    fn enter(&mut self, tier: Tier) {
        if self.tier != Some(tier) {
            *self = Self {
                tier: Some(tier),
                ..Self::default()
            };
        }
    }

    /// A pass finished (a stale one too: it was as slow). An early pass is not shown.
    pub fn record(&mut self, m: PassMeasure) {
        if m.spec.kind != PassKind::Full {
            return;
        }
        self.enter(m.spec.tier);
        if self.recent.len() == WINDOW {
            self.recent.pop_front();
        }
        self.recent.push_back(m);
        if m.late() {
            self.late = self.late.saturating_add(1);
        }
    }

    /// A decode landed, of any kind: `ft2_deep` for FT2's 2.6 s pass on Decode depth Deep, the only
    /// one counted as late or not. Such a pass on another depth (`Some(false)`) starts the count
    /// over. `heard`: it found a station.
    pub fn landed(&mut self, ft2_deep: Option<bool>, heard: bool) {
        let late = std::mem::take(&mut self.overran) && heard;
        match ft2_deep {
            Some(true) => {}
            Some(false) => return self.deep_afresh(),
            None => return,
        }
        if self.deep.len() == WINDOW {
            self.deep.pop_front();
        }
        self.deep.push_back(late);
        let lates = self.deep.iter().filter(|l| **l).count();
        self.deep_late = lates >= DEEP_LATE_ON || (self.deep_late && lates > 0);
    }

    /// Another band, mode, receive source or depth: whether Deep runs late is counted afresh.
    pub fn deep_afresh(&mut self) {
        self.overran = false;
        self.deep.clear();
        self.deep_late = false;
    }

    /// The radio loop dropped a period of `tier` at `now`: the worker was still busy at its
    /// boundary.
    pub fn note_dropped(&mut self, tier: Tier, now: Instant) {
        self.enter(tier);
        self.dropped = self.dropped.saturating_add(1);
        self.dropped_at = Some(now);
        self.overran = true;
    }

    /// The readout for `tier` at `now`: `None` until a pass of that tier has been measured.
    pub fn readout(&self, tier: Tier, now: Instant) -> Option<DecodeLoad> {
        if self.tier != Some(tier) {
            return None;
        }
        let last = *self.recent.back()?;
        let mut times: Vec<Duration> = self.recent.iter().map(|m| m.took).collect();
        times.sort();
        let median = times[times.len() / 2];
        let ms = |d: Duration| d.as_millis().min(u128::from(u32::MAX)) as u32;
        Some(DecodeLoad {
            tier,
            preset: last.spec.preset,
            stepped_down: last.spec.preset.is_some_and(|p| p != last.spec.chosen),
            threads: last.spec.threads,
            cores: logical_cores(),
            median_ms: ms(median),
            last_ms: ms(last.took),
            budget_ms: last.spec.budget.map(ms),
            passes: self.recent.len() as u32,
            headroom: last.spec.budget.map(|b| headroom(median, b)),
            late_count: self.late,
            dropped_count: self.dropped,
            dropped_recently: self
                .dropped_at
                .is_some_and(|at| now.saturating_duration_since(at) < DROPPED_RECENT),
            deep_late: self.deep_late,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ft8(preset: Option<JtdxPreset>, threads: u32) -> PassSpec {
        PassSpec {
            kind: PassKind::Full,
            tier: Tier::Ft8,
            preset,
            chosen: preset.unwrap_or_default(),
            threads,
            budget: Some(crate::engine::JTDX_FULL_PASS_BUDGET),
            deferred: false,
        }
    }

    fn pass(spec: PassSpec, ms: u64) -> PassMeasure {
        PassMeasure {
            spec,
            took: Duration::from_millis(ms),
            decodes: 0,
        }
    }

    #[test]
    fn headroom_follows_the_45_75_100_zones() {
        let b = Duration::from_millis(2_000);
        let at = |ms| headroom(Duration::from_millis(ms), b);
        assert_eq!(at(0), DecodeHeadroom::RoomToSpare);
        assert_eq!(at(900), DecodeHeadroom::RoomToSpare);
        assert_eq!(at(901), DecodeHeadroom::Comfortable);
        assert_eq!(at(1_500), DecodeHeadroom::Comfortable);
        assert_eq!(at(1_501), DecodeHeadroom::Tight);
        assert_eq!(at(2_000), DecodeHeadroom::Tight);
        assert_eq!(at(2_001), DecodeHeadroom::RunningLate);
        assert_eq!(headroom(b, Duration::ZERO), DecodeHeadroom::RunningLate);
    }

    #[test]
    fn nothing_is_shown_before_a_pass_of_this_tier() {
        let mut t = LoadTracker::default();
        let now = Instant::now();
        assert!(t.readout(Tier::Ft8, now).is_none());
        t.record(pass(ft8(Some(JtdxPreset::Keen), 6), 800));
        assert!(
            t.readout(Tier::Ft4, now).is_none(),
            "an FT8 pass says nothing of FT4"
        );
        assert!(t.readout(Tier::Ft8, now).is_some());
    }

    #[test]
    fn the_typical_time_is_the_median_of_the_last_eight() {
        let mut t = LoadTracker::default();
        let spec = ft8(Some(JtdxPreset::Keen), 6);
        // Ten passes: the first two (5 s each) fall out of the window.
        for ms in [
            5_000, 5_000, 700, 800, 900, 1_000, 1_100, 1_200, 1_300, 3_000,
        ] {
            t.record(pass(spec, ms));
        }
        let r = t.readout(Tier::Ft8, Instant::now()).expect("shown");
        assert_eq!(r.passes, 8);
        assert_eq!(r.median_ms, 1_100, "upper median of 700..1300 and 3000");
        assert_eq!(r.last_ms, 3_000);
        assert_eq!(r.budget_ms, Some(2_100));
        assert_eq!(r.headroom, Some(DecodeHeadroom::Comfortable));
        assert_eq!(
            r.late_count, 3,
            "both 5 s passes and the 3 s one ran past 2.1 s"
        );
        assert_eq!((r.threads, r.preset), (6, Some(JtdxPreset::Keen)));
        assert!(!r.stepped_down);
    }

    #[test]
    fn a_stepped_down_pass_says_so() {
        let mut t = LoadTracker::default();
        t.record(pass(
            PassSpec {
                chosen: JtdxPreset::Ludicrous,
                ..ft8(Some(JtdxPreset::Keen), 6)
            },
            900,
        ));
        assert!(t.readout(Tier::Ft8, Instant::now()).unwrap().stepped_down);
        // The standard decoder has no preset to step.
        let mut t = LoadTracker::default();
        t.record(pass(
            PassSpec {
                chosen: JtdxPreset::Ludicrous,
                ..ft8(None, 1)
            },
            300,
        ));
        assert!(!t.readout(Tier::Ft8, Instant::now()).unwrap().stepped_down);
    }

    #[test]
    fn a_dropped_period_is_counted_and_recent_for_ten_minutes() {
        let mut t = LoadTracker::default();
        let t0 = Instant::now();
        t.record(pass(ft8(Some(JtdxPreset::Keen), 6), 800));
        t.note_dropped(Tier::Ft8, t0);
        let r = t.readout(Tier::Ft8, t0 + Duration::from_secs(60)).unwrap();
        assert_eq!(r.dropped_count, 1);
        assert!(r.dropped_recently);
        let r = t.readout(Tier::Ft8, t0 + DROPPED_RECENT).unwrap();
        assert_eq!(r.dropped_count, 1, "the count stays for the session");
        assert!(!r.dropped_recently, "the warning tone does not");
    }

    #[test]
    fn a_tier_change_starts_over() {
        let mut t = LoadTracker::default();
        t.record(pass(ft8(Some(JtdxPreset::Keen), 6), 3_000));
        t.note_dropped(Tier::Ft8, Instant::now());
        t.record(pass(
            PassSpec {
                tier: Tier::Ft4,
                budget: None,
                ..ft8(Some(JtdxPreset::Keen), 1)
            },
            300,
        ));
        let r = t.readout(Tier::Ft4, Instant::now()).unwrap();
        assert_eq!((r.passes, r.late_count, r.dropped_count), (1, 0, 0));
        assert_eq!(
            (r.budget_ms, r.headroom),
            (None, None),
            "FT4 has no budget yet: time only"
        );
        assert!(t.readout(Tier::Ft8, Instant::now()).is_none());
    }

    #[test]
    fn only_ft8_has_a_budget_for_now() {
        assert_eq!(
            PassSpec::budget_for(Tier::Ft8),
            Some(Duration::from_millis(2_100))
        );
        for t in [Tier::Ft4, Tier::Ft2, Tier::Js8, Tier::Q65] {
            assert_eq!(PassSpec::budget_for(t), None, "{t:?}");
        }
    }

    #[test]
    fn an_early_pass_never_reaches_the_readout() {
        let mut t = LoadTracker::default();
        t.record(pass(
            PassSpec {
                kind: PassKind::Early,
                preset: None,
                ..ft8(None, 1)
            },
            900,
        ));
        assert!(t.readout(Tier::Ft8, Instant::now()).is_none());
    }
}
