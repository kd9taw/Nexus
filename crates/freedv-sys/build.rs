//! Build rade_c (FreeDV's RADE library) and its private Opus from `vendor/`, with no network.
//!
//! * `vendor/rade_c/` is upstream's source at its tag v2.0.0, as published. It is copied into
//!   `OUT_DIR` and `vendor/rade_c-v2-only.patch` is applied to the copy, never to `vendor/`.
//! * `vendor/opus-1.6.1.tar.gz` is Xiph.Org's release tarball. rade_c's own CMake builds Opus from
//!   it and stops if its SHA-256 is not the one below. Given a local file, that CMake downloads
//!   nothing.
//! * `vendor/freedv-backend/` is the callsign code, four files at upstream's tag v2.0.0. It is
//!   copied beside `callsign/util/`, Nexus's own lock and empty log macros, which stand where
//!   `rade_text.cpp` includes two headers that are not carried.
//! * `quiet/` is Nexus's own too: rade_c is compiled with its messages on stderr left out.
//!
//! **This Opus is not Nexus's Opus.** It has the neural speech code on, and Nexus Remote's
//! (`opusic-sys`, through `tempo-codec`) has it off. Both define the same symbols, so no program
//! may link both: `tests/vendored.rs` refuses a crate that depends on the two.
//!
//! Needs `cmake`, `make`, `sh`, `patch` and a C and C++ compiler.
//!
//! Built for each platform Nexus has a package for: on that platform itself, and for Windows also on
//! x86-64 Linux (MinGW). `vendor/README.md` says how far each was tried. **Anywhere else the library
//! is left out**: Cargo shows a warning, this crate is empty (`cfg(freedv_built)` is off), and the
//! rest of the workspace builds. A new platform goes into the list in `main` and into
//! `src-tauri/freedv_gate.rs`.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

const OPUS_TARBALL: &str = "opus-1.6.1.tar.gz";
const OPUS_SHA256: &str = "6ffcb593207be92584df15b32466ed64bbec99109f007c82205f0194572411a1";
const MINGW_GCC: &str = "x86_64-w64-mingw32-gcc";

fn main() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let vendor = manifest
        .join("../../vendor")
        .canonicalize()
        .expect("locate vendor/");
    let rade = vendor.join("rade_c");
    let patch = vendor.join("rade_c-v2-only.patch");
    let opus = vendor.join(OPUS_TARBALL);
    let backend = vendor.join("freedv-backend");
    let stand_ins = manifest.join("callsign");
    let quiet = manifest.join("quiet");
    for input in [&rade, &patch, &opus, &backend, &stand_ins, &quiet] {
        println!("cargo:rerun-if-changed={}", input.display());
    }
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rustc-env=FREEDV_OPUS_SHA256={OPUS_SHA256}");
    println!("cargo:rustc-check-cfg=cfg(freedv_built)");

    let (host, target) = (env::var("HOST").unwrap(), env::var("TARGET").unwrap());
    let packaged = [
        "x86_64-unknown-linux-gnu",
        "aarch64-unknown-linux-gnu",
        "aarch64-apple-darwin",
        "x86_64-apple-darwin",
        "x86_64-pc-windows-gnu",
    ];
    let cross = ("x86_64-unknown-linux-gnu", "x86_64-pc-windows-gnu");
    let known = host == target && packaged.contains(&target.as_str());
    if !known && (host.as_str(), target.as_str()) != cross {
        println!(
            "cargo:warning=The FreeDV library is left out: Nexus does not build it on {host} \
             for {target}. The rest of Nexus does not need it. See vendor/README.md."
        );
        return;
    }
    println!("cargo:rustc-cfg=freedv_built");
    // The same for the crates that depend on this one: their build scripts see DEP_RADE_BUILT.
    println!("cargo:built=1");

    let out = PathBuf::from(env::var("OUT_DIR").unwrap());
    let (src, build) = (out.join("rade_c"), out.join("build"));
    // From nothing each time: a second patch over an already patched copy would not apply.
    for dir in [&src, &build] {
        if dir.exists() {
            fs::remove_dir_all(dir).unwrap_or_else(|e| panic!("clear {}: {e}", dir.display()));
        }
    }
    copy_tree(&rade, &src);
    // -F0: every line of context must match, so a new upstream version cannot be half patched.
    run(Command::new("patch")
        .args(["-p1", "-F0", "-s", "-i"])
        .arg(&patch)
        .current_dir(&src));

    let windows = env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows");
    let mut cfg = Command::new("cmake");
    cfg.arg("-S").arg(&src).arg("-B").arg(&build);
    // Not Ninja: upstream runs Opus's own makefile as $(MAKE), which only a makefile can expand.
    cfg.args([
        "-G",
        if cfg!(windows) {
            "MSYS Makefiles"
        } else {
            "Unix Makefiles"
        },
        "-DCMAKE_BUILD_TYPE=Release",
        &format!("-DOPUS_URL={}", opus.display()),
        &format!("-DOPUS_URL_HASH=SHA256={OPUS_SHA256}"),
        &format!(
            "-DCMAKE_PROJECT_rade_c_INCLUDE={}",
            quiet.join("quiet.cmake").display()
        ),
    ]);
    if target == "x86_64-pc-windows-gnu" && !cfg!(windows) {
        cfg.arg(format!(
            "-DCMAKE_TOOLCHAIN_FILE={}",
            src.join("cmake/toolchain-mingw64.cmake").display()
        ));
    }
    run(&mut cfg);
    // The static library only. Upstream's shared librade is never built.
    run(Command::new("cmake").arg("--build").arg(&build).args([
        "--target",
        "rade_internal",
        "--parallel",
        &env::var("NUM_JOBS").unwrap_or_else(|_| "4".into()),
    ]));

    let cxx = build_callsign(&backend.join("src/pipeline"), &stand_ins, &out);

    println!(
        "cargo:rustc-link-search=native={}",
        build.join("src").display()
    );
    println!(
        "cargo:rustc-link-search=native={}",
        build
            .join("build_opus-prefix/src/build_opus/.libs")
            .display()
    );
    println!("cargo:rustc-link-lib=static=rade_internal");
    println!("cargo:rustc-link-lib=static=opus");
    if windows {
        // As upstream links it: Opus is compiled with _FORTIFY_SOURCE, whose checked string
        // functions some MinGW versions keep in libssp. Static, so no libssp-0.dll is needed.
        let gcc = if cfg!(windows) { "gcc" } else { MINGW_GCC };
        link_static(Path::new(gcc), "ssp");
        // libssp takes its random guard value from the system's CryptGenRandom.
        println!("cargo:rustc-link-lib=dylib=advapi32");
        // The C++ runtime, static for the same reason, and the threads library that MinGW's
        // "posix" compiler builds its mutex on (its "win32" one leaves it unused).
        link_static(&cxx, "stdc++");
        link_static(&cxx, "winpthread");
    } else {
        println!("cargo:rustc-link-lib=dylib=m");
    }
}

/// Compile `rade_text.cpp`, untouched, as `librade_text.a`. Returns the C++ compiler used.
fn build_callsign(pipeline: &Path, stand_ins: &Path, out: &Path) -> PathBuf {
    let src = out.join("callsign");
    if src.exists() {
        fs::remove_dir_all(&src).unwrap_or_else(|e| panic!("clear {}: {e}", src.display()));
    }
    copy_tree(stand_ins, &src);
    copy_tree(pipeline, &src.join("pipeline"));
    let mut cc = cc::Build::new();
    // C++20 as upstream builds it. Optimised in a debug build too: a decode that has not found
    // the start of a block tries eight positions every modem frame. NDEBUG as in rade_c's Release
    // build: without it the null-pointer asserts would put this machine's paths in the program.
    cc.cpp(true)
        .std("c++20")
        .opt_level(2)
        .define("NDEBUG", None)
        .warnings(false)
        .file(src.join("pipeline/rade_text.cpp"));
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        cc.cpp_link_stdlib(None); // main links it, statically
    }
    cc.compile("rade_text");
    cc.get_compiler().path().to_path_buf()
}

/// Link `lib<name>.a` from where the MinGW compiler keeps it.
fn link_static(compiler: &Path, name: &str) {
    let out = Command::new(compiler)
        .arg(format!("-print-file-name=lib{name}.a"))
        .output()
        .unwrap_or_else(|e| panic!("failed to run {}: {e}", compiler.display()));
    let path = PathBuf::from(String::from_utf8_lossy(&out.stdout).trim());
    match path.parent() {
        Some(dir) if path.is_absolute() => {
            println!("cargo:rustc-link-search=native={}", dir.display());
        }
        _ => panic!("{} reports no lib{name}.a", compiler.display()),
    }
    println!("cargo:rustc-link-lib=static={name}");
}

fn copy_tree(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap_or_else(|e| panic!("create {}: {e}", to.display()));
    for entry in fs::read_dir(from).unwrap_or_else(|e| panic!("read {}: {e}", from.display())) {
        let path = entry.unwrap().path();
        let dest = to.join(path.file_name().unwrap());
        if path.is_dir() {
            copy_tree(&path, &dest);
        } else {
            fs::copy(&path, &dest).unwrap_or_else(|e| panic!("copy {}: {e}", path.display()));
        }
    }
}

fn run(cmd: &mut Command) {
    let status = cmd
        .status()
        .unwrap_or_else(|e| panic!("failed to spawn {cmd:?}: {e}"));
    assert!(status.success(), "command failed: {cmd:?}");
}
