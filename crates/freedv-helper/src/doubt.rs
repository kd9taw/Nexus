//! Can a text heard under the signal still be the station before's?
//!
//! The callsign code adds up what it hears for as long as the receiver stays in sync, and the
//! receiver stays in sync for 1.5 s without a signal. When the end of an over is not heard and
//! another station starts within that time, at nearly the same frequency and timing, nothing starts
//! anew, and the first station's call comes out once or twice more during the second's over.
//!
//! What gives it away is that the signal goes, or that its timing jumps. Both also happen to one
//! station that fades. So this is a doubt and not a finding.

use freedv_sys::rade_stats;

/// Under this the receiver's estimate, in dB, says that there is no signal.
const GONE_DB: f32 = -5.0;
/// For so many of its steps of 20 ms.
const GONE_STEPS: u32 = 5;
/// The signal starts this many samples from where the receiver has it. 160 is the most there can be.
const MOVED_SAMPLES: f32 = 12.0;
const MOVED_STEPS: u32 = 20;
/// How long the doubt lasts, in samples: 12 s. Measured, a call of the station before came up to
/// 8.2 s after its first sign.
const LASTS: usize = 96_000;

#[derive(Default)]
pub struct Doubt {
    gone: u32,
    moved: u32,
    left: usize,
}

impl Doubt {
    /// After each step in sync, `samples` long. Without sync it starts anew, with the callsign code.
    pub fn step(&mut self, now: &rade_stats, samples: usize) {
        let count = |steps: u32, on: bool| if on { steps.saturating_add(1) } else { 0 };
        self.gone = count(self.gone, now.snr_est < GONE_DB);
        let away = (now.delta_hat_g - now.delta_hat).abs();
        self.moved = count(self.moved, away > MOVED_SAMPLES);
        self.left = if self.gone >= GONE_STEPS || self.moved >= MOVED_STEPS {
            LASTS
        } else {
            self.left.saturating_sub(samples)
        };
    }

    pub fn is_there(&self) -> bool {
        self.left > 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The doubt after so many steps of a signal of `db`, `away` samples off.
    fn after(doubt: &mut Doubt, steps: usize, db: f32, away: f32) -> bool {
        let now = rade_stats {
            snr_est: db,
            delta_hat: 80.0,
            delta_hat_g: 80.0 + away,
            ..Default::default()
        };
        for _ in 0..steps {
            doubt.step(&now, 160);
        }
        doubt.is_there()
    }

    #[test]
    fn a_gap_or_a_jump_raises_it_and_twelve_seconds_end_it() {
        for (steps, db, away) in [(5, -5.1, 0.0), (20, 9.0, 13.0), (20, 9.0, -13.0)] {
            let mut d = Doubt::default();
            assert!(!after(&mut d, 1_000, -4.9, 11.0), "a weak signal");
            assert!(!after(&mut d, steps - 1, db, away));
            assert!(!after(&mut d, 1, 9.0, 0.0), "too short");
            assert!(after(&mut d, steps, db, away));
            assert!(after(&mut d, 599, 9.0, 0.0));
            assert!(!after(&mut d, 1, 9.0, 0.0), "12 s later");
        }
    }
}
