//! Split Operation Fake It's memory of the radio's SPLIT, kept BY THE RADIO LOOP FOR THE RADIO IT
//! DRIVES, not with its connection.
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
//! whether there is a CAT link or not. Fake It applies on the FT screens only, so that is where the
//! gate refuses: the slot over and the late start (`slot::apply_tx_dial_shift`, where only refusals
//! come before it), and every other key there, first of all, ahead of a carrier already up
//! (`RadioLoop::split_ready_for_a_non_slot_key`: Tune, PTT, the CW ID, the ATU tune-up, APRS, the
//! voice keyer, the microphones, a Remote's or a LAN client's key). The other screens' keys pass
//! through the same gate, which lets them go there. With no link (a CAT helper that would not
//! start again, a port gone, a radio keyed by VOX or a SignaLink-style interface beside its CAT
//! cable) no read can answer, so it refuses.
//!
//! It used to live on the `Rig`, and every way the loop drops, replaces or bypasses a connection
//! had to remember to carry it: four ways in a row were found that did not, each keying out of
//! VFO B. Here forgetting is the act that has to be written, decided in one place ([`forget_at`])
//! for every change the radio loop makes to the radio's connection, and a place that forgets to
//! forget only refuses until the next read answers.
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
    /// The latest read got an answer. A refusal made while it did not stands on what was last seen,
    /// not on what the radio says now ([`Self::on_only_remembered`]).
    last_read_answered: bool,
}

/// Why a split last seen ON is forgotten, other than a read answering that it is off.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
pub(crate) enum Forget {
    /// The operator reconnected the radio: a saved change to its connection settings, Test CAT's
    /// hold of the serial port for its speed search, or a Test CAT that reopens the connection.
    OperatorReconnect,
    /// Another radio: another rig model, another of the operator's radios, a handoff.
    RadioChange,
}

/// A change the radio loop makes to the radio's connection, as Fake It's memory reads it
/// ([`forget_at`]).
#[derive(Clone, Copy, Debug)]
#[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
pub(crate) enum LinkChange {
    /// Another radio taken over from the one the loop drove (`RadioLoop::reset_for_handoff`).
    Handoff,
    /// Test CAT holds the serial port for its speed search.
    TestCatHold,
    /// The CAT link torn down and opened again, for every reason it was.
    Rebuild(Rebuild),
}

/// Why the radio loop rebuilt the CAT link. More than one can hold at once. The last four are
/// what the link or Nexus did by itself: [`forget_at`] reads none of them, on purpose. They are
/// carried so the decision is handed every cause and its table names each, and so reading one is
/// a change that shows.
#[derive(Clone, Copy, Debug, Default)]
#[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
pub(crate) struct Rebuild {
    /// The link is rebuilt to the radio it served: the same rig model, and the same one of the
    /// operator's radios.
    pub(crate) same_radio: bool,
    /// The operator saved a change to the radio's connection settings.
    pub(crate) settings_changed: bool,
    /// The operator pressed Test CAT, which reopens the connection.
    pub(crate) test_cat: bool,
    /// The link Test CAT's hold let go of is opened again.
    #[allow(dead_code)] // never read by the decision: see the struct's doc
    pub(crate) after_test_cat_hold: bool,
    /// The CAT helper (rigctld) stopped.
    #[allow(dead_code)] // never read by the decision: see the struct's doc
    pub(crate) helper_died: bool,
    /// The link stayed silent, or an open opened no link, and is asked again.
    #[allow(dead_code)] // never read by the decision: see the struct's doc
    pub(crate) silent_link: bool,
    /// One of Nexus's own listeners moved into or out of the link's way
    /// (`Transport::own_listener_moved`): the CAT broker starting or stopping on this radio's
    /// port, a clash at its NET rigctl address from another radio's settings (another radio's CAT
    /// daemon there), or Nexus's own TCI server starting or stopping where its TCI client dials.
    /// Not a saved change to the radio's connection.
    #[allow(dead_code)] // never read by the decision: see the struct's doc
    pub(crate) own_listener_moved: bool,
}

/// ⛔ WHETHER A CHANGE TO THE RADIO'S CONNECTION FORGETS A SPLIT LAST SEEN ON, and why: places 2
/// and 3 of [`FakeItSplit::store`], decided here and nowhere else. Another radio and the operator
/// reconnecting this one forget it. Nothing the link or Nexus does by itself does: a CAT helper
/// that stopped, a silent link, an open that opened no link, one of Nexus's own listeners (the CAT
/// broker, another radio's CAT daemon, its TCI server) moving into or out of the link's way,
/// reopened to the same radio with the same settings, keeps refusing until a read answers off.
/// The rebuild after a Test CAT hold forgets nothing more: the hold already did.
#[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
pub(crate) fn forget_at(change: LinkChange) -> Option<Forget> {
    match change {
        LinkChange::Handoff => Some(Forget::RadioChange),
        LinkChange::TestCatHold => Some(Forget::OperatorReconnect),
        LinkChange::Rebuild(Rebuild {
            same_radio,
            settings_changed,
            test_cat,
            after_test_cat_hold: _,
            helper_died: _,
            silent_link: _,
            own_listener_moved: _,
        }) => {
            if !same_radio {
                Some(Forget::RadioChange)
            } else if settings_changed || test_cat {
                Some(Forget::OperatorReconnect)
            } else {
                None
            }
        }
    }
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
    /// opened no link, one of Nexus's own listeners moving into or out of the link's way (the CAT
    /// broker, another radio's CAT daemon, its TCI server).
    fn store(&mut self, on: bool) {
        self.on = on;
        if !on {
            self.unanswered = false;
        }
    }

    /// The radio loop changed the radio's connection: forget a split last seen ON if [`forget_at`]
    /// says this change does.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn link_changed(&mut self, change: LinkChange) {
        if let Some(why) = forget_at(change) {
            self.forget(why);
        }
    }

    /// Forget a split last seen ON for `why`: places 2 and 3 of [`Self::store`].
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    fn forget(&mut self, why: Forget) {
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
        let read = rig.fake_it_read_split(self.on);
        self.last_read_answered = matches!(read, SplitRead::Answered(_));
        match read {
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

    /// Whether a split seen ON stands only on what was last seen: the latest read (the one a refused
    /// key just made) got no answer or was not sent (no link, a link that cannot report split).
    /// The radio is then not reporting its SPLIT on now, and turning it off on the radio does not
    /// end the refusal until a read can answer: the operator is pointed at the CAT connection.
    pub(crate) fn on_only_remembered(&self) -> bool {
        self.on && !self.last_read_answered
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

#[cfg(test)]
mod tests {
    use super::*;

    /// ⛔ THE FORGET TABLE ([`forget_at`]): every change the radio loop makes to the connection, and
    /// what it does to a split last seen ON. A CAT helper that stopped, a silent link, or one of
    /// Nexus's own listeners moving into or out of the link's way, with nothing else changed,
    /// forgets nothing, whatever the operator would rather: only a read that answers off ends that
    /// refusal.
    #[test]
    fn only_another_radio_or_the_operator_reconnecting_forgets_a_split_seen_on() {
        let same = Rebuild {
            same_radio: true,
            ..Rebuild::default()
        };
        let other = Rebuild {
            same_radio: false,
            ..Rebuild::default()
        };
        use Forget::{OperatorReconnect as Reconnect, RadioChange as Radio};
        let table: [(&str, LinkChange, Option<Forget>); 17] = [
            (
                "CAT helper died",
                LinkChange::Rebuild(Rebuild {
                    helper_died: true,
                    ..same
                }),
                None,
            ),
            (
                "silent link",
                LinkChange::Rebuild(Rebuild {
                    silent_link: true,
                    ..same
                }),
                None,
            ),
            (
                "helper died and silent link",
                LinkChange::Rebuild(Rebuild {
                    helper_died: true,
                    silent_link: true,
                    ..same
                }),
                None,
            ),
            (
                "one of Nexus's own listeners moved into or out of the link's way",
                LinkChange::Rebuild(Rebuild {
                    own_listener_moved: true,
                    ..same
                }),
                None,
            ),
            (
                "rebuild after the Test CAT hold",
                LinkChange::Rebuild(Rebuild {
                    after_test_cat_hold: true,
                    ..same
                }),
                None,
            ),
            (
                "saved connection change",
                LinkChange::Rebuild(Rebuild {
                    settings_changed: true,
                    ..same
                }),
                Some(Reconnect),
            ),
            (
                "Test CAT reopen",
                LinkChange::Rebuild(Rebuild {
                    test_cat: true,
                    ..same
                }),
                Some(Reconnect),
            ),
            (
                "Test CAT on a silent link",
                LinkChange::Rebuild(Rebuild {
                    test_cat: true,
                    silent_link: true,
                    ..same
                }),
                Some(Reconnect),
            ),
            (
                "saved change while the helper died",
                LinkChange::Rebuild(Rebuild {
                    settings_changed: true,
                    helper_died: true,
                    ..same
                }),
                Some(Reconnect),
            ),
            (
                "Test CAT as the CAT broker moved",
                LinkChange::Rebuild(Rebuild {
                    test_cat: true,
                    own_listener_moved: true,
                    ..same
                }),
                Some(Reconnect),
            ),
            ("Test CAT hold", LinkChange::TestCatHold, Some(Reconnect)),
            (
                "another model or radio",
                LinkChange::Rebuild(other),
                Some(Radio),
            ),
            (
                "another radio, helper died",
                LinkChange::Rebuild(Rebuild {
                    helper_died: true,
                    ..other
                }),
                Some(Radio),
            ),
            (
                "another radio, silent link",
                LinkChange::Rebuild(Rebuild {
                    silent_link: true,
                    ..other
                }),
                Some(Radio),
            ),
            (
                "another radio, saved change",
                LinkChange::Rebuild(Rebuild {
                    settings_changed: true,
                    ..other
                }),
                Some(Radio),
            ),
            (
                "another radio as the CAT broker moved",
                LinkChange::Rebuild(Rebuild {
                    own_listener_moved: true,
                    ..other
                }),
                Some(Radio),
            ),
            ("handoff", LinkChange::Handoff, Some(Radio)),
        ];
        for (name, change, want) in table {
            assert_eq!(forget_at(change), want, "{name}");
            // …and through the radio loop's door, on a split seen ON.
            let mut split = FakeItSplit {
                on: true,
                ..FakeItSplit::default()
            };
            split.link_changed(change);
            assert_eq!(split.on, want.is_none(), "{name}: still seen on");
        }
    }
}
