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

    /// Not known of a radio: does an A/B split outlive satellite mode? In these scenes it does not.
    fn satellite_mode_ends_a_split(&self) {
        if let On::Civ(regs) = &self.on {
            let mut r = regs.lock().unwrap();
            r.split &= !r.satmode;
        }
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

/// The radios of the refusals: what is refused is each scene's own second bird.
const HAMLIB: [Scene; 7] = [
    HAMLIB_9700_SAME_BAND,
    IC9100,
    IC910,
    FTDX3000,
    IC705,
    IC7100,
    FT991,
];

impl Pass {
    fn refuses_uplinks(&self, on: bool) {
        match &self.on {
            On::Hamlib(vfos, _) => vfos.lock().unwrap().refuses_uplink = on,
            On::Civ(_) => panic!("scene"),
        }
    }

    fn cat_line(&self) -> String {
        self.engine.lock().unwrap().snapshot().radio.cat_detail
    }

    fn uplink_missing(&self) -> bool {
        let e = self.engine.lock().unwrap();
        e.snapshot().radio.tx_sat_uplink_missing
    }

    /// Shut, for the uplink, with the reason in the CAT status; and the bird is still received and
    /// followed.
    fn shut_for_the_uplink(&mut self, what: &str, reason: &str) {
        assert_eq!(self.next_key(), None, "{what}: keyed");
        assert!(self.uplink_missing(), "{what}: the lock says why");
        let said = self.cat_line();
        assert!(said.contains(reason), "{what}: {said}");
        let before = self.receives_on();
        self.doppler(2);
        assert_ne!(self.receives_on(), before, "{what}: Doppler goes on");
        assert_eq!(self.next_key(), None, "{what}: and after Doppler");
    }
}

/// ⛔ A NEW BIRD'S UPLINK REFUSED: the radio stays on the old one's, so no key goes out until an uplink
/// is taken, the bird is let go or the operator tunes; and each of the three opens it.
#[test]
fn a_refused_uplink_shuts_transmit_until_there_is_one_or_the_bird_is_gone() {
    for scene in HAMLIB {
        // Refused by the radio, and by Nexus where it cannot put this uplink on this radio.
        let nexus = !drivable(scene, CROSS_BAND);
        let bird = if nexus { CROSS_BAND } else { SAME_BAND };
        for by_nexus in [false, true] {
            if by_nexus && !nexus {
                continue;
            }
            let bird = if by_nexus { bird } else { SAME_BAND };
            for way_out in ["taken", "let go", "tuned"] {
                // With a pass worked before, and as the first bird.
                for worked in [true, false] {
                    let what = format!("{} {by_nexus} {way_out} {worked}", scene.model);
                    let mut p = Pass::new(scene);
                    if worked {
                        p.pick();
                        p.doppler(1);
                    }
                    p.refuses_uplinks(!by_nexus);
                    let now = p.clock_ms;
                    p.go(12, |e| {
                        pick(e, "NEW", 0, bird, now);
                        e.set_sat_pass_engaged(true);
                    });
                    let reason = if by_nexus {
                        "This uplink was not driven"
                    } else {
                        "The radio did not take the satellite uplink"
                    };
                    p.shut_for_the_uplink(&what, reason);
                    p.refuses_uplinks(false);
                    let (wanted, label) = match way_out {
                        "taken" => {
                            let now = p.clock_ms;
                            p.go(12, |e| pick(e, "NEXT", 0, ISS_VOICE, now));
                            (ISS_VOICE.uplink_centre_hz, Some("NEXT|transponder"))
                        }
                        "let go" => {
                            p.go(12, |e| e.set_sat_transponder(None));
                            (p.engine.lock().unwrap().settings().dial_hz(), None)
                        }
                        _ => {
                            p.go(12, |e| {
                                e.set_sat_transponder(None);
                                e.set_frequency(145.5, "2m", "USB");
                            });
                            (145_500_000, None)
                        }
                    };
                    let on = p.next_key();
                    assert_eq!(p.named().as_deref(), label, "{what}");
                    assert!(
                        on.is_some_and(|hz| hz.abs_diff(wanted) <= DOPPLER_HZ),
                        "{what}: {on:?}, not {wanted}"
                    );
                }
            }
        }
    }
}

/// The radio reading its split off does not open it: simplex is the bird's downlink.
#[test]
fn split_read_off_does_not_open_transmit_on_the_downlink() {
    let mut p = Pass::new(IC705);
    p.refuses_uplinks(true);
    let now = p.clock_ms;
    p.go(12, |e| pick(e, "NEW", 0, SAME_BAND, now));
    p.go(5, |e| e.observe_rig_split(false, None));
    assert_eq!(p.next_key(), None);
    assert!(p.uplink_missing());
}

/// ⛔ A step of the bird's own uplink refused once is left to the next step, as before.
#[test]
fn one_refused_step_of_the_uplink_that_stands_is_left_to_the_next() {
    let mut p = Pass::new(IC705);
    p.pick();
    p.doppler(1);
    p.refuses_uplinks(true);
    p.doppler(1);
    assert!(!p.uplink_missing());
    p.refuses_uplinks(false);
    p.doppler(1);
    let on = p.next_key();
    assert!(on.is_some_and(|hz| hz.abs_diff(RS44.uplink_centre_hz) <= DOPPLER_HZ));
}

/// ⭐ RANDOM ORDERS of birds, rows, passes, refusals, Doppler, tunes, letting go and keys: a key goes
/// out on the uplink of the bird named on screen, or not at all. With no bird held, or on one without
/// an uplink of its own, it goes out on the dial or the split shown.
#[test]
fn in_any_order_a_key_goes_out_on_the_uplink_of_the_bird_named() {
    let birds = [
        ("SAME", SAME_BAND),
        ("CROSS", CROSS_BAND),
        ("LINEAR", LINEAR),
        ("ISS", ISS_VOICE),
        ("BEACON", BEACON),
    ];
    let (mut wrong, mut keys, mut held) = (Vec::new(), 0, 0);
    let runs = std::env::var("NAMED_BIRD_RUNS").map_or(3, |n| n.parse().unwrap());
    for run in 0..runs {
        for (n, scene) in ROADS.into_iter().enumerate() {
            let mut seed = 0x9E37_79B9_7F4A_7C15_u64.wrapping_mul(run * 100 + n as u64 + 1);
            let mut roll = move |of: u64| {
                seed ^= seed << 13;
                seed ^= seed >> 7;
                seed ^= seed << 17;
                (seed >> 11) % of
            };
            let mut p = Pass::new(scene);
            let mut did = Vec::new();
            for _ in 0..14 {
                let steps = roll(8) as usize;
                match roll(10) {
                    0..=3 => {
                        let (name, bird) = birds[roll(5) as usize];
                        let row = roll(2) as usize;
                        let now = p.clock_ms;
                        did.push(format!("pick {name}/{row}"));
                        p.go(steps, |e| pick(e, name, row, bird, now));
                    }
                    4 => {
                        did.push("the pass is up".into());
                        p.go(steps, |e| {
                            let held = e.sat_transponder_held().is_some();
                            e.set_sat_pass_engaged(held);
                        });
                    }
                    5 => {
                        did.push("Doppler".into());
                        p.doppler(1);
                    }
                    6 => {
                        did.push("let go".into());
                        p.go(steps, |e| e.set_sat_transponder(None));
                    }
                    7 => {
                        did.push("tune 145.500".into());
                        p.go(steps, |e| e.set_frequency(145.5, "2m", "USB"));
                    }
                    _ if !scene.civ => {
                        let on = roll(2) == 0;
                        did.push(format!("refuses uplinks {on}"));
                        p.refuses_uplinks(on);
                    }
                    _ => {}
                }
                p.satellite_mode_ends_a_split();
                if roll(3) != 0 {
                    continue;
                }
                let on = p.next_key();
                did.push(format!("KEY {on:?}"));
                let Some(on) = on else {
                    held += 1;
                    continue;
                };
                keys += 1;
                let (dial, split) = {
                    let e = p.engine.lock().unwrap();
                    let radio = e.snapshot().radio;
                    (e.settings().dial_hz(), radio.split_tx_mhz)
                };
                let named = p.named();
                let bird = birds
                    .iter()
                    .find(|(name, _)| named == Some(format!("{name}|transponder")))
                    .filter(|(_, bird)| bird.uplink_centre_hz != 0);
                // The operator tuned away from a bird still held: the dial, as before.
                let away =
                    bird.is_some_and(|(_, b)| dial.abs_diff(b.downlink_centre_hz) > DOPPLER_HZ);
                let right = match bird {
                    Some((_, b)) if !away => on.abs_diff(b.uplink_centre_hz) <= DOPPLER_HZ,
                    _ => {
                        let shown = split.map_or(dial, |mhz| (mhz * 1e6).round() as u64);
                        on.abs_diff(shown) <= DOPPLER_HZ
                    }
                };
                if !right {
                    wrong.push(format!(
                        "{} own CI-V {}: {named:?}, dial {dial}, keyed on {on}: {}",
                        scene.model,
                        scene.civ,
                        did.join(", ")
                    ));
                }
            }
            p.satellite_mode_ends_a_split();
            // Never shut for good: let go and tuned, it keys on the dial.
            if !scene.civ {
                p.refuses_uplinks(false);
            }
            p.go(12, |e| e.set_sat_transponder(None));
            p.go(12, |e| e.set_frequency(145.5, "2m", "USB"));
            let on = p.next_key();
            if on != Some(145_500_000) {
                wrong.push(format!(
                    "{} at the end {on:?}: {}",
                    scene.model,
                    did.join(", ")
                ));
            }
        }
    }
    eprintln!("RANDOM keys {keys} held {held} wrong {}", wrong.len());
    assert!(keys > 40, "scene: {keys} keys");
    assert!(
        wrong.is_empty(),
        "{} wrong: {:#?}",
        wrong.len(),
        &wrong[..wrong.len().min(12)]
    );
}
