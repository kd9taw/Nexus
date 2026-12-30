//! The VHF way measures a signal's width and leaves it in the decoder, and the ordinary way reads it
//! in submodes B and C. A minute decoded the VHF way must not change what the ordinary way makes of
//! the next one. In a file of its own: the decoder is one per process, and no other test may have
//! left a width in it.

mod air;

use air::minute;
use jt65::{decode_frame, decode_frame_vhf, Vhf};

#[test]
fn the_ordinary_way_is_the_same_after_a_minute_decoded_the_vhf_way() {
    // At the edge of what is read, where the width decides it.
    let weak = minute(
        43,
        &[
            ("CQ W9XYZ EN52", 1, 700.0, -24.0),
            ("K1ABC W9XYZ EN52", 1, 1500.0, -24.0),
        ],
    );
    let ordinary = || -> Vec<String> {
        let rows = decode_frame(&weak, 1, 200, 2900, 3, "", "", "", 1500);
        rows.iter()
            .map(|d| format!("{} {} {} {}", d.message, d.snr, d.dt, d.freq))
            .collect()
    };
    let before = ordinary();
    assert_eq!(before.len(), 1, "the control reads one: {before:?}");
    let other = minute(43, &[("CQ W9XYZ EN52", 1, 1500.0, -15.0)]);
    let way = Vhf {
        ftol_hz: 50,
        sync: 0,
    };
    let rows = decode_frame_vhf(&other, 1, 200, 4000, 3, "", "", "", 1500, way);
    assert_eq!(rows[0].message, "CQ W9XYZ EN52");
    assert_eq!(ordinary(), before);
}
