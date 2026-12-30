//! ⛔ The radio is unkeyed when Nexus dies. A radio keyed by CAT stays keyed until its own time-out
//! when the process ends without the quit: by C's `exit` (a Fortran `STOP` is one) or by a native
//! crash. Here the dying thread raises [`SHUTDOWN`], as the quit does, and waits while the radio
//! loop, on its own thread, sends the unkey: only while a key of Nexus's may be out ([`KEY_OUT`]),
//! and no longer than the quit waits, 3 s.
//!
//! ⛔ A crashed thread may hold any lock and may have broken the heap, so nothing here takes a
//! lock, allocates or talks to the radio: atomics, the clock and a sleep, no more, which a signal
//! handler may use.
//!
//! Not covered: `abort` and a corrupted heap on Windows (they pass no filter), the radio loop's own
//! thread dying (nobody is left to send the unkey) or needing a lock the dead thread holds (the wait
//! runs out), a second thread crashing during the wait (heavy heap damage does that), a process
//! killed from outside, a key another program sent through Nexus's shared CAT, and a message the
//! radio's own keyer or voice memory is playing.

use crate::rig::{DYING, KEY_OUT};
use crate::service::{SHUTDOWN, SHUTDOWN_DONE};
#[cfg(unix)]
use libc::{SIGABRT, SIGBUS, SIGFPE, SIGILL, SIGSEGV, SIGTRAP};
use std::sync::atomic::Ordering::SeqCst;

extern "C" {
    fn atexit(f: extern "C" fn()) -> std::ffi::c_int;
}

/// Have the radio loop unkey, and wait for it. Once the quit has run, or in a second crash during
/// the wait, SHUTDOWN is up already and this returns at once.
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

/// What each signal did before [`install`], by number.
#[cfg(unix)]
static mut BEFORE: [libc::sigaction; 32] = unsafe { std::mem::zeroed() };

/// A crash. What handled the signal before is put back first, so the process then ends as it
/// always did: a bad memory access happens again on return, the other signals are sent again.
#[cfg(unix)]
unsafe extern "C" fn crashed(sig: libc::c_int) {
    libc::sigaction(sig, &raw const BEFORE[sig as usize], std::ptr::null_mut());
    unkey();
    if sig != SIGSEGV && sig != SIGBUS {
        libc::raise(sig);
    }
}

#[cfg(windows)]
extern "system" {
    fn SetUnhandledExceptionFilter(f: extern "system" fn(*const u8) -> i32) -> *const u8;
}

/// A crash nothing in the process handled: Windows asks this filter last, after the crash report is
/// written, where a first look (as the report's) would also see faults that are handled. 0 = Windows
/// goes on to its own crash handling. It replaces the filter of the C start-up code, which has
/// nothing to do here.
#[cfg(windows)]
extern "system" fn crashed(_: *const u8) -> i32 {
    unkey();
    0
}

/// Unkey the radio if the process dies from here on. Call it ONCE, where the radio loop starts: a
/// second call would put this handler back in place of the old one, and a crash would never end. A
/// process without a loop ends as it always did.
pub fn install() {
    unsafe {
        atexit(unkey);
        #[cfg(windows)]
        SetUnhandledExceptionFilter(crashed);
        #[cfg(unix)]
        for sig in [SIGSEGV, SIGBUS, SIGILL, SIGFPE, SIGABRT, SIGTRAP] {
            let mut action: libc::sigaction = std::mem::zeroed();
            action.sa_sigaction = crashed as *const () as usize;
            action.sa_flags = libc::SA_ONSTACK;
            libc::sigaction(sig, &action, &raw mut BEFORE[sig as usize]);
        }
    }
}
