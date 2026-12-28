//! An IC-746PRO is put in USB-D for the data modes and taken out of it for voice, through Hamlib's
//! own `rigctld`.
//!
//! Hamlib's IC-746PRO driver knows no data mode: `M PKTUSB` reaches the radio as a plain USB
//! (`06 01`), which takes it out of USB-D. The radio does have the command: Icom's IC-7400
//! instruction manual (the same radio outside the USA), command table, p. 97, "1A 06 Send/read DATA
//! mode (0=OFF, 1=ON)". `Rig` sends it raw behind the mode.
//!
//! The fake radio is a TCP listener: Hamlib opens a serial rig's `-r host:port` as a network port.
//! It answers as that table says, repeats every frame first as the one-wire CI-V bus does, and loses
//! DATA on every `06`, as the owner of one reported.
//!
//! Skips without a `rigctld`, audibly, and never on GitHub Actions (`common::require_daemon`).
//! `NEXUS_RIGCTLD=/path/to/rigctld` picks the binary.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tempo_app::remote_control::{Completion, Reason, Revocation, WritePermission};
use tempo_app::test_ports::launch_port;
use tempo_audio::rig::remote::{Position, Retune};
use tempo_audio::rig::Rig;

mod common;

/// The IC-746PRO's CI-V address and Hamlib model.
const ADDR: u8 = 0x66;
const IC746PRO: &str = "3046";

/// How this fake departs from an ordinary IC-746PRO on an ordinary CI-V cable.
#[derive(Clone, Copy, PartialEq)]
enum Fault {
    None,
    /// The cable hides the echo.
    NoEcho,
    /// The radio refuses `1A 06` (`FA`).
    Refuses,
    /// The radio never answers `1A 06`, nor does it.
    Silent,
}

struct Radio {
    fault: Fault,
    /// The next `1A 06` is lost on the way.
    lose_one: bool,
    /// The dial (CI-V digits), the operating mode byte (`00` LSB, `01` USB, `03` CW) and the DATA flag.
    dial: [u8; 5],
    mode: u8,
    data: bool,
    /// Every frame received, from the command byte to the last data byte, in hex.
    heard: Vec<String>,
}

impl Radio {
    /// The answer to `body`, after what it does to the radio; `None` = no answer.
    fn answer(&mut self, body: &[u8]) -> Option<Vec<u8>> {
        let hex: Vec<String> = body.iter().map(|b| format!("{b:02X}")).collect();
        self.heard.push(hex.join(" "));
        Some(match body {
            [0x1a, 0x06, _] if self.fault == Fault::Silent => return None,
            [0x1a, 0x06, _] if self.fault == Fault::Refuses => vec![0xfa],
            [0x1a, 0x06, _] if std::mem::take(&mut self.lose_one) => return None,
            [0x1a, 0x06, on @ (0 | 1)] => {
                self.data = *on == 1;
                vec![0xfb]
            }
            [0x03] => [&[0x03], &self.dial[..]].concat(),
            [0x05, dial @ ..] if dial.len() == 5 => {
                self.dial.copy_from_slice(dial);
                vec![0xfb]
            }
            [0x04] => vec![0x04, self.mode, 0x01],
            [0x06, mode, ..] => {
                self.mode = *mode;
                self.data = false;
                vec![0xfb]
            }
            [0x1c, 0x00] => vec![0x1c, 0x00, 0x00],
            [0x07, ..] | [0x0f, ..] | [0x1c, 0x00, _] => vec![0xfb],
            _ => vec![0xfa],
        })
    }

    /// The `1A 06` frames heard since the last look.
    fn flags(&mut self) -> Vec<String> {
        let mut heard = std::mem::take(&mut self.heard);
        heard.retain(|f| f.starts_with("1A 06"));
        heard
    }
}

fn fake_ic746pro(listener: TcpListener, fault: Fault) -> Arc<Mutex<Radio>> {
    let radio = Arc::new(Mutex::new(Radio {
        fault,
        lose_one: false,
        dial: [0x00, 0x40, 0x07, 0x14, 0x00],
        mode: 0x01,
        data: false,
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
                        continue;
                    };
                    let frame = &frame[at..];
                    if frame.len() < 6 || frame[2] != ADDR {
                        continue;
                    }
                    if fault != Fault::NoEcho && conn.write_all(frame).is_err() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(10));
                    let answer = shared.lock().unwrap().answer(&frame[4..frame.len() - 1]);
                    let mut out = Vec::new();
                    if let Some(answer) = answer {
                        out.extend_from_slice(&[0xfe, 0xfe, 0xe0, ADDR]);
                        out.extend_from_slice(&answer);
                        out.push(0xfd);
                    }
                    if conn.write_all(&out).is_err() {
                        break;
                    }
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

/// A `Rig` on a real `rigctld -m 3046` on the fake radio, its dial read once. `None` = no daemon.
fn station(fault: Fault) -> Option<(Daemon, Rig, Arc<Mutex<Radio>>)> {
    let bin = common::require_daemon("rigctld", "NEXUS_RIGCTLD")?;
    // Hamlib 4.5 switches this radio's DATA itself, and opens an Icom at `host:port` over UDP.
    let version = Command::new(&bin).arg("--version").output().unwrap().stdout;
    if String::from_utf8_lossy(&version).contains("Hamlib 4.5.") {
        eprintln!("rigctld_icom_data_flag: Hamlib 4.5 sends the DATA flag itself, not run");
        return None;
    }
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let radio_addr = listener.local_addr().unwrap().to_string();
    let radio = fake_ic746pro(listener, fault);
    let port = launch_port();
    let daemon = Daemon(
        Command::new(&bin)
            .args(["-m", IC746PRO, "-r", &radio_addr, "-T", "127.0.0.1"])
            .args(["-t", &port.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn rigctld"),
    );
    let addr = format!("127.0.0.1:{port}");
    let ready = Instant::now() + Duration::from_secs(15);
    let mut rig = Rig::rigctld(&addr);
    rig.set_civ_data_flag(Some(ADDR));
    let mut freq = None;
    while freq.is_none() && Instant::now() < ready {
        freq = rig.read_freq().ok();
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(freq, Some(14_074_000), "control: the dial through rigctld");
    radio.lock().unwrap().heard.clear();
    Some((daemon, rig, radio))
}

/// Set `mode` once, as the loop does, and say how long that took.
fn timed(rig: &mut Rig, mode: &str) -> (std::io::Result<()>, Duration) {
    let began = Instant::now();
    (rig.set_mode(mode, -1), began.elapsed())
}

/// Set `mode` until the link takes it, as the loop's ladder does.
fn set_until_taken(rig: &mut Rig, mode: &str) {
    assert!(
        (0..6).any(|_| rig.set_mode(mode, -1).is_ok()),
        "{mode} was never taken"
    );
}

const QUICK: Duration = Duration::from_millis(900);

/// DATA goes on right behind FT8's mode and off behind Phone's, asked once each, on both sidebands.
/// CW and RTTY have no such flag and get none.
#[test]
fn usb_d_goes_on_for_the_data_modes_and_off_for_voice() {
    let Some((_daemon, mut rig, radio)) = station(Fault::None) else {
        return;
    };
    for (mode, flag) in [
        ("PKTUSB", "1A 06 01"),
        ("USB", "1A 06 00"),
        ("PKTLSB", "1A 06 01"),
        ("LSB", "1A 06 00"),
        ("PKTUSB", "1A 06 01"),
    ] {
        let (told, took) = timed(&mut rig, mode);
        told.expect(mode);
        assert!(took < QUICK, "{mode} took {took:?}");
        let mut r = radio.lock().unwrap();
        assert_eq!(r.data, flag.ends_with('1'), "{mode}: {:?}", r.heard);
        assert_eq!(r.heard.last().map(String::as_str), Some(flag), "{mode}");
        assert_eq!(r.flags().len(), 1, "{mode}: asked once");
    }
    for mode in ["CW", "RTTY"] {
        rig.set_mode(mode, -1).expect(mode);
        let mut r = radio.lock().unwrap();
        assert!(!r.heard.is_empty(), "CONTROL: {mode} reached the radio");
        assert!(r.flags().is_empty(), "{mode}");
    }
    // Nothing goes out behind the mode while the radio is keyed.
    rig.ptt(true).expect("the key");
    rig.set_mode("USB", -1).expect("a mode while keyed");
    rig.ptt(false).expect("the unkey");
    assert!(radio.lock().unwrap().flags().is_empty(), "sent while keyed");
}

/// A cable that hides the echo: the first set finds that out, and every one after it is quick.
#[test]
fn a_cable_without_echo_is_found_out_once() {
    let Some((_daemon, mut rig, radio)) = station(Fault::NoEcho) else {
        return;
    };
    set_until_taken(&mut rig, "PKTUSB");
    assert!(radio.lock().unwrap().data);
    assert_eq!(rig.read_freq().ok(), Some(14_074_000), "the link is whole");
    for (mode, data) in [("USB", false), ("PKTUSB", true), ("USB", false)] {
        let (told, took) = timed(&mut rig, mode);
        told.expect(mode);
        assert!(took < QUICK, "{mode} took {took:?}");
        assert_eq!(radio.lock().unwrap().data, data, "{mode}");
    }
}

/// One `1A 06` lost on the way is asked once more within the same mode write, whatever that write
/// then answers: a caller that does not look still leaves the radio in USB-D. The next is quick.
#[test]
fn one_lost_question_is_asked_once_more_at_once() {
    let Some((_daemon, mut rig, radio)) = station(Fault::None) else {
        return;
    };
    rig.set_mode("PKTUSB", -1).expect("FT8's mode");
    {
        let mut r = radio.lock().unwrap();
        r.lose_one = true;
        r.flags();
    }
    let _ = rig.set_mode("PKTUSB", -1);
    // The repeat may bring back only its echo, a moment ahead of the radio doing it.
    std::thread::sleep(Duration::from_millis(100));
    {
        let mut r = radio.lock().unwrap();
        assert!(!r.lose_one, "premise: one was lost");
        assert_eq!(r.flags(), ["1A 06 01"; 2]);
        assert!(r.data, "left in plain USB");
    }
    let (told, took) = timed(&mut rig, "PKTUSB");
    told.expect("the set after it");
    assert!(took < QUICK, "took {took:?}");
    assert_eq!(rig.read_freq().ok(), Some(14_074_000), "the link is whole");
}

/// A radio that refuses the command, or never answers it, is asked a few times and then driven as
/// every release drove it: its mode lines are taken, nothing more is asked, and it keys.
#[test]
fn a_radio_without_the_command_is_soon_driven_as_before() {
    for fault in [Fault::Refuses, Fault::Silent] {
        let Some((_daemon, mut rig, radio)) = station(fault) else {
            return;
        };
        let refuses = fault == Fault::Refuses;
        set_until_taken(&mut rig, "PKTUSB");
        let asked = radio.lock().unwrap().flags().len();
        assert!((2..=6).contains(&asked), "refuses {refuses}: {asked} times");
        for mode in ["USB", "PKTUSB"] {
            let (told, took) = timed(&mut rig, mode);
            told.expect(mode);
            assert!(took < QUICK, "refuses {refuses}: {mode} took {took:?}");
        }
        let mut r = radio.lock().unwrap();
        assert!(
            r.heard.iter().any(|f| f.starts_with("06 01")),
            "CONTROL: {:?}",
            r.heard
        );
        assert!(r.flags().is_empty(), "refuses {refuses}: still asked");
        drop(r);
        rig.ptt(true).expect("the key");
        rig.ptt(false).expect("the unkey");
    }
}

/// Remote changes band on FT8, leaves it for Phone and CW and comes back, seven of seven, each begun
/// once Hamlib reads the radio itself again (`USB`, not the `PKTUSB` it was last told). CONTROL: a
/// radio turned to LSB by hand is not taken for one on FT8.
#[test]
fn remote_leaves_ft8_and_comes_back_through_hamlib() {
    let Some((_daemon, mut rig, radio)) = station(Fault::None) else {
        return;
    };
    let retune = |rig: &mut Rig, from: (u64, &str), to: (u64, &str)| {
        let until = Instant::now() + Duration::from_secs(20);
        let (authority, native) = (Revocation::default(), Revocation::default());
        let permit = authority.permit(until).unwrap();
        let receipt = Completion::guarded(permit.clone());
        let permission = WritePermission::new(permit, native.permit(until).unwrap(), receipt);
        let at = |(hz, mode)| Position::new(hz, mode).unwrap();
        rig.remote_retune(Retune::new(at(from), at(to)), &permission)
            .map(|read| assert_eq!(read.position(), &at(to)))
    };
    let read_afresh = |rig: &mut Rig, word: &str| {
        let until = Instant::now() + Duration::from_secs(5);
        while rig.read_mode().as_deref() != Some(word) {
            assert!(Instant::now() < until, "premise: Hamlib reads {word}");
            std::thread::sleep(Duration::from_millis(100));
        }
    };
    let ft8 = "PKTUSB";
    set_until_taken(&mut rig, ft8);
    let mut at = (14_074_000, ft8);
    let mut refused = Vec::new();
    for to in [
        (7_074_000, ft8),
        (7_127_800, "LSB"),
        (7_074_000, ft8),
        (14_074_000, ft8),
        (14_030_000, "CW"),
        (14_074_000, ft8),
        (14_150_000, "USB"),
    ] {
        read_afresh(&mut rig, at.1.trim_start_matches("PKT"));
        if let Err(reason) = retune(&mut rig, at, to) {
            refused.push((at, to, reason));
            // The next step starts from there either way.
            rig.set_mode(to.1, -1).unwrap();
            rig.set_freq(to.0).unwrap();
        }
        assert_eq!(radio.lock().unwrap().data, to.1 == ft8, "{to:?}");
        at = to;
    }
    assert!(refused.is_empty(), "{refused:?}");

    radio.lock().unwrap().mode = 0x00;
    read_afresh(&mut rig, "LSB");
    let turned = retune(&mut rig, (at.0, ft8), (7_074_000, ft8));
    assert_eq!(turned.unwrap_err(), Reason::ContextChanged);
}
