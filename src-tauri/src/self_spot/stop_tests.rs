//! ⛔ STOP TX NEVER WAITS FOR A SPOT TO BE POSTED.
//!
//! A press of Spot me holds the gate for as long as pota.app takes to answer, 15 s a park at the
//! worst, and Stop TX and the radio loop's unkey need the Engine lock. So nothing may wait for the
//! gate with the Engine lock in hand, nor on one of the app's own worker threads: Stop TX runs on one
//! too, and there are only as many as the computer has processor threads. Here a spot hangs on a
//! stand-in server on this computer that takes the request and never answers; the operator goes on,
//! and presses Stop TX.

use super::*;
use crate::command_dispatch::{tauri_runner, Runner};
use crate::osn::off_means_off::in_a_child;
use crate::{engine_lock, SharedEngine};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::mpsc::{channel, Receiver};
use std::sync::Arc;

/// Far longer than Stop TX takes with nothing in its way, however busy this computer is. Only a
/// failing test waits for it.
const LONG: Duration = Duration::from_secs(30);

const SPOTTED_HZ: u64 = 14_285_000;

struct Shack {
    engine: SharedEngine,
    runner: Runner,
    _app: tauri::App<tauri::test::MockRuntime>,
}

impl Shack {
    /// A station on 20 m phone, activating US-0001.
    fn activating() -> Self {
        let mut e = Engine::new("W9XYZ", "EN52", 0);
        e.set_operating_mode("phone", false);
        e.set_frequency(SPOTTED_HZ as f64 / 1e6, "20m", "USB");
        e.set_activation("POTA", "US-0001", Vec::new()).unwrap();
        let engine: SharedEngine = Arc::new(Mutex::new(e));
        let app = tauri::test::mock_builder()
            .manage(engine.clone())
            .manage(crate::SharedSpots::default())
            .manage(crate::SharedLivePaths::default())
            .manage(crate::SharedRegionPaths(Default::default()))
            .manage(crate::SharedHealth::default())
            .manage(crate::PropCache::default())
            .invoke_handler(tauri::generate_handler![
                crate::halt_tx,
                crate::clear_activation,
                crate::self_spot_activation
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("a mock app");
        tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .expect("a main window");
        let runner = tauri_runner(app.handle().clone());
        Self {
            engine,
            runner,
            _app: app,
        }
    }

    /// The command, as the screen sends it; its answer comes on the channel.
    fn press(&self, cmd: &str, args: Value) -> Receiver<Result<Value, String>> {
        let (answer, answered) = channel();
        (self.runner)(
            cmd.to_string(),
            args,
            Box::new(move |result| {
                let _ = answer.send(result);
            }),
        );
        answered
    }

    /// Presses End, and waits until the activation is over: not for the command's answer.
    fn end(&self) -> Receiver<Result<Value, String>> {
        let answered = self.press("clear_activation", json!({}));
        let from = Instant::now();
        while !self
            .engine
            .try_lock()
            .is_ok_and(|e| e.activation().is_none())
        {
            assert!(from.elapsed() < LONG, "the end of the activation waited");
            std::thread::sleep(Duration::from_millis(5));
        }
        answered
    }

    /// What `meanwhile` finds while this station's spot hangs. The spot is let go afterwards, and
    /// pota.app's answer to it is `answer`.
    fn while_a_spot_hangs<T>(
        &self,
        answer: Result<SpotAnswer, String>,
        meanwhile: impl FnOnce(&Self) -> T,
    ) -> T {
        let ctx = Context::confirmed(&engine_lock(&self.engine), "US-0001", SPOTTED_HZ, "")
            .expect("the spot is confirmed");
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = server.local_addr().unwrap();
        let posting = std::thread::spawn(move || {
            let hang = |_: &SpotPost| {
                let mut line = TcpStream::connect(at).unwrap();
                line.write_all(b"POST").unwrap();
                let _ = line.read(&mut [0; 1]); // until the server hangs up
                answer.clone()
            };
            send_with(&GATE, Instant::now(), &ctx, hang, |_, _, _| {
                Err("no cluster".to_string())
            })
        });
        let (mut request, _) = server.accept().unwrap();
        request.read_exact(&mut [0; 4]).unwrap(); // it is being posted: the gate is held

        let found = meanwhile(self);
        assert!(!posting.is_finished(), "premise: the spot still hangs");
        request.shutdown(Shutdown::Both).unwrap();
        posting.join().unwrap();
        found
    }

    /// Does Stop TX answer while this station's spot hangs, once the operator has done `next`?
    fn stops_while_a_spot_hangs(&self, next: impl FnOnce(&Self)) -> bool {
        self.while_a_spot_hangs(Err("no answer".to_string()), |shack| {
            next(shack);
            std::thread::sleep(Duration::from_millis(300)); // `next` is at work, or waits
            shack.stop_tx_answers()
        })
    }

    fn stop_tx_answers(&self) -> bool {
        let stop = self.press("halt_tx", json!({}));
        stop.recv_timeout(LONG).is_ok_and(|answer| answer.is_ok())
    }
}

#[test]
fn stop_tx_does_not_wait_for_a_hanging_spot_when_the_activation_is_ended() {
    assert!(
        Shack::activating().stops_while_a_spot_hangs(|shack| {
            shack.press("clear_activation", json!({}));
        }),
        "Stop TX waited for pota.app to answer"
    );
}

/// ⛔ The app has two worker threads on a computer with two processor threads, and Stop TX needs one.
/// The spot hangs, the operator ends the activation, starts the next park and ends that too: neither
/// end may keep a worker while the spot hangs, so both are answered, and Stop TX is.
#[test]
fn stop_tx_does_not_wait_behind_two_ended_activations_on_two_processor_threads() {
    // How many workers the app has is settled once in a process.
    if in_a_child(
        "self_spot::stop_tests::\
         stop_tx_does_not_wait_behind_two_ended_activations_on_two_processor_threads",
    ) {
        return;
    }
    let two = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    tauri::async_runtime::set(two.handle().clone());
    Shack::activating().while_a_spot_hangs(Err("no answer".to_string()), |shack| {
        let first = shack.end();
        engine_lock(&shack.engine)
            .set_activation("POTA", "US-0002", Vec::new())
            .unwrap();
        let second = shack.end();
        assert!(
            shack.stop_tx_answers(),
            "Stop TX waited for pota.app to answer"
        );
        for end in [first, second] {
            end.recv_timeout(LONG)
                .expect("the end waited for pota.app to answer")
                .expect("the activation is ended");
        }
    });
}

/// The end does not wait for the hanging spot, and settles all the same whose spot it is: a QRT
/// pressed before the end still goes, however late its turn comes, and one of the same park started
/// again does not, though pota.app took the spot only after the end.
#[test]
fn a_spot_taken_after_its_activation_ended_is_that_activations_alone() {
    // The gate is the process's own, and other tests spot on it and end activations.
    if in_a_child(
        "self_spot::stop_tests::a_spot_taken_after_its_activation_ended_is_that_activations_alone",
    ) {
        return;
    }
    let shack = Shack::activating();
    // The QRT as the command confirms it, the dial moved off the spot.
    let qrt = || {
        let mut e = engine_lock(&shack.engine);
        e.set_frequency(14.250, "20m", "USB");
        let ctx = Context::confirmed(&e, "US-0001", SPOTTED_HZ, QRT).unwrap();
        e.set_frequency(SPOTTED_HZ as f64 / 1e6, "20m", "USB");
        ctx
    };
    let before = qrt(); // not while the spot hangs: a confirm that waits would never let it go
    shack.while_a_spot_hangs(Ok(SpotAnswer::Posted), |shack| {
        shack.end();
    });
    engine_lock(&shack.engine)
        .set_activation("POTA", "US-0001", Vec::new())
        .unwrap();
    assert!(send(&before).is_ok(), "pressed before the end: it goes");
    assert_eq!(send(&qrt()), Err(Refusal::Moved), "a new activation");
}

#[test]
fn stop_tx_does_not_wait_for_a_hanging_spot_when_its_qrt_is_sent_after_a_qsy() {
    let shack = Shack::activating();
    assert!(
        shack.stops_while_a_spot_hangs(|shack| {
            engine_lock(&shack.engine).set_frequency(14.250, "20m", "USB");
            shack.press(
                "self_spot_activation",
                json!({"reference": "US-0001", "dialHz": SPOTTED_HZ, "comment": "QRT"}),
            );
        }),
        "Stop TX waited for pota.app to answer"
    );
}

/// CONTROL: with nothing pressed in between, the hanging spot itself holds nobody up.
#[test]
fn a_hanging_spot_alone_does_not_hold_up_stop_tx() {
    assert!(Shack::activating().stops_while_a_spot_hangs(|_| ()));
}

/// The look-up that waits is still made, after the lock: a QRT off the dial where this activation has
/// no spot is refused, with nothing posted. (Where one stands it goes: `a_qrt_goes_on_the_frequency_last_spotted_…`.)
#[test]
fn a_qrt_off_the_dial_where_no_spot_stands_is_refused_by_the_command() {
    let shack = Shack::activating();
    // A park no other test spots: the gate is the process's own.
    engine_lock(&shack.engine)
        .set_activation("POTA", "US-9876", Vec::new())
        .unwrap();
    let qrt = |hz: u64| {
        let args = json!({"reference": "US-9876", "dialHz": hz, "comment": "QRT"});
        shack
            .press("self_spot_activation", args)
            .recv_timeout(Duration::from_secs(60)) // the tests above hold the gate
            .expect("answered")
    };
    assert_eq!(qrt(SPOTTED_HZ + 10_000), Err("contextChanged".to_string()));
    assert!(qrt(SPOTTED_HZ).is_ok(), "CONTROL: on the dial it is sent");
}
