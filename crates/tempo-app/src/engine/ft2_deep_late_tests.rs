//! FT2 on Decode depth Deep, on a computer it runs late on: its one pass starts at 2.6 s of 3.75,
//! and the radio loop reports a period whose end it was still running at. The FT screen's note
//! (`DecodeLoad::deep_late`) comes when 4 of the last 8 such passes ran late, goes when 8 in a row
//! were in time, and is only ever said: what the next decode runs is the same with it as without.

use super::*;

fn station(tier: Tier, depth: u8) -> Engine {
    let mut e = Engine::new("W9XYZ", "EN37", 0);
    let mut s = e.settings().clone();
    s.decode_depth = depth;
    s.ft8_decoder = crate::settings::DecoderStyle::Standard;
    s.ft4_decoder = crate::settings::DecoderStyle::Standard;
    e.apply_settings(s);
    e.set_tier(tier);
    e
}

/// One pass over a silent period, still running at the period's end when `late`: the radio loop
/// reports that, and the pass lands after it.
fn pass(e: &mut Engine, kind: DecodePass, late: bool) {
    let job = e.build_decode_job(vec![0.0; e.active_capture_samples()], 1, kind);
    let result = run_decode_job(job);
    if late {
        e.note_dropped_decode();
    }
    let _ = e.apply_decode_result(result);
}

fn ft2(e: &mut Engine, late: &[bool]) {
    for &l in late {
        pass(e, DecodePass::Early, l);
    }
}

fn said(e: &Engine) -> bool {
    e.snapshot().decode_load.is_some_and(|l| l.deep_late)
}

fn late_station() -> Engine {
    let mut e = station(Tier::Ft2, 3);
    ft2(&mut e, &[true; 4]);
    assert!(said(&e), "the scene: said");
    e
}

#[test]
fn it_is_said_when_four_of_the_last_eight_passes_ran_late() {
    let mut e = station(Tier::Ft2, 3);
    ft2(&mut e, &[false; 20]);
    assert!(!said(&e), "in time");
    ft2(&mut e, &[true, true, true]);
    assert!(!said(&e), "three");
    ft2(&mut e, &[false, false, false, false, false]);
    ft2(&mut e, &[true]);
    assert!(!said(&e), "the first of the four is nine passes back");
    ft2(&mut e, &[true, true, true]);
    assert!(said(&e), "four of the last eight");
}

#[test]
fn it_goes_after_eight_in_a_row_in_time_and_does_not_flicker() {
    let mut e = late_station();
    // Every third pass late: under the four of eight that bring it, and it stays.
    for _ in 0..10 {
        ft2(&mut e, &[false, false, true]);
        assert!(said(&e));
    }
    ft2(&mut e, &[false; 7]);
    assert!(said(&e), "seven in a row");
    ft2(&mut e, &[false]);
    assert!(!said(&e), "eight in a row");
    // And one late pass now and then does not bring it back.
    for _ in 0..10 {
        ft2(&mut e, &[false, false, true]);
        assert!(!said(&e));
    }
}

#[test]
fn it_goes_at_once_with_another_depth_and_counts_afresh() {
    for depth in [1, 2] {
        let mut e = late_station();
        e.set_decode_depth(depth);
        assert!(!said(&e), "depth {depth}, before its first pass");
        // Late there too: the words are about Deep.
        ft2(&mut e, &[true; 8]);
        assert!(!said(&e), "depth {depth}");
        e.set_decode_depth(3);
        assert!(!said(&e), "back on Deep, before a pass");
        ft2(&mut e, &[true; 3]);
        assert!(!said(&e));
        ft2(&mut e, &[true]);
        assert!(said(&e), "and still late");
    }
}

#[test]
fn it_counts_afresh_on_another_band_or_mode() {
    let mut e = late_station();
    e.set_frequency(7.052, "40m", "USB");
    assert!(!said(&e), "another band");
    ft2(&mut e, &[true; 3]);
    assert!(!said(&e));
    ft2(&mut e, &[true]);
    assert!(said(&e));
    e.set_tier(Tier::Ft8);
    assert!(!said(&e), "another mode");
    e.set_tier(Tier::Ft2);
    ft2(&mut e, &[false]);
    assert!(!said(&e), "and back");
}

/// A slow decode that is not FT2's 2.6 s pass (Decode, or the boundary's own) is not held against it.
#[test]
fn only_the_pass_that_ran_late_counts() {
    let mut e = station(Tier::Ft2, 3);
    for kind in [DecodePass::Redecode, DecodePass::Boundary] {
        for _ in 0..8 {
            pass(&mut e, kind, true);
            ft2(&mut e, &[false]);
        }
        assert!(!said(&e), "{kind:?}");
    }
}

#[test]
fn no_other_mode_says_it() {
    for tier in [Tier::Ft8, Tier::Ft4] {
        let mut e = station(tier, 3);
        for _ in 0..8 {
            pass(&mut e, DecodePass::Boundary, true);
        }
        assert!(!said(&e), "{tier:?}");
    }
}

/// Said, and nothing else: the depth handed to the decoder and the operator's setting stay Deep.
#[test]
fn the_depth_stays_the_operators() {
    let e = late_station();
    let mut quick = station(Tier::Ft2, 3);
    ft2(&mut quick, &[false; 4]);
    for kind in [
        DecodePass::Early,
        DecodePass::Boundary,
        DecodePass::Redecode,
    ] {
        let depth = |e: &Engine| {
            e.build_decode_job(vec![0.0; e.active_capture_samples()], 1, kind)
                .ndepth
        };
        assert_eq!((depth(&e), depth(&quick)), (3, 3), "{kind:?}");
    }
    assert_eq!(e.settings().decode_depth, 3);
    assert_eq!(e.snapshot().radio.decode_depth, 3);
}
