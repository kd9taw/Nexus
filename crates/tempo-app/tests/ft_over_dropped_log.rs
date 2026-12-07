//! An over the station decided to send and then did not key is written to the diagnostic log.
//!
//! The radio loop builds an over with the engine unlocked, and `Engine::commit_tx` refuses it when
//! the engine moved meanwhile: its slot ended, the tier changed, or a transmit gate moved (Stop TX,
//! a QSY). The refusal is right; it used to leave no trace, so an operator whose over never keyed
//! (an FT2 over that waited out a slow decode past its slot) found nothing in the log to say why.
//!
//! A test binary of its own because the log is one per process (`tempo_core::applog::init` is a
//! one-shot): opening it here can reach no other suite.

use tempo_app::dto::Tier;
use tempo_app::engine::Engine;

#[test]
fn an_over_refused_at_its_key_is_logged_once() {
    let path = std::path::Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join(format!("ft-over-dropped-log-{}", std::process::id()))
        .join("nexus-diag.log");
    tempo_core::applog::init(path.clone());
    assert_eq!(
        tempo_core::applog::path(),
        Some(path.as_path()),
        "precondition: the log this test reads is the one the engine writes"
    );

    let cq = || {
        let mut e = Engine::new("KD9TAW", "EN52", 0);
        e.set_tier(Tier::Ft2);
        e.set_tx_enabled(true);
        e.broadcast("CQ KD9TAW EN52");
        let plan = e.plan_tx(0).expect("premise: the CQ is planned for slot 0");
        let wave = plan.waveform.build();
        assert!(!wave.is_empty(), "premise: the CQ builds");
        (e, plan, wave)
    };

    // Its slot ended while it was being built.
    let (mut e, plan, wave) = cq();
    assert!(e.commit_tx(&plan, wave, 1).is_empty(), "premise: refused");
    // Stop TX between the plan and the key.
    let (mut e, plan, wave) = cq();
    e.halt_tx();
    e.set_tx_enabled(true);
    assert!(e.commit_tx(&plan, wave, 0).is_empty(), "premise: refused");
    // The control: the same over, unchanged, keys and is not logged as dropped.
    let (mut e, plan, wave) = cq();
    assert!(!e.commit_tx(&plan, wave, 0).is_empty(), "premise: keyed");

    tempo_core::applog::flush();
    let log = std::fs::read_to_string(&path).expect("the log was written");
    let dropped: Vec<&str> = log
        .lines()
        .filter(|l| l.contains("over for slot") && l.contains("not keyed"))
        .collect();
    assert_eq!(dropped.len(), 2, "one line a dropped over: {log}");
    assert!(
        dropped[0].contains("FT2 over for slot 0 not keyed: its slot ended before it was ready"),
        "the line names the mode, the slot and the reason: {}",
        dropped[0]
    );
    assert!(
        dropped[1].contains("FT2 over for slot 0 not keyed: the transmit settings changed"),
        "{}",
        dropped[1]
    );
}
