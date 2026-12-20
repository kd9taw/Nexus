//! THE METER STATS: how often the receive S-meter really moves, measured, in place of an impression
//! of it. One window of [`WINDOW`] at a time: readings a second, how many of them differed from the
//! one before (on a moving signal that is how often the radio itself refreshes the value it
//! reports), what each read took, the gaps between readings, and how often the screen asked.
//!
//! The radio loop writes the figures and the S-meter's own reader does
//! (`tempo_audio::smeter_reader`); the loop closes a window and logs it, and `get_meters` hands
//! the last whole one to the screen. Both only while "Extra detail in the diagnostic log" is on.
//!
//! RECEIVE TIME ONLY. A key stops the S-meter by design, so the time from a pause
//! ([`MeterFeed::pause_smeter_stats`]) to the next reading counts for no rate and is no gap.

use std::time::{Duration, Instant};

use super::MeterFeed;
use crate::dto::{MeterStats, SmeterPath};

/// How long one window runs: the period of the log line.
const WINDOW: Duration = Duration::from_secs(10);
/// A wait between two readings longer than this is a gap: the needle visibly stood still.
const GAP_MS: f64 = 150.0;

/// The window being counted, and the last whole one.
#[derive(Default)]
pub(super) struct StatsWindow {
    since: Option<Instant>,
    paused_at: Option<Instant>,
    paused: Duration,
    took_ms: Vec<f64>,
    distinct: u32,
    missed: u32,
    gaps: u32,
    longest_gap_ms: f64,
    polls: u32,
    /// The last reading and when it came. Kept from window to window.
    last: Option<(Instant, i32)>,
    path: SmeterPath,
    done: Option<MeterStats>,
}

impl StatsWindow {
    fn gap(&mut self, ms: f64) {
        if ms > GAP_MS {
            self.gaps += 1;
            self.longest_gap_ms = self.longest_gap_ms.max(ms);
        }
    }

    fn read(&mut self, now: Instant, took_ms: f64, db: Option<i32>) {
        self.since.get_or_insert(now);
        let Some(db) = db else {
            self.missed += 1;
            return;
        };
        if let Some(at) = self.paused_at.take() {
            self.paused += now.duration_since(at);
        } else if let Some((at, _)) = self.last {
            self.gap(now.duration_since(at).as_secs_f64() * 1000.0);
        }
        self.distinct += u32::from(self.last.is_none_or(|(_, was)| was != db));
        self.last = Some((now, db));
        self.took_ms.push(took_ms);
    }

    fn pause(&mut self, now: Instant) {
        self.paused_at.get_or_insert(now);
    }

    /// Close the window once it has run [`WINDOW`], and start the next.
    fn roll(&mut self, now: Instant) -> Option<MeterStats> {
        let since = *self.since.get_or_insert(now);
        let ran = now.duration_since(since);
        if ran < WINDOW {
            return None;
        }
        if let Some(at) = self.paused_at {
            self.paused += now.duration_since(at.max(since));
            self.paused_at = Some(now);
        } else if let Some((at, _)) = self.last {
            // The needle standing still as the window ends is a gap too, however long it lasts.
            self.gap(now.duration_since(at).as_secs_f64() * 1000.0);
        }
        let listened = ran.saturating_sub(self.paused).as_secs_f64();
        // Under a second of receive says nothing about a rate.
        let per_s = |n: f64| if listened < 1.0 { 0.0 } else { n / listened };
        let mut took = std::mem::take(&mut self.took_ms);
        took.sort_by(f64::total_cmp);
        let at = |share: f64| {
            let i = (took.len() as f64 * share) as usize;
            took.get(i.min(took.len().saturating_sub(1)))
                .copied()
                .unwrap_or(0.0)
        };
        let stats = MeterStats {
            reads_per_s: per_s(took.len() as f64),
            distinct_per_s: per_s(f64::from(self.distinct)),
            missed: self.missed,
            read_median_ms: at(0.5),
            read_p90_ms: at(0.9),
            read_max_ms: at(1.0),
            gaps: self.gaps,
            longest_gap_ms: self.longest_gap_ms,
            polls_per_s: f64::from(self.polls) / ran.as_secs_f64(),
            path: self.path,
        };
        *self = Self {
            since: Some(now),
            paused_at: self.paused_at,
            last: self.last,
            path: self.path,
            done: Some(stats),
            ..Self::default()
        };
        Some(stats)
    }
}

impl MeterFeed {
    fn stats_window(&self) -> std::sync::MutexGuard<'_, StatsWindow> {
        self.stats
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// One S-meter read that took `took_ms` and brought back `db` (`None`: no reading).
    pub fn note_smeter_read(&self, took_ms: f64, db: Option<i32>) {
        self.stats_window().read(Instant::now(), took_ms, db);
    }

    /// Something is keyed: no S-meter reading is due until the next one comes.
    pub fn pause_smeter_stats(&self) {
        self.stats_window().pause(Instant::now());
    }

    /// Whether the S-meter's own reader serves this radio, or why not.
    pub fn set_smeter_path(&self, path: SmeterPath) {
        self.stats_window().path = path;
    }

    /// A meter on some screen asked for its reading.
    pub fn note_meter_poll(&self) {
        self.stats_window().polls += 1;
    }

    /// Close the window when it has run its time, and hand it over for the log. The radio loop,
    /// every tick.
    pub fn roll_meter_stats(&self) -> Option<MeterStats> {
        self.stats_window().roll(Instant::now())
    }

    /// The last whole window, with the path as it stands now.
    pub fn meter_stats(&self) -> Option<MeterStats> {
        let w = self.stats_window();
        w.done.map(|s| MeterStats { path: w.path, ..s })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One reading every `every` ms for a window, the value changing on every `change`th.
    fn run(w: &mut StatsWindow, t0: Instant, every: u64, change: u64) -> MeterStats {
        let mut i = 0;
        loop {
            let now = t0 + Duration::from_millis(i * every);
            if let Some(s) = w.roll(now) {
                return s;
            }
            w.read(now, 10.0 + (i % 10) as f64, Some((i / change) as i32));
            i += 1;
        }
    }

    #[test]
    fn rates_distinct_readings_and_read_times_are_counted_over_the_window() {
        let mut w = StatsWindow::default();
        let s = run(&mut w, Instant::now(), 50, 2);
        assert!((s.reads_per_s - 20.0).abs() < 0.2, "{s:?}");
        assert!((s.distinct_per_s - 10.0).abs() < 0.2, "{s:?}");
        assert_eq!(
            (s.read_median_ms, s.read_p90_ms, s.read_max_ms),
            (15.0, 19.0, 19.0)
        );
        assert_eq!((s.gaps, s.missed), (0, 0));
    }

    /// A gap counts when receive went quiet, and not when a key did it; keyed time is not listening
    /// time, so the rate stays the receive rate.
    #[test]
    fn a_stall_is_a_gap_and_a_transmission_is_not() {
        let t0 = Instant::now();
        let at = |ms: u64| t0 + Duration::from_millis(ms);
        let mut w = StatsWindow::default();
        for i in 0..40 {
            w.read(at(i * 50), 10.0, Some(0));
        }
        // 1950 → 2300: a stall.
        for i in 0..14 {
            w.read(at(2_300 + i * 50), 10.0, Some(0));
        }
        // Keyed from 2960 to 7000, told so on every tick.
        for ms in (2_960..7_000).step_by(20) {
            w.pause(at(ms));
        }
        for i in 0..60 {
            w.read(at(7_000 + i * 50), 10.0, Some(0));
        }
        let s = w.roll(at(10_000)).expect("the window has run its time");
        assert_eq!((s.gaps, s.longest_gap_ms), (1, 350.0), "{s:?}");
        assert!((s.reads_per_s - 114.0 / 5.96).abs() < 0.1, "{s:?}");
        assert!(
            w.roll(at(10_020)).is_none(),
            "the next window has just begun"
        );
    }

    /// A meter that stopped altogether says so in every window, not only once a reading returns.
    #[test]
    fn a_meter_standing_still_is_a_gap_in_every_window() {
        let t0 = Instant::now();
        let mut w = StatsWindow::default();
        w.read(t0, 10.0, Some(0));
        for k in 1..=2u64 {
            let s = w.roll(t0 + Duration::from_secs(10 * k)).unwrap();
            assert_eq!((s.gaps, s.longest_gap_ms), (1, 10_000.0 * k as f64));
        }
    }
}
