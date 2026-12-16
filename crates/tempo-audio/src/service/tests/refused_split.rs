//! A split whose TRANSMIT FREQUENCY the radio refuses, after it took split on, on the Phone and CW
//! screens. Nexus said "rig rejected split", showed simplex and judged the licence on the receive
//! dial, and left the radio in split: the next PTT went out on whatever VFO B held. The rig here
//! is a rigctld in front of a radio that keeps a split and a VFO B of its own and notes where each
//! key went out; the loop is the real `RadioLoop::step`.
use super::*;

const DIAL: u64 = 14_250_000;
/// Where VFO B was left, nothing to do with what Nexus shows.
const VFO_B: u64 = 14_152_000;

#[derive(Default)]
struct Radio {
    split: bool,
    /// VFO A, the receive dial.
    vfo_a: u64,
    vfo_b: u64,
    keyed: bool,
    /// `I` is answered `RPRT -1`, and not taken.
    refuse_tx_dial: bool,
    /// `I` is not answered at all, and not taken.
    silent_tx_dial: bool,
    /// This many `S 0` are refused, and not taken.
    refuse_off: u32,
    /// `S 1` is refused, and not taken.
    refuse_on: bool,
    /// `S 1` is taken, and not answered.
    silent_on: bool,
    /// `S 1` is taken, and answered `RPRT -1`.
    refuse_on_taken: bool,
    /// Where each key went out.
    keys: Vec<u64>,
    /// Every split, TX dial, dial and PTT line.
    wire: Vec<String>,
}

impl Radio {
    /// The answer to `line`, or `None` for silence.
    fn answer(&mut self, line: &str) -> Option<String> {
        if ["S ", "I ", "F ", "T "].iter().any(|v| line.starts_with(v)) {
            self.wire.push(line.to_string());
        }
        let refused = Some("RPRT -1\n".to_string());
        match line {
            "f" => return Some(format!("{}\n", self.vfo_a)),
            "s" => return Some(format!("{}\nVFOB\n", u8::from(self.split))),
            "t" => return Some(format!("{}\n", u8::from(self.keyed))),
            "T 0" => self.keyed = false,
            "S 0 VFOA" if self.refuse_off > 0 => {
                self.refuse_off -= 1;
                return refused;
            }
            "S 0 VFOA" => self.split = false,
            "S 1 VFOB" if self.silent_on => {
                self.split = true;
                return None;
            }
            "S 1 VFOB" if self.refuse_on_taken => {
                self.split = true;
                return refused;
            }
            "S 1 VFOB" if self.refuse_on => return refused,
            "S 1 VFOB" => self.split = true,
            _ if line.starts_with("T ") => {
                self.keyed = true;
                self.keys
                    .push(if self.split { self.vfo_b } else { self.vfo_a });
            }
            _ if line.starts_with("F ") => self.vfo_a = line[2..].parse().unwrap(),
            _ if line.starts_with("I ") => {
                if self.silent_tx_dial {
                    return None;
                }
                if self.refuse_tx_dial {
                    return refused;
                }
                self.vfo_b = line[2..].parse().unwrap();
            }
            _ => {}
        }
        Some("RPRT 0\n".to_string())
    }
}

struct Scene {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    rig: Rig,
    radio: Arc<Mutex<Radio>>,
    /// The radio's rigctld: what a rebuilt link (after Test CAT's hold) opens again.
    addr: String,
    /// Every open of the link fails, as with the wrong port or the radio off: the loop is handed
    /// a rig with no CAT link, as `open_rig`'s failure arms hand it ([`Scene::link_fails`]).
    link_down: bool,
    now: f64,
}

impl Scene {
    fn new(screen: &str, knob: fn(&mut Radio)) -> Scene {
        use std::io::{BufRead, BufReader, Write};
        let mut radio = Radio {
            vfo_a: DIAL,
            vfo_b: VFO_B,
            ..Radio::default()
        };
        knob(&mut radio);
        let radio = Arc::new(Mutex::new(radio));
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        let served = radio.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { return };
                let mut out = stream.try_clone().unwrap();
                for line in BufReader::new(stream).lines() {
                    let Ok(line) = line else { break };
                    let Some(reply) = served.lock().unwrap().answer(line.trim()) else {
                        continue;
                    };
                    if out.write_all(reply.as_bytes()).is_err() {
                        break;
                    }
                }
            }
        });
        let engine = engine_on(3073);
        {
            let mut e = engine.lock().unwrap();
            let mut s = e.settings().clone();
            s.license_class = tempo_app::settings::LicenseClass::Extra;
            s.split_mode = tempo_app::settings::SplitMode::None;
            e.apply_settings(s);
            e.set_operating_mode(screen, false);
            e.set_frequency(DIAL as f64 / 1e6, "20m", "USB");
            e.set_tx_enabled(true);
        }
        let state = loop_state_for(&engine);
        let mut s = Scene {
            engine,
            state,
            rig: Rig::rigctld(&addr),
            radio,
            addr,
            link_down: false,
            now: 1_000.0,
        };
        s.run(5);
        s.radio.lock().unwrap().wire.clear();
        s
    }

    /// `ticks` ticks, 200 ms of the loop's clock apart.
    fn run(&mut self, ticks: usize) {
        for _ in 0..ticks {
            let (addr, link_down) = (self.addr.clone(), self.link_down);
            let (sinks, mut ra) = (no_sinks(), mock_reopen_audio());
            let mut rr = move |_t: &Transport, _coexist: bool| -> RigOpen {
                if link_down {
                    return (Rig::vox(), None, CatProbe::status(Some(false), "no answer"));
                }
                (Rig::rigctld(&addr), None, CatProbe::status(None, ""))
            };
            let mut backend = MockBackend::new();
            let mut station = StationSinks::new();
            self.state
                .step(
                    &self.engine,
                    &mut backend,
                    &mut self.rig,
                    &sinks,
                    self.now,
                    &mut ra,
                    &mut rr,
                    &mut station,
                )
                .unwrap();
            self.now += 200.0;
        }
    }

    /// The CAT link goes, and will not open again until [`Self::link_returns`]: the loop runs a rig
    /// with no CAT link, while the radio is still keyed by VOX or a keying line.
    fn link_fails(&mut self) {
        self.link_down = true;
        self.rig = Rig::vox();
        self.state.cat_ok = Some(false);
    }

    /// The link opens again on the loop's next reopen.
    fn link_returns(&mut self) {
        self.link_down = false;
    }

    fn qsy(&mut self, mhz: f64) {
        self.engine.lock().unwrap().set_frequency(mhz, "20m", "USB");
        self.run(10);
    }

    fn tx_allowed(&self) -> bool {
        self.engine.lock().unwrap().tx_allowed()
    }

    fn split_to(&mut self, mhz: f64) {
        self.engine.lock().unwrap().request_split(Some(mhz));
        self.run(1);
    }

    fn ptt(&mut self, on: bool) {
        self.engine.lock().unwrap().set_ptt(on);
        self.run(3);
    }

    fn keys(&self) -> Vec<u64> {
        self.radio.lock().unwrap().keys.clone()
    }

    fn wire(&self) -> Vec<String> {
        self.radio.lock().unwrap().wire.clone()
    }

    fn in_split(&self) -> bool {
        self.radio.lock().unwrap().split
    }

    fn told(&self) -> String {
        self.engine.lock().unwrap().snapshot().radio.cat_detail
    }
}

/// ⛔ SPLIT GOES OFF AGAIN AT THE RADIO, BEFORE ANYTHING IS KEYED. The radio takes split on and
/// refuses its transmit frequency, or never answers it: split is off again within the same tick,
/// no dial is written, and the PTT goes out on the receive dial Nexus shows and judges.
#[test]
fn a_refused_split_frequency_puts_the_radio_back_to_simplex_before_the_ptt() {
    for screen in ["phone", "cw"] {
        for knob in [(|r| r.refuse_tx_dial = true) as fn(&mut Radio), |r| {
            r.silent_tx_dial = true
        }] {
            let mut s = Scene::new(screen, knob);
            s.split_to(14.255);
            assert_eq!(
                (s.wire(), s.in_split()),
                (
                    vec!["S 1 VFOB".into(), "I 14255000".into(), "S 0 VFOA".into()],
                    false
                ),
                "{screen}"
            );
            assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), None);
            if screen == "phone" {
                s.run(5);
                s.ptt(true);
                assert_eq!(s.keys(), [DIAL], "{:?}", s.wire());
                s.ptt(false);
                assert!(!s.radio.lock().unwrap().keyed);
            }
        }
    }
}

/// The same for a second press on a split that stands: the radio refuses the new transmit
/// frequency, and the split it was in goes off, as Nexus shows.
#[test]
fn a_refused_step_of_a_standing_split_turns_it_off_when_nothing_is_keyed() {
    let mut s = Scene::new("phone", |_| {});
    s.split_to(14.255);
    s.run(3);
    s.radio.lock().unwrap().refuse_tx_dial = true;
    s.split_to(14.256);
    assert!(!s.in_split(), "{:?}", s.wire());
    s.run(5);
    s.ptt(true);
    assert_eq!(s.keys(), [DIAL]);
}

/// ⛔ A SPLIT OFF THE RADIO DOES NOT CONFIRM HOLDS TRANSMIT, and the operator is told the radio may
/// still be in split and what to do. Nexus sends the split off again by itself; once the radio
/// takes it the hold ends, the line is taken down, and a key goes out on the receive dial.
#[test]
fn a_split_off_the_radio_does_not_confirm_holds_transmit_until_it_does() {
    let mut s = Scene::new("phone", |r| {
        r.refuse_tx_dial = true;
        r.refuse_off = u32::MAX;
    });
    s.split_to(14.255);
    assert!(s.in_split(), "premise: the radio is still in split");
    s.run(5);
    s.ptt(true);
    assert_eq!(s.keys(), [0u64; 0], "{:?}", s.wire());
    assert!(!s.engine.lock().unwrap().tx_allowed());
    let told = s.told();
    assert!(
        told.contains("may still be in split") && told.contains("turn SPLIT off on the radio"),
        "{told}"
    );
    s.ptt(false);
    s.radio.lock().unwrap().refuse_off = 0;
    s.run(15);
    assert!(!s.in_split(), "sent again: {:?}", s.wire());
    assert!(!s.told().contains("may still be in split"), "{}", s.told());
    s.ptt(true);
    assert_eq!(s.keys(), [DIAL], "{:?}", s.wire());
}

/// ⛔ THE WAY OUT the line names works on a radio that never takes split off: the operator turns
/// SPLIT off on the radio, and its own split read ends the hold.
#[test]
fn split_turned_off_on_the_radio_ends_the_hold_where_the_radio_reads_its_split() {
    let mut s = Scene::new("phone", |r| {
        r.refuse_tx_dial = true;
        r.refuse_off = u32::MAX;
    });
    s.state.split_detect = Some(crate::baud_ladder::SplitDetect::Native);
    s.split_to(14.255);
    s.run(15);
    s.ptt(true);
    s.ptt(false);
    assert_eq!(
        s.keys(),
        [0u64; 0],
        "premise: held while the radio reads split on"
    );
    s.radio.lock().unwrap().split = false;
    s.run(15);
    s.ptt(true);
    assert_eq!(s.keys(), [DIAL], "{:?}", s.told());
}

/// A new split the radio takes ends the hold, and the split off that was owed is not sent into it.
#[test]
fn a_split_the_radio_takes_after_a_refused_one_stands() {
    let mut s = Scene::new("phone", |r| {
        r.refuse_tx_dial = true;
        r.refuse_off = 1;
    });
    s.split_to(14.255);
    s.radio.lock().unwrap().refuse_tx_dial = false;
    s.split_to(14.256);
    s.run(20);
    assert_eq!(
        s.wire(),
        [
            "S 1 VFOB",
            "I 14255000",
            "S 0 VFOA",
            "S 1 VFOB",
            "I 14256000"
        ]
    );
    s.ptt(true);
    assert_eq!(s.keys(), [14_256_000]);
}

/// CONTROL: a split the radio takes, and split off, write what they always did and no dial.
#[test]
fn a_split_the_radio_takes_and_split_off_write_what_they_did() {
    let mut s = Scene::new("phone", |_| {});
    s.split_to(14.255);
    s.run(20);
    assert_eq!(s.wire(), ["S 1 VFOB", "I 14255000"]);
    s.ptt(true);
    s.ptt(false);
    s.engine.lock().unwrap().request_split(None);
    s.run(20);
    assert_eq!(
        s.wire(),
        ["S 1 VFOB", "I 14255000", "T 1", "T 0", "S 0 VFOA"]
    );
    assert_eq!(s.keys(), [14_255_000]);
}

/// ⛔ NEVER A SPLIT OFF INTO AN OVER ON A SPLIT THAT STANDS: it would move the voice onto the
/// station being called. A step the radio refuses while it transmits leaves the split it has, in
/// Nexus as at the radio, and the over goes on.
#[test]
fn a_step_refused_during_an_over_leaves_the_split_the_radio_has() {
    let mut s = Scene::new("phone", |_| {});
    s.split_to(14.255);
    s.run(3);
    s.ptt(true);
    s.radio.lock().unwrap().refuse_tx_dial = true;
    s.split_to(14.256);
    s.run(15);
    let wire = s.wire();
    assert!(
        !wire.iter().any(|l| l == "S 0 VFOA" || l == "T 0"),
        "{wire:?}"
    );
    assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), Some(14.255));
    assert!(s.told().contains("14.2550"), "{}", s.told());
    s.ptt(false);
    assert!(!s.radio.lock().unwrap().keyed);
    s.ptt(true);
    assert_eq!(s.keys(), [14_255_000, 14_255_000]);
}

/// ⛔ THE UNKEY DOES NOT WAIT ON A SPLIT OFF. A step that gets no answer during an over leaves the
/// transmit frequency unknown: the radio is unkeyed at once, and only then is split sent off.
#[test]
fn a_step_never_answered_during_an_over_unkeys_first_then_turns_split_off() {
    let mut s = Scene::new("phone", |_| {});
    s.split_to(14.255);
    s.run(3);
    s.ptt(true);
    s.radio.lock().unwrap().silent_tx_dial = true;
    s.split_to(14.256);
    assert_eq!(
        s.wire().last().map(String::as_str),
        Some("T 0"),
        "{:?}",
        s.wire()
    );
    s.run(15);
    assert!(!s.in_split(), "{:?}", s.wire());
    assert!(!s.wire().iter().any(|l| l.starts_with("F ")));
}

/// STOP TX WORKS WHILE TRANSMIT IS HELD, and while a radio refuses split off under a key.
#[test]
fn stop_tx_unkeys_with_split_off_never_confirmed() {
    let mut s = Scene::new("phone", |r| {
        r.refuse_tx_dial = true;
        r.refuse_off = u32::MAX;
    });
    s.ptt(true);
    assert_eq!(s.keys(), [DIAL], "premise: keyed in simplex");
    s.engine.lock().unwrap().request_split(Some(14.255));
    s.engine.lock().unwrap().halt_tx();
    s.run(1);
    assert!(!s.radio.lock().unwrap().keyed, "{:?}", s.wire());
    s.run(15);
    assert_eq!(s.keys(), [DIAL], "nothing keys after it");
}

/// ⛔ A SATELLITE UPLINK THE RADIO REFUSES IS NOT TURNED INTO SIMPLEX, which would transmit on the
/// bird's own downlink: no split off is sent, and transmit is held.
#[test]
fn a_refused_satellite_uplink_holds_transmit_and_sends_no_split_off() {
    const RS44: tempo_core::doppler::Transponder = tempo_core::doppler::Transponder {
        uplink_centre_hz: 145_965_000,
        downlink_centre_hz: 435_640_000,
        invert: true,
        half_width_hz: 30_000,
    };
    let mut s = Scene::new("phone", |r| r.refuse_tx_dial = true);
    {
        let mut e = s.engine.lock().unwrap();
        e.confirm_sat_uplink(None, Some(tempo_app::settings::SatVfoMap::ADownBUp));
        e.set_sat_transponder(Some(("bird|transponder".into(), 0, RS44)));
        e.set_sat_single_channel_fm(false);
        e.set_sat_uplink_cw(false);
        e.sat_tune_nominal(SSB_BIRD, 1_000_000);
    }
    s.run(15);
    let wire = s.wire();
    assert!(wire.iter().any(|l| l.starts_with("I 145")), "{wire:?}");
    assert!(!wire.iter().any(|l| l == "S 0 VFOA"), "{wire:?}");
    s.engine.lock().unwrap().set_tx_enabled(true);
    s.ptt(true);
    assert_eq!(s.keys(), [0u64; 0], "{:?}", s.wire());
    assert!(s.told().contains("uplink"), "{}", s.told());
}

/// Test CAT's port hold, from its press to its release: `ticks` of the loop with the port handed
/// to the prober, the loop's rig a stand-in with no CAT link. `during` acts at the start of the
/// hold, `at_end` looks at its last tick.
fn through_a_test_cat_hold(
    s: &mut Scene,
    ticks: usize,
    during: impl FnOnce(&mut Scene),
    at_end: impl FnOnce(&mut Scene),
) {
    s.engine.lock().unwrap().hold_cat_port();
    s.run(2);
    assert!(!s.rig.has_control(), "premise: the hold put in a stand-in");
    during(s);
    s.run(ticks);
    at_end(s);
    s.engine.lock().unwrap().release_cat_port();
    s.run(2);
    assert!(
        s.rig.has_control(),
        "premise: the link was rebuilt to the radio"
    );
}

/// ⛔ A STAND-IN WITH NO CAT LINK NEVER CONFIRMS SPLIT OFF. While Test CAT has the port the loop
/// runs a rig with no control channel, which answers every write and sends nothing. The split off
/// a refused split owes is not sent to it, transmit stays held through the hold, and once the
/// link to the radio is back the split off goes to the radio again: held for as long as the
/// radio refuses it, and over once the radio takes it.
#[test]
fn a_test_cat_hold_never_confirms_the_split_off_a_refused_split_owes() {
    for takes_it_after in [false, true] {
        let mut s = Scene::new("phone", |r| {
            r.refuse_tx_dial = true;
            r.refuse_off = u32::MAX;
        });
        s.split_to(14.255);
        assert!(s.in_split(), "premise");
        let wire = s.wire();
        through_a_test_cat_hold(
            &mut s,
            20,
            |s| s.radio.lock().unwrap().refuse_off = if takes_it_after { 0 } else { u32::MAX },
            |s| {
                let told = s.told();
                assert!(!told.contains("the radio confirmed split OFF"), "{told}");
                assert!(!s.engine.lock().unwrap().tx_allowed(), "held: {told}");
                assert!(s.state.refused_split_off_at.is_some(), "still owed");
            },
        );
        s.run(15);
        let after: Vec<String> = s.wire()[wire.len()..].to_vec();
        assert!(
            after.iter().any(|l| l == "S 0 VFOA"),
            "sent again to the radio: {after:?}"
        );
        assert_eq!(s.in_split(), !takes_it_after, "{:?}", s.wire());
        s.ptt(true);
        if takes_it_after {
            assert!(
                s.told().contains("the radio confirmed split OFF"),
                "{}",
                s.told()
            );
            assert_eq!(s.keys(), [DIAL], "{:?}", s.wire());
        } else {
            assert!(s.told().contains("may still be in split"), "{}", s.told());
            assert!(!s.engine.lock().unwrap().tx_allowed());
            assert_eq!(s.keys(), [0u64; 0], "{:?}", s.wire());
        }
    }
}

/// How the radio is set up for a scene.
type Knob = fn(&mut Radio);

/// How the radio answers a split on it may have taken: not at all, or refused although it took it.
/// Each is also run with the split on refused and not taken.
const SPLIT_ON_UNCONFIRMED: [(&str, Knob); 3] = [
    ("unanswered", |r| r.silent_on = true),
    ("refused, though taken", |r| r.refuse_on_taken = true),
    ("refused", |r| r.refuse_on = true),
];

/// ⛔ A SPLIT ON THE RADIO DID NOT CONFIRM MAY STAND, and is sent off before anything keys. The
/// radio gave no answer to `S 1`, or refused it though it took it: Nexus shows SPLIT off and judges
/// the receive dial, so split goes off at the radio at once, and the PTT goes out on the receive
/// dial, never on VFO B.
#[test]
fn a_split_on_the_radio_did_not_confirm_is_sent_off_before_the_ptt() {
    for (how, knob) in SPLIT_ON_UNCONFIRMED {
        let mut s = Scene::new("phone", knob);
        s.split_to(14.255);
        assert_eq!(
            (s.wire(), s.in_split()),
            (vec!["S 1 VFOB".into(), "S 0 VFOA".into()], false),
            "{how}"
        );
        assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), None, "{how}");
        s.run(5);
        assert!(s.tx_allowed(), "{how}: {}", s.told());
        s.ptt(true);
        assert_eq!(s.keys(), [DIAL], "{how}: {:?}", s.wire());
        s.ptt(false);
    }
}

/// ⛔ …AND TRANSMIT IS HELD UNTIL THE RADIO CONFIRMS SPLIT OFF. Where it does not, the line says
/// SPLIT is shown off while the radio may still be in split, and what to do; the split off is sent
/// again by itself, and once the radio takes it the hold ends and a key goes out on the receive
/// dial.
#[test]
fn a_split_on_the_radio_did_not_confirm_holds_transmit_until_split_off_is() {
    for (how, knob) in SPLIT_ON_UNCONFIRMED {
        let mut s = Scene::new("phone", knob);
        s.radio.lock().unwrap().refuse_off = 2;
        s.split_to(14.255);
        assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), None, "{how}");
        s.run(3);
        s.ptt(true);
        assert_eq!(s.keys(), [0u64; 0], "{how}: {:?}", s.wire());
        assert!(!s.tx_allowed(), "{how}");
        let told = s.told();
        assert!(
            told.contains("Nexus shows SPLIT off")
                && told.contains("may still be in split")
                && told.contains("turn SPLIT off on the radio"),
            "{how}: {told}"
        );
        s.ptt(false);
        s.run(30);
        let offs = s.wire().iter().filter(|l| *l == "S 0 VFOA").count();
        assert!(
            !s.in_split() && offs == 3,
            "{how}: sent again: {:?}",
            s.wire()
        );
        assert!(s.tx_allowed(), "{how}: {}", s.told());
        s.ptt(true);
        assert_eq!(s.keys(), [DIAL], "{how}: {:?}", s.wire());
    }
}

/// …BUT A SPLIT ON THAT NEVER REACHED THE RADIO HOLDS NOTHING and sends nothing after it: here its
/// rigctld refused the connection.
#[test]
fn a_split_on_never_sent_to_the_radio_holds_nothing() {
    let mut s = Scene::new("phone", |_| {});
    s.rig = Rig::rigctld("127.0.0.1:1");
    s.run(1);
    assert!(s.tx_allowed(), "premise: {}", s.told());
    s.split_to(14.255);
    assert!(s.tx_allowed(), "{}", s.told());
    assert!(!s.told().contains("split OFF"), "{}", s.told());
    assert!(s.wire().is_empty(), "{:?}", s.wire());
}

/// ⛔ THE SAME FOR ANY SPLIT OFF WRITTEN TO A RIG WITH NO CAT LINK, where the radio has one
/// configured: a link that failed to open is parked as such a rig. The split is unknown, never
/// simplex, and transmit is held.
#[test]
fn a_split_off_written_to_a_rig_with_no_cat_link_is_not_confirmed() {
    let mut s = Scene::new("phone", |_| {});
    s.split_to(14.255);
    s.run(3);
    assert!(s.engine.lock().unwrap().tx_allowed(), "premise");
    let mut stand_in = Rig::vox();
    let note = s.state.write_split_off(&s.engine, &mut stand_in);
    assert!(
        note.as_deref().is_some_and(|n| n.contains(NO_LINK)),
        "{note:?}"
    );
    assert!(!s.engine.lock().unwrap().tx_allowed());
}

/// A split pressed while Test CAT has the port waits for the radio, as one pressed under a key
/// does: it is not written to the stand-in and lost, and it goes to the radio once the hold ends.
#[test]
fn a_split_pressed_during_a_test_cat_hold_goes_to_the_radio_after_it() {
    let mut s = Scene::new("phone", |_| {});
    through_a_test_cat_hold(
        &mut s,
        10,
        |s| s.engine.lock().unwrap().request_split(Some(14.255)),
        |_| {},
    );
    s.run(10);
    let split_lines: Vec<String> = s
        .wire()
        .into_iter()
        .filter(|l| !l.starts_with("T "))
        .collect();
    assert_eq!(split_lines, ["S 1 VFOB", "I 14255000"]);
    s.ptt(true);
    assert_eq!(s.keys(), [14_255_000]);
}

/// ⛔ THE OWED SPLIT OFF SURVIVES A SECOND PRESS THE RADIO REFUSES. Pressed again during the hold,
/// with `S 1` refused, no split stands and none was confirmed off (the split off sent behind the
/// refused `S 1` is refused too): transmit stays held, the operator reads why, and the split off is
/// sent again.
#[test]
fn a_refused_split_on_during_the_hold_keeps_the_split_off_owed() {
    let mut s = Scene::new("phone", |r| {
        r.refuse_tx_dial = true;
        r.refuse_off = 2;
    });
    s.split_to(14.255);
    assert!(s.in_split(), "premise");
    s.radio.lock().unwrap().refuse_on = true;
    s.split_to(14.256);
    assert!(s.told().contains("may still be in split"), "{}", s.told());
    assert!(!s.engine.lock().unwrap().tx_allowed());
    s.run(30);
    assert!(!s.in_split(), "sent again: {:?}", s.wire());
    s.ptt(true);
    assert_eq!(s.keys(), [DIAL], "{:?}", s.wire());
}

/// …and a second press Nexus refuses itself (here: outside the licence while the radio is keyed
/// at its own PTT) keeps it owed too, said with its reason.
#[test]
fn a_press_refused_under_a_key_during_the_hold_keeps_the_split_off_owed() {
    let mut s = Scene::new("phone", |r| {
        r.refuse_tx_dial = true;
        r.refuse_off = 1;
    });
    s.split_to(14.255);
    assert!(s.in_split(), "premise");
    s.radio.lock().unwrap().keyed = true;
    s.run(10);
    s.split_to(14.360);
    let told = s.told();
    assert!(
        told.contains("outside your license") && told.contains("may still be in split"),
        "{told}"
    );
    s.radio.lock().unwrap().keyed = false;
    s.run(30);
    assert!(!s.in_split(), "sent again: {:?}", s.wire());
}

/// What the operator reads when transmit is held for want of a CAT link.
const NO_LINK: &str = "CAT is not connected";

/// ⛔ A SPLIT NEXUS NEVER SENT TO THE RADIO HOLDS NOTHING. CAT is configured but its link never
/// opened (wrong port, the radio off at start), and the radio is keyed by VOX or a keying line. An
/// "UP" spot, then the next spot, a second QSY, SPLIT on and off: nothing reached the radio, whose
/// split is then the operator's own, so transmit is never held, as with no CAT at all.
#[test]
fn a_split_never_sent_to_the_radio_holds_nothing_when_its_link_never_opened() {
    let mut s = Scene::new("phone", |_| {});
    s.link_fails();
    s.run(5);
    assert!(s.tx_allowed(), "premise");
    s.split_to(14.255);
    s.run(5);
    for mhz in [14.230, 14.240] {
        s.qsy(mhz);
        assert!(s.tx_allowed(), "after a QSY to {mhz}: {}", s.told());
    }
    s.split_to(14.245);
    s.run(3);
    s.engine.lock().unwrap().request_split(None);
    s.run(10);
    assert!(s.tx_allowed(), "after SPLIT on and off: {}", s.told());
    s.run(100);
    assert!(s.tx_allowed(), "{}", s.told());
    assert!(!s.told().contains("split OFF"), "{}", s.told());
    assert!(
        s.wire().is_empty(),
        "premise: nothing reached the radio: {:?}",
        s.wire()
    );
}

/// ⛔ …BUT A SPLIT THE RADIO TOOK BEFORE ITS LINK WENT STILL HOLDS, and is said as what it is. The
/// QSY's split off cannot reach the radio, which may still be in split: transmit is held, and the
/// line says CAT is not connected, never "change frequency", which does nothing then (a second
/// QSY, and SPLIT on and off, are tried). The way out: once the link is back the split off goes
/// to the radio by itself, and the hold ends when the radio takes it.
#[test]
fn a_split_the_radio_took_before_its_link_failed_holds_until_cat_is_back() {
    let mut s = Scene::new("phone", |_| {});
    s.split_to(14.255);
    s.run(3);
    assert!(s.in_split() && s.tx_allowed(), "premise: {:?}", s.wire());
    s.link_fails();
    s.run(5);
    for mhz in [14.230, 14.240] {
        s.qsy(mhz);
        let told = s.told();
        assert!(!s.tx_allowed(), "held after a QSY to {mhz}: {told}");
        assert!(
            told.contains(NO_LINK) && !told.contains("change frequency"),
            "{told}"
        );
    }
    s.split_to(14.245);
    s.run(3);
    s.engine.lock().unwrap().request_split(None);
    s.run(10);
    let told = s.told();
    assert!(!s.tx_allowed(), "held after SPLIT on and off: {told}");
    assert!(told.contains(NO_LINK), "{told}");
    s.ptt(true);
    s.ptt(false);
    assert_eq!(s.keys(), [0u64; 0], "{:?}", s.wire());
    assert!(s.in_split(), "premise: nothing reached the radio meanwhile");
    // The radio's dial where Nexus last put it, so that no dial read differing from Nexus's (a
    // QSY at the radio's knob, which sends split off as well) is what ends the hold.
    s.radio.lock().unwrap().vfo_a = 14_240_000;
    s.link_returns();
    for _ in 0..600 {
        s.run(1);
        if !s.in_split() {
            break;
        }
    }
    assert!(
        !s.in_split(),
        "sent to the radio once its link is back: {:?}",
        s.wire()
    );
    s.run(5);
    assert!(s.tx_allowed(), "{}", s.told());
    s.ptt(true);
    let radio = s.radio.lock().unwrap();
    assert_eq!(radio.keys, [radio.vfo_a], "{:?}", radio.wire);
}

/// ⛔ TEST CAT'S HOLD ALWAYS HOLDS: a split off written while Test CAT has the port reached only the
/// stand-in. Transmit is held, the line says CAT is not connected, and after the hold the split
/// off goes to the radio, which ends the hold once the radio takes it.
#[test]
fn a_split_off_during_a_test_cat_hold_holds_until_the_radio_takes_it() {
    let mut s = Scene::new("phone", |_| {});
    through_a_test_cat_hold(
        &mut s,
        5,
        |s| {
            let note = s.state.write_split_off(&s.engine, &mut s.rig);
            assert!(
                note.as_deref().is_some_and(|n| n.contains(NO_LINK)),
                "{note:?}"
            );
        },
        |s| assert!(!s.tx_allowed(), "held: {}", s.told()),
    );
    s.run(15);
    assert!(
        s.wire().iter().any(|l| l == "S 0 VFOA"),
        "sent to the radio: {:?}",
        s.wire()
    );
    assert!(s.tx_allowed(), "{}", s.told());
    s.ptt(true);
    assert_eq!(s.keys(), [DIAL], "{:?}", s.wire());
}
