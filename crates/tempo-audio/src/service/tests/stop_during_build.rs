//! ⛔ A STOP TX PRESSED WHILE AN OVER IS BEING BUILT KEYS NOTHING, on the real loop.
//!
//! The radio loop builds an over at its key: at the slot boundary (`slot::slot_tx_phase`), at a
//! late start inside this station's own slot, and, while a decode is still running at the boundary,
//! with the engine let go of for the build. A build can wait for the modem a decode holds (every
//! over of a mode encoded by the vendored Fortran, and an FT8 or FT4 one whose text the lock-free
//! encoder hands back to it). The Stop TX press is counted outside the engine's lock
//! ([`tempo_app::engine::StopTx`]), and the loop used to take its count only once the over was
//! built, so a press made during the build was taken for an old one and the over keyed; the halt
//! that followed it then cut it off. WSJT-X 3.0.2 builds, keys and takes the Stop button on one
//! thread, so a stop is never lost there: pressed before the key nothing keys, pressed after it the
//! next tick unkeys (`widgets/mainwindow.cpp:7805-7856, 8219-8220, 8564-8570`).
//!
//! A scene that presses during the build holds the modem from another thread, so the build waits,
//! and presses Stop TX while it waits: the press is counted at once and its halt comes once the
//! loop lets go of the engine, as the station's own Stop TX does
//! ([`tempo_app::engine::press_station_stop_tx`]). That the run waited for the modem is checked, so
//! the press came during the build. Then a press made before the operator asked for the over (an
//! old one) does not stop it, and a press just after the key unkeys on the next tick.

use super::*;
use crate::rig::remote_tests::{retuning_peer, writes, Peer};

/// How long the modem is held while the loop builds, and when in it Stop TX is pressed: long after
/// the tick reached the build (it starts with the rig's own reads held off, below).
///
/// ⚠️ THE MODEM LOCK IS THE WHOLE PROCESS'S: every other test's decode and build waits while a
/// scene holds it, and a timing test whose build waits behind it can be pushed past its slot. So
/// it is held only in the scenes that press during the build, briefly, by one scene at a time
/// ([`ONE_HOLD`]).
const HOLD: Duration = Duration::from_millis(300);
const PRESS_AT: Duration = Duration::from_millis(200);

/// Taken by a scene while it holds the modem, so this file's scenes never hold it back to back from
/// parallel tests.
static ONE_HOLD: Mutex<()> = Mutex::new(());

/// Free text the lock-free FT8/FT4 encoder hands to the vendored one, which waits for the modem.
const LOCKED_TEXT: &str = "<...> KD9TAW 73";

/// The loop on a rigctld that keys, for an engine on `tier`. `t0` is an even (this station's)
/// boundary at least 30 s ahead of the real clock: the key keeps the later of its clock and the
/// real one (`slot::slot_tx_phase`), so it lands at exactly the phase a scene ticks it at. The
/// loop's clock starts 200 ms before it, past every early decode pass's moment in the other
/// station's slot.
struct Scene {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    peer: Peer,
    t: f64,
    t0: f64,
}

impl Scene {
    fn new(tier: Tier) -> Scene {
        let peer = retuning_peer(14_074_000, "PKTUSB", |line, state| {
            (line == "T 1").then(|| {
                state.keyed = true;
                "RPRT 0\n".to_string()
            })
        });
        let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
        let period_ms = {
            let mut e = engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_tier(tier);
            e.set_frequency(14.074, "20m", "USB");
            e.active_slot_secs() * 1000.0
        };
        let pair = 2.0 * period_ms;
        let t0 = ((now_unix_ms() + 30_000.0) / pair).ceil() * pair;
        Scene {
            engine,
            state: loop_state(),
            backend: MockBackend::new(),
            rig: Rig::rigctld(&peer.address),
            peer,
            t: t0 - 200.0,
            t0,
        }
    }

    fn period_ms(&self) -> f64 {
        self.engine.lock().unwrap().active_slot_secs() * 1000.0
    }

    /// Queue the over whose build waits for the modem: [`LOCKED_TEXT`] from Tx 5 on FT8, FT4 and
    /// FT2, a CQ on every other tier. `now`: it keys at once if it can (a press inside this
    /// station's own slot); otherwise at the next own boundary.
    fn ask_for_an_over(&self, now: bool) {
        let mut e = self.engine.lock().unwrap();
        match e.tier() {
            Tier::Ft8 | Tier::Ft4 | Tier::Ft2 => {
                e.set_mode("qso-monitor").expect("premise: the QSO screen");
                e.set_tx_enabled(true);
                e.udp_free_text(LOCKED_TEXT, true)
                    .expect("premise: Tx 5 takes the text");
            }
            _ => e.broadcast("CQ KD9TAW EN52"),
        }
        if !now {
            let _ = e.take_immediate_tx();
        }
    }

    /// Stop TX as the station's button presses it: counted at once, then the halt, which waits
    /// for the engine.
    fn press_stop_and_halt(&self) {
        let mut e = self.engine.lock().unwrap();
        e.stop_tx_handle().press();
        e.halt_tx();
    }

    /// Run the loop, a 20 ms tick at a time, to `until` ms (inclusive).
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

    /// Run to 20 ms short of `at`, then hold the rig's own reads (health, dial, S-meter, its PTT)
    /// off past it, so the tick at `at` goes straight to the over's build.
    fn ready_for(&mut self, at: f64) {
        self.run_to(at - 20.0);
        let later = at + 60_000.0;
        self.state.last_rig_poll = later;
        self.state.last_freq_poll = later;
        self.state.last_smeter_poll = later;
        self.state.last_ptt_poll = later;
    }

    /// Run to `until` with the modem held by another thread for [`HOLD`], and Stop TX pressed
    /// [`PRESS_AT`] into the hold (its halt once the loop lets go of the engine). Returns whether
    /// the run waited for the modem: it ended only once the modem was let go.
    fn run_to_pressing_stop_during_the_build(&mut self, until: f64) -> bool {
        let _one = ONE_HOLD
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let stop = self.engine.lock().unwrap().stop_tx_handle();
        let (holding, held) = std::sync::mpsc::channel();
        let holder = std::thread::spawn(move || {
            let modem = loop {
                match tempo_core::modes::Ft8A7ResetGuard::try_acquire() {
                    Some(modem) => break modem,
                    None => std::thread::sleep(Duration::from_millis(10)),
                }
            };
            holding.send(()).unwrap();
            std::thread::sleep(PRESS_AT);
            stop.press();
            std::thread::sleep(HOLD - PRESS_AT);
            let let_go = std::time::Instant::now();
            drop(modem);
            let_go
        });
        held.recv().unwrap();
        self.run_to(until);
        let ended = std::time::Instant::now();
        let let_go = holder.join().unwrap();
        self.engine.lock().unwrap().halt_tx();
        ended >= let_go
    }

    /// How many times `line` went on the wire.
    fn sent(&self, line: &str) -> usize {
        writes(&self.peer).iter().filter(|l| *l == line).count()
    }
}

/// Every tier whose over the boundary builds at its key, and whose build here waits for the modem.
const BOUNDARY_TIERS: [Tier; 7] = [
    Tier::Ft8,
    Tier::Ft4,
    Tier::Ft2,
    Tier::Q65,
    Tier::Fst4,
    Tier::Msk144,
    Tier::Jt65,
];

/// The tiers a late start keys inside this station's own slot: on WSJT-X's slot clock.
const LATE_START_TIERS: [Tier; 3] = [Tier::Ft8, Tier::Ft4, Tier::Ft2];

/// ⛔ PROMISE: a Stop TX pressed while the boundary builds its over keys nothing, in every tier
/// that builds there; the halt that follows leaves TX off.
#[test]
fn stop_tx_pressed_while_the_boundary_builds_its_over_keys_nothing() {
    let mut keyed = Vec::new();
    for tier in BOUNDARY_TIERS {
        let mut s = Scene::new(tier);
        let t0 = s.t0;
        s.ask_for_an_over(false);
        s.ready_for(t0);
        assert!(
            s.run_to_pressing_stop_during_the_build(t0),
            "{tier:?}: premise: the boundary's build waited for the modem"
        );
        s.run_to(t0 + 200.0);
        if s.sent("T 1") != 0 {
            keyed.push(tier);
        }
        assert!(
            !s.engine.lock().unwrap().tx_enabled(),
            "{tier:?}: TX still on after the halt"
        );
    }
    assert!(
        keyed.is_empty(),
        "keyed after a Stop TX pressed during the build: {keyed:?}"
    );
}

/// ⛔ PROMISE: a Stop TX pressed while a late start inside this station's own slot builds its over
/// keys nothing.
#[test]
fn stop_tx_pressed_while_a_late_start_builds_its_over_keys_nothing() {
    let mut keyed = Vec::new();
    for tier in LATE_START_TIERS {
        let mut s = Scene::new(tier);
        let t0 = s.t0;
        s.run_to(t0); // the boundary, with nothing to send
        let late = t0 + 0.2 * s.period_ms();
        s.ready_for(late);
        s.ask_for_an_over(true);
        assert!(
            s.run_to_pressing_stop_during_the_build(late),
            "{tier:?}: premise: the late start's build waited for the modem"
        );
        s.run_to(late + 200.0);
        if s.sent("T 1") != 0 {
            keyed.push(tier);
        }
    }
    assert!(
        keyed.is_empty(),
        "keyed after a Stop TX pressed during the build: {keyed:?}"
    );
}

/// PROMISE: a Stop TX pressed BEFORE the operator asked for the over does not stop it: the
/// boundary and the late start key it, in every tier the scenes above stop.
#[test]
fn a_stop_tx_pressed_before_the_over_was_asked_for_does_not_stop_it() {
    for tier in BOUNDARY_TIERS {
        let mut s = Scene::new(tier);
        let t0 = s.t0;
        s.press_stop_and_halt();
        s.ask_for_an_over(false);
        s.run_to(t0);
        assert_eq!(
            s.sent("T 1"),
            1,
            "{tier:?}: an old Stop TX stopped a new over"
        );
    }
    for tier in LATE_START_TIERS {
        let mut s = Scene::new(tier);
        let t0 = s.t0;
        s.run_to(t0);
        let late = t0 + 0.2 * s.period_ms();
        s.run_to(late - 20.0);
        s.press_stop_and_halt();
        s.ask_for_an_over(true);
        s.run_to(late);
        assert_eq!(
            s.sent("T 1"),
            1,
            "{tier:?}: an old Stop TX stopped a new late start"
        );
    }
}

/// A Stop TX pressed just after the key unkeys on the next tick, as WSJT-X's next GUI tick does.
#[test]
fn a_stop_tx_pressed_just_after_the_key_unkeys_on_the_next_tick() {
    for tier in BOUNDARY_TIERS {
        let mut s = Scene::new(tier);
        let t0 = s.t0;
        s.ask_for_an_over(false);
        s.run_to(t0);
        assert_eq!(s.sent("T 1"), 1, "{tier:?}: premise: the boundary keyed");
        s.press_stop_and_halt();
        s.run_to(t0 + 20.0);
        assert_eq!(s.sent("T 0"), 1, "{tier:?}: not unkeyed on the next tick");
    }
}

/// One tick at `t`.
fn tick_at(s: &mut Scene, t: f64) {
    s.t = t;
    s.run_to(t);
}

/// ⛔ PROMISE, THE BUSY DECODER'S BOUNDARY: with a decode still running at the boundary the loop
/// lets go of the engine for the build, and a Stop TX's halt that gets the engine meanwhile drops
/// the over at its commit (`Engine::commit_tx`). A press whose halt has not got the engine by the
/// time the build ends keys nothing either. And a press made before the operator asked for the
/// over (`old`) does not stop it.
#[test]
fn stop_tx_pressed_while_the_busy_boundary_builds_its_over_keys_nothing() {
    for old in [false, true] {
        let mut s = Scene::new(Tier::Ft8);
        // The early pass is dispatched and never comes back: the decoder is busy at the boundary.
        let _held = ft_midover::HeldWorker::install(&mut s.state);
        let t0 = s.t0;
        let odd = t0 - 15_000.0;
        tick_at(&mut s, odd - 15_000.0 + 100.0);
        tick_at(&mut s, odd + 20.0);
        if old {
            s.press_stop_and_halt();
        }
        // The period's first 11.808 s: the early pass reads them, once they are in (#591).
        s.backend.queue_capture(vec![0.001f32; 141_696]);
        tick_at(&mut s, odd + 11_808.0);
        assert!(s.state.decode_in_flight, "premise: the early pass is out");
        // Asked for after the early pass, so it is not built ahead.
        s.ask_for_an_over(false);
        // The rest of the period.
        s.backend.queue_capture(vec![0.001f32; 38_304]);
        // The build re-reads the real clock for its commit (less the loop's offset): from here the
        // loop's clock is the real one, steered so the boundary tick reads exactly `t0`. The loop
        // takes the engine's offset as its own, so both are steered.
        let offset = (now_unix_ms() - t0).round() as i64;
        assert!(
            offset.abs() <= tempo_app::clocksync::MAX_STEER_MS,
            "the scene took too long: the engine steers by no more than a minute ({offset} ms)"
        );
        s.engine.lock().unwrap().set_clock_offset_ms(Some(offset));
        s.state.clock_offset_ms = offset;
        s.t = t0 + s.state.clock_offset_ms as f64;
        let later = t0 + 60_000.0;
        s.state.last_rig_poll = later;
        s.state.last_freq_poll = later;
        s.state.last_smeter_poll = later;
        s.state.last_ptt_poll = later;
        // The press is counted during the build and its halt comes after the tick: a halt still
        // on its way to the engine when the loop takes it back.
        if old {
            s.run_to(s.t);
        } else {
            assert!(
                s.run_to_pressing_stop_during_the_build(s.t),
                "premise: the build waited for the modem"
            );
        }
        assert_eq!(s.state.dropped_decodes, 1, "premise: the decoder was busy");
        s.run_to(s.t + 200.0);
        if old {
            assert_eq!(s.sent("T 1"), 1, "an old Stop TX stopped a new over");
        } else {
            assert_eq!(
                s.sent("T 1"),
                0,
                "keyed after a Stop TX pressed during the busy boundary's build"
            );
        }
    }
}
