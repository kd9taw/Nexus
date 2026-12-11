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
//! Nothing here is a transmit frequency: `split_tx_mhz` and the licence gate never see it. And
//! nothing says where the radio transmits unless the radio itself has just said so
//! ([`Engine::vfo_b_split_off`]): a split set at the radio is one Nexus may not know of.

use super::{now_unix_secs, Engine, OBSERVED_SPLIT_TTL_SECS, OBSERVED_VFO_TTL_SECS};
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
    /// When (unix secs) this started: a split or VFO the radio reported by then may be another
    /// radio's, or from before a split of Nexus's own or a lost link.
    since: u64,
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
                since: now_unix_secs(),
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
                    since: self.vfo_b.since,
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
        let split_off = self.vfo_b_split_off();
        if b.hz.is_none() && !b.unreadable && !split_off {
            return None;
        }
        Some(crate::dto::VfoBStatus {
            mhz: b.hz.map(|hz| hz as f64 / 1e6),
            mode: b.hz.and(b.mode.clone()),
            unreadable: b.unreadable,
            split_off,
        })
    }

    /// Has the radio itself just said that split is off AND that it is on VFO A? Only then does
    /// it transmit on VFO A for certain. Both are Hamlib reads the radio answers itself, the
    /// split's only with split detection on; everything else (no such reading, an old one, or one
    /// a long over has let go old) is not knowing.
    fn vfo_b_split_off(&self) -> bool {
        let now = now_unix_secs();
        let fresh = |at: u64, ttl: u64| at > self.vfo_b.since && now.saturating_sub(at) <= ttl;
        self.settings.split_detect_enabled
            && !self.split_unknown
            && !self.vfo_dirty
            && matches!(self.observed_split,
                Some((false, _, at)) if fresh(at, OBSERVED_SPLIT_TTL_SECS))
            && matches!(self.observed_vfo,
                Some((false, at)) if fresh(at, OBSERVED_VFO_TTL_SECS))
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

    /// ⛔ WHERE THE RADIO TRANSMITS IS TOLD ONLY WHEN THE RADIO HAS JUST SAID IT: split off, and
    /// on VFO A. A split set at the radio is one Nexus does not see unless split detection is on.
    #[test]
    fn split_off_is_told_only_while_the_radio_itself_says_so() {
        fn told(e: &Engine) -> bool {
            e.snapshot().radio.vfo_b.is_some_and(|b| b.split_off)
        }
        /// On Phone with a VFO B read, the radio having just said: split off, on VFO A.
        fn said() -> Engine {
            let mut e = on_phone();
            e.settings.split_detect_enabled = true;
            let ask = e.vfo_b_ask().unwrap();
            e.observe_vfo_b(ask, VfoBAnswer::Unreadable);
            e.vfo_b.since -= 60; // on this screen for a minute
            e.observe_rig_split(false, None);
            e.observe_rig_vfo(false);
            e
        }
        assert!(told(&said()), "control");

        type Change = fn(&mut Engine);
        let not: [(&str, Change); 12] = [
            ("split detection off", |e| {
                e.settings.split_detect_enabled = false
            }),
            ("split never read", |e| e.observed_split = None),
            ("VFO never read", |e| e.observed_vfo = None),
            ("the radio is in split", |e| e.observe_rig_split(true, None)),
            ("the radio is on VFO B", |e| e.observe_rig_vfo(true)),
            ("a split reading gone old", |e| {
                e.observed_split.as_mut().unwrap().2 -= OBSERVED_SPLIT_TTL_SECS + 1
            }),
            ("a VFO reading gone old", |e| {
                e.observed_vfo.as_mut().unwrap().1 -= OBSERVED_VFO_TTL_SECS + 1
            }),
            (
                "an old split reading, held for the licence gate by a key",
                |e| {
                    e.hold_observed_split_age(true);
                    e.observed_split.as_mut().unwrap().2 -= OBSERVED_SPLIT_TTL_SECS + 1;
                    *e.observed_split_held_since.as_mut().unwrap() -= OBSERVED_SPLIT_TTL_SECS + 1;
                },
            ),
            ("Nexus's split off, not confirmed", |e| {
                e.split_unknown = true
            }),
            ("an A/B press not written yet", |e| e.vfo_dirty = true),
            ("Nexus's split on, then off, and not read since", |e| {
                e.split_tx_mhz = Some(7.21);
                e.vfo_b_ask();
                e.split_tx_mhz = None;
                e.vfo_b_ask();
            }),
            ("the link lost and back, and not read since", |e| {
                e.forget_vfo_b();
                e.vfo_b_ask();
            }),
        ];
        for (what, change) in not {
            let mut e = said();
            change(&mut e);
            assert!(!told(&e), "{what}");
        }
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
