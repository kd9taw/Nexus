//! WHICH RECEIVER THE DIAL BELONGS TO, on a radio that names one (#698).
//!
//! Every dial and mode Nexus sends (`f`, `F`, `M`) names no VFO, and Hamlib sends it to the one it
//! last heard is selected. It hears that only from `v`, from a `V`, and as it opens the radio. So
//! on a radio that answers `v` with "Main" or "Sub", the operator pressing the other receiver at
//! the radio left Nexus's dial, Hamlib's aim and the radio apart until the next `v`, about three
//! seconds later; the answer was then thrown away, and it moved Hamlib's aim without a word on
//! screen. A band picked for Main could land on Sub.
//!
//! Two rules, and both act only on a radio whose last answer named a receiver. One that answers
//! VFOA or VFOB, or cannot be asked, is sent nothing it was not sent before.
//!
//! 1. A NEW RECEIVER IS A VFO SELECT. The dial is read behind the answer, in the same step, and
//!    adopted as the selected receiver's: no knob QSY, so the split stands, and the mode Nexus
//!    would set for the new band is taken as already in place instead of being sent
//!    ([`RadioLoop::adopt_receiver`]).
//! 2. A RETUNE IS CHECKED BEFORE IT GOES ([`RadioLoop::check_receiver_before_retune`]). When the
//!    receiver changed since the last answer, the retune was meant for the other one: it is
//!    dropped, the new dial is shown and the operator is told. A spin of the wheel is one retune
//!    after another, so it is checked as it starts and then once a second ([`SPIN_ASK_MS`]).
//!    No answer in [`ANSWER_WITHIN_MS`] lets the retune go, aimed as it always was, and nothing is
//!    asked again until the three-second read has been answered: a radio that has stopped
//!    answering one question must still tune.
//!
//! ⛔ RECEIVE TIME ONLY, AND NOWHERE NEAR A KEY ([`RadioLoop::receiver_check_may_go`]). Nothing is
//! asked while anything is keyed, due to key, or being stopped, nor with FT transmit armed (its
//! over keys on a slot boundary this cannot see coming), nor on a satellite pass, whose own Main
//! and Sub are not the operator's pick. Those retunes go out in the order they always did.

use super::*;
use crate::rig::VfoAnswer;
use tempo_app::dualrx::ReceiverId;

/// Retunes closer together than this are one spin of the wheel (the screens send one about every
/// 120 ms).
const SPIN_GAP_MS: f64 = 500.0;
/// How old an answer a spin under way goes on.
const SPIN_ASK_MS: f64 = 1_000.0;
/// How long a retune waits for the answer. One exchange at 4,800 baud takes under 100 ms.
const ANSWER_WITHIN_MS: u64 = 500;

/// What the radio has said about its receivers on this connection.
#[derive(Debug, Default)]
pub(super) struct ReceiverFollow {
    /// Its last answer named a receiver, so it is worth asking before a retune.
    names: bool,
    /// The receiver Nexus's dial belongs to. `None` = not known: nothing asked yet, Nexus has just
    /// pressed A or B or sent a split command itself, or a satellite pass has the receivers.
    last: Option<ReceiverId>,
    /// What the engine was last told of [`Self::last`].
    shown: Option<ReceiverId>,
    asked_at: f64,
    retune_at: f64,
    /// [`Rig::split_writes`] when [`Self::last`] was said.
    split_writes: u64,
}

impl ReceiverFollow {
    /// Nexus selected a VFO itself: the next answer is its own doing and no surprise. `true` when
    /// that answer is worth having soon.
    pub(super) fn selected_by_nexus(&mut self) -> bool {
        self.last = None;
        self.names
    }

    /// A new connection, or another radio: nothing it said stands. What is on screen is taken
    /// down by the next tick.
    pub(super) fn forget(&mut self) {
        *self = Self {
            shown: self.shown,
            split_writes: self.split_writes,
            ..Self::default()
        };
    }

    /// Must the retune waiting now be checked? Once a spin is under way, only every
    /// [`SPIN_ASK_MS`]. (`abs`: the wall clock may step back.)
    fn check_due(&mut self, now: f64) -> bool {
        let spinning = (now - self.retune_at).abs() < SPIN_GAP_MS;
        self.retune_at = now;
        !spinning || (now - self.asked_at).abs() >= SPIN_ASK_MS
    }
}

impl RadioLoop {
    /// A split command may select a receiver itself (Hamlib's FTDX101 selects Main behind `S 0`):
    /// after one, the next answer is Nexus's doing, as after its own A/B press.
    fn note_split_writes(&mut self, rig: &Rig) {
        if self.receiver.split_writes != rig.split_writes() {
            self.receiver.split_writes = rig.split_writes();
            if self.receiver.selected_by_nexus() {
                self.read_turns.owe(HeavyRead::Vfo);
            }
        }
    }

    /// Rule 2 of the module header, and the screen's receiver kept in step.
    pub(super) fn check_receiver_before_retune(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        rig: &mut Rig,
        now: f64,
    ) {
        self.note_split_writes(rig);
        self.show_receiver(engine);
        if !self.receiver.names || !self.retune_waiting(&engine_lock(engine)) {
            return;
        }
        self.receiver_changed_under_a_retune(engine, rig, now);
    }

    fn show_receiver(&mut self, engine: &Arc<Mutex<Engine>>) {
        if self.receiver.shown != self.receiver.last {
            self.receiver.shown = self.receiver.last;
            engine_lock(engine).observe_rig_receiver(self.receiver.last);
        }
    }

    /// Ask which receiver is selected, ahead of a retune about to go. `true` = it changed: the
    /// retune has been dropped, and nothing of it may be sent.
    pub(super) fn receiver_changed_under_a_retune(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        rig: &mut Rig,
        now: f64,
    ) -> bool {
        if !self.receiver.names
            || !self.receiver_check_may_go(&engine_lock(engine), rig, now)
            || !self.receiver.check_due(now)
        {
            return false;
        }
        let Some(VfoAnswer::Receiver(on)) = rig.read_vfo_within(Some(ANSWER_WITHIN_MS)) else {
            self.receiver.forget();
            return false;
        };
        self.receiver.asked_at = now;
        let before = self.receiver.last.replace(on);
        let changed = before.is_some_and(|b| b != on);
        self.show_receiver(engine);
        if changed {
            self.adopt_receiver(engine, rig, now, true);
        }
        changed
    }

    /// The three-second read of `v` named a receiver: rule 1 of the module header.
    pub(super) fn receiver_answered(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        rig: &mut Rig,
        on: ReceiverId,
        now: f64,
    ) {
        self.note_split_writes(rig);
        self.receiver.names = true;
        self.receiver.asked_at = now;
        if self.sat_pass_engaged {
            self.receiver.last = None;
            self.show_receiver(engine);
            return;
        }
        // A radio keyed at its own microphone in split reports its transmit side: no pick.
        if self.operator_keyed() {
            return;
        }
        let before = self.receiver.last.replace(on);
        self.show_receiver(engine);
        if before != Some(on) {
            self.adopt_receiver(engine, rig, now, before.is_some());
        }
    }

    /// Read the dial of the receiver just selected and take it, with the mode Nexus would set
    /// there, as what the radio has. A retune still waiting by then was meant for the receiver
    /// before it: it is dropped, and said. With none known before (`changed` false) it was meant
    /// for this one, and goes.
    ///
    /// A dial that cannot be read leaves the last one standing, and the next reading is taken as
    /// the select's.
    fn adopt_receiver(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        rig: &mut Rig,
        now: f64,
        changed: bool,
    ) {
        self.last_freq_poll = now;
        let read = self
            .read_dial(rig, engine, None)
            .ok()
            .filter(|&hz| !self.fake_it_transient(hz) && !self.read_outside_coverage(hz, engine));
        let mut eng = engine_lock(engine);
        // Asked here, behind the read: a pick can come in while it is under way.
        let dropped = self.retune_waiting(&eng);
        if dropped && !changed {
            return;
        }
        self.vfo_select_unread = read.is_none().then_some(false);
        let hz = read.unwrap_or(self.last_dial);
        if read.is_some() {
            eng.rig_freq_read(hz);
        }
        let mode_waiting = eng.rig_mode_effective() != self.last_mode;
        if dropped {
            tempo_core::applog::info(
                "cat",
                "the radio's selected receiver changed, so a retune meant for the other one was \
                 not sent",
            );
            eng.drop_retune_for_receiver(hz, mode_waiting);
        } else if hz != self.last_dial {
            eng.observe_rig_freq_after_vfo_select(hz, false);
        }
        self.last_dial = hz;
        if dropped || !mode_waiting {
            self.take_mode_as_in_place(eng.rig_mode_effective());
        }
    }

    /// The first dial read after an A/B select ([`Engine::observe_rig_freq_after_vfo_select`]). On
    /// a radio that names its receivers the new one keeps its own mode too, as above.
    pub(super) fn observe_dial_after_select(&mut self, eng: &mut Engine, hz: u64, tx_on_a: bool) {
        let nothing_owed = eng.rig_mode_effective() == self.last_mode;
        eng.observe_rig_freq_after_vfo_select(hz, tx_on_a);
        if self.receiver.names && nothing_owed {
            self.take_mode_as_in_place(eng.rig_mode_effective());
        }
    }

    /// The mode is the radio's, not one Nexus set: not sent now, and written ahead of the next key
    /// Nexus makes, as after a move at the radio ([`Self::observe_dial_moved_at_the_radio`]).
    fn take_mode_as_in_place(&mut self, md: String) {
        if !md.trim().is_empty() && md != self.last_mode {
            self.last_mode = md;
            self.mode_adopted_unwritten = true;
        }
    }

    /// Will the retune block send a dial or a mode this tick, as far as the engine's side goes?
    fn retune_waiting(&self, eng: &Engine) -> bool {
        let (dial, md) = (eng.settings().dial_hz(), eng.rig_mode_effective());
        eng.peek_immediate_retune()
            || (dial != 0 && dial != self.last_dial && self.dial_giveup != Some(dial))
            || (md != self.last_mode && self.mode_giveup.as_deref() != Some(md.as_str()))
    }

    /// ⛔ May the radio be asked anything ahead of this tick's retune? See the module header.
    fn receiver_check_may_go(&self, eng: &Engine, rig: &Rig, now: f64) -> bool {
        self.tx_routing_quiet(eng, rig, now)
            && !self.operator_keyed()
            && self.pc_mic_open.is_none()
            && now >= self.cw_keying_until
            && !eng.cw_sending()
            && !eng.manual_ptt()
            && !eng.on_air()
            && !eng.stop_tx_pending()
            && !eng.atu_tune_pending()
            && !eng.slot_tx_armed()
            && !rig.owes_answers()
            && !eng.sat_pass_engaged()
            // …nor of a radio that is down, being swapped, or lent to Test CAT.
            && self.cat_ok != Some(false)
            && !self.remote_retune_uncertain
            && !self.handoff_deferred
            && self.handed_over.is_none_or(|h| h == eng.settings().active_radio)
            && !self.cat_hold_active
            && !eng.cat_port_hold()
    }
}
