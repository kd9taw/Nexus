//! The computer microphone at the transmitter (`tempo_app::engine::pc_mic`, the radio loop's block
//! beside the Remote microphone's): the real `RadioLoop::step`, a VOX rig and a mock sound card whose
//! microphone delivers 20 ms of audio a tick while it is open.
//!
//! What is held here: the microphone is open only while the operator's PTT is held; nothing keys
//! before its audio; its audio reaches the transmitter only between the press and the release; and
//! every stop (the release, Stop TX, TX Off, a lost microphone, leaving Phone, a watchdog trip)
//! unkeys, flushes and closes the microphone within ONE tick. Off (the default) the press keys the
//! radio's own microphone exactly as before, and the computer's microphone is never opened.

use super::*;
use std::sync::atomic::{AtomicBool, Ordering};
use tempo_app::mic::PC_MIC;

/// The microphone, by a card name every host's naming tells apart from the receive cards below.
const DEVICE: &str = "plughw:CARD=Headset,DEV=0";

struct PcScene {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    origin: Instant,
    /// The last tick's time, ms.
    now: f64,
}

impl PcScene {
    /// Phone, TX armed, the computer's microphone switched on (`on`) for the radio.
    fn new(on: bool) -> Self {
        Self::with(on, |_| {})
    }

    /// [`Self::new`] with `edit` applied to the settings first.
    fn with(on: bool, edit: fn(&mut Settings)) -> Self {
        let origin = Instant::now();
        let mut settings = Settings {
            pc_mic: on,
            pc_mic_device: DEVICE.into(),
            ..Settings::default()
        };
        edit(&mut settings);
        let engine = Arc::new(Mutex::new(Engine::with_settings(settings)));
        engine.lock().unwrap().set_operating_mode("phone", false);
        let mut state = loop_state();
        state.mono_origin = Some(origin);
        Self {
            engine,
            state,
            backend: MockBackend::new(),
            rig: Rig::vox(),
            origin,
            now: 0.0,
        }
    }

    /// One loop tick at `t` ms. While the microphone is open it delivers 20 ms of `level` first.
    fn tick(&mut self, t: f64, level: f32) {
        if self.backend.pc_mic_open {
            self.backend
                .queue_pc_mic(vec![level; PC_MIC.samples(20) as usize]);
        }
        self.step(t);
    }

    /// One loop tick at `t` ms, with only what the microphone has already delivered.
    fn step(&mut self, t: f64) {
        let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
        let mut station = StationSinks::new();
        self.now = t;
        self.state
            .step(
                &self.engine,
                &mut self.backend,
                &mut self.rig,
                &sinks,
                t,
                &mut ra,
                &mut rr,
                &mut station,
            )
            .unwrap();
    }

    /// Three idle ticks (0–40 ms), then TX armed again as entering Phone arms it: the loop has
    /// taken up the settings it was built with.
    fn settle(&mut self) {
        for k in 0..3 {
            self.tick(k as f64 * 20.0, 0.0);
        }
        self.engine.lock().unwrap().set_tx_enabled(true);
    }

    fn ptt(&mut self, on: bool) {
        self.engine.lock().unwrap().set_ptt(on);
    }

    /// The operator lets go of PTT at the last tick's time (on the loop's clock).
    fn release(&mut self) {
        let at = self.origin + Duration::from_secs_f64(self.now / 1000.0);
        self.release_at(at);
    }

    /// The operator let go of PTT so long ago that the release's tail is spent: the next tick
    /// ends the over, the way the release used to end it at once.
    fn release_spent(&mut self) {
        let at = self.origin + Duration::from_secs_f64(self.now / 1000.0)
            - Duration::from_millis(tempo_app::engine::pc_mic::RELEASE_TAIL_MS);
        self.release_at(at);
    }

    fn release_at(&mut self, at: Instant) {
        let mut e = self.engine.lock().unwrap();
        e.release_pc_mic_at(at);
        e.set_ptt(false); // the cockpit's release: it never moves the tail's bound
    }

    /// Press at 0 ms and run to `until`: a keyed over, fed.
    fn keyed(until: f64) -> Self {
        Self::keyed_from(Self::new(true), until)
    }

    /// [`Self::keyed`] from a scene already set up (another rig, an event log).
    fn keyed_from(mut s: Self, until: f64) -> Self {
        s.ptt(true);
        let mut t = 0.0;
        while t <= until {
            s.tick(t, 0.5);
            t += 20.0;
        }
        assert!(s.rig.keyed, "premise: the microphone's audio keyed the rig");
        assert!(
            s.backend.played.contains(&0.5),
            "premise: the operator's voice reached the transmitter"
        );
        s
    }
}

#[test]
fn the_microphone_is_open_and_on_the_air_only_while_ptt_is_held() {
    let mut s = PcScene::new(true);
    // No press: the microphone is never opened and nothing keys.
    for k in 0..20 {
        s.tick(k as f64 * 20.0, 0.5);
    }
    assert!(s.backend.pc_mic_calls.is_empty(), "opened with no press");
    assert!(!s.rig.keyed && s.backend.played.is_empty());
    // The press opens the named microphone; its first audio keys the rig, then the voice plays.
    s.ptt(true);
    let mut t = 400.0;
    s.tick(t, 0.5);
    assert_eq!(s.backend.pc_mic_calls, vec![Some(DEVICE.to_string())]);
    for _ in 0..20 {
        t += 20.0;
        s.tick(t, 0.5);
    }
    assert!(s.rig.keyed, "the microphone's audio did not key the rig");
    assert!(
        s.backend.played.contains(&0.5),
        "no voice reached the transmitter"
    );
    // Nothing on the air comes back to the operator: the headphone monitor is muted for the over.
    assert!(
        s.backend.monitor_tx_muted,
        "the headphone monitor plays on under the microphone"
    );
    // The release: what the over already holds plays out (the end of the last word), at most
    // 200 ms of it; nothing captured after the release (0.9) is sent; then the rig unkeys, the
    // queue is flushed and the microphone closed.
    s.release();
    let r = t;
    let flushes = s.backend.flush_calls;
    let played = s.backend.played.len();
    let mut off = None;
    while t < r + 400.0 {
        t += 20.0;
        s.tick(t, 0.9);
        if !s.rig.keyed {
            off = Some(t);
            break;
        }
    }
    let off = off.expect("PTT stayed up after the release");
    assert!(
        off - r <= tempo_app::engine::pc_mic::RELEASE_TAIL_MS as f64,
        "unkeyed {} ms after the release",
        off - r
    );
    assert!(
        s.backend.played[played..].contains(&0.5),
        "the end of the last word was cut: nothing played after the release"
    );
    assert!(
        !s.backend.played.contains(&0.9),
        "audio captured after the release was sent"
    );
    assert!(
        s.backend.flush_calls > flushes,
        "the queued voice was not flushed at the unkey"
    );
    assert!(
        !s.backend.pc_mic_open,
        "the microphone stayed open after the unkey"
    );
    assert!(s.state.tx_until_ms.is_none());
    let played = s.backend.played.len();
    t += 20.0;
    s.tick(t, 0.9);
    assert_eq!(
        s.backend.played.len(),
        played,
        "audio played after the unkey"
    );
    assert!(
        !s.backend.monitor_tx_muted,
        "the monitor stayed muted after the release"
    );
}

/// ⛔ The release's tail is the release's alone: Stop TX, TX Off, a radio handoff and a watchdog
/// trip during it unkey and flush on the next tick, and a loop that comes back late (wedged) past
/// the 200 ms bound unkeys on that tick, playing nothing more.
#[test]
fn every_other_stop_during_the_release_tail_unkeys_at_once() {
    type Stop = fn(&mut PcScene);
    let stops: [(&str, Stop); 4] = [
        ("Stop TX", |s| s.engine.lock().unwrap().halt_tx()),
        ("TX Off", |s| s.engine.lock().unwrap().set_tx_enabled(false)),
        ("a radio handoff", |s| s.state.handoff_deferred = true),
        ("a watchdog trip", |s| {
            s.engine.lock().unwrap().trip_tx_watchdog_for_test()
        }),
    ];
    for (name, stop) in stops {
        let mut s = PcScene::keyed(600.0);
        s.release();
        s.tick(620.0, 0.9);
        assert!(s.rig.keyed, "{name}: premise: the tail is playing");
        let flushes = s.backend.flush_calls;
        stop(&mut s);
        let played = s.backend.played.len();
        s.tick(640.0, 0.9);
        assert!(!s.rig.keyed, "{name}: the tail outlived the stop");
        assert!(
            s.backend.flush_calls > flushes,
            "{name}: nothing was flushed"
        );
        assert_eq!(s.backend.played.len(), played, "{name}: audio played on");
        assert!(!s.backend.pc_mic_open, "{name}: the microphone stayed open");
    }
    // Wedged: released at 600 ms, the loop's next tick is at 1100 ms.
    let mut s = PcScene::keyed(600.0);
    s.release();
    let played = s.backend.played.len();
    s.tick(1_100.0, 0.9);
    assert!(
        !s.rig.keyed,
        "a late loop held the key past the release's bound"
    );
    assert_eq!(
        s.backend.played.len(),
        played,
        "a late loop played the tail late"
    );
}

#[test]
fn every_stop_unkeys_flushes_and_closes_the_microphone_within_a_tick() {
    type Stop = fn(&mut PcScene);
    let stops: [(&str, Stop); 6] = [
        ("PTT release, its tail spent", |s| s.release_spent()),
        ("Stop TX", |s| s.engine.lock().unwrap().halt_tx()),
        ("TX Off", |s| s.engine.lock().unwrap().set_tx_enabled(false)),
        ("the microphone went away", |s| {
            s.backend.pc_mic_lost = Some("device unplugged".into())
        }),
        ("leaving Phone for FT8", |s| {
            s.engine
                .lock()
                .unwrap()
                .set_operating_mode("digital", false);
        }),
        ("a watchdog trip", |s| {
            s.engine.lock().unwrap().trip_tx_watchdog_for_test()
        }),
    ];
    for (name, stop) in stops {
        let mut s = PcScene::keyed(600.0);
        let flushes = s.backend.flush_calls;
        stop(&mut s);
        let played = s.backend.played.len();
        s.tick(620.0, 0.5);
        assert!(!s.rig.keyed, "{name}: the rig stayed keyed");
        assert!(
            s.backend.flush_calls > flushes,
            "{name}: nothing was flushed"
        );
        assert!(!s.backend.pc_mic_open, "{name}: the microphone stayed open");
        assert_eq!(s.backend.played.len(), played, "{name}: audio played on");
        // …and nothing keys again while the operator's press is still "held" in the cockpit.
        for k in 1..20 {
            s.tick(620.0 + k as f64 * 20.0, 0.5);
            assert!(!s.rig.keyed, "{name}: re-keyed by itself");
        }
    }
}

#[test]
fn a_microphone_that_will_not_open_keys_nothing() {
    let mut s = PcScene::new(true);
    s.backend.pc_mic_fail = true;
    s.ptt(true);
    for k in 0..20 {
        s.tick(k as f64 * 20.0, 0.5);
    }
    assert!(!s.rig.keyed && s.backend.played.is_empty());
    let e = s.engine.lock().unwrap();
    assert!(
        !e.pc_mic_armed(),
        "the over stayed armed on a dead microphone"
    );
    assert_eq!(
        e.snapshot().radio.pc_mic_ended.map(|x| x.cause),
        Some(tempo_app::dto::PcMicCause::OpenFailed)
    );
}

/// ⛔ NEVER KEY WITH NO AUDIO, the slot overs' rule, for the computer microphone too. The field
/// case: a sound-card radio on CAT PTT whose TX audio output would not open. The press keyed the
/// radio on the microphone's first audio and played into an output with no stream, so the radio
/// went on the air with a dead carrier and nothing said why. Now the output is opened (or tried
/// again) before the microphone is, and an output that will not open keys nothing, closes nothing
/// it never opened, and names the reason. CONTROL: the same press with the output opening keys and
/// plays.
#[test]
fn a_tx_audio_output_that_will_not_open_keys_nothing_and_says_so() {
    let mut s = PcScene::new(true);
    s.backend.tx_open_error = Some("the device is in use by another program".into());
    s.ptt(true);
    for k in 0..20 {
        s.tick(k as f64 * 20.0, 0.5);
    }
    assert!(
        !s.rig.keyed,
        "the radio keyed with no transmit audio to carry the voice"
    );
    assert!(s.backend.played.is_empty());
    assert!(
        !s.backend.pc_mic_open,
        "the microphone opened for an over that cannot go out"
    );
    {
        let e = s.engine.lock().unwrap();
        assert!(
            !e.pc_mic_armed(),
            "the over stayed armed with no transmit audio"
        );
        assert_eq!(
            e.snapshot().radio.pc_mic_ended.map(|x| x.cause),
            Some(tempo_app::dto::PcMicCause::TxAudio)
        );
    }
    // CONTROL: the output opens on the next press, which keys and plays.
    s.ptt(false);
    s.backend.tx_open_error = None;
    s.ptt(true);
    for k in 20..40 {
        s.tick(k as f64 * 20.0, 0.5);
    }
    assert!(
        s.rig.keyed && s.backend.played.contains(&0.5),
        "CONTROL: an output that opens"
    );
}

/// THE FTDX10 FIELD CASE, AS IT IS (a pin of today's behaviour, not a change): with "Use this
/// computer's microphone" on, Nexus keys the radio over CAT with `T 1` in the plain sideband the
/// Phone screen commands (`M USB`), and plays the voice into the radio's USB audio input. A radio
/// in plain SSB modulates from the input its SSB MOD SOURCE menu names, MIC from the factory on an
/// FTDX10, so this voice is heard only with that menu on REAR (USB). Nexus changes no radio menu
/// and no mode for it, which is why the Settings hint beside the switch says so.
#[test]
fn the_press_keys_t1_in_the_plain_sideband_on_a_cat_radio() {
    let mut s = PcScene::with(true, |st| {
        st.dial_mhz = 14.250;
        st.band = "20m".into();
    });
    let (addr, log) = mock_rigctld_on(14_250_000, false);
    s.rig = Rig::rigctld(&addr);
    s.state = loop_state_for(&s.engine);
    s.state.mono_origin = Some(s.origin);
    s.settle();
    s.ptt(true);
    let mut t = 60.0;
    while t <= 460.0 && !s.rig.keyed {
        s.tick(t, 0.5);
        t += 20.0;
    }
    assert!(
        s.rig.keyed,
        "control: the microphone's audio keyed the radio"
    );
    // The voice follows the key on the next ticks.
    for _ in 0..5 {
        s.tick(t, 0.5);
        t += 20.0;
    }
    assert!(
        s.backend.played.contains(&0.5),
        "the voice went to the radio's USB audio"
    );
    let lines = log.lock().unwrap().clone();
    let key = lines
        .iter()
        .position(|l| l == "T 1")
        .unwrap_or_else(|| panic!("the key is T 1 over CAT — {lines:?}"));
    assert!(
        lines[..key].iter().any(|l| l.starts_with("M USB")),
        "the radio is in plain USB at the key — {lines:?}"
    );
    assert!(
        !lines
            .iter()
            .any(|l| l.starts_with("M PKT") || l == "T 2" || l == "T 3"),
        "no data mode and no data key is ever sent for it — {lines:?}"
    );
}

#[test]
fn ft_never_opens_the_microphone() {
    let mut s = PcScene::new(true);
    s.engine
        .lock()
        .unwrap()
        .set_operating_mode("digital", false);
    s.ptt(true);
    for k in 0..20 {
        s.tick(k as f64 * 20.0, 0.5);
    }
    assert!(
        s.backend.pc_mic_calls.is_empty(),
        "FT opened the microphone"
    );
    assert!(
        !s.backend.played.contains(&0.5),
        "the microphone reached an FT over"
    );
}

#[test]
fn off_by_default_the_press_keys_the_radios_own_microphone_as_before() {
    let mut s = PcScene::new(false);
    s.ptt(true);
    for k in 0..10 {
        s.tick(k as f64 * 20.0, 0.5);
    }
    assert!(s.rig.keyed, "the press no longer keys the radio");
    assert!(
        s.backend.pc_mic_calls.is_empty(),
        "the computer microphone was opened"
    );
    assert!(
        s.backend.played.is_empty(),
        "audio was played to a radio on its own microphone"
    );
    s.ptt(false);
    s.tick(220.0, 0.5);
    assert!(!s.rig.keyed);
}

/// The stops of a keyed over, each applied between two loop ticks.
type Stop = fn(&mut PcScene);
const STOPS: [(&str, Stop); 7] = [
    ("PTT release, its tail spent", |s| s.release_spent()),
    ("Stop TX", |s| s.engine.lock().unwrap().halt_tx()),
    ("TX Off", |s| s.engine.lock().unwrap().set_tx_enabled(false)),
    ("the microphone went away", |s| {
        s.backend.pc_mic_lost = Some("device unplugged".into())
    }),
    ("a radio handoff", |s| s.state.handoff_deferred = true),
    ("leaving Phone for FT8", |s| {
        s.engine
            .lock()
            .unwrap()
            .set_operating_mode("digital", false);
    }),
    ("a watchdog trip", |s| {
        s.engine.lock().unwrap().trip_tx_watchdog_for_test()
    }),
];

/// ⛔ UNKEY FIRST, THEN CLOSE THE MICROPHONE. Closing it takes the audio host lock (a device
/// enumeration on another thread can hold it) and drops a stream (slow on a device that just went
/// away), so it must never sit between a stop and the unkey. A CAT-keyed radio and the mock sound
/// card write into ONE log: for every stop, the radio's `T 0` and the flush come before the
/// microphone's close.
#[test]
fn every_stop_unkeys_before_the_microphone_is_closed() {
    for (name, stop) in STOPS {
        let (addr, log) = mock_rigctld_ptt(14_200_000, false, "0\n");
        let mut s = PcScene::new(true);
        s.rig = Rig::rigctld(&addr);
        s.backend.events = Some(Arc::clone(&log));
        let mut s = PcScene::keyed_from(s, 600.0);
        log.lock().unwrap().clear();
        stop(&mut s);
        s.tick(620.0, 0.5);
        let log = log.lock().unwrap().clone();
        let at = |what: &str| log.iter().position(|l| l == what);
        let unkey = at("T 0").unwrap_or_else(|| panic!("{name}: never unkeyed: {log:?}"));
        let flush = at("flush").unwrap_or_else(|| panic!("{name}: never flushed: {log:?}"));
        let close = at("pc_mic close")
            .unwrap_or_else(|| panic!("{name}: the microphone was not closed: {log:?}"));
        assert!(
            unkey < close && flush < close,
            "{name}: the microphone closed before the unkey: {log:?}"
        );
        assert!(!s.rig.keyed, "{name}: the rig stayed keyed");
    }
}

/// ⛔ UNKEY FIRST, THEN CLOSE THE MICROPHONE, when a release's tail plays out by itself: the
/// radio's `T 0` and the flush come before the microphone's close, and the close comes only once
/// the tail is over (the microphone stays open, its audio discarded, while the tail plays).
#[test]
fn a_release_tail_unkeys_before_the_microphone_is_closed() {
    let (addr, log) = mock_rigctld_ptt(14_200_000, false, "0\n");
    let mut s = PcScene::new(true);
    s.rig = Rig::rigctld(&addr);
    s.backend.events = Some(Arc::clone(&log));
    let mut s = PcScene::keyed_from(s, 600.0);
    log.lock().unwrap().clear();
    s.release();
    let mut t = 600.0;
    while s.rig.keyed {
        assert!(
            t < 1_000.0,
            "the tail never ended: {:?}",
            log.lock().unwrap()
        );
        t += 20.0;
        s.tick(t, 0.9);
        if s.rig.keyed {
            assert!(
                s.backend.pc_mic_open,
                "the microphone closed under the tail"
            );
        }
    }
    let log = log.lock().unwrap().clone();
    let at = |what: &str| log.iter().position(|l| l == what);
    let (unkey, flush, close) = (at("T 0"), at("flush"), at("pc_mic close"));
    assert!(
        unkey.is_some() && flush.is_some() && close.is_some(),
        "missing an unkey, flush or close: {log:?}"
    );
    assert!(
        unkey < close && flush < close,
        "the microphone closed before the unkey: {log:?}"
    );
    assert!(
        !s.backend.played.contains(&0.9),
        "audio captured after the release was sent"
    );
}

/// A release and a new press inside one loop tick: the old over is unkeyed and flushed, the
/// microphone is closed and opened afresh for the new one, nothing captured before the press goes
/// out, and the new over then keys on its own audio. It used to die silently: the abort ate the new
/// over's key and the next tick dropped it with nothing in the lane.
#[test]
fn a_quick_re_press_starts_a_fresh_over() {
    let mut s = PcScene::keyed(600.0);
    let opens = s.backend.pc_mic_calls.len();
    let flushes = s.backend.flush_calls;
    s.ptt(false);
    s.ptt(true);
    // This tick's delivery was captured before the press (0.9): it must never reach the air.
    s.tick(620.0, 0.9);
    assert!(
        s.backend.flush_calls > flushes,
        "the old over was not flushed"
    );
    assert!(!s.rig.keyed, "the old over was not unkeyed");
    assert_eq!(
        s.backend.pc_mic_calls[opens..],
        [None, Some(DEVICE.to_string())],
        "the microphone was not opened afresh for the new over"
    );
    let mut t = 620.0;
    for _ in 0..20 {
        t += 20.0;
        s.tick(t, 0.5);
    }
    assert!(s.rig.keyed, "the new over never keyed");
    assert!(
        !s.backend.played.contains(&0.9),
        "audio from before the press went out"
    );
    let e = s.engine.lock().unwrap();
    assert!(e.pc_mic_keyed(), "the new over was dropped");
    assert_eq!(e.snapshot().radio.pc_mic_ended, None);
}

/// ⛔ No input that may carry the band is opened as the microphone, judged by THE device guard the
/// notification sounds use (`notify_sound::same_input`): the input the sound card opened for receive,
/// the station's receive input and this radio's under another name for the same card, another
/// radio's, and a sound server's route. The over ends before the open, keys nothing, and says why.
/// CONTROL: a microphone on a card proven different from every receive input opens and keys.
#[test]
fn the_microphone_is_never_an_input_that_may_carry_the_band() {
    use tempo_app::dto::PcMicCause;
    type Edit = fn(&mut Settings);
    /// Radio 0 (this one) and radio 7, with these receive inputs.
    fn radios(s: &mut Settings, this: &str, other: &str) {
        let radio = |id: u32, audio_in: &str| tempo_app::settings::RadioProfile {
            id,
            audio_in: audio_in.into(),
            pc_mic: true,
            pc_mic_device: DEVICE.into(),
            ..Default::default()
        };
        s.radios = vec![radio(0, this), radio(7, other)];
        s.active_radio = 0;
    }
    let cases: [(&str, Option<&str>, Edit, PcMicCause); 6] = [
        (
            "the input receive opened, by another spelling",
            Some(" PLUGHW:CARD=headset,DEV=0 "),
            |_| {},
            PcMicCause::SameAsReceive,
        ),
        (
            "the station's receive input, by its other ALSA name",
            None,
            |s| s.audio_in = "hw:CARD=Headset,DEV=0".into(),
            PcMicCause::SameAsReceive,
        ),
        (
            "this radio's receive input",
            None,
            |s| radios(s, "dsnoop:CARD=Headset", "hw:CARD=Codec2"),
            PcMicCause::SameAsReceive,
        ),
        (
            "another radio's receive input",
            None,
            |s| radios(s, "hw:CARD=Codec", "hw:CARD=Headset"),
            PcMicCause::RadioReceive,
        ),
        (
            "a sound server's route as the microphone",
            None,
            |s| s.pc_mic_device = "pipewire".into(),
            PcMicCause::Unsure,
        ),
        (
            "the microphone's twin, numbered by Nexus",
            None,
            |s| s.audio_in = "plughw:CARD=Headset_1,DEV=0".into(),
            PcMicCause::SameAsReceive,
        ),
    ];
    for (what, opened, edit, cause) in cases {
        let mut s = PcScene::with(true, edit);
        s.backend.capture_input = opened.map(|device| crate::receive_audio::CaptureInput {
            device: device.into(),
            system_default: true,
        });
        // The loop takes up the receive input it is given (a reopen, which halts TX for the
        // change) before the press.
        s.settle();
        s.ptt(true);
        for k in 3..23 {
            s.tick(k as f64 * 20.0, 0.5);
        }
        assert!(
            s.backend.pc_mic_calls.is_empty(),
            "{what}: opened as the microphone"
        );
        assert!(!s.rig.keyed && s.backend.played.is_empty(), "{what}: keyed");
        assert!(
            !s.engine.lock().unwrap().pc_mic_armed(),
            "{what}: still armed"
        );
        assert_eq!(
            s.engine
                .lock()
                .unwrap()
                .snapshot()
                .radio
                .pc_mic_ended
                .map(|x| x.cause),
            Some(cause),
            "{what}"
        );
    }
    // CONTROL: receive on its own card, by name everywhere: the microphone opens and keys.
    let mut s = PcScene::with(true, |s| {
        s.audio_in = "plughw:CARD=Codec,DEV=0".into();
        radios(s, "plughw:CARD=Codec,DEV=0", "hw:CARD=Codec2");
    });
    s.backend.capture_input = Some(crate::receive_audio::CaptureInput {
        device: "hw:CARD=Codec,DEV=0".into(),
        system_default: false,
    });
    s.settle();
    s.ptt(true);
    for k in 3..13 {
        s.tick(k as f64 * 20.0, 0.5);
    }
    assert_eq!(
        s.backend.pc_mic_calls,
        vec![Some(DEVICE.to_string())],
        "CONTROL: a microphone on its own card"
    );
    assert!(s.rig.keyed, "CONTROL: it keys");
}

/// A handoff (the rig not the operator's to key this tick) under a keyed over unkeys and says so.
#[test]
fn an_interrupted_over_is_named_in_the_lane() {
    let mut s = PcScene::keyed(600.0);
    s.state.handoff_deferred = true;
    s.tick(620.0, 0.5);
    assert!(!s.rig.keyed);
    assert_eq!(
        s.engine
            .lock()
            .unwrap()
            .snapshot()
            .radio
            .pc_mic_ended
            .map(|x| x.cause),
        Some(tempo_app::dto::PcMicCause::Interrupted)
    );
}

/// A CAT radio that runs `stop` on the engine ONCE, while the loop waits on its answer to the
/// over's key (`T 1`): a stop that lands inside the keying tick, as a short PTT tap or a Stop TX
/// clicked as the key goes out does. The radio and the mock sound card share one event log.
fn stop_during_the_key(
    stop: fn(&mut Engine),
) -> (PcScene, Arc<Mutex<Vec<String>>>, Arc<AtomicBool>) {
    let s = PcScene::new(true);
    let engine = Arc::clone(&s.engine);
    let fired = Arc::new(AtomicBool::new(false));
    let fired2 = Arc::clone(&fired);
    let (addr, log) = mock_rigctld_hooked(14_200_000, false, "0\n", move |line| {
        if line != "T 1" || fired2.swap(true, Ordering::SeqCst) {
            return;
        }
        // The loop holds no engine lock across the key; a bounded wait keeps a regression from
        // hanging the suite.
        let give_up = Instant::now() + Duration::from_secs(5);
        loop {
            if let Ok(mut e) = engine.try_lock() {
                stop(&mut e);
                return;
            }
            assert!(
                Instant::now() < give_up,
                "the engine was locked across the key"
            );
            std::thread::sleep(Duration::from_millis(1));
        }
    });
    let mut s = s;
    s.rig = Rig::rigctld(&addr);
    s.backend.events = Some(Arc::clone(&log));
    (s, log, fired)
}

impl PcScene {
    /// Press, and tick (the microphone delivering `level`) until the radio has been asked to key.
    fn press_until_keyed(&mut self, fired: &AtomicBool, level: f32) -> f64 {
        self.ptt(true);
        let mut t = 0.0;
        while !fired.load(Ordering::SeqCst) {
            assert!(
                t < 1_000.0,
                "premise: the over never asked the radio to key"
            );
            self.tick(t, level);
            t += 20.0;
        }
        t
    }
}

/// ⛔ UNKEY FIRST, THEN CLOSE THE MICROPHONE, for a stop that lands INSIDE a tick (the release,
/// Stop TX or TX Off while the radio is still answering the key). The keying tick leaves the
/// microphone alone, and the next tick sends `T 0` and flushes before it closes the microphone: a
/// close that blocks (the audio host lock held by a device listing, a stream slow to drop) can
/// only ever come after the unkey. It used to close the microphone on the keying tick, with the
/// radio keyed, and unkey a tick later.
#[test]
fn a_stop_during_the_key_unkeys_before_the_microphone_is_closed() {
    type EngineStop = fn(&mut Engine);
    let stops: [(&str, EngineStop); 3] = [
        // Stamped with its tail already spent, so the next tick ends the over as a stop does.
        ("PTT release", |e| {
            e.release_pc_mic_at(Instant::now() - Duration::from_secs(1));
            e.set_ptt(false);
        }),
        ("Stop TX", |e| e.halt_tx()),
        ("TX Off", |e| e.set_tx_enabled(false)),
    ];
    for (name, stop) in stops {
        let (mut s, log, fired) = stop_during_the_key(stop);
        let mut t = s.press_until_keyed(&fired, 0.5);
        // Stop TX's own path may already have unkeyed later in that tick; what may never happen
        // is a closed microphone under a keyed radio.
        assert!(
            !s.rig.keyed || s.backend.pc_mic_open,
            "{name}: the microphone was closed with the radio keyed"
        );
        s.tick(t, 0.5);
        t += 20.0;
        let events = log.lock().unwrap().clone();
        let key = events.iter().position(|l| l == "T 1").unwrap();
        let at = |what: &str| {
            events[key..]
                .iter()
                .position(|l| l == what)
                .map(|i| i + key)
                .unwrap_or_else(|| panic!("{name}: no {what:?}: {events:?}"))
        };
        let (unkey, flush, close) = (at("T 0"), at("flush"), at("pc_mic close"));
        assert!(
            unkey < close && flush < close,
            "{name}: the microphone closed before the unkey: {events:?}"
        );
        assert!(!s.rig.keyed, "{name}: the rig stayed keyed");
        assert!(!s.backend.pc_mic_open, "{name}: the microphone stayed open");
        for _ in 0..20 {
            s.tick(t, 0.5);
            t += 20.0;
            assert!(!s.rig.keyed, "{name}: re-keyed by itself");
        }
    }
}

/// A release and a new press while the radio is still answering the old over's key: the old over
/// is unkeyed and flushed on the next tick, only then is the microphone closed and opened afresh,
/// and the new over keys on its own audio with nothing in the lane. Nothing captured for the old
/// over (0.9) goes out. It used to reopen the microphone with the old over still keyed, and the
/// new over died a tick later as interrupted.
#[test]
fn a_re_press_during_the_key_starts_a_fresh_over() {
    let (mut s, log, fired) = stop_during_the_key(|e| {
        e.set_ptt(false);
        e.set_ptt(true);
    });
    let mut t = s.press_until_keyed(&fired, 0.9);
    let opens = s.backend.pc_mic_calls.len();
    assert!(
        s.backend.pc_mic_open,
        "the microphone was reopened with the old over keyed"
    );
    s.tick(t, 0.9);
    t += 20.0;
    let events = log.lock().unwrap().clone();
    let at = |what: &str| events.iter().rposition(|l| l == what);
    assert!(
        at("T 0").unwrap() < at("pc_mic close").unwrap(),
        "the old over was not unkeyed before the close: {events:?}"
    );
    assert!(!s.rig.keyed, "the old over was not unkeyed");
    assert_eq!(
        s.backend.pc_mic_calls[opens..],
        [None, Some(DEVICE.to_string())],
        "the microphone was not opened afresh for the new over"
    );
    for _ in 0..20 {
        s.tick(t, 0.5);
        t += 20.0;
    }
    assert!(s.rig.keyed, "the new over never keyed");
    assert!(
        s.backend.played.contains(&0.5),
        "the new over's voice never went out"
    );
    assert!(
        !s.backend.played.contains(&0.9),
        "the old over's audio went out"
    );
    let e = s.engine.lock().unwrap();
    assert!(e.pc_mic_keyed(), "the new over was dropped");
    assert_eq!(e.snapshot().radio.pc_mic_ended, None);
}

/// A press whose key the radio did not answer in time says the key was not confirmed, as the
/// Remote microphone and the voice keyer say it, and its voice still goes out, as theirs does: a
/// slow radio behind rigctld keys and answers late. Only a key the radio refused says it was not
/// accepted, and that over plays nothing. Rigctld answering the key late, with Hamlib's own "the
/// rig did not answer", refusing it, and (the control) accepting it.
#[test]
fn a_key_with_no_answer_in_time_reads_not_confirmed_and_a_refusal_not_accepted() {
    use super::refused_key::{rigctld, Key, REFUSED, UNCONFIRMED};
    for (key, words, plays) in [
        (Key::AnswersLate, Some(UNCONFIRMED), true),
        (Key::Answers(-5), Some(UNCONFIRMED), true),
        (Key::Refuses, Some(REFUSED), false),
        (Key::Accepts, None, true),
    ] {
        let (addr, log) = rigctld(key);
        let mut s = PcScene::new(true);
        s.rig = Rig::rigctld(&addr);
        s.ptt(true);
        for k in 0..30 {
            s.tick(k as f64 * 20.0, 0.5);
        }
        let keys = log
            .lock()
            .unwrap()
            .iter()
            .filter(|l| *l == "T 1" || *l == "T 3")
            .count();
        assert!(keys >= 1, "premise: the press tried the key");
        assert_eq!(
            s.engine
                .lock()
                .unwrap()
                .snapshot()
                .radio
                .audio_error
                .as_deref(),
            words
        );
        assert_eq!(
            s.backend.played.contains(&0.5),
            plays,
            "whether the voice went out ({words:?})"
        );
    }
}

/// The computer microphone's hard end, behind `pc_mic_keyed`, pinned for the cut-site refactor
/// (`cut_sites`): Stop TX mid-over flushes, then unkeys, and drops the hold.
#[test]
fn a_stop_tx_mid_over_flushes_then_unkeys_and_drops_the_hold() {
    let (addr, log) = mock_rigctld_ptt(14_200_000, false, "0\n");
    let mut s = PcScene::new(true);
    s.rig = Rig::rigctld(&addr);
    s.backend.events = Some(Arc::clone(&log));
    let mut s = PcScene::keyed_from(s, 600.0);
    assert!(s.state.pc_mic_keyed, "premise: the loop keyed the over");
    let (from, flushes) = (log.lock().unwrap().len(), s.backend.flush_calls);
    s.engine.lock().unwrap().halt_tx();
    s.tick(620.0, 0.5);
    super::cut_sites::assert_cut(
        "computer microphone",
        &log,
        from,
        flushes,
        &s.backend,
        s.state.tx_until_ms,
        &["flush", "T 0"],
    );
    assert!(!s.rig.keyed);
}

/// THE COMPUTER MICROPHONE'S KEY NEVER SHORTENS A LONGER HOLD: the tick that keys its over extends
/// the hold across the lead-in and pre-roll (`extend_hold`), so a hold already running past that
/// (another over riding the same transmitter) stands at every tick. CONTROL: under a short hold the
/// key extends it, which says the site ran. A characterization pin beside the stream sites' in
/// `cut_sites`.
#[test]
fn the_microphones_key_never_shortens_a_longer_hold() {
    const LONG_HOLD: f64 = 9_999_999.0;
    let run = |hold: f64| {
        let mut s = PcScene::new(true);
        s.settle();
        s.state.tx_until_ms = Some(hold);
        s.ptt(true);
        let mut holds = Vec::new();
        let mut t = 60.0;
        while t <= 600.0 {
            s.tick(t, 0.5);
            holds.push(s.state.tx_until_ms);
            t += 20.0;
        }
        assert!(s.state.pc_mic_keyed, "premise: the loop keyed the over");
        holds
    };
    let holds = run(LONG_HOLD);
    assert!(
        holds.iter().all(|h| *h == Some(LONG_HOLD)),
        "the longer hold was shortened: {holds:?}"
    );
    let holds = run(70.0);
    assert!(
        holds.iter().any(|h| h.is_some_and(|h| h > 70.0)),
        "control: a shorter hold is never extended: {holds:?}"
    );
}

/// The computer microphone's operator talking, from a press at `slow_radio::START` to `for_ms`
/// later, the dial moved under the press as the microphone opens: the scene, and the tick that
/// keyed with the hold it took.
fn talking_through_a_dial_change(
    slow: &'static str,
    late: impl FnOnce(Arc<std::sync::atomic::AtomicU64>) -> super::slow_radio::Late,
    for_ms: f64,
) -> (
    PcScene,
    super::slow_radio::SlowRadio,
    Option<(f64, Option<f64>)>,
) {
    use super::slow_radio::{SlowRadio, START};
    let mut s = PcScene::new(true);
    {
        let mut e = s.engine.lock().unwrap();
        e.set_license_class("extra");
        e.set_frequency(14.250, "20m", "USB");
    }
    let late = late(Arc::clone(&s.state.tick_ms));
    let radio = SlowRadio::new("14250000\n", slow, late, Box::new(|_| {}));
    s.rig = Rig::rigctld(&radio.addr);
    s.engine.lock().unwrap().set_tx_enabled(true);
    s.ptt(true);
    let (mut t, mut since, mut heard, mut keyed) = (START, 20, false, None);
    while t < START + for_ms {
        if s.backend.pc_mic_open {
            // Everything the microphone took in since the last tick.
            s.backend
                .queue_pc_mic(vec![0.5; PC_MIC.samples(since) as usize]);
            if !std::mem::replace(&mut heard, true) {
                let mut e = s.engine.lock().unwrap();
                e.set_frequency(14.260, "20m", "USB");
            }
        }
        s.step(t);
        if s.state.pc_mic_keyed && keyed.is_none() {
            keyed = Some((t, s.state.tx_until_ms));
        }
        since = 20 + (s.state.tick_ms).swap(0, std::sync::atomic::Ordering::SeqCst);
        t += since as f64;
    }
    (s, radio, keyed)
}

/// ⭐ A COMPUTER MICROPHONE OVER OUTLIVES THE CAT WORK BEFORE ITS KEY (`slow_radio`): the operator
/// moves the dial under the press, and the radio answers that change late in the tick that keys. At
/// 310 ms and more the wait used up the key's whole hold, and the over was cut before the lead-in
/// was over. The key's own answer late makes the hold no longer.
#[test]
fn an_over_plays_though_the_dial_change_before_its_key_is_answered_late() {
    use super::slow_radio::{assert_350_from_the_key, waits, Late};
    let mut holds = Vec::new();
    for (slow, late, before) in waits("F 14260000") {
        let clock = |tick| Late::OnClock(tick, late);
        let (s, radio, keyed) = talking_through_a_dial_change(slow, clock, late as f64 + 900.0);
        let (t, hold) = keyed.expect("premise: the over keyed");
        assert_eq!(radio.keys(), ["T 1"], "{slow:?} {late} ms late: cut");
        assert!(s.rig.keyed && s.state.pc_mic_keyed, "{slow:?} {late}");
        assert!(s.backend.played.contains(&0.5), "{slow:?} {late}: no voice");
        holds.push((t, before, hold));
    }
    for (t, before, hold) in holds {
        assert_350_from_the_key("computer microphone", t, before, hold);
    }
}

/// ⛔ A LONGER WAIT BEFORE THE KEY STILL ENDS THE OVER, and the lane says the radio was slow: the
/// microphone's audio came all along, so it never says none did.
#[test]
fn a_longer_wait_before_the_key_still_ends_the_over_and_says_why() {
    let late = |tick| super::slow_radio::Late::Both(tick, 600);
    let (s, radio, _) = talking_through_a_dial_change("F 14260000", late, 1_500.0);
    assert_eq!(radio.keys().first().map(String::as_str), Some("T 1"));
    assert_eq!(radio.keys().last().map(String::as_str), Some("T 0"));
    assert!(!s.rig.keyed && s.state.tx_until_ms.is_none());
    let snap = serde_json::to_value(s.engine.lock().unwrap().snapshot()).unwrap();
    assert_eq!(snap["radio"]["pcMicEnded"]["cause"], "radioSlow");
}

/// ⛔ EVERY STOP ENDS THE OVER ON THE NEXT TICK, ALSO WHILE THE KEY'S ANSWER IS LATE.
#[test]
fn every_stop_during_a_late_key_answer_ends_the_over_on_the_next_tick() {
    use super::slow_radio::{Late, SlowRadio};
    type Stop = fn(&Mutex<Engine>, Instant);
    let stops: [(&str, Stop); 4] = [
        ("Stop TX and Esc", |e, _| e.lock().unwrap().halt_tx()),
        ("the release, its tail spent", |e, at| {
            let mut e = e.lock().unwrap();
            e.release_pc_mic_at(at);
            e.set_ptt(false);
        }),
        ("the watchdog", |e, _| {
            e.lock().unwrap().trip_tx_watchdog_for_test()
        }),
        ("TX Off", |e, _| e.lock().unwrap().set_tx_enabled(false)),
    ];
    for (name, stop) in stops {
        let mut s = PcScene::new(true);
        // A release this long before the press's clock: its 200 ms tail is over by the next tick.
        let long_ago = s.origin.checked_sub(Duration::from_millis(500)).unwrap();
        let engine = Arc::clone(&s.engine);
        let mut once = Some(stop);
        let radio = SlowRadio::new(
            "14250000\n",
            "T 1",
            Late::ForReal(120),
            Box::new(move |_| {
                if let Some(stop) = once.take() {
                    stop(&engine, long_ago);
                }
            }),
        );
        s.rig = Rig::rigctld(&radio.addr);
        s.ptt(true);
        let mut t = 0.0;
        while radio.keys().is_empty() {
            assert!(t < 1_000.0, "{name}: premise: the over keyed");
            s.tick(t, 0.5);
            t += 20.0;
        }
        s.tick(t, 0.5);
        let keys = radio.keys();
        assert!(!s.rig.keyed, "{name}: still keyed: {keys:?}");
        assert_eq!(keys.last().map(String::as_str), Some("T 0"), "{name}");
        assert_eq!(s.state.tx_until_ms, None, "{name}");
        assert!(s.backend.played.is_empty(), "{name}: audio went out");
    }
}

/// ⭐ AN OVER WHOSE HOLD RAN OUT BEHIND A SLOW RADIO SAYS THE RADIO WAS SLOW, not that something else
/// took it over; with the radio prompt, that the station did not keep up.
#[test]
fn an_over_cut_behind_a_slow_radio_says_so() {
    use super::slow_radio::{Late, SlowRadio};
    for (late, cause) in [(250, "radioSlow"), (0, "stationSlow")] {
        let radio = SlowRadio::new("14250000\n", "T 1", Late::ForReal(late), Box::new(|_| {}));
        let mut s = PcScene::new(true);
        s.rig = Rig::rigctld(&radio.addr);
        s.ptt(true);
        let mut t = 0.0;
        while !s.state.pc_mic_keyed {
            assert!(t < 1_000.0, "premise: the over keyed");
            s.tick(t, 0.5);
            t += 20.0;
        }
        s.state.tx_until_ms = Some(t - 5.0); // run out, inside the lead-in
        s.tick(t, 0.5);
        assert!(!s.rig.keyed, "{late}: premise: the deadline unkeyed");
        s.tick(t + 20.0, 0.5);
        assert!(!s.state.pc_mic_keyed, "{late}: the over came back");
        let snap = serde_json::to_value(s.engine.lock().unwrap().snapshot()).unwrap();
        assert_eq!(snap["radio"]["pcMicEnded"]["cause"], cause, "{late}");
    }
}

/// Why the lane says the last over ended.
fn cause(s: &PcScene) -> serde_json::Value {
    let snap = serde_json::to_value(s.engine.lock().unwrap().snapshot()).unwrap();
    snap["radio"]["pcMicEnded"]["cause"].clone()
}

/// ⛔ A MICROPHONE THAT FELL BEHIND IS NOT A SLOW STATION: it delivers nothing for 160 ms and then
/// goes on, so all it delivers from there on is for moments already played. The loop ticks every
/// 20 ms all along. The over ends as it always did, and the lane says no audio came. CONTROL: the
/// loop away for 600 ms just before the key, the microphone delivering all of it, leaves the over
/// further behind than it may run, and that is Nexus not keeping up.
#[test]
fn a_microphone_that_fell_behind_is_not_called_a_slow_station() {
    for (what, ended) in [
        ("the microphone", "noAudio"),
        ("the loop away", "stationSlow"),
    ] {
        let mut s = PcScene::new(true);
        s.ptt(true);
        let mut t = 0.0;
        while !s.backend.pc_mic_open {
            s.step(t);
            t += 20.0;
        }
        if what == "the microphone" {
            for _ in 0..30 {
                s.tick(t, 0.5);
                t += 20.0;
            }
            for _ in 0..8 {
                s.step(t);
                t += 20.0;
            }
            assert!(s.rig.keyed, "premise: the pause alone does not end it");
        } else {
            t += 580.0;
            s.backend
                .queue_pc_mic(vec![0.5; PC_MIC.samples(600) as usize]);
            s.step(t);
            t += 20.0;
            assert!(s.rig.keyed, "premise: the late tick keys");
        }
        for _ in 0..30 {
            s.tick(t, 0.5);
            t += 20.0;
        }
        assert!(!s.rig.keyed, "{what}: the over no longer ends");
        assert_eq!(cause(&s), ended, "{what}");
    }
}

/// ⛔ A CHANGED PC CLOCK IS NOT A SLOW STATION: the clock steps back 10 s under the over, the
/// interlock ends its hold at once, and the lane says what it said before (`slow_radio`).
#[test]
fn an_over_a_changed_clock_ended_is_not_called_a_slow_station() {
    const BACK: f64 = 10_000.0;
    let mut s = PcScene::new(true);
    s.ptt(true);
    let mut t = BACK;
    while t <= BACK + 400.0 {
        s.tick(t, 0.5);
        t += 20.0;
    }
    assert!(s.state.pc_mic_keyed && s.rig.keyed, "premise: keyed");
    stage_clock_step(&mut s.state, -BACK);
    s.origin += Duration::from_millis(BACK as u64);
    s.state.mono_origin = Some(s.origin);
    s.tick(t - BACK, 0.5);
    assert!(!s.rig.keyed, "the over outlived its clock");
    s.tick(t - BACK + 20.0, 0.5);
    assert!(!s.state.pc_mic_keyed, "the over came back");
    assert_eq!(cause(&s), "interrupted");
}

/// ⛔ AN OVER SOMETHING ELSE UNKEYED IS NOT NEXUS'S STALL, though the over before it was
/// (`slow_radio`).
#[test]
fn an_over_unkeyed_under_it_is_no_stall_though_the_last_one_was() {
    let mut s = PcScene::new(true);
    let mut t = 0.0;
    for (runs_out, ended) in [(true, "stationSlow"), (false, "interrupted")] {
        s.ptt(true);
        let by = t + 1_000.0;
        while !s.state.pc_mic_keyed {
            assert!(t < by, "{ended}: premise: the over keyed");
            s.tick(t, 0.5);
            t += 20.0;
        }
        s.state.tx_until_ms = runs_out.then_some(t);
        s.tick(t, 0.5);
        s.tick(t + 20.0, 0.5);
        assert!(!s.state.pc_mic_keyed && !s.rig.keyed, "{ended}: keyed");
        assert_eq!(cause(&s), ended);
        s.now = t + 20.0;
        s.release();
        s.tick(t + 40.0, 0.5);
        t += 60.0;
    }
}

/// ⛔ NO KEY WHILE THE RADIO OWES THE SPLIT RELEASE (`slow_radio`): the press keys nothing and plays
/// nothing. CONTROL: the same press with nothing owed keys.
#[test]
fn an_over_does_not_key_while_a_split_release_is_owed() {
    for owed in [true, false] {
        let mut s = PcScene::new(true);
        s.rig.split_release_pending = owed;
        s.ptt(true);
        let mut keyed = false;
        for k in 0..20 {
            s.tick(20.0 * f64::from(k), 0.5);
            keyed |= s.rig.keyed || s.state.pc_mic_keyed;
        }
        assert_eq!(s.rig.split_release_pending, owed, "premise: still owed");
        assert_eq!(keyed, !owed, "owed: {owed}");
        assert_eq!(s.backend.played.contains(&0.5), !owed, "owed: {owed}");
    }
}
