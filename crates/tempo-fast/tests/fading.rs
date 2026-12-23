//! TempoFast on a fading path.
//!
//! An HF path turns the carrier's phase and moves its strength during an over. The decoder used to
//! take the phase from the first sync group and hold it for the whole 3.5 s, so a strong station
//! on an ordinary fading path was lost more often than not, and no amount of signal helped.
//!
//! The channel here is one path with Rayleigh fading and a Gaussian Doppler spectrum (the
//! Watterson model of ITU-R F.1487, spread = 2 sigma), with fixed seeds.

use std::f64::consts::TAU;
use tempo_fast::{
    decode_frame, encode, fading_tries, frame_align, gen_wave, harq_reset, SAMPLE_RATE,
};

const F0: f32 = 1500.0;
/// Where the tones start in the slot, as Nexus sends them (0.3 s).
const LEAD: usize = 3600;

/// Uniform and Gaussian numbers from a fixed seed (SplitMix64 + Box-Muller).
struct Rng(u64);
impl Rng {
    fn uniform(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        ((z ^ (z >> 31)) >> 11) as f64 / (1u64 << 53) as f64
    }
    fn gaussian(&mut self) -> f64 {
        (-2.0 * (self.uniform() + 1e-15).ln()).sqrt() * (TAU * self.uniform()).cos()
    }
}

/// One slot: `msg` sent through the gain `path(t)` (real, imaginary) with noise `snr` dB down in
/// 2500 Hz.
fn slot(msg: &str, snr: f64, rng: &mut Rng, path: impl Fn(f64) -> (f64, f64)) -> Vec<i16> {
    let wave = frame_align(&gen_wave(&encode(msg), SAMPLE_RATE, F0));
    let amp = (2.0 * 2500.0 / 6000.0 * 10f64.powf(snr / 10.0)).sqrt();
    let peak = (amp * 3.0).max(5.0);
    (0..wave.len())
        .map(|i| {
            let mut x = rng.gaussian();
            if let Some(k) = i.checked_sub(LEAD) {
                // Two samples are a quarter cycle at 1500 Hz: the quadrature copy.
                let (re, im) = path(k as f64 / f64::from(SAMPLE_RATE));
                let quad = k.checked_sub(2).map_or(0.0, |q| f64::from(wave[q]));
                x += amp * (re * f64::from(wave[k]) + im * quad);
            }
            (x / peak * 30_000.0).clamp(-32_768.0, 32_767.0) as i16
        })
        .collect()
}

/// A Rayleigh path with the given Doppler spread, Hz.
fn rayleigh(spread: f64, rng: &mut Rng) -> impl Fn(f64) -> (f64, f64) {
    let rays: Vec<(f64, f64, f64)> = (0..48)
        .map(|_| {
            let f = rng.gaussian() * spread / 2.0;
            (
                f,
                rng.gaussian() / 96f64.sqrt(),
                rng.gaussian() / 96f64.sqrt(),
            )
        })
        .collect();
    move |t| {
        rays.iter().fold((0.0, 0.0), |(re, im), &(f, a, b)| {
            let (s, c) = (TAU * f * t).sin_cos();
            (re + a * c - b * s, im + a * s + b * c)
        })
    }
}

fn message(k: u64) -> String {
    let l = |n: u64| char::from(b'A' + (n % 26) as u8);
    format!(
        "CQ W{}{}{} EN{:02}",
        k % 10,
        l(k * 7),
        l(k * 11 + 3),
        k % 90
    )
}

/// Overs read out of `n`; anything else decoded is a failure.
fn read(n: u64, mut over: impl FnMut(u64, &str) -> Vec<i16>) -> usize {
    (0..n)
        .filter(|&k| {
            let msg = message(k);
            let iwave = over(k, &msg);
            harq_reset();
            let got = decode_frame(&iwave, 200, 2900, 3, "", "", 0, k as i64 * 4000);
            for d in &got {
                assert_eq!(d.message, msg, "over {k}: a message nobody sent");
            }
            !got.is_empty()
        })
        .count()
}

#[test]
fn a_strong_station_is_read_on_a_fading_path() {
    for (spread, need) in [(0.2, 39), (0.5, 38), (1.0, 36)] {
        let n = read(40, |k, msg| {
            let mut rng = Rng(1000 + k);
            let path = rayleigh(spread, &mut rng);
            slot(msg, 25.0, &mut rng, path)
        });
        println!("{spread} Hz: {n} of 40");
        assert!(n >= need, "{spread} Hz fading: {n} of 40 read, want {need}");
    }
}

/// The phase alone, at full strength all through: a steady turn that changes direction halfway,
/// which no single frequency and phase can describe.
#[test]
fn a_phase_that_turns_during_the_over_is_followed() {
    let n = read(20, |k, msg| {
        let turn = 0.4 + 0.02 * k as f64;
        slot(msg, 15.0, &mut Rng(2000 + k), |t| {
            let phase = TAU * turn * (t - 1.77).abs();
            (phase.cos(), phase.sin())
        })
    });
    assert_eq!(n, 20);
}

/// A fade over two of the three sync groups. They still show where the frame starts, faint as they
/// are; the strong data must not pull it onto a stretch that resembles the sync pattern.
#[test]
fn a_fade_over_two_sync_groups_does_not_move_the_frame() {
    let symbol = 1.0 / 28.0;
    for faded in [[0.0, 47.0], [47.0, 95.0], [0.0, 95.0]] {
        let n = read(20, |k, msg| {
            slot(msg, 30.0, &mut Rng(3000 + k), |t| {
                let low = faded
                    .iter()
                    .any(|g| t > (g - 2.0) * symbol && t < (g + 6.0) * symbol);
                (if low { 0.05 } else { 1.0 }, 0.0)
            })
        });
        println!("sync groups at symbols {faded:?}: {n} of 20");
        assert!(
            n >= 19,
            "sync groups at symbols {faded:?} in a fade: {n} of 20"
        );
    }
}

/// The fading search has a price, so a slot buys it for 40 candidates at most: a band full of
/// signals nothing can read must not hold the decoder past the next slot. Here every sixth station
/// is steady, so that all three subtraction passes run, and the others fade far too fast to read.
#[test]
fn a_full_band_nobody_can_read_buys_a_bounded_number_of_fading_searches() {
    let most = (0..4)
        .map(|k| {
            let mut rng = Rng(4000 + k);
            let mut band = vec![0.0; 48_000];
            for s in 0..34u64 {
                let f0 = 250.0 + 77.0 * s as f32;
                let wave = frame_align(&gen_wave(&encode(&message(40 * k + s)), SAMPLE_RATE, f0));
                let path = rayleigh(5.0, &mut rng);
                for (i, x) in band.iter_mut().enumerate().skip(LEAD) {
                    let t = (i - LEAD) as f64 / f64::from(SAMPLE_RATE);
                    let gain = if s % 6 == 0 { 1.0 } else { path(t).0 };
                    *x += 5.0 * gain * f64::from(wave[i - LEAD]);
                }
            }
            let slot: Vec<i16> = band
                .iter()
                .map(|x| ((x + rng.gaussian()) * 200.0).clamp(-32_768.0, 32_767.0) as i16)
                .collect();
            harq_reset();
            fading_tries(&slot, 200, 2900, 3)
        })
        .inspect(|n| println!("{n} fading searches"))
        .max();
    assert_eq!(most, Some(40), "the most fading searches in one slot");
}
