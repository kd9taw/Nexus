//! Split Operation Fake It's memory of the radio's SPLIT, kept WITH THE RADIO, not with its
//! connection.
//!
//! Fake It transmits from the one VFO, so a radio whose SPLIT is on transmits from its VFO B
//! instead: on 10 m from a 12 m session. As WSJT-X 3.0.2 stops TX on a split it reads on
//! ("Emulated split mode requires rig to be in simplex mode",
//! `Transceiver/EmulateSplitTransceiver.cpp:50-53`), Fake It reads the radio's split
//! ([`Rig::fake_it_read_split`]) and keys nothing while it is on. It writes nothing about split.
//!
//! ⛔ A SPLIT LAST SEEN ON REFUSES EVERY KEY UNTIL A READ ANSWERS THAT IT IS OFF, WHATEVER THE
//! LINK. The radio loop owns one [`FakeItSplit`] for the radio it drives (`RadioLoop`), outside
//! every `Rig`, and each Fake It key gate asks it before anything that could let the key go,
//! whether there is a CAT link or not: the slot over and the late start
//! (`slot::apply_tx_dial_shift`, where only refusals come before it), and every other key, first
//! of all, ahead of a carrier already up (`RadioLoop::split_ready_for_a_non_slot_key`: Tune, PTT,
//! CW and the CW ID, the ATU tune-up, APRS, the voice keyer, RTTY, PSK, JTTY, SSTV, the
//! microphones, a Remote's or a LAN client's key). With no link (a CAT helper that would not
//! start again, a port gone, a radio keyed by VOX or a SignaLink-style interface beside its CAT
//! cable) no read can answer, so it refuses.
//!
//! It used to live on the `Rig`, and every way the loop drops, replaces or bypasses a connection
//! had to remember to carry it: four ways in a row were found that did not, each keying out of
//! VFO B. Here forgetting is the act that has to be written, at exactly three places, and a place
//! that forgets to forget only refuses until the next read answers.
//!
//! Fake It's other rules are the reader's, on `Rig`: when a split read that does not answer is
//! taken as off and not asked again on that connection (`Rig::split_unreadable`, as WSJT-X's
//! `split_query_works_ = false`), which cannot key while ON is stored here, because this is asked
//! first.

use crate::rig::{Rig, SplitRead};

/// What Fake It last saw of the radio's split, for the radio the loop drives.
#[derive(Debug, Default)]
pub struct FakeItSplit {
    /// The radio's split was last seen ON: every Fake It key is refused. Written only by
    /// [`Self::store`].
    on: bool,
    /// The last read got no answer while the split was last seen on: the radio loop asks once a
    /// receive period, not on every poll (`RadioLoop::split_off_due`), so the link stays free for
    /// the dial poll and the keys.
    unanswered: bool,
    /// How many split reads Fake It has sent to this radio, at a key or while receiving: the radio
    /// loop counts them against the receive period.
    reads: u64,
}

/// Why a split last seen ON is forgotten, other than a read answering that it is off.
#[derive(Clone, Copy, Debug)]
#[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
pub(crate) enum Forget {
    /// The operator reconnected the radio: a saved change to its connection settings, Test CAT's
    /// hold of the serial port for its speed search, or a Test CAT that reopens the connection.
    OperatorReconnect,
    /// Another radio: another rig model, another of the operator's radios, a handoff.
    RadioChange,
}

impl FakeItSplit {
    /// Whether the radio's split was last seen ON.
    #[cfg(all(test, feature = "device"))] // the radio loop's tests (service.rs, device)
    pub(crate) fn seen_on(&self) -> bool {
        self.on
    }

    /// Whether the last read got no answer while the split was last seen on.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn unanswered(&self) -> bool {
        self.unanswered
    }

    /// How many split reads Fake It has sent to this radio.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn reads(&self) -> u64 {
        self.reads
    }

    /// ⛔ THE ONE WRITER OF [`Self::on`]. A split seen ON is cleared in exactly three places, and
    /// nothing else may clear it:
    /// 1. a split read that answers OFF ([`Self::read`]);
    /// 2. the operator reconnecting the radio ([`Forget::OperatorReconnect`]): a saved change to
    ///    its connection settings or a Test CAT that reopens it (the radio loop's rebuild), or Test
    ///    CAT's hold of the serial port;
    /// 3. a change of radio ([`Forget::RadioChange`]): another rig model or another of the
    ///    operator's radios (the rebuild), a handoff (`RadioLoop::reset_for_handoff`).
    ///
    /// No drop, reopen or loss of the connection forgets it: a command that fails or times out, a
    /// connection closed or reset, a CAT helper that died, a silent link reopened, an open that
    /// opened no link.
    fn store(&mut self, on: bool) {
        self.on = on;
        if !on {
            self.unanswered = false;
        }
    }

    /// Forget a split last seen ON for `why`: places 2 and 3 of [`Self::store`].
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn forget(&mut self, why: Forget) {
        if self.on {
            tempo_core::applog::info(
                "tx",
                &format!(
                    "Split Operation Fake It: the radio's split last seen on is forgotten ({})",
                    match why {
                        Forget::OperatorReconnect => "the radio reconnected by the operator",
                        Forget::RadioChange => "another radio",
                    }
                ),
            );
        }
        self.store(false);
    }

    /// Read the radio's split now ([`Rig::fake_it_read_split`]) and keep what it answers. A read
    /// that gets no answer, or is not sent (no link, keyed, a link that cannot report split),
    /// leaves the split as last seen. `true` when it is now seen ON.
    pub(crate) fn read(&mut self, rig: &mut Rig) -> bool {
        match rig.fake_it_read_split(self.on) {
            SplitRead::Answered(on) => {
                self.reads += 1;
                self.unanswered = false;
                // Place 1 of three: a read that answers off.
                self.store(on);
            }
            SplitRead::NoAnswer => {
                self.reads += 1;
                self.unanswered = self.on;
            }
            SplitRead::NotAsked => {}
        }
        self.on
    }

    /// ⛔ THE FAKE IT KEY GATE'S FIRST QUESTION: whether a split last seen ON refuses this key.
    /// Asked before anything about the link. While it is ON, the key reads the split once more, and
    /// only a read that answers OFF lets it go; no link, no answer or a read not sent refuses.
    pub(crate) fn refuses_while_on(&mut self, rig: &mut Rig) -> bool {
        self.on && self.read(rig)
    }

    /// Whether Fake It refuses a key now, on the digital screens: a split last seen ON
    /// ([`Self::refuses_while_on`]); otherwise the split is read, unless it is settled off on this
    /// connection ([`Rig::split_off_confirmed`]: a read answered off, or the link could not report
    /// it), and refused if it reads on.
    pub(crate) fn refuses_key(&mut self, rig: &mut Rig) -> bool {
        if self.on {
            return self.refuses_while_on(rig);
        }
        if rig.split_off_confirmed {
            return false;
        }
        self.read(rig)
    }
}
