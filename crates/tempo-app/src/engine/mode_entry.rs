//! Resolve an operating-section destination without changing the live station.
//!
//! Both the native setter and future Remote radio transactions must use this
//! decision. Preparation cannot bank a memory, arm TX, change a decoder or leave
//! a target for the radio loop to apply after a Remote command has expired.
//! This is the section/frequency decision only, not a CAT permission or a claim
//! that a hardware operation has completed.
//!
//! One entry keeps the dial instead of homing it: Phone entered from the SSTV
//! screen ([`Engine::prepare_mode_entry_keeping_dial`]), whose pictures already
//! go out in the phone segment. An FM channel that screen holds the dial on stays
//! FM in Phone with it.

use super::Engine;
use crate::settings::{KeyboardModem, OperatingMode};

#[derive(Debug, PartialEq)]
pub(super) struct ModeEntry {
    pub mode: OperatingMode,
    /// The Keyboard section's modem this entry selects: PSK for "keyboard", JTTY for "jtty", none
    /// for any other section, which leaves the modem as it was.
    pub modem: Option<KeyboardModem>,
    pub frequency: Option<(f64, String)>,
    /// The entry keeps the dial where it is (`frequency` is then `None`). The setter
    /// carries the operator's residency on that dial into the section entered, and the
    /// FM channel the dial is held on.
    pub kept_dial: bool,
}

impl Engine {
    pub(super) fn prepare_mode_entry(&self, mode: &str, follow_frequency: bool) -> ModeEntry {
        let (mode, modem) = match mode.to_ascii_lowercase().as_str() {
            "phone" => (OperatingMode::Phone, None),
            "cw" => (OperatingMode::Cw, None),
            "rtty" => (OperatingMode::Rtty, None),
            "keyboard" => (OperatingMode::Keyboard, Some(KeyboardModem::Psk)),
            "jtty" => (OperatingMode::Keyboard, Some(KeyboardModem::Jtty)),
            _ => (OperatingMode::Digital, None),
        };
        // JTTY keeps no dial memory: it lands on WSJT-X's JTTY frequency for the band, as
        // WSJT-X does when the mode or band changes (see `jtty_channel`).
        if modem == Some(KeyboardModem::Jtty) {
            let frequency = (follow_frequency && !self.a_bird_owns_the_dial())
                .then(|| self.jtty_channel(&self.settings.band))
                .flatten();
            return ModeEntry {
                mode,
                modem,
                frequency,
                kept_dial: false,
            };
        }
        let frequency = if follow_frequency && !self.a_bird_owns_the_dial() {
            let band = &self.settings.band;
            // The setter banks the outgoing residency before restoring a cell.
            // On same-mode entry that would replace the cell being read. Peek
            // at that exact replacement without consuming or banking it here.
            let remembered = match self.dial_residency.as_ref() {
                Some(r)
                    if !r.band.is_empty()
                        && &r.band == band
                        && r.mode == mode
                        && r.radev2 == self.radev2_in(mode) =>
                {
                    self.resolve_dial_memory(band, mode, r.dial_mhz, r.sideband.clone())
                }
                _ => self.recall_dial_memory(band, mode),
            };
            let channel = || {
                self.radev2_in(mode)
                    .then(|| self.radev2_home(band))
                    .flatten()
            };
            remembered.or_else(channel).or_else(|| self.mode_home(mode))
        } else {
            None
        };
        ModeEntry {
            mode,
            modem,
            frequency,
            kept_dial: false,
        }
    }

    /// The entry for a section entered from a screen that already rides it: today only Phone
    /// from the SSTV screen. The operator's rule (2026-10-20): "when on sstv and changing to
    /// phone, it should not switch to phone frequency until I tell it to". With
    /// `follow_frequency` the dial stays where it is whenever the section may transmit there,
    /// however it got there (a channel pick, the rig's own knob, the dial the app launched on),
    /// and the operator moves it themselves: by tuning, a band or memory pick, or a spot.
    ///
    /// A dial the section may NOT transmit on homes exactly as [`Self::prepare_mode_entry`]
    /// homes it, through the remembered dial or the segment default: the 40 m image channel
    /// 7.171 sits below a General's phone segment, and 28.680 outside a Technician's 10 m one.
    /// Legality is [`Engine::emission_allowed`], the model the dial memory's restore and the
    /// transmit gate share, so a kept dial is one the gate will key. A held pass moves nothing
    /// here either: keeping is no QSY, and the home stands down for the pass already.
    ///
    /// Without `follow_frequency` (Phone already the section the app homed for) nothing homes,
    /// as in every entry that does not follow, so there is no legality to judge. The entry still
    /// keeps the dial, and what the dial carries comes into the section with it: the operator's
    /// residency, and the FM channel the SSTV screen holds it on (the rule: a kept FM channel keeps
    /// commanding FM in Phone).
    pub(super) fn prepare_mode_entry_keeping_dial(
        &self,
        mode: &str,
        follow_frequency: bool,
    ) -> ModeEntry {
        let entry = self.prepare_mode_entry(mode, follow_frequency);
        let s = &self.settings;
        if follow_frequency && !self.emission_allowed(entry.mode, s.dial_mhz, &s.sideband) {
            return entry;
        }
        ModeEntry {
            mode: entry.mode,
            modem: entry.modem,
            frequency: None,
            kept_dial: true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::Settings;

    fn station() -> Engine {
        Engine::with_settings(Settings::default())
    }

    #[test]
    fn preparation_does_not_bank_the_dial_or_change_any_live_control() {
        let mut e = station();
        e.set_operating_mode("phone", false);
        e.set_frequency(14.240, "20m", "USB");
        e.set_tx_enabled(false);
        e.take_immediate_retune();
        let settings = serde_json::to_value(e.settings()).unwrap();
        let generation = e.tx_gate_gen;
        let actuation = e.remote_actuation_context_generation();
        let memories = e.freq_memory.clone();
        let residency = e.dial_residency.as_ref().unwrap().dial_mhz;

        for _ in 0..3 {
            let entry = e.prepare_mode_entry("cw", true);
            assert_eq!(entry.mode, OperatingMode::Cw);
            assert_eq!(entry.frequency.as_ref().unwrap().0, 14.030);
        }

        assert_eq!(serde_json::to_value(e.settings()).unwrap(), settings);
        assert_eq!(e.tx_gate_gen, generation);
        assert_eq!(e.remote_actuation_context_generation(), actuation);
        assert_eq!(e.freq_memory, memories);
        assert_eq!(e.dial_residency.as_ref().unwrap().dial_mhz, residency);
        assert!(!e.tx_enabled());
        assert!(!e.take_immediate_retune());

        // Positive control: executing the native gesture does bank the outgoing
        // dial, assert the new mode and retain native manual-mode arming.
        e.set_operating_mode("cw", true);
        assert_eq!(e.settings().dial_mhz, 14.030);
        assert_eq!(
            e.freq_memory[&("20m".into(), OperatingMode::Phone)].0,
            14.240
        );
        assert!(e.tx_enabled());
        assert!(e.take_immediate_retune());
    }

    #[test]
    fn same_mode_entry_uses_the_pending_residency_instead_of_an_older_cell() {
        let mut e = station();
        e.set_operating_mode("phone", false);
        e.set_frequency(14.240, "20m", "USB");
        e.bank_dial_memory();
        e.set_frequency(14.285, "20m", "USB");
        let entry = e.prepare_mode_entry("phone", true);
        assert_eq!(entry.frequency, Some((14.285, "USB".into())));
        assert_eq!(
            e.freq_memory[&("20m".into(), OperatingMode::Phone)].0,
            14.240
        );
        e.set_operating_mode("phone", true);
        assert_eq!(e.settings().dial_mhz, 14.285);
    }

    #[test]
    fn preparation_and_native_entry_restore_the_same_mode_memories() {
        let mut e = station();
        for (mode, dial, sideband) in [
            ("phone", 14.240, "USB"),
            ("cw", 14.055, "USB"),
            ("rtty", 14.090, "LSB"),
            ("keyboard", 14.071, "USB"),
            ("digital", 14.074, "USB"),
        ] {
            e.set_operating_mode(mode, false);
            e.set_frequency(dial, "20m", sideband);
        }
        for (mode, expected) in [
            ("phone", 14.240),
            ("cw", 14.055),
            ("rtty", 14.090),
            ("keyboard", 14.071),
            ("digital", 14.074),
        ] {
            let entry = e.prepare_mode_entry(mode, true);
            assert_eq!(entry.frequency.as_ref().unwrap().0, expected, "{mode}");
            e.set_operating_mode(mode, true);
            assert_eq!(e.settings().operating_mode, entry.mode);
            assert_eq!(e.settings().dial_mhz, expected, "{mode}");
            assert_eq!(e.settings().sideband, entry.frequency.unwrap().1);
        }
    }

    #[test]
    fn no_follow_or_a_held_pass_never_prepares_a_frequency_change() {
        let mut e = station();
        e.set_frequency(14.240, "20m", "LSB");
        assert!(e.prepare_mode_entry("digital", false).frequency.is_none());
        e.sat_dial_owner = Some(("test-pass".into(), 0));
        assert!(e.prepare_mode_entry("digital", true).frequency.is_none());
        e.set_operating_mode("digital", true);
        assert_eq!(e.settings().dial_mhz, 14.240);
        assert_eq!(e.settings().sideband, "LSB");
        assert!(e.sat_dial_owner.is_some());
    }

    #[test]
    fn a_pending_cell_that_lost_privilege_replaces_an_older_valid_cell() {
        use crate::settings::LicenseClass;
        let mut e = station();
        e.settings.license_class = LicenseClass::Extra;
        e.set_operating_mode("phone", false);
        e.set_frequency(14.240, "20m", "USB");
        e.bank_dial_memory();
        e.set_frequency(14.160, "20m", "USB");
        e.settings.license_class = LicenseClass::General;

        // Native entry banks 14.160 OVER 14.240, refuses that remembered
        // emission under the new class, then uses the General phone home.
        let entry = e.prepare_mode_entry("phone", true);
        assert_eq!(entry.frequency, Some((14.225, "USB".into())));
        assert_eq!(
            e.freq_memory[&("20m".into(), OperatingMode::Phone)].0,
            14.240
        );
        e.set_operating_mode("phone", true);
        assert_eq!(e.settings().dial_mhz, 14.225);
    }

    #[test]
    fn a_knob_residency_gets_its_sideband_from_the_existing_band_policy() {
        let mut e = station();
        e.set_operating_mode("phone", false);
        e.set_frequency(7.200, "40m", "USB");
        e.rig_dial_seen = true;
        e.observe_rig_freq(7_250_000);
        assert!(e.dial_residency.as_ref().unwrap().sideband.is_none());
        let entry = e.prepare_mode_entry("phone", true);
        assert_eq!(entry.frequency, Some((7.250, "LSB".into())));
        e.set_operating_mode("phone", true);
        assert_eq!(e.settings().dial_mhz, 7.250);
        assert_eq!(e.settings().sideband, "LSB");
    }

    #[test]
    fn digital_entry_still_corrects_an_outgoing_lsb_without_homing() {
        let mut e = station();
        e.set_operating_mode("rtty", false);
        e.set_frequency(14.090, "20m", "LSB");
        assert!(e.tx_enabled());
        let entry = e.prepare_mode_entry("digital", false);
        assert!(entry.frequency.is_none());
        assert_eq!(e.settings().sideband, "LSB");
        assert!(
            e.tx_enabled(),
            "preparation cannot lower the local latch either"
        );
        e.set_operating_mode("digital", false);
        assert_eq!(e.settings().dial_mhz, 14.090);
        assert_eq!(e.settings().sideband, "USB");
        assert!(!e.tx_enabled());
    }

    #[test]
    fn an_off_band_residency_does_not_become_a_recall_cell() {
        let mut e = station();
        e.set_operating_mode("phone", false);
        e.set_frequency(5.000, "", "USB");
        let entry = e.prepare_mode_entry("phone", true);
        assert!(entry.frequency.is_none());
        assert!(e.dial_residency.is_some());
        e.set_operating_mode("phone", true);
        assert_eq!(e.settings().dial_mhz, 5.000);
        assert!(!e
            .freq_memory
            .contains_key(&(String::new(), OperatingMode::Phone)));
    }

    /// ⭐ THE KEYBOARD SECTION'S MODEM PICKS ITS BAND PLAN. PSK and JTTY are one section, and
    /// the modem the entry names is what differs: entering JTTY lands on WSJT-X's JTTY frequency
    /// for the band (14.090 on 20 m), entering PSK on the PSK31 watering hole (14.070), and a
    /// band picked by name lands on the plan of the modem it names (or, named by no mode, of the
    /// section the station is in).
    #[test]
    fn the_keyboard_modem_picks_the_band_plan() {
        let mut e = station();
        e.set_frequency(14.074, "20m", "USB");
        e.set_operating_mode("jtty", true);
        assert_eq!(
            (e.settings().operating_mode, e.settings().keyboard_modem),
            (OperatingMode::Keyboard, KeyboardModem::Jtty)
        );
        assert!(e.jtty_section());
        assert_eq!(e.settings().dial_mhz, 14.090, "JTTY's 20 m frequency");
        e.set_operating_mode("keyboard", true);
        assert_eq!(e.settings().keyboard_modem, KeyboardModem::Psk);
        assert!(!e.jtty_section());
        assert_eq!(
            e.settings().dial_mhz,
            14.070,
            "control: PSK31's 20 m watering hole"
        );
        e.set_operating_mode("jtty", true);
        assert_eq!(e.settings().dial_mhz, 14.090);
        e.pick_band("40m", Some("jtty"));
        assert_eq!(e.settings().dial_mhz, 7.090, "a JTTY pick by name");
        e.pick_band("15m", None);
        assert_eq!(
            e.settings().dial_mhz,
            21.090,
            "a pick naming no mode: the station's modem"
        );
        e.pick_band("20m", Some("keyboard"));
        assert_eq!(e.settings().dial_mhz, 14.070, "a PSK pick by name");
        e.set_operating_mode("phone", false);
        assert_eq!(
            e.settings().keyboard_modem,
            KeyboardModem::Jtty,
            "another section leaves the modem as it was"
        );
        assert!(!e.jtty_section());
    }

    /// ⭐ THE STATUS NAMES THE KEYBOARD SECTION'S MODE. PSK and JTTY are one section
    /// ("keyboard"), so the section alone cannot say which is on the air: a surface reading it
    /// named a JTTY station PSK31, and the contest logger window logged its contacts as PSK31.
    /// `keyboard_mode` is the mode the section's contacts log under: JTTY on the JTTY modem, the
    /// PSK sub-mode picked in the PSK cockpit on PSK.
    #[test]
    fn the_status_names_the_keyboard_mode_on_the_air() {
        let mut e = station();
        let mode = |e: &Engine| e.snapshot().radio.keyboard_mode;
        e.set_operating_mode("jtty", true);
        assert_eq!(e.snapshot().radio.operating_mode, "keyboard");
        assert_eq!(mode(&e), "JTTY");
        e.set_operating_mode("keyboard", true);
        assert_eq!(mode(&e), "PSK31", "control: PSK, on its default sub-mode");
        e.set_psk_mode(tempo_core::psk::PskModeKind::Qpsk31, false)
            .unwrap();
        assert_eq!(mode(&e), "QPSK31");
        e.set_operating_mode("jtty", true);
        assert_eq!(mode(&e), "JTTY", "the modem, not the PSK sub-mode");
    }

    /// ⭐ THE STATUS NAMES THE PHONE MODE OF THE SAME MOMENT. A window that logs a contact by hand
    /// takes the band and the frequency from the snapshot and must not take SSB or FM from an older
    /// read of the settings. So the first snapshot after a change says it: a settings save, there and
    /// back, and a repeater tuned.
    #[test]
    fn the_status_names_the_phone_mode_at_once() {
        let mut e = station();
        let mode = |e: &Engine| e.snapshot().radio.phone_mode;
        assert_eq!(mode(&e), "ssb", "control: the default");
        for want in ["fm", "ssb"] {
            let mut s = e.settings().clone();
            s.phone_mode = want.into();
            e.apply_settings(s);
            assert_eq!(mode(&e), want);
        }
        e.repeater_tune(146.94, "minus", 0, 0.0).unwrap();
        let radio = e.snapshot().radio;
        assert_eq!(
            (radio.band.as_str(), radio.phone_mode.as_str()),
            ("2m", "fm")
        );
    }

    /// ⭐ IN PHONE THE STATUS NAMES THE MODE NEXUS PUTS THE RADIO IN, NOT THE SAVED ONE. The saved
    /// phone mode is SSB or FM and does not move when a mode is picked in the Mode panel, when a
    /// band change ends FM, or while an FM channel or a satellite holds the radio; a contact logged
    /// by hand went in on it. Every way to a phone mode, with the word the radio is commanded beside
    /// what the log form is told.
    #[test]
    fn in_phone_the_status_names_the_mode_the_radio_is_put_in() {
        use tempo_core::doppler::{DownlinkClass, Transponder};
        fn save(e: &mut Engine, mode: &str) {
            let mut s = e.settings().clone();
            s.phone_mode = mode.into();
            e.apply_settings(s);
        }
        fn is(e: &Engine, what: &str, radio: &str, log: &str) {
            assert_eq!(e.rig_mode_effective(), radio, "{what}: the radio");
            assert_eq!(e.snapshot().radio.phone_mode, log, "{what}: the log form");
        }
        let phone = |mhz: f64, band: &str| {
            let mut e = station();
            e.set_operating_mode("phone", false);
            e.set_frequency(mhz, band, "USB");
            e
        };

        // The Mode panel. Remote's choice has its own test, through its own road.
        let mut e = phone(144.3, "2m");
        is(&e, "to begin with", "USB", "ssb");
        for (pick, radio, log) in [
            (Some("FM"), "FM", "fm"),
            (Some("AM"), "AM", "am"),
            (Some("LSB"), "LSB", "ssb"),
            (None, "USB", "ssb"),
        ] {
            e.request_sideband_override(pick);
            is(&e, &format!("{pick:?} picked"), radio, log);
        }
        save(&mut e, "fm");
        is(&e, "FM in Settings", "FM", "fm");
        e.request_sideband_override(Some("USB"));
        is(&e, "USB picked over it", "USB", "ssb");
        e.request_sideband_override(Some("AM"));
        is(&e, "AM picked over it", "AM", "am");

        // A band change ends the pick.
        e.set_frequency(7.2, "40m", "LSB");
        is(&e, "40 m after an AM pick, FM in Settings", "LSB", "ssb");

        // A repeater, then HF: the saved FM stays and the radio does not.
        let mut e = phone(144.3, "2m");
        e.repeater_tune(146.94, "minus", 0, 0.0).unwrap();
        is(&e, "a repeater", "FM", "fm");
        e.set_frequency(14.25, "20m", "USB");
        assert_eq!(e.settings().phone_mode, "fm", "control: still saved");
        is(&e, "20 m after a repeater", "USB", "ssb");

        // A memory writes the saved mode, then tunes.
        save(&mut e, "fm");
        e.set_frequency(145.5, "2m", "USB");
        is(&e, "an FM memory", "FM", "fm");
        save(&mut e, "ssb");
        e.set_frequency(144.3, "2m", "USB");
        is(&e, "an SSB memory", "USB", "ssb");

        // An FM channel Phone keeps from the SSTV screen.
        let mut e = station();
        e.sstv_tune(144.5, "2m", "FM");
        e.set_operating_mode_keeping_dial("phone", true, true);
        is(&e, "Phone from the SSTV screen", "FM", "fm");

        // Satellites: the bird's mode, whatever is saved.
        let bird = |saved: &str, class| {
            let mut e = phone(144.3, "2m");
            save(&mut e, saved);
            let t = Transponder::channel(145_850_000, 436_795_000);
            e.set_sat_transponder(Some(("a bird".into(), 0, t)));
            e.sat_tune_nominal(class, 1_000_000);
            e
        };
        is(&bird("ssb", DownlinkClass::Fm), "an FM bird", "FM", "fm");
        is(&bird("fm", DownlinkClass::Usb), "an SSB bird", "USB", "ssb");

        // An image being sent puts the radio on a data word; the phone mode is the one it was.
        for (pick, radio, log) in [
            (None, "PKTUSB", "ssb"),
            (Some("FM"), "PKTFM", "fm"),
            (Some("AM"), "PKTUSB", "am"),
        ] {
            let mut e = phone(144.3, "2m");
            e.request_sideband_override(pick);
            e.set_sstv_sending(true);
            is(&e, &format!("an image over {pick:?}"), radio, log);
        }
    }

    /// ⭐ OUTSIDE PHONE THE STATUS NAMES THE MODE THE RADIO IS HELD IN. The Repeaters, Satellites
    /// and APRS screens put the radio on FM or a plain sideband and enter no section, so a contact
    /// logged by hand there went in as FT8, CW or whatever was operated before. Every section, every
    /// hold, with the word the radio is commanded beside what the log form is told.
    #[test]
    fn outside_phone_the_status_names_the_mode_the_radio_is_held_in() {
        use tempo_core::doppler::{DownlinkClass, Transponder};
        fn is(e: &Engine, what: &str, radio: &str, held: &str) {
            assert_eq!(e.rig_mode_effective(), radio, "{what}: the radio");
            assert_eq!(
                e.snapshot().radio.held_log_mode,
                held,
                "{what}: the log form"
            );
        }
        fn pick(e: &mut Engine, class: DownlinkClass) {
            let t = Transponder::channel(145_850_000, 436_795_000);
            e.set_sat_transponder(Some(("a bird".into(), 0, t)));
            e.sat_tune_nominal(class, 1_000_000);
        }
        // Section, and the word it commands by itself on 20 m.
        for (section, own) in [
            ("digital", "PKTUSB"),
            ("cw", "CW"),
            ("rtty", "PKTLSB"),
            ("keyboard", "PKTUSB"),
            ("jtty", "PKTUSB"),
            ("phone", "USB"),
        ] {
            // In Phone the status's phone mode answers, and this one stays empty.
            let held = |mode: &'static str| if section == "phone" { "" } else { mode };
            let on = || {
                let mut e = station();
                e.set_operating_mode(section, false);
                e
            };
            is(&on(), &format!("{section}, nothing held"), own, "");

            // A repeater, then each way back to the section's mode.
            let repeater = || {
                let mut e = on();
                e.repeater_tune(146.94, "minus", 0, 0.0).unwrap();
                is(&e, &format!("a repeater after {section}"), "FM", held("fm"));
                e
            };
            let mut e = repeater();
            e.set_frequency(14.25, "20m", "USB");
            is(&e, &format!("{section}: a QSY off the repeater"), own, "");
            let mut e = repeater();
            e.set_operating_mode("digital", false);
            is(&e, &format!("{section}: FT8 opened on it"), "PKTUSB", "");

            let mut e = on();
            e.aprs_tune(144.39).unwrap();
            is(&e, &format!("APRS after {section}"), "FM", held("fm"));
            e.set_operating_mode("digital", false);
            is(&e, &format!("{section}: FT8 after APRS"), "PKTUSB", "");

            // Birds on the Satellites screen. CW is worked in CW through a linear one.
            for (class, word) in [
                (DownlinkClass::Fm, "FM"),
                (DownlinkClass::Usb, "USB"),
                (DownlinkClass::Lsb, "LSB"),
            ] {
                let what = format!("{class:?} bird, Satellites screen after {section}");
                let (word, mode) = match (section, class) {
                    (_, DownlinkClass::Fm) => (word, "fm"),
                    ("cw", _) => ("CW", "cw"),
                    _ => (word, "ssb"),
                };
                let mut e = on();
                pick(&mut e, class);
                e.set_sat_screen_shown(None);
                is(&e, &what, word, held(mode));
                // Released, FM stays on the radio; the log form stays on its word, linear or FM.
                e.set_sat_transponder(None);
                assert_eq!(
                    e.snapshot().radio.held_log_mode,
                    held(mode),
                    "{what}, released"
                );
                if class.is_fm() {
                    assert_eq!(e.rig_mode_effective(), "FM", "{what}, released: the radio");
                }
            }
        }
    }

    /// …and never by the radio's word alone: digital modes on a plain sideband stay what they are, on
    /// the bands and through a bird from their own screen, and the screen opened last decides.
    #[test]
    fn a_digital_mode_on_a_plain_sideband_is_never_called_voice() {
        use tempo_core::doppler::{DownlinkClass, Transponder};
        let held = |e: &Engine| e.snapshot().radio.held_log_mode;
        let pick = |e: &mut Engine, class| {
            let t = Transponder::channel(145_850_000, 436_795_000);
            e.set_sat_transponder(Some(("a bird".into(), 0, t)));
            e.sat_tune_nominal(class, 1_000_000);
        };
        let plain = || {
            let mut e = station();
            e.set_operating_mode("digital", false);
            e.settings.data_modes_plain_ssb = true;
            e
        };
        let mut e = plain();
        assert_eq!(e.rig_mode_effective(), "USB", "control: plain SSB");
        assert_eq!(held(&e), "", "FT8 on the bands");
        e.set_sat_screen_shown(None);
        e.set_frequency(144.174, "2m", "USB");
        e.settings.data_modes_plain_ssb = true;
        assert_eq!(e.rig_mode_effective(), "USB", "control: plain SSB");
        assert_eq!(held(&e), "", "the Satellites screen, no bird held");

        // A linear bird from the FT screen, picked in the Satellites window of its own.
        let mut e = plain();
        pick(&mut e, DownlinkClass::Usb);
        e.settings.data_modes_plain_ssb = true;
        assert_eq!(e.rig_mode_effective(), "USB", "control: plain SSB");
        assert_eq!(held(&e), "", "FT8 through a linear bird");
        e.set_sat_screen_shown(None);
        assert_eq!(held(&e), "ssb", "worked by voice on the Satellites screen");
        let bird = e.settings.dial_mhz;
        e.settings.dial_mhz = 14.074;
        assert_eq!(e.rig_mode_effective(), "USB", "control: plain SSB");
        assert_eq!(held(&e), "", "the radio's own knob took it to 20 m FT8");
        e.settings.dial_mhz = bird;
        e.set_operating_mode("digital", false);
        assert_eq!(
            held(&e),
            "",
            "the FT screen opened with the bird still held"
        );

        // An FM bird has the radio on FM wherever it was picked, until an operating screen is opened.
        let mut e = plain();
        pick(&mut e, DownlinkClass::Fm);
        assert_eq!(held(&e), "fm", "picked in the Satellites window of its own");
        e.set_operating_mode("digital", false);
        assert_eq!(e.rig_mode_effective(), "FM", "control: the bird is held");
        assert_eq!(held(&e), "", "the FT screen opened after the pick");
        e.set_sat_screen_shown(None);
        assert_eq!(held(&e), "fm", "back on the Satellites screen");

        // CW up over an FM downlink is a CW contact; after FT8 the radio is on FM both ways.
        for (section, want) in [("cw", "cw"), ("digital", "fm")] {
            let mut e = station();
            e.set_operating_mode(section, false);
            pick(&mut e, DownlinkClass::Fm);
            e.set_sat_uplink_cw(true);
            e.set_sat_screen_shown(None);
            assert_eq!(e.rig_mode_effective(), "FM", "{section}: the downlink");
            assert_eq!(held(&e), want, "{section}, a CW uplink");
            e.set_sat_transponder(None);
            assert_eq!(held(&e), want, "{section}, a CW uplink, the pass over");
        }
    }

    /// ⭐ THE CONTACT IS WRITTEN UP WHEN THE BIRD HAS SET. The release took the word with it, so a
    /// voice contact went into the log as FT8, RTTY, PSK31, JTTY or CW. It stays until one of the
    /// things that end it, each of them here, and only that long.
    #[test]
    fn after_the_pass_the_log_form_stays_on_the_birds_mode() {
        use crate::settings::CwKeyerBackend;
        use tempo_core::doppler::{DownlinkClass, Transponder};
        let held = |e: &Engine| e.snapshot().radio.held_log_mode;
        let bird = |e: &mut Engine, label: &str| {
            let t = Transponder::channel(145_850_000, 436_795_000);
            e.set_sat_transponder(Some((label.into(), 0, t)));
        };
        let over = |section: &str| {
            let mut e = station();
            e.set_operating_mode(section, false);
            e.set_sat_screen_shown(None);
            bird(&mut e, "a bird");
            e.sat_tune_nominal(DownlinkClass::Usb, 1_000_000);
            e.set_sat_transponder(None);
            e
        };
        for (section, want) in [
            ("digital", "ssb"),
            ("rtty", "ssb"),
            ("keyboard", "ssb"),
            ("jtty", "ssb"),
            ("cw", "cw"),
        ] {
            let mut e = over(section);
            assert_eq!(held(&e), want, "{section}");
            e.set_sat_transponder(None);
            assert_eq!(held(&e), want, "{section}: Stop track after the pass");
            e.set_sat_screen_shown(None);
            assert_eq!(held(&e), want, "{section}: back on the Satellites screen");
            e.settings.dial_mhz = 14.074;
            assert_eq!(held(&e), "", "{section}: the radio's own knob, to 20 m");

            let mut e = over(section);
            e.set_operating_mode(section, false);
            assert_eq!(held(&e), "", "{section}: its screen opened again");
            e.set_sat_screen_shown(None);
            assert_eq!(held(&e), "", "{section}: and a look at Satellites after it");

            let mut e = over(section);
            e.set_frequency(144.174, "2m", "USB");
            assert_eq!(held(&e), "", "{section}: Nexus moved the dial");

            // The next bird, with nothing tuned for it, leaves the section's mode and not a word of
            // the last one.
            let mut e = over(section);
            e.set_frequency(144.174, "2m", "USB");
            bird(&mut e, "the next bird");
            e.set_sat_transponder(None);
            assert_eq!(held(&e), "", "{section}: a bird Nexus tuned nothing for");
        }

        // FT8 was opened with the bird up, then the Satellites screen again: what the form said
        // while the bird was up is what it says after.
        let mut e = station();
        e.set_sat_screen_shown(None);
        bird(&mut e, "a bird");
        e.sat_tune_nominal(DownlinkClass::Usb, 1_000_000);
        e.set_operating_mode("digital", false);
        e.set_sat_transponder(None);
        assert_eq!(held(&e), "", "FT8 through the bird, the pass over");

        // The sound card keyer has the radio on a sideband: SSB on the Satellites screen, both times.
        let mut e = station();
        e.settings.cw_keyer = CwKeyerBackend::Soundcard;
        e.set_operating_mode("cw", false);
        e.set_sat_screen_shown(None);
        bird(&mut e, "a bird");
        e.sat_tune_nominal(DownlinkClass::Usb, 1_000_000);
        assert_eq!(held(&e), "ssb", "the sound card keyer");
        e.set_sat_transponder(None);
        assert_eq!(held(&e), "ssb", "the sound card keyer, the pass over");
    }

    /// ⭐ A CONTACT WORKED ON A MODE'S OWN SCREEN IS THAT MODE'S. The bird is picked, the CW, RTTY, PSK
    /// or JTTY screen opened and the station worked there; back on the Satellites screen the form said
    /// SSB or FM for it, during the pass, after Lock on (which tunes the same bird again) and after the
    /// pass. The next bird picked is worked by voice again.
    #[test]
    fn a_contact_made_on_the_modes_own_screen_through_a_bird_keeps_that_mode() {
        use crate::settings::CwKeyerBackend;
        use tempo_core::doppler::{DownlinkClass, Transponder};
        let held = |e: &Engine| e.snapshot().radio.held_log_mode;
        let pick = |e: &mut Engine, label: &str, class| {
            let t = Transponder::channel(145_850_000, 436_795_000);
            e.set_sat_transponder(Some((label.into(), 0, t)));
            e.sat_tune_nominal(class, 1_000_000);
        };
        let mut wrong = Vec::new();
        for section in ["cw", "rtty", "keyboard", "jtty"] {
            for (class, voice) in [
                (DownlinkClass::Usb, "ssb"),
                (DownlinkClass::Lsb, "ssb"),
                (DownlinkClass::Fm, "fm"),
            ] {
                let mut e = station();
                e.settings.cw_keyer = CwKeyerBackend::Soundcard;
                e.set_operating_mode(section, false);
                e.set_sat_screen_shown(None);
                pick(&mut e, "a bird", class);
                assert_eq!(held(&e), voice, "control, {section} {class:?}: picked");
                e.set_operating_mode(section, false);
                assert_eq!(held(&e), "", "control, {section} {class:?}: its screen");
                e.set_sat_screen_shown(None);
                let during = held(&e);
                pick(&mut e, "a bird", class); // Lock on: the same bird, tuned again
                let locked = held(&e);
                e.set_sat_transponder(None);
                let after = held(&e);
                if [&during, &locked, &after].iter().any(|m| !m.is_empty()) {
                    wrong.push(format!(
                        "{section} {class:?}: during '{during}', Lock on '{locked}', after '{after}'"
                    ));
                }
                pick(&mut e, "the next bird", class);
                assert_eq!(held(&e), voice, "{section} {class:?}: the next bird");
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
    }

    /// ⭐ THE SATELLITES SCREEN'S OWN LOG STRIP IS TOLD THE SAME. An empty `held_log_mode` means "the
    /// section's mode" to the Logbook, and to the strip "nothing known", for the section there is one
    /// opened before. So the status says when it is this contact's (`sat_section_mode`).
    #[test]
    fn the_status_says_when_a_birds_contact_was_made_in_the_sections_own_mode() {
        use crate::settings::CwKeyerBackend;
        use tempo_core::doppler::{DownlinkClass, Transponder};
        fn is(e: &Engine, what: &str, held: &str, own: bool) {
            let r = e.snapshot().radio;
            assert_eq!(
                (r.held_log_mode.as_str(), r.sat_section_mode),
                (held, own),
                "{what}"
            );
        }
        let hold = |e: &mut Engine, label: &str| {
            let t = Transponder::channel(145_850_000, 436_795_000);
            e.set_sat_transponder(Some((label.into(), 0, t)));
        };
        for section in ["cw", "rtty", "keyboard", "jtty"] {
            for (class, voice) in [
                (DownlinkClass::Usb, "ssb"),
                (DownlinkClass::Lsb, "ssb"),
                (DownlinkClass::Fm, "fm"),
            ] {
                let at = |step: &str| format!("{section} {class:?}: {step}");
                let pick = |e: &mut Engine, label: &str| {
                    hold(e, label);
                    e.sat_tune_nominal(class, 1_000_000);
                };
                let worked = || {
                    let mut e = station();
                    e.settings.cw_keyer = CwKeyerBackend::Soundcard;
                    e.set_operating_mode(section, false);
                    e.set_sat_screen_shown(None);
                    is(&e, &at("no bird"), "", false);
                    pick(&mut e, "a bird");
                    is(&e, &at("picked"), voice, false);
                    e.set_operating_mode(section, false);
                    is(&e, &at("its screen"), "", true);
                    e.set_sat_screen_shown(None);
                    is(&e, &at("back on Satellites"), "", true);
                    pick(&mut e, "a bird");
                    is(&e, &at("Lock on"), "", true);
                    e
                };
                let over = || {
                    let mut e = worked();
                    e.set_sat_transponder(None);
                    e.set_sat_transponder(None); // Stop track after the pass
                    e.set_sat_screen_shown(None);
                    is(&e, &at("the pass over"), "", true);
                    e
                };
                let mut e = worked();
                pick(&mut e, "the next bird");
                is(&e, &at("the next bird"), voice, false);
                e.set_sat_transponder(None);
                is(&e, &at("the next bird, its pass over"), voice, false);
                // What ends it after the pass.
                let mut e = over();
                e.set_frequency(144.174, "2m", "USB");
                is(&e, &at("Nexus moved the dial"), "", false);
                let mut e = over();
                e.set_operating_mode(section, false);
                is(&e, &at("a screen opened after the pass"), "", false);
                let mut e = over();
                let id = e.add_radio();
                e.set_active_radio(id);
                is(&e, &at("another radio"), "", false);
            }

            // Doppler off, so nothing is tuned: the bird is worked by voice for all Nexus knows, until
            // the section's screen is opened with it held.
            let mut e = station();
            e.set_operating_mode(section, false);
            e.set_sat_screen_shown(None);
            hold(&mut e, "a bird");
            is(&e, &format!("{section}: held, not tuned"), "", false);
            e.set_operating_mode(section, false);
            e.set_sat_screen_shown(None);
            is(&e, &format!("{section}: not tuned, its screen"), "", true);
        }
        // Where the radio keys the CW the held word says CW already.
        let mut e = station();
        e.set_operating_mode("cw", false);
        e.set_sat_screen_shown(None);
        hold(&mut e, "a bird");
        e.sat_tune_nominal(DownlinkClass::Usb, 1_000_000);
        e.set_operating_mode("cw", false);
        is(&e, "CW keyed by the radio", "cw", false);
    }

    /// What the log form and the strip are told of a bird worked by voice after `section`'s screen was
    /// opened with it held: `held_log_mode` and `sat_section_mode`.
    fn log_words(e: &Engine) -> (String, bool) {
        let r = e.snapshot().radio;
        (r.held_log_mode, r.sat_section_mode)
    }

    /// The bird held and tuned on the Satellites screen, `section`'s screen opened, and back.
    fn worked_on_its_screen(section: &str, class: tempo_core::doppler::DownlinkClass) -> Engine {
        let mut e = station();
        e.settings.cw_keyer = crate::settings::CwKeyerBackend::Soundcard;
        e.set_sat_screen_shown(None);
        lock_on(&mut e, class);
        e.set_operating_mode(section, false);
        e.set_sat_screen_shown(None);
        assert_eq!(
            log_words(&e),
            (String::new(), true),
            "control, {section} {class:?}: its screen, and back"
        );
        e
    }

    /// Lock on, and a click on the same transponder: the same pick.
    fn lock_on(e: &mut Engine, class: tempo_core::doppler::DownlinkClass) {
        let t = tempo_core::doppler::Transponder::channel(145_850_000, 436_795_000);
        e.set_sat_transponder(Some(("a bird".into(), 0, t)));
        e.sat_tune_nominal(class, 1_000_000);
    }

    const OWN_MODES: [&str; 4] = ["cw", "rtty", "keyboard", "jtty"];
    const BIRDS: [(tempo_core::doppler::DownlinkClass, &str); 3] = [
        (tempo_core::doppler::DownlinkClass::Usb, "ssb"),
        (tempo_core::doppler::DownlinkClass::Lsb, "ssb"),
        (tempo_core::doppler::DownlinkClass::Fm, "fm"),
    ];

    /// ⭐ THE BIRD PICKED AHEAD OF ITS PASS, CW OR DATA ON 20 M MEANWHILE, THEN LOCK ON. That brings the
    /// radio back to the bird, a new start: a voice contact after it was logged in the mode of 20 m.
    #[test]
    fn lock_on_after_nexus_tuned_the_radio_away_starts_on_the_birds_voice_mode() {
        for section in OWN_MODES {
            for (class, voice) in BIRDS {
                let mut e = worked_on_its_screen(section, class);
                e.set_operating_mode(section, false);
                e.set_frequency(14.030, "20m", "USB");
                e.set_sat_screen_shown(None);
                lock_on(&mut e, class);
                let want = (voice.to_string(), false);
                assert_eq!(log_words(&e), want, "{section} {class:?}: Lock on");
                e.set_sat_transponder(None);
                assert_eq!(log_words(&e), want, "{section} {class:?}: the pass over");
            }
        }
    }

    /// ⭐ KEYED AT THE RADIO ON THE SATELLITES SCREEN IS A CONTACT BY VOICE. After one worked on the CW,
    /// RTTY, PSK or JTTY screen, every later voice contact of the pass was logged in that mode.
    #[test]
    fn the_radios_own_ptt_on_the_satellites_screen_says_voice() {
        for section in OWN_MODES {
            for (class, voice) in BIRDS {
                let at = |step: &str| format!("{section} {class:?}: {step}");
                let (own, by_voice) = ((String::new(), true), (voice.to_string(), false));
                let mut e = worked_on_its_screen(section, class);
                e.observe_rig_ptt(false);
                assert_eq!(
                    log_words(&e),
                    own,
                    "{}",
                    at("the radio says it is not keyed")
                );
                // The first read after an over of Nexus's own can still say keyed.
                e.observe_loop_keyed(true);
                e.observe_rig_ptt(true);
                e.observe_loop_keyed(false);
                e.observe_rig_ptt(true);
                e.observe_rig_ptt(false);
                assert_eq!(log_words(&e), own, "{}", at("the end of Nexus's own over"));

                e.observe_rig_ptt(true);
                assert_eq!(log_words(&e), by_voice, "{}", at("the mic"));
                e.observe_rig_ptt(false);
                assert_eq!(log_words(&e), by_voice, "{}", at("the mic let go"));

                // The next one in the section's mode is that mode's again, keyed at the radio or not.
                e.set_operating_mode(section, false);
                e.observe_rig_ptt(true);
                e.observe_rig_ptt(false);
                e.set_sat_screen_shown(None);
                assert_eq!(log_words(&e), own, "{}", at("its screen again"));
            }
        }
        // With no bird held the radio's PTT says nothing about one.
        let mut e = station();
        e.set_operating_mode("rtty", false);
        e.set_sat_screen_shown(None);
        e.observe_rig_ptt(true);
        assert_eq!(log_words(&e), (String::new(), false), "no bird");
    }

    /// ⭐ A SATELLITES WINDOW OF ITS OWN, DOPPLER CORRECTION OFF, the main window on CW or data: Nexus tunes
    /// nothing for the bird, so it is worked by voice for all it knows, as on the Satellites screen.
    #[test]
    fn a_bird_nexus_does_not_tune_picked_in_its_own_window_is_not_the_sections() {
        for section in OWN_MODES {
            let mut e = station();
            e.set_operating_mode(section, false);
            let t = tempo_core::doppler::Transponder::channel(145_850_000, 436_795_000);
            e.set_sat_transponder(Some(("a bird".into(), 0, t)));
            assert_eq!(log_words(&e), (String::new(), false), "{section}: picked");
            e.set_operating_mode(section, false);
            assert_eq!(
                log_words(&e),
                (String::new(), true),
                "{section}: its screen opened"
            );
        }
    }

    /// Another radio is another contact: the word the pass left does not go with the switch.
    #[test]
    fn a_radio_switch_ends_the_mode_a_pass_left() {
        let mut e = station();
        e.settings.dial_mhz = 436.795;
        e.set_sat_screen_shown(Some("ssb"));
        assert_eq!(e.snapshot().radio.held_log_mode, "ssb", "control");
        let id = e.add_radio();
        e.set_active_radio(id);
        e.settings.dial_mhz = 436.795;
        assert_eq!(e.snapshot().radio.held_log_mode, "");
    }

    /// A restart releases the bird as well. The main window, back on the Satellites screen, hands
    /// over the word it last read, which counts only while nothing has happened since launch.
    #[test]
    fn after_a_restart_the_form_takes_the_word_the_satellites_screen_kept() {
        let held = |e: &Engine| e.snapshot().radio.held_log_mode;
        let launched = || {
            let mut e = station();
            e.settings.dial_mhz = 436.795;
            e
        };
        for word in ["ssb", "fm", "cw"] {
            let mut e = launched();
            e.set_sat_transponder(None); // the rotor's STOP, with nothing held, ends nothing
            e.set_sat_screen_shown(Some(word));
            assert_eq!(held(&e), word);
            e.set_operating_mode("digital", false);
            assert_eq!(held(&e), "", "{word}: FT8 opened");
            e.set_sat_screen_shown(Some(word));
            assert_eq!(
                held(&e),
                "",
                "{word}: too late, FT8 was opened since launch"
            );
        }
        for word in [None, Some(""), Some("FT8")] {
            let mut e = launched();
            e.set_sat_screen_shown(word);
            assert_eq!(held(&e), "", "{word:?}");
        }
    }

    /// A mode turned at the radio itself is read back and shown, and is not taken up: Nexus still
    /// commands its own, and that is the one the log form gets.
    #[test]
    fn a_mode_turned_at_the_radio_is_read_back_and_not_the_status_phone_mode() {
        let mut e = station();
        e.set_operating_mode("phone", false);
        e.set_frequency(144.3, "2m", "USB");
        e.observe_rig_mode("FM".into());
        let radio = e.snapshot().radio;
        assert_eq!(radio.rig_mode.as_deref(), Some("FM"), "known, and shown");
        assert_eq!(e.rig_mode_effective(), "USB");
        assert_eq!(radio.phone_mode, "ssb");
    }

    /// A status from a station older than the field still reads, and says nothing rather than SSB.
    #[test]
    fn a_status_without_the_phone_mode_reads_as_not_said() {
        let mut v = serde_json::to_value(station().snapshot().radio).unwrap();
        assert!(v.as_object_mut().unwrap().remove("phoneMode").is_some());
        assert!(v.as_object_mut().unwrap().remove("heldLogMode").is_some());
        assert!(v
            .as_object_mut()
            .unwrap()
            .remove("satSectionMode")
            .is_some());
        let radio: crate::dto::RadioStatus = serde_json::from_value(v).unwrap();
        assert_eq!(radio.phone_mode, "");
        assert_eq!(radio.held_log_mode, "");
        assert!(!radio.sat_section_mode);
    }

    /// JTTY keeps no dial memory, and above all never writes a JTTY dial into PSK's: both modems
    /// are the Keyboard section, and its (band, section) cell is PSK's. PSK on 14.0712, JTTY
    /// tuned off its frequency, then PSK again comes back to 14.0712, and JTTY to 14.090.
    #[test]
    fn a_jtty_dial_never_becomes_psks_memory() {
        let mut e = station();
        e.set_operating_mode("keyboard", true);
        e.set_frequency(14.0712, "20m", "USB");
        e.set_operating_mode("jtty", true);
        assert_eq!(e.settings().dial_mhz, 14.090);
        e.set_frequency(14.0915, "20m", "USB");
        e.set_operating_mode("keyboard", true);
        assert_eq!(e.settings().dial_mhz, 14.0712, "PSK's own dial");
        e.set_operating_mode("jtty", true);
        assert_eq!(
            e.settings().dial_mhz,
            14.090,
            "WSJT-X's frequency, not a memory"
        );
        e.set_frequency(14.0915, "20m", "USB");
        e.set_operating_mode("phone", true);
        e.set_operating_mode("keyboard", true);
        assert_eq!(
            e.settings().dial_mhz,
            14.0712,
            "through another section too"
        );
    }

    /// The JTTY frequency is taken only where the operator's class may run data there, judged
    /// where WSJT-X puts JTTY's transmit offset (1500 Hz up): a Technician has no 20 m data, so
    /// the dial stays put, and has 10 m data, so 28.090 is taken.
    #[test]
    fn a_jtty_frequency_outside_the_class_leaves_the_dial_put() {
        use crate::settings::LicenseClass;
        let mut e = station();
        e.settings.license_class = LicenseClass::Technician;
        e.set_frequency(14.074, "20m", "USB");
        e.set_operating_mode("jtty", true);
        assert_eq!(e.settings().dial_mhz, 14.074, "no Technician data on 20 m");
        e.set_frequency(28.074, "10m", "USB");
        e.set_operating_mode("phone", false);
        e.set_operating_mode("jtty", true);
        assert_eq!(
            e.settings().dial_mhz,
            28.090,
            "control: 10 m data is a Technician's"
        );
    }

    /// The modem is section state, kept across a Settings save as the section is: a whole-struct
    /// save from a panel loaded while the station was in PSK does not move it out of JTTY.
    #[test]
    fn a_settings_save_keeps_the_live_modem() {
        let mut e = station();
        e.set_operating_mode("keyboard", false);
        let stale = e.settings().clone();
        e.set_operating_mode("jtty", false);
        e.apply_settings(stale);
        assert_eq!(e.settings().keyboard_modem, KeyboardModem::Jtty);
        assert!(e.jtty_section());
    }

    // ── The Phone tab on the SSTV screen ────────────────────────────────────────────────────
    //
    // The operator, 2026-10-20: "when on sstv and changing to phone, it should not switch to
    // phone frequency until I tell it to". The SSTV screen claims no section on entry, so the
    // station may still be in FT8's when the operator gets there (the rig's own knob, a launch),
    // and the ordinary Phone tab then homed to the segment default.

    /// A General on 20 m FT8, where an operator usually comes to the SSTV screen from.
    fn general_on_ft8() -> Engine {
        let mut e = Engine::new("K1ABC", "EN50", 0);
        e.set_license_class("general");
        e.set_operating_mode("digital", false);
        e.set_frequency(14.074, "20m", "USB");
        e
    }

    /// The rig's own VFO knob, after the CAT link's first word.
    fn knob(e: &mut Engine, hz: u64) {
        e.rig_dial_seen = true;
        e.observe_rig_freq(hz);
    }

    /// The Phone tab pressed on the SSTV screen, as the app sends it (`keepDial`)…
    fn phone_tab_on_the_sstv_screen(e: &mut Engine, arm_manual: bool) {
        e.set_operating_mode_keeping_dial("phone", true, arm_manual);
    }

    /// …and the entry it prepares.
    fn prepared_on_the_sstv_screen(e: &Engine) -> ModeEntry {
        e.prepare_mode_entry_keeping_dial("phone", true)
    }

    fn assert_dial(e: &Engine, mhz: f64, why: &str) {
        let dial = e.settings().dial_mhz;
        assert!((dial - mhz).abs() < 1e-9, "{why}: the dial is {dial}");
    }

    #[test]
    fn a_channel_pick_then_the_phone_tab_keeps_the_dial_with_no_qsy() {
        let mut e = general_on_ft8();
        e.sstv_tune(14.230, "20m", "USB");
        assert_eq!(
            prepared_on_the_sstv_screen(&e).frequency,
            None,
            "no QSY prepared, not even to the dial it is already on"
        );
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_eq!(e.settings().operating_mode, OperatingMode::Phone);
        assert_dial(&e, 14.230, "the 20 m image channel stays");
    }

    #[test]
    fn an_image_frequency_tuned_on_the_rig_survives_the_phone_tab() {
        let mut e = general_on_ft8();
        knob(&mut e, 14_230_000);
        assert_eq!(
            e.settings().operating_mode,
            OperatingMode::Digital,
            "premise: the SSTV screen claimed no section, so this is still FT8's"
        );
        assert_eq!(
            prepared_on_the_sstv_screen(&e).frequency,
            None,
            "no QSY prepared from the knob's 14.230"
        );
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_eq!(e.settings().operating_mode, OperatingMode::Phone);
        assert_dial(
            &e,
            14.230,
            "the knob's 14.230 stays, not the 14.225 segment default",
        );
    }

    #[test]
    fn the_dial_the_app_launched_on_survives_the_phone_tab() {
        let mut e = Engine::with_settings(Settings {
            band: "20m".into(),
            dial_mhz: 14.230,
            sideband: "USB".into(),
            operating_mode: OperatingMode::Digital,
            license_class: crate::settings::LicenseClass::General,
            ..Settings::default()
        });
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_eq!(e.settings().operating_mode, OperatingMode::Phone);
        assert_dial(&e, 14.230, "launched on the SSTV screen on 14.230");
    }

    #[test]
    fn a_dial_phone_may_not_transmit_on_still_homes_from_the_sstv_screen() {
        // 40 m SSTV, 7.171 LSB, sits below a General's 7.175 phone edge.
        let mut e = general_on_ft8();
        e.sstv_tune(7.171, "40m", "LSB");
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_dial(
            &e,
            7.1778,
            "General, 40 m image channel: the phone home clear of the edge",
        );
        assert_eq!(e.settings().sideband, "LSB");
        // 10 m SSTV, 28.680, is outside a Technician's 28.300-28.500.
        let mut e = Engine::new("K1ABC", "EN50", 0);
        e.set_license_class("technician");
        e.sstv_tune(28.680, "10m", "USB");
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_dial(
            &e,
            28.300,
            "Technician, 10 m image channel: the 10 m phone home",
        );
        // A visit to the SSTV screen that tuned nothing: FT8's 14.074 is no phone frequency.
        let mut e = general_on_ft8();
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_dial(&e, 14.225, "FT8's 14.074: the phone segment default");
        // CW's 14.040 likewise, with a remembered Phone dial: the memory wins, as always.
        let mut e = general_on_ft8();
        e.set_operating_mode("phone", true);
        e.set_frequency(14.240, "20m", "USB");
        e.set_operating_mode("cw", true);
        e.set_frequency(14.040, "20m", "USB");
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_dial(&e, 14.240, "CW's 14.040: the Phone memory");
    }

    #[test]
    fn every_other_phone_entry_still_homes_as_before() {
        // The knob's 14.230 again, but the Phone tab pressed on the FT8 screen.
        let mut e = general_on_ft8();
        knob(&mut e, 14_230_000);
        e.set_operating_mode("phone", true);
        assert_dial(&e, 14.225, "FT8 screen, knob on 14.230");
        let mut e = general_on_ft8();
        e.set_operating_mode("cw", true);
        e.set_frequency(14.040, "20m", "USB");
        e.set_operating_mode("phone", true);
        assert_dial(&e, 14.225, "CW on 14.040");
        let mut e = general_on_ft8();
        e.set_operating_mode("phone", true);
        assert_dial(&e, 14.225, "FT8 on 14.074");
        let mut e = general_on_ft8();
        e.set_operating_mode("rtty", true);
        assert!(
            e.settings().dial_mhz < 14.150,
            "premise: RTTY's watering hole"
        );
        e.set_operating_mode("phone", true);
        assert_dial(&e, 14.225, "RTTY");
        // Phone → CW drops to the CW activity default, then to CW's own memory.
        let mut e = general_on_ft8();
        e.set_operating_mode("phone", true);
        e.set_operating_mode("cw", true);
        assert_dial(&e, 14.030, "Phone → CW, nothing remembered");
        e.set_frequency(14.045, "20m", "USB");
        e.set_operating_mode("phone", true);
        e.set_operating_mode("cw", true);
        assert_dial(&e, 14.045, "Phone → CW, CW's memory");
    }

    #[test]
    fn a_held_pass_still_owns_the_dial_from_the_sstv_screen() {
        // A dial Phone may not transmit on homes, and the home stands down for the pass.
        let mut e = general_on_ft8();
        e.set_frequency(14.040, "20m", "USB");
        e.sat_dial_owner = Some(("test-pass".into(), 0));
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_dial(&e, 14.040, "the pass keeps its dial");
        assert!(e.sat_dial_owner.is_some());
    }

    #[test]
    fn after_the_sstv_screen_phone_returns_where_the_operator_left_it() {
        for how in ["a channel pick", "the rig's knob"] {
            let mut e = general_on_ft8();
            if how == "a channel pick" {
                e.sstv_tune(14.230, "20m", "USB");
            } else {
                knob(&mut e, 14_230_000);
            }
            phone_tab_on_the_sstv_screen(&mut e, true);
            e.set_operating_mode("cw", true);
            e.set_operating_mode("phone", true);
            assert_dial(&e, 14.230, how);
            assert_eq!(
                e.freq_memory[&("20m".into(), OperatingMode::Phone)].0,
                14.230,
                "{how}: the Phone cell"
            );
        }
        // A tune in Phone after the SSTV screen is the memory from then on.
        let mut e = general_on_ft8();
        e.sstv_tune(14.230, "20m", "USB");
        phone_tab_on_the_sstv_screen(&mut e, true);
        e.set_frequency(14.245, "20m", "USB");
        e.set_operating_mode("cw", true);
        e.set_operating_mode("phone", true);
        assert_dial(&e, 14.245, "the tune made in Phone");
    }

    #[test]
    fn a_dial_nobody_tuned_is_kept_but_never_remembered_as_the_operators() {
        // Launched on 14.230. Kept; but the restart rule stands: a dial of unknown provenance
        // (it may be last session's machinery channel) is never handed to Phone's memory.
        let mut e = Engine::with_settings(Settings {
            band: "20m".into(),
            dial_mhz: 14.230,
            sideband: "USB".into(),
            operating_mode: OperatingMode::Digital,
            license_class: crate::settings::LicenseClass::General,
            ..Settings::default()
        });
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_dial(&e, 14.230, "launched: kept");
        e.set_operating_mode("cw", true);
        e.set_operating_mode("phone", true);
        assert_dial(&e, 14.225, "launched: not remembered");
        // The CAT link's first word, mid-session, while the operator's 40 m dial still stands.
        let mut e = general_on_ft8();
        e.set_frequency(7.074, "40m", "USB");
        e.observe_rig_freq(14_230_000);
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_dial(&e, 14.230, "the link's first word: kept");
        e.set_operating_mode("cw", true);
        e.set_operating_mode("phone", true);
        assert_dial(&e, 14.225, "the link's first word: not remembered");
    }

    #[test]
    fn a_kept_iss_downlink_is_never_remembered_as_the_operators_phone_dial() {
        let mut e = Engine::new("K1ABC", "EN50", 0);
        e.set_license_class("extra");
        e.set_operating_mode("phone", false);
        e.set_frequency(146.520, "2m", "FM"); // the operator's own 2 m phone dial
        e.set_operating_mode("digital", true);
        e.tune_channel(145.800, "2m", "FM"); // the ISS pass on the SSTV screen: the app's channel
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_dial(&e, 145.800, "kept: Phone may transmit on 2 m");
        e.set_operating_mode("cw", true);
        e.set_operating_mode("phone", true);
        assert_dial(
            &e,
            146.520,
            "the operator's own 2 m dial, never the ISS downlink",
        );
    }

    #[test]
    fn the_phone_tab_on_the_sstv_screen_arms_as_every_entry_arms() {
        let mut e = general_on_ft8();
        knob(&mut e, 14_230_000);
        assert!(!e.tx_enabled(), "premise: FT8 is disarmed");
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert!(e.tx_enabled(), "nothing stopped: Phone arms");
        let mut e = general_on_ft8();
        knob(&mut e, 14_230_000);
        e.halt_tx();
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert!(!e.tx_enabled(), "after Stop TX: still off");
        let mut e = general_on_ft8();
        knob(&mut e, 14_230_000);
        phone_tab_on_the_sstv_screen(&mut e, false);
        assert!(!e.tx_enabled(), "from afar: nothing arms");
        assert_dial(&e, 14.230, "from afar the dial stays too");
    }

    // ── A 2 m FM image channel kept in Phone ────────────────────────────────────────────────
    //
    // The rule: a kept FM channel keeps commanding FM in Phone. On the SSTV
    // screen a 2 m FM channel (144.500) holds the rig in FM: `sstv_tune` arms the FM-channel hold.
    // Phone pressed there kept the dial, but the section entry ended the hold, and Phone's own
    // policy (USB for a station whose phone mode is SSB) put the rig in USB on an FM channel.

    /// The Phone tab on the SSTV screen with Phone already the section the app homed for: nothing
    /// follows, and the screen still asks to keep the dial (`keepDial` without `followFreq`).
    fn phone_tab_on_the_sstv_screen_already_homed(e: &mut Engine) {
        e.set_operating_mode_keeping_dial("phone", false, true);
    }

    /// Phone re-entered from a screen that is not the SSTV screen, with Phone already the section
    /// homed for: a glance at the map and back, or the rail's Phone button.
    fn phone_from_another_screen(e: &mut Engine) {
        e.set_operating_mode("phone", false);
    }

    /// A General on 20 m FT8 who picked the 2 m SSTV FM calling channel on the SSTV screen.
    fn on_the_2m_fm_image_channel() -> Engine {
        let mut e = general_on_ft8();
        e.sstv_tune(144.500, "2m", "FM");
        assert_eq!(
            e.rig_mode_effective(),
            "FM",
            "premise: the SSTV screen holds FM on its channel"
        );
        e
    }

    #[test]
    fn a_kept_2m_fm_image_channel_keeps_commanding_fm_in_phone() {
        for (how, already_homed) in [("Phone followed", false), ("Phone already homed", true)] {
            let mut e = on_the_2m_fm_image_channel();
            if already_homed {
                phone_tab_on_the_sstv_screen_already_homed(&mut e);
            } else {
                phone_tab_on_the_sstv_screen(&mut e, true);
            }
            assert_eq!(e.settings().operating_mode, OperatingMode::Phone, "{how}");
            assert_dial(&e, 144.500, how);
            assert_eq!(
                e.rig_mode_effective(),
                "FM",
                "{how}: the kept FM channel, not USB"
            );
            assert!(
                e.snapshot().radio.fm_channel,
                "{how}: the Phone cockpit is told"
            );
        }
    }

    #[test]
    fn an_fm_channel_phone_may_not_transmit_on_homes_when_followed_and_stays_fm_otherwise() {
        // 29.600, the 10 m FM calling channel, is outside a Technician's 28.300-28.500 phone.
        let technician_on_29_6 = || {
            let mut e = Engine::new("K1ABC", "EN50", 0);
            e.set_license_class("technician");
            e.sstv_tune(29.600, "10m", "FM");
            assert_eq!(
                e.rig_mode_effective(),
                "FM",
                "premise: the SSTV screen holds FM"
            );
            e
        };
        // Followed: Phone homes to the Technician's 10 m phone home, as before, in Phone's mode.
        let mut e = technician_on_29_6();
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_dial(&e, 28.300, "followed: the 10 m phone home");
        assert_eq!(e.rig_mode_effective(), "USB", "followed: Phone's own mode");
        // Already homed: nothing moves, as before, and the channel stays FM to listen on.
        let mut e = technician_on_29_6();
        phone_tab_on_the_sstv_screen_already_homed(&mut e);
        assert_dial(&e, 29.600, "already homed: nothing moves");
        assert_eq!(
            e.rig_mode_effective(),
            "FM",
            "already homed: the kept FM channel"
        );
    }

    #[test]
    fn the_kept_fm_channel_lasts_until_the_dial_moves_off_it() {
        // A glance at the map and back re-enters Phone and moves nothing.
        let mut e = on_the_2m_fm_image_channel();
        phone_tab_on_the_sstv_screen(&mut e, true);
        phone_from_another_screen(&mut e);
        assert_eq!(e.rig_mode_effective(), "FM", "a glance at the map and back");
        // A nudge of the rig's knob inside the channel is tuning, not leaving it.
        knob(&mut e, 144_502_000);
        assert_eq!(e.rig_mode_effective(), "FM", "a nudge of the knob");
        // Off the channel, Phone's own policy: USB on 2 m for this station…
        e.set_frequency(144.200, "2m", "USB");
        assert_eq!(e.rig_mode_effective(), "USB", "tuned to 144.200");
        assert!(!e.snapshot().radio.fm_channel, "tuned to 144.200: told");
        // …and the channel is not brought back by entering Phone again.
        phone_from_another_screen(&mut e);
        assert_eq!(e.rig_mode_effective(), "USB", "Phone again on 144.200");
        // Another band, likewise.
        let mut e = on_the_2m_fm_image_channel();
        phone_tab_on_the_sstv_screen(&mut e, true);
        e.set_frequency(14.230, "20m", "USB");
        assert_eq!(e.rig_mode_effective(), "USB", "tuned to 20 m");
        // Another section ends it too: CW, then Phone back on the remembered 144.500.
        let mut e = on_the_2m_fm_image_channel();
        phone_tab_on_the_sstv_screen(&mut e, true);
        e.set_operating_mode("cw", true);
        assert_eq!(e.rig_mode_effective(), "CW", "CW");
        e.set_operating_mode("phone", true);
        assert_dial(&e, 144.500, "Phone's remembered dial");
        assert_eq!(
            e.rig_mode_effective(),
            "USB",
            "Phone's own policy after another section"
        );
        // …even one entered without moving the dial: FT8 re-asserted with no follow.
        let mut e = on_the_2m_fm_image_channel();
        phone_tab_on_the_sstv_screen(&mut e, true);
        e.set_operating_mode("digital", false);
        assert_eq!(e.rig_mode_effective(), "PKTUSB", "FT8 with no QSY");
        // A hold another screen sets after the kept channel was left is not Phone's: a repeater
        // tuned in the Program section ends with Phone as it always has (the station's phone mode
        // then commands FM, which the repeater tune writes).
        let mut e = on_the_2m_fm_image_channel();
        phone_tab_on_the_sstv_screen(&mut e, true);
        e.set_frequency(144.200, "2m", "USB");
        e.repeater_tune(146.940, "minus", 0, 0.0).unwrap();
        phone_from_another_screen(&mut e);
        assert!(
            !e.snapshot().radio.fm_channel,
            "a repeater's hold ends with Phone"
        );
        assert_eq!(e.rig_mode_effective(), "FM", "the station's phone mode");
    }

    #[test]
    fn the_operators_own_mode_pick_takes_the_kept_channel_back() {
        // AUTO on the kept channel is FM: what the channel needs.
        let mut e = on_the_2m_fm_image_channel();
        phone_tab_on_the_sstv_screen(&mut e, true);
        e.request_sideband_override(None);
        assert_eq!(e.rig_mode_effective(), "FM", "AUTO on the kept channel");
        // A pick in the cockpit's mode picker is the operator's own word, and is commanded…
        e.request_sideband_override(Some("USB"));
        assert_eq!(e.rig_mode_effective(), "USB", "the operator's USB pick");
        // …and AUTO afterwards is Phone's own policy: the pick gave the channel back.
        e.request_sideband_override(None);
        assert_eq!(e.rig_mode_effective(), "USB", "AUTO after a pick");
    }

    #[test]
    fn every_other_phone_mode_is_as_before() {
        // HF: the band's sideband on a kept SSB image channel.
        let mut e = general_on_ft8();
        e.sstv_tune(14.230, "20m", "USB");
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_eq!(e.rig_mode_effective(), "USB", "20 m image channel");
        let mut e = Engine::new("K1ABC", "EN50", 0);
        e.set_license_class("extra");
        e.sstv_tune(7.171, "40m", "LSB");
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_dial(&e, 7.171, "an Extra may talk on 7.171");
        assert_eq!(e.rig_mode_effective(), "LSB", "40 m image channel");
        // An FM word on HF commands nothing: the 29 MHz floor. Nor is it kept, to come back when
        // the knob later turns up to 2 m.
        let mut e = general_on_ft8();
        e.sstv_tune(14.230, "20m", "FM");
        assert!(
            !e.snapshot().radio.fm_channel,
            "an FM word on 20 m holds nothing"
        );
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_eq!(e.rig_mode_effective(), "USB", "an FM word on 20 m");
        knob(&mut e, 144_500_000);
        assert_eq!(
            e.rig_mode_effective(),
            "USB",
            "the knob up to 144.500 afterwards"
        );
        // Phone from the rail on 2 m, not from the SSTV screen: the station's phone mode.
        for (phone_mode, want) in [("ssb", "USB"), ("fm", "FM")] {
            let mut e = general_on_ft8();
            e.settings.phone_mode = phone_mode.into();
            e.set_frequency(144.174, "2m", "USB"); // FT8 on 2 m
            e.set_operating_mode("phone", true);
            assert_eq!(
                e.rig_mode_effective(),
                want,
                "FT8 on 2 m, then Phone; phone mode {phone_mode}"
            );
        }
        // …and on the SSTV screen's own FM channel when another screen came between.
        let mut e = on_the_2m_fm_image_channel();
        phone_from_another_screen(&mut e);
        assert_eq!(
            e.rig_mode_effective(),
            "USB",
            "SSTV, the map, then Phone already homed"
        );
        let mut e = on_the_2m_fm_image_channel();
        e.set_operating_mode("phone", true);
        assert_eq!(
            e.rig_mode_effective(),
            "USB",
            "SSTV, the map, then Phone following"
        );
        // APRS's FM ends with Phone, from the SSTV screen too, as it always has.
        let mut e = general_on_ft8();
        e.aprs_tune(144.390).unwrap();
        assert_eq!(e.rig_mode_effective(), "FM", "premise: APRS holds FM");
        phone_tab_on_the_sstv_screen(&mut e, true);
        assert_eq!(e.rig_mode_effective(), "USB", "APRS's channel");
    }

    /// ⭐ NO HOME IS AN ALLOCATION EDGE (the QO-100 report: entering Phone on 3 cm with no
    /// remembered dial commanded the radio to 10000.000 MHz, the band's bottom edge, because the
    /// phone home fell back to the segment start; CW did the same, having no 3 cm activity dial).
    /// Every band, every section, every class, through both paths that command the radio with no
    /// memory cell: section entry (`prepare_mode_entry`) and the band pick (`prepare_band_pick`).
    ///
    /// The emission (an SSB passband on its sideband, a CW carrier, the FT8 tone at the TX offset)
    /// must lie STRICTLY inside the amateur spectrum of the class's regime, touching neither end of
    /// it, and a Phone or CW home must be keyable wherever the class holds a segment for the
    /// section on the band. A
    /// phone home on a class's own phone FLOOR (14.150 USB for an Extra) is inside the allocation,
    /// with the class's own CW and data spectrum below it, and stays: that is a sub-band boundary,
    /// not a band edge. A receive-only row (no segment for the class) listens at the `Open` dial,
    /// so it is judged against the `Open` regime.
    #[test]
    fn no_home_on_any_band_mode_or_class_is_an_allocation_edge() {
        use crate::privileges::{
            allowed_spans, inside_allocation, segment_start, tx_span_allowed, SSB_BW_MHZ,
            US_CLASSES,
        };
        use crate::settings::LicenseClass;
        const BANDS: &[&str] = &[
            "2200m", "630m", "160m", "80m", "60m", "40m", "30m", "20m", "17m", "15m", "12m", "10m",
            "8m", "6m", "5m", "4m", "2m", "1.25m", "70cm", "33cm", "23cm", "13cm", "9cm", "6cm",
            "3cm", "1.25cm",
        ];
        let sections = [
            ("phone", OperatingMode::Phone),
            ("cw", OperatingMode::Cw),
            ("digital", OperatingMode::Digital),
            ("rtty", OperatingMode::Rtty),
            ("keyboard", OperatingMode::Keyboard),
        ];
        let mut classes = US_CLASSES.to_vec();
        classes.push(LicenseClass::Open);
        let mut bad = Vec::new();
        let mut judged = 0;
        // An unknown radio, and the IC-905, which transmits on 3 cm itself and homes there by rig.
        for (rig, &class) in [0, 3090]
            .into_iter()
            .flat_map(|r| classes.iter().map(move |c| (r, c)))
        {
            for &band in BANDS {
                for (word, om) in sections {
                    let mut e = station();
                    e.settings.rig_model = rig;
                    e.settings.license_class = class;
                    e.settings.band = band.to_string();
                    let entry = e.prepare_mode_entry(word, true).frequency;
                    let pick = e.prepare_band_pick(band, om);
                    // A LOST HOME FAILS TOO, so "no home" can never pass as "no edge". Phone and
                    // CW must home on entry wherever the class holds a segment for the section
                    // (US 60 m is channelised and holds none), and must pick every band the
                    // Phone/CW menu lists. The one deliberate gap: 2200 m and 630 m, whose only
                    // start is their edge, keep the dial. 8 m and 5 m hold no row at all.
                    let voice = matches!(om, OperatingMode::Phone | OperatingMode::Cw);
                    let unhomed = matches!(band, "2200m" | "630m" | "8m" | "5m");
                    let want_entry = voice && !unhomed && segment_start(class, band, om).is_some();
                    let want_pick = voice && !unhomed;
                    for (path, home, want) in
                        [("entry", entry, want_entry), ("pick", pick, want_pick)]
                    {
                        let Some((dial, sideband)) = home else {
                            if want {
                                bad.push(format!(
                                    "rig {rig} {class:?} {band} {word} {path}: no home"
                                ));
                            }
                            continue;
                        };
                        judged += 1;
                        let (lo, hi) = match om {
                            OperatingMode::Phone if sideband == "LSB" => (dial - SSB_BW_MHZ, dial),
                            OperatingMode::Phone => (dial, dial + SSB_BW_MHZ),
                            OperatingMode::Digital => {
                                let off = e.tx_offset_hz as f64 / 1e6;
                                (dial + off, dial + off + 0.00005)
                            }
                            _ => (dial, dial),
                        };
                        // Does the class hold a segment for the section on this band (US 60 m
                        // through its channels too)? `Open` holds every band it parks on.
                        let holds = allowed_spans(class, om).is_none_or(|spans| {
                            spans.iter().any(|&(a, b)| {
                                crate::bandplan::band_for_dial(a) == Some(band)
                                    || crate::bandplan::band_for_dial(b - 1e-6) == Some(band)
                            })
                        });
                        let regime = if holds { class } else { LicenseClass::Open };
                        // The channel sections (FT8, RTTY, PSK) tune published worldwide
                        // channels, not a segment fallback: inside either regime is enough there
                        // (60 m FT8's 5.3715 is the US channel, outside `Open`'s parking span).
                        let channel = !matches!(om, OperatingMode::Phone | OperatingMode::Cw);
                        let inside = inside_allocation(regime, lo, hi)
                            || (channel && inside_allocation(LicenseClass::General, lo, hi));
                        // A channel pick may land where the class cannot key (a Novice's 23 cm
                        // FT8 channel is above its 1270-1295): it listens, and the gate refuses.
                        let keyable = !holds || channel || tx_span_allowed(class, lo, hi, om);
                        if !inside || !keyable {
                            bad.push(format!(
                                "rig {rig} {class:?} {band} {word} {path}: {dial:.4} {sideband} \
                                 (inside={inside} keyable={keyable})"
                            ));
                        }
                    }
                }
            }
        }
        assert!(judged > 400, "scene: the sweep judged {judged} homes");
        assert!(
            bad.is_empty(),
            "{} homes on an edge:\n{}",
            bad.len(),
            bad.join("\n")
        );
    }

    /// The reported case by name: Phone and CW entered on 3 cm with no remembered dial. `Open`
    /// lands on the QO-100 narrowband transponder (SSB 10489.700, clear of the 10489.750 middle
    /// beacon; CW 10489.520), a US class on the 10368.100 national calling frequency; 13 cm for
    /// `Open` lands on the same channel's uplink, 8089.500 MHz below (non-inverting), and a US
    /// class on 2304.100. Never the 10000.000 / 2300.000 / 2400.000 edge it was commanded to.
    #[test]
    fn three_and_thirteen_cm_enter_on_their_activity_not_the_band_edge() {
        use crate::settings::LicenseClass::{Extra, Open, Technician};
        let enter = |class, band: &str, word: &str| {
            let mut e = station();
            e.settings.license_class = class;
            e.settings.band = band.to_string();
            e.prepare_mode_entry(word, true).frequency.map(|(f, _)| f)
        };
        let close = |got: Option<f64>, want: f64| got.is_some_and(|f| (f - want).abs() < 1e-9);
        for (class, band, word, want) in [
            (Open, "3cm", "phone", 10489.700),
            (Open, "3cm", "cw", 10489.520),
            (Open, "13cm", "phone", 2400.200),
            (Open, "13cm", "cw", 2400.020),
            (Technician, "3cm", "phone", 10368.100),
            (Extra, "3cm", "cw", 10368.100),
            (Technician, "13cm", "phone", 2304.100),
            (Extra, "13cm", "cw", 2304.100),
        ] {
            let got = enter(class, band, word);
            assert!(
                close(got, want),
                "{class:?} {band} {word}: want {want}, got {got:?}"
            );
        }
        // The two QO-100 legs are one channel: uplink = downlink - 8089.500 MHz.
        for word in ["phone", "cw"] {
            let down = enter(Open, "3cm", word).unwrap();
            let up = enter(Open, "13cm", word).unwrap();
            assert!((down - up - 8089.5).abs() < 1e-9, "{word}: {down} / {up}");
        }
    }

    /// THE 3 CM HOME BY RIG (operator, 2026-11-07: "Yes, by rig"). An `Open` station whose radio
    /// transmits on 3 cm itself (the IC-905, Hamlib 3090) homes to the 10368.100 terrestrial
    /// calling frequency: keyed directly, 10489.700 would be a terrestrial signal in QO-100's
    /// downlink. An SDR program (SDR Console is Hamlib 2056; Thetis 2054), whose 3 cm dial is the
    /// QO-100 downlink it maps to the uplink itself, and a radio Nexus does not know (model 0)
    /// keep the narrowband transponder. 13 cm keeps 2400.200 on every rig: keyed directly there it
    /// IS the QO-100 uplink. Entry and the band pick agree, and the band menu lists that dial.
    #[test]
    fn the_open_3cm_home_follows_the_rig() {
        use crate::settings::LicenseClass::Open;
        let close = |got: Option<f64>, want: f64| got.is_some_and(|f| (f - want).abs() < 1e-9);
        for (rig, phone3, cw3) in [
            (3090, 10368.100, 10368.100),
            (2056, 10489.700, 10489.520),
            (2054, 10489.700, 10489.520),
            (0, 10489.700, 10489.520),
        ] {
            for (band, word, om, want) in [
                ("3cm", "phone", OperatingMode::Phone, phone3),
                ("3cm", "cw", OperatingMode::Cw, cw3),
                ("13cm", "phone", OperatingMode::Phone, 2400.200),
                ("13cm", "cw", OperatingMode::Cw, 2400.020),
            ] {
                let mut e = station();
                e.settings.license_class = Open;
                e.settings.rig_model = rig;
                e.settings.band = band.to_string();
                let entry = e.prepare_mode_entry(word, true).frequency.map(|(f, _)| f);
                let pick = e.prepare_band_pick(band, om).map(|(f, _)| f);
                assert!(
                    close(entry, want),
                    "rig {rig} {band} {word} entry: want {want}, got {entry:?}"
                );
                assert!(
                    close(pick, want),
                    "rig {rig} {band} {word} pick: want {want}, got {pick:?}"
                );
            }
        }
    }

    /// Two radios with the given Hamlib models and band lists (empty = covers every band), `Open`,
    /// in Phone on 20 m with radio 0 active. Returns the engine and radio 1's id.
    fn two_rigs(a: u32, a_bands: &[&str], b: u32, b_bands: &[&str]) -> (Engine, u32) {
        let mut e = Engine::new("N0CALL", "JN58", 0);
        e.settings.license_class = crate::settings::LicenseClass::Open;
        e.settings.rig_model = a;
        e.settings.ensure_radio_profiles();
        e.settings.sync_active_from_flat();
        let other = e.add_radio();
        e.settings
            .radios
            .iter_mut()
            .find(|p| p.id == other)
            .unwrap()
            .rig_model = b;
        e.set_radio_bands(0, a_bands.iter().map(|b| b.to_string()).collect());
        e.set_radio_bands(other, b_bands.iter().map(|b| b.to_string()).collect());
        e.set_operating_mode("phone", false);
        e.set_frequency(14.250, "20m", "USB");
        assert_eq!(e.settings.active_radio, 0, "scene: radio 0 active");
        (e, other)
    }

    /// ⭐ THE 3 CM HOME IS THE RADIO THE ROUTING HANDS 3 CM TO, not the one active before the pick.
    /// An HF rig active with an IC-905 listing 3 cm: the pick moves to the IC-905 and must call on
    /// 10368.100, not key 10489.700 into QO-100's downlink. The mirror: an IC-905 active with SDR
    /// Console listing 3 cm lands SDR Console on the transponder, never on 10368.100. Band pick,
    /// section entry and the band menu's row agree.
    #[test]
    fn the_3cm_home_is_the_routed_radios() {
        for (active, other, want) in [(3073, 3090, 10368.100), (3090, 2056, 10489.700)] {
            let (mut e, id) = two_rigs(active, &[], other, &["3cm", "13cm"]);
            let row = e
                .licensed_band_plan(OperatingMode::Phone)
                .into_iter()
                .find(|c| c.band == "3cm")
                .map(|c| c.dial_mhz);
            assert!(
                row.is_some_and(|f| (f - want).abs() < 1e-9),
                "{active}->{other} menu row: {row:?}"
            );
            e.settings.band = "3cm".into();
            let entry = e
                .prepare_mode_entry("phone", true)
                .frequency
                .map(|(f, _)| f);
            assert!(
                entry.is_some_and(|f| (f - want).abs() < 1e-9),
                "{active}->{other} entry: {entry:?}"
            );
            e.settings.band = "20m".into();
            e.pick_band("3cm", Some("phone"));
            assert_eq!(e.settings.active_radio, id, "{active}->{other}: routed");
            assert!(
                (e.settings.dial_mhz - want).abs() < 1e-9,
                "{active}->{other} pick: {}",
                e.settings.dial_mhz
            );
        }
    }

    /// ⭐ ONE RADIO'S 3 CM DIAL IS NOT RECALLED ON THE OTHER KIND. The dial memory is station-wide
    /// per band and mode, so the IC-905's 10368.100 used to come back on SDR Console (and SDR
    /// Console's 10489.700 on the IC-905). A 3 cm Phone/CW cell is recalled only on the side of
    /// QO-100's narrowband downlink (10489.500-10490.000) that the radio's kind homes on; the other
    /// kind gets its own home. Control: the same radio still recalls its own tuned dial.
    #[test]
    fn a_3cm_dial_is_not_recalled_on_the_other_kind_of_radio() {
        let both = &["20m", "3cm", "13cm"];
        for (first, second, first_home, second_home) in [
            (3090, 2056, 10368.100, 10489.700),
            (2056, 3090, 10489.700, 10368.100),
        ] {
            let (mut e, id) = two_rigs(first, both, second, both);
            e.pick_band("3cm", Some("phone"));
            assert!(
                (e.settings.dial_mhz - first_home).abs() < 1e-9,
                "scene: {first} homes"
            );
            // Control: retune within the side, leave, come back on the same radio: remembered.
            let tuned = first_home + 0.010;
            e.set_frequency(tuned, "3cm", "USB");
            e.pick_band("20m", Some("phone"));
            e.pick_band("3cm", Some("phone"));
            assert!(
                (e.settings.dial_mhz - tuned).abs() < 1e-9,
                "{first}: its own dial, got {}",
                e.settings.dial_mhz
            );
            e.pick_band("20m", Some("phone"));
            e.set_active_radio(id);
            e.pick_band("3cm", Some("phone"));
            assert_eq!(e.settings.active_radio, id, "scene: still radio {second}");
            assert!(
                (e.settings.dial_mhz - second_home).abs() < 1e-9,
                "{second} after {first}: want {second_home}, got {}",
                e.settings.dial_mhz
            );
        }
    }

    /// The recall side follows the radio's OWN home, licence class included. A US class homes on
    /// 10368.100 on every radio, so a US Technician on SDR Console (or an unknown radio) who
    /// hand-tuned 10368.250 gets it back on re-pick; the transponder side is `Open`'s, never theirs.
    #[test]
    fn a_us_class_recalls_its_own_terrestrial_3cm_dial_on_any_radio() {
        for rig in [2056, 0] {
            for word in ["phone", "cw"] {
                let mut e = Engine::new("N0CALL", "EN52", 0);
                e.settings.license_class = crate::settings::LicenseClass::Technician;
                e.settings.rig_model = rig;
                e.set_operating_mode(word, false);
                e.set_frequency(14.250, "20m", "USB");
                e.pick_band("3cm", Some(word));
                assert!(
                    (e.settings.dial_mhz - 10368.100).abs() < 1e-9,
                    "scene: rig {rig} {word} homes"
                );
                e.set_frequency(10368.250, "3cm", "USB");
                e.pick_band("6m", Some(word));
                e.pick_band("3cm", Some(word));
                assert!(
                    (e.settings.dial_mhz - 10368.250).abs() < 1e-9,
                    "rig {rig} {word}: its own dial back, got {}",
                    e.settings.dial_mhz
                );
            }
        }
    }

    /// An FT station on 40 m whose operator turned the radio's own knob, while still on the FT
    /// screen, to `knob_hz`, then went to CW. The knob's dial is banked under FT, because that is
    /// the screen it was turned on.
    fn ft_station_knob_tuned_on_40m(knob_hz: u64) -> Engine {
        let mut e = station();
        e.set_license_class("extra");
        e.set_tier(crate::dto::Tier::Ft8);
        e.set_operating_mode("digital", false);
        e.set_frequency(7.074, "40m", "USB");
        e.observe_rig_freq(7_074_000); // the link's first word: nobody's tune
        e.observe_rig_freq(knob_hz); // the hand on the knob, on the FT screen
        e.set_operating_mode("cw", true);
        assert_eq!(
            e.freq_memory[&("40m".into(), OperatingMode::Digital)].0,
            knob_hz as f64 / 1e6,
            "scene guard: the knob's dial is banked under FT"
        );
        e
    }

    /// #620 (FTdx10): a CW frequency tuned at the radio's knob while the FT screen was up came
    /// back on the next CW→FT switch, so FT8 opened on 7.040 instead of 7.074. The operator's
    /// rule: an FT section reuses a remembered dial only inside the FT window; anywhere else it
    /// goes to the FT channel. Section entry and the band pick read the same memory.
    #[test]
    fn ft_entry_ignores_a_remembered_dial_outside_the_ft_window() {
        let mut e = ft_station_knob_tuned_on_40m(7_040_000);
        let entry = e.prepare_mode_entry("digital", true);
        assert_eq!(
            entry.frequency.as_ref().map(|f| f.0),
            Some(7.074),
            "CW→FT goes to the FT8 channel, never the CW dial"
        );
        e.set_operating_mode("digital", true);
        assert_eq!(e.settings().dial_mhz, 7.074);

        // The band pick reads the same cell.
        let mut e = ft_station_knob_tuned_on_40m(7_040_000);
        e.set_operating_mode("digital", false);
        e.set_frequency(14.074, "20m", "USB");
        e.pick_band("40m", Some("digital"));
        assert_eq!(e.settings().dial_mhz, 7.074, "an FT band pick too");
    }

    /// The other half of the rule: a dial the operator nudged INSIDE the FT window is theirs and
    /// comes back, and the rule is the selected FT mode's: the same dial is outside FT4's window.
    #[test]
    fn ft_entry_keeps_a_remembered_dial_inside_the_ft_window() {
        let mut e = ft_station_knob_tuned_on_40m(7_075_500);
        assert_eq!(
            e.prepare_mode_entry("digital", true).frequency.map(|f| f.0),
            Some(7.0755),
            "a nudge inside the FT8 window is kept"
        );
        e.set_tier(crate::dto::Tier::Ft4);
        assert_eq!(
            e.prepare_mode_entry("digital", true).frequency.map(|f| f.0),
            Some(7.0475),
            "…and is outside FT4's, which goes to the FT4 channel"
        );
    }
}
