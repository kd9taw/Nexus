//! THE TONE AN FM SATELLITE IS WORKED WITH, ON THE VFO THAT TRANSMITS, through the real loop.
//!
//! The stand-in keeps a mode and a tone for each VFO, as an operator's table of a pass shows an
//! FT-991 to (#762), and does to them what Hamlib 4.7.1 does, read in its source and seen on the wire
//! with a real rigctld: `C` writes VFO A's tone whatever it is told; an FT-991's `X` copies A to B
//! (`AB;`) and puts B's frequency back, unless its cache says B is in that mode; `I` equal to its
//! cached VFO B is answered "OK" and not sent; its own copy and a raw write leave both caches as they
//! were, and are answered "OK" whatever the radio said; a raw read is the radio's own answer, and `t`
//! may be Hamlib's memory.

use super::super::uplink_tone::SAT_TONE_BY_HAND;
use super::cw_stop::logging_rigctld;
use super::*;
use tempo_app::settings::SatVfoMap;
use tempo_core::doppler::{DownlinkClass, Transponder};

mod held_press;
mod joined;

const FT991: u32 = 1035;
/// Hamlib gives it no copy command.
const FT857: u32 = 1022;
const TS2000: u32 = 2014;
const IC705: u32 = 3085;

/// What the radio makes of `AB;`.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Copy {
    #[default]
    Takes,
    /// `?;`, or nothing at all: Hamlib says "OK" to either.
    Not,
    /// All but the tone.
    NoTone,
    /// All but the mode.
    NoMode,
}

#[derive(Clone, Default, Debug, PartialEq)]
struct Vfo {
    hz: u64,
    mode: String,
    /// Tenths of Hz, 0 = none.
    tone: u32,
    /// Which way a repeater's shift puts its transmitter: -1, 0 or 1.
    sign: i64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Fault {
    Refused,
    LostNotTaken,
    LostTaken,
    /// The radio says nothing, and rigctld holds the line for its whole timeout ([`HELD_MS`]).
    Held,
    /// `?;`, or the start of another command's answer, comes in first.
    Other(&'static str),
}

/// The FT-991's timeout in Hamlib 4.7.1 (ft991.c). A real rigctld holds every connection that long
/// for a raw read the radio leaves unanswered (seen with 4.7.1 on a stand-in).
const HELD_MS: u64 = 2_000;

#[derive(Default)]
struct Radio {
    model: u32,
    a: Vfo,
    b: Vfo,
    split: bool,
    /// Hamlib's notes of VFO B.
    noted_hz: u64,
    noted_mode: String,
    keyed: bool,
    /// Keyed at its own microphone.
    mic: bool,
    /// What becomes of the lines that start so, and how many of them.
    fault: Option<(&'static str, Fault, usize)>,
    /// The same from the next copy on.
    behind_a_copy: Option<(&'static str, Fault, usize)>,
    copy: Copy,
    /// The microphone is pressed as the copy arrives.
    mic_at_the_copy: bool,
    /// So many of the next `FB` are lost, with a copy or alone.
    loses_the_uplink: usize,
    /// `C` is answered "OK", and nothing is done.
    deaf_to_tones: bool,
    /// This line is not answered before [`HELD_MS`].
    holds: bool,
    /// VFO A's place is taken by a memory channel: `IF;` tells of that one.
    memory: Option<Vfo>,
    /// Hamlib never sees the microphone: `t` says no.
    t_is_blind: bool,
    /// Nothing is answered.
    silent: bool,
    /// It sends a message of its own, a voice memory or its keyer's, until the stop named here comes;
    /// and when that one came.
    sends_until: Option<&'static str>,
    stopped_at: Option<Instant>,
    /// What each key went out on.
    keys: Vec<(u64, u32)>,
    /// …with its shift, and at which power.
    keyed_as: Vec<(i64, f32)>,
    /// VFO B is selected. The split puts VFO A back, as Hamlib does for this radio.
    on_b: bool,
    offset_hz: i64,
    /// The power it is on, where it can say one (0 = it has none to tell).
    power: f32,
    /// A copy came, and no uplink line behind it yet.
    copied: bool,
    /// The Nexus on this radio now, and the lines in that time with transmit open in it.
    nexus: Option<Arc<Mutex<Engine>>>,
    open_behind_a_copy: usize,
    /// Lines that set something, with a key down.
    into_a_key: Vec<String>,
}

impl Radio {
    fn transmits(&self) -> &Vfo {
        if self.split || self.on_b {
            &self.b
        } else {
            &self.a
        }
    }

    fn answer(&mut self, line: &str) -> Option<String> {
        let mut words = line.split_whitespace();
        let (verb, arg) = (words.next()?, words.next().unwrap_or(""));
        if (self.keyed || self.mic) && "SIXMFCROGWUV".contains(verb) {
            self.into_a_key.push(line.into());
        }
        if self.silent {
            return Some("RPRT -5\n".into());
        }
        if line.starts_with("W AB") {
            self.fault = self.behind_a_copy.take().or(self.fault);
        }
        let hit = self.fault.filter(|(l, _, n)| *n > 0 && line.starts_with(l));
        if let Some((l, fault, n)) = hit {
            self.fault = Some((l, fault, n - 1));
            self.holds = fault == Fault::Held;
            if let Fault::Other(said) = fault {
                return Some(format!("{said}\0"));
            }
            if fault == Fault::LostTaken {
                let notes = (self.noted_hz, self.noted_mode.clone());
                self.obey(verb, arg, words.next().unwrap_or(""));
                (self.noted_hz, self.noted_mode) = notes;
            }
            return Some(
                if fault == Fault::Refused {
                    "RPRT -9\n"
                } else {
                    "RPRT -5\n"
                }
                .into(),
            );
        }
        self.obey(verb, arg, words.next().unwrap_or(""))
    }

    fn selected(&mut self) -> &mut Vfo {
        if self.on_b {
            return &mut self.b;
        }
        self.memory.as_mut().unwrap_or(&mut self.a)
    }

    fn copy_a_to_b(&mut self) {
        let tone = self.b.tone;
        match self.copy {
            Copy::Takes => self.b = self.a.clone(),
            Copy::Not => {}
            Copy::NoTone => {
                self.b = self.a.clone();
                self.b.tone = tone;
            }
            Copy::NoMode => {
                let mode = std::mem::take(&mut self.b.mode);
                self.b = self.a.clone();
                self.b.mode = mode;
            }
        }
    }

    /// `IF;` and `OI;`: what a VFO holds, as the FT-991's CAT manual gives it.
    fn shows(name: &str, v: &Vfo, memory: bool) -> String {
        let mode = match v.mode.as_str() {
            "FM" => '4',
            "LSB" => '1',
            "USB" => '2',
            _ => 'C',
        };
        let tone = if v.tone > 0 { '2' } else { '0' };
        let memory = u8::from(memory);
        format!("{name}001{:09}+000000{mode}{memory}{tone}000;\0", v.hz)
    }

    fn obey(&mut self, verb: &str, arg: &str, value: &str) -> Option<String> {
        match verb {
            "\\dump_caps" => return Some(format!("Caps dump for model: {}\n", self.model)),
            "M" => {
                self.selected().mode = arg.into();
                if self.on_b {
                    self.noted_mode = arg.into();
                }
            }
            // (Hamlib notes what it writes to the VFO selected.)
            "F" if self.on_b => {
                self.b.hz = arg.parse().unwrap();
                self.noted_hz = self.b.hz;
            }
            "F" => self.a.hz = arg.parse().unwrap(),
            "V" => self.on_b = arg == "VFOB",
            "R" => {
                self.selected().sign = match arg {
                    "+" => 1,
                    "-" => -1,
                    _ => 0,
                }
            }
            "O" => self.offset_hz = arg.parse().unwrap(),
            "L" if arg == "RFPOWER" => self.power = value.parse().unwrap(),
            "l" if arg == "RFPOWER" && self.power > 0.0 => {
                return Some(format!("{:.3}\n", self.power))
            }
            "C" if self.deaf_to_tones => {}
            "C" => self.selected().tone = arg.parse().unwrap(),
            "S" => (self.split, self.on_b) = (arg == "1", false),
            "I" if self.noted_hz != arg.parse::<u64>().unwrap() => {
                self.noted_hz = arg.parse().unwrap();
                self.b.hz = self.noted_hz;
            }
            "W" => {
                for raw in arg.split_terminator(';') {
                    if raw == "AB" {
                        self.mic |= std::mem::take(&mut self.mic_at_the_copy);
                        self.copy_a_to_b();
                    } else if self.loses_the_uplink > 0 {
                        self.loses_the_uplink -= 1;
                    } else {
                        self.b.hz = raw[2..].parse().unwrap();
                    }
                }
                return Some("\0".into());
            }
            "w" => {
                return Some(match arg {
                    "IF;" => {
                        let on = self.memory.as_ref();
                        Self::shows("IF", on.unwrap_or(&self.a), on.is_some())
                    }
                    "OI;" => Self::shows("OI", &self.b, false),
                    "TX;" if self.mic || self.sends_until.is_some() => "TX2;\0".into(),
                    "TX;" => format!("TX{};\0", u8::from(self.keyed)),
                    _ => "?;\0".into(),
                })
            }
            "X" if self.noted_mode != arg => {
                self.noted_mode = arg.into();
                if self.model == FT991 {
                    let hz = self.b.hz;
                    self.copy_a_to_b();
                    self.b.hz = hz;
                }
                if self.model != FT991 || self.copy != Copy::Not {
                    self.b.mode = arg.into();
                }
            }
            "G" if self.model == FT857 => return Some("RPRT -11\n".into()),
            "G" => self.copy_a_to_b(),
            "f" if self.keyed || self.mic || self.sends_until.is_some() => {
                return Some(format!("{}\n", self.transmits().hz))
            }
            "f" if self.on_b => return Some(format!("{}\n", self.b.hz)),
            "f" => return Some(format!("{}\n", self.a.hz)),
            "m" if self.on_b => return Some(format!("{}\n15000\n", self.b.mode)),
            "m" => return Some(format!("{}\n15000\n", self.a.mode)),
            "s" => return Some(format!("{}\nVFOB\n", u8::from(self.split))),
            "\\send_voice_mem" => self.sends_until = Some("\\stop_voice_mem"),
            "b" => self.sends_until = Some("\\stop_morse"),
            stop if self.sends_until == Some(stop) => {
                self.sends_until = None;
                self.stopped_at = Some(Instant::now());
            }
            "t" => {
                let mic = self.mic || self.sends_until.is_some();
                let seen = self.keyed || (mic && !self.t_is_blind);
                return Some(format!("{}\n", u8::from(seen)));
            }
            "T" => {
                self.keyed = arg != "0";
                if self.keyed {
                    let on = self.transmits();
                    // (A repeater's shift is one of FM.)
                    let sign = if on.mode == "FM" { on.sign } else { 0 };
                    let (shift, key) = (sign * self.offset_hz, (on.hz, on.tone));
                    self.keyed_as.push((shift, self.power));
                    self.keys.push(key);
                }
            }
            _ => {}
        }
        None
    }
}

const SO50_FM: (&str, u64, u64) = ("SO-50", 145_850_000, 436_795_000); // 67.0
const ISS: (&str, u64, u64) = ("ISS", 145_990_000, 437_800_000); // 67.0
const PO101: (&str, u64, u64) = ("PO-101", 437_500_000, 145_900_000); // 141.3
const TEVEL: (&str, u64, u64) = ("TEVEL-7", 145_970_000, 436_400_000); // none

struct Pass {
    engine: Arc<Mutex<Engine>>,
    radio: Arc<Mutex<Radio>>,
    log: Arc<Mutex<Vec<String>>>,
    addr: String,
    rig: Rig,
    state: RadioLoop,
    backend: MockBackend,
    now: f64,
    clock_ms: u64,
}

fn engine(model: u32) -> Arc<Mutex<Engine>> {
    let engine = engine_on(model);
    {
        let mut e = engine.lock().unwrap();
        e.set_license_class("extra");
        e.set_operating_mode("phone", false);
        e.set_frequency(14.25, "20m", "USB");
        e.confirm_sat_uplink(None, Some(SatVfoMap::ADownBUp));
        e.set_tx_enabled(true);
    }
    engine
}

fn new_loop(engine: &Arc<Mutex<Engine>>) -> RadioLoop {
    let mut state = loop_state_for(engine);
    (state.last_rig_poll, state.last_freq_poll) = (0.0, 0.0);
    state
}

impl Pass {
    fn new(model: u32) -> Pass {
        let engine = engine(model);
        let radio = Arc::new(Mutex::new(Radio {
            model,
            ..Radio::default()
        }));
        let r = Arc::clone(&radio);
        let (addr, log) = logging_rigctld(move |line| {
            let mut r = r.lock().unwrap();
            let open = |e: &Arc<Mutex<Engine>>| e.try_lock().is_ok_and(|e| e.tx_allowed());
            if r.copied && r.nexus.as_ref().is_some_and(open) {
                r.open_behind_a_copy += 1;
            }
            r.copied = line.starts_with("W AB") || (r.copied && !line.starts_with('I'));
            let answer = r.answer(line);
            if std::mem::take(&mut r.holds) {
                drop(r);
                std::thread::sleep(Duration::from_millis(HELD_MS));
            }
            answer
        });
        let mut s = Pass {
            state: new_loop(&engine),
            engine,
            radio,
            log,
            rig: Rig::rigctld(&addr),
            addr,
            backend: MockBackend::new(),
            now: 1_000_000.0,
            clock_ms: 1_000_000,
        };
        s.go(20);
        s.meet_the_radio();
        s
    }

    /// Until the rigctld on this address has named the radio behind it.
    fn meet_the_radio(&mut self) {
        for _ in 0..200 {
            if self.state.vfo_confirm.model().is_some() {
                return;
            }
            self.step();
        }
        panic!("scene: no caps were read");
    }

    fn step(&mut self) {
        let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
        let mut station = StationSinks::new();
        self.now += 100.0;
        self.radio.lock().unwrap().nexus = Some(Arc::clone(&self.engine));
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
        // ⛔ Transmit is never open with the transmitting VFO off the uplink judged.
        let r = self.radio.lock().unwrap();
        assert_eq!(
            r.open_behind_a_copy, 0,
            "open between a copy and the uplink"
        );
        let e = self.engine.lock().unwrap();
        if let (true, true, Some((hz, _))) = (e.tx_allowed(), r.split, e.standing_split()) {
            assert_eq!(
                r.b.hz,
                hz,
                "open off the uplink: {:?}",
                self.log.lock().unwrap()
            );
        }
    }

    fn go(&mut self, steps: usize) {
        (0..steps).for_each(|_| self.step());
    }

    fn pick(&mut self, (label, up, down): (&str, u64, u64), class: DownlinkClass) {
        self.clock_ms += 10_000;
        let tp = if class.is_fm() {
            Transponder::channel(up, down)
        } else {
            Transponder {
                uplink_centre_hz: up,
                downlink_centre_hz: down,
                invert: true,
                half_width_hz: 30_000,
            }
        };
        let mut e = self.engine.lock().unwrap();
        e.set_sat_transponder(Some((label.into(), 0, tp)));
        e.set_sat_single_channel_fm(class.is_fm());
        e.sat_tune_nominal(class, self.clock_ms);
    }

    fn let_go(&mut self) {
        self.engine.lock().unwrap().set_sat_transponder(None);
    }

    fn qsy(&mut self, mhz: f64, band: &str) {
        self.let_go();
        self.engine.lock().unwrap().set_frequency(mhz, band, "USB");
    }

    /// Press PTT for up to `steps`: what the key went out on.
    fn over(&mut self, steps: usize) -> Option<(u64, u32)> {
        let before = self.radio.lock().unwrap().keys.len();
        for _ in 0..steps {
            self.engine.lock().unwrap().set_ptt(true);
            self.step();
        }
        self.engine.lock().unwrap().set_ptt(false);
        self.go(3);
        self.radio.lock().unwrap().keys.get(before).copied()
    }

    fn sent(&self) -> usize {
        self.log.lock().unwrap().len()
    }

    /// The lines that set something, from `from` on.
    fn wire(&self, from: usize) -> Vec<String> {
        self.log.lock().unwrap()[from..]
            .iter()
            .filter(|l| "SIXMFCGWT".contains(&l[..1]))
            .cloned()
            .collect()
    }

    fn says(&self) -> String {
        self.engine
            .lock()
            .unwrap()
            .snapshot()
            .radio
            .cat_detail
            .clone()
    }

    fn locked(&self) -> bool {
        !self.engine.lock().unwrap().tx_allowed()
    }

    /// Keyed now, the radio transmits on `bird`'s uplink with `tone`, and VFO A holds `on_a`.
    fn works(&mut self, bird: (&str, u64, u64), tone: u32, on_a: u32, what: &str) {
        let key = self.over(4);
        assert_eq!(
            key,
            Some((bird.1, tone)),
            "{what}, {}: {:?}",
            bird.0,
            self.wire(0)
        );
        let r = self.radio.lock().unwrap();
        assert_eq!(r.a.tone, on_a, "{what}, {}: on receive", bird.0);
        assert_eq!((r.a.hz, r.a.mode.as_str()), (bird.2, "FM"), "{what}");
        assert_eq!(r.b.mode, "FM", "{what}");
        assert!(r.into_a_key.is_empty(), "{what}: {:?}", r.into_a_key);
    }
}

const FM: DownlinkClass = DownlinkClass::Fm;

/// A repeater, or an FM channel, on 2 m with `tone` (tenths of Hz).
fn repeater(s: &Pass, mhz: f64, shift: &str, tone: u32) {
    let mut e = s.engine.lock().unwrap();
    e.repeater_tune(mhz, shift, 600_000, tone as f32 / 10.0)
        .unwrap();
}

fn by_hand(tone: &str) -> String {
    SAT_TONE_BY_HAND.replace("{{tone}}", tone)
}

fn check(tone: &str) -> String {
    SAT_SPLIT_TONE_CHANGED.replace("{{tone}}", tone)
}

fn copies(wire: &[String]) -> usize {
    let copy = |l: &&String| l.starts_with('G') || l.starts_with("W AB");
    wire.iter().filter(copy).count()
}

/// ⛔ EVERY FM BIRD IN TURN: another tone, the same one, none, and behind an SSB bird.
#[test]
fn the_tone_is_on_the_uplink_and_none_on_receive() {
    let mut s = Pass::new(FT991);
    for (bird, tone) in [
        (SO50_FM, 670),
        (PO101, 1413),
        (TEVEL, 0),
        (ISS, 670),
        (SO50_FM, 670),
    ] {
        s.pick(bird, FM);
        s.go(4);
        s.works(bird, tone, 0, "in turn");
        assert!(!s.says().contains("by hand"), "{}", s.says());
        if bird == PO101 {
            assert!(s.says().starts_with(&check("141.3")), "{}", s.says());
        }
    }
    s.pick(("RS-44", 145_965_000, 435_640_000), DownlinkClass::Usb);
    s.go(6);
    assert_eq!(s.radio.lock().unwrap().b.mode, "LSB", "scene");
    s.pick(PO101, FM);
    s.go(4);
    s.works(PO101, 1413, 0, "after an SSB bird");
}

/// A key pressed with the pick, or right behind it, goes out with the tone.
#[test]
fn a_key_pressed_with_the_pick_goes_out_with_the_tone() {
    for wait in 0..4 {
        let mut s = Pass::new(FT991);
        s.pick(SO50_FM, FM);
        s.go(wait);
        s.works(SO50_FM, 670, 0, "at once");
        s.pick(PO101, FM);
        s.go(wait);
        s.works(PO101, 1413, 0, "the next at once");
    }
}

#[test]
fn other_use_between_two_birds() {
    for between in ["20 m", "repeater", "A/B looked at"] {
        for (next, tone) in [(PO101, 1413), (SO50_FM, 670), (TEVEL, 0)] {
            let mut s = Pass::new(FT991);
            s.pick(SO50_FM, FM);
            s.go(4);
            let bird_b = SO50_FM.1;
            match between {
                "20 m" => s.qsy(14.25, "20m"),
                "repeater" => {
                    s.let_go();
                    repeater(&s, 146.94, "minus", 1000);
                }
                _ => s.let_go(),
            }
            s.go(6);
            // Someone looked at VFO B, and left it with another tone.
            let dial = std::mem::replace(&mut s.radio.lock().unwrap().a.hz, bird_b);
            s.go(20);
            let mut r = s.radio.lock().unwrap();
            (r.a.hz, r.b.tone) = (dial, 885);
            drop(r);
            s.go(20);
            s.pick(next, FM);
            s.go(4);
            s.works(next, tone, 0, between);
        }
    }
}

/// The tone taken off the receive VFO behind the copy is on again for a channel that wants it there.
#[test]
fn an_fm_channel_with_the_bird_s_tone_gets_it_again() {
    let mut s = Pass::new(FT991);
    s.pick(SO50_FM, FM);
    s.go(4);
    assert_eq!(s.radio.lock().unwrap().a.tone, 0, "scene");
    s.let_go();
    repeater(&s, 146.52, "simplex", 670);
    s.go(6);
    assert_eq!(s.over(4), Some((146_520_000, 670)));
}

/// ⛔ THE RADIO SILENT FOR ABOUT A SECOND AT THE FIRST PICK. The split went out ahead of the tone, and
/// Hamlib's own copy took an empty one to VFO B.
#[test]
fn a_silent_radio_at_the_first_pick() {
    for lines in 1..8 {
        for verb in ["M", "F", "R", "C", "S", "I", "X"] {
            let mut s = Pass::new(FT991);
            s.radio.lock().unwrap().fault = Some((verb, Fault::LostNotTaken, lines));
            s.pick(SO50_FM, FM);
            s.go(80);
            // Corrections of the pass, as one comes every second or so: a split the radio did not
            // take waits for the next.
            for _ in 0..lines {
                s.pick(SO50_FM, FM);
                s.go(30);
            }
            s.works(
                SO50_FM,
                670,
                0,
                &format!("{lines} times no answer to {verb}"),
            );
        }
    }
    let mut s = Pass::new(FT991);
    s.radio.lock().unwrap().silent = true;
    s.pick(SO50_FM, FM);
    s.go(2);
    s.radio.lock().unwrap().silent = false;
    s.go(20);
    s.pick(SO50_FM, FM);
    s.go(20);
    s.works(SO50_FM, 670, 0, "silent for a moment");
}

/// ⛔ LOCKED FROM THE COPY UNTIL THE RADIO TOOK THE UPLINK, whatever goes wrong between, with a reason,
/// and open by itself once the radio answers. (`Pass::step` asks every step for the lock.)
#[test]
fn locked_until_the_radio_took_the_uplink() {
    for fault in [Fault::Refused, Fault::LostNotTaken, Fault::LostTaken] {
        for verb in ["w IF", "w OI", "w TX", "W AB", "I", "X", "C 0"] {
            for n in [1, 2, 30] {
                let mut s = Pass::new(FT991);
                s.pick(PO101, FM);
                s.go(4);
                s.radio.lock().unwrap().fault = Some((verb, fault, n));
                s.pick(ISS, FM);
                s.go(if n == 30 { 80 } else { 4 });
                let what = format!("{verb} {fault:?} {n}");
                if n == 30 && verb.starts_with('I') {
                    assert!(s.locked(), "{what}");
                    assert!(
                        s.says().contains("transmit is held"),
                        "{what}: {}",
                        s.says()
                    );
                }
                s.radio.lock().unwrap().fault = None;
                s.go(80);
                assert!(!s.locked(), "locked for ever: {what}: {}", s.says());
                let r = s.radio.lock().unwrap().b.clone();
                assert_eq!(r.hz, ISS.1, "{what}");
                // A copy that never went out is said, and VFO B keeps what it held.
                let never = verb.starts_with('w') || ["W AB", "C 0"].contains(&verb);
                if never && n == 30 {
                    assert!(
                        s.says().starts_with(&by_hand("67.0")),
                        "{what}: {}",
                        s.says()
                    );
                } else {
                    assert_eq!(r.tone, 670, "{what}: {:?}", s.wire(0));
                }
            }
        }
    }
}

/// ⛔ A BIRD PICKED UNDER A KEY: with Nexus's, the unkey is the first line out; with the microphone's,
/// nothing goes out until it is up. Then the tone, ahead of the next key.
#[test]
fn nothing_is_written_into_a_key() {
    let mut s = Pass::new(FT991);
    s.pick(SO50_FM, FM);
    s.go(4);
    s.engine.lock().unwrap().set_ptt(true);
    s.go(3);
    assert!(s.radio.lock().unwrap().keyed, "scene");
    let sent = s.sent();
    s.pick(PO101, FM);
    s.go(10);
    assert_eq!(s.wire(sent)[0], "T 0");
    s.engine.lock().unwrap().set_ptt(false);
    s.go(4);
    s.works(PO101, 1413, 0, "picked under Nexus's key");

    s.go(5);
    s.radio.lock().unwrap().mic = true;
    s.go(12);
    s.pick(ISS, FM);
    s.go(20);
    let into: Vec<_> = s.radio.lock().unwrap().into_a_key.clone();
    assert!(
        copies(&into) == 0 && !into.iter().any(|l| l.starts_with('C')),
        "{into:?}"
    );
    let mut r = s.radio.lock().unwrap();
    r.into_a_key.clear();
    r.mic = false;
    drop(r);
    s.go(40);
    s.works(ISS, 670, 0, "picked under the microphone");
}

/// The microphone pressed since the last PTT read: the radio itself is asked right ahead of the
/// copy, for what Hamlib says of it may be a memory.
#[test]
fn the_microphone_pressed_just_before_the_copy_holds_it() {
    for blind in [false, true] {
        let mut s = Pass::new(FT991);
        s.pick(SO50_FM, FM);
        s.go(12);
        s.radio.lock().unwrap().mic = true;
        s.radio.lock().unwrap().t_is_blind = blind;
        s.pick(PO101, FM);
        s.go(30);
        let into = s.radio.lock().unwrap().into_a_key.clone();
        assert_eq!(copies(&into), 0, "{into:?}");
        assert!(!into.contains(&"C 0".to_string()), "{into:?}");
        let mut r = s.radio.lock().unwrap();
        r.into_a_key.clear();
        r.mic = false;
        drop(r);
        s.go(40);
        s.works(PO101, 1413, 0, "behind the microphone");
    }
}

/// Corrections of a pass go on into an over, as ever, and nothing of the tone with them, a copy due or
/// not. Behind the unkey it goes out.
#[test]
fn a_correction_in_an_over_copies_nothing() {
    for due in [false, true] {
        let mut s = Pass::new(FT991);
        s.pick(SO50_FM, FM);
        s.engine.lock().unwrap().set_sat_pass_engaged(true);
        s.go(6);
        s.engine.lock().unwrap().set_ptt(true);
        s.go(3);
        assert!(s.radio.lock().unwrap().keyed, "scene");
        if due {
            s.state.uplink_tone.forget();
        }
        let sent = s.sent();
        for n in 0..6 {
            s.clock_ms += 15_000;
            let clock = s.clock_ms;
            let mut e = s.engine.lock().unwrap();
            e.sat_doppler_tick(-6.0 + f64::from(n), clock, false);
            drop(e);
            s.go(5);
        }
        let wire = s.wire(sent);
        assert!(s.radio.lock().unwrap().keyed, "scene");
        assert!(wire.iter().any(|l| l.starts_with("I ")), "scene: {wire:?}");
        assert!(
            copies(&wire) == 0 && !wire.iter().any(|l| l.starts_with(['C', 'X'])),
            "{wire:?}"
        );
        s.engine.lock().unwrap().set_ptt(false);
        s.go(30);
        assert_eq!(copies(&s.wire(sent)), 2 * usize::from(due));
        assert_eq!(s.radio.lock().unwrap().b.tone, 670);
    }
}

#[test]
fn a_tone_the_radio_refuses() {
    let mut s = Pass::new(FT991);
    s.radio.lock().unwrap().fault = Some(("C", Fault::Refused, 1000));
    s.pick(SO50_FM, FM);
    s.engine.lock().unwrap().set_sat_pass_engaged(true);
    s.go(20);
    assert!(
        s.says().starts_with("the radio didn't accept the repeater"),
        "{}",
        s.says()
    );
    let splits = s.wire(0).iter().filter(|l| l.starts_with("I ")).count();
    assert_eq!(splits, 1, "nor is the uplink asked for again");
    s.clock_ms += 15_000;
    let clock = s.clock_ms;
    s.engine
        .lock()
        .unwrap()
        .sat_doppler_tick(-6.0, clock, false);
    s.go(4);
    assert!(s.says().starts_with(&by_hand("67.0")), "{}", s.says());
    assert_eq!(copies(&s.wire(0)), 0, "nothing to copy");
    assert_eq!(s.over(4).map(|key| key.1), Some(0), "as before");
}

/// ⛔ ANY OTHER RADIO IS SENT WHAT IT ALWAYS WAS, and so is an FT-991 that Hamlib keys by a line of the
/// CAT port, where the microphone is never seen; its operator is told to set the tone.
#[test]
fn other_radios_get_what_they_always_got_and_the_words() {
    for (model, line) in [
        (FT857, ""),
        (TS2000, ""),
        (IC705, ""),
        (FT991, "rts"),
        (FT991, "dtr"),
    ] {
        let mut s = Pass::new(model);
        if !line.is_empty() {
            let mut e = s.engine.lock().unwrap();
            let mut set = e.settings().clone();
            (set.ptt_method, set.serial_port) = (line.into(), "COM7".into());
            e.apply_settings(set);
            drop(e);
            s.state.applied = Transport::from_settings(s.engine.lock().unwrap().settings());
            assert!(keys_on_the_cat_port(&s.state.applied), "scene");
            s.go(20);
        }
        let sent = s.sent();
        for (bird, tone) in [(SO50_FM, "67.0"), (PO101, "141.3"), (ISS, "67.0")] {
            s.pick(bird, FM);
            s.go(1);
            assert!(!s.locked(), "{model}");
            s.go(4);
            assert!(
                s.says().starts_with(&by_hand(tone)),
                "{model} {line}: {}",
                s.says()
            );
        }
        s.pick(TEVEL, FM);
        s.go(30);
        assert!(s.says().starts_with(SAT_SPLIT_TONE_OFF), "{}", s.says());
        let raw = s.log.lock().unwrap()[sent..].to_vec();
        assert!(
            !raw.iter().any(|l| ["G", "W AB", "w IF", "w OI", "w TX"]
                .iter()
                .any(|v| l.starts_with(v))),
            "{model} {line}: {raw:?}"
        );
        let of = |v: char| -> Vec<_> { raw.iter().filter(|l| l.starts_with(v)).cloned().collect() };
        assert_eq!(
            of('C'),
            ["C 670", "C 1413", "C 670", "C 0"],
            "{model} {line}"
        );
        assert_eq!(
            of('I'),
            ["I 145850000", "I 437500000", "I 145990000", "I 145970000"],
            "{model} {line}"
        );
        assert!(!s.state.uplink_tone_waits());
    }
}

/// ⛔ A COPY THE RADIO DID NOT CARRY OUT IS NOTICED, though Hamlib says "OK": refused, nothing done, or
/// the tone left out; and whatever VFO B held before, FM with some other tone on included.
#[test]
fn a_copy_not_carried_out_is_noticed() {
    for copy in [Copy::Not, Copy::NoTone] {
        for before in [("USB", 0), ("FM", 0), ("FM", 885)] {
            let mut s = Pass::new(FT991);
            {
                let mut r = s.radio.lock().unwrap();
                r.copy = copy;
                (r.b.mode, r.b.tone) = (before.0.into(), before.1);
            }
            let what = format!("{copy:?}, VFO B {before:?}");
            for (bird, tone, words) in [(SO50_FM, 670, "67.0"), (PO101, 1413, "141.3")] {
                s.pick(bird, FM);
                s.go(80);
                assert!(!s.locked(), "{what}: {}", s.says());
                assert_eq!(s.radio.lock().unwrap().b.hz, bird.1, "{what}");
                assert_ne!(s.radio.lock().unwrap().b.tone, tone, "scene");
                let said = s.says();
                assert!(
                    said.starts_with(&by_hand(words)),
                    "{what}, {}: {said}",
                    bird.0
                );
                assert_eq!(s.radio.lock().unwrap().a.tone, tone, "{what}: kept on A");
            }
            // Refused every time, it is not asked for ever.
            assert_eq!(copies(&s.wire(0)), 3, "{what}: {:?}", s.wire(0));
        }
    }
}

/// The copy and the uplink are one write, and an uplink the radio shows on VFO B goes out once.
#[test]
fn the_uplink_is_in_the_same_write_as_the_copy() {
    let mut s = Pass::new(FT991);
    s.pick(SO50_FM, FM);
    s.go(6);
    let wire = s.wire(0);
    assert_eq!(copies(&wire), 1, "{wire:?}");
    assert!(wire.contains(&"W AB;FB145850000; 0".into()), "{wire:?}");
    let ups: Vec<_> = wire.iter().filter(|l| l.starts_with('I')).collect();
    assert_eq!(ups, ["I 145850000"], "{wire:?}");
}

/// ⛔ THE UPLINK LOST FROM THAT WRITE, ON A BIRD HAMLIB HAS NOTED ALREADY: it skips a frequency it
/// believes is set, so one beside it goes out first. (`FB` alone behind it may get lost as well: it is
/// not asked after.)
#[test]
fn an_uplink_lost_from_the_write_gets_past_hamlib_s_note() {
    let mut s = Pass::new(FT991);
    s.pick(SO50_FM, FM);
    s.go(12);
    s.state.uplink_tone.forget();
    s.radio.lock().unwrap().loses_the_uplink = 3;
    let from = s.sent();
    s.go(30);
    assert_eq!(copies(&s.wire(from)), 2, "scene: {:?}", s.wire(from));
    assert_eq!(s.radio.lock().unwrap().loses_the_uplink, 0, "scene");
    s.works(SO50_FM, 670, 0, "with the uplink lost");
}

/// ⛔ NEXUS ASKS FOR THE UPLINK AGAIN BY ITSELF, AND THE RADIO DOES NOT ANSWER: nothing opens on what is
/// not known (`Pass::step` asks), and all is well once it answers.
#[test]
fn asked_again_and_not_answered_opens_nothing() {
    for verb in ["V", "S 1", "w ", "W", "I", "X"] {
        for fault in [Fault::Refused, Fault::LostNotTaken, Fault::LostTaken] {
            for n in [1, 30] {
                let mut s = Pass::new(FT991);
                s.pick(SO50_FM, FM);
                s.go(12);
                s.engine.lock().unwrap().request_vfo(false);
                s.state.uplink_tone.forget();
                s.radio.lock().unwrap().fault = Some((verb, fault, n));
                for _ in 0..40 {
                    s.step();
                    let split = s.radio.lock().unwrap().split;
                    let judged = s.engine.lock().unwrap().standing_split().is_some();
                    assert!(s.locked() || split == judged, "{verb} {fault:?} {n}: open");
                }
                s.radio.lock().unwrap().fault = None;
                s.go(80);
                assert!(!s.locked(), "{verb} {fault:?} {n}: {}", s.says());
                assert_eq!(
                    s.radio.lock().unwrap().b.hz,
                    SO50_FM.1,
                    "{verb} {fault:?} {n}"
                );
            }
        }
    }
}

/// ⛔ THE UPLINK LOST BEHIND THE COPY, WITH THE MICROPHONE PRESSED IN BETWEEN: that over is on the
/// downlink. So the uplink is written again into the key, as soon as the radio takes it, and until
/// then the status says that it did not.
#[test]
fn an_uplink_lost_under_the_microphone_is_written_into_the_over() {
    for blind in [false, true] {
        let mut s = Pass::new(FT991);
        s.pick(SO50_FM, FM);
        s.go(12);
        {
            let mut r = s.radio.lock().unwrap();
            r.mic_at_the_copy = true;
            r.loses_the_uplink = 1;
            r.t_is_blind = blind;
            r.behind_a_copy = Some(("I", Fault::LostNotTaken, 4));
        }
        s.pick(PO101, FM);
        s.go(3);
        assert!(s.radio.lock().unwrap().mic, "scene");
        assert_eq!(
            s.radio.lock().unwrap().b.hz,
            PO101.2,
            "scene: on the downlink"
        );
        assert!(
            s.locked() && s.says().contains("transmit is held"),
            "{}",
            s.says()
        );
        s.go(27);
        assert!(s.radio.lock().unwrap().mic, "scene");
        assert_eq!(s.radio.lock().unwrap().b.hz, PO101.1, "{:?}", s.wire(0));
        let mut r = s.radio.lock().unwrap();
        assert_eq!(copies(&r.into_a_key), 0, "no other copy into the key");
        r.into_a_key.clear();
        r.mic = false;
        drop(r);
        s.go(60);
        s.works(PO101, 1413, 0, "after that over");
    }
}

/// The uplink lost behind a copy, and then the bird is let go or the split switched off: once the radio has
/// taken that, nothing asks for the uplink again, and with the bird let go transmit is open. (Whether it
/// is with SPLIT off on a bird still held is the engine's rule for every pass, and not asked here.)
/// Found by the search.
#[test]
fn an_uplink_lost_is_not_asked_for_when_the_split_is_off() {
    for what in ["let go", "split off"] {
        let mut s = Pass::new(FT991);
        s.pick(SO50_FM, FM);
        s.go(12);
        s.radio.lock().unwrap().behind_a_copy = Some(("I", Fault::LostNotTaken, 30));
        s.pick(PO101, FM);
        s.go(4);
        assert!(s.locked(), "scene: {what}");
        if what == "let go" {
            s.let_go();
        }
        s.engine.lock().unwrap().request_split(None);
        s.radio.lock().unwrap().fault = None;
        s.go(60);
        assert!(!s.radio.lock().unwrap().split, "{what}: split again");
        assert!(what == "split off" || !s.locked(), "{what}: {}", s.says());
    }
}

/// The same bird again: nothing is copied while VFO B still holds what was proven to be on it.
#[test]
fn the_same_bird_again_is_not_copied_again() {
    for let_go in [0, 1, 6, 40] {
        let mut s = Pass::new(FT991);
        s.pick(SO50_FM, FM);
        s.go(6);
        assert_eq!(copies(&s.wire(0)), 1, "scene");
        for _ in 0..3 {
            if let_go > 0 {
                s.let_go();
                s.go(let_go);
            }
            s.pick(SO50_FM, FM);
            s.go(6);
        }
        assert_eq!(copies(&s.wire(0)), 1, "{let_go}: {:?}", s.wire(0));
        s.works(SO50_FM, 670, 0, "again");
        // Another bird in between, and it is.
        s.pick(PO101, FM);
        s.go(6);
        s.pick(SO50_FM, FM);
        s.go(6);
        assert!(copies(&s.wire(0)) > 1);
        s.works(SO50_FM, 670, 0, "behind another");
    }
}

/// A key pressed while the copy is still to come, because the radio was silent when it was due, waits.
#[test]
fn a_key_waits_for_a_copy_that_is_due() {
    let mut s = Pass::new(FT991);
    s.pick(SO50_FM, FM);
    s.go(6);
    s.radio.lock().unwrap().fault = Some(("w OI", Fault::LostNotTaken, 1));
    s.pick(PO101, FM);
    s.go(2);
    assert!(!s.locked() && s.state.uplink_tone_waits(), "scene");
    assert_eq!(s.over(40), Some((PO101.1, 1413)), "{:?}", s.wire(0));
}

/// A copy refused on one link is asked again on the next: another daemon, or the radio put right.
#[test]
fn a_new_link_is_asked_for_the_copy_again() {
    let mut s = Pass::new(FT991);
    s.radio.lock().unwrap().copy = Copy::Not;
    s.pick(SO50_FM, FM);
    s.go(80);
    assert!(
        s.says().starts_with(&by_hand("67.0")),
        "scene: {}",
        s.says()
    );
    s.radio.lock().unwrap().copy = Copy::Takes;
    s.pick(ISS, FM);
    s.go(40);
    assert_eq!(copies(&s.wire(0)), 3, "scene: not on this one");
    s.state.uplink_tone.new_link();
    s.state.forget_repeater();
    s.go(40);
    s.works(ISS, 670, 0, "on the next link");
    assert!(!s.says().contains("by hand"), "{}", s.says());
}

/// ⛔ The TX mode behind a copy, unanswered: Hamlib's driver may have copied A to B for it and not put
/// the uplink back. Locked again until the radio takes the uplink.
#[test]
fn a_tx_mode_not_answered_behind_the_copy_locks_again() {
    let mut s = Pass::new(FT991);
    s.radio.lock().unwrap().fault = Some(("X", Fault::LostTaken, 1));
    s.pick(SO50_FM, FM);
    while !s.wire(0).iter().any(|l| l.starts_with('X')) {
        s.step();
    }
    assert!(s.locked(), "{}", s.says());
    assert!(s.says().contains("transmit is held"), "{}", s.says());
    s.go(40);
    s.works(SO50_FM, 670, 0, "taken since");
}

/// What a copy would copy is VFO A in FM, or nothing is copied.
#[test]
fn nothing_is_copied_but_fm() {
    let mut s = Pass::new(FT991);
    s.radio.lock().unwrap().fault = Some(("M", Fault::Refused, 10_000));
    s.pick(SO50_FM, FM);
    s.go(60);
    let wire = s.wire(0);
    assert!(wire.iter().any(|l| l.starts_with("I ")), "scene: {wire:?}");
    assert_eq!(copies(&wire), 0, "{wire:?}");
    assert!(s.says().contains("by hand"), "{}", s.says());
}

/// The TX mode written with no copy ahead of it, and the tone off on VFO A by then: Hamlib's own copy
/// may have taken it off VFO B too, so it is copied again.
#[test]
fn a_tx_mode_with_no_copy_ahead_brings_the_copy_again() {
    let mut s = Pass::new(FT991);
    s.pick(SO50_FM, FM);
    s.go(6);
    s.radio.lock().unwrap().noted_mode.clear();
    s.state.last_split_mode = None;
    s.pick(SO50_FM, FM);
    s.clock_ms += 15_000;
    let clock = s.clock_ms;
    s.engine.lock().unwrap().set_sat_pass_engaged(true);
    s.engine
        .lock()
        .unwrap()
        .sat_doppler_tick(-6.0, clock, false);
    s.go(40);
    let sent = s.wire(0).iter().filter(|l| l.starts_with('X')).count();
    assert_eq!(sent, 2, "scene: {:?}", s.wire(0));
    assert_eq!(s.radio.lock().unwrap().b.tone, 670, "{:?}", s.wire(0));
}

#[test]
fn reconnect_restart_and_radio_switch() {
    for what in ["reconnect", "restart", "switch"] {
        let mut s = Pass::new(FT991);
        s.pick(SO50_FM, FM);
        s.go(6);
        s.radio.lock().unwrap().b.tone = 885;
        match what {
            "restart" => {
                s.engine = engine(FT991);
                s.state = new_loop(&s.engine);
                s.rig = Rig::rigctld(&s.addr);
                s.state.ask_which_vfo_again();
                s.meet_the_radio();
                s.pick(SO50_FM, FM);
            }
            "reconnect" => {
                s.state.uplink_tone.new_link();
                s.state.forget_repeater();
                s.state.ask_which_vfo_again();
            }
            _ => {
                s.state.reset_for_handoff();
                s.state.uplink_tone = Default::default();
                s.meet_the_radio();
                s.pick(SO50_FM, FM);
            }
        }
        s.go(20);
        s.works(SO50_FM, 670, 0, what);
    }
}

/// With no FM bird held nothing of this goes out, a satellite on SSB included.
#[test]
fn no_fm_bird_no_copy() {
    let mut s = Pass::new(FT991);
    s.pick(("RS-44", 145_965_000, 435_640_000), DownlinkClass::Usb);
    s.go(10);
    s.qsy(14.25, "20m");
    s.go(5);
    s.engine.lock().unwrap().request_split(Some(14.26));
    s.go(5);
    repeater(&s, 146.94, "minus", 1000);
    s.go(10);
    let wire = s.wire(0);
    assert!(wire.iter().any(|l| l == "C 1000"), "scene: {wire:?}");
    assert_eq!(copies(&wire), 0, "{wire:?}");
    let twice = wire
        .windows(2)
        .any(|w| w[0].starts_with('I') && w[1].starts_with('I'));
    assert!(!twice, "{wire:?}");
}

/// Stop TX and an unkey with a copy due, or an uplink not taken: the same step, and nothing ahead.
#[test]
fn an_unkey_waits_for_no_copy() {
    for stop in [true, false] {
        let mut s = Pass::new(FT991);
        s.pick(SO50_FM, FM);
        s.go(4);
        s.engine.lock().unwrap().set_ptt(true);
        s.go(3);
        assert!(s.radio.lock().unwrap().keyed, "scene");
        s.state.uplink_tone.forget();
        s.go(3);
        let sent = s.sent();
        {
            let mut e = s.engine.lock().unwrap();
            if stop {
                e.halt_tx();
            } else {
                e.set_ptt(false);
            }
        }
        s.step();
        let wire = s.wire(sent);
        assert_eq!(wire.first().map(String::as_str), Some("T 0"), "{wire:?}");
        let log = s.log.lock().unwrap()[sent..].to_vec();
        let ahead: Vec<_> = log.iter().take_while(|l| *l != "T 0").collect();
        assert!(!ahead.iter().any(|l| l.starts_with("w ")), "{ahead:?}");
    }
}

/// No CAT: nothing is said of a tone Nexus has no way to send.
#[test]
fn no_cat_says_nothing() {
    let mut s = Pass::new(FT991);
    s.rig = Rig::vox();
    s.pick(SO50_FM, FM);
    s.go(10);
    assert!(!s.says().contains("tone"), "{}", s.says());
    assert!(!s.state.uplink_tone_waits());
}

/// How long, on the wall clock, a held line cost.
#[derive(Debug, Default)]
struct Cost {
    /// Transmit shut, in one piece.
    shut: Duration,
    /// One step of the loop: a Stop TX, an unkey and the watchdogs wait that long.
    step: Duration,
    /// Each CAT line that stood.
    said: Vec<String>,
    /// The most dial reads in a row that were counted as missed.
    dial_misses: u32,
}

impl Pass {
    /// `secs` on the wall clock, a step every 20 ms or as long as it takes.
    fn live(&mut self, secs: u64) -> Cost {
        self.live_for(Duration::from_secs(secs))
    }

    /// [`Self::live`], for as long as `time`.
    fn live_for(&mut self, time: Duration) -> Cost {
        let (mut cost, began) = (Cost::default(), Instant::now());
        let mut shut_since = None;
        while began.elapsed() < time {
            let at = Instant::now();
            std::thread::sleep(Duration::from_millis(20));
            let stepped = Instant::now();
            self.now += 20.0 - 100.0;
            self.step();
            let took = stepped.elapsed();
            self.now += took.as_secs_f64() * 1000.0;
            cost.step = cost.step.max(took);
            cost.dial_misses = cost.dial_misses.max(self.state.freq_misses);
            let said = self.says();
            if cost.said.last() != Some(&said) {
                cost.said.push(said);
            }
            if self.locked() {
                let since = *shut_since.get_or_insert(at);
                cost.shut = cost.shut.max(since.elapsed());
            } else {
                shut_since = None;
            }
        }
        cost
    }
}

/// ⛔ A QUESTION THE RADIO DOES NOT ANSWER, with the line held as the real rigctld holds it. Once, and the
/// tone is on the uplink all the same; every time, and after three tries the operator is told, bird
/// after bird. Transmit is shut until the line is free and the uplink is through, once, and the loop
/// never waits longer in one step than for any lost line.
#[test]
fn a_question_not_answered_shuts_transmit_no_longer_than_the_line_is_held() {
    let scene = |ask: &'static str, times: usize, behind: bool| {
        let what = format!("{ask}, {times} times, behind a copy: {behind}");
        let mut s = Pass::new(FT991);
        // At 19200 baud and below a line has 2.5 s for its answer: a question has not.
        s.rig.set_slow_transport(times == 1);
        s.pick(SO50_FM, FM);
        s.go(12);
        {
            let mut r = s.radio.lock().unwrap();
            let fault = Some((ask, Fault::Held, times));
            if behind {
                r.behind_a_copy = fault;
            } else {
                r.fault = fault;
            }
        }
        for (n, (bird, tone, words)) in [(PO101, 1413, "141.3"), (ISS, 670, "67.0")]
            .into_iter()
            .enumerate()
        {
            s.pick(bird, FM);
            let cost = s.live(14);
            println!("{what}, {}: {cost:?}", bird.0);
            assert!(!s.locked(), "{what}: {}", s.says());
            assert_eq!(s.radio.lock().unwrap().b.hz, bird.1, "{what}");
            let most = if n == 0 { HELD_MS + 900 } else { 500 };
            let shut = cost.shut.as_millis() as u64;
            assert!(shut < most, "{what}, {}: shut {shut} ms", bird.0);
            let step = cost.step.as_millis();
            assert!(step < 1_300, "{what}, {}: {step} ms in a step", bird.0);
            if times == 1 {
                s.works(bird, tone, 0, &what);
            } else {
                assert!(s.says().starts_with(&by_hand(words)), "{}", s.says());
            }
        }
    };
    std::thread::scope(|t| {
        for ask in ["w IF", "w OI", "w TX"] {
            for times in [1, usize::MAX] {
                t.spawn(move || scene(ask, times, false));
            }
            if ask != "w IF" {
                t.spawn(move || scene(ask, 1, true));
            }
        }
    });
}

/// ⛔ PTT PRESSED AND STOP TX WHILE THE LINE IS HELD: no key goes out behind the Stop.
#[test]
fn a_stop_while_the_line_is_held_leaves_no_key_behind() {
    let mut s = Pass::new(FT991);
    s.pick(SO50_FM, FM);
    s.go(12);
    s.radio.lock().unwrap().fault = Some(("w OI", Fault::Held, 1));
    s.pick(PO101, FM);
    let engine = Arc::clone(&s.engine);
    let hand = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(200));
        engine.lock().unwrap().set_ptt(true);
        std::thread::sleep(Duration::from_millis(200));
        let pressed = Instant::now();
        engine.lock().unwrap().halt_tx();
        pressed.elapsed()
    });
    s.live(6);
    let took = hand.join().unwrap();
    assert!(took.as_millis() < 100, "Stop TX itself waited {took:?}");
    let r = s.radio.lock().unwrap();
    assert!(r.keys.is_empty() && !r.keyed, "{:?}", r.keys);
}

/// ⛔ ON A MEMORY CHANNEL `IF;` tells of that channel, and the copy would bring VFO A's own tone. So
/// nothing is copied, nothing is taken as proven, and the operator is told.
#[test]
fn on_a_memory_channel_nothing_is_proven() {
    let mut s = Pass::new(FT991);
    {
        let mut r = s.radio.lock().unwrap();
        r.memory = Some(Vfo {
            hz: 146_940_000,
            ..Vfo::default()
        });
        (r.a.mode, r.a.tone) = ("FM".into(), 885);
    }
    for (bird, words) in [(SO50_FM, "67.0"), (PO101, "141.3")] {
        s.pick(bird, FM);
        s.go(80);
        assert!(s.says().starts_with(&by_hand(words)), "{}", s.says());
        assert!(!s.locked(), "{}", s.says());
        assert_eq!(s.radio.lock().unwrap().b.hz, bird.1);
    }
    assert_eq!(copies(&s.wire(0)), 0, "{:?}", s.wire(0));
    // Back on a VFO, the next bird gets its tone.
    s.radio.lock().unwrap().memory = None;
    s.pick(ISS, FM);
    s.state.forget_repeater();
    s.go(80);
    s.works(ISS, 670, 0, "back on a VFO");
}

/// ⛔ `TX;` NOT ANSWERED, WITH THE MICROPHONE DOWN: whether the radio transmits is not known, so nothing
/// is copied. VFO B has no tone, so that one question alone stands ahead of the copy.
#[test]
fn no_answer_to_whether_it_transmits_is_no_copy() {
    let mut s = Pass::new(FT991);
    s.pick(TEVEL, FM);
    s.go(12);
    assert_eq!(s.radio.lock().unwrap().b.tone, 0, "scene");
    {
        let mut r = s.radio.lock().unwrap();
        (r.mic, r.t_is_blind) = (true, true);
        r.fault = Some(("w TX", Fault::LostNotTaken, usize::MAX));
    }
    let from = s.sent();
    s.pick(SO50_FM, FM);
    s.go(80);
    assert_eq!(copies(&s.wire(from)), 0, "{:?}", s.wire(from));
    {
        let mut r = s.radio.lock().unwrap();
        (r.mic, r.fault) = (false, None);
        r.into_a_key.clear();
    }
    s.go(60);
    s.works(SO50_FM, 670, 0, "the microphone up again");
}

/// ⛔ ANOTHER COMMAND'S ANSWER, late on the line, is not taken for `IF;` or `OI;`, though it has their
/// length and says just what is wanted.
#[test]
fn another_command_s_answer_proves_nothing() {
    for (ask, said) in [
        ("w IF", "OI001436795000+000000402000;"),
        ("w OI", "IF001145850000+000000402000;"),
    ] {
        let mut s = Pass::new(FT991);
        s.radio.lock().unwrap().copy = Copy::Not;
        s.radio.lock().unwrap().fault = Some((ask, Fault::Other(said), usize::MAX));
        s.pick(SO50_FM, FM);
        s.go(80);
        assert_eq!(copies(&s.wire(0)), 0, "{ask}: {:?}", s.wire(0));
        assert!(s.says().starts_with(&by_hand("67.0")), "{}", s.says());
    }
}

/// ⛔ VFO A WITHOUT THE BIRD'S TONE is not copied: Hamlib said "OK" to a tone the radio did not take.
#[test]
fn vfo_a_without_the_tone_is_not_copied() {
    let mut s = Pass::new(FT991);
    s.radio.lock().unwrap().deaf_to_tones = true;
    s.pick(SO50_FM, FM);
    s.go(80);
    assert_eq!(copies(&s.wire(0)), 0, "{:?}", s.wire(0));
    assert!(s.says().starts_with(&by_hand("67.0")), "{}", s.says());
}

/// A `?;` in front of what VFO B holds behind the copy: it is asked once more, and one copy is enough.
#[test]
fn a_question_mark_ahead_of_the_answer_is_no_refusal() {
    let mut s = Pass::new(FT991);
    s.radio.lock().unwrap().behind_a_copy = Some(("w OI", Fault::Other("?;"), 1));
    s.pick(SO50_FM, FM);
    s.go(8);
    assert_eq!(copies(&s.wire(0)), 1, "{:?}", s.wire(0));
    s.works(SO50_FM, 670, 0, "asked twice");
}

/// A bird without a tone, on a radio that refuses the copy and has an old tone on VFO B: said at once.
#[test]
fn an_old_tone_left_on_for_a_bird_without_one_is_said() {
    for (old, said) in [(885, true), (0, false)] {
        let mut s = Pass::new(FT991);
        {
            let mut r = s.radio.lock().unwrap();
            r.copy = Copy::Not;
            (r.b.mode, r.b.tone) = ("FM".into(), old);
        }
        s.pick(TEVEL, FM);
        s.go(80);
        assert_eq!(s.radio.lock().unwrap().b.tone, old, "scene");
        assert_eq!(
            s.says().starts_with(SAT_SPLIT_TONE_OFF),
            said,
            "{}",
            s.says()
        );
    }
}

/// Everything the operator can set that is not tuned: the line it goes out in, and how it is set.
type Setting = (&'static str, fn(&mut Engine));
const SETTINGS: [Setting; 15] = [
    ("L RFPOWER 0.31", |e| e.set_rf_power(0.31)),
    ("L MICGAIN 0.32", |e| e.set_mic_gain(0.32)),
    ("L AF 0.33", |e| e.set_af_gain(0.33)),
    ("L RF 0.34", |e| e.set_rf_gain(0.34)),
    ("L SQL 0.35", |e| e.set_squelch(0.35)),
    ("L MONITOR_GAIN 0.36", |e| e.set_monitor_gain(0.36)),
    ("L COMP 0.37", |e| e.set_comp_level(0.37)),
    ("L NR 0.38", |e| e.set_nr_level(0.38)),
    ("L NOTCHF 1200", |e| e.set_notch_freq_hz(1200.0)),
    ("L AGC ", |e| e.set_agc("fast")),
    ("L ATT 0", |e| assert!(e.set_att_db(0))),
    ("L PREAMP 0", |e| assert!(e.set_preamp_db(0))),
    ("U NB 1", |e| e.request_rig_func("NB", true)),
    ("J 120", |e| e.request_rit(120)),
    ("Z 130", |e| e.request_xit(130)),
];

impl Pass {
    /// SO-50 worked, then PO-101 picked with its first `OI;` left unanswered, and steps until the
    /// line is held for it.
    fn held() -> Pass {
        let mut s = Pass::new(FT991);
        s.pick(SO50_FM, FM);
        s.go(12);
        s.radio.lock().unwrap().fault = Some(("w OI", Fault::Held, 1));
        s.pick(PO101, FM);
        s.until_held()
    }

    fn until_held(mut self) -> Pass {
        for _ in 0..20 {
            self.step();
            if self.rig.line_is_held() {
                return self;
            }
        }
        panic!("scene: the line was never held");
    }

    /// Where the first line that starts so stands, from `from` on.
    fn at(&self, from: usize, line: &str) -> Option<usize> {
        let log = self.log.lock().unwrap();
        log[from..].iter().position(|l| l.starts_with(line))
    }
}

/// ⛔ WHAT THE OPERATOR SETS WHILE THE LINE IS HELD REACHES THE RADIO, once each, as soon as the line is
/// free. Nothing of it is given up, and the CAT line does not say that the radio refused it.
#[test]
fn what_is_set_while_the_line_is_held_goes_out_behind_it() {
    let mut s = Pass::held();
    let from = s.sent();
    let engine = Arc::clone(&s.engine);
    SETTINGS
        .iter()
        .for_each(|(_, set)| set(&mut engine.lock().unwrap()));
    let cost = s.live(5);
    let lines: Vec<String> = s.log.lock().unwrap()[from..].to_vec();
    for (line, _) in SETTINGS {
        let sent = lines.iter().filter(|l| l.starts_with(line)).count();
        assert_eq!(sent, 1, "{line}: {lines:?}");
    }
    let refused = |l: &&String| l.starts_with("couldn't set");
    assert_eq!(cost.said.iter().find(refused), None);
}

/// ⛔ …AND AHEAD OF A KEY PRESSED IN THAT TIME: a power turned down for the bird is down before the key,
/// and nothing is written into it. Tune, whose lower power goes ahead of its key, the same.
#[test]
fn what_is_set_while_the_line_is_held_goes_out_ahead_of_the_key() {
    for tune in [false, true] {
        // The uplink stands with its tone, so that the key waits for the line alone.
        let mut s = Pass::new(FT991);
        s.radio.lock().unwrap().behind_a_copy = Some(("w TX", Fault::Held, 1));
        s.pick(SO50_FM, FM);
        let mut s = s.until_held();
        let from = s.sent();
        {
            let mut e = s.engine.lock().unwrap();
            SETTINGS[..12].iter().for_each(|(_, set)| set(&mut e));
            if tune {
                e.set_tune(true);
            } else {
                e.set_ptt(true);
            }
        }
        // The first step on a free line asks the radio whether it answers, and has its answer.
        while s.rig.line_is_held() {
            std::thread::sleep(Duration::from_millis(5));
        }
        s.live(2);
        let key = s
            .at(from, "T 1")
            .expect("scene: keyed once the line is free");
        for (line, _) in &SETTINGS[..12] {
            let sent = s
                .at(from, line)
                .unwrap_or_else(|| panic!("tune {tune}: {line} not sent"));
            assert!(sent < key, "tune {tune}: {line} into the key");
        }
        assert_eq!(s.radio.lock().unwrap().keys[0], (SO50_FM.1, 670));
    }
}

/// ⛔ A VOICE MEMORY IS STOPPED WHILE THE LINE IS HELD TOO, by its own Stop and by Stop TX: the line is
/// written at once, and the loop does not wait for its answer.
#[test]
fn a_voice_memory_is_stopped_while_the_line_is_held() {
    for halt in [false, true] {
        let mut s = Pass::held();
        let from = s.sent();
        {
            let mut e = s.engine.lock().unwrap();
            if halt {
                e.halt_tx();
            } else {
                e.request_voice_mem_stop();
            }
        }
        let began = Instant::now();
        s.step();
        assert!(began.elapsed().as_millis() < 200, "{:?}", began.elapsed());
        assert!(s.rig.line_is_held(), "scene: the stop came late");
        s.live(3);
        let stop = s.at(from, "\\stop_voice_mem");
        assert!(
            stop.is_some(),
            "halt {halt}: {:?}",
            s.log.lock().unwrap()[from..].to_vec()
        );
    }
}

/// Another bird, a dial, a mode, a split: asked for while the line is held they wait for it, are no miss
/// of the link's, and go out behind it.
#[test]
fn another_bird_picked_while_the_line_is_held_is_worked_behind_it() {
    let mut s = Pass::held();
    s.pick(ISS, FM);
    let from = s.sent();
    let cost = s.live(8);
    let silent = |l: &&String| l.contains("no reply") || l.contains("not sent");
    assert_eq!(cost.said.iter().find(silent), None);
    assert_eq!(cost.dial_misses, 0, "a dial read into the held line");
    let dials = s.wire(from);
    let dials = dials.iter().filter(|l| l.starts_with("F ")).count();
    assert!((1..=2).contains(&dials), "{dials} dial writes");
    s.works(ISS, 670, 0, "picked while the line was held");
}

/// ⛔ THE LINE IS TAKEN FOR HELD NEARLY AS LONG AS RIGCTLD HOLDS IT, AND NO LONGER: shorter, and the next
/// line keeps the loop, and a Stop TX with it, waiting for the rest; longer, and nothing is sent on a
/// free one.
#[test]
fn the_line_is_held_as_long_as_rigctld_holds_it() {
    let mut s = Pass::new(FT991);
    s.radio.lock().unwrap().fault = Some(("w OI", Fault::Held, 1));
    let asked = Instant::now();
    assert_eq!(s.rig.ask_raw("OI;"), None);
    let mut free = asked.elapsed();
    while s.rig.line_is_held() && free.as_millis() < 5_000 {
        std::thread::sleep(Duration::from_millis(5));
        free = asked.elapsed();
    }
    let free = free.as_millis() as u64;
    assert!((HELD_MS - 200..HELD_MS + 50).contains(&free), "{free} ms");
}

/// ⛔ THE RIGHT TONE IN THE WRONG MODE is no copy: VFO B shows the tone, and not the bird's mode.
#[test]
fn a_copy_without_the_mode_is_noticed() {
    let mut s = Pass::new(FT991);
    {
        let mut r = s.radio.lock().unwrap();
        r.copy = Copy::NoMode;
        r.b.mode = "USB".into();
        // The TX mode's own write would put it right.
        r.fault = Some(("X", Fault::Refused, usize::MAX));
    }
    s.pick(SO50_FM, FM);
    s.go(80);
    assert!(s.says().starts_with(&by_hand("67.0")), "{}", s.says());
}

/// ⛔ `TX;` NOT ANSWERED BEHIND THE COPY: the radio may transmit, so the tone stays on VFO A.
#[test]
fn no_answer_to_whether_it_transmits_leaves_the_receive_tone_on() {
    let mut s = Pass::new(FT991);
    s.radio.lock().unwrap().behind_a_copy = Some(("w TX", Fault::Other("?;"), usize::MAX));
    s.pick(SO50_FM, FM);
    s.go(80);
    let wire = s.wire(0);
    let copy = wire.iter().position(|l| l.starts_with("W AB")).unwrap();
    assert!(!wire[copy..].contains(&"C 0".to_string()), "{wire:?}");
    s.works(SO50_FM, 670, 670, "the tone left on");
}

/// ⛔ NO QUESTION UNDER A KEY OF NEXUS'S: unanswered it would hold the unkey. The tone still to go off on
/// VFO A, a correction in an over does not ask for it; it goes off behind the over.
#[test]
fn a_correction_in_an_over_asks_the_radio_nothing() {
    let mut s = Pass::new(FT991);
    s.radio.lock().unwrap().behind_a_copy = Some(("w TX", Fault::Other("?;"), 1));
    s.pick(SO50_FM, FM);
    s.engine.lock().unwrap().set_sat_pass_engaged(true);
    s.go(5);
    s.engine.lock().unwrap().set_ptt(true);
    s.go(3);
    assert!(s.radio.lock().unwrap().keyed, "scene");
    assert_eq!(s.radio.lock().unwrap().a.tone, 670, "scene: still on VFO A");
    let from = s.sent();
    for n in 0..6 {
        s.clock_ms += 15_000;
        let clock = s.clock_ms;
        let mut e = s.engine.lock().unwrap();
        e.sat_doppler_tick(-6.0 + f64::from(n), clock, false);
        drop(e);
        s.go(5);
    }
    assert!(s.radio.lock().unwrap().keyed, "scene");
    assert!(s.at(from, "I ").is_some(), "scene: no correction");
    for ask in ["w TX", "w IF", "w OI"] {
        assert_eq!(s.at(from, ask), None, "{ask} under the key");
    }
    s.engine.lock().unwrap().set_ptt(false);
    s.go(30);
    assert_eq!(s.radio.lock().unwrap().a.tone, 0, "off behind the over");
}

/// …nor behind the start of a voice memory of the radio's, whose stop would wait with the line.
#[test]
fn a_correction_behind_a_voice_memory_s_start_asks_the_radio_nothing() {
    let mut s = Pass::new(FT991);
    s.radio.lock().unwrap().behind_a_copy = Some(("w TX", Fault::Other("?;"), 1));
    s.pick(SO50_FM, FM);
    s.engine.lock().unwrap().set_sat_pass_engaged(true);
    s.go(12);
    s.engine.lock().unwrap().set_tx_enabled(true); // off with the change of band
    assert!(s.engine.lock().unwrap().request_voice_mem(1), "scene");
    s.go(2);
    assert!(s.radio.lock().unwrap().sends_until.is_some(), "scene");
    let from = s.sent();
    s.clock_ms += 15_000;
    let clock = s.clock_ms;
    s.engine
        .lock()
        .unwrap()
        .sat_doppler_tick(-6.0, clock, false);
    s.go(1);
    assert!(s.at(from, "I ").is_some(), "scene: no correction");
    assert_eq!(s.asked(from), 0, "{:?}", s.wire(from));
}

/// The bird let go while its uplink is still lost: transmit does not stay shut for a pass that is over.
/// The radio is taken out of the split it may be in, which nobody can vouch for, and opens then.
#[test]
fn let_go_while_the_line_is_held_opens_again() {
    for leave in [false, true] {
        let mut s = Pass::held();
        assert!(s.locked(), "scene");
        let from = s.sent();
        s.let_go();
        if leave {
            s.qsy(14.25, "20m");
        }
        s.live(6);
        assert!(!s.locked(), "leave {leave}: {}", s.says());
        let r = s.radio.lock().unwrap();
        assert!(!r.split, "{:?}", s.wire(from));
        assert!(!s.wire(from).iter().any(|l| l.starts_with("S 1")));
        if leave {
            assert_eq!(r.a.hz, 14_250_000);
        }
    }
}

/// ⛔ …but not where the operator switched the split off, and the radio has not taken that yet: the split
/// is not switched on again behind it.
#[test]
fn let_go_with_the_split_switched_off_asks_for_no_uplink() {
    let mut s = Pass::held();
    s.radio.lock().unwrap().fault = Some(("S 0", Fault::Refused, usize::MAX));
    let from = s.sent();
    s.let_go();
    s.engine.lock().unwrap().request_split(None);
    s.live(8);
    assert!(s.at(from, "S 0").is_some(), "scene");
    assert_eq!(s.at(from, "S 1"), None, "{:?}", s.wire(from));
    assert!(s.locked());
}

/// …nor behind another split the radio refuses: that one is what stands or falls.
#[test]
fn let_go_with_another_split_refused_asks_for_no_uplink() {
    let mut s = Pass::held();
    s.radio.lock().unwrap().fault = Some(("S 1", Fault::Refused, usize::MAX));
    let from = s.sent();
    s.let_go();
    s.qsy(14.25, "20m");
    s.engine.lock().unwrap().request_split(Some(14.255));
    s.live(8);
    let wire = s.wire(from);
    assert!(s.at(from, "S 1").is_some(), "scene: {wire:?}");
    let uplink = format!("I {}", PO101.1);
    assert!(!wire.iter().any(|l| l.starts_with(&uplink)), "{wire:?}");
}

/// The dial read a split write owes waits for the free line: refused in the held one, it was taken for a
/// radio that does not answer, and the CAT link was blamed on the screen.
#[test]
fn the_dial_read_a_split_owes_waits_for_the_free_line() {
    let mut s = Pass::new(FT991);
    s.radio.lock().unwrap().behind_a_copy = Some(("w OI", Fault::Held, 1));
    s.pick(SO50_FM, FM);
    let mut s = s.until_held();
    assert!(s.state.split_written_unread.is_some(), "scene");
    while s.rig.line_is_held() {
        std::thread::sleep(Duration::from_millis(20));
        s.now -= 80.0;
        s.step();
        assert_eq!(s.state.hold_line, None);
    }
    s.live(2);
    assert_eq!(s.state.hold_line, None);
    assert!(s.state.split_written_unread.is_none(), "never read");
}

impl Pass {
    /// PTT held on the wall clock until its key is on the radio, or until it is dropped and transmit off:
    /// which, after how long, and what the CAT line said then.
    fn key_or_drop(&mut self) -> (bool, Duration, String) {
        let before = self.radio.lock().unwrap().keys.len();
        let pressed = Instant::now();
        let keyed = loop {
            assert!(pressed.elapsed().as_secs() < 12, "no end: {}", self.says());
            if !self.engine.lock().unwrap().tx_enabled() {
                break false;
            }
            // A press while transmit shows as locked does nothing: pressed again until it is open.
            self.engine.lock().unwrap().set_ptt(true);
            self.live_for(Duration::from_millis(20));
            if self.radio.lock().unwrap().keys.len() > before {
                break true;
            }
        };
        let said = (keyed, pressed.elapsed(), self.says());
        self.engine.lock().unwrap().set_ptt(false);
        self.live_for(Duration::from_millis(300));
        said
    }

    /// The questions of a copy, from `from` on.
    fn asked(&self, from: usize) -> usize {
        let log = self.log.lock().unwrap();
        let asks = |l: &&String| ["w IF", "w OI", "w TX"].iter().any(|a| l.starts_with(a));
        log[from..].iter().filter(asks).count()
    }
}

/// ⛔ A RADIO THAT NEVER ANSWERS ONE OF THE QUESTIONS HOLDS A KEY UP AT EVERY BIRD, for about seven
/// seconds: until then nobody knows that the tone is not on VFO B. That press is dropped with the words
/// that the tone is the operator's to set on the CAT line, and the next one goes out at once, with that
/// line still there. A tone the radio takes later clears it.
#[test]
fn a_radio_that_never_answers_holds_the_key_until_the_tone_is_said_to_be_by_hand() {
    let scene = |ask: &'static str| {
        let mut s = Pass::new(FT991);
        s.radio.lock().unwrap().fault = Some((ask, Fault::Held, usize::MAX));
        for (bird, tone) in [(SO50_FM, "67.0"), (PO101, "141.3"), (ISS, "67.0")] {
            s.pick(bird, FM);
            s.engine.lock().unwrap().set_tx_enabled(true);
            let (keyed, after, said) = s.key_or_drop();
            println!("{ask}, {}: keyed {keyed} after {after:?}", bird.0);
            assert!(!keyed, "{ask}, {}: {after:?}", bird.0);
            assert!(after.as_millis() < 9_000, "{ask}, {}: {after:?}", bird.0);
            assert!(said.starts_with(&by_hand(tone)), "{ask}: {said}");
            s.engine.lock().unwrap().set_tx_enabled(true);
            let (keyed, after, said) = s.key_or_drop();
            assert!(keyed && after.as_millis() < 2_500, "{ask}: {after:?}");
            assert!(
                said.starts_with(&by_hand(tone)),
                "still there, {ask}: {said}"
            );
            assert_eq!(s.radio.lock().unwrap().keys.last().unwrap().0, bird.1);
        }
        // It answers again: the next bird's tone is taken, and the line is gone.
        s.radio.lock().unwrap().fault = None;
        s.pick(PO101, FM);
        s.engine.lock().unwrap().set_tx_enabled(true);
        let (keyed, _, said) = s.key_or_drop();
        let key = *s.radio.lock().unwrap().keys.last().unwrap();
        assert!(keyed && key == (PO101.1, 1413), "{ask}: {key:?}");
        assert!(!said.contains("by hand"), "gone, {ask}: {said}");
    };
    std::thread::scope(|t| {
        for ask in ["w IF", "w OI", "w TX"] {
            t.spawn(move || scene(ask));
        }
    });
}

/// ⛔ A MESSAGE THE RADIO SENDS BY ITSELF, A VOICE MEMORY OR ITS KEYER'S, IS STOPPED AT ONCE, with a bird
/// picked right behind its start and the radio not answering: the questions wait until it is over.
/// Asked into it, the line was held, and the stop reached the radio up to two seconds late.
#[test]
fn a_message_of_the_radio_s_own_is_stopped_at_once_behind_a_pick() {
    for (cw, halt) in [(false, false), (false, true), (true, true)] {
        let what = format!("cw {cw}, Stop TX {halt}");
        let mut s = Pass::new(FT991);
        if cw {
            let mut e = s.engine.lock().unwrap();
            e.set_cw_keyer("cat", 600.0);
            e.set_operating_mode("cw", false);
            e.set_frequency(14.03, "20m", "CW");
            e.set_tx_enabled(true);
            drop(e);
            s.go(20);
            s.engine.lock().unwrap().send_cw("PARIS PARIS PARIS");
        } else {
            let mut e = s.engine.lock().unwrap();
            assert!(e.request_voice_mem(1), "scene: {what}");
        }
        for _ in 0..20 {
            if s.radio.lock().unwrap().sends_until.is_none() {
                s.live_for(Duration::from_millis(20));
            }
        }
        assert!(
            s.radio.lock().unwrap().sends_until.is_some(),
            "scene: {what}"
        );
        s.radio.lock().unwrap().fault = Some(("w IF", Fault::Held, 1));
        let from = s.sent();
        s.pick(SO50_FM, FM);
        s.live_for(Duration::from_millis(400));
        let pressed = Instant::now();
        {
            let mut e = s.engine.lock().unwrap();
            if halt {
                e.halt_tx();
            } else {
                e.request_voice_mem_stop();
            }
        }
        while s.radio.lock().unwrap().stopped_at.is_none() && pressed.elapsed().as_secs() < 5 {
            s.live_for(Duration::from_millis(20));
        }
        let stopped = s.radio.lock().unwrap().stopped_at;
        let late = stopped.map(|at| at.saturating_duration_since(pressed));
        println!("{what}: stopped after {late:?}");
        assert!(
            late.is_some_and(|late| late.as_millis() < 300),
            "{what}: {late:?}, {:?}",
            s.log.lock().unwrap()[from..].to_vec()
        );
        // Over, the tone is brought all the same.
        s.engine.lock().unwrap().set_tx_enabled(true);
        s.live(9);
        s.radio.lock().unwrap().into_a_key.clear();
        s.works(SO50_FM, 670, 0, &what);
    }
}

/// …and a radio that never says that it is done with it holds the copy up for a few seconds only.
#[test]
fn a_voice_memory_never_known_to_be_over_does_not_keep_the_tone_away() {
    let mut s = Pass::new(FT991);
    assert!(s.engine.lock().unwrap().request_voice_mem(1), "scene");
    s.go(3);
    {
        let mut r = s.radio.lock().unwrap();
        assert!(r.sends_until.take().is_some(), "scene");
        r.fault = Some(("t", Fault::LostNotTaken, usize::MAX));
    }
    s.pick(SO50_FM, FM);
    // (An FT-991's TX mode brings a tone of its own accord: the copy is what is looked for.)
    s.live(8);
    assert!(copies(&s.wire(0)) > 0, "{:?}", s.wire(0));
}

/// ⛔ THE MICROPHONE PRESSED BEHIND THE COPY: the receive tone is taken off when it is up again, not
/// into that over.
#[test]
fn the_receive_tone_stays_while_the_microphone_is_keyed() {
    let mut s = Pass::new(FT991);
    s.radio.lock().unwrap().mic_at_the_copy = true;
    s.pick(SO50_FM, FM);
    s.go(20);
    {
        let mut r = s.radio.lock().unwrap();
        assert!(r.mic, "scene");
        assert_eq!((r.b.hz, r.b.tone), (SO50_FM.1, 670), "scene: copied");
        assert_eq!(r.a.tone, 670, "taken off into the over");
        assert!(!r.into_a_key.contains(&"C 0".into()), "{:?}", r.into_a_key);
        r.into_a_key.clear();
        r.mic = false;
    }
    s.go(30);
    s.works(SO50_FM, 670, 0, "the microphone up again");
}

/// ⛔ WHAT VFO B WAS SHOWN TO HOLD COUNTS FOR THE LINK IT WAS SHOWN ON: behind another, or the same one
/// back from an outage, the operator may have changed it, and the same bird is copied again.
#[test]
fn the_same_bird_on_a_new_link_is_copied_again() {
    for recovered in [false, true] {
        let mut s = Pass::new(FT991);
        s.pick(SO50_FM, FM);
        s.go(12);
        s.let_go();
        s.go(6);
        s.radio.lock().unwrap().b.tone = 885;
        if recovered {
            s.state.on_cat_recovered();
        } else {
            s.state.uplink_tone.new_link();
        }
        s.go(2);
        s.pick(SO50_FM, FM);
        s.go(12);
        s.works(SO50_FM, 670, 0, "the same bird on a new link");
    }
}

impl Pass {
    /// The pick as the command makes it: it waits for the end of what the radio transmits.
    fn pick_as_the_command(&mut self, (label, up, down): (&str, u64, u64), class: DownlinkClass) {
        self.clock_ms += 10_000;
        let pick = tempo_app::engine::SatPick {
            label: format!("{label}|FM voice"),
            index: 0,
            transponder: Transponder::channel(up, down),
            alt_uplinks: Vec::new(),
            single_channel_fm: class.is_fm(),
            uplink_cw: false,
            uplink_sideband: None,
            receive_only: false,
            class,
            seen: None,
        };
        let mut e = self.engine.lock().unwrap();
        e.pick_sat(pick, self.clock_ms).expect("the pick");
    }
}

/// ⛔ A BIRD WHOSE UPLINK THE RADIO NEVER TOOK, THEN SPLIT OFF: transmit is locked with the reason, and no PTT
/// keys on the downlink. Lost behind the copy, with the question, or with split on; as the first bird
/// and as the second.
#[test]
fn an_uplink_never_taken_and_then_split_off_is_locked() {
    for first in [true, false] {
        for (verb, n) in [("I", 30), ("w OI", usize::MAX), ("S 1", 30)] {
            let what = format!("first {first}, lost {verb}");
            let mut s = Pass::new(FT991);
            if !first {
                s.pick(SO50_FM, FM);
                s.go(12);
            }
            {
                let mut r = s.radio.lock().unwrap();
                r.fault = Some((verb, Fault::LostNotTaken, n));
                r.loses_the_uplink = 30;
            }
            s.pick(PO101, FM);
            s.go(4);
            s.engine
                .lock()
                .unwrap()
                .request_operator_split(None)
                .unwrap();
            {
                let mut r = s.radio.lock().unwrap();
                (r.fault, r.loses_the_uplink) = (None, 0);
            }
            s.go(60);
            s.engine.lock().unwrap().set_tx_enabled(true);
            assert!(s.locked(), "{what}: {}", s.says());
            let missing = s
                .engine
                .lock()
                .unwrap()
                .snapshot()
                .radio
                .tx_sat_uplink_missing;
            assert!(missing, "{what}: the reason");
            assert_eq!(s.over(6), None, "{what}: a key");
        }
    }
}

/// ⛔ THE WAIT BEHIND A VOICE MEMORY IS SECONDS, NOT ITS FIRST BLINK: a bird picked 300 ms after the memory's
/// start asks the radio nothing before the memory is known to be over, or for five seconds. Asked
/// sooner, a radio that leaves the question unanswered held up the stop for two.
#[test]
fn a_pick_just_behind_a_voice_memory_s_start_asks_nothing_yet() {
    let mut s = Pass::new(FT991);
    assert!(s.engine.lock().unwrap().request_voice_mem(1), "scene");
    s.live_for(Duration::from_millis(300));
    {
        let mut r = s.radio.lock().unwrap();
        assert!(r.sends_until.is_some(), "scene: it plays");
        // It never says whether it transmits.
        r.fault = Some(("t", Fault::LostNotTaken, usize::MAX));
    }
    let from = s.sent();
    s.pick_as_the_command(SO50_FM, FM);
    s.live_for(Duration::from_millis(3_500));
    assert_eq!(s.asked(from), 0, "{:?}", s.wire(from));
    assert_eq!(copies(&s.wire(from)), 0, "{:?}", s.wire(from));
    s.radio.lock().unwrap().sends_until = None;
    s.live(3);
    assert!(copies(&s.wire(from)) > 0, "then it is: {:?}", s.wire(from));
}

/// ⛔ A STOP ENDS THAT WAIT: the memory it stopped plays no more, so the bird picked behind it is set up at
/// once and not five seconds later.
#[test]
fn a_stop_ends_the_wait_behind_a_voice_memory() {
    for halt in [false, true] {
        let mut s = Pass::new(FT991);
        assert!(s.engine.lock().unwrap().request_voice_mem(1), "scene");
        s.live_for(Duration::from_millis(300));
        assert!(s.state.voice_mem_played.is_some(), "scene");
        {
            let mut e = s.engine.lock().unwrap();
            if halt {
                e.halt_tx();
            } else {
                e.request_voice_mem_stop();
            }
        }
        s.live_for(Duration::from_millis(300));
        assert!(s.state.voice_mem_played.is_none(), "halt {halt}");
        let from = s.sent();
        s.pick_as_the_command(SO50_FM, FM);
        s.live_for(Duration::from_millis(1_500));
        assert!(copies(&s.wire(from)) > 0, "halt {halt}: {:?}", s.wire(from));
    }
}

/// What became of a press that was taken.
struct Pressed {
    /// The frequency and tone it went out on, and how long after the press.
    key: Option<(u64, u32)>,
    after: Duration,
    /// Never keyed: transmit is off, and the screen says why.
    dropped: bool,
    /// What the radio was asked and told from the pick on.
    wire: Vec<String>,
}

/// An FM bird picked while the radio plays a voice memory for `plays_on` ms more, with every line that
/// starts with `mute` left unanswered for `mute_ms`. PTT, or Tune, is pressed until a press is taken, as
/// an operator does, and then held until it keys or is dropped.
fn pressed_behind_a_voice_memory(
    tune: bool,
    plays_on: u64,
    mute: Option<&'static str>,
    mute_ms: u64,
) -> Pressed {
    let mut s = Pass::new(FT991);
    s.pick(SO50_FM, FM);
    s.go(12);
    s.engine.lock().unwrap().set_tx_enabled(true);
    assert!(s.engine.lock().unwrap().request_voice_mem(1), "scene");
    s.live_for(Duration::from_millis(200));
    s.radio.lock().unwrap().fault = mute.map(|m| (m, Fault::Held, usize::MAX));
    let from = s.sent();
    s.pick_as_the_command(PO101, FM);
    let before = s.radio.lock().unwrap().keys.len();
    let (began, mut taken, mut shown) = (Instant::now(), None::<Instant>, false);
    while began.elapsed().as_secs() < 28 {
        {
            let mut r = s.radio.lock().unwrap();
            if began.elapsed().as_millis() >= plays_on.into() {
                r.sends_until = None;
            }
            if began.elapsed().as_millis() >= mute_ms.into() {
                r.fault = None;
            }
        }
        {
            let mut e = s.engine.lock().unwrap();
            // Pressed until it is taken, and then held: under a lock the engine says "not held", and
            // it is.
            if taken.is_none() {
                if tune {
                    e.set_tune(true);
                } else {
                    e.set_ptt(true);
                }
                let held = if tune { e.tuning() } else { e.manual_ptt() };
                taken = held.then(Instant::now);
            } else if !e.tx_enabled() {
                break;
            }
        }
        s.live_for(Duration::from_millis(20));
        {
            let e = s.engine.lock().unwrap();
            shown |= taken.is_some() && e.snapshot().radio.audio_error.is_some();
        }
        if s.radio.lock().unwrap().keys.len() > before {
            break;
        }
    }
    let after = taken.expect("scene: a press is taken").elapsed();
    let key = s.radio.lock().unwrap().keys.get(before).copied();
    s.live_for(Duration::from_millis(100));
    let e = s.engine.lock().unwrap();
    let said = e.snapshot().radio.audio_error;
    let wire = s.log.lock().unwrap()[from..].to_vec();
    Pressed {
        key,
        after,
        // A Tune whose key the radio leaves unanswered ends by itself, and transmit stays on.
        dropped: key.is_none()
            && e.held_presses().count() == 0
            && if e.tx_enabled() {
                tune && shown
            } else {
                said.is_some()
            },
        wire,
    }
}

/// ⛔ A KEY WAITS TEN SECONDS AT THE MOST, whatever it waits for one after the other: a voice memory still
/// playing, the word that the radio is keyed, and a radio that never answers one of the questions.
/// The press that was taken goes out within ten seconds, on the uplink, or never.
#[test]
fn a_key_behind_a_voice_memory_and_a_silent_radio_waits_ten_seconds_at_most() {
    let (keyed, dropped) = (Mutex::new(0), Mutex::new(0));
    std::thread::scope(|t| {
        for tune in [false, true] {
            for mute in ["w TX", "w ", "w OI", "t"] {
                for (plays_on, silent) in [0, 2_500, 4_500, 6_000]
                    .into_iter()
                    .flat_map(|p| [(p, 2_500), (p, u64::MAX)])
                {
                    let (keyed, dropped) = (&keyed, &dropped);
                    t.spawn(move || {
                        let what = format!(
                            "tune {tune}, {mute:?} silent, for {silent}, plays on {plays_on}"
                        );
                        let p = pressed_behind_a_voice_memory(tune, plays_on, Some(mute), silent);
                        let (key, after) = (p.key, p.after);
                        println!("{what}: {key:?} after {after:?}, dropped {}", p.dropped);
                        if let Some(on) = key {
                            // Left to the operator, the tone is said on the CAT line first.
                            assert_eq!(on, (PO101.1, 1413), "{what}");
                            assert!(after < Duration::from_millis(10_300), "{what}: {after:?}");
                            *keyed.lock().unwrap() += 1;
                        } else {
                            assert!(p.dropped, "{what}: neither keyed nor dropped and said");
                            *dropped.lock().unwrap() += 1;
                        }
                    });
                }
            }
        }
    });
    // Both ends are seen, or the scene shows nothing.
    let (keyed, dropped) = (*keyed.lock().unwrap(), *dropped.lock().unwrap());
    assert!(
        keyed >= 8 && dropped >= 4,
        "{keyed} keyed, {dropped} dropped"
    );
}

/// ⛔ EACH QUESTION THE LOOP ASKS THERE, LEFT UNANSWERED IN ITS TURN: for good, the press goes out within ten
/// seconds or never; for a while, it goes out within them, on the uplink and with its tone.
#[test]
fn whichever_question_is_left_unanswered_a_key_comes_in_ten_seconds_with_the_tone() {
    let right = Some((PO101.1, 1413));
    let clean = pressed_behind_a_voice_memory(false, 3_000, None, 0);
    assert_eq!(clean.key, right, "scene: {:?}", clean.wire);
    let mut asks: Vec<&'static str> = Vec::new();
    for line in clean.wire {
        // Small letters read (`stop_` lines apart), capitals set.
        if line.starts_with(|c: char| c.is_ascii_lowercase()) && !asks.contains(&line.as_str()) {
            asks.push(line.leak());
        }
    }
    for ask in ["f", "m", "t", "w TX;", "w IF;", "w OI;"] {
        assert!(asks.contains(&ask), "scene: {ask} is asked: {asks:?}");
    }
    std::thread::scope(|t| {
        for ask in asks {
            t.spawn(move || {
                let p = pressed_behind_a_voice_memory(false, 3_000, Some(ask), 2_500);
                assert_eq!(p.key, right, "{ask:?}, for a while: {:?}", p.wire);
                assert!(p.after < Duration::from_secs(10), "{ask:?}: {:?}", p.after);
            });
            t.spawn(move || {
                let p = pressed_behind_a_voice_memory(false, 5_500, Some(ask), u64::MAX);
                println!("{ask:?} for good: {:?} after {:?}", p.key, p.after);
                match p.key {
                    Some((hz, _)) => {
                        assert_eq!(hz, PO101.1, "{ask:?}");
                        assert!(
                            p.after < Duration::from_millis(10_300),
                            "{ask:?}: {:?}",
                            p.after
                        );
                    }
                    None => assert!(p.dropped, "{ask:?}: neither keyed nor dropped and said"),
                }
            });
        }
    });
}

/// ⛔ A press whose ten seconds are over never keys, though nothing keeps it back any more; the next one
/// has ten seconds of its own, also where it came so fast that the loop never saw the first let go.
#[test]
fn a_press_out_of_time_is_dropped_and_the_next_one_counts_afresh() {
    for by in ["ptt", "tune", "computer's microphone"] {
        for again in [false, true] {
            let what = format!("{by}, again {again}");
            let mut s = Pass::new(FT991);
            {
                let mut e = s.engine.lock().unwrap();
                let mut to = e.settings().clone();
                to.pc_mic = by == "computer's microphone";
                to.pc_mic_device = "plughw:CARD=Headset,DEV=0".into();
                e.apply_settings(to);
            }
            s.pick(PO101, FM);
            s.go(12);
            let tune = by == "tune";
            let press = |s: &Pass, on: bool| {
                let mut e = s.engine.lock().unwrap();
                if tune {
                    e.set_tune(on);
                } else {
                    e.set_ptt(on);
                }
            };
            s.engine.lock().unwrap().set_tx_enabled(true);
            press(&s, true);
            s.engine
                .lock()
                .unwrap()
                .age_held_presses_for_test(KEY_WAIT_MAX);
            if again {
                press(&s, false);
                press(&s, true);
            }
            for _ in 0..4 {
                s.backend
                    .queue_pc_mic(vec![0.5; PC_MIC.samples(100) as usize]);
                s.step();
            }
            let keys = s.radio.lock().unwrap().keys.clone();
            let e = s.engine.lock().unwrap();
            let said = e.snapshot().radio.audio_error.unwrap_or_default();
            if again {
                assert_eq!(keys, [(PO101.1, 1413)], "{what}: {said}");
            } else {
                assert_eq!(keys, [], "{what}");
                assert!(!e.tx_enabled(), "{what}: transmit is off");
                assert!(
                    said.starts_with(
                        "Not sent: the radio was not ready to transmit in 10 seconds."
                    ),
                    "{what}: {said}"
                );
            }
        }
    }
}

/// ⛔ The last question ahead of a key can itself take the press past its ten seconds: it is looked at
/// again after the answer, and does not key. In time, it does.
#[test]
fn a_press_that_runs_out_while_the_radio_is_asked_again_does_not_key() {
    use tempo_app::engine::KeyAsked;
    const LEFT: Duration = Duration::from_secs(3);
    for tune in [false, true] {
        for late in [false, true] {
            let what = format!("tune {tune}, late {late}");
            let mut s = Pass::new(FT991);
            s.pick(PO101, FM);
            s.go(12);
            s.engine.lock().unwrap().set_tx_enabled(true);
            s.radio.lock().unwrap().fault = Some(("F ", Fault::Held, 1));
            assert!(s.rig.set_freq(145_900_000).is_err(), "scene: unanswered");
            {
                let mut e = s.engine.lock().unwrap();
                if tune {
                    e.set_tune(true);
                } else {
                    e.set_ptt(true);
                }
                e.age_held_presses_for_test(KEY_WAIT_MAX - LEFT);
            }
            s.state.ptt_over_cat = true;
            s.state.count_the_key(&s.engine, 0.0);
            s.rig.asked_again_for_test = Some(Box::new(move || {
                if late {
                    std::thread::sleep(LEFT);
                }
            }));
            let asked = if tune { KeyAsked::Tune } else { KeyAsked::Ptt };
            let kept = s.state.ask_before_key(&s.engine, &mut s.rig, asked);
            assert!(s.rig.asked_again_for_test.is_none(), "scene: asked, {what}");
            assert_eq!(kept.is_err(), late, "{what}");
        }
    }
}

/// A press that a stop overtook never keys, so its ten seconds do not run either: transmit, on again
/// since, is not turned off for it, and the line goes on asking for a new press.
#[test]
fn a_press_a_stop_overtook_is_not_dropped_for_waiting() {
    let mut s = Pass::new(FT991);
    s.pick(PO101, FM);
    s.go(12);
    {
        let mut e = s.engine.lock().unwrap();
        e.set_tx_enabled(true);
        e.set_ptt(true);
        s.state.ptt_overtaken = Some(e.ptt_presses());
        e.age_held_presses_for_test(KEY_WAIT_MAX);
    }
    s.go(4);
    assert_eq!(s.radio.lock().unwrap().keys, []);
    let e = s.engine.lock().unwrap();
    let said = e.snapshot().radio.audio_error.unwrap_or_default();
    assert!(e.tx_enabled(), "{said}");
    assert!(said.contains("press it again"), "{said}");
}
