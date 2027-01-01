//! Says what is in the tree and in the library, as `cfg`s.
//!
//! * `freedv_built`: `freedv-sys` built the library here. Where it left it out, this program is left
//!   out too: what is built in its place says so and ends.
//! * `callsign`: the callsign code is there. Without `vendor/freedv-backend/` the program builds and
//!   works the same, but sends and hears no callsign.

use std::path::Path;

fn main() {
    let vendored = "../../vendor/freedv-backend";
    println!("cargo:rerun-if-changed={vendored}");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rustc-check-cfg=cfg(freedv_built, callsign)");
    // freedv-sys's build script says this to the crates that depend on it.
    if std::env::var_os("DEP_RADE_BUILT").is_some() {
        println!("cargo:rustc-cfg=freedv_built");
    }
    if Path::new(vendored).exists() {
        println!("cargo:rustc-cfg=callsign");
    }
}
