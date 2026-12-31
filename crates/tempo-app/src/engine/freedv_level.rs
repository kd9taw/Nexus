//! The level of the operator's voice on its way to FreeDV's modem: quiet voices are raised, loud ones
//! held back, and what the microphone brings is measured for the screen and the log.
//!
//! The figures are those of FreeDV's own program (3.0.0), which every station it meets runs: the same
//! aim, time constants, look-ahead and release, the limiter that stays when the level is switched off,
//! and a gain that is kept from one over to the next. Where this differs, and why:
//!
//! - **Up to 24 dB louder, not 12**: its users are told to set the microphone in the system first,
//!   and a voice at -45 dBFS needs 19.
//! - **A pause is judged against the room and against the voice of the last five seconds**
//!   ([`VoiceLevel::is_voice`]), not at a fixed -36: there the quiet voices would be pauses. Nexus has
//!   no noise filter in front of this, so the room is still in what is measured here, and a voice must
//!   have a pitch as well: a fan that starts with the over and a keyboard have none.
//! - **What comes in is measured, not what goes out**, so the gain wanted is known at once and there
//!   is nothing to run away.
//! - **A plain ceiling** where it has a ratio of 20 to 1 from the same -1.5 dBFS.
//!
//! ⛔ Samples in, as many samples out: it can neither key nor end an over. The voice comes out
//! 63 samples late, 4 ms.
use super::freedv_tx::{SPEECH, SPEECH_RATE};
use crate::freedv_native::FreedvMicWord;
use std::collections::VecDeque;

/// The loudness the voice is brought to: the mean of its last 400 ms, as BS.1770 weighs it, in LUFS.
const AIM: f32 = -26.0;
const MOST_DB: f32 = 24.0;
const LEAST_DB: f32 = -12.0;
/// The gain follows with 4 s, and with 1 s while it is more than 4 dB off, averaged over 2 s.
const SLOW_S: f32 = 4.0;
const FAST_S: f32 = 1.0;
const FAR_OFF_DB: f32 = 4.0;
const FAR_OFF_S: f32 = 2.0;

/// Nothing quieter is taken for a voice.
const QUIETEST: f32 = -55.0;
/// A voice stands this far out of the room's noise, and is at most this far under its loudest.
const OVER_THE_ROOM_DB: f32 = 8.0;
const UNDER_THE_VOICE_DB: f32 = 10.0;
/// The pieces that make 400 ms, and five seconds.
const MOMENT: usize = 10;
const MEMORY: usize = 125;
/// A voice has a pitch, from 70 to 400 Hz: this many of those 400 ms' pieces repeat themselves that
/// closely. A fan that starts and a keyboard are as loud and have none.
const SHORTEST: usize = 40;
const LONGEST: usize = 228;
const ALIKE: f32 = 0.7;
const PITCHED: usize = 3;

/// -1.5 dBFS: no sample leaves here above it.
const CEILING: f32 = 0.841_395;
/// The samples it looks at, so the voice comes out one fewer late.
const WINDOW: usize = 64;
/// The way back up, with a time constant of 0.25 s, for each sample.
const BACK: f32 = 1.0 / (0.25 * SPEECH_RATE as f32);

/// A sample of the microphone's this near to full scale, and how many of them in the last two seconds
/// are clipping and not one loud peak.
const FULL: f32 = 0.98;
const CLIPPING: usize = 64;
const TWO_SECONDS: usize = 50;

/// The meter falls by this much a second, and shows nothing under its foot.
const FALL_DB_S: f32 = 8.7;
pub(crate) const METER_FOOT_DB: f32 = -60.0;

const PIECE_S: f32 = SPEECH as f32 / SPEECH_RATE as f32;

fn db(power: f32) -> f32 {
    10.0 * power.max(1e-12).log10()
}

/// The last piece of `sound` repeats what came one pitch period before.
fn has_pitch(sound: &[f32]) -> bool {
    let now = &sound[LONGEST..];
    let power: f32 = now.iter().map(|x| x * x).sum();
    (SHORTEST..=LONGEST).step_by(2).any(|lag| {
        let before = &sound[LONGEST - lag..sound.len() - lag];
        let (mut both, mut then) = (0.0, 0.0);
        for (x, y) in now.iter().zip(before) {
            both += x * y;
            then += y * y;
        }
        both > ALIKE * (power * then).sqrt().max(1e-9)
    })
}

/// One second-order filter, and what it holds.
#[derive(Clone, Copy)]
struct Filter {
    b: [f32; 3],
    a: [f32; 2],
    z: [f32; 2],
}

impl Filter {
    fn run(&mut self, x: f32) -> f32 {
        let y = self.b[0] * x + self.z[0];
        self.z[0] = self.b[1] * x - self.a[0] * y + self.z[1];
        self.z[1] = self.b[2] * x - self.a[1] * y;
        y
    }
}

/// BS.1770's weighting at 16 kHz: the head's shelf above 1.7 kHz, and the end of the lows at 38 Hz.
fn weighting() -> [Filter; 2] {
    let of = |hz: f64, q: f64| {
        let k = (std::f64::consts::PI * hz / f64::from(SPEECH_RATE)).tan();
        (k, q, 1.0 + k / q + k * k)
    };
    let filter = |(k, q, d): (f64, f64, f64), b: [f64; 3]| Filter {
        b: b.map(|b| b as f32),
        a: [2.0 * (k * k - 1.0) / d, (1.0 - k / q + k * k) / d].map(|a| a as f32),
        z: [0.0; 2],
    };
    let shelf = of(1_681.974_450_955_533, 0.707_175_236_955_419_6);
    let (k, q, d) = shelf;
    let high = 10f64.powf(3.999_843_853_973_347 / 20.0);
    let band = high.powf(0.499_666_774_154_541_6);
    [
        filter(
            shelf,
            [
                (high + band * k / q + k * k) / d,
                2.0 * (k * k - high) / d,
                (high - band * k / q + k * k) / d,
            ],
        ),
        filter(
            of(38.135_470_876_024_44, 0.500_327_037_323_877_3),
            [1.0, -2.0, 1.0],
        ),
    ]
}

/// The microphone of one over, as the log and the screen have it.
#[derive(Default)]
struct OverSoFar {
    pieces: usize,
    /// Pieces with a voice in them, and the power of those as they came and as they went.
    voiced: usize,
    came: f32,
    went: f32,
    held_back: usize,
    clipped: usize,
}

pub(crate) struct VoiceLevel {
    gain_db: f32,
    /// How far off the aim it has been, averaged.
    off_db: f32,
    /// The last five seconds with an open microphone, a piece each: its loudness, and that of the
    /// 400 ms it ends.
    recent: VecDeque<(f32, f32)>,
    /// The weighed power of the last pieces, and whether each has a pitch.
    moment: VecDeque<(f32, bool)>,
    /// The end of the piece before, as weighed.
    before: Vec<f32>,
    weigh: [Filter; 2],
    /// The limiter: the samples on their way, the gain each needs, and the gain after the release.
    passing: [f32; WINDOW],
    need: [f32; WINDOW],
    eased: [f32; WINDOW],
    released: f32,
    at: usize,
    over: OverSoFar,
    /// Samples at full scale, for each of the last pieces.
    full: VecDeque<usize>,
    meter_db: f32,
}

impl Default for VoiceLevel {
    fn default() -> Self {
        Self {
            gain_db: 0.0,
            off_db: 0.0,
            recent: VecDeque::new(),
            moment: VecDeque::new(),
            before: vec![0.0; LONGEST],
            weigh: weighting(),
            passing: [0.0; WINDOW],
            need: [1.0; WINDOW],
            eased: [1.0; WINDOW],
            released: 1.0,
            at: 0,
            over: OverSoFar::default(),
            full: VecDeque::new(),
            meter_db: METER_FOOT_DB,
        }
    }
}

impl VoiceLevel {
    /// An over begins. `same`: at the microphone of the last one, so its gain and its room stand.
    pub(super) fn begin(&mut self, same: bool) {
        let last = std::mem::take(self);
        if same {
            self.gain_db = last.gain_db;
            self.recent = last.recent;
        }
    }

    /// What the microphone brings, before anything is done to it. For the meter and its word only.
    pub(super) fn heard(&mut self, samples: &[f32]) {
        let sound = samples.iter().filter(|x| x.is_finite());
        let (mut peak, mut full) = (0f32, 0);
        for x in sound {
            peak = peak.max(x.abs());
            full += usize::from(x.abs() >= FULL);
        }
        let fall = FALL_DB_S * samples.len() as f32 / SPEECH_RATE as f32;
        self.meter_db = db(peak * peak).max(self.meter_db - fall).max(METER_FOOT_DB);
        self.over.clipped += full;
        // Counted with the piece it ends in.
        match self.full.back_mut() {
            Some(n) => *n += full,
            None => self.full.push_back(full),
        }
    }

    /// The voice speaks in the piece that ends these 400 ms: not a pause, a breath, a noise or the room.
    /// The room is what the quietest tenth of the last five seconds had; the digital silence of a
    /// microphone that gates itself is no room.
    fn is_voice(&self, moment: f32) -> bool {
        let mut rooms: Vec<f32> = self
            .recent
            .iter()
            .map(|r| r.0)
            .filter(|r| *r > -90.0)
            .collect();
        rooms.sort_by(f32::total_cmp);
        let room = rooms.get(rooms.len() / 10).copied().unwrap_or(f32::MIN);
        let loudest = self.recent.iter().map(|r| r.1).fold(f32::MIN, f32::max);
        self.moment.iter().filter(|m| m.1).count() >= PITCHED
            && moment > QUIETEST
            && moment > room + OVER_THE_ROOM_DB
            && moment > loudest - UNDER_THE_VOICE_DB
    }

    /// One piece of speech for the modem, brought to its level in place. `on`: the operator has it
    /// on; without it the gain is none, and the ceiling stays.
    pub(super) fn level(&mut self, piece: &mut [f32], on: bool) {
        let power = |s: &[f32]| s.iter().map(|x| x * x).sum::<f32>() / s.len().max(1) as f32;
        let came = power(piece);
        let [shelf, lows] = &mut self.weigh;
        let mut sound = std::mem::take(&mut self.before);
        sound.extend(piece.iter().map(|x| lows.run(shelf.run(*x))));
        let weighed = power(&sound[LONGEST..]);
        self.moment.push_back((weighed, has_pitch(&sound)));
        self.before = sound.split_off(sound.len() - LONGEST);
        if self.moment.len() > MOMENT {
            self.moment.pop_front();
        }
        let lufs = |power: f32| db(power) - 0.691;
        let moment = lufs(self.moment.iter().map(|m| m.0).sum::<f32>() / self.moment.len() as f32);
        self.recent.push_back((lufs(weighed), moment));
        if self.recent.len() > MEMORY {
            self.recent.pop_front();
        }
        self.full.push_back(0);
        if self.full.len() > TWO_SECONDS {
            self.full.pop_front();
        }

        let voice = self.is_voice(moment);
        let from = if on { self.gain_db } else { 0.0 };
        if voice && on {
            let off = AIM - moment - self.gain_db;
            self.off_db += (off - self.off_db) * PIECE_S / FAR_OFF_S;
            let takes = if self.off_db.abs() > FAR_OFF_DB {
                FAST_S
            } else {
                SLOW_S
            };
            let wanted = (AIM - moment).clamp(LEAST_DB, MOST_DB);
            self.gain_db += (wanted - self.gain_db) * PIECE_S / takes;
        }
        let to = if on { self.gain_db } else { 0.0 };
        let (from, to) = (10f32.powf(from / 20.0), 10f32.powf(to / 20.0));
        let step = (to - from) / piece.len().max(1) as f32;
        for (n, x) in piece.iter_mut().enumerate() {
            *x = self.limit(*x * (from + step * (n + 1) as f32));
        }
        self.over.pieces += 1;
        if voice {
            self.over.voiced += 1;
            self.over.came += came;
            self.over.went += power(piece);
        }
    }

    /// The limiter: a peak's gain is held for the whole time it is on its way and reached in an even
    /// slope, so it is down when the peak goes out and no wave is bent.
    fn limit(&mut self, x: f32) -> f32 {
        let at = self.at % WINDOW;
        self.at += 1;
        self.passing[at] = x;
        self.need[at] = (CEILING / x.abs().max(CEILING)).min(1.0);
        let held = self.need.iter().copied().fold(1.0, f32::min);
        self.released = held.min(self.released + (held - self.released) * BACK);
        self.eased[at] = self.released;
        let gain = self.eased.iter().sum::<f32>() / WINDOW as f32;
        self.over.held_back += usize::from(gain < 0.99);
        // The oldest of them goes out.
        (self.passing[self.at % WINDOW] * gain).clamp(-CEILING, CEILING)
    }

    pub(super) fn meter_db(&self) -> f32 {
        self.meter_db
    }

    /// The microphone in one word, once two seconds of the over have shown it.
    pub(super) fn word(&self, on: bool) -> Option<FreedvMicWord> {
        let OverSoFar {
            pieces,
            voiced,
            came,
            ..
        } = self.over;
        if self.full.iter().sum::<usize>() >= CLIPPING {
            return Some(FreedvMicWord::Loud);
        }
        // Without the level, a voice this far under the aim is sent as quiet as it is.
        let faint = !on && db(came / voiced.max(1) as f32) < AIM - UNDER_THE_VOICE_DB;
        match voiced >= MOMENT {
            true if faint => Some(FreedvMicWord::Quiet),
            true => Some(FreedvMicWord::Good),
            false => (pieces >= TWO_SECONDS).then_some(FreedvMicWord::Quiet),
        }
    }

    /// The over's line for the diagnostic log: figures, never sound.
    pub(super) fn log_line(&self, on: bool) -> String {
        let over = &self.over;
        let samples = (over.pieces * SPEECH).max(1) as f32;
        let share = |n: usize| 100.0 * n as f32 / samples;
        let voice = match over.voiced {
            0 => "no voice heard".to_string(),
            n => format!(
                "voice {:.1} dBFS from the microphone, {:.1} dBFS to RADEV2",
                db(over.came / n as f32),
                db(over.went / n as f32)
            ),
        };
        format!(
            "RADEV2 microphone: {voice}, gain {:+.1} dB{}, limited {:.1} %, clipped {:.2} %",
            if on { self.gain_db } else { 0.0 },
            if on { "" } else { " (automatic level off)" },
            share(over.held_back),
            share(over.clipped)
        )
    }
}

#[cfg(test)]
#[path = "freedv_level_tests.rs"]
mod tests;
