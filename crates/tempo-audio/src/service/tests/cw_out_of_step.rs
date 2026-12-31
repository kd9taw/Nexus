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
