//! FreeDV inside Nexus as Phone's mode: what the operator picks. The received sound goes past the
//! engine ([`crate::freedv_native`]); the operator's voice is `engine/freedv_tx.rs`.
//!
//! ⛔ While it is the mode two things key the radio: Tune, and the operator's PTT through FreeDV's
//! modem (`engine/freedv_tx.rs`), for which the radio is in DATA. Nothing else does
//! ([`Engine::freedv_tx_refusal`]): it would send plain voice. What is on the air at the pick ends. A
//! release and every stop are never asked about it. A build that cannot transmit FreeDV has Tune alone
//! and leaves the radio on USB.
//!
//! While it is the mode the radio is on USB, on every band, by the same transient pick a press on
//! USB makes ([`Engine::request_sideband_override`]), so the licence rules and the radio both see
//! what is really set. Any other pick of a mode ends it, and so does a tune to where the radio is
//! put in FM. A change of band or radio does not.

use super::{DialResidency, Engine, Readback, TxFreqVerdict, TxOwner};
use crate::bandplan::{
    freedv_band_plan, freedv_channel_there, is_us_callsign, phone_is_lsb, FreedvChannelThere,
};
use crate::freedv_native::{FreedvChannelDto, FreedvChannelLock, FreedvTxRefusal};
use crate::privileges::phone_home;
use crate::settings::{LicenseClass, OperatingMode};

/// The squelch may be set between these, in dB.
const SQUELCH_DB: std::ops::RangeInclusive<f32> = -5.0..=15.0;

impl Engine {
    /// For the receive thread and whoever starts it.
    pub fn freedv_link(&self) -> std::sync::Arc<crate::freedv_native::Link> {
        self.freedv_native.clone()
    }

    /// FreeDV on as Phone's mode, or off, back to the band's own sideband.
    pub fn select_freedv(&mut self, on: bool) {
        if on == self.freedv_native.selected() {
            return;
        }
        if on {
            self.request_sideband_override(Some("USB"));
            self.end_split_for_radev2();
            // An FM channel's hold is stronger than a pick (`rig_mode_effective`).
            self.fm_channel = false;
            self.fm_channel_kept = false;
            self.freedv_native.select(true);
            self.dial_is_radev2s_and_phones();
            self.end_keys_for_freedv();
            self.freedv_tick();
        } else {
            self.request_sideband_override(None);
        }
    }

    /// `None`, or a level that is no number: off.
    pub fn set_freedv_squelch(&mut self, db: Option<f32>) {
        let db = db
            .filter(|d| d.is_finite())
            .map(|d| d.clamp(*SQUELCH_DB.start(), *SQUELCH_DB.end()));
        self.freedv_native.change(|w| w.squelch_db = db);
    }

    /// The speaker plays the band as it is, not the voice in it.
    pub fn set_freedv_hear_band(&mut self, band: bool) {
        self.freedv_native.change(|w| w.hear_band = band);
    }

    /// Try again after FreeDV's program gave up.
    pub fn start_freedv_again(&mut self) {
        self.freedv_native.ask_to_start_again();
    }

    /// Why nothing but Tune may key the radio, while FreeDV is the mode of the Phone section. A term
    /// of [`Engine::tx_allowed`], so every way of keying asks it, at the press and on every tick; the
    /// operator's own PTT over alone is judged without it ([`Engine::freedv_license_allows`]).
    pub(super) fn freedv_tx_refusal(&self) -> Option<FreedvTxRefusal> {
        (self.settings.operating_mode == OperatingMode::Phone && self.freedv_native.selected())
            .then_some(FreedvTxRefusal::NotYet)
    }

    /// FreeDV is the mode from now: what holds the transmitter ends, so that it does not key again
    /// when FreeDV is left, and so does a voice memory a program had the radio play. Not a Tune.
    pub(super) fn end_keys_for_freedv(&mut self) {
        if self.freedv_tx_refusal().is_none() {
            return;
        }
        // The PTTs by themselves: Tune hides them from the arbiter.
        let held = self.manual_ptt || self.broker_ptt;
        if held || self.tx_owner().is_some_and(|o| o != TxOwner::Tune) {
            self.halt_tx_for_context_change("RADEV2 picked");
        }
        if std::mem::take(&mut self.program_voice_mem_sent) {
            self.voice_mem_halt = true;
        }
    }

    /// ⛔ RADEV2 is picked with a split on: the split ends, as at a QSY. The radio's transmit VFO is still
    /// in plain USB, so PTT would send its own microphone from there and not RADEV2. A split put on later
    /// is put in the dial's mode, DATA. The uplink of a satellite that Nexus steers stays with the pass.
    ///
    /// Not [`Engine::request_split`]: it forgets that the radio is keyed at its own microphone, and the
    /// split off would go into that over. The radio loop sends this one when the radio has stopped, but
    /// only where the radio's dial reads the transmit frequency while it transmits. From a radio that
    /// shows its key only when asked for its PTT, with the dial still on the receive frequency, the split
    /// off goes into that over all the same, as SPLIT off, a typed dial and a change to FT8 do.
    fn end_split_for_radev2(&mut self) {
        let split = self.held_split().unwrap_or(self.split_tx_mhz);
        // One set at the radio, where Nexus reads it.
        let read = matches!(self.observed_split, Some((true, ..))) && !self.observed_on_memory;
        if (split.is_none() && !read) || self.split_uplink_steered() {
            return;
        }
        self.void_split_before_retune();
        self.split_press = None;
        self.split_held = None;
        self.split_tx_mhz = None;
        self.split_tx_on_vfo_a_hz = None;
        self.tx_split_confirmed_hz = None;
        self.split_dirty = true;
    }

    /// The sideband Phone goes to when the pick of one ends with a change of band or radio, to
    /// `dial_mhz`: none, the band's own, but USB in FreeDV. Where Phone is in FM, FreeDV ends.
    pub(super) fn sideband_after_a_change(&mut self, dial_mhz: f64) -> Option<String> {
        if self.settings.phone_fm_at(dial_mhz) {
            self.end_freedv_for_fm();
        }
        self.freedv_native.selected().then(|| "USB".to_string())
    }

    /// The dial goes to `dial_mhz` in the same band: FreeDV ends there too when Phone comes into FM.
    pub(super) fn freedv_moves_within_the_band(&mut self, dial_mhz: f64) {
        let fm = |mhz| self.settings.phone_fm_at(mhz);
        if fm(dial_mhz) && !fm(self.settings.dial_mhz) {
            self.end_freedv_for_fm();
        }
    }

    /// The radio goes to FM, where there is no FreeDV.
    pub(super) fn end_freedv_for_fm(&mut self) {
        if self.freedv_native.selected() {
            self.drop_phone_mode_pick();
        }
    }

    /// Something else is worked now, in its own mode: the operator's pick for Phone ends, and FreeDV.
    pub(super) fn drop_phone_mode_pick(&mut self) {
        self.sideband_override = None;
        self.freedv_native.select(false);
    }

    /// Each tick of the radio loop: what the radio is on now, for the receive thread.
    pub fn freedv_tick(&mut self) {
        if !self.freedv_native.selected() {
            return;
        }
        // SSTV and APRS have screens of their own in the Phone section.
        let listen = self.settings.operating_mode == OperatingMode::Phone
            && !self.sstv_screen
            && !self.aprs_fm;
        let own_tx =
            self.own_tx_on_air() || super::now_unix_millis() < self.own_tx_rx_quiet_until_ms;
        let (radio, dial) = (self.settings.active_radio, self.settings.dial_mhz);
        self.freedv_native.change(|w| {
            (w.listen, w.own_tx) = (listen, own_tx);
            (w.radio, w.dial_hz) = (radio, (dial * 1e6).round().max(0.0) as u64);
        });
    }

    /// RADEV2 is the mode of section `om`: Phone's, while it is picked.
    pub(super) fn radev2_in(&self, om: OperatingMode) -> bool {
        om == OperatingMode::Phone && self.freedv_native.selected()
    }

    /// ⛔ The side of the dial the RADIO says it is on (`true`: below it), which the license check of
    /// RADEV2 judges in place of the band's own ([`Engine::emission_allowed`]). RADEV2 is sent on USB
    /// on every band, so below 10 MHz the band's own side is not where it goes out.
    ///
    /// Never Nexus's own word: a radio that stands on LSB sends below the dial, whatever it was told.
    /// `None`, and the check is that of every other voice: outside RADEV2, while the radio has not
    /// said its mode since Nexus last set it, where the mode read is not its own word
    /// ([`Engine::mark_rig_mode_unread`]), where it names no single side, and where it may transmit
    /// on another dial (a split, its other receiver), whose mode it does not say.
    pub(super) fn radev2_side_read(&self) -> Option<bool> {
        let said = self.freedv_transmits()
            && self.rig_mode.is_some()
            && !self.rig_mode_unread
            && matches!(self.tx_freq_verdict(), TxFreqVerdict::Simplex(_))
            && self.other_dials().is_empty();
        match self.readback_emission() {
            Some(Readback::Side(lsb)) if said => Some(lsb),
            _ => None,
        }
    }

    /// The license covers an upper-sideband voice signal on `mhz`, as the transmit gate will judge it
    /// with the radio on USB there ([`Engine::radev2_side_read`]). On a radio that never says its mode
    /// the gate checks the band's own side too, and so does this.
    /// A Novice and a Technician are held to analog voice on 10 m.
    pub(super) fn radev2_licensed(&self, mhz: f64) -> bool {
        let says = self.gate_rig_mode.is_some() && !self.rig_mode_unread;
        let lsb_too = !says && phone_is_lsb(mhz);
        (!lsb_too || self.phone_emission_allowed(mhz, "LSB"))
            && self.phone_emission_allowed(mhz, "USB")
            && !crate::privileges::cw_and_ssb_voice_only(self.settings.license_class, mhz)
    }

    /// The channels of FreeDV's list for this station, each with why it cannot be picked. None while
    /// RADEV2 is not the mode.
    pub(super) fn radev2_channels(&self) -> Vec<FreedvChannelDto> {
        if !self.freedv_native.selected() {
            return Vec::new();
        }
        let call = &self.settings.mycall;
        let us = is_us_callsign(call);
        let place = tempo_core::contest::resolve_call(call);
        let there = |mhz| match us {
            // The list for a US station is the US's own, and the license says the rest.
            true => FreedvChannelThere::Inside,
            false => freedv_channel_there(mhz, place),
        };
        let row = |c: crate::bandplan::BandChannel| {
            let there = there(c.dial_mhz);
            FreedvChannelDto {
                band: crate::bandplan::canonical_band(&c.band),
                mhz: c.dial_mhz,
                locked: if there == FreedvChannelThere::Outside {
                    Some(FreedvChannelLock::Country)
                } else {
                    (!self.radev2_licensed(c.dial_mhz)).then_some(FreedvChannelLock::License)
                },
                check: there == FreedvChannelThere::DependsOnTheCountry,
            }
        };
        freedv_band_plan(us).into_iter().map(row).collect()
    }

    /// Where RADEV2 goes on `band` with no dial of its own remembered there: the first channel that
    /// the station may use for certain. `None`: there is none, and it goes where Phone goes.
    ///
    /// A US station that has set no license class is refused nowhere, and most hold no Extra class: it
    /// starts where a General does, on the first channel from a General's Phone dial on `band` up, or on
    /// that dial. Only the start: the list and the transmit gate are not asked for a General.
    pub(super) fn radev2_home(&self, band: &str) -> Option<(f64, String)> {
        let mut channels = self.radev2_channels();
        channels.retain(|c| c.band == band && c.locked.is_none() && !c.check);
        let first = channels.first()?.mhz;
        let no_class = self.settings.license_class == LicenseClass::Open
            && is_us_callsign(&self.settings.mycall);
        let general = no_class.then(|| phone_home(LicenseClass::General, band));
        let (mhz, sideband) = match general.flatten() {
            Some(home) => channels
                .iter()
                .find(|c| c.mhz >= home.0)
                .map_or(home, |c| (c.mhz, "USB")),
            None => (first, "USB"),
        };
        Some((mhz, sideband.to_string()))
    }

    /// RADEV2 has been picked or left, and the radio stays on the dial: it is remembered for both.
    pub(super) fn dial_is_radev2s_and_phones(&mut self) {
        let radev2 = self.freedv_native.selected();
        let other = |r: &mut DialResidency| r.mode == OperatingMode::Phone && r.radev2 != radev2;
        if let Some(r) = self.dial_residency.take_if(other) {
            let now = DialResidency {
                band: r.band.clone(),
                sideband: r.sideband.clone(),
                radev2,
                ..r
            };
            self.dial_residency = Some(r);
            self.bank_dial_memory();
            self.dial_residency = Some(now);
        }
    }

    /// The dial has just gone to what is worked in its own mode (a spot, an SSTV channel): the pick
    /// for Phone ends, RADEV2 with it, and the dial is not RADEV2's.
    pub(super) fn worked_in_its_own_mode(&mut self) {
        self.drop_phone_mode_pick();
        if let Some(r) = self.dial_residency.as_mut() {
            r.radev2 = false;
        }
    }

    /// The threads an adaptive decoder may use beside FreeDV's modem, which takes one of them.
    pub(super) fn share_beside_freedv(&self) -> Option<u32> {
        use crate::adaptive::{budgets, shares, Claim, CoresFree};
        let mine = Claim {
            radio_id: self.settings.active_radio,
            adaptive: true,
            threads: 0,
            heavy: self.freedv_native.decoding(),
            in_qso: false,
        };
        let cores = crate::decode_load::logical_cores();
        let all = budgets(cores, CoresFree::Automatic, 0).base;
        let share = || shares(all, &[mine]).get(&mine.radio_id).copied();
        mine.heavy.then(share).flatten()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::freedv_key_tests::radev2_word;
    use crate::engine::{RetuneDropped, TxFreqVerdict};
    use crate::freedv_native::{FreedvHelper, FreedvNativeDto};
    use crate::settings::Settings;

    /// On the Phone screen at `mhz`, with a receiver to offer.
    fn on_phone(mhz: f64, band: &str) -> Engine {
        let mut e = Engine::with_settings(Settings {
            mycall: "W1AW".into(),
            ..Settings::default()
        });
        e.set_operating_mode("phone", false);
        e.set_frequency(mhz, band, "USB");
        e.freedv_native.provide(true);
        e
    }

    fn shown(e: &Engine) -> FreedvNativeDto {
        e.snapshot().freedv_native.expect("provided")
    }

    #[test]
    fn freedv_is_on_usb_on_every_band_until_another_mode_is_picked() {
        let mut e = on_phone(7.177, "40m");
        assert_eq!(e.rig_mode_effective(), "LSB", "the band's own");
        e.select_freedv(true);
        assert_eq!(e.rig_mode_effective(), radev2_word(&e));
        for (mhz, band) in [(3.625, "80m"), (14.236, "20m"), (1.87, "160m")] {
            e.set_frequency(mhz, band, "USB");
            assert_eq!(e.rig_mode_effective(), radev2_word(&e), "{band}");
            assert!(e.freedv_native.selected(), "{band}");
        }
        // The dial at the radio, across a band edge.
        e.observe_rig_freq(7_177_000);
        assert_eq!(e.settings().band, "40m", "or this proves nothing");
        assert_eq!(e.rig_mode_effective(), radev2_word(&e));
        e.select_freedv(false);
        assert_eq!(e.rig_mode_effective(), "LSB", "the band's own again");

        type End = fn(&mut Engine);
        let ends: [(&str, End); 7] = [
            ("USB", |e| e.request_sideband_override(Some("USB"))),
            ("LSB", |e| e.request_sideband_override(Some("LSB"))),
            ("AM", |e| e.request_sideband_override(Some("AM"))),
            ("automatic", |e| e.request_sideband_override(None)),
            ("a spot", |e| e.work_spot("phone", 7.2, "40m")),
            ("SSTV", |e| e.sstv_tune(7.171, "40m", "LSB")),
            // On the same band, and last: it leaves Phone in FM.
            ("a repeater", |e| {
                e.set_frequency(144.24, "2m", "USB");
                assert!(shown(e).selected);
                e.repeater_tune(146.94, "minus", 600_000, 100.0).unwrap();
            }),
        ];
        for (what, end) in ends {
            e.select_freedv(true);
            assert!(shown(&e).selected);
            end(&mut e);
            assert!(!shown(&e).selected, "{what}");
            assert!(!e.freedv_native.want().listen, "{what}");
            assert!(!e.freedv_native.wants_speaker(), "{what}");
        }
    }

    #[test]
    fn it_listens_on_its_own_screen_only_and_not_to_ourselves() {
        let mut e = on_phone(14.236, "20m");
        e.freedv_tick();
        assert!(!e.freedv_native.want().listen, "not selected");
        e.select_freedv(true);
        let want = e.freedv_native.want();
        assert!(want.listen && !want.own_tx && e.freedv_native.wants_speaker());
        assert_eq!(want.dial_hz, 14_236_000);

        e.set_frequency(14.24, "20m", "USB");
        e.freedv_tick();
        assert_eq!(e.freedv_native.want().dial_hz, 14_240_000);

        e.set_aprs_on_air(true);
        e.freedv_tick();
        assert!(e.freedv_native.want().own_tx);
        e.set_aprs_on_air(false);
        e.freedv_tick();
        assert!(!e.freedv_native.want().own_tx);
        // What the radio still gives of an over of our own just after it.
        for (until, own) in [(u64::MAX, true), (0, false)] {
            e.own_tx_rx_quiet_until_ms = until;
            e.freedv_tick();
            assert_eq!(e.freedv_native.want().own_tx, own);
        }

        e.sstv_screen = true;
        e.freedv_tick();
        assert!(!e.freedv_native.want().listen, "SSTV's screen");
        e.sstv_screen = false;
        e.set_operating_mode("cw", false);
        e.freedv_tick();
        assert!(!e.freedv_native.want().listen, "CW");
        assert!(!e.freedv_native.wants_speaker());
        assert!(e.freedv_native.selected(), "it is Phone's mode still");
        e.set_operating_mode("phone", false);
        e.freedv_tick();
        assert!(e.freedv_native.want().listen);
    }

    #[test]
    fn the_operators_settings_reach_the_receiver_and_the_screen() {
        let mut e = on_phone(14.236, "20m");
        e.select_freedv(true);
        for (asked, got) in [
            (Some(3.0), Some(3.0)),
            (Some(99.0), Some(15.0)),
            (Some(-99.0), Some(-5.0)),
            (Some(f32::NAN), None),
            (None, None),
        ] {
            e.set_freedv_squelch(asked);
            assert_eq!(e.freedv_native.want().squelch_db, got);
            assert_eq!(shown(&e).squelch_db, got);
        }
        e.set_freedv_hear_band(true);
        assert!(shown(&e).hear_band && !e.freedv_native.wants_speaker());
        e.set_freedv_hear_band(false);
        assert!(!shown(&e).hear_band && e.freedv_native.wants_speaker());
        e.start_freedv_again();
        assert!(e.freedv_native.take_start_again());
        assert!(!e.freedv_native.take_start_again(), "once");
        assert_eq!(shown(&e).speaker_on, e.settings().monitor_enabled);
    }

    /// The band menu's list: FreeDV's own, each channel under its band, and locked exactly where the
    /// transmit gate refuses the license an upper-sideband voice signal.
    #[test]
    fn the_channels_are_the_plans_and_one_the_license_refuses_is_locked() {
        use LicenseClass::*;
        let mut e = on_phone(14.2, "20m");
        assert!(shown(&e).channels.is_empty(), "RADEV2 is not the mode");
        e.select_freedv(true);
        let below_3700 = [3.622, 3.640, 3.690, 3.694];
        let general = [3.622, 3.640, 3.690, 3.694, 3.800, 7.174];
        for (class, refused) in [
            (Extra, &[][..]),
            (Advanced, &below_3700[..]),
            (General, &general[..]),
            (Open, &[][..]),
        ] {
            e.settings.license_class = class;
            let list = shown(&e).channels;
            let plan: Vec<(String, f64)> = freedv_band_plan(true)
                .into_iter()
                .map(|c| (crate::bandplan::canonical_band(&c.band), c.dial_mhz))
                .collect();
            let got: Vec<(String, f64)> = list.iter().map(|c| (c.band.clone(), c.mhz)).collect();
            assert_eq!(got, plan, "{class:?}");
            for c in &list {
                assert_eq!(crate::bandplan::band_for_dial(c.mhz), Some(&*c.band));
                let locked = refused
                    .contains(&c.mhz)
                    .then_some(FreedvChannelLock::License);
                assert_eq!(c.locked, locked, "{class:?} {}", c.mhz);
                assert!(!c.check, "a US station's list is the US's own");
                let mut gate = Engine::with_settings(Settings {
                    operating_mode: OperatingMode::Phone,
                    band: c.band.clone(),
                    dial_mhz: c.mhz,
                    sideband: "USB".into(),
                    cat_broker_ptt: true,
                    license_class: class,
                    ..Settings::default()
                });
                gate.set_tx_enabled(true);
                gate.request_sideband_override(Some("USB"));
                assert_eq!(
                    gate.program_may_key(),
                    locked.is_none(),
                    "{class:?} {}",
                    c.mhz
                );
            }
        }
        // Digital voice is not theirs anywhere on HF, though analog voice is at 28.330.
        for class in [Technician, Novice] {
            e.settings.license_class = class;
            let list = shown(&e).channels;
            assert!(list
                .iter()
                .all(|c| c.locked == Some(FreedvChannelLock::License)));
            // The menu lists the bands their license has no phone on too, so each lock is seen.
            let menu = e.licensed_band_plan(OperatingMode::Phone);
            for c in &list {
                assert!(menu.iter().any(|b| b.band == c.band), "{}", c.band);
            }
        }
        e.select_freedv(false);
        assert!(shown(&e).channels.is_empty());
    }

    /// Outside the US nobody has told Nexus the country's rules: what one country allows and another
    /// does not is said, and a band pick does not go there.
    #[test]
    fn a_channel_that_depends_on_the_country_says_so() {
        let mut e = on_phone(14.2, "20m");
        e.settings.mycall = "DL1ABC".into();
        e.settings.license_class = LicenseClass::Open;
        e.select_freedv(true);
        let ask: Vec<f64> = shown(&e)
            .channels
            .iter()
            .filter(|c| c.check)
            .map(|c| c.mhz)
            .collect();
        // No country file is loaded here, so the country is not known.
        assert_eq!(
            ask,
            [1.867, 3.622, 3.640, 3.690, 3.694, 3.800, 5.4035, 5.3685]
        );
        let phones = |e: &Engine, band: &str| {
            let rows = e.licensed_band_plan(OperatingMode::Phone);
            rows.iter().find(|c| c.band == band).unwrap().dial_mhz
        };
        for band in ["160m", "80m", "60m"] {
            e.pick_band(band, Some("phone"));
            assert_eq!(e.settings().dial_mhz, phones(&e, band), "{band}");
        }
    }

    #[test]
    fn a_band_pick_goes_to_the_first_channel_the_station_may_use() {
        let mut e = on_phone(14.2, "20m");
        e.settings.license_class = LicenseClass::General;
        let phones: Vec<(String, f64)> = e
            .licensed_band_plan(OperatingMode::Phone)
            .into_iter()
            .map(|c| (c.band, c.dial_mhz))
            .collect();
        let first = [
            ("160m", 1.867),
            ("60m", 5.4035),
            ("40m", 7.194),
            ("20m", 14.236),
            ("17m", 18.118),
            ("15m", 21.313),
            ("12m", 24.933),
            ("10m", 28.330),
        ];
        for radev2 in [false, true] {
            for (band, mhz) in &phones {
                let mut e = on_phone(1.0, "");
                e.settings.license_class = LicenseClass::General;
                e.select_freedv(radev2);
                let channel = first.iter().find(|(b, _)| b == band).map(|c| c.1);
                let goes = channel.filter(|_| radev2).unwrap_or(*mhz);
                e.pick_band(band, Some("phone"));
                assert_eq!(e.settings().dial_mhz, goes, "{band}, RADEV2 {radev2}");
                if channel.is_some() && radev2 {
                    assert!(e.freedv_native.selected(), "{band}");
                    assert_eq!(e.rig_mode_effective(), radev2_word(&e), "{band}");
                }
            }
        }
        // The same as Phone is entered from another screen while RADEV2 is still its mode.
        for (radev2, mhz) in [(true, 21.313), (false, 21.275)] {
            let mut e = on_phone(14.2, "20m");
            e.settings.license_class = LicenseClass::General;
            e.select_freedv(radev2);
            e.set_operating_mode("cw", true);
            e.pick_band("15m", Some("cw"));
            e.set_operating_mode("phone", true);
            assert_eq!(e.settings().dial_mhz, mhz, "RADEV2 {radev2}");
        }
    }

    /// A US station that has set no license class starts where a General does, on every band RADEV2 has
    /// a channel on: 7.174 and the 80 m channels are not a General's. Every other station starts where
    /// its license does, and nothing but the start changes.
    #[test]
    fn a_us_station_without_a_class_starts_where_a_general_does() {
        use LicenseClass::*;
        let on = |call: &str, class| {
            let mut e = on_phone(50.2, "6m");
            e.settings.mycall = call.into();
            e.settings.license_class = class;
            e.select_freedv(true);
            e
        };
        let goes = |call, class, band| {
            let mut e = on(call, class);
            e.pick_band(band, Some("phone"));
            let picked = e.settings().dial_mhz;
            // The same as Phone is entered from another screen.
            let mut e = on(call, class);
            e.set_operating_mode("cw", true);
            e.pick_band(band, Some("cw"));
            e.set_operating_mode("phone", true);
            assert_eq!(e.settings().dial_mhz, picked, "{call} {class:?} {band}");
            picked
        };
        for (call, class, band, mhz) in [
            ("W1AW", Advanced, "40m", 7.174),
            ("W1AW", Extra, "40m", 7.174),
            ("W1AW", Advanced, "80m", 3.800),
            ("W1AW", Extra, "80m", 3.622),
            ("DL1ABC", Open, "40m", 7.174),
            // Where Phone goes: FreeDV's 80 m channels depend on the country there.
            ("DL1ABC", Open, "80m", 3.6028),
            // RADEV2 has no channel there: where Phone goes.
            ("W1AW", Open, "30m", 10.120),
        ] {
            let went = goes(call, class, band);
            assert!((went - mhz).abs() < 1e-9, "{call} {class:?} {band}: {went}");
        }
        for (band, mhz) in [
            ("160m", 1.867),
            ("80m", 3.8028),
            ("60m", 5.4035),
            ("40m", 7.194),
            ("20m", 14.236),
            ("17m", 18.118),
            ("15m", 21.313),
            ("12m", 24.933),
            ("10m", 28.330),
        ] {
            assert_eq!(goes("W1AW", General, band), mhz, "{band}");
            assert_eq!(goes("W1AW", Open, band), mhz, "{band}");
        }

        // The list has no lock, and a dial of the operator's own comes back.
        let mut e = on("W1AW", Open);
        assert!(shown(&e).channels.iter().all(|c| c.locked.is_none()));
        e.set_frequency(7.174, "40m", "USB");
        e.pick_band("20m", Some("phone"));
        e.pick_band("40m", Some("phone"));
        assert_eq!(e.settings().dial_mhz, 7.174);
    }

    /// RADEV2 is Phone's mode and no other section's: CW, RTTY, PSK and FT go where they go without
    /// it, on entry, on every band pick and back on a band.
    #[test]
    fn the_other_sections_go_where_they_always_went() {
        use LicenseClass::*;
        let run = |class, radev2| {
            let mut went = Vec::new();
            for section in ["cw", "rtty", "keyboard", "digital"] {
                let mut e = on_phone(14.2, "20m");
                e.settings.license_class = class;
                e.select_freedv(radev2);
                // A dial of its own to remember on 40 m, then one dial to go from.
                e.set_frequency(if radev2 { 7.194 } else { 7.2 }, "40m", "USB");
                e.set_frequency(21.313, "15m", "USB");
                e.set_operating_mode(section, true);
                for band in ["", "160m", "80m", "40m", "20m", "17m", "15m", "10m", "40m"] {
                    if !band.is_empty() {
                        e.pick_band(band, Some(section));
                    }
                    let s = e.settings();
                    let mode = e.rig_mode_effective();
                    went.push(format!(
                        "{section} {} {} {} {mode}",
                        s.band, s.dial_mhz, s.sideband
                    ));
                }
                assert_eq!(e.freedv_native.selected(), radev2, "or this proves nothing");
            }
            went
        };
        for class in [Open, Extra, General, Technician] {
            assert_eq!(run(class, true), run(class, false), "{class:?}");
        }
    }

    /// RADEV2 comes back to where RADEV2 was, and Phone to where Phone was.
    #[test]
    fn radev2_remembers_its_dials_apart_from_phones() {
        let pick = |e: &mut Engine, band: &str| {
            e.pick_band(band, Some("phone"));
            e.settings().dial_mhz
        };
        let mut e = on_phone(14.2, "20m");
        e.select_freedv(true);
        e.set_frequency(14.24, "20m", "USB");
        assert_eq!(pick(&mut e, "17m"), 18.118);
        assert_eq!(pick(&mut e, "20m"), 14.24, "RADEV2's own");
        // The operator turns the radio's knob: RADEV2's own too. (The link's first word is no turn.)
        e.observe_rig_freq(14_240_000);
        e.observe_rig_freq(14_241_000);
        assert_eq!(pick(&mut e, "17m"), 18.118);
        assert_eq!(pick(&mut e, "20m"), 14.241);
        assert_eq!(pick(&mut e, "17m"), 18.118);
        e.request_sideband_override(Some("USB"));
        assert_eq!(pick(&mut e, "20m"), 14.2, "Phone's own");
        assert_eq!(pick(&mut e, "17m"), 18.118, "Phone was picked here");
        e.select_freedv(true);
        assert_eq!(pick(&mut e, "20m"), 14.241);

        // Where it was picked is RADEV2's too: another section and back, or the same one again,
        // does not move the radio.
        let mut e2 = on_phone(14.2, "20m");
        e2.select_freedv(true);
        for section in ["phone", "cw", "phone"] {
            e2.set_operating_mode(section, true);
        }
        assert_eq!(e2.settings().dial_mhz, 14.2);
        assert_eq!(pick(&mut e2, "17m"), 18.118);
        assert_eq!(pick(&mut e2, "20m"), 14.2);

        // A license that no longer covers it: the first channel it does.
        e.set_frequency(7.174, "40m", "USB");
        assert_eq!(pick(&mut e, "20m"), 14.241);
        assert_eq!(pick(&mut e, "40m"), 7.174);
        assert_eq!(pick(&mut e, "20m"), 14.241);
        e.settings.license_class = LicenseClass::General;
        assert_eq!(pick(&mut e, "40m"), 7.194);
    }

    /// A spot and an SSTV channel end RADEV2, and their dial is Phone's.
    #[test]
    fn what_ends_radev2_is_not_remembered_as_its_dial() {
        type Work = fn(&mut Engine);
        let work: [(f64, Work); 2] = [
            (14.25, |e| e.work_spot("phone", 14.25, "20m")),
            (14.23, |e| e.sstv_tune(14.23, "20m", "USB")),
        ];
        for (mhz, work) in work {
            let mut e = on_phone(14.2, "20m");
            e.select_freedv(true);
            e.set_frequency(14.24, "20m", "USB");
            work(&mut e);
            assert!(!e.freedv_native.selected());
            e.pick_band("17m", Some("phone"));
            e.pick_band("20m", Some("phone"));
            assert_eq!(e.settings().dial_mhz, mhz, "Phone's");
            e.pick_band("17m", Some("phone"));
            e.select_freedv(true);
            e.pick_band("20m", Some("phone"));
            assert_eq!(e.settings().dial_mhz, 14.24, "RADEV2's");
        }
    }

    /// 14.236 is in the SSTV list too. A pick of a channel, there or anywhere, stays in RADEV2.
    #[test]
    fn a_pick_of_a_channel_stays_in_radev2() {
        let sstv = crate::bandplan::sstv_band_plan();
        assert!(sstv.iter().any(|c| c.dial_mhz == 14.236), "CONTROL");
        let mut e = on_phone(14.2, "20m");
        e.select_freedv(true);
        // There and back, so that 14.236 is tuned from another band and from its own.
        let there = shown(&e).channels;
        for c in there.iter().chain(there.iter().rev()) {
            e.set_frequency(c.mhz, &c.band, "USB");
            e.freedv_tick();
            assert!(shown(&e).selected, "{}", c.mhz);
            assert!(e.freedv_native.want().listen, "{}", c.mhz);
            assert_eq!(e.rig_mode_effective(), radev2_word(&e), "{}", c.mhz);
            assert_eq!(e.settings().operating_mode, OperatingMode::Phone);
            assert_eq!(e.settings().dial_mhz, c.mhz);
        }
    }

    /// `ui/src/types.ts` reads exactly these.
    #[test]
    fn the_snapshot_has_it_in_the_shape_the_screen_draws() {
        let e = Engine::with_settings(Settings::default());
        let all = serde_json::to_value(e.snapshot()).unwrap();
        assert!(all.get("freedvNative").is_none(), "nobody provides it");
        e.freedv_native.provide(true);
        let it = serde_json::to_value(e.snapshot()).unwrap()["freedvNative"].clone();
        let mut names: Vec<&str> = it.as_object().unwrap().keys().map(String::as_str).collect();
        names.sort_unstable();
        let mut expected = vec![
            "selected",
            "helper",
            "retryInSecs",
            "attempt",
            "lastWords",
            "callsigns",
            "inSync",
            "snrDb",
            "offsetHz",
            "mistuned",
            "callOverdue",
            "overEndedUnix",
            "overEndedCall",
            "squelchOpen",
            "squelchDb",
            "hearBand",
            "liveCall",
            "liveCallSure",
            "heard",
            "gapsLastMinute",
            "speakerOn",
            "micOk",
            "txState",
            "overStartUnix",
            "callSent",
            "shortOverUnix",
            "micDb",
            "micWord",
            "micLeveled",
            "refusal",
            "channels",
        ];
        expected.sort_unstable();
        assert_eq!(names, expected);
        assert_eq!(
            (&it["helper"], &it["txState"]),
            (&"off".into(), &"idle".into())
        );
        use FreedvHelper::*;
        let words = [
            Off,
            Starting,
            Ready,
            NotAnswering,
            Restarting,
            GaveUp,
            Absent,
        ];
        let words = serde_json::to_value(words).unwrap();
        let expected = [
            "off",
            "starting",
            "ready",
            "notAnswering",
            "restarting",
            "gaveUp",
            "absent",
        ];
        assert_eq!(words, serde_json::json!(expected));
        use crate::freedv_native::FreedvMicWord::*;
        let words = serde_json::to_value([Quiet, Good, Loud]).unwrap();
        assert_eq!(words, serde_json::json!(["quiet", "good", "loud"]));
    }

    /// A build without the program says so, before and after it is picked, and leaves the radio's
    /// own sound in the speaker.
    #[test]
    fn a_build_without_freedv_says_so() {
        let mut e = on_phone(14.236, "20m");
        e.freedv_native.provide(false);
        assert_eq!(shown(&e).helper, FreedvHelper::Absent);
        e.select_freedv(true);
        assert_eq!(shown(&e).helper, FreedvHelper::Absent);
        assert!(!e.freedv_native.wants_speaker());
        e.select_freedv(false);
        assert_eq!(shown(&e).helper, FreedvHelper::Absent);
    }

    /// The operator's decision: silence is for a program that comes back. One that has given up
    /// gives the radio's plain sound back by itself, and the screen still says that it gave up.
    #[test]
    fn the_radios_plain_sound_is_back_once_the_program_has_given_up() {
        use FreedvHelper::*;
        let mut e = on_phone(14.236, "20m");
        e.select_freedv(true);
        for (helper, silent) in [
            (Starting, true),
            (Ready, true),
            (NotAnswering, true),
            (Restarting, true),
            (GaveUp, false),
            (Starting, true),
        ] {
            e.freedv_native.show(FreedvNativeDto {
                helper,
                ..Default::default()
            });
            assert_eq!(e.freedv_native.wants_speaker(), silent, "{helper:?}");
            assert_eq!(shown(&e).helper, helper);
            assert!(shown(&e).selected, "{helper:?}");
        }
    }

    #[test]
    fn the_modem_takes_one_thread_from_the_decoder_only_while_it_works() {
        let mut e = on_phone(14.236, "20m");
        assert_eq!(e.share_beside_freedv(), None, "not in use");
        e.select_freedv(true);
        assert_eq!(e.share_beside_freedv(), None, "not at work yet");
        e.freedv_native.show(FreedvNativeDto {
            helper: FreedvHelper::Ready,
            ..Default::default()
        });
        let cores = crate::decode_load::logical_cores();
        let all = crate::adaptive::budgets(cores, crate::adaptive::CoresFree::Automatic, 0).base;
        assert_eq!(e.share_beside_freedv(), Some((all - 1).max(1)));
        let limits = e.adaptive_limits().expect("a preset of the ladder");
        assert_eq!(limits.share, e.share_beside_freedv());
        e.set_operating_mode("cw", false);
        e.freedv_tick();
        assert_eq!(e.share_beside_freedv(), None, "it has nothing to decode");
        e.set_operating_mode("phone", false);
        e.freedv_tick();
        assert!(e.share_beside_freedv().is_some());
        e.select_freedv(false);
        assert_eq!(e.share_beside_freedv(), None);
        assert!(e.adaptive_limits().unwrap().share.is_none());
    }

    /// A split held ends with the pick, and one waiting for the radio's key to go up with it. The
    /// uplink of a satellite that Nexus steers is no split of the operator's: it stays.
    #[test]
    fn a_split_ends_with_the_pick_and_a_satellites_uplink_stays() {
        use crate::engine::tx_gate_table::{sat_pass, RS44};
        let mut e = on_phone(14.236, "20m");
        e.request_operator_split(Some(14.241)).unwrap();
        assert_eq!(e.take_split_request(), Some(Some(14.241)));
        e.rig_split_applied(14_241_000);
        e.hold_split_changes(true);
        e.request_operator_split(Some(14.246)).unwrap();
        e.select_freedv(true);
        // The radio still transmits on it, and it goes off at the unkey.
        e.hold_split_changes(true);
        assert_eq!(e.split_tx_mhz(), Some(14.241), "held");
        e.hold_split_changes(false);
        assert_eq!(e.take_split_request(), Some(None));
        assert_eq!(e.split_tx_mhz(), None);

        let mut e = sat_pass(3081, "general", "phone", RS44);
        e.set_sat_pass_engaged(true);
        let up = e.split_tx_mhz();
        assert!(up.is_some(), "or this proves nothing");
        e.select_freedv(true);
        assert_eq!(e.split_tx_mhz(), up);
    }

    /// Phone on 14.236, split 5 kHz up, which the radio has acknowledged.
    fn in_split() -> Engine {
        let mut e = on_phone(14.236, "20m");
        e.take_immediate_retune();
        e.request_operator_split(Some(14.241)).unwrap();
        e.take_split_request();
        e.rig_split_applied(14_241_000);
        assert_eq!(e.tx_freq_verdict(), TxFreqVerdict::Split(14.241), "premise");
        e
    }

    /// Nothing is left of the split the pick ends: not for the license, not a press that waits, not
    /// for a retune that is dropped, and not which way round it was.
    #[test]
    fn nothing_of_a_split_outlives_the_pick() {
        // Judged on the dial at once.
        let mut e = in_split();
        e.select_freedv(true);
        assert_eq!(e.tx_freq_verdict(), TxFreqVerdict::Simplex(14.236));

        // Waiting for the end of an over: put on for the first time, or changed.
        for mut e in [on_phone(14.236, "20m"), in_split()] {
            e.hold_split_changes(true);
            e.request_operator_split(Some(14.246)).unwrap();
            e.select_freedv(true);
            e.hold_split_changes(false);
            assert_eq!(e.take_split_request(), Some(None));
            assert_eq!(e.split_tx_mhz(), None);
        }

        // Pressed, and not yet with the loop, which would check it with the radio and put back what
        // was before it.
        let mut e = in_split();
        e.request_operator_split(Some(14.246)).unwrap();
        assert!(e.split_press_waiting(), "premise");
        e.select_freedv(true);
        assert!(!e.split_press_waiting());

        // The pick's own retune is dropped, because the radio is on another receiver, and RADEV2 stays:
        // the split does not come back.
        let mut e = in_split();
        e.select_freedv(true);
        e.drop_retune_for_receiver(14_236_000, true, Some(RetuneDropped::ReceiverMoved));
        assert!(e.freedv_native.selected(), "premise");
        assert_eq!(e.split_tx_mhz(), None);
        assert_eq!(e.take_split_request(), Some(None));

        // The radio received on VFO B and transmitted on A. The next split is the ordinary way round.
        let mut e = in_split();
        e.observe_rig_freq_after_vfo_select(14_241_000, true);
        assert!(!e.split_receives_on_vfo_a(), "premise");
        e.select_freedv(true);
        e.request_operator_split(Some(14.246)).unwrap();
        assert!(e.split_receives_on_vfo_a());
    }

    /// A split set at the radio ends with the pick too, where Nexus reads it. A radio on a memory
    /// channel names that as its transmit side, split or not: none to end.
    #[test]
    fn a_split_read_from_the_radio_ends_with_the_pick() {
        type Read = fn(&mut Engine);
        let reads: [(&str, Read, Option<Option<f64>>); 4] = [
            (
                "on",
                |e| e.observe_rig_split(true, Some(14_241_000)),
                Some(None),
            ),
            (
                "on, where unknown",
                |e| e.observe_rig_split(true, None),
                Some(None),
            ),
            ("off", |e| e.observe_rig_split(false, None), None),
            ("a memory", |e| e.observe_rig_on_memory(), None),
        ];
        for (what, read, sent) in reads {
            let mut e = on_phone(14.236, "20m");
            e.take_split_request();
            read(&mut e);
            e.select_freedv(true);
            assert_eq!(e.take_split_request(), sent, "{what}");
        }
    }
}
