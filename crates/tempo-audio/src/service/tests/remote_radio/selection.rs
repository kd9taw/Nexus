//! Exercise the real selection worker and its subsequent native tick against
//! two independent TCP radios. No sound card, serial device or RF is involved.
use super::*;
use std::sync::atomic::AtomicBool;

// Each case owns a synthetic station, but the native modem mutex is process-wide.
// Isolate those stations so a success case is not implicitly a busy-decoder case.
// The explicit contention test below still exercises the real refusing guard. The radio loop's
// JTTY tests hold it too: their sends render under the modem mutex back to back, and a case here
// lost every one of its attempts to them.
static SELECTION_TESTS: Mutex<()> = Mutex::new(());
pub(in crate::service::tests) fn selection_test_lock() -> std::sync::MutexGuard<'static, ()> {
    SELECTION_TESTS
        .lock()
        .unwrap_or_else(|error| error.into_inner())
}

fn station(peer: &Peer) -> Station {
    configured_station(peer, |_| {})
}

fn configured_station(peer: &Peer, configure: impl FnOnce(&mut Settings)) -> Station {
    let s = Station::configured(peer, |settings| {
        settings.ensure_radio_profiles();
        let mut incoming = settings.radios[0].clone();
        incoming.id = 1;
        incoming.name = "Incoming".into();
        incoming.serial_port = "incoming-test-port".into();
        incoming.rigctld_port += 1;
        incoming.audio_in = "incoming-capture".into();
        incoming.last_dial_mhz = 7.074;
        incoming.last_band = "40m".into();
        incoming.last_sideband = "USB".into();
        settings.radios.push(incoming);
        configure(settings);
        // Match settings load: normalize CAT/rotator/broker ports before the
        // active owner opens them, rather than inventing a live collision.
        settings.ensure_distinct_radio_ports();
        settings.sync_flat_from_active();
    });
    // The station is up before the gesture: its loop's first tick has recorded the FT drive of the
    // band it is on (`engine/ft_drive.rs`), so a refused handoff must leave that as it was too.
    engine_lock(&s.engine).settle_ft_drive(false);
    s
}

fn connection(s: &Station, peer: &Peer) -> MonitorConn {
    let e = engine_lock(&s.engine);
    let projection = e.preview_radio_selection(1).unwrap();
    // The monitor's view of the radio, the broker's port included (`monitor_want`).
    let transport = Transport::from_settings(projection.settings());
    MonitorConn {
        id: 1,
        transport,
        rig: Rig::rigctld(&peer.address),
        rigctld_proc: None,
        last_poll: 0.0,
        ticks: 0,
        smeter_supported: None,
        freq_misses: 0,
        open_failures: 0,
        retry_after_ms: 0.0,
    }
}

fn queue(s: &Station, id: u32) -> Completion {
    queue_with_authority(s, id, &s.authority)
}

fn queue_with_authority(s: &Station, id: u32, authority: &Revocation) -> Completion {
    let mut e = engine_lock(&s.engine);
    let generation = e
        .remote_monitor_observation()
        .radio
        .readings
        .cat
        .unwrap()
        .connection_generation;
    e.queue_remote_radio_selection(
        id,
        generation,
        authority.permit(unexpired_deadline()).unwrap(),
    )
    .unwrap()
}

fn apply(
    s: &mut Station,
    pool: &MonitorPool,
    open: impl FnMut(&Transport) -> (Rig, Option<CatDaemon>, Option<bool>),
) {
    let mut active = engine_lock(&s.engine).settings().active_radio;
    let before = active;
    let notifications = std::cell::Cell::new(0);
    let engine = s.engine.clone();
    let pending = AtomicBool::new(false);
    s.state.apply_remote_selection(
        &s.engine,
        pool,
        &mut s.rig,
        &mut s.backend,
        &mut active,
        &pending,
        open,
        || {
            assert!(
                engine.try_lock().is_ok(),
                "host notification cannot hold Engine"
            );
            assert!(
                pool.try_lock().is_ok(),
                "host notification cannot hold pool"
            );
            notifications.set(notifications.get() + 1);
        },
    );
    assert_eq!(notifications.get(), usize::from(active != before));
    assert!(!pending.load(Ordering::Relaxed));
    assert_eq!(active, engine_lock(&s.engine).settings().active_radio);
}

/// How long a case keeps issuing a gesture the worker refused over a modem held elsewhere: a
/// time, not a count. Each attempt after the first waits for the mutex to be momentarily free,
/// but the worker takes it only after its handoff I/O, and on a loaded machine the decodes and
/// encodes of the tests running beside this one (FT streaming, slot and window tests) take it
/// back within that I/O again and again. Measured 2026-11-27, this group beside those tests on 8
/// shared CPUs: ten attempts all lost in 5 runs of 9; with this patience 10 runs of 10 passed,
/// the slowest gesture winning on its 26th attempt after 8 s. Those tests finish; a case that
/// keeps trying this long outlasts them.
const GESTURE_PATIENCE: Duration = Duration::from_secs(120);

/// How many selections this thread's worker has refused over a modem held elsewhere.
fn modem_busy_refusals() -> usize {
    crate::service::remote_selection::MODEM_BUSY_REFUSALS.with(std::cell::Cell::get)
}

fn wait_for_free_modem() {
    let deadline = Instant::now() + Duration::from_secs(30);
    while tempo_app::engine::remote_selection::Ft8A7ResetGuard::try_acquire().is_none() {
        assert!(
            Instant::now() < deadline,
            "the process-wide modem mutex was never free"
        );
        std::thread::yield_now();
    }
}

/// Issue a selection gesture and run the worker, issuing it AGAIN when, and only when, the worker
/// refused it because the process-wide modem mutex was held elsewhere at its commit. That refusal
/// is real product behaviour with a case of its own
/// (`selection_worker_refuses_a_held_modem_and_an_explicit_later_gesture_can_succeed`); it is not
/// the subject of a case that calls this, and winning that race on the first try is a fact about
/// the schedule, not about the worker. A refusal for any other reason is returned unchanged and
/// still fails the case.
///
/// The second attempt starts where the refusal left the station, which is where an operator's
/// second gesture starts: nothing committed and the active radio unchanged; the incoming
/// connection back in the pool, its claim and keying port released (`SelectionConnection`'s
/// drop), so a cold-opened one is reused warm unless the radio keys on its CAT port, which is
/// always opened fresh; the outgoing radio unkeyed, with its keying port released for its next
/// key to reopen. The refusal came AFTER the incoming radio's handoff writes, so the mock
/// incoming radio already sits on the target: the next attempt reads that and writes no second
/// dial, but it does write the configured levels again and unkey the outgoing radio again.
/// `gesture` runs before EVERY attempt, so a case that counts something per selection resets it
/// there.
fn apply_gesture(
    s: &mut Station,
    pool: &MonitorPool,
    mut gesture: impl FnMut(&mut Station) -> Completion,
    mut open: impl FnMut(&Transport) -> (Rig, Option<CatDaemon>, Option<bool>),
) -> Completion {
    let started = Instant::now();
    for attempt in 1.. {
        if attempt > 1 {
            assert!(
                started.elapsed() < GESTURE_PATIENCE,
                "the modem mutex was held elsewhere on all {} attempts in {GESTURE_PATIENCE:?}",
                attempt - 1
            );
            wait_for_free_modem();
        }
        ptt_read_again(s);
        let refusals = modem_busy_refusals();
        let receipt = gesture(s);
        apply(s, pool, &mut open);
        if modem_busy_refusals() == refusals {
            return receipt;
        }
    }
    unreachable!()
}

/// The PTT reading a selection is judged on, taken again with the value it already holds. A
/// selection is refused on one a second old (`remote_radio_link`); the live loop reads the radio
/// every second, so in the app it never is, but nothing reads here between the station's setup,
/// the case's own handoff I/O, a refused attempt and the wait for the modem, which a loaded
/// machine stretches past a second. The value is kept, so a case that set it still has it.
fn ptt_read_again(s: &mut Station) {
    let read = s
        .state
        .remote_read(&s.engine)
        .expect("the loop owns the active radio's transport");
    let mut e = engine_lock(&s.engine);
    let keyed = e.remote_monitor_observation().radio.rig_keyed;
    e.remote_observe_ptt(Some(&read), keyed);
}

#[test]
fn selection_worker_adopts_warm_and_cold_connections_and_does_not_replay_the_retune() {
    let _station = selection_test_lock();
    for warm in [true, false] {
        let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
        let incoming = retuning_peer(7_100_000, "LSB", |_, _| None);
        let mut s = station(&outgoing);
        let pool = Arc::new(MonitorConnections::new(if warm {
            vec![connection(&s, &incoming)]
        } else {
            vec![]
        }));
        // A tick with no switch in flight: the loop holds radio 0's port, as it does from
        // `run_radio` on.
        let mut held = 0;
        handoff_if_switched(
            &s.engine,
            &pool,
            &mut s.rig,
            &mut s.backend,
            &mut s.state,
            &mut held,
            &AtomicBool::new(false),
        );
        let monitor_view = connection(&s, &incoming).transport;
        let opens = std::cell::Cell::new(0);
        let engine = s.engine.clone();
        let receipt = apply_gesture(
            &mut s,
            &pool,
            |s| {
                // Only an unkey reaches the outgoing radio, once per selection. A refused
                // attempt unkeyed it too. `opens` is NOT reset: a refused cold open returns its
                // connection to the pool, and the next attempt reuses it warm.
                outgoing.lines.lock().unwrap().clear();
                queue(s, 1)
            },
            |_| {
                assert!(engine.try_lock().is_ok(), "cold opens must not hold Engine");
                assert!(pool.try_lock().is_ok(), "cold opens must not hold pool");
                opens.set(opens.get() + 1);
                (Rig::rigctld(&incoming.address), None, Some(true))
            },
        );
        assert_eq!(
            receipt.outcome(),
            Outcome::Applied {
                evidence: Evidence::RadioReadback
            }
        );
        assert_eq!(opens.get(), usize::from(!warm));
        assert_eq!(s.state.last_dial, 7_074_000);
        assert_eq!(s.state.last_mode, "PKTUSB");
        assert!(s.state.force_audio_rebuild);
        assert!(s.state.remote_connection.is_none());
        assert_eq!(s.state.remote_radio_id, Some(1));
        assert_eq!(
            pool.lock()
                .unwrap()
                .iter()
                .map(|c| c.id)
                .collect::<Vec<_>>(),
            [0]
        );
        // Radio 1's port is the loop's now: a monitor pass still working from the picture
        // before the selection must not open it. Radio 0 is the monitor's again.
        reconcile_pool_with_open(&pool, &[(1, monitor_view)], 0, &s.engine, 0.0, |_| {
            panic!("the monitor opened the radio the loop just adopted")
        });
        assert!(pool.claims.try_claim(0).is_some());
        let saved = Settings::load(&s.path);
        assert_eq!(saved.active_radio, 1);
        assert_eq!(saved.audio_in, "incoming-capture");
        assert_eq!(saved.radios[0].last_dial_mhz, 14.074);
        assert_eq!(writes(&outgoing), ["T 0"]);
        assert!(outgoing
            .lines
            .lock()
            .unwrap()
            .iter()
            .any(|line| line == "\\stop_morse"));
        let initial = writes(&incoming);
        assert!(initial.iter().any(|line| line == "F 7074000"));
        assert!(initial.iter().any(|line| line.starts_with("M PKTUSB ")));
        s.step();
        s.step();
        let following = writes(&incoming);
        assert!(
            following[initial.len()..].iter().all(|line| line == "T 0"),
            "native follow-up writes: {following:?}"
        );
        assert!(!s.state.force_audio_rebuild);
        assert!(!engine_lock(&s.engine).tx_enabled());
        assert!(s.backend.played.is_empty());
    }
}

#[test]
fn selection_worker_revocation_during_cold_open_returns_monitor_without_adopting_or_writing() {
    let _station = selection_test_lock();
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let incoming = retuning_peer(7_100_000, "LSB", |_, _| None);
    let mut s = station(&outgoing);
    let original = engine_lock(&s.engine).settings().clone();
    let pool = Arc::new(MonitorConnections::new(vec![]));
    let receipt = queue(&s, 1);
    let authority = std::mem::take(&mut s.authority);
    apply(&mut s, &pool, |_| {
        authority.revoke();
        (Rig::rigctld(&incoming.address), None, Some(true))
    });
    assert!(matches!(receipt.outcome(), Outcome::Rejected { .. }));
    assert_eq!(engine_lock(&s.engine).settings(), &original);
    assert!(!s.path.exists());
    assert!(writes(&incoming).is_empty());
    assert!(writes(&outgoing).is_empty());
    assert_eq!(pool.lock().unwrap()[0].id, 1);
    assert!(pool.claims.try_claim(1).is_some());
    s.step();
    assert!(writes(&incoming).is_empty());
}

#[test]
fn selection_worker_failed_incoming_confirmation_preserves_outgoing_and_has_no_deferred_retry() {
    let _station = selection_test_lock();
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let incoming = retuning_peer(7_100_000, "LSB", |line, _| {
        line.starts_with("F ").then(|| "RPRT -1\n".into())
    });
    let mut s = station(&outgoing);
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));
    let receipt = queue(&s, 1);
    apply(&mut s, &pool, |_| panic!("warm radio must be reused"));
    assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
    assert_eq!(engine_lock(&s.engine).settings().active_radio, 0);
    assert!(!s.path.exists());
    assert_eq!(pool.lock().unwrap()[0].id, 1);
    let before = writes(&incoming);
    assert!(before.iter().any(|line| line.starts_with("F ")));
    s.step();
    s.step();
    assert_eq!(writes(&incoming), before);
    assert_eq!(s.state.remote_radio_id, Some(0));
}

#[test]
fn selection_worker_revocation_after_incoming_write_returns_unknown_without_adoption_or_retry() {
    let _station = selection_test_lock();
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let mut s = station(&outgoing);
    let authority = Arc::new(Revocation::default());
    let revoke = authority.clone();
    let incoming = retuning_peer(7_100_000, "LSB", move |line, _| {
        if line.starts_with("F ") {
            revoke.revoke();
        }
        None
    });
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));
    let original = engine_lock(&s.engine).settings().clone();
    let receipt = queue_with_authority(&s, 1, &authority);
    apply(&mut s, &pool, |_| panic!("warm radio must be reused"));
    assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
    assert_eq!(engine_lock(&s.engine).settings(), &original);
    assert!(!s.path.exists());
    assert_eq!(s.state.remote_radio_id, Some(0));
    assert_eq!(pool.lock().unwrap()[0].id, 1);
    assert!(pool.claims.try_claim(1).is_some());
    let before = writes(&incoming);
    assert!(before.iter().any(|line| line == "F 7074000"));
    s.step();
    s.step();
    assert_eq!(writes(&incoming), before);
    assert!(s.backend.played.is_empty());
}

#[test]
fn selection_worker_failed_save_keeps_actual_adoption_and_never_replays_configuration() {
    let _station = selection_test_lock();
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let incoming = retuning_peer(7_100_000, "LSB", |_, _| None);
    let mut s = station(&outgoing);
    std::fs::create_dir_all(s.path.parent().unwrap()).unwrap();
    std::fs::write(&s.path, b"fixture save blocker").unwrap();
    engine_lock(&s.engine).configure_remote_settings_store(s.path.join("settings.json"));
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));
    // The shared apply helper also verifies host notification after adoption,
    // with both Engine and pool unlocked, even when persistence is unconfirmed.
    let receipt = apply_gesture(
        &mut s,
        &pool,
        |s| queue(s, 1),
        |_| panic!("warm radio must be reused"),
    );
    assert_eq!(
        receipt.outcome(),
        Outcome::Unknown {
            reason: Reason::HardwareUnconfirmed
        }
    );
    assert_eq!(engine_lock(&s.engine).settings().active_radio, 1);
    assert_eq!(s.state.remote_radio_id, Some(1));
    assert_eq!(pool.lock().unwrap()[0].id, 0);
    assert_eq!(std::fs::read(&s.path).unwrap(), b"fixture save blocker");
    assert!(!engine_lock(&s.engine).take_immediate_retune());
    let before = writes(&incoming);
    assert!(before.iter().any(|line| line == "F 7074000"));
    s.step();
    s.step();
    let after = writes(&incoming);
    assert!(after[before.len()..].iter().all(|line| line == "T 0"));
    assert!(!engine_lock(&s.engine).tx_enabled());
    assert!(s.backend.played.is_empty());
}

#[test]
fn selection_worker_confirms_fm_repeater_settings_and_does_not_replay_them() {
    let _station = selection_test_lock();
    let outgoing = retuning_peer(14_074_000, "USB", |_, _| None);
    let repeater = Mutex::new(("None".to_string(), 0i64, 0u32));
    let incoming = retuning_peer(145_500_000, "LSB", move |line, _| {
        let mut values = repeater.lock().unwrap();
        match line {
            "r" => return Some(format!("{}\n", values.0)),
            "o" => return Some(format!("{}\n", values.1)),
            "c" => return Some(format!("{}\n", values.2)),
            _ => (),
        }
        if let Some(value) = line.strip_prefix("R ") {
            values.0 = value.into();
        } else if let Some(value) = line.strip_prefix("O ") {
            values.1 = value.parse().unwrap();
        } else if let Some(value) = line.strip_prefix("C ") {
            values.2 = value.parse().unwrap();
        } else {
            return None;
        }
        Some("RPRT 0\n".into())
    });
    let mut s = configured_station(&outgoing, |settings| {
        settings.operating_mode = tempo_app::settings::OperatingMode::Phone;
        settings.phone_mode = "FM".into();
        settings.rptr_shift = "plus".into();
        settings.rptr_offset_override_hz = 600_000;
        settings.ctcss_tone_hz = 88.5;
        // Native Phone FM policy is band-gated: HF stays SSB, while this
        // incoming 2 m profile uses the station's saved FM/repeater choice.
        settings.radios[1].last_dial_mhz = 147.06;
        settings.radios[1].last_band = "2m".into();
    });
    s.state.remote_retune_uncertain = true;
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));
    let receipt = apply_gesture(
        &mut s,
        &pool,
        |s| queue(s, 1),
        |_| panic!("warm radio must be reused"),
    );
    assert_eq!(
        receipt.outcome(),
        Outcome::Applied {
            evidence: Evidence::RadioReadback
        }
    );
    assert!(
        !s.state.remote_retune_uncertain,
        "confirmed radio selection restores reconciliation on the incoming owner"
    );
    assert_eq!(s.state.last_mode, "FM");
    assert_eq!(s.state.last_fm, Some(("plus".into(), 600_000, 88.5)));
    let writes = || {
        incoming
            .lines
            .lock()
            .unwrap()
            .iter()
            .filter(|line| {
                matches!(
                    line.as_bytes().first(),
                    Some(b'M' | b'F' | b'R' | b'O' | b'C' | b'T')
                )
            })
            .cloned()
            .collect::<Vec<_>>()
    };
    let before = writes();
    for command in ["R +", "O 600000", "C 885"] {
        assert!(before.iter().any(|line| line == command), "{before:?}");
    }
    s.step();
    s.step();
    assert!(writes()[before.len()..].iter().all(|line| line == "T 0"));
    let saved = Settings::load(&s.path);
    assert_eq!(saved.active_radio, 1);
    assert_eq!(saved.phone_mode, "FM");
    assert_eq!(saved.rptr_shift, "plus");
    assert_eq!(saved.ctcss_tone_hz, 88.5);
    assert!(!engine_lock(&s.engine).tx_enabled());
    assert!(s.backend.played.is_empty());
}

#[test]
fn selection_worker_adopts_desired_levels_and_actual_readback_without_replaying_controls() {
    let _station = selection_test_lock();
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let levels = Mutex::new(std::collections::HashMap::from([
        ("RFPOWER", 0.8f32),
        ("MICGAIN", 0.9),
        ("NR", 0.9),
        ("COMP", 0.9),
        ("NOTCHF", 800.0),
        ("AGC", 3.0),
    ]));
    let incoming = retuning_peer(7_100_000, "LSB", move |line, _| {
        let mut levels = levels.lock().unwrap();
        if let Some(token) = line.strip_prefix("l ") {
            return levels.get(token).map(|v| format!("{v}\n"));
        }
        if let Some((token, raw)) = line.strip_prefix("L ").and_then(|s| s.split_once(' ')) {
            if let Some(level) = levels.get_mut(token) {
                *level = raw.parse().unwrap();
                return Some("RPRT 0\n".into());
            }
        }
        None
    });
    let mut s = station(&outgoing);
    {
        let mut e = engine_lock(&s.engine);
        e.set_rf_power(0.2);
        e.set_mic_gain(0.3);
        e.set_nr_level(0.4);
        e.set_comp_level(0.5);
        e.set_notch_freq_hz(1200.0);
        e.set_agc("slow");
        e.observe_rig_power(0.95);
        e.observe_rig_mic_gain(0.95);
    }
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));
    let receipt = apply_gesture(
        &mut s,
        &pool,
        |s| {
            // Five level writes per selection; a refused attempt wrote its five too.
            incoming.lines.lock().unwrap().clear();
            queue(s, 1)
        },
        |_| panic!("warm radio must be reused"),
    );
    assert_eq!(
        receipt.outcome(),
        Outcome::Applied {
            evidence: Evidence::RadioReadback
        }
    );
    // ⛔ Not the power (#707): the 20 % was set on the radio before, and this one keeps its own.
    assert_eq!(s.state.last_rf_power, None);
    assert_eq!(s.state.last_mic_gain, Some(0.3));
    assert_eq!(s.state.last_nr_level, Some(0.4));
    assert_eq!(s.state.last_comp_level, Some(0.5));
    assert_eq!(s.state.last_notch_freq_hz, Some(1200.0));
    assert_eq!(s.state.last_agc.as_deref(), Some("slow"));
    assert_eq!(engine_lock(&s.engine).rf_power(), None);
    let initial = writes(&incoming);
    assert_eq!(
        initial.iter().filter(|line| line.starts_with("L ")).count(),
        5
    );
    assert!(!initial.iter().any(|line| line.starts_with("L RFPOWER")));
    s.step();
    s.step();
    let following = writes(&incoming);
    assert!(
        following[initial.len()..].iter().all(|line| line == "T 0"),
        "native follow-up writes: {following:?}"
    );
    assert_eq!(engine_lock(&s.engine).rf_power(), None);
}

#[test]
fn selection_worker_refuses_busy_owner_before_open_or_hardware_cleanup() {
    let _station = selection_test_lock();
    for busy in 0..4 {
        let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
        let mut s = station(&outgoing);
        let receipt = queue(&s, 1);
        match busy {
            0 => s.state.manual_ptt_applied = true,
            1 => s.state.cw_busy_until = now_unix_ms() + 60000.0,
            2 => s.state.rtty_busy_until = now_unix_ms() + 60000.0,
            _ => s.state.psk_busy_until = now_unix_ms() + 60000.0,
        }
        let pool = Arc::new(MonitorConnections::new(vec![]));
        apply(&mut s, &pool, |_| {
            panic!("busy owner cannot open incoming radio")
        });
        assert_eq!(
            receipt.outcome(),
            Outcome::Rejected {
                reason: Reason::StationBusy
            }
        );
        assert_eq!(engine_lock(&s.engine).settings().active_radio, 0);
        assert!(!s.path.exists());
        assert!(outgoing.lines.lock().unwrap().is_empty());
        assert_eq!(s.backend.flush_calls, 0);
    }
}

#[test]
fn selection_worker_switches_back_using_the_original_connection_and_retires_old_readings() {
    let _station = selection_test_lock();
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let incoming = retuning_peer(7_100_000, "LSB", |_, _| None);
    let mut s = station(&outgoing);
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));
    let old_read = s.state.remote_read(&s.engine).unwrap();
    let first = apply_gesture(
        &mut s,
        &pool,
        |s| queue(s, 1),
        |_| panic!("warm selection cannot reopen"),
    );
    assert_eq!(
        first.outcome(),
        Outcome::Applied {
            evidence: Evidence::RadioReadback
        }
    );
    {
        let mut e = engine_lock(&s.engine);
        e.remote_observe_cat(Some(&old_read), Some(true));
        e.remote_observe_dial(Some(&old_read), Some(14_074_000));
        let observation = e.remote_monitor_observation();
        assert_eq!(observation.radio.id, 1);
        assert_eq!(observation.radio.cat_connected, None);
        assert_eq!(observation.radio.rig_dial_mhz, None);
    }
    s.step();
    // A new actual read is bound BEFORE its I/O on the now-owned Rig. This
    // positive control distinguishes retired provenance from missing support.
    let read = s.state.remote_read(&s.engine).unwrap();
    let hz = s.rig.read_freq().unwrap();
    let mode = s.rig.read_mode().unwrap();
    let keyed = s.rig.read_ptt().unwrap();
    {
        let mut e = engine_lock(&s.engine);
        e.remote_observe_cat(Some(&read), Some(true));
        e.remote_observe_dial(Some(&read), Some(hz));
        e.remote_observe_mode(Some(&read), Some(&mode));
        e.remote_observe_ptt(Some(&read), Some(keyed));
        assert_eq!(
            e.remote_monitor_observation().radio.rig_dial_mhz,
            Some(7.074)
        );
    }
    {
        let e = engine_lock(&s.engine);
        let projection = e.preview_radio_selection(0).unwrap();
        let want = Transport::from_settings(projection.settings());
        let connections = pool.lock().unwrap();
        assert!(!connections[0].transport.rig_differs(&want));
        assert!(connections[0].rig.has_control());
    }
    let second = apply_gesture(
        &mut s,
        &pool,
        |s| queue(s, 0),
        |_| panic!("original connection must remain reusable"),
    );
    assert_eq!(
        second.outcome(),
        Outcome::Applied {
            evidence: Evidence::RadioReadback
        }
    );
    assert_eq!(s.state.remote_radio_id, Some(0));
    assert_eq!(s.rig.read_freq().unwrap(), 14_074_000);
    let saved = Settings::load(&s.path);
    assert_eq!(saved.active_radio, 0);
    assert_eq!(saved.audio_in, "USB Audio CODEC");
    assert_eq!(saved.radios[1].last_dial_mhz, 7.074);
    assert_eq!(pool.lock().unwrap()[0].id, 1);
}

#[test]
fn routed_frequency_uses_one_confirmed_handoff_and_never_queues_the_incoming_profile_dial() {
    let _station = selection_test_lock();
    for warm in [false, true] {
        for confirmed in [false, true] {
            let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
            let incoming = retuning_peer(7_100_000, "LSB", move |line, _| {
                (!confirmed && line == "F 145225000").then(|| "RPRT 0\n".into())
            });
            let mut s = configured_station(&outgoing, |settings| {
                settings.radios[1].bands = vec!["2m".into()];
            });
            engine_lock(&s.engine).configure_remote_selection_host(true);
            let original = engine_lock(&s.engine).settings().clone();
            let pool = Arc::new(MonitorConnections::new(if warm {
                vec![connection(&s, &incoming)]
            } else {
                vec![]
            }));
            let receipt = apply_gesture(
                &mut s,
                &pool,
                |s| {
                    let receipt = s.queue_dial(145.225, "2m");
                    assert_eq!(engine_lock(&s.engine).settings(), &original);
                    receipt
                },
                |_| (Rig::rigctld(&incoming.address), None, Some(true)),
            );
            assert_eq!(
                matches!(
                    receipt.outcome(),
                    Outcome::Applied {
                        evidence: Evidence::RadioReadback
                    }
                ),
                confirmed,
                "{:?}",
                receipt.outcome()
            );
            if !confirmed {
                assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
            }
            let incoming_writes = super::fm::writes(&incoming);
            let outgoing_writes = super::fm::writes(&outgoing);
            assert_eq!(
                incoming_writes
                    .iter()
                    .filter(|line| line.starts_with("F "))
                    .collect::<Vec<_>>(),
                vec![&"F 145225000".to_string()]
            );
            assert!(!outgoing_writes
                .iter()
                .any(|line| line.starts_with("F ") || line.starts_with("M ")));
            let active_peer = if confirmed { &incoming } else { &outgoing };
            let reads = active_peer
                .lines
                .lock()
                .unwrap()
                .iter()
                .filter(|line| *line == "f")
                .count();
            let started = now_unix_ms();
            for delta in [200.0, 400.0, 800.0, 1600.0, 2400.0] {
                s.state
                    .step(
                        &s.engine,
                        &mut s.backend,
                        &mut s.rig,
                        &no_sinks(),
                        started + delta,
                        &mut mock_reopen_audio(),
                        &mut mock_reopen_rig(),
                        &mut StationSinks::new(),
                    )
                    .unwrap();
            }
            assert!(
                active_peer
                    .lines
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|line| *line == "f")
                    .count()
                    > reads,
                "the subsequent native ticks must perform actual dial polling"
            );
            let without_unkey = |lines: Vec<String>| {
                lines
                    .into_iter()
                    .filter(|line| line != "T 0")
                    .collect::<Vec<_>>()
            };
            assert_eq!(
                without_unkey(super::fm::writes(&incoming)),
                without_unkey(incoming_writes)
            );
            assert_eq!(
                without_unkey(super::fm::writes(&outgoing)),
                without_unkey(outgoing_writes)
            );
            let e = engine_lock(&s.engine);
            assert_eq!(e.settings().active_radio, if confirmed { 1 } else { 0 });
            if confirmed {
                let saved: Settings =
                    serde_json::from_slice(&std::fs::read(&s.path).unwrap()).unwrap();
                assert_eq!(saved.dial_mhz, 145.225);
                assert_eq!(saved.active_radio, 1);
                assert_eq!(saved.radios[0].last_dial_mhz, original.dial_mhz);
            } else {
                assert_eq!(e.settings(), &original);
                assert!(!s.path.exists());
            }
            assert!(!e.tx_enabled());
            assert!(s.backend.played.is_empty());
        }
    }
}

#[test]
fn routed_mode_handoff_preserves_confirmed_power_and_never_replays_later() {
    let _station = selection_test_lock();
    for warm in [false, true] {
        for confirmed in [false, true] {
            for initial_power in [0.2_f32, 0.8] {
                let outgoing = retuning_peer(14_074_000, "USB", |_, _| None);
                let power = Mutex::new(initial_power);
                let incoming = retuning_peer(7_100_000, "LSB", move |line, _| {
                    if !confirmed && line == "F 14074000" {
                        return Some("RPRT 0\n".into());
                    }
                    let mut power = power.lock().unwrap();
                    if line == "l RFPOWER" {
                        return Some(format!("{power}\n"));
                    }
                    if let Some(value) = line.strip_prefix("L RFPOWER ") {
                        *power = value.parse().unwrap();
                        return Some("RPRT 0\n".into());
                    }
                    None
                });
                let mut s = configured_station(&outgoing, |settings| {
                    use tempo_app::settings::{OperatingMode, RouteMode, RoutingRule};
                    settings.operating_mode = OperatingMode::Phone;
                    settings.max_power_digital = Some(0.4);
                    // The caps are each radio's own: the radio the mode routes to has this one.
                    for r in settings.radios.iter_mut() {
                        r.max_power_digital = Some(0.4);
                    }
                    settings.routing_rules = vec![RoutingRule {
                        mode: Some(RouteMode::Digital),
                        radio: 1,
                        ..RoutingRule::default()
                    }];
                });
                engine_lock(&s.engine).configure_remote_selection_host(true);
                engine_lock(&s.engine).set_rf_power(0.8);
                // Sent, as the loop's next tick would have: no power waits to go out.
                engine_lock(&s.engine).take_rf_power_asked();
                s.state.last_rf_power = Some(0.8);
                let original = engine_lock(&s.engine).settings().clone();
                let pool = Arc::new(MonitorConnections::new(if warm {
                    vec![connection(&s, &incoming)]
                } else {
                    vec![]
                }));
                let receipt = apply_gesture(
                    &mut s,
                    &pool,
                    |s| {
                        let receipt = s.queue_mode("digital", true);
                        assert_eq!(engine_lock(&s.engine).settings(), &original);
                        receipt
                    },
                    |_| (Rig::rigctld(&incoming.address), None, Some(true)),
                );
                assert_eq!(
                    matches!(
                        receipt.outcome(),
                        Outcome::Applied {
                            evidence: Evidence::RadioReadback
                        }
                    ),
                    confirmed,
                    "{:?}",
                    receipt.outcome()
                );
                if !confirmed {
                    assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
                }
                let incoming_writes = super::fm::writes(&incoming);
                let outgoing_writes = super::fm::writes(&outgoing);
                assert_eq!(
                    incoming_writes
                        .iter()
                        .filter(|line| line.starts_with("F "))
                        .collect::<Vec<_>>(),
                    vec![&"F 14074000".to_string()]
                );
                assert!(!outgoing_writes
                    .iter()
                    .any(|line| line.starts_with("F ") || line.starts_with("M ")));
                let active_peer = if confirmed { &incoming } else { &outgoing };
                let reads = active_peer
                    .lines
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|line| *line == "f")
                    .count();
                let started = now_unix_ms();
                for delta in [200.0, 400.0, 800.0, 1600.0, 2400.0] {
                    s.state
                        .step(
                            &s.engine,
                            &mut s.backend,
                            &mut s.rig,
                            &no_sinks(),
                            started + delta,
                            &mut mock_reopen_audio(),
                            &mut mock_reopen_rig(),
                            &mut StationSinks::new(),
                        )
                        .unwrap();
                }
                assert!(
                    active_peer
                        .lines
                        .lock()
                        .unwrap()
                        .iter()
                        .filter(|line| *line == "f")
                        .count()
                        > reads,
                    "the subsequent native ticks must perform actual dial polling"
                );
                let without_unkey = |lines: Vec<String>| {
                    lines
                        .into_iter()
                        .filter(|line| line != "T 0")
                        .collect::<Vec<_>>()
                };
                assert_eq!(
                    without_unkey(super::fm::writes(&incoming)),
                    without_unkey(incoming_writes)
                );
                assert_eq!(
                    without_unkey(super::fm::writes(&outgoing)),
                    without_unkey(outgoing_writes)
                );
                let e = engine_lock(&s.engine);
                assert_eq!(e.settings().active_radio, if confirmed { 1 } else { 0 });
                if confirmed {
                    let saved: Settings =
                        serde_json::from_slice(&std::fs::read(&s.path).unwrap()).unwrap();
                    assert_eq!(saved.dial_mhz, 14.074);
                    // ⛔ The radio before's 80 % is not commanded here (#707): this one keeps its
                    // own, brought down to the mode's limit where it is over it, and never raised.
                    assert_eq!((e.rf_power(), s.state.last_rf_power), (None, None));
                    let shown = e.snapshot().radio.rf_power;
                    assert_eq!(shown, Some(initial_power.min(0.4)));
                    let sent: Vec<_> = super::fm::writes(&incoming)
                        .into_iter()
                        .filter(|line| line.starts_with("L RFPOWER"))
                        .collect();
                    assert_eq!(sent.len(), usize::from(initial_power > 0.4), "{sent:?}");
                    assert_eq!(
                        saved.operating_mode,
                        tempo_app::settings::OperatingMode::Digital
                    );
                    assert_eq!(saved.active_radio, 1);
                    assert_eq!(saved.radios[0].last_dial_mhz, original.dial_mhz);
                } else {
                    assert_eq!(e.settings(), &original);
                    assert!(!s.path.exists());
                }
                assert!(!e.tx_enabled());
                assert!(s.backend.played.is_empty());
            }
        }
    }
}

#[test]
fn mode_entry_without_qsy_keeps_the_native_radio_despite_a_matching_route() {
    let _station = selection_test_lock();
    use tempo_app::settings::{RouteMode, RoutingRule};
    let peer = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let mut s = configured_station(&peer, |settings| {
        settings.routing_rules = vec![RoutingRule {
            mode: Some(RouteMode::Cw),
            radio: 1,
            ..RoutingRule::default()
        }];
    });
    let receipt = s.queue_mode("cw", false);
    assert!(engine_lock(&s.engine)
        .take_remote_radio_selection()
        .is_none());
    s.step();
    assert!(matches!(
        receipt.outcome(),
        Outcome::Applied {
            evidence: Evidence::RadioReadback
        }
    ));
    let e = engine_lock(&s.engine);
    assert_eq!(e.settings().active_radio, 0);
    assert_eq!(e.settings().dial_mhz, 14.074);
    assert_eq!(
        e.settings().operating_mode,
        tempo_app::settings::OperatingMode::Cw
    );
    assert!(!e.tx_enabled());
    assert!(super::fm::writes(&peer)
        .iter()
        .any(|line| line.starts_with("M CW ")));
    assert!(s.backend.played.is_empty());
}

#[test]
fn routed_mode_refuses_an_acknowledged_but_unapplied_power_ceiling() {
    let _station = selection_test_lock();
    use tempo_app::settings::{OperatingMode, RouteMode, RoutingRule};
    for warm in [false, true] {
        let outgoing = retuning_peer(14_074_000, "USB", |_, _| None);
        let incoming = retuning_peer(7_100_000, "LSB", |line, _| match line {
            "l RFPOWER" => Some("0.8\n".into()),
            "L RFPOWER 0.400" => Some("RPRT 0\n".into()),
            _ => None,
        });
        let mut s = configured_station(&outgoing, |settings| {
            settings.operating_mode = OperatingMode::Phone;
            settings.max_power_digital = Some(0.4);
            // The caps are each radio's own: the radio the mode routes to has this one.
            for r in settings.radios.iter_mut() {
                r.max_power_digital = Some(0.4);
            }
            settings.routing_rules = vec![RoutingRule {
                mode: Some(RouteMode::Digital),
                radio: 1,
                ..RoutingRule::default()
            }];
        });
        engine_lock(&s.engine).configure_remote_selection_host(true);
        engine_lock(&s.engine).set_rf_power(0.8);
        s.state.last_rf_power = Some(0.8);
        let original = engine_lock(&s.engine).settings().clone();
        let pool = Arc::new(MonitorConnections::new(if warm {
            vec![connection(&s, &incoming)]
        } else {
            vec![]
        }));
        let receipt = s.queue_mode("digital", true);
        apply(&mut s, &pool, |_| {
            (Rig::rigctld(&incoming.address), None, Some(true))
        });
        assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
        let attempted = super::fm::writes(&incoming);
        assert_eq!(
            attempted
                .iter()
                .filter(|line| *line == "L RFPOWER 0.400")
                .count(),
            1
        );
        assert!(attempted.iter().any(|line| line == "F 14074000"));
        let reads = outgoing
            .lines
            .lock()
            .unwrap()
            .iter()
            .filter(|line| *line == "f")
            .count();
        let started = now_unix_ms();
        for delta in [200.0, 400.0, 800.0, 1600.0, 2400.0] {
            s.state
                .step(
                    &s.engine,
                    &mut s.backend,
                    &mut s.rig,
                    &no_sinks(),
                    started + delta,
                    &mut mock_reopen_audio(),
                    &mut mock_reopen_rig(),
                    &mut StationSinks::new(),
                )
                .unwrap();
        }
        assert!(
            outgoing
                .lines
                .lock()
                .unwrap()
                .iter()
                .filter(|line| *line == "f")
                .count()
                > reads
        );
        assert_eq!(super::fm::writes(&incoming), attempted);
        assert!(!super::fm::writes(&outgoing)
            .iter()
            .any(|line| line.starts_with("F ") || line.starts_with("M ") || line == "T 1"));
        let e = engine_lock(&s.engine);
        assert_eq!(e.settings(), &original);
        assert_eq!(e.rf_power(), Some(0.8));
        assert!(!s.path.exists());
        assert!(!e.tx_enabled());
        assert!(s.backend.played.is_empty());
    }
}

#[test]
fn routed_spot_commits_exact_contact_context_only_after_confirmed_incoming_tuning() {
    let _station = selection_test_lock();
    for warm in [false, true] {
        for confirmed in [false, true] {
            // 40 m CW commands plain `CW` now — the band rule was reversed on
            // 2026-09-11 (no CW convention exists, and `CWR` means opposite sides
            // on Yaesu and Icom). Phone's LSB below 10 MHz is a real convention
            // and is untouched.
            for (mode, cat) in [("cw", "CW"), ("phone", "LSB")] {
                let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
                let incoming = retuning_peer(7_100_000, "LSB", move |line, _| {
                    (!confirmed && line == "F 7031450").then(|| "RPRT 0\n".into())
                });
                let mut s = configured_station(&outgoing, |settings| {
                    settings.radios[1].bands = vec!["40m".into()];
                });
                engine_lock(&s.engine).configure_remote_selection_host(true);
                let original = engine_lock(&s.engine).settings().clone();
                let pool = Arc::new(MonitorConnections::new(if warm {
                    vec![connection(&s, &incoming)]
                } else {
                    vec![]
                }));
                let tick = engine_lock(&s.engine).snapshot().work_tick;
                let receipt = apply_gesture(
                    &mut s,
                    &pool,
                    |s| {
                        let receipt = {
                            let mut engine = engine_lock(&s.engine);
                            let connection = engine
                                .remote_monitor_observation()
                                .radio
                                .readings
                                .cat
                                .unwrap()
                                .connection_generation;
                            engine
                                .queue_remote_spot(
                                    mode,
                                    7.03145,
                                    "40m",
                                    "N2SPOT/P",
                                    connection,
                                    s.authority.permit(unexpired_deadline()).unwrap(),
                                )
                                .unwrap()
                        };
                        assert_eq!(engine_lock(&s.engine).settings(), &original);
                        receipt
                    },
                    |_| (Rig::rigctld(&incoming.address), None, Some(true)),
                );
                assert_eq!(
                    matches!(
                        receipt.outcome(),
                        Outcome::Applied {
                            evidence: Evidence::RadioReadback
                        }
                    ),
                    confirmed,
                    "{:?}",
                    receipt.outcome()
                );
                if !confirmed {
                    assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
                }
                let incoming_writes = super::fm::writes(&incoming);
                let outgoing_writes = super::fm::writes(&outgoing);
                assert_eq!(
                    incoming_writes
                        .iter()
                        .filter(|line| line.starts_with("F "))
                        .collect::<Vec<_>>(),
                    vec![&"F 7031450".to_string()]
                );
                assert!(!outgoing_writes
                    .iter()
                    .any(|line| line.starts_with("F ") || line.starts_with("M ")));
                let active_peer = if confirmed { &incoming } else { &outgoing };
                let reads = active_peer
                    .lines
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|line| *line == "f")
                    .count();
                let started = now_unix_ms();
                for delta in [200.0, 400.0, 800.0, 1600.0, 2400.0] {
                    s.state
                        .step(
                            &s.engine,
                            &mut s.backend,
                            &mut s.rig,
                            &no_sinks(),
                            started + delta,
                            &mut mock_reopen_audio(),
                            &mut mock_reopen_rig(),
                            &mut StationSinks::new(),
                        )
                        .unwrap();
                }
                assert!(
                    active_peer
                        .lines
                        .lock()
                        .unwrap()
                        .iter()
                        .filter(|line| *line == "f")
                        .count()
                        > reads,
                    "the subsequent native ticks must perform actual dial polling"
                );
                let without_unkey = |lines: Vec<String>| {
                    lines
                        .into_iter()
                        .filter(|line| line != "T 0")
                        .collect::<Vec<_>>()
                };
                assert_eq!(
                    without_unkey(super::fm::writes(&incoming)),
                    without_unkey(incoming_writes)
                );
                assert_eq!(
                    without_unkey(super::fm::writes(&outgoing)),
                    without_unkey(outgoing_writes)
                );
                let e = engine_lock(&s.engine);
                assert_eq!(e.settings().active_radio, if confirmed { 1 } else { 0 });
                if confirmed {
                    let saved: Settings =
                        serde_json::from_slice(&std::fs::read(&s.path).unwrap()).unwrap();
                    assert_eq!(saved.dial_mhz, 7.03145);
                    assert_eq!(e.snapshot().work_tick, tick + 1);
                    assert_eq!(e.snapshot().work_view.as_deref(), Some(mode));
                    assert_eq!(e.snapshot().work_call.as_deref(), Some("N2SPOT/P"));
                    assert!(super::fm::writes(&incoming)
                        .iter()
                        .any(|line| line.starts_with(&format!("M {cat} "))));
                    assert_eq!(saved.active_radio, 1);
                    assert_eq!(saved.radios[0].last_dial_mhz, original.dial_mhz);
                } else {
                    assert_eq!(e.settings(), &original);
                    assert!(!s.path.exists());
                    assert_eq!(e.snapshot().work_tick, tick);
                    assert_eq!(e.snapshot().work_call, None);
                }
                assert!(!e.tx_enabled());
                assert!(s.backend.played.is_empty());
            }
        }
    }
}

#[test]
fn routed_tier_installs_the_native_decoder_only_after_confirmed_channel_handoff() {
    let _station = selection_test_lock();
    for warm in [false, true] {
        for confirmed in [false, true] {
            let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
            let incoming = retuning_peer(7_100_000, "LSB", move |line, _| {
                (!confirmed && line == "F 50260000").then(|| "RPRT 0\n".into())
            });
            let mut s = configured_station(&outgoing, |settings| {
                settings.radios[1].bands = vec!["6m".into()];
            });
            engine_lock(&s.engine).configure_remote_selection_host(true);
            engine_lock(&s.engine).set_rx_offset(2200.0);
            engine_lock(&s.engine).set_tx_offset(2400.0);
            let original = engine_lock(&s.engine).settings().clone();
            let pool = Arc::new(MonitorConnections::new(if warm {
                vec![connection(&s, &incoming)]
            } else {
                vec![]
            }));
            let receipt = apply_gesture(
                &mut s,
                &pool,
                |s| {
                    let receipt = s.queue_tier(tempo_app::dto::Tier::Msk144);
                    assert_eq!(engine_lock(&s.engine).settings(), &original);
                    receipt
                },
                |_| (Rig::rigctld(&incoming.address), None, Some(true)),
            );
            assert_eq!(
                matches!(
                    receipt.outcome(),
                    Outcome::Applied {
                        evidence: Evidence::RadioReadback
                    }
                ),
                confirmed,
                "{:?}",
                receipt.outcome()
            );
            if !confirmed {
                assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
            }
            let incoming_writes = super::fm::writes(&incoming);
            let outgoing_writes = super::fm::writes(&outgoing);
            assert_eq!(
                incoming_writes
                    .iter()
                    .filter(|line| line.starts_with("F "))
                    .collect::<Vec<_>>(),
                vec![&"F 50260000".to_string()]
            );
            assert!(!outgoing_writes
                .iter()
                .any(|line| line.starts_with("F ") || line.starts_with("M ")));
            let active_peer = if confirmed { &incoming } else { &outgoing };
            let reads = active_peer
                .lines
                .lock()
                .unwrap()
                .iter()
                .filter(|line| *line == "f")
                .count();
            let started = now_unix_ms();
            for delta in [200.0, 400.0, 800.0, 1600.0, 2400.0] {
                s.state
                    .step(
                        &s.engine,
                        &mut s.backend,
                        &mut s.rig,
                        &no_sinks(),
                        started + delta,
                        &mut mock_reopen_audio(),
                        &mut mock_reopen_rig(),
                        &mut StationSinks::new(),
                    )
                    .unwrap();
            }
            assert!(
                active_peer
                    .lines
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|line| *line == "f")
                    .count()
                    > reads,
                "the subsequent native ticks must perform actual dial polling"
            );
            let without_unkey = |lines: Vec<String>| {
                lines
                    .into_iter()
                    .filter(|line| line != "T 0")
                    .collect::<Vec<_>>()
            };
            assert_eq!(
                without_unkey(super::fm::writes(&incoming)),
                without_unkey(incoming_writes)
            );
            assert_eq!(
                without_unkey(super::fm::writes(&outgoing)),
                without_unkey(outgoing_writes)
            );
            let e = engine_lock(&s.engine);
            assert_eq!(e.settings().active_radio, if confirmed { 1 } else { 0 });
            if confirmed {
                let saved: Settings =
                    serde_json::from_slice(&std::fs::read(&s.path).unwrap()).unwrap();
                assert_eq!(saved.dial_mhz, 50.260);
                assert_eq!(e.tier(), tempo_app::dto::Tier::Msk144);
                assert_eq!((e.rx_offset_hz(), e.tx_offset_hz()), (1500.0, 1500.0));
                assert_eq!(saved.active_radio, 1);
                assert_eq!(saved.radios[0].last_dial_mhz, original.dial_mhz);
            } else {
                assert_eq!(e.settings(), &original);
                assert!(!s.path.exists());
                assert_eq!(e.tier(), tempo_app::dto::Tier::Ft8);
                assert_eq!((e.rx_offset_hz(), e.tx_offset_hz()), (2200.0, 2400.0));
            }
            assert!(!e.tx_enabled());
            assert!(s.backend.played.is_empty());
        }
    }
}

#[test]
fn tier_without_a_band_channel_keeps_the_native_radio_and_frequency() {
    let _station = selection_test_lock();
    use tempo_app::settings::{RouteMode, RoutingRule};
    let peer = retuning_peer(432_174_000, "PKTUSB", |_, _| None);
    let mut s = configured_station(&peer, |settings| {
        settings.dial_mhz = 432.174;
        settings.band = "70cm".into();
        settings.routing_rules = vec![RoutingRule {
            mode: Some(RouteMode::Digital),
            radio: 1,
            ..RoutingRule::default()
        }];
    });
    s.state.last_dial = 432_174_000;
    let read = s.state.remote_read(&s.engine).unwrap();
    engine_lock(&s.engine).remote_observe_dial(Some(&read), Some(432_174_000));
    let receipt = s.queue_tier(tempo_app::dto::Tier::Ft4);
    assert!(engine_lock(&s.engine)
        .take_remote_radio_selection()
        .is_none());
    s.step();
    assert!(matches!(
        receipt.outcome(),
        Outcome::Applied {
            evidence: Evidence::RadioReadback
        }
    ));
    let e = engine_lock(&s.engine);
    assert_eq!(e.tier(), tempo_app::dto::Tier::Ft4);
    assert_eq!(e.settings().active_radio, 0);
    assert_eq!(e.settings().dial_hz(), 432_174_000);
    assert!(!e.tx_enabled());
    assert!(s.backend.played.is_empty());
}

#[test]
fn routed_workspace_enters_js8_only_after_confirmed_channel_handoff() {
    let _station = selection_test_lock();
    for warm in [false, true] {
        for confirmed in [false, true] {
            let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
            let incoming = retuning_peer(7_100_000, "LSB", move |line, _| {
                (!confirmed && line == "F 14078000").then(|| "RPRT 0\n".into())
            });
            let mut s = configured_station(&outgoing, |settings| {
                settings.radios[1].bands = vec!["20m".into()];
            });
            engine_lock(&s.engine).configure_remote_selection_host(true);
            engine_lock(&s.engine).set_rx_offset(2200.0);
            engine_lock(&s.engine).set_tx_offset(2400.0);
            let original = engine_lock(&s.engine).settings().clone();
            let pool = Arc::new(MonitorConnections::new(if warm {
                vec![connection(&s, &incoming)]
            } else {
                vec![]
            }));
            let receipt = apply_gesture(
                &mut s,
                &pool,
                |s| {
                    let receipt = {
                        let mut e = engine_lock(&s.engine);
                        let generation = e
                            .remote_monitor_observation()
                            .radio
                            .readings
                            .cat
                            .unwrap()
                            .connection_generation;
                        e.queue_remote_workspace(
                            tempo_app::engine::remote_radio::Workspace::Js8,
                            generation,
                            s.authority.permit(unexpired_deadline()).unwrap(),
                        )
                        .unwrap()
                    };
                    assert_eq!(engine_lock(&s.engine).settings(), &original);
                    receipt
                },
                |_| (Rig::rigctld(&incoming.address), None, Some(true)),
            );
            assert_eq!(
                matches!(
                    receipt.outcome(),
                    Outcome::Applied {
                        evidence: Evidence::RadioReadback
                    }
                ),
                confirmed,
                "{:?}",
                receipt.outcome()
            );
            if !confirmed {
                assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
            }
            let incoming_writes = super::fm::writes(&incoming);
            let outgoing_writes = super::fm::writes(&outgoing);
            assert_eq!(
                incoming_writes
                    .iter()
                    .filter(|line| line.starts_with("F "))
                    .collect::<Vec<_>>(),
                vec![&"F 14078000".to_string()]
            );
            assert!(!outgoing_writes
                .iter()
                .any(|line| line.starts_with("F ") || line.starts_with("M ")));
            let active_peer = if confirmed { &incoming } else { &outgoing };
            let reads = active_peer
                .lines
                .lock()
                .unwrap()
                .iter()
                .filter(|line| *line == "f")
                .count();
            let started = now_unix_ms();
            for delta in [200.0, 400.0, 800.0, 1600.0, 2400.0] {
                s.state
                    .step(
                        &s.engine,
                        &mut s.backend,
                        &mut s.rig,
                        &no_sinks(),
                        started + delta,
                        &mut mock_reopen_audio(),
                        &mut mock_reopen_rig(),
                        &mut StationSinks::new(),
                    )
                    .unwrap();
            }
            assert!(
                active_peer
                    .lines
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|line| *line == "f")
                    .count()
                    > reads,
                "the subsequent native ticks must perform actual dial polling"
            );
            let without_unkey = |lines: Vec<String>| {
                lines
                    .into_iter()
                    .filter(|line| line != "T 0")
                    .collect::<Vec<_>>()
            };
            assert_eq!(
                without_unkey(super::fm::writes(&incoming)),
                without_unkey(incoming_writes)
            );
            assert_eq!(
                without_unkey(super::fm::writes(&outgoing)),
                without_unkey(outgoing_writes)
            );
            let e = engine_lock(&s.engine);
            assert_eq!(e.settings().active_radio, if confirmed { 1 } else { 0 });
            if confirmed {
                let saved: Settings =
                    serde_json::from_slice(&std::fs::read(&s.path).unwrap()).unwrap();
                assert_eq!(saved.dial_mhz, 14.078);
                assert_eq!(e.tier(), tempo_app::dto::Tier::Js8);
                assert_eq!((e.rx_offset_hz(), e.tx_offset_hz()), (2200.0, 2400.0));
                assert_eq!(saved.active_radio, 1);
                assert_eq!(saved.radios[0].last_dial_mhz, original.dial_mhz);
            } else {
                assert_eq!(e.settings(), &original);
                assert!(!s.path.exists());
                assert_eq!(e.tier(), tempo_app::dto::Tier::Ft8);
                assert_eq!((e.rx_offset_hz(), e.tx_offset_hz()), (2200.0, 2400.0));
            }
            assert!(!e.tx_enabled());
            assert!(s.backend.played.is_empty());
        }
    }
}

#[test]
fn selection_worker_refuses_a_held_modem_and_an_explicit_later_gesture_can_succeed() {
    let _station = selection_test_lock();
    // It holds the modem itself; always taken after `selection_test_lock`, never before.
    let _one = crate::one_modem_holder();
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let incoming = retuning_peer(7_100_000, "LSB", |_, _| None);
    let mut s = configured_station(&outgoing, |settings| {
        settings.radios[1].bands = vec!["2m".into()];
    });
    engine_lock(&s.engine).configure_remote_selection_host(true);
    let before = engine_lock(&s.engine).settings().clone();
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));
    let receipt = s.queue_dial(145.225, "2m");
    let guard = loop {
        if let Some(guard) = tempo_app::engine::remote_selection::Ft8A7ResetGuard::try_acquire() {
            break guard;
        }
        std::thread::yield_now();
    };
    apply(&mut s, &pool, |_| {
        panic!("warm connection must be retained")
    });
    assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
    assert_eq!(engine_lock(&s.engine).settings(), &before);
    assert!(!s.path.exists());
    assert!(!engine_lock(&s.engine).tx_enabled());
    assert!(s.backend.played.is_empty());
    assert!(super::fm::writes(&incoming).contains(&"F 145225000".into()));
    drop(guard);
    // A separate, explicit request after releasing that same guard succeeds.
    // The first uncertain request is never retried by the owner. Some other
    // holder can take the mutex once this guard is released, so this gesture
    // goes through `apply_gesture` like any other success.
    let next = apply_gesture(
        &mut s,
        &pool,
        |s| s.queue_dial(145.225, "2m"),
        |_| panic!("returned connection must be reusable"),
    );
    assert!(matches!(
        next.outcome(),
        Outcome::Applied {
            evidence: Evidence::RadioReadback
        }
    ));
    assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
    assert_eq!(engine_lock(&s.engine).settings().active_radio, 1);
    assert!(s.path.exists());
}

#[test]
fn workspace_return_retains_the_original_connection_and_confirms_before_native_commit() {
    let _station = selection_test_lock();
    // It holds the modem itself; always taken after `selection_test_lock`, never before.
    let _one = crate::one_modem_holder();
    use tempo_app::dto::Tier;
    use tempo_app::engine::remote_radio::Workspace;
    use tempo_app::settings::{RouteMode, RoutingRule};
    for scenario in [
        "confirmed",
        "ignored",
        "revoked_before",
        "revoked_during",
        "busy",
        "save_failed",
    ] {
        let started = Instant::now();
        let mut attempt = 0;
        loop {
            if attempt > 0 {
                wait_for_free_modem();
            }
            attempt += 1;
            let adopted = matches!(scenario, "confirmed" | "save_failed");
            let authority = Arc::new(Revocation::default());
            let revoke = authority.clone();
            let peer = retuning_peer(14_250_000, "USB", move |line, _| {
                if line == "F 50260000" && scenario == "revoked_during" {
                    revoke.revoke();
                }
                (scenario == "ignored" && line == "F 50260000").then(|| "RPRT 0\n".into())
            });
            let mut s = configured_station(&peer, |_| {});
            {
                let mut e = engine_lock(&s.engine);
                e.set_radio_pegged(true);
                e.set_tier(Tier::Msk144);
                e.set_area("msg");
                e.set_operating_mode("phone", false);
                e.set_frequency(14.250, "20m", "USB");
                e.set_tx_enabled(false);
                e.set_routing_rules(vec![
                    RoutingRule {
                        bands: vec!["6m".into()],
                        mode: Some(RouteMode::Digital),
                        radio: 0,
                        ..RoutingRule::default()
                    },
                    RoutingRule {
                        mode: Some(RouteMode::Digital),
                        radio: 1,
                        ..RoutingRule::default()
                    },
                ]);
                e.set_radio_pegged(false);
                e.configure_remote_selection_host(true);
                e.take_immediate_retune();
            }
            s.state.last_dial = 14_250_000;
            s.state.last_mode = "USB".into();
            let read = s.state.remote_read(&s.engine).unwrap();
            let (original, receipt) = {
                let mut e = engine_lock(&s.engine);
                e.remote_observe_cat(Some(&read), Some(true));
                e.remote_observe_dial(Some(&read), Some(14_250_000));
                e.remote_observe_mode(Some(&read), Some("USB"));
                e.remote_observe_ptt(Some(&read), Some(false));
                let original = e.settings().clone();
                let generation = e
                    .remote_monitor_observation()
                    .radio
                    .readings
                    .cat
                    .unwrap()
                    .connection_generation;
                let receipt = e
                    .queue_remote_workspace(
                        Workspace::Ft,
                        generation,
                        authority.permit(unexpired_deadline()).unwrap(),
                    )
                    .unwrap();
                (original, receipt)
            };
            assert_eq!(receipt.outcome(), Outcome::Pending);
            if scenario == "revoked_before" {
                authority.revoke();
            }
            if scenario == "save_failed" {
                std::fs::create_dir_all(&s.path).unwrap();
            }
            let modem = (scenario == "busy").then(|| loop {
                if let Some(guard) =
                    tempo_app::engine::remote_selection::Ft8A7ResetGuard::try_acquire()
                {
                    break guard;
                }
                std::thread::yield_now();
            });
            let pool = Arc::new(MonitorConnections::new(vec![]));
            let pending = AtomicBool::new(false);
            let mut active = 0;
            let notifications = std::cell::Cell::new(0);
            let refusals = modem_busy_refusals();
            s.state.apply_remote_selection(
                &s.engine,
                &pool,
                &mut s.rig,
                &mut s.backend,
                &mut active,
                &pending,
                |_| panic!("returning workspace must retain the original physical connection"),
                || {
                    assert!(s.engine.try_lock().is_ok());
                    assert!(pool.try_lock().is_ok());
                    notifications.set(notifications.get() + 1);
                },
            );
            drop(modem);
            // Every case but "busy" means the worker to find the modem free at its commit, but the
            // mutex is the process's: a test elsewhere encoding or decoding can hold it at that
            // moment, and the worker then refuses exactly as "busy" shows. That refusal is not
            // this case's subject, so the case is set up and run again from the start, as
            // `apply_gesture` issues a gesture again.
            if scenario != "busy" && modem_busy_refusals() != refusals {
                assert!(
                    started.elapsed() < GESTURE_PATIENCE,
                    "{scenario}: the modem mutex was held elsewhere on all {attempt} attempts in {GESTURE_PATIENCE:?}"
                );
                continue;
            }
            assert_eq!(active, 0);
            assert_eq!(
                notifications.get(),
                usize::from(adopted),
                "{scenario}: {:?}",
                receipt.outcome()
            );
            assert!(!pending.load(Ordering::Relaxed));
            assert!(pool.lock().unwrap().is_empty());
            assert!(!s.state.force_audio_rebuild);
            assert_eq!(s.state.remote_radio_id, Some(0));
            let before_poll = super::fm::writes(&peer);
            assert_eq!(
                before_poll
                    .iter()
                    .filter(|line| line.starts_with("F "))
                    .map(String::as_str)
                    .collect::<Vec<_>>(),
                if scenario == "revoked_before" {
                    vec![]
                } else {
                    vec!["F 50260000"]
                }
            );
            if adopted {
                if scenario == "save_failed" {
                    assert!(matches!(receipt.outcome(), Outcome::Unknown { .. }));
                } else {
                    assert_eq!(
                        receipt.outcome(),
                        Outcome::Applied {
                            evidence: Evidence::RadioReadback
                        }
                    );
                }
                let e = engine_lock(&s.engine);
                assert_eq!(e.tier(), Tier::Msk144);
                assert_eq!(e.settings().dial_hz(), 50_260_000);
                assert_eq!(e.settings().audio_in, original.audio_in);
                if scenario != "save_failed" {
                    let saved: Settings =
                        serde_json::from_slice(&std::fs::read(&s.path).unwrap()).unwrap();
                    assert_eq!(&saved, e.settings());
                }
                assert_ne!(
                    e.settings().radios[1].last_dial_mhz,
                    original.radios[1].last_dial_mhz,
                    "intermediate native profile must be banked"
                );
                assert!(!s.state.remote_retune_uncertain);
            } else {
                assert_eq!(
                    matches!(receipt.outcome(), Outcome::Unknown { .. }),
                    scenario != "revoked_before"
                );
                assert_eq!(engine_lock(&s.engine).settings(), &original);
                assert!(!s.path.exists());
                assert_eq!(
                    s.state.remote_retune_uncertain,
                    scenario != "revoked_before"
                );
            }
            let reads = peer
                .lines
                .lock()
                .unwrap()
                .iter()
                .filter(|line| *line == "f")
                .count();
            let started = now_unix_ms();
            for delta in [200.0, 400.0, 800.0, 1600.0, 2400.0] {
                s.state
                    .step(
                        &s.engine,
                        &mut s.backend,
                        &mut s.rig,
                        &no_sinks(),
                        started + delta,
                        &mut |_| panic!("unchanged capture must stay open"),
                        &mut |_, _| panic!("unchanged radio must stay open"),
                        &mut StationSinks::new(),
                    )
                    .unwrap();
            }
            assert!(
                peer.lines
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|line| *line == "f")
                    .count()
                    > reads
            );
            if !adopted {
                // Ordinary observation still follows the physical dial after an
                // uncertain write. It must not adopt the requested workspace or
                // profile changes, nor command a retry to reconcile the mismatch.
                let e = engine_lock(&s.engine);
                let mut observed = original.clone();
                let (hz, band) = match scenario {
                    "ignored" => (14_250_650, "20m"),
                    "revoked_before" => (14_250_000, "20m"),
                    _ => (50_260_000, "6m"),
                };
                observed.dial_mhz = hz as f64 / 1_000_000.0;
                observed.band = band.into();
                assert_eq!(e.settings(), &observed, "{scenario}");
                assert_eq!(e.tier(), Tier::TempoFast);
            }
            let after_poll = super::fm::writes(&peer);
            assert!(
                after_poll[before_poll.len()..]
                    .iter()
                    .all(|line| line == "T 0"),
                "no deferred workspace writes: {after_poll:?}"
            );
            assert!(!engine_lock(&s.engine).tx_enabled());
            assert!(s.backend.played.is_empty());
            break;
        }
    }
}

#[test]
fn a_selection_whose_command_window_ends_mid_handoff_is_never_adopted() {
    // The positive control for `unexpired_deadline`: the same worker, warm
    // connection and handoff, but the incoming radio answers its dial write
    // only after the command window is over.
    let _station = selection_test_lock();
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let window = Arc::new(Mutex::new(None::<Instant>));
    let answer_after = window.clone();
    let incoming = retuning_peer(7_100_000, "LSB", move |line, _| {
        if line.starts_with("F ") {
            let until = answer_after.lock().unwrap().expect("queued window");
            while Instant::now() <= until {
                std::thread::sleep(Duration::from_millis(5));
            }
        }
        None
    });
    let mut s = station(&outgoing);
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));
    let receipt = {
        let mut e = engine_lock(&s.engine);
        let generation = e
            .remote_monitor_observation()
            .radio
            .readings
            .cat
            .unwrap()
            .connection_generation;
        let permit = s
            .authority
            .permit(Instant::now() + Duration::from_millis(300))
            .unwrap();
        *window.lock().unwrap() = Some(permit.deadline());
        e.queue_remote_radio_selection(1, generation, permit)
            .unwrap()
    };
    apply(&mut s, &pool, |_| panic!("warm radio must be reused"));
    // Refused before any write, or uncertain after one: never applied.
    assert!(
        matches!(
            receipt.outcome(),
            Outcome::Rejected {
                reason: Reason::AuthorityExpired
            } | Outcome::Unknown {
                reason: Reason::HardwareUnconfirmed
            }
        ),
        "{:?}",
        receipt.outcome()
    );
    assert_eq!(engine_lock(&s.engine).settings().active_radio, 0);
    assert_eq!(s.state.remote_radio_id, Some(0));
    assert!(!s.path.exists());
    assert_eq!(pool.lock().unwrap()[0].id, 1);
}

/// ★ A radio that keys RTS/DTR on its CAT port is never selected through its monitor's
/// connection. Its keying rides the daemon (`ptt_mode_for` → Cat), and the monitor started that
/// daemon without `-P`, so it would key by the model's default PTT type instead of the line the
/// operator chose. The selection opens it fresh, through the selection opener, which starts the
/// daemon keying that line (`open_selection`).
#[test]
fn a_radio_that_keys_on_its_cat_port_is_opened_fresh_not_taken_from_its_monitor() {
    let _station = selection_test_lock();
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let incoming = retuning_peer(7_100_000, "LSB", |_, _| None);
    let mut s = configured_station(&outgoing, |settings| {
        settings.radios[1].ptt_method = "rts".into();
        settings.radios[1].ptt_serial_port = String::new();
    });
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));
    let opened = std::cell::RefCell::new(Vec::new());
    let receipt = apply_gesture(
        &mut s,
        &pool,
        |s| {
            // Counted per selection: a refused attempt opened the radio fresh as well.
            opened.borrow_mut().clear();
            queue(s, 1)
        },
        |t| {
            opened.borrow_mut().push(t.clone());
            (Rig::rigctld(&incoming.address), None, Some(true))
        },
    );
    assert_eq!(
        receipt.outcome(),
        Outcome::Applied {
            evidence: Evidence::RadioReadback
        }
    );
    let opened = opened.into_inner();
    assert_eq!(
        opened.len(),
        1,
        "opened fresh, not taken from its monitor connection"
    );
    assert!(
        keys_on_the_cat_port(&opened[0]),
        "…as the radio that keys on its CAT port"
    );
    assert_eq!(
        s.rig.ptt_mode(),
        &PttMode::Cat,
        "it keys through the daemon it was opened with"
    );
}

/// Two radios keying through ONE controller port, RTS for radio 0 and DTR for radio 1 (SO2R).
/// Radio 0 is the loop's, keyed as the loop opened it.
#[cfg(feature = "serial")]
fn so2r_station(peer: &Peer, port: &str) -> Station {
    let mut s = configured_station(peer, |settings| {
        for (radio, line) in [(0, "rts"), (1, "dtr")] {
            settings.radios[radio].ptt_method = line.into();
            settings.radios[radio].ptt_serial_port = port.into();
        }
    });
    s.rig.set_ptt_mode(ptt_mode_for(&s.state.applied));
    s
}

/// Key the loop's radio and read the shared port: `keyed` is what its lines must show.
#[cfg(feature = "serial")]
fn key_on_the_shared_port(
    s: &mut Station,
    port: &str,
    radio: u32,
    keyed: crate::control_line::fake_ports::State,
) {
    if let Err(e) = s.rig.ptt(true) {
        panic!("radio {radio} keys on the shared port: {e}");
    }
    assert_eq!(
        crate::control_line::fake_ports::state(port),
        keyed,
        "radio {radio} keys on its own line, and only on it"
    );
    s.rig.ptt(false).unwrap();
}

/// ★ SO2R from a Remote browser: a selection hands the shared keying port over, both ways. The
/// outgoing radio is unkeyed and only then lets go of the port; the incoming radio's unkey then
/// opens it, and each radio keys on its own line. A port opens exclusively, as a real one does:
/// while the outgoing radio held it, the incoming radio's unkey got "Access is denied." and
/// every such selection was refused.
#[cfg(feature = "serial")]
#[test]
fn two_radios_sharing_one_keying_port_are_each_selected_and_key_on_their_own_line() {
    use crate::control_line::fake_ports::{self, State};
    const PORT: &str = "tempo-test-remote-so2r";
    let _station = selection_test_lock();
    fake_ports::install(PORT);
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let incoming = retuning_peer(7_100_000, "LSB", |_, _| None);
    let mut s = so2r_station(&outgoing, PORT);
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));

    let first = apply_gesture(
        &mut s,
        &pool,
        |s| queue(s, 1),
        |_| panic!("warm radio must be reused"),
    );
    assert_eq!(
        first.outcome(),
        Outcome::Applied {
            evidence: Evidence::RadioReadback
        },
        "radio 1 is selected"
    );
    key_on_the_shared_port(
        &mut s,
        PORT,
        1,
        State {
            held: true,
            rts: false,
            dtr: true,
        },
    );

    // Back to radio 0, from the browser again, once the loop has read the radio it now owns.
    s.step();
    let read = s.state.remote_read(&s.engine).unwrap();
    let hz = s.rig.read_freq().unwrap();
    let mode = s.rig.read_mode().unwrap();
    let keyed = s.rig.read_ptt().unwrap();
    {
        let mut e = engine_lock(&s.engine);
        e.remote_observe_cat(Some(&read), Some(true));
        e.remote_observe_dial(Some(&read), Some(hz));
        e.remote_observe_mode(Some(&read), Some(&mode));
        e.remote_observe_ptt(Some(&read), Some(keyed));
    }
    let second = apply_gesture(
        &mut s,
        &pool,
        |s| queue(s, 0),
        |_| (Rig::rigctld(&outgoing.address), None, Some(true)),
    );
    assert_eq!(
        second.outcome(),
        Outcome::Applied {
            evidence: Evidence::RadioReadback
        },
        "radio 0 is selected back"
    );
    key_on_the_shared_port(
        &mut s,
        PORT,
        0,
        State {
            held: true,
            rts: true,
            dtr: false,
        },
    );
}

/// ★ …and a selection REFUSED after the incoming radio's unkey opened the shared port gives the
/// port back with that radio: the radio still active keys on its own line. A refused radio that
/// kept the port in the pool would leave the active radio unable to key at all.
#[cfg(feature = "serial")]
#[test]
fn a_refused_selection_gives_the_shared_keying_port_back() {
    use crate::control_line::fake_ports::{self, State};
    const PORT: &str = "tempo-test-remote-so2r-refused";
    let _station = selection_test_lock();
    fake_ports::install(PORT);
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    // The incoming radio refuses its retune, which comes after its unkey.
    let incoming = retuning_peer(7_100_000, "LSB", |line, _| {
        line.starts_with("F ").then(|| "RPRT -1\n".into())
    });
    let mut s = so2r_station(&outgoing, PORT);
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));
    let receipt = queue(&s, 1);
    apply(&mut s, &pool, |_| panic!("warm radio must be reused"));
    assert!(
        !matches!(receipt.outcome(), Outcome::Applied { .. }),
        "premise: refused, {:?}",
        receipt.outcome()
    );
    assert_eq!(engine_lock(&s.engine).settings().active_radio, 0);
    assert!(
        writes(&incoming).iter().any(|line| line.starts_with("F ")),
        "premise: refused at the incoming radio's retune, after its unkey: {:?}",
        writes(&incoming)
    );
    key_on_the_shared_port(
        &mut s,
        PORT,
        0,
        State {
            held: true,
            rts: true,
            dtr: false,
        },
    );
}

/// ★ A selection from a Remote browser is a switch, so the radio being left is told to stop a
/// voice memory it may be playing, right after its unkey and its CW flush. Afterwards every stop
/// Nexus has reaches the radio selected.
#[test]
fn a_selection_stops_the_outgoing_radios_voice_memory_after_its_unkey() {
    let _station = selection_test_lock();
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let incoming = retuning_peer(7_100_000, "LSB", |_, _| None);
    let mut s = station(&outgoing);
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));
    // A refused attempt already unkeyed the outgoing radio, so its lines are dropped before each
    // attempt: the order checked below is the applied selection's own.
    let receipt = apply_gesture(
        &mut s,
        &pool,
        |s| {
            outgoing.lines.lock().unwrap().clear();
            queue(s, 1)
        },
        |_| panic!("warm radio must be reused"),
    );
    assert_eq!(
        receipt.outcome(),
        Outcome::Applied {
            evidence: Evidence::RadioReadback
        },
        "premise: the Icom is selected"
    );
    let lines = outgoing.lines.lock().unwrap().clone();
    let at = |cmd: &str| lines.iter().position(|line| line == cmd);
    let (unkey, morse, voice) = (at("T 0"), at("\\stop_morse"), at("\\stop_voice_mem"));
    assert!(
        unkey.is_some() && morse.is_some(),
        "premise: the unkey and the CW flush: {lines:?}"
    );
    assert!(
        voice.is_some(),
        "the radio being left is told to stop its voice memory: {lines:?}"
    );
    assert!(
        unkey < voice && morse < voice,
        "…after its unkey and its CW flush: {lines:?}"
    );
    assert!(
        !incoming
            .lines
            .lock()
            .unwrap()
            .iter()
            .any(|line| line == "\\stop_voice_mem"),
        "…and only that radio"
    );
}

/// ★ …and a Stop TX pressed for the radio being left, whose voice-memory stop the loop has not
/// sent yet when the selection commits, is spent by the selection's own stop to that radio. The
/// selection hands the loop over itself, so no loop handoff runs after it: left pending, that
/// stop would go to the radio selected at the end of the tick.
#[test]
fn a_selection_spends_a_pending_stop_tx_voice_memory_stop_on_the_radio_left() {
    let _station = selection_test_lock();
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let incoming = retuning_peer(7_100_000, "LSB", |_, _| None);
    let mut s = station(&outgoing);
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));
    let receipt = apply_gesture(
        &mut s,
        &pool,
        |s| {
            outgoing.lines.lock().unwrap().clear();
            // Stop TX, pressed this tick: its voice-memory stop waits for the end of the tick.
            engine_lock(&s.engine).halt_tx();
            queue(s, 1)
        },
        |_| panic!("warm radio must be reused"),
    );
    assert_eq!(
        receipt.outcome(),
        Outcome::Applied {
            evidence: Evidence::RadioReadback
        },
        "premise: the Icom is selected"
    );
    let stops = |lines: &Mutex<Vec<String>>| {
        lines
            .lock()
            .unwrap()
            .iter()
            .filter(|line| *line == "\\stop_voice_mem")
            .count()
    };
    assert_eq!(
        stops(&outgoing.lines),
        1,
        "premise: the radio left is told to stop, once"
    );
    assert!(
        !engine_lock(&s.engine).take_voice_mem_halt(),
        "the Stop TX's voice-memory stop is spent: the end of the tick sends the radio selected none"
    );
    assert_eq!(
        stops(&incoming.lines),
        0,
        "…and the radio selected gets none"
    );
}

/// ⭐ A REMOTE SELECTION KNOWS NEXUS'S OWN CAT BROKER, AS THE ACTIVE RADIO DOES. The incoming radio
/// is NET rigctl at the broker's own port (a clash an older build could store; the status lane
/// says it). The transport the selection hands its opener names that port as the broker's, so the
/// direct share leaves it alone. It used to drop the broker's port, and the direct share took
/// Nexus itself for the radio. The value is (the broker's port in the transport, the address the
/// direct share would take).
#[test]
fn a_remote_selection_knows_nexuss_own_cat_broker() {
    let _station = selection_test_lock();
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let incoming = retuning_peer(7_100_000, "LSB", |_, _| None);
    let mut s = configured_station(&outgoing, |settings| {
        let broker = settings.cat_broker_port;
        let radio = &mut settings.radios[1];
        radio.rig_model = 2;
        radio.rig_conn = "network".into();
        radio.rig_addr = format!("127.0.0.1:{broker}");
    });
    let pool = Arc::new(MonitorConnections::new(vec![]));
    let mut held = 0;
    handoff_if_switched(
        &s.engine,
        &pool,
        &mut s.rig,
        &mut s.backend,
        &mut s.state,
        &mut held,
        &AtomicBool::new(false),
    );
    let handed = std::cell::RefCell::new(None);
    apply_gesture(
        &mut s,
        &pool,
        |s| queue(s, 1),
        |t| {
            handed.replace(Some((
                t.broker_self_port,
                net_rigctld_shared_directly(t).map(str::to_string),
            )));
            (Rig::rigctld(&incoming.address), None, Some(true))
        },
    );
    let broker = engine_lock(&s.engine).settings().cat_broker_port;
    assert_eq!(handed.into_inner(), Some((Some(broker), None)));
}

/// ⛔ A REMOTE SELECTION THAT ADOPTS THE NEXT RADIO ENDS THE EPISODE OF THE RADIO IT LEAVES, as
/// the switch's own adoption does (`unkey_unconfirmed`). An unkey the outgoing radio owed and has
/// since confirmed, on a tick whose watch has not seen it yet, is that radio's and goes with it:
/// carried onto the incoming radio it stood for good where that radio's release confirms nothing,
/// and the next unconfirmed unkey there was said at once instead of after the threshold.
#[test]
fn a_selection_ends_the_outgoing_radios_unkey_episode() {
    let _station = selection_test_lock();
    let outgoing = retuning_peer(14_074_000, "PKTUSB", |_, _| None);
    let incoming = retuning_peer(7_100_000, "LSB", |_, _| None);
    let mut s = station(&outgoing);
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));
    let mut held = 0;
    handoff_if_switched(
        &s.engine,
        &pool,
        &mut s.rig,
        &mut s.backend,
        &mut s.state,
        &mut held,
        &AtomicBool::new(false),
    );
    // The outgoing radio took its owed unkey; the episode and its line are still up.
    s.rig.ptt(false).unwrap();
    assert!(!s.rig.keyed && s.rig.last_release_confirmed(), "premise");
    s.state.unkey_owed_since = Some(0.0);
    s.state.unkey_owed_said = true;
    s.state.err_owner = ErrOwner::Ptt;
    engine_lock(&s.engine).set_audio_error(Some((
        AudioErrorKind::UnkeyUnconfirmed,
        "The radio has not confirmed it stopped transmitting.".into(),
    )));
    let receipt = apply_gesture(
        &mut s,
        &pool,
        |s| queue(s, 1),
        |_| (Rig::rigctld(&incoming.address), None, Some(true)),
    );
    assert_eq!(
        receipt.outcome(),
        Outcome::Applied {
            evidence: Evidence::RadioReadback
        }
    );
    assert_eq!(s.state.remote_radio_id, Some(1), "premise: adopted");
    assert_eq!(
        s.state.unkey_owed_since, None,
        "the outgoing radio's episode rode onto the incoming radio"
    );
    assert!(!s.state.unkey_owed_said);
    assert_eq!(engine_lock(&s.engine).audio_error_kind(), None);
}

/// ⛔ Another band's shift and tone are held back on the radio selected: it is told no shift and no
/// tone, and nothing of the repeater again after it.
#[test]
fn a_radio_selected_on_another_band_is_told_no_shift() {
    let _station = selection_test_lock();
    let outgoing = retuning_peer(146_940_000, "FM", |_, _| None);
    let held = Mutex::new(("None".to_string(), "0".to_string(), "0".to_string()));
    let incoming = retuning_peer(446_500_000, "FM", move |line, _| {
        let mut held = held.lock().unwrap();
        let at = match line.chars().next()? {
            'r' | 'R' => &mut held.0,
            'o' | 'O' => &mut held.1,
            'c' | 'C' => &mut held.2,
            _ => return None,
        };
        match line.split_once(' ') {
            Some((_, value)) => *at = value.into(),
            None => return Some(format!("{at}\n")),
        }
        Some("RPRT 0\n".into())
    });
    let mut s = configured_station(&outgoing, |settings| {
        settings.operating_mode = tempo_app::settings::OperatingMode::Phone;
        settings.phone_mode = "FM".into();
        (settings.dial_mhz, settings.band) = (146.94, "2m".into());
        settings.rptr_shift = "minus".into();
        settings.rptr_offset_override_hz = 600_000;
        settings.ctcss_tone_hz = 103.5;
        settings.rptr_memory_mhz = 146.94;
        settings.radios[1].last_dial_mhz = 446.0;
        settings.radios[1].last_band = "70cm".into();
    });
    let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &incoming)]));
    let receipt = apply_gesture(
        &mut s,
        &pool,
        |s| queue(s, 1),
        |_| panic!("warm radio must be reused"),
    );
    let evidence = Evidence::RadioReadback;
    assert_eq!(receipt.outcome(), Outcome::Applied { evidence });
    s.step();
    s.step();
    let lines = incoming.lines.lock().unwrap();
    let told: Vec<_> = lines
        .iter()
        .filter(|l| ["R ", "O ", "C "].iter().any(|p| l.starts_with(p)))
        .collect();
    assert_eq!(told, ["O 5000000"], "it was on no shift and no tone");
}

/// A CHANGE OF RADIO FROM REMOTE, AWAY FROM AN IC-746PRO ON FT8 AND BACK TO IT. Hamlib reads its
/// `PKTUSB` as `USB`; the radio left is still unkeyed and the one arriving is still put on FT8, and
/// Nexus holds its mode as `PKTUSB`. CONTROL: the same radio really in LSB is left alone, refused.
#[test]
fn a_remote_selection_leaves_an_ic746pro_on_ft8_and_comes_back_to_it() {
    let _station = selection_test_lock();
    for (reads, applied) in [("USB", true), ("LSB", false)] {
        let ic746pro = retuning_peer(14_074_000, reads, crate::rig::remote_tests::plain_reading);
        let other = retuning_peer(7_074_000, "PKTUSB", |_, _| None);
        let mut s = configured_station(&ic746pro, |settings| settings.radios[0].rig_model = 3046);
        s.state.applied = Transport::from_settings(engine_lock(&s.engine).settings());
        assert_eq!(s.state.applied.rig_model, 3046, "premise");
        let _ = probe_cat(&mut s.rig, &s.state.applied);
        let pool = Arc::new(MonitorConnections::new(vec![connection(&s, &other)]));
        let select = |s: &mut Station, id| {
            let warm = |_: &Transport| panic!("both radios are connected");
            let receipt = apply_gesture(s, &pool, |s| queue(s, id), warm);
            let done = matches!(receipt.outcome(), Outcome::Applied { .. });
            assert_eq!(
                done,
                applied,
                "{reads}, radio {id}: {:?}",
                receipt.outcome()
            );
        };
        select(&mut s, 1);
        if !applied {
            assert!(writes(&ic746pro).is_empty() && writes(&other).is_empty());
            continue;
        }
        assert_eq!(s.state.remote_radio_id, Some(1));
        s.step();
        s.read_now();
        ic746pro.lines.lock().unwrap().clear();
        select(&mut s, 0);
        assert_eq!(s.state.remote_radio_id, Some(0));
        assert_eq!(s.state.last_mode, "PKTUSB");
        assert_eq!(s.state.last_dial, 14_074_000);
        let lines = ic746pro.lines.lock().unwrap();
        let mode = lines.iter().position(|l| l.starts_with("M PKTUSB"));
        let flag = lines.iter().position(|l| l.ends_with(":x1a:x06:x01:xfd"));
        assert!(mode.is_some() && mode < flag, "USB-D: {lines:?}");
    }
}
