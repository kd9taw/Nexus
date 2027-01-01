//! The audio device seam: capture/play 12 kHz mono samples. Real hardware is
//! [`crate::device::CpalBackend`] (feature `device`); tests use [`MockBackend`].

use std::collections::VecDeque;

/// An ALTERNATE route for transmit audio — Flex native DAX, which carries the over to the radio
/// over the network instead of through a sound card.
///
/// ⚠️ EXCLUSIVE, NOT PARALLEL. While a tee is installed, [`AudioBackend::play`] hands the over to
/// the tee and NOT to the output device. It was parallel, and that was a shipped defect: the Flex
/// setup Nexus itself creates with one click points the output device at the "DAX TX" endpoint, so
/// the same over reached the radio TWICE by two routes with different rates, resampler states and
/// latencies — and when the operator's output is speakers instead, every native over played out
/// loud in the room (2026-08-17 Flex audit, finding #1051).
///
/// Being the only route brings the other two obligations with it: the tee applies the operator's
/// TX level ([`TxTee::set_level`]), because nothing downstream will, and it can be emptied
/// ([`TxTee::flush`]), because a hard Stop TX must cut whichever route is carrying the over.
pub trait TxTee: Send + Sync {
    /// Take one 12 kHz mono TX buffer. Called on the radio loop, with a whole over in one call —
    /// implementations must not block and must not do their own I/O inline.
    fn feed(&self, samples: &[f32]);
    /// Adopt the backend's TX audio level (0.0–1.0). Pushed on install and on every change, so the
    /// tee can apply it AS THE AUDIO LEAVES (the `next_tx_sample` rule — see `device.rs`).
    fn set_level(&self, level: f32);
    /// Discard anything queued on this route (hard Stop TX). Returns the count discarded.
    fn flush(&self) -> usize;
    /// How many packets this route had sent when it first found its radio session over: the
    /// last DAX the radio can take after it drops the connection. `None` until then, and for a
    /// route with no session.
    #[cfg(test)]
    fn sent_before_its_session_closed(&self) -> Option<usize> {
        None
    }
    /// Play the rest of the over anew, as [`AudioBackend::retune_tx`] asks: `tail(left, before)`
    /// is given how many 12 kHz samples of what [`Self::feed`] was handed have not left yet, and
    /// returns them built again, after the `before` samples ahead of them the route asks for too
    /// (none for one whose resampler runs on through the splice). Never lengthens the over. `false` when this route cannot
    /// take it, or nothing is left: the over plays on as it was. Default `false`.
    fn retune(&self, _tail: &mut dyn FnMut(usize, usize) -> Vec<f32>) -> bool {
        false
    }
}

/// A shared handle to the installed [`TxTee`].
pub type TxTeeHandle = std::sync::Arc<dyn TxTee>;

/// A 12 kHz mono audio source/sink.
pub trait AudioBackend {
    /// 12 kHz mono samples captured since the last call (possibly empty).
    fn capture(&mut self) -> Vec<f32>;
    /// Queue 12 kHz mono samples for transmission.
    fn play(&mut self, samples: &[f32]);
    /// The audio queued so far ends one complete unit — a slot over, a CW word, a message, a
    /// voice-keyer recording, a frame, a picture — so the sound card running out right there is
    /// the end of the transmission and not an underrun. Call it right after the unit's last
    /// [`Self::play`]. Never after audio that is fed as it is made (Tune's carrier, streamed text, a
    /// microphone): a gap there is the feed falling behind, and must count. Only the counter
    /// reads it; what plays is unchanged. Default no-op: a backend with no output ring counts
    /// nothing.
    fn mark_unit_end(&mut self) {}
    /// Open the transmit audio route now, ahead of the over that will use it, and say whether an
    /// over handed to [`Self::play`] would reach the radio: `Ok`, or `Err` with the reason it would
    /// not, in the sound card's own words. The radio loop calls it when slot TX is armed and again
    /// right before a slot over keys ([`crate::slot::key_slot_transmitter`]), and keys nothing on
    /// an `Err`: a radio keyed with no audio puts a dead carrier on the air for the whole over.
    /// Default `Ok`: a backend with no real device carries every over.
    fn prepare_tx(&mut self) -> Result<(), String> {
        Ok(())
    }
    /// Smoothed RX input RMS (0.0–1.0), measured on the audio callback. Since 2026-08-01 the
    /// APP UI meters via the rx-dsp thread's `MeterFeed` (fast attack / standard decay,
    /// CAT-stall-immune) — this remains for standalone diagnostics (`examples/audio_probe`).
    /// Default 0 for non-hardware backends (the real sound card overrides it).
    fn rx_level(&self) -> f32 {
        0.0
    }
    /// The wait-free tee of the capture stream feeding the waterfall producer, with the device
    /// rate its samples are at. `None` for backends with no real capture stream (mocks, DAX-only
    /// paths) — the producer then simply has nothing to drain. See `rxtap.rs` for why the row is
    /// produced off the radio loop at all.
    fn spectrum_tap(&self) -> Option<(std::sync::Arc<crate::monitor::SpscRing>, u32)> {
        None
    }
    /// The loudest sample of any channel of that stream, for the level advice (`rxjudge`).
    fn raw_peak(&self) -> Option<std::sync::Arc<crate::rxtap::RawPeak>> {
        None
    }
    /// Resolved decode input at open, if the backend can identify it. This is
    /// metadata only: asking for it cannot open or change a device.
    fn capture_input(&self) -> Option<crate::receive_audio::CaptureInput> {
        None
    }
    /// Set the TX audio level (0.0–1.0) applied to played samples. No-op default
    /// for non-hardware backends (the real sound card overrides it).
    fn set_tx_level(&mut self, _level: f32) {}
    /// Install (or clear with `None`) a TX-audio tee: while set, every [`AudioBackend::play`] hands
    /// the 12 kHz samples to the tee INSTEAD of the output device, so exactly one route carries an
    /// over. Used to send TX audio over Flex native DAX, WITHOUT changing the TX schedule. Default
    /// no-op; the real sound card overrides it. See [`TxTee`].
    fn set_tx_tee(&mut self, _tee: Option<TxTeeHandle>) {}
    /// Take the report of a decode-path stream the OS has KILLED since the last call, if any.
    ///
    /// A stream can die without any setting changing — the device unplugged, a CoreAudio
    /// reconfiguration when a Bluetooth headset connects, a codec dropping off the USB bus. The
    /// loop reopens the sound card only on a settings change, so without this a dead stream is
    /// permanent silence with no banner: blank waterfall, no decodes, nothing on screen saying
    /// why. Draining (rather than peeking) makes this edge-triggered — the caller reacts once per
    /// death and re-arms for the next.
    ///
    /// `None` for backends with no real streams (mocks, DAX-only paths); the real sound card
    /// overrides it.
    fn take_stream_error(&mut self) -> Option<String> {
        None
    }
    /// Whether [`Self::capture`] is fed by a live stream whose callbacks keep coming, so that a
    /// long run of empty captures means the card has stalled (the radio loop's no-delivery fuse,
    /// `CAPTURE_STALL_MS` in `service.rs`). `false` for backends with no real capture stream
    /// (mocks that hand back only the chunks a test scripted); the real sound card overrides it.
    fn capture_is_streaming(&self) -> bool {
        false
    }
    /// Set the RX capture gain (a multiplier ≥ 1.0 applied to the captured samples
    /// before decode). Headroom for a low-output interface — e.g. a rig codec whose
    /// line-out reads quiet in Nexus. No-op default; the real sound card overrides it.
    fn set_rx_gain(&mut self, _gain: f32) {}
    /// Discard any queued-but-not-yet-played TX audio immediately (a hard Stop TX
    /// mid-transmission). Default no-op; the real sound card clears its output
    /// ring. Returns the count discarded (for tests).
    fn flush_output(&mut self) -> usize {
        0
    }
    /// Play the rest of the over on the air anew: `tail(left, before)` is given how many 12 kHz
    /// samples of what [`Self::play`] was handed have not played yet, and how many of the ones
    /// before them the route needs as well (a resampler's look-back), and returns those, `before`
    /// then `left`, built again (the same stretch of the over). For JS8's "Allow TX offset
    /// changes while sending", which moves a frame mid-air (`Engine::js8_retune_on_air`). Never
    /// lengthens the over. `false` when this route cannot take it: the over plays on as it was.
    /// Default `false`; the real sound card overrides it.
    fn retune_tx(&mut self, _tail: &mut dyn FnMut(usize, usize) -> Vec<f32>) -> bool {
        false
    }
    /// Start / stop / retune the dark headphone monitor in place, WITHOUT rebuilding
    /// the capture/TX streams (the decode path must never restart). `enabled` is the
    /// already-guard-resolved decision (the caller has refused any TX-device
    /// collision); `device` is the output device name ("" = system default); `level`
    /// is 0.0–1.0. `Err` = the monitor output device failed to open. Default no-op
    /// (non-hardware backends have no monitor); the real sound card overrides it.
    fn set_monitor(&mut self, _enabled: bool, _device: &str, _level: f32) -> Result<(), String> {
        Ok(())
    }

    /// Mute the headphone monitor for the duration of a transmission.
    ///
    /// The monitor plays what the capture callback hears, and while the rig is keyed that is not
    /// the band — on many radios it is the rig's own MONI, arriving through the monitor ring and
    /// therefore DELAYED. Delayed sidetone is hard to talk over. A no-op for backends with no
    /// monitor.
    fn set_monitor_tx_mute(&mut self, _muted: bool) {}
    /// The headphone monitor's way in for a receive source other than this backend's own capture
    /// (Nexus's TCI client, native Flex audio), with the monitor's gates and rate. `None` for backends with no
    /// monitor; the real sound card overrides it.
    fn monitor_feed(&self) -> Option<crate::monitor::MonitorFeed> {
        None
    }
    /// Open (`Some(name)`) or close (`None`) a transient SECOND input stream capturing
    /// the operator's voice from a dedicated mic, used only while a recording is in
    /// progress — so "record a voice message" captures the mic, not the shared rig-codec
    /// input the decoder hears. Opening never touches the main capture/TX streams (the
    /// decode path never restarts). `Err` = the named device failed to open (the caller
    /// falls back to the shared capture tap). Default no-op; the real sound card overrides.
    fn set_voice_mic(&mut self, _device: Option<&str>) -> Result<(), String> {
        Ok(())
    }
    /// 12 kHz mono samples captured from the voice-mic stream since the last call (empty
    /// when no mic stream is open). Default empty; the real sound card overrides it.
    fn voice_capture(&mut self) -> Vec<f32> {
        Vec::new()
    }
    /// Open (`Some(name)`) or close (`None`) the computer's microphone for Phone
    /// (`tempo_app::engine::pc_mic`): a second input stream on the named device, open only while
    /// its over is armed or keyed, never the system default. Never touches the main capture/TX
    /// streams. `Err` = it would not open. Default: a backend with no real device has no
    /// microphone to open. Its audio comes at `rate_hz`.
    fn set_pc_mic(&mut self, device: Option<&str>, _rate_hz: u32) -> Result<(), String> {
        match device {
            Some(_) => Err("no microphone input on this audio route".to_string()),
            None => Ok(()),
        }
    }
    /// Mono samples from the computer's microphone since the last call (empty when none is
    /// open), or `Err` once the OS has killed its stream: the over it feeds must end now.
    fn pc_mic_capture(&mut self) -> Result<Vec<f32>, String> {
        Ok(Vec::new())
    }
    /// Release the sound card NOW, in place, without dropping the backend value.
    ///
    /// ⚠️ Exists because **ALSA opens a card once**. The radio loop rebuilds audio by
    /// opening the replacement backend and only then dropping the old one at the swap —
    /// which means the probe of the new device runs while our OWN previous streams still
    /// hold the card. Changing to any device on the card you were already using therefore
    /// could not succeed: `audio input device "plughw:CARD=CODEC,DEV=0" is not available`
    /// (akhepcat, #2/#8; reproduced on 1.2.10, whose `tempo-audio` is byte-identical to
    /// 1.3.0's). Picking input and output in ONE save worked only because that opened both
    /// from a single fresh backend.
    ///
    /// After this returns the backend is INERT — `capture` yields nothing and `play` goes
    /// nowhere. The caller must replace it. It is not "pause": pausing a cpal stream keeps
    /// the ALSA handle, which is the very thing that has to go.
    ///
    /// Default no-op, so backends with no real device (mocks, DAX-only paths) are unaffected.
    fn release_device(&mut self) {}
}

/// Whether a recording should capture from the dedicated voice-mic device instead of
/// the shared input tap: only when a recording is actually in progress AND the operator
/// configured a (non-empty) voice-mic device. The pure decision behind opening the
/// transient second input stream (see the radio loop) — the source ACTUALLY fed to the
/// recorder also depends on that stream opening, since a failed open falls back to the
/// shared tap. Empty device = today's zero-surprise behavior (record the shared input).
pub fn want_voice_mic(recording_active: bool, voice_mic_device: &str) -> bool {
    recording_active && !voice_mic_device.trim().is_empty()
}

/// In-memory backend for tests: serves scripted capture chunks and records every
/// sample handed to `play`.
#[derive(Default)]
pub struct MockBackend {
    to_capture: VecDeque<Vec<f32>>,
    pub played: Vec<f32>,
    /// How many times `flush_output` was called (for hard-Stop-TX tests).
    pub flush_calls: usize,
    /// When each `flush_output` was called: how long the sound card would have gone on playing the
    /// queued over after a stop.
    pub flushed_at: Vec<std::time::Instant>,
    /// Live gain updates received from the real audio owner, for headless tests.
    pub rx_gain_calls: Vec<f32>,
    pub tx_level_calls: Vec<f32>,
    /// `played.len()` at each `set_tx_level`, beside the level: how much of the audio queued so
    /// far a level change would land on (0 = before any sample of the over).
    pub tx_level_at: Vec<(f32, usize)>,
    /// Scripted chunks the next `voice_capture()` calls return (voice-mic tests).
    to_voice_capture: VecDeque<Vec<f32>>,
    /// Every `set_voice_mic` argument, in order (for asserting open/close behavior).
    pub voice_mic_calls: Vec<Option<String>>,
    /// Whether a mock voice-mic stream is currently "open".
    pub voice_mic_open: bool,
    /// When true, `set_voice_mic(Some(_))` returns `Err` (simulates an open failure).
    pub voice_mic_fail: bool,
    /// Scripted chunks the next `pc_mic_capture()` calls return while the microphone is open.
    to_pc_mic: VecDeque<Vec<f32>>,
    /// Every `set_pc_mic` argument, in order.
    pub pc_mic_calls: Vec<Option<String>>,
    /// Whether the mock computer microphone is open.
    pub pc_mic_open: bool,
    /// The rate the last `set_pc_mic` asked for.
    pub pc_mic_rate: u32,
    /// When true, `set_pc_mic(Some(_))` returns `Err` (it would not open).
    pub pc_mic_fail: bool,
    /// Scripted death: while set, `pc_mic_capture()` answers `Err` with it (the device went away).
    pub pc_mic_lost: Option<String>,
    /// The headphone monitor's TX mute, as the loop last set it.
    pub monitor_tx_muted: bool,
    /// The input the mock sound card "opened" for receive (`capture_input`): `None`, as a backend
    /// with no real capture stream answers.
    pub capture_input: Option<crate::receive_audio::CaptureInput>,
    /// When set, `flush_output` and closing the computer microphone write `flush` and
    /// `pc_mic close` here, in order: a test hands the same log to a mock radio to see which came
    /// first, the unkey or the close.
    pub events: Option<std::sync::Arc<std::sync::Mutex<Vec<String>>>>,
    /// Models an ALSA card that can only be open once: while this is held, a mock
    /// `reopen_audio` refuses to open the same card. `release_device()` clears it, which
    /// is exactly what the real backend does by dropping its streams.
    card: Option<std::sync::Arc<std::sync::atomic::AtomicBool>>,
    /// Scripted stream death: the next `take_stream_error()` returns this and clears it,
    /// standing in for the OS killing a capture/playback stream out from under the loop.
    pub stream_error: Option<String>,
    /// Scripted transmit-audio failure: while set, every `prepare_tx()` answers `Err` with it,
    /// standing in for a sound card whose output will not open (another program holds it, or it
    /// is unplugged). Clearing it stands in for the device coming back.
    pub tx_open_error: Option<String>,
    /// How many times `prepare_tx` was called.
    pub prepare_tx_calls: usize,
    /// How many of the samples in `played` the mock sound card has not played yet, which a
    /// `retune_tx` replaces: a test says how far playback has got.
    pub tx_unplayed: usize,
    /// How many times `retune_tx` replaced the rest of an over.
    pub retunes: usize,
    /// `played.len()` at each [`AudioBackend::mark_unit_end`]: where each complete unit ended.
    pub unit_ends: Vec<usize>,
    /// Make this mock stand for a live capture stream ([`AudioBackend::capture_is_streaming`]),
    /// so a tick with nothing queued is a card that sent nothing. Off by default: most tests
    /// script capture only where they need it, and a gap between chunks is not a stall there.
    pub streaming: bool,
    /// Done once, when the loop next asks after a stream error: inside a pass, ahead of its overs.
    pub inside_a_pass: Option<Box<dyn FnOnce() + Send>>,
}

impl MockBackend {
    pub fn new() -> Self {
        Self::default()
    }
    /// Queue a chunk that the next `capture()` will return.
    pub fn queue_capture(&mut self, samples: Vec<f32>) {
        self.to_capture.push_back(samples);
    }
    fn note_event(&self, what: &str) {
        if let Some(log) = &self.events {
            log.lock().unwrap().push(what.to_string());
        }
    }
    /// Queue a chunk the computer microphone delivers to the next `pc_mic_capture()`.
    pub fn queue_pc_mic(&mut self, samples: Vec<f32>) {
        self.to_pc_mic.push_back(samples);
    }
    /// Queue a chunk that the next `voice_capture()` will return (voice-mic tests).
    pub fn queue_voice_capture(&mut self, samples: Vec<f32>) {
        self.to_voice_capture.push_back(samples);
    }
    /// Make this backend HOLD a (mock) exclusive sound card. The flag stays set until
    /// `release_device()`, so a test's `reopen_audio` can refuse the way ALSA does.
    pub fn holding(mut self, card: std::sync::Arc<std::sync::atomic::AtomicBool>) -> Self {
        card.store(true, std::sync::atomic::Ordering::SeqCst);
        self.card = Some(card);
        self
    }
}

impl AudioBackend for MockBackend {
    fn set_rx_gain(&mut self, gain: f32) {
        self.rx_gain_calls.push(gain);
    }
    fn set_tx_level(&mut self, level: f32) {
        self.tx_level_calls.push(level);
        self.tx_level_at.push((level, self.played.len()));
    }
    fn release_device(&mut self) {
        // Mirrors the real backend: the card is let go, and this instance is inert after.
        if let Some(card) = self.card.take() {
            card.store(false, std::sync::atomic::Ordering::SeqCst);
        }
        self.to_capture.clear();
    }
    fn capture(&mut self) -> Vec<f32> {
        self.to_capture.pop_front().unwrap_or_default()
    }
    fn take_stream_error(&mut self) -> Option<String> {
        if let Some(act) = self.inside_a_pass.take() {
            act();
        }
        self.stream_error.take()
    }
    fn capture_is_streaming(&self) -> bool {
        self.streaming
    }
    fn play(&mut self, samples: &[f32]) {
        self.played.extend_from_slice(samples);
    }
    fn mark_unit_end(&mut self) {
        self.unit_ends.push(self.played.len());
    }
    fn prepare_tx(&mut self) -> Result<(), String> {
        self.prepare_tx_calls += 1;
        match &self.tx_open_error {
            Some(e) => Err(e.clone()),
            None => Ok(()),
        }
    }
    fn flush_output(&mut self) -> usize {
        self.flush_calls += 1;
        self.flushed_at.push(std::time::Instant::now());
        self.note_event("flush");
        0
    }
    fn retune_tx(&mut self, tail: &mut dyn FnMut(usize, usize) -> Vec<f32>) -> bool {
        let left = self.tx_unplayed.min(self.played.len());
        let rest = tail(left, 0);
        self.played.truncate(self.played.len() - left);
        self.played.extend_from_slice(&rest[..rest.len().min(left)]);
        self.retunes += 1;
        true
    }
    fn set_voice_mic(&mut self, device: Option<&str>) -> Result<(), String> {
        self.voice_mic_calls.push(device.map(str::to_string));
        match device {
            Some(_) if self.voice_mic_fail => Err("mock voice mic failed to open".to_string()),
            Some(_) => {
                self.voice_mic_open = true;
                Ok(())
            }
            None => {
                self.voice_mic_open = false;
                Ok(())
            }
        }
    }
    fn voice_capture(&mut self) -> Vec<f32> {
        self.to_voice_capture.pop_front().unwrap_or_default()
    }
    fn set_monitor_tx_mute(&mut self, muted: bool) {
        self.monitor_tx_muted = muted;
    }
    fn set_pc_mic(&mut self, device: Option<&str>, rate_hz: u32) -> Result<(), String> {
        self.pc_mic_calls.push(device.map(str::to_string));
        self.pc_mic_rate = rate_hz;
        match device {
            Some(_) if self.pc_mic_fail => Err("mock microphone failed to open".to_string()),
            Some(_) => {
                self.pc_mic_open = true;
                Ok(())
            }
            None => {
                self.note_event("pc_mic close");
                self.pc_mic_open = false;
                self.to_pc_mic.clear();
                Ok(())
            }
        }
    }
    fn capture_input(&self) -> Option<crate::receive_audio::CaptureInput> {
        self.capture_input.clone()
    }
    fn pc_mic_capture(&mut self) -> Result<Vec<f32>, String> {
        if !self.pc_mic_open {
            return Ok(Vec::new());
        }
        if let Some(why) = &self.pc_mic_lost {
            return Err(why.clone());
        }
        Ok(self.to_pc_mic.pop_front().unwrap_or_default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn want_voice_mic_only_when_recording_and_a_device_is_set() {
        assert!(
            want_voice_mic(true, "USB Mic"),
            "recording + device → use the mic"
        );
        assert!(
            !want_voice_mic(false, "USB Mic"),
            "not recording → shared input (no idle second stream)"
        );
        assert!(
            !want_voice_mic(true, ""),
            "no device → shared input (today's zero-surprise default)"
        );
        assert!(
            !want_voice_mic(true, "   "),
            "whitespace-only device → shared input"
        );
        assert!(!want_voice_mic(false, ""));
    }
}
