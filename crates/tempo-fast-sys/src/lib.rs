//! Raw FFI bindings to `libtempo` — the standalone FT1 4-CPM turbo modem.
//!
//! See `tempo/libtempo/include/libtempo.h` for the authoritative ABI documentation.
//! Use the safe wrapper in the `ft1` crate rather than these raw bindings.
#![allow(non_camel_case_types)]

use std::os::raw::{c_char, c_float, c_int, c_void};
use std::sync::{Mutex, MutexGuard, TryLockError};

/// Serializes ALL access to the non-thread-safe `libtempo` modem.
///
/// The Fortran code uses process-global `SAVE` state (CPM pulse tables,
/// downsample filter windows) and cached FFTW plans that are **shared across
/// FT1, FT8, FT4 and DX1** (they all link this one `libtempo`). Every safe wrapper
/// (`ft1`, `ft8`, `ft4`) must serialize behind this single mutex — a per-crate
/// lock would not prevent an FT1 decode from racing an FT8 decode on the shared
/// FFTW plan cache. It lives here because this crate owns the one native library.
///
/// ⚠️ **Acquire it with [`modem_lock`] or [`try_modem_lock`], never by calling `.lock().unwrap()` on this
/// static directly.** It stays public for documentation and for the tests that reason
/// about it; the unwrap is what turned one panic into a dead radio for the session. The two
/// wrappers also make the encodes owed to the callsign tables ([`defer_encode`]) before they
/// return, and a bare `.lock()` would read those tables without them.
pub static MODEM_LOCK: Mutex<()> = Mutex::new(());

/// Acquire [`MODEM_LOCK`], recovering rather than dying if it was POISONED.
///
/// # Why this exists rather than `.lock().unwrap()`
/// Every one of these call sites used to unwrap. A `Mutex` in Rust is poisoned
/// permanently the moment ANY thread panics while holding it, and every later
/// `.lock()` then returns `Err` forever — so a single panic anywhere in the modem
/// took out **every decode and every transmit for the rest of the session**, and did
/// it silently:
///
/// * on the decode worker the panic is swallowed by a `catch_unwind`, so the app
///   keeps running and the waterfall keeps painting while it has gone completely
///   deaf — one line on stderr is the only trace;
/// * on the radio loop it surfaces as the "RADIO ENGINE CRASHED" banner with dead
///   TX/RX until restart.
///
/// Recovering is the right call here specifically because of what this mutex
/// guards. It protects process-global Fortran state, and every guarded region is a
/// single FFI call with the argument checks done OUTSIDE the lock — so there is
/// almost nothing left that can panic under it, and if something does, the state is
/// no more suspect than the panic already made it. Weigh that against the
/// alternative, which is not "fail safe" but "the radio is dead until you notice and
/// restart". A stale decode is caught by the CRC; a deaf receiver is not caught by
/// anything.
///
/// This is the same recovery the audio device layer already uses
/// (`unwrap_or_else(|e| e.into_inner())`); the modem was the outlier.
///
/// Before it returns, the encodes owed to the callsign tables are made ([`defer_encode`]), so
/// whatever this caller reads there includes every FT8/FT4 message already sent.
pub fn modem_lock() -> MutexGuard<'static, ()> {
    let guard = MODEM_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    settle_deferred_encodes();
    guard
}

/// Try the same modem serialization without waiting for an active decode.
/// Poison recovery and the owed encodes are as in [`modem_lock`]; only contention returns None.
pub fn try_modem_lock() -> Option<MutexGuard<'static, ()>> {
    let guard = match MODEM_LOCK.try_lock() {
        Ok(guard) => guard,
        Err(TryLockError::Poisoned(error)) => error.into_inner(),
        Err(TryLockError::WouldBlock) => return None,
    };
    settle_deferred_encodes();
    Some(guard)
}

/// The vendored encoder a deferred message is owed to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeferredEncoder {
    /// `ft8_encode`.
    Ft8,
    /// `ft4_encode`.
    Ft4,
    /// `ft2_encode_msg`.
    Ft2,
    /// `ft1_unpack`, the received-side `unpack77`, on a frame's 77 bits (one a byte): owed by a
    /// frame read back without the modem (`tempo_fast::unpack77_later`), for the recent calls and
    /// hashed calls `unpack77` writes as it reads.
    Unpack77,
}

/// Messages sent with the lock-free FT8/FT4/FT2 encoder whose vendored encode is still owed.
///
/// Encoding is not only tones: `pack77` stores every call it packs in the callsign tables the
/// decoder reads to print a hashed `<call>`, and `unpack77` keeps its recent-call list and hash
/// memos. The Rust encoder (`modes::wsjt77`) writes none of that, so the vendored encoder runs
/// on the same message afterwards, its tones discarded, for exactly what it always wrote.
///
/// It runs under [`MODEM_LOCK`], at once when the modem is free ([`defer_encode`]) and otherwise
/// at the very start of the next modem call, before that call can read a table: every reader of
/// those tables takes the lock, and the lock settles this list first. So no reader can tell the
/// write was late, and the transmitter never waits for a decode to get it made.
static DEFERRED_ENCODES: Mutex<Vec<(DeferredEncoder, Vec<u8>)>> = Mutex::new(Vec::new());

/// Owe the vendored encoder `msg` (the bytes `ft8_encode` / `ft4_encode` / `ft2_encode_msg` would
/// have been passed), for the tables it writes. Never waits: the modem is tried, not waited for.
pub fn defer_encode(encoder: DeferredEncoder, msg: &[u8]) {
    DEFERRED_ENCODES
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .push((encoder, msg.to_vec()));
    drop(try_modem_lock());
}

/// Run every owed vendored encode, in the order the messages were sent. Caller holds
/// [`MODEM_LOCK`].
fn settle_deferred_encodes() {
    const _: () = assert!(FT2_NN <= FT4_NN && FT8_NN <= FT4_NN);
    let owed = std::mem::take(&mut *DEFERRED_ENCODES.lock().unwrap_or_else(|e| e.into_inner()));
    for (encoder, msg) in owed {
        let mut itone = [0 as c_int; FT4_NN];
        let mut nsym: c_int = 0;
        let (ptr, len) = (msg.as_ptr() as *const c_char, msg.len() as c_int);
        // SAFETY: the caller holds MODEM_LOCK; `msg` outlives the call and `itone` holds the 103
        // tones FT4 and FT2 write (FT8 writes 79); an owed unpack has its 77 bits, and `text` the
        // capacity it is given.
        unsafe {
            match encoder {
                DeferredEncoder::Ft8 => ft8_encode(ptr, len, itone.as_mut_ptr(), &mut nsym),
                DeferredEncoder::Ft4 => ft4_encode(ptr, len, itone.as_mut_ptr(), &mut nsym),
                DeferredEncoder::Ft2 => {
                    ft2_encode_msg(ptr, len, itone.as_mut_ptr());
                }
                DeferredEncoder::Unpack77 if msg.len() == 77 => {
                    let mut text = [0 as c_char; 64];
                    let mut success: c_int = 0;
                    ft1_unpack(
                        msg.as_ptr() as *const i8,
                        text.as_mut_ptr(),
                        text.len() as c_int,
                        &mut success,
                    );
                }
                DeferredEncoder::Unpack77 => {}
            }
        }
    }
}

/// Total channel symbols per FT1 frame.
pub const FT1_NN: usize = 99;
/// Raw audio samples per frame (4.0 s @ 12 kHz).
pub const FT1_NMAX: usize = 48000;
/// Sizes the baseband buffers (`NMAX / NDOWN`). Not the rate: FT1's baseband runs at exactly
/// 224 Hz, see `ft1_downsample`.
pub const FT1_NDOWN: usize = 54;
/// Baseband complex samples kept.
pub const FT1_NDMAX: usize = 888;
/// Samples-per-symbol numerator.
pub const FT1_NSPS_NUM: c_int = 3000;
/// Samples-per-symbol denominator.
pub const FT1_NSPS_DEN: c_int = 7;
/// Decoded message bits (77 message + 14 CRC).
pub const FT1_MSG91: usize = 91;

/// Total channel symbols per FT8 frame.
pub const FT8_NN: usize = 79;
/// Raw audio samples per FT8 frame (15.0 s @ 12 kHz).
pub const FT8_NMAX: usize = 180_000;
/// Samples in the full 12.64 s FT8 waveform (NSPS*NN).
pub const FT8_NZ: usize = 151_680;

/// Sync + data channel symbols per FT4 frame (16 sync + 87 data).
pub const FT4_NN: usize = 103;
/// Raw audio samples per FT4 frame (21*3456, ~6.05 s window of the 7.5 s slot).
pub const FT4_NMAX: usize = 72_576;

/// The T/R periods FST4/FST4W support. Anything else is REJECTED with -1 rather
/// than clamped — a wrong period makes the modem read a different span of the
/// caller's buffer than the caller sized.
pub const FST4_PERIODS: [u16; 7] = [15, 30, 60, 120, 300, 900, 1800];

/// FST4 channel symbols per transmission: 120 data + 40 sync. Upstream's `NN`
/// (`lib/fst4/fst4_params.f90`). FST4 is 4-FSK, so tones are 0..3.
pub const FST4_NN: usize = 160;

/// Symbol length in samples at 12 kHz, indexed like [`FST4_PERIODS`]. Verbatim from
/// upstream, where the same table appears in `fst4_decode.f90:206` and both TX
/// blocks of `mainwindow.cpp` — 120 s is 8200, 900 s is 66560, not derived.
pub const FST4_NSPS: [usize; 7] = [720, 1680, 3888, 8200, 21504, 66560, 134400];
/// Ceiling on an FST4 frame: 1800 s @ 12 kHz. NOT the buffer contract — the actual
/// length is [`fst4_nmax`] of the period in use.
pub const FST4_NMAX_MAX: usize = 21_600_000;

/// Samples in one FST4/FST4W frame at `period_s` seconds, 12 kHz.
///
/// This is THE buffer contract for [`fst4_decode_frame`]. The routine reads
/// `nfft1`, which upstream's period table keeps ≤ this at every period.
pub const fn fst4_nmax(period_s: u16) -> usize {
    period_s as usize * 12_000
}

/// Whether `period_s` is one of the seven periods the modem supports.
pub const fn fst4_period_supported(period_s: u16) -> bool {
    matches!(period_s, 15 | 30 | 60 | 120 | 300 | 900 | 1800)
}

/// The T/R periods (seconds) Q65 supports. The C ABI accepts any of these and
/// REJECTS anything else with -1 rather than clamping — a wrong period makes the
/// modem read a different span of the caller's buffer than the caller sized, and a
/// decode off the wrong window is a plausible wrong answer rather than a crash.
pub const Q65_PERIODS: [u16; 5] = [15, 30, 60, 120, 300];
/// Number of Q65 submodes (A–E, passed as 0..=4). They differ in tone spacing.
pub const Q65_NSUBMODES: u8 = 5;

/// Q65 channel symbols per transmission: 63 data + 22 sync. Upstream's
/// `NUM_Q65_SYMBOLS`.
pub const Q65_NN: usize = 85;

/// Symbol length in samples at 12 kHz, indexed like [`Q65_PERIODS`]. Verbatim from
/// WSJT-X's `lib/q65params.f90` — NOT derived: 120 s is 16000, not the 16384 a
/// power-of-two guess gives, and 300 s is 41472.
pub const Q65_NSPS: [usize; 5] = [1800, 3600, 7200, 16000, 41472];
/// Ceiling on a Q65 frame: 300 s @ 12 kHz. NOT the buffer contract — the actual
/// length is [`q65_nmax`] of the period in use, and sizing everything at the max
/// would waste 20x on a 15 s decode.
pub const Q65_NMAX_MAX: usize = 3_600_000;

/// Samples in one Q65 frame at `period_s` seconds, 12 kHz.
///
/// This is THE buffer contract for [`q65_decode_frame`]: supply exactly this many
/// samples for the period being decoded.
pub const fn q65_nmax(period_s: u16) -> usize {
    period_s as usize * 12_000
}

/// Whether `period_s` is one of the five periods the modem supports.
pub const fn q65_period_supported(period_s: u16) -> bool {
    matches!(period_s, 15 | 30 | 60 | 120 | 300)
}

/// One decode from [`ft1_decode_frame`]. Layout matches `ft1_decode_t` in
/// `libtempo.h` (68 bytes, 4-byte aligned; `#[repr(C)]` reproduces the 2-byte pad
/// after `message`).
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct Ft1DecodeT {
    pub sync: c_float,
    pub snr: c_int,
    /// Time offset in seconds, WSJT-X convention `xdt = t - 0.5`.
    pub dt: c_float,
    pub freq: c_float,
    pub message: [u8; 38],
    pub nap: c_int,
    pub qual: c_float,
    /// Redundancy version, or -1 (FT1's decode callback does not expose it).
    pub rv: c_int,
}

impl Default for Ft1DecodeT {
    fn default() -> Self {
        Self {
            sync: 0.0,
            snr: 0,
            dt: 0.0,
            freq: 0.0,
            message: [0; 38],
            nap: 0,
            qual: 0.0,
            rv: -1,
        }
    }
}

/// One decode from [`dx1_decode_band`] (the DX1 full-passband scan). Layout
/// matches `dx1_decode_t` in `libtempo.h` (52 bytes, 4-byte aligned; the 2-byte
/// tail pad after `message` is reproduced by `#[repr(C)]`). DX1 has no
/// dt/AP/RV, so it is leaner than [`Ft1DecodeT`].
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct Dx1DecodeT {
    /// Resolved carrier (lower comb edge), Hz.
    pub freq: c_float,
    /// Chirp sync correlation metric.
    pub sync: c_float,
    /// SNR estimate, dB (rounded).
    pub snr: c_int,
    /// Start of the over, seconds after the first sample of the wave.
    pub dt: c_float,
    pub message: [u8; 38],
}

impl Default for Dx1DecodeT {
    fn default() -> Self {
        Self {
            freq: 0.0,
            sync: 0.0,
            snr: 0,
            dt: 0.0,
            message: [0; 38],
        }
    }
}

/// One decode from [`ft8_decode_frame`] / [`ft4_decode_frame`]. Layout matches
/// `ft8_decode_t` / `ft4_decode_t` in `libtempo.h` (64 bytes, 4-byte aligned;
/// `#[repr(C)]` reproduces the 2-byte pad after `message`). FT8 and FT4 share
/// the identical record; [`Ft4DecodeT`] is an alias.
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct Ft8DecodeT {
    pub sync: c_float,
    pub snr: c_int,
    /// Time offset in seconds, WSJT-X convention `xdt = t - 0.5`.
    pub dt: c_float,
    pub freq: c_float,
    pub message: [u8; 38],
    /// A-priori decode type used (iaptype; 0 = none).
    pub nap: c_int,
    pub qual: c_float,
}

impl Default for Ft8DecodeT {
    fn default() -> Self {
        Self {
            sync: 0.0,
            snr: 0,
            dt: 0.0,
            freq: 0.0,
            message: [0; 38],
            nap: 0,
            qual: 0.0,
        }
    }
}

/// A decode of the multithreaded FT8 decoder (`ft8var_decode_t` in `libtempo.h`): [`Ft8DecodeT`]'s
/// fields, then `unchecked` (68 bytes).
#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct Ft8VarDecodeT {
    pub rec: Ft8DecodeT,
    /// 1 for a message no error check accepted: JTDX's FT8S/FT8SD and matched filters (its `^`).
    pub unchecked: c_int,
}

/// What [`ft8var_decode_frame`] calls with each decode as it is accepted (`ft8var_decode_cb` in
/// `libtempo.h`); its answer is ignored.
pub type Ft8VarDecodeCallback =
    unsafe extern "C" fn(user: *mut c_void, rec: *const Ft8VarDecodeT) -> c_int;

/// FT4 decode record — byte-identical C-ABI layout to [`Ft8DecodeT`].
pub type Ft4DecodeT = Ft8DecodeT;

/// What [`ft8_decode_frame_cb`] and [`ft4_decode_frame_cb`] call while a pass runs (`tempo_decode_cb`
/// in `libtempo.h`). `rec` points at a copy of a decode the pass has just accepted, the same record
/// the call's `out` holds, or is null after each FT8 sync candidate is tried. A nonzero answer to a
/// null `rec` stops the pass there; the answer to a decode is ignored. It runs on the decoding
/// thread inside the modem: it must not call back into the modem, and must not unwind.
pub type DecodeCallback = unsafe extern "C" fn(user: *mut c_void, rec: *const Ft8DecodeT) -> c_int;

/// What WSJT-X's FT8 decoder keeps of each early decode so its full pass can start from audio with
/// that decode already subtracted (`ft8_decode.f90` `itone_save`/`f1_save`/`xdt_save`/
/// `lsubtracted`). Layout matches `ft8_sub_t` in `libtempo.h` and `ft8_cabi.f90` (332 bytes).
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct Ft8SubT {
    /// The decode's 79 channel tones.
    pub itone: [c_int; 79],
    /// Carrier, Hz.
    pub f1: c_float,
    /// The decoder's start time, s: the record's `dt + 0.5`.
    pub xdt0: c_float,
    /// 1 = a direct decode, tones known; 0 = not subtractable (an a7 decode).
    pub ok: c_int,
    /// 1 = already subtracted from the residual.
    pub done: c_int,
}

impl Default for Ft8SubT {
    fn default() -> Self {
        Self {
            itone: [0; 79],
            f1: 0.0,
            xdt0: 0.0,
            ok: 0,
            done: 0,
        }
    }
}

/// FST4 decode record — byte-identical C-ABI layout to [`Ft8DecodeT`].
pub type Fst4DecodeT = Ft8DecodeT;

/// The T/R periods MSK144 supports. 15 s is the 6 m meteor-scatter workhorse.
/// Anything else is REJECTED with -1 rather than clamped.
pub const MSK144_PERIODS: [u16; 4] = [5, 10, 15, 30];

/// MSK144 channel symbols per frame: 144 bits, which at 2000 baud is a 72 ms
/// message. Upstream's `NUM_MSK144_SYMBOLS`. The MSK40 shorthand is 40.
pub const MSK144_NN: usize = 144;

/// Samples per symbol at 12 kHz — 2000 baud. `msk144sim.f90:54`.
pub const MSK144_NSPS: usize = 6;

/// MSK144 baud rate. The tone separation is `baud/2` = 1000 Hz, which is what
/// makes the modulation minimum-shift keying rather than arbitrary FSK.
pub const MSK144_BAUD: f32 = 2000.0;
/// Ceiling on an MSK144 frame: 30 s @ 12 kHz.
pub const MSK144_NMAX_MAX: usize = 360_000;

/// Samples in one MSK144 frame at `period_s` seconds, 12 kHz.
pub const fn msk144_nmax(period_s: u16) -> usize {
    period_s as usize * 12_000
}

/// Whether `period_s` is one of the four periods MSK144 supports.
pub const fn msk144_period_supported(period_s: u16) -> bool {
    matches!(period_s, 5 | 10 | 15 | 30)
}

/// FT2 decode window: 3.75 s @ 12 kHz. Always the full window — the decoder's
/// dummy is explicit-shape and reads all of it.
pub const FT2_NMAX: usize = 45_000;
/// FT2 sync+data channel symbols — what [`ft2_encode_msg`] produces.
pub const FT2_NN: usize = 103;
/// FT2 total channel symbols on the air: [`FT2_NN`] + ramp-up + ramp-down.
pub const FT2_NN2: usize = 105;
/// Samples per FT2 symbol at 12 kHz — 41.67 baud (FT4's 576 halved).
pub const FT2_NSPS: usize = 288;
/// Samples in one FT2 transmission: `FT2_NN2 * FT2_NSPS` = 2.52 s @ 12 kHz.
/// The generator writes the ramps itself, so buffers size on NN2, not NN.
pub const FT2_NWAVE: usize = FT2_NN2 * FT2_NSPS;
/// The FT2 T/R period in seconds. 3.75, from Decodium's own runtime
/// (`mainwindow.cpp:15642`) and `NMAX = 3.75 * 12000`.
pub const FT2_TRPERIOD_S: f32 = 3.75;

/// JTTY samples per symbol at 12 kHz: 31.25 baud. The rate WSJT-X's own
/// receiver uses (`receiveSamplesPerSymbol`) and the one `jtty_gen_wave` pins.
pub const JTTY_NSPS: usize = 384;
/// Channel symbols in one JTTY frame: 13 sync + 46 code symbols, 1.888 s.
pub const JTTY_FRAME_SYMBOLS: usize = 59;
/// Most frames one JTTY message may take.
pub const JTTY_MAX_FRAMES: usize = 16;
/// Most channel tones one message encodes to: [`JTTY_MAX_FRAMES`] whole frames.
pub const JTTY_MAX_TONES: usize = JTTY_FRAME_SYMBOLS * JTTY_MAX_FRAMES;
/// Longest message text, in bytes: upstream's `character*80`.
pub const JTTY_TEXT_LEN: usize = 80;
/// Bytes of [`JttyUpdateT::text`]: the 80 text bytes plus NUL fill.
pub const JTTY_UPDATE_TEXT: usize = 84;
/// `jtty_encode_text` / `jtty_encode_atoms` / `jtty_gen_wave`: an argument
/// (length, count, tone or capacity) was refused and nothing was written.
pub const JTTY_ERR_ARGS: c_int = -1;
/// `jtty_encode_text`: the modem cannot encode the text.
pub const JTTY_ERR_ENCODE: c_int = -2;

/// JT65 buffer contract: 60 s @ 12 kHz. The full frame must be supplied even
/// though only [`JT65_NPTS`] is read — `dd0` is an explicit-shape dummy.
pub const JT65_NMAX: usize = 720_000;
/// What the JT65 decoder actually reads: the first 52 s of the period.
pub const JT65_NPTS: usize = 624_000;
/// JT65 submodes A/B/C, passed as 0/1/2 (tone spacing 1x/2x/4x).
pub const JT65_NSUBMODES: u8 = 3;

/// JT65 channel symbols per transmission: 63 sync + 63 data. Upstream's
/// `NUM_JT65_SYMBOLS`.
pub const JT65_NN: usize = 126;

/// Samples the WSPR decoder reads: 114 s of the 120 s window, at 12 kHz.
pub const WSPR_NMAX: usize = 1_368_000;
/// WSPR's reception interval in seconds. Fixed — WSPR has one period.
pub const WSPR_PERIOD_S: u16 = 120;

/// One decode from [`wspr_decode_core`]. Layout matches `wspr_decode_t` in
/// `libtempo.h`.
///
/// NOT the 64-byte shape the FT8-family records share, deliberately: `freq` is an
/// ABSOLUTE frequency in MHz as an `f64` (not an audio offset in Hz), `drift` has
/// no analogue in the other modes, and the message is 22 characters from WSPR's
/// own 50-bit layer.
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct WsprDecodeT {
    /// Absolute RF frequency in MHz (dial + audio offset).
    pub freq: f64,
    pub sync: c_float,
    pub snr: c_float,
    pub dt: c_float,
    /// Frequency drift, Hz/minute.
    pub drift: c_float,
    pub message: [u8; 23],
    /// 0 = type 1, 1 = type 2, 2 = type 3.
    pub decodetype: c_int,
}

impl Default for WsprDecodeT {
    fn default() -> Self {
        Self {
            freq: 0.0,
            sync: 0.0,
            snr: 0.0,
            dt: 0.0,
            drift: 0.0,
            message: [0; 23],
            decodetype: 0,
        }
    }
}

/// One decode from [`jt65_decode_frame`]. Layout matches `jt65_decode_t` in
/// `libtempo.h`. NOT an alias of [`Ft8DecodeT`]: the last two fields are
/// `ft`/`qual` (int/int) where FT8 has `nap`/`qual` (int/float).
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct Jt65DecodeT {
    pub sync: c_float,
    pub snr: c_int,
    pub dt: c_float,
    pub freq: c_float,
    /// NUL-terminated. JT65 uses the legacy 72-bit layer, so only 22 bytes are
    /// ever filled.
    pub message: [u8; 38],
    /// Decode type: 1 = Reed-Solomon, 2 = deep search.
    pub ft: c_int,
    /// Deep-search confidence; 0 for a Reed-Solomon decode.
    pub qual: c_int,
}

impl Default for Jt65DecodeT {
    fn default() -> Self {
        Self {
            sync: 0.0,
            snr: 0,
            dt: 0.0,
            freq: 0.0,
            message: [0; 38],
            ft: 0,
            qual: 0,
        }
    }
}

/// One decode from [`ft2_decode_frame`]. Layout matches `ft2_decode_t` in
/// `libtempo.h` — the same 64 bytes as [`Ft8DecodeT`], NOT an alias: the last
/// two fields are `dtype`/`reserved` like [`Msk144DecodeT`]'s.
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct Ft2DecodeT {
    /// Always 0.0 — the FT2 output line carries no sync metric.
    pub sync: c_float,
    pub snr: c_int,
    /// Time offset, seconds (about -1.0 .. +1.0 across the scan range).
    pub dt: c_float,
    pub freq: c_float,
    pub message: [u8; 38],
    /// 0 = ordinary decode, 1..=4 = a-priori decode of AP type n.
    pub dtype: c_int,
    /// Unused, always 0.
    pub reserved: c_int,
}

/// One decode from [`msk144_decode_frame`]. Layout matches `msk144_decode_t` in
/// `libtempo.h` — the same 64 bytes as [`Ft8DecodeT`], NOT an alias: the last two
/// fields are `dtype`/`reserved` (int/int) where FT8 has `nap`/`qual`
/// (`int`/`float`).
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct Msk144DecodeT {
    /// Always 0.0 — mskrtd reports no sync metric.
    pub sync: c_float,
    pub snr: c_int,
    /// Time offset within the T/R period, seconds.
    pub dt: c_float,
    pub freq: c_float,
    pub message: [u8; 38],
    /// 0 = frame-averaged, 1 = `&` single-ping (mskspd), 2 = `^` long average.
    pub dtype: c_int,
    /// Unused, always 0.
    pub reserved: c_int,
}

impl Default for Ft2DecodeT {
    // Hand-written for the same [u8; 38] reason as every other decode record.
    fn default() -> Self {
        Self {
            sync: 0.0,
            snr: 0,
            dt: 0.0,
            freq: 0.0,
            message: [0; 38],
            dtype: 0,
            reserved: 0,
        }
    }
}

/// One JTTY receive update from [`jtty_take_updates`]. Layout matches
/// `jtty_update_t` in `libtempo.h` (120 bytes, 8-byte aligned, no padding).
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct JttyUpdateT {
    /// Stable across one message's growing updates.
    pub message_id: i64,
    /// The message's first frame, seconds on the caller's sample timeline
    /// (sample index / 12000).
    pub start_s: f64,
    /// Its latest frame, same timeline.
    pub latest_s: f64,
    /// Audio frequency, Hz.
    pub freq: c_float,
    /// 0 growing, 1 complete, 2 expired, 3 reception ended.
    pub terminal: c_int,
    /// SNR of the message's first frame, dB.
    pub snr: c_int,
    /// The text so far, NUL-filled.
    pub text: [u8; JTTY_UPDATE_TEXT],
}

impl Default for JttyUpdateT {
    // Hand-written: `[u8; 84]` has no `Default` impl.
    fn default() -> Self {
        Self {
            message_id: 0,
            start_s: 0.0,
            latest_s: 0.0,
            freq: 0.0,
            terminal: 0,
            snr: 0,
            text: [0; JTTY_UPDATE_TEXT],
        }
    }
}

/// One structured JTTY atom for [`jtty_encode_atoms`]: upstream's
/// `jtty_source_atom_c` (jtty_source_codec.f90:59-63), which WSJT-X's C++
/// mirrors as `Jtty::NativeAtomDescriptor`. `kind` is the atom kind (0 call,
/// 1 exchange number, 2 exchange location, 3 class + section, 5 control,
/// 6 grid); `text` holds up to 8 bytes and a NUL; `reserved` must be 0.
#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct JttySourceAtomC {
    pub kind: i8,
    pub subtype: i8,
    pub role: i8,
    pub reserved: i8,
    pub value: i32,
    pub text: [u8; 9],
}

impl Default for Msk144DecodeT {
    // Hand-written rather than derived: `[u8; 38]` has no `Default` impl (the std
    // blanket stops at 32), which is why every other decode record here does the
    // same.
    fn default() -> Self {
        Self {
            sync: 0.0,
            snr: 0,
            dt: 0.0,
            freq: 0.0,
            message: [0; 38],
            dtype: 0,
            reserved: 0,
        }
    }
}

/// One decode from [`q65_decode_frame`]. Layout matches `q65_decode_t` in
/// `libtempo.h` — the same 64 bytes as [`Ft8DecodeT`], but NOT an alias: Q65's last
/// two fields are `idec`/`nused` (both `int`), where FT8 has `nap`/`qual`
/// (`int`/`float`). Aliasing would silently reinterpret `nused` as a float.
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct Q65DecodeT {
    /// snr1: sync-curve correlation metric.
    pub sync: c_float,
    /// SNR estimate, dB in 2500 Hz.
    pub snr: c_int,
    /// Time offset in seconds.
    pub dt: c_float,
    pub freq: c_float,
    pub message: [u8; 38],
    /// Decode type: 0=q0, 1=q1, 2=q2, 3=q3 (full-AP list decode).
    pub idec: c_int,
    /// T/R periods averaged. Always 1 — the ABI pins `lclearave` so each frame
    /// decodes independently.
    pub nused: c_int,
}

impl Default for Q65DecodeT {
    fn default() -> Self {
        Self {
            sync: 0.0,
            snr: 0,
            dt: 0.0,
            freq: 0.0,
            message: [0; 38],
            idec: 0,
            nused: 0,
        }
    }
}

extern "C" {
    /// Encode a message into 99 quaternary channel symbols {0,1,2,3} (RV0).
    pub fn ft1_encode(
        msg: *const c_char,
        msg_len: c_int,
        itone_out: *mut c_int, // [FT1_NN]
        nsym_out: *mut c_int,
    );

    /// Encode a message into 99 channel symbols for IR-HARQ redundancy version
    /// `irv` (0/1/2). `irv=0` is byte-identical to [`ft1_encode`]; `irv=1/2`
    /// emit the punctured retransmission frames with RV-specific Costas sync.
    pub fn ft1_encode_rv(
        msg: *const c_char,
        msg_len: c_int,
        irv: c_int,
        itone_out: *mut c_int, // [FT1_NN]
        nsym_out: *mut c_int,
    );

    /// Generate the real-valued 4-CPM audio waveform from channel symbols.
    pub fn ft1_gen_wave(
        itone: *const c_int,
        nsym: c_int,
        nsps_num: c_int,
        nsps_den: c_int,
        fsample: c_float,
        f0: c_float,
        wave_out: *mut c_float,
        nwave_out: *mut c_int, // in: capacity, out: samples produced
    );

    /// Decode a received frame (real-time / single-candidate, dt0 = 0 path).
    pub fn ft1_decode_rt(
        wave: *const c_float, // [FT1_NMAX]
        f0: c_float,
        snr_est: c_float,
        message91_out: *mut i8, // [FT1_MSG91]
        ntype_out: *mut c_int,  // 1=turbo, 2=OSD, -1=failed
        nharderror_out: *mut c_int,
    );

    /// Unpack the 77 message bits back to readable text.
    pub fn ft1_unpack(
        bits77: *const i8, // [77]
        msg_out: *mut c_char,
        msg_cap: c_int,
        success: *mut c_int,
    );

    /// Full RX acquisition decode of a 4-second int16 frame: Costas sync
    /// candidate search across time + frequency, then turbo decode / OSD / AP /
    /// SIC / IR-HARQ. Returns the number of decodes written to `out` (>=0), or
    /// -1 on error.
    ///
    /// `frame_time_ms` is a monotonic millisecond timestamp for THIS frame (need
    /// not be wall-clock — only monotonic and consistent across frames). It keys
    /// cross-frame IR-HARQ slot matching + 30 s expiry; call [`ft1_harq_reset`]
    /// on band/QSO change. `out[i].rv` carries the detected redundancy version.
    pub fn ft1_decode_frame(
        iwave: *const i16, // [FT1_NMAX]
        nfa: c_int,
        nfb: c_int,
        ndepth: c_int,
        mycall: *const c_char,
        hiscall: *const c_char,
        nqso_progress: c_int,
        frame_time_ms: c_int,
        out: *mut Ft1DecodeT,
        max_out: c_int,
    ) -> c_int;

    /// Clear all IR-HARQ soft-combining buffers. Call on band change, QSO
    /// change, or intentional QSY so a new exchange does not combine with stale
    /// RV frames. (Buffers otherwise persist across frames and self-expire
    /// after 30 s.)
    pub fn ft1_harq_reset();

    /// Decode one slot and return how many candidates went to the fading search. For tests.
    pub fn ft1_fading_tries(iwave: *const i16, nfa: c_int, nfb: c_int, ndepth: c_int) -> c_int;

    // ---- DX1: non-coherent M-FSK robust tier --------------------------------

    /// DX1 transmit-waveform length in samples (chirp sync + 58 8-FSK symbols).
    pub fn dx1_frame_len() -> c_int;

    /// DX1 receive capture-window length in samples (a full 15 s T/R slot).
    pub fn dx1_capture_len() -> c_int;

    /// Encode a message into a DX1 audio waveform. `wave_out` must hold at least
    /// `dx1_frame_len()` samples. Returns samples written (> 0), or -1 on error.
    pub fn dx1_encode_wave(
        msg: *const c_char,
        msg_len: c_int,
        f0: c_float,
        fsample: c_float,
        wave_out: *mut c_float,
        max_out: c_int,
    ) -> c_int;

    /// Non-coherently decode a DX1 capture window at carrier `f0`: chirp sync
    /// (searching sample offsets `idt_lo..idt_hi`) -> per-symbol FFT energies ->
    /// soft LDPC. Writes the message text + SNR/sync metrics. Returns the hard-
    /// error count (< 0 = decode/CRC failed).
    pub fn dx1_decode_buf(
        wave: *const c_float,
        nwave: c_int,
        f0: c_float,
        fsample: c_float,
        idt_lo: c_int,
        idt_hi: c_int,
        msg_out: *mut c_char,
        msg_cap: c_int,
        snr_out: *mut c_float,
        sync_out: *mut c_float,
    ) -> c_int;

    /// Decode EVERY DX1 signal in the audio passband in one slot (full-band
    /// acquisition, like [`ft1_decode_frame`] for FT1): a coarse chirp-
    /// correlation carrier scan over `f_lo..f_hi` -> peak-pick -> full decode
    /// per survivor (CRC-14 gated). Writes up to `min(found, max_out)` entries
    /// into `out`; returns the number of decodes (>= 0). NOT thread-safe.
    pub fn dx1_decode_band(
        wave: *const c_float,
        nwave: c_int,
        f_lo: c_float,
        f_hi: c_float,
        fsample: c_float,
        out: *mut Dx1DecodeT,
        max_out: c_int,
    ) -> c_int;

    // ---- FT8: native decode of the standard WSJT-X FT8 mode (15 s T/R) -------

    /// Encode a message into 79 FT8 channel tones {0..7}. `nsym_out` = 79 on
    /// success, or -1 on a bad message.
    pub fn ft8_encode(
        msg: *const c_char,
        msg_len: c_int,
        itone_out: *mut c_int, // [FT8_NN]
        nsym_out: *mut c_int,
    );

    /// Generate the real FT8 audio waveform (Gaussian BT=2.0) from tones.
    /// `nwave_out` is capacity in / samples produced out (`nsym*1920`), or -1.
    pub fn ft8_gen_wave(
        itone: *const c_int,
        nsym: c_int,
        fsample: c_float,
        f0: c_float,
        wave_out: *mut c_float,
        nwave_out: *mut c_int,
    );

    /// Decode every FT8 signal in a 180000-sample int16 frame: `ft8apset` ->
    /// `sync8` candidate search -> `ft8b` (with internal multi-pass subtraction),
    /// then the a7 cross-cycle replay (WSJT-X iaptype=7) on the authoritative
    /// pass. Returns decodes written (>=0) or -1. NOT thread-safe.
    pub fn ft8_decode_frame(
        iwave: *const i16, // [FT8_NMAX]
        nfa: c_int,
        nfb: c_int,
        ndepth: c_int,
        mycall: *const c_char,
        hiscall: *const c_char,
        nqso_progress: c_int,
        nfqso: c_int, // QSO/RX freq (Hz); deep AP + sync center; 0/oob ⇒ band mid
        // TX freq (Hz) — WSJT-X nftx (mainwindow.cpp:3722); the SECOND deep-AP
        // window (ft8b.f90:305 needs a candidate outside BOTH to skip it).
        // 0/oob ⇒ nfqso, i.e. one window, which is right when RX/TX aren't split.
        nftx: c_int,
        // Half-symbol count for this pass — WSJT-X nzhsym (mainwindow.cpp:1877-1879).
        // 50 = full frame; 41 = the early partial pass (syncmin 2.0, AP passes off).
        // Never changes how much audio is read. Anything but 41 ⇒ 50.
        nzhsym: c_int,
        nutc: c_int,     // a7 slot key: slot UTC seconds-of-day (slot*15); see libtempo.h
        la7final: c_int, // 1 = authoritative pass (a7 save + replay); 0 = early pass
        lft8apon: c_int, // nonzero = AP on (WSJT-X "Enable AP"); 0 also skips the a7 replay
        lapcqonly: c_int, // nonzero = AP restricted to the CQ hypothesis (iaptype 1)
        // nonzero = a Special Operating Activity is on (Contest mode, or a Hound): rover (`/R`)
        // and `TU; ` decodes are kept. 0 drops them, as WSJT-X does with no activity
        // (`ft8b.f90:452-455`).
        lactivity: c_int,
        out: *mut Ft8DecodeT,
        max_out: c_int,
    ) -> c_int;

    /// [`ft8_decode_frame`], handing each decode to `cb` the moment the pass accepts it, and
    /// asking `cb` (with a null record) after every sync candidate whether to stop there — see
    /// [`DecodeCallback`]. A `None` callback is exactly [`ft8_decode_frame`].
    pub fn ft8_decode_frame_cb(
        iwave: *const i16, // [FT8_NMAX]
        nfa: c_int,
        nfb: c_int,
        ndepth: c_int,
        mycall: *const c_char,
        hiscall: *const c_char,
        nqso_progress: c_int,
        nfqso: c_int,
        nftx: c_int,
        nzhsym: c_int,
        nutc: c_int,
        la7final: c_int,
        lft8apon: c_int,
        lapcqonly: c_int,
        lactivity: c_int,
        out: *mut Ft8DecodeT,
        max_out: c_int,
        cb: Option<DecodeCallback>,
        user: *mut c_void,
    ) -> c_int;

    /// [`ft8_decode_frame_cb`] plus WSJT-X's carry between the passes of one period: `subs`
    /// (null, or `max_out` records) receives each decode's [`Ft8SubT`]; with 1..=200 `nearly`
    /// early decodes and `early`, `early_subs`, `resid` non-null, the full pass (nzhsym 50,
    /// depth >= 2) starts from `resid` over the first 47 x 3456 samples, subtracts the early
    /// decodes not yet subtracted and dedupes against them without handing them to `cb`
    /// (`ft8_decode.f90:121`, `:152-162`); the early records open `out`. Anything else is
    /// [`ft8_decode_frame_cb`]. The caller must carry only a residual made from the same first
    /// 47 x 3456 samples as `iwave`.
    pub fn ft8_decode_frame_dp(
        iwave: *const i16, // [FT8_NMAX]
        nfa: c_int,
        nfb: c_int,
        ndepth: c_int,
        mycall: *const c_char,
        hiscall: *const c_char,
        nqso_progress: c_int,
        nfqso: c_int,
        nftx: c_int,
        nzhsym: c_int,
        nutc: c_int,
        la7final: c_int,
        lft8apon: c_int,
        lapcqonly: c_int,
        lactivity: c_int,
        out: *mut Ft8DecodeT,
        max_out: c_int,
        cb: Option<DecodeCallback>,
        user: *mut c_void,
        subs: *mut Ft8SubT,
        nearly: c_int,
        early: *const Ft8DecodeT,
        early_subs: *const Ft8SubT,
        resid: *const c_float, // [FT8_NMAX]
    ) -> c_int;

    /// WSJT-X's FT8 47 step (`ft8_decode.f90:124-149`): from the first 47 x 3456 samples of
    /// `iwave` (the rest taken as zero), subtract each early decode with dt < 0.396 s
    /// (DT-refined at depth 3), set its `done`, and write the residual to `resid`. `cb` (may be
    /// `None`) is asked with a null record after each early decode; nonzero stops there (the
    /// 14.3 s bail-out). Returns the decodes reached, or -1 when `nearly` is not 1..=200.
    pub fn ft8_subtract_early(
        iwave: *const i16, // [FT8_NMAX]
        ndepth: c_int,
        nearly: c_int,
        early_subs: *mut Ft8SubT,
        resid: *mut c_float, // [FT8_NMAX]
        cb: Option<DecodeCallback>,
        user: *mut c_void,
    ) -> c_int;

    /// Clear the FT8 a7 cross-cycle decode table (prior-slot call pairs + slot
    /// tracker). Call on band/QSO change so stale prior-cycle pairs are not
    /// replayed as AP hypotheses. Mirrors [`ft1_harq_reset`].
    pub fn ft8_a7_reset();

    /// How many decodes the slot decoded last has saved into the a7 table. Read only.
    pub fn ft8_a7_saved() -> c_int;

    // ---- FT4: native decode of the standard WSJT-X FT4 mode (7.5 s T/R) ------

    /// Encode a message into 103 FT4 channel tones {0..3}. `nsym_out` = 103, or -1.
    pub fn ft4_encode(
        msg: *const c_char,
        msg_len: c_int,
        itone_out: *mut c_int, // [FT4_NN]
        nsym_out: *mut c_int,
    );

    /// Generate the full-length real FT4 audio frame (`FT4_NMAX` samples) from
    /// tones, exactly as `ft4sim` does. `nwave_out` is capacity in / `FT4_NMAX`
    /// out, or -1.
    pub fn ft4_gen_wave(
        itone: *const c_int,
        nsym: c_int,
        fsample: c_float,
        f0: c_float,
        wave_out: *mut c_float,
        nwave_out: *mut c_int,
    );

    /// Decode every FT4 signal in a 72576-sample int16 frame via the OO
    /// `ft4_decoder` (getcandidates4 -> sync4d -> get_ft4_bitmetrics ->
    /// decode174_91 -> subtract). Returns decodes written (>=0) or -1.
    pub fn ft4_decode_frame(
        iwave: *const i16, // [FT4_NMAX]
        nfa: c_int,
        nfb: c_int,
        ndepth: c_int,
        mycall: *const c_char,
        hiscall: *const c_char,
        nqso_progress: c_int,
        nfqso: c_int,     // QSO/RX freq (Hz); deep AP center; 0/oob ⇒ band mid
        lapcqonly: c_int, // nonzero = AP restricted to CQ (no AP on/off exists for FT4)
        out: *mut Ft4DecodeT,
        max_out: c_int,
    ) -> c_int;

    /// [`ft4_decode_frame`], handing each decode to `cb` the moment the decoder finds it. Never
    /// called with a null record; its answer is ignored. A `None` callback is exactly
    /// [`ft4_decode_frame`].
    pub fn ft4_decode_frame_cb(
        iwave: *const i16, // [FT4_NMAX]
        nfa: c_int,
        nfb: c_int,
        ndepth: c_int,
        mycall: *const c_char,
        hiscall: *const c_char,
        nqso_progress: c_int,
        nfqso: c_int,
        lapcqonly: c_int,
        out: *mut Ft4DecodeT,
        max_out: c_int,
        cb: Option<DecodeCallback>,
        user: *mut c_void,
    ) -> c_int;

    /// The JTDX-style FT4 decoder (JTDX 2.2.159's, `ft4jtdx_cabi.f90`) over the same frame, with
    /// ft8var's record and callback: an `Ft4DecodeT`'s fields then `unchecked`, set on a decode
    /// Nexus will not act on by itself (a low-quality OSD decode). Call it on the thread every
    /// ft8var call runs on (its checks keep large arrays on the stack). `stophint` nonzero restricts AP
    /// to the CQ hypothesis; `swl` nonzero is JTDX's SWL mode (a wider DT search window).
    /// Returns the number of decodes found, which may exceed `max_out`
    /// (`out` holds the first `max_out`). It carries one value from period to period, the
    /// running average DT its search is centred on; [`ft4_jtdx_reset`] clears it.
    pub fn ft4_jtdx_decode_frame_cb(
        iwave: *const i16, // [FT4_NMAX]
        nfa: c_int,
        nfb: c_int,
        ndepth: c_int,
        mycall: *const c_char,
        hiscall: *const c_char,
        nqso_progress: c_int,
        nfqso: c_int,
        stophint: c_int,
        swl: c_int,
        out: *mut Ft8VarDecodeT,
        max_out: c_int,
        cb: Option<Ft8VarDecodeCallback>,
        user: *mut c_void,
    ) -> c_int;

    /// What JTDX does on a mode change: the JTDX-style FT4 decoder's running average DT starts
    /// again from 0.
    pub fn ft4_jtdx_reset();

    /// Encode a message into the 160 FST4 channel symbols (values 0..3).
    ///
    /// `iwspr`: 0 = FST4 (77-bit QSO message, LDPC(240,101)), 1 = FST4W (50-bit
    /// beacon, LDPC(240,74)). Returns `FST4_NN`, or -1 if the message will not pack.
    ///
    /// ⭐ `iwspr` selects the CODE, not just the message shape — both produce 160
    /// symbols, so a wrong value transmits a well-formed frame the other side's
    /// decoder cannot read.
    pub fn fst4_encode_msg(
        msg: *const c_char,
        msg_len: c_int,
        iwspr: c_int,
        itone_out: *mut c_int, // [FST4_NN]
    ) -> c_int;

    /// FST4 channel symbols → real audio at `fsample`, nominal carrier `f0`.
    ///
    /// `hmod` is upstream's tone-spacing multiplier (1 | 2 | 4). Returns samples
    /// produced (`160 * nsps`), or -1 on refusal. `fsample` must be 12000: `nsps`
    /// comes from the 12 kHz table, so any other rate is refused.
    ///
    /// Unlike Q65's plain MFSK this is GFSK-shaped (BT=2.0) with raised-cosine
    /// ramps, via upstream's own `gen_fst4wave`. `f0` is where the signal is
    /// REPORTED — the ABI applies the 1.5-tone offset that upstream's callers do.
    pub fn fst4_gen_wave(
        itone: *const c_int,
        nsym: c_int,
        ntrperiod: c_int, // 15 | 30 | 60 | 120 | 300 | 900 | 1800
        hmod: c_int,      // 1 | 2 | 4
        fsample: c_float,
        f0: c_float,
        wave_out: *mut c_float,
        nwave_cap: c_int,
    ) -> c_int;

    /// Decode every FST4 or FST4W signal in one T/R period of `ntrperiod * 12000`
    /// samples.
    pub fn fst4_decode_frame(
        iwave: *const i16, // [ntrperiod * 12000] — see `fst4_nmax`
        ntrperiod: c_int,  // 15|30|60|120|300|900|1800; anything else ⇒ -1
        iwspr: c_int,      // 0 = FST4 (QSO), 1 = FST4W (beacon); else ⇒ -1
        nfa: c_int,
        nfb: c_int,
        ndepth: c_int,
        mycall: *const c_char,
        hiscall: *const c_char,
        nqso_progress: c_int,
        nfqso: c_int, // QSO/RX freq (Hz); deep AP center; 0/oob ⇒ band mid
        out: *mut Fst4DecodeT,
        max_out: c_int,
    ) -> c_int;

    /// Decode every Q65 signal in a 360000-sample (30 s) frame.
    ///
    /// Takes `hisgrid` as well as the two callsigns: Q65's AP layer builds its
    /// candidate list from the grid too (`q65_set_list`), which FT8/FT4/FST4 do not.
    pub fn q65_decode_frame(
        iwave: *const i16, // [ntrperiod * 12000] — see `q65_nmax`
        ntrperiod: c_int,  // 15 | 30 | 60 | 120 | 300; anything else ⇒ -1
        nsubmode: c_int,   // 0..=4 for A..E; anything else ⇒ -1
        nfa: c_int,
        nfb: c_int,
        ndepth: c_int,
        mycall: *const c_char,
        hiscall: *const c_char,
        hisgrid: *const c_char,
        nqso_progress: c_int,
        nfqso: c_int,      // QSO/RX freq (Hz); deep AP center; 0/oob ⇒ band mid
        ntol: c_int, // F Tol (Hz) either side of nfqso, with the message list; 0 ⇒ 20, no list
        emedelay: c_float, // "Decode after EME delay": 2.5 on, 0 off
        out: *mut Q65DecodeT,
        max_out: c_int,
    ) -> c_int;

    /// Encode a message into the 85 Q65 channel symbols.
    ///
    /// Returns `Q65_NN` (85), or -1 when the message will not pack.
    ///
    /// ⭐ NOT `q65_encode` — that symbol belongs to upstream's qracodes codeword
    /// API (`q65.h:65`) and is already linked in. Period and submode are absent on
    /// purpose: neither changes the symbol VALUES, only their duration and spacing,
    /// which is [`q65_gen_wave`]'s job. Upstream splits it identically.
    pub fn q65_encode_msg(
        msg: *const c_char,
        msg_len: c_int,
        itone_out: *mut c_int, // [Q65_NN]
    ) -> c_int;

    /// Q65 channel symbols → real audio at `fsample`, carrier `f0`.
    ///
    /// Returns samples produced (`85 * nsps` for the period), or -1 if the period
    /// or submode is unsupported or the buffer is too small.
    ///
    /// ⭐ `nsubmode` genuinely matters: tone spacing is `(12000/nsps) << nsubmode`.
    /// See the Fortran for why the obvious reading of WSJT-X's source gets this
    /// wrong (its 48 kHz preview path is submode-A regardless of the selection).
    pub fn q65_gen_wave(
        itone: *const c_int,
        nsym: c_int,
        ntrperiod: c_int, // 15 | 30 | 60 | 120 | 300
        nsubmode: c_int,  // 0..=4 for A..E
        fsample: c_float,
        f0: c_float,
        wave_out: *mut c_float,
        nwave_cap: c_int,
    ) -> c_int;

    /// Decode every MSK144 signal in one T/R period.
    ///
    /// DECODE ONLY — receive-only; see `Capabilities.tx` and `modes::tx_mode`.
    ///
    /// ⭐ `nutc` MUST differ between periods. mskrtd's duplicate suppressor resets
    /// only when it changes, so a constant silently drops any message heard again
    /// in a later period.
    /// Encode a message into MSK144 channel symbols (BITS — 0 or 1).
    ///
    /// Returns 144 for a full frame, **40 for an MSK40 shorthand**, or -1 on
    /// failure. A caller that assumes 144 would transmit 104 symbols of whatever
    /// was in the buffer.
    pub fn msk144_encode_msg(
        msg: *const c_char,
        msg_len: c_int,
        itone_out: *mut c_int, // [MSK144_NN]
    ) -> c_int;

    pub fn msk144_decode_frame(
        iwave: *const i16, // [ntrperiod * 12000] — see `msk144_nmax`
        ntrperiod: c_int,  // 5 | 10 | 15 | 30; anything else ⇒ -1
        nutc: c_int,       // per-period label; MUST differ between periods
        nfa: c_int,
        nfb: c_int,
        ndepth: c_int,
        mycall: *const c_char,
        hiscall: *const c_char,
        nfqso: c_int,
        ntol: c_int, // F Tol, Hz: 20..=500; anything else ⇒ WSJT-X's default 50
        out: *mut Msk144DecodeT,
        max_out: c_int,
    ) -> c_int;

    /// Decode every FT2 signal in one [`FT2_NMAX`]-sample (3.75 s) window.
    ///
    /// Returns the number of decodes (>= 0). NOT thread-safe — hold
    /// [`MODEM_LOCK`].
    pub fn ft2_decode_frame(
        iwave: *const i16, // [FT2_NMAX] — always the full window
        nfa: c_int,
        nfb: c_int,
        ndepth: c_int, // 1..=3; <=0 ⇒ 3
        mycall: *const c_char,
        hiscall: *const c_char,
        nfqso: c_int,
        out: *mut Ft2DecodeT,
        max_out: c_int,
    ) -> c_int;

    /// Encode a message into the [`FT2_NN`] FT2 channel tones (0..=3).
    ///
    /// Returns [`FT2_NN`], or -1 if the message will not pack.
    pub fn ft2_encode_msg(
        msg: *const c_char,
        msg_len: c_int,
        itone_out: *mut c_int, // [FT2_NN]
    ) -> c_int;

    /// FT2 channel tones -> real audio at 12 kHz. Writes [`FT2_NWAVE`] samples
    /// (the generator appends the ramp symbols itself). `nsym` must be
    /// [`FT2_NN`]; `nwave_cap` must be >= [`FT2_NWAVE`].
    ///
    /// Returns [`FT2_NWAVE`], or -1 on refusal.
    pub fn ft2_gen_wave(
        itone: *const c_int, // [FT2_NN]
        nsym: c_int,
        f0: c_float,
        wave_out: *mut c_float, // [nwave_cap]
        nwave_cap: c_int,
    ) -> c_int;

    /// Encode JTTY message text (at most [`JTTY_TEXT_LEN`] bytes) into channel
    /// tones, with exchange `profile` 0 unknown, 1 Field Day, 2 RTTY Roundup.
    /// `is_final` 1 sets end-of-message on the last frame, as a whole message
    /// does; 0 leaves it clear, for a segment of text still being typed
    /// (anything else is refused). `sent` (capacity >= [`JTTY_TEXT_LEN`] + 1)
    /// receives the normalised text, NUL-terminated.
    ///
    /// Returns the tone count (whole frames of [`JTTY_FRAME_SYMBOLS`]), 0 for an
    /// empty message, [`JTTY_ERR_ARGS`] or [`JTTY_ERR_ENCODE`]. NOT thread-safe —
    /// hold [`MODEM_LOCK`].
    pub fn jtty_encode_text(
        msg: *const c_char,
        msg_len: c_int,
        profile: c_int,
        is_final: c_int,
        itone_out: *mut c_int, // [max_tones]
        max_tones: c_int,
        sent: *mut c_char, // [sent_cap]
        sent_cap: c_int,
    ) -> c_int;

    /// Encode 1..=16 structured atoms, one frame each. `status` receives
    /// upstream's verdict: 0 ok, 1 invalid descriptor, 2 unknown section.
    ///
    /// Returns the tone count, 0 when the atoms are refused, or
    /// [`JTTY_ERR_ARGS`] when `max_tones` is too small. Hold [`MODEM_LOCK`].
    pub fn jtty_encode_atoms(
        atoms: *const JttySourceAtomC, // [natoms]
        natoms: c_int,
        itone_out: *mut c_int, // [max_tones]
        max_tones: c_int,
        status: *mut c_int,
    ) -> c_int;

    /// Pack JTTY message text into one 34-bit source word per frame: the frames
    /// [`jtty_encode_text`] sends, before the CRC and the code. Source bit 1 is
    /// the most significant of the 34, bit 33 is reserved and bit 34 is
    /// end-of-message, set on the last frame when `is_final` is 1 (0 leaves it
    /// clear; anything else is refused). `msg`, `profile` and `sent` are as for
    /// [`jtty_encode_text`].
    ///
    /// Returns the frame count, 0 for an empty message, [`JTTY_ERR_ARGS`] or
    /// [`JTTY_ERR_ENCODE`]. Hold [`MODEM_LOCK`].
    pub fn jtty_pack_text(
        msg: *const c_char,
        msg_len: c_int,
        profile: c_int,
        is_final: c_int,
        frames_out: *mut i64, // [max_frames]
        max_frames: c_int,
        sent: *mut c_char, // [sent_cap]
        sent_cap: c_int,
    ) -> c_int;

    /// Render 1..=16 source words as the receiver shows the message
    /// (`text_cap` >= [`JTTY_TEXT_LEN`] + 1, NUL-terminated), leaving out any
    /// word the receiver would discard. `eom` is 1 when every word is valid and
    /// the last carries end-of-message.
    ///
    /// Returns 0 when every word is valid, 1 when one or more are not, or
    /// [`JTTY_ERR_ARGS`] for a refused count, word or capacity. Hold
    /// [`MODEM_LOCK`].
    pub fn jtty_unpack_frames(
        frames: *const i64, // [nframes]
        nframes: c_int,
        text_out: *mut c_char, // [text_cap]
        text_cap: c_int,
        eom: *mut c_int,
    ) -> c_int;

    /// JTTY channel tones -> real audio at 12 kHz, amplitude 1:
    /// `nsym * JTTY_NSPS` samples. `nsym` must be whole frames, up to
    /// [`JTTY_MAX_TONES`]; every tone 0..=3.
    ///
    /// Returns the sample count, or [`JTTY_ERR_ARGS`]. Hold [`MODEM_LOCK`].
    pub fn jtty_gen_wave(
        itone: *const c_int, // [nsym]
        nsym: c_int,
        f0: c_float,
        wave_out: *mut c_float, // [nwave_cap]
        nwave_cap: c_int,
    ) -> c_int;

    /// Drain up to `max_out` pending updates of a receive handle. Returns the
    /// records written. Hold [`MODEM_LOCK`].
    pub fn jtty_take_updates(handle: c_int, out: *mut JttyUpdateT, max_out: c_int) -> c_int;

    /// Upstream's receive API (jtty_receive_context.f90), used as it is.
    ///
    /// A free receive context (1..=8), or 0 when all eight are taken.
    pub fn jtty_rx_create() -> c_int;
    /// Free a context. An invalid handle is ignored.
    pub fn jtty_rx_destroy(handle: c_int);
    /// Start a reception (ending any running one). `nsps` must be 240, 320, 384
    /// or 480, else the context is left stopped. The first search falls on the
    /// quarter-frame grid from `grid_origin`, at or after `first_search`.
    pub fn jtty_rx_begin(
        handle: c_int,
        session_id: i64,
        grid_origin: i64,
        first_search: i64,
        nsps: c_int,
    );
    /// Run up to `max_steps` quarter-frame searches over `pcm[0..count]`, whose
    /// first element is sample `first_sample`, never reading at or past
    /// `stop_sample`. Returns the steps run (0: not enough audio yet), -1 for an
    /// invalid or stopped handle, -2 when the audio does not reach back to
    /// [`jtty_rx_next_required_sample`].
    pub fn jtty_rx_process(
        handle: c_int,
        pcm: *const i16, // [count]
        count: c_int,
        first_sample: i64,
        stop_sample: i64,
        max_steps: c_int,
        nfa: c_int,
        nfb: c_int,
        f0: c_float,
        ftol: c_float,
    ) -> c_int;
    /// The earliest sample the next [`jtty_rx_process`] may need (-1: invalid).
    pub fn jtty_rx_next_required_sample(handle: c_int) -> i64;
    /// Where the next forward search starts (-1: invalid).
    pub fn jtty_rx_next_search_sample(handle: c_int) -> i64;
    /// End a reception: every message still being assembled is queued with the
    /// terminal `reason` (2 expired, anything else 3 reception ended).
    pub fn jtty_rx_end(handle: c_int, reason: c_int);

    /// Decode every JT65 signal in one 60 s T/R period.
    ///
    /// DECODE ONLY — receive-only; see `Capabilities.tx` and `modes::tx_mode`.
    ///
    /// `iwave` must hold [`JT65_NMAX`] samples even though only [`JT65_NPTS`] is
    /// read: the underlying dummy is explicit-shape.
    /// Encode a message into the 126 JT65 channel symbols.
    ///
    /// Returns 126, or -1 if the message will not pack.
    ///
    /// ⭐ `msg` is at most **22 characters** — JT65 predates 77-bit and uses the
    /// legacy `packjt` layer, not `packjt77`'s 37.
    ///
    /// ⭐ Tone values are 0 (sync) or 2..=65 (data). The +2 offset on data symbols
    /// is part of the wire format, not an off-by-two.
    pub fn jt65_encode_msg(
        msg: *const c_char,
        msg_len: c_int,
        itone_out: *mut c_int, // [JT65_NN]
    ) -> c_int;

    pub fn jt65_decode_frame(
        iwave: *const i16, // [JT65_NMAX] — the full 60 s
        nsubmode: c_int,   // 0 | 1 | 2 for A/B/C; anything else ⇒ -1
        nfa: c_int,
        nfb: c_int,
        ndepth: c_int,
        mycall: *const c_char,
        hiscall: *const c_char,
        hisgrid: *const c_char,
        nfqso: c_int,
        nvhf: c_int,    // 1 = WSJT-X's VHF way, 0 = the ordinary way
        ntol: c_int,    // nvhf only: F Tol (Hz) either side of nfqso
        minsync: c_int, // nvhf only: Sync threshold (dB)
        out: *mut Jt65DecodeT,
        max_out: c_int,
    ) -> c_int;

    /// Decode every WSPR signal in one 2-minute reception interval.
    ///
    /// DECODE ONLY — receive-only; see `Capabilities.tx` and `modes::tx_mode`.
    ///
    /// ⭐ Serialize. This plans three FFTW transforms per call, and the FFTW
    /// PLANNER is not thread-safe; the safe wrapper holds `MODEM_LOCK`.
    /// Encode `"CALL GRID DBM"` into the 162 WSPR channel symbols (values 0..3).
    ///
    /// Returns 162, or -1 if the message will not encode. Thin shim over upstream's
    /// `get_wspr_channel_symbols` — see `libtempo/wspr_cabi.c`.
    ///
    /// ⭐ There is no matching `wspr_gen_wave`: upstream has no library-shaped WSPR
    /// waveform generator (wsprsim builds I/Q for its own noise model). The
    /// waveform is plain continuous-phase 4-FSK and is synthesised in the `wspr`
    /// crate, where it is testable.
    pub fn wspr_encode_msg(
        msg: *const c_char,
        symbols_out: *mut u8, // [162]
    ) -> c_int;

    pub fn wspr_decode_core(
        iwave: *const i16, // [WSPR_NMAX]; short is zero-padded
        nsamples: std::os::raw::c_long,
        dialfreq: f64, // rig dial, MHz — reported freq is dial + offset
        quickmode: c_int,
        npasses: c_int,
        subtraction: c_int,
        more_candidates: c_int,
        stackdecoder: c_int,
        out: *mut WsprDecodeT,
        max_out: c_int,
    ) -> c_int;

    // ---- Per-chain decoder context (see `DecoderCtx`) ------------------------

    /// Bytes one per-chain decoder context needs. Sized by the library from its
    /// OWN declarations, so a vendor refresh that resizes a modem table cannot
    /// silently desync the buffer length here.
    pub fn tempo_ctx_size() -> usize;

    /// Write the modem's LOAD-TIME state into `ptr` (`tempo_ctx_size()` bytes).
    /// A fresh context is NOT a zeroed one — `ihash22` starts at -1, the callsign
    /// tables start space-filled — so this, not `memset`, is how one is made.
    /// Touches only the caller's buffer; no modem state, no lock needed.
    pub fn tempo_ctx_reset(ptr: *mut c_void);

    /// Copy the live modem statics OUT into `ptr`. Caller must hold [`MODEM_LOCK`].
    pub fn tempo_ctx_save(ptr: *mut c_void);

    /// Copy `ptr` IN over the live modem statics. Caller must hold [`MODEM_LOCK`].
    pub fn tempo_ctx_restore(ptr: *mut c_void);
}

/// One radio chain's private copy of the modem's process-global decode state.
///
/// Every statically-allocated Fortran symbol in `libtempo` is shared between
/// chains. Chain A's a7 replay table / IR-HARQ slot pool / callsign hash table /
/// cached wideband spectrum, consumed by chain B, does not crash — it yields a
/// CRC-valid, syntactically perfect, WRONG decode, logged and uploaded and
/// indistinguishable afterwards from a real QSO. Giving each chain a context and
/// swapping it around the decode is what makes two radios in one process safe.
///
/// Which symbols are in here is decided by `libtempo/modem-state-manifest.toml`
/// (the class-1 rows) and implemented in `libtempo/ft8_cabi.f90`; this type only
/// owns the bytes.
pub struct DecoderCtx {
    /// Opaque context storage. `u64`, not `u8`: the Fortran side maps a derived
    /// type containing `REAL`/`COMPLEX`/`INTEGER` onto this pointer, and a
    /// `Vec<u8>` allocation carries only a 1-byte alignment guarantee.
    buf: Vec<u64>,
    /// Byte length the library asked for (`buf` is rounded up to whole `u64`s).
    len: usize,
}

impl DecoderCtx {
    /// Allocate a fresh context holding the modem's load-time state.
    pub fn new() -> Self {
        let len = unsafe { tempo_ctx_size() };
        let mut ctx = Self {
            buf: vec![0u64; len.div_ceil(8)],
            len,
        };
        // Fills the caller's buffer only — no modem state is read or written.
        unsafe { tempo_ctx_reset(ctx.as_ptr()) };
        ctx
    }

    /// The context's raw bytes, for tests that need to assert on its CONTENT — chiefly that a
    /// fresh context carries the modem's load-time image rather than the zeroed allocation.
    pub fn as_bytes(&self) -> &[u8] {
        // Safe: `buf` is u64-backed and at least `len` bytes; we expose exactly `len`.
        unsafe { std::slice::from_raw_parts(self.buf.as_ptr() as *const u8, self.len) }
    }

    /// Context size in bytes, as the library reported it.
    pub fn len(&self) -> usize {
        self.len
    }

    /// Always false — a context is never empty. (Present for `clippy::len_without_is_empty`.)
    pub fn is_empty(&self) -> bool {
        false
    }

    fn as_ptr(&mut self) -> *mut c_void {
        self.buf.as_mut_ptr().cast()
    }

    /// Install this context in the modem, run `f`, and capture the resulting
    /// state back into this context.
    ///
    /// The caller MUST already hold the one lock that serializes modem FFI calls
    /// for the whole of this call. A decode landing between the restore and the
    /// save would be decoded against this chain's state and then have ITS state
    /// captured here — exactly the corruption the context exists to prevent.
    ///
    /// If `f` panics the save is skipped, so the modem keeps whatever partial
    /// state the panic left. That is deliberate: a panic inside the decoder means
    /// the process is already unsound, and unwinding through the FFI to "tidy up"
    /// would write half-decoded state into the chain's context.
    pub fn scoped<R>(&mut self, f: impl FnOnce() -> R) -> R {
        let p = self.as_ptr();
        unsafe { tempo_ctx_restore(p) };
        let out = f();
        unsafe { tempo_ctx_save(p) };
        out
    }
}

impl Default for DecoderCtx {
    fn default() -> Self {
        Self::new()
    }
}

impl std::fmt::Debug for DecoderCtx {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DecoderCtx")
            .field("len", &self.len)
            .finish()
    }
}

/// Everything one [`ft8var_decode_frame`] takes besides the audio: `ft8var_params_t` in
/// `libtempo.h` and `libtempo/ft8var_cabi.f90`, field for field. Logical fields are 0/1; the
/// callsign fields are blank-padded, not NUL-terminated. The comments name WSJT-X's
/// `dec_data.params` field each one is.
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct Ft8VarParams {
    /// Samples decoded = `nzhsym * 3456` (WSJT-X's full pass: 49).
    pub nzhsym: c_int,
    /// Period start, hhmmss (`nutc`).
    pub nutc: c_int,
    /// Search band, Hz.
    pub nfa: c_int,
    pub nfb: c_int,
    /// RX frequency, Hz (`nfqso`).
    pub nfqso: c_int,
    /// TX frequency, Hz (`nftx`).
    pub nftx: c_int,
    /// `nQSOProgress`.
    pub nqso_progress: c_int,
    /// AP window, Hz (`napwid`).
    pub napwid: c_int,
    /// Threads: 0 = auto, 1..=12 (`nmt`).
    pub nmt: c_int,
    /// Decoding cycles 1..=3 (`nft8cycles`).
    pub nft8cycles: c_int,
    /// QSO RX-frequency sensitivity 1..=3 (`nft8rxfsens`).
    pub nft8rxfsens: c_int,
    /// Candidate thinning, percent; 100 keeps all (`ncandthin`).
    pub ncandthin: c_int,
    /// DT centre, 1/100 s (`ndtcenter`; WSJT-X always 0).
    pub ndtcenter: c_int,
    /// 0 keeps the hint decoders on (`nstophint`; WSJT-X always 0).
    pub nstophint: c_int,
    /// `ncontest`: 0, or 7 as a Hound.
    pub ncontest: c_int,
    pub lft8lowth: c_int,
    pub lft8subpass: c_int,
    pub lft8apon: c_int,
    pub lhideft8dupes: c_int,
    pub lmycallstd: c_int,
    pub lhiscallstd: c_int,
    pub lhound: c_int,
    pub lcommonft8b: c_int,
    pub lenabledxcsearch: c_int,
    pub lwidedxcsearch: c_int,
    pub ltxing: c_int,
    pub lapmyc: c_int,
    pub nlasttx: c_int,
    pub lskiptx1: c_int,
    pub lmultinst: c_int,
    /// JTDX's SWL mode (Nexus; 0 = as WSJT-X).
    pub lswl: c_int,
    pub nreserved: [c_int; 10],
    pub mycall: [u8; 12],
    pub hiscall: [u8; 12],
    pub mybcall: [u8; 12],
    pub hisbcall: [u8; 12],
    pub hisgrid: [u8; 6],
    pub pad: [u8; 2],
}

impl Default for Ft8VarParams {
    fn default() -> Self {
        Self {
            nzhsym: 0,
            nutc: 0,
            nfa: 0,
            nfb: 0,
            nfqso: 0,
            nftx: 0,
            nqso_progress: 0,
            napwid: 0,
            nmt: 0,
            nft8cycles: 0,
            nft8rxfsens: 0,
            ncandthin: 0,
            ndtcenter: 0,
            nstophint: 0,
            ncontest: 0,
            lft8lowth: 0,
            lft8subpass: 0,
            lft8apon: 0,
            lhideft8dupes: 0,
            lmycallstd: 0,
            lhiscallstd: 0,
            lhound: 0,
            lcommonft8b: 0,
            lenabledxcsearch: 0,
            lwidedxcsearch: 0,
            ltxing: 0,
            lapmyc: 0,
            nlasttx: 0,
            lskiptx1: 0,
            lmultinst: 0,
            lswl: 0,
            nreserved: [0; 10],
            mycall: [b' '; 12],
            hiscall: [b' '; 12],
            mybcall: [b' '; 12],
            hisbcall: [b' '; 12],
            hisgrid: [b' '; 6],
            pad: [0; 2],
        }
    }
}

extern "C" {
    /// One period through WSJT-X 3.0.2's multithreaded FT8 decoder (`libtempo/ft8var_cabi.f90`).
    /// Writes up to `max_out` records to `out` (`sync` is 0) and returns how many; `cb`, if
    /// given, sees each one as it is accepted (its answer is ignored). Caller holds the modem
    /// lock and runs on a thread with [`OPENMP_THREAD_STACK`].
    pub fn ft8var_decode_frame(
        iwave: *const i16, // [FT8_NMAX]
        p: *const Ft8VarParams,
        out: *mut Ft8VarDecodeT,
        max_out: c_int,
        cb: Option<Ft8VarDecodeCallback>,
        user: *mut c_void,
    ) -> c_int;

    /// Where `ALLCALL7.TXT` is (`prog_args%share_dir`). Before the first decode.
    pub fn ft8var_set_share_dir(path: *const c_char, n: c_int);

    /// Load `ALLCALL7.TXT` once per process (idempotent); 1 when the database is valid.
    pub fn ft8var_load_callsign_db() -> c_int;

    /// The mode-change reset (WSJT-X `decoder.f90:190-196`): average DT, *var hash tables.
    pub fn ft8var_reset();

    /// The thread count WSJT-X uses for a requested `nmt` on this machine.
    pub fn ft8var_threads(nmt: c_int) -> c_int;

    /// The frequency slice each of `n` threads decodes: `lo[0..n]`, `hi[0..n]`.
    pub fn ft8var_slices(nfa: c_int, nfb: c_int, n: c_int, lo: *mut c_int, hi: *mut c_int);

    /// FOR TESTS: lower the JTDX-style FT8 / FT4 decoders' per-period decode-list bound
    /// (`libtempo/jtdx_decode_cap.f90`); a value <= 0 restores the list's size (200 / 100), which
    /// is the bound the app always runs with. Process-global: never call it during a decode.
    /// Test-only: its callers are the `decode_cap` integration tests of the ft8 and ft4 crates,
    /// which `#[cfg(test)]` here could not reach; hidden from the docs so nothing else uses it.
    #[doc(hidden)]
    pub fn jtdx_set_decode_caps(nft8: c_int, nft4: c_int);
}

/// What [`openmp_probe_on_this_thread`] found: the OpenMP runtime libtempo links is present and runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OpenMpCheck {
    /// Threads asked for.
    pub requested: i32,
    /// Threads that ran the probe's parallel region, each through a 4 MB stack array, and got the
    /// right answer. Equal to `requested` when the runtime and the worker stack size are right.
    pub ran: i32,
    /// The runtime's default team size (`omp_get_max_threads`).
    pub max_threads: i32,
}

extern "C" {
    /// `libtempo/omp_probe.f90`: a `requested`-thread parallel region whose workers each use 4 MB
    /// of stack.
    fn tempo_omp_probe(nreq: c_int, nran: *mut c_int, nmax: *mut c_int);
}

/// The stack, in bytes, a thread needs to call into libtempo's OpenMP code: WSJT-X's
/// `OMP_STACKSIZE` of 10M.
///
/// Code compiled with `-fopenmp` keeps its local arrays on the stack, megabytes of them in the
/// multithreaded FT8 decoder. `libtempo/omp_env.c` gives every OpenMP WORKER this much, but the
/// thread that enters a parallel region works in it too, on its own stack, and a Rust thread
/// gets 2 MiB unless it asks. So a thread that calls such code is spawned with this size.
pub const OPENMP_THREAD_STACK: usize = 10 << 20;

/// Run libtempo's OpenMP self-check with `requested` threads (see `libtempo/omp_probe.f90`) ON THE
/// CALLING THREAD, which then becomes the master of an OpenMP team.
///
/// ⛔ Call it only from a thread that lives as long as the process and has
/// [`OPENMP_THREAD_STACK`]: `ft8::openmp_selfcheck` runs it on ft8var's decoder thread. A thread
/// that has started a parallel region must never exit on Windows. There, with libgomp and
/// winpthreads linked statically into a MinGW image, libgomp's thread-exit destructor
/// (`gomp_free_thread`, run from winpthreads' TLS callback) reads that thread's emulated-TLS block
/// after MinGW's emutls destructor has freed it: a use-after-free that corrupts the heap. The
/// 1.25.0 dry run died of exactly that (STATUS_HEAP_CORRUPTION at launch) when this probe ran on a
/// short-lived thread of its own.
///
/// It touches no modem state, so it takes no [`MODEM_LOCK`]. A broken runtime link fails the
/// build; a worker stack too small for the multithreaded FT8 decoder crashes here, where the
/// cause is plain, rather than inside a decode.
pub fn openmp_probe_on_this_thread(requested: i32) -> OpenMpCheck {
    let requested = requested.max(1);
    let (mut ran, mut max_threads) = (0, 0);
    // SAFETY: two out-pointers to locals; the probe reads and writes nothing else of ours.
    unsafe { tempo_omp_probe(requested, &mut ran, &mut max_threads) };
    OpenMpCheck {
        requested,
        ran,
        max_threads,
    }
}

/// The manifest gate's scanners, compiled into the TEST target only.
///
/// `manifest_gate.rs` is a build-script module (`#[path] mod manifest_gate;` in build.rs), and
/// cargo does not run `#[cfg(test)]` tests that live inside a build script — so every test in
/// that file silently never executed, which is worse than having none. Pulling it in here puts
/// those tests on the normal `cargo test -p tempo-fast-sys --lib` path. It is `cfg(test)` so
/// nothing is added to the shipped library.
///
/// `allow(dead_code)` because this target cannot see the file's real consumer: the
/// gate's entry point (`unclassified`) is called from `build.rs`, which is a separate
/// compilation unit, so from here it looks unused and `-D warnings` fails the build.
/// The allow covers the seam, not a genuinely dead function.
#[cfg(test)]
#[allow(dead_code)]
#[path = "../manifest_gate.rs"]
mod manifest_gate;

#[cfg(test)]
mod tests {
    use super::*;
    use std::mem::{align_of, offset_of, size_of};

    /// Lock `Ft8VarDecodeT` to `ft8var_decode_t`: `ft8_decode_t`, then the flag.
    #[test]
    fn ft8var_decode_t_layout() {
        assert_eq!(size_of::<Ft8VarDecodeT>(), 68);
        assert_eq!(offset_of!(Ft8VarDecodeT, unchecked), 64);
    }

    /// Lock `Ft8VarParams` to `ft8var_params_t` (libtempo.h, ft8var_cabi.f90): 41 ints, then the
    /// four 12-byte callsigns, the 6-byte grid and 2 pad bytes.
    #[test]
    fn ft8var_params_t_layout() {
        assert_eq!(size_of::<Ft8VarParams>(), 220);
        assert_eq!(align_of::<Ft8VarParams>(), 4);
        assert_eq!(offset_of!(Ft8VarParams, nzhsym), 0);
        assert_eq!(offset_of!(Ft8VarParams, ncontest), 14 * 4);
        assert_eq!(offset_of!(Ft8VarParams, lswl), 30 * 4);
        assert_eq!(offset_of!(Ft8VarParams, nreserved), 31 * 4);
        assert_eq!(offset_of!(Ft8VarParams, mycall), 164);
        assert_eq!(offset_of!(Ft8VarParams, hiscall), 176);
        assert_eq!(offset_of!(Ft8VarParams, mybcall), 188);
        assert_eq!(offset_of!(Ft8VarParams, hisbcall), 200);
        assert_eq!(offset_of!(Ft8VarParams, hisgrid), 212);
    }

    /// Lock the C-ABI byte layout of `Ft1DecodeT` to `ft1_decode_t` in
    /// `libtempo.h` / `tempofast_cabi.f90`. A drift here would silently corrupt every
    /// FT1 decode marshalled across the FFI.
    #[test]
    fn ft1_decode_t_layout() {
        assert_eq!(size_of::<Ft1DecodeT>(), 68, "Ft1DecodeT size");
        assert_eq!(align_of::<Ft1DecodeT>(), 4, "Ft1DecodeT align");
        assert_eq!(offset_of!(Ft1DecodeT, sync), 0);
        assert_eq!(offset_of!(Ft1DecodeT, snr), 4);
        assert_eq!(offset_of!(Ft1DecodeT, dt), 8);
        assert_eq!(offset_of!(Ft1DecodeT, freq), 12);
        assert_eq!(offset_of!(Ft1DecodeT, message), 16);
        assert_eq!(offset_of!(Ft1DecodeT, nap), 56);
        assert_eq!(offset_of!(Ft1DecodeT, qual), 60);
        assert_eq!(offset_of!(Ft1DecodeT, rv), 64);
    }

    /// Lock the C-ABI byte layout of `Dx1DecodeT` to `dx1_decode_t` in
    /// `libtempo.h` / `tempofast_cabi.f90` (56 bytes; 2-byte tail pad after message).
    #[test]
    fn dx1_decode_t_layout() {
        assert_eq!(size_of::<Dx1DecodeT>(), 56, "Dx1DecodeT size");
        assert_eq!(align_of::<Dx1DecodeT>(), 4, "Dx1DecodeT align");
        assert_eq!(offset_of!(Dx1DecodeT, freq), 0);
        assert_eq!(offset_of!(Dx1DecodeT, sync), 4);
        assert_eq!(offset_of!(Dx1DecodeT, snr), 8);
        assert_eq!(offset_of!(Dx1DecodeT, dt), 12);
        assert_eq!(offset_of!(Dx1DecodeT, message), 16);
    }

    /// Lock the C-ABI byte layout of `Ft8DecodeT` (and its `Ft4DecodeT` alias)
    /// to `ft8_decode_t` / `ft4_decode_t` in `libtempo.h` / `ft8_cabi.f90` /
    /// `ft4_cabi.f90` (64 bytes; 2-byte pad after message[38]).
    #[test]
    fn ft8_decode_t_layout() {
        assert_eq!(size_of::<Ft8DecodeT>(), 64, "Ft8DecodeT size");
        assert_eq!(align_of::<Ft8DecodeT>(), 4, "Ft8DecodeT align");
        assert_eq!(offset_of!(Ft8DecodeT, sync), 0);
        assert_eq!(offset_of!(Ft8DecodeT, snr), 4);
        assert_eq!(offset_of!(Ft8DecodeT, dt), 8);
        assert_eq!(offset_of!(Ft8DecodeT, freq), 12);
        assert_eq!(offset_of!(Ft8DecodeT, message), 16);
        assert_eq!(offset_of!(Ft8DecodeT, nap), 56);
        assert_eq!(offset_of!(Ft8DecodeT, qual), 60);
        // Ft4DecodeT is an alias — identical layout.
        assert_eq!(size_of::<Ft4DecodeT>(), size_of::<Ft8DecodeT>());
    }

    /// Lock the C-ABI layout of `Ft8SubT` to `ft8_sub_t` in `libtempo.h` / `ft8_cabi.f90`.
    #[test]
    fn ft8_sub_t_layout() {
        assert_eq!(size_of::<Ft8SubT>(), 332, "Ft8SubT size");
        assert_eq!(align_of::<Ft8SubT>(), 4, "Ft8SubT align");
        assert_eq!(offset_of!(Ft8SubT, itone), 0);
        assert_eq!(offset_of!(Ft8SubT, f1), 316);
        assert_eq!(offset_of!(Ft8SubT, xdt0), 320);
        assert_eq!(offset_of!(Ft8SubT, ok), 324);
        assert_eq!(offset_of!(Ft8SubT, done), 328);
    }

    #[test]
    fn q65_decode_t_layout() {
        // Q65DecodeT is NOT an alias of Ft8DecodeT: the last two fields are
        // idec/nused (int/int) where FT8 has nap/qual (int/float). The offsets must
        // still line up byte-for-byte with q65_decode_t in libtempo.h, so this
        // pins them independently rather than leaning on the FT8 test.
        assert_eq!(size_of::<Q65DecodeT>(), 64, "Q65DecodeT size");
        assert_eq!(align_of::<Q65DecodeT>(), 4, "Q65DecodeT align");
        assert_eq!(offset_of!(Q65DecodeT, sync), 0);
        assert_eq!(offset_of!(Q65DecodeT, snr), 4);
        assert_eq!(offset_of!(Q65DecodeT, dt), 8);
        assert_eq!(offset_of!(Q65DecodeT, freq), 12);
        assert_eq!(offset_of!(Q65DecodeT, message), 16);
        assert_eq!(offset_of!(Q65DecodeT, idec), 56);
        assert_eq!(offset_of!(Q65DecodeT, nused), 60);
        // Same footprint as the FT8 record, which is what lets the two share a
        // results-buffer shape on the Fortran side.
        assert_eq!(size_of::<Q65DecodeT>(), size_of::<Ft8DecodeT>());
    }

    /// Lock `JttyUpdateT` to `jtty_update_t` in `libtempo.h` / `jtty_cabi.f90`:
    /// 120 bytes, 8-byte aligned, no implicit padding anywhere (the text field is
    /// sized to end the record on an 8-byte boundary).
    #[test]
    fn jtty_update_t_layout() {
        assert_eq!(size_of::<JttyUpdateT>(), 120, "JttyUpdateT size");
        assert_eq!(align_of::<JttyUpdateT>(), 8, "JttyUpdateT align");
        assert_eq!(offset_of!(JttyUpdateT, message_id), 0);
        assert_eq!(offset_of!(JttyUpdateT, start_s), 8);
        assert_eq!(offset_of!(JttyUpdateT, latest_s), 16);
        assert_eq!(offset_of!(JttyUpdateT, freq), 24);
        assert_eq!(offset_of!(JttyUpdateT, terminal), 28);
        assert_eq!(offset_of!(JttyUpdateT, snr), 32);
        assert_eq!(offset_of!(JttyUpdateT, text), 36);
        assert_eq!(size_of::<[u8; JTTY_UPDATE_TEXT]>(), 84);
    }

    /// Lock `JttySourceAtomC` to upstream's `jtty_source_atom_c`
    /// (jtty_source_codec.f90:59-63), the layout WSJT-X's own C++ pins with
    /// static_asserts (`Jtty::NativeAtomDescriptor`): 20 bytes, 4-byte aligned,
    /// three bytes of tail padding after the 9-byte text.
    #[test]
    fn jtty_source_atom_c_layout() {
        assert_eq!(size_of::<JttySourceAtomC>(), 20, "JttySourceAtomC size");
        assert_eq!(align_of::<JttySourceAtomC>(), 4, "JttySourceAtomC align");
        assert_eq!(offset_of!(JttySourceAtomC, kind), 0);
        assert_eq!(offset_of!(JttySourceAtomC, subtype), 1);
        assert_eq!(offset_of!(JttySourceAtomC, role), 2);
        assert_eq!(offset_of!(JttySourceAtomC, reserved), 3);
        assert_eq!(offset_of!(JttySourceAtomC, value), 4);
        assert_eq!(offset_of!(JttySourceAtomC, text), 8);
    }

    #[test]
    fn q65_frame_length_follows_the_period() {
        // The buffer contract: exactly period*12000 samples, for every supported
        // period. Getting this wrong reads the wrong span of the caller's audio.
        assert_eq!(q65_nmax(15), 180_000);
        assert_eq!(q65_nmax(30), 360_000);
        assert_eq!(q65_nmax(60), 720_000);
        assert_eq!(q65_nmax(120), 1_440_000);
        assert_eq!(q65_nmax(300), 3_600_000);
        // The ceiling must actually be the ceiling.
        for p in Q65_PERIODS {
            assert!(
                q65_nmax(p) <= Q65_NMAX_MAX,
                "period {p} exceeds the ceiling"
            );
            assert!(
                q65_period_supported(p),
                "period {p} in the table but rejected"
            );
        }
        assert_eq!(q65_nmax(300), Q65_NMAX_MAX);
        // And the unsupported ones must be rejected, not silently accepted.
        for p in [0u16, 1, 10, 20, 45, 90, 600] {
            assert!(!q65_period_supported(p), "period {p} must not be supported");
        }
    }

    /// REGRESSION — one panic under the modem lock used to kill the radio for the
    /// whole session.
    ///
    /// `Mutex` poisoning in Rust is PERMANENT and process-wide: the instant any
    /// thread panics while holding the lock, every later `.lock()` returns `Err`
    /// forever. All 29 acquisition sites unwrapped that, so a single panic anywhere
    /// in the modem made every subsequent decode AND transmit panic in turn — and
    /// silently, because the decode worker's `catch_unwind` swallows it and the app
    /// keeps running, waterfall painting, stone deaf.
    ///
    /// This deliberately poisons the real lock (there is only one, and poisoning
    /// cannot be undone) and then asserts the modem is still usable afterwards.
    #[test]
    fn a_panic_under_the_modem_lock_does_not_kill_the_modem() {
        // Poison it for real, the way a panicking decode would.
        let poisoned = std::thread::spawn(|| {
            let _guard = modem_lock();
            panic!("simulated panic while holding the modem lock");
        })
        .join();
        assert!(poisoned.is_err(), "the helper thread was supposed to panic");
        assert!(
            MODEM_LOCK.is_poisoned(),
            "precondition: the lock must actually be poisoned, or this proves nothing"
        );

        // The unwrap that used to be here would panic on every one of these.
        for _ in 0..3 {
            let _guard = modem_lock();
            assert!(
                try_modem_lock().is_none(),
                "a held modem must stay exclusive"
            );
        }

        // The nonblocking owner path recovers the SAME poisoned mutex too.
        // Other modem tests may briefly hold it, so contention itself is not
        // evidence of failed poison recovery.
        let recovered = loop {
            if let Some(guard) = try_modem_lock() {
                break guard;
            }
            std::thread::yield_now();
        };
        assert!(MODEM_LOCK.is_poisoned());
        assert!(try_modem_lock().is_none());
        drop(recovered);

        // And the modem still answers — a real FFI call through the recovered lock.
        let nmax = {
            let _guard = modem_lock();
            fst4_nmax(60)
        };
        assert_eq!(nmax, 720_000, "the modem is still usable after poisoning");
    }
}
