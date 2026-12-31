//! ⛔ THE UNKEY OF A KEY OF NEXUS'S IS OWED UNTIL THE RADIO TAKES IT, refused or not. Only the unkey of a
//! radio Nexus holds no key on, such as the operator's microphone ended by Stop TX, is a try that a
//! refusal uses up; and a key of Nexus's begun right behind such a stop, of whatever kind, ends that.
use super::joined::{off_and_on, run_for_real, stop_tx};
use super::*;

/// The presses whose key is no PTT of Nexus's: the radio keys itself, and its own stop ends it.
const NO_PTT: [Road; 3] = [CwRadio, VoiceMemory, Atu];

/// The radio refuses every unkey for `ms`, then takes them: it must be off the air right after.
fn refuse_then_take(b: &mut Bench, ms: u64, end: impl FnOnce(&mut Engine)) -> bool {
    let a = b.s.a.clone();
    a.lock().unwrap().refuses_unkey = true;
    end(&mut b.s.engine.lock().unwrap());
    run_for_real(b, ms);
    assert!(a.lock().unwrap().keyed, "premise: refused");
    a.lock().unwrap().refuses_unkey = false;
    run_for_real(b, 1_000);
    let on = a.lock().unwrap().keyed;
    !on
}

/// Something else has the radio on the air; Stop TX, or TX Off and on, unkeys it, and Tune is pressed in
/// the same pass or the next, or while the radio is silent about that unkey. The radio then refuses the
/// unkey of that Tune for a while.
#[test]
fn a_tune_begun_right_behind_a_stop_is_unkeyed_however_often_the_radio_refuses() {
    let _modem = super::super::super::remote_radio::selection::selection_test_lock();
    let mut rows = Vec::new();
    for (name, stop, silent, gaps) in [
        ("Stop TX", stop_tx as fn(&mut Engine), false, &[0][..]),
        ("TX Off, On", off_and_on, false, &[0, 1]),
        ("Stop TX, no answer", stop_tx, true, &[0, 1]),
    ] {
        for &gap in gaps {
            for by_stop in [true, false] {
                rows.push((name, stop, silent, gap, by_stop));
            }
        }
    }
    assert_eq!(rows.len(), 10);
    let left: Vec<String> = std::thread::scope(|s| {
        let runs: Vec<_> = rows
            .iter()
            .map(|&(name, stop, silent, gap, by_stop)| {
                s.spawn(move || {
                    let row = format!("{name}, {gap} passes later, ended by Stop TX: {by_stop}");
                    let mut b = Bench::new(Tune, true);
                    let a = b.s.a.clone();
                    // An over of Nexus's, ended as it should be.
                    Bench::press(Tune, &b.s.engine);
                    assert!(b.keys_within(&a), "{row}: premise");
                    b.s.engine.lock().unwrap().set_tune(false);
                    run_for_real(&mut b, 1_500);
                    assert!(!a.lock().unwrap().keyed, "{row}: premise");
                    // Something else keys it.
                    a.lock().unwrap().keyed = true;
                    run_for_real(&mut b, 1_500);
                    assert!(b.s.state.rig_keyed, "{row}: premise, seen");
                    if silent {
                        let once = std::sync::atomic::AtomicBool::new(true);
                        a.lock().unwrap().at_each_line = Some(Arc::new(move |line: &str| {
                            if line == "T 0"
                                && once.swap(false, std::sync::atomic::Ordering::SeqCst)
                            {
                                std::thread::sleep(Duration::from_millis(1_800));
                            }
                        }));
                    }
                    let keys = Bench::keys(&a).len();
                    stop(&mut b.s.engine.lock().unwrap());
                    for _ in 0..gap {
                        b.tick();
                    }
                    Bench::press(Tune, &b.s.engine);
                    run_for_real(&mut b, if silent { 4_500 } else { 900 });
                    assert!(Bench::keys(&a).len() > keys, "{row}: premise, no Tune");
                    assert!(a.lock().unwrap().keyed, "{row}: premise, on the air");
                    let off = refuse_then_take(&mut b, 2_500, |e| {
                        if by_stop {
                            stop_tx(e);
                        } else {
                            e.set_tune(false);
                        }
                    });
                    (!off).then_some(row)
                })
            })
            .collect();
        runs.into_iter().filter_map(|r| r.join().unwrap()).collect()
    });
    assert!(left.is_empty(), "left on the air: {left:#?}");
}

/// ⛔ …AND SO IS EVERY OTHER KIND OF KEY NEXUS SENDS. The radio is believed keyed by something else at
/// the moment the key goes out, whatever sends it: the operator's PTT, a program's, Tune, voice, CW, RTTY,
/// PSK, JTTY, a picture, a beacon, FT8, JS8, the browser's microphone and the computer's.
#[test]
fn every_key_of_nexuss_own_is_owed_its_unkey() {
    on_every_road(|road| {
        if NO_PTT.contains(&road) {
            return Ok(());
        }
        let mut b = Bench::new(road, true);
        let a = b.s.a.clone();
        Bench::press(road, &b.s.engine);
        for _ in 0..2_000 {
            b.s.rig.guess_keyed();
            b.tick();
            if !Bench::keys(&a).is_empty() {
                break;
            }
        }
        if Bench::keys(&a).is_empty() || !a.lock().unwrap().keyed {
            return Err(format!("premise, never keyed; told {:?}", b.told()));
        }
        if !refuse_then_take(&mut b, 2_500, stop_tx) {
            return Err("left on the air".into());
        }
        Ok(())
    });
}
