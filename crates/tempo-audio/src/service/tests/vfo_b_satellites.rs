//! ⭐ A SATELLITE PASS AND THE LOCK BEHIND A B PRESS. A pass presses no VFO: its uplink goes out as a
//! split, or in satellite mode, so the lock never comes with one. Pressed ahead of the pass, B locks
//! until the pass's own split is on the radio, for the transmit frequency is then that split's.
//! Pressed during the pass it locks until A is pressed, and the pass goes on under it. Real loop,
//! against Nexus's own CI-V daemon and against a rigctld that does to the VFOs what Hamlib's drivers
//! do.

use super::cw_stop::logging_rigctld;
use super::*;
use tempo_app::settings::SatVfoMap;
use tempo_core::doppler::{DownlinkClass, Transponder};

const RS44: Transponder = Transponder {
    uplink_centre_hz: 145_965_000,
    downlink_centre_hz: 435_640_000,
    invert: true,
    half_width_hz: 30_000,
};
/// The ISS voice repeater's V/V pair: both legs on 2 m.
const ISS_VOICE: Transponder = Transponder {
    uplink_centre_hz: 144_490_000,
    downlink_centre_hz: 145_800_000,
    invert: false,
    half_width_hz: 0,
};
/// The ISS digipeater: one frequency, up and down.
const ISS_APRS: Transponder = Transponder {
    uplink_centre_hz: 145_825_000,
    downlink_centre_hz: 145_825_000,
    invert: false,
    half_width_hz: 0,
};
/// CW up on 15 m, FM down on 70 cm.
const KOSEN1: Transponder = Transponder {
    uplink_centre_hz: 21_137_500,
    downlink_centre_hz: 435_525_000,
    invert: false,
    half_width_hz: 0,
};

/// One radio and one bird.
#[derive(Clone, Copy, Debug)]
struct Scene {
    model: u32,
    /// Served by Nexus's own CI-V.
    civ: bool,
    map: SatVfoMap,
    section: &'static str,
    bird: Transponder,
    class: DownlinkClass,
    uplink_cw: bool,
}

const fn scene(model: u32, civ: bool, map: SatVfoMap, bird: Transponder, fm: bool) -> Scene {
    Scene {
        model,
        civ,
        map,
        section: "phone",
        bird,
        class: if fm { FM_BIRD } else { SSB_BIRD },
        uplink_cw: false,
    }
}

const CIV_CROSS: Scene = scene(3081, true, SatVfoMap::MainDownSubUp, RS44, false);
const CIV_SAME_BAND: Scene = scene(3081, true, SatVfoMap::MainDownSubUp, ISS_VOICE, true);
const HAMLIB_9700_SAME_BAND: Scene = scene(3081, false, SatVfoMap::ADownBUp, ISS_VOICE, true);
const IC705: Scene = scene(3085, false, SatVfoMap::ADownBUp, RS44, false);
const IC7100: Scene = scene(3070, false, SatVfoMap::ADownBUp, RS44, false);
const FT991: Scene = scene(1035, false, SatVfoMap::ADownBUp, RS44, false);

/// VFO A and B behind a Hamlib driver.
struct Vfos {
    model: u32,
    on_b: bool,
    /// The VFO the driver was told, whose dial it reads and writes.
    told_b: bool,
    split: bool,
    a: u64,
    b: u64,
    /// The radio takes B, and its answer is lost: the driver goes on believing A.
    lost: bool,
    /// Keyed at the radio, and as `t` last told Hamlib: it then answers a split "OK" and sends
    /// nothing.
    keyed: bool,
    key_known: bool,
}

impl Vfos {
    fn answer(&mut self, line: &str) -> Option<String> {
        let mut words = line.split_whitespace();
        match (words.next()?, words.next()) {
            ("\\dump_caps", _) => {
                return Some(format!(
                    "Caps dump for model: {}\nCan get VFO:\t{}\n",
                    self.model,
                    if self.model == 1035 { 'Y' } else { 'N' }
                ))
            }
            ("V", Some(vfo)) => {
                self.told_b = vfo == "VFOB";
                // The FT-991's driver sends nothing.
                self.on_b = self.told_b && self.model != 1035;
                if self.lost && self.told_b {
                    self.told_b = false;
                    return Some("RPRT -5\n".into());
                }
            }
            ("S", _) if self.key_known => {}
            ("S", Some(on)) => {
                self.split = on == "1";
                // Hamlib selects VFO A with a split unless it believes the radio is there, and not on
                // the Icoms with satellite mode.
                if self.model != 3081 && self.told_b {
                    (self.on_b, self.told_b) = (false, false);
                }
            }
            ("F", Some(hz)) if self.told_b => self.b = hz.parse().ok()?,
            ("F", Some(hz)) => self.a = hz.parse().ok()?,
            ("I", Some(hz)) => self.b = hz.parse().ok()?,
            ("f", None) => {
                return Some(format!("{}\n", if self.told_b { self.b } else { self.a }));
            }
            ("v", None) => return Some(format!("VFO{}\n", if self.told_b { 'B' } else { 'A' })),
            ("s", None) => return Some(format!("{}\nVFOB\n", u8::from(self.split))),
            ("u", Some("SATMODE")) => return Some("0\n".into()),
            ("m", None) => return Some("USB\n2400\n".into()),
            ("t", None) => {
                self.key_known = self.keyed;
                return Some(format!("{}\n", u8::from(self.keyed)));
            }
            _ => {}
        }
        None
    }

    fn transmits_on(&self) -> u64 {
        if self.on_b != self.split {
            self.b
        } else {
            self.a
        }
    }
}

enum On {
    Hamlib(Arc<Mutex<Vfos>>, Arc<Mutex<Vec<String>>>),
    Civ(Arc<Mutex<Regs>>),
}

struct Pass {
    scene: Scene,
    engine: Arc<Mutex<Engine>>,
    backend: MockBackend,
    rig: Rig,
    state: RadioLoop,
    on: On,
    now: f64,
    clock_ms: u64,
    rate: f64,
    /// Could Nexus key, after each step?
    allowed: Vec<bool>,
}

impl Pass {
    fn new(scene: Scene) -> Self {
        let engine = engine_on(scene.model);
        {
            let mut e = engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_operating_mode(scene.section, false);
            e.set_frequency(145.9, "2m", "USB");
            e.confirm_sat_uplink(None, Some(scene.map));
            e.set_tx_enabled(true);
        }
        let mut state = loop_state_for(&engine);
        let (rig, on) = if scene.civ {
            let (d, rig, regs) = civ_daemon_rig(false);
            state.rigctld_proc = Some(CatDaemon::Native(d));
            (rig, On::Civ(regs))
        } else {
            let vfos = Arc::new(Mutex::new(Vfos {
                model: scene.model,
                on_b: false,
                told_b: false,
                split: false,
                a: 145_900_000,
                b: 146_100_000,
                lost: false,
                keyed: false,
                key_known: false,
            }));
            let v = Arc::clone(&vfos);
            let (addr, log) = logging_rigctld(move |line| v.lock().unwrap().answer(line));
            (Rig::rigctld(&addr), On::Hamlib(vfos, log))
        };
        let mut pass = Pass {
            scene,
            engine,
            backend: MockBackend::new(),
            rig,
            state,
            on,
            now: 1_000_000.0,
            clock_ms: 1_005_000,
            rate: -6.0,
            allowed: Vec::new(),
        };
        pass.go(10, |_| {});
        pass
    }

    /// Change the engine, then run `steps` steps of the loop, 200 ms apart.
    fn go(&mut self, steps: usize, act: impl FnOnce(&mut Engine)) {
        act(&mut self.engine.lock().unwrap());
        let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
        let mut station = StationSinks::new();
        for _ in 0..steps {
            self.now += 200.0;
            self.state
                .step(
                    &self.engine,
                    &mut self.backend,
                    &mut self.rig,
                    &sinks,
                    self.now,
                    &mut ra,
                    &mut rr,
                    &mut station,
                )
                .unwrap();
            self.allowed.push(self.engine.lock().unwrap().tx_allowed());
        }
    }

    /// The pick, as the command makes it, and the pass is up.
    fn pick(&mut self) {
        let (s, now) = (self.scene, self.clock_ms);
        self.go(12, |e| {
            e.set_sat_transponder(Some(("bird|transponder".into(), 0, s.bird)));
            e.set_sat_single_channel_fm(false);
            e.set_sat_uplink_cw(s.uplink_cw);
            e.sat_tune_nominal(s.class, now);
            e.set_sat_pass_engaged(true);
        });
    }

    /// `n` Doppler corrections, 15 s apart.
    fn doppler(&mut self, n: usize) {
        for _ in 0..n {
            self.clock_ms += 15_000;
            self.rate += 1.0;
            let (rate, now) = (self.rate, self.clock_ms);
            self.go(8, |e| {
                e.sat_doppler_tick(rate, now, false);
            });
        }
    }

    /// Everything the radio was sent.
    fn wire(&self) -> Vec<String> {
        match &self.on {
            On::Hamlib(_, log) => log.lock().unwrap().clone(),
            On::Civ(regs) => regs
                .lock()
                .unwrap()
                .wire
                .iter()
                .map(|f| f.iter().map(|b| format!("{b:02X}")).collect())
                .collect(),
        }
    }

    /// Where the radio would transmit now. (The CI-V stand-in keeps the transmitting VFO's dial.)
    fn transmits_on(&self) -> u64 {
        match &self.on {
            On::Hamlib(vfos, _) => vfos.lock().unwrap().transmits_on(),
            On::Civ(regs) => {
                let r = regs.lock().unwrap();
                match (r.satmode, r.split) {
                    (true, _) => r.sub_hz,
                    (_, true) => r.unselected_hz,
                    _ => r.main_hz,
                }
            }
        }
    }

    fn uplink(&self) -> u64 {
        let standing = self.engine.lock().unwrap().standing_split();
        standing.expect("the uplink is on the radio").0
    }

    fn waits_for_b(&self) -> bool {
        let radio = self.engine.lock().unwrap().snapshot().radio;
        radio.tx_vfo_b_unconfirmed
    }

    fn may_key(&self) -> bool {
        self.engine.lock().unwrap().tx_allowed()
    }

    fn told(&self, what: &str) {
        let judged = self.engine.lock().unwrap().snapshot().radio.tx_emission_mhz;
        eprintln!(
            "{what} {:?}\n  may key {} on {} judged {judged:?}\n  each step {:?}\n  wire {:?}",
            self.scene,
            self.may_key(),
            self.transmits_on(),
            self.allowed
                .iter()
                .map(|a| u8::from(*a))
                .collect::<Vec<_>>(),
            self.wire()
        );
    }
}

/// No pass locks transmit or asks the radio for its VFO: the birds, radios and sections there are.
#[test]
fn a_pass_never_locks_transmit() {
    let on = |s: Scene, section, bird, class, uplink_cw| Scene {
        section,
        bird,
        class,
        uplink_cw,
        ..s
    };
    let uplink_only = |s: Scene| Scene {
        map: SatVfoMap::UplinkOnly,
        ..s
    };
    for s in [
        CIV_CROSS,
        CIV_SAME_BAND,
        HAMLIB_9700_SAME_BAND,
        IC705,
        IC7100,
        FT991,
        // The uplink on this radio, the downlink on another.
        uplink_only(IC705),
        uplink_only(FT991),
        // APRS through the ISS, FT8 over a linear bird, CW up and FM down.
        on(IC705, "aprs", ISS_APRS, FM_BIRD, false),
        on(CIV_CROSS, "aprs", ISS_APRS, FM_BIRD, false),
        on(FT991, "aprs", ISS_APRS, FM_BIRD, false),
        on(IC705, "digital", RS44, SSB_BIRD, false),
        on(CIV_CROSS, "digital", RS44, SSB_BIRD, false),
        on(IC705, "cw", KOSEN1, FM_BIRD, true),
        on(FT991, "cw", KOSEN1, FM_BIRD, true),
    ] {
        let mut p = Pass::new(s);
        p.pick();
        assert!(!p.waits_for_b(), "{s:?}: at the pick");
        p.doppler(4);
        p.told("pass");
        assert!(!p.waits_for_b(), "{s:?}: in the pass");
        assert!(p.may_key(), "{s:?}");
        p.go(20, |e| {
            e.set_sat_pass_engaged(false);
            e.set_sat_transponder(None);
            e.request_split(None);
        });
        p.told("over");
        assert!(!p.waits_for_b(), "{s:?}: after it");
        for asked in ["V ", "u SATMODE"] {
            assert!(!p.wire().iter().any(|l| l.starts_with(asked)), "{s:?}");
        }
    }
}

/// ⛔ B PRESSED JUST AHEAD OF THE PICK does not lock the pass: its split is on the radio, which
/// transmits on the uplink. Nexus's own CI-V writes the uplink into the VFO that transmits; behind
/// Hamlib a split puts these radios on VFO A.
#[test]
fn b_pressed_ahead_of_a_pass_does_not_lock_the_pass() {
    // The select goes out with the poll, so ahead of the pick or just behind it.
    for (s, ahead) in [CIV_CROSS, CIV_SAME_BAND, IC705, IC7100, FT991]
        .into_iter()
        .flat_map(|s| (1..=5).map(move |n| (s, n)))
    {
        let mut p = Pass::new(s);
        p.go(1, |e| e.request_vfo(true));
        assert!(!p.may_key(), "{s:?}: locked at the press");
        p.go(ahead - 1, |_| {});
        p.pick();
        p.doppler(4);
        p.told("B, then the pass");
        assert!(p.may_key(), "{s:?}: in the pass");
        assert!(!p.waits_for_b(), "{s:?}");
        assert_eq!(p.transmits_on(), p.uplink(), "{s:?}: on the uplink");
        let end = p.allowed.len();
        assert!(
            p.allowed[end - 24..].iter().all(|a| *a),
            "{s:?}: throughout"
        );
    }
}

/// …and with the split gone, Nexus's own CI-V has only the press again: locked until A.
#[test]
fn the_lock_is_back_when_the_pass_s_split_goes() {
    for s in [CIV_CROSS, CIV_SAME_BAND] {
        let mut p = Pass::new(s);
        p.go(1, |e| e.request_vfo(true));
        p.pick();
        p.doppler(1);
        assert!(p.may_key(), "{s:?}: scene");
        p.go(30, |e| {
            e.set_sat_pass_engaged(false);
            e.set_sat_transponder(None);
            e.request_split(None);
        });
        assert!(!p.may_key() && p.waits_for_b(), "{s:?}");
        p.go(20, |e| e.request_vfo(false));
        assert!(p.may_key(), "{s:?}: A ends it");
    }
}

/// An IC-9700 behind Hamlib stays on B through a split, so it transmits on VFO A: locked until A.
#[test]
fn b_ahead_of_a_pass_stays_locked_where_the_split_leaves_the_radio_on_b() {
    let mut p = Pass::new(HAMLIB_9700_SAME_BAND);
    p.go(1, |e| e.request_vfo(true));
    p.pick();
    p.doppler(2);
    p.told("B, then the pass");
    assert!(!p.may_key() && p.waits_for_b());
    p.go(20, |e| e.request_vfo(false));
    p.doppler(1);
    assert!(p.may_key(), "A ends it");
    assert_eq!(p.transmits_on(), p.uplink());
}

/// The radio took B and its answer was lost: Hamlib believes it is on A, so the split selects nothing
/// and the radio transmits on the downlink's VFO. Locked.
#[test]
fn a_lost_answer_to_the_select_keeps_the_pass_locked() {
    for s in [IC705, IC7100] {
        let mut p = Pass::new(s);
        if let On::Hamlib(vfos, _) = &p.on {
            vfos.lock().unwrap().lost = true;
        }
        p.go(5, |e| e.request_vfo(true));
        p.pick();
        p.doppler(2);
        assert_ne!(p.transmits_on(), p.uplink(), "{s:?}: scene");
        assert!(!p.may_key(), "{s:?}");
    }
}

/// A split written while the radio is keyed at its own microphone is answered by Hamlib, not by the
/// radio: it ends nothing. The next one does.
#[test]
fn a_split_under_the_radio_s_own_ptt_does_not_end_the_lock() {
    let mut p = Pass::new(IC705);
    let On::Hamlib(vfos, log) = &p.on else {
        panic!("scene")
    };
    let (vfos, log) = (Arc::clone(vfos), Arc::clone(log));
    p.go(1, |e| e.request_vfo(true));
    while !vfos.lock().unwrap().on_b {
        p.go(1, |_| {});
    }
    vfos.lock().unwrap().keyed = true;
    while !vfos.lock().unwrap().key_known {
        p.go(1, |_| {});
    }
    p.pick();
    let split_sent = log.lock().unwrap().iter().any(|l| l == "S 1 VFOB");
    assert!(split_sent, "scene: the split went out under the key");
    assert!(p.waits_for_b(), "locked: the radio is on B yet");
    vfos.lock().unwrap().keyed = false;
    for step in 0..8 {
        p.go(1, |_| {});
        assert!(vfos.lock().unwrap().on_b, "scene: no split since");
        assert!(!p.may_key(), "step {step}: opened with the radio on B");
    }
    p.doppler(3);
    assert!(p.may_key(), "the pass's split is on the radio");
    assert_eq!(p.transmits_on(), p.uplink());
}

/// A pass that needs no split (one frequency up and down), or whose split is refused, is a pass all
/// the same: B pressed in it locks until A.
#[test]
fn b_pressed_in_a_pass_without_a_split_locks_until_a() {
    let one_frequency = Scene {
        section: "aprs",
        bird: ISS_APRS,
        class: FM_BIRD,
        ..IC705
    };
    let refused = Scene {
        map: SatVfoMap::MainDownSubUp,
        ..scene(3081, false, SatVfoMap::ADownBUp, RS44, false)
    };
    for s in [one_frequency, refused] {
        let mut p = Pass::new(s);
        p.pick();
        assert!(!p.wire().iter().any(|l| l == "S 1 VFOB"), "{s:?}: scene");
        let pressed = p.allowed.len();
        p.go(40, |e| e.request_vfo(true));
        assert!(p.allowed[pressed..].iter().all(|a| !a), "{s:?}: opened");
        assert!(p.waits_for_b(), "{s:?}: with the reason");
        p.go(20, |e| e.request_vfo(false));
        assert!(!p.waits_for_b(), "{s:?}: A ends it");
    }
}

/// ⛔ B PRESSED DURING THE PASS locks, says why, and no Doppler correction opens it. A does. The
/// uplink goes on being corrected all the while.
#[test]
fn b_pressed_during_a_pass_locks_until_a_and_the_pass_goes_on() {
    for s in [
        CIV_CROSS,
        CIV_SAME_BAND,
        HAMLIB_9700_SAME_BAND,
        IC705,
        IC7100,
        FT991,
    ] {
        let mut p = Pass::new(s);
        p.pick();
        p.doppler(1);
        assert!(p.may_key(), "{s:?}: scene");
        let (pressed, before) = (p.allowed.len(), p.uplink());
        p.go(1, |e| e.request_vfo(true));
        p.doppler(3);
        p.told("B in the pass");
        assert!(p.allowed[pressed..].iter().all(|a| !a), "{s:?}: opened");
        assert!(p.waits_for_b(), "{s:?}: with the reason");
        assert_ne!(p.uplink(), before, "{s:?}: the uplink is corrected still");
        p.go(20, |e| e.request_vfo(false));
        assert!(p.may_key(), "{s:?}: A ends it");
        let before = p.uplink();
        p.doppler(2);
        p.told("then A");
        assert!(p.may_key(), "{s:?}");
        assert_ne!(p.uplink(), before, "{s:?}: the pass goes on");
        assert_eq!(p.transmits_on(), p.uplink(), "{s:?}: on the uplink");
    }
}
