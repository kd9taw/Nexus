//! Test only: a capture source that never lets its ring run empty.
//!
//! A real card delivers at its sample rate, so a drain always catches up with it. ALSA's `null`
//! device does not: it hands over audio as fast as it is asked, and a drain that popped until the
//! ring was empty never ended. [`RefillingRing`] is that source, made countable.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;

use crate::monitor::SpscRing;

/// A full ring whose producer thread adds a sample for each one taken. It gives up after 64 times
/// the ring's capacity, so a drain that would never end fails its test instead of hanging it.
pub(crate) struct RefillingRing {
    ring: Arc<SpscRing>,
    stop: Arc<AtomicBool>,
    added: Arc<AtomicUsize>,
    producer: JoinHandle<()>,
}

impl RefillingRing {
    pub(crate) fn start(ring: Arc<SpscRing>) -> Self {
        while ring.push(0.01) {}
        let stop = Arc::new(AtomicBool::new(false));
        let added = Arc::new(AtomicUsize::new(0));
        let producer = {
            let (ring, stop, added) = (ring.clone(), stop.clone(), added.clone());
            std::thread::spawn(move || {
                let mut left = 64 * ring.capacity();
                while left > 0 && !stop.load(Ordering::Acquire) {
                    if ring.push(0.01) {
                        left -= 1;
                        added.fetch_add(1, Ordering::Relaxed);
                    } else {
                        std::hint::spin_loop();
                    }
                }
            })
        };
        Self {
            ring,
            stop,
            added,
            producer,
        }
    }

    /// Stop the source, and count the samples the consumer took while it ran.
    pub(crate) fn taken(self) -> usize {
        self.stop.store(true, Ordering::Release);
        self.producer.join().unwrap();
        self.ring.capacity() + self.added.load(Ordering::Relaxed) - self.ring.len()
    }
}
