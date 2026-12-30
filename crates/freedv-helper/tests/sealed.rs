//! The program touches its three pipes and nothing else: no file, no device, no socket. So it can
//! key no radio, whatever it is told.
#![cfg(all(target_os = "linux", freedv_built))]

mod common;
use common::protocol::*;
use common::*;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// The tracer, compiled once for each test that wants it, and where its log goes.
fn tracer(name: &str) -> (PathBuf, PathBuf) {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
    fs::create_dir_all(&dir).unwrap();
    let built = Command::new(std::env::var("CC").unwrap_or_else(|_| "cc".into()))
        .args(["-Wall", "-Werror", "-o"])
        .arg(dir.join("trace"))
        .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/trace.c"))
        .output()
        .unwrap();
    assert!(built.status.success(), "{built:?}");
    (dir.join("trace"), dir.join("log"))
}

#[test]
fn it_opens_no_file_no_device_and_no_socket() {
    let (trace, log) = tracer("sealed");
    let mut command = Command::new(trace);
    command
        .arg(&log)
        .arg(env!("CARGO_BIN_EXE_nexus-radev2"))
        .env_remove("LD_LIBRARY_PATH")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut h = Helper::from(command);
    h.greet(true);
    let air = h.over("W1AW", &speech(6));
    assert!(!spoken(&h.hear(&air)).is_empty());
    h.send(RX_RESET, &[]);
    h.settle();
    assert_eq!(h.close().1.code(), Some(0));

    let log = fs::read_to_string(log).unwrap();
    assert!(log.ends_with("end\n"), "{log}");
    let mut libraries = 0;
    for line in log.lines().filter(|l| *l != "end") {
        // Starting up, the system's loader opens the shared libraries, and the C library may ask
        // the kernel about this process and this computer.
        let path = line.strip_prefix("before open ").unwrap_or("");
        let library = path.contains(".so");
        let own = path.starts_with("/proc/self/") || path == "/proc/cpuinfo";
        assert!(
            library || own || path.starts_with("/sys/devices/system/cpu/"),
            "{line}\nin\n{log}"
        );
        libraries += usize::from(library);
    }
    assert!(libraries > 0, "the tracer saw nothing: {log}");
}

/// The tracer does see a file, a socket and a new process, once a program has spoken.
#[test]
fn the_tracer_sees_what_it_should() {
    let (trace, log) = tracer("control");
    let script = "echo hello; read -r x < Cargo.toml; (true); exec 3<>/dev/udp/127.0.0.1/9";
    let bash = ["/bin/bash", "-c", script];
    let mut child = Command::new(trace)
        .arg(&log)
        .args(bash)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    child.wait().unwrap();
    let log = fs::read_to_string(log).unwrap();
    for line in ["after open Cargo.toml", "after socket", "after call "] {
        assert!(log.contains(line), "no {line:?} in\n{log}");
    }
}

/// Nor could it: nothing it takes from the system's libraries makes a connection. Seen in the
/// finished program, so it holds for the paths no test runs.
#[test]
fn it_is_not_linked_to_anything_that_makes_a_connection() {
    let imports = |program: &str| {
        let out = Command::new("nm")
            .args(["-D", "--undefined-only", program])
            .output()
            .unwrap();
        assert!(out.status.success(), "{out:?}");
        String::from_utf8(out.stdout).unwrap()
    };
    let network = |list: &str| {
        let names = list
            .split_whitespace()
            .map(|n| n.split('@').next().unwrap());
        let of = [
            "socket",
            "connect",
            "bind",
            "listen",
            "accept",
            "getaddrinfo",
        ];
        names.filter(|n| of.contains(n)).count()
    };
    let ours = imports(env!("CARGO_BIN_EXE_nexus-radev2"));
    assert!(ours.contains(" write"), "{ours}");
    assert_eq!(network(&ours), 0, "{ours}");
    assert!(
        network(&imports("/bin/bash")) > 0,
        "the search finds nothing"
    );
}
