//! ⛔ THE TEN SECONDS OF A HELD KEY, with a loop that stood still, with a microphone that sends no sound,
//! and with every other lock there is. Timed by the wall clock from the one press.

use super::*;

fn keys_since(s: &Scene, mark: usize) -> usize {
    let h = s.radio.heard.lock().unwrap();
    let key = |l: &&String| l.starts_with("T ") && *l != "T 0";
    h.lines[mark..].iter().filter(key).count()
}

fn on_a_ready_radio() -> Scene {
    let mut s = Scene::new(3085, Takes::Icom, IC705);
    s.in_phone();
    s.steps(4);
    s.arm();
    s.steps_of(5, 20.0);
    s
}

fn set(s: &Scene, tune: bool, on: bool) {
    let mut e = s.engine.lock().unwrap();
    if tune {
        e.set_tune(on);
    } else {
        e.set_ptt(on);
    }
}

/// ⛔ A press made after the loop stood still is as old as the press, not as the loop's last look: it keys
/// after any standstill. One held all through is as old as it has been held.
#[test]
fn a_standstill_of_the_loop_drops_no_fresh_press_and_keeps_no_old_one() {
    std::thread::scope(|t| {
        for ms in [0u64, 3_000, 9_000, 10_500] {
            for tune in [false, true] {
                for held_through in [false, true] {
                    t.spawn(move || {
                        let what = format!("stood {ms}, tune {tune}, held through {held_through}");
                        let mut s = on_a_ready_radio();
                        let mark = s.mark();
                        if held_through {
                            set(&s, tune, true);
                        }
                        std::thread::sleep(Duration::from_millis(ms));
                        if !held_through {
                            set(&s, tune, true);
                        }
                        s.steps_of(10, 20.0);
                        let keyed = keys_since(&s, mark) == 1;
                        let e = s.engine.lock().unwrap();
                        let said = e.snapshot().radio.audio_error;
                        assert_eq!(keyed, !(held_through && ms > 10_000), "{what}: {said:?}");
                        assert_eq!(e.tx_enabled(), keyed, "{what}: {said:?}");
                    });
                }
            }
        }
    });
}

/// ⛔ The computer's microphone held all through a standstill: its sound was not missing, nobody looked.
#[test]
fn a_microphone_held_through_a_standstill_is_as_old_as_it_was_held() {
    std::thread::scope(|t| {
        for (ms, keys) in [(5_000, 1), (10_500, 0)] {
            t.spawn(move || {
                let mut s = with_the_computer_s_microphone();
                let mark = s.mark();
                set(&s, false, true);
                s.steps_of(2, 20.0);
                std::thread::sleep(Duration::from_millis(ms));
                for _ in 0..10 {
                    let sound = vec![0.5; PC_MIC.samples(20) as usize];
                    s.backend.queue_pc_mic(sound);
                    s.steps_of(1, 20.0);
                }
                assert_eq!(keys_since(&s, mark), keys, "stood {ms}");
            });
        }
    });
}

fn with_the_computer_s_microphone() -> Scene {
    let mut s = on_a_ready_radio();
    {
        let mut e = s.engine.lock().unwrap();
        let mut to = e.settings().clone();
        to.pc_mic = true;
        to.pc_mic_device = "plughw:CARD=Headset,DEV=0".into();
        e.apply_settings(to);
    }
    s.steps_of(5, 20.0);
    s.arm();
    s
}

/// ⛔ A READY RADIO WAITS FOR THE SOUND AS LONG AS THE PRESS IS HELD: a microphone that sends nothing for 12
/// seconds turns nothing off and the radio is not blamed; when the sound comes, the over goes out.
#[test]
fn a_microphone_without_sound_is_waited_for_and_the_radio_not_blamed() {
    let remote = || {
        let mut s = on_a_ready_radio();
        let mark = s.mark();
        let mut page = Page::open(&mut s);
        let began = Instant::now();
        while began.elapsed() < Duration::from_secs(13) {
            if began.elapsed() < Duration::from_secs(12) {
                let at = page.origin + Duration::from_secs_f64((s.t + 20.0) / 1000.0);
                page.hold.hold(MIC_PRESS, at);
            } else {
                page.speak(s.t + 20.0);
            }
            s.steps_of(1, 20.0);
            let e = s.engine.lock().unwrap();
            let said = e.snapshot().radio.audio_error;
            assert_eq!(
                (e.tx_enabled(), said),
                (true, None),
                "{:?}",
                began.elapsed()
            );
            drop(e);
            std::thread::sleep(Duration::from_millis(19));
        }
        assert_eq!(keys_since(&s, mark), 1, "Remote: the sound came");
    };
    let computer = || {
        let mut s = with_the_computer_s_microphone();
        let mark = s.mark();
        set(&s, false, true);
        assert!(s.engine.lock().unwrap().pc_mic_armed(), "scene");
        let began = Instant::now();
        while began.elapsed() < Duration::from_secs(13) {
            if began.elapsed() > Duration::from_secs(12) {
                let sound = vec![0.5; PC_MIC.samples(20) as usize];
                s.backend.queue_pc_mic(sound);
            }
            s.steps_of(1, 20.0);
            let e = s.engine.lock().unwrap();
            let said = e.snapshot().radio.audio_error;
            assert_eq!(
                (e.tx_enabled(), said),
                (true, None),
                "{:?}",
                began.elapsed()
            );
            drop(e);
            std::thread::sleep(Duration::from_millis(19));
        }
        assert_eq!(keys_since(&s, mark), 1, "the computer's: the sound came");
    };
    std::thread::scope(|t| {
        t.spawn(remote);
        t.spawn(computer);
    });
}

/// ⛔ EVERY OTHER LOCK, shut and opened again over a press that waits for the radio: the radio takes what it
/// was asked 12 seconds after the press, and nothing keys. In 6, the press goes out.
#[test]
fn every_lock_over_a_waiting_press_leaves_its_ten_seconds_alone() {
    let run = |again: Again, lock: &str, takes_at: u64| {
        let what = format!("{again:?}, {lock}, taken at {takes_at}");
        let s = Scene::new(3085, Takes::Icom, IC705);
        let mut k = KeyedAgain::new(again, s, SAME_BAND);
        let began = Instant::now();
        let at = |ms: u64| began.elapsed() >= Duration::from_millis(ms);
        let (mut shut, mut open, mut took) = (false, false, false);
        while !at(14_000) && k.overs().is_empty() {
            if at(2_000) && !std::mem::replace(&mut shut, true) {
                match lock {
                    "licence" => drop(k.s.engine.lock().unwrap().set_license_class("novice")),
                    "knob" => k.s.at_the_radio(148_500_000, "FM"),
                    _ => {}
                }
            }
            if at(4_000) && !std::mem::replace(&mut open, true) {
                match lock {
                    "licence" => drop(k.s.engine.lock().unwrap().set_license_class("extra")),
                    "knob" => k.s.at_the_radio(SAME_BAND_DIAL, "FM"),
                    _ => {}
                }
            }
            if at(takes_at) && !std::mem::replace(&mut took, true) {
                k.s.refuse(None);
            }
            k.run(1);
            std::thread::sleep(Duration::from_millis(19));
        }
        let keyed = !k.overs().is_empty();
        let (tx_on, held, said) = {
            let e = k.s.engine.lock().unwrap();
            let held = e.held_presses().count() > 0;
            (e.tx_enabled(), held, e.snapshot().radio.audio_error)
        };
        println!(
            "{what}: {:?} at {:?}, held {held}, {said:?}",
            k.overs(),
            began.elapsed()
        );
        if lock == "knob" {
            // Turned at the radio, it is another frequency: the press made for the last one is over.
            assert!(!keyed && !held && tx_on, "{what}: {said:?}");
            return;
        }
        assert_eq!(keyed, takes_at < 10_000, "{what}: {:?}", began.elapsed());
        assert_eq!(tx_on, keyed, "{what}");
        if !keyed && lock == "none" {
            assert_eq!(
                said.as_deref(),
                None,
                "{what}: the repeater's line went with it"
            );
        }
    };
    std::thread::scope(|t| {
        for again in [Again::Ptt, Again::Tune] {
            for lock in ["none", "licence", "knob"] {
                for takes_at in [6_000, 12_000] {
                    t.spawn(move || run(again, lock, takes_at));
                }
            }
        }
    });
}

const SAME_BAND_DIAL: u64 = 146_940_000;

/// ⛔ AN OVER THAT A LOCK CUTS DOES NOT COME BACK BY ITSELF, with or without a satellite, whatever line the PTT
/// is on: the licence shuts and opens again under a PTT or a Tune still held.
#[test]
fn an_over_the_licence_cuts_needs_a_new_press() {
    let mut back = Vec::new();
    for tune in [false, true] {
        for own_line in [false, true] {
            let what = format!("tune {tune}, own line {own_line}");
            let mut s = on_a_ready_radio();
            if own_line {
                s.own_line = true;
                s.rig.set_ptt_mode(PttMode::Vox);
            }
            let on = |s: &Scene| s.state.manual_ptt_applied || s.state.tuning_keyed;
            set(&s, tune, true);
            s.steps_of(10, 20.0);
            assert!(on(&s), "scene: on the air, {what}");
            s.engine.lock().unwrap().set_license_class("novice");
            s.steps_of(3, 20.0);
            assert!(!on(&s), "scene: cut, {what}");
            s.engine.lock().unwrap().set_license_class("extra");
            s.steps_of(50, 20.0);
            if on(&s) {
                back.push(what.clone());
            }
            set(&s, tune, false);
            s.steps_of(5, 20.0);
            set(&s, tune, true);
            s.steps_of(10, 20.0);
            assert!(on(&s), "a new press, {what}");
        }
    }
    assert!(back.is_empty(), "on the air again: {back:?}");
}
