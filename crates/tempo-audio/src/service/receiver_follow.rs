//! WHICH RECEIVER THE DIAL BELONGS TO, on a radio that names one (#698).
//!
//! Every dial and mode Nexus sends (`f`, `F`, `M`) names no VFO, and Hamlib sends it to the one it
//! last heard is selected. It hears that only from `v`, from a `V`, and as it opens the radio. So
//! on a radio that answers `v` with "Main" or "Sub", the operator pressing the other receiver at
//! the radio left Nexus's dial, Hamlib's aim and the radio apart until the next `v`, about three
//! seconds later; the answer was then thrown away, and it moved Hamlib's aim without a word on
//! screen. A band picked for Main could land on Sub.
//!
//! Three rules, and all act only on a radio whose last answer named a receiver. One that answers
//! VFOA or VFOB, or cannot be asked, is sent nothing it was not sent before.
//!
//! 1. A NEW RECEIVER IS A VFO SELECT. The dial is read behind the answer, in the same step, and
//!    adopted as the selected receiver's: no knob QSY, so the split stands, and the mode Nexus
//!    would set for the new band is taken as already in place instead of being sent
//!    ([`RadioLoop::adopt_receiver`]).
//! 2. A RETUNE IS CHECKED BEFORE IT GOES ([`RadioLoop::check_receiver_before_retune`]). When the
//!    receiver changed since the last answer, the retune was meant for the other one: it is
//!    dropped with everything it set, its return to simplex included, so nothing at all is sent
//!    ([`Engine::drop_retune_for_receiver`]); the new dial is shown and the operator is told. A spin of the wheel is one retune after another, so it is checked
//!    as it starts and then once a second ([`SPIN_ASK_MS`]). A split pressed on, in Nexus or on the
//!    Remote page, is checked too, alone too: its TX dial was worked out from the dial on screen,
//!    and these radios write it into the Sub receiver's VFO. When the receiver changed, or the
//!    radio did not say, nothing of it is sent, and the operator is told
//!    ([`Engine::drop_split_press`]); a press whose screen named the new receiver goes. A split on
//!    waiting, a press's or a spot's, is asked about every time, never on a spin's last answer: a
//!    dial riding that answer lands on the receiver it named, a split's TX dial does not.
//! 3. A RETUNE FROM A SCREEN NAMES THE RECEIVER THAT SCREEN SHOWED ([`Engine::retune_seen_on`]).
//!    The screens learn of a new receiver only at their next snapshot, about 300 ms later, and
//!    until then their wheel, digit keys, band buttons and spots compute a frequency from the
//!    other receiver's dial. One that names a receiver other than the one selected is dropped and
//!    said, whenever it comes, with no question to the radio
//!    ([`RadioLoop::drop_for_the_other_receiver`]); one that names the one selected is for it,
//!    and is only checked as in rule 2. The name belongs to that retune alone: it holds only while
//!    the dial and mode it left are what waits, so a program's retune made behind it names
//!    nothing; it is spent every tick; and it is looked at again under the lock the send is read
//!    under ([`RadioLoop::look_again`]), so a retune made while the radio is being asked is judged
//!    too. Two screens naming different receivers in one look, where what waits carries something
//!    of each (one's mode, the other's dial), name both, and are dropped whichever is selected
//!    ([`SeenOn::Both`]). A split pressed on names its screen's receiver the same way, and is
//!    dropped at the last look when that is not the one selected.
//!
//! The retunes a change finds under way do not stop with the first one dropped. The wheel and the
//! digit keys send absolute frequencies from a target of their own, and a program may repeat its
//! one, so for a while more keep coming for the receiver before ([`Strays`]). They are dropped too,
//! until none has come for [`SPIN_GAP_MS`]. A small step from the dial now on screen is a tune of
//! the new receiver and goes at once. A change with no retune under way has strays only for
//! [`SEEN_MS`]. All of this is for retunes that name no receiver: a program over CAT, a computer
//! running an older Nexus, or a screen that showed none. One that names the receiver selected is
//! never a stray, and one that names the other is dropped by rule 3.
//!
//! ⚠️ ONLY A PROGRAM REPEATING ITSELF AT LEAST TWICE A SECOND IS SEEN AS ONE SPIN. One that sends
//! its frequency less often has its first one after the change dropped, and the next goes, to the
//! new receiver, as before these rules: nothing tells a program's next request for the old receiver
//! from a new one for this receiver. A satellite tracker driving the radio through Nexus without
//! Nexus's own pass is one such program.
//!
//! ⛔ NO ANSWER IS NOT "NO CHANGE". rigctld goes on asking the radio after [`ANSWER_WITHIN_MS`] has
//! passed, and the late answer moves Hamlib's aim, so a retune sent then can land on the new
//! receiver unseen. It is dropped, and the operator is told that the radio did not say. It is not
//! held back to go later: that would mean asking again and again ahead of a key, and a pick that
//! moves the radio seconds after it was made. The three-second read, which waits longer, settles
//! which receiver it is. When that gets no answer either, retunes go unchecked, once the dial has
//! been read, until the radio names a receiver again: a radio that has stopped answering one
//! question must still tune. They go where the dial on screen is read from, and the spin under way
//! is seen out first, as after a change. [`UNSAID_MS`] is the most all this may take.
//!
//! ⛔ THE RECEIVER SELECTED IS NOT ALWAYS THE ONE THAT TRANSMITS. With no split an IC-7610
//! transmits on Main whichever is selected, an FTX-1 on the one selected, and nothing Hamlib says
//! tells them apart. And a split Nexus set may be ended, or its dial turned, at the panel. So
//! behind each answer that names a receiver, with Sub selected or a split of Nexus's standing, the
//! OTHER receiver is read too ([`RadioLoop::read_other_receiver`]), and the licence gate judges
//! every dial the radio may transmit on (`Engine::other_dials`). Nothing of it is asked at a key.
//! And nothing that would move the radio: an IC-7600 or IC-7800 without CI-V command 25 is asked
//! only whether it is split ([`Rig::read_receiver_within`]), so with Sub selected and no split it
//! does not key. A lost link does not open a lock either: until the same radio has been read again
//! it is where it was, with what is not known refused ([`ReceiverFollow::forget`]).
//!
//! ⛔ RECEIVE TIME ONLY, AND NOWHERE NEAR A KEY ([`RadioLoop::receiver_check_may_go`]). Nothing is
//! asked while anything is keyed, due to key, or being stopped, nor with FT transmit armed (its
//! over keys on a slot boundary this cannot see coming), nor on a satellite pass, whose own Main
//! and Sub are not the operator's pick. Those retunes go out in the order they always did.

use super::*;
use crate::rig::VfoAnswer;
use tempo_app::dualrx::ReceiverId;
use tempo_app::engine::{RetuneDropped, SeenOn};
use tempo_app::remote_control::Reason;

/// Retunes closer together than this are one spin of the wheel (the screens send one about every
/// 120 ms).
const SPIN_GAP_MS: f64 = 500.0;
/// How old an answer a spin under way goes on.
const SPIN_ASK_MS: f64 = 1_000.0;
/// How long a retune waits for the answer. One exchange at 4,800 baud takes under 100 ms. A radio
/// that once took longer is given what the three-second read gives it ([`ReceiverFollow::slow`]):
/// one that always needs a little more would otherwise lose every retune.
const ANSWER_WITHIN_MS: u64 = 500;
/// How long retunes are dropped because the radio has not said which receiver it is on.
const UNSAID_MS: f64 = 5_000.0;
/// A retune that names no receiver, this soon after a change with nothing under way, is taken for
/// one made before the change was seen. (The screens' own retunes name theirs: rule 3.)
const SEEN_MS: f64 = 100.0;
/// The largest step of the wheel or a digit key that is taken for a tune from the dial on screen
/// (the screens' own limit for one turn).
const STEP_HZ: u64 = 500_000;
/// How long the notice of a dropped retune stays on screen. While more are dropped it is given
/// again after this, so one is always up.
const NOTICE_MS: f64 = 8_000.0;
/// The most one tick counts for. A tick the radio held up longer is no rest: what came meanwhile
/// has not been looked at.
const TICK_MS: f64 = 100.0;

/// Retunes that may still be coming for the receiver before the last change, or for nobody knows
/// which.
#[derive(Debug)]
struct Strays {
    /// The radio was asked and did not say: every retune is dropped until it does.
    unsaid: bool,
    /// …and the three-second read, which the dial is read ahead of, got no answer either.
    given_up: bool,
    /// What the notice says.
    why: RetuneDropped,
    /// The dial has been read since, so a step can be told from it…
    dial_read: bool,
    /// …and was another than before.
    dial_moved: bool,
    /// The last dial asked for the receiver before.
    hz: u64,
    /// Ticks counted, in ms: since this began, and since the last retune dropped.
    age: f64,
    rest: f64,
    /// When the operator was last told.
    told: Option<f64>,
    /// When the last tick was counted; the first is the one after the change was found.
    at: Option<f64>,
}

impl Strays {
    fn new(why: RetuneDropped, hz: u64, told: Option<f64>) -> Self {
        Self {
            unsaid: why == RetuneDropped::ReceiverUnsaid,
            given_up: false,
            why,
            dial_read: false,
            dial_moved: false,
            hz,
            age: 0.0,
            rest: 0.0,
            told,
            at: None,
        }
    }

    fn tick(&mut self, now: f64) {
        let ms = (now - self.at.replace(now).unwrap_or(now)).clamp(0.0, TICK_MS);
        self.age += ms;
        self.rest += ms;
    }

    /// Is `dial` a step from `shown`, the new receiver's dial, and not the next one from the old?
    fn is_a_step_from(&self, shown: u64, dial: u64) -> bool {
        let step = dial.abs_diff(shown);
        self.dial_read
            && self.age >= SEEN_MS
            && step != 0
            && step <= STEP_HZ
            && step < dial.abs_diff(self.hz)
    }
}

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
    /// When the operator was last told of a retune dropped for having been made on a screen that
    /// showed the other receiver.
    told: Option<f64>,
    strays: Option<Strays>,
    /// An answer did not come in [`ANSWER_WITHIN_MS`] on this connection.
    slow: bool,
    /// A receiver was just selected: when the other one is read again ([`OTHER_AFTER_MS`]).
    other_due: Option<f64>,
    /// …and when it was last asked for ([`OTHER_STALE_MS`]).
    other_asked_at: f64,
    /// How many times in a row the receiver not selected could not be read
    /// ([`RadioLoop::read_other_receiver`]).
    other_misses: u8,
    /// A new connection to the same radio since the engine was last told
    /// ([`Engine::rig_receivers_unread`])…
    new_link: bool,
    /// …or another radio ([`Engine::forget_rig_receivers`]).
    new_radio: bool,
}

impl ReceiverFollow {
    /// Nexus selected a VFO itself: the next answer is its own doing and no surprise. `true` when
    /// that answer is worth having soon.
    pub(super) fn selected_by_nexus(&mut self) -> bool {
        self.strays = None;
        self.last = None;
        self.names
    }

    /// A new connection to the same radio, or an answer that names no receiver: nothing it said
    /// stands, except that Sub was selected ([`Engine::rig_receivers_unread`]). What is on screen
    /// is taken down by the next tick.
    pub(super) fn forget(&mut self) {
        *self = Self {
            shown: self.shown,
            split_writes: self.split_writes,
            new_link: true,
            new_radio: self.new_radio,
            ..Self::default()
        };
    }

    /// Another radio: not even that stands.
    pub(super) fn forget_radio(&mut self) {
        self.forget();
        self.new_radio = true;
    }

    /// The three-second read of `v` named nothing either: see the module header.
    pub(super) fn no_answer_to_the_poll(&mut self) {
        if let Some(strays) = &mut self.strays {
            strays.given_up = strays.unsaid;
        }
    }

    /// It does not say which receiver it is on: retunes go unchecked from here. When the dial
    /// moved since it was asked, what is still coming for the old one is dropped first.
    fn stop_asking(&mut self) {
        let strays = self.strays.take();
        let new_link = self.new_link;
        self.forget();
        self.new_link = new_link; // the same radio, still on the receiver it last named
        self.strays = strays.filter(|s| s.dial_moved).map(|s| Strays {
            unsaid: false,
            rest: 0.0,
            ..s
        });
    }

    /// Count this tick, and end what is over.
    fn tick(&mut self, now: f64) {
        let Some(strays) = &mut self.strays else {
            return;
        };
        strays.tick(now);
        if strays.unsaid {
            if strays.given_up || strays.age >= UNSAID_MS {
                self.stop_asking();
            }
        } else if strays.rest >= SPIN_GAP_MS {
            self.strays = None;
        }
    }

    /// Must the retune waiting now be checked? Once a spin is under way, only every
    /// [`SPIN_ASK_MS`]. (`abs`: the wall clock may step back.)
    fn check_due(&mut self, now: f64) -> bool {
        let spinning = (now - self.retune_at).abs() < SPIN_GAP_MS;
        self.retune_at = now;
        !spinning || (now - self.asked_at).abs() >= SPIN_ASK_MS
    }
}

/// How long after a change of receiver the other one is read again.
///
/// ⛔ AT ONCE, HAMLIB MAY GIVE THE WRONG DIAL. Until it is asked `v` it takes the radio to be on the
/// receiver before, so the last dial poll ahead of the change may be the NEW receiver's dial, kept
/// under the OLD one's name for about a second (its cache). Read inside that, Main has Sub's dial
/// (measured 0.1 to 0.95 s after, Hamlib 4.7.1 as an IC-7600 without CI-V command 25). So
/// what is read at once is not taken within [`OTHER_TOO_NEAR_HZ`] of the new receiver's dial, and
/// it is read again once that is over.
const OTHER_AFTER_MS: f64 = 1_500.0;
/// A reading of the other receiver older than this is made again at the next turn, not at the
/// next answer to `v`: nothing is read while keyed, so behind an over it is as old as the over.
const OTHER_STALE_MS: f64 = 3_500.0;
/// Further than a hand turns a dial in that time.
const OTHER_TOO_NEAR_HZ: u64 = 100_000;

fn other_than(on: ReceiverId) -> ReceiverId {
    match on {
        ReceiverId::Main => ReceiverId::Sub,
        ReceiverId::Sub => ReceiverId::Main,
    }
}

fn tell_other_receiver(eng: &mut Engine, rx: ReceiverId, read: Option<(Option<u64>, bool)>) {
    match read {
        Some((Some(hz), split)) => eng.observe_other_receiver(rx, Some((hz, split))),
        Some((None, split)) => eng.observe_radio_split_alone(rx, split),
        None => eng.observe_other_receiver(rx, None),
    }
}

impl RadioLoop {
    /// A split command may select a receiver itself (Hamlib's FTDX101 selects Main behind `S 0`):
    /// after one, the next answer is Nexus's doing, as after its own A/B press.
    fn note_split_writes(&mut self, rig: &Rig) {
        if self.receiver.split_writes != rig.split_writes() {
            self.receiver.split_writes = rig.split_writes();
            // A dropped retune's own return to simplex is one: the rest of its spin still comes.
            let strays = self.receiver.strays.take();
            if self.receiver.selected_by_nexus() {
                self.read_turns.owe(HeavyRead::Vfo);
            }
            self.receiver.strays = strays;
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
        if let Some(strays) = &mut self.receiver.strays {
            strays.dial_read |= self.vfo_select_unread.is_none();
        }
        self.receiver.tick(now);
        self.show_receiver(engine);
        {
            let mut eng = engine_lock(engine);
            // Only while the dial and mode waiting are the ones its screen's retune left: one a
            // program made since names nothing. Spent at the last look ([`Self::look_again`]).
            let seen = eng.retune_seen_on_now();
            let retune = self.retune_waiting(&eng);
            // A split pressed on is asked ahead of too: its TX dial was worked out from the dial
            // on screen, which may be the receiver's before a press at the radio not yet heard of.
            if (!self.receiver.names && self.receiver.strays.is_none())
                || !(retune || eng.split_press_waiting())
            {
                return;
            }
            if retune
                && self.nothing_keys(&eng, rig, now)
                && (self.drop_for_the_other_receiver(&mut eng, seen, now)
                    || self.drop_a_stray(&mut eng, seen, now))
            {
                return;
            }
        }
        self.receiver_changed_under_a_retune(engine, rig, now);
    }

    /// The last look, under the lock the send reads its dial and split under. A retune made since
    /// the look above, while the radio was being asked which receiver it is on, is judged too, by
    /// the receiver its own screen named (rule 3) or as a stray; and a split pressed on in Nexus
    /// on a screen that showed the other receiver is not sent, and said (its TX dial was computed
    /// from that receiver's dial, and these radios write it into the Sub receiver's VFO). The name
    /// a screen gave is spent here, every tick, before anything else, so it never judges a later
    /// retune.
    pub(super) fn look_again(&mut self, eng: &mut Engine, rig: &Rig, now: f64) {
        let seen = eng.take_retune_seen_on();
        if (!self.receiver.names && self.receiver.strays.is_none())
            || !self.nothing_keys(eng, rig, now)
        {
            return;
        }
        if let (Some(pressed), Some(on)) = (eng.split_press_seen_on(), self.receiver.last) {
            if pressed != on {
                Self::drop_split_press(eng, RetuneDropped::ReceiverMoved);
            }
        }
        if self.retune_waiting(eng) && !self.drop_for_the_other_receiver(eng, seen, now) {
            self.drop_a_stray(eng, seen, now);
        }
    }

    /// A split pressed on for the receiver before the one selected, or with nobody knowing which
    /// is, is not sent, and said.
    fn drop_split_press(eng: &mut Engine, why: RetuneDropped) {
        tempo_core::applog::info(
            "cat",
            match why {
                RetuneDropped::ReceiverMoved => {
                    "the radio's selected receiver changed, so a split pressed for the other one \
                     was not sent"
                }
                RetuneDropped::ReceiverUnsaid => {
                    "the radio did not say which receiver is selected, so a split pressed was not \
                     sent"
                }
            },
        );
        eng.drop_split_press(why);
    }

    /// Rule 3 of the module header: drop the retune waiting now if the screen it came from showed
    /// another receiver than the one selected. Asks the radio nothing.
    fn drop_for_the_other_receiver(
        &mut self,
        eng: &mut Engine,
        seen: Option<SeenOn>,
        now: f64,
    ) -> bool {
        let (Some(seen), Some(on)) = (seen, self.receiver.last) else {
            return false;
        };
        if seen == SeenOn::Receiver(on) {
            return false;
        }
        let told = self
            .receiver
            .told
            .into_iter()
            .chain(self.receiver.strays.as_ref().and_then(|s| s.told))
            .any(|at| (now - at).abs() < NOTICE_MS);
        if !told {
            self.receiver.told = Some(now);
            if let Some(strays) = &mut self.receiver.strays {
                strays.told = Some(now);
            }
        }
        self.receiver.retune_at = now;
        self.drop_retune(eng, self.last_dial, RetuneDropped::ReceiverMoved, !told);
        true
    }

    /// Drop the retune waiting now if it is one of the [`Strays`]. Asks the radio nothing. A
    /// retune from a screen that showed the receiver selected now (`seen`) is none: it is for
    /// this one, though the radio is still asked ahead of it.
    fn drop_a_stray(&mut self, eng: &mut Engine, seen: Option<SeenOn>, now: f64) -> bool {
        let dial = eng.settings().dial_hz();
        let mode_waiting = eng.rig_mode_effective() != self.last_mode;
        let for_this_one = self
            .receiver
            .last
            .is_some_and(|on| seen == Some(SeenOn::Receiver(on)));
        let Some(strays) = &mut self.receiver.strays else {
            return false;
        };
        if !strays.unsaid
            && (for_this_one || (!mode_waiting && strays.is_a_step_from(self.last_dial, dial)))
        {
            return false;
        }
        if dial != self.last_dial {
            strays.hz = dial;
        }
        strays.rest = 0.0;
        let tell = strays.told.is_none_or(|at| (now - at).abs() >= NOTICE_MS);
        if tell {
            strays.told = Some(now);
        }
        let why = strays.why;
        self.receiver.retune_at = now;
        self.drop_retune(eng, self.last_dial, why, tell);
        true
    }

    /// Drop the retune waiting now; the radio has `hz`.
    fn drop_retune(&mut self, eng: &mut Engine, hz: u64, why: RetuneDropped, tell: bool) {
        if tell {
            tempo_core::applog::info(
                "cat",
                match why {
                    RetuneDropped::ReceiverMoved => {
                        "the radio's selected receiver changed, so a retune meant for the other \
                         one was not sent"
                    }
                    RetuneDropped::ReceiverUnsaid => {
                        "the radio did not say which receiver is selected, so a retune was not sent"
                    }
                },
            );
        }
        let mode_waiting = eng.rig_mode_effective() != self.last_mode;
        eng.drop_retune_for_receiver(hz, mode_waiting, tell.then_some(why));
        self.take_mode_as_in_place(eng.rig_mode_effective());
    }

    fn show_receiver(&mut self, engine: &Arc<Mutex<Engine>>) {
        if self.receiver.new_link {
            if let Some(mut eng) = self.engine_for_answer(engine) {
                self.receiver.new_link = false;
                self.receiver.shown = None;
                if std::mem::take(&mut self.receiver.new_radio) {
                    eng.forget_rig_receivers();
                } else {
                    eng.rig_receivers_unread();
                }
            }
        }
        if self.receiver.shown != self.receiver.last {
            if let Some(mut eng) = self.engine_for_answer(engine) {
                self.receiver.shown = self.receiver.last;
                eng.observe_rig_receiver(self.receiver.last);
            }
        }
    }

    /// Ask which receiver is selected, ahead of a retune about to go. `Some` = it changed, or the
    /// radio did not say: the retune has been dropped, and nothing of it may be sent.
    pub(super) fn receiver_changed_under_a_retune(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        rig: &mut Rig,
        now: f64,
    ) -> Option<Reason> {
        if !self.receiver.names || !self.receiver_check_may_go(&engine_lock(engine), rig, now) {
            return None;
        }
        if self.receiver.strays.as_ref().is_some_and(|s| s.unsaid) {
            let mut eng = engine_lock(engine);
            if eng.split_press_waiting() {
                Self::drop_split_press(&mut eng, RetuneDropped::ReceiverUnsaid);
            }
            return Some(Reason::ReadingUnavailable);
        }
        // A dial or mode riding a spin's last answer lands where Hamlib is aimed, the receiver that
        // answer named, as its screen meant. A split on does not: its TX dial goes into the Sub
        // receiver's VFO whichever one Hamlib is aimed at, so it is always asked about. It costs
        // one `v` a tick, and it waits no longer than the tick: every hold on its send (a key, a
        // radio switch, Test CAT, a CAT hold) also stops this ask ([`Self::receiver_check_may_go`]).
        let split_on = engine_lock(engine).split_on_waiting();
        if !self.receiver.check_due(now) && !split_on {
            return None;
        }
        let wait = (!self.receiver.slow).then_some(ANSWER_WITHIN_MS);
        let on = match rig.read_vfo_within(wait) {
            Some(VfoAnswer::Receiver(on)) => on,
            Some(VfoAnswer::Vfo(_)) => {
                self.receiver.forget();
                return None;
            }
            None => {
                self.receiver_unsaid(engine, now);
                return Some(Reason::ReadingUnavailable);
            }
        };
        self.receiver.asked_at = now;
        let before = self.receiver.last.replace(on);
        if before.is_none_or(|b| b == on) {
            if before.is_none() {
                self.receiver.other_due = Some(now + OTHER_AFTER_MS);
            }
            self.show_receiver(engine);
            return None;
        }
        self.adopt_receiver(engine, rig, now, true);
        Some(Reason::ContextChanged)
    }

    /// The check got no answer: see the module header. The three-second read is made at the next
    /// poll, and the next dial read may already be the other receiver's, so it is no knob QSY.
    fn receiver_unsaid(&mut self, engine: &Arc<Mutex<Engine>>, now: f64) {
        self.receiver.slow = true;
        self.read_turns.owe_now(HeavyRead::Vfo);
        self.vfo_select_unread = Some(false);
        // Another radio is in use since: the retune waiting now is that one's.
        let Some(mut eng) = self.engine_for_answer(engine) else {
            return;
        };
        let waiting = self.retune_waiting(&eng);
        let hz = eng.settings().dial_hz();
        self.receiver.strays = Some(Strays::new(
            RetuneDropped::ReceiverUnsaid,
            hz,
            waiting.then_some(now),
        ));
        if waiting {
            self.drop_retune(
                &mut eng,
                self.last_dial,
                RetuneDropped::ReceiverUnsaid,
                true,
            );
        }
        // A split pressed on goes the same way (one pressed after the retune went with it).
        if eng.split_press_waiting() {
            Self::drop_split_press(&mut eng, RetuneDropped::ReceiverUnsaid);
        }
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
        if before != Some(on) {
            self.adopt_receiver(engine, rig, now, before.is_some());
            return;
        }
        // The same one as before, after all.
        if self.receiver.strays.as_ref().is_some_and(|s| s.unsaid) {
            self.receiver.strays = None;
        }
        self.show_receiver(engine);
        self.read_other_receiver(engine, rig, on, now);
    }

    /// The second reading of the other receiver after a change, once it is due
    /// ([`OTHER_AFTER_MS`]); from then on it is read behind each answer to the poll's question, or
    /// here where that is late ([`OTHER_STALE_MS`]).
    pub(super) fn tend_other_receiver(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        rig: &mut Rig,
        now: f64,
    ) {
        let stale = now - self.receiver.other_asked_at >= OTHER_STALE_MS;
        if stale || self.receiver.other_due.is_some_and(|due| now >= due) {
            self.receiver.other_due = None;
            if let Some(on) = self.receiver.last {
                self.read_other_receiver(engine, rig, on, now);
            }
        }
    }

    /// Read the receiver that is NOT selected (`on` is) and tell the engine. After a first miss
    /// what is known of it stands; after a second nothing is known of it any more.
    fn read_other_receiver(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        rig: &mut Rig,
        on: ReceiverId,
        now: f64,
    ) {
        let missed = self.receiver.other_misses > 0;
        if let Some(read) = self.ask_other_receiver(engine, rig, on, now) {
            if read.is_some() || missed {
                if let Some(mut eng) = self.engine_for_answer(engine) {
                    tell_other_receiver(&mut eng, other_than(on), read);
                }
            }
        }
    }

    /// Ask for the receiver that is NOT selected (`on` is), where the radio may transmit on it: its
    /// dial (`None` where reading it would move the radio, [`Rig::read_receiver_within`]), and
    /// whether the radio is split. `None` = not asked; `Some(None)` = no answer.
    ///
    /// ⛔ RECEIVE TIME ONLY. A press that came in since the poll began is not made to wait for it.
    ///
    /// A radio that does not answer is asked again only every tenth time.
    fn ask_other_receiver(
        &mut self,
        engine: &Arc<Mutex<Engine>>,
        rig: &mut Rig,
        on: ReceiverId,
        now: f64,
    ) -> Option<Option<(Option<u64>, bool)>> {
        {
            let eng = engine_lock(engine);
            let wanted =
                (on == ReceiverId::Sub && !eng.sat_pass_engaged()) || eng.other_receiver_wanted();
            if !wanted || rig.keyed || self.operator_keyed() || !engine_receives(&eng) {
                return None;
            }
        }
        self.receiver.other_asked_at = now;
        let misses = self.receiver.other_misses;
        self.receiver.other_misses = misses.wrapping_add(1).max(1);
        if misses >= 2 && !misses.is_multiple_of(10) {
            return None;
        }
        let read = rig.read_receiver_within(other_than(on), ANSWER_WITHIN_MS);
        if read.is_some() {
            self.receiver.other_misses = 0;
        }
        Some(read)
    }

    /// Read the dial of the receiver just selected and take it, with the mode Nexus would set
    /// there, as what the radio has. A retune still waiting by then was meant for the receiver
    /// before it: it is dropped, and said. With none known before (`changed` false) it was meant
    /// for this one, and goes.
    ///
    /// A dial that cannot be read leaves the last one standing, and the next reading is taken as
    /// the select's. The receiver and its dial reach the screen together: the wheel starts again
    /// from the dial it sees when the receiver changes.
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
        // The other receiver's before the lock, so it reaches the gate with the select.
        self.receiver.other_misses = 0;
        self.receiver.other_due = Some(now + OTHER_AFTER_MS);
        let other = self.receiver.last.and_then(|on| {
            let (other, split) = self.ask_other_receiver(engine, rig, on, now)??;
            let near = other
                .is_some_and(|other| read.is_none_or(|hz| hz.abs_diff(other) <= OTHER_TOO_NEAR_HZ));
            (!near).then_some((other_than(on), (other, split)))
        });
        let Some(mut eng) = self.engine_for_answer(engine) else {
            // Another radio is in use since: this one's next dial read is the select's.
            self.vfo_select_unread = Some(false);
            return;
        };
        self.receiver.shown = self.receiver.last;
        eng.observe_rig_receiver(self.receiver.last);
        if let Some((rx, read)) = other {
            tell_other_receiver(&mut eng, rx, Some(read));
        }
        // Asked here, behind the read: a pick can come in while it is under way.
        let dropped = self.retune_waiting(&eng);
        let before = self.receiver.strays.take();
        // Strays come from retunes under way across the change: one this caught, one in the last
        // [`SPIN_GAP_MS`], or those already being dropped. With none, the window shuts [`SEEN_MS`]
        // after the change unless a retune comes in it. (A screen's own retunes name their
        // receiver, and are judged by that instead: rule 3.)
        let under_way =
            dropped || before.is_some() || (now - self.receiver.retune_at).abs() < SPIN_GAP_MS;
        self.receiver.strays = if changed {
            let for_the_other = before.map_or(eng.settings().dial_hz(), |s| s.hz);
            let told = dropped.then_some(now);
            let mut strays = Strays::new(RetuneDropped::ReceiverMoved, for_the_other, told);
            if !under_way {
                strays.rest = SPIN_GAP_MS - SEEN_MS;
            }
            Some(strays)
        } else {
            // Nexus's own split command made the receiver unknown for a moment: a spin for the one
            // before the operator's press may still be under way.
            before.filter(|s| !s.unsaid)
        };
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
            self.drop_retune(&mut eng, hz, RetuneDropped::ReceiverMoved, true);
        } else if hz != self.last_dial {
            eng.observe_rig_freq_after_vfo_select(hz, false);
        } else if changed {
            eng.repeater_receiver_told();
        }
        // A split pressed on and still waiting was worked out from the receiver before, unless
        // its screen named this one: it goes as a retune does.
        if changed && eng.split_press_waiting() && eng.split_press_seen_on() != self.receiver.last {
            Self::drop_split_press(&mut eng, RetuneDropped::ReceiverMoved);
        }
        self.last_dial = hz;
        if !dropped && !mode_waiting {
            self.take_mode_as_in_place(eng.rig_mode_effective());
        }
    }

    /// The first dial read after an A/B select ([`Engine::observe_rig_freq_after_vfo_select`]). On
    /// a radio that names its receivers the new one keeps its own mode too, as above.
    pub(super) fn observe_dial_after_select(&mut self, eng: &mut Engine, hz: u64, tx_on_a: bool) {
        let nothing_owed = eng.rig_mode_effective() == self.last_mode;
        eng.observe_rig_freq_after_vfo_select(hz, tx_on_a);
        if let Some(strays) = &mut self.receiver.strays {
            strays.dial_moved = true;
        }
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

    /// Will the retune block send a dial or a mode somebody asked for this tick, as far as the
    /// engine's side goes? (TX On has the mode set again too: that is no retune, and goes as ever.)
    fn retune_waiting(&self, eng: &Engine) -> bool {
        let (dial, md) = (eng.settings().dial_hz(), eng.rig_mode_effective());
        eng.retune_asked()
            || (dial != 0 && dial != self.last_dial && self.dial_giveup != Some(dial))
            || (md != self.last_mode && self.mode_giveup.as_deref() != Some(md.as_str()))
    }

    /// Does the radio say there is no split to end ([`Self::no_split_to_end`]): its split read
    /// natively off, AND the side it names as transmitting is the receiver `v` says is selected,
    /// read in the same receive-time window? VFO A and Main are one side of the transmitter's
    /// line, VFO B and Sub the other, as Hamlib's FTX-1 backend takes them.
    ///
    /// ⛔ THE TRANSMITTER'S SIDE IS THE RADIO'S WORD, THE FLAG MAY NOT BE. Hamlib 4.7.1's FTX-1
    /// answers the split flag from its own memory of the `S` commands sent through it, and reads
    /// only the transmitter's side from the radio (`FT;`): a split set at the radio's front
    /// panel, or left by an earlier session, reads "off" with the transmitter on the other
    /// receiver. An IC-9700 in satellite mode reads "off" with the transmitter on Sub. So a
    /// transmitter on the other side, an answer naming none (never `split_reply`'s VFO B guess),
    /// a name Nexus cannot place, a radio whose `v` is not a native read, or a `v` naming another
    /// receiver than Nexus knows of, is a split to end.
    ///
    /// ⛔ ONLY A `v` THAT NAMES A RECEIVER (Main or Sub). A `v` naming VFO A or B is a split to
    /// end, whatever it says: "Can get VFO" does not make it a read of the radio. Hamlib 4.7.1's
    /// FT-991 answers `v` from its own memory of the last `V` it was sent, and its split flag
    /// compares the radio's real `FT;` with that same memory, so with VFO B selected through
    /// Hamlib and a split set at the radio, flag, transmitter and `v` all say "off, on VFO B"
    /// while the radio receives on A and transmits on B. The radios whose `v` names a receiver
    /// (the FTX-1 by `VS;`, the IC-7600, 7610, 7800 and 7850 by their band select) are the
    /// two-receiver radios this skip exists for; Hamlib's Icom path makes up a "VFOA" after a
    /// failed read, which this refuses as well. No answer is no "same side" either.
    ///
    /// A `v` answer is never thrown away ([`Rig::read_vfo`]): a VFO is recorded as the poll does,
    /// and a receiver Nexus did not know of is read again at once by the poll, behind the `S 0`
    /// that then goes, which makes that answer Nexus's own doing ([`Self::note_split_writes`]).
    pub(super) fn radio_transmits_where_it_listens(
        &mut self,
        engine: &Mutex<Engine>,
        rig: &mut Rig,
    ) -> bool {
        if self.vfo_read_native != Some(true) || !self.split_reads_natively(rig) {
            return false;
        }
        let Some((false, Some(tx))) = rig.read_split_as_said() else {
            return false;
        };
        let tx_on_b = match tx.as_str() {
            "VFOA" | "A" | "Main" => false,
            "VFOB" | "B" | "Sub" => true,
            _ => return false,
        };
        let wait = (!self.receiver.slow).then_some(ANSWER_WITHIN_MS);
        let on_b = match rig.read_vfo_within(wait) {
            Some(VfoAnswer::Vfo(on_b)) => {
                if let Some(mut eng) = self.engine_for_answer(engine) {
                    eng.observe_rig_vfo(on_b);
                }
                return false;
            }
            Some(VfoAnswer::Receiver(on)) if self.receiver.last == Some(on) => {
                on == ReceiverId::Sub
            }
            _ => {
                self.read_turns.owe_now(HeavyRead::Vfo);
                return false;
            }
        };
        tx_on_b == on_b
    }

    /// ⛔ May the radio be asked anything ahead of this tick's retune? See the module header.
    pub(super) fn receiver_check_may_go(&self, eng: &Engine, rig: &Rig, now: f64) -> bool {
        // Nor a radio that is down, or still owes an answer to a key line.
        self.cat_ok != Some(false) && !rig.owes_answers() && self.nothing_keys(eng, rig, now)
    }

    /// ⛔ May this tick's retune be dropped? Not with a key down or due, nor on a satellite pass.
    /// A radio that is down or owes an answer makes no difference: nothing is asked of it, and it
    /// may be so only for having been slow to say which receiver it is on.
    fn nothing_keys(&self, eng: &Engine, rig: &Rig, now: f64) -> bool {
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
            && !eng.sat_pass_engaged()
            // …nor of a radio being swapped, or lent to Test CAT.
            && !self.remote_retune_uncertain
            && !self.handoff_deferred
            && self.handed_over.is_none_or(|h| h == eng.settings().active_radio)
            && !self.cat_hold_active
            && !eng.cat_port_hold()
    }
}
