//! ⛔ A stop and a change of radio at once: what a stop let go of, what the change left behind, and what
//! was asked for after both are three things. The new press keys the new radio or is said, the old one
//! goes nowhere, and nothing Nexus sends by itself after a stop or a drop reaches a radio it was not for.
use super::holds::asked_again;
use super::*;
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

/// Stop TX, as the button does it.
pub(super) fn stop_tx(e: &mut Engine) {
    e.halt_tx();
    e.note_stop_tx_pressed();
}

pub(super) fn off_and_on(e: &mut Engine) {
    e.set_tx_enabled_by_operator(false);
    e.set_tx_enabled_by_operator(true);
}

/// ⛔ The key of an older press waits for the answer of a radio that has stopped answering; meanwhile
/// the operator stops, or turns TX off and on, and changes the radio, in either order, and presses
/// again. The older press goes nowhere, on neither radio, and the new one keys the new radio, though
/// the one left never answers again.
#[test]
fn a_stop_and_a_change_while_the_old_key_waits_keep_the_press_made_after_them() {
    let asked = AtomicUsize::new(0);
    on_every_waiting_road(|road| {
        if [Ft, Js8, Sstv].contains(&road) {
            return Ok(()); // these ask nothing ahead of the key, or take no second one
        }
        for (name, stop) in [
            ("Stop TX", stop_tx as fn(&mut Engine)),
            ("TX Off, On", off_and_on),
        ] {
            for stop_first in [true, false] {
                for silent_for_good in [false, true] {
                    let row = format!(
                        "{name}, ahead of the change {stop_first}, silent for good {silent_for_good}"
                    );
                    let meanwhile = |b: &Bench| {
                        let (engine, a, to) = (b.s.engine.clone(), b.s.a.clone(), b.s.b_id);
                        move || {
                            a.lock().unwrap().dead = silent_for_good;
                            let mut e = engine.lock().unwrap();
                            if stop_first {
                                stop(&mut e);
                            }
                            e.set_active_radio(to);
                            if !stop_first {
                                stop(&mut e);
                            }
                        }
                    };
                    let (mut b, taken) = [2, 1, 3, 4]
                        .into_iter()
                        .find_map(|leaves| asked_again(road, leaves, meanwhile))
                        .ok_or(format!("{row}: premise, never asked"))?;
                    if !taken {
                        return Err(format!("{row}: premise, refused"));
                    }
                    asked.fetch_add(1, SeqCst);
                    let (a, new) = (b.s.a.clone(), b.s.b.clone());
                    if !b.keys_within(&new) {
                        return Err(format!("{row}: lost, {:?}, {:?}", b.told(), b.line()));
                    }
                    b.run(2_000.0);
                    let keys = Bench::keys(&new);
                    if road == CwRadio && keys != ["b TEST"] {
                        return Err(format!("{row}: the older one too, {keys:?}"));
                    }
                    if !Bench::keys(&a).is_empty() {
                        return Err(format!("{row}: the radio left was keyed"));
                    }
                }
            }
        }
        Ok(())
    });
    assert_eq!(asked.load(SeqCst), 12 * 8, "premise");
}

/// ⛔ The same for continuous RTTY where a keyline carries it: put on again after the change, alone or
/// with a stop, it is not dropped with the older one's key.
#[cfg(all(target_os = "linux", feature = "serial"))]
#[test]
fn a_new_latch_on_a_keyline_made_after_the_change_is_not_lost() {
    use super::holds::asked_again_on;
    use crate::control_line::fake_ports;
    let port = "/dev/fake-joined-fsk";
    fake_ports::install(port);
    let _modem = super::super::super::remote_radio::selection::selection_test_lock();
    for (name, stop) in [
        ("no stop", None),
        ("Stop TX", Some(stop_tx as fn(&mut Engine))),
        ("TX Off, On", Some(off_and_on)),
    ] {
        let ready = || {
            let mut b = Bench::new(RttyLatch, true);
            {
                let mut e = b.s.engine.lock().unwrap();
                for radio in [b.s.b_id, 0] {
                    e.set_active_radio(radio);
                    let mut set = e.settings().clone();
                    set.rtty_backend = "fsk".into();
                    set.rtty_fsk_port = port.into();
                    set.rtty_fsk_line = "dtr".into();
                    e.apply_settings(set);
                }
            }
            b.run(3_000.0);
            b
        };
        let meanwhile = |b: &Bench| {
            let (engine, to) = (b.s.engine.clone(), b.s.b_id);
            move || {
                let mut e = engine.lock().unwrap();
                if let Some(stop) = stop {
                    stop(&mut e);
                }
                e.set_active_radio(to);
            }
        };
        let (mut b, taken) = [2, 1, 3, 4]
            .into_iter()
            .find_map(|leaves| asked_again_on(ready(), RttyLatch, leaves, meanwhile))
            .expect("premise: never asked");
        assert!(taken, "{name}: premise, refused");
        let (a, new) = (b.s.a.clone(), b.s.b.clone());
        assert!(b.keys_within(&new), "{name}: lost, {:?}", b.told());
        assert!(b.s.state.rtty_keyer.is_some(), "{name}: premise, a keyline");
        assert_eq!(Bench::keys(&a), [] as [String; 0], "{name}");
    }
}

/// How many unkeys `radio` has been sent.
fn unkeys(radio: &Mutex<Radio>) -> usize {
    let radio = radio.lock().unwrap();
    radio.asked.iter().filter(|l| *l == "T 0").count()
}

/// [`Bench::run`] beside the wall clock, which the watch for a late key goes by.
pub(super) fn run_for_real(b: &mut Bench, ms: u64) {
    let until = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < until {
        b.tick();
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// A PTT over on radio A that leaves Nexus on its guard for a late copy of its key: ended by Stop TX, or
/// keyed so slowly that the CAT server may have sent the key twice.
fn an_over_to_watch(b: &mut Bench, slow: bool) {
    let a = b.s.a.clone();
    if slow {
        a.lock().unwrap().at_each_line = Some(Arc::new(|line: &str| {
            if line == "T 1" {
                std::thread::sleep(Duration::from_millis(500));
            }
        }));
    }
    Bench::press(Ptt, &b.s.engine);
    assert!(b.keys_within(&a), "premise");
    run_for_real(b, 100);
    let mut e = b.s.engine.lock().unwrap();
    if slow {
        e.set_ptt(false);
    } else {
        stop_tx(&mut e);
    }
}

/// ⛔ The ten seconds in which Nexus unkeys a late key by itself are about the radio that key went to.
/// Another radio put in use meanwhile is at the operator's microphone and nobody else's: never unkeyed.
/// Nor is the first one, come back to once they are over.
#[test]
fn the_watch_for_a_late_key_never_reaches_the_radio_changed_to() {
    let _modem = super::super::super::remote_radio::selection::selection_test_lock();
    std::thread::scope(|s| {
        for slow in [false, true] {
            for change in [
                "none",
                "there",
                "there, opened afresh",
                "there and back later",
            ] {
                s.spawn(move || {
                    let row = format!("slow key {slow}, change: {change}");
                    let mut b = Bench::new(Ptt, true);
                    let (a, mut new, to) = (b.s.a.clone(), b.s.b.clone(), b.s.b_id);
                    an_over_to_watch(&mut b, slow);
                    if change == "none" {
                        // The control: here it is unkeyed.
                        run_for_real(&mut b, 700);
                        let before = unkeys(&a);
                        a.lock().unwrap().mic = true;
                        run_for_real(&mut b, 3_000);
                        assert!(unkeys(&a) > before, "{row}: premise");
                        return;
                    }
                    // In the very moment of the release, ahead of the loop's next look at the rig.
                    b.s.engine.lock().unwrap().set_active_radio(to);
                    if change == "there, opened afresh" {
                        b.s.pool.lock().unwrap().clear();
                        let (addr, _, opened) = serve(Radio {
                            vfo_a: 7_200_000,
                            ..Radio::default()
                        });
                        b.s.tick_opening(Some(&addr));
                        new = opened;
                    }
                    run_for_real(&mut b, 300);
                    if change == "there and back later" {
                        run_for_real(&mut b, 10_500);
                        b.s.engine.lock().unwrap().set_active_radio(0);
                        run_for_real(&mut b, 300);
                        new = a;
                    }
                    let before = unkeys(&new);
                    new.lock().unwrap().mic = true;
                    run_for_real(&mut b, 4_000);
                    assert_eq!(unkeys(&new) - before, 0, "{row}: the microphone was cut");
                });
            }
        }
    });
}

/// ⛔ The operator is talking at the radio's own microphone, and a press in Nexus waits behind it until
/// its ten seconds are over. Nexus drops that press, and only that: it is no stop, and the radio, which
/// Nexus keyed earlier, is sent no unkey.
#[test]
fn a_press_dropped_after_its_ten_seconds_leaves_the_radios_own_microphone_alone() {
    let waited = AtomicUsize::new(0);
    on_every_waiting_road(|road| {
        if [Ft, Js8, Sstv, CwRadio].contains(&road) {
            return Ok(()); // armed as ever, or never keyed by a PTT of Nexus's
        }
        for changed in [false, true] {
            let row = format!("there and back {changed}");
            let mut b = Bench::new(road, true);
            b.on_the_tests_clock();
            let (a, to) = (b.s.a.clone(), b.s.b_id);
            if !changed {
                b.split_on();
            }
            Bench::press(road, &b.s.engine);
            if !b.keys_within(&a) {
                return Err(format!("{row}: premise, never keyed"));
            }
            b.run(200.0);
            // Let go of by itself, not stopped: nothing of this is watched for.
            b.s.engine
                .lock()
                .unwrap()
                .halt_tx_for_context_change("the end of the first over");
            b.run(3_000.0);
            if a.lock().unwrap().keyed {
                return Err(format!("{row}: premise, still keyed"));
            }
            a.lock().unwrap().mic = true;
            b.run(1_500.0); // long enough for its answer to be read
            if changed {
                let mut e = b.s.engine.lock().unwrap();
                e.set_active_radio(to);
                let mut saved = e.settings().clone();
                saved.active_radio = 0;
                saved.sync_flat_from_active();
                saved.dial_mhz += 0.003;
                e.apply_restored_settings(saved);
            } else {
                a.lock().unwrap().says = vec![("f", "RPRT -9\n")];
                b.s.split(None);
            }
            let (keys, before) = (Bench::keys(&a).len(), unkeys(&a));
            Bench::press(road, &b.s.engine);
            b.run(12_000.0);
            b.audio_comes();
            if Bench::keys(&a).len() != keys {
                continue; // it did not wait here: nothing is dropped
            }
            waited.fetch_add(1, SeqCst);
            b.dropped_and_said().map_err(|e| format!("{row}: {e}"))?;
            b.run(3_000.0);
            if unkeys(&a) != before {
                return Err(format!(
                    "{row}: the microphone was cut, {} unkeys, {:?}",
                    unkeys(&a) - before,
                    b.line()
                ));
            }
        }
        Ok(())
    });
    assert_eq!(waited.load(SeqCst), 21, "premise");
}
