//! MSK144's F Tol reaches the decoder through the request's band.
//!
//! The `Mode` trait carries a band (`nfa..=nfb`), and MSK144 has no band to search: it looks
//! F Tol either side of the receive centre. So the band a request carries IS that window,
//! `nfqso ± F Tol` (`modes::msk144_ftol_window`), and an ordinary passband reads as WSJT-X's
//! default 50 Hz.

use modes::{DecodeRequest, ModeKind, NativeSource, SignalSource};

const MSG: &str = "CQ K1ABC FN42";

/// A 15 s period holding one meteor ping of `MSG` centred on `centre_hz`, 4 s in, over light
/// noise.
fn one_ping_at(centre_hz: f32) -> Vec<i16> {
    let kind = ModeKind::MSK144_15;
    let itone = msk144::encode(MSG).expect("the message packs");
    let over = msk144::gen_wave(&itone, 15, 12_000.0, centre_hz).expect("a wave");
    let ping = &over[..3 * 864];
    let mut x = vec![0f32; kind.frame_samples()];
    let mut s = 0x5EED_0F70_u64;
    for v in x.iter_mut() {
        s = s
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        *v = ((s >> 40) as f32 / (1u64 << 24) as f32 - 0.5) * 0.5;
    }
    for (v, p) in x[48_000..].iter_mut().zip(ping) {
        *v += p;
    }
    x.iter().map(|v| (v * 1000.0).round() as i16).collect()
}

fn heard(iwave: &[i16], label_s: i64, nfqso: i32, band: (i32, i32)) -> bool {
    let mut src = NativeSource::from_kind(ModeKind::MSK144_15);
    let req = DecodeRequest {
        nfa: band.0,
        nfb: band.1,
        nfqso,
        frame_time_ms: label_s * 1000,
        ..DecodeRequest::full_band(iwave)
    };
    src.decode(&req).iter().any(|d| d.message.trim() == MSG)
}

/// A ping 120 Hz above the centre: outside F Tol 50, inside F Tol 200.
#[test]
fn a_ping_off_the_centre_decodes_only_inside_the_f_tol_window() {
    let iwave = one_ping_at(1_620.0);
    assert!(
        !heard(&iwave, 15, 1500, modes::msk144_ftol_window(1500, 50)),
        "120 Hz off decoded at F Tol 50"
    );
    assert!(
        heard(&iwave, 30, 1500, modes::msk144_ftol_window(1500, 200)),
        "120 Hz off did not decode at F Tol 200"
    );
}

/// An ordinary passband is not an F Tol: 200..2900 searches the default ±50, so the ping
/// 120 Hz off stays out and one on the centre is heard.
#[test]
fn an_ordinary_passband_searches_the_default_f_tol() {
    assert!(
        !heard(&one_ping_at(1_620.0), 45, 1500, (200, 2900)),
        "a 200..2900 band widened the search"
    );
    assert!(
        heard(&one_ping_at(1_500.0), 60, 1500, (200, 2900)),
        "a ping on the centre was lost under a 200..2900 band"
    );
}
