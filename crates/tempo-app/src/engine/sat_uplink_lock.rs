//! ⛔ NO KEY ON A SATELLITE'S DOWNLINK: transmit is shut while a bird is held whose uplink is not on the
//! radio ([`Engine::sat_uplink_missing`]).
//!
//! It is ONE question, asked of the STATE at every key, and nothing sets or clears it. It was a flag
//! that a refusal set and a tune, an answer or another pick cleared; whatever took the uplink off the
//! radio in a way nobody had thought of (SPLIT off, an uplink the licence refuses at the pick, a Doppler
//! step of the downlink alone) left the flag down, and the key went out on the bird's own output.
//!
//! Shut, when all four are so:
//! * a bird is held;
//! * Nexus is to set its uplink on this radio ([`Engine::sat_doppler_legs`]), and controls this radio;
//! * the dial is on or near that bird's downlink ([`Engine::near_held_downlink`]);
//! * the radio is not known to transmit on its uplink ([`Engine::on_the_held_uplink`]).
//!
//! And while the split on the radio is the uplink of the bird worked BEFORE.
//!
//! ⛔ A DEAD LINK IS NOT "NO RIG CONTROL": the settings say whether Nexus controls the radio, and with the
//! link down nobody knows where it transmits.
//!
//! An uplink that the operator's licence does not cover is not waited for (their decision,
//! 2026-11-18): transmit stays open on the dial, as the licence allows. For that reason alone: with SPLIT
//! off, refused by the radio or lost, it is shut there too.
//!
//! The ways out: SPLIT on writes the uplink at once ([`Engine::split_on_the_uplink`]), the next Doppler
//! step asks for it too; the bird let go, Doppler off, "downlink only" and a tune away leave
//! nothing to wait for. A radio whose satellite mode was switched on by hand says so where it can
//! ([`Engine::observe_satellite_mode`]).

use super::*;

/// The most an amateur satellite's Doppler moves a frequency, as a part of it (8 km/s).
const SAT_MAX_SHIFT: f64 = 2.7e-5;

/// How far beside its Doppler-shifted passband a dial is still "near" a downlink (Hz): a whole FM
/// channel, so that no part of an FM signal lands on the bird's. Under 25 kHz: the ISS's APRS channel
/// (145.825) is that far from its voice downlink, and is worked with the voice bird held.
const NEAR_DOWNLINK_HZ: u64 = 20_000;

/// Is `hz` in the passband around `centre_hz`, wherever Doppler has moved it, or within `beside`?
fn in_passband(hz: u64, centre_hz: u64, half_width_hz: u64, beside: u64) -> bool {
    centre_hz != 0
        && hz.abs_diff(centre_hz)
            <= half_width_hz + (centre_hz as f64 * SAT_MAX_SHIFT) as u64 + beside
}

/// Who refused the uplink of the bird held.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum UplinkRefusedBy {
    /// The radio did, or did not answer; or Nexus cannot put it on this radio.
    Radio,
    /// Nexus, because the operator's licence does not cover it.
    Licence,
}

impl Engine {
    /// ⛔ THE SATELLITE PICKED ONLY SENDS (a weather satellite): nothing is keyed for as long as it is
    /// picked, wherever the dial is. Asked of the state like the rule above: letting it go or picking
    /// another one opens transmit again, and nothing else does. Like the licence it refuses a key and
    /// never holds one up: a pick made during an over waits for its end ([`sat_pick`]).
    pub(super) fn sat_receive_only(&self) -> bool {
        self.sat_tune.as_ref().is_some_and(|st| st.receive_only)
    }

    /// ⛔ The next key would not go out on the uplink of the bird held (the module's rule).
    pub fn sat_uplink_missing(&self) -> bool {
        // A split being judged before it is written is judged as if the radio had it.
        if self.sat_tune.is_none() || self.split_proposed {
            return false;
        }
        let of_the_bird_before = self
            .split_standing
            .is_some_and(|s| s.sat_uplink_acked_hz.is_some() && s.sat_hold != self.sat_hold);
        of_the_bird_before
            || (self.sat_doppler_legs().uplink
                && self.sat_uplink_refused != Some(UplinkRefusedBy::Licence)
                && self.radio_has_cat()
                && self.near_held_downlink(self.settings.dial_hz())
                && !self.on_the_held_uplink())
    }

    /// Transmit is shut for it: missing, and not set by hand in the radio's satellite mode.
    pub(super) fn sat_uplink_locks(&self) -> bool {
        self.sat_uplink_missing() && !self.sat_mode_by_hand
    }

    /// The words that lock is said in. One refused needs its own: SPLIT on asks a radio that refused for
    /// the same thing again.
    pub(super) fn sat_uplink_lock_why(&self) -> Option<TxDialUnknown> {
        self.sat_uplink_locks()
            .then_some(match self.sat_uplink_refused {
                Some(UplinkRefusedBy::Radio) => TxDialUnknown::SatUplinkRefused,
                _ => TxDialUnknown::SatUplink,
            })
    }

    /// On a radio without rig control Nexus sets no uplink, and no radio could ever confirm one.
    fn radio_has_cat(&self) -> bool {
        self.settings.rig_model != 0
            || crate::settings::rig_conn_is_omnirig(&self.settings.rig_conn)
    }

    /// Is `hz` on the held bird's downlink or near it, wherever Doppler has moved it?
    pub(super) fn near_held_downlink(&self, hz: u64) -> bool {
        self.sat_tune.as_ref().is_some_and(|st| {
            let t = &st.transponder;
            in_passband(hz, t.downlink_centre_hz, t.half_width_hz, NEAR_DOWNLINK_HZ)
        })
    }

    /// Is `hz` an uplink of the held bird, of this Doppler step or of another?
    fn in_held_uplink(&self, hz: u64) -> bool {
        self.sat_tune.as_ref().is_some_and(|st| {
            let t = &st.transponder;
            in_passband(
                hz,
                t.uplink_centre_hz,
                t.half_width_hz,
                SAT_CHANNEL_HOLD_TOLERANCE_HZ,
            )
        })
    }

    /// Is it confirmed that the radio transmits on the uplink of the bird held? Asked of the gate's own
    /// word on where it transmits.
    pub(super) fn on_the_held_uplink(&self) -> bool {
        // Split off is on its way: the radio's older word that it is split is spent.
        let going_off = self.split_dirty && self.split_tx_mhz.is_none();
        !going_off
            && matches!(self.split_verdict(), TxFreqVerdict::Split(mhz)
            if self.in_held_uplink((mhz * 1e6).round() as u64))
    }

    /// Is an uplink of the held bird asked of the radio, and not answered yet?
    fn sat_uplink_on_its_way(&self) -> bool {
        self.sat_uplink_owed
            || self
                .held_split()
                .unwrap_or(self.split_tx_mhz)
                .is_some_and(|mhz| self.in_held_uplink((mhz * 1e6).round() as u64))
    }

    /// ⛔ AN OVER ON A DIAL THE OPERATOR TUNED TO IS NOT TAKEN TO THE BIRD: the step that brings the dial back
    /// to the downlink waits for the key to go up. It went out into the transmitting radio, and the
    /// rest of the over with it onto the downlink.
    pub(super) fn over_away_from_the_bird(&self) -> bool {
        self.radio_is_keyed()
            && !self.near_held_downlink(self.settings.dial_hz())
            && !self.on_the_held_uplink()
    }

    /// ⭐ IS THIS DOPPLER STEP, WITH THE DIAL ON `dial_hz`, TO ASK FOR THE UPLINK AGAIN, however little it
    /// moved? It is off the radio: SPLIT off, a tune, the knob, or read as gone. One that was refused
    /// is asked for only `with_a_step`, or a radio that takes none would be written to every second.
    pub(super) fn sat_uplink_to_ask_again(&self, dial_hz: u64, with_a_step: bool) -> bool {
        self.radio_has_cat()
            && self.near_held_downlink(dial_hz)
            && !self.on_the_held_uplink()
            && !self.sat_uplink_on_its_way()
            && (with_a_step || self.sat_uplink_refused.is_none())
    }

    /// A Doppler step of the uplink, for the radio loop. ⛔ Never in the place of a split off that is still to
    /// go to a radio whose split is in doubt ([`Self::ask_sat_uplink`]).
    pub(super) fn queue_sat_uplink(&mut self, tx_mhz: f64) {
        if self.split_off_goes_first() {
            self.sat_uplink_owed = true;
        }
        self.sat_uplink_refused
            .take_if(|by| *by == UplinkRefusedBy::Licence);
        // One owed goes out as `sent` has it by then.
        if !self.sat_uplink_owed {
            self.queue_split(Some(tx_mhz));
        }
    }

    /// Is a split off still to go to a radio whose split is in doubt?
    pub(super) fn split_off_goes_first(&self) -> bool {
        self.split_unknown && self.split_dirty && self.split_tx_mhz.is_none()
    }

    /// The bird, the radio or the uplink on it changed: nothing of the last one is owed or known.
    pub(super) fn forget_the_sat_uplink_asked(&mut self) {
        self.sat_uplink_owed = false;
        self.sat_uplink_refused = None;
        self.sat_mode_by_hand = false;
    }

    /// Nexus does not ask for the uplink, for the licence. Transmit stays open for that alone: with one on
    /// the radio that stands, whatever takes it off later is another reason.
    pub(super) fn sat_uplink_outside_the_licence(&mut self) {
        if !self.on_the_held_uplink() {
            self.sat_uplink_refused = Some(UplinkRefusedBy::Licence);
        }
    }

    /// The licence, the section or the settings changed: may the uplink be used after all? Then it is
    /// missing like any other, until the radio has it.
    pub(super) fn judge_the_sat_uplink_again(&mut self) {
        if self.sat_uplink_refused != Some(UplinkRefusedBy::Licence) {
            return;
        }
        let rate = self.sat_last_rate.filter(|_| self.sat_pass_engaged);
        let Some(st) = self.sat_tune.as_mut() else {
            return;
        };
        let up = tempo_core::doppler::tuning(&st.transponder, st.state, rate.unwrap_or_default())
            .uplink_hz;
        // Judged as the key would be: `sent` names it the uplink meanwhile.
        let sent = std::mem::replace(&mut st.sent.uplink_hz, up);
        let covered = self.split_tx_allowed(up as f64 / 1e6, self.sat_split_rx_for(up));
        if let Some(st) = self.sat_tune.as_mut() {
            st.sent.uplink_hz = sent;
        }
        if covered {
            self.sat_uplink_refused = None;
        }
    }

    /// The dial was moved to `hz`, in Nexus or at the radio, and the split goes off with it.
    pub(super) fn sat_uplink_after_a_tune(&mut self, hz: u64) {
        self.sat_uplink_refused = None;
        if !self.near_held_downlink(hz) {
            self.forget_the_sat_uplink_asked();
        }
    }

    /// The settings changed, with transmit shut for the uplink before (`was_missing`). Nexus is no longer
    /// to set it: it is the operator's, and so is the key, once the radio is out of a split that is
    /// a satellite's or in doubt.
    pub(super) fn sat_uplink_after_new_settings(&mut self, was_missing: bool) {
        self.judge_the_sat_uplink_again();
        if !was_missing || self.sat_doppler_legs().uplink {
            return;
        }
        self.forget_the_sat_uplink_asked();
        if self.split_unknown || self.sat_split_stands() {
            self.request_split(None);
        }
    }

    /// Is the split on the radio a satellite's uplink, of whichever bird?
    pub(super) fn sat_split_stands(&self) -> bool {
        self.split_standing
            .is_some_and(|s| s.sat_uplink_acked_hz.is_some())
    }

    /// Does the uplink of the bird held stand on the radio with nothing asked since, so that the radio
    /// loop is to look whether it still does ([`Self::sat_uplink_gone`])?
    pub fn sat_uplink_to_watch(&self) -> bool {
        self.own_sat_uplink_stands()
            && !self.split_dirty
            && self.held_split().is_none()
            && self.on_the_held_uplink()
    }

    /// The radio, which had said that it is on that uplink, says that it is no more: switched off at its
    /// panel. Transmit is shut, and the next Doppler step asks for it again.
    pub fn sat_uplink_gone(&mut self) {
        if self.sat_uplink_to_watch() {
            self.observe_rig_split(false, None);
        }
    }

    /// The radio's own word that it is in no split: the uplink asked for before is not on it, and the
    /// screen shows none.
    pub(super) fn sat_uplink_read_as_off(&mut self) {
        let was_the_uplink = self
            .split_tx_mhz
            .is_some_and(|mhz| self.in_held_uplink((mhz * 1e6).round() as u64));
        if was_the_uplink && !self.split_dirty {
            self.split_tx_mhz = None;
        }
    }

    /// Is SPLIT on the held satellite's uplink now, and not the operator's own split? The uplink
    /// is Nexus's to set as [`Self::sat_doppler_legs`] says; before the pass only with the dial on the
    /// downlink, so an operator on another band until the bird rises keeps an ordinary split.
    pub(super) fn split_on_is_the_uplink(&self) -> bool {
        let on_downlink = self.near_held_downlink(self.settings.dial_hz());
        self.sat_doppler_legs().uplink && (self.sat_pass_engaged || on_downlink)
    }

    /// SPLIT on with a satellite: its uplink as it is now, for where the operator listens in the
    /// passband and the Doppler shift of this moment, as the next correction would write it
    /// ([`Self::sat_doppler_tick`]). Named the uplink before it is judged and sent, so it rides the
    /// Sub or VFO B, and in the uplink's sideband, as every correction does. Before the pass the
    /// shift is not known: the nominal uplink, as the pick writes it.
    pub(super) fn split_on_the_uplink(&mut self) -> Result<(), String> {
        let rate = match self.sat_last_rate {
            Some(rate) if self.sat_pass_engaged => rate,
            _ => 0.0,
        };
        let dial_hz = self.settings.dial_hz();
        let on_downlink = self.near_held_downlink(dial_hz);
        let Some(st) = self.sat_tune.as_mut() else {
            return Ok(());
        };
        let before = (st.state, st.sent);
        // Tuned in Nexus since the last correction: from here on the pass is worked there, as after
        // the radio's own knob ([`Self::sat_observe_operator_tune`]).
        if dial_hz != st.sent.downlink_hz {
            if let Some(state) =
                tempo_core::doppler::follow_downlink_in_band(&st.transponder, dial_hz, rate)
            {
                st.state = state;
            }
        }
        let up = tempo_core::doppler::tuning(&st.transponder, st.state, rate).uplink_hz;
        st.sent.uplink_hz = up;
        if on_downlink {
            st.sent.downlink_hz = dial_hz;
        }
        st.sent.sent = true;
        let mhz = up as f64 / 1e6;
        if !self.split_tx_allowed(mhz, self.sat_split_rx_for(up)) {
            if let Some(st) = self.sat_tune.as_mut() {
                (st.state, st.sent) = before;
            }
            self.sat_uplink_outside_the_licence();
            return Err(SPLIT_REFUSED_PRIVILEGES.to_string());
        }
        let place = self
            .sat_tune
            .as_ref()
            .map(|st| (st.label.clone(), st.state.offset_hz));
        if self.sat_dial_owner.is_some() {
            self.set_sat_dial_owner(place);
        }
        self.sat_uplink_refused = None;
        self.ask_sat_uplink(mhz);
        self.mark_sat_left_at();
        if let Some(retune) = &mut self.before_retune {
            retune.split_pressed = Some(true);
        }
        Ok(())
    }
}
