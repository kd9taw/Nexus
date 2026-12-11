//! WHEN THE RADIO LOOP ASKS AN ICOM FOR ITS VFO B, over Nexus's own CI-V
//! (`tempo_app::engine::vfo_b` is what it is for; `civ::broker::CivDaemon::read_vfo_b` is the read).
//!
//! ⛔ RECEIVE TIME ONLY, and the loop's own gates see to that. But a key pressed while a read is
//! out waits for it: a few tens of ms for a radio that answers, the link's whole reply deadline
//! (300 ms on a serial bus, 1 s over a network or a virtual port) for one that does not. So one
//! read without an answer ends the asking until the connection is made again, and
//! [`MAX_REFUSALS`] refusals in a row, each a quick exchange, do too.

use crate::civ::engine::CivError;
use tempo_app::engine::vfo_b::VfoBAnswer;

/// How often VFO B is read, ms: a readout nobody tunes by.
pub const READ_MS: f64 = 2_000.0;
/// …and on a slow serial link, where each exchange costs the dial and meter more.
pub const SLOW_READ_MS: f64 = 6_000.0;
/// Refused reads in a row before the radio is left alone.
pub const MAX_REFUSALS: u8 = 3;

/// The radio loop's side of it, started over with every connection and radio.
#[derive(Default)]
pub struct VfoBReader {
    pub last_read: Option<f64>,
    refusals: u8,
    gave_up: bool,
    mode_next: bool,
}

impl VfoBReader {
    /// One read: `ask(true)` for the mode, `ask(false)` for the frequency, in turns. `None` = this
    /// radio's VFO B cannot be read; `Some(None)` = nothing this time.
    pub fn read(
        &mut self,
        ask: impl FnOnce(bool) -> Result<VfoBAnswer, CivError>,
    ) -> Option<Option<VfoBAnswer>> {
        if self.gave_up {
            return None;
        }
        let mode = self.mode_next;
        self.mode_next = !mode;
        match ask(mode) {
            Ok(answer) => {
                self.refusals = 0;
                return Some(Some(answer));
            }
            Err(CivError::Nak) => self.refusals += 1,
            Err(CivError::Timeout | CivError::Gone) => self.refusals = MAX_REFUSALS,
        }
        self.gave_up = self.refusals >= MAX_REFUSALS;
        (!self.gave_up).then_some(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A radio that gives its VFO B's frequency and not its mode keeps its frequency.
    #[test]
    fn a_refused_mode_does_not_cost_the_frequency() {
        let mut r = VfoBReader::default();
        for _ in 0..10 {
            assert_eq!(
                r.read(|_| Ok(VfoBAnswer::Hz(1))),
                Some(Some(VfoBAnswer::Hz(1)))
            );
            assert_eq!(r.read(|_| Err(CivError::Nak)), Some(None));
        }
    }

    /// No answer, or no engine left to carry one, ends it at once, whatever answered before.
    #[test]
    fn one_unanswered_read_is_the_last() {
        for why in [CivError::Timeout, CivError::Gone] {
            let mut r = VfoBReader::default();
            assert!(r.read(|_| Ok(VfoBAnswer::Hz(1))).is_some());
            assert_eq!(r.read(|_| Err(why)), None);
            assert_eq!(r.read(|_| panic!("asked again")), None);
        }
    }
}
