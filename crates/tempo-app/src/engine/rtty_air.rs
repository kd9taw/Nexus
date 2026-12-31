//! WHAT AN RTTY OVER PUTS ON THE AIR, SAID ONCE.
//!
//! Where a sound-card RTTY signal lands is decided by several settings together: the backend, the
//! sideband choice, the saved low tone, the shift, Reverse, the waterfall net and the dial. The
//! tones played, the Tune tone, the mode the radio is commanded, the licence check, the band plan
//! and the log each depend on them. They all read [`RttyAir`], through [`Engine::rtty_air`], so
//! they cannot disagree.
//!
//! ## Held from the key to the unkey
//! In a Flex's own RTTY mode ([`Settings::rtty_radio_mode`]) the radio adds its own mark setting
//! to the audio, and that can only be written while nothing is keyed. So the radio loop holds the
//! description at the key ([`Engine::hold_rtty`]) and lets go once nothing is keyed
//! ([`Engine::release_rtty`]): a setting saved in between takes effect after the unkey. What cannot
//! wait, a new dial, another section or another radio, ends the over
//! ([`Engine::rtty_over_broken`]), and so does the radio when it no longer reports what the over
//! was keyed on (the loop asks the Flex client on every pass).
//!
//! An over keyed in any other way holds one fact only: that the radio's own RTTY mode is not in
//! use. Everything else is read live, as it always was.

use super::*;
use crate::settings::{OperatingMode, Settings};

/// How the Flex client's reason for holding an RTTY key back begins, and so its line on the RTTY
/// screen ([`Engine::rtty_not_keying_shown`]).
pub const RTTY_NOT_KEYING: &str = "not keying RTTY: ";

/// Everything that decides where an RTTY over lands, in one piece.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct RttyAir {
    /// The radio's own RTTY mode on Nexus's tones: lower sideband, the dial reading the mark.
    pub(crate) radio_mode: bool,
    /// True FSK: the radio makes the tones.
    pub(crate) fsk: bool,
    /// Mark and space swapped ([`Settings::rtty_tone_swap`]).
    pub(crate) swap: bool,
    /// The shift as saved, Hz.
    pub(crate) shift_hz: u32,
    pub(crate) baud: f64,
    /// The centre of the pair sent, and of the saved pair (they differ by a waterfall net), Hz.
    pub(crate) center_hz: f32,
    pub(crate) home_center_hz: f32,
    /// The frequency the transmitter is judged at, Hz, and the radio it is on.
    dial_hz: u64,
    radio: u32,
}

impl RttyAir {
    /// The mark the radio's own RTTY mode is given: the low tone of the saved pair, Hz.
    fn radio_mark_hz(&self) -> u32 {
        (self.home_center_hz - self.shift_hz.max(1) as f32 / 2.0).round() as u32
    }
}

/// RUNTIME ONLY, never saved: what the radio loop has said about sound-card RTTY in the radio's
/// own RTTY mode. Always equal, like [`crate::rig_modes::LinkRefusals`]: it is not configuration.
#[derive(Clone, Copy, Debug, Default)]
pub struct RttyRun {
    /// The active radio is not served by Nexus's own Flex client (it could not start, and SmartSDR
    /// CAT stands in for it; or no link is up).
    client_down: bool,
    /// The over on the air, from its key to its unkey.
    held: Option<RttyAir>,
    /// That over was ended by the rule: nothing keys on it again.
    ended: bool,
}

impl PartialEq for RttyRun {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}

impl Settings {
    /// Does AFSK RTTY run in the radio's OWN RTTY mode, on the tones Nexus sends? The operator's
    /// choice ([`Self::rtty_radio_mode_chosen`]) while Nexus's own Flex client serves the radio,
    /// until that radio refuses the mode; for an over on the air, as it was at its key.
    ///
    /// A Flex has no FSK input: in RTTY mode it transmits the audio it is sent, on lower sideband,
    /// with its mark setting (`rtty_mark`) added, so the slice's frequency reads the mark. Only
    /// that client can set the mark and read it back before a key, and it checks at `T 1`: hence
    /// that client and that keying alone. Everywhere else the choice is LSB.
    pub fn rtty_radio_mode(&self) -> bool {
        match self.rtty_run.held {
            Some(over) => over.radio_mode,
            None => {
                self.rtty_radio_mode_chosen()
                    && !self.rtty_run.client_down
                    && !self.link_refusals.rtty_refused(self.rig_model)
            }
        }
    }
}

impl Engine {
    /// What RTTY puts on the air: the over's own description while one is held in the radio's own
    /// RTTY mode, else as the settings stand.
    pub(crate) fn rtty_air(&self) -> RttyAir {
        let s = &self.settings;
        if let Some(over) = s.rtty_run.held.filter(|over| over.radio_mode) {
            return over;
        }
        let home_center_hz = self.rtty_home_center_hz();
        RttyAir {
            radio_mode: s.rtty_radio_mode(),
            fsk: s.rtty_backend.eq_ignore_ascii_case("fsk"),
            swap: s.rtty_tone_swap(),
            shift_hz: s.rtty_shift_hz,
            baud: s.rtty_baud,
            center_hz: self.rtty_center.unwrap_or(home_center_hz),
            home_center_hz,
            dial_hz: self.rtty_dial_hz(),
            radio: s.active_radio,
        }
    }

    fn rtty_dial_hz(&self) -> u64 {
        (self.tx_emission_mhz() * 1e6).round() as u64
    }

    /// How far below an LSB-side dial (above a USB-side one) the transmitted AFSK mark lands, Hz.
    /// The dial is the suppressed carrier in a DATA mode, so that is the tone itself
    /// ([`Self::rtty_tx_mark_hz`]); in the radio's own RTTY mode the dial reads the mark, so it is
    /// only what a waterfall net has moved the tone by.
    pub(super) fn rtty_mark_from_dial_hz(&self) -> f64 {
        let air = self.rtty_air();
        let dial_reads = if air.radio_mode {
            f64::from(air.radio_mark_hz())
        } else {
            0.0
        };
        self.rtty_tx_mark_hz() - dial_reads
    }

    /// Where the MARK goes out from the dial, Hz, negative below it. By convention an RTTY frequency
    /// is the mark's, not the dial's, and that is what a contact is logged on.
    ///
    /// The mark is the lower tone, or with the tones swapped (USB, or Reverse on LSB) the upper one, on
    /// the side of the dial the radio reports or is commanded, else the one chosen. Under true FSK the
    /// dial reads the mark, and Reverse inverts the key line: the mark is then the lower of the two.
    pub fn rtty_mark_offset_hz(&self) -> f64 {
        let fsk = self.rtty_fsk();
        let low = if fsk {
            0.0
        } else {
            self.rtty_mark_from_dial_hz()
        };
        let swap = if self.rtty_reverse() {
            f64::from(self.rtty_shift_hz())
        } else {
            0.0
        };
        let usb = || self.settings.rtty_afsk_usb();
        if !fsk && self.rtty_afsk_usb_side().unwrap_or_else(usb) {
            low + swap
        } else {
            -(low + swap)
        }
    }

    /// What the radio must report before a key and through the over, while the RTTY section runs in
    /// the radio's own RTTY mode: `(mark, shift, low tone sent, frequency)`, Hz. `None` otherwise.
    pub fn rtty_radio_tones(&self) -> Option<(u32, u32, f32, u64)> {
        let air = self.rtty_air();
        (self.settings.operating_mode == OperatingMode::Rtty && air.radio_mode).then(|| {
            (
                air.radio_mark_hz(),
                air.shift_hz.max(1),
                self.rtty_tx_mark_hz() as f32,
                air.dial_hz,
            )
        })
    }

    /// The frequency a key about to go out from the RTTY section in the radio's own RTTY mode is
    /// judged at, Hz. `None` in any other mode, and while an over is still held: what is read then
    /// is that over's.
    pub fn rtty_next_key_hz(&self) -> Option<u64> {
        let free = self.settings.rtty_run.held.is_none();
        free.then(|| self.rtty_radio_tones())?.map(|t| t.3)
    }

    /// The tone of Nexus's own Tune carrier: [`TUNE_TONE_HZ`], but the mark in the radio's own
    /// RTTY mode, whose transmit filter passes little else; that puts the carrier where the
    /// section's gate judges the mark.
    pub fn tune_tone_hz(&self) -> f32 {
        self.rtty_radio_tones()
            .map_or(TUNE_TONE_HZ, |(_, _, low, _)| low)
    }

    /// The radio loop, every pass: does Nexus's own Flex client serve the active radio?
    pub fn observe_flex_client(&mut self, serves: bool) {
        self.settings.rtty_run.client_down = !serves;
    }

    /// The radio refused its own RTTY mode for sound-card RTTY: the DATA mode from now on, on this
    /// connection. `false` when that was not what it was commanded for, or is no news.
    pub fn refuse_radio_rtty(&mut self, model: u32) -> bool {
        self.settings.rtty_radio_mode() && self.settings.link_refusals.refuse_rtty(model)
    }

    /// Hold what RTTY puts on the air, for a key about to go out from the RTTY section. One already
    /// held stays: it is that over's. `Err` when that over is over: nothing keys on it again.
    pub fn hold_rtty(&mut self) -> Result<(), String> {
        if self.settings.rtty_run.held.is_none() {
            if self.settings.operating_mode == OperatingMode::Rtty {
                self.settings.rtty_run.held = Some(self.rtty_air());
            }
            return Ok(());
        }
        if self.settings.rtty_run.ended {
            return Err("the last RTTY over is still ending".to_string());
        }
        self.rtty_over_broken().map_or(Ok(()), Err)
    }

    /// Nothing is keyed: settings saved during the over count from here.
    pub fn release_rtty(&mut self) {
        self.settings.rtty_run.held = None;
        self.settings.rtty_run.ended = false;
    }

    /// Is an over held in the radio's own RTTY mode, and not yet ended?
    pub fn rtty_over_held(&self) -> bool {
        let run = &self.settings.rtty_run;
        !run.ended && run.held.is_some_and(|over| over.radio_mode)
    }

    /// Why the over held in the radio's own RTTY mode cannot go on as it was keyed, if it cannot.
    pub fn rtty_over_broken(&self) -> Option<String> {
        let over = self.settings.rtty_run.held.filter(|o| o.radio_mode)?;
        let why = if self.settings.operating_mode != OperatingMode::Rtty
            || self.settings.active_radio != over.radio
        {
            "the section or the radio was changed"
        } else if self.rtty_dial_hz() != over.dial_hz {
            "the frequency was changed"
        } else {
            return None;
        };
        Some(why.to_string())
    }

    /// End the over held in the radio's own RTTY mode, whatever keyed it (RTTY, continuous TX,
    /// Tune, a voice message, PTT), and say why on the RTTY screen. Not a Stop TX: the operator's
    /// TX switch stays as it was, as over a band change.
    pub fn end_rtty_over(&mut self, why: &str) {
        self.settings.rtty_run.ended = true;
        self.halt_tx_for_context_change(&format!("RTTY over ended: {why}"));
        self.set_rtty_keyer_error(Some(format!("RTTY stopped: {why}")));
    }

    /// Is the RTTY screen's line the Flex client's reason for holding a key back? The radio loop
    /// keeps that one true on every pass, and it goes once nothing holds a key back.
    pub fn rtty_not_keying_shown(&self) -> bool {
        self.rtty_keyer_error
            .as_deref()
            .is_some_and(|line| line.starts_with(RTTY_NOT_KEYING))
    }

    /// The RTTY screen's line while the radio's own RTTY mode is chosen and not in use.
    pub(super) fn rtty_fallback_line(&self) -> Option<String> {
        let s = &self.settings;
        if s.operating_mode != OperatingMode::Rtty
            || s.rtty_run.held.is_some()
            || !s.rtty_radio_mode_chosen()
            || s.rtty_radio_mode()
        {
            return None;
        }
        let why = if s.rtty_run.client_down {
            "Nexus's Flex client is not running"
        } else {
            "the radio refused its RTTY mode"
        };
        Some(format!(
            "The radio's own RTTY mode is not in use ({why}): RTTY runs in the data mode, as with \
             LSB."
        ))
    }
}
