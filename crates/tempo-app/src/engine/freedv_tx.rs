//! The operator's voice in FreeDV: the computer microphone's over (`engine/pc_mic.rs`) with FreeDV's
//! modem between the microphone and the transmitter.
//!
//! ⛔ **It is that over, not one beside it**: the same press arms it, the same release and the same
//! stops end it (Stop TX, Esc, TX Off, the watchdog, the ceiling, a gate, a change of radio), the same
//! tick decides about it, and it holds the transmitter as the operator's PTT. Only this is its own:
//!
//! - The microphone's audio goes to the modem in pieces of 40 ms ([`Engine::freedv_speech`]), each
//!   brought to its level first (`engine/freedv_level.rs`). What the
//!   modem makes of it is the over's audio ([`Engine::push_freedv_air`]), and nothing else is. So the
//!   first of that keys the radio, and none for [`crate::mic::FREEDV`]'s gap ends the over, whatever
//!   the microphone or the program that runs the modem does. What the tick that keys waits on the radio
//!   is not the modem's silence ([`Engine::freedv_key_waited`]).
//! - No more is taken from the modem than it was given speech for.
//! - A modem that is gone ends the over on that tick ([`Engine::freedv_modem_failed`]).
//! - After the release no speech goes to the modem. It is told that the over ends, and what it still
//!   owes, its end-of-over signal last, plays for at most [`RELEASE_TAIL_MS`] by the wall clock. A stop
//!   sends no such signal.
//! - The licence and every other lock are asked on every tick as Phone's are
//!   ([`Engine::freedv_license_allows`]); every other way of keying stays refused in FreeDV
//!   ([`Engine::freedv_tx_refusal`]).
//!
//! ⛔ **It is the build that can, not a setting.** [`Engine::freedv_transmits`] is false in a build
//! without the cargo feature `freedv-transmit`, whatever a settings file, Remote or a program says.
//! Every build that ships has it, by src-tauri's `radio`, and a test there holds that.
use super::Engine;
use crate::dto::PcMicCause;
use crate::freedv_native::{FreedvHelper, FreedvNativeDto, FreedvTxRefusal, FreedvTxState};
use crate::settings::OperatingMode;
use std::time::Instant;

/// The modem's speech: 40 ms at 16 kHz.
pub const SPEECH: usize = 640;
pub const SPEECH_RATE: u32 = 16_000;

/// The longest a release lets the over go on: the frame on its way through the modem, the 120 ms of
/// the end-of-over signal, and what stands before the transmitter. The part of a 40 ms piece spoken
/// just before the release is left out: with it the signal would not fit.
pub const RELEASE_TAIL_MS: u64 = 300;

/// The pieces of the voice after which an over has carried the callsign: 4.48 s.
const CALL_PIECES: usize = 112;

/// What stands between the microphone and the modem, for one over.
#[derive(Default)]
pub(crate) struct ToModem {
    /// The callsign that goes out under it.
    call: String,
    speech: Vec<[i16; SPEECH]>,
    /// Pieces of speech handed on whose audio has not come back.
    owed: usize,
    /// Pieces whose audio came back and went to the over. For the panel only.
    carried: usize,
    /// It owed nothing until it was handed speech on this tick.
    just_asked: bool,
    /// The operator let go: no more speech.
    ended: bool,
    /// The end-of-over signal has come.
    signed_off: bool,
}

impl ToModem {
    pub(super) fn speak(&mut self, frame: &[f32]) {
        let mut piece = [0; SPEECH];
        for (to, from) in piece.iter_mut().zip(frame) {
            *to = (from.clamp(-1.0, 1.0) * 32_767.0) as i16;
        }
        self.speech.push(piece);
    }
}

/// What the radio loop hands to the modem for the over on this tick.
pub struct FreedvSpeech {
    pub call: String,
    pub pieces: Vec<[i16; SPEECH]>,
    /// The over ends after them.
    pub ended: bool,
}

impl Engine {
    /// ⛔ PTT talks through FreeDV's modem now: this build may (the module's header), and FreeDV is the
    /// mode of the Phone section.
    pub fn freedv_transmits(&self) -> bool {
        self.freedv_transmit_built
            && self.settings.operating_mode == OperatingMode::Phone
            && self.freedv_native.selected()
    }

    /// For tests: as in a build with the feature.
    #[cfg(any(test, feature = "test-util"))]
    pub fn build_freedv_transmit_for_test(&mut self) {
        self.freedv_transmit_built = true;
    }

    /// The licence and the connection for a FreeDV over: Phone's answer, but not where the class is
    /// held to CW and single-sideband voice (a Novice or a Technician from 28.3 to 28.5 MHz). It is
    /// voice in digital form, which is no more allowed there than a picture.
    pub(super) fn freedv_license_allows(&self) -> bool {
        self.tx_allowed_but_for_freedv() && self.sstv_picture_allowed()
    }

    /// The callsign that goes out under the voice, if it is one and the signal can carry it.
    pub fn freedv_call(&self) -> Option<String> {
        let call = self.settings.mycall.trim().to_ascii_uppercase();
        let carried = |c: char| c.is_ascii_digit() || c.is_ascii_uppercase() || c == '/';
        (tempo_core::message::is_callsign(&call) && call.len() <= 32 && call.chars().all(carried))
            .then_some(call)
    }

    /// Why FreeDV itself cannot carry an over now, in the log's words.
    pub(super) fn freedv_not_ready(&self) -> Option<&'static str> {
        if self.freedv_call().is_none() {
            Some("the station has no callsign that RADEV2 can send")
        } else if self.freedv_native.helper() != FreedvHelper::Ready {
            Some("RADEV2's program is not running")
        } else {
            None
        }
    }

    /// Why a press of PTT is refused in FreeDV, for the screen. `None` outside it, too.
    pub(super) fn freedv_press_refusal(&self) -> Option<FreedvTxRefusal> {
        if !self.freedv_transmits() {
            return self.freedv_tx_refusal();
        }
        if !self.tx_enabled {
            Some(FreedvTxRefusal::TxOff)
        } else if !self.freedv_license_allows() {
            Some(FreedvTxRefusal::Licence)
        } else if self.freedv_call().is_none() {
            Some(FreedvTxRefusal::NoCall)
        } else if self.freedv_not_ready().is_some() {
            Some(FreedvTxRefusal::NotRunning)
        } else if self.settings.pc_mic_device.trim().is_empty() {
            Some(FreedvTxRefusal::NoMic)
        } else {
            None
        }
    }

    /// The operator's own over, for the panel. Display only: nothing that keys or stops reads it.
    pub(super) fn show_freedv_over(&self, shown: &mut FreedvNativeDto) {
        let modem = self.pc_mic.modem.as_ref();
        if let Some(modem) = modem.filter(|_| self.pc_mic.over.keyed()) {
            shown.tx_state = match self.pc_mic.tail {
                None => FreedvTxState::OnAir,
                Some(_) => FreedvTxState::Tail,
            };
            shown.over_start_unix = self.pc_mic.over.keyed_unix();
            shown.call_sent = modem.carried >= CALL_PIECES;
        }
        shown.short_over_unix = self.pc_mic.short_over_unix;
        // The microphone is open for an over only. Between two, the word is the last one's.
        let (level, on) = (&self.pc_mic.level, self.settings.radev2_mic_level);
        shown.mic_db = self.freedv_over().map(|_| level.meter_db());
        shown.mic_word = level.word(on);
        shown.mic_leveled = on;
        shown.mic_ok = !self.freedv_transmits() || !self.settings.pc_mic_device.trim().is_empty();
    }

    /// The over ends now: note for the panel when it was on the air too briefly for the callsign.
    pub(super) fn note_short_freedv_over(&mut self) {
        let modem = self.pc_mic.modem.as_ref();
        if self.pc_mic.over.keyed() && modem.is_some_and(|m| m.carried < CALL_PIECES) {
            self.pc_mic.short_over_unix = Some(super::now_unix_secs() as i64);
        }
    }

    /// The press whose over goes through the modem, while it is armed or keyed.
    pub fn freedv_over(&self) -> Option<u64> {
        let on = self.pc_mic.over.active() && self.pc_mic.modem.is_some();
        on.then_some(self.pc_mic.gen)
    }

    /// The radio may not be keyed yet for the over: it does not answer, or a Flex has still to
    /// change over to Nexus's audio.
    pub(super) fn freedv_key_waits(&self) -> bool {
        !self.pc_mic.over.keyed() && (self.key_waits || self.pc_mic_waits_on_dax())
    }

    /// The speech for the modem since the last call. The modem owes audio for each piece.
    pub fn freedv_speech(&mut self) -> Option<FreedvSpeech> {
        let modem = self.pc_mic.modem.as_mut()?;
        let pieces = std::mem::take(&mut modem.speech);
        modem.just_asked = modem.owed == 0 && !pieces.is_empty();
        modem.owed += pieces.len();
        Some(FreedvSpeech {
            call: modem.call.clone(),
            pieces,
            ended: modem.ended,
        })
    }

    /// Audio from the modem, at the transmit route's rate, that came `at`: for one piece of speech,
    /// or, `last`, the end-of-over signal. Not taken when it answers neither.
    pub fn push_freedv_air(&mut self, audio: Vec<f32>, last: bool, at: Instant) {
        let Some(modem) = self.pc_mic.modem.as_mut() else {
            return;
        };
        let due = match last {
            true => modem.ended && !modem.signed_off,
            false => modem.owed > 0,
        };
        if !due {
            return;
        }
        modem.owed = if last { 0 } else { modem.owed - 1 };
        modem.carried += usize::from(!last);
        modem.signed_off = last;
        self.offer_pc_mic_frame(audio, at);
    }

    /// The release: the modem gets no more speech. `false` when the over has none.
    pub(super) fn end_freedv_speech(&mut self) -> bool {
        let Some(modem) = self.pc_mic.modem.as_mut() else {
            return false;
        };
        modem.ended = true;
        self.pc_mic.partial.clear();
        true
    }

    /// For the over a press makes now, in FreeDV.
    pub(super) fn freedv_modem_for_an_over(&self) -> Option<ToModem> {
        self.freedv_transmits().then(|| ToModem {
            call: self.freedv_call().unwrap_or_default(),
            ..Default::default()
        })
    }

    /// The over is still the mode's it was pressed in, and in FreeDV still the call's.
    pub(super) fn freedv_carries_this_over(&self) -> bool {
        let modem = self.pc_mic.modem.as_ref();
        match self.freedv_transmits() {
            true => modem.is_some_and(|m| self.freedv_call().as_ref() == Some(&m.call)),
            false => modem.is_none(),
        }
    }

    /// The over was let go of, and the modem's end signal has not come yet.
    pub(super) fn freedv_end_owed(&self) -> bool {
        let modem = self.pc_mic.modem.as_ref();
        modem.is_some_and(|m| m.ended && !m.signed_off)
    }

    /// ⛔ The gap is the modem's silence. The tick that keys waits for the radio and hands it no speech
    /// meanwhile, so that time is not the modem's: not where it had answered everything, and the
    /// microphone has brought it more on the tick after. One that already owed audio had that time to
    /// answer in, and a microphone that brought nothing is silent. The loop calls it before
    /// [`Engine::poll_pc_mic`], and only where the radio did not take too long over the key.
    pub fn freedv_key_waited(&mut self, now: Instant) {
        let asked = self.pc_mic.modem.as_ref().is_some_and(|m| m.just_asked);
        if let Some(last) = self.pc_mic.polled_at.filter(|_| asked) {
            let stood = now.saturating_duration_since(last);
            self.pc_mic.over.key_tick_stood(stood, now);
        }
    }

    /// The modem has been given speech and has not answered it.
    pub(super) fn freedv_modem_owes(&self) -> bool {
        self.pc_mic.modem.as_ref().is_some_and(|m| m.owed > 0)
    }

    /// ⛔ The program that runs the modem is gone, or takes no more: the over ends NOW, in its release
    /// too.
    pub fn freedv_modem_failed(&mut self) {
        if self.freedv_over().is_some() {
            tempo_core::applog::info("tx", "RADEV2 over ended: no audio from RADEV2's program");
            self.drop_pc_mic_for(PcMicCause::Interrupted);
        }
    }
}

#[cfg(test)]
#[path = "freedv_tx_tests.rs"]
mod tests;
