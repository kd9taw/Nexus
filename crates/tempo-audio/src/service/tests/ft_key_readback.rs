//! THE HEAVY POLL NEVER STARTS AHEAD OF A SLOT OVER'S KEY (`RadioLoop::readback_waits_for_a_key`).
//!
//! The loop's 750 ms receive read-back runs earlier in a tick than the boundary's key, and its
//! cadence divides the FT4 and FT8 periods, so a poll due on a boundary tick was due there period
//! after period and every such over keyed behind its reads. On a bench with a healthy radio, FT4
//! overs keyed more than 150 ms after their boundary about once in two.
//!
//! The scene is a station calling CQ on 20 m FT4 through a rigctld, the real `RadioLoop::step` a
//! 20 ms tick at a time, with the heavy poll made due on EVERY tick, so it runs wherever the loop
//! lets it. What is checked: no poll on any tick from the key's lead window to the key's own tick;
//! the poll runs again on the first tick after the slot's decision when the slot receives, and on
//! the first tick after the over's unkey when it transmits, so it is deferred and never lost; and
//! while the over is on the air the transmit meters are still read. The control: with TX off the
//! same scene polls on the boundary tick itself.

use super::*;
use crate::rig::remote_tests::retuning_peer;
use std::sync::atomic::{AtomicBool, Ordering};

/// The 20 m FT4 dial.
const FT4_DIAL: u64 = 14_080_000;
/// The FT4 period (ms).
const PERIOD: f64 = 7_500.0;

/// One tick of the scene.
struct Tick {
    t: f64,
    /// The heavy poll ran on it (it stamps `last_rig_poll` with the tick's clock).
    polled: bool,
    /// What reached the radio on it.
    sent: Vec<String>,
    /// The radio was keyed after it.
    keyed: bool,
}

/// A station calling CQ on 20 m FT4 (TX enabled when `tx`), run from the receive period before
/// an even slot through `periods` periods, the heavy poll due on every tick.
fn ft4_scene(tx: bool, periods: u32) -> Vec<Tick> {
    let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
    {
        let mut e = engine.lock().unwrap();
        e.set_license_class("extra");
        e.set_tier(Tier::Ft4);
        e.set_frequency(14.080, "20m", "USB");
        e.set_tx_offset(1500.0);
        e.start_cq(None).expect("Call CQ");
        let _ = e.take_immediate_tx();
        if !tx {
            e.set_tx_enabled(false);
        }
        assert_eq!(
            e.tx_enabled()
                && e.settings().operating_mode == tempo_app::settings::OperatingMode::Digital,
            tx,
            "premise: slot transmission armed exactly when the scene asks for it"
        );
    }
    let keyed = Arc::new(AtomicBool::new(false));
    let k = keyed.clone();
    let peer = retuning_peer(FT4_DIAL, "PKTUSB", move |line, radio| {
        match line {
            "T 1" | "T 3" => {
                radio.keyed = true;
                k.store(true, Ordering::SeqCst);
                Some("RPRT 0\n".into())
            }
            "T 0" => {
                k.store(false, Ordering::SeqCst);
                None
            }
            // Every level reads as a level, the transmit meters included.
            _ if line.starts_with("l ") => Some("0.5\n".into()),
            _ => None,
        }
    });
    let mut rig = Rig::rigctld(&peer.address);
    let mut state = loop_state();
    // The once-per-connection probes are taken as done: a stand-in has no `\dump_state` answer.
    state.rx_ranges_probed = true;
    state.tuner_probed = true;
    let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
    let mut station = StationSinks::new();
    let mut backend = MockBackend::new();
    // On the real clock's timebase, a little ahead of it: an over's hold is measured on it.
    let slot = ((now_unix_ms() + 25_000.0) / 30_000.0).ceil() * 30_000.0;
    // 7 ms past each boundary on the tick grid, as a real tick lands a little after it: the
    // boundary's own tick is then outside the lead window, and only its pending decision holds
    // the poll there.
    let mut t = slot - PERIOD + 107.0;
    let end = slot + PERIOD * periods as f64;
    let mut ticks = Vec::new();
    while t < end {
        state.last_rig_poll = t - RIG_POLL_MS - 1.0;
        let before = peer.lines.lock().unwrap().len();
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
        ticks.push(Tick {
            t,
            polled: state.last_rig_poll == t,
            sent: peer.lines.lock().unwrap()[before..].to_vec(),
            keyed: keyed.load(Ordering::SeqCst),
        });
        t += 20.0;
    }
    ticks
}

/// The index of the first tick at or after `at`.
fn first_tick_from(ticks: &[Tick], at: f64) -> usize {
    ticks.iter().position(|k| k.t >= at).unwrap()
}

#[test]
fn a_heavy_poll_due_at_an_ft4_boundary_waits_for_the_key_and_runs_after_it() {
    let ticks = ft4_scene(true, 4);
    let slot0 = ticks[0].t - 107.0 + PERIOD;
    let mut keys = 0;
    for p in 0..4u32 {
        let boundary = slot0 + PERIOD * p as f64;
        let ours = p % 2 == 0;
        let b = first_tick_from(&ticks, boundary);
        let lead = first_tick_from(&ticks, boundary - READBACK_KEY_LEAD_MS);
        if ours {
            assert!(
                !ticks[b - 1].keyed && ticks[b].keyed,
                "premise: the over of period {p} keyed on its boundary's tick"
            );
            keys += 1;
            let at = ticks[b].sent.iter().position(|l| l == "T 1").unwrap();
            assert!(
                (lead..=b).all(|i| !ticks[i].polled),
                "THE KEY GOES FIRST: no heavy poll from {} ms before the boundary to the key's own \
                 tick (period {p}); polled at {:?}; wire on the key's tick up to the key: {:?}",
                READBACK_KEY_LEAD_MS,
                (lead..=b)
                    .filter(|&i| ticks[i].polled)
                    .map(|i| ticks[i].t - boundary)
                    .collect::<Vec<_>>(),
                &ticks[b].sent[..=at]
            );
            // While the over is on the air the poll stands down, as ever, and the transmit
            // meters are still read.
            let unkey = (b..ticks.len()).find(|&i| !ticks[i].keyed).unwrap();
            assert!(
                (b + 1..unkey).any(|i| ticks[i].sent.iter().any(|l| l.starts_with("l "))),
                "the transmit meters are read during the over (period {p})"
            );
            // Deferred, never lost: the poll runs again on the first tick after the unkey.
            assert!(
                ticks[unkey + 1].polled,
                "the heavy poll runs on the first tick after the over (period {p}), {} ms in",
                ticks[unkey + 1].t - boundary
            );
        } else {
            assert!(
                (b..b + 10).all(|i| !ticks[i].keyed),
                "premise: period {p} is the other station's"
            );
            assert!(
                (lead..b).all(|i| !ticks[i].polled),
                "no poll in the lead window before a boundary that may key (period {p})"
            );
            // The slot's decision is taken on its boundary's tick (no over): the poll runs on
            // the tick after it.
            assert!(
                ticks[b + 1].polled,
                "the heavy poll runs on the tick after a receive slot's decision (period {p})"
            );
        }
    }
    assert_eq!(keys, 2, "premise: two overs keyed");
}

/// The control: with TX off nothing can key on a boundary, and the poll due there runs there.
#[test]
fn with_tx_off_the_heavy_poll_due_at_a_boundary_runs_on_its_tick() {
    let ticks = ft4_scene(false, 2);
    let slot0 = ticks[0].t - 107.0 + PERIOD;
    for p in 0..2u32 {
        let b = first_tick_from(&ticks, slot0 + PERIOD * p as f64);
        assert!(!ticks[b].keyed, "premise: TX off keys nothing");
        assert!(
            ticks[b].polled && ticks[b - 1].polled,
            "TX off: the poll runs on the boundary's tick and the one before it (period {p})"
        );
    }
}

/// A slot whose decision never comes stops the poll for [`READBACK_KEY_WAIT_MAX_MS`] at most, so
/// the read-back and the CAT breaker's re-probe always come back.
#[test]
fn an_undecided_slot_holds_the_heavy_poll_only_for_a_while() {
    let mut state = loop_state();
    state.clock = SlotClock::with_period_secs(7.5);
    let slot = 4_000u64;
    let start = slot as f64 * PERIOD;
    state.boundary_keyed = None;
    assert!(state.readback_waits_for_a_key(start + 20.0, true));
    assert!(state.readback_waits_for_a_key(start + READBACK_KEY_WAIT_MAX_MS - 20.0, true));
    assert!(
        !state.readback_waits_for_a_key(start + READBACK_KEY_WAIT_MAX_MS + 20.0, true),
        "undecided past the wait: the poll runs"
    );
    assert!(
        state.readback_waits_for_a_key(start + PERIOD - READBACK_KEY_LEAD_MS + 20.0, true),
        "…until the next boundary's lead window"
    );
    assert!(
        !state.readback_waits_for_a_key(start + 20.0, false),
        "nothing armed: nothing waits"
    );
}
