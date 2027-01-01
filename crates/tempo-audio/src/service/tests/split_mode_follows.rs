//! What VFO B is in when the radio is keyed in split. Nexus put VFO B in VFO A's mode at the SPLIT
//! press and never again: after a press on LSB the radio received in LSB and transmitted in USB. And
//! split off during an over. The rig here is a rigctld in front of a radio that keeps a frequency and
//! a mode in each VFO, its split and its key, and notes what each key went out on; the loop is the
//! real `RadioLoop::step`.
use super::*;

const DIAL: u64 = 14_236_000;
const UP_5: f64 = 14.241;

#[derive(Default)]
struct Radio {
    split: bool,
    /// Frequency and mode of VFO A, the receive one, and of VFO B.
    a: (u64, String),
    b: (u64, String),
    /// Keyed by Nexus, and at its own microphone.
    keyed: bool,
    mic: bool,
    /// How long it stays on the air after an unkey, ms, and until when it does.
    hang: f64,
    on_until: f64,
    /// Keyed in split the dial read answers VFO B, as an Icom does. Without it VFO A, as a Yaesu.
    reads_tx: bool,
    /// Hamlib's memory, ms: a read of the dial or of the PTT answers the one before it while that is
    /// younger, and a PTT written is remembered as read.
    memory: f64,
    memory_set: Vec<String>,
    remembered: (f64, u64),
    remembered_ptt: (f64, bool),
    now: f64,
    /// An `M` with this word is refused, and not taken.
    refuse_mode: &'static str,
    /// The next so many `X` are answered with these words (none: no answer at all), and not taken.
    bad_x: (usize, &'static str),
    /// What each key of Nexus's went out on.
    keys: Vec<(u64, String)>,
    /// What each CW word given to the radio's own keyer went out on.
    words: Vec<(u64, String)>,
    cw_stopped: bool,
    /// Every line but the reads.
    wire: Vec<String>,
}

const SET_CACHE: &str = "\\set_cache ";

impl Radio {
    fn on_air(&self) -> bool {
        self.keyed || self.mic || self.now < self.on_until
    }

    fn answer(&mut self, line: &str) -> String {
        let word = || line[2..].split_whitespace().next().unwrap().to_string();
        if ["S ", "I ", "F ", "T ", "M ", "X "]
            .iter()
            .any(|v| line.starts_with(v))
        {
            let air = if self.on_air() { " (keyed)" } else { "" };
            self.wire.push(format!("{line}{air}"));
        }
        match line {
            "f" => {
                if self.now - self.remembered.0 >= self.memory {
                    let tx = self.reads_tx && self.split && self.on_air();
                    self.remembered = (self.now, if tx { self.b.0 } else { self.a.0 });
                }
                return format!("{}\n", self.remembered.1);
            }
            _ if line.starts_with(SET_CACHE) => {
                self.memory = line[SET_CACHE.len()..].parse().unwrap();
                self.memory_set.push(line[SET_CACHE.len()..].into());
            }
            "s" => return format!("{}\nVFOB\n", u8::from(self.split)),
            "t" => {
                if self.now - self.remembered_ptt.0 >= self.memory {
                    self.remembered_ptt = (self.now, self.on_air());
                }
                return format!("{}\n", u8::from(self.remembered_ptt.1));
            }
            "T 0" => {
                if self.keyed {
                    self.on_until = self.now + self.hang;
                }
                self.keyed = false;
                self.remembered_ptt = (self.now, false);
            }
            _ if line.starts_with("T ") => {
                self.keyed = true;
                self.remembered_ptt = (self.now, true);
                let on = if self.split { &self.b } else { &self.a };
                self.keys.push(on.clone());
            }
            _ if line.starts_with("S ") => self.split = line.starts_with("S 1"),
            _ if line.starts_with("F ") => self.a.0 = word().parse().unwrap(),
            _ if line.starts_with("I ") => self.b.0 = word().parse().unwrap(),
            _ if line.starts_with("M ") && word() == self.refuse_mode => return "RPRT -1\n".into(),
            _ if line.starts_with("M ") => self.a.1 = word(),
            _ if line.starts_with("X ") && self.bad_x.0 > 0 => {
                self.bad_x.0 -= 1;
                return self.bad_x.1.into();
            }
            _ if line.starts_with("X ") => self.b.1 = word(),
            _ if line.starts_with("b ") => {
                let on = if self.split { self.b.0 } else { self.a.0 };
                self.words.push((on, line[2..].trim().into()));
            }
            "\\stop_morse" => self.cw_stopped = true,
            _ => {}
        }
        "RPRT 0\n".into()
    }
}

struct Scene {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    radio: Arc<Mutex<Radio>>,
    addr: String,
    now: f64,
}

impl Scene {
    /// Phone in USB on 14.236, transmit on, no split.
    fn new(knob: fn(&mut Radio)) -> Scene {
        Self::on(3073, knob)
    }

    /// [`Self::new`] on another radio than the IC-7300.
    fn on(model: u32, knob: fn(&mut Radio)) -> Scene {
        use std::io::{BufRead, BufReader, Write};
        let mut radio = Radio {
            a: (DIAL, "USB".into()),
            b: (14_150_000, "CW".into()),
            ..Radio::default()
        };
        knob(&mut radio);
        let radio = Arc::new(Mutex::new(radio));
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap().to_string();
        let served = radio.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { return };
                let mut out = stream.try_clone().unwrap();
                for line in BufReader::new(stream).lines() {
                    let Ok(line) = line else { break };
                    let reply = served.lock().unwrap().answer(line.trim());
                    if out.write_all(reply.as_bytes()).is_err() {
                        break;
                    }
                }
            }
        });
        let engine = engine_on(model);
        {
            let mut e = engine.lock().unwrap();
            let mut s = e.settings().clone();
            s.license_class = tempo_app::settings::LicenseClass::Extra;
            s.split_mode = tempo_app::settings::SplitMode::None;
            e.apply_settings(s);
            e.set_operating_mode("phone", false);
            e.set_frequency(14.236, "20m", "USB");
            e.set_tx_enabled(true);
        }
        let state = loop_state_for(&engine);
        let mut s = Scene {
            engine,
            state,
            backend: MockBackend::new(),
            rig: Rig::rigctld(&addr),
            radio,
            addr,
            now: 1_000.0,
        };
        s.run(20);
        s.clear();
        s
    }

    /// [`Self::new`] with the operator's split 5 kHz up.
    fn in_split(knob: fn(&mut Radio)) -> Scene {
        let mut s = Self::new(knob);
        s.press(|e| e.request_operator_split(Some(UP_5)).unwrap());
        assert_eq!(s.wire(), ["S 1 VFOB", "I 14241000", "X USB -1"], "premise");
        s.clear();
        s
    }

    /// `ticks` ticks, 100 ms of the loop's clock apart.
    fn run(&mut self, ticks: usize) {
        self.run_every(ticks, 100.0);
    }

    fn run_every(&mut self, ticks: usize, ms: f64) {
        let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
        let mut station = StationSinks::new();
        for _ in 0..ticks {
            self.now += ms;
            self.radio.lock().unwrap().now = self.now;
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
        }
    }

    /// A radio setting saved: CAT is opened again, to the same radio.
    fn reopen_cat(&mut self) {
        let addr = self.addr.clone();
        let mut opens = 0;
        {
            let mut e = self.engine.lock().unwrap();
            let mut set = e.settings().clone();
            set.baud = 19_200;
            e.apply_settings(set);
        }
        for _ in 0..20 {
            self.now += 100.0;
            self.radio.lock().unwrap().now = self.now;
            self.state
                .step(
                    &self.engine,
                    &mut self.backend,
                    &mut self.rig,
                    &no_sinks(),
                    self.now,
                    &mut mock_reopen_audio(),
                    &mut |_: &Transport, _: bool| {
                        opens += 1;
                        (Rig::rigctld(&addr), None, CatProbe::status(Some(true), ""))
                    },
                    &mut StationSinks::new(),
                )
                .unwrap();
        }
        assert_eq!(opens, 1, "premise, opened again once");
    }

    fn press(&mut self, f: impl FnOnce(&mut Engine)) {
        f(&mut self.engine.lock().unwrap());
        self.run(20);
    }

    fn mode(&mut self, mode: Option<&'static str>) {
        self.press(|e| e.request_sideband_override(mode));
    }

    /// The radio's own microphone keyed or let go of.
    fn mic(&mut self, on: bool) {
        self.radio.lock().unwrap().mic = on;
        self.run(20);
    }

    /// An over keyed at the radio's own microphone, or in Nexus, begun or ended.
    fn air(&mut self, own_mic: bool, on: bool) {
        if own_mic {
            self.mic(on);
        } else {
            self.press(|e| e.set_ptt(on));
        }
    }

    fn wire(&self) -> Vec<String> {
        self.radio.lock().unwrap().wire.clone()
    }

    fn clear(&self) {
        self.radio.lock().unwrap().wire.clear();
    }

    /// PTT in Nexus: what the radio goes on the air on.
    fn key(&mut self) -> (u64, String) {
        self.press(|e| e.set_ptt(true));
        let on = self.radio.lock().unwrap().keys.last().cloned();
        let on = on.unwrap_or_else(|| panic!("keyed: {:?}", self.wire()));
        self.press(|e| e.set_ptt(false));
        on
    }

    fn split(&self) -> Option<f64> {
        self.engine.lock().unwrap().split_tx_mhz()
    }
}

type Press = fn(&mut Engine);

/// ⛔ A MODE PICKED IN NEXUS WITH A SPLIT ON GOES TO VFO B AS WELL. It went to VFO A only: from USB to
/// LSB the radio received in LSB and the next PTT went out in USB, where nobody answered.
#[test]
fn a_mode_picked_with_a_split_on_goes_to_the_transmit_vfo_too() {
    for (mode, to_a) in [("LSB", "M LSB -1"), ("AM", "M AM 6000"), ("FM", "M FM -1")] {
        let mut s = Scene::in_split(|_| {});
        s.mode(Some(mode));
        let to_b = format!("X {mode} -1");
        assert_eq!(s.wire(), [to_a, "F 14236000", &to_b], "{mode}");
        assert_eq!(s.key(), (14_241_000, mode.into()));
        s.clear();
        s.mode(Some("USB"));
        assert_eq!(s.wire(), ["M USB -1", "F 14236000", "X USB -1"], "back");
        assert_eq!(s.key(), (14_241_000, "USB".into()));
        // Once: a step of the split sends no mode again.
        s.clear();
        s.press(|e| e.request_operator_split(Some(14.242)).unwrap());
        assert_eq!(s.wire(), ["S 1 VFOB", "I 14242000"]);
    }
}

/// The same for another screen entered with the dial left where it is.
#[test]
fn a_split_kept_onto_another_screen_transmits_in_that_screens_mode() {
    let screens: [(&str, Press); 3] = [
        ("cw", |e| e.set_operating_mode("cw", false)),
        ("rtty", |e| e.set_operating_mode("rtty", false)),
        ("keyboard", |e| e.set_operating_mode("keyboard", false)),
    ];
    for (screen, enter) in screens {
        let mut s = Scene::in_split(|_| {});
        s.press(enter);
        let (a, b) = {
            let r = s.radio.lock().unwrap();
            assert!(r.split, "{screen}: premise, the split stands");
            (r.a.1.clone(), r.b.1.clone())
        };
        assert_ne!(a, "USB", "{screen}: premise, another mode");
        assert_eq!(b, a, "{screen}: {:?}", s.wire());
    }
}

/// ⛔ …ALSO AFTER CAT WAS OPENED AGAIN WITH THE SPLIT ON (a late answer, a saved radio setting). The
/// new link knew nothing of VFO B's mode, so nothing was owed it: from CW to Phone the next PTT went
/// out in CW on VFO B.
#[test]
fn a_mode_picked_after_cat_was_opened_again_goes_to_the_transmit_vfo_too() {
    let mut s = Scene::in_split(|_| {});
    s.press(|e| e.set_operating_mode("cw", false));
    assert_eq!(s.radio.lock().unwrap().b.1, "CW", "premise");
    s.reopen_cat();
    assert!(s.radio.lock().unwrap().split, "premise, the split stands");
    s.clear();
    s.press(|e| e.set_operating_mode("phone", false));
    assert_eq!(s.key(), (14_241_000, "USB".into()), "{:?}", s.wire());
    // Once, as on any link.
    let to_b = s.wire().iter().filter(|l| l.starts_with("X ")).count();
    assert_eq!(to_b, 1, "{:?}", s.wire());
}

/// A picture sent in split goes out in DATA, the mode that takes the computer's sound, and VFO B goes
/// back to USB for the voice after it. In plain USB the radio sent its microphone instead.
#[test]
fn a_picture_sent_in_split_goes_out_in_the_data_mode() {
    let mut s = Scene::in_split(|_| {});
    s.press(|e| e.sstv_send(vec![0.1; 12_000], "test".into()).unwrap());
    s.run(20);
    let keys = s.radio.lock().unwrap().keys.clone();
    assert_eq!(keys, [(14_241_000, "PKTUSB".into())], "{:?}", s.wire());
    assert_eq!(s.key(), (14_241_000, "USB".into()));
}

/// CONTROL: what was right before is the same on the wire, line for line.
#[test]
fn the_roads_that_were_right_send_what_they_did() {
    let roads: [(&str, Press, &[&str]); 7] = [
        (
            "the same mode pressed again",
            |e| e.request_sideband_override(Some("USB")),
            &["M USB -1"],
        ),
        (
            "the dial moved",
            |e| e.set_frequency(14.237, "20m", "USB"),
            &["M USB -1", "F 14237000", "S 0 VFOA"],
        ),
        (
            "a spot on 40 m",
            |e| e.work_spot("phone", 7.180, "40m"),
            &["M LSB -1", "F 7180000", "S 0 VFOA"],
        ),
        (
            "a spot on 40 m, UP 5",
            |e| e.work_spot_split("phone", 7.180, "40m", Some(5.0)),
            &["M LSB -1", "F 7180000", "S 1 VFOB", "I 7185000", "X LSB -1"],
        ),
        (
            "a memory in LSB",
            |e| {
                e.set_frequency(14.250, "20m", "LSB");
                e.request_sideband_override(Some("LSB"));
            },
            &["M LSB -1", "F 14250000", "S 0 VFOA"],
        ),
        (
            "SPLIT off",
            |e| e.request_operator_split(None).unwrap(),
            &["S 0 VFOA"],
        ),
        (
            "a step of the split",
            |e| e.request_operator_split(Some(14.242)).unwrap(),
            &["S 1 VFOB", "I 14242000"],
        ),
    ];
    for (road, press, wire) in roads {
        let mut s = Scene::in_split(|_| {});
        s.press(press);
        assert_eq!(s.wire(), wire, "{road}");
    }
    // …and with no split nothing goes to VFO B.
    let mut s = Scene::new(|_| {});
    s.mode(Some("LSB"));
    assert_eq!(s.wire(), ["M LSB -1", "F 14236000"]);
}

/// ⛔ TWO MODES SET AT THE RADIO STAY: only another mode picked in Nexus changes VFO B's. The mode key
/// at the radio, its polls and the mode Nexus has already pressed again send nothing to VFO B.
#[test]
fn a_mode_given_to_either_vfo_at_the_radio_stays_until_one_is_picked_in_nexus() {
    let mut s = Scene::in_split(|_| {});
    s.radio.lock().unwrap().b.1 = "CW".into();
    s.run(30);
    s.mode(Some("USB"));
    assert_eq!(s.wire(), ["M USB -1"]);
    assert_eq!(s.key(), (14_241_000, "CW".into()));
    s.radio.lock().unwrap().a.1 = "LSB".into();
    s.clear();
    s.run(30);
    assert_eq!(s.wire(), [""; 0], "the radio's own mode key");
    s.mode(Some("LSB"));
    assert_eq!(s.key(), (14_241_000, "LSB".into()));
}

/// ⛔ NEVER INTO A KEYED RADIO: a mode picked during an over reaches VFO B after it, and ahead of the
/// next key.
#[test]
fn a_mode_picked_during_an_over_reaches_the_transmit_vfo_after_it() {
    for own_mic in [true, false] {
        let mut s = Scene::in_split(|_| {});
        s.air(own_mic, true);
        s.mode(Some("LSB"));
        let during = s.wire();
        assert!(!during.iter().any(|l| l.starts_with("X ")), "{during:?}");
        s.air(own_mic, false);
        let all = s.wire();
        assert!(all.iter().any(|l| l == "X LSB -1"), "{all:?}");
        assert_eq!(s.key(), (14_241_000, "LSB".into()));
    }
}

/// A mode the radio refuses for VFO A is not sent to VFO B.
#[test]
fn a_mode_vfo_a_refused_is_not_sent_to_vfo_b() {
    let mut s = Scene::in_split(|r| r.refuse_mode = "AM");
    s.mode(Some("AM"));
    let sent = s.wire();
    assert!(sent.iter().any(|l| l.starts_with("M AM")), "{sent:?}");
    assert!(!sent.iter().any(|l| l.starts_with("X ")), "{sent:?}");
    s.clear();
    s.mode(Some("LSB"));
    assert_eq!(s.wire(), ["M LSB -1", "F 14236000", "X LSB -1"]);
}

/// ⛔ SPLIT PRESSED OFF NEVER GOES INTO AN OVER: it moved the voice onto the receive frequency, in a
/// pile-up onto the DX. Keyed at the radio's own microphone and in Nexus, on a radio that reads its
/// transmit VFO while keyed and on one that does not.
#[test]
fn split_off_waits_for_the_end_of_the_over() {
    let radios: [fn(&mut Radio); 2] = [|r| r.reads_tx = true, |_| {}];
    for radio in radios {
        for own_mic in [true, false] {
            let mut s = Scene::in_split(radio);
            s.air(own_mic, true);
            s.clear();
            s.press(|e| e.request_operator_split(None).unwrap());
            assert_eq!(s.wire(), [""; 0], "nothing goes into the over");
            assert_eq!(s.split(), Some(UP_5), "the screen shows what is sent on");
            s.air(own_mic, false);
            let unkey: &[&str] = if own_mic { &[] } else { &["T 0 (keyed)"] };
            assert_eq!(s.wire(), [unkey, &["S 0 VFOA"]].concat());
            assert_eq!(s.split(), None);
            assert_eq!(s.key(), (DIAL, "USB".into()));
        }
    }
}

/// A radio that goes on answering "transmitting" keeps a SPLIT pressed off waiting. The way out is the
/// one the message names: the frequency the radio is on, picked again.
#[test]
fn a_split_off_behind_a_ptt_read_stuck_at_keyed_goes_with_a_pick_of_the_dial() {
    let mut s = Scene::in_split(|_| {});
    s.air(true, true);
    s.press(|e| e.request_operator_split(None).unwrap());
    assert_eq!(s.wire(), [""; 0], "premise: it waits");
    s.press(|e| e.set_frequency(14.236, "20m", "USB"));
    assert!(s.wire().iter().any(|l| l.starts_with("S 0")));
    assert_eq!(s.split(), None);
}

/// SPLIT pressed off and on again in one over: the split stands, and none goes off after it.
#[test]
fn split_off_and_on_again_during_an_over_leaves_the_split() {
    let mut s = Scene::in_split(|_| {});
    s.air(true, true);
    s.press(|e| e.request_operator_split(None).unwrap());
    s.press(|e| e.request_operator_split(Some(UP_5)).unwrap());
    s.air(true, false);
    let all = s.wire();
    assert!(!all.iter().any(|l| l.starts_with("S 0")), "{all:?}");
    assert_eq!(s.key(), (14_241_000, "USB".into()));
}

/// ⛔ NOTHING THAT ENDS AN OVER WAITS FOR THE SPLIT OFF: Stop TX (a high-SWR stop is that very call)
/// and letting go of PTT unkey the radio in the same tick with one waiting as without, and the split
/// goes off after.
#[test]
fn an_unkey_never_waits_for_a_split_off() {
    let ends: [(&str, Press); 2] = [("Stop TX", |e| e.halt_tx()), ("PTT", |e| e.set_ptt(false))];
    for (what, end) in ends {
        let took = [false, true].map(|waiting| {
            let mut s = Scene::in_split(|_| {});
            s.air(false, true);
            if waiting {
                s.press(|e| e.request_operator_split(None).unwrap());
            }
            assert!(s.radio.lock().unwrap().keyed, "{what}: premise");
            end(&mut s.engine.lock().unwrap());
            let mut ticks = 0;
            while s.radio.lock().unwrap().keyed {
                s.run(1);
                ticks += 1;
                assert!(ticks < 50, "{what}: {:?}", s.wire());
            }
            s.run(20);
            assert_eq!(s.radio.lock().unwrap().split, !waiting, "{what}");
            ticks
        });
        assert_eq!(took[0], took[1], "{what}: ticks to the unkey");
    }
}

const CQ: &str = "CQ CQ CQ DE W9XYZ W9XYZ K";

/// A CW message under way on the CW screen, in split 5 kHz up of 14.025, its first word sent.
fn in_a_cw_message() -> Scene {
    let mut s = Scene::new(|_| {});
    s.press(|e| {
        e.set_operating_mode("cw", false);
        e.set_frequency(14.025, "20m", "CW");
        e.set_tx_enabled(true);
    });
    s.press(|e| e.request_operator_split(Some(14.030)).unwrap());
    s.clear();
    s.engine.lock().unwrap().send_cw(CQ);
    s.run(5);
    assert_eq!(s.radio.lock().unwrap().words.len(), 1, "premise");
    s
}

/// ⛔ A CW MESSAGE IS ONE OVER, the gaps between its words included: SPLIT pressed off in it held back
/// the next word, went to the radio in the gap that made, and the rest was sent on the DX. Every word
/// goes out on the split, at the time it would have, and the split goes off after the last.
#[test]
fn split_off_in_a_cw_message_waits_for_its_last_word() {
    let sent_at = [false, true].map(|off| {
        let mut s = in_a_cw_message();
        if off {
            s.press(|e| e.request_operator_split(None).unwrap());
        }
        let (began, mut at) = (s.now, vec![]);
        for _ in 0..400 {
            s.run(1);
            let r = s.radio.lock().unwrap();
            if r.words.len() > at.len() {
                assert!(r.split, "the split went off ahead of {:?}", r.words.last());
                at.resize(
                    r.words.len(),
                    s.now - began + if off { 2_000.0 } else { 0.0 },
                );
            }
        }
        let words = s.radio.lock().unwrap().words.clone();
        let want: Vec<_> = CQ.split(' ').map(|w| (14_030_000, w.to_string())).collect();
        assert_eq!(words, want, "off {off}");
        assert_eq!(s.split(), (!off).then_some(14.030));
        assert_eq!(s.wire(), if off { vec!["S 0 VFOA"] } else { vec![] });
        at[2..].to_vec()
    });
    assert_eq!(sent_at[0], sent_at[1], "no word waits for the split off");
}

/// Stop TX (Esc is the same call) ends a CW message with a SPLIT off waiting as fast as without one,
/// and nothing of it follows. SPLIT pressed on again leaves the split, for the message and after it.
#[test]
fn a_cw_message_with_a_split_off_waiting_stops_and_takes_split_on_again() {
    let took = [false, true].map(|off| {
        let mut s = in_a_cw_message();
        if off {
            s.engine
                .lock()
                .unwrap()
                .request_operator_split(None)
                .unwrap();
        }
        s.run(3);
        let words = s.radio.lock().unwrap().words.len();
        s.radio.lock().unwrap().cw_stopped = false;
        s.engine.lock().unwrap().halt_tx();
        let mut ticks = 0;
        while !s.radio.lock().unwrap().cw_stopped {
            s.run(1);
            ticks += 1;
            assert!(ticks < 50, "{:?}", s.wire());
        }
        s.run(100);
        assert_eq!(
            s.radio.lock().unwrap().words.len(),
            words,
            "nothing follows"
        );
        assert_eq!(s.radio.lock().unwrap().split, !off);
        ticks
    });
    assert_eq!(took[0], took[1], "ticks to the stop");

    let mut s = in_a_cw_message();
    s.press(|e| e.request_operator_split(None).unwrap());
    s.press(|e| e.request_operator_split(Some(14.030)).unwrap());
    s.run(400);
    assert!(
        !s.wire().iter().any(|l| l.starts_with("S 0")),
        "{:?}",
        s.wire()
    );
    let words = s.radio.lock().unwrap().words.clone();
    assert_eq!(words.len(), 7);
    assert!(words.iter().all(|w| w.0 == 14_030_000), "{words:?}");
}

fn cat_line(s: &Scene) -> String {
    s.engine.lock().unwrap().cat_detail().to_string()
}

/// ⛔ ONE MISSED ANSWER DOES NOT LEAVE THE OLD SIDEBAND: the radio refuses the mode for VFO B once, or
/// does not answer it, and the next over goes out in the mode picked, PTT pressed with it too.
#[test]
fn a_mode_vfo_b_missed_once_is_sent_again_ahead_of_the_next_over() {
    for answer in ["RPRT -9\n", ""] {
        for ptt_with_it in [false, true] {
            let mut s = Scene::in_split(|_| {});
            s.radio.lock().unwrap().bad_x = (1, answer);
            if ptt_with_it {
                s.press(|e| {
                    e.request_sideband_override(Some("LSB"));
                    e.set_ptt(true);
                });
                s.press(|e| e.set_ptt(false));
            } else {
                s.mode(Some("LSB"));
                s.key();
            }
            let keys = s.radio.lock().unwrap().keys.clone();
            let what = format!("{answer:?}, PTT with it {ptt_with_it}: {:?}", s.wire());
            assert_eq!(keys, [(14_241_000, "LSB".to_string())], "{what}");
            assert!(!cat_line(&s).contains("by hand"), "{}", cat_line(&s));
        }
    }
}

/// A radio that refuses the mode for VFO B every time is asked twice, no more, and the CAT line says
/// what to do in place of "rig set to LSB". A step of the split asks again and says so too; another
/// mode picked is still followed, once the radio takes it.
#[test]
fn a_mode_vfo_b_never_takes_is_said_and_not_asked_without_end() {
    let asked = |s: &Scene| s.wire().iter().filter(|l| l.starts_with("X ")).count();
    let by_hand = "the TX mode was not set — put VFO B in LSB by hand";
    for answer in ["RPRT -9\n", ""] {
        let mut s = Scene::in_split(|_| {});
        s.radio.lock().unwrap().bad_x = (99, answer);
        s.mode(Some("LSB"));
        s.run(200);
        assert_eq!(asked(&s), 2, "{answer:?}: {:?}", s.wire());
        assert_eq!(cat_line(&s), by_hand, "{answer:?}");
        s.clear();
        s.press(|e| e.request_operator_split(Some(14.242)).unwrap());
        assert_eq!(asked(&s), 2, "{answer:?}: {:?}", s.wire());
        assert_eq!(cat_line(&s), by_hand, "{answer:?}, a step of the split");
        s.radio.lock().unwrap().bad_x.0 = 0;
        s.mode(Some("AM"));
        assert_eq!(s.key(), (14_242_000, "AM".into()), "{answer:?}");
    }
}

/// An Icom behind a rigctld of today: it gives its transmit dial while it sends in split, also in the
/// moment between the unkey and the end of its transmission, and Hamlib repeats a dial for a second.
fn icom(r: &mut Radio) {
    r.reads_tx = true;
    r.hang = 300.0;
    r.memory = 1_000.0;
}

/// ⛔ A SPLIT STANDS AFTER AN OVER THOUGH HAMLIB REMEMBERS. The transmit dial read with the PTT's "off"
/// of a moment before or after was a turned knob: the split went off and the next call out on the
/// receive dial. Hamlib's memory is off while the split stands, and given back after it.
#[test]
fn an_icoms_split_stands_after_an_over_though_hamlib_remembers() {
    for own_mic in [false, true] {
        let mut s = Scene::in_split(icom);
        // Overs of many lengths on the loop's own 20 ms, so that they meet the polls everywhere.
        for over in 0..30 {
            for (on, ticks) in [(true, 20 + 7 * over), (false, 150 + 3 * over)] {
                if own_mic {
                    s.radio.lock().unwrap().mic = on;
                } else {
                    s.engine.lock().unwrap().set_ptt(on);
                }
                s.run_every(ticks, 20.0);
            }
            assert_eq!(s.split(), Some(UP_5), "own mic {own_mic}, over {over}");
        }
        assert!(s.radio.lock().unwrap().split, "own mic {own_mic}");
        let set = |s: &Scene| s.radio.lock().unwrap().memory_set.clone();
        assert_eq!(set(&s), ["0"], "once, not every read");
        s.press(|e| e.request_operator_split(None).unwrap());
        assert_eq!(set(&s), ["0", "1000"]);
        let dial = s.engine.lock().unwrap().snapshot().radio.dial_mhz;
        assert_eq!((dial * 1e6).round() as u64, DIAL);
    }
}

/// CAT opened again with the split on meets a Hamlib that remembers.
#[test]
fn hamlibs_memory_goes_off_again_when_cat_is_opened_again_in_split() {
    let mut s = Scene::in_split(icom);
    s.radio.lock().unwrap().memory = 1_000.0;
    s.radio.lock().unwrap().memory_set.clear();
    s.reopen_cat();
    assert_eq!(s.radio.lock().unwrap().memory_set, ["0"]);
    s.air(true, true);
    s.air(true, false);
    assert_eq!(s.split(), Some(UP_5));
}

/// Without a split nothing is sent, and never to a radio that is no Icom: an FT over would start later.
/// An Icom taken over from another radio gets the memory back that a split may have left off.
#[test]
fn hamlibs_memory_is_left_alone_without_a_split_and_on_other_radios() {
    let mut s = Scene::new(icom);
    s.air(false, true);
    s.air(false, false);
    assert!(s.radio.lock().unwrap().memory_set.is_empty());
    s.state.reset_for_handoff();
    s.run(20);
    assert_eq!(s.radio.lock().unwrap().memory_set, ["1000"]);
    let mut s = Scene::on(1042, |r| r.memory = 1_000.0);
    s.press(|e| e.request_operator_split(Some(UP_5)).unwrap());
    s.air(false, true);
    s.air(false, false);
    assert_eq!(s.split(), Some(UP_5), "premise");
    s.state.reset_for_handoff();
    s.run(20);
    assert!(s.radio.lock().unwrap().memory_set.is_empty());
}
