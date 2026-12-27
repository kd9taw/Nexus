//! ⛔ TRANSMIT IS OPEN ONLY WHEN THE RADIO HAS ANSWERED "OK" TO EVERYTHING NEXUS LAST ASKED OF ITS
//! VFOS, IN THIS ORDER: THE A/B SELECT, THE DIAL BEHIND IT (written, or read), THE SPLIT BEHIND
//! THAT. What the licence is judged on is the last of these. Anything outstanding locks.
//!
//! | last asked | the radio | transmit |
//! |---|---|---|
//! | B | has not said that it transmits on B | locked |
//! | B | says so, with split off, and its dial is read | open on B's dial |
//! | A | has not taken it, or its dial is not read since | locked; A is sent again |
//! | A | took it, no split stands, its dial is read | open on A's dial |
//! | A over a split | has not taken that split again behind A | locked |
//! | A over a split | took both | open on the split |
//! | a split, with the radio not known to be on A | A goes first, and it is the two rows above | |
//! | nothing, in a pass | reads the uplink on its dial, not keyed: A/B at its panel | the same |
//!
//! WHY B LOCKS. Some Hamlib drivers answer "OK" to the VFO select and send the radio nothing; they
//! then repeat the press as the VFO in use, and read the dial of the VFO they were told. So the radio
//! went on transmitting on VFO A while the licence was judged on VFO B's dial. By itself the select's
//! "OK" is therefore no evidence, and neither is `v`: the radio loop decides what is
//! (`service/vfo_confirm.rs`) and calls [`Engine::vfo_b_confirmed`].
//!
//! ⛔ A SPLIT IS WORKED FROM VFO A. With VFO B selected some drivers leave the radio on B under split:
//! it then transmits on VFO A, and the split's dial went into VFO B. And whatever was written with B
//! selected went to VFO B, over the split a radio back on A transmits on. So the radio loop selects A
//! ahead of any split unless the radio is known to be on A ([`Engine::split_needs_vfo_a`]), and an A
//! press writes the split that stands again behind it. Nexus's own CI-V names the transmitting VFO,
//! so there a split may go out with B selected; the A press is the same.
//!
//! ⭐ "KNOWN" IS SINCE THIS CONNECTION WAS MADE. Nexus may have been closed, or the link lost, with the
//! radio on VFO B ([`Engine::vfo_unsaid`]).
//!
//! ⛔ AN OVER IN FLIGHT IS NOT CUT. The radio loop writes no select while a key of Nexus's is down,
//! so a press made then has not reached the radio, and the over goes on where it was judged. The
//! lock begins behind it.
//!
//! ⭐ A SATELLITE PASS PICKED AFTER THE PRESS IS NOT LOCKED BY IT: the pick is the later order, and
//! puts the radio on A. B pressed during the pass locks until A is pressed. On Nexus's own CI-V an
//! uplink written with B selected holds the lock off for as long as it stands
//! ([`Engine::vfo_split_is_the_uplink`]).
//!
//! ⛔ EVERY LOCK HAS A WAY OUT, and the words on screen name it ([`VfoLockWhy`]). A radio that took no B
//! select and will not take A is not waited for: it works as if it had not been asked, once the split
//! that waits is written. One that may be on B and never answers for A stays locked, for nothing it
//! says tells the VFO: there the words send the operator to the radio.
//!
//! One lock per radio: switching radios and back does not open it.

use super::Engine;

/// Where a VFO press stands, on one radio.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum VfoBLock {
    /// Pressed, and not with the radio yet: an over in flight goes on. (Of A: with the radio not
    /// known to be on A.)
    Pressed,
    /// The radio may be on B. It has not said so.
    Sent,
    /// The same, and a split that names the transmitting VFO went out behind it: locked but for the
    /// time a satellite's uplink stands.
    BehindUplink,
    /// On the way to A; the radio has not taken the A select yet.
    Leaving,
    /// The radio took the A select. What follows it is still to come.
    Left,
}

/// The lock on one radio.
#[derive(Debug, Clone, Copy)]
pub(super) struct VfoBPress {
    at: VfoBLock,
    /// B was pressed while a satellite's uplink stood.
    in_pass: bool,
    /// B was pressed while a split waited for the radio loop: B is the later order.
    after_split: bool,
    /// On the way to A: what of a split has to be written behind it.
    split: SplitBehindA,
    /// …and its dial has to be read.
    reads_dial: bool,
    /// The operator pressed A; else a split takes the radio there.
    a_pressed: bool,
    /// How many A selects the radio has not taken.
    tries: u8,
    /// The radio may be on B only by B selects it never answered: it has said "OK" to none.
    b_unanswered: bool,
}

/// How many A selects a radio of which no VFO is known may leave untaken.
const A_TRIES: u8 = 3;

/// A split that has to be on the radio again before the A select ends the lock.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
enum SplitBehindA {
    /// None, or it is written.
    #[default]
    None,
    /// It stands from before the A select, and is to be written again.
    Again,
    /// It is with the radio loop. The next correction of a pass writes one too.
    Asked,
}

/// What transmit waits for, for the words on screen: they never say that B was pressed where it was
/// not, and name what helps.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum VfoLockWhy {
    /// B, pressed: the radio's word that it transmits there.
    B,
    /// VFO A: the radio has not taken it, or its dial is not read.
    A,
    /// The split behind VFO A.
    Split,
}

/// The VFO a radio is on, where that is not known to be VFO A.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum NotOnA {
    /// It took a B select, or may have, or says that it is on B.
    B,
    /// It has not said since this connection was made.
    Unsaid,
}

/// What became of a VFO select the radio loop wrote.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VfoSelect {
    /// "OK".
    Taken,
    /// The radio's "no".
    Refused,
    /// The radio, or its driver, has no VFO select at all.
    NoSuch,
    /// No answer: it may have been taken.
    Lost,
}

/// The A select a split needs ahead of it ([`Engine::split_takes_vfo_a`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SplitFromA {
    /// The operator pressed A: VFO A's own dial is the one wanted. Else the dial on screen is.
    pub a_pressed: bool,
    /// The radio was on VFO B, as far as Nexus knows; else it has not said.
    pub from_b: bool,
}

impl Engine {
    fn vfo_b_press(&self) -> Option<VfoBPress> {
        self.vfo_b_locks.get(&self.settings.active_radio).copied()
    }

    fn vfo_b_lock(&self) -> Option<VfoBLock> {
        self.vfo_b_press().map(|p| p.at)
    }

    /// Move the lock on, or end it. What it carries stays.
    fn set_vfo_b_lock(&mut self, lock: Option<VfoBLock>) {
        let radio = self.settings.active_radio;
        match lock {
            Some(at) => {
                self.vfo_b_locks
                    .entry(radio)
                    .and_modify(|p| p.at = at)
                    .or_insert(VfoBPress {
                        at,
                        in_pass: false,
                        after_split: false,
                        split: SplitBehindA::None,
                        reads_dial: true,
                        a_pressed: false,
                        tries: 0,
                        b_unanswered: false,
                    });
            }
            None => {
                self.vfo_b_locks.remove(&radio);
            }
        }
    }

    fn not_on_a(&self) -> Option<NotOnA> {
        self.vfo_not_on_a.get(&self.settings.active_radio).copied()
    }

    /// [`Self::not_on_a`], where the A select matters. A radio that names its receivers has a rule of
    /// its own, which judges every dial it may transmit on; a satellite pass stands outside that.
    fn has_to_go_to_a(&self) -> Option<NotOnA> {
        self.not_on_a().filter(|_| {
            self.rig_receiver.is_none()
                || self.sat_uplink_waits()
                || self.sat_uplink_acked_hz.is_some()
        })
    }

    fn set_not_on_a(&mut self, on: Option<NotOnA>) {
        let radio = self.settings.active_radio;
        match on {
            Some(on) => self.vfo_not_on_a.insert(radio, on),
            None => self.vfo_not_on_a.remove(&radio),
        };
    }

    /// The link to this radio is new, and which VFO it is on is not known: Nexus may have been
    /// closed, or the link lost, with VFO B selected.
    pub fn vfo_unsaid(&mut self) {
        if self.not_on_a().is_none() {
            self.set_not_on_a(Some(NotOnA::Unsaid));
            // A, pressed before the loop's first look at the link: the dial judged may be B's.
            if self.vfo_dirty && !self.active_vfo_b && self.vfo_b_lock().is_none() {
                self.vfo_pressed();
            }
        }
    }

    /// The radio itself says which VFO it is on, with no split of Nexus's on it or on its way: `b`,
    /// or VFO A.
    pub fn vfo_said(&mut self, b: bool) {
        let quiet = self.vfo_b_lock().is_none()
            && !self.vfo_dirty
            && self.split_tx_mhz.is_none()
            && self.split_standing.is_none();
        if quiet {
            self.set_not_on_a(b.then_some(NotOnA::B));
        }
    }

    /// In a pass the radio, not transmitting, reads the uplink on its dial: A/B was pressed on its own
    /// panel, and the downlink is in the VFO that transmits now. As a B press the radio took: the
    /// loop selects A, and writes the dial and the uplink again behind it. Not behind a VFO press of
    /// Nexus's own, which has its lock.
    pub fn vfos_changed_places_at_the_radio(&mut self) {
        let as_nexus_left_it = self.vfo_b_lock().is_none()
            && self.not_on_a() != Some(NotOnA::B)
            && !self.vfo_dirty
            && self.sat_uplink_acked_hz.is_some();
        if !as_nexus_left_it {
            return;
        }
        self.set_not_on_a(Some(NotOnA::B));
        self.set_vfo_b_lock(Some(VfoBLock::Leaving));
        if let Some(p) = self.vfo_b_locks.get_mut(&self.settings.active_radio) {
            p.split = SplitBehindA::Again;
        }
    }

    /// A VFO was pressed in Nexus: the button, the swap key or a Remote ([`Self::request_vfo`]).
    pub(super) fn vfo_pressed(&mut self) {
        let reached = !matches!(self.vfo_b_lock(), None | Some(VfoBLock::Pressed));
        let lock = match (self.active_vfo_b, reached) {
            (true, false) => Some(VfoBLock::Pressed),
            (true, true) => Some(VfoBLock::Sent),
            (false, true) => Some(VfoBLock::Leaving),
            // Nothing is locked, but the dial judged is that of the VFO being left, and A alone
            // puts no split back.
            (false, false) => self.has_to_go_to_a().map(|_| VfoBLock::Pressed),
        };
        self.set_vfo_b_lock(lock);
        let split = if self.active_vfo_b {
            SplitBehindA::None
        } else if self.split_on_waits() {
            SplitBehindA::Asked
        } else if self.split_to_write_again().is_some() {
            SplitBehindA::Again
        } else {
            SplitBehindA::None
        };
        let (in_pass, after_split) = (self.sat_uplink_acked_hz.is_some(), self.split_on_waits());
        if let Some(p) = self.vfo_b_locks.get_mut(&self.settings.active_radio) {
            (p.in_pass, p.after_split) = (in_pass, after_split);
            (p.split, p.reads_dial) = (split, true);
            p.a_pressed = !self.active_vfo_b;
        }
    }

    /// This radio is being left. An A/B press the radio loop has not taken is dropped, and its lock
    /// with it. ⛔ One it has taken is on its way to this radio, which may have it: as unanswered, so
    /// back on this radio transmit waits for the radio's word.
    pub(super) fn drop_vfo_press(&mut self) {
        if let Some(vfo_b) = self.vfo_select_out {
            self.vfo_select_written(vfo_b, VfoSelect::Lost);
        }
        if !std::mem::take(&mut self.vfo_dirty) {
            return;
        }
        match self.vfo_b_lock() {
            Some(VfoBLock::Pressed) => self.set_vfo_b_lock(None),
            // B pressed again with the radio on A already, its dial or split still to come.
            Some(VfoBLock::Sent) if self.not_on_a() != Some(NotOnA::B) => {
                self.set_vfo_b_lock(Some(VfoBLock::Leaving))
            }
            _ => {}
        }
    }

    /// Was this radio on VFO B when it was last in use, as far as Nexus knows?
    pub(super) fn left_on_vfo_b(&self) -> bool {
        self.not_on_a() == Some(NotOnA::B) && !self.leaving_b()
    }

    /// Does the radio transmit on VFO B by a key of Nexus's, with a split on held until that key goes
    /// up? The over goes on where it is, whatever dial is shown by now. The next key is not this one's:
    /// it waits for the split ([`Self::vfo_b_locks_tx`]).
    pub(super) fn over_on_b_ahead_of_a_split(&self) -> bool {
        self.left_on_vfo_b()
            && self.split_changes_held
            && self.observed_split_held_since.is_some()
            && matches!(self.held_split(), Some(Some(_)))
    }

    /// The radio loop wrote the VFO select, and `answer` came back.
    pub fn vfo_select_written(&mut self, vfo_b: bool, answer: VfoSelect) {
        self.vfo_select_out = None;
        // A press since then is newer, and is written next.
        let a_next = self.vfo_dirty && !self.active_vfo_b;
        let b_next = self.vfo_dirty && self.active_vfo_b;
        match (vfo_b, answer) {
            (true, VfoSelect::Refused | VfoSelect::NoSuch) => {}
            // Unanswered, B may be selected all the same.
            (true, _) => {
                let was_on_b = self.not_on_a() == Some(NotOnA::B);
                self.set_not_on_a(Some(NotOnA::B));
                self.set_vfo_b_lock(Some(if a_next {
                    VfoBLock::Leaving
                } else {
                    VfoBLock::Sent
                }));
                if let Some(p) = self.vfo_b_locks.get_mut(&self.settings.active_radio) {
                    p.b_unanswered = answer == VfoSelect::Lost && (p.b_unanswered || !was_on_b);
                }
            }
            (false, VfoSelect::Taken) => {
                self.set_not_on_a(None);
                if self.leaving_b() && !b_next {
                    self.set_vfo_b_lock(Some(VfoBLock::Left));
                }
            }
            (false, _) => {
                if self.leaving_b() && !self.vfo_dirty {
                    self.set_vfo_b_lock(Some(VfoBLock::Leaving));
                }
                let radio = self.settings.active_radio;
                let (tries, b_unanswered) =
                    self.vfo_b_locks.get_mut(&radio).map_or((0, false), |p| {
                        p.tries = p.tries.saturating_add(1);
                        (p.tries, p.b_unanswered)
                    });
                let no_such = answer == VfoSelect::NoSuch;
                // Where no B select of Nexus's was taken, a radio that will not take A is not
                // locked for ever.
                let gives_up = match self.not_on_a() {
                    // It never left A.
                    None => true,
                    // As if it had not been asked.
                    Some(NotOnA::Unsaid) => no_such || tries >= A_TRIES,
                    // A driver without a VFO select has sent no B either, so one that was never
                    // answered was not taken.
                    Some(NotOnA::B) => no_such && b_unanswered,
                };
                if gives_up {
                    self.set_not_on_a(None);
                    if !b_next {
                        self.no_a_select_to_wait_for();
                    }
                }
            }
        }
    }

    /// The radio is on VFO A as far as can be known, and takes no select. ⛔ Locked all the same until
    /// the split that waits is written: one from before may still stand on the radio.
    fn no_a_select_to_wait_for(&mut self) {
        if let Some(p) = self.vfo_b_locks.get_mut(&self.settings.active_radio) {
            (p.at, p.reads_dial) = (VfoBLock::Left, false);
        }
        self.end_vfo_b_lock_if_done();
    }

    /// May a split go out though the A select ahead of it was not taken? Only where the radio is not
    /// waited for ([`Self::vfo_select_written`]).
    pub fn split_goes_without_vfo_a(&self) -> bool {
        self.not_on_a().is_none() && !self.leaving_b()
    }

    fn leaving_b(&self) -> bool {
        matches!(
            self.vfo_b_lock(),
            Some(VfoBLock::Pressed | VfoBLock::Leaving)
        )
    }

    /// Is the radio still to be put on VFO A: it has not taken the select?
    pub fn vfo_a_is_wanted(&self) -> bool {
        self.leaving_b()
    }

    /// Is the radio on VFO A, as far as it is known to Nexus? What is copied is the VFO selected.
    pub fn vfo_a_is_selected(&self) -> bool {
        self.not_on_a().is_none()
    }

    /// Is an A/B press waiting for the radio loop?
    pub fn vfo_press_waits(&self) -> bool {
        self.vfo_dirty
    }

    /// The radio did not take the A select it is waited for: ask for it again. The radio loop says
    /// when.
    pub fn vfo_a_again(&mut self) {
        // (With a split waiting, that one brings the A select.)
        let owed = self.vfo_b_lock() == Some(VfoBLock::Leaving) && !self.split_on_waits();
        if owed && !self.vfo_dirty {
            self.active_vfo_b = false;
            self.vfo_dirty = true;
        }
    }

    /// The radio loop read the dial, `hz`, after the last VFO select it wrote. It counts when it is
    /// the one judged: in a pass a reading may be left aside for the bird's own dial, which the
    /// loop then writes. `true` when a lock stands: the dial is another VFO's than before.
    pub fn vfo_dial_read(&mut self, hz: u64) -> bool {
        let locked = self.vfo_b_lock().is_some();
        if self.settings.dial_hz().abs_diff(hz) <= super::SPLIT_VFO_READ_TOLERANCE_HZ {
            self.vfo_dial_settled();
        }
        locked
    }

    fn vfo_dial_settled(&mut self) {
        let Some(p) = self
            .vfo_b_locks
            .get_mut(&self.settings.active_radio)
            .filter(|p| p.at == VfoBLock::Left)
        else {
            return;
        };
        p.reads_dial = false;
        self.end_vfo_b_lock_if_done();
    }

    /// The A select is taken, and so is all that had to follow it.
    fn end_vfo_b_lock_if_done(&mut self) {
        if self.vfo_b_press().is_some_and(|p| {
            p.at == VfoBLock::Left && p.split == SplitBehindA::None && !p.reads_dial
        }) {
            self.set_vfo_b_lock(None);
        }
    }

    /// Is a split ON waiting for the radio loop?
    fn split_on_waits(&self) -> bool {
        self.split_dirty && self.split_tx_mhz.is_some()
    }

    fn sat_uplink_waits(&self) -> bool {
        self.split_on_waits() && self.split_is_a_pass_s()
    }

    pub(super) fn is_sat_uplink(&self, tx_mhz: f64) -> bool {
        self.sat_uplink_acked_for((tx_mhz * 1e6).round() as u64)
            .is_some()
    }

    /// The split an A select has to be followed by: the pass's last uplink, else the one asked for,
    /// else one that a bird let go of left behind. None with split off on its way.
    fn split_to_write_again(&self) -> Option<u64> {
        if self.split_dirty && self.split_tx_mhz.is_none() {
            return None;
        }
        let of_the_pass = self.sat_tune.as_ref().map(|st| st.sent);
        of_the_pass
            .filter(|sent| sent.sent && sent.uplink_hz != 0 && self.sat_uplink_acked_hz.is_some())
            .map(|sent| sent.uplink_hz)
            .or_else(|| self.split_tx_mhz.map(|mhz| (mhz * 1e6).round() as u64))
            .or_else(|| {
                self.split_standing
                    .filter(|s| s.rx == crate::dualrx::ReceiverId::Main)
                    .map(|s| s.hz)
            })
    }

    /// Ahead of taking a split request: does a split have to go out behind an A select, written this
    /// tick? An A pressed over a split that stands asks for that one, too.
    ///
    /// `writes_the_tx_vfo`: Nexus's own CI-V. It names the transmitting VFO, whichever is selected,
    /// so B may stay selected there; only an A press moves the split off it. `rig_split`: the FT
    /// screens hold a split of their own there (Split Operation = Rig), and nothing of it is on the
    /// radio yet.
    pub fn split_needs_vfo_a(&self, writes_the_tx_vfo: bool, rig_split: bool) -> bool {
        let press = self.vfo_b_press();
        let again = press.is_some_and(|p| p.split == SplitBehindA::Again);
        if !again && !self.split_on_waits() {
            // B waiting for the radio's word, or an A select on its way, has its own turn.
            return rig_split
                && !writes_the_tx_vfo
                && press.is_none()
                && !self.vfo_dirty
                && !self.split_dirty
                && self.has_to_go_to_a().is_some();
        }
        match self.vfo_dirty.then_some(self.active_vfo_b) {
            Some(false) => press.is_some() || self.has_to_go_to_a().is_some(),
            // Pressed behind the split, it is written, and locks until A. Pressed ahead of it, the
            // split is the later order.
            Some(true) => press.is_some_and(|p| !p.in_pass && !p.after_split),
            None => again || (!writes_the_tx_vfo && self.has_to_go_to_a().is_some()),
        }
    }

    /// Would a split change asked for now have to go out behind an A select? With a key down it then
    /// waits for the key to go up ([`Self::hold_split_changes`]). Not with the split unknown: nothing
    /// is judged then that could be kept.
    pub fn split_change_needs_vfo_a(&self, writes_the_tx_vfo: bool) -> bool {
        !self.split_unknown
            && ((!writes_the_tx_vfo && self.has_to_go_to_a().is_some())
                || (self.split_on_waits() && self.split_needs_vfo_a(writes_the_tx_vfo, false)))
    }

    /// The radio loop writes the A select [`Self::split_needs_vfo_a`] asks for now, and the split
    /// behind it: locked until both are taken. A VFO press still waiting is served by it. B pressed
    /// in a pass keeps its own lock through the pass's corrections: that one ends with A, pressed.
    pub fn split_takes_vfo_a(&mut self) -> SplitFromA {
        if !self.split_on_waits() {
            if let Some(hz) = self.split_to_write_again() {
                self.apply_split_request(Some(hz as f64 / 1e6));
            }
        }
        let split = if self.split_on_waits() {
            SplitBehindA::Asked
        } else {
            SplitBehindA::None
        };
        let how = SplitFromA {
            a_pressed: self.vfo_b_press().is_some_and(|p| p.a_pressed),
            from_b: self.not_on_a() != Some(NotOnA::Unsaid),
        };
        let keeps = !how.a_pressed
            && self.sat_uplink_waits()
            && self
                .vfo_b_press()
                .is_some_and(|p| p.in_pass && p.at == VfoBLock::Sent);
        self.vfo_dirty = false;
        self.active_vfo_b = false;
        if !keeps {
            self.set_vfo_b_lock(Some(VfoBLock::Leaving));
            if let Some(p) = self.vfo_b_locks.get_mut(&self.settings.active_radio) {
                (p.split, p.reads_dial, p.a_pressed) = (split, true, how.a_pressed);
            }
        }
        how
    }

    /// Is the split asked for a satellite pass's own?
    pub fn split_is_a_pass_s(&self) -> bool {
        self.split_tx_mhz.is_some_and(|mhz| self.is_sat_uplink(mhz))
    }

    /// The A select ahead of a split was not taken: nothing of the split goes out, and both are
    /// asked for again ([`Self::vfo_a_again`]).
    pub fn split_waits_for_vfo_a(&mut self) {
        if self.split_tx_mhz.is_some() {
            self.split_dirty = true;
        }
    }

    /// The dial on screen goes into VFO A behind the select, and a split behind that, which is what is
    /// judged: no read is waited for.
    pub fn vfo_a_takes_the_dial(&mut self) {
        self.vfo_dial_settled();
    }

    /// The radio took a dial. The one on screen, behind an A select it took, is VFO A's: as good as
    /// read. Not behind an A press, which asks for the dial VFO A holds.
    pub(super) fn vfo_a_took_the_dial(&mut self, hz: u64) {
        if self.settings.dial_hz() == hz && self.vfo_b_press().is_some_and(|p| !p.a_pressed) {
            self.vfo_dial_settled();
        }
    }

    /// The radio took a split the loop wrote with nothing keyed. Behind an A select it took, that is
    /// the split the lock waited for. One it refuses or does not answer ends nothing: the next
    /// correction, or A pressed again, writes it again.
    pub fn vfo_split_written(&mut self) {
        if let Some(p) = self
            .vfo_b_locks
            .get_mut(&self.settings.active_radio)
            .filter(|p| p.at == VfoBLock::Left && p.split == SplitBehindA::Asked)
        {
            p.split = SplitBehindA::None;
            self.end_vfo_b_lock_if_done();
        }
    }

    /// There is no split to wait for: it went off, or Nexus itself refused it before the wire. The
    /// dial read ends the lock.
    pub fn vfo_split_gone(&mut self) {
        if let Some(p) = self.vfo_b_locks.get_mut(&self.settings.active_radio) {
            p.split = SplitBehindA::None;
        }
        self.end_vfo_b_lock_if_done();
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

    /// A split command put the radio on VFO A, and it was not known to be there: as good as an A
    /// select it took. Its dial is to be read. `true` when that is so. `told`: Hamlib's own note of
    /// the VFO is the radio's, so that it did send the select. If not, a lock that stands goes on, and
    /// with none the dial read says.
    pub fn vfo_split_selected_a(&mut self, told: bool) -> bool {
        match self.not_on_a() {
            None => return false,
            Some(NotOnA::B) if told => self.set_not_on_a(None),
            Some(NotOnA::B) if self.vfo_b_lock().is_some() => return false,
            Some(NotOnA::B) => self.set_not_on_a(Some(NotOnA::Unsaid)),
            // Hamlib sends no A select where it takes the radio to be on A already, so nothing is
            // known of the VFO yet: only the dial is in doubt.
            Some(NotOnA::Unsaid) => {}
        }
        if self.vfo_dirty {
            // A press not written yet keeps its own lock.
            return true;
        }
        if self.vfo_b_lock().is_none() || self.vfo_b_yields_to_a_split() {
            self.set_vfo_b_lock(Some(VfoBLock::Left));
            if let Some(p) = self.vfo_b_locks.get_mut(&self.settings.active_radio) {
                (p.split, p.reads_dial) = (SplitBehindA::None, true);
            }
        }
        true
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
        if !self.active_vfo_b && self.leaving_b() {
            self.set_vfo_b_lock(None);
        }
    }

    /// The lock and what is known of the VFO, for a test's own account.
    #[cfg(any(test, feature = "test-util"))]
    pub fn vfo_lock_for_test(&self) -> String {
        format!("{:?} {:?}", self.not_on_a(), self.vfo_b_press())
    }

    /// What the lock waits for, if it locks now ([`Self::vfo_b_locks_tx`]).
    pub(super) fn vfo_lock_why(&self) -> Option<VfoLockWhy> {
        if !self.vfo_b_locks_tx() {
            return None;
        }
        Some(match self.vfo_b_press() {
            None => VfoLockWhy::Split,
            Some(p) => match p.at {
                VfoBLock::Sent | VfoBLock::BehindUplink => VfoLockWhy::B,
                VfoBLock::Pressed if !p.a_pressed => VfoLockWhy::B,
                VfoBLock::Left if p.split != SplitBehindA::None => VfoLockWhy::Split,
                VfoBLock::Pressed | VfoBLock::Leaving | VfoBLock::Left => VfoLockWhy::A,
            },
        })
    }

    /// Does a B press lock transmit now (the module header)?
    pub(super) fn vfo_b_locks_tx(&self) -> bool {
        match self.vfo_b_lock() {
            // A split asked for with the radio on B, or not known to be on A: until it is written
            // behind A. An over in flight goes on where it is.
            None => {
                self.has_to_go_to_a().is_some()
                    && self.split_on_waits()
                    && self.tx_split_confirmed_hz.is_none()
                    && self.observed_split_held_since.is_none()
            }
            Some(VfoBLock::Pressed) => self.observed_split_held_since.is_none(),
            // The uplink stands, and this link took it.
            Some(VfoBLock::BehindUplink) => {
                self.sat_uplink_acked_hz.is_none() || self.tx_split_confirmed_hz.is_none()
            }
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
        let answer = if took {
            VfoSelect::Taken
        } else {
            VfoSelect::Refused
        };
        e.vfo_select_written(vfo_b, answer);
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
        e.vfo_dial_read(e.settings().dial_hz());
        assert!(!e.tx_allowed(), "A not sent: that dial may be B's");
        write(&mut e, false);
        e.vfo_dial_read(e.settings().dial_hz());
        assert!(!e.tx_allowed(), "A not taken");
        e.request_vfo(false);
        write(&mut e, true);
        assert!(!e.tx_allowed(), "its dial is not read yet");
        e.vfo_dial_read(e.settings().dial_hz());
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
        e.vfo_select_written(b, VfoSelect::Taken);
        assert!(!e.tx_allowed(), "the radio may be on B");
        let a = e.take_vfo_apply().unwrap();
        e.request_vfo(true);
        e.vfo_select_written(a, VfoSelect::Taken);
        e.vfo_dial_read(e.settings().dial_hz());
        assert!(!e.tx_allowed(), "B is pressed");
    }

    #[test]
    fn b_pressed_again_while_a_is_written_counts_from_a_confirmed_b_too() {
        let mut e = engine();
        e.request_vfo(true);
        write(&mut e, true);
        e.vfo_dial_read(e.settings().dial_hz());
        e.vfo_b_confirmed();
        assert!(e.tx_allowed(), "scene");
        e.request_vfo(false);
        let a = e.take_vfo_apply().unwrap();
        e.request_vfo(true);
        e.vfo_select_written(a, VfoSelect::Taken);
        e.vfo_dial_read(e.settings().dial_hz());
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
