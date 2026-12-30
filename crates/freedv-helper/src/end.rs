//! Ending the program, by a road that waits for nobody.
//!
//! The usual one, `std::process::exit`, runs C's own `exit`. That waits for the lock on every C
//! stream, so a thread stuck in a write that nobody reads would keep the program alive.
//!
//! Nothing is left unwritten by it: every frame is flushed as it is said, and the library has no
//! file and nothing on stdout.

/// End now, whatever the other threads are doing. On Windows this is only compiled so far: the
/// program has not been run there.
pub fn end(code: i32) -> ! {
    #[cfg(unix)]
    {
        extern "C" {
            fn _exit(code: i32) -> !;
        }
        // Safety: it takes any number, and does not return.
        unsafe { _exit(code) }
    }
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        extern "system" {
            fn GetCurrentProcess() -> *mut std::ffi::c_void;
            fn TerminateProcess(process: *mut std::ffi::c_void, code: u32) -> i32;
        }
        // Safety: the handle stands for this process and is always good.
        unsafe { TerminateProcess(GetCurrentProcess(), code as u32) };
        std::process::abort() // never reached
    }
}

/// End in a second at the latest. For just before words on stderr, where a write may get stuck.
pub fn end_within_a_second(code: i32) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(1));
        end(code);
    });
}

/// A panic in either thread ends the program. With one thread gone the other would wait for ever,
/// and Nexus would see a program that lives and says nothing.
pub fn end_on_panic() {
    let report = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        end_within_a_second(PANICKED);
        report(info);
        end(PANICKED);
    }));
}

const PANICKED: i32 = 101;

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::{c_char, c_int};
    use std::process::{Command, Stdio};
    use std::sync::mpsc::channel;
    use std::time::{Duration, Instant};

    extern "C" {
        fn puts(text: *const c_char) -> c_int;
    }

    /// Set in the copy of this test program that is to get stuck and then end.
    const STUCK: &str = "NEXUS_FREEDV_TEST_STUCK";

    fn is_the_stuck_one() -> bool {
        std::env::var_os(STUCK).is_some()
    }

    /// Run the test `name` again as a program of its own, whose stdout and stderr nobody reads. How
    /// long it took from its start to its end.
    fn stuck(name: &str, code: i32) -> Duration {
        let start = Instant::now();
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args([name, "--exact", "--nocapture"])
            .env(STUCK, "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        while start.elapsed() < Duration::from_secs(20) {
            if let Some(status) = child.try_wait().unwrap() {
                assert_eq!(status.code(), Some(code));
                return start.elapsed();
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        child.kill().unwrap();
        child.wait().unwrap();
        panic!("it does not end");
    }

    /// Do `one` again and again on another thread, until it gets stuck.
    fn until_it_sticks(one: impl Fn() + Send + 'static) {
        let (tell, done) = channel();
        std::thread::spawn(move || loop {
            one();
            tell.send(()).unwrap();
        });
        while done.recv_timeout(Duration::from_millis(500)).is_ok() {}
    }

    /// C keeps a lock on a stream while it writes, and C's own `exit` waits for every such lock.
    #[test]
    fn it_ends_while_c_is_stuck_in_a_write() {
        if is_the_stuck_one() {
            // Safety: a C string, and `puts` may be called on any thread.
            until_it_sticks(|| unsafe {
                puts(c"nobody reads this".as_ptr());
            });
            end(7);
        }
        stuck("end::tests::it_ends_while_c_is_stuck_in_a_write", 7);
    }

    /// The words of a panic go to stderr. When they do not fit there, the program still ends.
    #[test]
    fn a_panic_ends_it_with_nobody_reading() {
        if is_the_stuck_one() {
            until_it_sticks(|| eprintln!("nobody reads this"));
            end_on_panic();
            let _ = std::thread::spawn(|| panic!("on purpose")).join();
            std::thread::park();
        }
        stuck("end::tests::a_panic_ends_it_with_nobody_reading", PANICKED);
    }
}
