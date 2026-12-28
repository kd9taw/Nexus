//! Test-only. The listener a test's stand-in radio waits on, which ENDS WITH THE TEST.
//!
//! A stand-in rigctld is a thread that loops over `incoming()`. On a plain `TcpListener` that loop
//! has no end: the test returns, the thread stands in `accept` until the test program exits, and a
//! run of the whole crate piled up thousands of threads and used up the PC's local ports.
//!
//! [`listen`] takes the place of `TcpListener::bind("127.0.0.1:0").unwrap()` and is used the same
//! way. The thread that calls it owns the ending: when it is over, returned or panicked, the port
//! closes and `incoming()` yields nothing more, so the stand-in's thread runs out. Every test has a
//! thread of its own, so for a helper called from a test that is the end of the test, after the
//! test's own values (its `Rig`, its connections) are gone. **A server started from a thread the
//! test spawned ends with THAT thread**: one that must outlive it is started by the test itself.
//!
//! What this does not end: a connection the code under test still holds open. Its handler waits
//! for the next command, as rigctld's does.

use std::cell::RefCell;
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Weak};

/// A listener on a free loopback port, until the thread that asked for it is over.
pub(crate) fn listen() -> StandIn {
    over(TcpListener::bind("127.0.0.1:0").expect("a loopback port"))
}

/// [`listen`] on a listener the caller bound itself.
pub(crate) fn over(listener: TcpListener) -> StandIn {
    let open = Arc::new(Open {
        listener,
        over: AtomicBool::new(false),
    });
    MINE.with_borrow_mut(|mine| mine.0.push(Arc::downgrade(&open)));
    StandIn(open)
}

/// [`crate::rigctld_server::serve`] over `backend` that ends with the test, and its address.
pub(crate) fn rigctld(backend: Arc<dyn crate::rigctld_server::RigBackend>) -> SocketAddr {
    let listener = listen();
    let addr = listener.local_addr().unwrap();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let backend = Arc::clone(&backend);
            std::thread::spawn(move || crate::rigctld_server::serve_connection(stream, backend));
        }
    });
    addr
}

pub(crate) struct StandIn(Arc<Open>);

struct Open {
    listener: TcpListener,
    over: AtomicBool,
}

impl StandIn {
    pub(crate) fn local_addr(&self) -> std::io::Result<SocketAddr> {
        self.0.listener.local_addr()
    }

    pub(crate) fn accept(&self) -> std::io::Result<(TcpStream, SocketAddr)> {
        let came = self.0.listener.accept();
        if self.0.over.load(Ordering::SeqCst) {
            return Err(std::io::Error::other("the test is over"));
        }
        came
    }

    pub(crate) fn incoming(&self) -> impl Iterator<Item = std::io::Result<TcpStream>> + '_ {
        std::iter::from_fn(|| match self.accept() {
            Err(_) if self.0.over.load(Ordering::SeqCst) => None,
            came => Some(came.map(|(stream, _)| stream)),
        })
    }
}

/// The stand-ins one thread started. Weak: a stand-in whose thread is done with its listener frees
/// the port at once, as a plain `TcpListener` does.
struct Mine(Vec<Weak<Open>>);

thread_local! {
    static MINE: RefCell<Mine> = const { RefCell::new(Mine(Vec::new())) };
}

impl Drop for Mine {
    fn drop(&mut self) {
        for open in self.0.iter().filter_map(Weak::upgrade) {
            open.over.store(true, Ordering::SeqCst);
            wake(&open.listener);
        }
    }
}

/// Bring a thread standing in `accept` back. A shutdown does it on Linux and takes no port of its
/// own; elsewhere it takes a connection.
fn wake(listener: &TcpListener) {
    #[cfg(target_os = "linux")]
    {
        use std::os::fd::AsRawFd;
        // SAFETY: `listener` keeps the descriptor open for the whole call.
        unsafe { libc::shutdown(listener.as_raw_fd(), libc::SHUT_RDWR) };
    }
    #[cfg(not(target_os = "linux"))]
    if let Ok(at) = listener.local_addr() {
        let _ = TcpStream::connect(at);
    }
}

mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    /// Fifty tests end, half of them by a panic, and not one stand-in of theirs is left: every
    /// thread is gone and every port is closed.
    #[test]
    fn a_stand_in_ends_with_its_test_passed_or_failed() {
        let left = Arc::new(());
        for n in 0..50 {
            let left = Arc::clone(&left);
            let test = std::thread::spawn(move || {
                let listener = listen();
                let addr = listener.local_addr().unwrap();
                std::thread::spawn(move || {
                    // Dropped in reverse: the listener has closed once `_here` goes.
                    let _here = left;
                    let listener = listener;
                    for stream in listener.incoming() {
                        let Ok(stream) = stream else { break };
                        drop(stream);
                    }
                });
                TcpStream::connect(addr).expect("served while its test runs");
                if n % 2 == 1 {
                    std::panic::resume_unwind(Box::new("a failed test"));
                }
            });
            assert_eq!(test.join().is_err(), n % 2 == 1);
        }
        let until = Instant::now() + Duration::from_secs(10);
        while Arc::strong_count(&left) > 1 && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(1));
        }
        assert_eq!(Arc::strong_count(&left) - 1, 0, "stand-ins left behind");
    }
}
