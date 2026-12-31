//! The help FT2's decoder takes from the calls it is given: it expects the frames this station
//! RECEIVES, my call first and the other station's second, as WSJT-X's does in FT8 and FT4.

use ft2::{decode_frame, encode, gen_wave, Decode, NMAX, SAMPLE_RATE};

const ME: &str = "W9XYZ";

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
    fn gauss(&mut self) -> f64 {
        (-2.0 * (self.uniform() + 1e-15).ln()).sqrt()
            * (std::f64::consts::TAU * self.uniform()).cos()
    }
}

/// The app's early pass: 2.6 s of audio, noise and, if given, one station 0.1 s late at `snr` dB in
/// 2500 Hz.
fn early_pass(sent: Option<(&str, f64)>, seed: u64) -> Vec<i16> {
    let mut rng = Rng(seed * 0x1_0000_0001);
    let mut audio: Vec<f64> = (0..NMAX).map(|_| rng.gauss()).collect();
    if let Some((msg, snr)) = sent {
        let wave = gen_wave(&encode(msg).expect("packs"), 1512.0).expect("wave");
        let amp = (2.0 * 2500.0 / 6000.0 * 10f64.powf(snr / 10.0)).sqrt();
        for (x, w) in audio[1200..].iter_mut().zip(&wave) {
            *x += amp * f64::from(*w);
        }
    }
    audio[(2.6 * SAMPLE_RATE) as usize..].fill(0.0);
    audio.iter().map(|x| (x * 100.0) as i16).collect()
}

fn decode(iwave: &[i16], ndepth: i32, his: &str) -> Vec<Decode> {
    decode_frame(iwave, 200, 2900, ndepth, ME, his, 1500)
}

/// A weak station I am working is heard at every step of the contact, from its answer to its 73. At
/// -15 dB the calls make the difference: without them Norm hears about 1 of 25.
#[test]
fn the_station_i_work_is_heard_at_every_step() {
    let mut heard = Vec::new();
    for (k, last) in ["EN52", "-10", "R-10", "RRR", "RR73", "73"]
        .iter()
        .enumerate()
    {
        let msg = format!("{ME} KD9TAW {last}");
        let n = (0..12u64)
            .filter(|i| {
                let iwave = early_pass(Some((&msg, -15.0)), 100 * k as u64 + i);
                decode(&iwave, 2, "KD9TAW").iter().any(|d| d.message == msg)
            })
            .count();
        heard.push((*last, n));
    }
    println!("{heard:?}");
    assert!(heard.iter().all(|h| h.1 >= 3), "of 12 each: {heard:?}");
}

/// My call alone helps a caller I do not know yet, with a grid as in a plain contact and with the
/// Field Day exchange, whose frame has the other call one bit earlier.
#[test]
fn my_call_helps_a_caller_and_a_field_day_exchange() {
    for msg in ["W9XYZ KD9TAW EN52", "W9XYZ KD9TAW 2B EMA"] {
        let helped = (0..60u64)
            .flat_map(|seed| decode(&early_pass(Some((msg, -14.0)), 1000 + seed), 2, ""))
            .filter(|d| d.message == msg && d.ap_type == 2)
            .count();
        println!("{msg}: {helped} of 60");
        assert!(helped >= 3, "{msg}: my call helped {helped} of 60 times");
    }
}

/// A call that does not pack as a standard one gives no help and does no harm.
#[test]
fn a_compound_call_of_mine_leaves_the_rest_alone() {
    let iwave = early_pass(Some(("CQ KD9TAW EN52", -8.0)), 1);
    let found = decode_frame(&iwave, 200, 2900, 2, "PJ4/W9XYZ", "KD9TAW", 1500);
    assert!(
        found.iter().any(|d| d.message == "CQ KD9TAW EN52"),
        "{found:?}"
    );
}

/// With a prefix a call packs as the plain call under it, so the help would look for another
/// station's frames: "W9XYZ KD9TAW EN52" for PJ4/W9XYZ. It is given only for a call that comes back
/// from the packing as it went in. Without that rule every seed here is a decode with help.
#[test]
fn a_call_with_a_prefix_is_not_taken_for_the_call_under_it() {
    let sent = "W9XYZ KD9TAW EN52";
    for seed in [1001, 1007, 1011] {
        let iwave = early_pass(Some((sent, -14.0)), seed);
        let found = decode_frame(&iwave, 200, 2900, 2, "PJ4/W9XYZ", "", 1500);
        assert!(!found.iter().any(|d| d.ap_type == 2), "{seed}: {found:?}");
        // The same frame does get the help when the plain call is mine.
        let mine = decode(&iwave, 2, "");
        assert!(mine.iter().any(|d| d.ap_type == 2), "{seed}: {mine:?}");
    }
    for seed in [1000, 1003, 1004] {
        let iwave = early_pass(Some(("W9XYZ KD9TAW RR73", -14.5)), seed);
        let found = decode(&iwave, 2, "PJ4/KD9TAW");
        assert!(!found.iter().any(|d| d.ap_type == 3), "{seed}: {found:?}");
        let his = decode(&iwave, 2, "KD9TAW");
        assert!(his.iter().any(|d| d.ap_type == 3), "{seed}: {his:?}");
    }
}

/// Noise does not call me. On Deep these passes would without the rules, each for one rule:
/// - my call alone gets no slow search: "W9XYZ/R TE8YKJ R QH99", seed 50313;
/// - both calls are tried within 50 Hz of the QSO frequency only: "W9XYZ AG23 50", seed 91203, on
///   936 Hz, 564 Hz from the QSO frequency and then 64 Hz;
/// - what the slow search finds with both calls must reach the quality line: "W9XYZ K1ABC R II27",
///   seed 201020, and "W9XYZ K1ABC IQ24", seed 202143, both on the QSO frequency.
#[test]
fn noise_does_not_call_me() {
    let deep = [
        (50313, 1500),
        (91203, 1500),
        (91203, 1000),
        (201020, 757),
        (202143, 1907),
    ];
    let passes = (0..40)
        .map(|seed| (seed, 2, 1500))
        .chain(deep.map(|(seed, nfqso)| (seed, 3, nfqso)));
    for (seed, ndepth, nfqso) in passes {
        let found = decode_frame(
            &early_pass(None, seed),
            200,
            2900,
            ndepth,
            ME,
            "K1ABC",
            nfqso,
        );
        assert!(
            !found.iter().any(|d| d.message.starts_with(ME)),
            "seed {seed}, depth {ndepth}, QSO on {nfqso} Hz: {found:?}"
        );
    }
}
