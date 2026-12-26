//! THE TONE OF AN FM SATELLITE, ON THE VFO THAT TRANSMITS.
//!
//! A pass on VFO A and B transmits on B, and the tone goes out as one `C`, which names no VFO: it
//! lands on A. So once A holds the bird's mode and tone, A is copied to B (`G CPY`, Hamlib's one
//! command for it on every radio that has it), and the uplink is written into B behind that. The
//! copy goes out with each FM bird picked, the same tone or none included: what VFO B holds cannot be
//! read, and other use may have changed it.
//!
//! ⛔ FROM THE COPY UNTIL THE RADIO HAS TAKEN THE UPLINK, VFO B HOLDS THE DOWNLINK. Transmit is locked
//! for as long, by the split being unknown (`Engine::rig_split_unknown`), and the uplink is asked for
//! again until it is taken. Hamlib is not told that VFO B changed, and answers an uplink equal to its
//! note of VFO B with "OK" and sends nothing. So behind a copy the uplink goes out twice, first
//! [`OFF_HZ`] beside it ([`RadioLoop::write_split_freq`]).
//!
//! ⛔ NOTHING GOES OUT INTO A KEY. The copy waits for the unkey, and the radio is asked for its PTT
//! right ahead of it. A key of Nexus's waits for the copy as for a repeater's tone
//! ([`RadioLoop::repeater_first`]).
//!
//! WSJT-X has no such feature to follow.

use super::*;

/// Behind a copy the uplink is written this far beside itself first.
const OFF_HZ: u64 = 100;
/// How long after a copy or an uplink the radio did not take it is asked again.
const AGAIN_MS: f64 = 2_000.0;
/// How many copies may go unanswered, or refused, before the tone is left to the operator.
const TRIES: u8 = 3;

/// What the CAT status says when the tone, `{{tone}}`, could not be put on the uplink VFO.
///
/// ⚠️ The UI matches this exact sentence (`ui/src/features/catDetail.ts`): change both together.
pub(super) const SAT_TONE_BY_HAND: &str =
    "Nexus could not put this satellite's {{tone}} Hz tone on \
     the uplink VFO: set it there by hand.";

/// Is this radio known to keep one tone for each VFO, and to copy it with A to B? Then the receive
/// VFO's goes off again behind the copy, and there is nothing left to check by hand.
///
/// ⚠️ A MODEL, BECAUSE NOTHING ELSE SAYS IT. Hamlib does not, and a radio with one tone for both VFOs
/// would lose it. Known of the FT-991 alone, from an operator's own log and table of a pass (#762):
/// tone off on A with 67.0 Hz on B, which had got there by Hamlib's own copy. On every other radio the
/// tone stays on A, where it does no harm.
fn keeps_a_tone_per_vfo(rig_model: u32) -> bool {
    rig_model == 1035
}

/// The uplink a tone is for: the tone (tenths of Hz, 0 = none) and the transponder's uplink.
type Uplink = (u32, u64);

/// The tone on the receive VFO.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum OnReceive {
    /// As the repeater's settings put it there.
    #[default]
    AsSent,
    /// On the uplink VFO, so to be switched off here; this often not taken.
    OffDue(u8),
    /// Switched off here.
    Off,
    /// To be sent again ahead of a copy: another bird, or a new link, or VFO A selected again. What
    /// Nexus sent last may have gone to VFO B, or been changed at the radio.
    NotKnown,
}

/// What the loop keeps for it.
#[derive(Default)]
pub(super) struct UplinkTone {
    /// The FM uplink held now, on VFO B.
    wanted: Option<Uplink>,
    /// The one VFO B has been set up for, or given up on.
    settled: Option<Uplink>,
    /// …and it was set up: VFO A was copied to it.
    copied: bool,
    /// Copies not answered, or refused.
    tries: u8,
    /// From when (loop clock, ms) the radio may be asked again.
    again_at: f64,
    /// This link has no copy command, or the radio refused it [`TRIES`] times.
    no_copy: bool,
    /// VFO B may hold the downlink, and Hamlib's note of it is not to be relied on.
    overwritten: bool,
    on_receive: OnReceive,
    /// The tone VFO A had, where it is to be sent again: what the next one is a change from.
    had: Option<f32>,
}

impl UplinkTone {
    /// Another link to the radio.
    pub(super) fn new_link(&mut self) {
        self.no_copy = false;
        self.forget();
    }

    /// What VFO B holds is not known any more.
    pub(super) fn forget(&mut self) {
        (self.settled, self.copied) = (None, false);
        self.tries = 0;
        if self.wanted.is_some() && self.on_receive == OnReceive::AsSent {
            self.on_receive = OnReceive::NotKnown;
        }
    }

    /// The repeater's settings were just taken: their tone is on the receive VFO.
    pub(super) fn sent_to_receive(&mut self) {
        self.on_receive = OnReceive::AsSent;
        self.had = None;
    }

    /// The tone on the receive VFO ahead of one that is sent again for a copy.
    pub(super) fn had(&self) -> Option<f32> {
        self.had
    }

    /// Is the uplink VFO still to be set up?
    pub(super) fn is_due(&self) -> bool {
        self.wanted.is_some() && self.settled != self.wanted
    }

    /// Not taken: once more in a while, or the operator's to set.
    fn missed(&mut self, now: f64) -> bool {
        self.tries += 1;
        self.again_at = now + AGAIN_MS;
        self.tries >= TRIES
    }
}

impl RadioLoop {
    /// Ahead of the repeater's settings: which FM uplink is held on VFO B? With none held any more a
    /// tone switched off on the receive VFO is the repeater's own again, and goes out with it.
    pub(super) fn look_at_the_uplink(&mut self, engine: &Mutex<Engine>, rig: &Rig) {
        let uplink = {
            let eng = engine_lock(engine);
            eng.sat_uplink_on_the_radio(self.uplink_tone.overwritten)
                .filter(|_| {
                    rig.has_control() && eng.sat_tx_mode().is_some_and(|md| mode_is_fm_family(&md))
                })
                .filter(|&(_, hz)| eng.sat_split_tx_vfo(hz, self.sat_cat_backend()) == Ok("VFOB"))
        };
        let wanted = uplink.map(|(centre, _)| ((self.cur_fm.2 * 10.0).round() as u32, centre));
        if wanted != self.uplink_tone.wanted {
            self.uplink_tone.wanted = wanted;
            self.uplink_tone.again_at = 0.0;
            self.uplink_tone.forget();
        }
        if self.uplink_tone.wanted.is_none() {
            self.uplink_tone.forget();
            if self.uplink_tone.on_receive != OnReceive::AsSent {
                self.uplink_tone.sent_to_receive();
                self.forget_repeater();
            }
        } else if self.uplink_tone.is_due()
            && self.uplink_tone.on_receive != OnReceive::AsSent
            && !self.uplink_tone.no_copy
            && !self.tone_refused()
        {
            // What is copied is on VFO A for certain: this step's push sends it again.
            if let Some(sent) = self.last_fm.take() {
                self.uplink_tone.had = Some(sent.2);
            }
        }
    }

    /// Did the radio refuse the repeater's settings, tone and all, as often as they are sent?
    fn tone_refused(&self) -> bool {
        self.fm_push_missed.as_ref() == Some(&self.cur_fm)
    }

    /// Which daemon serves this radio, for the uplink's VFO.
    pub(super) fn sat_cat_backend(&self) -> SatCatBackend {
        match self.rigctld_proc.as_ref().and_then(CatDaemon::native) {
            Some(_) => SatCatBackend::NativeCiv,
            None => SatCatBackend::Hamlib,
        }
    }

    /// Does the uplink VFO still wait for its tone, with a link to bring it?
    pub(super) fn uplink_tone_waits(&self) -> bool {
        self.uplink_tone.is_due() && !self.cat_link_down()
    }

    /// With no split asked for: ask for the uplink again where the copy could not go out with it, or
    /// where VFO B may still hold the downlink. Taken in this step where the radio is on VFO A:
    /// between two steps a request not taken is judged as no split, with the old one on the radio.
    /// Else the next step takes it, behind the A select it needs, and transmit is locked as it is.
    pub(super) fn ask_for_the_uplink_again(
        &mut self,
        engine: &Mutex<Engine>,
        rig: &mut Rig,
        now: f64,
    ) -> Option<Option<f64>> {
        let uplink_due =
            self.uplink_tone.overwritten || (self.uplink_tone.is_due() && !self.repeater_due);
        let off_due = matches!(self.uplink_tone.on_receive, OnReceive::OffDue(_));
        if !(uplink_due || off_due) || now < self.uplink_tone.again_at || self.cat_link_down() {
            return None;
        }
        {
            let eng = engine_lock(engine);
            if eng.split_request_pending() || !self.may_move_the_vfo(&eng, now) || rig.keyed {
                return None;
            }
        }
        if rig.read_ptt() == Some(true) {
            self.uplink_tone.again_at = now + RIG_PTT_POLL_MS;
            return None;
        }
        if !uplink_due {
            self.take_the_tone_off_receive(rig, now);
            return None;
        }
        if self.tone_refused() && !self.uplink_tone.overwritten {
            self.leave_the_tone_to_the_operator(engine);
            return None;
        }
        let mut eng = self.engine_for_split(engine)?;
        self.uplink_tone.again_at = now + AGAIN_MS;
        eng.ask_for_the_sat_uplink(self.uplink_tone.overwritten);
        if eng.vfo_a_is_selected() {
            return eng.take_split_request();
        }
        None
    }

    /// Between split on and the split's frequency: copy VFO A, with the bird's mode and tone in it, to
    /// VFO B. `true` = done, or maybe done: VFO B is to get its frequency behind it.
    pub(super) fn copy_the_tone_to_the_uplink(
        &mut self,
        engine: &Mutex<Engine>,
        rig: &mut Rig,
        tx_hz: u64,
        now: f64,
    ) -> bool {
        // (A tone not taken yet is still to come: the copy goes out behind it.)
        if !self.uplink_tone.is_due() || self.repeater_due || rig.keyed {
            return false;
        }
        let on_a;
        {
            let eng = engine_lock(engine);
            if eng.sat_uplink_acked_for(tx_hz).is_none() || !self.may_move_the_vfo(&eng, now) {
                return false;
            }
            // The split goes out without VFO A selected where the radio has no such select, or where
            // Nexus's own CI-V names the VFO it writes: what a copy would copy is not known.
            on_a = eng.vfo_a_is_selected();
        }
        let tone = self.cur_fm.2;
        // What the radio refused, FM or the tone, is not in VFO A.
        if !on_a
            || self.uplink_tone.no_copy
            || !mode_is_fm_family(&self.last_mode)
            || self.tone_refused()
        {
            self.leave_the_tone_to_the_operator(engine);
            return false;
        }
        if rig.read_ptt() == Some(true) {
            return false;
        }
        let copied = rig.copy_vfo_a_to_b();
        if matches!(copied, Ok(false)) {
            self.uplink_tone.no_copy = true;
            self.leave_the_tone_to_the_operator(engine);
            return false;
        }
        // ⛔ Unanswered, or refused by a driver that asks behind it, it may have been done.
        self.uplink_tone.overwritten = true;
        engine_lock(engine).rig_split_unknown();
        match copied {
            Ok(_) => {
                self.uplink_tone.settled = self.uplink_tone.wanted;
                self.uplink_tone.copied = true;
                self.uplink_tone.tries = 0;
                if keeps_a_tone_per_vfo(self.applied.rig_model) {
                    engine_lock(engine).set_sat_tone_note(None);
                    if tone > 0.0 {
                        self.uplink_tone.on_receive = OnReceive::OffDue(0);
                    }
                }
            }
            Err(e) => {
                if self.uplink_tone.missed(now) {
                    // Refused every time: this radio has no such command either.
                    self.uplink_tone.no_copy = !is_link_fault(&e);
                    self.leave_the_tone_to_the_operator(engine);
                }
            }
        }
        true
    }

    /// The split's frequency. Behind a copy past Hamlib's own note of VFO B (the module header).
    pub(super) fn write_split_freq(&mut self, rig: &mut Rig, tx_hz: u64) -> std::io::Result<()> {
        if self.uplink_tone.overwritten {
            rig.set_split_freq(tx_hz + OFF_HZ)?;
            rig.set_split_freq(tx_hz)?;
            self.uplink_tone.overwritten = false;
            return Ok(());
        }
        rig.set_split_freq(tx_hz)
    }

    /// The TX VFO's mode was written, with `sent` its answer. Some drivers copy A to B themselves for
    /// it, and put VFO B's frequency back: `copied` = behind our own copy, so that A still has its
    /// tone. Unanswered then, neither the tone nor the uplink is known: `true` = locked again.
    pub(super) fn uplink_mode_written(
        &mut self,
        engine: &Mutex<Engine>,
        copied: bool,
        sent: &std::io::Result<()>,
        now: f64,
    ) -> bool {
        if !copied {
            if self.uplink_tone.copied {
                self.uplink_tone.forget();
            }
            return false;
        }
        if !sent.as_ref().is_err_and(is_link_fault) {
            return false;
        }
        self.uplink_tone.overwritten = true;
        self.uplink_tone.on_receive = OnReceive::Off;
        self.uplink_tone.forget();
        self.uplink_tone.again_at = now + AGAIN_MS;
        engine_lock(engine).rig_split_unknown();
        true
    }

    /// The uplink stands with its tone: switch it off on the receive VFO, where that is due.
    pub(super) fn take_the_tone_off_receive(&mut self, rig: &mut Rig, now: f64) {
        let OnReceive::OffDue(missed) = self.uplink_tone.on_receive else {
            return;
        };
        let taken = rig.write_tone(0.0).is_ok();
        self.uplink_tone.on_receive = if taken || missed + 1 >= TRIES {
            OnReceive::Off
        } else {
            self.uplink_tone.again_at = now + AGAIN_MS;
            OnReceive::OffDue(missed + 1)
        };
    }

    /// The uplink VFO's tone is not Nexus's to set here: say so, and hold nothing up.
    fn leave_the_tone_to_the_operator(&mut self, engine: &Mutex<Engine>) {
        self.uplink_tone.settled = self.uplink_tone.wanted;
        self.uplink_tone.copied = false;
        self.uplink_tone.tries = 0;
        self.say_the_tone_is_set_by_hand(engine);
    }

    /// Nothing to say of a bird without a tone, but that the last one's went off
    /// ([`sat_split_tone_note`]).
    pub(super) fn say_the_tone_is_set_by_hand(&self, engine: &Mutex<Engine>) {
        let tone = self.cur_fm.2;
        if tone > 0.0 {
            let note = SAT_TONE_BY_HAND.replace("{{tone}}", &format!("{tone:.1}"));
            engine_lock(engine).set_sat_tone_note(Some(note));
        }
    }
}
