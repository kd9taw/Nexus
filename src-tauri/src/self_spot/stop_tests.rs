//! ⛔ STOP TX NEVER WAITS FOR A SPOT TO BE POSTED.
//!
//! A press of Spot me holds the gate for as long as pota.app takes to answer, 15 s a park at the
//! worst, and Stop TX and the radio loop's unkey need the Engine lock. So nothing may wait for the
//! gate with the Engine lock in hand. Here a spot hangs on a stand-in server on this computer that
//! takes the request and never answers; the operator goes on, and presses Stop TX.

use super::*;
use crate::command_dispatch::{tauri_runner, Runner};
use crate::{engine_lock, SharedEngine};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::mpsc::{channel, Receiver};
use std::sync::Arc;

/// Far longer than Stop TX takes with nothing in its way.
const LONG: Duration = Duration::from_secs(5);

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
            .invoke_handler(tauri::generate_handler![
                crate::halt_tx,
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

    /// Does Stop TX answer while this station's spot hangs, once the operator has done `next`? The
    /// spot is let go afterwards.
    fn stops_while_a_spot_hangs(&self, next: impl FnOnce(&Self)) -> bool {
        let ctx = Context::confirmed(&engine_lock(&self.engine), "US-0001", SPOTTED_HZ, "")
            .expect("the spot is confirmed");
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = server.local_addr().unwrap();
        let posting = std::thread::spawn(move || {
            let hang = |_: &SpotPost| {
                let mut line = TcpStream::connect(at).unwrap();
                line.write_all(b"POST").unwrap();
                let _ = line.read(&mut [0; 1]); // until the server hangs up
                Err("no answer".to_string())
            };
            send_with(&GATE, Instant::now(), &ctx, hang, |_, _, _| Ok(()))
        });
        let (mut request, _) = server.accept().unwrap();
        request.read_exact(&mut [0; 4]).unwrap(); // it is being posted: the gate is held

        next(self);
        std::thread::sleep(Duration::from_millis(300)); // `next` is at work, or waits
        let stop = self.press("halt_tx", json!({}));
        let stopped = stop.recv_timeout(LONG).is_ok_and(|answer| answer.is_ok());
        assert!(!posting.is_finished(), "premise: the spot still hangs");
        request.shutdown(Shutdown::Both).unwrap();
        posting.join().unwrap();
        stopped
    }
}

#[test]
fn stop_tx_does_not_wait_for_a_hanging_spot_when_the_activation_is_ended() {
    let shack = Shack::activating();
    let engine = shack.engine.clone();
    assert!(
        shack.stops_while_a_spot_hangs(|_| {
            std::thread::spawn(move || crate::clear_activation_on(&engine, None));
        }),
        "Stop TX waited for pota.app to answer"
    );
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
