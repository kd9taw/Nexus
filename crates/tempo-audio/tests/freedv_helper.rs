//! `freedv_proc` with the real `nexus-radev2`: an over there and back, a crash, and the end.
//!
//! The program is another crate's, and that crate may not depend on this one or the other way
//! round: a copy of Opus comes with each. So cargo is asked to build it, which takes no time when
//! the whole workspace is tested.
#![cfg(target_os = "linux")] // It looks its program up in /proc.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};
use tempo_audio::capture_resample::CaptureResampler;
use tempo_audio::freedv_proc::protocol::{EOO_SAMPLES, MODEM_SAMPLES, SPEECH_SAMPLES};
use tempo_audio::freedv_proc::{FreedvProc, Helper, NotSent, Received};

/// Long enough for a crowded machine; only something that never comes gets here.
const PATIENCE: Duration = Duration::from_secs(60);

fn wait_for<T>(what: &str, mut ready: impl FnMut() -> Option<T>) -> T {
    let start = Instant::now();
    loop {
        if let Some(it) = ready() {
            return it;
        }
        assert!(start.elapsed() < PATIENCE, "still waiting for {what}");
        std::thread::sleep(Duration::from_millis(1));
    }
}

fn program() -> PathBuf {
    let out = Command::new(env!("CARGO"))
        .args(["build", "--offline", "-p", "freedv-helper"])
        .args(["--message-format", "json-render-diagnostics"])
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()
        .unwrap();
    let said = String::from_utf8_lossy(&out.stderr);
    assert!(out.status.success(), "{said}");
    String::from_utf8(out.stdout)
        .unwrap()
        .lines()
        .filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok())
        .find_map(|m| m["executable"].as_str().map(PathBuf::from))
        .expect("cargo named no program")
}

/// Elsewhere the FreeDV library may be left out, and the program with it. Nexus has to say so.
const ALWAYS_BUILT: bool = cfg!(all(target_arch = "x86_64", target_env = "gnu"));

/// Voiced "syllables" at 16 kHz: a 120 Hz pulse train through two resonances.
fn speech(frames: usize) -> Vec<[i16; SPEECH_SAMPLES]> {
    let mut state = [[0f32; 2]; 2];
    let mut n = 0;
    let mut next = || {
        let mut x = f32::from(u8::from(n % 8_000 < 4_800 && n % 133 == 0));
        for (s, (freq, r)) in state.iter_mut().zip([(500.0f32, 0.97f32), (1_500.0, 0.95)]) {
            let w = std::f32::consts::TAU * freq / 16_000.0;
            let y = x + 2.0 * r * w.cos() * s[0] - r * r * s[1];
            *s = [y, s[0]];
            x = y;
        }
        n += 1;
        (x * 1_500.0) as i16
    };
    let mut frame = || std::array::from_fn(|_| next());
    (0..frames).map(|_| frame()).collect()
}

fn ready(p: &FreedvProc) {
    wait_for("ready", || {
        (p.report().helper == Helper::Ready).then_some(())
    });
}

/// The one program of this name that this process has started.
fn pid() -> Option<u32> {
    let mine = std::process::id().to_string();
    std::fs::read_dir("/proc").unwrap().flatten().find_map(|d| {
        let stat = std::fs::read_to_string(d.path().join("stat")).ok()?;
        let after = stat.split_once(" (nexus-radev2) ")?.1;
        let mut fields = after.split(' ');
        (fields.next() != Some("Z") && fields.next() == Some(&mine)).then_some(())?;
        d.file_name().to_str()?.parse().ok()
    })
}

fn gone(pid: u32) {
    wait_for("its end", || {
        (!Path::new(&format!("/proc/{pid}")).exists()).then_some(())
    });
}

/// All in one test, because it looks for its program among all processes.
#[test]
fn the_real_program_works_comes_back_and_goes() {
    let program = program();
    let p = FreedvProc::start_program(program.clone(), true);
    let report = wait_for("an answer", || {
        Some(p.report()).filter(|r| r.helper != Helper::Starting)
    });
    if report.helper == Helper::Absent && !ALWAYS_BUILT {
        let words = report.last_words;
        assert!(words.contains("without the FreeDV library"), "{words}");
        return;
    }
    ready(&p);
    let about = p.report().ready.unwrap();
    assert_eq!(about.speech_rate, 48_000);

    // Six seconds of speech. Each 40 ms is waited for: this is no test of speed.
    let answer = |asked: u32| {
        wait_for("audio for the air", || {
            let mut all = p.take_to_send();
            assert!(all.len() <= 1, "more than was asked for");
            all.pop().inspect(|a| assert_eq!(a.asked, asked))
        })
    };
    p.tx_begin("KH8/W1AW").unwrap();
    let mut air = Vec::new();
    for forty_ms in speech(150) {
        let a = answer(p.tx_speech(&forty_ms).unwrap());
        assert_eq!((a.audio.len(), a.last), (MODEM_SAMPLES, false));
        air.extend(a.audio);
    }
    let a = answer(p.tx_end().unwrap());
    assert_eq!((a.audio.len(), a.last), (EOO_SAMPLES, true));
    air.extend(a.audio);

    // As it leaves for a radio, at the rate Nexus transmits at and at half the level, and as it comes
    // in from one.
    let mut out = CaptureResampler::full_band(8_000, 12_000);
    let mut back = CaptureResampler::new(12_000, 8_000);
    let mut by_radio = Vec::new();
    for some in air.chunks(MODEM_SAMPLES) {
        let some: Vec<f32> = some.iter().map(|s| f32::from(*s) / 65_536.0).collect();
        let some = back.process(&out.process(&some));
        by_radio.extend(some.iter().map(|s| (s * 32_767.0) as i16));
    }

    let (mut spoken, mut heard, mut in_sync) = (0, Vec::new(), 0);
    // In the smallest pieces a radio gives, and in the largest that fit.
    for (size, air) in [(80, &air), (2_048, &air), (MODEM_SAMPLES, &by_radio)] {
        let calls = heard.len();
        p.rx_reset().unwrap();
        for some in air.chunks(size) {
            let asked = p.rx_audio(some).unwrap();
            let mut done = false;
            wait_for("the status", || {
                for a in p.take_received() {
                    assert_eq!(a.asked, asked);
                    match a.what {
                        Received::Speech(s) => spoken += s.len(),
                        Received::Heard { text, uncertain } => {
                            assert!(!uncertain, "a steady signal");
                            heard.push(text);
                        }
                        Received::Status(s) => {
                            done = true;
                            in_sync += usize::from(s.in_sync);
                        }
                    }
                }
                done.then_some(())
            });
        }
        assert_eq!(heard.len() > calls, about.callsign, "in pieces of {size}");
    }
    let seconds = spoken as f32 / 48_000.0;
    assert!((15.5..=18.8).contains(&seconds), "{seconds} s of 18");
    assert!(in_sync > 500, "in sync {in_sync} times");
    assert_eq!(heard.is_empty(), !about.callsign);
    assert!(heard.iter().all(|c| c == "KH8/W1AW"), "{heard:?}");
    assert_eq!(p.report().lost, [0, 0]);

    // The station fades in the middle, for 0.1 to 3 s. That is nothing the program is ended for, and
    // what is said about the call comes through.
    let first = pid().expect("no program of ours");
    let mut marked = 0;
    for tenths in [1, 2, 4, 5, 10, 20, 30] {
        let mut fading = [&air[..], &air[..]].concat();
        fading[32_000..32_000 + tenths * 800].fill(0);
        p.rx_reset().unwrap();
        for some in fading.chunks(MODEM_SAMPLES) {
            let sent = p.rx_audio(some);
            let asked = sent.unwrap_or_else(|e| panic!("{e:?}, {tenths}: {:?}", p.report()));
            let mut done = false;
            wait_for("the status", || {
                for a in p.take_received() {
                    if let Received::Status(s) = a.what {
                        done |= a.asked == asked;
                        marked += usize::from(s.call_uncertain);
                    }
                }
                let r = p.report();
                assert_eq!(r.helper, Helper::Ready, "{tenths} tenths: {r:?}");
                done.then_some(())
            });
        }
    }
    assert!(marked > 0, "no fade was one, so this proves nothing");
    assert_eq!(pid(), Some(first), "it was started again");

    // A long day: 1,000 changes of frequency and 1,000 overs. The library says something on stderr
    // at each of them, and that must neither stop the program nor get it ended.
    for _ in 0..1_000 {
        p.rx_reset().unwrap();
        let asked = p.rx_audio(&[0; MODEM_SAMPLES]).unwrap();
        wait_for("the status", || {
            p.take_received()
                .iter()
                .any(|a| a.asked == asked)
                .then_some(())
        });
        p.tx_begin("W1AW").unwrap();
        answer(p.tx_speech(&[0; SPEECH_SAMPLES]).unwrap());
        answer(p.tx_end().unwrap());
    }
    assert_eq!(pid(), Some(first), "it was started again");
    assert_eq!((p.report().helper, p.report().attempt), (Helper::Ready, 0));

    let of = |what: &str| PathBuf::from(format!("/proc/{first}/{what}"));
    assert_eq!(std::fs::read(of("environ")).unwrap(), b"");
    assert_eq!(std::fs::read(of("cmdline")).unwrap(), b"nexus-radev2\0");
    assert_eq!(std::fs::read_link(of("cwd")).unwrap(), Path::new("/"));

    // It crashes in the middle of an over, and comes back without one.
    p.tx_begin("W1AW").unwrap();
    let kill = Command::new("kill")
        .args(["-9", &first.to_string()])
        .status();
    assert!(kill.unwrap().success());
    let start = Instant::now();
    wait_for("the crash", || {
        (p.report().helper == Helper::Restarting).then_some(())
    });
    assert_eq!(p.report().retry_in_secs, Some(1));
    ready(&p);
    assert!(start.elapsed() >= Duration::from_millis(900), "too soon");
    assert_eq!(p.tx_speech(&[0; SPEECH_SAMPLES]), Err(NotSent::NoOver));
    let second = pid().expect("no second program");
    assert_ne!(first, second);

    drop(p);
    gone(second);

    // And it goes when Nexus is killed, with nobody left to end it.
    let mut nexus = Command::new(std::env::current_exe().unwrap())
        .args(["--ignored", "--exact", "play_a_nexus_that_is_killed"])
        .env(PLAY, &program)
        .stdout(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    let mut from = std::io::BufReader::new(nexus.stdout.take().unwrap());
    let its = loop {
        let mut line = String::new();
        assert!(std::io::BufRead::read_line(&mut from, &mut line).unwrap() > 0);
        if let Some((_, pid)) = line.split_once("its program is ") {
            break pid.trim().parse().unwrap();
        }
    };
    assert!(Path::new(&format!("/proc/{its}")).exists());
    nexus.kill().unwrap();
    nexus.wait().unwrap();
    gone(its);
}

const PLAY: &str = "NEXUS_FREEDV_TEST_PROGRAM";

#[test]
#[ignore = "plays the Nexus that is killed, for the test above"]
fn play_a_nexus_that_is_killed() {
    use std::io::Write;
    let Some(program) = std::env::var_os(PLAY) else {
        return;
    };
    let p = FreedvProc::start_program(program.into(), false);
    ready(&p);
    // Not `println!`, which the test harness keeps to itself.
    writeln!(std::io::stdout(), "its program is {}", pid().unwrap()).unwrap();
    std::thread::sleep(PATIENCE * 2);
}
