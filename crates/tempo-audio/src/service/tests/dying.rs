//! ⛔ A radio keyed when Nexus dies is unkeyed first ([`crate::dying`]). Each scene is a process of
//! its own, because it ends one: this test program again, running [`scene`] alone. The rigctld it
//! keys is here, so what reached the radio, and when, is still known once the process is gone. The
//! child's radio loop is a thread that takes the shutdown with the real step
//! ([`RadioLoop::stop_for_shutdown`]); `run_radio` itself opens sound devices.
#![cfg(unix)]

use super::*;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::process::ExitStatusExt;
use std::process::ExitStatus;
use std::sync::atomic::Ordering::SeqCst;

/// Set in the child: how it ends, a colon, what else is so (see [`scene`]).
const SCENE: &str = "NEXUS_DYING_SCENE";
/// Set in the child: the rigctld's address.
const RIG: &str = "NEXUS_DYING_RIG";

extern "C" {
    /// The modem's FFT, which ends the process with a real Fortran `STOP` at its 2100th plan.
    fn four2a_(
        a: *mut f32,
        nfft: *const i32,
        ndim: *const i32,
        isign: *const i32,
        form: *const i32,
    );
}

/// End this process as `how` says.
fn die(how: &str) {
    #[allow(unconditional_recursion)]
    fn deeper(n: u64) -> u64 {
        let here = std::hint::black_box([n; 64]);
        deeper(n + 1) + std::hint::black_box(here)[0]
    }
    unsafe {
        match how {
            "exit" => libc::exit(7),
            "stop" => {
                let mut a = vec![0f32; 2 * 2200];
                for i in 0..2200 {
                    four2a_(a.as_mut_ptr().add(2 * i), &1, &1, &1, &1);
                }
            }
            "segv" => std::ptr::write_volatile(std::hint::black_box(16) as *mut u8, 0),
            "overflow" => drop(std::hint::black_box(deeper(0))),
            "abort" => libc::abort(),
            "ill" => drop(libc::raise(libc::SIGILL)),
            "fpe" => drop(libc::raise(libc::SIGFPE)),
            "trap" => drop(libc::raise(libc::SIGTRAP)),
            _ => panic!("no such end: {how}"),
        }
    }
    unreachable!("`{how}` ends the process");
}

/// The child's part. The radio is keyed, unless `idle` (then an over has just ended).
/// - `stuck`: the radio loop answers nothing;
/// - `again`: another thread crashes half a second later;
/// - `late`: the loop is about to key as the process dies;
/// - `quit`: a quit has given up on a radio that never answered.
#[test]
fn scene() {
    let Ok(scene) = std::env::var(SCENE) else {
        return;
    };
    let (how, so) = scene.split_once(':').expect("how:so");
    // No core dump: this PC and GitHub's would write one for each crash.
    unsafe {
        let none = libc::rlimit {
            rlim_cur: 0,
            rlim_max: 0,
        };
        libc::setrlimit(libc::RLIMIT_CORE, &none);
        #[cfg(target_os = "linux")]
        libc::prctl(libc::PR_SET_DUMPABLE, 0);
    }
    crate::dying::install();
    let mut rig = Rig::rigctld(&std::env::var(RIG).expect("the rigctld"));
    rig.ptt(true).expect("keyed");
    if so == "idle" {
        rig.ptt(false).expect("unkeyed");
    }
    if so == "quit" {
        SHUTDOWN.store(true, SeqCst);
    }
    let late = so == "late";
    if !matches!(so, "stuck" | "again" | "idle" | "quit") {
        std::thread::spawn(move || {
            let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN52", 0)));
            let (mut state, mut backend) = (loop_state(), MockBackend::new());
            while !SHUTDOWN.load(SeqCst) {
                std::thread::sleep(Duration::from_millis(20));
            }
            if late {
                std::thread::sleep(Duration::from_millis(100));
                assert!(rig.ptt(true).is_err(), "PTT");
                assert!(rig.ptt_plain(true).is_err(), "the microphone's PTT");
                assert!(rig.send_morse("TEST").is_err(), "the radio's keyer");
                assert!(rig.send_voice_mem(1).is_err(), "its voice memory");
            }
            state.stop_for_shutdown(&engine, &mut backend, &mut rig);
            SHUTDOWN_DONE.store(true, SeqCst);
        });
    }
    if so == "again" {
        std::thread::spawn(|| {
            std::thread::sleep(Duration::from_millis(500));
            die("segv");
        });
    }
    // Not `println!`, which the test harness keeps.
    std::io::stdout().write_all(b"\nDYING\n").unwrap();
    std::io::stdout().flush().unwrap();
    // As the decoder dies: on a thread of its own that holds the modem lock.
    let how = how.to_owned();
    let decoder = std::thread::spawn(move || {
        let _held = tempo_core::modes::Ft8A7ResetGuard::try_acquire().expect("the modem");
        die(&how);
    });
    let _ = decoder.join();
    std::process::exit(99);
}

struct Death {
    status: ExitStatus,
    /// From the end's beginning to the process gone.
    took: Duration,
    /// The PTT, keyer and voice memory lines the radio got, in order.
    keying: Vec<String>,
    stderr: String,
}

/// Run `scene` in a process of its own, on a rigctld that answers everything, or, `deaf`, leaves
/// the unkey unanswered.
fn death(scene: &str, deaf: bool) -> Death {
    let listener = crate::stand_in::listen();
    let addr = listener.local_addr().unwrap().to_string();
    let heard = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&heard);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut answers = stream.try_clone().unwrap();
            for line in BufReader::new(stream).lines().map_while(Result::ok) {
                let keys = ["T ", "\\send_morse", "b ", "\\send_voice_mem"];
                if keys.iter().any(|k| line.starts_with(k)) {
                    log.lock().unwrap().push(line.clone());
                }
                if !(deaf && line == "T 0") {
                    let _ = answers.write_all(b"RPRT 0\n");
                }
            }
        }
    });
    let mut child = tempo_core::process::command(std::env::current_exe().expect("test binary"))
        .args(["--exact", "service::tests::dying::scene", "--nocapture"])
        .env(SCENE, scene)
        .env(RIG, addr)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .expect("this test program again");
    let mut out = BufReader::new(child.stdout.take().unwrap());
    let mut line = String::new();
    while line != "DYING\n" {
        line.clear();
        assert_ne!(out.read_line(&mut line).unwrap(), 0, "{scene}: ended early");
    }
    let begun = Instant::now();
    let mut stderr = String::new();
    child
        .stderr
        .take()
        .unwrap()
        .read_to_string(&mut stderr)
        .unwrap();
    let status = child.wait().unwrap();
    let took = begun.elapsed();
    let keying = heard.lock().unwrap().clone();
    eprintln!("{scene} deaf={deaf}: {status}, {took:?}, {keying:?}");
    Death {
        status,
        took,
        keying,
        stderr,
    }
}

/// Every way to die here, and the exit code or signal it has without [`crate::dying`].
const ENDS: [(&str, Option<i32>, Option<i32>); 8] = [
    ("exit", Some(7), None),
    ("stop", Some(0), None),
    ("segv", None, Some(libc::SIGSEGV)),
    ("overflow", None, Some(libc::SIGABRT)), // Rust says so and aborts
    ("abort", None, Some(libc::SIGABRT)),
    ("ill", None, Some(libc::SIGILL)),
    ("fpe", None, Some(libc::SIGFPE)),
    ("trap", None, Some(libc::SIGTRAP)),
];

fn ended_as_always(how: &str, d: &Death) {
    let (_, code, signal) = ENDS.iter().find(|e| e.0 == how).unwrap();
    assert_eq!(
        (d.status.code(), d.status.signal()),
        (*code, *signal),
        "{how}"
    );
    if how == "overflow" {
        assert!(
            d.stderr.contains("has overflowed its stack"),
            "{}",
            d.stderr
        );
    }
    if how == "stop" {
        assert!(d.stderr.contains("Too many FFTW plans"), "{}", d.stderr);
    }
}

#[test]
fn a_radio_keyed_when_the_process_exits_or_stops_is_unkeyed_first() {
    for how in ["exit", "stop"] {
        let d = death(&format!("{how}:"), false);
        assert_eq!(d.keying, ["T 1", "T 0"], "{how}");
        assert!(d.took < Duration::from_secs(3), "{how}: {:?}", d.took);
        ended_as_always(how, &d);
    }
}

#[test]
fn a_radio_keyed_when_the_process_crashes_is_unkeyed_first() {
    for (how, ..) in &ENDS[2..] {
        let d = death(&format!("{how}:"), false);
        assert_eq!(d.keying, ["T 1", "T 0"], "{how}");
        assert!(d.took < Duration::from_secs(3), "{how}: {:?}", d.took);
        ended_as_always(how, &d);
    }
}

/// The radio loop answers nothing here, so a wait would last its full 3 s.
#[test]
fn a_process_with_nothing_keyed_ends_at_once_and_as_always() {
    for (how, ..) in &ENDS {
        let d = death(&format!("{how}:idle"), false);
        assert!(d.took < Duration::from_secs(2), "{how}: {:?}", d.took);
        ended_as_always(how, &d);
    }
}

#[test]
fn a_radio_or_a_loop_that_does_not_answer_holds_the_process_3_s_at_most() {
    for how in ["exit", "segv"] {
        let d = death(&format!("{how}:stuck"), false);
        let waited = d.took.as_secs_f32();
        assert!((2.5..5.0).contains(&waited), "{how}: {waited} s");
        ended_as_always(how, &d);
        let d = death(&format!("{how}:"), true);
        assert_eq!(d.keying[..2], ["T 1", "T 0"], "{how}: asked all the same");
        assert!(d.took < Duration::from_secs(5), "{how}: {:?}", d.took);
        ended_as_always(how, &d);
    }
}

#[test]
fn a_second_crash_during_the_wait_ends_the_process_at_once() {
    for how in ["exit", "segv", "abort"] {
        let d = death(&format!("{how}:again"), false);
        assert!(d.took < Duration::from_secs(2), "{how}: {:?}", d.took);
        assert_eq!(d.status.signal(), Some(libc::SIGSEGV), "{how}");
    }
}

#[test]
fn nothing_can_key_a_radio_once_the_process_is_dying() {
    for how in ["exit", "segv"] {
        let d = death(&format!("{how}:late"), false);
        assert_eq!(d.keying, ["T 1", "T 0"], "{how}: {}", d.stderr);
        ended_as_always(how, &d);
    }
}

/// The quit has had its own 3 s: the process's `exit` behind it does not wait again.
#[test]
fn a_quit_is_not_held_a_second_time() {
    let d = death("exit:quit", true);
    assert!(d.took < Duration::from_secs(2), "{:?}", d.took);
    ended_as_always("exit", &d);
}
