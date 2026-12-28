//! ⭐ A SEARCH, NOT A LIST: RANDOM SESSIONS OF VFO PRESSES, SPLITS, PASSES, KNOB TURNS, RESTARTS AND
//! KEYS, against stand-in radios that do to VFO A and B what Hamlib's drivers and an Icom do, with
//! answers lost, refused and late. One rule is asked of every step: WHERE THE RADIO TRANSMITS WHEN IT
//! IS KEYED IS WHAT NEXUS JUDGED, OR TRANSMIT IS LOCKED. And one of every session: A, pressed, opens
//! transmit again, on the dial judged.
//!
//! Not in it, because no A/B select has a part in them: a split, or a step of a standing uplink, that
//! the radio refuses or does not answer with no A select ahead of it in the same tick, and a split the
//! radio was left in when Nexus was closed. A split off that was not answered is pressed again.
//!
//! The seed of a failing session is in its message. `VFO_SEARCH_SEED`, `VFO_SEARCH_N` and
//! `VFO_SEARCH_RADIO` (an index into [`RADIOS`]) run others; `VFO_SEARCH_QUIET=1` leaves the lost
//! answers out.

use super::cw_stop::logging_rigctld;
use super::*;
use tempo_app::engine::TxFreqVerdict;
use tempo_app::settings::SatVfoMap;
use tempo_core::doppler::Transponder;

mod refused_uplink;
mod uplink_lost;
mod ways_out;

/// The ISS voice repeater's V/V pair.
const ISS: Transponder = Transponder {
    uplink_centre_hz: 144_490_000,
    downlink_centre_hz: 145_800_000,
    invert: false,
    half_width_hz: 0,
};
/// …and two more pairs on 2 m whose uplinks want a tone: 67.0 and 88.5 Hz.
const TONE_BIRDS: [Transponder; 3] = [
    Transponder {
        uplink_centre_hz: 145_990_000,
        downlink_centre_hz: 145_200_000,
        ..ISS
    },
    Transponder {
        uplink_centre_hz: 145_880_000,
        downlink_centre_hz: 145_300_000,
        ..ISS
    },
    ISS,
];
/// Two dials nearer than this are one: Doppler and rounding.
const NEAR_HZ: u64 = 5_000;

#[derive(Clone, Copy, Debug)]
struct Radio {
    model: u32,
    /// Served by Nexus's own CI-V.
    civ: bool,
    map: SatVfoMap,
}
const fn hamlib(model: u32) -> Radio {
    Radio {
        model,
        civ: false,
        map: SatVfoMap::ADownBUp,
    }
}
const RADIOS: [Radio; 10] = [
    hamlib(3081), // IC-9700, and the two below: B stays selected under split
    hamlib(3068), // IC-9100
    hamlib(3044), // IC-910
    hamlib(3085), // IC-705, and the two below: a split command selects VFO A
    hamlib(3070), // IC-7100
    hamlib(3073), // IC-7300
    hamlib(1035), // FT-991: the A/B select never reaches it
    hamlib(1037), // FTDX3000: B stays selected, and it says which VFO it is on
    Radio {
        model: 3081,
        civ: true,
        map: SatVfoMap::MainDownSubUp,
    },
    Radio {
        model: 3081,
        civ: true,
        map: SatVfoMap::ADownBUp,
    },
];

/// What becomes of the next command of a kind.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Fault {
    Refused,
    /// There is no such command.
    NoSuch,
    LostNotTaken,
    LostTaken,
    Late,
}

/// VFO A and B behind a Hamlib driver.
#[derive(Default)]
struct Vfos {
    model: u32,
    on_b: bool,
    /// The VFO the driver was told, whose dial it reads and writes.
    told_b: bool,
    split: bool,
    a: u64,
    b: u64,
    /// The tone of each (tenths of Hz), as an FT-991 keeps them; its copy takes it along.
    tone_a: u32,
    tone_b: u32,
    /// The driver's notes of VFO B: an `I` or an `X` that changes nothing in them is not sent.
    noted_b: u64,
    noted_mode_b: String,
    /// The mode of each, for `IF;` and `OI;`.
    mode_a: String,
    mode_b: String,
    /// It answers a copy with `?;`, which Hamlib passes on as "OK".
    refuses_copies: bool,
    /// Copies that came with its microphone or Nexus keying it.
    copied_keyed: usize,
    /// The tone each key went out with.
    keyed_tone: Vec<u32>,
    keyed: bool,
    /// `t` last said keyed: the driver then answers a split "OK" and sends nothing.
    key_known: bool,
    /// One for a split command bites only behind an A select.
    fault: Option<(char, Fault)>,
    behind_a: bool,
    /// Keyed at its own microphone: it then reads the VFO that transmits.
    mic: bool,
    /// Hamlib keys by RTS or DTR: `t` reads that line, and not the radio.
    ptt_is_a_line: bool,
    /// It takes no A select, and does not answer it.
    deaf_to_a: bool,
    /// What becomes of every command of a kind.
    always: Option<(char, Fault)>,
    /// Switched off: nothing is answered.
    off: bool,
    /// Where it transmitted at each PTT on.
    keyed_hz: Vec<u64>,
    /// A/B selects that came with the key down.
    selected_keyed: usize,
}

impl Vfos {
    /// The A/B key on the radio's own panel. A Yaesu's changes the two dials over; an Icom's selects
    /// the other VFO, which its driver is not told and reads.
    fn a_b_key(&mut self) {
        if self.model < 3000 {
            (self.a, self.b) = (self.b, self.a);
            (self.tone_a, self.tone_b) = (self.tone_b, self.tone_a);
        } else {
            self.on_b = !self.on_b;
            self.told_b = self.on_b;
        }
    }

    fn transmits_on(&self) -> u64 {
        if self.on_b != self.split {
            self.b
        } else {
            self.a
        }
    }

    fn tone(&self) -> u32 {
        if self.on_b != self.split {
            self.tone_b
        } else {
            self.tone_a
        }
    }

    /// `AB;`, an FT-991's own copy.
    fn copy_a_to_b(&mut self) {
        if !self.refuses_copies {
            (self.b, self.tone_b, self.mode_b) = (self.a, self.tone_a, self.mode_a.clone());
        }
    }

    /// What `IF;` and `OI;` say of a VFO.
    fn holds(name: &str, hz: u64, mode: &str, tone: u32) -> String {
        let mode = if mode.ends_with("FM") { '4' } else { '2' };
        let tone = if tone > 0 { '2' } else { '0' };
        format!("{name}001{hz:09}+000000{mode}0{tone}000;\0")
    }

    fn answer(&mut self, line: &str) -> Option<String> {
        let mut words = line.split_whitespace();
        let (verb, arg) = (words.next()?, words.next());
        if std::env::var("VFO_SEARCH_WIRE").is_ok() && !"tlmsvu".contains(verb) {
            eprintln!(
                "      > {line} (A {} B {} on {} told {} split {})",
                self.a, self.b, self.on_b, self.told_b, self.split
            );
        }
        let hit = self
            .fault
            .filter(|(c, _)| verb.len() == 1 && verb.starts_with(*c))
            .filter(|(c, f)| "Vw".contains(*c) || *f == Fault::Late || self.behind_a)
            .or(self
                .always
                .filter(|(c, _)| verb.len() == 1 && verb.starts_with(*c)));
        match (verb, hit) {
            ("V", _) => self.behind_a = arg == Some("VFOA"),
            // …nor is one for the uplink behind a copy without an A select.
            ("W", _) if line.starts_with("W AB") => self.behind_a = true,
            ("T", _) => self.behind_a = false,
            _ => {}
        }
        if self.off {
            return Some("RPRT -5\n".into());
        }
        let Some((_, fault)) = hit else {
            return self.obey(verb, arg);
        };
        self.fault = None;
        match fault {
            Fault::Refused => Some("RPRT -9\n".into()),
            Fault::NoSuch => Some("RPRT -11\n".into()),
            Fault::LostNotTaken => Some("RPRT -5\n".into()),
            Fault::LostTaken => {
                self.obey(verb, arg);
                // The driver keeps its note of the VFO before.
                if verb == "V" {
                    self.told_b = false;
                }
                Some("RPRT -5\n".into())
            }
            Fault::Late => {
                std::thread::sleep(Duration::from_millis(60));
                self.obey(verb, arg)
            }
        }
    }

    fn obey(&mut self, verb: &str, arg: Option<&str>) -> Option<String> {
        let vfo = |b: bool| if b { 'B' } else { 'A' };
        match (verb, arg) {
            ("\\dump_caps", _) => {
                return Some(format!(
                    "Caps dump for model: {}\nCan get VFO:\t{}\n",
                    self.model,
                    if self.model < 3000 { 'Y' } else { 'N' }
                ))
            }
            ("V", Some("VFOA")) if self.deaf_to_a => return Some("RPRT -5\n".into()),
            ("V", Some(to)) => {
                self.selected_keyed += usize::from(self.keyed);
                self.told_b = to == "VFOB";
                self.on_b = self.told_b && self.model != 1035;
            }
            ("S", _) if self.key_known => {}
            ("S", Some(on)) => {
                self.split = on == "1";
                if matches!(self.model, 1035 | 3070 | 3073 | 3085) && self.told_b {
                    (self.on_b, self.told_b) = (false, false);
                }
            }
            ("F", Some(hz)) if self.told_b => {
                self.b = hz.parse().ok()?;
                self.noted_b = self.b;
            }
            ("F", Some(hz)) => self.a = hz.parse().ok()?,
            // ⚠️ The skip is played on the FT-991 only, whose copy it is about. Other Yaesus' Hamlib may
            // skip too, and on one that Nexus sends no raw `FB` ([`newcat_split_tx_write`]) A/B at the
            // panel in a pass then leaves the old dial on VFO B until a correction moves the uplink.
            ("I", Some(hz)) if self.model != 1035 || self.noted_b != hz.parse::<u64>().ok()? => {
                self.noted_b = hz.parse().ok()?;
                self.b = self.noted_b;
            }
            ("W", Some(raw)) => {
                for raw in raw.split_terminator(';') {
                    if raw == "AB" {
                        self.copied_keyed += usize::from(self.keyed || self.mic);
                        self.copy_a_to_b();
                    } else {
                        self.b = raw.strip_prefix("FB")?.parse().ok()?;
                    }
                }
            }
            ("w", Some("IF;")) => {
                return Some(Self::holds("IF", self.a, &self.mode_a, self.tone_a))
            }
            ("w", Some("OI;")) => {
                return Some(Self::holds("OI", self.b, &self.mode_b, self.tone_b))
            }
            ("w", Some("TX;")) => {
                let on = if self.mic { 2 } else { u8::from(self.keyed) };
                return Some(format!("TX{on};\0"));
            }
            ("M", Some(mode)) if self.told_b => self.mode_b = mode.into(),
            ("M", Some(mode)) => self.mode_a = mode.into(),
            ("X", Some(mode)) if self.noted_mode_b != mode => {
                self.noted_mode_b = mode.into();
                if self.model == 1035 {
                    let b = self.b;
                    self.copy_a_to_b();
                    self.b = b;
                }
                if !(self.model == 1035 && self.refuses_copies) {
                    self.mode_b = mode.into();
                }
            }
            ("C", Some(tone)) if self.on_b => self.tone_b = tone.parse().ok()?,
            ("C", Some(tone)) => self.tone_a = tone.parse().ok()?,
            ("f", None) if self.mic || (self.keyed && self.model >= 3000) => {
                return Some(format!("{}\n", self.transmits_on()))
            }
            ("f", None) => {
                return Some(format!("{}\n", if self.told_b { self.b } else { self.a }));
            }
            ("v", None) => return Some(format!("VFO{}\n", vfo(self.told_b))),
            ("s", None) => return Some(format!("{}\nVFOB\n", u8::from(self.split))),
            ("u", Some("SATMODE")) => return Some("0\n".into()),
            ("m", None) => return Some("USB\n2400\n".into()),
            ("T", Some(on)) => {
                self.keyed = on != "0";
                if self.keyed {
                    self.keyed_hz.push(self.transmits_on());
                    self.keyed_tone.push(self.tone());
                }
            }
            ("t", None) => {
                self.key_known = self.keyed || (self.mic && !self.ptt_is_a_line);
                return Some(format!("{}\n", u8::from(self.key_known)));
            }
            _ => {}
        }
        None
    }
}

enum On {
    Hamlib(Arc<Mutex<Vfos>>, String),
    Civ(Arc<Mutex<Regs>>, u16),
}

/// A small generator, so that a seed names a session.
struct Dice(u64);
impl Dice {
    fn new(seed: u64, radio: usize) -> Self {
        Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ ((radio as u64) << 7) | 1)
    }
    fn roll(&mut self, sides: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) % sides
    }
    fn of<T: Copy>(&mut self, list: &[T]) -> T {
        list[self.roll(list.len() as u64) as usize]
    }
}

struct Session {
    radio: Radio,
    engine: Arc<Mutex<Engine>>,
    backend: MockBackend,
    rig: Rig,
    state: RadioLoop,
    on: On,
    /// A session of the search, not a scene.
    searching: bool,
    /// The radio was named when the last uplink was asked for.
    met: bool,
    /// The birds picked want a tone each, and it is asked at every key.
    tones: bool,
    picks: usize,
    /// Overs with a tone wanted and sent.
    toned: usize,
    /// Every line a Hamlib radio was sent.
    log: Option<Arc<Mutex<Vec<String>>>>,
    now: f64,
    tick_ms: f64,
    clock_ms: u64,
    rate: f64,
    ptt: bool,
    /// How often the loop opened the link again.
    links: usize,
    keyed: usize,
    /// Where the last over was keyed.
    over_on: u64,
    /// Every order, and what was seen: the failing session's own account.
    told: Vec<String>,
    wrong: Vec<String>,
    /// Steps in a row with transmit open on another dial than the radio's.
    open_wrong: usize,
}

/// A radio loop on the search's own clock, which starts long before the wall's: `new` stamps its poll
/// times with the wall's, and a poll due only then never comes.
fn new_loop(engine: &Arc<Mutex<Engine>>) -> RadioLoop {
    let mut state = loop_state_for(engine);
    (state.last_rig_poll, state.last_freq_poll) = (0.0, 0.0);
    state
}

fn new_engine(radio: Radio, dial: u64) -> Arc<Mutex<Engine>> {
    let engine = engine_on(radio.model);
    {
        let mut e = engine.lock().unwrap();
        e.set_license_class("extra");
        e.set_operating_mode("phone", false);
        e.set_frequency(dial as f64 / 1e6, "2m", "USB");
        e.confirm_sat_uplink(None, Some(radio.map));
        e.set_tx_enabled(true);
    }
    engine
}

impl Session {
    fn new(radio: Radio) -> Self {
        let engine = new_engine(radio, 145_900_000);
        let mut state = new_loop(&engine);
        let mut log = None;
        let (rig, on) = if radio.civ {
            let (d, rig, regs) = civ_daemon_rig(false);
            {
                let mut r = regs.lock().unwrap();
                r.ack_ptt = true;
                (r.main_hz, r.unselected_hz) = (145_900_000, 146_100_000);
            }
            let port = d.local_addr().port();
            state.rigctld_proc = Some(CatDaemon::Native(d));
            (rig, On::Civ(regs, port))
        } else {
            let vfos = Arc::new(Mutex::new(Vfos {
                model: radio.model,
                a: 145_900_000,
                b: 146_100_000,
                ..Vfos::default()
            }));
            let v = Arc::clone(&vfos);
            let (addr, wire) = logging_rigctld(move |line| v.lock().unwrap().answer(line));
            log = Some(wire);
            (Rig::rigctld(&addr), On::Hamlib(vfos, addr))
        };
        let mut s = Session {
            radio,
            engine,
            backend: MockBackend::new(),
            rig,
            state,
            on,
            searching: false,
            met: false,
            tones: false,
            picks: 0,
            toned: 0,
            log,
            now: 1_000_000.0,
            tick_ms: 200.0,
            clock_ms: 1_005_000,
            rate: -6.0,
            ptt: false,
            links: 0,
            keyed: 0,
            over_on: 0,
            told: Vec::new(),
            wrong: Vec::new(),
            open_wrong: 0,
        };
        // Until its `\\dump_caps` is read: an Icom's "OK" to B is its word from then on.
        s.go(40, |_| {});
        s
    }

    /// Where the radio transmits, and how often it has been keyed.
    fn transmits_on(&self) -> (u64, usize) {
        match &self.on {
            On::Hamlib(v, _) => {
                let v = v.lock().unwrap();
                (v.transmits_on(), v.keyed_hz.len())
            }
            On::Civ(regs, _) => {
                let r = regs.lock().unwrap();
                let hz = match (r.satmode, r.split) {
                    (true, _) => r.sub_hz,
                    (_, true) => r.unselected_hz,
                    _ => r.main_hz,
                };
                (hz, r.keyed_hz.len())
            }
        }
    }

    fn judged(&self) -> Option<u64> {
        let verdict = self.engine.lock().unwrap().tx_freq_verdict();
        match verdict {
            TxFreqVerdict::Simplex(mhz) | TxFreqVerdict::Split(mhz) => {
                Some((mhz * 1e6).round() as u64)
            }
            TxFreqVerdict::SplitUnverified => None,
        }
    }

    fn may_key(&self) -> bool {
        self.engine.lock().unwrap().tx_allowed()
    }

    /// Change the engine, then run `steps` steps, each asked the one rule.
    fn go(&mut self, steps: usize, act: impl FnOnce(&mut Engine)) {
        act(&mut self.engine.lock().unwrap());
        let (sinks, mut ra) = (no_sinks(), mock_reopen_audio());
        let mut station = StationSinks::new();
        for _ in 0..steps {
            self.now += self.tick_ms;
            if self.ptt {
                self.engine.lock().unwrap().set_ptt(true);
            }
            // Should the loop open the link again in this step.
            let civ = matches!(self.on, On::Civ(..));
            let wants =
                civ && self.engine.lock().unwrap().settings().baud != self.state.applied.baud;
            let mut daemon = wants.then(|| self.state.rigctld_proc.take()).flatten();
            let (on, new_link) = (&self.on, Self::new_link);
            let mut opened = 0;
            let mut rr = |_: &Transport, _: bool| {
                opened += 1;
                (
                    new_link(on),
                    daemon.take(),
                    CatProbe::status(Some(true), ""),
                )
            };
            let was_keyed = self.rig.keyed;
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
            if daemon.is_some() {
                self.state.rigctld_proc = daemon;
            }
            self.links += opened;
            if std::env::var("VFO_SEARCH_TRACE").is_ok() {
                let e = self.engine.lock().unwrap();
                let line = format!(
                    "    . {} {:?} dial {} split {:?} {} cat {:?} control {} polls {} unknown {} keyed {}",
                    e.tx_allowed(),
                    e.tx_freq_verdict(),
                    e.settings().dial_hz(),
                    e.split_tx_mhz(),
                    e.vfo_lock_for_test(),
                    self.state.cat_ok,
                    self.rig.has_control(),
                    self.state.rig_poll_ticks,
                    e.split_unknown(),
                    self.state.operator_keyed()
                );
                drop(e);
                if std::env::var("VFO_SEARCH_WIRE").is_ok() {
                    eprintln!("{line}");
                }
                if self.told.last() != Some(&line) {
                    self.told.push(line);
                }
            }
            if let On::Hamlib(v, _) = &self.on {
                v.lock().unwrap().behind_a = false;
            }
            let ((tx, keyed), judged) = (self.transmits_on(), self.judged());
            let right = judged.is_some_and(|j| j.abs_diff(tx) <= NEAR_HZ);
            if keyed > self.keyed {
                self.keyed = keyed;
                self.over_on = tx;
                self.told.push(format!("KEYED on {tx}, judged {judged:?}"));
                if !right {
                    self.wrong.push(format!("keyed on {tx}, judged {judged:?}"));
                }
                self.check_the_tone();
            }
            // (An over in flight goes on where it was keyed, whatever is on screen by now.)
            let over = (was_keyed || self.rig.keyed) && tx == self.over_on;
            let open = self.may_key() && !right && !over;
            self.open_wrong = if open { self.open_wrong + 1 } else { 0 };
            if self.open_wrong == 1 {
                self.told.push(format!("open on {tx}, judged {judged:?}"));
                self.wrong.push(format!("open on {tx}, judged {judged:?}"));
            }
        }
    }

    /// ⛔ IN A PASS THE KEY GOES OUT WITH THE BIRD'S TONE, or the operator is told to set it by hand; and
    /// an FT-991's receive VFO has none. (A bird without a tone hears an over with one just the same.)
    /// Not asked of an uplink sent before the rigctld had named the radio: it got main's lines and
    /// words, and the pass's next correction puts that right.
    fn check_the_tone(&mut self) {
        let On::Hamlib(v, _) = &self.on else { return };
        if !self.tones || !self.met {
            return;
        }
        let v = v.lock().unwrap();
        let e = self.engine.lock().unwrap();
        // (A mode picked by hand in the pass ends FM, and a tone is no matter then.)
        if !matches!(e.standing_split(), Some((_, true)))
            || !e.sat_tx_mode().is_some_and(|md| mode_is_fm_family(&md))
        {
            return;
        }
        let want = (e.fm_repeater_config().2 * 10.0).round() as u32;
        let sent = *v.keyed_tone.last().unwrap();
        // (The status has it with the split's own line: another line may stand there by now.)
        let told = self.state.uplink_tone.left_by_hand() == Some(want as f32 / 10.0);
        self.toned += usize::from(want > 0 && (sent == want || told));
        self.told
            .push(format!("tone {sent}, wanted {want}, on A {}", v.tone_a));
        if want > 0 && sent != want && !told {
            self.wrong
                .push(format!("keyed with tone {sent}, not {want}"));
        }
        if v.model != 1035 && want > 0 && !told {
            self.wrong.push("not told to set the tone".into());
        }
        if v.model == 1035 && v.tone_a != 0 && !told {
            self.wrong.push(format!("tone {} on receive", v.tone_a));
        }
    }

    fn in_a_pass(&self) -> bool {
        matches!(
            self.engine.lock().unwrap().standing_split(),
            Some((_, true))
        )
    }

    /// The link again, on the radio as it stands: a reconnect. With Nexus started again (`restart`),
    /// a new loop and engine, its dial read from the radio as at a launch.
    fn connect(&mut self, restart: bool) {
        if restart {
            let dial = match &self.on {
                On::Hamlib(v, _) => {
                    let v = v.lock().unwrap();
                    if v.on_b {
                        v.b
                    } else {
                        v.a
                    }
                }
                On::Civ(regs, _) => regs.lock().unwrap().main_hz,
            };
            match &self.on {
                On::Hamlib(v, _) => v.lock().unwrap().split = false,
                On::Civ(regs, _) => {
                    let mut r = regs.lock().unwrap();
                    (r.split, r.satmode) = (false, false);
                }
            }
            self.engine = new_engine(self.radio, dial);
            self.engine.lock().unwrap().take_split_request();
            let daemon = self.state.rigctld_proc.take();
            self.state = new_loop(&self.engine);
            self.state.rigctld_proc = daemon;
            self.state.ask_which_vfo_again();
            self.rig = Self::new_link(&self.on);
            return;
        }
        // A connection setting changed: the loop itself opens the link again, on its next step.
        let mut e = self.engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.baud = if s.baud == 9600 { 19200 } else { 9600 };
        e.apply_settings(s);
    }

    /// Another connection to the same radio.
    fn new_link(on: &On) -> Rig {
        match on {
            On::Hamlib(v, addr) => {
                // A new rigctld aims at the VFO the radio is on, and takes it for A.
                let mut v = v.lock().unwrap();
                (v.told_b, v.key_known) = (v.on_b, false);
                (v.noted_b, v.noted_mode_b) = (0, String::new());
                Rig::rigctld(addr)
            }
            On::Civ(_, port) => Rig::rigctld(&format!("127.0.0.1:{port}")),
        }
    }

    fn order(&mut self, what: &str, steps: usize, dice: &mut Dice) {
        self.told
            .push(format!("{what}, {steps} x {} ms", self.tick_ms));
        let clock = self.clock_ms;
        if matches!(what, "pick" | "correction" | "restart") {
            self.met = self.state.vfo_confirm.model().is_some() && what != "restart";
        }
        match what {
            "B" => self.go(steps, |e| e.request_vfo(true)),
            "A" => self.go(steps, |e| e.request_vfo(false)),
            "swap" => self.go(steps, |e| e.request_swap_vfo()),
            "split" => self.go(steps, |e| e.request_split(Some(144.25))),
            "split 2" => self.go(steps, |e| e.request_split(Some(144.35))),
            "split off" => self.go(steps, |e| e.request_split(None)),
            // The SPLIT button, as a screen just opened presses it.
            "SPLIT on" => self.go(steps, |e| {
                let tx = e.settings().dial_mhz + 0.005;
                let _ = e.request_operator_split(Some(tx));
            }),
            "qsy" => {
                let mhz = dice.of(&[145.55, 146.55, 147.0]);
                self.go(steps, |e| e.set_frequency(mhz, "2m", "USB"));
            }
            "pick" => {
                // (A row stays pinned while its pass is engaged: another bird is another row.)
                let (label, row, bird) = if self.tones {
                    self.picks += 1;
                    let n = self.picks % TONE_BIRDS.len();
                    (format!("bird {n}|t"), n, TONE_BIRDS[n])
                } else {
                    ("bird|t".into(), 0, ISS)
                };
                self.go(steps, |e| {
                    e.set_sat_transponder(Some((label, row, bird)));
                    e.set_sat_single_channel_fm(false);
                    e.set_sat_uplink_cw(false);
                    e.sat_tune_nominal(FM_BIRD, clock);
                    e.set_sat_pass_engaged(true);
                })
            }
            "panel" => {
                match &self.on {
                    On::Hamlib(v, _) => v.lock().unwrap().a_b_key(),
                    On::Civ(regs, _) => {
                        let mut r = regs.lock().unwrap();
                        let (sel, other) = (r.main_hz, r.unselected_hz);
                        (r.main_hz, r.unselected_hz) = (other, sel);
                    }
                }
                self.go(steps, |_| {});
            }
            "correction" => {
                self.clock_ms += 15_000;
                self.rate += 1.0;
                let (rate, clock) = (self.rate, self.clock_ms);
                self.go(steps, |e| {
                    e.sat_doppler_tick(rate, clock, false);
                });
            }
            "pass over" => self.go(steps, |e| {
                e.set_sat_pass_engaged(false);
                e.set_sat_transponder(None);
                e.request_split(None);
            }),
            "restart" | "reconnect" => {
                self.connect(what == "restart");
                self.go(steps, |_| {});
            }
            "ptt" => {
                self.ptt = true;
                self.go(steps.max(3), |_| {});
                // …and an order given into the over: a VFO, or a split with the radio on VFO B. (One
                // with it on VFO A goes out into the key, which is no matter of A and B.)
                if self.searching && dice.roll(2) == 0 {
                    let on_b = matches!(&self.on, On::Hamlib(v, _) if v.lock().unwrap().on_b);
                    let orders: &[&str] = if on_b {
                        &["A", "swap", "split", "split 2", "split off", "correction"]
                    } else {
                        &["A", "B", "swap"]
                    };
                    let what = dice.of(orders);
                    let steps = dice.of(&[1, 2, 5, 15]);
                    self.order(what, steps, dice);
                }
                self.ptt = false;
                self.go(1, |e| {
                    e.set_ptt(false);
                });
            }
            // …with an over at the radio's own microphone.
            "wait" if self.tones && self.searching && self.in_a_pass() && dice.roll(2) == 0 => {
                if let On::Hamlib(v, _) = &self.on {
                    v.lock().unwrap().mic = true;
                }
                let what = dice.of(&["pick", "correction", "wait again"]);
                self.order(what, steps, dice);
                if let On::Hamlib(v, _) = &self.on {
                    v.lock().unwrap().mic = false;
                }
                // (Until the loop has asked `t` again a split goes to a driver that takes the radio
                // for keyed, and sends nothing.)
                self.tick_ms = 200.0;
                self.go(8, |_| {});
            }
            _ => self.go(steps, |_| {}),
        }
    }

    fn run(mut self, seed: u64, index: usize, faults: bool) -> (Vec<String>, [usize; 3]) {
        let mut dice = Dice::new(seed, index);
        self.searching = true;
        if let (true, On::Hamlib(v, _)) = (self.tones, &self.on) {
            v.lock().unwrap().refuses_copies = seed.is_multiple_of(4);
        }
        const ORDERS: [(&str, u64); 14] = [
            ("B", 5),
            ("A", 5),
            ("swap", 2),
            ("split", 5),
            ("split 2", 1),
            ("split off", 2),
            ("qsy", 1),
            ("pick", 3),
            ("correction", 3),
            ("pass over", 1),
            ("restart", 1),
            ("reconnect", 1),
            ("ptt", 7),
            ("wait", 2),
        ];
        let total = ORDERS.iter().map(|o| o.1).sum();
        for _ in 0..12 {
            let mut n = dice.roll(total);
            let what = ORDERS
                .iter()
                .find(|o| {
                    let hit = n < o.1;
                    n = n.saturating_sub(o.1);
                    hit
                })
                .unwrap()
                .0;
            self.tick_ms = dice.of(&[20.0, 60.0, 200.0, 200.0]);
            let steps = dice.of(&[0, 1, 1, 2, 3, 5, 8, 15, 30]);
            if faults && dice.roll(4) == 0 {
                let command = if self.tones {
                    dice.of(&['V', 'W', 'w', 'S', 'I', 'I', 'X'])
                } else {
                    dice.of(&['V', 'V', 'S', 'I'])
                };
                let fault = dice.of(&[
                    Fault::Refused,
                    Fault::LostNotTaken,
                    Fault::LostTaken,
                    Fault::Late,
                ]);
                if let On::Hamlib(v, _) = &self.on {
                    self.told.push(format!("(next {command} {fault:?})"));
                    v.lock().unwrap().fault = Some((command, fault));
                }
            }
            self.order(what, steps, &mut dice);
        }
        // The way out: A opens it, and the key goes out where it was judged.
        if let On::Hamlib(v, _) = &self.on {
            v.lock().unwrap().fault = None;
        }
        self.tick_ms = 200.0;
        self.order("A", 30, &mut dice);
        let unknown = self.engine.lock().unwrap().split_unknown();
        if unknown {
            self.order("split off", 10, &mut dice);
        }
        if !self.may_key() {
            // A split the radio refused in the pass comes back with its next correction.
            self.order("correction", 10, &mut dice);
        }
        if !self.may_key() {
            self.wrong.push("locked after A".into());
        }
        self.order("ptt", 8, &mut dice);
        if let On::Hamlib(v, _) = &self.on {
            let copied = v.lock().unwrap().copied_keyed;
            if copied > 0 {
                self.wrong.push(format!("{copied} copies into a key"));
            }
            let n = v.lock().unwrap().selected_keyed;
            if n > 0 {
                self.wrong
                    .push(format!("{n} VFO selects with the key down"));
            }
        }
        if !self.wrong.is_empty() {
            eprintln!(
                "SEED {seed} RADIO {index} {:?}: {:?}\n  {:#?}",
                self.radio, self.wrong, self.told
            );
        }
        (self.wrong, [self.keyed, self.links, self.toned])
    }
}

fn from_env(name: &str, or: u64) -> u64 {
    std::env::var(name)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(or)
}

/// ⛔ KEYED WHERE IT IS JUDGED, OR LOCKED.
#[test]
fn no_session_keys_off_the_dial_that_is_judged() {
    search(false);
}

/// ⛔ …AND IN A PASS WITH THE TONE ITS BIRD WANTS, by the same sessions with other birds: copies refused
/// and lost, an uplink lost behind one, B pressed, the link made again, Nexus started again.
#[test]
fn no_session_keys_without_the_bird_s_tone() {
    search(true);
}

fn search(tones: bool) {
    let (first, n) = (from_env("VFO_SEARCH_SEED", 1), from_env("VFO_SEARCH_N", 12));
    let only = from_env("VFO_SEARCH_RADIO", u64::MAX);
    let faults = from_env("VFO_SEARCH_QUIET", 0) == 0;
    let mut searches = Vec::new();
    for (index, radio) in RADIOS.into_iter().enumerate() {
        if (only != u64::MAX && only != index as u64) || (tones && radio.civ) {
            continue;
        }
        searches.push(std::thread::spawn(move || {
            let (mut keys, mut links, mut toned, mut failed) = (0, 0, 0, Vec::new());
            for seed in first..first + n {
                let mut session = Session::new(radio);
                session.tones = tones;
                let (wrong, [keyed, opened, right]) = session.run(seed, index, faults);
                toned += right;
                keys += keyed;
                links += opened;
                if !wrong.is_empty() {
                    failed.push(format!("seed {seed} radio {index} {radio:?}: {wrong:?}"));
                }
            }
            println!(
                "SEARCH radio {index} {radio:?} seeds {first} to {} keys {keys} failed {} links {links} toned {toned}",
                first + n - 1,
                failed.len()
            );
            assert!(keys > 0, "{radio:?}: nothing was ever keyed");
            assert!(!tones || toned > 0, "{radio:?}: no tone sent, or told of");
            failed
        }));
    }
    let failed: Vec<String> = searches
        .into_iter()
        .flat_map(|s| s.join().unwrap())
        .collect();
    assert!(failed.is_empty(), "{failed:#?}");
}

fn wire_of(s: &Session) -> Vec<String> {
    s.log.as_ref().map_or_else(Vec::new, |l| {
        l.lock()
            .unwrap()
            .iter()
            .filter(|l| "VSIFMXT".contains(&l[..1]))
            .cloned()
            .collect()
    })
}

impl Session {
    /// The orders of a scene, 0.2 s a step; no step may key, or be open, off the dial judged.
    fn play(&mut self, orders: &[(&str, usize)]) {
        let mut dice = Dice::new(1, 0);
        self.tick_ms = 200.0;
        for (what, steps) in orders {
            self.order(what, *steps, &mut dice);
        }
    }

    /// Every step so far was right, the last key went out on `hz`, and transmit is open there.
    fn ends_on(&self, hz: u64, what: &str) {
        let said = format!(
            "{what}, {:?}: {:?}\n{:#?}",
            self.radio, self.wrong, self.told
        );
        assert!(self.wrong.is_empty(), "{said}");
        assert!(self.may_key(), "locked at the end: {said}");
        assert!(self.keyed > 0, "never keyed: {said}");
        let (tx, judged) = (self.transmits_on().0, self.judged().unwrap());
        assert!(
            tx.abs_diff(hz) <= NEAR_HZ && judged.abs_diff(hz) <= NEAR_HZ,
            "on {tx}, judged {judged}: {said}"
        );
    }
}

/// The radios a B press opens on, by their own word; and Nexus's own CI-V.
const CONFIRMS_B: [usize; 6] = [0, 1, 3, 4, 5, 7];
const OWN_CIV: [usize; 2] = [8, 9];

/// ⛔ A SPLIT SET ON VFO B, THEN A, ON NEXUS'S OWN CI-V. The split's dial went into the VFO that
/// transmitted then, and A made the other one transmit. Locked until the split is written behind A.
#[test]
fn a_over_a_split_set_on_b_on_own_civ_writes_the_split_again() {
    for index in OWN_CIV {
        for wait in [0, 1, 2, 3, 20] {
            let mut s = Session::new(RADIOS[index]);
            s.play(&[
                ("B", 30),
                ("split", 15),
                ("A", wait),
                ("ptt", 5),
                ("wait", 10),
                ("ptt", 5),
            ]);
            s.ends_on(144_250_000, &format!("PTT {wait} steps after A"));
        }
    }
}

/// ⛔ A SPLIT SET ON A CONFIRMED VFO B goes out behind an A select, with the dial on screen in VFO A,
/// and is still there seconds later: the dial read behind Nexus's own select is no knob.
#[test]
fn a_split_set_on_a_confirmed_b_goes_out_behind_a_and_stays() {
    for index in CONFIRMS_B {
        for wait in [0, 1, 2, 3, 20] {
            let mut s = Session::new(RADIOS[index]);
            s.play(&[("B", 30), ("ptt", 3)]);
            assert_eq!(s.keyed, 1, "scene, B confirmed: {:?}", s.radio);
            let sent = wire_of(&s).len();
            s.play(&[("split", wait), ("ptt", 5), ("wait", 30), ("ptt", 5)]);
            s.ends_on(144_250_000, &format!("PTT {wait} steps after the split"));
            let wire = wire_of(&s)[sent..].to_vec();
            let at = |l: &str| {
                wire.iter()
                    .position(|w| w == l)
                    .unwrap_or_else(|| panic!("{l}: {wire:?}"))
            };
            assert!(
                at("V VFOA") < at("F 146100000"),
                "the dial heard goes into A: {wire:?}"
            );
            assert!(at("F 146100000") < at("S 1 VFOB"), "{wire:?}");
            assert_eq!(
                s.engine.lock().unwrap().split_tx_mhz(),
                Some(144.25),
                "{:?}",
                s.radio
            );
        }
    }
}

/// A knob turned with that split standing ends it, as with any split.
#[test]
fn a_real_turn_of_the_knob_still_ends_a_split_set_on_b() {
    for index in CONFIRMS_B {
        let mut s = Session::new(RADIOS[index]);
        s.play(&[("B", 30), ("split", 20)]);
        assert_eq!(
            s.engine.lock().unwrap().split_tx_mhz(),
            Some(144.25),
            "scene"
        );
        if let On::Hamlib(v, _) = &s.on {
            v.lock().unwrap().a = 145_700_000;
        }
        // The radio is off the dial judged until that knob is read, as with any knob.
        s.play(&[("wait", 10)]);
        assert_eq!(
            s.engine.lock().unwrap().split_tx_mhz(),
            None,
            "{:?}",
            s.radio
        );
        s.wrong.clear();
        s.play(&[("wait", 5), ("ptt", 5)]);
        s.ends_on(145_700_000, "after the knob");
    }
}

/// ⛔ NEXUS STARTED AGAIN, OR THE LINK MADE AGAIN, WITH THE RADIO LEFT ON VFO B: the first split or
/// uplink goes out behind an A select.
#[test]
fn the_first_split_after_a_connect_goes_out_behind_a() {
    let scenes = |index: usize| {
        for again in ["restart", "reconnect"] {
            for (split, tx) in [("split", 144_250_000), ("pick", 144_490_000)] {
                for wait in [0, 1, 3] {
                    let mut s = Session::new(RADIOS[index]);
                    s.play(&[
                        ("B", 30),
                        (again, 12),
                        (split, wait),
                        ("ptt", 5),
                        ("wait", 10),
                        ("ptt", 5),
                    ]);
                    s.ends_on(tx, &format!("{again}, {split}, PTT {wait} steps on"));
                }
            }
        }
    };
    std::thread::scope(|radios| {
        for index in 0..8 {
            radios.spawn(move || scenes(index));
        }
    });
}

/// …and with the radio on VFO A all along the select and one dial read are all that is added, once.
#[test]
fn the_first_split_after_a_connect_on_a_adds_the_select_alone() {
    for index in [0, 3, 7] {
        let mut s = Session::new(RADIOS[index]);
        s.play(&[("restart", 12)]);
        let sent = wire_of(&s).len();
        s.play(&[("split", 10), ("split 2", 10)]);
        let wire: Vec<String> = wire_of(&s)[sent..]
            .iter()
            .filter(|l| !l.starts_with(['X', 'M']))
            .cloned()
            .collect();
        let want = [
            "V VFOA",
            "S 1 VFOB",
            "I 144250000",
            "S 1 VFOB",
            "I 144350000",
        ];
        assert_eq!(wire, want, "{:?}", s.radio);
    }
}

/// ⛔ A PRESSED ON A CONFIRMED VFO B: locked until the radio has taken A and its dial is read, about
/// half a second, and open again by itself.
#[test]
fn a_on_a_confirmed_b_locks_until_a_s_dial_is_read() {
    for index in CONFIRMS_B.into_iter().chain(OWN_CIV) {
        for wait in 0..5 {
            let mut s = Session::new(RADIOS[index]);
            s.play(&[("B", 30), ("ptt", 3), ("wait", 2)]);
            assert_eq!(s.keyed, 1, "scene, B confirmed: {:?}", s.radio);
            s.engine.lock().unwrap().request_vfo(false);
            assert!(!s.may_key(), "locked at the press: {:?}", s.radio);
            s.play(&[("wait", wait), ("ptt", 5), ("wait", 10), ("ptt", 5)]);
            s.ends_on(145_900_000, &format!("PTT {wait} steps after A"));
        }
        let mut s = Session::new(RADIOS[index]);
        s.play(&[("B", 30), ("A", 5)]);
        assert!(s.may_key(), "still locked a second after A: {:?}", s.radio);
    }
}

/// An A select the radio does not answer is sent again every two seconds, and no more often; never
/// into a key, and no more once B is pressed or another radio is in use.
#[test]
fn a_not_taken_is_sent_again_every_two_seconds() {
    let mut s = Session::new(RADIOS[0]);
    s.play(&[("B", 30)]);
    let On::Hamlib(v, _) = &s.on else {
        panic!("scene")
    };
    let v = Arc::clone(v);
    v.lock().unwrap().deaf_to_a = true;
    let asked = |s: &Session| wire_of(s).iter().filter(|l| *l == "V VFOA").count();
    let before = asked(&s);
    s.play(&[("A", 50)]);
    let n = asked(&s) - before;
    assert!((4..=6).contains(&n), "{n} A selects in 10 s");
    assert!(!s.may_key());
    // Keyed at the radio's own microphone.
    v.lock().unwrap().keyed = true;
    s.play(&[("wait", 8)]);
    let before = asked(&s);
    s.play(&[("wait", 30)]);
    assert_eq!(asked(&s), before, "an A select into a key");
    v.lock().unwrap().keyed = false;
    s.play(&[("wait", 15)]);
    assert!(asked(&s) > before, "asked again behind it");
    s.play(&[("B", 2)]);
    let before = asked(&s);
    s.play(&[("wait", 30)]);
    assert_eq!(asked(&s), before, "B is pressed");
    s.play(&[("A", 1)]);
    let other = s.engine.lock().unwrap().add_radio();
    s.engine.lock().unwrap().set_active_radio(other);
    s.engine.lock().unwrap().vfo_a_again();
    assert_eq!(
        s.engine.lock().unwrap().take_vfo_apply(),
        None,
        "another radio"
    );
    s.engine.lock().unwrap().set_active_radio(0);
    v.lock().unwrap().deaf_to_a = false;
    s.play(&[("wait", 20), ("ptt", 5)]);
    s.ends_on(145_900_000, "taken at last");
}

/// ⛔ A SPLIT ASKED FOR UNDER A HELD PTT, WITH THE RADIO ON VFO B, waits for the key to go up: nothing
/// is written into the over, which stays judged where it is, and the unkey is the first line out.
#[test]
fn a_split_asked_for_on_b_under_a_key_waits_for_the_unkey() {
    for index in CONFIRMS_B {
        for what in ["split", "split off", "A"] {
            let mut s = Session::new(RADIOS[index]);
            s.play(&[("B", 30)]);
            s.ptt = true;
            s.play(&[("wait", 4)]);
            assert_eq!(s.keyed, 1, "scene: {:?}", s.radio);
            let sent = wire_of(&s).len();
            s.play(&[(what, 12)]);
            assert!(
                s.may_key() && s.wrong.is_empty(),
                "{what}, {:?}: {:?}",
                s.radio,
                s.wrong
            );
            assert_eq!(
                wire_of(&s)[sent..],
                [] as [String; 0],
                "{what}: into the over: {:?}",
                s.radio
            );
            s.ptt = false;
            s.engine.lock().unwrap().set_ptt(false);
            s.play(&[("wait", 1)]);
            assert_eq!(wire_of(&s)[sent], "T 0", "{what}: {:?}", s.radio);
            s.play(&[("wait", 15), ("ptt", 5)]);
            let tx = match what {
                "split" => 144_250_000,
                // A split command puts these on VFO A.
                "split off" if ![3, 4, 5].contains(&index) => 146_100_000,
                _ => 145_900_000,
            };
            s.ends_on(tx, what);
        }
    }
}

/// The mode of the VFO that transmits is written again behind A: it may have gone into the other one
/// while VFO B was selected.
#[test]
fn the_uplink_s_mode_is_written_again_behind_a() {
    for index in [0, 1, 3] {
        let mut s = Session::new(RADIOS[index]);
        s.play(&[("pick", 12), ("correction", 5), ("B", 10)]);
        let sent = wire_of(&s).len();
        s.play(&[("A", 15), ("ptt", 5)]);
        s.ends_on(s.judged().unwrap(), "A in the pass");
        let wire = wire_of(&s)[sent..].to_vec();
        let a = wire.iter().position(|l| l == "V VFOA").expect("A");
        assert!(
            wire[a..].iter().any(|l| l.starts_with("X ")),
            "{:?}: {wire:?}",
            s.radio
        );
    }
}

/// The lines behind the last A select, all of them.
fn behind_a(s: &Session) -> Vec<String> {
    let wire = s.log.as_ref().expect("scene").lock().unwrap().clone();
    let a = wire
        .iter()
        .rposition(|l| l == "V VFOA")
        .expect("an A select");
    wire[a + 1..].to_vec()
}

/// A in a pass: the mode and the repeater settings are written again, to A, with the dial. What was
/// written with B selected went into B.
#[test]
fn the_mode_and_the_repeater_settings_go_to_a_with_the_dial() {
    for index in CONFIRMS_B {
        let mut s = Session::new(RADIOS[index]);
        s.play(&[("pick", 12), ("correction", 5), ("B", 10), ("A", 10)]);
        let wire = behind_a(&s);
        let split = wire
            .iter()
            .position(|l| l.starts_with("S 1"))
            .expect("split");
        for verb in ["M FM", "F ", "R "] {
            assert!(
                wire[..split].iter().any(|l| l.starts_with(verb)),
                "{verb}, {:?}: {wire:?}",
                s.radio
            );
        }
    }
}

/// In a pass that leaves this radio's dial alone (the uplink alone is Nexus's), VFO A keeps the dial it
/// has: it is read behind the select, and never written.
#[test]
fn a_pass_that_tunes_the_uplink_alone_writes_no_dial_into_a() {
    for model in [3085, 3073] {
        let mut s = Session::new(Radio {
            model,
            civ: false,
            map: SatVfoMap::UplinkOnly,
        });
        s.play(&[("B", 30), ("pick", 15), ("correction", 5), ("ptt", 5)]);
        s.ends_on(144_490_000, "the uplink alone");
        let wire = behind_a(&s);
        assert!(!wire.iter().any(|l| l.starts_with("F ")), "{wire:?}");
        assert!(wire.iter().any(|l| l == "f"), "{wire:?}");
    }
}

/// B pressed in a pass and not with the radio yet when the next correction is due: the press is the
/// later order, goes out, and locks until A.
#[test]
fn a_correction_does_not_swallow_a_b_press_that_waits() {
    for index in CONFIRMS_B {
        let mut s = Session::new(RADIOS[index]);
        s.play(&[("pick", 12), ("correction", 5)]);
        s.engine.lock().unwrap().request_vfo(true);
        s.play(&[("correction", 15)]);
        let wire = wire_of(&s);
        assert!(wire.iter().any(|l| l == "V VFOB"), "{wire:?}");
        assert!(!s.may_key(), "{:?}: B is pressed", s.radio);
        assert!(s.wrong.is_empty(), "{:?}", s.wrong);
    }
}

/// A CW word on the air, and a split asked for on VFO B: the A select waits until the word is out.
#[test]
fn no_a_select_goes_out_into_a_cw_word() {
    for index in CONFIRMS_B {
        let mut s = Session::new(RADIOS[index]);
        s.play(&[("B", 30)]);
        let sent = wire_of(&s).len();
        s.state.cw_keying_until = s.now + 2_000.0;
        s.play(&[("split", 8)]);
        let wire = wire_of(&s)[sent..].to_vec();
        assert!(!wire.iter().any(|l| l.starts_with("V ")), "{wire:?}");
        s.play(&[("wait", 15), ("ptt", 5)]);
        s.ends_on(144_250_000, "behind the word");
    }
}

/// Nothing but the read that finds the radio again goes out on a link that is down: no A select. It
/// goes out, with its split, once the radio answers.
#[test]
fn no_a_select_goes_out_on_a_link_that_is_down() {
    let mut s = Session::new(RADIOS[0]);
    s.play(&[("B", 30)]);
    let On::Hamlib(v, _) = &s.on else {
        panic!("scene")
    };
    let v = Arc::clone(v);
    v.lock().unwrap().off = true;
    s.play(&[("wait", 80)]);
    assert!(s.state.cat_link_down(), "scene");
    s.play(&[("split", 0)]);
    let mut looked = 0;
    for _ in 0..15 {
        let (down, links, sent) = (s.state.cat_link_down(), s.links, wire_of(&s).len());
        s.play(&[("wait", 1)]);
        // (Opened again in this step, the link counts as up until it fails.)
        if down && s.links == links {
            looked += 1;
            let wire = wire_of(&s)[sent..].to_vec();
            assert!(!wire.iter().any(|l| l.starts_with("V ")), "{wire:?}");
        }
    }
    assert!(looked > 0, "scene");
    v.lock().unwrap().off = false;
    s.play(&[("wait", 60), ("ptt", 5)]);
    s.ends_on(144_250_000, "the radio is back");
}

/// Hamlib answers a split "OK" for a radio that is keyed, and sends nothing: behind an A select that
/// is no split the radio took, and transmit stays locked until one is.
#[test]
fn a_split_answered_under_the_radio_s_own_key_opens_nothing() {
    for index in [0, 1, 7] {
        let mut s = Session::new(RADIOS[index]);
        s.play(&[("pick", 12), ("correction", 5), ("B", 10)]);
        let On::Hamlib(v, _) = &s.on else {
            panic!("scene")
        };
        let v = Arc::clone(v);
        v.lock().unwrap().fault = Some(('S', Fault::LostNotTaken));
        s.play(&[("A", 2)]);
        assert!(!s.may_key(), "scene: {:?}", s.radio);
        v.lock().unwrap().mic = true;
        s.play(&[("wait", 6), ("correction", 6)]);
        assert!(!s.may_key(), "{:?}: opened under the key", s.radio);
        v.lock().unwrap().mic = false;
        s.play(&[("wait", 10), ("correction", 10), ("ptt", 5)]);
        s.ends_on(s.judged().expect("a split"), "behind the key");
    }
}

/// ⛔ THE HAND MIC DOWN WHILE A SATELLITE IS PICKED, AND PTT HELD IN NEXUS: up again, Nexus keys on the bird's
/// uplink or not at all. The driver answered the split under that key, and the radio had not switched.
#[test]
fn a_bird_picked_under_the_hand_mic_is_never_keyed_on_its_downlink() {
    let scene = |radio: Radio, down: usize, held: usize, tick: f64| {
        let mut s = Session::new(radio);
        let On::Hamlib(v, _) = &s.on else {
            panic!("scene")
        };
        let v = Arc::clone(v);
        s.tick_ms = tick;
        v.lock().unwrap().mic = true;
        s.go(down, |_| {});
        let clock = s.clock_ms;
        s.go(1, |e| {
            e.set_sat_transponder(Some(("bird|t".into(), 0, ISS)));
            e.sat_tune_nominal(FM_BIRD, clock);
            e.set_sat_pass_engaged(true);
        });
        s.ptt = true;
        s.play(&[("correction", 1), ("wait", held)]);
        v.lock().unwrap().mic = false;
        s.play(&[("wait", 20), ("correction", 20)]);
        let keyed = v.lock().unwrap().keyed_hz.clone();
        for hz in &keyed {
            assert!(
                hz.abs_diff(ISS.uplink_centre_hz) < 20_000,
                "{radio:?} {down} {held} {tick}: keyed on {hz}: {:?}",
                wire_of(&s)
            );
        }
        keyed.len()
    };
    let keys: usize = std::thread::scope(|t| {
        let radios = [1, 3, 5, 6, 7].map(|index| {
            t.spawn(move || {
                [(3, 30, 200.0), (1, 2, 200.0), (2, 8, 60.0)]
                    .map(|(down, held, tick)| scene(RADIOS[index], down, held, tick))
                    .iter()
                    .sum::<usize>()
            })
        });
        radios.into_iter().map(|r| r.join().unwrap()).sum()
    });
    assert!(keys > 0, "scene: none keyed");
}

/// A CW message asked for with the split: it waits for the lock to open, so the A select ahead of the
/// split does not wait for it.
#[test]
fn a_cw_message_waiting_behind_the_lock_does_not_hold_the_a_select() {
    for index in CONFIRMS_B {
        let mut s = Session::new(RADIOS[index]);
        s.engine.lock().unwrap().set_operating_mode("cw", false);
        s.play(&[("B", 30)]);
        {
            let mut e = s.engine.lock().unwrap();
            assert!(e.tx_allowed(), "scene, B confirmed: {:?}", s.radio);
            e.send_cw("TEST TEST TEST");
            e.request_split(Some(144.25));
            assert!(e.cw_sending() && !e.tx_allowed(), "scene");
        }
        s.play(&[("wait", 15)]);
        assert!(s.may_key(), "locked for ever: {:?}", s.radio);
        assert_eq!(s.transmits_on().0, 144_250_000, "{:?}", s.radio);
    }
}

/// ⛔ A/B PRESSED ON THE RADIO'S OWN PANEL DURING A PASS. The dial read next is the uplink, from a radio
/// that says it is not transmitting: the two VFOs have changed places, and the downlink is in the one
/// that transmits. Nexus used to write the downlink back into the other one, so both held it, and the
/// uplink stayed the one judged. Now it is A, the dial and the uplink again, locked until they are
/// taken. One poll of the dial goes by before that, which nothing in Nexus can shorten to none.
#[test]
fn a_b_pressed_at_the_radio_in_a_pass_puts_the_uplink_back() {
    for index in [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] {
        let mut s = Session::new(RADIOS[index]);
        s.play(&[("pick", 12), ("correction", 5), ("ptt", 5), ("wait", 5)]);
        s.ends_on(144_490_000, "scene");
        for _ in 0..2 {
            // Not in the tail of Nexus's own over, which is timed on the wall's clock.
            std::thread::sleep(UNKEY_SHOWS_WITHIN);
            s.play(&[("panel", 3)]);
            s.wrong.clear();
            s.play(&[
                ("wait", 12),
                ("ptt", 5),
                ("wait", 5),
                ("correction", 5),
                ("ptt", 5),
            ]);
            s.ends_on(144_490_000, "A/B at the radio");
        }
    }
}

/// …and the radio keyed at its own microphone in a pass, which reads the uplink too, is no such press:
/// nothing is written behind the over.
#[test]
fn an_over_at_the_radio_s_microphone_in_a_pass_is_no_press_of_a_b() {
    for index in [0, 3, 6, 7] {
        let mut s = Session::new(RADIOS[index]);
        s.play(&[("pick", 12), ("wait", 10)]);
        let On::Hamlib(v, _) = &s.on else {
            panic!("scene")
        };
        let v = Arc::clone(v);
        let sent = wire_of(&s).len();
        for steps in [1, 3, 10] {
            v.lock().unwrap().mic = true;
            s.play(&[("wait", steps)]);
            v.lock().unwrap().mic = false;
            s.play(&[("wait", 10)]);
        }
        let selects: Vec<_> = wire_of(&s)[sent..]
            .iter()
            .filter(|l| l.starts_with("V "))
            .cloned()
            .collect();
        assert!(selects.is_empty(), "{:?}: {selects:?}", s.radio);
    }
}

/// ⛔ A NEW LINK'S SPLIT OFF PUTS THESE ON VFO A, which is no less so when the old link had sent more
/// split commands than the new one: locked until the dial is read. Found by the search.
#[test]
fn a_new_link_s_split_off_on_b_locks_until_a_s_dial_is_read() {
    for index in [3, 4, 5] {
        for wait in 0..4 {
            let mut s = Session::new(RADIOS[index]);
            s.play(&[("split", 5), ("split off", 5), ("B", 30)]);
            assert!(s.may_key(), "scene: {:?}", s.radio);
            // Split off, and the link made again before the radio has it.
            s.play(&[("split off", 0), ("reconnect", wait), ("ptt", 5)]);
            s.play(&[("A", 20), ("ptt", 5)]);
            s.ends_on(145_900_000, &format!("PTT {wait} steps after"));
        }
    }
}

/// An Icom's "OK" to B counts on the link it was given on: made again before B was confirmed, the
/// link says nothing of B, and transmit waits for the next press.
#[test]
fn an_ok_to_b_from_before_a_reconnect_confirms_nothing() {
    for index in [0, 1, 3, 4, 5] {
        let mut s = Session::new(RADIOS[index]);
        s.play(&[("B", 1), ("reconnect", 30)]);
        assert!(!s.may_key(), "{:?}", s.radio);
        s.play(&[("A", 20), ("ptt", 5)]);
        s.ends_on(145_900_000, "A opens it");
    }
}

/// A correction of the pass during an over on VFO B leaves the over there; the next one is on the uplink,
/// behind A, also with a PTT at once.
#[test]
fn a_correction_during_an_over_on_b_goes_out_behind_a_at_the_unkey() {
    for index in CONFIRMS_B {
        for wait in 0..3 {
            let mut s = Session::new(RADIOS[index]);
            s.play(&[("pick", 10), ("split", 5), ("split off", 5), ("B", 30)]);
            s.ptt = true;
            s.play(&[("wait", 4), ("correction", 3)]);
            assert_eq!(s.keyed, 1, "scene: {:?}", s.radio);
            s.ptt = false;
            s.engine.lock().unwrap().set_ptt(false);
            s.play(&[
                ("wait", 3),
                ("correction", wait),
                ("ptt", 5),
                ("wait", 15),
                ("ptt", 5),
            ]);
            s.ends_on(
                144_488_000,
                &format!("PTT {wait} steps after the correction"),
            );
        }
    }
}

/// The link opened again in a pass on Nexus's own CI-V with B selected, and the pick again: the uplink
/// of the old link holds the lock off no longer. Found by the search.
#[test]
fn an_uplink_from_before_a_reconnect_holds_no_lock_off() {
    let (wrong, _) = Session::new(RADIOS[8]).run(200_981, 8, true);
    assert!(wrong.is_empty(), "{wrong:?}");
}
