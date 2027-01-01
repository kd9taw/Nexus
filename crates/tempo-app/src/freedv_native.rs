//! FreeDV inside Nexus (RADE V2), the station's side of RECEIVE: what the operator asked for, and
//! what the screens show of it.
//!
//! [`Link`] is all that the engine and the receive thread (`tempo_audio::freedvrx`) share. Its locks
//! are held only to copy a small value, and never together with the engine's: the radio loop holds
//! that one through slow answers of the radio, and speech must not wait for them.
//!
//! **Nothing here can key a radio**, tune one or log a contact. A call heard is a text for a list:
//! nobody has checked it.
//!
//! This is not [`crate::freedv`], which listens to FreeDV's own program beside Nexus.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};

/// How many heard calls are kept: the newest, one row for each. This session's only.
pub const HEARD_CAP: usize = 50;

/// The program that runs FreeDV's modem, as the screen names its state.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FreedvHelper {
    #[default]
    Off,
    Starting,
    Ready,
    /// It runs, and did not answer for a second while it was given audio.
    NotAnswering,
    Restarting,
    /// It stays off until the operator starts it again. The radio's plain sound is back meanwhile.
    GaveUp,
    /// Not in this build of Nexus.
    Absent,
}

/// FreeDV as a mode of the Phone screen. Every `…_unix` is this station's clock, in seconds.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreedvNativeDto {
    /// FreeDV is Phone's mode now.
    pub selected: bool,
    pub helper: FreedvHelper,
    /// While restarting: seconds to the next try, and which try it is. `attempt` also with "gave up",
    /// where it is how many were made, `None` when not even one could be.
    pub retry_in_secs: Option<u32>,
    pub attempt: Option<u32>,
    /// What the program said when it stopped. Only while it is down.
    pub last_words: Option<String>,
    /// It hears callsigns.
    pub callsigns: bool,
    pub in_sync: bool,
    /// Signal to noise in 3 kHz in dB, smoothed; `None` out of sync, as `offset_hz`.
    pub snr_db: Option<f32>,
    /// Hz of the signal's middle above 1500 Hz, smoothed.
    pub offset_hz: Option<f32>,
    /// A signal too far off to lock: 1 above, -1 below.
    pub mistuned: i8,
    /// In sync for so long that a call would have come from a signal that is tuned right. About 100 Hz
    /// off there is sync, a good signal and an offset near 0 too, but a garbled voice and never a call.
    pub call_overdue: bool,
    /// When the other station's over last ended with its end signal, and whose it was, when that is
    /// sure enough to be said.
    pub over_ended_unix: Option<i64>,
    pub over_ended_call: Option<String>,
    pub squelch_open: bool,
    /// `None`: the squelch is off.
    pub squelch_db: Option<f32>,
    /// The speaker plays the undecoded band.
    pub hear_band: bool,
    /// The call heard in the over being received, and whether it was heard twice without doubt.
    pub live_call: Option<String>,
    pub live_call_sure: bool,
    /// The calls heard this session, newest first.
    pub heard: Vec<FreedvNativeHeardDto>,
    /// Times in the last minute this computer did not keep up.
    pub gaps_last_minute: u32,
    /// "Play receive audio here" is on.
    pub speaker_on: bool,
    /// From here on: the operator's own over, from the engine (`engine/freedv_tx.rs`). A microphone is
    /// chosen, or none is needed.
    pub mic_ok: bool,
    pub tx_state: FreedvTxState,
    pub over_start_unix: Option<i64>,
    /// This over has carried the callsign.
    pub call_sent: bool,
    /// When the last over that ended before it had carried the callsign ended.
    pub short_over_unix: Option<i64>,
    /// The loudest the microphone brings now, in dB of full scale. `None`: it is not open.
    pub mic_db: Option<f32>,
    /// What the microphone of this over, or of the last one, was like. `None`: not known yet.
    pub mic_word: Option<FreedvMicWord>,
    /// Nexus brings the voice to its level ([`crate::settings::Settings::radev2_mic_level`]).
    pub mic_leveled: bool,
    /// Why a press of PTT is refused now, whatever the licence says.
    pub refusal: Option<FreedvTxRefusal>,
    /// The channels of the band plan ([`crate::bandplan::freedv_band_plan`]), on every band, while
    /// this is the mode. Empty otherwise.
    pub channels: Vec<FreedvChannelDto>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FreedvTxState {
    #[default]
    Idle,
    /// The radio is keyed and sends the voice.
    OnAir,
    /// PTT was let go of: the rest and the end signal go out.
    Tail,
}

/// The operator's microphone in FreeDV, in one word.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FreedvMicWord {
    /// No voice that Nexus could tell from the room, or, with the level off, a faint one.
    Quiet,
    Good,
    /// It is at full scale: what is cut off there no level brings back.
    Loud,
}

/// Why a press of PTT is refused in FreeDV. The words are the screen's.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FreedvTxRefusal {
    /// This way of keying never sends FreeDV: only the operator's PTT does. In a build that cannot
    /// transmit it, every press.
    NotYet,
    Licence,
    TxOff,
    NoCall,
    NotRunning,
    NoMic,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreedvChannelDto {
    pub band: String,
    pub mhz: f64,
    /// Why it cannot be picked. `None`: it can.
    pub locked: Option<FreedvChannelLock>,
    /// It is outside the band in some countries, and Nexus does not know whether in this station's:
    /// it can be picked, and Nexus never goes there by itself.
    pub check: bool,
}

/// Why a channel of the list cannot be picked. The words are the screen's.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FreedvChannelLock {
    /// The operator's license does not cover it.
    License,
    /// It is outside the band where the station is.
    Country,
}

/// One call heard this session.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreedvNativeHeardDto {
    pub call: String,
    /// The best signal it was heard at.
    pub snr_db: f32,
    pub last_unix: i64,
    /// How often in one over without doubt, at least 1. **2 or more: heard. 1: "heard once".**
    pub times: u32,
    /// So far only with the program's own doubt about whose call it is.
    pub uncertain: bool,
    pub frequency_hz: Option<u64>,
}

/// What the receive thread goes by. The engine writes it.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Want {
    /// FreeDV is the mode of the screen in use, so the radio's sound is a FreeDV signal.
    pub listen: bool,
    /// What the radio hears now is our own transmission.
    pub own_tx: bool,
    pub squelch_db: Option<f32>,
    pub hear_band: bool,
    /// The radio and its frequency in Hz: another one is another station.
    pub radio: u32,
    pub dial_hz: u64,
}

#[derive(Default)]
struct State {
    /// The station runs a receive thread for this. Without one there is no FreeDV to show.
    provided: bool,
    want: Want,
    start_again: bool,
    /// The receive thread's own fields; the engine adds the rest ([`Link::dto`]).
    shown: FreedvNativeDto,
}

/// What the engine and the receive thread share.
#[derive(Default)]
pub struct Link {
    /// Read on every tick of the radio loop, so without the lock.
    selected: AtomicBool,
    state: Mutex<State>,
}

impl Link {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The station has a receive thread to offer. `in_build`: and the program for it.
    pub fn provide(&self, in_build: bool) {
        let mut s = self.lock();
        s.provided = true;
        if !in_build {
            s.shown.helper = FreedvHelper::Absent;
        }
    }

    pub fn selected(&self) -> bool {
        self.selected.load(Ordering::Acquire)
    }

    /// What was received before goes, but not the calls heard, nor that this build has no FreeDV.
    pub(crate) fn select(&self, on: bool) {
        let mut s = self.lock();
        if on != self.selected() {
            let absent = s.shown.helper == FreedvHelper::Absent;
            s.shown = FreedvNativeDto {
                helper: match (absent, on) {
                    (true, _) => FreedvHelper::Absent,
                    (_, true) => FreedvHelper::Starting,
                    (_, false) => FreedvHelper::Off,
                },
                heard: std::mem::take(&mut s.shown.heard),
                ..Default::default()
            };
            s.want.listen = false;
            s.want.hear_band = false;
            s.start_again = false;
        }
        self.selected.store(on, Ordering::Release);
    }

    pub fn want(&self) -> Want {
        self.lock().want
    }

    pub(crate) fn change(&self, how: impl FnOnce(&mut Want)) {
        how(&mut self.lock().want);
    }

    pub fn ask_to_start_again(&self) {
        self.lock().start_again = true;
    }

    pub fn take_start_again(&self) -> bool {
        std::mem::take(&mut self.lock().start_again)
    }

    /// Whether decoded speech, or silence, takes the place of the radio's sound in the speaker. Not
    /// in a build without FreeDV, nor once its program has given up, which would only be silent; but
    /// then the radio's sound does not come back during a transmission of our own.
    pub fn wants_speaker(&self) -> bool {
        self.selected() && {
            let s = self.lock();
            let for_good = match s.shown.helper {
                FreedvHelper::Absent => true,
                FreedvHelper::GaveUp => !s.want.own_tx,
                _ => false,
            };
            s.want.listen && !s.want.hear_band && !for_good
        }
    }

    /// FreeDV's modem is at work in this Nexus.
    pub fn decoding(&self) -> bool {
        self.selected() && {
            let s = self.lock();
            s.want.listen && s.shown.helper == FreedvHelper::Ready
        }
    }

    /// The receive thread's news. Nothing once FreeDV has been switched off.
    pub fn show(&self, news: FreedvNativeDto) {
        let mut s = self.lock();
        if self.selected() {
            s.shown = news;
        }
    }

    pub(crate) fn helper(&self) -> FreedvHelper {
        self.lock().shown.helper
    }

    pub fn heard(&self) -> Vec<FreedvNativeHeardDto> {
        self.lock().shown.heard.clone()
    }

    /// For the snapshot. `None`: this station runs no receive thread for it.
    pub(crate) fn dto(
        &self,
        speaker_on: bool,
        refusal: Option<FreedvTxRefusal>,
        channels: Vec<FreedvChannelDto>,
    ) -> Option<FreedvNativeDto> {
        let s = self.lock();
        s.provided.then(|| FreedvNativeDto {
            selected: self.selected(),
            squelch_db: s.want.squelch_db,
            hear_band: s.want.hear_band,
            speaker_on,
            mic_ok: true,
            refusal,
            channels,
            ..s.shown.clone()
        })
    }
}
