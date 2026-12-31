//! Headphone monitor: a live pass-through of the RX audio the decoder hears to a
//! chosen output device, so the operator can HEAR the band and diagnose levels /
//! RFI. Ships DARK — off by default; a later attended session at the rig verifies
//! latency and levels.
//!
//! The load-bearing invariant is that **the decode path must never degrade**. The
//! capture callback (which feeds the decoder) and the monitor output callback each
//! run on their own real-time audio thread. A mutex shared between them could block
//! the capture thread. So monitoring uses a wait-free single-producer /
//! single-consumer ring ([`SpscRing`]) built from atomics only: the capture thread
//! `push`es and NEVER blocks or allocates, dropping samples on overflow (a monitor
//! glitch) — the decoder is never stalled by monitoring.
//!
//! The pure pieces (the ring, the TX-device guard, the resampler) compile without
//! the `device` feature so they are unit-testable in the headless workspace build;
//! the cpal output stream lives behind `#[cfg(feature = "device")]`.

// The ring is tempo-codec's, below the engine, where the headset's rings share it; named here as
// it always was.
pub use tempo_codec::ring::SpscRing;

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;

/// Resolve an empty device name ("system default output") to the ACTUAL default
/// output device's name, so the TX guard can compare real devices instead of
/// treating "" as unknowable. Returns the input unchanged when it's non-empty or
/// the host can't name a default (the guard then refuses: an unnamed default cannot be told
/// apart from anything).
#[cfg(feature = "device")]
pub fn resolve_output_name(name: &str) -> String {
    use cpal::traits::HostTrait;
    if !name.trim().is_empty() {
        return name.to_string();
    }
    let _guard = crate::device::AUDIO_HOST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    // Through the crate's one fallible name reader — `to_string()` would panic where this
    // skips. See `device::cpal_device_name`.
    cpal::default_host()
        .default_output_device()
        .and_then(|d| crate::device::cpal_device_name(&d))
        .unwrap_or_default()
}

/// The TX devices the headphone monitor is refused against: the JS8 sounds' list, built the same
/// way ([`crate::notify_sound::tx_audio_devices`], then
/// [`crate::notify_sound::guarded_tx_devices`]). That is every radio profile's TX audio device, the
/// radio in use or not (a second rig can be keyed by its own VOX while the first is the one shown),
/// and every TX output the radio's audio path holds open now, by the name it opened as (a TX
/// device of "system default" stays on the device it opened when the default later moves).
pub fn monitor_tx_devices(settings: &tempo_app::settings::Settings) -> Vec<String> {
    crate::notify_sound::guarded_tx_devices(&crate::notify_sound::tx_audio_devices(settings))
}

/// The TX-device guard, as a pure predicate: `true` when opening the monitor on
/// `monitor_device` might feed the received band into one of `tx_devices`
/// ([`monitor_tx_devices`]) and thus transmit it back out. An empty TX name is the system default
/// output, `default_output` (`None` when the host cannot name one). When it returns `true` the
/// monitor must NOT open.
///
/// It is the JS8 sounds' guard ([`crate::notify_sound`]), against the same TX devices, so the two
/// cannot drift apart. Fail-safe: the monitor is refused when it is one of them, or cannot be
/// PROVEN different from one by name.
/// - Windows / macOS: two names are one device case-blind and without the " #N" a device list adds
///   to a second identically named codec, or the "N- " Windows numbers it by ("Speakers (2- USB
///   Audio CODEC)"), since those numbers move when one is unplugged.
/// - Linux: only two different sound cards are proven different (`hw:CARD=PCH` against
///   `plughw:CARD=CODEC`). The sound server's default (`default`, `pulse`, `pipewire`…) may be
///   the rig's card, and an `~/.asoundrc` PCM routes by a file, so either against a card is
///   refused; so is a renumbered twin card (`CODEC_1` against `CODEC`) of the same USB model, or
///   of a model the kernel does not name. A twin of ANOTHER USB model (a headset or monitor DAC on
///   the radio codec's chip family) is another card, and monitors. The operator picks the monitor
///   output by card name.
/// - An empty name (a system default the host could not name) is refused against anything.
///
/// SmartSDR's DAX transmit device is refused whatever the TX devices are ([`is_flex_dax_tx_device`]).
pub fn monitor_would_transmit(
    monitor_device: &str,
    tx_devices: &[String],
    default_output: Option<&str>,
) -> bool {
    monitor_would_transmit_as(
        monitor_device,
        tx_devices,
        default_output,
        crate::notify_sound::HOST_NAMING,
        &crate::notify_sound::SystemCards,
    )
}

/// [`monitor_would_transmit`] under `naming`, a card number resolved through `cards` (tests name
/// their own platform and cards).
fn monitor_would_transmit_as(
    monitor_device: &str,
    tx_devices: &[String],
    default_output: Option<&str>,
    naming: crate::notify_sound::Naming,
    cards: &dyn crate::notify_sound::CardLookup,
) -> bool {
    crate::notify_sound::device_verdict(monitor_device, tx_devices, default_output, naming, cards)
        .is_some()
}

/// What the audio line says when [`monitor_would_transmit`] refused `monitor_device` (resolved, as
/// the guard took it): which radio's TX audio it collided with, by the radio's name, and that
/// device (or "the system default output"), and what to do. Always starts "Headphone monitor is
/// off".
pub fn monitor_refusal_notice(
    monitor_device: &str,
    settings: &tempo_app::settings::Settings,
    default_output: Option<&str>,
) -> String {
    monitor_refusal_notice_as(
        monitor_device,
        &crate::notify_sound::tx_audio_device_owners(settings),
        &crate::notify_sound::open_tx_outputs(),
        default_output,
        crate::notify_sound::HOST_NAMING,
        &crate::notify_sound::SystemCards,
    )
}

/// [`monitor_refusal_notice`] against `owners` (each TX device with its radio's name, `None` for
/// the radio in use's flat setting) and `held` (the TX outputs held open), under `naming`.
fn monitor_refusal_notice_as(
    monitor_device: &str,
    owners: &[(String, Option<String>)],
    held: &[String],
    default_output: Option<&str>,
    naming: crate::notify_sound::Naming,
    cards: &dyn crate::notify_sound::CardLookup,
) -> String {
    use crate::notify_sound::PlayRefusal;
    const OFF: &str = "Headphone monitor is off";
    if monitor_device.trim().is_empty() {
        return format!(
            "{OFF}: this computer could not name its default output, so it cannot be told apart \
             from a radio's TX audio. Pick the monitor's output by its device name (on Linux, by \
             its card name)."
        );
    }
    if is_flex_dax_tx_device(monitor_device) {
        return format!(
            "{OFF}: the chosen output is SmartSDR's DAX transmit device, which feeds the Flex's \
             transmitter. Pick a headphone or speaker device."
        );
    }
    let rank = |r: &PlayRefusal| match r {
        PlayRefusal::TxDevice => 3,
        PlayRefusal::TxUnsure => 2,
        _ => 1,
    };
    // The strongest clash, the first of equals: a radio's own setting, then a held output.
    let mut found: Option<(PlayRefusal, &str, Option<&str>, bool)> = None;
    let candidates = owners
        .iter()
        .map(|(d, who)| (d.as_str(), who.as_deref(), false))
        .chain(held.iter().map(|d| (d.as_str(), None, true)));
    for (device, who, is_held) in candidates {
        let verdict = crate::notify_sound::device_verdict(
            monitor_device,
            &[device.to_string()],
            default_output,
            naming,
            cards,
        );
        if let Some(v) = verdict {
            if found.as_ref().is_none_or(|(w, ..)| rank(&v) > rank(w)) {
                found = Some((v, device, who, is_held));
            }
        }
    }
    let Some((why, device, who, is_held)) = found else {
        return format!(
            "{OFF}: the chosen output is a radio's TX device, or cannot be told apart from it — \
             monitoring it would transmit the received band. Pick a separate headphone or speaker \
             device (on Linux, by its card name)."
        );
    };
    let clash = if why == PlayRefusal::TxUnsure {
        "cannot be told apart from"
    } else {
        "is"
    };
    let device = if device.trim().is_empty() {
        "the system default output".to_string()
    } else {
        device.trim().to_string()
    };
    if is_held {
        return format!(
            "{OFF}: the chosen output {clash} the TX output the radio in use has open ({device}), \
             so monitoring it would transmit the received band. Pick a separate headphone or \
             speaker output (on Linux, by its card name)."
        );
    }
    let radio = match who.map(str::trim) {
        Some(name) if !name.is_empty() => format!("radio \u{201c}{name}\u{201d}"),
        _ => "the radio in use".to_string(),
    };
    format!(
        "{OFF}: the chosen output {clash} the TX audio of {radio} ({device}), so monitoring it \
         would transmit the received band. Pick a separate headphone or speaker output (on Linux, \
         by its card name), or set the TX audio of {radio} to its own device in Settings ▸ Radio ▸ Audio."
    )
}

/// Whether `name` is SmartSDR's DAX transmit device on Windows: "DAX Audio TX (FlexRadio Systems
/// DAX TX)" as SmartSDR's DAX documents it, or "DAX TX (FlexRadio DAX)" as newer DAX drivers name
/// the live endpoint. What plays on it goes to a Flex's transmitter, whatever Nexus's own TX audio
/// device is (with native Flex audio it is not that device at all), so [`monitor_would_transmit`]
/// refuses it as it refuses the TX device. Matched on the name's start, as a whole word, case-blind:
/// the DAX receive and IQ devices, and a device that only mentions DAX, are not it.
pub(crate) fn is_flex_dax_tx_device(name: &str) -> bool {
    let n = name.trim().to_ascii_lowercase();
    ["dax audio tx", "dax tx"].iter().any(|p| {
        n.strip_prefix(p)
            .is_some_and(|rest| !rest.starts_with(|c: char| c.is_ascii_alphanumeric()))
    })
}

/// Nearest-neighbour (sample-and-hold) mono resampler driven by an [`SpscRing`],
/// converting the ring's `in_rate` samples to the output device's `out_rate`. Used
/// only when the monitor output device cannot open at the capture rate; at equal
/// rates it pops exactly one sample per output frame (a straight pass-through).
///
/// Pure and allocation-free — it holds only a phase accumulator and the last sample,
/// so it can run in the real-time output callback. Underruns emit silence.
pub struct MonoResampler {
    acc: f32,
    last: f32,
    in_rate: f32,
    out_rate: f32,
}

impl MonoResampler {
    pub fn new(in_rate: u32, out_rate: u32) -> Self {
        Self {
            acc: 0.0,
            last: 0.0,
            in_rate: in_rate.max(1) as f32,
            out_rate: out_rate.max(1) as f32,
        }
    }

    /// The next output-rate mono sample, consuming from `ring` as needed. On
    /// underrun (a needed sample is missing) it yields `0.0` (silence).
    pub fn next(&mut self, ring: &SpscRing) -> f32 {
        self.next_from(|| ring.pop())
    }

    /// [`Self::next`], consuming from `pop` (`None` = nothing to play: silence).
    fn next_from(&mut self, mut pop: impl FnMut() -> Option<f32>) -> f32 {
        self.acc += self.in_rate;
        while self.acc >= self.out_rate {
            self.acc -= self.out_rate;
            self.last = pop().unwrap_or(0.0);
        }
        self.last
    }
}

/// The headphone monitor's way in for a receive source that is not the sound card's capture
/// callback: Nexus's TCI client, whose receive audio arrives over the network on its session's
/// thread and is what the decoders hear while Audio over TCI is on, or native Flex audio, which the
/// radio loop takes from Nexus's Flex client (#372: the monitor kept playing the idle sound card,
/// so "Play receive audio here" was silent).
///
/// It is a second [`SpscRing`] of the monitor's, at the monitor's own rate, with the source of the
/// moment (the TCI session's thread, or the radio loop for the Flex) as its one producer and the
/// monitor's output callback as its one consumer, so neither ring ever has two producers: a source
/// lets go of the feed before another takes it, even a TCI session a switch keeps alive. The output plays this ring while the feed is active and the
/// card's otherwise ([`Playout`]). It shares the card path's two gates: nothing is written unless
/// the operator's monitor is on (the TX-device guard has already refused a collision before the
/// monitor turns on) and the monitor is not muted for a transmission.
#[derive(Clone)]
pub struct MonitorFeed {
    ring: Arc<SpscRing>,
    rate: u32,
    enabled: Arc<AtomicBool>,
    tx_mute: Arc<AtomicBool>,
    active: Arc<AtomicBool>,
    lapses: Arc<Lapses>,
}

/// What the output callback counts of a [`MonitorFeed`], since it was made.
#[derive(Default)]
struct Lapses {
    dry: AtomicU32,
    skipped: AtomicU32,
}

impl MonitorFeed {
    /// A feed at `rate` sharing the monitor's two gates, inactive.
    pub fn new(rate: u32, enabled: Arc<AtomicBool>, tx_mute: Arc<AtomicBool>) -> MonitorFeed {
        MonitorFeed {
            // ~0.5 s, as the card's monitor ring.
            ring: Arc::new(SpscRing::new((rate as usize / 2).max(4096))),
            rate,
            enabled,
            tx_mute,
            active: Arc::new(AtomicBool::new(false)),
            lapses: Arc::default(),
        }
    }

    /// How often the output ran out of this feed's audio while it played it, and how many samples it
    /// skipped because too many waited. The first counts the end of every sound as well: only the
    /// source knows whether more was to come.
    pub fn lapses(&self) -> (u32, u32) {
        let Lapses { dry, skipped } = &*self.lapses;
        (dry.load(Ordering::Relaxed), skipped.load(Ordering::Relaxed))
    }

    /// The rate the monitor plays this feed at: what a source resamples to before [`Self::push`].
    pub fn rate(&self) -> u32 {
        self.rate
    }

    /// Whether `other` is this same feed (the same monitor), not another backend's.
    pub fn is(&self, other: &MonitorFeed) -> bool {
        Arc::ptr_eq(&self.ring, &other.ring)
    }

    /// Play this feed in the sound card's place, or the sound card again. The radio loop's.
    pub fn set_active(&self, active: bool) {
        self.active.store(active, Ordering::Release);
    }

    pub fn is_active(&self) -> bool {
        self.active.load(Ordering::Acquire)
    }

    /// Whether audio pushed now would be played: the feed is the monitor's source, the operator's
    /// monitor is on, and it is not muted for a transmission.
    pub fn open(&self) -> bool {
        self.is_active()
            && self.enabled.load(Ordering::Acquire)
            && !self.tx_mute.load(Ordering::Acquire)
    }

    /// Producer: queue `samples` (at [`Self::rate`]) for the monitor. Never blocks; a full ring
    /// drops, as the card's does. The caller checks [`Self::open`] first.
    pub fn push(&self, samples: &[f32]) {
        let kept = self.ring.push_slice(samples);
        self.skip(samples.len() - kept);
    }

    fn skip(&self, samples: usize) {
        self.lapses
            .skipped
            .fetch_add(samples as u32, Ordering::Relaxed);
    }

    /// Queued samples, for tests and diagnostics.
    pub fn queued(&self) -> usize {
        self.ring.len()
    }

    /// Consumer: the oldest queued sample, as the monitor's output takes it. For tests.
    #[cfg(all(test, feature = "device"))]
    pub(crate) fn pop(&self) -> Option<f32> {
        self.ring.pop()
    }

    /// Discard what is queued, with no output reading it (the monitor's stream gone).
    #[cfg(feature = "device")]
    fn clear(&self) {
        self.ring.clear();
    }

    /// Ask the output to discard what is queued now, at the top of its next callback
    /// ([`Playout::fill`]), on a keying edge (`Monitor::set_tx_mute`). The ring's read side is the
    /// output callback's alone: a clear from the loop thread racing its read can lose, and then
    /// the whole jitter buffer of audio from before the key plays into the over. The request
    /// records how far the queue reached, so audio queued after it is kept. The loop is not this
    /// ring's producer for TCI audio: an older reading of how far it reached only discards less,
    /// never audio that is not queued. FreeDV's receiver, the producer of its own, asks as well when
    /// the radio is tuned to another station.
    pub(crate) fn request_flush(&self) {
        self.ring.request_flush();
    }
}

/// How much of a [`MonitorFeed`]'s audio the monitor holds before it plays it, and again after it
/// ran dry. The feed's audio arrives over the network in bursts (a TCI block is about 43 ms, and
/// LAN or Wi-Fi timing wanders by tens of milliseconds more) while the output takes it at the
/// device's steady pace, so playing from an empty start turns every late burst into a gap of hard
/// zeros: clicks and dropouts. The sound card's own capture needs none of this: its producer and
/// the output are both device-clocked.
pub const FEED_PREROLL_MS: usize = 100;
/// The most of a feed's audio the monitor lets queue. Past it (a burst after a stall, or a source
/// whose clock runs a little fast) the oldest goes, down to the pre-roll, so the headphones never
/// fall further and further behind the band.
pub const FEED_MAX_MS: usize = 300;

/// The monitor output's consumer side: which ring it plays each callback, and the feed's jitter
/// buffer. The output callback owns it and is both rings' one consumer.
///
/// While the feed is not active it plays the sound card's ring exactly as it always did (the feed's
/// is emptied). While the feed is active it empties the card's, holds silence until
/// [`FEED_PREROLL_MS`] of the feed's audio is queued, plays it, and when the feed runs dry goes
/// back to holding silence until the pre-roll is queued again, rather than stuttering through every
/// burst that arrives late. Nothing a source queued before a switch plays after it.
pub struct Playout {
    rs: MonoResampler,
    /// Whether the feed's pre-roll is queued and its audio is playing.
    primed: bool,
    preroll: usize,
    max: usize,
}

impl Playout {
    /// The consumer for rings at `in_rate`, played at `out_rate`.
    pub fn new(in_rate: u32, out_rate: u32) -> Playout {
        let ms = |n: usize| (in_rate as usize * n / 1_000).max(1);
        Playout {
            rs: MonoResampler::new(in_rate, out_rate),
            primed: false,
            preroll: ms(FEED_PREROLL_MS),
            max: ms(FEED_MAX_MS),
        }
    }

    /// One output callback: `frames` mono samples at the output rate, handed to `out` in order.
    /// Wait-free and allocation-free: the rings' atomics and the resampler's phase only.
    pub fn fill(
        &mut self,
        card: &SpscRing,
        feed: &MonitorFeed,
        frames: usize,
        mut out: impl FnMut(f32),
    ) {
        // A keying edge's discard, asked for by the loop (`MonitorFeed::request_flush`).
        feed.ring.apply_flush();
        if !feed.is_active() {
            feed.ring.clear();
            self.primed = false;
            for _ in 0..frames {
                out(self.rs.next(card));
            }
            return;
        }
        card.clear();
        let ring = &*feed.ring;
        let queued = ring.len();
        if queued > self.max {
            for _ in 0..queued - self.preroll {
                ring.pop();
            }
            feed.skip(queued - self.preroll);
        }
        if !self.primed && ring.len() >= self.preroll {
            self.primed = true;
        }
        let Playout { rs, primed, .. } = self;
        for _ in 0..frames {
            out(rs.next_from(|| {
                if !*primed {
                    return None;
                }
                let s = ring.pop();
                // Dry: silence until the pre-roll is queued again.
                if s.is_none() {
                    *primed = false;
                    feed.lapses.dry.fetch_add(1, Ordering::Relaxed);
                }
                s
            }));
        }
    }
}

/// The top of the listening level: a gain of 10, +20 dB. The level is a plain gain on the receive
/// audio, so every level saved before the boost existed (0..1) means exactly what it did; above 1 is
/// boost. It exists because a rig's USB codec is set low for the decoders and does not follow the
/// radio's volume knob, so a level that stopped at unity could only make quiet audio quieter.
pub const MONITOR_LEVEL_MAX: f32 = 10.0;

/// Where the boost's limiter starts to bend, in full-scale units (about -2 dBFS).
const LIMIT_KNEE: f32 = 0.8;

/// One monitor sample: the receive sample `s` at the listening level `level`, ready for the output
/// device (`-1.0..=1.0`). Pure, wait-free and allocation-free: it runs in the output callback.
///
/// At or below unity this is the plain gain it always was, hard-clamped as before (only a sample
/// already at full scale reaches the clamp). While BOOSTING, a peak is rounded off by a soft limiter
/// instead: a static crash or a strong signal at +20 dB would otherwise be hard-clipped into a
/// square wave, which in headphones is a harsh buzz on every crash. Below [`LIMIT_KNEE`] the audio
/// passes untouched; above it the level bends smoothly (`tanh`, slope 1 at the knee) towards full
/// scale and never past it, so nothing can wrap.
///
/// The decoders never pass through here: the capture callback hands them its own ring before any
/// of this, and the listening level is read by the monitor's output callback alone.
pub fn monitor_sample(s: f32, level: f32) -> f32 {
    let x = s * level;
    if level <= 1.0 {
        return x.clamp(-1.0, 1.0);
    }
    let a = x.abs();
    if a <= LIMIT_KNEE {
        return x;
    }
    let room = 1.0 - LIMIT_KNEE;
    (LIMIT_KNEE + room * ((a - LIMIT_KNEE) / room).tanh()).copysign(x)
}

#[cfg(feature = "device")]
pub use device_monitor::Monitor;

#[cfg(feature = "device")]
mod device_monitor {
    use super::{MonitorFeed, Playout, SpscRing};
    use crate::device::{dispatch_format, AUDIO_HOST_LOCK};
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use cpal::{SampleFormat, Stream};
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use std::sync::Arc;

    fn err_fn(e: cpal::Error) {
        eprintln!("tempo-audio: monitor stream error: {e}");
    }

    /// Owns the dark headphone-monitor output stream and the state it shares with
    /// the capture callback. Lives inside [`crate::device::CpalBackend`] on the
    /// radio-loop thread (a cpal `Stream` is `!Send`). Reconfigured in place by
    /// [`Monitor::apply`] — it NEVER touches the capture/TX streams, so toggling the
    /// monitor can't restart or degrade the decode path.
    pub struct Monitor {
        /// The RX samples the capture callback pushes (at `in_rate`, mono).
        ring: Arc<SpscRing>,
        /// Gates the capture-callback push: cleared → the callback skips the ring.
        enabled: Arc<AtomicBool>,
        /// Set while the rig is KEYED. The capture callback treats it as a second gate, so the
        /// monitor goes silent for the duration of a transmission and the operator does not hear
        /// the rig's own delayed MONI over their own voice. Deliberately NOT `enabled`: that is
        /// the operator's setting and must come back unchanged when the over ends.
        tx_mute: Arc<AtomicBool>,
        /// Playback level as `f32` bits, read live by the output callback.
        level_bits: Arc<AtomicU32>,
        /// The capture rate the ring is filled at (the monitor output opens here
        /// when the device supports it; otherwise it resamples).
        in_rate: u32,
        /// The live monitor output stream (`None` = monitor off).
        out_stream: Option<Stream>,
        /// The device name `out_stream` targets ("" = system default), so a device
        /// change rebuilds only the output stream.
        active_device: String,
        /// The way in for a receive source other than the capture callback (Nexus's TCI client),
        /// at `in_rate`, on the same two gates; the output plays it while it is active.
        feed: MonitorFeed,
    }

    impl Monitor {
        pub fn new(
            ring: Arc<SpscRing>,
            enabled: Arc<AtomicBool>,
            tx_mute: Arc<AtomicBool>,
            level_bits: Arc<AtomicU32>,
            in_rate: u32,
        ) -> Self {
            let feed = MonitorFeed::new(in_rate, enabled.clone(), tx_mute.clone());
            Self {
                ring,
                enabled,
                tx_mute,
                level_bits,
                in_rate,
                out_stream: None,
                active_device: String::new(),
                feed,
            }
        }

        /// The monitor's way in for a receive source other than the sound card's capture.
        pub fn feed(&self) -> MonitorFeed {
            self.feed.clone()
        }

        /// Reconfigure the monitor in place. `enabled` is the guard-resolved decision
        /// (the caller has already refused a TX-device collision). Starts, stops, or
        /// retunes the output stream without disturbing capture. `Err` = the output
        /// device failed to open.
        /// Drop the monitor's output stream, freeing its device. **The caller MUST already
        /// hold [`AUDIO_HOST_LOCK`]** — this deliberately does not take it, because
        /// `std::sync::Mutex` is not reentrant and the whole point is to release every
        /// stream the backend owns inside ONE critical section
        /// (`AudioBackend::release_device`). Use [`Self::apply`] with `enabled: false`
        /// anywhere else; that one locks for you.
        /// Mute or unmute for a transmission. Called from the radio loop on every keying change.
        ///
        /// On the RISING edge the ring is cleared as well as gated: whatever the capture pushed in
        /// the moments before the key went down is band audio from before the over, and playing it
        /// out when the over ends would be a small burst of the past. Cheap — `clear` is two atomic
        /// stores — and it runs on the loop thread, never in an audio callback. Another source's
        /// queue (TCI, native Flex audio) holds up to its jitter buffer, so its discard is left to
        /// the output callback (`MonitorFeed::request_flush`), which cannot lose a race to itself.
        pub fn set_tx_mute(&mut self, muted: bool) {
            let was = self.tx_mute.swap(muted, Ordering::Release);
            if muted && !was {
                self.ring.clear();
                self.feed.request_flush();
            }
        }

        pub fn release_locked(&mut self) {
            self.enabled.store(false, Ordering::Release);
            self.out_stream = None;
            self.active_device.clear();
            self.ring.clear();
            self.feed.clear();
        }
        pub fn apply(&mut self, enabled: bool, device: &str, level: f32) -> Result<(), String> {
            self.level_bits.store(
                level.clamp(0.0, super::MONITOR_LEVEL_MAX).to_bits(),
                Ordering::Relaxed,
            );
            if !enabled {
                self.enabled.store(false, Ordering::Release);
                if self.out_stream.is_some() {
                    // Tear the stream down under the host lock (native device-graph
                    // teardown shares the same non-reentrant state as construction).
                    let _guard = AUDIO_HOST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
                    self.out_stream = None;
                }
                self.active_device.clear();
                self.ring.clear();
                self.feed.clear();
                return Ok(());
            }
            if self.out_stream.is_none() || self.active_device != device {
                let _guard = AUDIO_HOST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
                self.out_stream = None; // drop the old stream (frees the device) first
                self.ring.clear();
                self.feed.clear();
                let stream = build_output(
                    device,
                    self.in_rate,
                    &self.ring,
                    &self.feed,
                    &self.level_bits,
                )?;
                self.out_stream = Some(stream);
                self.active_device = device.to_string();
            }
            self.enabled.store(true, Ordering::Release);
            Ok(())
        }
    }

    /// Can [`build_output`] actually build a stream in this sample format?
    ///
    /// ⭐ ONE LIST NOW, not two. This used to be a hand-maintained `matches!` here whose comment
    /// said it "IS `build_output`'s match arms and has to stay in step with them" — and it had
    /// already drifted from `device.rs`, which carried the same four formats with no list at all
    /// and no way for the monitor's picker to know. Both now ask
    /// [`crate::device::supported_device_format`], and both build through the one
    /// `dispatch_format!`, so a format is carried on every path or refused on every path.
    fn buildable_format(f: SampleFormat) -> bool {
        crate::device::supported_device_format(f)
    }

    /// Pick an output config at `want_rate` from what the device offers (so the ring's
    /// samples play straight through with no resampling), else `None`.
    ///
    /// ⚠️ THE FORMAT CHOICE IS THE WHOLE POINT (#8). This took the FIRST range whose rate span
    /// covered `want_rate` with no regard for its sample format, and on ALSA the first format a
    /// rig codec offers is `I8` — which [`build_output`] could not build, so the monitor died with
    /// "unsupported monitor output format: I8" on a card whose audio the DECODE path was opening
    /// happily the whole time. The decode path never hit this because it takes
    /// `default_output_config()`, the card's own PREFERRED format, and never enumerates. Picking
    /// nothing is safe: `build_output` then falls back to that same default config.
    ///
    /// ⭐ AND IT PICKS THE BEST, NOT THE FIRST. Every format is buildable now
    /// ([`crate::device::DeviceSample`]), so a "skip what I cannot build" filter would no longer
    /// skip `I8` at all — it would OPEN in `I8` on a card that also offered `I16`, turning a fixed
    /// bug into an 8-bit monitor. Where there is a choice, [`crate::device::format_quality_rank`]
    /// makes it, and it is our ranking rather than cpal's so it cannot move under a dependency bump.
    fn output_config_at_rate(
        configs: impl Iterator<Item = cpal::SupportedStreamConfigRange>,
        want_rate: u32,
    ) -> Option<cpal::SupportedStreamConfig> {
        configs
            .filter(|range| {
                buildable_format(range.sample_format())
                    && range.min_sample_rate() <= want_rate
                    && want_rate <= range.max_sample_rate()
            })
            .max_by_key(|range| crate::device::format_quality_rank(range.sample_format()))
            // FALLIBLE: cpal 0.18's `with_sample_rate` PANICS out of range. The filter above
            // already guarantees the range covers `want_rate`, so this cannot return None — using
            // the checked form anyway costs nothing and removes a panic path from the open path.
            .and_then(|range| range.try_with_sample_rate(want_rate))
    }

    /// The monitor's output callback, once, for every sample format.
    ///
    /// Wait-free by construction: it pops the capture callback's [`SpscRing`] through a
    /// [`MonoResampler`] that holds only a phase accumulator, so neither audio thread can block the
    /// other. An underrun is silence, never a stall.
    #[allow(clippy::too_many_arguments)]
    fn build_monitor_stream<T: crate::device::DeviceSample + Send + 'static>(
        dev: &cpal::Device,
        config: &cpal::StreamConfig,
        out_ch: usize,
        in_rate: u32,
        out_rate: u32,
        ring: &Arc<SpscRing>,
        feed: &MonitorFeed,
        level_bits: &Arc<AtomicU32>,
    ) -> Result<Stream, String> {
        let ring_cb = ring.clone();
        let feed_cb = feed.clone();
        let level_cb = level_bits.clone();
        let mut playout = Playout::new(in_rate, out_rate);
        dev.build_output_stream(
            // `StreamConfig` is `Copy` in 0.18 and taken BY VALUE.
            *config,
            move |data: &mut [T], _: &cpal::OutputCallbackInfo| {
                let level = f32::from_bits(level_cb.load(Ordering::Relaxed));
                let n = data.len().div_ceil(out_ch);
                let mut frames = data.chunks_mut(out_ch);
                // The capture's ring, or another source's while it is the station's (TCI audio,
                // native Flex audio), through its jitter buffer.
                playout.fill(&ring_cb, &feed_cb, n, |s| {
                    // Bounded HERE, on every format including f32: unlike the TX path this is a
                    // product of two operator-set gains, the listening level up to +20 dB of
                    // boost, and genuinely exceeds unity (`monitor_sample` limits it).
                    let v = T::from_unit(super::monitor_sample(s, level));
                    if let Some(frame) = frames.next() {
                        for x in frame.iter_mut() {
                            *x = v;
                        }
                    }
                });
            },
            err_fn,
            None,
        )
        .map_err(|e| e.to_string())
    }

    /// Build and start the monitor output stream on `device_name` ("" = default).
    /// The caller MUST already hold [`AUDIO_HOST_LOCK`]. Opens at `in_rate` when the
    /// device supports it (pure pass-through); otherwise falls back to the device
    /// default rate and nearest-neighbour resamples in the callback.
    ///
    /// A NAMED device that will not resolve is an `Err` (already non-fatal — it gets its
    /// own error lane in `service.rs`), never the system default. This one is a TX-safety
    /// edge, not just honesty: `monitor_would_transmit` guards by comparing NAMES, so a
    /// silent fallback to the system default could land on the device that IS the rig's TX
    /// output and monitor the received band straight back onto the air, with the guard
    /// none the wiser because the name it checked was never the device that opened.
    fn build_output(
        device_name: &str,
        in_rate: u32,
        ring: &Arc<SpscRing>,
        feed: &MonitorFeed,
        level_bits: &Arc<AtomicU32>,
    ) -> Result<Stream, String> {
        let host = cpal::default_host();
        let name = (!device_name.trim().is_empty()).then_some(device_name);
        let dev = crate::device::resolve_configured(
            || host.output_devices().ok(),
            name,
            host.default_output_device(),
            "monitor output",
        )?;
        let supported = dev
            .supported_output_configs()
            .ok()
            .and_then(|c| output_config_at_rate(c, in_rate))
            .or_else(|| dev.default_output_config().ok())
            .ok_or("no monitor output config")?;
        let out_rate = supported.sample_rate();
        let out_ch = supported.channels() as usize;
        let sample_format = supported.sample_format();
        let config: cpal::StreamConfig = supported.config();

        let stream = dispatch_format!(
            sample_format,
            build_monitor_stream,
            "monitor output",
            &dev,
            &config,
            out_ch.max(1),
            in_rate,
            out_rate,
            ring,
            feed,
            level_bits,
        )?;
        stream.play().map_err(|e| e.to_string())?;
        Ok(stream)
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use cpal::{SupportedBufferSize, SupportedStreamConfigRange};

        fn range(fmt: SampleFormat, lo: u32, hi: u32) -> SupportedStreamConfigRange {
            SupportedStreamConfigRange::new(2, lo, hi, SupportedBufferSize::Unknown, fmt)
        }

        /// ⭐ THE FORMAT-COVERAGE OUTAGE. Every audio path in this crate handles exactly four of
        /// the ten sample formats cpal 0.15 can report, and anything else is refused — the monitor
        /// refuses to open, and on the DECODE path the same gap fails `CpalBackend::open` outright,
        /// which is no audio at all. That is already live (a card whose default config is `U16` or
        /// `F64` gets nothing today), and the cpal 0.18 upgrade widens it: 0.18 adds `I24`/`U24`
        /// and re-ranks `default_*_config()` so `F64`, `U32`, `I24` and `U24` all outrank the `I16`
        /// we do handle. A macOS enumeration fix must not become a Windows and Linux outage, so the
        /// coverage is closed FIRST, on 0.15, for every format that exists there.
        #[test]
        fn every_sample_format_the_host_can_report_is_carried() {
            // The six that were missing. `U16` and `F64` are the plausible ones today; the rest
            // close the class rather than leave it open at a different width.
            for fmt in [
                SampleFormat::I8,
                SampleFormat::U16,
                SampleFormat::U32,
                SampleFormat::I64,
                SampleFormat::U64,
                SampleFormat::F64,
            ] {
                assert!(
                    buildable_format(fmt),
                    "{fmt:?} is a format cpal can hand us, and refusing it is an audio outage"
                );
            }
            // ...and the four that always worked still do — the positive control, since a
            // `buildable_format` that simply returned true would pass the loop above.
            for fmt in [
                SampleFormat::F32,
                SampleFormat::I16,
                SampleFormat::U8,
                SampleFormat::I32,
            ] {
                assert!(buildable_format(fmt), "{fmt:?} regressed");
            }
        }

        /// ⭐ #8 ON THE WIRE: *"unsupported format: I8"* on the very card whose audio the decoder
        /// was already reading. ALSA offers `I8` FIRST, the picker took the first range whose
        /// rate span fitted, and `build_output` then had no arm for it — so the monitor refused to
        /// open a device the decode path opens every session.
        ///
        /// The fix has since moved on twice. `I8` is now BUILDABLE, so "skip what I cannot build"
        /// would let the picker take it — and hand the operator an 8-bit monitor on a card that
        /// also offered `I16`. The rule is now "take the BEST buildable one", which lands on the
        /// same answer here for a better reason.
        #[test]
        fn the_picker_takes_the_best_format_not_the_first() {
            let offered = [
                range(SampleFormat::I8, 8_000, 48_000), // what ALSA offers first
                range(SampleFormat::I16, 8_000, 48_000),
            ];
            let picked = output_config_at_rate(offered.into_iter(), 12_000)
                .expect("a buildable format was on offer");
            assert_eq!(
                picked.sample_format(),
                SampleFormat::I16,
                "the picker must pass over I8 for the better format offered alongside it"
            );
            assert_eq!(picked.sample_rate(), 12_000, "still at the ring's rate");

            // ...and it reaches PAST a mediocre one for the best, not merely past the worst.
            let offered = [
                range(SampleFormat::I8, 8_000, 48_000),
                range(SampleFormat::I16, 8_000, 48_000),
                range(SampleFormat::F32, 8_000, 48_000),
            ];
            assert_eq!(
                output_config_at_rate(offered.into_iter(), 12_000)
                    .unwrap()
                    .sample_format(),
                SampleFormat::F32,
            );

            // I8 ALONE is now opened rather than refused — the coverage half of the change. An
            // 8-bit monitor is poor; silence and an error banner are worse.
            assert_eq!(
                output_config_at_rate([range(SampleFormat::I8, 8_000, 48_000)].into_iter(), 12_000)
                    .unwrap()
                    .sample_format(),
                SampleFormat::I8,
            );
        }

        /// The other direction, and the one that says the filter is a FILTER rather than a
        /// blanket refusal: every format `build_output` handles is still pickable, and the
        /// rate span is still what decides between them.
        #[test]
        fn every_buildable_format_is_still_picked_and_the_rate_span_still_decides() {
            for fmt in [
                SampleFormat::F32,
                SampleFormat::I16,
                SampleFormat::U8,
                SampleFormat::I32,
            ] {
                let picked = output_config_at_rate([range(fmt, 8_000, 48_000)].into_iter(), 12_000)
                    .unwrap_or_else(|| panic!("{fmt:?} is buildable and must be pickable"));
                assert_eq!(picked.sample_format(), fmt);
            }
            // A buildable format whose span does NOT cover the rate is still passed over.
            assert!(
                output_config_at_rate(
                    [range(SampleFormat::I16, 44_100, 48_000)].into_iter(),
                    12_000
                )
                .is_none(),
                "a range that cannot reach the ring's rate is not a candidate"
            );
        }

        /// Nothing USABLE on offer is `None`, NOT a config that would fail to build —
        /// `build_output` then falls back to the card's own default config, which is exactly the
        /// route the decode path takes and the reason rig audio opens at all.
        ///
        /// The format half of this is now unreachable BY CONSTRUCTION on cpal 0.15 — every format
        /// it can report is buildable — so what is left to test is the rate half. The arm still
        /// matters: `SampleFormat` is `#[non_exhaustive]`, and cpal 0.18 adds DSD variants that
        /// cannot be carried by scaling and must never be picked.
        #[test]
        fn nothing_usable_on_offer_yields_none_so_the_default_config_is_used() {
            assert!(
                output_config_at_rate(
                    [range(SampleFormat::I16, 44_100, 48_000)].into_iter(),
                    12_000
                )
                .is_none(),
                "no range reaches the ring's rate → fall back to the card's default config"
            );
            assert!(
                output_config_at_rate(std::iter::empty(), 12_000).is_none(),
                "nothing on offer at all"
            );
        }
    }
}

#[cfg(test)]
mod tests {
    #[cfg(feature = "device")]
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    #[cfg(feature = "device")]
    use std::sync::Arc;

    /// A transmission must not be played back to the operator, and what was buffered before it
    /// must not surface afterwards.
    ///
    /// Drives the REAL thing — `Monitor::set_tx_mute` and the atomics the capture callback reads.
    /// The first version of this test did not: it built a `SpscRing`, called `clear()` and checked
    /// the ring was empty, which `SpscRing::clear` already has its own test for and which passes
    /// with this whole feature deleted (kd9taw caught it on #158). A test that cannot fail when the
    /// feature is removed is not evidence of the feature.
    ///
    /// `Monitor` needs no audio device to construct: `new` takes the shared `Arc`s and
    /// `out_stream` starts `None`.
    #[cfg(feature = "device")]
    #[test]
    fn muting_for_a_transmission_closes_the_gate_and_discards_the_audio_that_preceded_it() {
        let ring = Arc::new(SpscRing::new(64));
        let enabled = Arc::new(AtomicBool::new(true));
        let tx_mute = Arc::new(AtomicBool::new(false));
        let level = Arc::new(AtomicU32::new(0.5f32.to_bits()));
        let mut m = Monitor::new(
            ring.clone(),
            enabled.clone(),
            tx_mute.clone(),
            level.clone(),
            48_000,
        );

        for _ in 0..16 {
            assert!(
                ring.push(0.5),
                "fixture: band audio buffered before the over"
            );
        }

        // THE RISING EDGE. The gate the capture callback reads closes, and the audio captured
        // before the key went down goes with it — otherwise it plays out as a burst of the past
        // when the over ends, which is a stranger artefact than the one this fixes.
        m.set_tx_mute(true);
        assert!(tx_mute.load(Ordering::Relaxed), "the gate closed");
        assert_eq!(ring.len(), 0, "and the pre-TX audio went with it");

        // EDGE-TRIGGERED, which is a claim the design makes and therefore has to be held to:
        // muting again mid-over must not wipe anything a second time.
        assert!(ring.push(0.25), "something arrives while still keyed");
        m.set_tx_mute(true);
        assert_eq!(ring.len(), 1, "muting again is not a second clear");

        // AND THE OPERATOR'S OWN SETTING IS UNTOUCHED THROUGHOUT. This is the invariant the whole
        // design rests on — the reason the mute is a second atomic rather than borrowing
        // `enabled` — and nothing held us to it before.
        m.set_tx_mute(false);
        assert!(
            !tx_mute.load(Ordering::Relaxed),
            "the gate reopens when the over ends"
        );
        assert!(
            enabled.load(Ordering::Relaxed),
            "the operator's monitor setting survives a transmission unchanged"
        );
    }

    /// Another source's audio (TCI) queued for the monitor is discarded on the keying edge too, and
    /// its writes see the same mute gate as the capture callback.
    #[cfg(feature = "device")]
    #[test]
    fn muting_for_a_transmission_also_discards_another_sources_audio() {
        let enabled = Arc::new(AtomicBool::new(true));
        let tx_mute = Arc::new(AtomicBool::new(false));
        let mut m = Monitor::new(
            Arc::new(SpscRing::new(64)),
            enabled,
            tx_mute,
            Arc::new(AtomicU32::new(0.5f32.to_bits())),
            48_000,
        );
        let feed = m.feed();
        feed.set_active(true);
        assert!(feed.open(), "control: on, unmuted, the source");
        // More than the pre-roll, so the output would play it at once.
        let preroll = 48_000 * super::FEED_PREROLL_MS / 1_000;
        feed.push(&vec![0.5; preroll + 480]);
        m.set_tx_mute(true);
        assert!(!feed.open(), "the mute closes another source's gate too");
        // The discard is the output callback's to make: the ring's read side is its alone, and a
        // clear from the loop thread racing its read can lose, replaying the whole jitter buffer
        // of pre-key audio into the over.
        assert_eq!(
            feed.queued(),
            preroll + 480,
            "the loop thread moved the output's read side"
        );
        let card = SpscRing::new(16);
        let mut p = Playout::new(48_000, 48_000);
        let mut played = Vec::new();
        p.fill(&card, &feed, 480, |s| played.push(s));
        assert!(
            played.iter().all(|s| *s == 0.0),
            "audio from before the key played in the over"
        );
        assert_eq!(feed.queued(), 0, "and its pre-TX audio went with it");
        // Audio after the over is the band's now: none of it is eaten by the discard.
        m.set_tx_mute(false);
        assert!(feed.open(), "reopened after the over");
        feed.push(&vec![0.25; preroll + 480]);
        let mut played = Vec::new();
        p.fill(&card, &feed, 480, |s| played.push(s));
        assert!(
            played.iter().all(|s| *s == 0.25),
            "the audio after the over did not play"
        );
    }

    /// A feed at 1 kHz (so a millisecond is a sample), on and unmuted, and the output's consumer
    /// at the same rate: a pre-roll of 100 samples, at most 300 queued.
    fn feed_and_playout() -> (MonitorFeed, Playout) {
        let feed = MonitorFeed::new(
            1_000,
            std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true)),
            std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)),
        );
        (feed, Playout::new(1_000, 1_000))
    }

    /// One output callback of `frames`: what it played.
    fn callback(p: &mut Playout, card: &SpscRing, feed: &MonitorFeed, frames: usize) -> Vec<f32> {
        let mut out = Vec::new();
        p.fill(card, feed, frames, |s| out.push(s));
        out
    }

    /// ⭐ THE OUTPUT PLAYS THE SOURCE THE STATION HEARS. With no other source active it plays the
    /// capture's ring as it always did (the card path unchanged: no pre-roll, sample for sample);
    /// while one is active it plays that one's, and each switch empties the ring it leaves, so
    /// nothing from before a switch plays after it.
    #[test]
    fn the_monitor_plays_the_active_source_and_the_card_otherwise() {
        let card = SpscRing::new(16);
        let (feed, mut p) = feed_and_playout();
        card.push_slice(&[0.1, 0.2]);
        feed.push(&[0.9]);
        assert_eq!(
            callback(&mut p, &card, &feed, 1),
            [0.1],
            "inactive: the card's audio at once, in order"
        );
        assert_eq!(feed.queued(), 0, "the inactive source's audio was dropped");
        feed.set_active(true);
        feed.push(&[0.7; 100]);
        assert_eq!(
            callback(&mut p, &card, &feed, 1),
            [0.7],
            "active: the other source's audio"
        );
        assert!(card.is_empty(), "the card's leftover went at the switch");
        feed.set_active(false);
        card.push(0.3);
        assert_eq!(callback(&mut p, &card, &feed, 1), [0.3], "the card again");
        assert_eq!(feed.queued(), 0);
    }

    /// ⭐ NETWORK JITTER IS NOT A GAP IN THE HEADPHONES. A source's audio arrives in 43 ms blocks
    /// whose arrival wanders by up to 70 ms (each one on time on average), while the output takes
    /// 10 ms a callback at the device's steady pace. Once the pre-roll is queued, every sample
    /// played is the band's: no hole of silence anywhere. The control: the same feed played from an
    /// empty start with no pre-roll (what the monitor did before) is full of holes.
    #[test]
    fn a_feed_arriving_irregularly_plays_without_gaps() {
        let run = |preroll: bool| {
            let card = SpscRing::new(16);
            let (feed, mut p) = feed_and_playout();
            if !preroll {
                p.preroll = 1;
            }
            feed.set_active(true);
            // Block k is due at 43k ms and arrives up to 70 ms late, in order.
            let jitter = [0, 70, 10, 65, 0, 40, 70, 5, 55, 20, 70, 0, 30, 60];
            let mut arrive: Vec<usize> = Vec::new();
            for k in 0..140 {
                let at = 43 * k + jitter[k % jitter.len()];
                arrive.push(at.max(arrive.last().copied().unwrap_or(0)));
            }
            let mut played = Vec::new();
            let mut next = 0;
            for now in (0..43 * 140).step_by(10) {
                while next < arrive.len() && arrive[next] <= now {
                    feed.push(&[0.5; 43]);
                    next += 1;
                }
                played.extend(callback(&mut p, &card, &feed, 10));
            }
            let first = played.iter().position(|&s| s != 0.0).expect("audio played");
            played[first..played.len() - 200]
                .iter()
                .filter(|&&s| s == 0.0)
                .count()
        };
        assert!(
            run(false) > 0,
            "control: with no pre-roll the jitter is heard as holes"
        );
        assert_eq!(
            run(true),
            0,
            "holes in the monitor's audio after the pre-roll"
        );
    }

    /// A feed that runs dry (the source stalled) holds silence until the pre-roll is queued again,
    /// rather than playing each scrap the moment it arrives; then it plays on.
    #[test]
    fn a_feed_that_ran_dry_waits_for_the_pre_roll_again() {
        let card = SpscRing::new(16);
        let (feed, mut p) = feed_and_playout();
        feed.set_active(true);
        feed.push(&[0.5; 99]);
        assert!(
            callback(&mut p, &card, &feed, 10).iter().all(|&s| s == 0.0),
            "short of the pre-roll: silence"
        );
        feed.push(&[0.5]);
        assert!(
            callback(&mut p, &card, &feed, 100)
                .iter()
                .all(|&s| s == 0.5),
            "the pre-roll queued: it plays, all of it"
        );
        assert_eq!(callback(&mut p, &card, &feed, 1), [0.0], "dry");
        feed.push(&[0.5; 50]);
        assert!(
            callback(&mut p, &card, &feed, 10).iter().all(|&s| s == 0.0),
            "a scrap after running dry waits for the rest of the pre-roll"
        );
        feed.push(&[0.5; 50]);
        assert_eq!(
            callback(&mut p, &card, &feed, 10),
            [0.5; 10],
            "and plays on"
        );
    }

    /// ⛔ THE HEADPHONES NEVER FALL FURTHER AND FURTHER BEHIND. A source whose clock runs 2% fast
    /// for ten minutes, and a 600 ms burst after a stall, never leave more than the jitter buffer's
    /// ceiling queued after a callback: the oldest goes, down to the pre-roll.
    #[test]
    fn a_feed_that_ran_dry_or_was_cut_back_is_counted() {
        let (feed, mut p) = feed_and_playout();
        let card = SpscRing::new(16);
        let ms = |n: usize| feed.rate() as usize * n / 1_000;
        feed.set_active(true);
        callback(&mut p, &card, &feed, ms(50));
        assert_eq!(feed.lapses(), (0, 0), "nothing has come yet");
        feed.push(&vec![0.5; ms(120)]);
        callback(&mut p, &card, &feed, ms(120));
        assert_eq!(feed.lapses(), (0, 0));
        callback(&mut p, &card, &feed, ms(50));
        callback(&mut p, &card, &feed, ms(50));
        assert_eq!(feed.lapses(), (1, 0), "once, however long it stays empty");
        feed.push(&vec![0.5; ms(320)]);
        callback(&mut p, &card, &feed, ms(10));
        assert_eq!(feed.lapses(), (1, ms(220) as u32));
        // What does not even fit.
        let free = feed.ring.capacity() - feed.queued();
        feed.push(&vec![0.5; free + 7]);
        assert_eq!(feed.lapses(), (1, ms(220) as u32 + 7));
    }

    #[test]
    fn the_jitter_buffer_is_bounded() {
        let card = SpscRing::new(16);
        let (feed, mut p) = feed_and_playout();
        feed.set_active(true);
        let mut most = 0;
        for i in 0..60_000 {
            feed.push(&[0.5; 10]);
            if i % 50 == 0 {
                feed.push(&[0.5]);
            }
            let _ = callback(&mut p, &card, &feed, 10);
            most = most.max(feed.queued());
        }
        assert!(most <= FEED_MAX_MS, "{most} ms queued from a fast clock");
        feed.push(&[0.5; 600]);
        let _ = callback(&mut p, &card, &feed, 10);
        assert!(
            feed.queued() <= FEED_PREROLL_MS,
            "a burst caught up to the pre-roll"
        );
    }
    use super::*;

    use crate::notify_sound::Naming::{Alsa, Endpoint};

    /// No card numbers resolve: a test names its own cards.
    fn no_cards(_: u32) -> Option<String> {
        None
    }

    /// The guard as Windows / macOS name their devices.
    fn endpoint(monitor: &str, tx: &str) -> bool {
        monitor_would_transmit_as(monitor, &[tx.to_string()], None, Endpoint, &no_cards)
    }

    /// The guard as Linux (ALSA) names its devices, card 1 being `CODEC`.
    fn alsa(monitor: &str, tx: &str) -> bool {
        let cards = |n: u32| (n == 1).then(|| "CODEC".to_string());
        monitor_would_transmit_as(monitor, &[tx.to_string()], None, Alsa, &cards)
    }

    #[test]
    fn guard_blocks_same_device_and_both_default() {
        // Both empty = both "system default output" → the same device → blocked.
        assert!(endpoint("", ""));
        // Same name (case-insensitive) → blocked.
        assert!(endpoint("USB Audio CODEC", "usb audio codec"));
        assert!(endpoint(" Speakers ", "Speakers"));
        // Distinct devices → allowed.
        assert!(!endpoint("Headphones", "USB Audio CODEC"));
        // One default the host could not name, one named → cannot be told apart → blocked.
        assert!(endpoint("Headphones", ""));
        assert!(endpoint("", "USB Audio CODEC"));
    }

    /// Windows / macOS: a second identically named codec is listed with a " #N", and Windows
    /// numbers it inside its name ("2- "); the numbers move when one is unplugged, so the twins are
    /// one device. Case and spaces never tell two devices apart.
    #[test]
    fn guard_blocks_a_renumbered_twin_codec_by_any_spelling() {
        for (monitor, tx) in [
            ("USB Audio CODEC #2", "USB Audio CODEC"),
            ("USB Audio CODEC", "USB Audio CODEC #3"),
            (
                "Speakers (2- USB Audio CODEC)",
                "Speakers (USB Audio CODEC)",
            ),
            (
                "Speakers (3- USB Audio CODEC)",
                "Speakers (2- USB Audio CODEC)",
            ),
            (
                "  speakers (usb audio codec) ",
                "Speakers (USB Audio CODEC)",
            ),
        ] {
            assert!(
                endpoint(monitor, tx),
                "{monitor:?} against {tx:?} let through"
            );
        }
        // Positive controls: different devices still monitor.
        for (monitor, tx) in [
            ("Headphones (Realtek Audio)", "Speakers (USB Audio CODEC)"),
            (
                "Headphones (USB Audio CODEC)",
                "Speakers (2- USB Audio CODEC)",
            ),
            ("Speakers (Line 2- Out)", "Speakers (Line Out)"),
        ] {
            assert!(!endpoint(monitor, tx), "{monitor:?} against {tx:?} refused");
        }
    }

    /// Linux: the sound server's default (`default`, `pulse`, `pipewire`…) may be the rig's card,
    /// so against a card it is refused, either way round; a renumbered twin card (`CODEC_1`), the
    /// card by its number and by another plugin are the rig's card. Two different cards monitor.
    #[test]
    fn guard_blocks_linux_aliases_of_the_tx_card() {
        let tx = "plughw:CARD=CODEC,DEV=0";
        for monitor in [
            "default",
            "pulse",
            "pipewire",
            "sysdefault",
            " DEFAULT ",
            "rigtx",
            "hw:CARD=CODEC,DEV=0",
            "hw:CARD=codec,DEV=0",
            "front:CARD=CODEC,DEV=0",
            "plughw:CARD=CODEC_1,DEV=0",
            "hw:1,0",
            "hw:2,0",
            "",
        ] {
            assert!(alsa(monitor, tx), "{monitor:?} let through");
        }
        // The TX device on the sound server's default: no card can be shown to differ from it.
        for tx in ["default", "pulse", "pipewire", ""] {
            assert!(alsa("hw:CARD=PCH,DEV=0", tx), "against {tx:?} let through");
        }
        // Both on the sound server's default: the same target.
        assert!(alsa("pulse", "default"));
        // Positive controls: another card, by name or by a number that resolves elsewhere.
        assert!(!alsa("hw:CARD=PCH,DEV=0", tx));
        assert!(!alsa("plughw:CARD=Headset,DEV=0", tx));
        assert!(!alsa("hw:CARD=PCH,DEV=0", "hw:1,0"));
        assert!(!alsa("front:CARD=PCH,DEV=0", "hw:CARD=CODEC,DEV=0"));
    }

    /// SmartSDR's DAX transmit device carries what is played on it to a Flex's transmitter, whatever
    /// Nexus's own TX audio device is (with native Flex audio, it is not that device at all): the
    /// monitor never opens on it. Its names as SmartSDR's DAX documents it, and as newer DAX
    /// drivers name the live endpoint (see the DAX pairing in Settings).
    #[test]
    fn guard_blocks_the_flex_dax_transmit_device() {
        for dax_tx in [
            "DAX Audio TX (FlexRadio Systems DAX TX)",
            "DAX Audio TX",
            "DAX TX (FlexRadio DAX)",
            " dax tx ",
        ] {
            assert!(endpoint(dax_tx, "Speakers"), "{dax_tx:?} let through");
            assert!(endpoint(dax_tx, ""), "{dax_tx:?} let through");
            assert!(
                monitor_would_transmit(dax_tx, &["Speakers".to_string()], None),
                "{dax_tx:?} let through on this computer"
            );
        }
        // The receive devices, and devices that only mention DAX, are headphones like any other.
        for other in [
            "DAX Audio RX 1 (FlexRadio Systems DAX Audio)",
            "DAX RESERVED AUDIO RX 3",
            "DAX IQ RX 1",
            "Headphones (DAX TX helper)",
            "DAX TXT",
        ] {
            assert!(!endpoint(other, "USB Audio CODEC"), "{other:?} refused");
        }
    }

    /// A station: the radio in use on its own codec, and `other` beside it.
    fn station_with(other: tempo_app::settings::RadioProfile) -> tempo_app::settings::Settings {
        let active = tempo_app::settings::RadioProfile {
            id: 1,
            name: "FTDX10".into(),
            rig_conn: "serial".into(),
            audio_out: "Speakers (USB Audio CODEC)".into(),
            ..Default::default()
        };
        tempo_app::settings::Settings {
            audio_out: active.audio_out.clone(),
            radios: vec![active, other],
            active_radio: 1,
            ..Default::default()
        }
    }

    /// A second radio with no TX audio device set, connected by `conn`.
    fn other_radio(conn: &str) -> tempo_app::settings::RadioProfile {
        let mut p = tempo_app::settings::RadioProfile {
            id: 2,
            name: "Radio 2".into(),
            ..Default::default()
        };
        p.rig_conn = conn.into();
        p.audio_out = String::new();
        p.rig_model = 3078;
        p.tci_host = "127.0.0.1".into();
        p.tci_port = 50001;
        p.tci_audio = true;
        p
    }

    /// The monitor on the system default output ("Headphones"), as Windows / macOS name it, against
    /// the station's TX devices from its settings.
    fn monitor_on_default(s: &tempo_app::settings::Settings) -> bool {
        let tx = crate::notify_sound::tx_audio_devices(s);
        monitor_would_transmit_as("Headphones", &tx, Some("Headphones"), Endpoint, &no_cards)
    }

    /// ⛔ A RADIO WHOSE TX AUDIO IS NOT ON THIS COMPUTER'S SOUND CARD IS NO "SYSTEM DEFAULT" TX
    /// DEVICE: an Icom on its network connection (nothing transmits over it), a TCI radio with its
    /// audio over TCI, and a Flex on Nexus's own client with native audio, each with no TX audio
    /// device set, leave the monitor on the default output. A radio that DOES transmit from a card
    /// with none set still refuses it (fail safe): a serial rig, TCI with its audio off, the Flex
    /// client with native audio off.
    #[test]
    fn a_radio_with_no_sound_card_tx_audio_leaves_the_default_output_to_the_monitor() {
        let mut flex = other_radio("network");
        flex.rig_model = 2036;
        flex.flex_native_cat = true;
        flex.flex_radio_ip = "192.168.1.50".into();
        flex.flex_native_audio = true;
        for (what, p) in [
            ("Icom network", other_radio("icomlan")),
            ("TCI with its audio", other_radio("tci")),
            ("Flex client with native audio", flex.clone()),
        ] {
            let s = station_with(p);
            assert_eq!(
                crate::notify_sound::tx_audio_devices(&s),
                vec!["Speakers (USB Audio CODEC)".to_string(); 2],
                "{what}: its empty TX device was counted"
            );
            assert!(!monitor_on_default(&s), "{what}: the monitor was refused");
        }
        let mut tci_card = other_radio("tci");
        tci_card.tci_audio = false;
        let mut flex_card = flex;
        flex_card.flex_native_audio = false;
        for (what, p) in [
            ("a serial rig", other_radio("serial")),
            ("TCI with its audio off", tci_card),
            ("Flex client with native audio off", flex_card),
        ] {
            let s = station_with(p);
            assert!(
                crate::notify_sound::tx_audio_devices(&s).contains(&String::new()),
                "{what}: its system-default TX device was left out"
            );
            assert!(
                monitor_on_default(&s),
                "{what}: the monitor was let through"
            );
        }
    }

    /// ⛔ A FLEX ON OMNIRIG OR TCI TRANSMITS FROM THE SOUND CARD, whatever its Flex switches say.
    /// Those connections start their own driver before the Flex client is ever asked
    /// (`service::spawn_cat_daemon`), so the client and its DAX audio never run there, and the
    /// radio loop plays the over to the TX device: with none set, the system default output. The
    /// sounds and the monitor must refuse that output, as for any serial rig. Positive control: the
    /// same Flex on Serial or Network, where the client runs, still leaves it to them.
    #[test]
    fn a_flex_on_omnirig_or_tci_counts_its_system_default_tx_device() {
        let flex_on = |conn: &str| {
            let mut p = other_radio(conn);
            p.rig_model = 2036;
            p.flex_native_cat = true;
            p.flex_radio_ip = "192.168.1.50".into();
            p.flex_native_audio = true;
            // TCI with its own audio off: the TCI client keys card audio.
            p.tci_audio = false;
            p
        };
        for conn in ["omnirig", "tci"] {
            let s = station_with(flex_on(conn));
            assert!(
                crate::notify_sound::tx_audio_devices(&s).contains(&String::new()),
                "Flex on {conn}: its system-default TX device was left out"
            );
            assert!(
                monitor_on_default(&s),
                "Flex on {conn}: the monitor was let through"
            );
        }
        for conn in ["serial", "network"] {
            let s = station_with(flex_on(conn));
            assert!(
                !crate::notify_sound::tx_audio_devices(&s).contains(&String::new()),
                "Flex client on {conn}: its empty TX device was counted"
            );
        }
        // The flat mirror of the radio in use follows the same rule.
        let mut s = tempo_app::settings::Settings {
            radios: Vec::new(),
            audio_out: String::new(),
            rig_conn: "omnirig".into(),
            rig_model: 2036,
            flex_native_cat: true,
            flex_radio_ip: "192.168.1.50".into(),
            flex_native_audio: true,
            ..Default::default()
        };
        assert_eq!(
            crate::notify_sound::tx_audio_devices(&s),
            vec![String::new()]
        );
        s.rig_conn = "serial".into();
        assert_eq!(
            crate::notify_sound::tx_audio_devices(&s),
            Vec::<String>::new()
        );
    }

    /// The same rule for the radio in use's flat setting: on TCI with its audio over TCI and no TX
    /// device, it is no TX device; on a serial rig with none, it is the system default.
    #[test]
    fn the_radio_in_uses_flat_tx_device_follows_the_same_rule() {
        let mut s = tempo_app::settings::Settings {
            radios: Vec::new(),
            audio_out: String::new(),
            rig_conn: "tci".into(),
            rig_model: 3078,
            tci_host: "127.0.0.1".into(),
            tci_port: 50001,
            tci_audio: true,
            ..Default::default()
        };
        assert_eq!(
            crate::notify_sound::tx_audio_devices(&s),
            Vec::<String>::new()
        );
        assert!(!monitor_on_default(&s), "TCI: refused");
        s.rig_conn = "serial".into();
        assert_eq!(
            crate::notify_sound::tx_audio_devices(&s),
            vec![String::new()]
        );
        assert!(monitor_on_default(&s), "serial: let through");
    }

    /// The refusal names what the monitor clashed with: the radio by its name and its device, or
    /// "the system default output", and what to do; a TX output held open is named as that.
    #[test]
    fn the_monitor_refusal_names_the_radio_and_the_device() {
        let owners = vec![
            ("Speakers (USB Audio CODEC)".to_string(), None),
            (String::new(), Some("IC-7300 portable".to_string())),
        ];
        let said = monitor_refusal_notice_as(
            "Headphones",
            &owners,
            &[],
            Some("Headphones"),
            Endpoint,
            &no_cards,
        );
        assert_eq!(
            said,
            "Headphone monitor is off: the chosen output is the TX audio of radio \u{201c}IC-7300 \
             portable\u{201d} (the system default output), so monitoring it would transmit the \
             received band. Pick a separate headphone or speaker output (on Linux, by its card \
             name), or set the TX audio of radio \u{201c}IC-7300 portable\u{201d} to its own device \
             in Settings ▸ Radio ▸ Audio."
        );
        // A named device of the radio in use (the flat setting) beats a default clash.
        let said = monitor_refusal_notice_as(
            "Speakers (USB Audio CODEC)",
            &owners,
            &[],
            Some("Speakers (USB Audio CODEC)"),
            Endpoint,
            &no_cards,
        );
        assert!(
            said.starts_with(
                "Headphone monitor is off: the chosen output is the TX audio of the radio in use \
                 (Speakers (USB Audio CODEC))"
            ),
            "{said}"
        );
        // Linux: unprovable, and named so.
        let said = monitor_refusal_notice_as(
            "default",
            &[(
                "plughw:CARD=CODEC,DEV=0".to_string(),
                Some("FT-991A".to_string()),
            )],
            &[],
            Some("default"),
            Alsa,
            &no_cards,
        );
        assert!(
            said.contains("cannot be told apart from the TX audio of radio \u{201c}FT-991A\u{201d} (plughw:CARD=CODEC,DEV=0)"),
            "{said}"
        );
        // Only a held output clashes.
        let said = monitor_refusal_notice_as(
            "USB Audio CODEC",
            &[("Speakers".to_string(), Some("A".to_string()))],
            &["USB Audio CODEC".to_string()],
            Some("Speakers"),
            Endpoint,
            &no_cards,
        );
        assert!(
            said.contains("the TX output the radio in use has open (USB Audio CODEC)"),
            "{said}"
        );
    }

    /// The Linux field case: PipeWire running, the radio's TX audio on its codec by card
    /// (`plughw:CARD=CODEC`), and the headphones picked by card directly: a USB DAC on the same
    /// chip family, so the kernel named it `CODEC_1`. The kernel names the two USB models, and they
    /// differ: the monitor plays. Controls: monitoring into the codec
    /// itself is still refused as the TX audio, and so is a twin of the same model; the sound
    /// server's own routes are still refused as unprovable, naming the radio.
    #[test]
    fn a_headphone_dac_twin_of_another_model_monitors_on_pipewire() {
        struct Pc;
        impl crate::notify_sound::CardLookup for Pc {
            fn id(&self, n: u32) -> Option<String> {
                ["PCH", "CODEC", "CODEC_1"]
                    .get(n as usize)
                    .map(|s| s.to_string())
            }
            fn model(&self, id: &str) -> Option<String> {
                match id.to_ascii_uppercase().as_str() {
                    "CODEC" => Some("08bb:29b3".into()),
                    "CODEC_1" => Some("08bb:2902".into()),
                    _ => None,
                }
            }
        }
        let tx = vec!["plughw:CARD=CODEC,DEV=0".to_string()];
        let refused =
            |monitor: &str| monitor_would_transmit_as(monitor, &tx, Some("pipewire"), Alsa, &Pc);
        assert!(!refused("plughw:CARD=CODEC_1,DEV=0"));
        assert!(!refused("hw:2,0"), "by number");
        assert!(
            refused("plughw:CARD=CODEC,DEV=0"),
            "control: the TX codec itself"
        );
        assert!(refused("hw:1,0"), "control: the TX codec by number");
        for server in ["pipewire", "pulse", "default"] {
            assert!(refused(server), "control: {server} may be the codec");
        }
        let said = monitor_refusal_notice_as(
            "pipewire",
            &[(tx[0].clone(), Some("FTDX10".to_string()))],
            &[],
            Some("pipewire"),
            Alsa,
            &Pc,
        );
        assert!(
            said.contains("cannot be told apart from the TX audio of radio \u{201c}FTDX10\u{201d}"),
            "{said}"
        );
        // Two of one model stay one device.
        assert!(monitor_would_transmit_as(
            "plughw:CARD=CODEC_1,DEV=0",
            &tx,
            None,
            Alsa,
            &|n: u32| ["PCH", "CODEC", "CODEC_1"]
                .get(n as usize)
                .map(|s| s.to_string())
        ));
    }

    /// This computer's guard is the JS8 sounds' guard under this computer's naming: the same
    /// answer for every pair, so the two cannot drift apart.
    #[test]
    fn the_guard_on_this_computer_is_the_js8_sounds_guard() {
        for (monitor, tx) in [
            ("default", "hw:CARD=CODEC,DEV=0"),
            ("hw:CARD=PCH,DEV=0", "hw:CARD=CODEC,DEV=0"),
            ("USB Audio CODEC #2", "USB Audio CODEC"),
            ("Headphones", "USB Audio CODEC"),
            ("Headphones", ""),
        ] {
            assert_eq!(
                monitor_would_transmit(monitor, &[tx.to_string()], None),
                crate::notify_sound::would_transmit(monitor, &[tx.to_string()], None),
                "{monitor:?} against {tx:?}"
            );
        }
    }

    #[test]
    fn resampler_equal_rate_is_passthrough() {
        let r = SpscRing::new(16);
        r.push_slice(&[0.1, 0.2, 0.3, 0.4]);
        let mut rs = MonoResampler::new(48_000, 48_000);
        // One pop per output sample, in order.
        assert!((rs.next(&r) - 0.1).abs() < 1e-6);
        assert!((rs.next(&r) - 0.2).abs() < 1e-6);
        assert!((rs.next(&r) - 0.3).abs() < 1e-6);
        assert!((rs.next(&r) - 0.4).abs() < 1e-6);
    }

    #[test]
    fn resampler_underrun_is_silence() {
        let r = SpscRing::new(16); // empty
        let mut rs = MonoResampler::new(48_000, 48_000);
        assert_eq!(
            rs.next(&r),
            0.0,
            "no audio available → silence, never a hang"
        );
    }

    /// A rig's USB codec is set low for the decoders and does not follow the radio's volume knob,
    /// so a listening level that stops at unity can only make quiet audio quieter: the operator
    /// heard the band "barely, even with the volume turned up" while the radio's own speaker was
    /// loud. The level now reaches [`MONITOR_LEVEL_MAX`], +20 dB, through the real `apply`.
    #[cfg(feature = "device")]
    #[test]
    fn the_listening_level_reaches_twenty_db_of_boost_through_apply() {
        let level = Arc::new(AtomicU32::new(0.5f32.to_bits()));
        let mut m = Monitor::new(
            Arc::new(SpscRing::new(64)),
            Arc::new(AtomicBool::new(false)),
            Arc::new(AtomicBool::new(false)),
            level.clone(),
            48_000,
        );
        let applied = |m: &mut Monitor, v: f32| {
            m.apply(false, "", v).unwrap();
            f32::from_bits(level.load(Ordering::Relaxed))
        };
        assert_eq!(applied(&mut m, 0.5), 0.5, "the old default plays as it did");
        assert_eq!(applied(&mut m, 1.0), 1.0, "unity");
        let max = applied(&mut m, 10.0);
        assert!(
            (20.0 * max.log10() - 20.0).abs() < 1e-4,
            "the top of the range is +20 dB: {max}"
        );
        assert_eq!(applied(&mut m, 50.0), max, "and no further");
        assert_eq!(applied(&mut m, -1.0), 0.0, "never below silence");
    }

    /// The level is a plain gain up to unity, exactly as it always was: 100% plays the radio's
    /// audio as it arrives, and the old default of 50% (every settings file saved before the boost
    /// existed) still plays at half.
    #[test]
    fn unity_and_the_old_default_play_as_they_always_did() {
        for i in -100..=100 {
            let s = i as f32 / 100.0;
            assert_eq!(monitor_sample(s, 1.0), s, "unity is pass-through");
            assert_eq!(
                monitor_sample(s, 0.5),
                s * 0.5,
                "the old default, unchanged"
            );
            assert_eq!(monitor_sample(s, 0.0), 0.0, "zero is silence");
        }
    }

    /// The top of the range is +20 dB on quiet audio, which is what a rig's USB codec sends.
    #[test]
    fn the_top_of_the_range_is_twenty_db_of_boost_on_quiet_audio() {
        let s = 0.02;
        let gain_db = 20.0 * (monitor_sample(s, MONITOR_LEVEL_MAX) / s).log10();
        assert!((gain_db - 20.0).abs() < 1e-3, "{gain_db} dB");
    }

    /// Boosted audio never reaches past full scale, keeps its sign, and grows with the input: a
    /// loud peak is rounded off, never wrapped into an inverted spike or folded back down.
    #[test]
    fn boosted_audio_is_limited_never_wrapped() {
        let mut last = f32::NEG_INFINITY;
        for i in -1000..=1000 {
            let s = i as f32 / 1000.0;
            let y = monitor_sample(s, MONITOR_LEVEL_MAX);
            assert!(y.abs() <= 1.0, "{s} -> {y}");
            assert!(y >= last, "monotonic at {s}: {y} after {last}");
            assert!(y * s >= 0.0, "sign kept at {s}");
            last = y;
        }
        assert!(
            monitor_sample(1.0, MONITOR_LEVEL_MAX) > 0.99,
            "a full-scale peak is still loud"
        );
        assert!(
            monitor_sample(1.0, 2.0) > monitor_sample(0.45, 2.0),
            "a peak stays above quieter audio"
        );
    }

    /// The same, on a sixteen-bit output card, through the device's own sample conversion: a
    /// boosted full-scale peak is a full-scale positive sample, not a wrapped negative one.
    #[cfg(feature = "device")]
    #[test]
    fn a_boosted_peak_on_a_sixteen_bit_card_does_not_wrap() {
        use crate::device::DeviceSample;
        let hi = i16::from_unit(monitor_sample(1.0, MONITOR_LEVEL_MAX));
        let lo = i16::from_unit(monitor_sample(-1.0, MONITOR_LEVEL_MAX));
        assert!(hi > 32_000, "{hi}");
        assert!(lo < -32_000, "{lo}");
    }

    #[test]
    fn resampler_downsamples_by_dropping() {
        // 4:1 decimation holds the most-recent of each group of input samples.
        let r = SpscRing::new(16);
        r.push_slice(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0]);
        let mut rs = MonoResampler::new(48_000, 12_000);
        assert_eq!(rs.next(&r), 4.0, "consumed 4 inputs, held the last");
        assert_eq!(rs.next(&r), 8.0);
    }
}
