//! ⭐ A BIRD PICKED WHILE THE RADIO TRANSMITS WAITS FOR THE KEY TO GO UP (`tempo_app`
//! `engine/sat_pick.rs`): nothing of it is written into the over, the over is not cut, and behind it
//! the pick goes out whole, ahead of the next key. Real loop, on Nexus's own CI-V and on a rigctld
//! that does to the VFOs what Hamlib's drivers do.

use super::*;
use tempo_app::engine::SatPick;

/// Who holds the key.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Key {
    /// Nexus's own PTT.
    Ptt,
    Ft8,
    /// A CW message of Nexus's.
    Cw,
    /// The voice keyer.
    Voice,
    Tune,
    /// The radio's microphone, its key or VOX, which the radio reports.
    Mic,
}

const KEYS: [Key; 6] = [Key::Ptt, Key::Ft8, Key::Cw, Key::Voice, Key::Tune, Key::Mic];

/// Hamlib radios of every kind the split goes out on in its own way.
const RADIOS: [Scene; 4] = [FT991, HAMLIB_9700_SAME_BAND, IC705, FTDX3000];

/// Another bird, both legs on 2 m.
const OTHER: Transponder = Transponder {
    uplink_centre_hz: 144_350_000,
    downlink_centre_hz: 145_950_000,
    invert: false,
    half_width_hz: 0,
};
const THIRD: Transponder = Transponder {
    uplink_centre_hz: 144_390_000,
    downlink_centre_hz: 145_970_000,
    invert: false,
    half_width_hz: 0,
};

/// The pick as the command makes it: row `index` of a bird's list.
pub(super) fn pick(
    e: &mut Engine,
    name: &str,
    index: usize,
    bird: Transponder,
    fm: bool,
    now: u64,
) {
    e.pick_sat(
        SatPick {
            label: format!("{name}|transponder"),
            index,
            transponder: bird,
            alt_uplinks: Vec::new(),
            single_channel_fm: false,
            uplink_cw: false,
            uplink_sideband: None,
            receive_only: false,
            class: if fm { FM_BIRD } else { SSB_BIRD },
            seen: None,
        },
        now,
    )
    .expect("the pick");
}

/// The commands among `wire` that set something at the radio, but for a CW word and the PTT.
fn writes(wire: &[String]) -> Vec<String> {
    wire.iter()
        .filter(|l| {
            let c = l.split_whitespace().next().unwrap_or("");
            c.len() == 1 && "SIXMFVCDROGJZWwUL".contains(c)
        })
        .cloned()
        .collect()
}

impl Pass {
    /// A radio with `scene`'s bird held and its pass up, or with none.
    fn on_the_air(scene: Scene, key: Key, held: bool) -> Self {
        let mut p = Pass::new(Scene {
            section: match key {
                Key::Ft8 => "digital",
                Key::Cw => "cw",
                _ => "phone",
            },
            ..scene
        });
        if held {
            p.pick();
        }
        p.press(key);
        for _ in 0..200 {
            p.go(1, |_| {});
            if p.keyed(key) {
                return p;
            }
        }
        panic!("scene: never keyed: {scene:?} {key:?}");
    }

    fn vfos(&self) -> Arc<Mutex<Vfos>> {
        match &self.on {
            On::Hamlib(v, _) => Arc::clone(v),
            On::Civ(_) => panic!("scene"),
        }
    }

    fn press(&mut self, key: Key) {
        let mut e = self.engine.lock().unwrap();
        match key {
            Key::Ptt => e.set_ptt(true),
            Key::Tune => e.set_tune(true),
            Key::Cw => e.send_cw(&"PARIS ".repeat(8)),
            Key::Voice => assert!(e.send_voice(vec![0.1; 48_000 * 2]).is_ok(), "scene"),
            Key::Ft8 => {
                e.set_tx_enabled(true);
                e.start_cq(None).expect("Call CQ");
            }
            Key::Mic => {
                drop(e);
                self.vfos().lock().unwrap().keyed = true;
            }
        }
    }

    /// The operator lets go, or nothing is said and the message ends by itself.
    fn release(&mut self, key: Key) {
        match key {
            Key::Ptt => self.engine.lock().unwrap().set_ptt(false),
            Key::Tune => self.engine.lock().unwrap().set_tune(false),
            Key::Mic => self.vfos().lock().unwrap().keyed = false,
            _ => {}
        }
    }

    /// Is the radio on the air by `key`? A CW message is, the gaps between its words included.
    fn keyed(&self, key: Key) -> bool {
        match key {
            Key::Cw => {
                self.now < self.state.cw_keying_until || {
                    let sending = self.engine.lock().unwrap().cw_sending();
                    sending && self.now < self.state.cw_keying_until + CW_WORD_GAP_MS
                }
            }
            Key::Mic => self.state.rig_keyed,
            _ => self.vfos().lock().unwrap().keyed,
        }
    }

    /// Steps until `key` is up again. What was set at the radio before that.
    fn until_key_up(&mut self, key: Key) -> Vec<String> {
        for _ in 0..400 {
            let from = self.wire().len();
            self.go(1, |_| {});
            if !self.keyed(key) {
                let wire = self.wire()[from..].to_vec();
                let off = wire.iter().position(|l| l == "T 0").unwrap_or(0);
                return writes(&wire[..off]);
            }
            let into = writes(&self.wire()[from..]);
            if !into.is_empty() {
                return into;
            }
        }
        panic!("scene: {key:?} never went up");
    }

    fn waits(&self) -> bool {
        self.engine.lock().unwrap().sat_pick_waiting().is_some()
    }

    fn held(&self) -> Option<String> {
        let e = self.engine.lock().unwrap();
        e.sat_transponder_held().map(|(label, _)| label.to_string())
    }

    /// Key by PTT behind the pick: only on the uplink, the first time it goes.
    fn next_key_is_on(&mut self, uplink: u64, what: &str) {
        let (hz, standing) = self.ptt(what);
        assert_eq!((hz, standing), (uplink, uplink), "{what}");
    }
}

/// ⛔ Nothing of a pick goes out while the radio is seen to transmit, whoever keys it and whichever
/// bird it is; the over goes on, on the frequency it began on. Behind it the pick goes out whole, in
/// the order of any pick, and the next key is on its uplink.
#[test]
fn a_bird_picked_during_an_over_goes_out_behind_it() {
    let mut bad = Vec::new();
    for scene in RADIOS {
        for key in KEYS {
            for (what, held, name, index, bird, fm) in [
                ("the first bird", false, "NEXT", 1, OTHER, true),
                ("another bird", true, "NEXT", 1, OTHER, true),
                ("its other transponder", true, "bird", 2, THIRD, false),
                (
                    "the same again",
                    true,
                    "bird",
                    0,
                    scene.bird,
                    scene.class == FM_BIRD,
                ),
            ] {
                let case = format!("{} {key:?} {what}", scene.model);
                let mut p = Pass::on_the_air(scene, key, held);
                let (on, from, now) = (p.transmits_on(), p.wire().len(), p.clock_ms);
                p.go(5, |e| pick(e, name, index, bird, fm, now));
                let into = writes(&p.wire()[from..]);
                if !into.is_empty() || !p.keyed(key) || p.transmits_on() != on {
                    bad.push(format!(
                        "{case}: into the over {into:?}, still keyed {}, carrier {on} -> {}",
                        p.keyed(key),
                        p.transmits_on()
                    ));
                    continue;
                }
                p.release(key);
                let into = p.until_key_up(key);
                let from = p.wire().len();
                // Behind a CW message, the radio's own hang time.
                p.go(if key == Key::Cw { 9 } else { 4 }, |_| {});
                let sent = writes(&p.wire()[from..]);
                let at = |l: String| sent.iter().position(|s| *s == l);
                let uplink = at(format!("I {}", bird.uplink_centre_hz));
                let split = sent.iter().position(|l| l.starts_with("S 1"));
                let mode = sent.iter().position(|l| l.starts_with("M "));
                // The same bird's own dial stands already.
                let dial = at(format!("F {}", bird.downlink_centre_hz)).or(mode);
                if !into.is_empty()
                    || p.waits()
                    || !(mode.is_some() && dial < split && split < uplink)
                {
                    bad.push(format!("{case}: into the end {into:?}, behind it {sent:?}"));
                    continue;
                }
                if key != Key::Ft8 {
                    p.next_key_is_on(bird.uplink_centre_hz, &case);
                }
            }
        }
    }
    assert!(bad.is_empty(), "{} bad:\n{}", bad.len(), bad.join("\n"));
}

/// How an over ends that the radio keys by itself.
#[derive(Clone, Copy, Debug, PartialEq)]
enum End {
    Message,
    /// Stop TX in the middle of a CW message.
    Stopped,
    /// A tune under VOX, let go.
    Vox,
}

/// ⛔ THE RADIO GOES ON TRANSMITTING BEHIND A CW WORD AND BEHIND AUDIO UNDER VOX, for its own hang time,
/// and not every radio says so. The pick used to go out in the step the last word was reckoned to end.
/// It waits out a second, and longer where the radio reads as transmitting. No key goes out between.
#[test]
fn a_pick_waits_out_the_radio_s_own_hang_time() {
    let mut bad = Vec::new();
    for scene in RADIOS {
        for end in [End::Message, End::Stopped, End::Vox] {
            // How long the radio transmits on, and says so.
            for hang_ms in [0.0, 1_800.0] {
                let case = format!("{} {end:?} {hang_ms}", scene.model);
                let cw = end != End::Vox;
                let mut p = if cw {
                    Pass::on_the_air(scene, Key::Cw, true)
                } else {
                    let mut p = Pass::new(scene);
                    p.pick();
                    p.rig.set_ptt_mode(PttMode::Vox);
                    p.press(Key::Tune);
                    p.go(5, |_| {});
                    p
                };
                let (now, on) = (p.clock_ms, p.transmits_on());
                p.go(2, |e| pick(e, "NEXT", 1, OTHER, true, now));
                assert!(p.waits(), "{case}: scene");
                match end {
                    End::Message => {}
                    End::Stopped => p.go(1, |e| e.halt_tx()),
                    End::Vox => p.go(1, |e| e.set_tune(false)),
                }
                while end == End::Message && p.keyed(Key::Cw) {
                    p.go(1, |_| {});
                }
                let (ended, from, keys) = (p.now, p.wire().len(), p.keyed_hz().len());
                let mut into = Vec::new();
                while p.waits() && p.now < ended + 10_000.0 {
                    p.vfos().lock().unwrap().keyed = p.now < ended + hang_ms;
                    p.go(1, |e| {
                        e.set_ptt(true);
                    });
                    if p.waits() {
                        into = writes(&p.wire()[from..]);
                    }
                }
                let after = p.now - ended;
                if !into.is_empty() || after < hang_ms.max(1_000.0) || after > hang_ms + 1_600.0 {
                    bad.push(format!("{case}: made after {after} ms, {into:?}"));
                }
                if p.transmits_on() == on {
                    p.go(3, |_| {});
                }
                // An FT-991 is asked for the tone and the mode on VFO B first, and the key waits for that.
                for _ in 0..30 {
                    p.go(1, |e| {
                        e.set_ptt(true);
                    });
                }
                let on = p.keyed_hz()[keys..].to_vec();
                if on.iter().any(|hz| *hz != OTHER.uplink_centre_hz)
                    || (end == End::Message && on.is_empty())
                {
                    bad.push(format!("{case}: keyed on {on:?}"));
                }
            }
        }
    }
    assert!(bad.is_empty(), "{} bad:\n{}", bad.len(), bad.join("\n"));
}

/// The words of the message go out as they do with no pick waiting, each in the same step, on a radio
/// that reports its transmitter on between them too.
#[test]
fn a_waiting_pick_holds_up_no_word_of_the_message() {
    for scene in RADIOS {
        let words = |picked: bool| {
            let mut p = Pass::on_the_air(scene, Key::Cw, true);
            let now = p.clock_ms;
            let mut sent = Vec::new();
            for step in 0..200 {
                if step == 2 && picked {
                    p.go(0, |e| pick(e, "NEXT", 1, OTHER, true, now));
                }
                p.vfos().lock().unwrap().keyed = p.keyed(Key::Cw);
                p.go(1, |_| {});
                let n = p.wire().iter().filter(|l| l.starts_with("b ")).count();
                sent.push(n);
                if !p.keyed(Key::Cw) {
                    break;
                }
            }
            sent
        };
        let alone = words(false);
        assert_eq!(alone.last(), Some(&8), "{scene:?}: scene");
        assert_eq!(words(true), alone, "{scene:?}");
    }
}

/// ⛔ Between the key going up and the uplink taken no key goes out, with the PTT pressed again at once.
/// Refused by the radio, the uplink leaves what it leaves behind a pick made with no key down: the
/// split that stood, and a key on it.
#[test]
fn no_key_goes_out_between_the_over_and_the_pick() {
    for scene in RADIOS {
        let keyed_behind = |waited: bool, refused: bool| {
            let mut p = if waited {
                Pass::on_the_air(scene, Key::Ptt, true)
            } else {
                let mut p = Pass::new(scene);
                p.pick();
                p
            };
            let now = p.clock_ms;
            if waited {
                p.go(3, |e| pick(e, "NEXT", 1, OTHER, true, now));
                assert!(
                    p.waits() && p.may_key(),
                    "{scene:?}: the over is judged as before"
                );
            }
            p.vfos().lock().unwrap().refuses_uplink = refused;
            let keyed = p.keyed_hz().len();
            p.go(1, |e| {
                if waited {
                    e.set_ptt(false)
                } else {
                    pick(e, "NEXT", 1, OTHER, true, now)
                }
            });
            // Pressed at every step: a press the lock refuses is not kept.
            for _ in 0..40 {
                p.go(1, |e| e.set_ptt(true));
            }
            p.keyed_hz()[keyed..].to_vec()
        };
        assert_eq!(
            keyed_behind(true, false),
            [OTHER.uplink_centre_hz],
            "{scene:?}"
        );
        let refused = keyed_behind(true, true);
        assert_eq!(refused, keyed_behind(false, true), "{scene:?}");
    }
}

/// The key let go and another asked for in the same step: a voice message, a tune. The pick goes first,
/// and a new key is on its uplink. (A message the pick's change of band drops, as any does, never goes.)
#[test]
fn a_key_asked_for_as_the_over_ends_goes_out_behind_the_pick() {
    for next in [Key::Voice, Key::Tune] {
        let mut went = 0;
        for scene in RADIOS {
            let mut p = Pass::on_the_air(scene, Key::Ptt, true);
            let now = p.clock_ms;
            p.go(3, |e| pick(e, "NEXT", 1, OTHER, true, now));
            let keyed = p.keyed_hz().len();
            p.engine.lock().unwrap().set_ptt(false);
            p.press(next);
            p.go(30, |_| {});
            let on = p.keyed_hz()[keyed..].to_vec();
            assert!(!p.waits(), "{scene:?} {next:?}");
            let right = on.iter().all(|hz| *hz == OTHER.uplink_centre_hz);
            assert!(right, "{scene:?} {next:?}: keyed on {on:?}");
            went += on.len();
        }
        assert!(went > 0, "scene: {next:?} went out on no radio");
    }
}

/// The newest wins: a second pick replaces the first, and letting the bird go, a dial picked in Nexus
/// and a change of the radio's own drop it. The one dropped sends nothing, ever.
#[test]
fn the_newest_choice_wins_over_the_pick_that_waits() {
    for scene in RADIOS {
        for key in [Key::Ptt, Key::Mic, Key::Tune] {
            let next = |then: fn(&mut Engine)| {
                let mut p = Pass::on_the_air(scene, key, true);
                let (from, now) = (p.wire().len(), p.clock_ms);
                p.go(3, |e| pick(e, "NEXT", 1, OTHER, true, now));
                assert!(p.waits(), "{scene:?} {key:?}: scene");
                p.go(3, then);
                p.release(key);
                p.until_key_up(key);
                p.go(10, |_| {});
                let wire = p.wire()[from..].to_vec();
                assert!(
                    !wire
                        .iter()
                        .any(|l| l.contains("144350000") || l.contains("145950000")),
                    "{scene:?} {key:?}: {wire:?}"
                );
                p
            };
            let mut p = next(|e| pick(e, "LAST", 2, THIRD, true, 1_006_000));
            assert_eq!(p.held().as_deref(), Some("LAST|transponder"));
            p.next_key_is_on(THIRD.uplink_centre_hz, "the second pick");
            let p = next(|e| e.set_sat_transponder(None));
            assert!(!p.waits() && p.held().is_none(), "let go");
            let p = next(|e| e.set_frequency(146.52, "2m", "FM"));
            assert!(!p.waits(), "a dial picked since");
            let dial = p.engine.lock().unwrap().settings().dial_hz();
            assert_eq!(dial, 146_520_000);
        }
    }
}

/// While a pick waits the bird being worked goes on being steered, byte for byte as with none.
#[test]
fn doppler_goes_on_steering_the_bird_of_the_over() {
    for scene in RADIOS {
        for key in [Key::Ptt, Key::Mic] {
            let run = |picked: bool| {
                let mut p = Pass::on_the_air(scene, key, true);
                let now = p.clock_ms;
                p.go(3, |e| {
                    if picked {
                        pick(e, "NEXT", 1, OTHER, true, now)
                    }
                });
                let from = p.wire().len();
                for n in 1..4u64 {
                    let rate = -6.0 + n as f64;
                    p.go(8, |e| {
                        e.sat_doppler_tick(rate, now + n * 15_000, true);
                    });
                }
                assert_eq!(p.waits(), picked);
                (writes(&p.wire()[from..]), p.transmits_on())
            };
            let (alone, waiting) = (run(false), run(true));
            assert!(
                alone.0.iter().filter(|l| l.starts_with("I ")).count() >= 2,
                "scene: {alone:?}"
            );
            assert_eq!(alone, waiting, "{scene:?} {key:?}");
        }
    }
}

/// Stop TX, the release and TX Off unkey in the same step with a pick waiting as with none, and nothing
/// goes ahead of the unkey.
#[test]
fn a_waiting_pick_delays_no_unkey() {
    type Stop = fn(&mut Engine);
    let stops: [(&str, Stop); 3] = [
        ("Stop TX", |e| e.halt_tx()),
        ("the release", |e| e.set_ptt(false)),
        ("TX Off", |e| e.set_tx_enabled(false)),
    ];
    for scene in RADIOS {
        for (what, stop) in stops {
            for picked in [false, true] {
                let mut p = Pass::on_the_air(scene, Key::Ptt, true);
                let now = p.clock_ms;
                p.go(3, |e| {
                    if picked {
                        pick(e, "NEXT", 1, OTHER, true, now)
                    }
                });
                let from = p.wire().len();
                p.go(1, stop);
                let wire = p.wire()[from..].to_vec();
                let off = wire.iter().position(|l| l == "T 0");
                let off = off.unwrap_or_else(|| panic!("{scene:?} {what} {picked}: {wire:?}"));
                assert!(
                    writes(&wire[..off]).is_empty(),
                    "{scene:?} {what}: {wire:?}"
                );
                p.go(3, |_| {});
                assert!(!p.waits(), "{scene:?} {what}");
            }
        }
    }
}

/// The transmit watchdog ends an over with a pick waiting as it does with none.
#[test]
fn a_waiting_pick_does_not_hold_the_tune_limit() {
    let mut steps = Vec::new();
    for picked in [false, true] {
        let mut p = Pass::on_the_air(FT991, Key::Tune, true);
        let now = p.clock_ms;
        if picked {
            p.go(0, |e| pick(e, "NEXT", 1, OTHER, true, now));
        }
        let n = (1..2_000).find(|_| {
            p.go(1, |_| {});
            !p.keyed(Key::Tune)
        });
        steps.push(n.expect("the tune ends by itself"));
    }
    assert_eq!(steps[0], steps[1]);
}

/// A key that does not end keeps the pick, opens nothing and shuts nothing for ever: the pick goes
/// out whenever it does end, and so it does where the radio stops answering its PTT read.
#[test]
fn a_key_that_does_not_end_keeps_the_pick() {
    for scene in RADIOS {
        let mut p = Pass::on_the_air(scene, Key::Mic, true);
        let (from, now) = (p.wire().len(), p.clock_ms);
        p.go(1_500, |e| pick(e, "NEXT", 1, OTHER, true, now));
        assert!(p.waits(), "{scene:?}: five minutes on");
        assert!(writes(&p.wire()[from..]).is_empty(), "{scene:?}");
        p.release(Key::Mic);
        p.go(10, |_| {});
        assert!(!p.waits(), "{scene:?}");
        p.next_key_is_on(OTHER.uplink_centre_hz, "behind the long over");
    }
}

/// The radio's own tuner cycle, started by Nexus: it transmits by itself, and not every radio says so.
#[test]
fn a_pick_waits_out_the_radio_s_own_tuner_cycle() {
    for scene in RADIOS {
        let mut p = Pass::new(scene);
        p.pick();
        p.state.atu_tune_started_at = Some(p.now);
        let (from, now) = (p.wire().len(), p.clock_ms);
        p.go(1, |_| {});
        p.go(1, |e| pick(e, "NEXT", 1, OTHER, true, now));
        while p.state.atu_cycle_left(p.now + 200.0).is_some() {
            p.go(1, |_| {});
        }
        assert!(p.waits(), "{scene:?}");
        let into = writes(&p.wire()[from..]);
        assert!(into.is_empty(), "{scene:?}: {into:?}");
        p.go(5, |_| {});
        assert!(!p.waits(), "{scene:?}");
        p.next_key_is_on(OTHER.uplink_centre_hz, "behind the tuner");
    }
}

/// ⛔ The radio transmits by its own microphone with a pick waiting, and PTT is pressed in Nexus: that
/// key is not sent, on the old uplink, and the operator is told what it waits for. (Without a pick
/// waiting it is.)
#[test]
fn a_key_of_nexus_s_waits_with_the_pick_for_the_radio_s_microphone() {
    for scene in RADIOS {
        for picked in [false, true] {
            let mut p = Pass::on_the_air(scene, Key::Mic, true);
            let now = p.clock_ms;
            p.go(2, |e| {
                if picked {
                    pick(e, "NEXT", 1, OTHER, true, now);
                }
            });
            let from = p.wire().len();
            for _ in 0..5 {
                p.go(1, |e| {
                    e.set_ptt(true);
                });
            }
            let keyed = p.wire()[from..].iter().any(|l| l == "T 1");
            assert_eq!(keyed, !picked, "{scene:?}");
            if picked {
                assert!(p.waits(), "{scene:?}");
                let said = p.state.hold_line.clone();
                assert!(said.is_some(), "{scene:?}: told");
            }
        }
    }
}

/// With no bird held yet, going to another section with one waiting leaves the dial to it, as a bird
/// held does.
#[test]
fn a_section_entry_does_not_lose_the_pick() {
    let mut p = Pass::on_the_air(IC705, Key::Mic, false);
    let now = p.clock_ms;
    p.go(3, |e| pick(e, "NEXT", 1, OTHER, true, now));
    p.go(3, |e| e.set_operating_mode("cw", true));
    p.go(3, |e| e.set_operating_mode("phone", true));
    assert!(p.waits());
    p.release(Key::Mic);
    p.go(10, |_| {});
    assert_eq!(p.held().as_deref(), Some("NEXT|transponder"));
    p.next_key_is_on(OTHER.uplink_centre_hz, "behind the over");
}

/// On Nexus's own CI-V, whose wire is the radio's.
#[test]
fn on_own_civ_a_pick_waits_too() {
    let mut p = Pass::new(CIV_SAME_BAND);
    p.pick();
    p.go(3, |e| e.set_ptt(true));
    assert_eq!(p.keyed_hz().len(), 1, "scene");
    let (on, from, now) = (p.transmits_on(), p.wire().len(), p.clock_ms);
    p.go(10, |e| pick(e, "NEXT", 1, OTHER, true, now));
    // A frame that sets a dial, a mode, the split or a VFO.
    let sets = |wire: &[String]| {
        wire.iter()
            .filter(|f| {
                let body = f.get(8..).unwrap_or("");
                ["05", "06", "07", "0F0", "25", "26"]
                    .iter()
                    .any(|c| body.starts_with(c))
                    && body.len() > 6
            })
            .cloned()
            .collect::<Vec<_>>()
    };
    let into = sets(&p.wire()[from..]);
    assert!(into.is_empty(), "{into:?}");
    assert_eq!(p.transmits_on(), on);
    p.go(10, |e| e.set_ptt(false));
    assert!(
        !sets(&p.wire()[from..]).is_empty(),
        "control: the pick is seen here"
    );
    p.next_key_is_on(OTHER.uplink_centre_hz, "own CI-V");
}
