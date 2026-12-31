//! Optional, bounded copies of received sound-card audio for a media consumer.
//!
//! The existing RX DSP thread owns the capture ring. This feed never drains that
//! ring and owns no Engine, CAT, microphone, playback device or transmit handle.
//! An idle feed copies nothing; a slow consumer loses media instead of delaying the
//! spectrum or decoder. What is published while the consumer holds the lock waits on
//! the producer's side for the next publication. Opening this local seam is not a
//! Remote permission: a network adapter must separately authorize and retire its reader.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const MAX_BLOCK_MS: usize = 100;
const MAX_BUFFER_MS: usize = 200;
/// Beside the limit on samples. A producer that hands its audio over in pieces of 20 ms leaves a short
/// piece at the end of most ticks, so there are twice as many as there are ticks.
const MAX_BLOCKS: usize = 32;
/// Age since publication by the RX DSP thread, not a hardware capture timestamp.
pub const MAX_MEDIA_AGE: Duration = Duration::from_millis(200);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ReceiveSource {
    pub epoch: u64,
    pub rate: u32,
}
impl ReceiveSource {
    fn valid(self) -> bool {
        self.epoch > 0 && (8_000..=192_000).contains(&self.rate)
    }
    fn samples_for(self, ms: usize) -> usize {
        self.rate as usize * ms / 1000
    }
}

/// The resolved capture stream's device label, obtained by its backend at open.
/// This identifies the opened OS endpoint, not the physical cable or upstream
/// routing of a virtual device. Kept local; not part of any browser DTO.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CaptureInput {
    pub device: String,
    pub system_default: bool,
}

/// Native ownership at capture open. The requested choice is retained even when
/// startup recovery opened System default instead. A descriptor is not a grant.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReceiveOrigin {
    pub radio_id: u32,
    pub requested_input: String,
    pub input: CaptureInput,
}
impl ReceiveOrigin {
    pub fn from_open(
        radio_id: Option<u32>,
        requested_input: &str,
        input: Option<CaptureInput>,
    ) -> Option<Self> {
        let input = input.filter(|input| !input.device.trim().is_empty())?;
        Some(Self {
            radio_id: radio_id?,
            requested_input: requested_input.to_owned(),
            input,
        })
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReceiveDescription {
    pub source: ReceiveSource,
    pub origin: Option<ReceiveOrigin>,
}

#[derive(Debug)]
pub struct ReceiveBlock {
    pub source: ReceiveSource,
    pub published_at: Instant,
    /// How many samples were lost just before these. Whoever must not lose time puts as much silence
    /// in their place.
    pub missing: usize,
    /// Device-rate mono samples, after the existing phase-coherent fold and RX gain.
    pub samples: Vec<f32>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReceiveError {
    SourceUnavailable,
    SourceChanged,
    InUse,
    Ended,
}

#[derive(Default)]
struct State {
    source: Option<ReceiveSource>,
    origin: Option<ReceiveOrigin>,
    next_reader: u64,
    reader: Option<u64>,
    primed: bool,
    blocks: VecDeque<ReceiveBlock>,
    samples: usize,
    /// Samples lost after the last of `blocks`.
    missing: usize,
}
impl State {
    fn clear(&mut self) {
        self.blocks.clear();
        self.samples = 0;
        self.missing = 0;
    }
    fn retire(&mut self) {
        self.reader = None;
        self.primed = false;
        self.clear();
    }
    fn pop(&mut self) -> Option<ReceiveBlock> {
        let block = self.blocks.pop_front()?;
        self.samples -= block.samples.len();
        Some(block)
    }
    fn push(&mut self, mut block: ReceiveBlock) {
        block.missing += std::mem::take(&mut self.missing);
        self.samples += block.samples.len();
        self.blocks.push_back(block);
    }
}

#[derive(Default)]
pub struct ReceiveAudioFeed {
    active: AtomicBool,
    /// The epoch of `state.source`, 0 without one: what another source publishes is not even kept.
    epoch: AtomicU64,
    state: Mutex<State>,
    /// What was published while the reader held `state`, for the next publication to hand over. Only
    /// the producer takes this lock, and only the blocks in it are used. A new reader gets none of it.
    late: Mutex<State>,
    /// See [`Self::lost`], in microseconds.
    lost: AtomicU64,
}
impl ReceiveAudioFeed {
    /// How much audio was published for a reader and never reached one, since this feed was made:
    /// too much at once, or too old. What a new reader does not get by design, and what goes with its
    /// source, is not counted.
    pub fn lost(&self) -> Duration {
        Duration::from_micros(self.lost.load(Ordering::Relaxed))
    }

    fn lose(&self, source: ReceiveSource, samples: usize) {
        let us = samples as u64 * 1_000_000 / u64::from(source.rate.max(1));
        self.lost.fetch_add(us, Ordering::Relaxed);
    }

    pub fn source(&self) -> Option<ReceiveSource> {
        self.state.lock().ok().and_then(|state| state.source)
    }

    /// One atomic snapshot of source generation and native capture ownership.
    /// An unnamed/mock backend can serve local DSP without media provenance.
    pub fn describe(&self) -> Option<ReceiveDescription> {
        let state = self.state.lock().ok()?;
        Some(ReceiveDescription {
            source: state.source?,
            origin: state.origin.clone(),
        })
    }

    /// One reader per local feed. Source identity must come from this station;
    /// neither a browser-supplied rate nor a stale epoch can select another input.
    /// Subscription starts empty and discards its first producer batch, including
    /// samples the DSP thread might already have drained before the subscription.
    pub fn subscribe(
        self: &Arc<Self>,
        expected: ReceiveSource,
    ) -> Result<ReceiveAudioReader, ReceiveError> {
        let mut state = self.state.lock().map_err(|_| ReceiveError::Ended)?;
        let source = state.source.ok_or(ReceiveError::SourceUnavailable)?;
        if source != expected {
            return Err(ReceiveError::SourceChanged);
        }
        if state.reader.is_some() {
            return Err(ReceiveError::InUse);
        }
        let reader = state
            .next_reader
            .checked_add(1)
            .ok_or(ReceiveError::Ended)?;
        state.next_reader = reader;
        state.reader = Some(reader);
        state.primed = false;
        state.clear();
        self.active.store(true, Ordering::Release);
        Ok(ReceiveAudioReader {
            feed: self.clone(),
            reader,
            source,
        })
    }

    /// Called with the capture-source publication, never from an audio callback.
    pub fn replace_source(&self, source: Option<ReceiveSource>) {
        self.replace_source_with_origin(source, None);
    }

    pub fn replace_source_with_origin(
        &self,
        source: Option<ReceiveSource>,
        origin: Option<ReceiveOrigin>,
    ) {
        if let Ok(mut state) = self.state.lock() {
            state.retire();
            state.source = source.filter(|source| source.valid());
            state.origin = state.source.and(origin);
            let epoch = state.source.map_or(0, |source| source.epoch);
            self.epoch.store(epoch, Ordering::Release);
            self.active.store(false, Ordering::Release);
        } else {
            self.active.store(false, Ordering::Release);
        }
    }

    /// RX DSP producer only. No network/consumer can make this call wait. The
    /// largest copied block and the total retained samples are both bounded.
    pub fn publish(&self, source: ReceiveSource, at: Instant, samples: &[f32]) {
        self.publish_in(source, at, samples, samples.len());
    }

    /// The same, in blocks of 20 ms: a batch longer than the largest block, after a moment in which the
    /// computer stood still, is then not thrown away. The first batch of a reader is still discarded
    /// whole.
    pub fn publish_batch(&self, source: ReceiveSource, at: Instant, samples: &[f32]) {
        self.publish_in(source, at, samples, source.samples_for(20));
    }

    fn publish_in(&self, source: ReceiveSource, at: Instant, samples: &[f32], piece: usize) {
        if !self.active.load(Ordering::Acquire)
            || self.epoch.load(Ordering::Acquire) != source.epoch
            || samples.is_empty()
        {
            return;
        }
        // Taken by nobody else but for a moment in which the source changes.
        let Ok(mut late) = self.late.try_lock() else {
            self.lose(source, samples.len());
            return;
        };
        let Ok(mut state) = self.state.try_lock() else {
            self.take(&mut late, source, at, samples, piece);
            return;
        };
        if state.source != Some(source) || state.reader.is_none() {
            return;
        }
        if !state.primed {
            state.primed = true;
            late.clear();
            return;
        }
        while let Some(block) = late.pop() {
            if block.source == source {
                self.keep(&mut state, block);
            }
        }
        state.missing += std::mem::take(&mut late.missing);
        self.take(&mut state, source, at, samples, piece);
    }

    fn take(
        &self,
        queue: &mut State,
        source: ReceiveSource,
        at: Instant,
        samples: &[f32],
        piece: usize,
    ) {
        if samples.len().min(piece) > source.samples_for(MAX_BLOCK_MS)
            || samples.iter().any(|sample| !sample.is_finite())
        {
            while let Some(block) = queue.pop() {
                self.miss(queue, &block);
            }
            self.lose(source, samples.len());
            queue.missing += samples.len();
            return;
        }
        for samples in samples.chunks(piece.max(1)) {
            let block = ReceiveBlock {
                source,
                published_at: at,
                missing: 0,
                samples: samples.to_vec(),
            };
            self.keep(queue, block);
        }
    }

    fn keep(&self, queue: &mut State, block: ReceiveBlock) {
        let old = |first: &ReceiveBlock| {
            let age = block
                .published_at
                .checked_duration_since(first.published_at);
            age.is_none_or(|age| age >= MAX_MEDIA_AGE)
        };
        let most = block.source.samples_for(MAX_BUFFER_MS);
        while queue.blocks.front().is_some_and(old)
            || queue.blocks.len() >= MAX_BLOCKS
            || queue.samples + block.samples.len() > most
        {
            let Some(first) = queue.pop() else { break };
            self.miss(queue, &first);
        }
        queue.push(block);
    }

    /// `block`, taken from the front of `queue`, does not reach the reader: what comes next says so.
    fn miss(&self, queue: &mut State, block: &ReceiveBlock) {
        self.lose(block.source, block.samples.len());
        let missing = block.missing + block.samples.len();
        match queue.blocks.front_mut() {
            Some(next) => next.missing += missing,
            None => queue.missing += missing,
        }
    }
}

pub struct ReceiveAudioReader {
    feed: Arc<ReceiveAudioFeed>,
    reader: u64,
    source: ReceiveSource,
}
impl ReceiveAudioReader {
    /// Empty/stale media is silence, never a replay backlog. A source change
    /// ends this reader permanently, even if the former input is selected again.
    pub fn read(&self, now: Instant) -> Result<Option<ReceiveBlock>, ReceiveError> {
        let mut state = self.feed.state.lock().map_err(|_| ReceiveError::Ended)?;
        if state.reader != Some(self.reader) || state.source != Some(self.source) {
            return Err(ReceiveError::Ended);
        }
        while let Some(block) = state.pop() {
            if fresh(now, block.published_at) {
                return Ok(Some(block));
            }
            self.feed.miss(&mut state, &block);
        }
        Ok(None)
    }
}

/// A caller reads its clock and then reads the feed, so the RX DSP thread can publish in between:
/// a block stamped after `now` is the newest audio there is, not stale. Throwing it away cost a
/// listener a 20 ms hole about every second and a half (2026-10-03). A stamp further ahead of the
/// reader's clock than the media age is refused, as an old one is.
fn fresh(now: Instant, published_at: Instant) -> bool {
    match now.checked_duration_since(published_at) {
        Some(age) => age < MAX_MEDIA_AGE,
        None => published_at.duration_since(now) < MAX_MEDIA_AGE,
    }
}
impl Drop for ReceiveAudioReader {
    fn drop(&mut self) {
        if let Ok(mut state) = self.feed.state.lock() {
            if state.reader == Some(self.reader) {
                state.retire();
                self.feed.active.store(false, Ordering::Release);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (Arc<ReceiveAudioFeed>, ReceiveSource, Instant) {
        let feed = Arc::new(ReceiveAudioFeed::default());
        let source = ReceiveSource {
            epoch: 1,
            rate: 48_000,
        };
        feed.replace_source(Some(source));
        (feed, source, Instant::now())
    }

    #[test]
    fn descriptions_keep_the_requested_choice_and_actual_open_together_without_starting_media() {
        let (feed, source, now) = fixture();
        let actual = CaptureInput {
            device: "System microphone".into(),
            system_default: true,
        };
        let origin =
            ReceiveOrigin::from_open(Some(7), "Radio codec", Some(actual.clone())).unwrap();
        feed.replace_source_with_origin(Some(source), Some(origin.clone()));
        assert_eq!(
            feed.describe(),
            Some(ReceiveDescription {
                source,
                origin: Some(origin)
            })
        );
        feed.publish(source, now, &[0.5; 960]);
        assert!(!feed.active.load(Ordering::Acquire));
        assert!(feed.state.lock().unwrap().blocks.is_empty());
        assert!(ReceiveOrigin::from_open(None, "Radio codec", Some(actual.clone())).is_none());
        assert!(ReceiveOrigin::from_open(Some(7), "Radio codec", None).is_none());
        assert!(ReceiveOrigin::from_open(
            Some(7),
            "Radio codec",
            Some(CaptureInput {
                device: " ".into(),
                system_default: false
            })
        )
        .is_none());
        let next = ReceiveSource {
            epoch: source.epoch + 1,
            rate: 44_100,
        };
        let reader = feed.subscribe(source).unwrap();
        feed.replace_source_with_origin(Some(next), None);
        assert!(matches!(reader.read(now), Err(ReceiveError::Ended)));
        assert_eq!(
            feed.describe(),
            Some(ReceiveDescription {
                source: next,
                origin: None
            })
        );
        feed.replace_source_with_origin(
            Some(ReceiveSource { epoch: 0, rate: 0 }),
            ReceiveOrigin::from_open(Some(7), "", Some(actual)),
        );
        assert!(feed.describe().is_none());
        assert!(feed.state.lock().unwrap().origin.is_none());
    }

    #[test]
    fn subscription_starts_with_new_samples_and_a_second_reader_cannot_steal_them() {
        let (feed, source, now) = fixture();
        feed.publish(source, now, &[0.1; 960]);
        assert!(feed.state.lock().unwrap().blocks.is_empty());
        let reader = feed.subscribe(source).unwrap();
        assert!(matches!(feed.subscribe(source), Err(ReceiveError::InUse)));
        feed.publish(source, now, &[0.2; 960]); // could have been drained before subscribe
        assert!(reader.read(now).unwrap().is_none());
        feed.publish(source, now, &[0.3; 960]);
        let block = reader.read(now).unwrap().unwrap();
        assert_eq!(block.source, source);
        assert_eq!(block.samples, vec![0.3; 960]);
        assert!(reader.read(now).unwrap().is_none());
    }

    #[test]
    fn source_swap_and_close_end_old_readers_without_letting_their_drop_close_a_new_one() {
        let (feed, source, now) = fixture();
        let old = feed.subscribe(source).unwrap();
        let next = ReceiveSource {
            epoch: 2,
            rate: 44_100,
        };
        feed.replace_source(Some(next));
        assert!(matches!(old.read(now), Err(ReceiveError::Ended)));
        assert!(matches!(
            feed.subscribe(source),
            Err(ReceiveError::SourceChanged)
        ));
        let reader = feed.subscribe(next).unwrap();
        drop(old);
        feed.publish(source, now, &[0.1; 960]);
        feed.publish(next, now, &[0.2; 882]);
        feed.publish(next, now, &[0.3; 882]);
        assert_eq!(reader.read(now).unwrap().unwrap().samples, vec![0.3; 882]);
        feed.replace_source(None);
        assert!(matches!(reader.read(now), Err(ReceiveError::Ended)));
        assert!(matches!(
            feed.subscribe(next),
            Err(ReceiveError::SourceUnavailable)
        ));
    }

    #[test]
    fn slow_readers_drop_oldest_audio_and_expire_the_rest_at_the_publication_deadline() {
        let (feed, source, now) = fixture();
        let reader = feed.subscribe(source).unwrap();
        feed.publish(source, now, &[0.0; 960]);
        for i in 1..=20 {
            feed.publish(source, now, &[i as f32; 960]);
        }
        assert_eq!(feed.state.lock().unwrap().samples, 9_600);
        assert_eq!(reader.read(now).unwrap().unwrap().samples, vec![11.0; 960]);
        assert!(reader.read(now + MAX_MEDIA_AGE).unwrap().is_none());
        feed.publish(source, now + MAX_MEDIA_AGE, &[0.4; 960]);
        assert_eq!(
            reader.read(now + MAX_MEDIA_AGE).unwrap().unwrap().samples,
            vec![0.4; 960]
        );
    }

    #[test]
    fn excessive_backlog_invalid_samples_and_future_publications_never_replay() {
        let (feed, source, now) = fixture();
        let reader = feed.subscribe(source).unwrap();
        feed.publish(source, now, &[0.0; 960]);
        for samples in [
            vec![0.1; 4_801],
            vec![f32::NAN; 960],
            vec![f32::INFINITY; 960],
        ] {
            feed.publish(source, now, &[0.2; 960]);
            feed.publish(source, now, &samples);
            assert!(reader.read(now).unwrap().is_none());
        }
        feed.publish(source, now + Duration::from_secs(1), &[0.3; 960]);
        assert!(reader.read(now).unwrap().is_none());
    }

    /// A reader takes its clock, then reads: the stream's loop reads `now` once per turn and polls
    /// the audio later in the same turn. A block the RX DSP thread published in between is the
    /// freshest audio there is. Refused as stale, it was a 20 ms hole in the listener's audio about
    /// once a second and a half on a real streamed session (2026-10-03).
    #[test]
    fn a_block_published_after_the_readers_clock_is_fresh_audio_never_a_hole() {
        let (feed, source, now) = fixture();
        let reader = feed.subscribe(source).unwrap();
        feed.publish(source, now, &[0.0; 960]);
        feed.publish(source, now + Duration::from_micros(300), &[0.5; 960]);
        assert_eq!(
            reader.read(now).unwrap().map(|block| block.samples),
            Some(vec![0.5; 960]),
            "a block published after the reader's clock was thrown away as stale"
        );
        // The same, as the stream's loop meets it: every turn's clock is read just before the
        // DSP thread publishes, and every publication must still come out as frames.
        let (feed, source, now) = fixture();
        let reader = feed.subscribe(source).unwrap();
        feed.publish(source, now, &[0.0; 960]);
        let mut read = 0;
        for k in 0..50u32 {
            let turn = now + Duration::from_millis(20) * k;
            feed.publish(source, turn + Duration::from_micros(50), &[0.25; 960]);
            while let Some(block) = reader.read(turn).unwrap() {
                read += block.samples.len();
            }
        }
        assert_eq!(read, 50 * 960, "audio published mid-turn was lost");
    }

    #[test]
    fn a_contended_consumer_cannot_block_publication_and_a_closed_reader_retains_nothing() {
        let (feed, source, now) = fixture();
        let reader = feed.subscribe(source).unwrap();
        feed.publish(source, now, &[0.0; 960]);
        let held = feed.state.lock().unwrap();
        let (completed, waiting) = std::sync::mpsc::channel();
        let producer = feed.clone();
        let publishing = std::thread::spawn(move || {
            producer.publish(source, now, &[0.1; 960]);
            completed.send(()).unwrap();
        });
        let returned = waiting.recv_timeout(Duration::from_secs(2));
        // Release before asserting so a regressed blocking producer can finish;
        // the negative control must fail promptly instead of hanging the suite.
        drop(held);
        publishing.join().unwrap();
        assert!(returned.is_ok(), "publication waited for the reader lock");
        assert!(reader.read(now).unwrap().is_none());
        feed.publish(source, now, &[0.2; 960]);
        drop(reader);
        assert!(!feed.active.load(Ordering::Acquire));
        let next = feed.subscribe(source).unwrap();
        assert!(next.read(now).unwrap().is_none());
        feed.publish(source, now, &[0.3; 960]);
        feed.publish(source, now, &[0.4; 960]);
        assert_eq!(next.read(now).unwrap().unwrap().samples, vec![0.4; 960]);
    }

    /// Deliveries whose samples count from 0, the first one the one that a new reader does not get.
    struct Counted {
        feed: Arc<ReceiveAudioFeed>,
        source: ReceiveSource,
        next: usize,
    }
    impl Counted {
        fn deliver(&mut self, at: Instant, samples: usize) {
            let sound: Vec<f32> = (self.next..self.next + samples).map(|i| i as f32).collect();
            self.next += samples;
            self.feed.publish_batch(self.source, at, &sound);
        }
        /// The same while the reader is at it.
        fn deliver_held(&mut self, at: Instant, samples: usize) {
            let feed = self.feed.clone();
            let _held = feed.state.lock().unwrap();
            self.deliver(at, samples);
        }
    }
    fn counted() -> (Counted, ReceiveAudioReader, Instant) {
        let (feed, source, now) = fixture();
        let reader = feed.subscribe(source).unwrap();
        let mut deliveries = Counted {
            feed,
            source,
            next: 0,
        };
        deliveries.deliver(now, 960);
        (deliveries, reader, now)
    }
    fn all(reader: &ReceiveAudioReader, now: Instant) -> Vec<f32> {
        std::iter::from_fn(|| reader.read(now).unwrap())
            .flat_map(|block| block.samples)
            .collect()
    }

    #[test]
    fn a_delivery_while_the_reader_is_at_it_comes_with_the_next_one_in_its_order() {
        let (mut d, reader, now) = counted();
        d.deliver(now, 960);
        d.deliver_held(now, 960);
        d.deliver_held(now, 1_100);
        assert_eq!(all(&reader, now).len(), 960, "what was there before");
        // Another radio's sound card, on its own thread, meets the same moment: never mixed in, nor
        // does it push out what is kept. Neither does one that began while its source was the right one.
        let other = ReceiveSource {
            epoch: 9,
            ..d.source
        };
        let held = d.feed.state.lock().unwrap();
        for _ in 0..12 {
            d.feed.publish(other, now, &[-1.0; 960]);
        }
        drop(held);
        d.feed.late.lock().unwrap().push(ReceiveBlock {
            source: other,
            published_at: now,
            missing: 0,
            samples: vec![-1.0; 960],
        });
        d.deliver(now, 960);
        let heard = all(&reader, now);
        assert!(heard == (1_920..4_940).map(|i| i as f32).collect::<Vec<_>>());
        assert_eq!(d.feed.lost(), Duration::ZERO);
    }

    /// A reader that closes takes what was kept for it along: the next one starts with new samples.
    #[test]
    fn what_was_kept_for_one_reader_never_reaches_the_next() {
        for swap in [false, true] {
            let (mut d, reader, now) = counted();
            d.deliver_held(now, 960);
            drop(reader);
            if swap {
                d.source.epoch += 1;
                d.feed.replace_source(Some(d.source));
            }
            let next = d.feed.subscribe(d.source).unwrap();
            d.deliver(now, 960);
            d.deliver(now, 960);
            let heard = all(&next, now);
            assert!(heard == (2_880..3_840).map(|i| i as f32).collect::<Vec<_>>());
            assert_eq!(d.feed.lost(), Duration::ZERO);
        }
    }

    /// Whatever is lost, and however: the samples and the count of those missing before them add up to
    /// every sample there was, and the counter says the same. Nothing comes twice or out of order.
    #[test]
    fn each_block_says_how_much_is_missing_before_it() {
        let (mut d, reader, mut now) = counted();
        let mut x = 0x9E37_79B9u32;
        let mut random = |below: u32| {
            x ^= x << 13;
            x ^= x >> 17;
            x ^= x << 5;
            x % below
        };
        let (mut next, mut missing, mut broken) = (960, 0, 0);
        for turn in 0..20_000 {
            now += Duration::from_millis(u64::from(random(30)));
            let samples = 1 + random(2_000) as usize;
            // Now and then for longer than anything is kept.
            let held = turn < 19_999 && (random(4) == 0 || turn % 1_000 > 960);
            let feed = d.feed.clone();
            let lock = held.then(|| feed.state.lock().unwrap());
            match random(50) {
                // Longer than all that is kept.
                0 => d.deliver(now, 12_000 + samples),
                1 => {
                    d.feed.publish(d.source, now, &vec![f32::NAN; samples]);
                    d.next += samples;
                    broken += 1;
                }
                _ => d.deliver(now, samples),
            }
            drop(lock);
            let late = d.feed.late.lock().unwrap();
            assert!(late.samples <= 9_600 && late.blocks.len() <= MAX_BLOCKS);
            drop(late);
            // Mostly in time, and now and then not for a while.
            if turn % 1_000 < 900 || turn > 19_900 {
                while let Some(block) = reader.read(now).unwrap() {
                    next += block.missing;
                    missing += block.missing;
                    for sample in block.samples {
                        assert_eq!(sample, next as f32, "turn {turn}");
                        next += 1;
                    }
                }
            }
        }
        d.deliver(now, 1);
        assert_eq!(all(&reader, now), [next as f32]);
        let count = d.feed.lost().as_micros() as usize * 48 / 1_000;
        assert!(missing > 100_000 && broken > 100, "{missing}, {broken}");
        assert!(count.abs_diff(missing) < 200, "{count} of {missing}");
    }

    /// Eight stations at once, each with a reader that is at the lock after every block.
    #[test]
    fn a_reader_that_is_always_at_it_loses_nothing() {
        const DELIVERIES: usize = 4_000;
        let stations = (0..8).map(|_| {
            let (mut d, reader, now) = counted();
            let feed = d.feed.clone();
            let read = Arc::new(AtomicU64::new(960));
            let empty = Arc::new(AtomicBool::new(false));
            let (so_far, nothing) = (read.clone(), empty.clone());
            let mut kept = 0;
            let reading = std::thread::spawn(move || {
                let mut heard = Vec::new();
                while heard.len() < DELIVERIES * 48 && feed.lost() == Duration::ZERO {
                    let block = reader.read(now).unwrap();
                    nothing.store(block.is_none(), Ordering::Release);
                    if let Some(block) = block {
                        heard.extend(block.samples);
                        so_far.store(960 + heard.len() as u64, Ordering::Release);
                        let _held = feed.state.lock().unwrap();
                        std::thread::yield_now();
                    } else {
                        std::thread::sleep(Duration::from_micros(100));
                    }
                }
                heard
            });
            std::thread::spawn(move || {
                while !reading.is_finished() {
                    // Never more on its way than the feed keeps: only the lock can cost anything.
                    let waiting = d.next as u64 - read.load(Ordering::Acquire);
                    if waiting < 20 * 48 || empty.swap(false, Ordering::AcqRel) {
                        d.deliver(now, 48);
                        kept += u32::from(d.feed.late.lock().unwrap().samples > 0);
                    } else {
                        std::thread::yield_now();
                    }
                }
                (reading.join().unwrap(), d.feed.lost(), kept)
            })
        });
        for station in stations.collect::<Vec<_>>() {
            let (heard, lost, kept) = station.join().unwrap();
            assert_eq!(lost, Duration::ZERO);
            assert!(kept > 100, "the lock was held at only {kept} deliveries");
            let whole = heard.iter().zip(960..).all(|(x, i)| *x == i as f32);
            assert!(whole && heard.len() >= DELIVERIES * 48, "{}", heard.len());
        }
    }

    /// Remote's packets, time marks and all, and a TCI program's frames.
    #[test]
    fn remote_and_tci_get_the_same_whether_the_lock_was_held_or_not() {
        use crate::receive_encode::ReceiveEncoder;
        use crate::tci_audio::{Stream, ToProgram};
        let run = |held: bool| {
            let (feed, source, now) = fixture();
            let mut remote = ReceiveEncoder::start(&feed, source).unwrap();
            let (tci, _, _) = fixture();
            let reader = tci.subscribe(source).unwrap();
            let (mut program, mut packets, mut frames) =
                (ToProgram::default(), Vec::new(), Vec::new());
            for k in 0..200u32 {
                let at = now + Duration::from_millis(20) * k;
                let tone = |i: u32| ((k * 960 + i) as f32 * 0.09).sin() * 0.4;
                let sound: Vec<f32> = (0..960).map(tone).collect();
                for feed in [&feed, &tci] {
                    let lock = (held && k % 3 == 2).then(|| feed.state.lock().unwrap());
                    feed.publish_batch(source, at, &sound);
                    drop(lock);
                }
                packets.extend(remote.poll(at).unwrap());
                while let Some(block) = reader.read(at).unwrap() {
                    frames.extend(program.push(source.rate, Stream::DEFAULT, &block.samples));
                }
            }
            (packets, frames)
        };
        let (packets, frames) = run(false);
        assert!(packets.len() > 190 && frames.len() > 10, "{}", frames.len());
        assert!(run(true) == (packets, frames));
    }

    /// Each way a reader's audio is lost, and what a reader does not get by design.
    #[test]
    fn what_a_reader_loses_is_counted_and_nothing_else_is() {
        let (feed, source, now) = fixture();
        let ms = Duration::from_millis;
        feed.publish(source, now, &[0.0; 960]);
        let reader = feed.subscribe(source).unwrap();
        feed.publish(source, now, &[0.0; 960]);
        feed.publish(source, now, &[0.1; 960]);
        reader.read(now).unwrap().unwrap();
        assert_eq!(feed.lost(), ms(0), "nobody's, a reader's first, or read");
        // Too much at once goes with all that waits.
        feed.publish(source, now, &[0.1; 960]);
        feed.publish(source, now, &[0.1; 4_848]);
        assert_eq!(feed.lost(), ms(121));
        // Not read in time: past 200 ms the oldest goes, for age as well, here or at the reader.
        for _ in 0..11 {
            feed.publish(source, now, &[0.1; 960]);
        }
        assert_eq!(feed.lost(), ms(141));
        feed.publish(source, now + MAX_MEDIA_AGE, &[0.1; 960]);
        assert_eq!(feed.lost(), ms(341));
        assert!(reader.read(now + MAX_MEDIA_AGE * 2).unwrap().is_none());
        assert_eq!(feed.lost(), ms(361));
        // The reader is at it at this moment: later is not lost.
        let held = feed.state.lock().unwrap();
        feed.publish(source, now, &[0.1; 960]);
        drop(held);
        assert_eq!(feed.lost(), ms(361));
        // The source has gone, or the reader.
        feed.publish(source, now, &[0.1; 960]);
        drop(reader);
        feed.publish(source, now, &[0.1; 960]);
        assert_eq!(feed.lost(), ms(361));
    }

    #[test]
    fn invalid_sources_and_reader_counter_exhaustion_cannot_create_a_subscription() {
        let (feed, source, _) = fixture();
        for invalid in [
            ReceiveSource { rate: 0, ..source },
            ReceiveSource { epoch: 0, ..source },
            ReceiveSource {
                rate: 192_001,
                ..source
            },
        ] {
            feed.replace_source(Some(invalid));
            assert_eq!(feed.source(), None);
            assert!(matches!(
                feed.subscribe(invalid),
                Err(ReceiveError::SourceUnavailable)
            ));
        }
        feed.replace_source(Some(source));
        feed.state.lock().unwrap().next_reader = u64::MAX;
        assert!(matches!(feed.subscribe(source), Err(ReceiveError::Ended)));
    }
}
