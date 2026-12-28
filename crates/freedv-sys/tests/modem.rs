//! The built library: RADE V2 works end to end, and V1 is not in it.
#![cfg(freedv_built)]

use freedv_sys::*;
use std::sync::{Mutex, MutexGuard};

/// "Single context only in this version" (rade_api.h).
static ONE_CONTEXT: Mutex<()> = Mutex::new(());

fn alone() -> MutexGuard<'static, ()> {
    ONE_CONTEXT.lock().unwrap_or_else(|e| e.into_inner())
}

fn open(flags: i32) -> *mut rade {
    unsafe { rade_open(c"".as_ptr().cast_mut(), flags | RADE_VERBOSE_0) }
}

/// Voiced "syllables": a 120 Hz pulse train through two resonances, 300 ms on and 200 ms off.
fn speech(seconds: usize) -> Vec<i16> {
    let rate = RADE_SPEECH_SAMPLE_RATE as usize;
    let mut out = Vec::with_capacity(seconds * rate);
    let mut state = [[0f32; 2]; 2];
    let poles = [(500.0f32, 0.97f32), (1500.0, 0.95)];
    for n in 0..seconds * rate {
        let on = n % (rate / 2) < rate * 3 / 10;
        let mut x = if on && n % (rate / 120) == 0 {
            1.0
        } else {
            0.0
        };
        for (s, (freq, r)) in state.iter_mut().zip(poles) {
            let w = std::f32::consts::TAU * freq / rate as f32;
            let y = x + 2.0 * r * w.cos() * s[0] - r * r * s[1];
            *s = [y, s[0]];
            x = y;
        }
        out.push((x * 1_500.0).clamp(-32_000.0, 32_000.0) as i16);
    }
    out
}

fn rms_per_frame(samples: impl Iterator<Item = f32>) -> Vec<f32> {
    let all: Vec<f32> = samples.collect();
    all.chunks_exact(RADE_SPEECH_FRAME_SAMPLES)
        .map(|f| (f.iter().map(|s| s * s).sum::<f32>() / f.len() as f32).sqrt())
        .collect()
}

fn correlation(a: &[f32], b: &[f32]) -> f32 {
    let n = a.len().min(b.len()) as f32;
    let (ma, mb) = (a.iter().sum::<f32>() / n, b.iter().sum::<f32>() / n);
    let (mut ab, mut aa, mut bb) = (0.0, 0.0, 0.0);
    for (x, y) in a.iter().zip(b) {
        ab += (x - ma) * (y - mb);
        aa += (x - ma) * (x - ma);
        bb += (y - mb) * (y - mb);
    }
    ab / (aa * bb).sqrt()
}

#[test]
fn the_library_is_the_pinned_version() {
    unsafe {
        assert_eq!((rade_version(), rade_version_minor()), (2, 5));
    }
}

/// Speech in, 8 kHz real audio on the air, speech out: in sync, nearly every frame back, the
/// loud and quiet stretches where they were, the data bits in order, and the end of the over seen.
#[test]
fn a_v2_over_comes_back_as_speech_with_its_data_bits_and_its_end() {
    let _alone = alone();
    let pcm = speech(12);
    unsafe {
        rade_initialize();
        let r = open(RADE_MODE_V2);
        assert!(!r.is_null());
        let features_per_frame = rade_n_features_in_out(r) as usize;
        let speech_frames = features_per_frame / RADE_SPEECH_NB_FEATURES;
        assert_eq!(speech_frames, 4, "40 ms of speech a modem frame");
        assert_eq!(rade_n_tx_out(r), 320, "40 ms at 8 kHz");
        assert_eq!(rade_n_tx_eoo_out(r), 960, "120 ms at 8 kHz");

        // Transmit. The bits are a fixed pseudo-random run, so a shifted copy does not match.
        let enc = rade_speech_enc_open();
        let bit = |frame: usize| {
            let x = (frame as u32).wrapping_mul(2_654_435_761);
            if (x ^ (x >> 15)) & 0x800 != 0 {
                1.0f32
            } else {
                -1.0
            }
        };
        let mut air: Vec<i16> = Vec::new();
        let mut features = vec![0f32; features_per_frame];
        let mut out = vec![RADE_COMP::default(); 960];
        let to_air = |iq: &[RADE_COMP], air: &mut Vec<i16>| {
            air.extend(iq.iter().map(|c| (c.real * RADE_INT16_SCALE) as i16));
        };
        let sent = pcm.len() / (speech_frames * RADE_SPEECH_FRAME_SAMPLES);
        for (frame, chunk) in pcm
            .chunks_exact(speech_frames * RADE_SPEECH_FRAME_SAMPLES)
            .enumerate()
        {
            for (p, f) in chunk
                .chunks_exact(RADE_SPEECH_FRAME_SAMPLES)
                .zip(features.chunks_exact_mut(RADE_SPEECH_NB_FEATURES))
            {
                rade_speech_enc_frame(enc, p.as_ptr(), f.as_mut_ptr());
            }
            rade_tx_set_data_symbol(r, bit(frame));
            let n = rade_tx(r, out.as_mut_ptr(), features.as_mut_ptr()) as usize;
            to_air(&out[..n], &mut air);
        }
        let n = rade_tx_eoo(r, out.as_mut_ptr()) as usize;
        to_air(&out[..n], &mut air);
        air.extend([0i16; 2_000]);
        rade_speech_enc_close(enc);

        // Receive.
        let dec = rade_speech_dec_open();
        let mut rx = vec![RADE_COMP::default(); rade_nin_max(r) as usize];
        let (mut bits, mut heard, mut ended) = (Vec::new(), Vec::new(), false);
        let mut at = 0;
        while at + rade_nin(r) as usize <= air.len() {
            let nin = rade_nin(r) as usize;
            for (slot, s) in rx.iter_mut().zip(&air[at..at + nin]) {
                slot.real = f32::from(*s) * 2.0 / RADE_INT16_SCALE;
                slot.imag = 0.0;
            }
            at += nin;
            let mut eoo = 0;
            let got = rade_rx(
                r,
                features.as_mut_ptr(),
                &mut eoo,
                std::ptr::null_mut(),
                rx.as_mut_ptr(),
            );
            ended |= eoo != 0;
            if got > 0 {
                assert_eq!(got as usize, features_per_frame);
                assert!(rade_freq_offset(r).abs() < 5.0);
                bits.push(rade_rx_get_data_symbol(r));
                for f in features.chunks_exact(RADE_SPEECH_NB_FEATURES) {
                    let mut p = [0f32; RADE_SPEECH_FRAME_SAMPLES];
                    rade_speech_dec_frame(dec, f.as_ptr(), p.as_mut_ptr());
                    heard.extend(p);
                }
            }
        }
        rade_speech_dec_close(dec);
        rade_close(r);
        rade_finalize();

        assert!(ended, "the end-of-over frame was not seen");
        assert!(bits.len() + 15 >= sent, "{} of {sent}", bits.len());

        // Bits: at one offset, all but the first and last few agree.
        let (errors, offset) = (0..20)
            .map(|offset| {
                let wrong = bits[5..bits.len() - 5]
                    .iter()
                    .enumerate()
                    .filter(|(i, b)| (**b > 0.0) != (bit(i + 5 + offset) > 0.0))
                    .count();
                (wrong, offset)
            })
            .min()
            .unwrap();
        assert_eq!(errors, 0, "data bits wrong at the best offset {offset}");

        // Speech: the loudness follows the syllables, at a delay under a quarter of a second
        // more than the frames missed at the start.
        let sent_rms = rms_per_frame(pcm.iter().map(|s| f32::from(*s) / 32_768.0));
        let heard_rms = rms_per_frame(heard.into_iter());
        let best = (0..80)
            .map(|lag| correlation(&sent_rms[lag..], &heard_rms))
            .fold(f32::MIN, f32::max);
        assert!(best > 0.8, "loudness correlation {best}");
    }
}

#[test]
fn widening_gives_48_khz_speech() {
    let _alone = alone();
    let pcm = speech(1);
    unsafe {
        let bwe = rade_bwe_open();
        assert!(!bwe.is_null(), "built without the widening network");
        let mut out = [0i16; 160 * RADE_BWE_OUTPUT_PER_INPUT];
        let mut energy = 0f64;
        for frame in pcm.chunks_exact(160) {
            assert_eq!(
                rade_bwe_process(bwe, frame.as_ptr(), 160, out.as_mut_ptr()),
                480
            );
            energy += out.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>();
        }
        assert!(energy > 0.0);
        assert_eq!(
            rade_bwe_process(bwe, pcm.as_ptr(), 100, out.as_mut_ptr()),
            -1
        );
        rade_bwe_close(bwe);
    }
}

/// Speech for one pitch number: ten ordinary frames, then two frames of it, on a fresh decoder.
fn spoken_at(pitch: f32) -> Vec<u32> {
    let mut out = Vec::new();
    unsafe {
        let dec = rade_speech_dec_open();
        for frame in 0..12 {
            let mut features = [0f32; RADE_SPEECH_NB_FEATURES];
            features[RADE_SPEECH_PITCH] = if frame < 10 { 0.2 } else { pitch };
            let mut pcm = [0f32; RADE_SPEECH_FRAME_SAMPLES];
            rade_speech_dec_frame(dec, features.as_ptr(), pcm.as_mut_ptr());
            out.extend(pcm.map(f32::to_bits));
        }
        rade_speech_dec_close(dec);
    }
    out
}

/// Opus turns the pitch number into a distance back into a 256-sample buffer without checking it.
/// Above about 7.5 it reads past the end, and a number that is no number has no distance at all.
/// A sanitizer build (`CFLAGS=-fsanitize=bounds,float-cast-overflow`) shows the reads themselves.
#[test]
fn a_wild_pitch_number_never_reaches_the_library() {
    // The rest of this test holds for any limit, so the limit itself is held here.
    const { assert!(RADE_SPEECH_PITCH_LIMIT < 7.5) };
    let highest = spoken_at(RADE_SPEECH_PITCH_LIMIT);
    let lowest = spoken_at(-RADE_SPEECH_PITCH_LIMIT);
    for wild in [7.6, 9.0, 1e6, f32::INFINITY] {
        assert!(spoken_at(wild) == highest, "{wild} was not held");
        assert!(spoken_at(-wild) == lowest, "-{wild} was not held");
    }
    assert!(spoken_at(f32::NAN) == spoken_at(0.0), "NaN was not held");
    // Everything a signal gives is passed on as it is: neighbours still sound different.
    let near: Vec<_> = [-1.6, -1.4, 0.0, 1.2, 1.6].map(spoken_at).into();
    assert!(near.windows(2).all(|w| w[0] != w[1]));
}

/// A caller that asks for V1 is told no. It does not get a modem with no weights.
#[test]
fn v1_is_refused() {
    let _alone = alone();
    unsafe {
        assert!(open(0).is_null());
        let v2 = open(RADE_MODE_V2);
        assert!(!v2.is_null(), "a refused V1 must leave V2 working");
        rade_close(v2);
    }
}

/// The names of V1's layers are strings in its weight file, so they show whether it was compiled.
#[test]
fn the_v1_weights_are_not_in_the_library() {
    let lib = std::fs::read(concat!(env!("OUT_DIR"), "/build/src/librade_internal.a")).unwrap();
    let has = |name: &str| lib.windows(name.len()).any(|w| w == name.as_bytes());
    assert!(
        has("enc_v2_dense1_bias") && has("dec_v2_dense1_bias"),
        "the search finds nothing"
    );
    assert!(!has("enc_dense1_bias") && !has("dec_dense1_bias"));
}
