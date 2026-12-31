//! ⛔ A CW WORD THE RADIO'S OWN KEYER REFUSES OVER HAMLIB ENDS ITS MESSAGE, AND SAYS WHY (#802).
//! One answer from an Icom held up for more than a second (a program that shares the radio over a
//! network) made Hamlib ask again, take the late answer for the next question's, and stay one
//! answer behind from then on: it read a wrong mode, refused every word after it ("RPRT -1", "not
//! in CW/CWR mode", rigctld 4.7.1 with a pretend IC-7300), and Nexus sent the rest of the message
//! into it word by word. Each test runs the real `RadioLoop::step` against a stand-in rigctld.

use super::cw_stop::{cw_engine, lines_since, logging_rigctld};
use super::*;

/// What the stand-in answers `b` from the second word on, and what it then says to `l KEYSPD`
/// (one answer behind, it refuses even that) and `m`.
type Says = (&'static str, &'static str, &'static str);
const BEHIND: Says = ("RPRT -1\n", "RPRT -9\n", "PKTUSB\n2400\n");
const IN_USB: Says = ("RPRT -1\n", "20\n", "USB\n2400\n");

struct Scene {
    engine: Arc<Mutex<Engine>>,
    log: Arc<Mutex<Vec<String>>>,
    rig: Rig,
    state: RadioLoop,
    /// How often the loop opened CAT again, and the healthy stand-in it then got.
    opens: usize,
    fresh: (String, Arc<Mutex<Vec<String>>>),
}

fn a_rigctld_of_ours() -> CatDaemon {
    let alive = tempo_core::process::command("sleep")
        .arg("300")
        .spawn()
        .unwrap();
    CatDaemon::Spawned(crate::rigctld_proc::RigctldProc::from_child_for_test(alive))
}

/// An IC-7300 on the CAT keyer with "TEST DE KD9TAW" queued; its first word is taken.
fn scene((b, keyspd, mode): Says, ours: bool) -> Scene {
    let engine = cw_engine(3073, "cat", |_| {});
    let behind = std::sync::atomic::AtomicBool::new(false);
    let (addr, log) = logging_rigctld(move |l| {
        use std::sync::atomic::Ordering::Relaxed;
        if l.starts_with("b ") && l != "b TEST" {
            behind.store(true, Relaxed);
            return Some(b.to_string());
        }
        match l {
            "l KEYSPD" => Some(keyspd.to_string()),
            "m" if behind.load(Relaxed) => Some(mode.to_string()),
            _ => None,
        }
    });
    let mut state = loop_state_for(&engine);
    state.rigctld_proc = ours.then(a_rigctld_of_ours);
    Scene {
        engine,
        log,
        rig: Rig::rigctld(&addr),
        state,
        opens: 0,
        fresh: logging_rigctld(|_| None),
    }
}

impl Scene {
    fn tick(&mut self, t: f64) {
        let (opens, fresh) = (&mut self.opens, self.fresh.0.clone());
        let mut reopen = |_: &Transport, _: bool| -> RigOpen {
            *opens += 1;
            let up = CatProbe::status(Some(true), "");
            (Rig::rigctld(&fresh), Some(a_rigctld_of_ours()), up)
        };
        self.state
            .step(
                &self.engine,
                &mut MockBackend::new(),
                &mut self.rig,
                &no_sinks(),
                t,
                &mut mock_reopen_audio(),
                &mut reopen,
                &mut StationSinks::new(),
            )
            .unwrap();
    }

    /// Ticks 20 ms apart, `from` to `to`.
    fn run(&mut self, from: f64, to: f64) {
        let mut t = from;
        while t < to {
            self.tick(t);
            t += 20.0;
        }
    }

    fn said(&self) -> String {
        let said = self.engine.lock().unwrap().cw_keyer_error();
        said.unwrap_or_default()
    }
}

fn keyed(log: &Mutex<Vec<String>>) -> Vec<String> {
    let mut lines = lines_since(log, 0);
    lines.retain(|l| l.starts_with("b "));
    lines
}

/// Hamlib one answer behind: the refused word is asked for once and never again, the rest of the
/// message goes with it, CAT is opened again once, transmit stays on, and the next message keys
/// whole. The CW screen names the late answers, not another keyer.
#[test]
fn hamlib_out_of_step_drops_the_message_opens_cat_again_and_the_next_one_keys() {
    let mut s = scene(BEHIND, true);
    s.engine.lock().unwrap().set_tx_enabled(true);
    s.run(100.0, 20_000.0);
    assert_eq!(keyed(&s.log), ["b TEST", "b DE"], "once, and nothing after");
    assert_eq!(keyed(&s.fresh.1), [""; 0], "nothing starts by itself");
    assert_eq!(s.opens, 1);
    assert_eq!(s.said(), CW_ANSWERS_LATE);
    assert!(s.engine.lock().unwrap().tx_enabled());
    s.engine.lock().unwrap().send_cw("73 TU");
    s.run(20_000.0, 30_000.0);
    assert_eq!(keyed(&s.fresh.1), ["b 73", "b TU"]);
    assert_eq!((s.opens, s.said()), (1, String::new()));
}

/// CAT is not taken away under the word still going out: the reopening waits for its end.
#[test]
fn the_reopening_waits_for_the_word_on_the_air() {
    let mut s = scene(BEHIND, true);
    s.tick(100.0);
    let ends = s.state.cw_keying_until;
    assert!(ends > 1_000.0, "premise: TEST is on the air");
    // A second message's word is refused while the first word still sounds.
    s.state.cw_busy_until = 0.0;
    s.run(120.0, ends - 20.0);
    assert_eq!((keyed(&s.log).len(), s.opens), (2, 0));
    s.run(ends, ends + 100.0);
    assert_eq!(s.opens, 1);
}

/// Stop TX after the refusal: nothing is sent, before or after CAT is back.
#[test]
fn nothing_is_sent_after_a_stop() {
    let mut s = scene(BEHIND, true);
    s.run(100.0, 100.0 + s.state.cw_busy_until + 20.0);
    while keyed(&s.log).len() < 2 {
        let t = s.state.cw_busy_until + 1.0;
        s.tick(t);
    }
    s.engine.lock().unwrap().halt_tx();
    let t = s.state.cw_keying_until + 1_000.0;
    s.run(t, t + 5_000.0);
    assert_eq!((keyed(&s.log).len(), keyed(&s.fresh.1).len()), (2, 0));
}

/// A radio really not in CW is told as that, by its mode, and CAT stays as it is.
#[test]
fn a_radio_not_in_cw_is_named_by_its_mode() {
    let mut s = scene(IN_USB, true);
    s.run(100.0, 20_000.0);
    assert_eq!(keyed(&s.log), ["b TEST", "b DE"]);
    assert_eq!(s.opens, 0);
    assert_eq!(
        s.said(),
        "The radio is in USB, not in CW, so the rest of the CW message was dropped. Set the \
         radio to CW and send it again."
    );
}

/// A rigctld another program started is not Nexus's to restart: the message ends the same way,
/// and the line says whose it is.
#[test]
fn a_shared_rigctld_is_left_alone_and_named() {
    let mut s = scene(BEHIND, false);
    s.run(100.0, 20_000.0);
    assert_eq!((keyed(&s.log).len(), s.opens), (2, 0));
    assert_eq!(s.said(), CW_ANSWERS_LATE_SHARED);
}

/// Every other answer is as it was: a keyer Hamlib does not have (`RPRT -11`) is named and the
/// words after it are tried, and a message the radio takes is asked nothing more.
#[test]
fn other_refusals_and_taken_words_are_as_before() {
    let mut s = scene(("RPRT -11\n", "RPRT -9\n", "CW\n500\n"), true);
    s.run(100.0, 20_000.0);
    assert_eq!(keyed(&s.log), ["b TEST", "b DE", "b KD9TAW"]);
    assert!(s.said().contains("RPRT -11"), "{}", s.said());
    // Nexus's own CI-V daemon answers `RPRT -1` for an acknowledgment that came late too, so its
    // word may be on the air: as before, never taken for one that did not leave.
    let mut native = scene(BEHIND, true);
    let (radio, _push) = crate::civ::engine::tests_support::FakeRadio::new(0x94);
    let civ = crate::civ::broker::CivDaemon::start_with_io(Box::new(radio), 0x94, 0, 1, None);
    native.state.rigctld_proc = Some(CatDaemon::Native(civ.unwrap()));
    native.run(100.0, 20_000.0);
    assert_eq!(keyed(&native.log), ["b TEST", "b DE", "b KD9TAW"]);
    assert!(native.said().contains("RPRT -1"), "{}", native.said());
    let mut taken = scene(("RPRT 0\n", "RPRT -9\n", "CW\n500\n"), true);
    taken.run(100.0, 20_000.0);
    assert_eq!(keyed(&taken.log).len(), 3);
    for scene in [&s, &native, &taken] {
        assert_eq!(scene.opens, 0);
        assert!(!lines_since(&scene.log, 0).contains(&"l KEYSPD".to_string()));
    }
}

/// The restart belongs to the rigctld it was asked for: another radio taken over keeps its own.
#[test]
fn another_radio_is_not_restarted_for_the_last_one() {
    let mut s = scene(BEHIND, true);
    s.state.cat_out_of_step = true;
    s.state.reset_for_handoff();
    assert!(!s.state.cat_out_of_step);
}

/// "TEST DE KD9TAW" in split (receive 7.030, transmit 7.032) on a radio that reports its transmit
/// frequency from the first word on, as an Icom does while it sends, and answers `t` with `ptt`.
fn split_scene(ptt: &Arc<Mutex<&'static str>>) -> Scene {
    let mut s = scene(BEHIND, true);
    let (sending, ptt) = (std::sync::atomic::AtomicBool::new(false), Arc::clone(ptt));
    let (addr, log) = logging_rigctld(move |l| {
        use std::sync::atomic::Ordering::Relaxed;
        if l.starts_with("b ") {
            sending.store(true, Relaxed);
            return (l != "b TEST").then(|| BEHIND.0.to_string());
        }
        match l {
            "l KEYSPD" => Some(BEHIND.1.to_string()),
            "f" if sending.load(Relaxed) => Some("7032000\n".to_string()),
            "t" => Some(ptt.lock().unwrap().to_string()),
            _ => None,
        }
    });
    (s.rig, s.log) = (Rig::rigctld(&addr), log);
    let mut e = s.engine.lock().unwrap();
    e.request_operator_split(Some(7.032)).unwrap();
    drop(e);
    s
}

/// Ticks until the second word is refused; the time of the next tick.
fn until_refused(s: &mut Scene) -> f64 {
    let mut t = 100.0;
    while keyed(&s.log).len() < 2 {
        s.tick(t);
        t += 20.0;
        assert!(t < 60_000.0, "premise: the second word is asked for");
    }
    assert!(s.state.cat_out_of_step, "premise: Hamlib is out of step");
    t
}

fn guessed_keyed(s: &Scene) -> bool {
    s.engine.lock().unwrap().split_inferred_keyed()
}

/// ⛔ With SPLIT on, the key guessed from the transmit frequency does not hold the restart: a Hamlib
/// out of step may never give the clean "PTT off" that ends the guess.
#[test]
fn a_key_guessed_from_the_split_does_not_hold_the_restart() {
    let mut s = split_scene(&Arc::new(Mutex::new("RPRT -9\n")));
    let t = until_refused(&mut s);
    // Read once more, as the dial poll does while Hamlib is out of step.
    s.engine.lock().unwrap().observe_rig_freq(7_032_000);
    assert!(guessed_keyed(&s), "premise: taken as keyed");
    s.run(t, t + 100.0);
    assert_eq!(s.opens, 1);
    s.engine.lock().unwrap().send_cw("73 TU");
    s.run(t + 6_000.0, t + 16_000.0);
    assert_eq!(keyed(&s.fresh.1), ["b 73", "b TU"]);
    assert_eq!(s.opens, 1);
}

/// ⛔ …but a key the radio itself reports does, for as long as it reports it.
#[test]
fn a_key_the_radio_reports_holds_the_restart_in_split() {
    let ptt = Arc::new(Mutex::new("RPRT -9\n"));
    let mut s = split_scene(&ptt);
    let t = until_refused(&mut s);
    *ptt.lock().unwrap() = "1\n";
    s.state.rig_keyed = true;
    s.engine.lock().unwrap().observe_rig_ptt(true);
    s.run(t, t + 5_000.0);
    assert_eq!(s.opens, 0, "the radio says it is transmitting");
    *ptt.lock().unwrap() = "0\n";
    s.run(t + 5_000.0, t + 7_000.0);
    assert_eq!(s.opens, 1);
}

/// ⛔ …and so does every key of Nexus's, and the radio's own, with the guess standing beside it.
#[test]
fn every_real_key_holds_the_restart_beside_a_guessed_one() {
    for what in ["mic", "tune", "ptt", "over", "word"] {
        let mut s = scene(BEHIND, true);
        let now = until_refused(&mut s) + 60_000.0;
        let want = s.state.applied.clone();
        let mut set = |on: bool| {
            match what {
                "mic" => s.state.rig_keyed = on,
                "tune" => s.state.tuning_keyed = on,
                "ptt" => s.state.manual_ptt_applied = on,
                "over" => s.state.tx_until_ms = on.then_some(1e9),
                _ => s.state.cw_keying_until = if on { 1e9 } else { 0.0 },
            }
            s.state.split_inferred_keyed = true;
            s.state.sat_inferred_keyed = true;
            s.state.cat_rebuild_due(&want, now, true)
        };
        assert!(!set(true), "{what}");
        assert!(set(false), "{what}");
    }
}

/// ⛔ The guess still holds back what it held back before: a transmit frequency picked while the last
/// word sounds is not written to the radio sending in split, and goes out once CAT is back.
#[test]
fn a_split_picked_under_the_word_on_the_air_waits_for_the_restart() {
    let mut s = split_scene(&Arc::new(Mutex::new("RPRT -9\n")));
    s.run(100.0, 400.0);
    let ends = s.state.cw_keying_until;
    assert!(ends > 1_000.0, "premise: TEST is on the air");
    // A second message's word is refused while the first word still sounds.
    s.state.cw_busy_until = 0.0;
    s.tick(400.0);
    assert!(s.state.cat_out_of_step, "premise: Hamlib is out of step");
    s.engine.lock().unwrap().observe_rig_freq(7_032_000);
    s.run(420.0, 480.0);
    let before = lines_since(&s.log, 0).len();
    let picked = s.engine.lock().unwrap().request_operator_split(Some(7.033));
    picked.unwrap();
    s.run(480.0, ends - 20.0);
    let writes = |log: &Mutex<Vec<String>>, from: usize| {
        let mut lines = lines_since(log, from);
        lines.retain(|l| ["F ", "S ", "I ", "M "].iter().any(|w| l.starts_with(w)));
        lines
    };
    assert_eq!((writes(&s.log, before), s.opens), (vec![], 0));
    s.run(ends, ends + 3_000.0);
    assert_eq!(s.opens, 1);
    let after = writes(&s.fresh.1, 0);
    assert!(after.contains(&"I 7033000".to_string()), "{after:?}");
}

/// ⛔ Hamlib takes the late answer to another level for the keyer speed, and then named a mode the
/// radio is not in. Asked for the signal strength first, it is found out.
#[test]
fn a_late_answer_of_another_level_names_no_wrong_mode() {
    let mut s = scene(BEHIND, true);
    let last = Mutex::new(String::new());
    let (addr, log) = logging_rigctld(move |l| {
        let before = std::mem::replace(&mut *last.lock().unwrap(), l.to_string());
        match l {
            l if l.starts_with("b ") && l != "b TEST" => Some(BEHIND.0.to_string()),
            "l KEYSPD" if before == "l STRENGTH" => Some(BEHIND.1.to_string()),
            "l KEYSPD" => Some("27\n".to_string()),
            "m" => Some("PKTLSB\n2400\n".to_string()),
            _ => None,
        }
    });
    (s.rig, s.log) = (Rig::rigctld(&addr), log);
    s.run(100.0, 20_000.0);
    assert_eq!((s.said(), s.opens), (CW_ANSWERS_LATE.to_string(), 1));
}
