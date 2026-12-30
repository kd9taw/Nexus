//! JT65 decoded the VHF way (`jt65::decode_frame_vhf`), the way WSJT-X decodes it with "VHF and
//! submode features" on, on signals made here with noise at a known level.

use jt65::{decode_frame, decode_frame_vhf, encode, gen_wave, Decode, Vhf, NMAX};

/// The Rx marker of every test here.
const RX: i32 = 1500;

/// A minute of noise from `seed`, and in it each `(text, submode, Hz, dB)`. The level is WSJT-X's:
/// signal power over the noise power in 2500 Hz.
fn minute(seed: u64, signals: &[(&str, u8, f32, f32)]) -> Vec<i16> {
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

fn vhf(air: &[i16], submode: u8, ftol_hz: i32, sync: i32) -> Vec<Decode> {
    let way = Vhf { ftol_hz, sync };
    decode_frame_vhf(air, submode, 200, 4000, 3, "", "", "", RX, way)
}

/// The texts of the rows that have one.
fn texts(rows: &[Decode]) -> Vec<&str> {
    let read = |d: &'_ Decode| !d.message.is_empty();
    rows.iter()
        .filter(|d| read(d))
        .map(|d| d.message.as_str())
        .collect()
}

#[test]
fn ooo_is_shown_when_the_station_sends_it_and_only_then() {
    for (submode, seed) in [(0, 1), (1, 2), (2, 3)] {
        for text in ["K1ABC W9XYZ EN52 OOO", "K1ABC W9XYZ EN52"] {
            let air = minute(seed, &[(text, submode, 1510.0, -20.0)]);
            assert_eq!(texts(&vhf(&air, submode, 50, 0)), [text], "{submode}");
        }
    }
    // The control: the ordinary way reads the same station without its report.
    let air = minute(1, &[("K1ABC W9XYZ EN52 OOO", 0, 1510.0, -10.0)]);
    let rows = decode_frame(&air, 0, 200, 2900, 3, "", "", "", RX);
    assert!(!texts(&rows).iter().any(|t| t.contains("OOO")), "{rows:?}");
}

#[test]
fn the_short_messages_are_read_and_noise_is_none_of_them() {
    let short = ["RO", "RRR", "73"];
    for (seed, text) in (10..).zip(short) {
        let air = minute(seed, &[(text, 1, 1500.0, -20.0)]);
        assert_eq!(texts(&vhf(&air, 1, 50, 0)), [text]);
    }
    // Ten minutes of noise, in each submode, at the narrowest and the widest search.
    for seed in 100..110 {
        let air = minute(seed, &[]);
        for submode in 0..3 {
            for ftol in [50, 1000] {
                let rows = vhf(&air, submode, ftol, 0);
                assert_eq!(texts(&rows), [""; 0], "minute {seed}, {submode}, {ftol} Hz");
            }
        }
    }
}

#[test]
fn f_tol_is_how_far_from_the_marker_a_signal_is_looked_for() {
    let text = "CQ W9XYZ EN52";
    let off = minute(20, &[(text, 1, 1620.0, -18.0)]);
    assert_eq!(texts(&vhf(&off, 1, 200, 0)), [text]);
    assert_eq!(texts(&vhf(&off, 1, 50, 0)), [""; 0]);
    // 1000 is the whole passband, the far end of it too.
    let far = minute(21, &[(text, 1, 3300.0, -18.0)]);
    assert_eq!(texts(&vhf(&far, 1, 1000, 0)), [text]);
    assert_eq!(texts(&vhf(&far, 1, 900, 0)), [""; 0]);
}

#[test]
fn a_weak_station_beside_a_strong_one_is_read_too() {
    let (strong, weak) = ("CQ K1ABC FN42", "W1AW W9XYZ EN52 OOO");
    let air = minute(25, &[(strong, 1, 1600.0, -10.0), (weak, 1, 1420.0, -20.0)]);
    assert_eq!(texts(&vhf(&air, 1, 200, 0)), [strong, weak]);
}

#[test]
fn a_signal_below_the_sync_threshold_is_a_row_without_text() {
    let text = "CQ W9XYZ EN52";
    let air = minute(30, &[(text, 1, 1500.0, -20.0)]);
    let read = vhf(&air, 1, 50, 0);
    assert_eq!(texts(&read), [text]);
    let sync = read[0].sync;
    assert!(sync > 1.0, "the control needs a sync to be above: {sync}");
    let below = vhf(&air, 1, 50, sync as i32 + 1);
    assert_eq!(texts(&below), [""; 0]);
    assert!(
        below.iter().any(|d| (d.freq - 1500.0).abs() < 5.0),
        "the signal has no row at all: {below:?}"
    );
}

/// The VHF way measures a signal's width and leaves it behind, and the ordinary way reads it in
/// submodes B and C. A minute decoded the VHF way in between must not change what the ordinary way
/// makes of the next one.
#[test]
fn the_ordinary_way_is_the_same_after_a_minute_decoded_the_vhf_way() {
    let line = |d: &Decode| format!("{} {} {} {} {:?}", d.message, d.snr, d.dt, d.freq, d.dtype);
    let ordinary = |air: &[i16], submode| -> Vec<String> {
        let rows = decode_frame(air, submode, 200, 2900, 3, "", "", "", RX);
        rows.iter().map(line).collect()
    };
    for submode in 0..3 {
        let air = minute(
            40 + u64::from(submode),
            &[
                ("CQ W9XYZ EN52", submode, 700.0, -20.0),
                ("K1ABC W9XYZ EN52", submode, 1500.0, -22.0),
            ],
        );
        let before = ordinary(&air, submode);
        assert!(!before.is_empty(), "the control reads something");
        vhf(&air, submode, 50, 0);
        assert_eq!(ordinary(&air, submode), before, "submode {submode}");
    }
}

/// The capture after a start, a transmission or a pulled cable: part or all of it is silence, and
/// the decoder's own measurement of a signal's width would never end on it.
#[test]
fn a_minute_that_is_partly_or_all_silence_is_decoded_to_nothing() {
    let noise = minute(50, &[]);
    for heard in [0, 180_000, 432_000, 540_000, 560_000] {
        let mut air = vec![0i16; NMAX];
        air[NMAX - heard..].copy_from_slice(&noise[NMAX - heard..]);
        for (ftol, rx) in [(10, RX), (1000, RX), (50, 200), (50, 3990)] {
            let way = Vhf {
                ftol_hz: ftol,
                sync: 0,
            };
            let rows = decode_frame_vhf(&air, 1, 200, 4000, 3, "", "", "", rx, way);
            assert_eq!(texts(&rows), [""; 0], "{heard} samples, {ftol} Hz at {rx}");
        }
    }
    // The control: a tenth of the minute silent, and the station in the rest is read.
    let mut air = minute(51, &[("CQ W9XYZ EN52", 1, 1500.0, -15.0)]);
    air[..60_000].fill(0);
    assert_eq!(texts(&vhf(&air, 1, 50, 0)), ["CQ W9XYZ EN52"]);
}
