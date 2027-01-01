//! The level advice (tempo-audio's `rxjudge`) calls 15 to 85 dB on the meter good, and says nothing
//! of a band that is merely quiet. Held here: the FT8 decoder reads a signal near its limit alike
//! over that whole range. The scale is WSJT-X's (20·log10 of the int16 average); the floor below it
//! is `level_floor.rs`'s. Measured 2026-12-31 with ten periods a level at -20 dB: 7 decoded at 0 dB,
//! 9 at 5, all from 10 to 85, 8 at 90.

use ft8::{decode_frame, encode, gen_wave, NMAX, SAMPLE_RATE};

const MSG: &str = "CQ W9XYZ EN37";
const SEEDS: u32 = 5;

/// A period with the signal at `snr` dB (in 2500 Hz) and the average level at `level_db`.
fn period(seed: u32, snr: f32, level_db: f32) -> Vec<i16> {
    let wave = gen_wave(&encode(MSG), SAMPLE_RATE, 1500.0);
    let mut x = seed | 1;
    let mut noise = || {
        let mut sum = 0.0;
        for _ in 0..12 {
            x ^= x << 13;
            x ^= x >> 17;
            x ^= x << 5;
            sum += x as f32 / u32::MAX as f32;
        }
        sum - 6.0
    };
    let sig = (2.0 * 2500.0 / (SAMPLE_RATE / 2.0)).sqrt() * 10f32.powf(snr / 20.0);
    let rms = 10f32.powf(level_db / 20.0);
    (0..NMAX)
        .map(|i| {
            let s = i
                .checked_sub(6_000)
                .and_then(|i| wave.get(i))
                .copied()
                .unwrap_or(0.0);
            ((noise() + sig * s) * rms).round().clamp(-32768.0, 32767.0) as i16
        })
        .collect()
}

fn decoded(snr: f32, level_db: f32) -> usize {
    (0..SEEDS)
        .filter(|seed| {
            decode_frame(
                &period(0x9E37_79B9u32.wrapping_mul(seed + 1), snr, level_db),
                200,
                2900,
                3,
                "",
                "",
                0,
                0,
                true,
                false,
                false,
            )
            .iter()
            .any(|d| d.message == MSG)
        })
        .count()
}

#[test]
fn a_weak_signal_decodes_alike_over_the_whole_good_range() {
    for db in [15.0, 30.0, 60.0, 85.0] {
        assert_eq!(decoded(-20.0, db), SEEDS as usize, "at {db} dB");
    }
}
