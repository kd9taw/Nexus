//! The radio loop's word to the engine that the station is keyed now ([`Engine::loop_keyed`]), on
//! the real `RadioLoop::step`, for every way the loop keys: an FT8 over, Tune, a held PTT, a CW
//! word, and the radio keyed at the radio (its mic, or another client of a Flex), seen by the
//! loop's PTT read.
//!
//! It is what a meter source that streams keyed or not (a Flex's VITA meters) is gated on (#665),
//! so it must rise with the over and fall at the loop's own unkey, the edge at which the loop
//! blanks the transmit meters. The FT8 row is the one [`Engine::on_air`] gets wrong for this: its
//! slot flag stays up to the end of the slot, seconds past the over.
use super::*;
use crate::rig::remote_tests::retuning_peer;
use std::sync::atomic::{AtomicBool, Ordering};

/// A rigctld on 20 m FT8 whose `t` answers 1 while `mic` is set (the radio keyed at the radio), and
/// the loop and engine stepping on it, from an even FT8 boundary 30 s ahead of the real clock.
struct Scene {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    _peer: crate::rig::remote_tests::Peer,
    t: f64,
    t0: f64,
}

impl Scene {
    fn new(mic: &Arc<AtomicBool>) -> Scene {
        let mic2 = Arc::clone(mic);
        let peer = retuning_peer(14_074_000, "PKTUSB", move |line, state| {
            if line == "t" && mic2.load(Ordering::SeqCst) {
                return Some("1\n".to_string());
            }
            (line == "T 1").then(|| {
                state.keyed = true;
                "RPRT 0\n".to_string()
            })
        });
        let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
        {
            let mut e = engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_tier(Tier::Ft8);
            e.set_frequency(14.074, "20m", "USB");
        }
        let rig = Rig::rigctld(&peer.address);
        let t = ((now_unix_ms() + 30_000.0) / 30_000.0).ceil() * 30_000.0;
        Scene {
            state: loop_state_for(&engine),
            engine,
            backend: MockBackend::new(),
            rig,
            _peer: peer,
            t,
            t0: t,
        }
    }

    fn run_to(&mut self, until: f64) {
        step_to(
            &self.engine,
            &mut self.state,
            &mut self.backend,
            &mut self.rig,
            &mut self.t,
            until,
        );
    }

    fn keyed(&self) -> bool {
        self.engine.lock().unwrap().loop_keyed()
    }
}

/// ⭐ AN FT8 OVER: the word rises with the over and falls at the loop's unkey, while the slot flag
/// [`Engine::on_air`] reads is still up for the rest of the slot.
#[test]
fn the_loops_keyed_word_falls_at_the_end_of_an_ft8_over_not_at_the_end_of_its_slot() {
    let mic = Arc::new(AtomicBool::new(false));
    let mut s = Scene::new(&mic);
    assert!(!s.keyed(), "idle: not keyed");
    {
        let mut e = s.engine.lock().unwrap();
        e.broadcast("CQ KD9TAW EN52");
        let _ = e.take_immediate_tx();
    }
    s.run_to(s.t0 + 5_000.0);
    assert!(s.state.tx_until_ms.is_some(), "premise: the over is on");
    assert!(s.keyed(), "keyed for the over");
    s.run_to(s.t0 + 14_300.0);
    assert!(
        s.state.tx_until_ms.is_none(),
        "premise: the loop has ended the over"
    );
    assert!(
        s.engine.lock().unwrap().on_air(),
        "premise: the slot flag is still up for the rest of the slot"
    );
    assert!(!s.keyed(), "the word falls with the loop's unkey");
}

/// Tune, a held PTT (Phone, the Remote microphone and the computer's microphone hold the key the
/// same way), a CW word, and the radio keyed at the radio: each raises the word while it keys and
/// drops it when it ends.
#[test]
fn the_loops_keyed_word_follows_tune_ptt_cw_and_the_radio_keyed_at_the_radio() {
    // Tune.
    let mic = Arc::new(AtomicBool::new(false));
    let mut s = Scene::new(&mic);
    {
        let mut e = s.engine.lock().unwrap();
        e.set_tx_enabled(true);
        e.set_tune(true);
    }
    s.run_to(s.t0 + 400.0);
    assert!(s.state.tuning_keyed, "premise: the tune is keyed");
    assert!(s.keyed(), "Tune: keyed");
    s.engine.lock().unwrap().set_tune(false);
    s.run_to(s.t0 + 800.0);
    assert!(!s.state.tuning_keyed, "premise: the tune has ended");
    assert!(!s.keyed(), "Tune: the word falls with it");

    // A held PTT.
    let mut s = Scene::new(&mic);
    {
        let mut e = s.engine.lock().unwrap();
        e.set_tx_enabled(true);
        e.set_ptt(true);
    }
    s.run_to(s.t0 + 400.0);
    assert!(s.state.manual_ptt_applied, "premise: PTT held");
    assert!(s.keyed(), "PTT: keyed");
    s.engine.lock().unwrap().set_ptt(false);
    s.run_to(s.t0 + 800.0);
    assert!(!s.state.manual_ptt_applied, "premise: PTT released");
    assert!(!s.keyed(), "PTT: the word falls with it");

    // A CW word the rig is sending: the loop's own window for it.
    let mut s = Scene::new(&mic);
    s.run_to(s.t0 + 100.0);
    s.state.cw_keying_until = s.t + 300.0;
    s.run_to(s.t0 + 200.0);
    assert!(s.keyed(), "CW: keyed while the word is on the air");
    s.run_to(s.t0 + 600.0);
    assert!(!s.keyed(), "CW: the word falls at the word's end");

    // The radio keyed at the radio, seen by the loop's PTT read.
    let mut s = Scene::new(&mic);
    mic.store(true, Ordering::SeqCst);
    s.run_to(s.t0 + 2_400.0);
    assert!(
        s.state.rig_keyed && s.state.tx_until_ms.is_none(),
        "premise: the loop sees the radio keyed, and holds nothing itself"
    );
    assert!(s.keyed(), "keyed at the radio: keyed");
    mic.store(false, Ordering::SeqCst);
    s.run_to(s.t0 + 4_800.0);
    assert!(!s.state.rig_keyed, "premise: the PTT read says unkeyed");
    assert!(
        !s.keyed(),
        "keyed at the radio: the word falls with the read"
    );
}

/// ⛔ THE LOOP TELLS THE FALL BEFORE IT BLANKS THE METERS, in `RadioLoop::step`'s meter block.
///
/// The Flex meter worker reads [`Engine::loop_keyed`] and hands its frame to
/// [`Engine::observe_rig_tx_meters`] under one engine lock, and the loop takes the lock once to
/// tell the fall ([`Engine::observe_loop_keyed`]) and once more to blank
/// ([`Engine::clear_rig_tx_meters`]). In this order a frame that lands between the two sees the
/// word down and is dropped, and one that lands before the tell folds into the over the blank then
/// closes. The other way round, a resting frame between the blank and the tell still sees the word
/// up and opens a new over of a few milliwatts after the blank, and the next contact logs ~0 W: the
/// bug this word was added to fix.
///
/// The end state of a step is the same in both orders, so no run of the loop between steps can
/// see the difference, and the window is one lock release wide, too narrow for a racing thread to
/// land in on demand. The order is therefore pinned on the step's source, as the monitor's
/// ordering is (`bound_monitor.rs`). The Flex tests in `flexspectrum.rs` prove that a frame after
/// the tell is dropped; this proves the tell comes first.
#[test]
fn the_loop_tells_the_engine_it_is_not_keyed_before_it_blanks_the_transmit_meters() {
    let src = include_str!("../../service.rs");
    let start = src
        .find("\n    fn step<B: AudioBackend>(")
        .expect("RadioLoop::step");
    let step = &src[start..];
    let step = &step[..step.find("\n    }\n").expect("the end of RadioLoop::step")];
    let (tell, blank) = (".observe_loop_keyed(", ".clear_rig_tx_meters()");
    for needle in [tell, blank] {
        assert_eq!(
            step.matches(needle).count(),
            1,
            "RadioLoop::step calls {needle} once; a second call needs its own place in the order"
        );
    }
    assert!(
        step.find(tell) < step.find(blank),
        "the loop must tell the engine the station is no longer keyed BEFORE it blanks the \
         transmit meters: a Flex frame read between the blank and the tell would start a new \
         over of the resting meter, and the contact would log ~0 W"
    );
}
