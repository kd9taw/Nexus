//! ⭐ A REPEATER'S SHIFT, OFFSET AND TONE BELONG TO THE FREQUENCY THEY WERE RECALLED ON, and end with its
//! band.
//!
//! Settings hold the one in force ([`Settings::rptr_memory_mhz`]). It stands while the dial moves within
//! the band. Another band, another receiver or VFO, or another radio ends it, and it is kept
//! ([`Settings::rptr_left`]) with the dial it was left on: back on exactly that frequency, it is in force
//! again. The knob turned past it within a band picks none up, or an old repeater would put its offset on.
//! One jump onto it does: that is A or B at a radio that does not tell of it.
//!
//! So nothing here asks which receiver a dial is of, which many radios do not say. One set by hand in
//! Settings is no frequency's, and stands everywhere.

use super::Engine;
use crate::bandplan::band_for_dial;
use crate::settings::Settings;

/// The dial (MHz) one was recalled or left on, then as in Settings: its memory's frequency (MHz), shift,
/// offset override (Hz) and tone (Hz).
pub type LeftRepeater = (f64, f64, String, i64, f32);

/// Of so many, the last ones left are kept ([`Settings::rptr_left`]).
const KEPT: usize = 8;

/// How the dial came to where it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Moved {
    /// Nexus sends it there.
    Tuned,
    /// The radio was read there: its knob, or a press at its panel that it has not told.
    Knob,
    /// Another receiver, VFO or radio is in use, and that is its dial.
    Receiver,
}

/// A knob read this many seconds before the radio names another receiver was the press itself: the
/// radio is asked every three.
const PRESS_TOLD_WITHIN_S: u64 = 4;

/// [`Settings::rptr_memory_mhz`] where a memory's repeater was left: none is in force, and none was set by hand.
const LEFT: f64 = -1.0;

#[derive(Debug, Clone, Default)]
pub(super) struct KeptRepeaters {
    /// The dial has been where the one in force was recalled: it is not still on its way there.
    landed: bool,
    /// The dial before the last knob read, and when that was (Unix seconds).
    before_knob: Option<(f64, u64)>,
    /// Another receiver is in use since the radio loop last asked: it has a shift of its own.
    receiver_changed: bool,
}

fn same(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-6
}

impl KeptRepeaters {
    /// The one in force is about to be left, with the dial on `from` (MHz).
    fn keep(&mut self, s: &mut Settings, from: f64) {
        let memory = s.rptr_memory_mhz;
        let on_it = self.landed && band_for_dial(from) == band_for_dial(memory);
        self.landed = false;
        if memory <= 0.0 {
            return;
        }
        for at in [memory, if on_it { from } else { memory }] {
            s.rptr_left.retain(|kept| !same(kept.0, at));
            let (offset_hz, tone_hz) = (s.rptr_offset_override_hz, s.ctcss_tone_hz);
            let repeater = (at, memory, s.rptr_shift.clone(), offset_hz, tone_hz);
            s.rptr_left.push(repeater);
        }
        let old = s.rptr_left.len().saturating_sub(KEPT);
        s.rptr_left.drain(..old);
    }

    /// The dial goes from `from` to `to` (MHz).
    pub(super) fn follow(&mut self, s: &mut Settings, from: f64, to: f64, how: Moved) {
        let memory = s.rptr_memory_mhz;
        let by_hand = memory <= 0.0 && s.repeater_is_set();
        self.landed |= same(to, memory);
        if by_hand || same(to, memory) || same(to, from) {
            return;
        }
        let home = band_for_dial(if memory > 0.0 { memory } else { from });
        let crosses = [from, to]
            .into_iter()
            .any(|mhz| band_for_dial(mhz).is_some_and(|band| home != Some(band)));
        // Another channel of the band that one was left on is it only for the receiver left there, and a
        // press at the radio may look like the knob: tuned in Nexus, it is a channel like any other.
        let is =
            |left: &&LeftRepeater| same(left.0, to) && (how != Moved::Tuned || same(left.1, to));
        let own = s.rptr_left.iter().find(is).cloned();
        let stays = match how {
            // Read more than 50 kHz away and then exactly there: a VFO key at the radio, not its knob.
            Moved::Knob => !crosses && (own.is_none() || (to - from).abs() < 0.050_001),
            Moved::Tuned => !crosses && own.is_none(),
            Moved::Receiver => false,
        };
        // Nobody who used no repeater has one left.
        if stays || (memory == 0.0 && own.is_none()) {
            return;
        }
        self.keep(s, from);
        self.landed = own.is_some();
        let none = (to, LEFT, "simplex".into(), 0, 0.0);
        let (_, memory, shift, offset_hz, tone_hz) = own.unwrap_or(none);
        s.rptr_memory_mhz = memory;
        s.rptr_shift = shift;
        s.rptr_offset_override_hz = offset_hz;
        s.ctcss_tone_hz = tone_hz;
    }
}

impl Engine {
    /// The dial is about to go to `to` (MHz).
    pub(super) fn repeater_follows_dial(&mut self, to: f64, how: Moved) {
        let from = self.settings.dial_mhz;
        self.repeaters.follow(&mut self.settings, from, to, how);
        self.repeaters.before_knob = (how == Moved::Knob).then(|| (from, super::now_unix_secs()));
    }

    /// The radio names another receiver than before, and its dial is the one shown: the last knob read
    /// was that press.
    pub fn repeater_receiver_told(&mut self) {
        let to = self.settings.dial_mhz;
        let told_at = super::now_unix_secs();
        let from = self.repeaters.before_knob.take();
        let from = from.filter(|(_, at)| told_at.saturating_sub(*at) <= PRESS_TOLD_WITHIN_S);
        if let Some((from, _)) = from {
            self.repeaters
                .follow(&mut self.settings, from, to, Moved::Receiver);
        }
    }

    /// Another receiver is in use.
    pub(super) fn repeater_receiver_changed(&mut self) {
        self.repeaters.receiver_changed = true;
    }

    /// A or B is selected in Nexus: a knob read before that was the knob.
    pub(super) fn repeater_vfo_pressed(&mut self) {
        self.repeaters.receiver_changed = true;
        self.repeaters.before_knob = None;
    }

    /// The repeater in Settings is about to be replaced by another one's.
    pub(super) fn repeater_replaced(&mut self) {
        let memory = self.settings.rptr_memory_mhz;
        self.repeaters.keep(&mut self.settings, memory);
    }

    /// One-shot: another receiver is in use, on a radio that may have been sent a repeater. What the last
    /// one was told is not in this one.
    pub fn take_repeater_receiver_changed(&mut self) -> bool {
        let sent = self.settings.rptr_memory_mhz != 0.0 || self.settings.repeater_is_set();
        std::mem::take(&mut self.repeaters.receiver_changed) && sent
    }

    /// The shift, offset (Hz) and tone (Hz) that a tune to `to` (MHz) would leave.
    pub(super) fn repeater_after_tune(&self, to: f64) -> (String, i64, f32) {
        let mut s = self.settings.clone();
        self.repeaters
            .clone()
            .follow(&mut s, self.settings.dial_mhz, to, Moved::Tuned);
        s.dial_mhz = to;
        s.fm_repeater()
    }
}
