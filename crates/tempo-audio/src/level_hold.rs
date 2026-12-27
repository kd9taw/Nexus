//! Whether a level Nexus set still stands on a radio that puts old ones back (#707).
//!
//! An FT-991A brings a band's or a mode's old power and microphone gain back when the band or the
//! mode changes. The radio loop writes a level when Nexus's own value changes, so one the radio
//! changed by itself stood until the operator moved the slider. A [`LevelHold`] follows the readings
//! the receive-time poll makes anyway, and says when the level has to go to the radio again.
//!
//! ⭐ IT ASKS THE RADIO. A level goes again only when a reading taken after a band or mode change
//! shows another one, never on the change alone. Two readings are judged after each change, because
//! the radio can bring the old level back after the first; so at most two writes follow a change,
//! and a radio that cannot make the level (50 W on 2 m) is not asked for ever.
//!
//! ⛔ A HAND ON THE RADIO STANDS. A level that moves with no band or mode change is the operator's
//! knob. From then on nothing is sent again, after later changes neither, until Nexus writes a level
//! of its own or the radio is back on Nexus's.
//!
//! No CAT, no clock and no engine in here: the loop says what happened, in order.

/// The readings judged after a band or mode change.
const JUDGED: u8 = 2;
/// Two levels nearer than this are the same one: the read-back's rounding, as in
/// `Engine::rf_power_to_command`.
const SAME: f32 = 0.02;

pub(crate) fn same(a: f32, b: f32) -> bool {
    (a - b).abs() <= SAME
}

/// One level (power, or microphone gain) on the radio in use.
#[derive(Debug, Default)]
pub(crate) struct LevelHold {
    /// The level the radio is on: Nexus's, or where it settled instead (50 W on 2 m).
    settled: Option<f32>,
    /// The poll that saw the level move with no change of band or mode known yet. The mode is read
    /// on every fourth poll only, so the reason can come later than the level.
    moved: Option<u32>,
    /// The operator set the level at the radio.
    hand: bool,
    /// Readings still to be judged after the last change.
    judge: u8,
    /// The level is to go to the radio again.
    again: bool,
}

impl LevelHold {
    /// Nexus wrote a level of its own and the radio took it.
    pub(crate) fn written(&mut self) {
        let judge = self.judge;
        *self = Self {
            judge,
            ..Self::default()
        };
    }

    /// Nexus put the radio on `level`, which is not the one it holds: no hand moved it there.
    pub(crate) fn put_at(&mut self, level: f32) {
        self.settled = Some(level);
        self.moved = None;
    }

    /// Nexus leaves the level alone, whatever the radio does with it, until it next writes one of its
    /// own or reads its own back: what was waiting to go is dropped.
    pub(crate) fn stand_aside(&mut self) {
        *self = Self {
            hand: true,
            ..Self::default()
        };
    }

    /// The band changed, or Nexus changed the mode. Both are known before the next level is read, so a
    /// level that moved earlier was moved by hand.
    pub(crate) fn changed(&mut self) {
        self.hand |= self.moved.is_some();
        self.mode_left();
    }

    /// The radio reports another mode: that is why a level moved since the last mode read.
    pub(crate) fn mode_left(&mut self) {
        self.moved = None;
        self.settled = None;
        self.judge = if self.hand { 0 } else { JUDGED };
    }

    /// Poll `poll` read the mode, and it is the one before: a level seen to move on an earlier poll
    /// has had both its band and its mode read since, so it was the operator's hand.
    pub(crate) fn mode_stands(&mut self, poll: u32) {
        if self.moved.is_some_and(|p| p != poll) {
            self.moved = None;
            self.hand = true;
        }
    }

    /// Poll `poll` read `level`, where Nexus's is `want`.
    pub(crate) fn read(&mut self, level: f32, want: f32, poll: u32) {
        if same(level, want) {
            let judge = self.judge.saturating_sub(1);
            *self = Self {
                judge,
                settled: Some(level),
                ..Self::default()
            };
            return;
        }
        if self.hand {
            return;
        }
        if self.judge > 0 {
            self.judge -= 1;
            self.again = true;
            self.settled = Some(level);
        } else if self.settled.is_none_or(|s| same(s, level)) {
            self.settled = Some(level);
            self.moved = None;
        } else {
            self.moved = self.moved.or(Some(poll));
        }
    }

    /// The level is to go again, once nothing is keyed.
    pub(crate) fn again(&self) -> bool {
        self.again
    }

    /// It is being sent, whether the radio takes it or not.
    pub(crate) fn tried(&mut self) {
        self.again = false;
    }

    /// The radio turned out to be keyed: nothing is sent, and a reading after the key judges anew.
    pub(crate) fn keyed(&mut self) {
        if std::mem::take(&mut self.again) {
            self.judge = self.judge.max(1);
        }
    }

    /// The radio's level may still be the band stack's: not one to take for the operator's.
    pub(crate) fn unsettled(&self) -> bool {
        self.judge > 0 || self.again
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// On Nexus's level, 0.5, and read so.
    fn held() -> LevelHold {
        let mut h = LevelHold::default();
        h.written();
        h.read(0.5, 0.5, 1);
        h
    }

    #[test]
    fn a_change_that_moves_nothing_sends_nothing() {
        let mut h = held();
        h.changed();
        for poll in 2..9 {
            h.read(0.51, 0.5, poll);
            h.mode_stands(poll);
            assert!(!h.again(), "poll {poll}");
        }
        assert!(!h.unsettled());
    }

    #[test]
    fn an_old_level_after_a_change_is_sent_over_twice_at_most() {
        let mut h = held();
        h.changed();
        let mut sent = 0;
        for poll in 2..30 {
            h.read(1.0, 0.5, poll);
            h.mode_stands(poll);
            if h.again() {
                sent += 1;
                h.tried();
            }
        }
        assert_eq!(sent, 2);
        // …and a radio that settled elsewhere is not taken for a hand: the next change judges.
        h.changed();
        h.read(1.0, 0.5, 30);
        assert!(h.again());
    }

    #[test]
    fn a_mode_read_later_than_the_level_is_the_reason() {
        let mut h = held();
        h.read(1.0, 0.5, 2);
        assert!(!h.again(), "no reason yet");
        h.read(1.0, 0.5, 3);
        h.mode_left();
        h.read(1.0, 0.5, 4);
        assert!(h.again());
    }

    #[test]
    fn a_level_that_moves_alone_is_the_operators_until_nexus_writes() {
        for change in [LevelHold::changed, LevelHold::mode_left] {
            let mut h = held();
            h.read(0.2, 0.5, 2);
            h.mode_stands(2);
            h.read(0.2, 0.5, 3);
            h.mode_stands(4);
            change(&mut h);
            h.read(1.0, 0.5, 5);
            assert!(!h.again(), "the knob's");
            h.written();
            change(&mut h);
            h.read(1.0, 0.5, 6);
            assert!(h.again(), "Nexus's again");
        }
    }

    #[test]
    fn a_knob_seen_before_a_band_change_is_a_hand() {
        let mut h = held();
        h.read(0.2, 0.5, 2);
        h.changed();
        h.read(0.2, 0.5, 3);
        assert!(!h.again());
    }

    #[test]
    fn a_key_puts_the_judging_off() {
        let mut h = held();
        h.changed();
        h.read(1.0, 0.5, 2);
        h.read(1.0, 0.5, 3);
        h.keyed();
        assert!(!h.again() && h.unsettled());
        h.read(1.0, 0.5, 4);
        assert!(h.again());
    }
}
