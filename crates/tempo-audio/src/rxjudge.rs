//! Is the receive audio too quiet, good, too loud or clipping? One verdict, for the line under the
//! level meter in the setup wizard and in Settings.
//!
//! Pure: blocks of audio figures in, a verdict out, no clock and no device, so every level is tested
//! with made-up audio. The rx-dsp thread ([`crate::rxdsp`]) feeds it, and only while a screen asks
//! (`MeterFeed::rx_advice_wanted`).
//!
//! ## Where the limits come from
//! The scale is WSJT-X's own: 20·log10 of the sample on the int16 scale, 0 to 90 dB.
//! - **Quiet: under 15 dB.** WSJT-X 3.0.2 `widgets/meterwidget.cpp`: its bar leaves green when the
//!   highest of its last ten readings is under 15. The highest counts, so a pause is not "quiet".
//! - **Too loud: loudest sample over 85 dB.** The same file turns the bar red there, about 5 dB
//!   under full scale. Nexus's own meter draws an average of 70 dB and more as hot, so that is too
//!   loud here as well, and the bar and the sentence never disagree.
//! - **Clipping: a sample at full scale** on any channel, as the sound card delivered it.
//! - **Nothing: the meter reads 0 dB**, one step of the int16 scale: a live receiver has more noise.
//!
//! The aim the guide names, about 30 dB with no signals (WSJT-X 3.0.2
//! `doc/user_guide/en/transceiver-setup.adoc`), is inside "good". The FT8 decoder reads a weak signal
//! alike over the whole of "good" (`crates/ft8/tests/rx_level.rs`), so nothing in it needs a word.
//!
//! ## No jumping
//! A verdict is drawn from the last two seconds and shown once it has held for one. So a new fault
//! shows after one to two seconds, and a loud band keeps its sentence through the pause between two
//! FT8 periods (2.4 s).

use std::collections::VecDeque;

use tempo_app::dto::{RxLevelAdvice, RxLevelState};

/// One block's length, in milliseconds.
const BLOCK_MS: u32 = 100;
/// The blocks a verdict is drawn from: two seconds.
const WINDOW: usize = 20;
/// The blocks a new verdict must hold before it is shown: one second. Also the least that is heard
/// before there is any verdict.
const STEADY: u32 = 10;
/// How many blocks of the window must be too loud, or at full scale, before it is said: one static
/// crash is not a level.
const REPEATED: usize = 3;
/// Blocks' worth of time with no audio at all before the sound counts as gone: one second.
const GONE_MS: u32 = 1000;

const QUIET_DB: f32 = 15.0;
const LOUD_PEAK_DB: f32 = 85.0;
const HOT_DB: f32 = 70.0;
const NOTHING_DB: f32 = 0.5;
/// A sample at full scale: int16's own top step is 0.99997.
const FULL_SCALE: f32 = 0.9995;

/// One block of audio, on the meter's dB scale.
#[derive(Clone, Copy, Default)]
struct Block {
    /// The average, of what the decoders hear.
    level: f32,
    /// The loudest sample of it.
    peak: f32,
    /// The loudest sample of any channel, as the card delivered it.
    raw_peak: f32,
    full_scale: bool,
}

#[derive(Default)]
pub struct RxJudge {
    window: VecDeque<Block>,
    /// The block being filled: the sum of the squares, the samples, the two loudest.
    sum_sq: f64,
    count: u32,
    peak: f32,
    raw_peak: f32,
    /// Time without any audio so far.
    gone_ms: u32,
    /// The verdict on its way, and how many blocks it has held.
    next: (RxLevelAdvice, u32),
    shown: RxLevelAdvice,
}

impl RxJudge {
    /// Audio of one tick: the samples the decoders hear (one channel, RX Gain applied), and the
    /// loudest sample of any channel as the sound card delivered it, before the gain.
    pub fn hear(&mut self, samples: &[f32], raw_peak: f32, rate: u32) {
        self.gone_ms = 0;
        for &s in samples {
            // For every block these samples reach into, not only the first.
            self.raw_peak = self.raw_peak.max(raw_peak);
            self.sum_sq += f64::from(s) * f64::from(s);
            self.peak = self.peak.max(s.abs());
            self.count += 1;
            if self.count >= rate * BLOCK_MS / 1000 {
                self.end_block();
            }
        }
    }

    /// A tick of `ms` in which no audio came. After a second the sound is gone, whatever was heard
    /// before, and what comes next is judged from its own start.
    pub fn nothing_came(&mut self, ms: u32) {
        self.gone_ms += ms;
        if self.gone_ms >= GONE_MS {
            *self = Self {
                gone_ms: GONE_MS,
                shown: RxLevelAdvice {
                    state: RxLevelState::Nothing,
                    by_gain: false,
                },
                ..Self::default()
            };
        }
    }

    pub fn verdict(&self) -> RxLevelAdvice {
        self.shown
    }

    fn end_block(&mut self) {
        let block = Block {
            level: db((self.sum_sq / f64::from(self.count)).sqrt() as f32),
            peak: db(self.peak),
            raw_peak: db(self.raw_peak),
            full_scale: self.raw_peak >= FULL_SCALE || self.peak >= FULL_SCALE,
        };
        (self.sum_sq, self.count, self.peak, self.raw_peak) = (0.0, 0, 0.0, 0.0);
        if self.window.len() == WINDOW {
            self.window.pop_front();
        }
        self.window.push_back(block);

        let now = self.judge();
        if now == self.next.0 {
            self.next.1 += 1;
        } else {
            self.next = (now, 1);
        }
        if self.next.1 >= STEADY {
            self.shown = now;
        }
    }

    /// The verdict on the window as it stands.
    fn judge(&self) -> RxLevelAdvice {
        let often =
            |is: fn(&Block) -> bool| self.window.iter().filter(|b| is(b)).count() >= REPEATED;
        let highest = self.window.iter().fold(0.0, |m: f32, b| m.max(b.level));
        let state = if often(|b| b.full_scale) {
            RxLevelState::Clipping
        } else if often(|b| b.peak > LOUD_PEAK_DB || b.raw_peak > LOUD_PEAK_DB || b.level >= HOT_DB)
        {
            RxLevelState::Loud
        } else if highest < NOTHING_DB {
            RxLevelState::Nothing
        } else if highest < QUIET_DB {
            RxLevelState::Quiet
        } else {
            RxLevelState::Good
        };
        RxLevelAdvice {
            state,
            // The gain is to blame only where it adds something: at x1.0 it cannot go down.
            by_gain: matches!(state, RxLevelState::Clipping | RxLevelState::Loud)
                && !often(|b| b.raw_peak > LOUD_PEAK_DB)
                && often(|b| b.peak > b.raw_peak + 1.0),
        }
    }
}

/// A sample, or an average of samples, on WSJT-X's meter scale (`rxLevelDb` in the UI is the same).
fn db(level: f32) -> f32 {
    if level > 0.0 {
        (20.0 * level.log10() + 90.3).clamp(0.0, 90.3)
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use RxLevelState::{Checking, Clipping, Good, Loud, Nothing, Quiet};

    const RATE: u32 = 12_000;

    /// Steady noise at `db` on the meter's scale.
    fn noise(db: f32, seconds: f32) -> Vec<f32> {
        let rms = 10f32.powf((db - 90.309) / 20.0);
        let mut x = 0x1234_5678u32;
        (0..(RATE as f32 * seconds) as usize)
            .map(|_| {
                let mut sum = 0.0;
                for _ in 0..12 {
                    x ^= x << 13;
                    x ^= x >> 17;
                    x ^= x << 5;
                    sum += x as f32 / u32::MAX as f32;
                }
                (sum - 6.0) * rms
            })
            .collect()
    }

    fn peak(s: &[f32]) -> f32 {
        s.iter().fold(0.0, |m, v| m.max(v.abs()))
    }

    /// 20 ms at a time, as the rx-dsp thread has it, with both channels alike and RX Gain at 1.
    fn hear(j: &mut RxJudge, audio: &[f32]) {
        for tick in audio.chunks(RATE as usize / 50) {
            j.hear(tick, peak(tick), RATE);
        }
    }

    fn after(audio: &[f32]) -> RxLevelAdvice {
        let mut j = RxJudge::default();
        hear(&mut j, audio);
        j.verdict()
    }

    #[test]
    fn each_level_gets_its_own_verdict() {
        for (db, want) in [
            (5.0, Quiet),
            (12.0, Quiet),
            (17.0, Good),
            (30.0, Good),
            (50.0, Good),
            (65.0, Good),
            (73.0, Loud),
        ] {
            assert_eq!(after(&noise(db, 4.0)).state, want, "noise at {db} dB");
        }
        assert_eq!(after(&vec![0.0; 4 * RATE as usize]).state, Nothing);
    }

    #[test]
    fn a_strong_signal_is_too_loud_by_its_loudest_sample() {
        // A tone: its average is 3 dB under its loudest sample, so 84 dB and 86 dB here.
        for (peak_db, want) in [(70.0, Good), (86.0, Loud)] {
            let a = 10f32.powf((peak_db - 90.309) / 20.0);
            let tone: Vec<f32> = (0..4 * RATE).map(|i| a * (i as f32 * 0.7).sin()).collect();
            assert_eq!(after(&tone).state, want, "a tone peaking at {peak_db} dB");
        }
    }

    #[test]
    fn full_scale_is_clipping() {
        let clipped: Vec<f32> = noise(88.0, 4.0)
            .iter()
            .map(|v| v.clamp(-1.0, 32767.0 / 32768.0))
            .collect();
        let got = after(&clipped);
        assert_eq!((got.state, got.by_gain), (Clipping, false));
    }

    /// One channel dead: the average of the two is half the live one, so it never reaches full
    /// scale, and the live one clips unseen unless the channels are looked at by themselves.
    #[test]
    fn one_dead_channel_neither_hides_clipping_nor_reads_as_no_sound() {
        let mut j = RxJudge::default();
        let live: Vec<f32> = noise(88.0, 4.0)
            .iter()
            .map(|v| v.clamp(-1.0, 1.0))
            .collect();
        for tick in live.chunks(240) {
            let folded: Vec<f32> = tick.iter().map(|v| v / 2.0).collect();
            j.hear(&folded, peak(tick), RATE);
        }
        assert_eq!(j.verdict().state, Clipping);

        let mut j = RxJudge::default();
        for tick in noise(36.0, 4.0).chunks(240) {
            let folded: Vec<f32> = tick.iter().map(|v| v / 2.0).collect();
            j.hear(&folded, peak(tick), RATE);
        }
        assert_eq!(j.verdict().state, Good, "30 dB of it is left");
    }

    #[test]
    fn too_loud_only_through_rx_gain_says_so() {
        let mut j = RxJudge::default();
        for tick in noise(60.0, 4.0).chunks(240) {
            let gained: Vec<f32> = tick.iter().map(|v| v * 8.0).collect();
            j.hear(&gained, peak(tick), RATE);
        }
        let got = j.verdict();
        assert!(matches!(got.state, Loud | Clipping), "{got:?}");
        assert!(got.by_gain);
        // The radio itself too loud: the gain is not what to turn.
        assert!(!after(&noise(75.0, 4.0)).by_gain);
    }

    /// RX Gain at x1.0 has nothing to turn down, however loud the radio is, and however much audio the
    /// sound card hands over at a time: 20 ms, or 170 ms, more than one block.
    #[test]
    fn with_rx_gain_at_its_lowest_it_is_never_the_gain() {
        let tone = |db: f32| -> Vec<f32> {
            let a = 10f32.powf((db + 3.01 - 90.309) / 20.0);
            (0..8 * RATE).map(|i| a * (i as f32 * 0.7).sin()).collect()
        };
        let mut levels: Vec<(f32, Vec<f32>)> = vec![];
        for db in [70.5, 71.0, 72.0, 73.0, 74.0, 75.0, 78.0, 84.0] {
            levels.push((db, noise(db, 8.0)));
        }
        for db in [71.0, 74.0, 77.0, 80.0, 81.5, 83.0] {
            levels.push((db, tone(db)));
        }
        for (db, audio) in levels {
            for at_a_time in [240, 2048] {
                let mut j = RxJudge::default();
                for tick in audio.chunks(at_a_time) {
                    j.hear(tick, peak(tick), RATE);
                    let got = j.verdict();
                    assert!(!got.by_gain, "{db} dB, {at_a_time} samples at a time");
                }
                assert!(matches!(j.verdict().state, Loud | Clipping), "{db} dB");
            }
        }
        // The same levels made by the gain: 20 dB of it over a radio that is not loud.
        for at_a_time in [240, 2048] {
            let mut j = RxJudge::default();
            for tick in noise(53.0, 8.0).chunks(at_a_time) {
                let gained: Vec<f32> = tick.iter().map(|v| v * 10.0).collect();
                j.hear(&gained, peak(tick), RATE);
            }
            let got = j.verdict();
            assert_eq!((got.state, got.by_gain), (Loud, true));
        }
    }

    #[test]
    fn a_card_that_vanishes_is_no_sound_a_second_later() {
        let mut j = RxJudge::default();
        hear(&mut j, &noise(30.0, 4.0));
        for _ in 0..10 {
            j.nothing_came(20);
        }
        assert_eq!(j.verdict().state, Good, "a late block is not a fault");
        for _ in 0..45 {
            j.nothing_came(20);
        }
        assert_eq!(j.verdict().state, Nothing);
        hear(&mut j, &noise(30.0, 3.0));
        assert_eq!(j.verdict().state, Good, "and it comes back");
    }

    #[test]
    fn nothing_is_said_before_a_second_was_heard() {
        assert_eq!(after(&noise(30.0, 0.9)).state, Checking);
        assert_ne!(after(&noise(30.0, 2.2)).state, Checking);
    }

    #[test]
    fn the_verdict_does_not_jump() {
        let mut j = RxJudge::default();
        hear(&mut j, &noise(30.0, 4.0));
        // A static crash of a tenth of a second.
        hear(&mut j, &noise(84.0, 0.1));
        for _ in 0..30 {
            hear(&mut j, &noise(30.0, 0.1));
            assert_eq!(j.verdict().state, Good);
        }
        // A strong FT8 band: 12.6 s of signals, 2.4 s without, over and over.
        for period in 0..3 {
            for _ in 0..126 {
                hear(&mut j, &noise(76.0, 0.1));
            }
            assert_eq!(j.verdict().state, Loud, "period {period}");
            for _ in 0..24 {
                hear(&mut j, &noise(40.0, 0.1));
                assert_eq!(
                    j.verdict().state,
                    Loud,
                    "in the pause after period {period}"
                );
            }
        }
        // Turned down for good.
        hear(&mut j, &noise(40.0, 4.0));
        assert_eq!(j.verdict().state, Good);
    }

    #[test]
    fn a_level_on_the_edge_keeps_its_sentence() {
        let mut j = RxJudge::default();
        hear(&mut j, &noise(18.0, 4.0));
        let mut changes = 0;
        let mut last = j.verdict().state;
        for i in 0..100 {
            // Wanders across 15 dB every few tenths of a second.
            hear(&mut j, &noise(if i % 7 < 3 { 13.5 } else { 16.5 }, 0.1));
            if j.verdict().state != last {
                changes += 1;
                last = j.verdict().state;
            }
        }
        assert_eq!(changes, 0);
    }
}
