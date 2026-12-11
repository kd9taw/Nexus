//! THE RADIO'S VFO B, read while split is off, for the Phone and CW screens' VFO B panel.
//!
//! With split on, that panel shows the transmit dial (`RadioStatus::split_tx_mhz`). With split
//! off there is none, and the panel stood empty over a radio whose second VFO was plainly set
//! (#649). This is that VFO's frequency and mode, as the radio reports them.
//!
//! The radio loop reads; this module says when it may ([`Engine::vfo_b_ask`]) and keeps the
//! answer. A radio that cannot be asked without moving it is never asked: the loop reports it
//! [`VfoBAnswer::Unreadable`], and the panel says so.
//!
//! ## ⛔ Display only
//! Nothing here is a transmit frequency. `split_tx_mhz` and the licence gate never see it: with
//! split off the radio transmits on VFO A, whatever VFO B is on.

use super::Engine;
use crate::settings::OperatingMode;

/// Whose VFO B a read is for: the loop reads with the engine lock released, so its answer
/// carries the radio it was asked of.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VfoBAsk {
    owner: (u32, u32),
}

/// What a read of VFO B brought back.
#[derive(Debug, Clone, PartialEq)]
pub enum VfoBAnswer {
    Hz(u64),
    Mode(String),
    /// This radio, over this connection, cannot be asked without moving it, or will not answer.
    Unreadable,
}

/// VFO B as the radio in play last reported it, keyed to (radio id, Hamlib model).
#[derive(Debug, Default)]
pub struct VfoBReadback {
    owner: Option<(u32, u32)>,
    hz: Option<u64>,
    mode: Option<String>,
    unreadable: bool,
}

impl Engine {
    fn vfo_b_owner(&self) -> (u32, u32) {
        (self.settings.active_radio, self.settings.rig_model)
    }

    /// May VFO B be read now? Only on the screens that show it (Phone, CW), with no split (the
    /// panel then shows the transmit dial), and with the radio on VFO A (on B, the dial IS VFO B).
    /// `None` forgets the last reading: nothing refreshes it any more.
    pub fn vfo_b_ask(&mut self) -> Option<VfoBAsk> {
        let owner = self.vfo_b_owner();
        let wanted = matches!(
            self.settings.operating_mode,
            OperatingMode::Phone | OperatingMode::Cw
        ) && self.split_tx_mhz.is_none()
            && !self.split_unknown
            && !self.active_vfo_b_effective();
        if !wanted || self.vfo_b.owner != Some(owner) {
            self.vfo_b = VfoBReadback {
                owner: Some(owner),
                ..Default::default()
            };
        }
        wanted.then_some(VfoBAsk { owner })
    }

    /// What the radio answered to the read `ask` was for.
    pub fn observe_vfo_b(&mut self, ask: VfoBAsk, answer: VfoBAnswer) {
        if self.vfo_b_owner() != ask.owner || self.vfo_b.owner != Some(ask.owner) {
            return; // a radio switch landed while the loop read
        }
        match answer {
            VfoBAnswer::Hz(hz) => {
                self.vfo_b.hz = Some(hz);
                self.vfo_b.unreadable = false;
            }
            VfoBAnswer::Mode(mode) => self.vfo_b.mode = Some(mode),
            VfoBAnswer::Unreadable => {
                self.vfo_b = VfoBReadback {
                    owner: Some(ask.owner),
                    unreadable: true,
                    ..Default::default()
                }
            }
        }
    }

    /// The link is down: what it last read is no reading of the radio now.
    pub fn forget_vfo_b(&mut self) {
        self.vfo_b = VfoBReadback::default();
    }

    /// For the snapshot: `None` until there is something to say about the radio in play.
    pub(super) fn vfo_b_status(&self) -> Option<crate::dto::VfoBStatus> {
        let b = &self.vfo_b;
        if b.owner != Some(self.vfo_b_owner())
            || self.split_tx_mhz.is_some()
            || self.active_vfo_b_effective()
        {
            return None;
        }
        // The radio says it is split, or Nexus's split off went unconfirmed: the panel must not
        // say the transmit dial is A.
        let maybe_split = self.split_unknown || self.observed_split.is_some_and(|(on, _, _)| on);
        if b.hz.is_none() && !b.unreadable && !maybe_split {
            return None;
        }
        Some(crate::dto::VfoBStatus {
            mhz: b.hz.map(|hz| hz as f64 / 1e6),
            mode: b.hz.and(b.mode.clone()),
            unreadable: b.unreadable,
            maybe_split,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn on_phone() -> Engine {
        let mut e = Engine::new("W9XYZ", "EN37", 0);
        e.settings.operating_mode = OperatingMode::Phone;
        e
    }

    #[test]
    fn a_reading_shows_vfo_b_and_never_becomes_a_transmit_frequency() {
        let mut e = on_phone();
        assert!(e.snapshot().radio.vfo_b.is_none(), "nothing read yet");
        let before = e.tx_source_verdict();
        let ask = e.vfo_b_ask().expect("Phone, no split, on A");
        e.observe_vfo_b(ask, VfoBAnswer::Hz(7_025_100));
        e.observe_vfo_b(ask, VfoBAnswer::Mode("CW".into()));
        let r = e.snapshot().radio;
        let b = r.vfo_b.expect("read");
        assert_eq!(b.mhz, Some(7.0251));
        assert_eq!(b.mode.as_deref(), Some("CW"));
        assert!(!b.unreadable);
        assert_eq!(r.split_tx_mhz, None, "the transmit dial is not VFO B's");
        assert_eq!(e.split_tx_mhz(), None);
        assert_eq!(e.tx_source_verdict(), before, "the licence gate is unmoved");
    }

    #[test]
    fn vfo_b_is_asked_only_where_its_panel_shows_it_and_never_under_split_or_on_b() {
        let mut e = on_phone();
        let ask = e.vfo_b_ask().unwrap();
        e.observe_vfo_b(ask, VfoBAnswer::Hz(7_025_100));
        for mode in [
            OperatingMode::Digital,
            OperatingMode::Rtty,
            OperatingMode::Keyboard,
        ] {
            e.settings.operating_mode = mode;
            assert!(e.vfo_b_ask().is_none(), "{mode:?}");
        }
        e.settings.operating_mode = OperatingMode::Cw;
        assert!(e.vfo_b_ask().is_some(), "CW");
        assert!(e.snapshot().radio.vfo_b.is_none(), "the old reading went");

        e.split_tx_mhz = Some(7.030);
        assert!(e.vfo_b_ask().is_none(), "split on: the panel shows TX");
        e.split_tx_mhz = None;
        e.observe_rig_vfo(true);
        assert!(e.vfo_b_ask().is_none(), "on B: the dial is VFO B");
    }

    /// Split set at the radio's own front panel: nothing here may say it transmits on VFO A.
    #[test]
    fn a_split_the_radio_reports_or_one_not_confirmed_off_is_told() {
        let mut e = on_phone();
        let ask = e.vfo_b_ask().unwrap();
        e.observe_vfo_b(ask, VfoBAnswer::Hz(7_025_100));
        assert!(!e.snapshot().radio.vfo_b.unwrap().maybe_split);
        e.observe_rig_split(true, None);
        assert!(e.snapshot().radio.vfo_b.unwrap().maybe_split);
        e.observe_rig_split(false, None);
        assert!(!e.snapshot().radio.vfo_b.unwrap().maybe_split);
        e.split_unknown = true;
        e.vfo_b_ask();
        assert!(e.snapshot().radio.vfo_b.unwrap().maybe_split);
    }

    #[test]
    fn another_radios_answer_is_not_credited_and_a_refusal_is_told_apart_from_no_reading() {
        let mut e = on_phone();
        let ask = e.vfo_b_ask().unwrap();
        e.observe_vfo_b(ask, VfoBAnswer::Unreadable);
        let b = e.snapshot().radio.vfo_b.expect("says why");
        assert!(b.unreadable && b.mhz.is_none());
        e.settings.rig_model += 1;
        assert!(e.snapshot().radio.vfo_b.is_none(), "another radio");
        e.observe_vfo_b(ask, VfoBAnswer::Hz(1));
        assert!(e.snapshot().radio.vfo_b.is_none(), "the old radio's answer");
        e.vfo_b_ask().unwrap();
        e.forget_vfo_b();
        assert!(e.snapshot().radio.vfo_b.is_none());
    }
}
