//! ⛔ A SATELLITE, A REPEATER AND THE TUNE POWER AT ONE KEY. Each has something the key waits for: the bird
//! its uplink, with the bird's tone on it; the repeater left behind the end of its shift and tone; Tune
//! its power. They go out in that order, the power last, and then the key; nothing goes into the key,
//! and let go of or stopped while any of them is waited for, nothing keys.

use super::*;

const FTDX10: u32 = 1042;
const LINEAR: DownlinkClass = DownlinkClass::Usb;
const RS44: (&str, u64, u64) = ("RS-44", 145_965_000, 435_640_000);
/// Hz and tenths of Hz.
const REPEATER: (u64, i64, u32) = (146_940_000, -600_000, 1035);

/// What a key does on the way: Tune with a Tune power, or PTT.
fn press(s: &Pass, tune: bool, on: bool) {
    let mut e = s.engine.lock().unwrap();
    if tune {
        e.set_tune(on);
    } else {
        e.set_ptt(on);
    }
}

fn radio(s: &Pass) -> std::sync::MutexGuard<'_, Radio> {
    s.radio.lock().unwrap()
}

/// A radio on 50 %, which can say so, with a Tune power of 10 %.
fn tuned_at_ten(model: u32) -> Pass {
    let mut s = Pass::new(model);
    radio(&s).power = 0.5;
    {
        let mut e = s.engine.lock().unwrap();
        let mut set = e.settings().clone();
        set.tune_power_pct = Some(10);
        e.apply_settings(set);
        e.set_tx_enabled(true);
    }
    s.go(30);
    s
}

/// On the repeater, with its shift and tone in the radio; `b`: on VFO B, selected in Nexus.
fn on_the_repeater(s: &mut Pass, b: bool) {
    if b {
        s.engine.lock().unwrap().request_vfo(true);
        s.go(20);
        assert!(radio(s).on_b, "scene: VFO B");
    }
    repeater(s, 146.94, "minus", REPEATER.2);
    s.go(20);
    let mut r = radio(s);
    let on = r.selected().clone();
    let is = (on.hz, on.sign * r.offset_hz, on.tone);
    assert_eq!(is, REPEATER, "scene");
}

fn taken(s: &Pass, tune: bool) -> bool {
    let e = s.engine.lock().unwrap();
    if tune {
        e.tuning()
    } else {
        e.manual_ptt()
    }
}

/// Keyed at last and let go of: the frequency, the tone, the shift and the power it went out with. Pressed
/// again while transmit is locked, as the screen says to.
fn keyed(s: &mut Pass, tune: bool) -> Option<(u64, u32, i64, f32)> {
    let before = radio(s).keys.len();
    for _ in 0..60 {
        if !taken(s, tune) {
            press(s, tune, true);
        }
        s.step();
        if radio(s).keys.len() > before {
            break;
        }
    }
    s.go(3);
    press(s, tune, false);
    s.go(20);
    let r = radio(s);
    assert!(!r.keyed);
    let ((hz, tone), (shift, power)) = (*r.keys.get(before)?, r.keyed_as[before]);
    Some((hz, tone, shift, power))
}

/// ⛔ Nothing that sets anything went to the radio between a key and its unkey.
fn nothing_went_into_a_key(s: &Pass, what: &str) {
    let log = s.log.lock().unwrap();
    let mut keyed = false;
    for l in log.iter() {
        match l.as_str() {
            "T 0" => keyed = false,
            l if l.starts_with("T ") => keyed = true,
            l => assert!(
                !keyed || !"FMXISCROLUVGWJZ".contains(&l[..1]),
                "{what}: {l} into a key: {log:?}"
            ),
        }
    }
}

/// ⛔ NO SHIFT AND NO TONE OF THE REPEATER LEFT ON A SATELLITE'S UPLINK, whichever VFO the repeater was on, and
/// the machine has its own again after the pass; a channel of another band has none.
#[test]
fn a_repeater_a_bird_and_the_repeater_again() {
    for model in [FT991, IC705, TS2000] {
        for b in [false, true] {
            for (bird, class) in [(SO50_FM, FM), (TEVEL, FM), (PO101, FM), (RS44, LINEAR)] {
                let what = format!("{model}, on VFO B {b}, {}", bird.0);
                let mut s = Pass::new(model);
                on_the_repeater(&mut s, b);
                s.pick(bird, class);
                s.go(30);
                let on = keyed(&mut s, false);
                let (hz, tone, shift, _) = on.unwrap_or_else(|| panic!("{what}: {}", s.says()));
                assert_eq!((hz, shift), (bird.1, 0), "{what}: {:?}", s.wire(0));
                if model == FT991 && class.is_fm() {
                    let own = [(SO50_FM, 670), (TEVEL, 0), (PO101, 1413)];
                    let own = own.iter().find(|(b, _)| b.0 == bird.0).unwrap().1;
                    assert_eq!(tone, own, "{what}");
                }
                s.let_go();
                s.go(20);
                s.engine.lock().unwrap().set_frequency(146.94, "2m", "FM");
                s.go(20);
                let on = keyed(&mut s, false).map(|k| (k.0, k.2, k.1));
                assert_eq!(on, Some(REPEATER), "{what}: after it: {:?}", s.wire(0));
                s.engine.lock().unwrap().set_frequency(446.0, "70cm", "FM");
                let on = keyed(&mut s, false).map(|k| (k.0, k.2, k.1));
                assert_eq!(on, Some((446_000_000, 0, 0)), "{what}: and then a channel");
                nothing_went_into_a_key(&s, &what);
            }
        }
    }
}

/// ⛔ THE SHIFT IS OFF THE VFO LEFT ALSO WHERE THE RADIO GIVES THAT LINE NO ANSWER, taken or not: it is sent once
/// more. A satellite, SPLIT in FM, and A pressed in Nexus; the next key is on the frequency shown.
#[test]
fn a_shift_off_with_no_answer_is_sent_once_more() {
    for model in [FT991, IC705, FTDX10] {
        for act in ["bird", "SPLIT", "A"] {
            for lost in [Fault::LostNotTaken, Fault::LostTaken] {
                let what = format!("{model}, {act}, {lost:?}");
                let mut s = Pass::new(model);
                on_the_repeater(&mut s, true);
                radio(&s).fault = Some(("R None", lost, 1));
                match act {
                    "bird" => s.pick(SO50_FM, FM),
                    "SPLIT" => s.engine.lock().unwrap().request_split(Some(147.06)),
                    _ => s.engine.lock().unwrap().request_vfo(false),
                }
                s.go(40);
                assert_eq!(radio(&s).fault.unwrap().2, 0, "scene: {what}: one lost");
                let left = {
                    let r = radio(&s);
                    (r.b.sign, r.on_b)
                };
                assert_eq!(left, (0, false), "{what}");
                let hz = match act {
                    "bird" => SO50_FM.1,
                    "SPLIT" => 147_060_000,
                    _ => continue,
                };
                let on = keyed(&mut s, false).map(|k| (k.0, k.2));
                assert_eq!(on, Some((hz, 0)), "{what}: {}", s.says());
                nothing_went_into_a_key(&s, &what);
            }
        }
    }
}

/// …ONCE, AND ONLY WITH NO ANSWER: a radio that refuses it is not asked again, and a dead one is asked twice,
/// goes on to the select, and nothing keys.
#[test]
fn a_shift_off_is_sent_no_third_time_and_not_again_when_refused() {
    for (dead, times) in [(false, 1), (true, 2)] {
        let mut s = Pass::new(IC705);
        on_the_repeater(&mut s, true);
        let from = s.sent();
        if dead {
            radio(&s).silent = true;
        } else {
            radio(&s).fault = Some(("R None", Fault::Refused, 1));
        }
        s.pick(SO50_FM, FM);
        press(&s, false, true);
        s.step();
        let log = s.log.lock().unwrap()[from..].to_vec();
        let select = log.iter().position(|l| l == "V VFOA").expect("the select");
        let off = log[..select].iter().filter(|l| *l == "R None").count();
        assert_eq!(off, times, "dead {dead}: {log:?}");
        if dead {
            s.go(60);
            assert!(radio(&s).keys.is_empty(), "keyed: {:?}", s.wire(from));
        }
    }
}

/// VFO B and A again pressed in Nexus during the pass, from a repeater: the uplink stays without a shift, and
/// the machine has its own again.
#[test]
fn a_and_b_pressed_in_a_pass_leave_no_shift_and_lose_none() {
    for model in [FT991, IC705] {
        let mut s = Pass::new(model);
        on_the_repeater(&mut s, false);
        s.pick(SO50_FM, FM);
        s.go(30);
        for b in [true, false] {
            s.engine.lock().unwrap().request_vfo(b);
            s.go(30);
        }
        let on = keyed(&mut s, false).map(|k| (k.0, k.2));
        assert_eq!(on, Some((SO50_FM.1, 0)), "{model}: {}", s.says());
        s.let_go();
        s.go(20);
        s.engine.lock().unwrap().set_frequency(146.94, "2m", "FM");
        s.go(20);
        let on = keyed(&mut s, false).map(|k| (k.0, k.2, k.1));
        assert_eq!(on, Some(REPEATER), "{model}: after it");
        nothing_went_into_a_key(&s, "A and B");
    }
}

/// ⛔ THE ORDER AT ONE KEY, pressed together with the pick: the repeater's shift off, the uplink, the power
/// for Tune, the key. Behind it Tune gives back the power the radio was on.
#[test]
fn the_uplink_and_the_shift_go_first_the_power_next_and_then_the_key() {
    for tune in [false, true] {
        for b in [false, true] {
            let what = format!("tune {tune}, on VFO B {b}");
            let mut s = tuned_at_ten(FT991);
            on_the_repeater(&mut s, b);
            let from = s.sent();
            s.pick(SO50_FM, FM);
            let on = keyed(&mut s, tune);
            let power = if tune { 0.1 } else { 0.5 };
            assert_eq!(on, Some((SO50_FM.1, 670, 0, power)), "{what}");
            let key = s.at(from, "T 1").or(s.at(from, "T 3")).unwrap();
            for line in ["R None", "C 670", "W AB", "S 1"] {
                assert!(s.at(from, line).unwrap() < key, "{what}: {line}");
            }
            if tune {
                let set = s.at(from, "L RFPOWER 0.1").unwrap();
                assert!(s.at(from, "W AB").unwrap() < set && set < key, "{what}");
            }
            assert_eq!(radio(&s).power, 0.5, "{what}: given back");
            nothing_went_into_a_key(&s, &what);
        }
    }
}

/// The end of a repeater ahead of a Tune, pressed with the change of band: shift and tone off, then the
/// power, then the key.
#[test]
fn a_tune_right_behind_a_change_of_band_waits_for_the_shift_and_then_the_power() {
    let mut s = tuned_at_ten(FT991);
    on_the_repeater(&mut s, false);
    let from = s.sent();
    s.engine.lock().unwrap().set_frequency(446.0, "70cm", "FM");
    let on = keyed(&mut s, true);
    assert_eq!(on, Some((446_000_000, 0, 0, 0.1)));
    let at = |line: &str| s.at(from, line).unwrap_or_else(|| panic!("{line}"));
    assert!(at("R None") < at("L RFPOWER 0.1") && at("C 0") < at("L RFPOWER 0.1"));
    assert!(at("L RFPOWER 0.1") < s.at(from, "T 1").or(s.at(from, "T 3")).unwrap());
    assert_eq!(radio(&s).power, 0.5, "given back");
    nothing_went_into_a_key(&s, "band");
}

/// ⛔ TUNE WAITS FOR A LINE THAT IS HELD, in whichever step it is pressed: the radio left the question ahead
/// of the receive tone's end unanswered, and no power would reach it. Then it keys, at the Tune power.
#[test]
fn a_tune_pressed_as_the_line_is_held_waits_and_keys_at_its_power() {
    let (mut pressed, mut held) = (0, 0);
    for step in 0..14 {
        let mut s = tuned_at_ten(FT991);
        radio(&s).behind_a_copy = Some(("w TX", Fault::Held, 1));
        s.pick(SO50_FM, FM);
        s.go(step);
        press(&s, true, true);
        if !taken(&s, true) {
            continue; // locked: the uplink is not in
        }
        pressed += 1;
        let mut said = Vec::new();
        for _ in 0..40 {
            said.extend(s.live_for(Duration::from_millis(100)).said);
            held += usize::from(s.rig.line_is_held());
        }
        press(&s, true, false);
        s.go(10);
        let r = radio(&s);
        let on = r.keys.first().copied().zip(r.keyed_as.first().copied());
        let at_ten = ((SO50_FM.1, 670), (0, 0.1));
        assert_eq!(on, Some(at_ten), "step {step}: {:?}", said);
        drop(r);
        nothing_went_into_a_key(&s, &format!("step {step}"));
    }
    assert!(pressed > 5 && held > 10, "scene: {pressed}, {held}");
}

/// ⛔ STOP TX, AND LETTING GO, IN EVERY STATE A KEY NOW WAITS IN: for the uplink, for the bird's tone, for
/// the end of a repeater's shift, for the Tune power, and for a line that is held. Nothing keys then,
/// nor later, when the radio takes what was waited for; and the next press does.
#[test]
fn stopped_or_let_go_of_while_it_waits_nothing_keys() {
    for (line, bird) in [
        ("I ", true),
        ("S 1", true),
        ("C ", true),
        ("w OI", true),
        ("W", true),
        ("R ", false),
        ("C ", false),
        ("L RFPOWER 0.1", true),
        ("L RFPOWER 0.1", false),
    ] {
        for fault in [Fault::Refused, Fault::LostNotTaken] {
            for tune in [false, true] {
                for stop in [false, true] {
                    if line.starts_with('L') && !tune {
                        continue;
                    }
                    let what = format!("{line} {fault:?} bird {bird} tune {tune} stop {stop}");
                    let mut s = tuned_at_ten(FT991);
                    on_the_repeater(&mut s, false);
                    radio(&s).fault = Some((line, fault, usize::MAX));
                    if bird {
                        s.pick(SO50_FM, FM);
                    } else {
                        s.engine.lock().unwrap().set_frequency(446.0, "70cm", "FM");
                    }
                    press(&s, tune, true);
                    s.go(1);
                    assert!(radio(&s).keys.is_empty(), "scene: {what}: it waits");
                    if stop {
                        s.engine.lock().unwrap().halt_tx();
                    } else {
                        press(&s, tune, false);
                    }
                    s.go(30);
                    radio(&s).fault = None;
                    s.go(60);
                    let keys = radio(&s).keys.clone();
                    assert_eq!(keys, [], "{what}: {}", s.says());
                    {
                        // Picked again, as the operator does where the radio refused it.
                        let mut e = s.engine.lock().unwrap();
                        e.set_tx_enabled(true);
                        if !bird {
                            e.set_frequency(446.0, "70cm", "FM");
                        }
                    }
                    if bird {
                        s.pick(SO50_FM, FM);
                    }
                    s.go(20);
                    let on = keyed(&mut s, tune);
                    let hz = if bird { SO50_FM.1 } else { 446_000_000 };
                    let power = if tune { 0.1 } else { 0.5 };
                    let on = on.map(|(hz, _, shift, power)| (hz, shift, power));
                    assert_eq!(on, Some((hz, 0, power)), "{what}: the next press");
                    nothing_went_into_a_key(&s, &what);
                }
            }
        }
    }
}
