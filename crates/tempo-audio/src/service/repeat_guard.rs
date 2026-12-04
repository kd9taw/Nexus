//! The upload guard (#591): decodes that come back unchanged in the next period are held from PSK
//! Reporter and the WSJT-X UDP feed.
//!
//! A station transmits in one parity, so it is heard every OTHER period at best. The same line
//! at the same audio frequency (±1 Hz) and the same DT (±0.1 s) in two consecutive periods is
//! therefore not the air: it is audio decoded twice — a receive ring that stopped filling, or a
//! source that hands the same audio over again. The root of #591 is the fresh-audio gate on every
//! decode pass (`RxRing::holds_fresh`), which stops such decodes from existing at all; this is
//! the defence behind it, so a repeat that gets past the gate some other way never leaves the
//! station stamped with the time it was re-decoded.
//!
//! Held from the outputs only. What the screen and the QSO sequencer see is the decode itself,
//! untouched here. One decode repeating can be chance, so an episode starts only once three lines
//! of one period repeat the period before it; from then on every repeat is held, until a period
//! goes by in which nothing was held. Each episode is logged once.

/// One decoded line, as the guard compares it.
#[derive(Debug, Clone)]
struct Line {
    text: String,
    freq: f32,
    dt: f32,
}

impl Line {
    /// The same line from the same signal: identical text, audio frequency within 1 Hz, DT
    /// within 0.1 s.
    fn same_as(&self, other: &Line) -> bool {
        self.text == other.text
            && (self.freq - other.freq).abs() <= 1.0
            && (self.dt - other.dt).abs() <= 0.1
    }
}

/// The lines heard in one period.
#[derive(Debug, Default)]
struct Period {
    /// The UTC second the period started.
    start: u64,
    lines: Vec<Line>,
    /// How many of `lines` repeat a line of the period just before.
    repeats: usize,
    /// Whether any line of this period was held.
    held: bool,
}

/// The decision for one decode.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Upload {
    /// Send it.
    Send,
    /// Hold it: it repeats the previous period during an episode.
    Hold,
    /// Hold it, and it starts an episode: log it once.
    HoldFirst {
        /// How many lines of this period repeat the period before.
        repeats: usize,
    },
}

/// How many lines of one period must repeat the period before for an episode to start.
const EPISODE_REPEATS: usize = 3;

#[derive(Debug, Default)]
pub(super) struct RepeatGuard {
    prev: Option<Period>,
    cur: Option<Period>,
    /// An episode is running.
    holding: bool,
}

impl RepeatGuard {
    /// Whether the decode `text` at `freq` Hz and `dt` s, heard in the period that started at
    /// `start` (UTC seconds; periods are `period_s` long), may go to PSK Reporter and the WSJT-X
    /// UDP feed.
    pub(super) fn check(
        &mut self,
        start: u64,
        period_s: f64,
        text: &str,
        freq: f32,
        dt: f32,
    ) -> Upload {
        let line = Line {
            text: text.trim().to_string(),
            freq,
            dt,
        };
        match self.cur.as_ref().map(|c| c.start) {
            Some(cur) if start == cur => {}
            // An older period's late decode: never a repeat of anything held here.
            Some(cur) if start < cur => return Upload::Send,
            _ => {
                if let Some(done) = self.cur.take() {
                    if !done.held {
                        self.holding = false;
                    }
                    self.prev = Some(done);
                }
                self.cur = Some(Period {
                    start,
                    ..Period::default()
                });
            }
        }
        // The period start is a whole second, so FT4's 7.5 s periods start 7 or 8 s apart.
        let adjacent = |p: &Period| start > p.start && (start - p.start) as f64 <= period_s.ceil();
        let repeat = self
            .prev
            .as_ref()
            .is_some_and(|p| adjacent(p) && p.lines.iter().any(|l| l.same_as(&line)));
        let cur = self.cur.as_mut().expect("set above");
        let seen = cur.lines.iter().any(|l| l.same_as(&line));
        if !seen {
            cur.lines.push(line);
            if repeat {
                cur.repeats += 1;
            }
        }
        if !repeat {
            return Upload::Send;
        }
        cur.held = cur.held || self.holding || cur.repeats >= EPISODE_REPEATS;
        if self.holding {
            Upload::Hold
        } else if cur.repeats >= EPISODE_REPEATS {
            self.holding = true;
            Upload::HoldFirst {
                repeats: cur.repeats,
            }
        } else {
            Upload::Send
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LINES: [(&str, f32, f32); 4] = [
        ("CQ K1ABC FN42", 1200.0, 0.1),
        ("W9XYZ K2DEF -12", 640.0, -0.3),
        ("CQ DX N3GHI EM12", 1850.0, 0.4),
        ("K4JKL W5MNO R-07", 2210.0, 1.2),
    ];

    /// Every line of `LINES` heard in the period starting at `start`; the decisions.
    fn period(g: &mut RepeatGuard, start: u64, nudge: (f32, f32)) -> Vec<Upload> {
        LINES
            .iter()
            .map(|(t, f, d)| g.check(start, 15.0, t, f + nudge.0, d + nudge.1))
            .collect()
    }

    fn sent(v: &[Upload]) -> usize {
        v.iter().filter(|u| **u == Upload::Send).count()
    }

    /// PROMISE 5. The same set in consecutive periods (opposite parity) is held from the third
    /// repeat on, logged once, and held whole in the periods after.
    #[test]
    fn a_set_repeating_in_the_next_period_is_held() {
        let mut g = RepeatGuard::default();
        assert_eq!(
            sent(&period(&mut g, 1_000, (0.0, 0.0))),
            4,
            "first heard: sent"
        );
        let second = period(&mut g, 1_015, (0.6, -0.05));
        assert_eq!(
            &second[..2],
            &[Upload::Send, Upload::Send],
            "two repeats can be chance"
        );
        assert_eq!(
            second[2],
            Upload::HoldFirst { repeats: 3 },
            "the third starts an episode"
        );
        assert_eq!(second[3], Upload::Hold);
        let third = period(&mut g, 1_030, (0.0, 0.0));
        assert!(
            third.iter().all(|u| *u == Upload::Hold),
            "the episode holds the whole set, logged once: {third:?}"
        );
    }

    /// PROMISE 5. A real station repeating itself is heard in ONE parity: every other period.
    /// Nothing of it is held, however long it calls.
    #[test]
    fn a_station_repeating_in_its_own_parity_is_sent() {
        let mut g = RepeatGuard::default();
        for k in 0..6 {
            assert_eq!(
                sent(&period(&mut g, 1_000 + 30 * k, (0.0, 0.0))),
                4,
                "period {k}"
            );
        }
    }

    /// The tolerances are the guard's whole definition of "the same signal": a line 2 Hz or
    /// 0.2 s away is another transmission.
    #[test]
    fn a_line_outside_the_tolerances_is_not_a_repeat() {
        let mut g = RepeatGuard::default();
        period(&mut g, 1_000, (0.0, 0.0));
        assert_eq!(sent(&period(&mut g, 1_015, (2.0, 0.0))), 4, "2 Hz away");
        let mut g = RepeatGuard::default();
        period(&mut g, 1_000, (0.0, 0.0));
        assert_eq!(sent(&period(&mut g, 1_015, (0.0, 0.2))), 4, "0.2 s away");
    }

    /// An episode ends with the first period in which nothing was held, and a later one is
    /// logged again.
    #[test]
    fn an_episode_ends_when_a_period_holds_nothing() {
        let mut g = RepeatGuard::default();
        period(&mut g, 1_000, (0.0, 0.0));
        period(&mut g, 1_015, (0.0, 0.0));
        assert!(g.holding);
        assert_eq!(
            g.check(1_030, 15.0, "CQ P5ZZZ PN00", 900.0, 0.0),
            Upload::Send
        );
        assert_eq!(
            g.check(1_045, 15.0, "CQ P5ZZZ PN00", 300.0, 0.0),
            Upload::Send
        );
        assert!(!g.holding, "a period with nothing held ended it");
        period(&mut g, 1_060, (0.0, 0.0));
        let again = period(&mut g, 1_075, (0.0, 0.0));
        assert_eq!(
            again[2],
            Upload::HoldFirst { repeats: 3 },
            "a new episode is logged"
        );
    }

    /// FT4's periods are 7.5 s, so their starts, whole seconds, are 7 or 8 s apart: both are the
    /// next period, 15 s is the same parity.
    #[test]
    fn ft4_periods_are_adjacent_seven_or_eight_seconds_apart() {
        let mut g = RepeatGuard::default();
        for (t, f, d) in LINES {
            g.check(1_000, 7.5, t, f, d);
        }
        let held: Vec<_> = LINES
            .iter()
            .map(|(t, f, d)| g.check(1_007, 7.5, t, *f, *d))
            .collect();
        assert_eq!(held[2], Upload::HoldFirst { repeats: 3 });
        let mut g = RepeatGuard::default();
        for (t, f, d) in LINES {
            g.check(1_000, 7.5, t, f, d);
        }
        let sent: Vec<_> = LINES
            .iter()
            .map(|(t, f, d)| g.check(1_015, 7.5, t, *f, *d))
            .collect();
        assert!(
            sent.iter().all(|u| *u == Upload::Send),
            "15 s on is the same parity"
        );
    }
}
