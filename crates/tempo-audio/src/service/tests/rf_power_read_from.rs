//! The heavy poll's RF-power reading is stamped with the radio it was READ from, and is not taken
//! at all once another radio is in use.
//!
//! The poll asks the radio this loop is connected to for its level with no engine lock held, and
//! only then takes the lock to hand the reading over. A local radio switch (the operator's pick,
//! on another thread, under the engine lock) can land inside that read: the engine is then on the
//! new radio while the number in hand is the old radio's. The heard record of the Open Spotting
//! Network turns a reading into watts with the ACTIVE radio's rating only while the reading is
//! that radio's, so the stamp must name the radio the poll was sent to, never the radio active
//! when the reading is applied. Driven here through the real `RadioLoop::step` against a mock
//! rigctld that performs the switch while it answers `l RFPOWER`.
use super::*;
use std::sync::atomic::{AtomicBool, Ordering};

/// A rigctld on 14.074 MHz that, the first time it is asked `l RFPOWER`, switches `engine` to
/// `to` (taking the engine lock as the operator's switch does) before it answers 0.5. Every other
/// line gets `RPRT 0`. Returns its address and whether the switch was made inside the read.
fn switching_rigctld(engine: Arc<Mutex<Engine>>, to: u32) -> (String, Arc<AtomicBool>) {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
    let switched = Arc::new(AtomicBool::new(false));
    let switched2 = Arc::clone(&switched);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { break };
            let mut reader = BufReader::new(match stream.try_clone() {
                Ok(r) => r,
                Err(_) => continue,
            });
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let reply = match line.trim() {
                    "f" => "14074000\n",
                    "l RFPOWER" => {
                        if !switched2.load(Ordering::SeqCst) {
                            // The read holds no engine lock; a loop that did would never let
                            // this through, and the premise below says so.
                            let deadline =
                                std::time::Instant::now() + std::time::Duration::from_millis(1500);
                            while std::time::Instant::now() < deadline {
                                if let Ok(mut e) = engine.try_lock() {
                                    e.set_active_radio(to);
                                    switched2
                                        .store(e.settings().active_radio == to, Ordering::SeqCst);
                                    break;
                                }
                                std::thread::sleep(std::time::Duration::from_millis(1));
                            }
                        }
                        "0.500000\n"
                    }
                    _ => "RPRT 0\n",
                };
                if stream.write_all(reply.as_bytes()).is_err() {
                    break;
                }
            }
        }
    });
    (addr, switched)
}

/// ⭐ The old radio's level, read before a switch and in hand after it, is not taken: neither as
/// the new radio's nor as anyone's. CONTROL: with no switch, the reading is stamped with the radio it came from, which is
/// the active one.
#[test]
fn the_polls_power_reading_names_the_radio_it_was_read_from() {
    for switch in [true, false] {
        let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
        let (a, b) = {
            let mut e = engine.lock().unwrap();
            let a = e.settings().active_radio;
            (a, e.add_radio())
        };
        assert_ne!(a, b, "premise: a second radio");
        // With no switch, the mock "switches" to the radio already active: a no-op.
        let to = if switch { b } else { a };
        let (addr, switched) = switching_rigctld(Arc::clone(&engine), to);
        let mut rig = Rig::rigctld(&addr);
        let mut backend = MockBackend::new();
        let mut state = loop_state();
        // The hand-over the loop runs before every step: radio `a`, no switch in flight.
        let pool: MonitorPool = Arc::new(MonitorConnections::new(Vec::new()));
        let pending = AtomicBool::new(false);
        let mut last_active = a;
        handoff_if_switched(
            &engine,
            &pool,
            &mut rig,
            &mut backend,
            &mut state,
            &mut last_active,
            &pending,
        );
        assert_eq!(
            state.handed_over,
            Some(a),
            "premise: the loop is on radio a"
        );
        let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
        let mut station = StationSinks::new();
        let mut t = 0.0;
        for _ in 0..400 {
            t += 50.0;
            state
                .step(
                    &engine,
                    &mut backend,
                    &mut rig,
                    &sinks,
                    t,
                    &mut ra,
                    &mut rr,
                    &mut station,
                )
                .unwrap();
            if engine.lock().unwrap().rig_rf_power_radio().is_some() {
                break;
            }
        }
        let e = engine.lock().unwrap();
        assert!(
            switched.load(Ordering::SeqCst),
            "switch {switch}: premise: the switch landed inside the read (the read holds no engine lock)"
        );
        assert_eq!(
            e.settings().active_radio,
            to,
            "switch {switch}: premise: the active radio"
        );
        assert_eq!(
            e.rig_rf_power_radio(),
            (!switch).then_some(a),
            "switch {switch}: the reading is the radio's the poll asked, or nobody's"
        );
    }
}
