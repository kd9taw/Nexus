//! Minutes of JT65 made here, with noise at a known level.

use jt65::{encode, gen_wave, NMAX};

/// A minute of noise from `seed`, and in it each `(text, submode, Hz, dB)`. The level is WSJT-X's:
/// signal power over the noise power in 2500 Hz.
pub fn minute(seed: u64, signals: &[(&str, u8, f32, f32)]) -> Vec<i16> {
    const SIGMA: f64 = 1000.0;
    let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut uniform = || {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        (x >> 11) as f64 / (1u64 << 53) as f64
    };
    let mut air: Vec<f64> = (0..NMAX)
        .map(|_| {
            let r = (-2.0 * uniform().max(1e-300).ln()).sqrt();
            SIGMA * r * (std::f64::consts::TAU * uniform()).cos()
        })
        .collect();
    for &(text, submode, hz, db) in signals {
        let wave = gen_wave(&encode(text).expect("packs"), submode, 12_000.0, hz).unwrap();
        let level = SIGMA * (2.0 * 10f64.powf(f64::from(db) / 10.0) * 2500.0 / 6000.0).sqrt();
        for (s, w) in air[12_000..].iter_mut().zip(&wave) {
            *s += level * f64::from(*w);
        }
    }
    air.iter().map(|s| s.round() as i16).collect()
}
