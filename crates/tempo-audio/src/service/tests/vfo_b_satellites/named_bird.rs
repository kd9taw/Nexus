//! ⭐ THE NEXT KEY GOES OUT ON THE UPLINK OF THE BIRD NAMED ON SCREEN. A pick used to be compared with
//! the pass being worked by its row in the bird's list alone, so another bird picked on the same row
//! (the first one, as a rule) kept the old bird's frequencies under its own name. Real loop, on
//! Nexus's own CI-V and on a rigctld that does to the VFOs what Hamlib's drivers do.

use super::*;
use tempo_app::engine::SatPick;

/// Another bird with both legs on 2 m, on FM.
const SAME_BAND: Transponder = Transponder {
    uplink_centre_hz: 144_350_000,
    downlink_centre_hz: 145_950_000,
    invert: false,
    half_width_hz: 0,
};
/// Up on 70 cm, down on 2 m, on FM.
const CROSS_BAND: Transponder = Transponder {
    uplink_centre_hz: 435_250_000,
    downlink_centre_hz: 145_960_000,
    invert: false,
    half_width_hz: 0,
};
/// An inverting passband, up on 2 m.
const LINEAR: Transponder = Transponder {
    uplink_centre_hz: 145_890_000,
    downlink_centre_hz: 435_730_000,
    invert: true,
    half_width_hz: 20_000,
};
const BEACON: Transponder = Transponder {
    uplink_centre_hz: 0,
    downlink_centre_hz: 145_935_000,
    invert: false,
    half_width_hz: 0,
};

/// How far Doppler takes an uplink from its centre in these scenes, at the most.
const DOPPLER_HZ: u64 = 30_000;

fn pick(e: &mut Engine, name: &str, index: usize, bird: Transponder, now: u64) {
    e.pick_sat(
        SatPick {
            label: format!("{name}|transponder"),
            index,
            transponder: bird,
            alt_uplinks: Vec::new(),
            single_channel_fm: false,
            uplink_cw: false,
            uplink_sideband: None,
            class: if bird.half_width_hz == 0 {
                FM_BIRD
            } else {
                SSB_BIRD
            },
            seen: None,
        },
        now,
    )
    .expect("the pick");
}

/// Can Nexus put `bird`'s uplink on this radio at all?
fn drivable(scene: Scene, bird: Transponder) -> bool {
    let one_band = bird.uplink_centre_hz.abs_diff(bird.downlink_centre_hz) < 4_000_000;
    scene.civ || one_band || !matches!(scene.model, 3081 | 3068 | 3044)
}

impl Pass {
    /// The next PTT, held for eight seconds: where the radio transmitted, if it did.
    fn next_key(&mut self) -> Option<u64> {
        let before = self.keyed_hz().len();
        for _ in 0..40 {
            self.go(1, |e| e.set_ptt(true));
            if self.keyed_hz().len() > before {
                break;
            }
        }
        self.go(6, |e| e.set_ptt(false));
        self.keyed_hz().get(before).copied()
    }

    fn named(&self) -> Option<String> {
        let e = self.engine.lock().unwrap();
        e.sat_transponder_held().map(|(l, _)| l.to_string())
    }
}

/// Another bird, picked in a pass on the row the old one has: its own frequencies, on every road.
#[test]
fn another_bird_on_the_same_row_is_worked_on_its_own_uplink() {
    let mut wrong = Vec::new();
    for scene in ROADS {
        for bird in [SAME_BAND, CROSS_BAND, LINEAR] {
            if !drivable(scene, bird) {
                continue;
            }
            // (Another row was right all along: one radio.)
            let rows = if scene.model == 3085 { 0..2 } else { 0..1 };
            for row in rows {
                let mut p = Pass::new(scene);
                p.pick();
                p.doppler(2);
                p.clock_ms += 3_000;
                let now = p.clock_ms;
                p.go(12, |e| pick(e, "NEW", row, bird, now));
                // The tracker goes on saying that a pass is up, and correcting.
                p.go(3, |e| e.set_sat_pass_engaged(true));
                p.doppler(2);
                let on = p.next_key();
                assert_eq!(p.named().as_deref(), Some("NEW|transponder"));
                if on.is_none_or(|hz| hz.abs_diff(bird.uplink_centre_hz) > DOPPLER_HZ) {
                    wrong.push(format!("{} row {row} {bird:?}: {on:?}", scene.model));
                }
                let listens = p.engine.lock().unwrap().settings().dial_hz();
                if listens.abs_diff(bird.downlink_centre_hz) > DOPPLER_HZ {
                    wrong.push(format!("{} row {row}: listens on {listens}", scene.model));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// A bird with no uplink, or with one frequency for both, takes the old bird's split off the radio.
#[test]
fn a_bird_without_a_split_leaves_none_of_the_old_bird_s_behind() {
    for scene in ROADS {
        for bird in [BEACON, ISS_APRS] {
            let mut p = Pass::new(scene);
            p.pick();
            let now = p.clock_ms;
            p.go(12, |e| pick(e, "NEW", 0, bird, now));
            p.doppler(2);
            let on = p.transmits_on();
            assert!(
                on.abs_diff(bird.downlink_centre_hz) <= DOPPLER_HZ,
                "{scene:?} {bird:?}: still on {on}"
            );
        }
    }
}
