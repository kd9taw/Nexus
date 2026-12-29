//! SPLIT ON AN OMNIRIG RADIO, through the real `RadioLoop::step` and Nexus's OmniRig shim, in front of
//! a stand-in that drops writes as OmniRig does (`crate::omnirig::drops::DropOmni`). The radio must
//! never be keyed anywhere but on the frequency Nexus shows and judged (#676).
use super::omnirig_coverage::OmniScene;
use super::*;
use crate::omnirig::{drops::DropOmni, OmniRigClient};
use std::sync::atomic::Ordering;
use tempo_app::settings::{CwKeyerBackend, LicenseClass, SatVfoMap};

type Scene = OmniScene<DropOmni>;

/// `section` on 14.200 (CW 14.040), TX on, polled every `poll_ms`.
fn scene(section: &str, poll_ms: u64) -> Scene {
    let mut s = OmniScene::over(DropOmni::polled_every(poll_ms, 20));
    {
        let mut e = s.engine.lock().unwrap();
        let mut st = e.settings().clone();
        st.license_class = LicenseClass::Extra;
        st.cw_keyer = CwKeyerBackend::Soundcard;
        e.apply_settings(st);
        e.set_operating_mode(section, false);
        let dial = if section == "cw" { 14.040 } else { 14.200 };
        e.set_frequency(dial, "20m", "USB");
        e.set_tx_enabled(true);
    }
    run(&mut s, 400);
    s.mock.radio_log.lock().unwrap().clear();
    s.mock.keyed_on.lock().unwrap().clear();
    s
}

fn run(s: &mut Scene, ms: u64) {
    let until = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < until {
        s.step();
        std::thread::sleep(Duration::from_millis(5));
    }
}

fn until(s: &mut Scene, what: &str, mut done: impl FnMut(&mut Scene) -> bool) {
    let give_up = Instant::now() + Duration::from_secs(9);
    while !done(s) {
        assert!(Instant::now() < give_up, "never: {what}");
        s.step();
        std::thread::sleep(Duration::from_millis(5));
    }
}

fn ask(s: &Scene, tx: Option<f64>) {
    s.engine.lock().unwrap().request_operator_split(tx).unwrap();
}

/// The split on screen, and the one marked as not on the radio yet.
fn shown(s: &Scene) -> (Option<f64>, Option<Option<f64>>) {
    let r = s.engine.lock().unwrap().snapshot().radio;
    let hz = |mhz: f64| (mhz * 1e6).round() / 1e6;
    (
        r.split_tx_mhz.map(hz),
        r.split_waiting.map(|w| w.tx_mhz.map(hz)),
    )
}

/// Where the radio transmits when it is keyed now.
fn on_air(s: &Scene) -> u64 {
    let v = s.mock.radio();
    if v.split {
        v.b
    } else {
        v.a
    }
}

fn ptt(s: &mut Scene, on: bool) {
    s.engine.lock().unwrap().set_ptt(on);
}

/// ⭐ +5 READ BY OMNIRIG, THEN +10 AND +5 AGAIN INSIDE ITS POLL, THEN PTT: keyed where the screen says.
#[test]
fn a_split_stepped_quickly_on_the_phone_screen_keys_where_the_screen_says() {
    for poll_ms in [100, 500, 2_000] {
        let mut s = scene("phone", poll_ms);
        ask(&s, Some(14.205));
        run(&mut s, poll_ms + 100);
        for tx in [14.210, 14.205] {
            ask(&s, Some(tx));
            s.step();
        }
        ptt(&mut s, true);
        until(&mut s, "a key or a refusal", |s| {
            !s.mock.keyed_on.lock().unwrap().is_empty() || s.state.manual_ptt_refused
        });
        let keyed = s.mock.keyed_on.lock().unwrap().clone();
        if poll_ms < 2_000 {
            assert_eq!(
                (keyed, shown(&s).0),
                (vec![14_205_000], Some(14.205)),
                "{poll_ms}"
            );
        } else {
            assert!(keyed.iter().all(|&hz| hz == 14_205_000), "{keyed:?}");
        }
        ptt(&mut s, false);
        until(&mut s, "the unkey", |s| {
            !s.state.manual_ptt_applied && !s.rig.keyed
        });
    }
}

/// ⭐ VFO B MOVED, OR SPLIT TURNED OFF, AT THE RADIO SINCE THE SPLIT WAS SET: it is put back before the
/// key on Phone, on CW and for a tune carrier, as a slot over puts its own pair back.
#[test]
fn a_split_changed_at_the_radio_is_put_back_before_the_key() {
    for (section, key) in [("phone", "ptt"), ("phone", "tune"), ("cw", "cw")] {
        for off in [false, true] {
            let mut s = scene(section, 100);
            let tx = if section == "cw" { 14.045 } else { 14.205 };
            ask(&s, Some(tx));
            run(&mut s, 300);
            s.mock.change(None, |v| {
                if off {
                    v.split = false
                } else {
                    v.b = 14_250_000
                }
            });
            std::thread::sleep(Duration::from_millis(150));
            {
                let mut e = s.engine.lock().unwrap();
                match key {
                    "ptt" => e.set_ptt(true),
                    "tune" => e.set_tune(true),
                    _ => e.send_cw("TEST"),
                }
            }
            until(&mut s, "the key", |s| {
                !s.mock.keyed_on.lock().unwrap().is_empty()
            });
            let hz = (tx * 1e6_f64).round() as u64;
            assert_eq!(*s.mock.keyed_on.lock().unwrap(), [hz], "{key}, off {off}");
            s.engine.lock().unwrap().halt_tx();
            run(&mut s, 50);
        }
    }
}

/// ⭐ SPLIT ON THEN OFF INSIDE THE POLL, AND OMNIRIG DROPPING THE OFF, IS OVER BY ITSELF: no key while
/// the radio may still be in split, then simplex, with TX still on and no band change.
#[test]
fn a_split_off_omnirig_dropped_is_sent_again_and_transmit_comes_back() {
    let mut s = scene("phone", 100);
    s.mock.stop_polling();
    ask(&s, Some(14.205));
    run(&mut s, 50);
    ask(&s, None);
    run(&mut s, 200);
    assert!(s.mock.radio().split, "scene: the off was dropped");
    ptt(&mut s, true);
    run(&mut s, 200);
    assert!(s.mock.keyed_on.lock().unwrap().is_empty(), "keyed on VFO B");
    ptt(&mut s, false);
    s.mock.poll_again(100);
    until(&mut s, "split off at the radio", |s| !s.mock.radio().split);
    assert!(s.engine.lock().unwrap().tx_enabled());
    run(&mut s, 200);
    ptt(&mut s, true);
    until(&mut s, "the key", |s| {
        !s.mock.keyed_on.lock().unwrap().is_empty()
    });
    assert_eq!(*s.mock.keyed_on.lock().unwrap(), [14_200_000]);
}

/// ⭐ A SPLIT CHANGE ASKED FOR WHILE THE RADIO TRANSMITS GOES OUT WHEN IT STOPS, whoever asked, and only
/// the last one. `asks` come one after another under PTT, with split on 14.205 already when
/// `standing`; `last` is what the last one asks for. Until the end the radio does not move, the screen
/// shows the split it has and marks the one that waits; and the next key is on the new one.
fn waits_for_the_key_up(
    what: &str,
    standing: bool,
    asks: &[&dyn Fn(&mut Engine)],
    last: Option<f64>,
) {
    let mut s = scene("phone", 100);
    if standing {
        ask(&s, Some(14.205));
        run(&mut s, 300);
    }
    ptt(&mut s, true);
    until(&mut s, "the first key", |s| {
        s.mock.keyed_on.lock().unwrap().len() == 1
    });
    let before = s.mock.radio();
    for ask_now in asks {
        ask_now(&mut s.engine.lock().unwrap());
        run(&mut s, 80);
        assert_eq!(s.mock.radio(), before, "{what}: moved during the over");
    }
    let (shown_tx, waiting) = shown(&s);
    assert_eq!(waiting, Some(last), "{what}: not marked as waiting");
    if what != "a spot" {
        assert_eq!(
            shown_tx,
            standing.then_some(14.205),
            "{what}: shown as taken"
        );
    }
    assert!(s.rig.keyed, "{what}: the over was cut");
    s.mock.radio_log.lock().unwrap().clear();
    ptt(&mut s, false);
    s.step();
    ptt(&mut s, true);
    until(&mut s, "the next key", |s| {
        s.mock.keyed_on.lock().unwrap().len() == 2
    });
    let want = last.map_or(14_200_000, |tx| (tx * 1e6).round() as u64);
    assert_eq!(s.mock.keyed_on.lock().unwrap()[1], want, "{what}");
    assert_eq!(shown(&s), (last, None), "{what}");
    let dials: Vec<String> = s.mock.radio_log.lock().unwrap().clone();
    assert!(
        dials
            .iter()
            .all(|l| !l.starts_with("B ") || *l == format!("B {want}")),
        "{what}: more than the last one went out: {dials:?}"
    );
}

#[test]
fn split_on_during_a_transmission_waits_for_it_to_end() {
    let on = |e: &mut Engine| e.request_operator_split(Some(14.205)).unwrap();
    waits_for_the_key_up("SPLIT on", false, &[&on], Some(14.205));
}

#[test]
fn split_off_during_a_transmission_waits_for_it_to_end() {
    let off = |e: &mut Engine| e.request_operator_split(None).unwrap();
    waits_for_the_key_up("SPLIT off", true, &[&off], None);
}

#[test]
fn plus_and_minus_during_a_transmission_wait_for_it_to_end() {
    let to = |tx| move |e: &mut Engine| e.request_operator_split(Some(tx)).unwrap();
    waits_for_the_key_up(
        "+ and -",
        true,
        &[&to(14.206), &to(14.207), &to(14.206), &to(14.208)],
        Some(14.208),
    );
}

#[test]
fn a_spot_worked_in_split_during_a_transmission_waits_for_it_to_end() {
    let spot = |e: &mut Engine| e.work_spot_split("phone", 14.200, "20m", Some(10.0));
    waits_for_the_key_up("a spot", true, &[&spot], Some(14.210));
}

/// The gap between two CW words, where the key is up: the WinKeyer, the serial keyer and the radio's
/// own keyer all leave one. A change waits it out with the rest of the message.
#[test]
fn a_split_change_waits_out_the_gap_between_two_cw_words() {
    let mut s = scene("cw", 100);
    ask(&s, Some(14.045));
    run(&mut s, 300);
    s.engine.lock().unwrap().send_cw("E E");
    until(&mut s, "the first word", |s| s.mock.radio().keyed);
    // That word is over now, its key up, and the next is due in 400 ms.
    let now = now_unix_ms();
    s.state.tx_until_ms = Some(now);
    s.state.cw_keying_until = now;
    s.state.cw_busy_until = now + 400.0;
    run(&mut s, 50);
    assert!(!s.mock.radio().keyed && s.engine.lock().unwrap().cw_sending());
    ask(&s, Some(14.047));
    run(&mut s, 150);
    assert!(!s.mock.radio().keyed, "still in the gap");
    assert_eq!(on_air(&s), 14_045_000, "moved between two words");
    assert_eq!(shown(&s), (Some(14.045), Some(Some(14.047))));
    until(&mut s, "the change goes out", |s| on_air(s) == 14_047_000);
}

/// A tune asked for as the PTT goes up, with a change still waiting: it waits for the change, and is
/// neither keyed on the split before it nor refused.
#[test]
fn a_tune_asked_for_as_the_key_goes_up_waits_for_the_kept_change() {
    let mut s = scene("phone", 100);
    ask(&s, Some(14.205));
    run(&mut s, 300);
    ptt(&mut s, true);
    until(&mut s, "the first key", |s| s.mock.radio().keyed);
    ask(&s, Some(14.207));
    run(&mut s, 50);
    {
        let mut e = s.engine.lock().unwrap();
        e.set_ptt(false);
        e.set_tune(true);
    }
    until(&mut s, "the tune's key", |s| {
        s.mock.keyed_on.lock().unwrap().len() == 2
    });
    assert_eq!(*s.mock.keyed_on.lock().unwrap(), [14_205_000, 14_207_000]);
}

/// The same under every kind of transmission: a tune carrier, a CW message (its word gaps included)
/// and the radio's own microphone.
#[test]
fn a_split_change_waits_for_every_kind_of_transmission() {
    for kind in ["tune", "cw", "mic"] {
        let cw = kind == "cw";
        let mut s = scene(if cw { "cw" } else { "phone" }, 100);
        let (first, then) = if cw {
            (14.045, 14.047)
        } else {
            (14.205, 14.207)
        };
        ask(&s, Some(first));
        run(&mut s, 300);
        match kind {
            "tune" => s.engine.lock().unwrap().set_tune(true),
            "cw" => s.engine.lock().unwrap().send_cw("E E E E"),
            _ => s.mock.change(None, |v| v.keyed = true),
        }
        until(&mut s, "on the air", |s| s.mock.radio().keyed);
        if kind == "mic" {
            until(&mut s, "the radio's key is seen", |s| s.state.rig_keyed);
        }
        ask(&s, Some(then));
        let (was, will) = (
            (first * 1e6_f64).round() as u64,
            (then * 1e6_f64).round() as u64,
        );
        if cw {
            until(&mut s, "the message sent", |s| {
                let sending = s.engine.lock().unwrap().cw_sending();
                assert!(!sending || on_air(s) == was, "moved during the message");
                !sending
            });
            let keyed = s.mock.keyed_on.lock().unwrap().clone();
            assert_eq!(keyed, [was; 4], "all four words, on the same frequency");
        } else {
            run(&mut s, 400);
            assert_eq!(on_air(&s), was, "{kind}: moved during it");
            assert_eq!(shown(&s), (Some(first), Some(Some(then))), "{kind}");
            match kind {
                "tune" => s.engine.lock().unwrap().set_tune(false),
                _ => s.mock.change(None, |v| v.keyed = false),
            }
        }
        until(&mut s, "the change goes out", |s| on_air(s) == will);
        assert!(!s.mock.radio().keyed, "{kind}");
        assert_eq!(shown(&s), (Some(then), None), "{kind}");
    }
}

/// A satellite's uplink steps, on the one uplink VFO an OmniRig radio has (VFO B).
#[test]
fn a_satellites_uplink_steps_wait_for_the_over_to_end() {
    let mut s = OmniScene::over(DropOmni::polled_every(10, 0));
    s.mock.change(None, |v| v.a = 435_640_000);
    {
        let mut e = s.engine.lock().unwrap();
        let mut st = e.settings().clone();
        st.license_class = LicenseClass::Extra;
        e.apply_settings(st);
        e.set_tx_enabled(true);
        e.confirm_sat_uplink(None, Some(SatVfoMap::ADownBUp));
        e.set_frequency(435.640, "70cm", "USB");
        let tp = tempo_core::doppler::Transponder {
            uplink_centre_hz: 145_965_000,
            downlink_centre_hz: 435_640_000,
            invert: true,
            half_width_hz: 30_000,
        };
        e.set_sat_transponder(Some(("RS-44|linear".into(), 0, tp)));
        e.sat_tune_nominal(tempo_core::doppler::DownlinkClass::Usb, 1_000_000);
    }
    run(&mut s, 400);
    ptt(&mut s, true);
    until(&mut s, "the first key", |s| {
        s.mock.keyed_on.lock().unwrap().len() == 1
    });
    let before = s.mock.radio().b;
    for n in 1..=3u64 {
        s.engine
            .lock()
            .unwrap()
            .sat_doppler_tick(-5.0 + n as f64, 1_005_000 + n * 15_000, true);
        run(&mut s, 80);
        assert_eq!(s.mock.radio().b, before, "the uplink moved during the over");
    }
    let last = shown(&s).1.expect("a step waits").expect("split on");
    ptt(&mut s, false);
    let want = (last * 1e6).round() as u64;
    assert_ne!(want, before);
    until(&mut s, "the last step goes out", |s| {
        s.mock.radio().b == want
    });
    assert!(!s.mock.radio_log.lock().unwrap().iter().any(|l| {
        l.strip_prefix("B ")
            .is_some_and(|hz| hz != want.to_string() && hz != before.to_string())
    }));
}

/// ⭐ ANOTHER PROGRAM ON THE SHARED PORT is answered `RPRT 0` and its change waits the same way, while
/// Nexus transmits; Nexus's next over is not keyed ahead of it.
#[test]
fn another_programs_split_on_the_shared_port_waits_for_the_over_to_end() {
    use std::io::{BufRead, BufReader, Write};
    let mut s = scene("phone", 100);
    let port = s
        .state
        .rigctld_proc
        .as_ref()
        .and_then(CatDaemon::omni)
        .unwrap()
        .local_addr();
    let mut other = BufReader::new(std::net::TcpStream::connect(port).unwrap());
    let mut say = |line: &str| {
        other
            .get_mut()
            .write_all(format!("{line}\n").as_bytes())
            .unwrap();
        let mut answer = String::new();
        other.read_line(&mut answer).unwrap();
        answer
    };
    ptt(&mut s, true);
    until(&mut s, "the key", |s| {
        s.mock.keyed_on.lock().unwrap().len() == 1
    });
    run(&mut s, 50);
    for line in ["S 1 VFOB", "I 14206000", "I 14207000"] {
        assert_eq!(say(line), "RPRT 0\n");
    }
    run(&mut s, 200);
    assert!(!s.mock.radio().split);
    assert_eq!(say("s"), "0\n", "it reads what the radio has");
    ptt(&mut s, false);
    until(&mut s, "its change goes out", |s| {
        s.mock.radio().split && s.mock.radio().b == 14_207_000
    });
    assert!(!s.mock.radio().keyed);
    assert!(!s
        .mock
        .radio_log
        .lock()
        .unwrap()
        .contains(&"B 14206000".to_string()));
}

/// The delay the split asked for again puts in front of a Phone key: nothing is written when OmniRig
/// already reads the radio on it.
#[test]
fn a_phone_key_waits_for_no_split_write_when_the_radio_reads_on_it() {
    let mut s = scene("phone", 100);
    let press = |s: &mut Scene| {
        s.mock.radio_log.lock().unwrap().clear();
        let n = s.mock.keyed_on.lock().unwrap().len();
        let splits = s.mock.splits_asked.load(Ordering::Relaxed);
        let at = Instant::now();
        ptt(s, true);
        until(s, "the key", |s| s.mock.keyed_on.lock().unwrap().len() > n);
        let took = at.elapsed();
        let log = s.mock.radio_log.lock().unwrap().clone();
        let splits = s.mock.splits_asked.load(Ordering::Relaxed) - splits;
        ptt(s, false);
        run(s, 300);
        (took, log, splits)
    };
    let simplex = press(&mut s).0;
    ask(&s, Some(14.205));
    // Judged from the moment OmniRig reads the radio on the split, however long that took it.
    until(&mut s, "OmniRig reads the split", |s| {
        let read = (s.mock.split(), s.mock.vfo_dials().1);
        read == (Ok(true), Some(14_205_000)) && shown(s) == (Some(14.205), None)
    });
    let (split, log, splits) = press(&mut s);
    eprintln!("PTT to the key at OmniRig: simplex {simplex:?}, split {split:?}");
    assert_eq!(log, ["key true"]);
    // The radio's log cannot show a split OmniRig dropped as the one it already reads.
    assert_eq!(splits, 0, "the split was written again before the key");
}

/// ⭐ A SPOT WORKED IN SPLIT ON ANOTHER FREQUENCY, and OmniRig still showing the old dial: that reading is
/// not the operator's knob, so the radio stays on the spot, in split.
#[test]
fn a_spot_worked_in_split_is_not_undone_by_omnirigs_old_dial() {
    let mut s = scene("phone", 1_000);
    s.engine
        .lock()
        .unwrap()
        .work_spot_split("phone", 14.250, "20m", Some(5.0));
    run(&mut s, 2_500);
    let v = s.mock.radio();
    assert_eq!((v.a, v.b, v.split), (14_250_000, 14_255_000, true));
    assert_eq!(shown(&s), (Some(14.255), None));
    ptt(&mut s, true);
    until(&mut s, "the key", |s| {
        !s.mock.keyed_on.lock().unwrap().is_empty()
    });
    assert_eq!(*s.mock.keyed_on.lock().unwrap(), [14_255_000]);
}

/// The PTT line on screen.
fn ptt_line(s: &Scene) -> Option<String> {
    s.engine.lock().unwrap().snapshot().radio.audio_error
}

/// What the CAT line tells the operator: the radio loop's hold on a split it owes says it there.
fn told(s: &Scene) -> String {
    s.engine.lock().unwrap().snapshot().radio.cat_detail
}

/// The PTT line for a split the screen shows off and the radio may still have: it says so, and never
/// tells the operator to turn off a SPLIT the button already shows off.
fn left_on_line(line: &str) -> bool {
    line.contains("may still be in split")
        && line.contains("press SPLIT to set it again")
        && !line.contains("turn SPLIT off")
}

/// ⭐ A SPLIT THE RADIO LOOP GAVE UP ON, THOUGH IT WENT OUT: OmniRig answered no after sending it (its
/// call ran past the budget), or answered past the loop's 2.5 s. The screen shows simplex and the radio
/// may transmit on VFO B, so the loop sends split off at once, before anything keys. Where OmniRig's
/// poll has stalled and never read the split on, the shim holds that split off rather than let OmniRig
/// drop it, and the radio stays in split: nothing is keyed, by PTT or by a tune, and the operator is
/// told the radio may still be in split. Where OmniRig has read it, the split off goes out and the key
/// goes out on the screen's dial. Never on VFO B. Split off ends it.
#[test]
fn a_split_the_loop_gave_up_on_keys_nothing_and_says_it_is_the_split() {
    for case in [
        "answered no after it went out",
        "answered past the loop's deadline",
    ] {
        let mut s = scene("phone", 50);
        let stalled = case == "answered no after it went out";
        if stalled {
            s.mock.stop_polling(); // OmniRig reads split off and no more: the split on is never read
            *s.mock.slow_write.lock().unwrap() = Duration::from_millis(1_800);
            ask(&s, Some(14.205));
            s.step();
        } else {
            ask(&s, Some(14.205));
            run(&mut s, 300);
            s.mock.stop_polling(); // OmniRig reads +5 and no more
            ask(&s, Some(14.210));
            s.step();
            // +5 again: held for OmniRig's reading, which comes at 1.9 s, then slow to write.
            *s.mock.slow_write.lock().unwrap() = Duration::from_millis(700);
            let m = s.mock.clone();
            let poll = std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(1_900));
                m.poll_again(20);
            });
            ask(&s, Some(14.205));
            s.step();
            poll.join().unwrap();
        }
        until(&mut s, "the split given up", |s| shown(s) == (None, None));
        std::thread::sleep(Duration::from_millis(800));
        if stalled {
            assert!(s.mock.radio().split, "{case}: scene, the split went out");
        }
        run(&mut s, 100);
        ptt(&mut s, true);
        run(&mut s, 300);
        let keyed = s.mock.keyed_on.lock().unwrap().clone();
        let line = told(&s);
        ptt(&mut s, false);
        run(&mut s, 100);
        assert!(
            keyed.iter().all(|&hz| hz == 14_200_000),
            "{case}: keyed off the screen: {keyed:?}"
        );
        if stalled {
            assert!(keyed.is_empty(), "{case}: keyed");
            assert!(line.contains("may still be in split"), "{case}: {line:?}");
            // A tune carrier, through the loop's other key path: the same refusal and the same line.
            s.engine.lock().unwrap().set_tune(true);
            run(&mut s, 300);
            assert!(
                s.mock.keyed_on.lock().unwrap().is_empty(),
                "{case}: tune keyed"
            );
            let line = told(&s);
            assert!(
                line.contains("may still be in split"),
                "{case}: tune: {line:?}"
            );
            s.engine.lock().unwrap().set_tune(false);
            run(&mut s, 100);
            s.mock.poll_again(20);
        } else {
            assert!(!s.mock.radio().split, "{case}: the loop's split off");
            assert_eq!(keyed, [14_200_000], "{case}");
        }
        s.mock.keyed_on.lock().unwrap().clear();
        ask(&s, None);
        run(&mut s, 500);
        ptt(&mut s, true);
        until(&mut s, "the key", |s| {
            !s.mock.keyed_on.lock().unwrap().is_empty()
        });
        assert_eq!(*s.mock.keyed_on.lock().unwrap(), [14_200_000], "{case}");
        ptt(&mut s, false);
        run(&mut s, 100);
    }
}

/// A split off OmniRig answered past the loop's 2.5 s: the loop sends it again by itself, and once that
/// one is taken the key goes out, simplex.
#[test]
fn a_split_off_the_loop_gave_up_on_settles_by_itself() {
    let mut s = scene("phone", 50);
    s.mock.stop_polling(); // OmniRig reads split off and no more
    ask(&s, Some(14.205));
    run(&mut s, 300);
    *s.mock.slow_write.lock().unwrap() = Duration::from_millis(700);
    let m = s.mock.clone();
    let poll = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1_900));
        m.poll_again(20);
    });
    let asked = Instant::now();
    ask(&s, None);
    s.step();
    poll.join().unwrap();
    assert!(
        asked.elapsed() >= Duration::from_millis(2_500),
        "scene: given up"
    );
    // The loop's own hold on a split off it has no answer to, and its one resend after 2 s.
    run(&mut s, 3_000);
    ptt(&mut s, true);
    until(&mut s, "the key", |s| {
        !s.mock.keyed_on.lock().unwrap().is_empty()
    });
    assert_eq!(*s.mock.keyed_on.lock().unwrap(), [14_200_000]);
    assert!(!s.mock.radio().split);
}

/// ⭐ SPLIT ON, THEN OFF AGAIN, INSIDE ONE OMNIRIG POLL, WHILE OMNIRIG IS SLOW OVER THE SPLIT ON (its
/// call runs past the budget after the write went out). The screen shows simplex; OmniRig would drop the
/// split off against its reading, which still shows split off, and say it was done, leaving the radio
/// to key VFO B on 40 m while the licence gate judged 14.200. The key goes out on the screen's dial, or
/// not at all.
#[test]
fn split_on_and_off_inside_one_poll_while_omnirig_is_slow_keys_where_the_screen_says() {
    let mut s = scene("phone", 50);
    s.mock.stop_polling(); // OmniRig reads split off and no more: one poll
    *s.mock.slow_write.lock().unwrap() = Duration::from_millis(1_700);
    ask(&s, Some(14.205));
    s.step();
    ask(&s, None);
    s.step();
    run(&mut s, 300);
    assert_eq!(shown(&s), (None, None), "scene: simplex on screen");
    assert!(s.mock.radio().split, "scene: the split on went out");
    ptt(&mut s, true);
    run(&mut s, 400);
    let keyed = s.mock.keyed_on.lock().unwrap().clone();
    ptt(&mut s, false);
    run(&mut s, 100);
    assert!(
        keyed.iter().all(|&hz| hz == 14_200_000),
        "keyed off the screen: {keyed:?}, radio {:?}",
        s.mock.radio()
    );
}

/// ⭐ A SPLIT THE LOOP GAVE UP ON, TURNED OFF AT THE RADIO: the hold's line, "turn SPLIT off on the
/// radio", is a way out. OmniRig's poll stalls before it reads the split on, so the loop's own split off
/// is held by the shim and the radio stays in split: the key is refused with that line. OmniRig then
/// reads the radio in split, the split goes off on the front panel, and the next PTT keys on the
/// screen's dial, with no press of SPLIT in Nexus. The loop's own split off, sent again every 2 s, may
/// get there first once OmniRig reads the radio; the front panel alone is proved through the shim
/// (`a_split_given_up_on_then_turned_off_at_the_radio_keys_simplex_once_omnirig_reads_it`).
#[test]
fn a_split_the_loop_gave_up_on_turned_off_at_the_radio_keys_where_the_screen_says() {
    let mut s = scene("phone", 50);
    s.mock.stop_polling(); // OmniRig reads split off and no more: the split on is never read
    *s.mock.slow_write.lock().unwrap() = Duration::from_millis(1_800);
    ask(&s, Some(14.205));
    s.step();
    until(&mut s, "the split given up", |s| shown(s) == (None, None));
    run(&mut s, 1_000);
    ptt(&mut s, true);
    run(&mut s, 300);
    let line = told(&s);
    ptt(&mut s, false);
    run(&mut s, 200);
    assert!(s.mock.keyed_on.lock().unwrap().is_empty(), "scene: keyed");
    assert!(
        line.contains("may still be in split") && line.contains("turn SPLIT off on the radio"),
        "scene: {line:?}"
    );
    assert!(s.mock.radio().split, "scene: the split went out");
    s.mock.poll_again(20);
    // OmniRig reads the radio in split, and the shim, which looks every 200 ms, has looked twice.
    std::thread::sleep(Duration::from_millis(500));
    s.mock.change(None, |v| v.split = false);
    // …and in simplex before the loop's next pass: its own split off could otherwise get there first.
    std::thread::sleep(Duration::from_millis(40));
    run_told(&mut s, "split off at the radio", 1_000);
    ptt(&mut s, true);
    run_told(&mut s, "PTT", 400);
    let keyed = s.mock.keyed_on.lock().unwrap().clone();
    let line = ptt_line(&s);
    if keyed.is_empty() {
        // Too late for this test. When does it come, and what was waited for? The account is above.
        run_told(&mut s, "PTT held on, past the time allowed", 3_000);
    }
    ptt(&mut s, false);
    run(&mut s, 100);
    assert_eq!(keyed, [14_200_000], "line {line:?}");
}

/// [`run`], printing what the loop waits for each time that changes, how long its longest step took,
/// and when the key came.
fn run_told(s: &mut Scene, what: &str, ms: u64) {
    let (begun, mut last, mut longest) = (Instant::now(), String::new(), Duration::ZERO);
    while begun.elapsed() < Duration::from_millis(ms) {
        let step = Instant::now();
        s.step();
        longest = longest.max(step.elapsed());
        let now = {
            let e = s.engine.lock().unwrap();
            format!(
                "keyed on {:?} | radio in split {} | allowed {} split unknown {} | split write pending {} \
                 waits {} held {} off owed {} | radio keyed {} cat {:?} | PTT line {:?} | CAT line {:?}",
                s.mock.keyed_on.lock().unwrap(),
                s.mock.radio().split,
                e.tx_allowed(),
                e.split_unknown(),
                s.state.split_write_pending,
                s.state.split_waits,
                s.state.hold_split,
                s.state.refused_split_off_at.is_some(),
                s.state.operator_keyed(),
                s.state.cat_ok,
                e.snapshot().radio.audio_error,
                e.cat_detail(),
            )
        };
        if now != last {
            println!("{what}, {} ms: {now}", begun.elapsed().as_millis());
            last = now;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    println!("{what}: longest step {} ms", longest.as_millis());
}

/// A split off whose call ran past the budget and that OmniRig then failed: the radio stays in split.
/// The loop keys nothing while it has no split off answered, sends it again by itself, and once that
/// one is taken the key goes out on the screen's dial.
#[test]
fn a_split_off_omnirig_fails_after_its_budget_settles_by_the_loops_resend() {
    let mut s = scene("phone", 50);
    ask(&s, Some(14.205));
    run(&mut s, 800);
    assert_eq!(shown(&s), (Some(14.205), None), "scene: split taken");
    assert!(s.mock.radio().split, "scene");
    *s.mock.slow_write.lock().unwrap() = Duration::from_millis(1_800);
    s.mock
        .fail_split
        .store(true, std::sync::atomic::Ordering::Relaxed);
    ask(&s, None);
    s.step();
    run(&mut s, 300);
    assert!(s.mock.radio().split, "scene: the split off failed");
    ptt(&mut s, true);
    run(&mut s, 400);
    let first = s.mock.keyed_on.lock().unwrap().clone();
    ptt(&mut s, false);
    run(&mut s, 3_000);
    ptt(&mut s, true);
    run(&mut s, 400);
    let later = s.mock.keyed_on.lock().unwrap().clone();
    ptt(&mut s, false);
    run(&mut s, 100);
    assert!(first.is_empty(), "keyed in split: {first:?}");
    assert_eq!(later, [14_200_000]);
    assert!(!s.mock.radio().split);
}

/// ⛔ A SPLIT OFF KEPT DURING AN OVER AT THE RADIO'S MICROPHONE, THAT OMNIRIG FAILS AFTER IT, KEYS
/// NOTHING ON VFO B. SPLIT +5 taken; the operator keys the radio's own microphone, and before the
/// loop's PTT poll sees it presses SPLIT off. The shim keeps the split off and answers yes, so the
/// screen shows simplex. After the key up OmniRig fails it, and the radio stays in split. PTT is
/// refused, saying the radio may still be in split; split turned off at the radio ends it, and the
/// key goes out on the screen's dial. The control: the kept split off goes out, and PTT keys simplex.
#[test]
fn a_split_off_kept_during_a_microphone_over_that_omnirig_fails_keys_nothing_on_vfo_b() {
    for fail in [false, true] {
        let mut s = scene("phone", 50);
        ask(&s, Some(14.205));
        run(&mut s, 800);
        assert_eq!(shown(&s), (Some(14.205), None), "scene: split taken");
        s.mock.change(None, |v| v.keyed = true);
        std::thread::sleep(Duration::from_millis(70));
        ask(&s, None);
        s.step();
        std::thread::sleep(Duration::from_millis(100));
        if fail {
            s.mock
                .fail_split
                .store(true, std::sync::atomic::Ordering::Relaxed);
        }
        s.mock.change(None, |v| v.keyed = false);
        run(&mut s, 1_500);
        assert_eq!(shown(&s), (None, None), "fail {fail}: scene: simplex shown");
        assert_eq!(s.mock.radio().split, fail, "fail {fail}: scene");
        ptt(&mut s, true);
        run(&mut s, 400);
        let keyed = s.mock.keyed_on.lock().unwrap().clone();
        let line = ptt_line(&s).unwrap_or_default();
        ptt(&mut s, false);
        run(&mut s, 100);
        if !fail {
            assert_eq!(keyed, [14_200_000], "line {line:?}");
            continue;
        }
        assert!(keyed.is_empty(), "screen simplex, keyed {keyed:?}");
        assert!(left_on_line(&line), "{line:?}");
        s.mock.change(None, |v| v.split = false);
        run(&mut s, 1_000);
        ptt(&mut s, true);
        run(&mut s, 400);
        let keyed = s.mock.keyed_on.lock().unwrap().clone();
        let line = ptt_line(&s);
        ptt(&mut s, false);
        run(&mut s, 100);
        assert_eq!(keyed, [14_200_000], "line {line:?}");
    }
}

/// ⛔ A SPLIT OFF KEPT WHILE THE RADIO'S OWN MICROPHONE IS KEYED holds a PTT pressed meanwhile: the screen
/// says what it waits for. The microphone let go of, the PTT keys where the screen says; if that takes
/// ten seconds, the PTT is dropped, transmit goes off and the screen says why.
#[test]
fn a_ptt_behind_a_split_kept_during_a_microphone_over_is_said_and_has_a_limit() {
    for late in [false, true] {
        let mut s = scene("phone", 50);
        ask(&s, Some(14.205));
        run(&mut s, 800);
        assert_eq!(shown(&s), (Some(14.205), None), "scene: split taken");
        s.mock.change(None, |v| v.keyed = true);
        run(&mut s, 1_500);
        ask(&s, None);
        run(&mut s, 100);
        assert_eq!(shown(&s).1, Some(None), "scene: kept");
        ptt(&mut s, true);
        run(&mut s, 3_000);
        let line = ptt_line(&s).unwrap_or_default();
        assert!(line.contains("reports it is transmitting"), "{line:?}");
        if late {
            run(&mut s, 8_000);
            let line = ptt_line(&s).unwrap_or_default();
            assert!(line.starts_with("Not sent: "), "{line:?}");
            let e = s.engine.lock().unwrap();
            assert!(!e.manual_ptt() && !e.tx_enabled(), "it stands");
        }
        assert!(s.mock.keyed_on.lock().unwrap().is_empty(), "late {late}");
        s.mock.change(None, |v| v.keyed = false);
        run(&mut s, 1_500);
        let keyed = s.mock.keyed_on.lock().unwrap().clone();
        ptt(&mut s, false);
        run(&mut s, 100);
        let want: &[u64] = if late { &[] } else { &[14_200_000] };
        assert_eq!(keyed, want, "late {late}, {:?}", ptt_line(&s));
    }
}
