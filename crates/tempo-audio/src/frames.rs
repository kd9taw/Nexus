//! A rolling buffer of the most recent 4 seconds of received audio.
//!
//! Captured audio arrives continuously in small chunks; the FT1 decoder wants a
//! whole 4-second ([`FRAME_LEN`]) frame at each slot boundary. [`RxRing`] keeps
//! the latest `FRAME_LEN` samples; the runtime snapshots it once per RX slot.
//! The decoder performs its own fine timing search within the window, so exact
//! sub-sample alignment is not required here.

use std::collections::VecDeque;
use tempo_core::tempo_fast;

/// Samples in one 4-second frame at 12 kHz (= `tempo_fast::NMAX`).
pub const FRAME_LEN: usize = tempo_fast::NMAX;

/// How far short of its window a decode pass's new audio may fall and the pass still run
/// ([`RxRing::holds_fresh`]): 1 s at 12 kHz.
///
/// A card that has stopped delivers NOTHING, so any slack below the shortest pass's window
/// (MSK144's first early pass, 2 s) refuses it. What the slack must absorb is audio that is
/// due and not yet handed over: the capture buffer (`CAPTURE_BUFFER_MS`, 100 ms), the
/// loop's 20 ms tick, [`ARRIVAL_STEP_MS`], and a network source's burstiness. A steady delay
/// costs nothing (the window then holds the same count of samples, each a little older); only
/// the irregular part counts, and 1 s is several times all of it together.
pub const FRESH_SLACK_SAMPLES: usize = 12_000;

/// The finest step of [`RxRing`]'s arrival record (ms). A coarser record errs only towards
/// counting a little more audio as new, never less.
const ARRIVAL_STEP_MS: f64 = 100.0;

/// Rolling buffer holding the latest `cap` audio samples (one frame window).
///
/// `cap` is the tier's frame length — [`FRAME_LEN`] (48000, 4 s) for FT1, or the
/// longer DX1 capture window (15 s). The radio loop rebuilds the ring with the
/// right capacity when the operator switches tier.
#[derive(Debug)]
pub struct RxRing {
    buf: VecDeque<f32>,
    cap: usize,
    /// Samples ever pushed: the position one past the newest sample, counted from the ring's
    /// creation. Never reset, so a position names the same sample for as long as it is held.
    pushed: u64,
    /// `(loop ms, pushed)` noted by [`RxRing::note_arrivals`], oldest first, at most one per
    /// [`ARRIVAL_STEP_MS`]: how much audio had arrived by when. Kept for the ring's own span.
    arrivals: VecDeque<(f64, u64)>,
}

impl Default for RxRing {
    fn default() -> Self {
        Self::new()
    }
}

impl RxRing {
    /// A ring sized for an FT1 frame ([`FRAME_LEN`] samples).
    pub fn new() -> Self {
        Self::with_capacity(FRAME_LEN)
    }

    /// A ring holding the latest `cap` samples (the tier's frame window).
    pub fn with_capacity(cap: usize) -> Self {
        Self {
            buf: VecDeque::with_capacity(cap),
            cap,
            pushed: 0,
            arrivals: VecDeque::new(),
        }
    }

    /// The window length this ring retains.
    pub fn capacity(&self) -> usize {
        self.cap
    }

    /// Resize the retained window to `cap`, keeping the most recent samples.
    /// Used when the operator switches mode/tier (FT8 = 180000, FT4 = 72576,
    /// FT1 = 48000 samples) so the next decode frame is the right length.
    pub fn resize(&mut self, cap: usize) {
        self.cap = cap;
        while self.buf.len() > cap {
            self.buf.pop_front();
        }
        if cap > self.buf.capacity() {
            self.buf.reserve(cap - self.buf.len());
        }
    }

    /// Append captured samples, dropping the oldest beyond the capacity.
    pub fn push(&mut self, samples: &[f32]) {
        self.pushed += samples.len() as u64;
        self.buf.extend(samples.iter().copied());
        while self.buf.len() > self.cap {
            self.buf.pop_front();
        }
    }

    /// The current frame: exactly `cap` samples, front-zero-padded if we have
    /// not yet captured a full window.
    pub fn frame(&self) -> Vec<f32> {
        if self.buf.len() == self.cap {
            return self.buf.iter().copied().collect();
        }
        let mut out = vec![0.0f32; self.cap - self.buf.len()];
        out.extend(self.buf.iter().copied());
        out
    }

    /// A frame for the WSJT-X-style EARLY decode pass: the latest `n` captured
    /// samples placed at the START of the window (their true position relative
    /// to the slot boundary), zero-padded to `cap` at the TAIL. `frame()`
    /// front-pads instead — which would shift a partial slot's audio toward the
    /// window end and push every decode's dt out of the sync search range.
    /// Taking only the latest `n` also drops any tail of the PREVIOUS slot still
    /// rolling in the ring (consecutive RX slots), which would otherwise sit at
    /// the front of the window and corrupt the time alignment.
    pub fn frame_latest_padded(&self, n: usize) -> Vec<f32> {
        let take = n.min(self.buf.len()).min(self.cap);
        let skip = self.buf.len() - take;
        let mut out: Vec<f32> = self.buf.iter().skip(skip).copied().collect();
        out.resize(self.cap, 0.0);
        out
    }

    /// The position of [`RxRing::frame`]'s first sample now: `cap` before the newest. Below zero
    /// while fewer than `cap` samples were ever pushed, where the frame is front padding.
    pub fn frame_start(&self) -> i64 {
        self.pushed as i64 - self.cap as i64
    }

    /// The position one past the newest sample.
    pub fn pushed(&self) -> u64 {
        self.pushed
    }

    /// The position of the first sample [`RxRing::frame_latest_padded`]`(n)` takes now, for
    /// [`RxRing::frame_from`].
    pub fn latest_start(&self, n: usize) -> u64 {
        let take = n.min(self.buf.len()).min(self.cap);
        self.pushed - take as u64
    }

    /// How many samples from position `start` on are held, or `None` when `start` is no longer
    /// (or not yet) in the ring.
    pub fn held_from(&self, start: u64) -> Option<usize> {
        let oldest = self.pushed - self.buf.len() as u64;
        (start >= oldest && start <= self.pushed).then(|| (self.pushed - start) as usize)
    }

    /// Up to `n` samples from position `start` on, at the START of a `cap`-sample window, zero at
    /// the tail: [`RxRing::frame_latest_padded`]'s shape, anchored at a sample instead of at the
    /// newest one. Frames taken this way from one start are sample-aligned with each other, as
    /// WSJT-X's passes all read one buffer from the period's start. `None` when `start` is no
    /// longer held.
    pub fn frame_from(&self, start: u64, n: usize) -> Option<Vec<f32>> {
        let held = self.held_from(start)?;
        let skip = self.buf.len() - held;
        let mut out: Vec<f32> = self
            .buf
            .iter()
            .skip(skip)
            .take(n.min(self.cap))
            .copied()
            .collect();
        out.resize(self.cap, 0.0);
        Some(out)
    }

    /// The `len` samples that START `age_samples` before the newest sample: the window
    /// `[n − age, n − age + len)`. Front-zero-padded when the ring does not yet hold `age`
    /// samples (the `frame()` convention); tail-zero-padded when `age < len` (the window is
    /// not complete yet — zeros, never the future). Always exactly `len` long.
    ///
    /// The multi-speed JS8 scheduler's accessor: `age` = samples since that speed's cycle
    /// start, `len` = `speed.frames_needed()`, out of the one 36 s ring every speed shares.
    pub fn tail_window(&self, age_samples: usize, len: usize) -> Vec<f32> {
        let n = self.buf.len();
        let mut out = Vec::with_capacity(len);
        for i in 0..len {
            // Index into the ring of the i-th sample of the window, if it exists yet.
            let idx = (n as i64) - (age_samples as i64) + (i as i64);
            if idx >= 0 && (idx as usize) < n {
                out.push(self.buf[idx as usize]);
            } else {
                out.push(0.0);
            }
        }
        out
    }

    /// Note the loop's clock, `now_ms`, once a tick after that tick's capture is pushed, so
    /// [`RxRing::arrived_since`] can tell how much of what the ring holds came in when. A clock
    /// that steps back drops the notes it has passed.
    pub fn note_arrivals(&mut self, now_ms: f64) {
        while self.arrivals.back().is_some_and(|&(t, _)| t > now_ms) {
            self.arrivals.pop_back();
        }
        if self
            .arrivals
            .back()
            .is_none_or(|&(t, _)| now_ms - t >= ARRIVAL_STEP_MS)
        {
            self.arrivals.push_back((now_ms, self.pushed));
        }
        // The newest note at or before the span's start is kept: it answers for that moment.
        let span_ms = self.cap as f64 * 1000.0 / tempo_fast::SAMPLE_RATE as f64 + 2_000.0;
        while self.arrivals.len() >= 2 && self.arrivals[1].0 <= now_ms - span_ms {
            self.arrivals.pop_front();
        }
    }

    /// How many samples were pushed after the loop's clock read `since_ms`: everything pushed
    /// since the latest note at or before that moment (all of it when there is none, the ring
    /// being younger).
    pub fn arrived_since(&self, since_ms: f64) -> u64 {
        let before = self
            .arrivals
            .iter()
            .rev()
            .find(|&&(t, _)| t <= since_ms)
            .map_or(0, |&(_, pushed)| pushed);
        self.pushed - before
    }

    /// Whether a decode pass that reads the newest `n` samples at `now_ms` reads NEW audio: at
    /// least `n` less [`FRESH_SLACK_SAMPLES`] of them arrived in the `n` samples' own time before
    /// now. WSJT-X decodes a period only once its samples have come in (`Detector::writeData` →
    /// `dataSink`, which counts them up to the pass's moment), so audio the card handed over
    /// before the window began — a ring that stopped filling — is never decoded there, and must
    /// not be here.
    pub fn holds_fresh(&self, now_ms: f64, n: usize) -> bool {
        let n = n.min(self.cap);
        let span_ms = n as f64 * 1000.0 / tempo_fast::SAMPLE_RATE as f64;
        self.arrived_since(now_ms - span_ms) + FRESH_SLACK_SAMPLES as u64 >= n as u64
    }

    /// Whether a pass that WSJT-X runs at a sample count reads NEW audio: the newest `n` samples
    /// (the period so far) pass [`RxRing::holds_fresh`], or at least `at` samples arrived in
    /// their time, `at` being the count at which WSJT-X runs that pass.
    ///
    /// The second half is WSJT-X 3.0.2's own rule, and what it adds is a period whose audio
    /// started late (launch, a sound-card reopen, a mode change). `Detector::writeData` restarts
    /// its count at the first write and at each period's start (`Detector.cpp:59-65`,
    /// `kin = 0`) and adds every sample written (`:113`); `symspec` counts that in half-symbol
    /// steps (`symspec.f90:55-59`, `:86`), and `dataSink` calls the decoder when the step count
    /// equals the pass's (`mainwindow.cpp:2379-2382`). So a pass runs once `at` samples have
    /// arrived in the period, however late they began, if that is before the period ends: FT8's
    /// early pass (41 steps, 11.808 s) for audio that began up to 3.19 s late. Audio that arrived
    /// before the window counts for neither half, so a card that stopped still decodes nothing.
    pub fn holds_pass(&self, now_ms: f64, n: usize, at: usize) -> bool {
        let n = n.min(self.cap);
        let span_ms = n as f64 * 1000.0 / tempo_fast::SAMPLE_RATE as f64;
        self.holds_fresh(now_ms, n) || self.arrived_since(now_ms - span_ms) >= at as u64
    }

    /// Drop all but the newest `n` samples. Positions are unchanged: an older one is simply no
    /// longer held.
    pub fn keep_newest(&mut self, n: usize) {
        while self.buf.len() > n {
            self.buf.pop_front();
        }
    }

    pub fn len(&self) -> usize {
        self.buf.len()
    }
    pub fn is_empty(&self) -> bool {
        self.buf.is_empty()
    }
    pub fn is_full(&self) -> bool {
        self.buf.len() == self.cap
    }
    pub fn clear(&mut self) {
        self.buf.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_latest_padded_places_audio_at_front_with_zero_tail() {
        let mut r = RxRing::with_capacity(10);
        r.push(&[9.0, 9.0, 1.0, 2.0, 3.0]); // 9s = stale previous-slot tail
        let f = r.frame_latest_padded(3);
        assert_eq!(f.len(), 10, "always the full window length");
        assert_eq!(&f[..3], &[1.0, 2.0, 3.0], "latest n at the FRONT");
        assert!(f[3..].iter().all(|&x| x == 0.0), "zero TAIL padding");
        // Asking for more than captured takes everything, still tail-padded.
        let f = r.frame_latest_padded(99);
        assert_eq!(&f[..5], &[9.0, 9.0, 1.0, 2.0, 3.0]);
        assert!(f[5..].iter().all(|&x| x == 0.0));
    }

    /// A frame taken from a position is the frame `frame_latest_padded` took then, and frames
    /// taken from it later line up with it sample for sample, however much more has arrived; a
    /// position no longer held gives none.
    #[test]
    fn frames_from_one_position_line_up() {
        let mut r = RxRing::with_capacity(8);
        r.push(&[9.0, 9.0, 1.0, 2.0]); // 9s = the previous slot's tail
        let start = r.latest_start(2);
        assert_eq!(start, 2);
        assert_eq!(r.frame_from(start, 2), Some(r.frame_latest_padded(2)));
        r.push(&[3.0, 4.0, 5.0]);
        let f = r.frame_from(start, 4).unwrap();
        assert_eq!(
            &f[..4],
            &[1.0, 2.0, 3.0, 4.0],
            "from the same sample, later"
        );
        assert!(f[4..].iter().all(|&x| x == 0.0), "zero tail");
        assert_eq!(r.held_from(start), Some(5));
        assert_ne!(
            r.frame_latest_padded(4)[..4],
            f[..4],
            "control: the latest four have moved on"
        );
        r.push(&[6.0, 7.0, 8.0, 10.0]); // the ring drops 9, 9, 1, 2 and 3
        assert_eq!(r.held_from(start), None, "no longer held");
        assert_eq!(r.frame_from(start, 4), None);
        r.clear();
        assert_eq!(
            r.held_from(start),
            None,
            "a cleared ring holds nothing from before"
        );
    }

    /// `tail_window(age, len)` = the `len` samples starting `age` samples before the newest
    /// one — the multi-speed scheduler's [cycle_start, cycle_start + frames_needed) slice out
    /// of the 36 s JS8 ring. Front-zero-padded while the ring is still filling; tail-zero-
    /// padded when the window is not complete yet (age < len).
    #[test]
    fn tail_window_slices_a_completed_cycle_out_of_the_ring() {
        let mut r = RxRing::with_capacity(10);
        r.push(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0]);
        // Newest is 8.0; age 5 → start at 4.0; len 3 → [4, 5, 6].
        assert_eq!(r.tail_window(5, 3), vec![4.0, 5.0, 6.0]);
        // age == len: the window ends exactly at the newest sample.
        assert_eq!(r.tail_window(3, 3), vec![6.0, 7.0, 8.0]);
        // Window not complete yet (age < len): the missing tail is zeros, never the future.
        assert_eq!(r.tail_window(2, 4), vec![7.0, 8.0, 0.0, 0.0]);
        // Ring not yet holding `age` samples: front-zero-padded (the RxRing::frame convention).
        assert_eq!(r.tail_window(10, 4), vec![0.0, 0.0, 1.0, 2.0]);
        // Always exactly `len` long, even when the ring is empty.
        assert_eq!(
            RxRing::with_capacity(10).tail_window(6, 3),
            vec![0.0, 0.0, 0.0]
        );
    }

    #[test]
    fn frame_is_always_frame_len_and_holds_latest() {
        let mut r = RxRing::new();
        r.push(&[1.0; 1000]);
        let f = r.frame();
        assert_eq!(f.len(), FRAME_LEN);
        // Front zero-padded, latest samples at the end.
        assert_eq!(f[FRAME_LEN - 1], 1.0);
        assert_eq!(f[0], 0.0);

        // Overfill: keeps only the most recent FRAME_LEN.
        r.push(&vec![2.0; FRAME_LEN]);
        let f = r.frame();
        assert!(r.is_full());
        assert!(f.iter().all(|&x| x == 2.0));
    }

    /// A ring fed 100 ms of audio every 100 ms holds new audio for any window; one whose card
    /// stopped holds none for a window that starts after the stop, however much it still holds
    /// (#591); a burst that hands a whole window over at once is new audio too.
    #[test]
    fn fresh_audio_is_what_arrived_in_the_window() {
        let mut r = RxRing::with_capacity(180_000);
        let mut now = 0.0;
        for _ in 0..150 {
            now += 100.0;
            r.push(&[0.0; 1_200]);
            r.note_arrivals(now);
        }
        assert!(
            r.holds_fresh(now, 180_000),
            "a steady card fills its window"
        );
        assert!(r.holds_fresh(now, 141_696), "the early pass's window too");
        // The card stops; the clock runs on.
        for _ in 0..150 {
            now += 100.0;
            r.note_arrivals(now);
        }
        assert!(r.is_full(), "the ring still holds the old 15 s");
        assert_eq!(r.arrived_since(now - 15_000.0), 0);
        assert!(!r.holds_fresh(now, 180_000), "none of it is new");
        assert!(!r.holds_fresh(now, 24_000), "not even for a 2 s pass");
        // A burst: the whole window handed over in one tick.
        now += 100.0;
        r.push(&[0.0; 180_000]);
        r.note_arrivals(now);
        assert!(r.holds_fresh(now, 180_000));
    }

    /// The slack: a window may be up to 1 s short of new audio and still decode; more is not.
    #[test]
    fn fresh_audio_allows_one_second_short() {
        let fed = |ms: f64| {
            let mut r = RxRing::with_capacity(180_000);
            let mut now = 0.0;
            while now < 30_000.0 {
                now += 100.0;
                if now <= ms {
                    r.push(&[0.0; 1_200]);
                }
                r.note_arrivals(now);
            }
            r.holds_fresh(now, 180_000)
        };
        assert!(fed(29_100.0), "0.9 s short");
        assert!(!fed(28_800.0), "1.2 s short");
    }

    /// Keeping the newest samples drops the older ones and leaves every position meaning the
    /// same sample.
    #[test]
    fn keep_newest_drops_the_oldest() {
        let mut r = RxRing::with_capacity(8);
        r.push(&[1.0, 2.0, 3.0, 4.0, 5.0]);
        let start = r.latest_start(2);
        r.keep_newest(3);
        assert_eq!(r.len(), 3);
        assert_eq!(r.frame_from(start, 2).unwrap()[..2], [4.0, 5.0]);
        assert_eq!(r.held_from(0), None, "the first sample is gone");
        r.keep_newest(10);
        assert_eq!(r.len(), 3, "keeping more than is held drops nothing");
    }

    /// A clock that steps back drops the notes it has passed, so it never reads audio noted
    /// "later" as older than a window.
    #[test]
    fn a_clock_stepping_back_drops_later_notes() {
        let mut r = RxRing::with_capacity(48_000);
        r.push(&[0.0; 1_200]);
        r.note_arrivals(10_000.0);
        r.push(&[0.0; 1_200]);
        r.note_arrivals(5_000.0);
        assert_eq!(
            r.arrived_since(5_000.0),
            0,
            "the note at the new now answers for it"
        );
        assert_eq!(r.arrived_since(4_999.0), 2_400);
    }

    #[test]
    fn full_slot_ring_keeps_the_signal_head_unlike_an_nmax_ring() {
        // FT4: the slot (90000 = 7.5 s) is longer than the decode frame
        // (NMAX = 72576 = 6.048 s). The signal sits at the slot HEAD (leading
        // Costas sync). A ring sized to the FULL SLOT retains the head; a ring
        // sized to only NMAX keeps the slot TAIL and drops the head — the bug.
        const NMAX: usize = 72_576;
        const SLOT: usize = 90_000;
        let lead = SLOT - NMAX; // 17424 = the head an NMAX ring drops
                                // Mark the leading sync (2.0) distinctly from the signal body (1.0).
        let mut sig = vec![2.0f32; lead];
        sig.extend(std::iter::repeat_n(1.0f32, SLOT - lead));

        // Full-slot ring (the fix): the leading sync is retained at the head.
        let mut good = RxRing::with_capacity(SLOT);
        good.push(&sig);
        let f = good.frame();
        assert_eq!(f.len(), SLOT);
        assert_eq!(f[0], 2.0, "full-slot ring retains the leading sync");

        // NMAX-sized ring (the old bug): keeps the latest NMAX = the slot tail, so
        // the leading sync is gone entirely.
        let mut buggy = RxRing::with_capacity(NMAX);
        buggy.push(&sig);
        assert_eq!(buggy.frame()[0], 1.0, "NMAX ring starts mid-signal");
        assert!(
            !buggy.frame().contains(&2.0),
            "NMAX ring has dropped the leading sync entirely (the bug)"
        );
    }
}
