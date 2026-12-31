//! Where would the radio transmit, is it keyed, where is its dial: asked of an IC-9700 through Hamlib's
//! own `rigctld`, raw, past the note Hamlib answers from.
//!
//! The fake radio is a TCP listener: Hamlib opens a serial rig's `-r host:port` as a network port. It has
//! two VFOs, SPLIT and `1C 03`, and can send its dial by itself ahead of an answer, as a real one does
//! while its knob turns, give each frame back, refuse, or stay silent.
//!
//! Skips without a `rigctld`, audibly, and never on GitHub Actions (`common::require_daemon`).
//! `NEXUS_RIGCTLD=/path/to/rigctld` picks the binary.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tempo_app::test_ports::launch_port;
use tempo_audio::civ::frame::{bcd_to_freq, freq_to_bcd};
use tempo_audio::rig::Rig;

mod common;

/// The IC-9700's CI-V address and Hamlib model.
const ADDR: u8 = 0xA2;
const IC9700: u32 = 3081;

struct Radio {
    dials: [u64; 2],
    selected: usize,
    split: bool,
    keyed: bool,
    /// The next answer to a question comes behind the radio's own dial.
    turning: bool,
    echoes: bool,
    /// …in one piece with the answer, not ahead of it.
    together: bool,
    /// `1C 03` is refused / not answered.
    refuses: bool,
    silent: bool,
    /// Every frame received, from the command byte to the last data byte.
    heard: Vec<Vec<u8>>,
}

impl Radio {
    fn tx_hz(&self) -> u64 {
        self.dials[self.selected ^ usize::from(self.split)]
    }

    fn answer(&mut self, body: &[u8]) -> Option<Vec<u8>> {
        self.heard.push(body.to_vec());
        let with = |head: &[u8], hz: u64| [head, &freq_to_bcd(hz)[..]].concat();
        Some(match body {
            [0x1c, 0x03] if self.silent => return None,
            [0x1c, 0x03] if self.refuses => vec![0xfa],
            [0x1c, 0x03] => with(body, self.tx_hz()),
            [0x1c, 0x00] => vec![0x1c, 0x00, u8::from(self.keyed)],
            [0x1c, 0x00, on] => {
                self.keyed = *on == 1;
                vec![0xfb]
            }
            [0x03] => with(body, self.dials[self.selected]),
            [0x04] => vec![0x04, 0x01, 0x01],
            [0x05, hz @ ..] if hz.len() == 5 => {
                self.dials[self.selected] = bcd_to_freq(hz);
                vec![0xfb]
            }
            [0x25, other @ (0 | 1)] => with(body, self.dials[self.selected ^ usize::from(*other)]),
            [0x25, other @ (0 | 1), hz @ ..] if hz.len() == 5 => {
                self.dials[self.selected ^ usize::from(*other)] = bcd_to_freq(hz);
                vec![0xfb]
            }
            [0x26, other @ (0 | 1)] => vec![0x26, *other, 1, 1, 1],
            [0x07, vfo @ (0 | 1)] => {
                self.selected = usize::from(*vfo);
                vec![0xfb]
            }
            [0x07, 0xd2] => vec![0x07, 0xd2, 0x00],
            [0x0f] => vec![0x0f, u8::from(self.split)],
            [0x0f, on @ (0 | 1)] => {
                self.split = *on == 1;
                vec![0xfb]
            }
            [0x16, what] => vec![0x16, *what, 0x00],
            [0x19, ..] => vec![0x19, 0x00, ADDR],
            [0x07, ..] | [0x06, ..] | [0x26, ..] | [0x16, ..] => vec![0xfb],
            _ => vec![0xfa],
        })
    }
}

fn fake_ic9700(listener: TcpListener) -> Arc<Mutex<Radio>> {
    let radio = Arc::new(Mutex::new(Radio {
        dials: [1_296_100_000, 1_296_200_000],
        selected: 0,
        split: false,
        keyed: false,
        turning: false,
        echoes: false,
        together: false,
        refuses: false,
        silent: false,
        heard: Vec::new(),
    }));
    let shared = Arc::clone(&radio);
    std::thread::spawn(move || {
        for conn in listener.incoming() {
            let Ok(mut conn) = conn else { break };
            let (mut buf, mut chunk) = (Vec::new(), [0u8; 256]);
            while let Ok(n @ 1..) = conn.read(&mut chunk) {
                buf.extend_from_slice(&chunk[..n]);
                while let Some(end) = buf.iter().position(|&b| b == 0xfd) {
                    let frame: Vec<u8> = buf.drain(..=end).collect();
                    let Some(at) = frame.windows(2).position(|w| w == [0xfe, 0xfe]) else {
                        if shared.lock().unwrap().echoes {
                            let _ = conn.write_all(&frame);
                        }
                        continue;
                    };
                    let frame = &frame[at..];
                    if frame.len() < 6 || frame[2] != ADDR {
                        continue;
                    }
                    let body = &frame[4..frame.len() - 1];
                    let (echo, together, dial, answer) = {
                        let mut r = shared.lock().unwrap();
                        let turned = matches!(body, [0x1c, 0x00 | 0x03] | [0x25, 0x00])
                            && std::mem::take(&mut r.turning);
                        let dial = turned.then(|| freq_to_bcd(r.dials[r.selected]));
                        (r.echoes, r.together, dial, r.answer(body))
                    };
                    let mut out = Vec::new();
                    if echo {
                        out.extend_from_slice(frame);
                    }
                    if !together {
                        let _ = conn.write_all(&std::mem::take(&mut out));
                        std::thread::sleep(Duration::from_millis(4));
                    }
                    if let Some(dial) = dial {
                        let own = [&[0xfe, 0xfe, 0x00, ADDR, 0x00], &dial[..], &[0xfd]].concat();
                        let _ = conn.write_all(&own);
                        std::thread::sleep(Duration::from_millis(3));
                    }
                    if let Some(answer) = answer {
                        out.extend([&[0xfe, 0xfe, frame[3], ADDR], &answer[..], &[0xfd]].concat());
                    }
                    let _ = conn.write_all(&out);
                }
            }
        }
    });
    radio
}

struct Daemon(Child);
impl Drop for Daemon {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// A `Rig` on a real `rigctld -m 3081` on the fake radio, its dial read once. `None` = no daemon.
fn station() -> Option<(Daemon, Rig, Arc<Mutex<Radio>>)> {
    let bin = common::require_daemon("rigctld", "NEXUS_RIGCTLD")?;
    // Hamlib 4.5 opens an Icom at `host:port` over UDP.
    let version = Command::new(&bin).arg("--version").output().unwrap().stdout;
    if String::from_utf8_lossy(&version).contains("Hamlib 4.5.") {
        eprintln!("rigctld_radio_word: Hamlib 4.5 opens an Icom's network port over UDP, not run");
        return None;
    }
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let radio_addr = listener.local_addr().unwrap().to_string();
    let radio = fake_ic9700(listener);
    let port = launch_port();
    let daemon = Daemon(
        Command::new(&bin)
            .args(["-m", &IC9700.to_string(), "-r", &radio_addr])
            .args(["-T", "127.0.0.1", "-t", &port.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn rigctld"),
    );
    let ready = Instant::now() + Duration::from_secs(15);
    let mut rig = Rig::rigctld(&format!("127.0.0.1:{port}"));
    rig.set_hamlib_model(IC9700);
    rig.ask_which_radio();
    let mut freq = None;
    while freq.is_none() && Instant::now() < ready {
        freq = rig.read_freq().ok();
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(
        freq,
        Some(1_296_100_000),
        "control: the dial through rigctld"
    );
    radio.lock().unwrap().heard.clear();
    Some((daemon, rig, radio))
}

/// Each answer shows what the radio is set to now, and asks nothing else of it. CONTROL: Hamlib's own
/// dial and PTT reads tell what was.
#[test]
fn the_answers_go_past_hamlibs_note() {
    let Some((_daemon, mut rig, radio)) = station() else {
        return;
    };
    let mut stale = (0, 0);
    for i in 0..50_u64 {
        let (tx, dial, keyed) = {
            let mut r = radio.lock().unwrap();
            r.dials = [1_296_100_001 + i, 1_296_200_001 + i];
            r.split = i % 2 == 0;
            r.keyed = i % 3 == 0;
            r.heard.clear();
            (r.tx_hz(), r.dials[0], r.keyed)
        };
        std::thread::sleep(Duration::from_millis(5));
        assert_eq!(rig.says_tx_hz(), Some(tx), "{i}");
        assert_eq!(rig.fresh_dial(), Some(dial), "{i}");
        assert_eq!(rig.fresh_ptt(), Some(keyed), "{i}");
        let heard = std::mem::take(&mut radio.lock().unwrap().heard);
        assert_eq!(
            heard,
            [vec![0x1c, 0x03], vec![0x25, 0x00], vec![0x1c, 0x00]]
        );
        stale.0 += usize::from(rig.read_freq().ok() != Some(dial));
        stale.1 += usize::from(rig.read_ptt() != Some(keyed));
    }
    assert!(
        stale.0 > 0 && stale.1 > 0,
        "CONTROL: never stale: {stale:?}"
    );
}

/// The knob turns as the question is asked: the number is right, and the key, the unkey, the dial and the
/// TX dial after it are taken at once. CONTROL: one raw question alone leaves a key refused.
#[test]
fn the_radios_own_frame_ahead_of_the_answer_costs_the_next_command_nothing() {
    let Some((_daemon, mut rig, radio)) = station() else {
        return;
    };
    for i in 0..8_u64 {
        let hz = 1_296_150_000 + i * 1_000;
        {
            let mut r = radio.lock().unwrap();
            r.dials = [hz, hz + 7];
            r.split = true;
            r.turning = true;
        }
        assert_eq!(rig.says_tx_hz(), Some(hz + 7), "{i}");
        rig.ptt(true)
            .unwrap_or_else(|e| panic!("{i}: the key: {e}"));
        assert!(radio.lock().unwrap().keyed);
        rig.ptt(false)
            .unwrap_or_else(|e| panic!("{i}: the unkey: {e}"));
        assert!(!radio.lock().unwrap().keyed);
        rig.set_freq(hz + 1).unwrap_or_else(|e| panic!("{i}: {e}"));
        radio.lock().unwrap().turning = true;
        assert_eq!(rig.fresh_dial(), Some(hz + 1), "{i}");
        rig.set_split_freq(hz + 9)
            .unwrap_or_else(|e| panic!("{i}: the TX dial: {e}"));
    }
}

/// A cable that gives each question back, 4 ms ahead of the answer or in one piece with it: no number, then
/// never asked again, and the radio is driven as before. A refusal and a silence: no number, and the next key goes through.
#[test]
fn an_echo_a_refusal_and_a_silence_are_no_number_and_the_key_goes_through() {
    for fault in ["echo, in one piece", "echo", "refusal", "silence"] {
        let echo = fault.starts_with("echo");
        let Some((_daemon, mut rig, radio)) = station() else {
            return;
        };
        {
            let mut r = radio.lock().unwrap();
            (r.echoes, r.refuses, r.silent) = (echo, fault == "refusal", fault == "silence");
            r.together = fault.ends_with("in one piece");
        }
        let began = Instant::now();
        assert_eq!(rig.says_tx_hz(), None, "{fault}");
        assert!(began.elapsed() < Duration::from_millis(1_500), "{fault}");
        if fault == "silence" {
            // rigctld waits a second for the radio, closes its port, and opens it a second later.
            std::thread::sleep(Duration::from_millis(3_700));
        }
        rig.ptt(true)
            .unwrap_or_else(|e| panic!("{fault}: the key: {e}"));
        assert!(radio.lock().unwrap().keyed, "{fault}");
        rig.ptt(false)
            .unwrap_or_else(|e| panic!("{fault}: the unkey: {e}"));
        assert!(!radio.lock().unwrap().keyed, "{fault}");
        for _ in 0..5 {
            assert_eq!(rig.says_tx_hz(), None, "{fault}");
            if fault == "silence" {
                std::thread::sleep(Duration::from_millis(3_700));
            }
        }
        let r = radio.lock().unwrap();
        let asked = r.heard.iter().filter(|b| **b == [0x1c, 0x03]).count();
        assert_eq!(asked, if echo { 1 } else { 4 }, "{fault}");
    }
}
