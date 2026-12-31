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
/// Set in the child: the radio's address (a rigctld, a TCI program; a Flex's TCP and UDP ones).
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

/// A link to the radio at `at`, `kind` "tci" or "flex", with the Tune of its own up.
fn tuning(kind: &str, at: &str) -> (RadioLoop, Rig) {
    const WAIT: Duration = Duration::from_secs(10);
    let mut state = loop_state();
    let daemon = if kind == "tci" {
        let program: std::net::SocketAddr = at.parse().unwrap();
        let target = crate::tci::Target {
            host: program.ip().to_string(),
            port: program.port(),
            trx: 0,
            dialect: tempo_app::settings::TciDialect::Auto,
            audio: true,
            rigctld_port: 0,
        };
        CatDaemon::Tci(crate::tci::TciDaemon::start_with_receive(&target).expect("the client"))
    } else {
        let (tcp, udp) = at.split_once(' ').expect("two addresses");
        let station = tempo_net::flex::encode::Station::new("Nexus").unwrap();
        let mut config = tempo_net::flex::session::Config::new(station);
        config.unbenched = true;
        let options = crate::flex::Options {
            vita: udp.parse().unwrap(),
            registration: udp.parse().unwrap(),
            memory: Arc::new(crate::flex::routing::FileMemory::new(None)),
        };
        let d = crate::flex::FlexDaemon::start_full(tcp.parse().unwrap(), 0, config, options)
            .expect("the client");
        assert!(d.session().wait_until(WAIT, |s| s.transmit_ready), "ready");
        CatDaemon::Flex(d)
    };
    let port = match &daemon {
        CatDaemon::Tci(d) => d.local_addr().port(),
        CatDaemon::Flex(d) => d.local_addr().port(),
        _ => unreachable!(),
    };
    let rig = Rig::rigctld(&format!("127.0.0.1:{port}"));
    state.rigctld_proc = Some(daemon);
    let mut e = Engine::new("W9XYZ", "EN37", 0);
    e.set_license_class("extra");
    e.set_operating_mode("phone", true);
    e.set_frequency(14.250, "20m", "USB");
    e.set_tune(true);
    let engine = Arc::new(Mutex::new(e));
    assert_eq!(state.key_radio_tune(&engine, 20_000, None), None, "tuned");
    let up = match state.rigctld_proc.as_ref().unwrap() {
        CatDaemon::Tci(d) => d.session().wait_until(WAIT, |s| {
            let trx = tempo_net::tci::Trx::new(0).unwrap();
            s.model.trx(trx).tuning.known() == Some(&true)
        }),
        CatDaemon::Flex(d) => d
            .session()
            .wait_until(WAIT, |s| s.model.transmit.tune == Some(true)),
        _ => unreachable!(),
    };
    assert!(up, "the radio reports its carrier");
    (state, rig)
}

/// The child's part. The radio is keyed, unless `idle` (then an over has just ended).
/// - `tci`, `flex`: by the Tune of its own, over that client ([`tuning`]);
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
    let at = std::env::var(RIG).expect("the radio");
    let (mut state, mut rig) = if matches!(so, "tci" | "flex") {
        tuning(so, &at)
    } else {
        let mut rig = Rig::rigctld(&at);
        rig.ptt(true).expect("keyed");
        (loop_state(), rig)
    };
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
            let mut backend = MockBackend::new();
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
            drop(state.rigctld_proc.take()); // as `run_radio`'s quit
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
    let (status, took, stderr) = end(scene, &addr);
    let keying = heard.lock().unwrap().clone();
    eprintln!("{scene} deaf={deaf}: {status}, {took:?}, {keying:?}");
    Death {
        status,
        took,
        keying,
        stderr,
    }
}

/// Run `scene` in a process of its own, on the radio at `at`: how it ended, how long that took from
/// the end's beginning, and what it said.
fn end(scene: &str, at: &str) -> (ExitStatus, Duration, String) {
    let mut child = tempo_core::process::command(std::env::current_exe().expect("test binary"))
        .args(["--exact", "service::tests::dying::scene", "--nocapture"])
        .env(SCENE, scene)
        .env(RIG, at)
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
    (child.wait().unwrap(), begun.elapsed(), stderr)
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

/// Run `scene` on the radio at `at`; `sent` is every command that radio got. Its Tune commands.
fn tunes(scene: &str, at: &str, sent: impl Fn() -> Vec<String>) -> Vec<String> {
    let tunes = || -> Vec<String> {
        let tune = |c: &String| c.starts_with("tune:") || c.starts_with("transmit tune ");
        sent().into_iter().filter(tune).collect()
    };
    let (status, took, stderr) = end(scene, at);
    // What the process sent may be read by the simulator a moment after it is gone.
    let since = Instant::now();
    while tunes().len() < 2 && since.elapsed() < Duration::from_secs(2) {
        std::thread::sleep(Duration::from_millis(10));
    }
    let got = tunes();
    eprintln!("{scene}: {status}, {took:?}, {got:?}");
    assert!(took < Duration::from_secs(3), "{scene}: {took:?} {stderr}");
    got
}

/// ⛔ The SDR program's own Tune, which does not key through [`Rig`]. This program leaves the
/// carrier of a lost client up.
#[test]
fn a_tune_over_tci_is_ended_when_the_process_dies() {
    use tempo_tcisim::{Config, Dialect, Simulator};
    for how in ["exit", "segv"] {
        let sim = Simulator::start(Config::dialect(Dialect::expert_sdr3())).unwrap();
        let at = sim.addr().to_string();
        let got = tunes(&format!("{how}:tci"), &at, || sim.commands());
        // Closing the client sends the stop again, if the process still lives by then.
        assert_eq!(got[0], "tune:0,true", "{how}");
        let off = got.len() > 1 && got[1..].iter().all(|c| c == "tune:0,false");
        assert!(off, "{how}: {got:?}");
        assert!(!sim.radio().trx[0].tuning(), "{how}: off the air");
    }
}

/// ⛔ ...and a Flex's own.
#[test]
fn a_flex_tune_of_its_own_is_ended_when_the_process_dies() {
    use tempo_flexsim::{Session, Simulator};
    for how in ["exit", "segv"] {
        let sim = Simulator::start(Session::v4_gui_client(), Default::default()).unwrap();
        let at = format!("{} {}", sim.tcp_addr(), sim.udp_addr());
        let got = tunes(&format!("{how}:flex"), &at, || sim.commands());
        assert_eq!(got.first().unwrap(), "transmit tune 1", "{how}");
        assert_eq!(got.last().unwrap(), "transmit tune 0", "{how}: {got:?}");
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
