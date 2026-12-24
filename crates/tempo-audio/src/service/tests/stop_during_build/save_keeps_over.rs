//! A settings save on the real loop: one that does not affect transmitting leaves a waiting Tempo
//! message and an over being built alone; one that does drops them, as every save used to. The
//! rule itself, setting by setting, is the engine's (`engine/settings_save.rs`).

use super::*;
use tempo_app::settings::Settings;

type Change = fn(&mut Settings);
const UNITS: Change = |s| s.units = "metric".into();
const WATCHDOG: Change = |s| s.tx_watchdog_min += 1;

fn save(engine: &Arc<Mutex<Engine>>, change: Change) {
    let mut e = engine.lock().unwrap();
    let mut s = e.settings().clone();
    change(&mut s);
    e.apply_settings(s);
}

/// PROMISE: a Tempo message waiting for its slot goes out after a save that does not affect
/// transmitting, on both tiers; ⛔ after one that does it never keys.
#[test]
fn a_waiting_tempo_message_goes_out_unless_the_save_affects_transmitting() {
    for tier in [Tier::TempoFast, Tier::TempoDeep] {
        for (change, keyed) in [(UNITS, 1), (WATCHDOG, 0)] {
            let mut s = Scene::new(tier);
            let t0 = s.t0;
            s.ask_for_an_over(false);
            save(&s.engine, change);
            s.run_to(t0 + 200.0);
            assert_eq!(s.sent("T 1"), keyed, "{tier:?}");
        }
    }
}

/// PROMISE: the parts of a Tempo message still to go are sent after such a save; ⛔ after one that
/// affects transmitting nothing more is.
#[test]
fn the_rest_of_a_tempo_message_goes_out_unless_the_save_affects_transmitting() {
    let overs = |change: Option<Change>| {
        let mut s = Scene::new(Tier::TempoFast);
        let (t0, period) = (s.t0, s.period_ms());
        {
            let mut e = s.engine.lock().unwrap();
            e.broadcast("ONE LONG LINE TO ALL OF YOU THAT TAKES A GOOD MANY PARTS TO SEND");
            let _ = e.take_immediate_tx();
        }
        s.run_to(t0 + 200.0);
        assert_eq!(s.sent("T 1"), 1, "premise: the first part went out");
        if let Some(change) = change {
            save(&s.engine, change);
        }
        s.run_to(t0 + 16.0 * period);
        s.sent("T 1")
    };
    let whole = overs(None);
    assert!(
        whole > 2,
        "premise: a message of several parts, not {whole}"
    );
    assert_eq!(overs(Some(UNITS)), whole);
    assert_eq!(overs(Some(WATCHDOG)), 1);
}

/// The over a busy decoder's boundary builds, with the engine let go of, and `change` saved while
/// it builds: how many times it keyed. `None` when this computer took more than half the slot to
/// build it: the build waits for the modem, which every other test's decode takes too, and an over
/// whose slot is gone is refused at its commit whatever was saved, so such a run says nothing.
fn keyed_after_a_save_during_the_build(change: Change) -> Option<usize> {
    let mut s = Scene::new(Tier::Ft8);
    let _held = ft_midover::HeldWorker::install(&mut s.state);
    to_the_busy_boundary(&mut s, false);
    let engine = s.engine.clone();
    let (holding, held) = std::sync::mpsc::channel();
    let holder = std::thread::spawn(move || {
        let modem = loop {
            match tempo_core::modes::Ft8A7ResetGuard::try_acquire() {
                Some(modem) => break modem,
                None => std::thread::sleep(Duration::from_millis(10)),
            }
        };
        holding.send(()).unwrap();
        // The loop holds the engine from its look at the decoder until the over is planned, so an
        // engine that says it transmits, and can be had, is one let go of for the build; and the
        // build waits for the modem held here.
        let give_up = std::time::Instant::now() + Duration::from_secs(20);
        let mut building = false;
        while !building && std::time::Instant::now() < give_up {
            building = engine.lock().unwrap().snapshot().radio.transmitting;
            if building {
                save(&engine, change);
            } else {
                std::thread::sleep(Duration::from_millis(5));
            }
        }
        drop(modem);
        building
    });
    held.recv().unwrap();
    let boundary = s.t;
    s.run_to(boundary);
    let late_ms = now_unix_ms() - boundary;
    let saved = holder.join().unwrap();
    if late_ms > s.period_ms() / 2.0 {
        return None;
    }
    assert!(saved, "premise: the save landed during the build");
    assert_eq!(s.state.dropped_decodes, 1, "premise: the decoder was busy");
    s.run_to(s.t + 200.0);
    Some(s.sent("T 1"))
}

/// PROMISE: an over the busy decoder's boundary is building, with the engine let go of, keys after
/// a save that lands during the build and does not affect transmitting; ⛔ after one that does it
/// is refused at its commit.
#[test]
fn an_over_being_built_keys_unless_the_save_affects_transmitting() {
    let _one = crate::one_modem_holder();
    for (change, keyed) in [(UNITS, 1), (WATCHDOG, 0)] {
        let sent = (0..10)
            .find_map(|_| keyed_after_a_save_during_the_build(change))
            .expect("premise: one build in ten is done within half a slot");
        assert_eq!(sent, keyed);
    }
}
