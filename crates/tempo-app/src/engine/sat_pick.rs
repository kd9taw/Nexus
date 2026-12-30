//! ⭐ A BIRD PICKED WHILE THE RADIO TRANSMITS WAITS FOR THE KEY TO GO UP.
//!
//! A pick is a dial, a mode, a tone and an uplink split. Made during an over it used to go out at
//! once: under a held PTT, a CW message or the radio's own microphone the split and its frequency
//! were written into the transmitting radio, and the rest of the over went out on the other bird's
//! uplink; and on another band Nexus's own over was cut with nothing said.
//!
//! Now nothing of it is sent, the over goes on where it is, and Doppler goes on steering the bird
//! being worked. The pick is made, whole and in its usual order, when the radio loop next begins a
//! step with nothing keyed ([`Engine::hold_sat_picks`]), ahead of any new key
//! (`RadioLoop::owns_the_radio`); from there on the locks of any pick apply.
//!
//! * ⛔ It never comes out by surprise: one that waited while the radio loop stood still, or while the
//!   CAT link was down, is dropped, and the screen says so. One that waits out a long over is made.
//! * The newest wins: another pick replaces the one waiting. Letting the bird go, a retune made in
//!   Nexus and a change of radio drop it.
//! * A tune the app makes by itself does not (a section entry, a change of mode, SSTV's and JS8's
//!   own frequencies, the APRS screen opening): a bird waiting owns the dial as a bird held does.
//! * ⛔ Only a key Nexus can see holds it: its own, and one at the radio where the radio reports it
//!   (its PTT read, or the uplink read back as its dial). A microphone on a radio keyed by RTS or
//!   DTR, or with no PTT read, is not seen, and one just keyed is not seen until the next read.
//! * Behind a CW message, and an over under VOX, the radio unkeys itself: the pick waits out a hang time
//!   of a second, and longer where the radio reads as transmitting. A longer hang on a radio that does
//!   not say so is not seen.

use super::*;

/// A transponder as the operator picked it, with what the catalogue says of it.
#[derive(Debug)]
pub struct SatPick {
    /// "BIRD|description".
    pub label: String,
    /// The row in the list the operator picked from.
    pub index: usize,
    pub transponder: tempo_core::doppler::Transponder,
    /// [`Engine::set_sat_alt_uplinks`].
    pub alt_uplinks: Vec<u64>,
    /// [`Engine::set_sat_single_channel_fm`].
    pub single_channel_fm: bool,
    /// [`Engine::set_sat_uplink_cw`].
    pub uplink_cw: bool,
    /// [`Engine::set_sat_uplink_sideband`].
    pub uplink_sideband: Option<tempo_core::doppler::DownlinkClass>,
    /// [`Engine::set_sat_receive_only`].
    pub receive_only: bool,
    pub class: tempo_core::doppler::DownlinkClass,
    /// The receiver the screen showed ([`Engine::retune_from_a_screen`]).
    pub seen: Option<String>,
}

/// How long the radio loop may stand still before a pick that waits is dropped rather than made.
const LOOP_STOOD_STILL_MS: u64 = 5_000;
const LOOP_STOOD_STILL: &str =
    "Nexus lost touch with the radio while it waited. Pick it again if you still want it.";
/// The same for a CAT link that went down.
pub const CAT_WENT_DOWN: &str =
    "the radio stopped answering while it waited. Pick it again if you still want it.";

impl SatPick {
    fn bird(&self) -> &str {
        bird_of(&self.label)
    }
}

pub(super) fn bird_of(label: &str) -> &str {
    label.split('|').next().unwrap_or("").trim()
}

impl Engine {
    /// The operator picked a transponder: hold it and tune to it, now, or when the radio stops
    /// transmitting. A bird no radio here can receive is refused either way.
    pub fn pick_sat(&mut self, pick: SatPick, now_ms: u64) -> Result<(), String> {
        self.sat_hold_refusal(&pick.transponder)?;
        if self.sat_picks_held.is_some() && self.radio_is_keyed() {
            tempo_core::applog::info(
                "sat",
                &format!("{} waits until transmitting stops", pick.label),
            );
            self.sat_pick_waiting = Some(pick);
            return Ok(());
        }
        self.make_sat_pick(pick, now_ms)
    }

    /// The pick itself. The transponder first: it clears what the outgoing one's catalogue said.
    fn make_sat_pick(&mut self, pick: SatPick, now_ms: u64) -> Result<(), String> {
        let seen = self.retune_from_a_screen(pick.seen.as_deref());
        self.hold_sat_transponder((pick.label, pick.index, pick.transponder))?;
        self.set_sat_alt_uplinks(pick.alt_uplinks);
        self.set_sat_single_channel_fm(pick.single_channel_fm);
        self.set_sat_uplink_cw(pick.uplink_cw);
        self.set_sat_uplink_sideband(pick.uplink_sideband);
        self.set_sat_receive_only(pick.receive_only);
        self.sat_tune_nominal(pick.class, now_ms);
        self.retune_seen_on(seen);
        Ok(())
    }

    /// Is the radio transmitting, as far as Nexus can see? The loop's word at the start of its step,
    /// and what has been keyed since.
    pub(super) fn radio_is_keyed(&self) -> bool {
        self.sat_picks_held == Some(true)
            || self.on_air()
            || self.loop_keyed
            || self.sat_inferred_keyed
            || self.split_inferred_keyed
            || self.cw_sending()
            || self.loop_tx_hold_until.is_some_and(|t| Instant::now() < t)
    }

    /// The radio loop's word as each step begins: `on` while the radio transmits. With it off, a
    /// pick that waited is made, ahead of anything else in that step. Refused only now, it is told
    /// (`radio.sat_pick_refused`): the operator was last told that it waits.
    pub fn hold_sat_picks(&mut self, on: bool, now_ms: u64) {
        self.sat_picks_held = Some(on);
        let told = self.sat_picks_told_ms.replace(now_ms).unwrap_or(now_ms);
        if now_ms.saturating_sub(told) > LOOP_STOOD_STILL_MS {
            self.drop_sat_pick(LOOP_STOOD_STILL);
        }
        if on {
            return;
        }
        if let Some(pick) = self.sat_pick_waiting.take() {
            let label = pick.label.clone();
            if let Err(why) = self.make_sat_pick(pick, now_ms) {
                self.tell_sat_pick_refused(&label, &why);
            }
        }
    }

    /// Drop the pick that waits, if one does, and say `why`.
    pub fn drop_sat_pick(&mut self, why: &str) {
        if let Some(pick) = self.sat_pick_waiting.take() {
            self.tell_sat_pick_refused(&pick.label, why);
        }
    }

    fn tell_sat_pick_refused(&mut self, label: &str, why: &str) {
        tempo_core::applog::info("sat", &format!("{label} not picked: {why}"));
        let told = format!("{}: {why}", label.replacen('|', " ", 1));
        self.sat_pick_refused = (self.sat_pick_refused.0.wrapping_add(1), Some(told));
    }

    /// The pick waiting for the radio to stop transmitting.
    pub fn sat_pick_waiting(&self) -> Option<&SatPick> {
        self.sat_pick_waiting.as_ref()
    }

    /// Does a tune the app makes by itself (a section entry, a change of mode, SSTV's or JS8's own
    /// frequency) leave the dial where it is: a bird is held, or waits to be?
    pub(crate) fn a_bird_owns_the_dial(&self) -> bool {
        self.sat_dial_owner.is_some() || self.sat_pick_waiting.is_some()
    }

    /// Does the pick that waits name another row of `bird` than `index`? The automatic pick stands
    /// down for it, as for a pass being worked ([`Engine::sat_row_pinned_against`]).
    pub fn sat_waits_on_another_row(&self, bird: &str, index: usize) -> bool {
        self.sat_pick_waiting
            .as_ref()
            .is_some_and(|p| p.bird() == bird.trim() && p.index != index)
    }

    /// Is `bird` picked and waiting, with another one held? The pass being tracked is then not the
    /// held bird's, and its Doppler must not steer it.
    pub fn sat_waits_for(&self, bird: &str) -> bool {
        self.sat_pick_waiting
            .as_ref()
            .is_some_and(|p| p.bird() == bird.trim())
            && self
                .sat_tune
                .as_ref()
                .is_some_and(|st| bird_of(&st.label) != bird.trim())
    }

    /// `bird` has set: hand the dial back. Another bird waiting is the next pass's, and stays.
    pub fn end_sat_pass(&mut self, bird: &str) {
        let next = self
            .sat_pick_waiting
            .take()
            .filter(|p| p.bird() != bird.trim());
        self.set_sat_transponder(None);
        self.sat_pick_waiting = next;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempo_core::doppler::Transponder;

    fn iss() -> Transponder {
        Transponder::channel(144_490_000, 145_800_000)
    }

    fn worked_in_a_pass() -> Engine {
        let mut e = Engine::new("W9XYZ", "EN37", 0);
        e.set_sat_transponder(Some(("ISS|FM voice".into(), 0, iss())));
        e.set_sat_pass_engaged(true);
        e
    }

    fn held(e: &Engine) -> Transponder {
        e.sat_tune.as_ref().expect("held").transponder
    }

    /// The row the pass began on is a bird, a description and a place in the list, not the place
    /// alone.
    #[test]
    fn only_the_same_transponder_keeps_the_frequencies_the_pass_began_with() {
        let moved = Transponder::channel(145_200_000, 145_800_000);
        let so50 = Transponder::channel(145_850_000, 436_795_000);
        // Named the same, on the same row: the list moved under it, and the pass keeps its own.
        let mut e = worked_in_a_pass();
        e.set_sat_transponder(Some(("ISS|FM voice".into(), 0, moved)));
        assert_eq!(held(&e), iss());
        // Another bird, or another transponder of this one, on the same row.
        for (label, tp) in [("SO-50|FM voice", so50), ("ISS|FM voice, region 1", moved)] {
            let mut e = worked_in_a_pass();
            e.set_sat_transponder(Some((label.into(), 0, tp)));
            assert_eq!(held(&e), tp, "{label}");
            // …and it is the one the rest of the pass keeps.
            e.set_sat_transponder(Some((label.into(), 0, iss())));
            assert_eq!(held(&e), tp, "{label}, picked again");
        }
    }

    /// "Work this pass" on another bird picks it, whichever row it is on; run again for the bird being
    /// worked, it does not change the row.
    #[test]
    fn an_automatic_pick_is_kept_from_the_bird_being_worked_and_not_from_another() {
        let e = worked_in_a_pass();
        assert!(e.sat_row_pinned_against("ISS", 1));
        assert!(!e.sat_row_pinned_against("ISS", 0));
        for row in [0, 1] {
            assert!(!e.sat_row_pinned_against("SO-50", row), "row {row}");
        }
    }

    fn pick(e: &mut Engine, label: &str, transponder: Transponder) {
        let pick = SatPick {
            label: label.into(),
            index: 0,
            transponder,
            alt_uplinks: Vec::new(),
            single_channel_fm: false,
            uplink_cw: false,
            uplink_sideband: None,
            receive_only: false,
            class: tempo_core::doppler::DownlinkClass::Fm,
            seen: None,
        };
        e.pick_sat(pick, 1_000).expect("held");
    }

    fn at_the_iss(class: &str) -> Engine {
        let mut e = Engine::new("W9XYZ", "EN37", 0);
        e.set_license_class(class);
        e.set_operating_mode("phone", false);
        e.set_frequency(146.52, "2m", "FM");
        e.settings.ensure_radio_profiles();
        // A radio with rig control: only there does Nexus set an uplink.
        e.settings.rig_model = 1035;
        e.settings.sync_active_from_flat();
        e.confirm_sat_uplink(None, Some(crate::settings::SatVfoMap::ADownBUp));
        pick(&mut e, "ISS|FM voice", iss());
        let up = e.take_split_request().flatten().expect("the uplink asked");
        e.rig_split_applied((up * 1e6).round() as u64);
        assert!(e.tx_allowed(), "scene: on the uplink");
        e
    }

    /// ⭐ A TUNE THE APP MAKES BY ITSELF IS NOT THE OPERATOR'S NEWER CHOICE. With no bird held yet, a
    /// change of mode, SSTV's or JS8's own frequency, JS8's band schedule and the APRS screen opening
    /// each dropped the bird that waited, and nothing said so. It waits on, and the dial stays; the
    /// operator's own tune drops it.
    #[test]
    fn a_first_bird_goes_on_waiting_through_a_tune_the_app_makes() {
        type Act = fn(&mut Engine);
        let schedule: Act = |e| {
            e.settings.js8_band_hop = true;
            e.settings.js8_schedule = vec![crate::settings::Js8Hop {
                mhz: 7.078,
                from_min: 0,
                until_min: 1439,
                description: String::new(),
            }];
            for s in 0..10 {
                e.js8_tick(1_700_000_000_000 + s * 15_000);
            }
        };
        let own: [(&str, Act); 5] = [
            ("mode", |e| e.set_tier(Tier::Ft4)),
            ("sstv", |e| {
                e.sstv_tune_on_open(14.230, "20m", "USB");
            }),
            ("js8", |e| {
                e.settings.js8_last_dial_mhz = 7.095;
                e.settings.js8_return_to_last_dial = true;
                e.js8_enter();
            }),
            ("schedule", schedule),
            ("aprs", |e| e.aprs_open(144.390).expect("opened")),
        ];
        let operators: [(&str, Act); 2] = [
            ("spot", |e| e.set_frequency(14.2, "20m", "USB")),
            ("aprs channel", |e| e.aprs_tune(144.390).expect("tuned")),
        ];
        let mut wrong = Vec::new();
        for ((what, act), waits_on) in own
            .into_iter()
            .map(|a| (a, true))
            .chain(operators.into_iter().map(|a| (a, false)))
        {
            let mut e = Engine::new("W9XYZ", "EN37", 0);
            e.set_frequency(14.074, "20m", "USB");
            if what == "schedule" {
                e.js8_enter();
            }
            let dial = e.settings().dial_hz();
            e.hold_sat_picks(true, 1_000);
            pick(&mut e, "ISS|FM voice", iss());
            assert!(e.sat_pick_waiting().is_some(), "{what}: scene");
            act(&mut e);
            let as_wanted = e.sat_pick_waiting().is_some() == waits_on
                && (e.settings().dial_hz() == dial) == waits_on;
            if !as_wanted {
                wrong.push(what);
            }
            if what == "mode" {
                // Nor does the remote page, which asks for the dial by itself, get one.
                assert!(e.prepare_tier_frequency(Tier::Ft4).is_none());
            }
            if what == "aprs" {
                // Nor does a packet go out from the dial it was left on.
                assert!(e.aprs_off_channel_on_a_pass() || !as_wanted);
            }
        }
        assert!(wrong.is_empty(), "{wrong:?}");
    }

    /// Another radio chosen is the newer choice: the pick is dropped, and does not come back with the
    /// radio it was made on.
    #[test]
    fn another_radio_drops_the_bird_that_waits() {
        let mut e = at_the_iss("extra");
        let (here, other) = (e.settings.active_radio, e.add_radio());
        e.hold_sat_picks(true, 1_000);
        let so50 = Transponder::channel(145_850_000, 436_795_000);
        pick(&mut e, "SO-50|FM voice", so50);
        for radio in [other, here] {
            e.set_active_radio(radio);
            assert!(e.sat_pick_waiting().is_none());
        }
        e.hold_sat_picks(false, 2_000);
        assert_ne!(
            e.sat_tune.as_ref().map(|t| bird_of(&t.label)),
            Some("SO-50")
        );
    }

    /// ⭐ REFUSED ONLY WHEN THE KEY WENT UP: what the radio covers was learned during the over. It was
    /// written in the log and nowhere else, with the bird gone from the screen. It is told, with the
    /// reason, and a bird held stays.
    #[test]
    fn a_waiting_pick_refused_at_key_up_is_told() {
        for held in [None, Some("ISS")] {
            let mut e = at_the_iss("extra");
            if held.is_none() {
                e.set_sat_transponder(None);
            }
            assert_eq!(e.snapshot().radio.sat_pick_refused_tick, 0);
            e.hold_sat_picks(true, 1_000);
            pick(
                &mut e,
                "SO-50|FM voice",
                Transponder::channel(145_850_000, 436_795_000),
            );
            e.rig_rx_ranges = Some(vec![(144_000_000, 148_000_000)]);
            e.hold_sat_picks(false, 2_000);
            e.hold_sat_picks(false, 3_000);
            assert!(e.sat_pick_waiting().is_none());
            assert_eq!(e.sat_tune.as_ref().map(|t| bird_of(&t.label)), held);
            let radio = e.snapshot().radio;
            let why = radio.sat_pick_refused.expect("told");
            assert!(
                why.starts_with("SO-50 FM voice: This radio doesn't cover"),
                "{why}"
            );
            assert_eq!(radio.sat_pick_refused_tick, 1, "once");
        }
    }

    /// ⛔ The uplink of the bird picked is refused at the radio, or by Nexus: the dial is its downlink.
    /// Shut, with the uplink named and not the licence, until the bird is let go or the operator tunes.
    #[test]
    fn a_refused_uplink_is_no_key_on_the_downlink() {
        for tuned in [false, true] {
            let mut e = at_the_iss("technician");
            pick(
                &mut e,
                "NEW|FM voice",
                Transponder::channel(144_350_000, 145_950_000),
            );
            let up = e.take_split_request().flatten().expect("asked");
            e.split_rejected(up);
            assert!(!e.tx_allowed());
            assert_eq!(
                e.other_dial_lock_text().as_deref(),
                Some(SAT_UPLINK_REFUSED_LOCKED)
            );
            assert_eq!(e.refused_dial_words("licence"), REFUSED_SAT_UPLINK_REFUSED);
            let radio = e.snapshot().radio;
            assert!(radio.tx_sat_uplink_missing && !radio.tx_split_unconfirmed);
            if tuned {
                e.set_frequency(146.52, "2m", "FM");
            } else {
                e.set_sat_transponder(None);
            }
            // The old bird's uplink is still on the radio: split off first.
            assert!(!e.tx_allowed());
            assert_eq!(e.take_split_request(), Some(None));
            e.rig_split_cleared();
            assert!(e.tx_allowed(), "tuned {tuned}");
            assert!(!e.snapshot().radio.tx_sat_uplink_missing);
        }
    }

    /// ⛔ PICKED WHILE THE RADIO ANSWERS A DOPPLER STEP OF THE BIRD BEFORE, with the split in doubt: the answer
    /// is that step's, and is not the new bird's uplink. That one was forgotten for it, and the next
    /// key went out on the new downlink. It goes out behind the split off; shut until it is taken.
    #[test]
    fn an_answer_to_the_bird_before_is_not_the_new_one_s_uplink() {
        for taken in [true, false] {
            let mut e = at_the_iss("extra");
            e.rig_split_unknown();
            e.request_split(Some(144.489));
            let step = e.take_split_request().flatten().expect("the step");
            pick(
                &mut e,
                "NEW|FM voice",
                Transponder::channel(144_350_000, 145_950_000),
            );
            if taken {
                e.rig_split_applied((step * 1e6).round() as u64);
            } else {
                e.split_rejected(step);
            }
            assert!(!e.tx_allowed(), "taken {taken}");
            assert_eq!(e.take_split_request(), Some(None), "taken {taken}");
            e.rig_split_cleared();
            assert!(!e.tx_allowed(), "taken {taken}");
            assert_eq!(e.take_split_request(), Some(Some(144.35)), "taken {taken}");
            e.rig_split_applied(144_350_000);
            assert!(e.tx_allowed(), "taken {taken}");
        }
    }

    /// ⛔ Back from another radio with the bird held: shut from the change until the radio takes the uplink,
    /// also between the split off and that.
    #[test]
    fn back_from_another_radio_is_shut_until_the_uplink_is_taken() {
        let mut e = at_the_iss("extra");
        let up = e.standing_split().expect("scene: the uplink stands").0;
        let here = e.settings().active_radio;
        let other = e.add_radio();
        e.set_active_radio(other);
        assert_eq!(e.take_split_request(), Some(None));
        e.rig_split_cleared();
        e.set_active_radio(here);
        assert!(!e.tx_allowed());
        // A Doppler step does not overtake the split off; the uplink goes out as it corrected it.
        e.set_sat_pass_engaged(true);
        e.sat_doppler_tick(6.0, 60_000, false).expect("a step");
        assert_eq!(e.take_split_request(), Some(None));
        e.rig_split_cleared();
        assert!(!e.tx_allowed());
        assert!(e.snapshot().radio.tx_sat_uplink_missing);
        let step = e.take_split_request().flatten().expect("the uplink");
        let step = (step * 1e6).round() as u64;
        assert!(step != up && step.abs_diff(up) < 10_000, "{step} {up}");
        e.rig_split_applied(step);
        assert!(e.tx_allowed());
    }

    /// ⛔ A bird picked with nothing tuned to it (Doppler off) leaves the radio on the old one's
    /// uplink: shut until that is off.
    #[test]
    fn a_bird_nothing_was_tuned_to_does_not_key_on_the_old_one_s_uplink() {
        let mut e = at_the_iss("extra");
        let mut s = e.settings().clone();
        s.sat_doppler_off = true;
        e.apply_settings(s);
        assert!(e.tx_allowed(), "the bird being worked goes on");
        pick(&mut e, "ISS|FM voice", iss());
        assert!(e.tx_allowed(), "picked again, it is no other bird");
        pick(
            &mut e,
            "SO-50|FM voice",
            Transponder::channel(145_850_000, 436_795_000),
        );
        assert!(!e.tx_allowed());
        // Let go, the radio is sent back to its dial.
        let _ = e.take_split_request();
        e.set_sat_transponder(None);
        assert_eq!(e.take_split_request(), Some(None));
        e.rig_split_cleared();
        assert!(e.tx_allowed());
    }
}
