//! A key pressed while the operator turns the radio's tuning knob, through Hamlib's own `rigctld`.
//!
//! An Icom sends its dial by itself while the knob turns. `\send_raw` takes the first bytes that come for
//! the answer, so the dial can be read in the answer's place. The answer behind it was then left in
//! Hamlib's buffer and taken for the answer to the key: Nexus said the key had failed while the radio was
//! keyed. The radios Nexus asks raw are the IC-7600 and IC-7800 (`25 00`) and the IC-746PRO (`1A 06`).
//!
//! The fake radio is a TCP listener: Hamlib opens a serial rig's `-r host:port` as a network port. Its bytes
//! come one behind the other at the port's speed, as on a CI-V line, with or without the echo of a one-wire
//! cable.
//!
//! Skips without a `rigctld`, audibly, and never on GitHub Actions (`common::require_daemon`).
//! `NEXUS_RIGCTLD=/path/to/rigctld` picks the binary.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tempo_app::dualrx::ReceiverId;
use tempo_app::test_ports::launch_port;
use tempo_audio::civ::frame::{bcd_to_freq, freq_to_bcd};
use tempo_audio::rig::Rig;

mod common;

/// A radio Nexus asks something raw.
#[derive(Clone, Copy, Debug)]
struct Model {
    name: &'static str,
    hamlib: u32,
    addr: u8,
}
const IC7600: Model = Model {
    name: "IC-7600",
    hamlib: 3063,
    addr: 0x7a,
};
const IC7800: Model = Model {
    name: "IC-7800",
    hamlib: 3056,
    addr: 0x6a,
};
const IC746PRO: Model = Model {
    name: "IC-746PRO",
    hamlib: 3046,
    addr: 0x66,
};

/// The CI-V line: what it does to the frames on it.
#[derive(Clone, Copy, Debug)]
struct Line {
    /// A one-wire cable: each frame Nexus sends comes back first.
    echoes: bool,
    /// Time of one byte: 520 us at 19200 baud, 2080 at 4800; 0 = each frame in one piece.
    byte_us: u64,
}

struct Radio {
    dial: u64,
    mode: u8,
    data: bool,
    keyed: bool,
    /// The next answer to a raw question comes behind this many frames of the turned knob.
    turned: u32,
    /// The knob turns all the time, a frame every so many ms (0 = not).
    spin_ms: u64,
    /// The radio refuses a key / does it and gives no answer.
    refuse_key: bool,
    mute_key: bool,
    /// Every frame received, from the command byte to the last data byte.
    heard: Vec<Vec<u8>>,
    /// Hamlib opened the port.
    opened: u32,
}

impl Radio {
    fn answer(&mut self, body: &[u8]) -> Option<Vec<u8>> {
        self.heard.push(body.to_vec());
        let with = |head: &[u8], hz: u64| [head, &freq_to_bcd(hz)[..]].concat();
        Some(match body {
            [0x1c, 0x00] => vec![0x1c, 0x00, u8::from(self.keyed)],
            [0x1c, 0x00, 1] if self.refuse_key => vec![0xfa],
            [0x1c, 0x00, on] => {
                self.keyed = *on == 1;
                if self.mute_key && self.keyed {
                    return None;
                }
                vec![0xfb]
            }
            [0x1a, 0x06, on @ (0 | 1)] => {
                self.data = *on == 1;
                vec![0xfb]
            }
            [0x03] => with(body, self.dial),
            [0x04] => vec![0x04, self.mode, 0x01],
            [0x05, hz @ ..] if hz.len() == 5 => {
                self.dial = bcd_to_freq(hz);
                vec![0xfb]
            }
            [0x06, mode, ..] => {
                self.mode = *mode;
                self.data = false;
                vec![0xfb]
            }
            [0x25, 0 | 1] => with(body, self.dial),
            [0x26, other @ (0 | 1)] => vec![0x26, *other, self.mode, 0, 1],
            [0x0f] => vec![0x0f, 0x00],
            [0x07, 0xd2] => vec![0x07, 0xd2, 0x00],
            [0x07, ..] | [0x0f, ..] => vec![0xfb],
            _ => vec![0xfa],
        })
    }
}

/// The line's one sender: byte behind byte at its speed, in the order they were handed over.
fn paced(mut conn: TcpStream, byte_us: u64) -> Sender<Vec<u8>> {
    let _ = conn.set_nodelay(true);
    let (tx, rx) = channel::<Vec<u8>>();
    std::thread::spawn(move || {
        let mut free = Instant::now();
        while let Ok(bytes) = rx.recv() {
            free = free.max(Instant::now());
            for piece in bytes.chunks(if byte_us == 0 { bytes.len() } else { 1 }) {
                free += Duration::from_micros(byte_us);
                std::thread::sleep(free.saturating_duration_since(Instant::now()));
                if conn.write_all(piece).is_err() {
                    return;
                }
            }
        }
    });
    tx
}

fn fake_radio(listener: TcpListener, model: Model, line: Line) -> Arc<Mutex<Radio>> {
    let radio = Arc::new(Mutex::new(Radio {
        dial: 14_074_000,
        mode: 0x01,
        data: false,
        keyed: false,
        turned: 0,
        spin_ms: 0,
        refuse_key: false,
        mute_key: false,
        heard: Vec::new(),
        opened: 0,
    }));
    let shared = Arc::clone(&radio);
    let addr = model.addr;
    let own_dial = move |r: &mut Radio| {
        r.dial += 10;
        [
            &[0xfe, 0xfe, 0x00, addr, 0x00],
            &freq_to_bcd(r.dial)[..],
            &[0xfd],
        ]
        .concat()
    };
    std::thread::spawn(move || {
        for conn in listener.incoming() {
            let Ok(mut conn) = conn else { break };
            shared.lock().unwrap().opened += 1;
            let out = paced(conn.try_clone().unwrap(), line.byte_us);
            let (knob, turning) = (out.clone(), Arc::clone(&shared));
            std::thread::spawn(move || loop {
                let ms = turning.lock().unwrap().spin_ms;
                if ms > 0 {
                    let frame = own_dial(&mut turning.lock().unwrap());
                    if knob.send(frame).is_err() {
                        return;
                    }
                }
                std::thread::sleep(Duration::from_millis(ms.max(5)));
            });
            let (mut buf, mut chunk) = (Vec::new(), [0u8; 256]);
            while let Ok(n @ 1..) = conn.read(&mut chunk) {
                buf.extend_from_slice(&chunk[..n]);
                while let Some(end) = buf.iter().position(|&b| b == 0xfd) {
                    let frame: Vec<u8> = buf.drain(..=end).collect();
                    if line.echoes {
                        let _ = out.send(frame.clone());
                    }
                    let Some(at) = frame.windows(2).position(|w| w == [0xfe, 0xfe]) else {
                        continue;
                    };
                    let frame = &frame[at..];
                    if frame.len() < 6 || frame[2] != addr {
                        continue;
                    }
                    let body = &frame[4..frame.len() - 1];
                    let mut r = shared.lock().unwrap();
                    if matches!(body, [0x25, 0x00] | [0x1a, 0x06, _]) {
                        for _ in 0..std::mem::take(&mut r.turned) {
                            let _ = out.send(own_dial(&mut r));
                        }
                    }
                    let answer = r.answer(body);
                    drop(r);
                    std::thread::sleep(Duration::from_millis(2));
                    if let Some(answer) = answer {
                        let whole = [&[0xfe, 0xfe, frame[3], addr], &answer[..], &[0xfd]].concat();
                        let _ = out.send(whole);
                    }
                }
            }
        }
    });
    radio
}

struct Daemon(Child, String);
impl Drop for Daemon {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
impl Daemon {
    /// A new CAT connection to it, as Nexus makes one, its dial read once. `None` = no dial in 15 s.
    fn connect(&self, model: Model) -> Option<Rig> {
        let mut rig = Rig::rigctld(&self.1);
        rig.set_hamlib_model(model.hamlib);
        rig.set_civ_data_flag((model.hamlib == IC746PRO.hamlib).then_some(model.addr));
        let ready = Instant::now() + Duration::from_secs(15);
        while rig.read_freq().is_err() {
            if Instant::now() > ready {
                return None;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        if model.hamlib == IC746PRO.hamlib {
            // The mode was set before, and with it the length of an answer on this cable found out.
            let set = (0..4).any(|_| rig.set_mode("PKTUSB", -1).is_ok());
            assert!(set, "control: the mode, knob at rest");
        }
        Some(rig)
    }
}

/// A real `rigctld` for `model` on the fake radio. `None` = no daemon.
fn station(model: Model, line: Line) -> Option<(Daemon, Arc<Mutex<Radio>>)> {
    let bin = common::require_daemon("rigctld", "NEXUS_RIGCTLD")?;
    // Hamlib 4.5 opens an Icom at `host:port` over UDP.
    let version = Command::new(&bin).arg("--version").output().unwrap().stdout;
    if String::from_utf8_lossy(&version).contains("Hamlib 4.5.") {
        eprintln!("rigctld_turned_knob: Hamlib 4.5 opens an Icom's network port over UDP, not run");
        return None;
    }
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let radio_addr = listener.local_addr().unwrap().to_string();
    let radio = fake_radio(listener, model, line);
    let port = launch_port();
    let daemon = Command::new(&bin)
        .args(["-m", &model.hamlib.to_string(), "-r", &radio_addr])
        .args(["-T", "127.0.0.1", "-t", &port.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn rigctld");
    Some((Daemon(daemon, format!("127.0.0.1:{port}")), radio))
}

/// What Nexus asks this radio raw, on the road that asks it: the receive poll of a radio with two
/// receivers, or the mode Call CQ writes ahead of its key.
fn asks_raw(rig: &mut Rig, model: Model) {
    if model.hamlib == IC746PRO.hamlib {
        let _ = rig.set_mode("PKTUSB", -1);
    } else {
        let _ = rig.read_receiver_within(ReceiverId::Sub, 500);
    }
}

/// `tries` keys, each right behind a raw question asked while the knob turned: how each went.
struct Keys {
    failed: Vec<String>,
    keyed_all_the_same: u32,
    longest: Duration,
    opened: u32,
    lost_the_radio: bool,
    /// It lost the radio because its process has ended.
    died: Option<ExitStatus>,
}

/// `reads`: what Nexus polls between the question and the key. `raw` false = no such question.
fn keys(
    model: Model,
    line: Line,
    turned: u32,
    spin_ms: u64,
    reads: u32,
    raw: bool,
    tries: u32,
) -> Option<Keys> {
    let (mut daemon, radio) = station(model, line)?;
    let mut out = Keys {
        failed: Vec::new(),
        keyed_all_the_same: 0,
        longest: Duration::ZERO,
        opened: 0,
        lost_the_radio: false,
        died: None,
    };
    daemon
        .connect(model)
        .expect("control: the dial through rigctld");
    for n in 0..tries {
        // A new connection each time: the question to these radios ends with its first answer.
        let Some(mut rig) = daemon.connect(model) else {
            out.lost_the_radio = true;
            out.died = daemon.0.try_wait().unwrap();
            break;
        };
        let opened = radio.lock().unwrap().opened;
        {
            let mut r = radio.lock().unwrap();
            (r.turned, r.spin_ms) = (turned, spin_ms);
        }
        if raw {
            asks_raw(&mut rig, model);
        }
        for _ in 0..reads {
            let _ = (rig.read_freq(), rig.read_mode());
        }
        let began = Instant::now();
        let key = rig.ptt(true);
        out.longest = out.longest.max(began.elapsed());
        // An answer that was not the key's own can come before the radio has keyed.
        let since = Instant::now();
        while !radio.lock().unwrap().keyed && since.elapsed() < Duration::from_millis(300) {
            std::thread::sleep(Duration::from_millis(1));
        }
        let keyed = radio.lock().unwrap().keyed;
        match key {
            Err(e) => {
                out.keyed_all_the_same += u32::from(keyed);
                out.failed.push(format!("{n} key: {e}"));
            }
            Ok(()) if !keyed => out.failed.push(format!("{n} key: said keyed and is not")),
            Ok(()) => {}
        }
        if let Err(e) = rig.ptt(false) {
            out.failed.push(format!("{n} unkey: {e}"));
        }
        radio.lock().unwrap().spin_ms = 0;
        for _ in 0..20 {
            if rig.ptt(false).is_ok() && !radio.lock().unwrap().keyed {
                break;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        assert!(!radio.lock().unwrap().keyed, "{model:?}: left keyed");
        out.opened += radio.lock().unwrap().opened - opened;
    }
    Some(out)
}

/// How often a case may start. On a busy computer rigctld 4.7.1 can abort as a connection ends, knob at
/// rest or not ("libgcc_s.so.1 must be installed for pthread_exit to work"), likely because its
/// `handle_socket` closes the socket's number three times and shuts another thread's file. Measured at a
/// load of 38 to 50: 16 of 72 runs of the three tests below.
const STARTS: u32 = 3;

/// ⭐ A KEY PRESSED AS THE KNOB TURNS IS CONFIRMED, at once and with rigctld's port to the radio left
/// open, on a cable that echoes and on one that does not: with the knob at rest, and with one or two
/// frames of its dial ahead of the answer.
///
/// NOT PROMISED: a knob that turns without a stop. A frame on its way as rigctld drops what has come
/// is cut in two, and can still spoil the next command (the measurement below).
///
/// A case whose rigctld died between two keys starts over ([`STARTS`]). What a living one answered, or
/// did not, is never asked again.
fn a_turned_knob_costs_no_key(model: Model) {
    for echoes in [false, true] {
        for turned in [0, 1, 2] {
            // Whole frames, so that a busy computer does not stretch them past the wait.
            let line = Line { echoes, byte_us: 0 };
            let case = format!("{}, echo {echoes}, {turned} frames", model.name);
            for start in 1..=STARTS {
                let Some(k) = keys(model, line, turned, 0, 0, true, 3) else {
                    return;
                };
                assert!(k.failed.is_empty(), "{case}: {:?}", k.failed);
                assert_eq!(k.opened, 0, "{case}: rigctld opened the port anew");
                if let Some(how) = k.died.filter(|_| start < STARTS) {
                    // To the real stderr: libtest keeps back what a passing test prints.
                    let _ = writeln!(
                        std::io::stderr(),
                        "rigctld_turned_knob: {case}: rigctld died ({how}), start {start} of {STARTS}: starting over"
                    );
                    continue;
                }
                assert!(!k.lost_the_radio, "{case}: rigctld lost the radio");
                break;
            }
        }
    }
}

#[test]
fn a_turned_knob_costs_no_key_on_an_ic7600() {
    a_turned_knob_costs_no_key(IC7600);
}

#[test]
fn a_turned_knob_costs_no_key_on_an_ic7800() {
    a_turned_knob_costs_no_key(IC7800);
}

#[test]
fn a_turned_knob_costs_no_key_on_an_ic746pro() {
    a_turned_knob_costs_no_key(IC746PRO);
}

/// CONTROL, behind the same question under a turned knob: a radio that refuses the key, and one that
/// keys and says nothing, are still a key that failed, and the release still reaches the radio.
#[test]
fn a_refused_key_and_one_without_an_answer_still_fail_and_are_released() {
    for model in [IC7600, IC746PRO] {
        for mute in [false, true] {
            let line = Line {
                echoes: false,
                byte_us: 520,
            };
            let Some((daemon, radio)) = station(model, line) else {
                return;
            };
            let mut rig = daemon.connect(model).expect("the dial through rigctld");
            {
                let mut r = radio.lock().unwrap();
                (r.turned, r.refuse_key, r.mute_key) = (1, !mute, mute);
            }
            asks_raw(&mut rig, model);
            assert!(rig.ptt(true).is_err(), "{model:?}, no answer {mute}");
            assert_eq!(radio.lock().unwrap().keyed, mute, "{model:?}: premise");
            radio.lock().unwrap().mute_key = false;
            let until = Instant::now() + Duration::from_secs(15);
            while rig.ptt(false).is_err() || radio.lock().unwrap().keyed {
                assert!(Instant::now() < until, "{model:?}: never released");
                std::thread::sleep(Duration::from_millis(100));
            }
            let r = radio.lock().unwrap();
            assert!(r.heard.contains(&vec![0x1c, 0x00, 0x00]), "{model:?}");
        }
    }
}

/// How often, for the record: `--ignored --nocapture`.
#[test]
#[ignore = "a measurement, not a check"]
fn how_often_a_key_is_said_to_have_failed() {
    let tries = std::env::var("NEXUS_KNOB_TRIES").map_or(10, |n| n.parse().unwrap());
    let only = std::env::var("NEXUS_KNOB_ONLY").unwrap_or_default();
    for model in [IC746PRO, IC7600, IC7800] {
        for echoes in [false, true] {
            for byte_us in [90, 520, 2080] {
                if model.hamlib == IC7800.hamlib && byte_us != 520 {
                    continue;
                }
                for (turned, spin_ms, reads, raw) in [
                    (0, 20, 0, false),
                    (0, 0, 0, true),
                    (1, 0, 0, true),
                    (1, 0, 3, true),
                    (2, 0, 0, true),
                    (0, 20, 0, true),
                    (0, 60, 0, true),
                ] {
                    let line = Line { echoes, byte_us };
                    let case = format!(
                        "{} echo {echoes} byte {byte_us} us, raw {raw} turned {turned} spin {spin_ms} reads {reads}:",
                        model.name
                    );
                    if !only.split('+').all(|word| case.contains(word)) {
                        continue;
                    }
                    let Some(k) = keys(model, line, turned, spin_ms, reads, raw, tries) else {
                        return;
                    };
                    println!(
                        "{case} failed {} (keyed {}) longest key {:?} reopened {}{} {:?}",
                        k.failed.len(),
                        k.keyed_all_the_same,
                        k.longest,
                        k.opened,
                        if k.lost_the_radio {
                            " LOST THE RADIO"
                        } else {
                            ""
                        },
                        k.failed.first(),
                    );
                }
            }
        }
    }
}
