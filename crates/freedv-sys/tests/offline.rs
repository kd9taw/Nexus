//! The build takes Opus from `vendor/` and nowhere else, and refuses a changed copy.
#![cfg(freedv_built)]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn out_dir() -> &'static Path {
    Path::new(env!("OUT_DIR"))
}

fn vendored_tarball() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../vendor/opus-1.6.1.tar.gz")
        .canonicalize()
        .unwrap()
}

/// rade_c's CMake downloads only when `OPUS_URL` is a URL, and then into `opus-download/`.
#[test]
fn opus_came_from_the_vendored_tarball_and_nothing_was_downloaded() {
    let cache = fs::read_to_string(out_dir().join("build/CMakeCache.txt")).unwrap();
    let value = |key: &str| {
        cache
            .lines()
            .find_map(|l| l.strip_prefix(key)?.split_once('=').map(|(_, v)| v))
            .unwrap_or_else(|| panic!("{key} is not in the CMake cache"))
    };
    assert_eq!(Path::new(value("OPUS_URL:")), vendored_tarball());
    assert_eq!(
        value("OPUS_URL_HASH:"),
        concat!("SHA256=", env!("FREEDV_OPUS_SHA256"))
    );
    assert!(!out_dir().join("build/opus-download").exists());
}

/// One changed byte in the middle of the tarball stops the build on the hash, before Opus is
/// unpacked. (That the true tarball passes the same step is this crate's own build.)
#[test]
fn a_changed_tarball_stops_the_build() {
    let tmp = Path::new(env!("CARGO_TARGET_TMPDIR")).join("changed-tarball");
    if tmp.exists() {
        fs::remove_dir_all(&tmp).unwrap();
    }
    fs::create_dir_all(&tmp).unwrap();
    let mut bytes = fs::read(vendored_tarball()).unwrap();
    let middle = bytes.len() / 2;
    bytes[middle] ^= 1;
    let changed = tmp.join("opus-1.6.1.tar.gz");
    fs::write(&changed, bytes).unwrap();

    let build = tmp.join("build");
    let configured = Command::new("cmake")
        .arg("-S")
        .arg(out_dir().join("rade_c"))
        .arg("-B")
        .arg(&build)
        .args(["-G", "Unix Makefiles"])
        .arg(format!("-DOPUS_URL={}", changed.display()))
        .arg(concat!(
            "-DOPUS_URL_HASH=SHA256=",
            env!("FREEDV_OPUS_SHA256")
        ))
        .output()
        .unwrap();
    assert!(configured.status.success(), "{configured:?}");
    let built = Command::new("cmake")
        .arg("--build")
        .arg(&build)
        .args(["--target", "build_opus"])
        .output()
        .unwrap();
    let said = String::from_utf8([built.stdout, built.stderr].concat()).unwrap();
    assert!(!built.status.success(), "a changed tarball was accepted");
    assert!(said.contains(env!("FREEDV_OPUS_SHA256")), "{said}");
    assert!(
        !build
            .join("build_opus-prefix/src/build_opus/configure")
            .exists(),
        "the changed tarball was unpacked"
    );
}
