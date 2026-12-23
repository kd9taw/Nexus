//! ⛔ A HUNT THAT STAYS ON THE POTA / SOTA BOARD LEAVES ENABLE TX ALONE (the operator, 2026-12-22).
//!
//! With the board's "Stay on this board" on, HUNT on a phone or CW spot is `work_spot` with `keepTx`:
//! the same Work, but Enable TX stays as it was, off or on. What arms it is the board's Open, which
//! enters the cockpit's section as every cockpit opened from a HUNT does (`set_operating_mode`, no
//! `followFreq`), under the same rule: never behind a stop. Without `keepTx` nothing changed.
//!
//! Every step here goes through the shack's own command runner with the arguments the window sends
//! (`ui/src/App.potaStay.test.tsx` holds the window to them), against the real engine. "Today" is the
//! HUNT with no `keepTx`, followed by the cockpit's own entry, from the same start.

use crate::command_dispatch::{tauri_runner, Runner};
use crate::{engine_lock, SharedEngine, SharedSpots};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tempo_app::engine::Engine;

struct Shack {
    engine: SharedEngine,
    runner: Runner,
    _app: tauri::App<tauri::test::MockRuntime>,
}

/// How the station stands before the HUNT: its section, and Enable TX with what holds it.
const STARTS: [&str; 8] = [
    "FT8, off since launch",
    "FT8, armed",
    "Phone, armed",
    "CW, armed",
    "Phone, Stop TX pressed",
    "FT8, Stop TX pressed",
    "CW, TX Off pressed",
    "Phone, watchdog tripped",
];

impl Shack {
    fn at(start: &str, licence: &str) -> Self {
        let engine: SharedEngine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN52", 0)));
        let spots: SharedSpots = Arc::new(Mutex::new(tempo_net::cluster::SpotBuffer::new(8)));
        let app = tauri::test::mock_builder()
            .manage(engine.clone())
            .manage(spots)
            .invoke_handler(tauri::generate_handler![
                crate::set_frequency,
                crate::set_operating_mode,
                crate::work_spot
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("a mock app");
        tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .expect("a main window");
        let runner = tauri_runner(app.handle().clone());
        {
            let mut e = engine_lock(&engine);
            e.set_license_class(licence);
            e.set_frequency(14.074, "20m", "USB");
            let (section, tx) = start.split_once(", ").expect("section, latch");
            if section != "FT8" {
                e.set_operating_mode(&section.to_lowercase(), false);
            }
            match tx {
                "armed" => e.set_tx_enabled(true),
                "Stop TX pressed" => e.halt_tx(),
                "TX Off pressed" => e.set_tx_enabled_by_operator(false),
                "watchdog tripped" => e.trip_tx_watchdog_for_test(),
                "off since launch" => {}
                other => panic!("no such start: {other}"),
            }
            assert_eq!(e.tx_enabled(), tx == "armed", "premise: {start}");
        }
        Self {
            engine,
            runner,
            _app: app,
        }
    }

    fn ask(&self, cmd: &str, args: Value) {
        let (answer, answered) = std::sync::mpsc::channel();
        (self.runner)(
            cmd.to_string(),
            args,
            Box::new(move |result| {
                let _ = answer.send(result);
            }),
        );
        answered
            .recv_timeout(std::time::Duration::from_secs(5))
            .expect("the handler answered")
            .unwrap_or_else(|why| panic!("{cmd}: {why}"));
    }

    /// HUNT, as the board sends it: staying on it, or opening the cockpit as it does with the choice off.
    fn hunt(&self, (mode, mhz, band): (&str, f64, &str), stay: bool) {
        let mut args =
            json!({"mode": mode, "freqMhz": mhz, "band": band, "call": "K9ABC", "tier": null});
        if stay {
            args["keepTx"] = json!(true);
        }
        self.ask("work_spot", args);
    }

    /// The cockpit opening, by the board's Open or right after a HUNT that does not stay.
    fn open(&self, mode: &str) {
        self.ask(
            "set_operating_mode",
            json!({"mode": mode, "followFreq": false}),
        );
    }

    fn tx(&self) -> bool {
        engine_lock(&self.engine).tx_enabled()
    }

    /// What decides whether and where the station may transmit, for comparing two roads to one place.
    fn stands(&self) -> (bool, bool, f64, String, Option<f64>, bool) {
        let e = engine_lock(&self.engine);
        (
            e.tx_enabled(),
            e.tx_allowed(),
            e.settings().dial_mhz,
            format!("{:?}", e.settings().operating_mode),
            e.split_tx_mhz(),
            e.program_may_key(),
        )
    }
}

/// Phone and CW spots on the band the station is on, and on another.
const SPOTS: [(&str, f64, &str); 4] = [
    ("phone", 14.285, "20m"),
    ("cw", 14.032, "20m"),
    ("phone", 7.250, "40m"),
    ("cw", 7.032, "40m"),
];

/// HUNT with the choice on tunes and leaves the latch: off stays off, on stays on.
#[test]
fn a_hunt_that_stays_leaves_enable_tx_as_it_was() {
    let mut moved = Vec::new();
    for start in STARTS {
        for spot in SPOTS {
            let s = Shack::at(start, "extra");
            let before = s.tx();
            s.hunt(spot, true);
            assert!(
                (engine_lock(&s.engine).settings().dial_mhz - spot.1).abs() < 1e-9,
                "{start}, {spot:?}: the radio is on the spot"
            );
            if s.tx() != before {
                moved.push((start, spot, before, s.tx()));
            }
        }
    }
    assert!(
        moved.is_empty(),
        "(start, spot, Enable TX before, after): {moved:?}"
    );
}

/// Open arms where HUNT arms today and refuses where it refuses, and leaves the station where
/// today's HUNT leaves it.
#[test]
fn open_arms_as_a_hunt_arms_today_and_never_behind_a_stop() {
    for start in STARTS {
        for spot in SPOTS {
            let today = Shack::at(start, "extra");
            today.hunt(spot, false);
            today.open(spot.0);
            let stay = Shack::at(start, "extra");
            stay.hunt(spot, true);
            stay.open(spot.0);
            assert_eq!(stay.stands(), today.stands(), "{start}, {spot:?}");
            assert_eq!(
                stay.tx(),
                !start.contains("pressed") && !start.contains("tripped"),
                "{start}, {spot:?}: armed, but not behind a stop"
            );
        }
    }
    // A Stop pressed between the two holds too.
    let s = Shack::at("FT8, off since launch", "extra");
    s.hunt(SPOTS[0], true);
    engine_lock(&s.engine).halt_tx();
    s.open("phone");
    assert!(!s.tx(), "Open armed behind a Stop TX pressed on the board");
}

/// From spot to spot, and away without Open: nothing armed it.
#[test]
fn several_hunts_that_stay_arm_nothing() {
    let s = Shack::at("FT8, off since launch", "extra");
    for spot in SPOTS.into_iter().chain(SPOTS) {
        s.hunt(spot, true);
        assert!(!s.tx(), "{spot:?} armed Enable TX");
    }
}

/// The dial moved between HUNT and Open (in the band, to another band, past the band's edge, out of
/// the licence): Open tunes nothing, arms by the same rule, and what the licence or the band edge
/// refuses it refuses after Open as after today's HUNT.
///
/// Compared with today's cockpit entered again after the same move, because Open comes after it: a
/// program sharing the radio may not key once the station has changed band until the operator arms
/// again (`broker_context_hold`), and any cockpit's entry is that, Open's too. Before Open, with
/// Enable TX left off, no program may key at all.
#[test]
fn a_retune_between_the_hunt_and_open() {
    for (licence, to, band, allowed) in [
        ("extra", 14.250, "20m", true),
        ("extra", 7.200, "40m", true),
        ("extra", 14.3495, "20m", false), // the voice passband runs past the band edge
        ("general", 14.180, "20m", false),
        ("technician", 14.285, "20m", false),
    ] {
        let [today, stay] = [false, true].map(|stay| {
            let s = Shack::at("FT8, off since launch", licence);
            s.hunt(("phone", 14.285, "20m"), stay);
            if !stay {
                s.open("phone");
            }
            assert_eq!(
                engine_lock(&s.engine).program_may_key(),
                !stay && licence != "technician",
                "{licence}: before the move"
            );
            s.ask(
                "set_frequency",
                json!({"dialMhz": to, "band": band, "mode": "USB"}),
            );
            if stay {
                assert!(!s.tx(), "{licence} {to}: a retune armed Enable TX");
            }
            s.open("phone");
            s
        });
        assert_eq!(stay.stands(), today.stands(), "{licence}, moved to {to}");
        let mut e = engine_lock(&stay.engine);
        assert!((e.settings().dial_mhz - to).abs() < 1e-9, "Open tuned");
        assert!(e.tx_enabled(), "so a refusal below is not the latch's");
        assert_eq!(e.tx_allowed(), allowed, "{licence} {to}");
        e.set_ptt(true);
        assert_eq!(e.manual_ptt(), allowed, "{licence} {to}: PTT");
        e.set_ptt(false);
    }
}

/// CONTROL: with no `keepTx` a HUNT arms from launch as it always has, and `keepTx: false` is none.
#[test]
fn a_hunt_that_does_not_stay_arms_as_before() {
    for spot in SPOTS {
        let s = Shack::at("FT8, off since launch", "extra");
        s.hunt(spot, false);
        assert!(s.tx(), "{spot:?}");
        let s = Shack::at("FT8, off since launch", "extra");
        s.ask(
            "work_spot",
            json!({"mode": spot.0, "freqMhz": spot.1, "band": spot.2, "keepTx": false}),
        );
        assert!(s.tx(), "{spot:?}, keepTx false");
    }
}
