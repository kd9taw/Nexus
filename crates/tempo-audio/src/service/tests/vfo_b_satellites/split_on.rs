//! ⛔ SPLIT ON DURING A PASS IS THE UPLINK, AND WITH SPLIT OFF NOTHING TRANSMITS ON THE DOWNLINK. The
//! screen asks for its receive dial and an offset, there the satellite's downlink: a screen just opened
//! put the transmitter on 435.652. And SPLIT off left it on the downlink until the next correction,
//! which came when the Doppler shift had moved on far enough: seconds, or more than a minute. On every
//! radio and road, on the real loop.

use super::*;
use tempo_core::doppler::{tuning, DopplerState};

/// SPLIT as a screen just opened presses it: +5 from the receive dial.
fn split_on(p: &mut Pass) -> Result<(), String> {
    let mut said = Ok(());
    p.go(14, |e| {
        let tx = e.settings().dial_mhz + 0.005;
        said = e.request_operator_split(Some(tx));
    });
    said
}

fn split_off(p: &mut Pass) {
    p.go(20, |e| e.request_operator_split(None).unwrap());
}

/// The satellite's uplink now, for the operator `offset_hz` up its downlink.
fn uplink_now(p: &Pass, offset_hz: i64) -> u64 {
    tuning(&p.scene.bird, DopplerState { offset_hz }, p.rate).uplink_hz
}

fn uplink_missing(p: &Pass) -> bool {
    let radio = p.engine.lock().unwrap().snapshot().radio;
    assert!(!(radio.tx_sat_uplink_missing && radio.tx_allowed));
    radio.tx_sat_uplink_missing
}

/// A pass worked, its uplink on the radio and corrected once.
fn worked(s: Scene) -> Pass {
    let mut p = Pass::new(s);
    p.pick();
    p.doppler(1);
    assert_eq!(p.transmits_on(), uplink_now(&p, 0), "{s:?}: scene");
    assert!(p.may_key() && !uplink_missing(&p), "{s:?}: scene");
    p
}

#[test]
fn split_on_puts_the_transmitter_back_on_the_uplink() {
    let mut wrong = Vec::new();
    for s in ROADS {
        for what in ["at once", "after a downlink correction", "tuned 3 kHz up"] {
            // A channel has no passband to tune in.
            if what == "tuned 3 kHz up" && s.bird.half_width_hz == 0 {
                continue;
            }
            let mut p = worked(s);
            split_off(&mut p);
            let mut offset = 0;
            match what {
                "after a downlink correction" => {
                    // 0.02 km/s: 29 Hz on 70 cm, a correction, which brings the uplink back by
                    // itself; 10 Hz on 2 m, none.
                    p.clock_ms += 15_000;
                    p.rate += 0.02;
                    let (rate, now) = (p.rate, p.clock_ms);
                    p.go(6, |e| {
                        e.sat_doppler_tick(rate, now, false);
                    });
                }
                "tuned 3 kHz up" => {
                    offset = 3_000;
                    p.go(10, |e| {
                        let dial = e.settings().dial_mhz + 0.003;
                        e.set_frequency(dial, "70cm", "USB");
                    });
                }
                _ => {}
            }
            let before = p.transmits_on();
            let back = p.may_key();
            assert!(
                !back || what == "after a downlink correction",
                "{s:?} {what}"
            );
            let said = if back { Ok(()) } else { split_on(&mut p) };
            let (on, up) = (p.transmits_on(), uplink_now(&p, offset));
            // The passband position is worked out from a dial in whole Hz.
            if said != Ok(()) || on.abs_diff(up) > 2 || !p.may_key() {
                wrong.push(format!(
                    "model {} own CI-V {} {what}: off on {before}, then {said:?} on {on}, uplink {up}",
                    s.model, s.civ
                ));
                continue;
            }
            let (hz, _) = p.ptt(what);
            assert_eq!(hz, on, "{s:?} {what}");
            // Steered as before.
            p.doppler(1);
            assert!(
                p.transmits_on().abs_diff(uplink_now(&p, offset)) <= 2,
                "{s:?} {what}: corrected still"
            );
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// ⛔ PTT held with SPLIT off keys nothing, and says why; and every way out opens it.
#[test]
fn nothing_is_keyed_on_the_downlink_with_split_off() {
    let mut wrong = Vec::new();
    for s in ROADS {
        for way in ["SPLIT on", "a correction", "let go", "Doppler off", "over"] {
            let mut p = worked(s);
            split_off(&mut p);
            let keyed = p.keyed_hz().len();
            p.go(10, |e| {
                e.set_ptt(true);
            });
            p.go(6, |e| {
                e.set_ptt(false);
            });
            if p.keyed_hz().len() != keyed || !uplink_missing(&p) {
                wrong.push(format!(
                    "model {} own CI-V {}: keyed on {:?}",
                    s.model,
                    s.civ,
                    p.keyed_hz()
                ));
                break;
            }
            match way {
                "SPLIT on" => split_on(&mut p).unwrap(),
                "a correction" => p.doppler(1),
                "let go" => p.go(20, |e| {
                    e.set_sat_transponder(None);
                }),
                "Doppler off" => p.go(20, |e| {
                    let mut set = e.settings().clone();
                    set.sat_doppler_off = true;
                    e.apply_settings(set);
                }),
                _ => p.go(20, |e| e.end_sat_pass("bird")),
            }
            assert!(p.may_key() && !uplink_missing(&p), "{s:?} {way}");
            let steered = matches!(way, "SPLIT on" | "a correction");
            p.go(10, |e| {
                e.set_ptt(true);
            });
            let on = p.keyed_hz().last().copied();
            let expect = if steered {
                uplink_now(&p, 0)
            } else {
                p.engine.lock().unwrap().settings().dial_hz()
            };
            assert_eq!(p.keyed_hz().len(), keyed + 1, "{s:?} {way}");
            assert_eq!(on, Some(expect), "{s:?} {way}");
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// ⛔ SPLIT off, then on, under a PTT held all the while: the over ends before the split comes off, and
/// the next one is on the uplink. At no moment is the transmitter keyed on the downlink.
#[test]
fn split_off_and_on_under_a_held_ptt_never_transmits_on_the_downlink() {
    let mut wrong = Vec::new();
    for s in ROADS {
        let mut p = worked(s);
        p.go(6, |e| {
            e.set_ptt(true);
        });
        let up = uplink_now(&p, 0);
        assert_eq!(p.keyed_hz(), [up], "{s:?}: scene");
        let from = p.wire().len();
        // The operator's hand stays on the key.
        for step in 0..60 {
            p.go(1, |e| {
                if step == 0 {
                    e.request_operator_split(None).unwrap();
                }
                if step == 30 {
                    let tx = e.settings().dial_mhz + 0.005;
                    let _ = e.request_operator_split(Some(tx));
                }
                e.set_ptt(true);
            });
        }
        let off_uplink: Vec<u64> = match &p.on {
            On::Hamlib(vfos, _) => {
                let on_air = vfos.lock().unwrap().on_air.clone();
                on_air.into_iter().filter(|hz| *hz != up).collect()
            }
            // The unkey (1C 00 00) goes out ahead of split off (0F 00) and satellite mode off (16 5A 00).
            On::Civ(_) => {
                let sent = p.wire()[from..].to_vec();
                let at = |frame: &str| sent.iter().position(|l| l[8..].starts_with(frame));
                let off = [at("0F00FD"), at("165A00FD")].into_iter().flatten().min();
                let unkey = at("1C0000FD");
                assert!(off.is_some(), "{s:?}: split came off: {sent:?}");
                if unkey.is_some_and(|unkey| Some(unkey) < off) {
                    Vec::new()
                } else {
                    vec![p.engine.lock().unwrap().settings().dial_hz()]
                }
            }
        };
        let keyed = p.keyed_hz();
        if !off_uplink.is_empty() || keyed.iter().any(|hz| *hz != up) {
            wrong.push(format!(
                "model {} own CI-V {}: keyed on {keyed:?}, moved to {off_uplink:?}",
                s.model, s.civ
            ));
        }
        assert!(p.may_key(), "{s:?}: on the uplink again");
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// Picked and not up yet: SPLIT off locks transmit there too, for the dial is the downlink; and SPLIT on is
/// the uplink as the pick wrote it, open once the radio has it.
#[test]
fn before_the_pass_split_on_is_the_picked_uplink() {
    for s in ROADS {
        let mut p = Pass::new(s);
        p.pick_for(0);
        p.go(12, |e| e.set_sat_pass_engaged(false));
        assert_eq!(p.transmits_on(), s.bird.uplink_centre_hz, "{s:?}: scene");
        split_off(&mut p);
        assert!(!p.may_key() && uplink_missing(&p), "{s:?}");
        assert_eq!(split_on(&mut p), Ok(()), "{s:?}");
        assert_eq!(p.transmits_on(), s.bird.uplink_centre_hz, "{s:?}");
        assert!(p.may_key() && !uplink_missing(&p), "{s:?}");
    }
}
