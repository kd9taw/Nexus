//! ⛔ THE SPLIT − AND + ON A SATELLITE PASS. The buttons count from the receive dial, which on a pass is
//! the bird's downlink: one press asked for 435.550 with the uplink on 145.960, and the transmitter went
//! to the downlink's band. While Nexus steers the uplink the station refuses them, whoever presses.
//! SPLIT off goes through, and so does every press where Nexus steers nothing.

use super::*;
use tempo_app::engine::SPLIT_STEERED;

/// What a press sends: the receive dial and an offset.
fn press(e: &mut Engine, khz: f64) -> Result<(), String> {
    let tx = e.settings().dial_mhz + khz / 1000.0;
    e.request_operator_split(Some(tx))
}

/// The offsets a press can ask for: as far as the buttons reach (what one press on a two-band bird
/// asked for), one press past the +5 the operator had before the pass, and one off the uplink itself.
fn offsets(p: &Pass) -> [f64; 5] {
    let e = p.engine.lock().unwrap();
    let uplink = (e.split_tx_mhz().unwrap_or(145.0) - e.settings().dial_mhz) * 1000.0;
    [-90.0, 90.0, 6.0, uplink - 1.0, uplink + 1.0]
}

/// The commands that move a VFO, a split or satellite mode, of what the radio was sent since `from`.
fn moves(p: &Pass, from: usize) -> Vec<String> {
    let moves = |line: &String| match &p.on {
        On::Hamlib(..) => ["S ", "I ", "X ", "F ", "V "]
            .iter()
            .any(|w| line.starts_with(w)),
        // FE FE to from COMMAND [data] FD, two characters a byte: longer than its own read.
        On::Civ(_) => match line.get(8..10) {
            Some("05" | "07") => true,
            Some("0F") => line.len() > 12,
            Some("25" | "26") => line.len() > 14,
            Some("16") => line.get(10..12) == Some("5A") && line.len() > 14,
            _ => false,
        },
    };
    p.wire()[from..]
        .iter()
        .filter(|l| moves(l))
        .cloned()
        .collect()
}

/// On every radio and road, with a split of the operator's own standing before the pick or none:
/// refused, nothing sent, the uplink stands and goes on being corrected, and the next key is on it.
#[test]
fn a_press_never_moves_an_uplink_nexus_steers() {
    let mut wrong = Vec::new();
    for s in ROADS {
        for before in [false, true] {
            let mut p = Pass::new(s);
            if before {
                p.go(10, |e| press(e, 5.0).unwrap());
                assert_eq!(p.transmits_on(), 145_905_000, "{s:?}: scene");
            }
            p.pick();
            p.doppler(1);
            let up = p.uplink();
            assert_eq!(p.transmits_on(), up, "{s:?}: scene");
            for khz in offsets(&p) {
                let from = p.wire().len();
                let mut said = Ok(());
                p.go(10, |e| said = press(e, khz));
                let (sent, on) = (moves(&p, from), p.transmits_on());
                if said != Err(SPLIT_STEERED.to_string()) || !sent.is_empty() || on != up {
                    wrong.push(format!(
                        "model {} own CI-V {} split before {before}, {khz:+.0} kHz: {said:?}, \
                         transmits on {on}, uplink {up}, sent {sent:?}",
                        s.model, s.civ
                    ));
                }
            }
            if !wrong.is_empty() {
                continue;
            }
            p.doppler(1);
            assert_ne!(p.uplink(), up, "{s:?}: corrected still");
            let (hz, uplink) = p.ptt("after the presses");
            assert_eq!(hz, uplink, "{s:?}");
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// Pressed during an over of the pass, too: nothing is written into it.
#[test]
fn a_press_during_an_over_of_the_pass_is_refused() {
    for s in ROADS {
        let mut p = Pass::new(s);
        p.pick();
        p.doppler(1);
        p.go(6, |e| {
            e.set_ptt(true);
        });
        assert_eq!(p.keyed_hz(), [p.uplink()], "{s:?}: scene");
        let (from, up) = (p.wire().len(), p.uplink());
        for khz in offsets(&p) {
            let mut said = Ok(());
            p.go(5, |e| said = press(e, khz));
            assert_eq!(said, Err(SPLIT_STEERED.to_string()), "{s:?} {khz}");
        }
        assert!(moves(&p, from).is_empty(), "{s:?}: {:?}", moves(&p, from));
        p.go(6, |e| {
            e.set_ptt(false);
        });
        assert_eq!(p.transmits_on(), up, "{s:?}");
    }
}

/// …and during an over at the radio's own microphone, which goes on where it is.
#[test]
fn a_press_during_a_hand_mic_over_of_the_pass_is_refused() {
    for s in [HAMLIB_9700_SAME_BAND, IC9100, IC910, IC705_SAME_BAND] {
        let mut p = Pass::new(s);
        p.pick();
        p.doppler(1);
        let On::Hamlib(vfos, _) = &p.on else {
            panic!("scene")
        };
        vfos.lock().unwrap().keyed = true;
        p.go(12, |_| {});
        let (from, up) = (p.wire().len(), p.transmits_on());
        for khz in offsets(&p) {
            let mut said = Ok(());
            p.go(5, |e| said = press(e, khz));
            assert_eq!(said, Err(SPLIT_STEERED.to_string()), "{s:?} {khz}");
        }
        assert!(moves(&p, from).is_empty(), "{s:?}: {:?}", moves(&p, from));
        assert_eq!(p.transmits_on(), up, "{s:?}");
    }
}

/// A bird picked during an over waits, its uplink with it, on a radio that has to be put on VFO A
/// first. A press meanwhile does not take the uplink's place: the next key is on the uplink.
#[test]
fn a_press_while_the_bird_waits_for_the_over_to_end_is_refused() {
    for s in [HAMLIB_9700_SAME_BAND, IC9100, IC910, IC705_SAME_BAND] {
        let mut p = Pass::new(s);
        p.go(40, |e| e.request_vfo(true));
        p.engine.lock().unwrap().vfo_b_confirmed();
        p.go(3, |e| {
            e.set_ptt(true);
        });
        assert_eq!(p.keyed_hz().len(), 1, "{s:?}: scene");
        let from = p.wire().len();
        let now = p.clock_ms;
        p.go(2, |e| keyed_pick::pick(e, "bird", 0, s.bird, true, now));
        assert!(
            p.engine.lock().unwrap().sat_pick_waiting().is_some(),
            "{s:?}: scene, the bird waits"
        );
        for khz in [-90.0, 90.0, 6.0] {
            let mut said = Ok(());
            p.go(3, |e| said = press(e, khz));
            assert_eq!(said, Err(SPLIT_STEERED.to_string()), "{s:?} {khz}");
        }
        assert!(moves(&p, from).is_empty(), "{s:?}: {:?}", moves(&p, from));
        p.go(6, |e| {
            e.set_ptt(false);
        });
        let (hz, uplink) = p.ptt("the next key");
        assert_eq!(hz, uplink, "{s:?}");
        assert_eq!(uplink, 144_490_000, "{s:?}: the bird's");
    }
}

/// SPLIT off is never refused: the split comes off the radio.
#[test]
fn split_off_goes_through_on_a_pass() {
    for s in ROADS {
        let mut p = Pass::new(s);
        p.pick();
        p.doppler(1);
        let mut said = Err(String::new());
        p.go(20, |e| said = e.request_operator_split(None));
        assert_eq!(said, Ok(()), "{s:?}");
        let e = p.engine.lock().unwrap();
        assert_eq!(
            (e.split_tx_mhz(), e.standing_split()),
            (None, None),
            "{s:?}"
        );
        drop(e);
        let split = match &p.on {
            On::Hamlib(vfos, _) => vfos.lock().unwrap().split,
            On::Civ(regs) => {
                let r = regs.lock().unwrap();
                r.split || r.satmode
            }
        };
        assert!(!split, "{s:?}: off at the radio");
    }
}

/// Where Nexus steers no uplink the buttons work: no satellite, a bird picked for later while the
/// operator works 20 m, Doppler correction off, and the pass over.
#[test]
fn a_press_goes_out_where_nexus_steers_nothing() {
    for s in [IC705, IC7100, FT991, IC705_SAME_BAND] {
        for what in ["no satellite", "before the pass", "Doppler off", "after it"] {
            let mut p = Pass::new(s);
            match what {
                "no satellite" => {}
                "before the pass" => {
                    p.pick_for(0);
                    p.go(12, |e| e.set_sat_pass_engaged(false));
                    p.go(12, |e| e.set_frequency(14.2, "20m", "USB"));
                }
                "Doppler off" => {
                    p.pick();
                    p.go(5, |e| {
                        let mut set = e.settings().clone();
                        set.sat_doppler_off = true;
                        e.apply_settings(set);
                    });
                }
                _ => {
                    p.pick();
                    p.doppler(1);
                    p.go(20, |e| {
                        e.set_sat_pass_engaged(false);
                        e.set_sat_transponder(None);
                        e.request_split(None);
                    });
                }
            }
            for khz in [5.0, 6.0, -1.0] {
                let mut said = Err(String::new());
                p.go(10, |e| said = press(e, khz));
                assert_eq!(said, Ok(()), "{s:?} {what} {khz}");
                let dial = p.engine.lock().unwrap().settings().dial_hz();
                assert_eq!(
                    p.transmits_on(),
                    dial.checked_add_signed((khz * 1000.0) as i64).unwrap(),
                    "{s:?} {what} {khz}"
                );
            }
        }
    }
}
