//! What each FT decode's full pass costs this computer: measured, shown, never acted on.
//!
//! This is the measuring half of adaptive decoding, built before anything adapts. Every full pass
//! of FT8 and FT4 (the 14.40 s and 6.048 s passes), and FT2's one complete-signal pass at 2.6 s, is
//! timed start to finish on the decode worker, whichever decoder runs it, and carries what it ran:
//! the tier, the JTDX-style preset (or the standard decoder), and the threads it used. The engine
//! keeps the last [`WINDOW`] of them ([`LoadTracker`]) with the periods the radio loop had to drop
//! because the worker was still busy, and shows one line in Settings ▸ Digital ▸ Decoder
//! ([`crate::dto::DecodeLoad`]).
//!
//! # The contract: nothing here changes what is decoded or when
//!
//! The measurement is two clock reads around the decode the worker already runs. Nothing reads it
//! back into a decision: the CPU guard keeps its own measurement (`DecodeResult::jtdx_took`) and
//! is untouched, no thread count, depth, priority or pass moment depends on anything in this
//! module. The screen probes that run beside a pass ([`crate::screen_probe`]) only watch and log.
//!
//! # The budgets
//!
//! A pass's budget is the latest it can finish and still be useful, per tier:
//!
//! - FT8: [`crate::engine::JTDX_FULL_PASS_BUDGET`], 2.1 s after the 14.40 s start, the CPU guard's
//!   own number (a reply keyed then still lands inside the ±2.5 s every FT8 decoder searches).
//! - FT4: 1.4 s, to finish before the 7.5 s boundary from the 6.048 s start (7.5 − 6.048 = 1.45 s).
//! - FT2: 1.15 s, the room its 2.6 s pass has in a 3.75 s period.
//!
//! "Headroom" grades the typical pass (the median of the last [`WINDOW`]) against the budget in the
//! zones the adaptive spec fixes: up to 45 % is room to spare, up to 75 % comfortable, up to 100 %
//! tight, past it running late.

use std::collections::VecDeque;
use std::time::{Duration, Instant};

use crate::dto::{DecodeHeadroom, DecodeLoad, Tier};
use crate::settings::JtdxPreset;

/// How many recent passes the readout's typical time is the median of.
pub const WINDOW: usize = 8;

/// FT4's full-pass budget: finish before the 7.5 s boundary from the 6.048 s start.
pub const FT4_BUDGET: Duration = Duration::from_millis(1_400);

/// FT2's complete-signal pass budget: the 2.6 s pass in a 3.75 s period.
pub const FT2_BUDGET: Duration = Duration::from_millis(1_150);

/// How long a dropped period keeps the readout's headroom word in the warning tone.
pub const DROPPED_RECENT: Duration = Duration::from_secs(10 * 60);

/// What a measured pass ran, fixed when its job is built ([`crate::engine::Engine::build_decode_job`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PassSpec {
    pub tier: Tier,
    /// The JTDX-style preset the pass ran (the guard's step-down applied), `None` for the standard
    /// decoder.
    pub preset: Option<JtdxPreset>,
    /// The preset chosen in Settings when the job was built: differs from `preset` after a step
    /// down.
    pub chosen: JtdxPreset,
    /// The decoder threads the pass runs on: the JTDX-style FT8 decoder's resolved count, 1 for
    /// every other decoder (single-threaded).
    pub threads: u32,
    pub budget: Duration,
}

impl PassSpec {
    /// The budget a tier's full pass is graded against; `None` for a tier with no measured pass.
    pub fn budget_for(tier: Tier) -> Option<Duration> {
        match tier {
            Tier::Ft8 => Some(crate::engine::JTDX_FULL_PASS_BUDGET),
            Tier::Ft4 => Some(FT4_BUDGET),
            Tier::Ft2 => Some(FT2_BUDGET),
            _ => None,
        }
    }
}

/// One measured pass: what it ran and how long it took, wall clock, start to finish.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PassMeasure {
    pub spec: PassSpec,
    pub took: Duration,
}

impl PassMeasure {
    /// Whether the pass ran past its budget.
    pub fn late(&self) -> bool {
        self.took > self.spec.budget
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

    /// A pass finished (a stale one too: it was as slow).
    pub fn record(&mut self, m: PassMeasure) {
        self.enter(m.spec.tier);
        if self.recent.len() == WINDOW {
            self.recent.pop_front();
        }
        self.recent.push_back(m);
        if m.late() {
            self.late = self.late.saturating_add(1);
        }
    }

    /// The radio loop dropped a period of `tier` at `now`: the worker was still busy at its
    /// boundary.
    pub fn note_dropped(&mut self, tier: Tier, now: Instant) {
        self.enter(tier);
        self.dropped = self.dropped.saturating_add(1);
        self.dropped_at = Some(now);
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
            budget_ms: ms(last.spec.budget),
            passes: self.recent.len() as u32,
            headroom: headroom(median, last.spec.budget),
            late_count: self.late,
            dropped_count: self.dropped,
            dropped_recently: self
                .dropped_at
                .is_some_and(|at| now.saturating_duration_since(at) < DROPPED_RECENT),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ft8(preset: Option<JtdxPreset>, threads: u32) -> PassSpec {
        PassSpec {
            tier: Tier::Ft8,
            preset,
            chosen: preset.unwrap_or_default(),
            threads,
            budget: crate::engine::JTDX_FULL_PASS_BUDGET,
        }
    }

    fn pass(spec: PassSpec, ms: u64) -> PassMeasure {
        PassMeasure {
            spec,
            took: Duration::from_millis(ms),
        }
    }

    #[test]
    fn headroom_follows_the_spec_zones() {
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
        assert_eq!(r.budget_ms, 2_100);
        assert_eq!(r.headroom, DecodeHeadroom::Comfortable);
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
                budget: FT4_BUDGET,
                ..ft8(Some(JtdxPreset::Keen), 1)
            },
            300,
        ));
        let r = t.readout(Tier::Ft4, Instant::now()).unwrap();
        assert_eq!((r.passes, r.late_count, r.dropped_count), (1, 0, 0));
        assert_eq!(r.headroom, DecodeHeadroom::RoomToSpare);
        assert!(t.readout(Tier::Ft8, Instant::now()).is_none());
    }

    #[test]
    fn only_the_three_ft_tiers_have_a_budget() {
        assert_eq!(
            PassSpec::budget_for(Tier::Ft8),
            Some(Duration::from_millis(2_100))
        );
        assert_eq!(PassSpec::budget_for(Tier::Ft4), Some(FT4_BUDGET));
        assert_eq!(PassSpec::budget_for(Tier::Ft2), Some(FT2_BUDGET));
        assert_eq!(PassSpec::budget_for(Tier::Js8), None);
        assert_eq!(PassSpec::budget_for(Tier::Q65), None);
    }
}
