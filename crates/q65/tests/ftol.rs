//! Q65 with the operator's F Tol (`q65::decode_frame_ftol`), on signals made here with noise at a
//! known level.

use q65::{decode_frame, decode_frame_ftol, encode, gen_wave, lead_in_secs, nmax, Decode};

/// The Rx marker of every test here.
const RX: i32 = 1500;
/// Who works whom.
const CALLS: [&str; 3] = ["K1ABC", "W9XYZ", "EN52"];

/// A minute of noise from `seed` with `text` in it, Q65-60A at `hz`, `db` over the noise in
/// 2500 Hz as WSJT-X counts it, `late` seconds after its time.
fn minute(seed: u64, text: &str, hz: f32, db: f64, late: f32) -> Vec<i16> {
    const SIGMA: f64 = 1000.0;
    let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut uniform = || {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        (x >> 11) as f64 / (1u64 << 53) as f64
    };
    let mut air: Vec<f64> = (0..nmax(60))
        .map(|_| {
            let r = (-2.0 * uniform().max(1e-300).ln()).sqrt();
            SIGMA * r * (std::f64::consts::TAU * uniform()).cos()
        })
        .collect();
    let wave = gen_wave(&encode(text).expect("packs"), 60, 0, 12_000.0, hz).unwrap();
    let level = SIGMA * (2.0 * 10f64.powf(db / 10.0) * 2500.0 / 6000.0).sqrt();
    let from = ((lead_in_secs(60) + late) * 12_000.0) as usize;
    for (s, w) in air[from..].iter_mut().zip(&wave) {
        *s += level * f64::from(*w);
    }
    air.iter().map(|s| s.round() as i16).collect()
}

fn ftol(air: &[i16], [my, his, grid]: [&str; 3], hz: i32) -> Vec<String> {
    texts(&decode_frame_ftol(
        air, 60, 0, 200, 4000, 3, my, his, grid, 0, RX, hz,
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
