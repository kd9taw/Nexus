//! Q65 with the operator's F Tol and with WSJT-X's "Decode after EME delay"
//! (`q65::decode_frame_ftol`), on signals made here with noise at a known level.

use q65::{decode_frame, decode_frame_ftol, encode, gen_wave, lead_in_secs, nmax, Decode};

/// The Rx marker of every test here.
const RX: i32 = 1500;
/// Who works whom.
const CALLS: [&str; 3] = ["K1ABC", "W9XYZ", "EN52"];

fn minute(seed: u64, text: &str, hz: f32, db: f64, late: f32) -> Vec<i16> {
    period(seed, 60, 0, text, hz, db, late)
}

/// A period of `secs` of noise from `seed` with `text` in it at `hz`, `db` over the noise in
/// 2500 Hz as WSJT-X counts it, `late` seconds after its time.
fn period(seed: u64, secs: u16, submode: u8, text: &str, hz: f32, db: f64, late: f32) -> Vec<i16> {
    const SIGMA: f64 = 1000.0;
    let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut uniform = || {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        (x >> 11) as f64 / (1u64 << 53) as f64
    };
    let mut air: Vec<f64> = (0..nmax(secs))
        .map(|_| {
            let r = (-2.0 * uniform().max(1e-300).ln()).sqrt();
            SIGMA * r * (std::f64::consts::TAU * uniform()).cos()
        })
        .collect();
    let wave = gen_wave(&encode(text).expect("packs"), secs, submode, 12_000.0, hz).unwrap();
    let level = SIGMA * (2.0 * 10f64.powf(db / 10.0) * 2500.0 / 6000.0).sqrt();
    let from = ((lead_in_secs(secs) + late) * 12_000.0) as usize;
    for (s, w) in air[from..].iter_mut().zip(&wave) {
        *s += level * f64::from(*w);
    }
    air.iter().map(|s| s.round() as i16).collect()
}

fn ftol(air: &[i16], [my, his, grid]: [&str; 3], hz: i32) -> Vec<String> {
    texts(&decode_frame_ftol(
        air, 60, 0, 200, 4000, 3, my, his, grid, 0, RX, hz, false,
    ))
}

fn texts(rows: &[Decode]) -> Vec<String> {
    rows.iter().map(|d| d.message.trim().to_string()).collect()
}

/// Below what Q65 reads on its own, the list of messages the two calls and the grid allow still
/// finds the station, as far from the marker as F Tol says and no farther.
#[test]
fn a_weak_partner_is_found_within_f_tol_by_the_calls_and_the_grid() {
    let text = "K1ABC W9XYZ EN52";
    let air = minute(1, text, 1560.0, -29.5, 0.0);
    assert_eq!(ftol(&air, CALLS, 100), [text]);
    assert_eq!(ftol(&air, CALLS, 20), [""; 0]);
    assert_eq!(
        ftol(&air, ["", "", ""], 100),
        [""; 0],
        "the control: without the calls"
    );
}

/// The ordinary way after a minute decoded with F Tol is the ordinary way.
#[test]
fn the_ordinary_way_is_the_same_after_a_minute_decoded_with_f_tol() {
    let line = |d: &Decode| format!("{} {} {} {} {}", d.message, d.snr, d.dt, d.freq, d.idec);
    let ordinary = |air: &[i16]| -> Vec<String> {
        let rows = decode_frame(air, 60, 0, 200, 2900, 3, "", "", "", 0, RX);
        rows.iter().map(line).collect()
    };
    let air = minute(2, "CQ W9XYZ EN52", 1450.0, -20.0, 0.0);
    let before = ordinary(&air);
    assert_eq!(before.len(), 1, "the control reads the station");
    ftol(&air, CALLS, 200);
    assert_eq!(ordinary(&air), before);
}

/// ⭐ "Decode after EME delay" on, a station off the Moon (2.5 s late) is read in every period, up to
/// the moment WSJT-X decodes it, with the DT it was heard at; so is a station on the ground. Off, the
/// echo is not found: that is the control, up to the 120 s period. At 300 s a symbol lasts 3.5 s, and a
/// strong echo is read either way.
#[test]
fn an_echo_is_read_in_every_period_with_the_eme_delay_on() {
    let text = "CQ W9XYZ EN52";
    // The period, the submodes, and WSJT-X's count of 3456 samples before it decodes
    // (3.0.2 `widgets/mainwindow.cpp:2200-2209`).
    for (secs, submodes, steps) in [
        (15, &[0, 2][..], 48),
        (30, &[0, 1], 100),
        (60, &[0, 1, 3], 196),
        (120, &[0, 3], 408),
        (300, &[0], 1030),
    ] {
        for &submode in submodes {
            for late in [2.5, 0.0] {
                let mut air = period(7, secs, submode, text, 1450.0, -14.0, late);
                air[steps * 3456..].fill(0);
                let read = |eme_delay| -> Vec<(String, f32)> {
                    let rows = decode_frame_ftol(
                        &air, secs, submode, 200, 4000, 3, "", "", "", 0, RX, 100, eme_delay,
                    );
                    rows.iter()
                        .map(|d| (d.message.trim().to_string(), d.dt))
                        .collect()
                };
                let what = format!("Q65-{secs} submode {submode}, {late} s late");
                let on = read(true);
                assert_eq!(on.len(), 1, "{what}: {on:?}");
                assert_eq!(on[0].0, text, "{what}");
                assert!((on[0].1 - late).abs() < 0.3, "{what}: DT {}", on[0].1);
                if secs < 300 {
                    let off = usize::from(late == 0.0);
                    assert_eq!(read(false).len(), off, "{what}: the control");
                }
            }
        }
    }
}
