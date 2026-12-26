//! ⛔ AFTER B IS PRESSED IN NEXUS, TRANSMIT IS LOCKED UNTIL THE RADIO SAYS IT TRANSMITS ON B.
//!
//! Some Hamlib drivers answer "OK" to the VFO select and send the radio nothing; they then repeat
//! the press as the VFO in use, and read the dial of the VFO they were told. So the radio went on
//! transmitting on VFO A while the licence was judged on VFO B's dial. By itself
//! the select's "OK" is therefore no evidence, and neither is `v`: the radio loop decides what is
//! (`service/vfo_confirm.rs`) and calls [`Engine::vfo_b_confirmed`].
//!
//! Pressing A ends the lock: at once where no B select has reached the radio, else once the radio
//! has taken the A select and its dial has been read, for until then the dial shown may be B's.
//!
//! ⛔ AN OVER IN FLIGHT IS NOT CUT. The radio loop writes no select while a key of Nexus's is down,
//! so a B pressed then has not reached the radio, and the over goes on where it was judged. The
//! lock begins behind it.
//!
//! ⭐ A SATELLITE PASS PICKED AFTER THE PRESS IS NOT LOCKED: its split is on the radio, which then
//! transmits on the uplink and not on B's dial. A split that puts the radio on VFO A ends the lock as
//! an A press does ([`Engine::vfo_split_selected_a`]); one that names the transmitting VFO by itself
//! holds it off for as long as that uplink stands ([`Engine::vfo_split_is_the_uplink`]). B pressed
//! during the pass locks like any other.
//!
//! ⛔ A PASS IS WORKED FROM VFO A, AND A ALONE DOES NOT PUT ITS UPLINK BACK. With B selected the
//! Doppler's dial writes land in VFO B, where the uplink stood, and some drivers leave the radio on
//! B under split: it then transmits on VFO A, the downlink's. So where a B select may stand on the
//! radio ([`Engine::uplink_needs_vfo_a`]) the radio loop selects A ahead of the uplink, and writes
//! the dial again behind it; and a lock an A press or a pick ends opens on the radio's OK to the
//! uplink written behind its OK to A, never on the A select alone ([`Engine::vfo_uplink_written`]).
//!
//! One lock per radio: switching radios and back does not open it.

use super::Engine;

/// Where a B press stands, on one radio.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum VfoBLock {
    /// Pressed, and not with the radio yet: an over in flight goes on. Of A, only where a pass's
    /// uplink has to follow it.
    Pressed,
    /// The radio may be on B. It has not said so.
    Sent,
    /// The same, and a split that names the transmitting VFO went out behind it: locked but for the
    /// time a satellite's uplink stands.
    BehindUplink,
    /// A pressed after that; the radio has not taken the A select yet.
    Leaving,
    /// The radio took the A select; its dial has not been read since.
    Left,
}

/// The lock on one radio.
#[derive(Debug, Clone, Copy)]
pub(super) struct VfoBPress {
    at: VfoBLock,
    /// B was pressed while a satellite's uplink stood.
    in_pass: bool,
    /// On the way back to A: what of the satellite's uplink has to be written behind it.
    uplink: UplinkBehindA,
}

/// A satellite's uplink that has to be on the radio again before the A select ends the lock.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
enum UplinkBehindA {
    /// None: the dial read behind the A select ends the lock.
    #[default]
    None,
    /// It stands from before the A select, and is to be written again.
    Again,
    /// It is with the radio loop. The next correction of the pass writes one too.
    Asked,
}

impl Engine {
    fn vfo_b_press(&self) -> Option<VfoBPress> {
        self.vfo_b_locks.get(&self.settings.active_radio).copied()
    }

    fn vfo_b_lock(&self) -> Option<VfoBLock> {
        self.vfo_b_press().map(|p| p.at)
    }

    fn set_vfo_b_lock(&mut self, lock: Option<VfoBLock>) {
        let radio = self.settings.active_radio;
        let (in_pass, uplink) = self
            .vfo_b_press()
            .map_or((false, UplinkBehindA::None), |p| (p.in_pass, p.uplink));
        match lock {
            Some(at) => self.vfo_b_locks.insert(
                radio,
                VfoBPress {
                    at,
                    in_pass,
                    uplink,
                },
            ),
            None => self.vfo_b_locks.remove(&radio),
        };
    }

    /// A VFO was pressed in Nexus: the button, the swap key or a Remote ([`Self::request_vfo`]).
    pub(super) fn vfo_pressed(&mut self) {
        let reached = !matches!(self.vfo_b_lock(), None | Some(VfoBLock::Pressed));
        let uplink = if self.active_vfo_b {
            UplinkBehindA::None
        } else if self.sat_uplink_waits() {
            UplinkBehindA::Asked
        } else if self.sat_uplink_acked_hz.is_some() {
            UplinkBehindA::Again
        } else {
            UplinkBehindA::None
        };
        self.set_vfo_b_lock(match (self.active_vfo_b, reached) {
            (true, false) => Some(VfoBLock::Pressed),
            (true, true) => Some(VfoBLock::Sent),
            // The radio confirmed B, so nothing is locked; but A alone puts no uplink back.
            (false, false) if uplink != UplinkBehindA::None && self.vfo_b_stands() => {
                Some(VfoBLock::Pressed)
            }
            (false, false) => None,
            (false, true) => Some(VfoBLock::Leaving),
        });
        let in_pass = self.sat_uplink_acked_hz.is_some();
        if let Some(p) = self.vfo_b_locks.get_mut(&self.settings.active_radio) {
            p.in_pass = in_pass;
            p.uplink = uplink;
        }
    }

    /// The radio loop wrote the VFO select. `took`: for B, that the radio may have got it (all but a
    /// refusal); for A, that it answered "OK".
    pub fn vfo_select_written(&mut self, vfo_b: bool, took: bool) {
        // A press since then is newer, and is written next.
        let a_next = self.vfo_dirty && !self.active_vfo_b;
        let b_next = self.vfo_dirty && self.active_vfo_b;
        if !took {
            return;
        }
        let radio = self.settings.active_radio;
        if vfo_b {
            self.vfo_b_standing.insert(radio);
            self.set_vfo_b_lock(Some(if a_next {
                VfoBLock::Leaving
            } else {
                VfoBLock::Sent
            }));
        } else {
            self.vfo_b_standing.remove(&radio);
            let leaving = matches!(
                self.vfo_b_lock(),
                Some(VfoBLock::Pressed | VfoBLock::Leaving)
            );
            if leaving && !b_next {
                self.set_vfo_b_lock(Some(VfoBLock::Left));
            }
        }
    }

    /// The radio loop read the dial after the last VFO select it wrote.
    pub fn vfo_dial_read(&mut self) {
        if self
            .vfo_b_press()
            .is_some_and(|p| p.at == VfoBLock::Left && p.uplink == UplinkBehindA::None)
        {
            self.set_vfo_b_lock(None);
        }
    }

    /// May a B select of Nexus's stand on the radio: taken or unanswered, and no A taken since?
    fn vfo_b_stands(&self) -> bool {
        self.vfo_b_standing.contains(&self.settings.active_radio)
    }

    /// Is a satellite's uplink waiting for the radio loop?
    fn sat_uplink_waits(&self) -> bool {
        self.split_dirty && self.split_tx_mhz.is_some_and(|mhz| self.is_sat_uplink(mhz))
    }

    fn is_sat_uplink(&self, tx_mhz: f64) -> bool {
        self.sat_uplink_acked_for((tx_mhz * 1e6).round() as u64)
            .is_some()
    }

    /// Ahead of taking a split request: does the satellite's uplink have to go out behind an A
    /// select, written this tick? An A pressed after B asks for the uplink that stands, too.
    ///
    /// `writes_the_tx_vfo`: Nexus's own CI-V. It names the transmitting VFO, whichever is selected,
    /// so B may stay selected there; only an A press moves the uplink off it.
    pub fn uplink_needs_vfo_a(&self, writes_the_tx_vfo: bool) -> bool {
        let press = self.vfo_b_press();
        let again = press.is_some_and(|p| p.uplink == UplinkBehindA::Again);
        if !again && !self.sat_uplink_waits() {
            return false;
        }
        match self.vfo_dirty.then_some(self.active_vfo_b) {
            Some(false) => press.is_some() || self.vfo_b_stands(),
            // Pressed in the pass, it is written, and locks until A. Pressed ahead of the pick, the
            // pick is the later order.
            Some(true) => press.is_some_and(|p| !p.in_pass),
            None => again || (!writes_the_tx_vfo && self.vfo_b_stands()),
        }
    }

    /// The radio loop writes the A select [`Self::uplink_needs_vfo_a`] asks for now, and the uplink
    /// behind it: locked until both are taken. A VFO press still waiting is served by it. B pressed
    /// in this pass keeps its own lock: that one ends with A, pressed.
    pub fn uplink_takes_vfo_a(&mut self) {
        if !self.sat_uplink_waits() {
            // The pass's last one; with the bird let go of, the split it left on VFO B.
            let of_the_pass = self.sat_tune.as_ref().map(|st| st.sent);
            let hz = match of_the_pass.filter(|sent| sent.sent && sent.uplink_hz != 0) {
                Some(sent) => Some(sent.uplink_hz),
                None => self
                    .split_standing
                    .filter(|s| s.rx == crate::dualrx::ReceiverId::Main)
                    .map(|s| s.hz),
            };
            if let Some(hz) = hz {
                self.apply_split_request(Some(hz as f64 / 1e6));
            }
        }
        let asked = if self.split_dirty {
            UplinkBehindA::Asked
        } else {
            UplinkBehindA::None
        };
        let a_pressed = self.vfo_dirty && !self.active_vfo_b;
        self.vfo_dirty = false;
        self.active_vfo_b = false;
        let keeps = !a_pressed
            && self
                .vfo_b_press()
                .is_some_and(|p| p.in_pass && p.at == VfoBLock::Sent);
        if !keeps {
            self.set_vfo_b_lock(Some(VfoBLock::Leaving));
            if let Some(p) = self.vfo_b_locks.get_mut(&self.settings.active_radio) {
                p.uplink = asked;
            }
        }
    }

    /// The radio took a split the loop wrote with nothing keyed. Behind an A select it took, that
    /// ends the lock an uplink was waited for. One it refuses or does not answer ends nothing: the
    /// next correction, or A pressed again, writes the uplink again.
    pub fn vfo_uplink_written(&mut self) {
        if self
            .vfo_b_press()
            .is_some_and(|p| p.at == VfoBLock::Left && p.uplink == UplinkBehindA::Asked)
        {
            self.set_vfo_b_lock(None);
        }
    }

    /// There is no uplink to wait for: split went off, or Nexus itself refused the split before the
    /// wire. The dial read ends the lock.
    pub fn vfo_uplink_gone(&mut self) {
        if let Some(p) = self.vfo_b_locks.get_mut(&self.settings.active_radio) {
            p.uplink = UplinkBehindA::None;
        }
    }

    /// Is a B select with the radio, and its word on it wanted?
    pub fn vfo_b_awaits_the_radio(&self) -> bool {
        let sent = matches!(
            self.vfo_b_lock(),
            Some(VfoBLock::Sent | VfoBLock::BehindUplink)
        );
        sent && !self.vfo_dirty
    }

    /// Does a split outrank the B press? Not one of a pass that B was pressed in.
    fn vfo_b_yields_to_a_split(&self) -> bool {
        self.vfo_b_awaits_the_radio() && self.vfo_b_press().is_some_and(|p| !p.in_pass)
    }

    /// The radio took a split that selects VFO A: as good as an A select it took.
    pub fn vfo_split_selected_a(&mut self) {
        self.vfo_b_standing.remove(&self.settings.active_radio);
        if self.vfo_b_yields_to_a_split() {
            self.set_vfo_b_lock(Some(VfoBLock::Left));
        }
    }

    /// The radio took a split whose dial is the transmitting VFO's, whichever VFO is selected. It
    /// holds the lock off only while it is a satellite's uplink ([`Self::vfo_b_locks_tx`]).
    pub fn vfo_split_is_the_uplink(&mut self) {
        if self.vfo_b_yields_to_a_split() {
            self.set_vfo_b_lock(Some(VfoBLock::BehindUplink));
        }
    }

    /// The radio said that it transmits on VFO B.
    pub fn vfo_b_confirmed(&mut self) {
        if self.vfo_b_awaits_the_radio() {
            self.set_vfo_b_lock(None);
        }
    }

    /// This radio is no longer controlled over CAT, so no select can reach it any more: A, once
    /// pressed, ends the lock by itself.
    pub fn vfo_unreachable(&mut self) {
        if self.vfo_b_lock() == Some(VfoBLock::Leaving) {
            self.set_vfo_b_lock(None);
        }
    }

    /// Does a B press lock transmit now (the module header)?
    pub(super) fn vfo_b_locks_tx(&self) -> bool {
        match self.vfo_b_lock() {
            // A bird picked with the radio on B: until its uplink is written behind A. An over in
            // flight goes on, on B.
            None => {
                self.vfo_b_stands()
                    && self.sat_uplink_waits()
                    && self.sat_uplink_acked_hz.is_none()
                    && self.observed_split_held_since.is_none()
            }
            Some(VfoBLock::Pressed) => self.observed_split_held_since.is_none(),
            Some(VfoBLock::BehindUplink) => self.sat_uplink_acked_hz.is_none(),
            Some(_) => true,
        }
    }

    /// May a Remote press A though A is shown? Only to end the lock.
    pub(super) fn vfo_a_ends_a_lock(&self) -> bool {
        self.vfo_b_lock().is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn engine() -> Engine {
        let mut e = Engine::new("W9XYZ", "EN37", 0);
        e.set_license_class("technician");
        e.set_operating_mode("phone", false);
        e.set_frequency(146.52, "2m", "FM");
        assert!(e.tx_allowed(), "scene");
        e
    }

    fn write(e: &mut Engine, took: bool) {
        let vfo_b = e.take_vfo_apply().expect("a press to write");
        e.vfo_select_written(vfo_b, took);
    }

    #[test]
    fn a_before_the_select_went_out_opens_at_once() {
        let mut e = engine();
        e.request_vfo(true);
        assert!(!e.tx_allowed());
        assert!(e.snapshot().radio.tx_vfo_b_unconfirmed);
        e.request_vfo(false);
        assert!(e.tx_allowed());
        assert!(!e.snapshot().radio.tx_vfo_b_unconfirmed);
    }

    /// The swap key is a press like the button: locked from it on, not from the loop's next tick.
    #[test]
    fn the_swap_key_locks_at_the_press() {
        let mut e = engine();
        e.request_swap_vfo();
        assert!(!e.tx_allowed());
        assert!(e.snapshot().radio.tx_vfo_b_unconfirmed);
        e.request_swap_vfo();
        assert!(e.tx_allowed(), "back on A before it went out");
    }

    #[test]
    fn a_after_a_refused_select_opens_at_once() {
        let mut e = engine();
        e.request_vfo(true);
        write(&mut e, false);
        assert!(!e.tx_allowed(), "the radio refused B: still locked");
        e.request_vfo(false);
        assert!(e.tx_allowed());
    }

    #[test]
    fn a_after_the_select_waits_for_the_radio_and_its_dial() {
        let mut e = engine();
        e.request_vfo(true);
        write(&mut e, true);
        e.request_vfo(false);
        e.vfo_dial_read();
        assert!(!e.tx_allowed(), "A not sent: that dial may be B's");
        write(&mut e, false);
        e.vfo_dial_read();
        assert!(!e.tx_allowed(), "A not taken");
        e.request_vfo(false);
        write(&mut e, true);
        assert!(!e.tx_allowed(), "its dial is not read yet");
        e.vfo_dial_read();
        assert!(e.tx_allowed());
    }

    #[test]
    fn a_confirmation_is_only_for_the_press_the_radio_has() {
        let mut e = engine();
        e.request_vfo(true);
        e.vfo_b_confirmed();
        assert!(!e.tx_allowed(), "not written yet");
        write(&mut e, true);
        e.request_swap_vfo();
        e.vfo_b_confirmed();
        assert!(
            !e.tx_allowed(),
            "A is pressed: B's dial may be the one shown"
        );
        e.request_swap_vfo();
        write(&mut e, true);
        e.vfo_b_confirmed();
        assert!(e.tx_allowed());
        assert_eq!(e.snapshot().radio.active_vfo, "B");
    }

    /// A press that comes between the loop taking the last one and its answer.
    #[test]
    fn a_press_made_while_the_other_is_being_written_counts() {
        let mut e = engine();
        e.request_vfo(true);
        let b = e.take_vfo_apply().unwrap();
        e.request_vfo(false);
        e.vfo_select_written(b, true);
        assert!(!e.tx_allowed(), "the radio may be on B");
        let a = e.take_vfo_apply().unwrap();
        e.request_vfo(true);
        e.vfo_select_written(a, true);
        e.vfo_dial_read();
        assert!(!e.tx_allowed(), "B is pressed");
    }

    #[test]
    fn the_lock_waits_behind_a_key_that_is_down_and_no_longer() {
        let mut e = engine();
        e.hold_observed_split_age(true);
        e.request_vfo(true);
        assert!(e.tx_allowed(), "the over goes on");
        e.hold_observed_split_age(false);
        assert!(!e.tx_allowed());
        write(&mut e, true);
        e.hold_observed_split_age(true);
        assert!(!e.tx_allowed(), "with the select sent, no key opens it");
    }

    #[test]
    fn a_switch_of_radios_and_back_opens_nothing() {
        let mut e = engine();
        let first = e.settings().active_radio;
        e.request_vfo(true);
        write(&mut e, true);
        let other = e.add_radio();
        e.set_active_radio(other);
        assert!(!e.snapshot().radio.tx_vfo_b_unconfirmed, "the other radio");
        e.set_active_radio(first);
        assert!(!e.tx_allowed());
        assert!(e.snapshot().radio.tx_vfo_b_unconfirmed);
    }

    /// The split a press asks for is judged by the licence alone, as with a connection refusal.
    #[test]
    fn the_lock_is_not_the_licence_s_answer_on_a_split() {
        let mut e = engine();
        e.request_vfo(true);
        assert!(e.split_tx_allowed(146.55, crate::dualrx::ReceiverId::Main));
        assert!(!e.split_tx_allowed(7.2, crate::dualrx::ReceiverId::Main));
    }

    #[test]
    fn a_radio_without_cat_is_opened_by_a() {
        let mut e = engine();
        e.request_vfo(true);
        write(&mut e, true);
        e.vfo_unreachable();
        assert!(!e.tx_allowed(), "B still pressed");
        e.request_vfo(false);
        e.vfo_unreachable();
        assert!(e.tx_allowed());
    }
}
