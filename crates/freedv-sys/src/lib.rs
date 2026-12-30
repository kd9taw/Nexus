//! Raw FFI to **rade_c**, the FreeDV project's C library for RADE digital voice: the modem and its
//! speech analysis and synthesis (`vendor/rade_c/src/rade_api.h` and `rade_speech.h`, which hold
//! the contracts; this file repeats only what a caller could get wrong).
//!
//! And to **`rade_text`**, freedv-backend's code for the callsign sent under the voice, one bit a
//! modem frame (`vendor/freedv-backend/src/pipeline/rade_text.h`).
//!
//! RADE V2 only. The V1 weights are not built in, so [`rade_open`] without [`RADE_MODE_V2`]
//! returns null.
//!
//! This library carries its own Opus, with the same symbol names as the Opus Nexus Remote uses.
//! **Only a program of its own may depend on this crate**, never Nexus itself.
//!
//! Every handle is used from one thread at a time, and the library allows one open `rade` context
//! at a time (its header: "single context only in this version").
//!
//! Where the library is not built (see `build.rs`) this crate is empty.

#![cfg(freedv_built)]
#![allow(non_camel_case_types)]

use std::os::raw::{c_char, c_int, c_void};

/// One complex sample of the modem signal.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct RADE_COMP {
    pub real: f32,
    pub imag: f32,
}

/// The modem context. Opaque: only ever behind a pointer from [`rade_open`].
#[repr(C)]
pub struct rade {
    _private: [u8; 0],
}

/// Where the receiver stands, from [`rade_get_stats`].
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct rade_stats {
    pub sync: c_int,
    /// Where in a stretch of 160 samples the signal's symbols start: as the receiver follows it, and
    /// as the last moments alone say.
    pub delta_hat: f32,
    pub delta_hat_g: f32,
    pub freq_offset: f32,
    pub gain: f32,
    /// The same as [`rade_snrdB_3k_est`].
    pub snr_est: f32,
}

/// Speech to features. Opaque.
#[repr(C)]
pub struct rade_speech_enc {
    _private: [u8; 0],
}

/// Features to speech. Opaque.
#[repr(C)]
pub struct rade_speech_dec {
    _private: [u8; 0],
}

/// 16 kHz speech to 48 kHz. Opaque.
#[repr(C)]
pub struct rade_bwe {
    _private: [u8; 0],
}

pub const RADE_MODEM_SAMPLE_RATE: u32 = 8_000;
pub const RADE_SPEECH_SAMPLE_RATE: u32 = 16_000;
/// Float modem amplitude 1.0 as a 16-bit sample. A real (not complex) received sample is scaled by
/// `2.0 / RADE_INT16_SCALE`.
pub const RADE_INT16_SCALE: f32 = 16_384.0;

/// `rade_open` flag: no per-frame output on stderr.
pub const RADE_VERBOSE_0: c_int = 0x8;
/// `rade_open` flag: RADE V2. Without it the library asks for V1, which is not built in.
pub const RADE_MODE_V2: c_int = 0x10;

/// Samples in one 10 ms speech frame.
pub const RADE_SPEECH_FRAME_SAMPLES: usize = 160;
/// Floats per 10 ms speech frame, between the speech functions and the modem.
pub const RADE_SPEECH_NB_FEATURES: usize = 36;
/// Which of those floats is the pitch, the one number the speech decoder uses as a position in a
/// buffer. A 40 ms modem frame has four, one in each speech frame.
pub const RADE_SPEECH_PITCH: usize = 18;
/// [`rade_speech_dec_frame`] holds the pitch to plus or minus this. Speech lies within about 1.5.
pub const RADE_SPEECH_PITCH_LIMIT: f32 = 6.0;
/// 48 kHz samples written per 16 kHz sample read.
pub const RADE_BWE_OUTPUT_PER_INPUT: usize = 3;

extern "C" {
    pub fn rade_initialize();
    pub fn rade_finalize();
    /// `model_file` is ignored. Null on failure. What upstream prints on stderr here, and anywhere
    /// else in this library, is left out when it is built (`quiet/quiet.h`).
    pub fn rade_open(model_file: *mut c_char, flags: c_int) -> *mut rade;
    pub fn rade_close(r: *mut rade);
    pub fn rade_version() -> c_int;
    pub fn rade_version_minor() -> c_int;

    pub fn rade_n_tx_out(r: *mut rade) -> c_int;
    pub fn rade_n_tx_eoo_out(r: *mut rade) -> c_int;
    pub fn rade_nin_max(r: *mut rade) -> c_int;
    pub fn rade_n_features_in_out(r: *mut rade) -> c_int;

    /// Writes `rade_n_tx_out` samples, reads `rade_n_features_in_out` floats.
    pub fn rade_tx(r: *mut rade, tx_out: *mut RADE_COMP, features_in: *mut f32) -> c_int;
    /// Writes the end-of-over frame, `rade_n_tx_eoo_out` samples.
    pub fn rade_tx_eoo(r: *mut rade, tx_eoo_out: *mut RADE_COMP) -> c_int;
    /// The data bit (+1.0 or -1.0) the next `rade_tx` frame carries.
    pub fn rade_tx_set_data_symbol(r: *mut rade, symbol: f32);

    /// How many samples the next `rade_rx` reads. It changes: ask before every call.
    pub fn rade_nin(r: *mut rade) -> c_int;
    /// Returns the number of floats written to `features_out`, or 0. `eoo_out` is null in V2.
    ///
    /// `has_eoo_out` is set to 1 when the end-of-over frame is seen and to 0 otherwise. **It can be
    /// 1 several times for one over**: the receiver starts searching again after each, and two clean
    /// overs have given 4. It says that an over ended; it does not count overs.
    pub fn rade_rx(
        r: *mut rade,
        features_out: *mut f32,
        has_eoo_out: *mut c_int,
        eoo_out: *mut f32,
        rx_in: *mut RADE_COMP,
    ) -> c_int;
    pub fn rade_rx_get_data_symbol(r: *mut rade) -> f32;
    pub fn rade_sync(r: *mut rade) -> c_int;
    pub fn rade_freq_offset(r: *mut rade) -> f32;
    pub fn rade_snrdB_3k_est(r: *mut rade) -> f32;
    /// +1 when the signal is too high in audio frequency to sync, -1 too low, 0 otherwise.
    pub fn rade_mistune(r: *mut rade) -> c_int;
    pub fn rade_get_stats(r: *mut rade, stats: *mut rade_stats);

    pub fn rade_speech_enc_open() -> *mut rade_speech_enc;
    pub fn rade_speech_enc_close(enc: *mut rade_speech_enc);
    pub fn rade_speech_enc_reset(enc: *mut rade_speech_enc);
    /// Reads [`RADE_SPEECH_FRAME_SAMPLES`], writes [`RADE_SPEECH_NB_FEATURES`].
    pub fn rade_speech_enc_frame(enc: *mut rade_speech_enc, pcm: *const i16, features: *mut f32);

    pub fn rade_speech_dec_open() -> *mut rade_speech_dec;
    pub fn rade_speech_dec_close(dec: *mut rade_speech_dec);
    pub fn rade_speech_dec_reset(dec: *mut rade_speech_dec);

    pub fn rade_bwe_open() -> *mut rade_bwe;
    pub fn rade_bwe_close(bwe: *mut rade_bwe);
    pub fn rade_bwe_reset(bwe: *mut rade_bwe);
    /// `n_in` is 160 or 320; writes `n_in` × [`RADE_BWE_OUTPUT_PER_INPUT`]. -1 for any other `n_in`.
    pub fn rade_bwe_process(
        bwe: *mut rade_bwe,
        input: *const i16,
        n_in: c_int,
        out: *mut i16,
    ) -> c_int;
}

/// Reads [`RADE_SPEECH_NB_FEATURES`], writes [`RADE_SPEECH_FRAME_SAMPLES`] nominally in ±1.
///
/// The library's own function, with the pitch ([`RADE_SPEECH_PITCH`]) held to
/// ±[`RADE_SPEECH_PITCH_LIMIT`] first, and to 0 when it is not a number. Opus makes a distance back
/// into a buffer of it and does not check it: above about 7.5 it reads past the end.
///
/// # Safety
/// `dec` is open, and the two pointers are good for the lengths above.
pub unsafe fn rade_speech_dec_frame(
    dec: *mut rade_speech_dec,
    features: *const f32,
    pcm: *mut f32,
) {
    extern "C" {
        #[link_name = "rade_speech_dec_frame"]
        fn unchecked(dec: *mut rade_speech_dec, features: *const f32, pcm: *mut f32);
    }
    let mut held = features.cast::<[f32; RADE_SPEECH_NB_FEATURES]>().read();
    let pitch = &mut held[RADE_SPEECH_PITCH];
    *pitch = if pitch.is_nan() {
        0.0
    } else {
        pitch.clamp(-RADE_SPEECH_PITCH_LIMIT, RADE_SPEECH_PITCH_LIMIT)
    };
    unchecked(dec, held.as_ptr(), pcm);
}

/// One callsign coder and decoder, from [`rade_text_create`].
pub type rade_text_t = *mut c_void;

/// `text` is `length` bytes, good only during the call. It runs inside [`rade_text_rx_symbol`], so
/// it must not unwind. The same text comes again and again while the station keeps sending it.
///
/// **It can be false.** On noise alone about one made-up text an hour passes the check, and it looks
/// like `SYC4Y0CM`, or is empty. Show it as heard; do not log or report it unless something else
/// agrees.
pub type on_text_rx_t =
    unsafe extern "C" fn(rt: rade_text_t, text: *const c_char, length: c_int, state: *mut c_void);

extern "C" {
    pub fn rade_text_create() -> rade_text_t;
    pub fn rade_text_destroy(ptr: rade_text_t);
    /// Sets what is sent from the next symbol on. Letters, digits and `/`, 32 at most: small
    /// letters become capitals, and **anything else is dropped without an error**.
    pub fn rade_text_generate_tx_string(ptr: rade_text_t, str: *const c_char, strlength: c_int);
    /// The bit for [`rade_tx_set_data_symbol`]. Call it once before each `rade_tx`.
    pub fn rade_text_tx_next_symbol(ptr: rade_text_t) -> f32;
    pub fn rade_text_set_rx_callback(
        ptr: rade_text_t,
        text_rx_fn: Option<on_text_rx_t>,
        state: *mut c_void,
    );
    /// Give it [`rade_rx_get_data_symbol`] after each `rade_rx` that returned more than 0.
    pub fn rade_text_rx_symbol(ptr: rade_text_t, sym: f32);
    /// Call when sync is lost, on the thread that feeds symbols: it takes no lock.
    pub fn rade_text_rx_reset(ptr: rade_text_t);
    /// Adding up repeats of the text to read a weaker signal. On unless turned off.
    pub fn rade_text_enable_rx_combining(ptr: rade_text_t, enable: c_int);
    /// Hold a text that only adding up produced until it is read a second time, which takes longer
    /// on a weak signal. Off unless turned on. It does not stop the false texts one block can give.
    pub fn rade_text_enable_rx_combine_confirm(ptr: rade_text_t, enable: c_int);
}
