//! ⛔ The radio is unkeyed when Nexus dies. A radio keyed by CAT stays keyed until its own time-out
//! when the process ends without the quit, by C's `exit` (a Fortran `STOP` is one). Here the dying
//! thread raises [`SHUTDOWN`], as the quit does, and waits while the radio loop, on its own thread,
//! sends the unkey: only while a key of Nexus's may be out ([`KEY_OUT`]), and no longer than the
//! quit waits, 3 s. It may hold any lock, so nothing here takes one.
//!
//! Not covered: a native crash, the radio loop's own thread dying (nobody is
//! left to send the unkey) or needing a lock the dead thread holds (the wait runs out), a process
//! killed from outside, and a message the radio's own keyer or voice memory is playing.

use crate::rig::{DYING, KEY_OUT};
use crate::service::{SHUTDOWN, SHUTDOWN_DONE};
use std::sync::atomic::Ordering::SeqCst;

extern "C" {
    fn atexit(f: extern "C" fn()) -> std::ffi::c_int;
}

/// Have the radio loop unkey, and wait for it. Once the quit has run, SHUTDOWN is up already
/// and this returns at once.
extern "C" fn unkey() {
    let dying = std::time::Instant::now();
    if SHUTDOWN.swap(true, SeqCst) {
        return;
    }
    DYING.store(true, SeqCst);
    while KEY_OUT.load(SeqCst) && !SHUTDOWN_DONE.load(SeqCst) && dying.elapsed().as_secs() < 3 {
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

/// Unkey the radio if the process dies from here on. Called once, where the radio loop starts: a
/// process without one ends as it always did.
pub fn install() {
    unsafe {
        atexit(unkey);
    }
}
