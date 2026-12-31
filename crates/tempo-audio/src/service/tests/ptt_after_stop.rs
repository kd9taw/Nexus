//! ⛔ PTT AND A STOP INSIDE ONE PASS OF THE LOOP. A press a Stop TX or a TX Off overtook on its way
//! to the radio is not sent ([`tempo_app::engine::StopTx::overtook`]). The loop looks at the PTT
//! once a pass, about every 25 ms, so a stop, TX On and a new press can all land before it looks
//! again: PTT reads held both times. The new press keys all the same. The press the stop was meant
//! for never does, and while it is still held the screen says why.
//!
//! A scene counts the stop where the operator's click stands while the loop is busy: the loop takes
//! the press in that pass, and the engine acts on the stop before the next one.

use super::*;
use crate::rig::remote_tests::{retuning_peer, Peer};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

type During = Box<dyn FnOnce() + Send>;

struct Scene {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    _peer: Peer,
    /// Every `T` line the rigctld was sent, in order.
    lines: Arc<Mutex<Vec<String>>>,
    /// The radio refuses the next key, and a TX Off is counted as it does.
    refuse_next: Arc<AtomicBool>,
    /// Done while the next key is on its way to the radio, which then refuses it.
    during_next: Arc<Mutex<Option<During>>>,
    t: f64,
}

impl Scene {
    fn new() -> Scene {
        let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
        {
            let mut e = engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_operating_mode("phone", false);
            e.set_frequency(14.250, "20m", "USB");
            e.set_tx_enabled(true);
        }
        let stop = engine.lock().unwrap().stop_tx_handle();
        let lines = Arc::new(Mutex::new(Vec::new()));
        let refuse_next = Arc::new(AtomicBool::new(false));
        let (heard, refuse) = (lines.clone(), refuse_next.clone());
        let during_next = Arc::new(Mutex::new(None::<During>));
        let during = during_next.clone();
        let peer = retuning_peer(14_250_000, "USB", move |line, radio| {
            if line.starts_with("T ") || line.starts_with("b ") {
                heard.lock().unwrap().push(line.to_string());
            }
            if let Some(act) = (line == "T 1")
                .then(|| during.lock().unwrap().take())
                .flatten()
            {
                act();
                return Some("RPRT -1\n".to_string());
            }
            match line {
                "T 1" if refuse.swap(false, SeqCst) => {
                    stop.press_tx_off();
                    Some("RPRT -1\n".to_string())
                }
                "T 1" => {
                    radio.keyed = true;
                    Some("RPRT 0\n".to_string())
                }
                _ => None,
            }
        });
        let mut s = Scene {
            state: loop_state_for(&engine),
            engine,
            backend: MockBackend::new(),
            rig: Rig::rigctld(&peer.address),
            _peer: peer,
            lines,
            refuse_next,
            during_next,
            t: now_unix_ms() + 1_000.0,
        };
        s.ticks(20);
        s
    }

    fn ticks(&mut self, n: usize) {
        for _ in 0..n {
            let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
            let mut station = StationSinks::new();
            self.state
                .step(
                    &self.engine,
                    &mut self.backend,
                    &mut self.rig,
                    &sinks,
                    self.t,
                    &mut ra,
                    &mut rr,
                    &mut station,
                )
                .unwrap();
            self.t += 20.0;
        }
    }

    fn eng(&self) -> std::sync::MutexGuard<'_, Engine> {
        self.engine.lock().unwrap()
    }

    fn keys(&self) -> usize {
        let lines = self.lines.lock().unwrap();
        lines.iter().filter(|l| *l == "T 1").count()
    }

    fn said(&self) -> Option<String> {
        self.eng().snapshot().radio.audio_error
    }

    /// PTT pressed, and the loop takes it with a stop counted that the engine has not got to.
    fn overtaken(&mut self, stop: fn(&tempo_app::engine::StopTx)) {
        let handle = self.eng().stop_tx_handle();
        self.eng().set_ptt(true);
        stop(&handle);
        self.ticks(1);
        assert_eq!(self.keys(), 0, "premise: the stop kept the key off");
    }
}

type Act = fn(&mut Engine);
type Count = fn(&tempo_app::engine::StopTx);

const STOP: (&str, Count, Act) = ("Stop TX", |s| s.press(), |e| e.halt_tx());
const TX_OFF: (&str, Count, Act) = (
    "TX Off",
    |s| s.press_tx_off(),
    |e| e.set_tx_enabled_by_operator(false),
);

/// ⭐ PTT, a stop, TX On and PTT again, all before the loop looks at the PTT again: the new press
/// keys, once, and stays keyed until it is let go.
#[test]
fn a_new_press_in_the_same_pass_as_the_stop_keys() {
    for (what, count, act) in [STOP, TX_OFF] {
        let mut s = Scene::new();
        s.overtaken(count);
        {
            let mut e = s.eng();
            act(&mut e);
            e.set_ptt(false);
            e.set_tx_enabled_by_operator(true);
            e.set_ptt(true);
        }
        s.ticks(5);
        assert_eq!((s.keys(), s.said()), (1, None), "{what}: the new press");
        assert!(s.rig.keyed, "{what}");
        s.eng().set_ptt(false);
        s.ticks(2);
        assert_eq!(s.lines.lock().unwrap().last().unwrap(), "T 0", "{what}");
        assert!(!s.rig.keyed, "{what}: let go");
    }
}

/// ⛔ Stop TX, TX On and no new press: nothing keys, however long the operator holds the old one.
#[test]
fn a_press_the_stop_was_meant_for_never_keys_after_tx_on() {
    let mut s = Scene::new();
    s.overtaken(STOP.1);
    {
        let mut e = s.eng();
        e.halt_tx();
        e.set_tx_enabled_by_operator(true);
    }
    s.ticks(20);
    assert_eq!((s.keys(), s.said()), (0, None));
}

/// ⛔ A press held through a TX Off that overtook it never keys by itself: not on TX On, at once or
/// a while later, and not once a radio change or a new CAT link has the loop start afresh.
/// (Stop TX drops the press itself, and so does a program's release that halts.) The screen says to press again; the line goes with
/// the press, and a new press keys.
#[test]
fn a_press_still_held_after_its_stop_never_keys_by_itself_and_the_screen_says_so() {
    let (_, count, act) = TX_OFF;
    for wait in [0, 10] {
        for afresh in [false, true] {
            let what = format!("{wait} passes, afresh {afresh}");
            let mut s = Scene::new();
            s.overtaken(count);
            act(&mut s.eng());
            s.ticks(wait);
            s.eng().set_tx_enabled_by_operator(true);
            if afresh {
                s.state.manual_ptt_applied = false; // as `reset_for_handoff` leaves it
            }
            s.ticks(20);
            assert!(s.eng().ptt_dropped(), "{what}: premise: still held");
            assert_eq!(s.keys(), 0, "{what}: the old press keyed by itself");
            assert_eq!(s.said().as_deref(), Some(PTT_STOPPED.1), "{what}");

            s.eng().set_ptt(false);
            s.ticks(2);
            assert_eq!(s.said(), None, "{what}: let go");
            s.eng().set_ptt(true);
            s.ticks(3);
            assert_eq!((s.keys(), s.said()), (1, None), "{what}: a new press");
        }
    }
}

/// ⛔ A key the radio refused is not tried again while it is held, a stop counted during it or not.
#[test]
fn a_refused_key_is_not_tried_again_for_a_stop_that_came_during_it() {
    let mut s = Scene::new();
    s.refuse_next.store(true, SeqCst);
    s.eng().set_ptt(true);
    s.ticks(1);
    assert_eq!(s.keys(), 1, "premise: asked for, and refused");
    {
        let mut e = s.eng();
        e.set_tx_enabled_by_operator(false);
        e.set_tx_enabled_by_operator(true);
    }
    s.ticks(20);
    assert!(s.eng().ptt_dropped(), "premise: still held");
    assert_eq!(s.keys(), 1, "the refused press keyed again by itself");
    assert!(s.said().is_some(), "and nothing said why");
}

/// ⭐ TX OFF DROPS A PRESS THAT IS ON THE AIR, AS STOP TX DOES. TX On, at once or a while later,
/// keys nothing while PTT is still held; the screen says to let go and press again, and the new
/// press keys. A program's key on the CAT port is dropped the same way.
#[test]
fn a_press_on_the_air_at_tx_off_never_comes_back_with_tx_on() {
    let by_hand: fn(&mut Engine, bool) = |e, on| e.set_ptt(on);
    let by_program: fn(&mut Engine, bool) = |e, on| {
        e.broker_ptt(on);
    };
    for (who, ptt) in [("the operator", by_hand), ("a program", by_program)] {
        for wait in [0, 1, 10] {
            let what = format!("{who}, {wait} passes");
            let mut s = Scene::new();
            ptt(&mut s.eng(), true);
            s.ticks(5);
            assert!(s.rig.keyed && s.keys() == 1, "{what}: premise: on the air");
            s.eng().set_tx_enabled_by_operator(false);
            s.ticks(wait);
            assert!(wait == 0 || !s.rig.keyed, "{what}: TX Off left it keyed");
            assert_eq!(s.said(), None, "{what}: TX is off, as asked");
            s.eng().set_tx_enabled_by_operator(true);
            s.ticks(60);
            assert_eq!(s.keys(), 1, "{what}: keyed again by itself");
            assert!(!s.rig.keyed, "{what}: still keyed");
            let line = (who == "the operator").then(|| PTT_STOPPED.1.to_string());
            assert_eq!(s.said(), line, "{what}");

            ptt(&mut s.eng(), false);
            s.ticks(2);
            assert_eq!(s.said(), None, "{what}: let go");
            ptt(&mut s.eng(), true);
            s.ticks(3);
            assert_eq!((s.keys(), s.said()), (2, None), "{what}: a new press");
            assert!(s.rig.keyed, "{what}: a new press");
        }
    }
}

/// ⭐ Tune, a Stop and Tune again before the loop looks: the newer Tune keys, whether it came after
/// the overtaken one was given up or while its key was on the way. Never shown on with no carrier,
/// and never switched off for the older one's sake.
#[test]
fn a_tune_pressed_again_right_after_a_stop_keys() {
    let again = |e: &mut Engine| {
        e.halt_tx();
        e.set_tx_enabled_by_operator(true);
        e.set_tune(true);
    };
    for during_the_key in [false, true] {
        let what = format!("pressed during the first key {during_the_key}");
        let mut s = Scene::new();
        let handle = s.eng().stop_tx_handle();
        s.eng().set_tune(true);
        let overtaken = if during_the_key {
            let engine = s.engine.clone();
            let act: During = Box::new(move || again(&mut engine.lock().unwrap()));
            *s.during_next.lock().unwrap() = Some(act);
            1 // asked for, and refused
        } else {
            handle.press();
            0 // never asked for
        };
        s.ticks(1);
        assert_eq!(s.keys(), overtaken, "{what}: premise");
        if !during_the_key {
            again(&mut s.eng());
        }
        s.ticks(5);
        assert!(s.eng().tuning(), "{what}: the newer Tune was switched off");
        assert_eq!(s.keys(), overtaken + 1, "{what}: the newer Tune's key");
        assert!(s.rig.keyed, "{what}: shown on with no carrier");
        s.ticks(20);
        assert_eq!(s.keys(), overtaken + 1, "{what}: one key");
        s.eng().set_tune(false);
        s.ticks(3);
        assert!(!s.rig.keyed, "{what}: Tune off");
    }
}

/// CONTROL: the Tune a stop overtook, with no newer one, goes off and nothing keys.
#[test]
fn a_tune_a_stop_overtook_goes_off() {
    let mut s = Scene::new();
    let handle = s.eng().stop_tx_handle();
    s.eng().set_tune(true);
    handle.press();
    s.ticks(1);
    s.eng().halt_tx();
    s.ticks(20);
    assert_eq!((s.keys(), s.eng().tuning()), (0, false));
}

/// ⭐ PTT on the air; TX Off, TX On and something new started, all in one pass: what was started goes
/// out. TX Off lets go of the PTT held, and the new over must not key ahead of that release, which
/// would cut it off with nothing said. So must one started in the pass the PTT is simply let go in.
#[test]
fn what_is_started_in_the_pass_the_ptt_is_released_in_keys_after_the_release() {
    type Start = fn(&mut Engine);
    let kinds: [(&str, &str, Start); 9] = [
        ("voice message", "phone", |e| {
            e.send_voice(vec![0.1; 48_000]).expect("taken")
        }),
        ("RTTY", "rtty", |e| {
            e.rtty_send_text("CQ CQ CQ TEST DE KD9TAW").expect("taken")
        }),
        ("continuous RTTY", "rtty", |e| {
            e.set_rtty_latched(true).expect("taken");
            let _ = e.rtty_type("CQ CQ CQ TEST");
        }),
        ("PSK", "keyboard", |e| {
            e.psk_send_text("CQ CQ CQ TEST DE KD9TAW").expect("taken")
        }),
        ("continuous PSK", "keyboard", |e| {
            e.set_psk_latched(true).expect("taken");
            let _ = e.psk_type("CQ CQ CQ TEST");
        }),
        ("soundcard CW", "cw", |e| e.send_cw("TEST TEST")),
        ("CW in the radio's keyer", "cw cat", |e| e.send_cw("TEST")),
        ("Tune", "phone", |e| e.set_tune(true)),
        ("PTT", "phone", |e| e.set_ptt(true)),
    ];
    let mut lost = Vec::new();
    for tx_off in [true, false] {
        for (kind, mode, start) in kinds {
            let mut s = Scene::new();
            {
                let mut e = s.eng();
                match mode {
                    "cw" => e.set_cw_keyer("soundcard", 600.0),
                    "cw cat" => e.set_cw_keyer("cat", 600.0),
                    _ => {}
                }
                e.set_operating_mode(mode.split(' ').next().unwrap(), false);
                match mode {
                    "rtty" => e.set_frequency(14.085, "20m", "USB"),
                    "keyboard" => e.set_frequency(14.070, "20m", "USB"),
                    "phone" => {}
                    _ => e.set_frequency(14.030, "20m", "CW"),
                }
                e.set_tx_enabled(true);
            }
            s.ticks(20);
            s.eng().set_ptt(true);
            s.ticks(10);
            assert_eq!(s.keys(), 1, "{kind}: premise, on the air: {:?}", s.said());
            {
                let mut e = s.eng();
                if tx_off {
                    e.set_tx_enabled_by_operator(false);
                    e.set_tx_enabled_by_operator(true);
                }
                e.set_ptt(false);
                if mode == "rtty" {
                    e.rtty_auto_arm();
                }
                if mode == "keyboard" {
                    e.psk_auto_arm();
                }
                start(&mut e);
            }
            s.ticks(10);
            let lines = s.lines.lock().unwrap().clone();
            let last = lines.last().unwrap();
            // Nothing cuts it: its own key or word is the last thing the radio was told, or the PTT
            // pressed again never let go of.
            if last != "T 1" && !last.starts_with("b ") {
                lost.push((kind, tx_off, lines));
            }
        }
    }
    assert!(lost.is_empty(), "{lost:#?}");
}
