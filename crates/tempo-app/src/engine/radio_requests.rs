//! ⛔ WHAT IS ASKED OF A RADIO GOES TO THAT RADIO, OR TO NONE. An A/B press, RIT, XIT, a DSP switch, a
//! filter width, a scope span: the radio loop sends each on its next poll, and another radio may be
//! in use by then. A press for one radio put the next one on its VFO B, where a key then went out on
//! a frequency nobody had been shown.
//!
//! * Asked of the radio being left and still waiting: dropped at the switch
//!   ([`Engine::drop_radio_requests`]), and the screen no longer shows it as set.
//!   A VOX off alone still goes to the radio being left ([`Engine::take_vox_off_of`]).
//! * Asked of the radio switched to while the loop still has the other one in hand: it waits. The
//!   loop takes a request only while the radio in use is the one it holds.
//! * Remote refuses to switch while one waits. It asks the same list
//!   ([`Engine::radio_request_waits`]).
//!
//! The split, the dial and the mode have rules of their own. The levels (power, gains, AGC) are one
//! value for the station, sent to whichever radio is in use, and are no request in this sense.
//!
//! ⛔ AND A RADIO KEEPS THE XIT AND THE RIT IT WAS LEFT WITH: nothing turns them off. Shown as 0 on the
//! way back, XIT was not in the frequency the licence was judged on, and the next key went out beside
//! it. So what Nexus last sent each radio is kept ([`Clarifiers`]), and stands again when the radio is
//! back in use. Nothing is sent for it.
//!
//! ⭐ "What Nexus last sent" is all there is: no radio is asked for its XIT. One set at the radio's own
//! knob, or before Nexus was started, is not known here, as with a single radio.
//!
//! ⛔ SO A REMEMBERED XIT OPENS NOTHING. The radio may have lost it meanwhile: switched off and on, or
//! cleared at its knob. Until it has taken an XIT again, transmit is judged with the one shown, with
//! none, and with every other one it may have ([`Engine::xit_instead_mhz`]): all must be legal.

use super::Engine;

/// The offsets Nexus last sent one radio.
#[derive(Debug, Clone, Default)]
pub(super) struct Clarifiers {
    /// The Hamlib model it was then: a profile made into another radio starts from nothing.
    model: u32,
    pub(super) rit_hz: i32,
    /// The XIT it last took, 0 for none.
    xit_taken: i32,
    /// Those sent since that it has not answered: it may have any of them.
    pub(super) xit_unanswered: Vec<i32>,
    /// The radio was left with an XIT, and has taken none since.
    xit_remembered: bool,
}

/// What became of an XIT the radio loop wrote.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum XitAnswer {
    /// "OK".
    Taken,
    /// Not sent, or the radio's "no" to the whole of it: its XIT is what it was.
    Refused,
    /// The amount refused, and XIT switched off again.
    RefusedNowOff,
    /// No answer, or only a part of it taken.
    Lost,
}

impl Engine {
    /// The radio in use, for the offset the radio loop is about to send it.
    pub(super) fn clarifiers_sent(&mut self) -> &mut Clarifiers {
        let model = self.settings.rig_model;
        let sent = self
            .clarifiers
            .entry(self.settings.active_radio)
            .or_default();
        if sent.model != model {
            *sent = Clarifiers {
                model,
                ..Clarifiers::default()
            };
        }
        sent
    }

    /// Another radio is in use from here on: its RIT and XIT are the ones it was left with.
    pub(super) fn take_up_clarifiers(&mut self) {
        let model = self.settings.rig_model;
        let left_with = self
            .clarifiers
            .get_mut(&self.settings.active_radio)
            .filter(|c| c.model == model);
        (self.rit_hz, self.xit_hz) = left_with.map_or((0, 0), |c| {
            c.xit_remembered = c.xit_taken != 0 || c.xit_unanswered.iter().any(|&hz| hz != 0);
            let last_sent = c.xit_unanswered.last().copied();
            (c.rit_hz, last_sent.unwrap_or(c.xit_taken))
        });
    }

    /// The radio loop wrote the XIT `hz` to the radio in use, and `answer` came back.
    pub fn xit_written(&mut self, hz: i32, answer: XitAnswer) {
        let sent = self.clarifiers_sent();
        match answer {
            XitAnswer::Taken | XitAnswer::RefusedNowOff => {
                sent.xit_taken = if answer == XitAnswer::Taken { hz } else { 0 };
                sent.xit_unanswered.clear();
                sent.xit_remembered = false;
            }
            XitAnswer::Refused => {
                sent.xit_unanswered.pop();
            }
            XitAnswer::Lost => {}
        }
        if matches!(answer, XitAnswer::Refused | XitAnswer::RefusedNowOff) {
            let has = *sent.xit_unanswered.last().unwrap_or(&sent.xit_taken);
            if !self.xit_dirty {
                self.xit_hz = has;
            }
            let line = format!("The radio did not take XIT {hz:+} Hz. Its XIT is {has} Hz.");
            self.set_cat_status(self.cat_status.0, line);
        }
    }

    /// Was VOX switched off on `radio` just before it was left, and not sent? Asked once, by the
    /// hand-over: a radio left on VOX transmits by itself.
    pub fn take_vox_off_of(&mut self, radio: u32) -> bool {
        self.vox_off_of.take_if(|r| *r == radio).is_some()
    }

    /// How far beside the frequency shown the radio may transmit, in MHz: one for each other XIT it may
    /// have. ⛔ That is the one it took last and those it has not answered since, and none at all where
    /// its XIT is only remembered. Empty when it has taken the one shown since it is in use.
    pub(super) fn xit_instead_mhz(&self) -> Vec<f64> {
        let Some(c) = self
            .clarifiers
            .get(&self.settings.active_radio)
            .filter(|c| c.xit_remembered || !c.xit_unanswered.is_empty())
            .filter(|c| c.model == self.settings.rig_model)
            .filter(|_| self.xit_supported())
        else {
            return Vec::new();
        };
        let none = c.xit_remembered.then_some(&0);
        none.into_iter()
            .chain([&c.xit_taken])
            .chain(&c.xit_unanswered)
            .filter(|&&hz| hz != self.xit_hz)
            .map(|&hz| f64::from(hz - self.xit_hz) / 1e6)
            .collect()
    }

    /// Does something asked of the radio in use still wait for the radio loop?
    pub(super) fn radio_request_waits(&self) -> bool {
        self.rit_dirty
            || self.xit_dirty
            || self.vfo_dirty
            || self.pending_func.iter().any(Option::is_some)
            || self.pending_passband.is_some()
            || self.pending_if_shift.is_some()
            || self.pending_notch_pos.is_some()
            || self.pending_contour.is_some()
            || self.pending_atu_tune.is_some()
            || self.pending_atu_bypass.is_some()
            || self.pending_scope_span.is_some()
            || self.pending_yaesu_scope_mode.is_some()
            || self.pending_scope_ref.is_some()
            || self.pending_scope_fixed.is_some()
            || self.tx_bw_request_waits()
            || self.sub_level_waits()
    }

    /// The radio in use is being left: what [`Self::radio_request_waits`] names is dropped.
    pub(super) fn drop_radio_requests(&mut self) {
        if self.radio_request_waits() {
            tempo_core::applog::info(
                "cat",
                "a request for the radio being left had not been sent yet, and was dropped",
            );
        }
        self.rit_dirty = false;
        self.xit_dirty = false;
        let vox_off = super::func_index("vox").is_some_and(|i| self.pending_func[i] == Some(false));
        if vox_off {
            self.vox_off_of = Some(self.settings.active_radio);
        }
        self.drop_vfo_press();
        for (asked, shown) in std::mem::take(&mut self.pending_func)
            .into_iter()
            .zip(&mut self.rig_funcs)
        {
            if asked.is_some() {
                *shown = None; // what was asked for, not what a radio has
            }
        }
        if self.pending_passband.take().is_some() {
            self.rig_passband = None;
        }
        if self.pending_if_shift.take().is_some() {
            self.rig_if_shift_hz = None;
        }
        self.forget_rig_notch_pos();
        self.pending_contour = None;
        self.pending_atu_tune = None;
        self.pending_atu_bypass = None;
        self.pending_scope_span = None;
        self.pending_yaesu_scope_mode = None;
        self.pending_scope_ref = None;
        self.pending_scope_fixed = None;
        self.drop_sub_levels();
        // Its transmit bandwidths go with the pick: the next radio says its own.
        self.clear_rig_cat_extras();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Two radios with everything to ask of them, the first in use.
    fn two_radios(model: u32) -> (Engine, u32) {
        let mut e = Engine::new("W9XYZ", "EN37", 0);
        e.settings.ensure_radio_profiles();
        e.settings.rig_model = model;
        e.settings.sync_active_from_flat();
        let other = e.add_radio();
        e.set_active_radio(other);
        e.settings.rig_model = 3073; // IC-7300
        e.settings.sync_active_from_flat();
        e.set_active_radio(0);
        e.set_license_class("general");
        e.set_operating_mode("phone", true);
        e.set_frequency(14.250, "20m", "USB");
        (e, other)
    }

    type Ask = (&'static str, fn(&mut Engine));

    /// Every request the loop takes on a poll.
    const ASKS: [Ask; 17] = [
        ("RIT", |e| e.request_rit(100)),
        ("XIT", |e| e.request_xit(100)),
        ("VFO", |e| e.request_vfo(true)),
        ("swap", |e| e.request_swap_vfo()),
        ("NB", |e| e.request_rig_func("nb", true)),
        ("VOX", |e| e.request_rig_func("vox", true)),
        ("width", |e| e.request_filter_width(1_800)),
        ("IF shift", |e| {
            e.observe_rig_if_shift_range(Some(crate::dto::IfShiftRange {
                min_hz: -1_200,
                max_hz: 1_200,
                step_hz: 20,
            }));
            assert!(e.request_if_shift(400));
        }),
        ("notch position", |e| {
            e.observe_rig_notch_pos(0.5);
            assert!(e.request_notch_pos(0.25));
        }),
        ("contour", |e| {
            e.observe_rig_contour_caps(Some(crate::dto::ContourCaps {
                freq_range: Some(crate::dto::ContourRange {
                    min: 10,
                    max: 3_200,
                    step: 1,
                }),
                level_range: None,
            }));
            assert!(e.request_contour_on(true));
        }),
        ("tuner out", |e| {
            e.pending_atu_bypass = Some(super::super::now_unix_secs())
        }),
        ("scope span", |e| e.request_scope_span(25_000)),
        ("scope ref", |e| e.request_scope_ref(-10)),
        ("scope fixed", |e| e.request_scope_fixed(true)),
        ("Yaesu scope", |e| e.request_yaesu_scope_mode(4)),
        ("TX bandwidth", |e| {
            e.observe_rig_tx_bw(&["WIDE", "NAR"], Some(0));
            e.set_tx_bw("NAR").expect("offered");
        }),
        ("Sub AF", |e| {
            assert!(e.take_sub_level_requests(true).is_empty());
            e.request_sub_level(super::super::sub_controls::SubLevel::Af, 0.5)
                .expect("offered");
        }),
    ];

    /// ⭐ REMOTE'S RULE AND THE LOCAL ONE ARE ONE LIST. Remote does not switch while a request waits;
    /// here the switch drops it, and it reaches neither the next radio nor, later, its own.
    #[test]
    fn a_request_that_holds_remote_up_is_dropped_by_the_switch_here() {
        for (name, ask) in ASKS {
            let (mut e, other) = two_radios(3078); // IC-7610: it has a Sub
            assert!(!e.radio_request_waits(), "{name}: scene");
            ask(&mut e);
            assert!(e.radio_request_waits(), "{name}: Remote would switch");
            e.set_active_radio(other);
            assert!(!e.radio_request_waits(), "{name}: waits for the next radio");
            e.set_active_radio(0);
            assert!(!e.radio_request_waits(), "{name}: came back");
            assert!(e.tx_allowed(), "{name}: a press nobody sent locks nothing");
        }
    }

    /// #768: where one radio's notch knob stands says nothing about the next radio's. The switch
    /// forgets it, so nothing is shown and nothing can be asked for until that radio has answered.
    #[test]
    fn a_notch_position_is_not_carried_to_the_next_radio() {
        let (mut e, other) = two_radios(3078);
        assert!(!e.request_notch_pos(0.25), "not reported yet");
        e.observe_rig_notch_pos(0.5);
        assert_eq!(e.snapshot().radio.notch_pos, Some(0.5));
        e.set_active_radio(other);
        assert_eq!(e.snapshot().radio.notch_pos, None);
        assert!(!e.request_notch_pos(0.25));
        assert_eq!(e.take_notch_pos_request(), None);
    }

    /// What was asked for and not sent is not shown as set.
    #[test]
    fn a_dropped_switch_is_not_shown_as_on() {
        let (mut e, other) = two_radios(1042);
        e.observe_rig_funcs([Some(false); 7]);
        e.request_rig_func("nb", true);
        e.request_filter_width(1_800);
        e.set_active_radio(other);
        let r = e.snapshot().radio;
        assert_eq!((r.nb, r.nr), (None, Some(false)));
        assert_eq!(r.filter_width_hz, None);
        assert_eq!(r.active_vfo, "A");
    }

    /// ⛔ A switch clicked in Nexus is not turned back by a reading the radio gave before it was sent
    /// the click: only the one it is asked for. Once sent, what the radio says counts.
    #[test]
    fn a_switch_just_clicked_is_not_turned_back_by_an_older_reading() {
        let (mut e, _) = two_radios(1042);
        e.observe_rig_funcs([Some(false); 7]);
        e.request_rig_func("nb", true);
        let mut read = [Some(false); 7];
        read[1] = Some(true); // NR, pressed at the radio meanwhile
        e.observe_rig_funcs(read);
        let r = e.snapshot().radio;
        assert_eq!((r.nb, r.nr), (Some(true), Some(true)), "before it is sent");
        assert_eq!(e.take_func_requests()[0], Some(true), "it is still sent");
        e.observe_rig_funcs([Some(false); 7]);
        assert_eq!(e.snapshot().radio.nb, Some(false), "the radio's own word");
    }

    fn sent(e: &mut Engine, xit: i32) {
        e.request_xit(xit);
        assert_eq!(e.take_xit_apply(), Some(xit), "scene");
        e.xit_written(xit, XitAnswer::Taken);
    }

    /// ⛔ XIT stays on in a radio that is left. Back on it, it is shown, and the licence is judged with
    /// it at once.
    #[test]
    fn the_licence_is_judged_with_the_xit_a_radio_was_left_with() {
        let (mut e, other) = two_radios(1042);
        e.set_frequency(14.346, "20m", "USB");
        sent(&mut e, 5_000);
        assert!(!e.tx_allowed(), "scene: 14.351");
        e.set_active_radio(other);
        assert_eq!(e.snapshot().radio.xit_hz, 0);
        e.set_active_radio(0);
        assert_eq!(e.snapshot().radio.xit_hz, 5_000);
        assert!(!e.tx_allowed(), "it would key on 14.351");
        assert!(!e.radio_request_waits(), "nothing is sent for it");
        sent(&mut e, 0);
        e.set_active_radio(other);
        e.set_active_radio(0);
        assert!(e.tx_allowed(), "turned off, it stays off");
    }

    /// One asked for and never sent is not what the radio has.
    #[test]
    fn an_xit_never_sent_does_not_come_back() {
        let (mut e, other) = two_radios(1042);
        sent(&mut e, 300);
        e.request_xit(900);
        e.set_active_radio(other);
        e.set_active_radio(0);
        assert_eq!(e.snapshot().radio.xit_hz, 300);
    }

    /// Another radio behind the same id has never been sent one.
    #[test]
    fn another_radio_in_the_same_place_starts_from_nothing() {
        let (mut e, other) = two_radios(1042);
        sent(&mut e, 5_000);
        e.set_active_radio(other);
        let p = e.settings.radios.iter_mut().find(|p| p.id == 0);
        p.expect("scene").rig_model = 1037;
        e.set_active_radio(0);
        assert_eq!(e.snapshot().radio.xit_hz, 0, "another model");
        sent(&mut e, 5_000);
        e.set_active_radio(other);
        assert!(e.remove_radio(0));
        assert!(
            !e.clarifiers.contains_key(&0),
            "removed: the id is used again"
        );
    }

    /// The VFO shown is the radio's own, and the swap key starts from it.
    #[test]
    fn each_radio_keeps_its_own_vfo() {
        let (mut e, other) = two_radios(1042);
        e.request_vfo(true);
        assert_eq!(e.take_vfo_apply(), Some(true));
        e.vfo_select_written(true, super::super::vfo_b_lock::VfoSelect::Taken);
        e.observe_rig_vfo(true);
        e.set_active_radio(other);
        assert_eq!(e.snapshot().radio.active_vfo, "A", "nobody pressed B here");
        e.request_swap_vfo();
        assert_eq!(e.take_vfo_apply(), Some(true), "A to B");
        e.vfo_select_written(true, super::super::vfo_b_lock::VfoSelect::Refused);
        e.set_active_radio(0);
        assert_eq!(e.snapshot().radio.active_vfo, "B");
        assert!(!e.tx_allowed(), "it never said that it transmits there");
    }

    /// ⛔ A select the radio has answered is not on its way any more. Taken for unanswered at the
    /// switch, a VFO B the radio said it transmits on was locked again on the way back.
    #[test]
    fn a_select_the_radio_answered_is_not_asked_about_again() {
        let (mut e, other) = two_radios(1042);
        e.request_vfo(true);
        assert_eq!(e.take_vfo_apply(), Some(true));
        e.vfo_select_written(true, super::super::vfo_b_lock::VfoSelect::Taken);
        e.vfo_dial_read(e.settings.dial_hz());
        e.vfo_b_confirmed();
        assert!(e.tx_allowed(), "scene");
        e.set_active_radio(other);
        e.set_active_radio(0);
        assert_eq!(e.snapshot().radio.active_vfo, "B");
        assert!(e.tx_allowed(), "{}", e.vfo_lock_for_test());
    }

    /// B pressed again while the radio was on its way back to A, and not sent: A is still asked for.
    #[test]
    fn a_dropped_b_press_leaves_a_radio_that_took_a_on_a() {
        use super::super::vfo_b_lock::VfoSelect::Taken;
        let (mut e, other) = two_radios(1042);
        for vfo_b in [true, false] {
            e.request_vfo(vfo_b);
            assert_eq!(e.take_vfo_apply(), Some(vfo_b));
            e.vfo_select_written(vfo_b, Taken);
        }
        e.request_vfo(true);
        e.set_active_radio(other);
        e.set_active_radio(0);
        let r = e.snapshot().radio;
        assert_eq!(
            (r.active_vfo.as_str(), r.tx_vfo_b_unconfirmed),
            ("A", false)
        );
        assert!(!e.tx_allowed(), "its dial is not read");
        e.vfo_a_again();
        assert_eq!(e.take_vfo_apply(), Some(false));
        e.vfo_select_written(false, Taken);
        e.vfo_dial_read(e.settings.dial_hz());
        assert!(e.tx_allowed(), "{}", e.vfo_lock_for_test());
    }

    /// ⛔ B is on its way to the radio, and is pressed again: the second press is dropped with the
    /// switch, and the lock of the first stays.
    #[test]
    fn a_dropped_b_press_does_not_unlock_the_one_on_its_way() {
        for on_its_way in [false, true] {
            let (mut e, other) = two_radios(1042);
            e.request_vfo(true);
            if on_its_way {
                assert_eq!(e.take_vfo_apply(), Some(true));
                e.request_vfo(true);
            }
            e.set_active_radio(other);
            e.set_active_radio(0);
            assert_eq!(e.tx_allowed(), !on_its_way);
            let shown = if on_its_way { "B" } else { "A" };
            assert_eq!(e.snapshot().radio.active_vfo, shown);
        }
    }
}
