//! The operator's voice in FreeDV at the engine: what keys, what ends an over and on which tick, with
//! a modem that a test holds in its hand.
use super::super::freedv_key_tests::{cat, mic_on, station, LOCKS};
use super::super::now_unix_secs;
use super::*;
use crate::dto::PcMicCause;
use crate::freedv_native::{FreedvHelper, FreedvNativeDto, FreedvTxState};
use crate::mic::{MicTick, FREEDV, PC_MIC};
use crate::settings::Settings;
use std::time::Duration;

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

/// The numbers an operator was promised: 300 ms for the end signal, off after 300 ms without audio,
/// ten minutes for one over.
#[test]
fn the_limits_of_an_over() {
    assert_eq!(RELEASE_TAIL_MS, 300);
    assert_eq!((FREEDV.gap_ms, FREEDV.max_latch_ms), (300, 600_000));
}

const VOICE: f32 = 0.5;
/// The level of what the modem makes of speech, and of its end signal.
const AIR: f32 = 0.25;
const END: f32 = 0.75;

fn helper(e: &Engine, helper: FreedvHelper) {
    e.freedv_link().show(FreedvNativeDto {
        helper,
        ..Default::default()
    });
}

/// In FreeDV on 40 m, everything allowed, in a build that may transmit it.
fn ready_with(set: fn(&mut Settings)) -> Engine {
    let mut e = station(set);
    // The microphone, but not the switch that has Phone use it.
    mic_on(&mut e.settings);
    e.settings.pc_mic = false;
    e.build_freedv_transmit_for_test();
    e.select_freedv(true);
    helper(&e, FreedvHelper::Ready);
    e
}

fn ready() -> Engine {
    ready_with(cat)
}

/// An engine, a microphone and a modem, in ticks of 20 ms.
struct Over {
    e: Engine,
    t: Instant,
    /// What the modem says on the next tick; `true`: the end signal.
    says: Vec<bool>,
    ended: bool,
    /// The modem says nothing.
    mute: bool,
    /// Pieces of speech it was given.
    given: usize,
    air: Vec<f32>,
}

impl Over {
    fn on(e: Engine) -> Self {
        Self {
            e,
            t: Instant::now(),
            says: vec![],
            ended: false,
            mute: false,
            given: 0,
            air: vec![],
        }
    }

    fn tick(&mut self, level: f32) -> MicTick {
        self.tick_after(20, level)
    }

    /// A tick that comes `after` ms after the one before it. The microphone and the modem did not
    /// wait for the loop.
    fn tick_after(&mut self, after: u64, level: f32) -> MicTick {
        self.t += ms(after);
        let mic = vec![level; (u64::from(SPEECH_RATE) * after / 1_000) as usize];
        self.e.push_pc_mic(&mic, self.t);
        for last in std::mem::take(&mut self.says) {
            let (n, level) = if last { (120, END) } else { (40, AIR) };
            let audio = vec![level; PC_MIC.samples(n) as usize];
            self.e.push_freedv_air(audio, last, self.t);
        }
        if let Some(speech) = self.e.freedv_speech() {
            self.given += speech.pieces.len();
            if !self.mute {
                self.says.extend(speech.pieces.iter().map(|_| false));
                if speech.ended && !std::mem::replace(&mut self.ended, true) {
                    self.says.push(true);
                }
            }
        }
        self.e.freedv_key_waited(self.t);
        let tick = self.e.poll_pc_mic(self.t, 20.0, 1);
        if let MicTick::Samples(s) = &tick {
            self.air.extend(s);
        }
        tick
    }

    /// The modem has answered all it was asked: only what it is asked next can bring audio.
    fn all_answered(&mut self) {
        self.says.clear();
        while self.e.freedv_modem_owes() {
            let audio = vec![AIR; PC_MIC.samples(40) as usize];
            self.e.push_freedv_air(audio, false, self.t);
        }
    }

    fn ticks(&mut self, n: usize, level: f32) {
        for _ in 0..n {
            self.tick(level);
        }
    }

    /// Pressed, spoken into and on the air.
    fn keyed(e: Engine) -> Self {
        let mut s = Self::on(e);
        s.e.set_ptt(true);
        assert!(s.e.freedv_over().is_some(), "premise: armed");
        s.ticks(20, VOICE);
        assert!(
            s.e.pc_mic_keyed() && s.air.contains(&AIR),
            "premise: on the air"
        );
        assert!(!s.e.take_pc_mic_abort(), "premise: not ended");
        s
    }

    /// Off the air on this one tick, for good though PTT is still held, and flushed.
    fn off_at_once(&mut self, what: &str) {
        let air = self.air.len();
        self.tick(VOICE);
        assert!(!self.e.pc_mic_armed(), "{what}: still on");
        assert!(
            self.e.take_pc_mic_abort(),
            "{what}: not flushed and unkeyed"
        );
        self.ticks(30, VOICE);
        assert_eq!(self.air.len(), air, "{what}: more went out");
        assert!(!self.air.contains(&END), "{what}: an end signal went out");
        assert!(!self.e.manual_ptt(), "{what}: the radio's own key");
    }
}

fn cause(e: &Engine) -> Option<PcMicCause> {
    e.snapshot().radio.pc_mic_ended.map(|x| x.cause)
}

/// ⛔ A build without the feature is receive only: no press arms, the microphone stays shut, the screen says
/// why, and the radio is told nothing new. No settings file changes that: the whole of a saved file
/// with every `freedv` word a hand could add gives the same.
#[test]
fn without_the_feature_freedv_is_receive_only_whatever_a_settings_file_says() {
    let plain = || {
        let mut e = station(cat);
        mic_on(&mut e.settings);
        e
    };
    let from_a_file = || {
        let mut e = plain();
        let mut file = serde_json::to_value(&e.settings).unwrap();
        for word in [
            "freedv_transmit",
            "freedvTransmit",
            "freedv-transmit",
            "freedv_transmit_built",
            "freedvTransmitBuilt",
        ] {
            file[word] = true.into();
            for radio in file["radios"].as_array_mut().unwrap() {
                radio[word] = true.into();
            }
        }
        let s: Settings = serde_json::from_value(file).unwrap();
        e.apply_restored_settings(s);
        e.set_tx_enabled_by_operator(true);
        e
    };
    for mut e in [plain(), from_a_file()] {
        e.select_freedv(true);
        helper(&e, FreedvHelper::Ready);
        assert_eq!(e.freedv_transmits(), cfg!(feature = "freedv-transmit"));
        if cfg!(feature = "freedv-transmit") {
            continue;
        }
        let shown = e.snapshot().freedv_native.unwrap();
        assert_eq!(shown.refusal, Some(FreedvTxRefusal::NotYet));
        assert_eq!(e.rig_mode_effective(), "USB");
        e.set_ptt(true);
        assert!(!e.pc_mic_armed() && !e.manual_ptt());
        assert_eq!(e.pc_mic_source(), None);
        // CONTROL: the same station with the build's word.
        e.build_freedv_transmit_for_test();
        e.set_ptt(true);
        assert!(e.freedv_over().is_some());
    }
}

/// PTT held is on the air, let go is off it. The press alone keys nothing, the microphone alone keys
/// nothing: the first of the modem's audio does. After the release no more speech goes to the modem,
/// what it owes and its end signal play whole, and the radio is off within the deadline.
#[test]
fn the_press_arms_the_modem_keys_and_the_release_ends_with_the_signal() {
    let mut s = Over::on(ready());
    assert_eq!(s.e.pc_mic_source(), None, "open with no press");
    s.ticks(5, VOICE);
    assert_eq!((s.given, s.e.freedv_over()), (0, None));
    s.e.set_ptt(true);
    let source = s.e.pc_mic_source().expect("the press opens the microphone");
    assert_eq!(source.rate_hz, 16_000);
    assert!(!s.e.manual_ptt(), "the radio's own microphone");
    // The modem says nothing yet: whatever the microphone brings, nothing keys.
    s.mute = true;
    for _ in 0..50 {
        assert_eq!(s.tick(VOICE), MicTick::Armed);
    }
    assert!(s.given >= 24, "it was spoken to: {}", s.given);

    let mut s = Over::on(ready());
    s.e.set_ptt(true);
    let first = (0..10).position(|_| s.tick(VOICE) == MicTick::Key);
    assert_eq!(first, Some(2), "40 ms of speech, and the tick after it");
    s.ticks(26, VOICE);
    let (given, at) = (s.given, s.t);
    s.e.release_pc_mic_at(at);
    s.e.set_ptt(false);
    let mut off = None;
    for n in 1..=20 {
        s.tick(0.9);
        if off.is_none() && s.e.take_pc_mic_abort() {
            off = Some(n * 20);
        }
    }
    assert_eq!(s.given, given, "speech after the release went to the modem");
    let off = off.expect("never unkeyed");
    assert!(off <= RELEASE_TAIL_MS, "off after {off} ms");
    let count = |level| s.air.iter().filter(|x| **x == level).count();
    assert_eq!(count(AIR), given * 480, "all the modem made of the speech");
    assert_eq!(count(END), 1_440, "the whole of the end signal");
    assert!(!s.air.contains(&VOICE), "the microphone went out as it is");
    assert_eq!(cause(&s.e), None);
}

/// ⛔ The deadline is the wall clock's: a modem that never sends its end signal, or a loop that comes
/// back late, holds the radio no longer.
#[test]
fn a_release_without_an_end_signal_ends_at_the_deadline() {
    let mut s = Over::keyed(ready());
    s.mute = true;
    s.e.release_pc_mic_at(s.t);
    let off = (1..=40).find(|_| {
        s.tick(VOICE);
        s.e.take_pc_mic_abort()
    });
    assert_eq!(off.map(|n| n * 20), Some(RELEASE_TAIL_MS));
    assert!(!s.air.contains(&END) && !s.e.pc_mic_armed());

    let mut s = Over::keyed(ready());
    s.e.release_pc_mic_at(s.t);
    s.t += ms(RELEASE_TAIL_MS);
    s.off_at_once("a loop held up");
}

/// A press let go of before the modem has said anything puts nothing on the air.
#[test]
fn a_tap_keys_nothing() {
    let mut s = Over::on(ready());
    s.e.set_ptt(true);
    s.ticks(2, VOICE);
    s.e.set_ptt(false);
    s.ticks(20, VOICE);
    assert!(s.air.is_empty() && !s.e.pc_mic_armed() && !s.e.take_pc_mic_abort());
}

type Do = fn(&mut Over);

/// ⛔ Every stop is a stop on that tick, while the operator speaks and in the release, and with a
/// modem that has gone silent: nothing waits for the end signal.
#[test]
fn every_stop_ends_an_over_on_that_tick() {
    let stops: [(&str, Do); 12] = [
        ("Stop TX, Esc", |s| s.e.halt_tx()),
        ("TX Off", |s| s.e.set_tx_enabled(false)),
        ("the program is gone", |s| s.e.freedv_modem_failed()),
        ("the microphone is gone", |s| s.e.pc_mic_device_failed(true)),
        ("the radio in other hands", |s| s.e.pc_mic_interrupted()),
        ("FreeDV left", |s| s.e.select_freedv(false)),
        ("LSB picked", |s| s.e.request_sideband_override(Some("LSB"))),
        ("CW", |s| s.e.set_operating_mode("cw", false)),
        ("Tune", |s| s.e.set_tune(true)),
        ("another microphone", |s| {
            s.e.settings.pc_mic_device = "Webcam".into()
        }),
        ("another callsign", |s| s.e.settings.mycall = "W1AW".into()),
        ("out of the band", |s| s.e.set_frequency(7.35, "40m", "LSB")),
    ];
    for (what, stop) in stops {
        for (when, before) in [
            ("speaking", (|_| ()) as Do),
            ("in the release", |s| s.e.release_pc_mic_at(s.t)),
            ("the modem silent", |s| {
                s.mute = true;
                s.ticks(5, VOICE);
            }),
        ] {
            let mut s = Over::keyed(ready());
            before(&mut s);
            stop(&mut s);
            s.off_at_once(&format!("{what}, {when}"));
        }
    }
}

/// ⛔ On 3.800 a General talks on the radio's word that it is on USB. The word changes under the over,
/// or is gone: off the air on that tick.
#[test]
fn an_over_ends_when_the_radio_is_no_longer_on_usb_at_an_edge() {
    let ways: [(&str, Do); 3] = [
        ("LSB", |s| s.e.observe_rig_mode("PKTLSB".into())),
        ("the link is down", |s| s.e.clear_rig_mode()),
        ("set again", |s| s.e.clear_rig_mode_for_retune()),
    ];
    for (what, way) in ways {
        let mut e = ready();
        e.set_license_class("general");
        e.set_frequency(3.800, "80m", "USB");
        e.observe_rig_mode("PKTUSB".into());
        let mut s = Over::keyed(e);
        way(&mut s);
        s.off_at_once(what);
    }
}

/// ⛔ Whatever locks the transmitter keeps FreeDV off the air as it keeps the computer microphone in
/// USB: set before the press, and set under the over.
#[test]
fn every_lock_stands_in_front_of_freedv_as_of_the_microphone() {
    let usb = || {
        let mut e = station(cat);
        mic_on(&mut e.settings);
        e.request_sideband_override(Some("USB"));
        e
    };
    let (mut wrong, mut shut) = (String::new(), 0);
    for (what, lock) in LOCKS {
        // Before the press.
        let armed = |mut e: Engine| {
            lock(&mut e);
            e.set_ptt(true);
            let armed = e.pc_mic_armed();
            (armed, e.manual_ptt(), e.freedv_link().selected())
        };
        let (a, _, _) = armed(usb());
        let (b, own, freedv) = armed(ready());
        // A repeater and a satellite end FreeDV: the press is Phone's again, and none of this.
        if own && freedv || b && (!a || !freedv) || freedv && a != b {
            wrong += &format!("{what}, then the press: microphone {a}, FreeDV {b}, own {own}\n");
        }
        shut += u32::from(!a);
        // Under the over.
        let mut s = Over::keyed(ready());
        let mut e = usb();
        e.set_ptt(true);
        for on in [true, false] {
            let mic = vec![VOICE; PC_MIC.samples(20) as usize];
            e.push_pc_mic(&mic, s.t);
            e.poll_pc_mic(s.t, 20.0, 1);
            assert!(!on || e.pc_mic_keyed(), "premise");
            if on {
                lock(&mut e);
                lock(&mut s.e);
            }
        }
        s.tick(VOICE);
        let (a, b) = (e.pc_mic_keyed(), s.e.pc_mic_keyed());
        let freedv = s.e.freedv_link().selected();
        if b && (!a || !freedv) || freedv && a != b {
            wrong += &format!("{what}, under the over: microphone {a}, FreeDV {b}\n");
        }
    }
    assert!(shut >= 9, "the locks lock: {shut}");
    assert!(wrong.is_empty(), "{wrong}");
}

/// ⛔ A weather satellite picked locks FreeDV as it does the microphone, on a dial where the over is
/// allowed, whichever of the two is picked first, and under an over. Let go, the press arms again.
#[test]
fn a_receive_only_satellite_picked_locks_freedv_too() {
    let hold = |e: &mut Engine| {
        let weather = tempo_core::doppler::Transponder::channel(0, 137_900_000);
        e.set_sat_transponder(Some(("METEOR M2-4|LRPT".into(), 0, weather)));
        e.set_sat_receive_only(true);
    };
    let the_satellite_first = || {
        let mut e = ready();
        e.select_freedv(false);
        hold(&mut e);
        e.select_freedv(true);
        helper(&e, FreedvHelper::Ready);
        e
    };
    let the_satellite_last = || {
        let mut e = ready();
        hold(&mut e);
        e
    };
    for (first, mut e) in [(true, the_satellite_first()), (false, the_satellite_last())] {
        assert!(e.freedv_transmits(), "premise: FreeDV stands, {first}");
        e.set_ptt(true);
        assert!(!e.pc_mic_armed() && !e.manual_ptt(), "{first}: armed");
        assert!(e.snapshot().radio.tx_sat_receive_only, "{first}: said");
        e.set_ptt(false);
        e.set_sat_transponder(None);
        e.set_ptt(true);
        assert!(e.freedv_over().is_some(), "{first}: control, let go");
    }
    let mut s = Over::keyed(ready());
    hold(&mut s.e);
    s.off_at_once("a satellite that only sends");
}

/// The panel follows the over: nothing until the radio is keyed, then on the air since the key, the call
/// sent after 4.48 s of the voice, the tail, and nothing again. An over that ended before the call was
/// out says so, however it ended, and one that carried it does not.
#[test]
fn the_panel_shows_the_over_and_whether_the_call_went_out() {
    let shown = |e: &Engine| e.snapshot().freedv_native.unwrap();
    let mut e = ready();
    assert_eq!(shown(&e).tx_state, FreedvTxState::Idle);
    e.set_ptt(true);
    let armed = shown(&e);
    assert_eq!(armed.tx_state, FreedvTxState::Idle, "armed is not on air");
    assert_eq!(armed.over_start_unix, None);

    let mut s = Over::keyed(ready());
    let on = shown(&s.e);
    assert_eq!(on.tx_state, FreedvTxState::OnAir);
    let since = on.over_start_unix.expect("since the key");
    assert!((now_unix_secs() as i64 - since).abs() <= 1, "{since}");
    assert!(!on.call_sent);
    while s.e.pc_mic.modem.as_ref().unwrap().carried < 111 {
        s.tick(VOICE);
    }
    assert!(!shown(&s.e).call_sent, "not yet");
    while s.e.pc_mic.modem.as_ref().unwrap().carried < 112 {
        s.tick(VOICE);
    }
    assert!(shown(&s.e).call_sent);
    assert_eq!(shown(&s.e).over_start_unix, Some(since), "the same over");
    s.e.release_pc_mic_at(s.t);
    assert_eq!(shown(&s.e).tx_state, FreedvTxState::Tail);
    s.ticks(40, VOICE);
    let after = shown(&s.e);
    assert!(!s.e.pc_mic_armed(), "premise: over");
    assert_eq!(
        (after.tx_state, after.call_sent),
        (FreedvTxState::Idle, false)
    );
    assert_eq!((after.over_start_unix, after.short_over_unix), (None, None));

    let ends: [fn(&mut Over); 2] = [|s| s.e.release_pc_mic_at(s.t), |s| s.e.halt_tx()];
    for end in ends {
        let mut s = Over::keyed(ready());
        end(&mut s);
        s.ticks(40, VOICE);
        assert!(!s.e.pc_mic_armed(), "premise: over");
        assert!(shown(&s.e).short_over_unix.is_some(), "too short");
    }
    let mut tap = ready();
    tap.set_ptt(true);
    tap.set_ptt(false);
    assert_eq!(shown(&tap).short_over_unix, None, "never on the air");
}

/// The panel offers its button where no microphone is chosen, and only where one is needed.
#[test]
fn the_panel_says_that_no_microphone_is_chosen() {
    let mic_ok = |e: &Engine| e.snapshot().freedv_native.unwrap().mic_ok;
    let mut e = ready();
    assert!(mic_ok(&e));
    e.settings.pc_mic_device = "  ".into();
    assert!(!mic_ok(&e));
    e.select_freedv(false);
    assert!(mic_ok(&e), "not the mode");
}

/// ⛔ The ten minutes of one over and the transmit watchdog, which turns TX off too. The modem goes on
/// and on: no audio extends either.
#[test]
fn the_ceiling_and_the_watchdog_end_an_over() {
    let mut s = Over::keyed(ready());
    s.e.pc_mic.over.age_for_test(FREEDV.max_latch_ms - 5_000);
    s.tick(VOICE);
    assert!(s.e.pc_mic_keyed(), "control: not yet");
    s.e.pc_mic.over.age_for_test(5_000);
    s.off_at_once("ten minutes");
    assert!(s.e.tx_enabled());
    assert_eq!(cause(&s.e), Some(PcMicCause::Ceiling));

    let mut e = ready();
    e.settings.tx_watchdog_min = 1;
    let mut s = Over::keyed(e);
    s.e.tx_watchdog_start = Some(super::super::now_unix_secs() - 61);
    s.off_at_once("the watchdog");
    assert!(!s.e.tx_enabled(), "TX stays off");
    assert_eq!(cause(&s.e), Some(PcMicCause::Watchdog));
}

/// ⛔ A modem that stops answering ends the over after 300 ms without audio, though the microphone goes
/// on, and TX stays on. It is not called the microphone's silence.
#[test]
fn a_silent_modem_ends_the_over_at_the_gap() {
    let mut s = Over::keyed(ready());
    s.mute = true;
    let from = s.t;
    while s.e.pc_mic_keyed() && s.t < from + ms(2_000) {
        s.tick(VOICE);
    }
    let after = (s.t - from).as_millis() as u64;
    let gap = FREEDV.gap_ms;
    assert!((gap..=gap + 60).contains(&after), "{after} ms");
    assert!(s.e.take_pc_mic_abort() && s.e.tx_enabled());
    assert_eq!(cause(&s.e), Some(PcMicCause::Interrupted));
}

/// Pressed, four ticks of silence, keyed, and `on` ticks of speech more.
fn keyed_and(on: usize) -> Over {
    let mut s = Over::on(ready());
    s.e.set_ptt(true);
    s.ticks(4, 0.0);
    let keyed = (0..10).any(|_| s.tick(VOICE) == MicTick::Key);
    assert!(keyed, "premise: keyed");
    s.ticks(on, VOICE);
    s
}

/// ⛔ The gap is the modem's silence, not the radio's slow answer to the key: the tick that keys had
/// asked the modem for nothing while it waited, and the over goes on. A modem that is silent after
/// that ends the over at the gap, and so do one that already owed audio and a microphone that brought
/// nothing.
#[test]
fn the_wait_of_the_tick_that_keys_is_no_silence_of_the_modem() {
    for stood in [280, 320, 420, 500] {
        let what = format!("{stood} ms");
        let mut s = keyed_and(0);
        s.tick_after(stood, VOICE);
        assert!(s.e.pc_mic_keyed(), "{what}: {:?}", cause(&s.e));
        let air = s.air.len();
        s.ticks(50, VOICE);
        assert!(s.e.pc_mic_keyed(), "{what}: later, {:?}", cause(&s.e));
        let voice = s.air[air..].iter().filter(|x| **x == AIR).count() / 12;
        assert!(voice >= 900, "{what}: {voice} ms of a second");
    }
    // The modem had not answered what it was asked before the key.
    let mut s = keyed_and(0);
    s.mute = true;
    s.says.clear();
    s.e.pc_mic.modem.as_mut().unwrap().owed = 1;
    s.tick_after(320, VOICE);
    assert!(!s.e.pc_mic_keyed(), "a silent modem");
    // A microphone that brought nothing meanwhile.
    let mut s = keyed_and(0);
    s.says.clear();
    let modem = s.e.pc_mic.modem.as_mut().unwrap();
    (modem.owed, modem.speech) = (0, vec![]);
    s.t += ms(320);
    s.e.freedv_speech();
    s.e.freedv_key_waited(s.t);
    s.e.poll_pc_mic(s.t, 20.0, 1);
    assert!(!s.e.pc_mic_keyed(), "a silent microphone");
}

/// ⛔ Plain voice gets no such allowance: a key as slow, and a microphone that brought nothing meanwhile,
/// is off on the tick that finds it, as without RADEV2. CONTROL: with its audio, it goes on.
#[test]
fn plain_voice_gets_no_allowance_for_the_key() {
    for brought in [false, true] {
        let mut e = station(cat);
        mic_on(&mut e.settings);
        e.build_freedv_transmit_for_test();
        let mut s = Over::on(e);
        s.e.set_ptt(true);
        assert!((0..10).any(|_| s.tick(VOICE) == MicTick::Key), "premise");
        assert_eq!(s.e.freedv_over(), None, "premise: plain voice");
        if brought {
            s.tick_after(320, VOICE);
        } else {
            s.t += ms(320);
            s.e.freedv_key_waited(s.t);
            s.e.poll_pc_mic(s.t, 20.0, 1);
        }
        assert_eq!(s.e.pc_mic_keyed(), brought);
    }
}

/// ⛔ That allowance is given once in an over, for the tick that keyed, and is what that tick lasted:
/// a loop that stands still later, again, or on every tick, moves the limit no further.
#[test]
fn only_the_tick_that_keys_is_allowed_its_wait_and_only_once() {
    // Later in the over: off on the tick that finds it.
    for on in [1, 2, 3, 20, 21] {
        let mut s = keyed_and(on);
        s.all_answered();
        s.tick_after(340, VOICE);
        assert!(!s.e.pc_mic_keyed(), "{on} ticks after the key");
    }
    // At the key and again, right after it or later.
    for between in [0, 1, 5, 20] {
        let mut s = keyed_and(0);
        s.tick_after(320, VOICE);
        s.ticks(between, VOICE);
        assert!(s.e.pc_mic_keyed(), "{between}: premise: the first wait");
        s.all_answered();
        s.tick_after(340, VOICE);
        assert!(!s.e.pc_mic_keyed(), "{between} ticks between two waits");
    }
    // A modem gone silent at the key, and every tick as long as the first: off within the gap and the
    // tick that finds it, and the first tick more only where that one outlasts the gap.
    for each in [20, 60, 100, 150, 200, 280, 320, 400, 800] {
        let mut s = keyed_and(0);
        s.mute = true;
        s.says.clear();
        let key = s.t;
        while s.e.pc_mic_keyed() && s.t < key + ms(20_000) {
            s.tick_after(each, VOICE);
        }
        let off = (s.t - key).as_millis() as u64;
        let first = if each >= FREEDV.gap_ms { each } else { 0 };
        assert!(
            off <= first + FREEDV.gap_ms + each,
            "{each} ms a tick: {off}"
        );
    }
}

/// ⛔ Audio the modem was not asked for goes nowhere: before a press, before any speech, more than it
/// was given, an end signal nobody asked for.
#[test]
fn a_modem_that_says_more_than_it_was_asked_adds_nothing() {
    let burst = |e: &mut Engine, last, t| e.push_freedv_air(vec![0.9; 480], last, t);
    let mut s = Over::on(ready());
    for last in [false, true] {
        burst(&mut s.e, last, s.t);
    }
    assert_eq!(s.tick(0.0), MicTick::Idle);
    s.e.set_ptt(true);
    for _ in 0..20 {
        for last in [false, true] {
            burst(&mut s.e, last, s.t);
        }
        assert_eq!(s.tick(0.0), MicTick::Armed, "no word was spoken");
    }
    s.ticks(20, VOICE);
    assert!(s.e.pc_mic_keyed());
    for _ in 0..50 {
        s.tick(VOICE);
        // The one it owes has been taken by now.
        s.says.clear();
        while s.e.freedv_modem_owes() {
            burst(&mut s.e, false, s.t);
        }
        for last in [false, true] {
            burst(&mut s.e, last, s.t);
        }
    }
    let (sent, given) = (s.air.len(), s.given);
    assert!(sent <= given * 480, "{sent} samples for {given} pieces");
}

/// A muted microphone's zeros key nothing and never reach the modem; under an over they are a pause
/// for 4 seconds, and end it then.
#[test]
fn a_dead_microphone_keys_nothing_and_ends_an_over() {
    let mut s = Over::on(ready());
    s.e.set_ptt(true);
    s.ticks(100, 0.0);
    assert_eq!((s.given, s.e.pc_mic_keyed()), (0, false));
    let mut s = Over::keyed(ready());
    s.ticks(150, 0.0);
    assert!(s.e.pc_mic_keyed(), "a pause of 3 s");
    s.ticks(60, 0.0);
    assert!(!s.e.pc_mic_armed(), "zeros for more than 4 s");
    assert_eq!(cause(&s.e), Some(PcMicCause::NoAudio));
}

/// A new route to the transmitter under the over ends it.
#[test]
fn a_change_of_route_ends_the_over() {
    let mut s = Over::keyed(ready());
    assert_eq!(s.e.poll_pc_mic(s.t, 20.0, 2), MicTick::Idle);
    assert!(s.e.take_pc_mic_abort() && !s.e.pc_mic_armed());
}

/// The radio does not answer yet: the press waits, the modem hears nothing said meanwhile, and the
/// over keys once it answers.
#[test]
fn a_press_waits_for_the_radio() {
    let mut s = Over::on(ready());
    s.e.set_ptt(true);
    s.e.observe_key_waits(true);
    for _ in 0..50 {
        // A sound card gives it in larger blocks, too.
        s.e.push_pc_mic(&[VOICE; SPEECH], s.t);
        s.tick(VOICE);
    }
    assert_eq!((s.given, s.e.pc_mic_keyed()), (0, false));
    s.e.observe_key_waits(false);
    s.ticks(5, VOICE);
    assert!(s.e.pc_mic_keyed());
}

/// Why a press does nothing, on the screen, and that it does nothing.
#[test]
fn a_press_that_cannot_talk_says_why() {
    use FreedvTxRefusal::*;
    type Set = fn(&mut Engine);
    let cases: [(Option<FreedvTxRefusal>, Set); 9] = [
        (None, |_| ()),
        (Some(TxOff), |e| e.set_tx_enabled(false)),
        (Some(Licence), |e| e.set_frequency(7.35, "40m", "LSB")),
        (Some(NoCall), |e| e.settings.mycall.clear()),
        (Some(NoCall), |e| e.settings.mycall = "NOCALL".into()),
        (Some(NotRunning), |e| helper(e, FreedvHelper::Starting)),
        (Some(NotRunning), |e| helper(e, FreedvHelper::Restarting)),
        (Some(NotRunning), |e| helper(e, FreedvHelper::GaveUp)),
        (Some(NoMic), |e| e.settings.pc_mic_device.clear()),
    ];
    for (why, set) in cases {
        let mut e = ready();
        set(&mut e);
        assert_eq!(e.snapshot().freedv_native.unwrap().refusal, why);
        e.set_ptt(true);
        assert_eq!(e.freedv_over().is_some(), why.is_none(), "{why:?}");
        assert_eq!(e.pc_mic_source().is_some(), why.is_none(), "{why:?}");
        assert!(!e.manual_ptt(), "{why:?}");
    }
}

/// ⛔ One owner, and it is the operator's PTT: under the over, and with FreeDV just picked, no program,
/// no message, no picture and no Remote keys. Tune does, between overs.
#[test]
fn nobody_else_keys_in_freedv_and_tune_still_does() {
    for over in [false, true] {
        let mut e = match over {
            true => Over::keyed(ready()).e,
            false => ready(),
        };
        assert!(!e.broker_ptt(true) && !e.manual_ptt(), "a logger");
        assert!(e.send_voice(vec![0.2; 12_000]).is_err(), "the voice keyer");
        assert!(e.sstv_tx_gate().is_err(), "a picture");
        assert!(!e.arm_remote_mic(Instant::now()), "Remote");
        assert!(!e.request_voice_mem(1) || e.take_voice_mem().is_none());
        use tempo_net::tci::server::{KeyKind, Mic};
        assert!(e.tci_key(1, KeyKind::Mic(Mic::Selected), false).is_err());
        assert!(e.tci_key(1, KeyKind::Tci, true).is_err());
        assert_eq!(e.freedv_over().is_some(), over, "none of them is an over");
        if !over {
            e.set_tune(true);
            assert!(e.tuning(), "Tune");
        }
    }
}

/// The radio is in DATA on the upper sideband, on a radio set to plain sideband for data in that, and
/// under the lower of the digital and the phone power limit.
#[test]
fn the_radio_is_in_data_under_the_lower_power_limit() {
    let e = ready();
    assert_eq!(e.rig_mode_effective(), "PKTUSB");
    let e = ready_with(|s| {
        cat(s);
        s.data_modes_plain_ssb = true;
    });
    assert_eq!(e.rig_mode_effective(), "USB");
    type Set = fn(&mut Settings);
    let limits: [(Set, f32); 3] = [
        (
            |s| (s.max_power_phone, s.max_power_digital) = (Some(0.4), Some(0.2)),
            0.2,
        ),
        (
            |s| (s.max_power_phone, s.max_power_digital) = (Some(0.2), Some(0.4)),
            0.2,
        ),
        (|s| s.max_power_digital = Some(0.3), 0.3),
    ];
    for (set, limit) in limits {
        let mut e = ready_with(set);
        e.set_rf_power(1.0);
        assert_eq!(e.rf_power(), Some(limit));
        e.select_freedv(false);
        assert_eq!(e.rig_mode_effective(), "LSB", "the band's own again");
    }
}

/// The callsign under the voice is one, in letters the signal carries.
#[test]
fn only_a_callsign_goes_out_under_the_voice() {
    let mut e = ready();
    for (set, sent) in [
        ("W9XYZ", Some("W9XYZ")),
        (" w9xyz ", Some("W9XYZ")),
        ("KH8/W1AW", Some("KH8/W1AW")),
        ("", None),
        ("???", None),
        ("W9XYZ W1AW", None),
    ] {
        e.settings.mycall = set.into();
        assert_eq!(e.freedv_call().as_deref(), sent, "{set:?}");
    }
}
