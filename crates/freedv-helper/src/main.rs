//! `nexus-radev2`: FreeDV's RADE V2 as a program of its own, for Nexus to start and talk to.
//!
//! Speech and radio audio go in on stdin and come out on stdout. [`protocol`] says how, and what
//! the program does when it is behind, is told nonsense, or is no longer wanted.
//!
//! **It cannot key a radio.** It opens no device, no file and no connection: `tests/sealed.rs`
//! watches every system call it makes. It hands out modem audio only in answer to speech, and
//! putting that audio on the air, with every check that needs, is Nexus's business.
//!
//! It is a program and not a part of Nexus for two reasons: the library brings an Opus whose names
//! clash with the one Nexus Remote uses, and nothing that goes wrong in here can stop Nexus.
//!
//! Two threads. The one in [`program`] owns the modem and does the work in order. The other
//! ([`inbox`]) only reads, so it always notices when stdin closes.
//!
//! Where the library is not built (see `build.rs`) none of this is, and the program only says so.

#[cfg(all(freedv_built, callsign))]
mod callsign;
#[cfg(all(freedv_built, not(callsign)))]
#[path = "no_callsign.rs"]
mod callsign;
#[cfg(freedv_built)]
mod doubt;
#[cfg(freedv_built)]
mod end;
#[cfg(freedv_built)]
mod inbox;
#[cfg(freedv_built)]
mod modem;
#[cfg(freedv_built)]
mod program;
#[cfg(freedv_built)]
mod protocol;

#[cfg(freedv_built)]
fn main() {
    program::run();
}

#[cfg(not(freedv_built))]
fn main() {
    eprintln!("nexus-radev2 was built without the FreeDV library: it has not been tried here");
    std::process::exit(2);
}
