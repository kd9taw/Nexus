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

mod split_buttons;
mod split_on;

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
/// Radios on which Hamlib leaves VFO B selected with a split: the Icoms with satellite mode, and
/// the Yaesus it switches with `VS` (an FTDX3000).
const IC9100: Scene = scene(3068, false, SatVfoMap::ADownBUp, ISS_VOICE, true);
const IC910: Scene = scene(3044, false, SatVfoMap::ADownBUp, ISS_VOICE, true);
const FTDX3000: Scene = scene(1037, false, SatVfoMap::ADownBUp, RS44, false);
const IC705_SAME_BAND: Scene = scene(3085, false, SatVfoMap::ADownBUp, ISS_VOICE, true);

/// Every radio and road of a pass worked with a split.
const ROADS: [Scene; 10] = [
    CIV_CROSS,
    CIV_SAME_BAND,
    HAMLIB_9700_SAME_BAND,
    IC9100,
    IC910,
    FTDX3000,
    IC705,
    IC705_SAME_BAND,
    IC7100,
    FT991,
];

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
    /// The radio takes no A select, and does not answer it.
    deaf_to_a: bool,
    /// The radio refuses the uplink's frequency.
    refuses_uplink: bool,
    /// It takes none of the next writes of the dial, the split and the VFO, and does not answer them.
    loses: u32,
    /// It answers nothing at all.
    dead: bool,
    /// Asked whether it is in split it says no, always.
    denies_split: bool,
    /// Satellite mode switched on at the radio by hand: it transmits on the Sub band, which is `b`,
    /// whatever its split says.
    satellite_mode: bool,
    /// Keyed at the radio, and as `t` last told Hamlib: it then answers a split "OK" and sends
    /// nothing.
    keyed: bool,
    key_known: bool,
    /// How many PTT reads the radio still answers "on" after an unkey, and those left of it.
    tail: usize,
    tail_left: Option<usize>,
    /// Where it transmitted at each PTT on.
    keyed_hz: Vec<u64>,
    /// Where it transmitted after each command it was sent while keyed.
    on_air: Vec<u64>,
}

impl Vfos {
    fn answer(&mut self, line: &str) -> Option<String> {
        let mut words = line.split_whitespace();
        if self.dead {
            return Some("RPRT -5\n".into());
        }
        if self.loses > 0 && ["S ", "I ", "F ", "V "].iter().any(|c| line.starts_with(c)) {
            self.loses -= 1;
            return Some("RPRT -5\n".into());
        }
        match (words.next()?, words.next()) {
            ("\\dump_caps", _) => {
                // As Hamlib 4.7.1 prints them (`rigctl -m <model> -u`).
                let (split, freq, targetable) = match self.model {
                    3044 => ('N', 'N', ""),
                    1037 => ('Y', 'E', "FREQ"),
                    3068 => ('Y', 'Y', ""),
                    _ => ('Y', 'Y', "FREQ"),
                };
                return Some(format!(
                    "Caps dump for model: {}\nCan get VFO:\t{}\nCan get Split VFO:\t{split}\n\
                     Can get Split Freq:\t{freq}\nTargetable features: {targetable}\n",
                    self.model,
                    if self.model == 1035 { 'Y' } else { 'N' }
                ));
            }
            ("I", _) if self.refuses_uplink => return Some("RPRT -9\n".into()),
            ("V", Some("VFOA")) if self.deaf_to_a => return Some("RPRT -5\n".into()),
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
                // Hamlib selects VFO A with a split unless it believes the radio is there, on the
                // FT-991 and the Icoms without satellite mode.
                if matches!(self.model, 1035 | 3070 | 3085) && self.told_b {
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
            ("s", None) if self.denies_split => return Some("0\nVFOA\n".into()),
            ("s", None) => return Some(format!("{}\nVFOB\n", u8::from(self.split))),
            // Hamlib asks an IC-9100 and an IC-9700 (`16 5A`); its IC-910 and IC-905 drivers cannot.
            ("u", Some("SATMODE")) if matches!(self.model, 3044 | 3090) => {
                return Some("RPRT -11\n".into())
            }
            ("u", Some("SATMODE")) => return Some(format!("{}\n", u8::from(self.satellite_mode))),
            ("m", None) => return Some("USB\n2400\n".into()),
            ("T", Some(on)) => {
                self.tail_left = (on == "0" && self.keyed && self.tail > 0)
                    .then(|| self.tail_left.unwrap_or(self.tail));
                self.keyed = on != "0" || self.tail_left.is_some();
                if on != "0" {
                    self.keyed_hz.push(self.transmits_on());
                }
            }
            ("t", None) => {
                if let Some(left) = self.tail_left {
                    self.tail_left = left.checked_sub(1);
                    self.keyed = left > 0;
                }
                self.key_known = self.keyed;
                return Some(format!("{}\n", u8::from(self.keyed)));
            }
            _ => {}
        }
        None
    }

    fn transmits_on(&self) -> u64 {
        if self.satellite_mode || self.on_b != self.split {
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
    /// Where Hamlib listens; empty on Nexus's own CI-V.
    addr: String,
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
        let (rig, on, addr) = if scene.civ {
            let (d, rig, regs) = civ_daemon_rig(false);
            {
                let mut r = regs.lock().unwrap();
                r.ack_ptt = true;
                r.unselected_hz = 146_100_000;
            }
            state.rigctld_proc = Some(CatDaemon::Native(d));
            (rig, On::Civ(regs), String::new())
        } else {
            let vfos = Arc::new(Mutex::new(Vfos {
                model: scene.model,
                on_b: false,
                told_b: false,
                split: false,
                a: 145_900_000,
                b: 146_100_000,
                lost: false,
                deaf_to_a: false,
                refuses_uplink: false,
                loses: 0,
                dead: false,
                denies_split: false,
                satellite_mode: false,
                keyed: false,
                key_known: false,
                tail: 0,
                tail_left: None,
                keyed_hz: Vec::new(),
                on_air: Vec::new(),
            }));
            let v = Arc::clone(&vfos);
            let (addr, log) = logging_rigctld(move |line| {
                let mut v = v.lock().unwrap();
                let answer = v.answer(line);
                if v.keyed {
                    let hz = v.transmits_on();
                    v.on_air.push(hz);
                }
                answer
            });
            (Rig::rigctld(&addr), On::Hamlib(vfos, log), addr)
        };
        let mut pass = Pass {
            scene,
            engine,
            backend: MockBackend::new(),
            rig,
            state,
            on,
            addr,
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
        let (sinks, mut ra) = (no_sinks(), mock_reopen_audio());
        let (on, model, addr) = (&self.on, self.scene.model, &self.addr);
        // Another radio is one with no CAT; back on this one, a new connection to it as it stands.
        let mut rr = |t: &Transport, _: bool| match on {
            On::Civ(regs) if t.rig_model == model => {
                let radio = Box::new(FakeRadio::again(0xA2, regs));
                let icom = Some(crate::civ::commands::IcomModel::Ic9700);
                let d = CivDaemon::start_with_io(radio, 0xA2, 0, 1, icom).unwrap();
                let rig = Rig::rigctld(&format!("127.0.0.1:{}", d.local_addr().port()));
                let probe = CatProbe::status(Some(true), "");
                (rig, Some(CatDaemon::Native(d)), probe)
            }
            On::Hamlib(..) if t.rig_model == model => {
                (Rig::rigctld(addr), None, CatProbe::status(Some(true), ""))
            }
            _ => (Rig::vox(), None, CatProbe::status(None, "")),
        };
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
        self.pick_for(12);
    }

    fn pick_for(&mut self, steps: usize) {
        let (s, now) = (self.scene, self.clock_ms);
        self.go(steps, |e| {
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

    /// Where the radio transmitted at each PTT on so far.
    fn keyed_hz(&self) -> Vec<u64> {
        match &self.on {
            On::Hamlib(vfos, _) => vfos.lock().unwrap().keyed_hz.clone(),
            On::Civ(regs) => regs.lock().unwrap().keyed_hz.clone(),
        }
    }

    /// Hold PTT until the radio transmits, then let go: on what frequency (0: never), and where
    /// it should have.
    fn ptt(&mut self, what: &str) -> (u64, u64) {
        let before = self.keyed_hz().len();
        for step in 0..60 {
            self.go(1, |e| {
                e.set_ptt(true);
            });
            if let Some(hz) = self.keyed_hz().get(before).copied() {
                let uplink = self.uplink();
                eprintln!(
                    "KEYED {what} | model {} own CI-V {} | step {step}: on {hz}, uplink {uplink}{}",
                    self.scene.model,
                    self.scene.civ,
                    if hz == uplink { "" } else { "  <-- WRONG" }
                );
                self.go(6, |e| {
                    e.set_ptt(false);
                });
                return (hz, uplink);
            }
        }
        eprintln!("NEVER KEYED {what} | {:?}", self.scene);
        self.go(6, |e| {
            e.set_ptt(false);
        });
        self.told(what);
        let standing = self.engine.lock().unwrap().standing_split();
        (0, standing.map_or(1, |s| s.0))
    }

    /// Where the radio receives now.
    fn receives_on(&self) -> u64 {
        match &self.on {
            On::Hamlib(vfos, _) => {
                let v = vfos.lock().unwrap();
                if v.on_b {
                    v.b
                } else {
                    v.a
                }
            }
            On::Civ(regs) => regs.lock().unwrap().main_hz,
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

    /// VFO A, or the uplink behind it: with a bird picked, nothing waits for B any more.
    fn waits_for_a(&self) -> bool {
        let radio = self.engine.lock().unwrap().snapshot().radio;
        radio.tx_vfo_a_unconfirmed || radio.tx_split_unconfirmed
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

/// The tone of an FM bird worked on Nexus's own CI-V goes to the Main receiver, and that link has no
/// copy: the operator is told to set it on the uplink, on the Sub and on VFO B, all through the pass,
/// and transmit is open.
#[test]
fn an_fm_uplink_on_own_civ_gets_the_words_for_its_tone() {
    for (up, down) in [(145_850_000, 436_795_000), (145_990_000, 145_800_000)] {
        let bird = Transponder::channel(up, down); // 67.0 Hz both
        let mut p = Pass::new(scene(3081, true, SatVfoMap::MainDownSubUp, bird, true));
        p.pick();
        for _ in 0..3 {
            p.doppler(1);
            let said = p.engine.lock().unwrap().snapshot().radio.cat_detail;
            assert!(
                said.starts_with("Nexus could not put this satellite's 67.0 Hz tone on"),
                "{up}: {said}"
            );
            assert!(p.may_key(), "{up}");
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
        p.go(3, |e| e.request_vfo(true));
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

/// An IC-9700 behind Hamlib stays on B through a split, and would transmit on VFO A: the radio is
/// put on A ahead of the pass's split, and the pass opens on the uplink without a press.
#[test]
fn a_pick_on_b_selects_a_ahead_of_the_split() {
    let mut p = Pass::new(HAMLIB_9700_SAME_BAND);
    p.go(40, |e| e.request_vfo(true));
    assert!(p.wire().iter().any(|l| l == "V VFOB"), "scene");
    let sent = p.wire().len();
    p.pick();
    let wire = p.wire()[sent..].to_vec();
    let at = |what: &str| {
        wire.iter()
            .position(|l| l.starts_with(what))
            .unwrap_or_else(|| panic!("no {what}: {wire:?}"))
    };
    assert!(at("V VFOA") < at("F "), "{wire:?}");
    assert!(at("F ") < at("S 1 VFOB"), "{wire:?}");
    assert!(at("S 1 VFOB") < at("I "), "{wire:?}");
    assert_eq!(wire.iter().filter(|l| l.starts_with("V ")).count(), 1);
    p.doppler(2);
    assert!(p.may_key());
    assert_eq!(p.transmits_on(), p.uplink());
}

/// The radio took B and its answer was lost: Hamlib believes it is on A, so its split would select
/// nothing. The A select ahead of the uplink goes to the radio all the same.
#[test]
fn a_lost_answer_to_the_b_select_does_not_put_the_pass_on_the_downlink() {
    for s in [IC705, IC7100] {
        let mut p = Pass::new(s);
        if let On::Hamlib(vfos, _) = &p.on {
            vfos.lock().unwrap().lost = true;
        }
        p.go(5, |e| e.request_vfo(true));
        if let On::Hamlib(vfos, _) = &p.on {
            let v = vfos.lock().unwrap();
            assert!(v.on_b && !v.told_b, "{s:?}: scene");
        }
        p.pick_for(0);
        let (hz, uplink) = p.ptt("the answer to B lost, then a pick");
        assert_eq!(hz, uplink, "{s:?}");
    }
}

/// A split written while the radio is keyed at its own microphone is answered by Hamlib, not by the
/// radio. So the pass's waits for the key to go up, with the A select it needs, and ends no lock.
#[test]
fn a_pick_under_the_radio_s_own_ptt_waits_for_the_key_to_go_up() {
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
    let sent = |what: &str| log.lock().unwrap().iter().any(|l| l == what);
    assert!(
        !sent("S 1 VFOB") && !sent("V VFOA"),
        "written into the over"
    );
    assert!(p.waits_for_b(), "locked: the radio is on B yet");
    vfos.lock().unwrap().keyed = false;
    for step in 0..60 {
        p.go(1, |_| {});
        assert!(
            !p.may_key() || p.transmits_on() == p.uplink(),
            "step {step}: opened off the uplink"
        );
    }
    assert!(p.may_key(), "the pass's split is on the radio");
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

/// ⛔ THE FIRST KEY AFTER A. While B is selected the Doppler writes the downlink into VFO B, where
/// the uplink stood, so A alone does not put the uplink back: PTT held from the A press on keys the
/// uplink, on every radio and road, a Doppler correction in between or none.
#[test]
fn the_first_key_after_a_in_a_pass_is_on_the_uplink() {
    let mut wrong = Vec::new();
    for s in ROADS {
        for corrections in [0, 1, 2] {
            let mut p = Pass::new(s);
            p.pick();
            p.doppler(1);
            p.go(15, |e| e.request_vfo(true));
            p.doppler(corrections);
            assert!(!p.may_key(), "{s:?}: scene");
            p.engine.lock().unwrap().request_vfo(false);
            let what = format!("B in the pass, {corrections} corrections, A");
            let (hz, uplink) = p.ptt(&what);
            if hz != uplink {
                wrong.push(format!("{what}: {} own CI-V {}", s.model, s.civ));
            }
            assert!(p.may_key(), "{s:?}: and stays open");
        }
    }
    assert!(wrong.is_empty(), "keyed off the uplink: {wrong:#?}");
}

/// ⛔ THE FIRST KEY AFTER A PICK MADE WITH THE RADIO ON B, pressed long before or just before, and
/// with A pressed at once, 0.2 s or 0.8 s ahead of the pick.
#[test]
fn the_first_key_after_a_pick_on_b_is_on_the_uplink() {
    let mut wrong = Vec::new();
    for s in ROADS {
        for (b_ahead, a_ahead) in [
            (1, None),
            (3, None),
            (5, None),
            (40, None),
            (40, Some(0)),
            (40, Some(1)),
            (40, Some(4)),
        ] {
            let mut p = Pass::new(s);
            p.go(b_ahead, |e| e.request_vfo(true));
            match a_ahead {
                Some(0) => p.engine.lock().unwrap().request_vfo(false),
                Some(n) => p.go(n, |e| e.request_vfo(false)),
                None => {}
            }
            p.pick_for(0);
            let what = format!("B {b_ahead} steps, A {a_ahead:?} ahead of the pick");
            let (hz, uplink) = p.ptt(&what);
            if hz != uplink {
                wrong.push(format!("{what}: {} own CI-V {}", s.model, s.civ));
            }
            // …and at every key from there on, the passband's receive leg where it belongs.
            for later in ["then", "after a correction"] {
                let (hz, uplink) = p.ptt(&format!("{what}, {later}"));
                if hz != uplink {
                    wrong.push(format!("{what}, {later}: {} own CI-V {}", s.model, s.civ));
                }
                p.doppler(1);
            }
            let dial = p.engine.lock().unwrap().settings().dial_hz();
            if p.receives_on() != dial {
                wrong.push(format!(
                    "{what}: {} own CI-V {} receives on {}, not {dial}",
                    s.model,
                    s.civ,
                    p.receives_on()
                ));
            }
        }
    }
    assert!(wrong.is_empty(), "keyed off the uplink: {wrong:#?}");
}

/// No key ahead of the radio's own "OK" to the A select: a radio that does not answer it stays
/// locked through the pick and its corrections, and says why.
#[test]
fn no_answer_to_the_a_select_keeps_the_pass_locked() {
    for s in [HAMLIB_9700_SAME_BAND, IC9100, IC910, FTDX3000, IC705] {
        let mut p = Pass::new(s);
        p.go(40, |e| e.request_vfo(true));
        let On::Hamlib(vfos, _) = &p.on else {
            panic!("scene")
        };
        vfos.lock().unwrap().deaf_to_a = true;
        let picked = p.allowed.len();
        p.pick();
        p.doppler(2);
        assert!(p.allowed[picked..].iter().all(|a| !a), "{s:?}: opened");
        assert!(p.waits_for_a(), "{s:?}: with the reason");
        if let On::Hamlib(vfos, _) = &p.on {
            vfos.lock().unwrap().deaf_to_a = false;
        }
        p.engine.lock().unwrap().request_vfo(false);
        let (hz, uplink) = p.ptt("A answered at last");
        assert_eq!(hz, uplink, "{s:?}");
    }
}

/// The radio refuses the uplink behind the A select. The split it is in stands with the downlink in
/// VFO B, so nothing opens on it. Taken again, the next correction opens the pass.
#[test]
fn a_refused_uplink_behind_a_opens_nothing() {
    for s in [HAMLIB_9700_SAME_BAND, IC9100, IC910, FTDX3000, IC705, FT991] {
        let mut p = Pass::new(s);
        p.pick();
        p.doppler(1);
        p.go(15, |e| e.request_vfo(true));
        let refuse = |p: &Pass, on: bool| {
            let On::Hamlib(vfos, _) = &p.on else {
                panic!("scene")
            };
            vfos.lock().unwrap().refuses_uplink = on;
        };
        refuse(&p, true);
        p.engine.lock().unwrap().request_vfo(false);
        for step in 0..80 {
            p.go(1, |_| {});
            assert!(
                !p.may_key() || p.transmits_on() == p.uplink(),
                "{s:?}: step {step}, on {}",
                p.transmits_on()
            );
        }
        refuse(&p, false);
        p.doppler(1);
        let (hz, uplink) = p.ptt("the uplink refused, then taken");
        assert_eq!(hz, uplink, "{s:?}");
    }
}

/// A bird picked with the radio on a confirmed B: locked from the pick on, before the loop has written
/// anything. A key taken then would go out on B.
#[test]
fn a_pick_on_a_confirmed_b_locks_until_the_uplink_is_written() {
    for s in [HAMLIB_9700_SAME_BAND, IC9100, FTDX3000, IC705] {
        let mut p = Pass::new(s);
        p.go(40, |e| e.request_vfo(true));
        p.engine.lock().unwrap().vfo_b_confirmed();
        assert!(p.may_key(), "{s:?}: control, open on B");
        p.pick_for(0);
        assert!(!p.may_key() && p.waits_for_a(), "{s:?}");
        let (hz, uplink) = p.ptt("a pick on a confirmed B");
        assert_eq!(hz, uplink, "{s:?}");
    }
}

/// An over on a confirmed B when a bird on the same band is picked: not cut, and nothing is written into it. The
/// radio goes to VFO A behind it, and the next key is on the uplink.
#[test]
fn a_pick_during_an_over_on_b_waits_for_the_key_to_go_up() {
    for s in [HAMLIB_9700_SAME_BAND, IC9100, IC910, IC705_SAME_BAND] {
        let mut p = Pass::new(s);
        p.go(40, |e| e.request_vfo(true));
        // Confirmed by the rules of its own tests; here only the over matters.
        p.engine.lock().unwrap().vfo_b_confirmed();
        p.go(3, |e| {
            e.set_ptt(true);
        });
        assert_eq!(p.keyed_hz().len(), 1, "{s:?}: scene, an over on B");
        let sent = p.wire().len();
        let now = p.clock_ms;
        p.go(12, |e| named_bird::pick(e, "bird", 0, s.bird, now));
        let On::Hamlib(vfos, _) = &p.on else {
            panic!("scene")
        };
        assert!(vfos.lock().unwrap().keyed, "{s:?}: the over goes on");
        let moved: Vec<String> = p.wire()[sent..]
            .iter()
            .filter(|l| ["V ", "S ", "I ", "F "].iter().any(|w| l.starts_with(w)))
            .cloned()
            .collect();
        assert!(moved.is_empty(), "{s:?}: written into the over: {moved:?}");
        p.go(6, |e| {
            e.set_ptt(false);
        });
        let (hz, uplink) = p.ptt("the next key");
        assert_eq!(hz, uplink, "{s:?}");
    }
}

/// An ordinary split on a confirmed VFO B is worked from VFO A as a satellite's is: these radios stay on
/// B under split, and would transmit on A.
#[test]
fn an_ordinary_split_on_b_goes_out_behind_an_a_select() {
    for s in [HAMLIB_9700_SAME_BAND, FTDX3000] {
        let mut p = Pass::new(s);
        p.go(40, |e| e.request_vfo(true));
        p.engine.lock().unwrap().vfo_b_confirmed();
        let sent = p.wire().len();
        p.go(20, |e| e.request_split(Some(144.25)));
        let wire = p.wire()[sent..].to_vec();
        let split = wire.iter().position(|l| l == "S 1 VFOB").expect("scene");
        let selects: Vec<_> = wire.iter().filter(|l| l.starts_with("V ")).collect();
        assert_eq!(selects, ["V VFOA"], "{s:?}: {wire:?}");
        assert!(
            wire[..split].iter().any(|l| l == "V VFOA"),
            "{s:?}: {wire:?}"
        );
        assert_eq!(p.transmits_on(), 144_250_000, "{s:?}");
    }
}

/// ⭐ THE RADIO'S OWN PTT TELLS A VOICE CONTACT FROM THE CW ONE BEFORE IT, on the Satellites screen,
/// through the PTT reads the loop makes anyway. The end of Nexus's own over is not the operator's
/// microphone: sent on the CW screen, with the operator back on Satellites before it is over, a radio
/// that lets go late still answers "keyed" to the next reads.
#[test]
fn the_mic_on_the_satellites_screen_logs_voice_and_the_end_of_a_cw_over_does_not() {
    for base in [IC705, FT991] {
        for (class, voice) in [(SSB_BIRD, "ssb"), (FM_BIRD, "fm")] {
            let mut p = Pass::new(Scene {
                section: "cw",
                class,
                ..base
            });
            let On::Hamlib(v, _) = &p.on else {
                unreachable!()
            };
            let v = Arc::clone(v);
            let words = |p: &Pass| {
                let r = p.engine.lock().unwrap().snapshot().radio;
                (r.held_log_mode, r.sat_section_mode)
            };
            p.go(1, |e| {
                let mut s = e.settings().clone();
                s.cw_keyer = tempo_app::settings::CwKeyerBackend::Soundcard;
                e.apply_settings(s);
                e.set_sat_screen_shown(None);
            });
            p.pick();
            // (This FT-991 answers none of the questions ahead of an FM bird's tone: a key waits until
            // Nexus has asked three times.)
            p.go(40, |e| e.set_operating_mode("cw", false));

            v.lock().unwrap().tail = 6;
            let before = p.keyed_hz().len();
            p.go(2, |e| e.send_cw("TU"));
            assert!(p.keyed_hz().len() > before, "control: the CW went out");
            p.go(1, |e| e.set_sat_screen_shown(None));
            let mut late = false;
            for _ in 0..60 {
                p.go(1, |_| {});
                late |= p.engine.lock().unwrap().snapshot().radio.rig_keyed;
            }
            assert!(late, "control: the radio was read as keyed after the over");
            assert!(!v.lock().unwrap().keyed, "control: and let go");
            let own = (String::new(), true);
            assert_eq!(words(&p), own, "{base:?} {class:?}: the CW contact");

            v.lock().unwrap().keyed = true;
            p.go(6, |_| {});
            v.lock().unwrap().keyed = false;
            p.go(6, |_| {});
            let by_voice = (voice.to_string(), false);
            assert_eq!(words(&p), by_voice, "{base:?} {class:?}: the mic");
        }
    }
}

mod keyed_pick;
mod named_bird;
mod not_confirmed;
mod receive_only;
mod split_before_satmode;
