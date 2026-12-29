//! ⛔ WHAT NEXUS ASKED OF THE TRANSMIT SIDE AND THE RADIO HAS NOT CONFIRMED IS NOT KEYED ON. A step of the
//! uplink that fails leaves the radio on that uplink, not in simplex; a split off counts only where it
//! was answered with nothing keyed; and back on a radio left on an uplink, the uplink is asked for
//! again. Each key here is pressed WITHOUT a Doppler step before it: a step asks for the uplink by
//! itself, and hid the ones nothing had asked for.

use super::named_bird::{pick, CROSS_BAND, DOPPLER_HZ, SAME_BAND};
use super::*;

const BEACON: Transponder = Transponder {
    uplink_centre_hz: 0,
    downlink_centre_hz: 145_935_000,
    invert: false,
    half_width_hz: 0,
};

/// Hamlib radios of every kind a split goes out on in its own way.
const HAMLIB: [Scene; 6] = [
    HAMLIB_9700_SAME_BAND,
    IC9100,
    IC910,
    FTDX3000,
    IC705_SAME_BAND,
    scene(1035, false, SatVfoMap::ADownBUp, ISS_VOICE, true),
];

const BIRDS: [(&str, Transponder); 5] = [
    ("bird", ISS_VOICE),
    ("SAME", SAME_BAND),
    ("CROSS", CROSS_BAND),
    ("PACKET", ISS_APRS),
    ("BEACON", BEACON),
];

impl Pass {
    fn radio(&self, set: impl FnOnce(&mut Vfos)) {
        match &self.on {
            On::Hamlib(vfos, _) => set(&mut vfos.lock().unwrap()),
            On::Civ(_) => panic!("scene"),
        }
    }

    fn picks(&mut self, name: &str) {
        let (bird, now) = (BIRDS.iter().find(|b| b.0 == name).unwrap().1, self.clock_ms);
        self.go(12, |e| pick(e, name, 0, bird, now));
    }

    /// Where the next key must go out: the uplink of the bird held, with the dial on its downlink;
    /// else the split or the dial on screen.
    fn wanted(&self) -> u64 {
        let e = self.engine.lock().unwrap();
        let dial = e.settings().dial_hz();
        let split = e.snapshot().radio.split_tx_mhz;
        let held = e.sat_transponder_held().and_then(|(label, _)| {
            BIRDS
                .iter()
                .find(|b| label.starts_with(b.0))
                .map(|b| if b.0 == "bird" { self.scene.bird } else { b.1 })
                .filter(|b| b.uplink_centre_hz != 0)
                .filter(|b| dial.abs_diff(b.downlink_centre_hz) <= DOPPLER_HZ)
        });
        match (held, split) {
            (Some(bird), _) => bird.uplink_centre_hz,
            (_, Some(mhz)) => (mhz * 1e6).round() as u64,
            _ => dial,
        }
    }

    /// The next key: what is wrong with it, if anything.
    fn wrong(&mut self) -> Option<String> {
        let on = self.next_key();
        let want = self.wanted();
        on.is_none_or(|hz| hz.abs_diff(want) > DOPPLER_HZ)
            .then(|| format!("keyed on {on:?}, not {want}"))
    }

    /// To another radio, and back after `away` steps.
    fn other_radio_and_back(&mut self, away: usize) {
        let (here, other) = {
            let mut e = self.engine.lock().unwrap();
            (e.settings().active_radio, e.add_radio())
        };
        self.go(away, |e| e.set_active_radio(other));
        self.go(12, |e| e.set_active_radio(here));
    }

    fn sent_since(&self, from: usize, command: &str) -> Vec<String> {
        self.wire()[from..]
            .iter()
            .filter(|l| l.starts_with(command))
            .cloned()
            .collect()
    }
}

/// What the operator does next.
const ACTS: [&str; 8] = [
    "nothing", "tune", "knob", "let go", "end", "PACKET", "BEACON", "SAME",
];

impl Pass {
    fn does(&mut self, act: &str) {
        match act {
            "nothing" => {}
            "tune" => self.go(12, |e| e.set_frequency(145.5, "2m", "USB")),
            "knob" => {
                self.radio(|v| v.a = 145_300_000);
                self.go(25, |_| {});
            }
            "let go" => self.go(12, |e| e.set_sat_transponder(None)),
            "end" => self.go(12, |e| e.end_sat_pass("bird")),
            bird => self.picks(bird),
        }
    }
}

/// ⛔ ONE STEP OF THE UPLINK REFUSED, OR NOT ANSWERED, IS NOT SIMPLEX: the radio is on that uplink still.
/// It was forgotten, so nothing that came next turned the split off, and the next key went out on
/// the uplink of a bird no longer worked, with the screen on simplex.
#[test]
fn a_step_that_fails_leaves_the_radio_on_the_uplink_and_what_follows_ends_it() {
    let mut wrong = Vec::new();
    for scene in HAMLIB {
        for lost in [false, true] {
            for act in ACTS {
                let mut p = Pass::new(scene);
                p.pick();
                p.doppler(1);
                p.radio(|v| {
                    v.refuses_uplink = !lost;
                    v.loses = if lost { 9 } else { 0 };
                });
                p.doppler(1);
                p.radio(|v| {
                    v.refuses_uplink = false;
                    v.loses = 0;
                });
                if act == "nothing" {
                    let shown = p.engine.lock().unwrap().split_tx_mhz();
                    if shown.is_none() {
                        wrong.push(format!("{} lost {lost}: shown as simplex", scene.model));
                    }
                }
                p.does(act);
                if let Some(why) = p.wrong() {
                    wrong.push(format!("{} lost {lost}, {act}: {why}", scene.model));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong: {wrong:#?}", wrong.len());
}

/// ⛔ BACK ON THE RADIO WITH THE BIRD STILL HELD: its split went off on the way back, and nothing asked for
/// the uplink again, so the next key was on the bird's downlink.
#[test]
fn another_radio_and_back_is_on_the_uplink_again() {
    let mut wrong = Vec::new();
    for scene in ROADS {
        for away in [0, 1, 12] {
            let mut p = Pass::new(scene);
            p.pick();
            p.other_radio_and_back(away);
            let on = p.next_key();
            if on.is_none_or(|hz| hz.abs_diff(scene.bird.uplink_centre_hz) > DOPPLER_HZ) {
                wrong.push(format!(
                    "{} civ {} away {away}: {on:?}",
                    scene.model, scene.civ
                ));
            }
            // …and that split too is off with the next tune.
            p.does("tune");
            if let Some(why) = p.wrong() {
                wrong.push(format!(
                    "{} civ {} away {away}, tuned: {why}",
                    scene.model, scene.civ
                ));
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong: {wrong:#?}", wrong.len());
}

/// The way back does not open a transmit that was shut for the uplink; tuned away from the bird it
/// asks for no uplink, and a tune on the way back is the newer choice.
#[test]
fn the_way_back_asks_for_the_uplink_only_where_the_bird_is_worked() {
    for scene in HAMLIB {
        let mut p = Pass::new(scene);
        p.radio(|v| v.refuses_uplink = true);
        p.picks("SAME");
        p.other_radio_and_back(3);
        assert_eq!(p.next_key(), None, "{}: shut", scene.model);
        p.radio(|v| v.refuses_uplink = false);
        p.picks("SAME");
        assert_eq!(p.wrong(), None, "{}: taken", scene.model);
        p.does("tune");
        let from = p.wire().len();
        p.other_radio_and_back(3);
        assert_eq!(p.sent_since(from, "I "), Vec::<String>::new());
        assert_eq!(p.next_key(), Some(145_500_000), "{}: the dial", scene.model);
        p.picks("SAME");
        p.other_radio_and_back(0);
        p.does("tune");
        assert_eq!(p.next_key(), Some(145_500_000), "{}: tuned", scene.model);
    }
}

/// The split off the way back sends is not answered: the uplink is asked for all the same, and transmit
/// is shut until the radio takes it.
#[test]
fn the_way_back_is_shut_until_the_uplink_is_taken() {
    for scene in HAMLIB {
        let mut p = Pass::new(scene);
        p.pick();
        p.radio(|v| v.refuses_uplink = true);
        p.other_radio_and_back(3);
        assert_eq!(p.next_key(), None, "{}", scene.model);
        p.radio(|v| v.refuses_uplink = false);
        p.doppler(1);
        assert_eq!(p.wrong(), None, "{}", scene.model);
    }
}

/// ⛔ HAMLIB ANSWERS A SPLIT OFF "OK" UNDER A KEY IT KNOWS OF, AND SENDS NOTHING. A tune, or a bird without an
/// uplink, during the radio's own microphone was taken for simplex, and the next key went out on the
/// old uplink. The split off waits for the key to go up.
#[test]
fn a_split_off_asked_for_under_the_microphone_goes_out_behind_it() {
    let mut wrong = Vec::new();
    for scene in HAMLIB {
        for act in ["tune", "PACKET", "BEACON"] {
            let mut p = Pass::new(scene);
            p.pick();
            p.radio(|v| v.keyed = true);
            p.go(8, |_| {});
            let from = p.wire().len();
            p.does(act);
            let written = p.sent_since(from, "S ");
            if !written.is_empty()
                || p.transmits_on().abs_diff(scene.bird.uplink_centre_hz) > DOPPLER_HZ
            {
                wrong.push(format!("{} {act}: in the over {written:?}", scene.model));
            }
            p.radio(|v| v.keyed = false);
            p.go(12, |_| {});
            if let Some(why) = p.wrong() {
                wrong.push(format!("{} {act}: {why}", scene.model));
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong: {wrong:#?}", wrong.len());
}

/// …and so does the first uplink of a bird, which Doppler asks for again after a refusal: "OK" under a
/// key is no split, and the next one went out on the downlink.
#[test]
fn a_first_uplink_is_not_written_under_the_microphone() {
    for scene in HAMLIB {
        let mut p = Pass::new(scene);
        p.radio(|v| v.refuses_uplink = true);
        p.picks("SAME");
        p.radio(|v| {
            v.refuses_uplink = false;
            v.keyed = true;
        });
        p.go(8, |_| {});
        let from = p.wire().len();
        p.doppler(2);
        assert_eq!(p.sent_since(from, "S "), Vec::<String>::new());
        assert!(!p.may_key(), "{}: not taken yet", scene.model);
        p.radio(|v| v.keyed = false);
        p.go(12, |_| {});
        assert_eq!(p.wrong(), None, "{}", scene.model);
    }
}

/// …and one still waiting there when the bird is let go of is not sent, into the over or behind it.
#[test]
fn an_uplink_that_waits_goes_with_the_bird_let_go_of() {
    for scene in HAMLIB {
        let mut p = Pass::new(scene);
        p.radio(|v| v.refuses_uplink = true);
        p.picks("SAME");
        p.radio(|v| {
            v.refuses_uplink = false;
            v.keyed = true;
        });
        p.go(8, |_| {});
        let from = p.wire().len();
        p.doppler(2);
        p.does("let go");
        assert_eq!(p.sent_since(from, "S "), Vec::<String>::new());
        p.radio(|v| v.keyed = false);
        p.go(12, |_| {});
        assert_eq!(p.sent_since(from, "S 1"), Vec::<String>::new());
        assert_eq!(p.wrong(), None, "{}", scene.model);
    }
}

/// ⭐ SATELLITE MODE SWITCHED ON AT THE RADIO, UPLINK SET THERE BY HAND, with a mapping confirmed that Nexus
/// cannot drive behind Hamlib: these stations transmit on the right uplink, so nothing is locked where
/// the radio says that it is in that mode; and it locks when the mode goes off again.
#[test]
fn satellite_mode_on_by_hand_is_not_locked() {
    for model in [3081, 3068, 3044, 3090] {
        for map in [
            SatVfoMap::ADownBUp,
            SatVfoMap::MainDownSubUp,
            SatVfoMap::UplinkOnly,
        ] {
            let what = format!("{model} {map:?}");
            let mut p = Pass::new(scene(model, false, map, CROSS_BAND, true));
            // "Uplink only" leaves the dial to the operator.
            p.go(5, |e| e.set_frequency(145.96, "2m", "FM"));
            p.radio(|v| {
                v.satellite_mode = true;
                v.b = CROSS_BAND.uplink_centre_hz;
            });
            p.pick();
            p.doppler(2);
            if matches!(model, 3081 | 3068) {
                assert_eq!(p.next_key(), Some(435_250_000), "{what}");
                assert!(
                    !p.engine
                        .lock()
                        .unwrap()
                        .snapshot()
                        .radio
                        .tx_sat_uplink_missing
                );
                p.radio(|v| v.satellite_mode = false);
                p.go(15, |_| {});
                assert_eq!(p.next_key(), None, "{what}: out of it");
                p.radio(|v| v.satellite_mode = true);
                p.go(15, |_| {});
                assert_eq!(p.next_key(), Some(435_250_000), "{what}: in it again");
            } else {
                // These cannot be asked. The mapping off says that the operator sets the uplink.
                assert_eq!(p.next_key(), None, "{what}");
                p.go(5, |e| e.confirm_sat_uplink(None, Some(SatVfoMap::Off)));
                assert_eq!(p.next_key(), Some(435_250_000), "{what}: mapping off");
            }
        }
    }
}

/// The mapping turned off opens transmit; the uplink of the bird before goes off the radio first.
#[test]
fn the_mapping_off_opens_transmit_on_the_dial() {
    let mut p = Pass::new(HAMLIB_9700_SAME_BAND);
    p.pick();
    p.picks("CROSS");
    assert_eq!(p.next_key(), None);
    p.go(12, |e| e.confirm_sat_uplink(None, Some(SatVfoMap::Off)));
    let dial = p.engine.lock().unwrap().settings().dial_hz();
    assert_eq!(p.next_key(), Some(dial));
}

/// ⭐ SPLIT ON UNDER THE LOCK IS THE BIRD'S UPLINK, whatever TX dial the press names: it is sent, and opens
/// transmit. The cockpits count that dial from the receive one, there the downlink.
#[test]
fn split_on_under_the_lock_is_the_uplink_and_keyed_on() {
    for scene in [HAMLIB_9700_SAME_BAND, FT991] {
        let mut p = Pass::new(scene);
        p.radio(|v| v.refuses_uplink = true);
        p.picks("SAME");
        assert_eq!(p.next_key(), None, "{}: scene", scene.model);
        p.radio(|v| v.refuses_uplink = false);
        p.go(12, |e| {
            e.request_operator_split(Some(145.955))
                .expect("in the licence");
        });
        assert_eq!(p.next_key(), Some(144_350_000), "{}", scene.model);
    }
}

/// ⛔ SPLIT OFF ON A PASS, the uplink on the radio: the next key was on the downlink, on every radio and with
/// nothing said. Shut; SPLIT on, or the next Doppler step however small, puts it back.
#[test]
fn split_off_on_a_pass_is_shut_until_the_uplink_is_back() {
    let mut wrong = Vec::new();
    for scene in ROADS {
        for back in ["SPLIT on", "a small step"] {
            let mut p = Pass::new(scene);
            p.pick();
            p.doppler(1);
            p.go(12, |e| e.request_operator_split(None).expect("off"));
            if let Some(hz) = p.next_key() {
                wrong.push(format!("{} civ {}: {hz}", scene.model, scene.civ));
            }
            match back {
                "SPLIT on" => p.go(12, |e| e.request_operator_split(Some(145.0)).expect("on")),
                _ => {
                    p.clock_ms += 3_000;
                    p.rate += 0.02;
                    let (rate, now) = (p.rate, p.clock_ms);
                    p.go(12, |e| {
                        e.sat_doppler_tick(rate, now, false);
                    });
                }
            }
            if let Some(why) = p.wrong() {
                wrong.push(format!("{} civ {} {back}: {why}", scene.model, scene.civ));
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong: {wrong:#?}", wrong.len());
}

/// ⛔ …AND SWITCHED OFF AT THE RADIO, where only the radio says so: read on every radio that can say whether
/// it is in split. The screen no longer shows the uplink, and Doppler puts it back. An IC-910 has no
/// such read, so nothing is claimed of it.
#[test]
fn split_switched_off_at_the_radio_shuts_transmit_where_it_can_be_read() {
    let mut wrong = Vec::new();
    // Behind Hamlib the radio must have said "on" once on this connection; Nexus's own CI-V is
    // believed at once.
    let settled = ROADS.into_iter().map(|s| (s, 80));
    let at_once = ROADS.into_iter().filter(|s| s.civ).map(|s| (s, 0));
    for (scene, settle) in settled.chain(at_once).filter(|(s, _)| s.model != 3044) {
        let what = format!("{} civ {} after {settle}", scene.model, scene.civ);
        let mut p = Pass::new(scene);
        p.pick();
        if settle > 0 {
            p.doppler(1);
            p.go(settle, |_| {});
            assert_eq!(p.wrong(), None, "{what}: scene");
        }
        assert!(p.engine.lock().unwrap().tx_allowed(), "{what}: scene");
        match &p.on {
            On::Hamlib(v, _) => v.lock().unwrap().split = false,
            On::Civ(r) => {
                let mut r = r.lock().unwrap();
                (r.satmode, r.split) = (false, false);
            }
        }
        let from = p.wire().len();
        p.go(60, |_| {});
        let shown = p.engine.lock().unwrap().snapshot().radio.split_tx_mhz;
        let keyed = p.next_key();
        if keyed.is_some() || shown.is_some() {
            wrong.push(format!("{what}: keyed {keyed:?}, shown {shown:?}"));
        }
        // Asked without moving a VFO: never the split's frequency.
        assert_eq!(p.sent_since(from, "i"), Vec::<String>::new(), "{what}");
        // The own CI-V does not switch satellite mode on again over the first refusal.
        p.doppler(2);
        if let Some(why) = p.wrong() {
            wrong.push(format!("{what}, Doppler: {why}"));
        }
    }
    assert!(wrong.is_empty(), "{} wrong: {wrong:#?}", wrong.len());
}

/// ⛔ …AND "OFF" COUNTS ONLY AFTER AN "ON": a radio that never says it is in split does not tell, and its
/// uplink is not taken for gone. (Nexus's own CI-V reads the radio itself.)
#[test]
fn a_radio_that_never_says_it_is_in_split_keeps_its_uplink() {
    for scene in HAMLIB {
        let mut p = Pass::new(scene);
        p.radio(|v| v.denies_split = true);
        p.pick();
        p.doppler(1);
        p.go(80, |_| {});
        let up = p.transmits_on();
        assert!(
            up.abs_diff(p.scene.bird.uplink_centre_hz) <= DOPPLER_HZ,
            "{scene:?}: scene"
        );
        assert_eq!(p.next_key(), Some(up), "{scene:?}");
        assert!(p
            .engine
            .lock()
            .unwrap()
            .snapshot()
            .radio
            .split_tx_mhz
            .is_some());
    }
}

/// ⛔ AN OVER ON VFO B, AWAY FROM THE BIRD HELD, IS NEITHER CUT NOR MOVED by a Doppler step: the step waits for
/// the key to go up, and the pass is worked again after it.
#[test]
fn a_doppler_step_leaves_an_over_on_vfo_b_alone() {
    for scene in HAMLIB {
        let mut p = Pass::new(scene);
        p.pick();
        p.doppler(1);
        p.go(20, |e| e.set_frequency(146.52, "2m", "FM"));
        p.go(20, |e| e.request_vfo(true));
        p.engine.lock().unwrap().vfo_b_confirmed();
        p.go(20, |e| e.set_frequency(146.58, "2m", "FM"));
        p.go(5, |e| {
            e.set_ptt(true);
        });
        let on = p.transmits_on();
        assert_eq!(p.keyed_hz().last(), Some(&on), "{scene:?}: scene, keyed");
        assert_eq!(p.engine.lock().unwrap().settings().dial_hz(), 146_580_000);
        let (from, keys) = (p.wire().len(), p.keyed_hz().len());
        p.doppler(4);
        let sent = p.wire()[from..].to_vec();
        assert!(
            !sent.iter().any(|l| l.starts_with("T 0")),
            "{scene:?}: cut {sent:?}"
        );
        let moved: Vec<_> = sent
            .iter()
            .filter(|l| ["S ", "I ", "F ", "V "].iter().any(|c| l.starts_with(c)))
            .collect();
        assert!(
            moved.is_empty() && p.transmits_on() == on,
            "{scene:?}: moved {moved:?}"
        );
        assert_eq!(p.keyed_hz().len(), keys, "{scene:?}: one over");
        p.go(10, |e| {
            e.set_ptt(false);
        });
        p.doppler(2);
        let up = p.next_key().expect("keyed again");
        assert!(
            up.abs_diff(scene.bird.uplink_centre_hz) <= DOPPLER_HZ,
            "{scene:?}: {up}"
        );
    }
}

/// A small turn of the knob is still on the bird: it does not open transmit beside its downlink. One
/// away from the bird does.
#[test]
fn a_small_turn_of_the_knob_does_not_open_transmit_beside_the_downlink() {
    for (by, opens) in [
        (300, false),
        (5_000, false),
        (20_000, false),
        (300_000, true),
    ] {
        let mut p = Pass::new(FT991);
        p.radio(|v| v.refuses_uplink = true);
        p.picks("SAME");
        p.radio(|v| v.a -= by);
        p.go(20, |_| {});
        assert_eq!(p.next_key().is_some(), opens, "{by} Hz");
    }
}

/// ⛔ The radio does not leave the satellite mode of a bird on two bands: it transmits on that uplink
/// still, so no key, though the tune shows simplex. It opens once it does leave.
#[test]
fn a_radio_that_stays_in_satellite_mode_is_not_keyed_on_the_dial() {
    let mut p = Pass::new(CIV_CROSS);
    p.pick();
    let On::Civ(regs) = &p.on else { panic!() };
    let regs = Arc::clone(regs);
    regs.lock().unwrap().nak_satmode_set = 50;
    p.does("tune");
    assert!(regs.lock().unwrap().satmode, "scene");
    assert_eq!(p.next_key(), None);
    regs.lock().unwrap().nak_satmode_set = 0;
    p.does("tune");
    assert_eq!(p.next_key(), Some(145_500_000));
}

/// ⭐ A BIRD THAT WAITED DOES NOT COME OUT BY SURPRISE. The radio loop stood still, or the CAT link was down,
/// while it waited: it is dropped, with words, and the bird held stays. One that waited through a long
/// over is made when the over ends.
#[test]
fn a_waiting_bird_is_dropped_with_words_behind_a_stopped_loop_or_a_dead_link() {
    for case in ["long over", "stopped", "dead link"] {
        let mut p = Pass::new(scene(1035, false, SatVfoMap::ADownBUp, ISS_VOICE, true));
        p.pick();
        p.radio(|v| v.keyed = true);
        p.go(8, |_| {});
        p.picks("SAME");
        assert!(p.engine.lock().unwrap().sat_pick_waiting().is_some());
        match case {
            "long over" => p.go(600, |_| {}),
            "stopped" => p.now += 120_000.0,
            _ => {
                p.radio(|v| v.dead = true);
                p.go(300, |_| {});
                p.radio(|v| v.dead = false);
            }
        }
        let from = p.wire().len();
        p.radio(|v| v.keyed = false);
        p.go(60, |_| {});
        let (held, told) = {
            let e = p.engine.lock().unwrap();
            assert!(e.sat_pick_waiting().is_none(), "{case}");
            (
                e.sat_transponder_held().unwrap().0.to_string(),
                e.snapshot().radio.sat_pick_refused,
            )
        };
        if case == "long over" {
            assert!(held.starts_with("SAME") && told.is_none(), "{case}: {held}");
        } else {
            assert!(held.starts_with("bird"), "{case}: {held}");
            let told = told.expect("told");
            assert!(told.starts_with("SAME transponder: "), "{case}: {told}");
            assert!(!p
                .sent_since(from, "I ")
                .contains(&"I 144350000".to_string()));
        }
        assert_eq!(p.wrong(), None, "{case}");
    }
}

/// ⛔ Satellite mode switched off at the radio in a pass: it refuses the next step's split itself, so not
/// even the uplink that stood is there. Shut until the step after puts the radio in it again.
#[test]
fn a_step_refused_out_of_satellite_mode_is_not_the_uplink_that_stood() {
    let mut p = Pass::new(CIV_CROSS);
    p.pick();
    let On::Civ(regs) = &p.on else { panic!() };
    let regs = Arc::clone(regs);
    regs.lock().unwrap().satmode = false;
    p.doppler(1);
    assert!(!regs.lock().unwrap().satmode, "scene: the step was refused");
    assert_eq!(p.next_key(), None);
    p.doppler(1);
    let on = p.next_key().expect("on the uplink again");
    assert!(
        on.abs_diff(p.scene.bird.uplink_centre_hz) <= DOPPLER_HZ,
        "{on}"
    );
}
