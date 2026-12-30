//! JT65 decoded the VHF way (`jt65::decode_frame_vhf`), the way WSJT-X decodes it with "VHF and
//! submode features" on, on signals made here with noise at a known level.

mod air;

use air::minute;
use jt65::{decode_frame, decode_frame_vhf, Decode, Vhf, NMAX};

/// The Rx marker of every test here.
const RX: i32 = 1500;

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

/// Somebody tunes up on the marker for five seconds, 43 dB over the noise. The decoder's own
/// measurement of a signal's width never ends on such a minute, and it is left out.
#[test]
fn a_loud_carrier_for_five_seconds_does_not_hold_the_decoder() {
    let with_carrier = |level: f64| {
        let mut air = minute(52, &[("CQ W9XYZ EN52", 1, 1530.0, -15.0)]);
        for (i, s) in air.iter_mut().enumerate() {
            let turn = std::f64::consts::TAU * 1500.0 * i as f64 / 12_000.0;
            let tone = if (60_000..120_000).contains(&i) {
                level * turn.sin()
            } else {
                0.0
            };
            *s = (f64::from(*s) * 0.04 + tone) as i16;
        }
        texts(&vhf(&air, 1, 50, 0))
            .iter()
            .map(|t| t.to_string())
            .collect::<Vec<_>>()
    };
    assert_eq!(with_carrier(8000.0), [""; 0]);
    assert_eq!(
        with_carrier(0.0),
        ["CQ W9XYZ EN52"],
        "the control: no carrier"
    );
}

/// The capture after a start, a transmission or a pulled cable: part or all of it is silence.
#[test]
fn a_minute_that_is_partly_or_all_silence_is_decoded_to_nothing() {
    let noise = minute(50, &[]);
    for heard in [0, 180_000, 432_000, 540_000] {
        let mut air = vec![0i16; NMAX];
        air[NMAX - heard..].copy_from_slice(&noise[NMAX - heard..]);
        for (ftol_hz, rx) in [(10, RX), (1000, RX), (50, 200), (50, 3990)] {
            let way = Vhf { ftol_hz, sync: 0 };
            let rows = decode_frame_vhf(&air, 1, 200, 4000, 3, "", "", "", rx, way);
            assert!(rows.is_empty(), "{heard}, {ftol_hz} Hz at {rx}: {rows:?}");
        }
    }
    // The control: a tenth of the minute silent, and the station in the rest is read.
    let mut air = minute(51, &[("CQ W9XYZ EN52", 1, 1500.0, -15.0)]);
    air[..60_000].fill(0);
    assert_eq!(texts(&vhf(&air, 1, 50, 0)), ["CQ W9XYZ EN52"]);
}
