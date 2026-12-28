//! RADE V2 and the speech coders around it, over `freedv_sys`: one transmitter, one receiver.
//!
//! The library keeps every frame of its own to fixed sizes. [`Modem::open`] checks that they are
//! the ones the protocol promises, and every buffer below is made to them.

use crate::callsign::Callsign;
use crate::doubt::Doubt;
use crate::protocol::{Status, EOO_SAMPLES, MODEM_SAMPLES, SPEECH_SAMPLES};
use freedv_sys::*;
use std::ptr::{null_mut, NonNull};

/// Speech frames of 10 ms in a modem frame.
const FRAMES: usize = SPEECH_SAMPLES / RADE_SPEECH_FRAME_SAMPLES;
const FEATURES: usize = FRAMES * RADE_SPEECH_NB_FEATURES;
const WIDE: usize = RADE_SPEECH_FRAME_SAMPLES * RADE_BWE_OUTPUT_PER_INPUT;

/// How long the station must stay away after an end-of-over signal before the over has ended.
///
/// The library also sees that signal in some loud speech. It then drops the station and finds it
/// again: measured, within 280 to 740 ms. After 3,484 real ends it never found one again.
const END_WAIT: usize = 6_400;

/// Nothing here is ever closed but the modem itself, to open it anew: the program ends instead.
pub struct Modem {
    rade: NonNull<rade>,
    encoder: NonNull<rade_speech_enc>,
    decoder: NonNull<rade_speech_dec>,
    /// To 48 kHz. `None`: speech stays at 16.
    widener: Option<NonNull<rade_bwe>>,
    callsign: Callsign,
    /// Radio audio not decoded yet, always less than the receiver asks for next.
    unheard: Vec<i16>,
    in_sync: bool,
    /// Samples since an end-of-over signal, while the station has not come back.
    since_end: Option<usize>,
    doubt: Doubt,
    features: [f32; FEATURES],
    /// What goes to or comes from the modem in one call.
    signal: Vec<RADE_COMP>,
    /// What goes out as audio for the radio.
    air: Vec<i16>,
}

pub fn library_version() -> (u8, u8) {
    // Safety: neither reads anything but a constant.
    let (major, minor) = unsafe { (rade_version(), rade_version_minor()) };
    (major as u8, minor as u8)
}

fn open_rade() -> Result<NonNull<rade>, String> {
    // Safety: the name is a C string, and the library ignores it.
    let r = unsafe { rade_open(c"".as_ptr().cast_mut(), RADE_MODE_V2 | RADE_VERBOSE_0) };
    NonNull::new(r).ok_or_else(|| "the modem did not open".into())
}

impl Modem {
    /// Once in a program: the library allows one modem at a time.
    pub fn open(widening: bool) -> Result<Self, String> {
        // Safety: `rade_initialize` comes before everything else, and `r` is an open modem.
        unsafe {
            rade_initialize();
            let rade = open_rade()?;
            let r = rade.as_ptr();
            let sizes = (rade_n_features_in_out(r), rade_n_tx_out(r));
            let sizes = (sizes.0, sizes.1, rade_n_tx_eoo_out(r));
            if sizes != (FEATURES as i32, MODEM_SAMPLES as i32, EOO_SAMPLES as i32) {
                return Err(format!("the modem has other frame sizes: {sizes:?}"));
            }
            let longest = EOO_SAMPLES.max(rade_nin_max(r) as usize);
            let missing = |what: &str| format!("no {what}");
            Ok(Self {
                rade,
                encoder: NonNull::new(rade_speech_enc_open()).ok_or_else(|| missing("encoder"))?,
                decoder: NonNull::new(rade_speech_dec_open()).ok_or_else(|| missing("decoder"))?,
                widener: if widening {
                    Some(NonNull::new(rade_bwe_open()).ok_or_else(|| missing("widening"))?)
                } else {
                    None
                },
                callsign: Callsign::open()?,
                unheard: Vec::new(),
                in_sync: false,
                since_end: None,
                doubt: Doubt::default(),
                features: [0.0; FEATURES],
                signal: vec![RADE_COMP::default(); longest],
                air: Vec::new(),
            })
        }
    }

    pub fn speech_rate(&self) -> u32 {
        match self.widener {
            Some(_) => RADE_SPEECH_SAMPLE_RATE * RADE_BWE_OUTPUT_PER_INPUT as u32,
            None => RADE_SPEECH_SAMPLE_RATE,
        }
    }

    /// Forget everything sent and received. The library has no call for it but opening a new modem.
    pub fn start_again(&mut self) -> Result<(), String> {
        // Safety: the old modem is closed once and replaced before anything can use it: on an
        // error the program ends.
        unsafe {
            rade_close(self.rade.as_ptr());
            self.rade = open_rade()?;
            rade_speech_enc_reset(self.encoder.as_ptr());
        }
        self.unheard.clear();
        self.since_end = None;
        self.lost_sync();
        Ok(())
    }

    /// The next station, or the same one after a gap, starts with nothing left over.
    fn lost_sync(&mut self) {
        self.in_sync = false;
        self.callsign.forget_heard();
        self.doubt = Doubt::default();
        // Safety: both are open.
        unsafe {
            rade_speech_dec_reset(self.decoder.as_ptr());
            if let Some(w) = self.widener {
                rade_bwe_reset(w.as_ptr());
            }
        }
    }

    pub fn set_call(&mut self, call: &[u8]) {
        self.callsign.send(call);
    }

    /// 40 ms of speech as 40 ms of audio for the radio. `speech` is [`SPEECH_SAMPLES`] long.
    pub fn transmit(&mut self, speech: &[i16]) -> &[i16] {
        let written = {
            let r = self.rade.as_ptr();
            // Safety: each call gets a frame of the size it reads and writes: `chunks_exact` makes
            // the speech frames and features, `open` checked the modem's.
            unsafe {
                for (pcm, features) in speech
                    .chunks_exact(RADE_SPEECH_FRAME_SAMPLES)
                    .zip(self.features.chunks_exact_mut(RADE_SPEECH_NB_FEATURES))
                {
                    let encoder = self.encoder.as_ptr();
                    rade_speech_enc_frame(encoder, pcm.as_ptr(), features.as_mut_ptr());
                }
                if let Some(bit) = self.callsign.next_bit() {
                    rade_tx_set_data_symbol(r, bit);
                }
                rade_tx(r, self.signal.as_mut_ptr(), self.features.as_mut_ptr())
            }
        };
        self.on_air(written as usize)
    }

    /// The signal that tells the other stations the over has ended.
    pub fn end_over(&mut self) -> &[i16] {
        // Safety: `signal` holds an end-of-over frame.
        let written = unsafe { rade_tx_eoo(self.rade.as_ptr(), self.signal.as_mut_ptr()) };
        self.on_air(written as usize)
    }

    /// The first `n` samples of `signal` as the real audio a radio takes.
    fn on_air(&mut self, n: usize) -> &[i16] {
        self.air.clear();
        let real = self.signal[..n].iter().map(|c| c.real * RADE_INT16_SCALE);
        self.air.extend(real.map(sample));
        &self.air
    }

    /// Radio audio of any length. `speak` gets each 40 ms of speech. How reception stands
    /// after it, and the last text heard in it.
    pub fn receive(
        &mut self,
        audio: &[i16],
        mut speak: impl FnMut(&[i16]),
    ) -> (Status, Option<Vec<u8>>) {
        let r = self.rade.as_ptr();
        let mut status = Status {
            call_uncertain: self.doubt.is_there(),
            ..Status::default()
        };
        let mut heard = None;
        self.unheard.extend(audio);
        let mut used = 0;
        loop {
            // Safety: `r` is open.
            let wanted = unsafe { rade_nin(r) } as usize;
            let Some(some) = self.unheard.get(used..used + wanted) else {
                break;
            };
            for (slot, s) in self.signal.iter_mut().zip(some) {
                *slot = RADE_COMP {
                    real: f32::from(*s) * 2.0 / RADE_INT16_SCALE,
                    imag: 0.0,
                };
            }
            used += wanted;
            let mut ended = 0;
            // Safety: `signal` holds the longest frame the receiver reads and `features` one frame
            // of them. V2 has no end-of-over data to write, and takes null for it.
            let mut stats = rade_stats::default();
            let (got, sync) = unsafe {
                let (features, signal) = (self.features.as_mut_ptr(), self.signal.as_mut_ptr());
                let got = rade_rx(r, features, &mut ended, null_mut(), signal);
                rade_get_stats(r, &mut stats);
                (got, rade_sync(r) != 0)
            };
            self.since_end = match self.since_end {
                _ if ended != 0 => Some(0),
                Some(waited) if !sync => Some(waited + wanted),
                _ => None,
            };
            if self.since_end.is_some_and(|waited| waited >= END_WAIT) {
                self.since_end = None;
                status.over_ended = true;
            }
            if sync {
                self.doubt.step(&stats, wanted);
                status.call_uncertain |= self.doubt.is_there();
            }
            if got > 0 {
                // Safety: this frame was decoded, so it has a data symbol.
                let symbol = unsafe { rade_rx_get_data_symbol(r) };
                heard = self.callsign.hear(symbol).or(heard);
                self.synthesise(&mut speak);
            }
            if self.in_sync && !sync {
                self.lost_sync();
            }
            self.in_sync = sync;
        }
        self.unheard.drain(..used);

        // Safety: `r` is open.
        unsafe {
            status.in_sync = self.in_sync;
            status.mistuned = rade_mistune(r).signum() as i8;
            if self.in_sync {
                status.snr_db = finite(rade_snrdB_3k_est(r));
                status.offset_hz = finite(rade_freq_offset(r));
            }
        }
        (status, heard)
    }

    /// One frame of `features` as 40 ms of speech.
    fn synthesise(&mut self, speak: &mut impl FnMut(&[i16])) {
        let mut speech = Vec::with_capacity(FRAMES * WIDE);
        for features in self.features.chunks_exact(RADE_SPEECH_NB_FEATURES) {
            let mut pcm = [0f32; RADE_SPEECH_FRAME_SAMPLES];
            // Safety: one frame in, one frame out, of the sizes the library names.
            unsafe {
                rade_speech_dec_frame(self.decoder.as_ptr(), features.as_ptr(), pcm.as_mut_ptr());
            }
            let pcm = pcm.map(|s| sample(s * 32_768.0));
            match self.widener {
                None => speech.extend(pcm),
                Some(w) => {
                    let mut wide = [0i16; WIDE];
                    let n = pcm.len() as i32;
                    // Safety: 160 samples are read and three times as many written.
                    unsafe { rade_bwe_process(w.as_ptr(), pcm.as_ptr(), n, wide.as_mut_ptr()) };
                    speech.extend(wide);
                }
            }
        }
        speak(&speech);
    }
}

/// The nearest sample. What is louder than a sample can be is cut there, and never wraps round.
fn sample(x: f32) -> i16 {
    x.round() as i16
}

/// A number that Nexus can show: never NaN or infinite.
fn finite(x: f32) -> f32 {
    if x.is_finite() {
        x
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_number_out_of_range_is_cut_not_wrapped() {
        let of = [0.6, -0.6, 40_000.0, -1e9, f32::INFINITY, f32::NAN];
        assert_eq!(of.map(sample), [1, -1, i16::MAX, i16::MIN, i16::MAX, 0]);
        assert_eq!([1.5, f32::NAN, f32::INFINITY].map(finite), [1.5, 0.0, 0.0]);
    }

    /// The speech decoder makes a place in a buffer of the pitch and does not check it. No signal
    /// has given a wild one, so it is put where a decoded frame would be.
    #[test]
    fn a_wild_pitch_is_held_before_the_speech_decoder() {
        let mut modem = Modem::open(false).unwrap();
        let mut spoken_at = |pitch: f32| {
            modem.lost_sync();
            let mut said = Vec::new();
            for p in [0.2, 0.2, 0.2, pitch, pitch] {
                for features in modem.features.chunks_exact_mut(RADE_SPEECH_NB_FEATURES) {
                    features[RADE_SPEECH_PITCH] = p;
                }
                modem.synthesise(&mut |speech| said.extend_from_slice(speech));
            }
            said
        };
        let limit = RADE_SPEECH_PITCH_LIMIT;
        let highest = spoken_at(limit);
        let lowest = spoken_at(-limit);
        assert!(highest != lowest && highest != spoken_at(1.2));
        for wild in [7.6, 1e6, f32::INFINITY] {
            assert!(spoken_at(wild) == highest, "{wild} was not held");
            assert!(spoken_at(-wild) == lowest, "-{wild} was not held");
        }
        assert!(spoken_at(f32::NAN) == spoken_at(0.0), "NaN was not held");
    }
}
