//! The radio loop's side of the receiver following the Moon (`tempo_app::engine::moon_steer`): when
//! a write may go out, and the last one to a radio that is left.

use super::*;

impl RadioLoop {
    /// Just before the tick reads the dial it is to push: take the steering's next write, if one is
    /// due, so that it is decided and sent in the same tick and nothing of it is left over for a
    /// later one. Nothing at all while no method is picked.
    ///
    /// ⛔ NEVER UNDER A KEY, THE RADIO'S OWN PTT INCLUDED. The PTT poll is up to a second old, so a
    /// radio that answers it is asked again first and the write waits for that answer, one tick. Its
    /// dial is read with it, so a knob turned just before is not written over. A QSY of the
    /// operator's does not wait for it: it goes out as every QSY does.
    pub(super) fn moon_step(&mut self, eng: &mut Engine, rig: &Rig, now: f64, can_retune: bool) {
        if !eng.moon_steering() {
            self.moon_asked_ptt = false;
            return;
        }
        let may_write = can_retune
            && !self.switch_unhanded
            && !self.remote_retune_uncertain
            && !rig.keyed
            && !self.station_keyed(now);
        let Some(write) = eng.moon_due(now, self.cat_ok == Some(true), may_write) else {
            return;
        };
        // A VFO just selected keeps its dial until that has been read: the figure is still worked out
        // from the other one's.
        if self.vfo_select_unread.is_some() && !write.qsy {
            self.moon_asked_ptt = false;
            return;
        }
        if self.reads_ptt && !write.qsy {
            if !self.moon_asked_ptt {
                self.moon_asked_ptt = true;
                (self.last_ptt_poll, self.last_freq_poll) = (0.0, 0.0);
            }
            if self.last_ptt_poll == 0.0 {
                return;
            }
        }
        self.moon_asked_ptt = false;
        // A frequency given up on is asked for again: the steering keeps its own count of tries.
        self.dial_giveup.take_if(|hz| *hz == write.hz);
        eng.moon_writes(write, now);
    }

    /// The radio is being left, by a switch or by Nexus closing, after its unkey: back to the sked
    /// frequency, unless it is keyed or not answering. Asked twice where the first has no answer:
    /// left beside it, the steered dial would be this radio's own when it is chosen again.
    pub(super) fn moon_leaves_the_radio(&self, rig: &mut Rig, sked: Option<u64>) {
        let Some(sked) = sked.filter(|_| self.cat_ok == Some(true)) else {
            return;
        };
        if rig.read_ptt() != Some(true) {
            let _ = rig.set_freq(sked).or_else(|_| rig.set_freq(sked));
        }
    }
}
