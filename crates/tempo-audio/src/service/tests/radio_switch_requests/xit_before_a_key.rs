//! ⛔ AN XIT GOES TO THE RADIO AHEAD OF THE NEXT KEY, AND AN ANSWER OF "NO" IS TAKEN AT ITS WORD.
//!
//! The XIT is in the frequency shown and judged from the moment it is asked for. It used to wait for
//! the next poll, up to 0.75 s: a key inside that time went out without it, for the whole over, and
//! at a band edge outside it. One the radio refused stood on the screen as set. Both on every road
//! to a radio, so the stand-ins of the parent module, whatever the model.
use super::*;

/// Radio A on `dial` in `section`, TX on, RIT and XIT one offset as on most radios.
fn scene(section: &str, dial: f64) -> Scene {
    let mut s = Scene::new();
    {
        let mut e = s.eng();
        e.set_operating_mode(section, true);
        e.set_frequency(dial, "20m", "USB");
        e.set_tx_enabled(true);
    }
    s.a.held.lock().unwrap().one_offset = true;
    s.polls(4);
    s
}

/// The frequency shown, and judged.
fn shown_hz(s: &Scene) -> i64 {
    (s.eng().snapshot().radio.tx_emission_mhz.unwrap() * 1e6).round() as i64
}

#[test]
fn a_key_just_after_an_xit_goes_out_with_it() {
    for section in ["phone", "cw", "tune"] {
        let mode = if section == "cw" { "cw" } else { "phone" };
        let mut s = scene(mode, if mode == "cw" { 14.050 } else { 14.250 });
        for xit in [150, -40, 0] {
            let n = s.a.keyed().len();
            {
                let mut e = s.eng();
                e.request_xit(xit);
                match section {
                    "phone" => e.set_ptt(true),
                    "cw" => e.send_cw("E"),
                    _ => e.set_tune(true),
                }
            }
            s.tick(20.0);
            s.tick(20.0);
            let keyed = s.a.keyed().get(n).copied();
            assert_eq!(keyed, Some(shown_hz(&s)), "{section}, XIT {xit}");
            s.eng().halt_tx();
            for _ in 0..20 {
                s.tick(20.0);
            }
            s.eng().set_tx_enabled(true);
            s.polls(6);
        }
    }
}

/// Asked for within the second before this station's slot, where the poll stands aside for the key.
#[test]
fn an_ft8_over_goes_out_with_the_xit_asked_for_just_before_it() {
    let mut s = scene("digital", 14.074);
    s.now = 311_000.0;
    s.eng().start_cq(None).expect("scene");
    let until_keyed = |s: &mut Scene, n: usize, end: f64| {
        while s.a.keyed().len() == n && s.now < end {
            s.tick(20.0);
        }
        s.a.keyed().get(n).copied()
    };
    assert_eq!(until_keyed(&mut s, 0, 400_000.0), Some(14_074_000));
    let next = (s.now / 15_000.0).floor() * 15_000.0 + 30_000.0;
    while s.now < next - 300.0 {
        s.tick(20.0);
    }
    s.eng().request_xit(150);
    let n = s.a.keyed().len();
    assert_eq!(until_keyed(&mut s, n, next + 5_000.0), Some(14_074_150));
    assert!(s.now - next < 100.0, "in time: {}", s.now - next);
}

/// ⛔ The key at the band edge that was shown inside and went out outside.
#[test]
fn no_key_goes_outside_with_the_xit_of_a_moment_ago() {
    for (dial, first, then) in [(14.224_700, 0, 300), (14.225_300, 300, -300)] {
        let mut s = scene("phone", dial);
        s.eng().request_xit(first);
        s.polls(3);
        s.eng().request_xit(then);
        let on = s.key(false, 20.0);
        assert_eq!(on, (Some(14_225_000), true), "{dial} {first} {then}");
    }
}

/// ⛔ Never to a radio that is keyed: it would move the carrier.
#[test]
fn an_xit_asked_for_in_an_over_waits_for_its_end() {
    let mut s = scene("phone", 14.250);
    s.eng().set_ptt(true);
    s.tick(20.0);
    assert_eq!(s.a.keyed(), [14_250_000], "scene");
    let mark = s.a.mark();
    s.eng().request_xit(150);
    for _ in 0..60 {
        s.tick(20.0);
    }
    assert!(s.a.sets(mark).is_empty(), "{:?}", s.a.sets(mark));
    s.eng().set_ptt(false);
    s.tick(20.0);
    assert_eq!(s.key(false, 20.0).0, Some(14_250_150));
}

/// Two messages of four words, the second sent in the first one's second word: with it, or alone, the
/// XIT asked for in that word goes out behind the last word, and the next message has it.
fn an_xit_waits_for_the_cw_message(mut s: Scene, keyer: &str, keys: usize) {
    s.eng().set_cw_wpm(20);
    for (messages, xit) in [(1, 150), (2, -40)] {
        let (n, mark) = (s.a.keyed().len(), s.a.mark());
        let was = s.a.held.lock().unwrap().tx();
        s.eng().send_cw("TU TU TU TU");
        for _ in 0..90 {
            s.tick(20.0); // 1.8 s: a word is 1.2 s
        }
        assert!(s.eng().cw_sending(), "scene");
        s.eng().request_xit(xit);
        if messages == 2 {
            s.eng().send_cw("TU TU TU TU");
        }
        let end = s.now + 20_000.0;
        while s.a.sets(mark).iter().all(|l| !l.contains("XIT")) {
            assert!(s.now < end, "{keyer}: never sent");
            s.tick(20.0);
        }
        let ended = !s.eng().cw_sending() && s.now >= s.state.cw_keying_until;
        assert!(ended, "{keyer}, {messages}: between two words");
        assert_eq!(s.a.keyed()[n..], vec![was; keys * messages], "{keyer}");
        assert_eq!(s.a.got("T 1"), keyer == "sound card", "scene");
        s.polls(3);
        assert_eq!(s.a.held.lock().unwrap().tx(), shown_hz(&s), "{keyer}");
    }
}

/// ⛔ A CW message is one transmission, the gaps between its words included.
#[test]
fn an_xit_asked_for_in_a_cw_message_waits_for_its_end() {
    an_xit_waits_for_the_cw_message(scene("cw", 14.050), "CAT", 4);
}

#[test]
fn an_xit_asked_for_in_a_soundcard_cw_message_waits_for_its_end() {
    let s = scene("cw", 14.050);
    s.eng().set_cw_keyer("soundcard", 600.0);
    an_xit_waits_for_the_cw_message(s, "sound card", 4);
}

/// A stand-in WinKeyer for `s`, its port open: what Nexus writes it can be read from the first.
#[cfg(all(target_os = "linux", feature = "serial"))]
fn winkeyer(s: &mut Scene) -> (serialport::TTYPort, serialport::TTYPort) {
    use serialport::SerialPort;
    use std::io::{Read, Write};
    let (mut keyer, slave) = serialport::TTYPort::pair().expect("a pty pair");
    keyer.set_timeout(Duration::from_millis(100)).unwrap();
    let mut answers = keyer.try_clone().unwrap();
    answers.set_timeout(Duration::from_secs(3)).unwrap();
    std::thread::spawn(move || {
        let mut host_open = [0u8; 2];
        if answers.read_exact(&mut host_open).is_ok() {
            let _ = answers.write_all(&[0x17]);
        }
    });
    {
        let mut e = s.eng();
        let mut set = e.settings().clone();
        set.winkeyer_port = slave.name().unwrap();
        e.apply_settings(set);
        e.set_cw_keyer("winkeyer", 600.0);
        e.set_cw_wpm(20);
        e.set_tx_enabled(true);
    }
    s.polls(2);
    assert!(s.state.winkeyer.is_some(), "scene");
    (keyer, slave)
}

#[cfg(all(target_os = "linux", feature = "serial"))]
fn read_all(keyer: &mut serialport::TTYPort) -> Vec<u8> {
    let (mut all, mut buf) = (vec![], [0u8; 64]);
    while let Ok(n @ 1..) = std::io::Read::read(keyer, &mut buf) {
        all.extend_from_slice(&buf[..n]);
    }
    all
}

#[cfg(all(target_os = "linux", feature = "serial"))]
#[test]
fn an_xit_asked_for_in_a_winkeyer_message_waits_for_its_end() {
    let mut s = scene("cw", 14.050);
    let (mut keyer, _port) = winkeyer(&mut s);
    an_xit_waits_for_the_cw_message(s, "WinKeyer", 0);
    let words = read_all(&mut keyer)
        .windows(2)
        .filter(|w| w == b"TU")
        .count();
    assert_eq!(words, 12, "scene: the keyer had the words");
}

/// The radio refuses the XIT (an FT-891 through Hamlib), or takes its switch and refuses the amount
/// (an FT-991A), which left XIT on by whatever amount the radio still had.
#[test]
fn a_refused_xit_is_not_shown_and_not_left_on() {
    let both = vec![("U XIT", "RPRT -11\n"), ("Z", "RPRT -11\n")];
    for (answers, wire) in [
        (both, vec!["U XIT 1"]),
        (
            vec![("Z", "RPRT -11\n")],
            vec!["U XIT 1", "Z 150", "U XIT 0"],
        ),
    ] {
        let mut s = scene("phone", 14.250);
        {
            let mut h = s.a.held.lock().unwrap();
            h.answers = answers;
            h.xit = 2_000; // the amount the radio still has from its own knob, XIT off
        }
        let mark = s.a.mark();
        s.eng().request_xit(150);
        assert_eq!(s.key(false, 20.0).0, Some(14_250_000), "{wire:?}");
        assert_eq!(s.a.sets(mark), wire);
        assert_eq!(s.eng().snapshot().radio.xit_hz, 0);
        let detail = s.eng().snapshot().radio.cat_detail;
        assert!(detail.contains("did not take XIT +150 Hz"), "{detail}");
    }
}

/// Refused after one it took: that one is shown again, and stands.
#[test]
fn a_refused_xit_leaves_the_one_the_radio_has() {
    let mut s = scene("phone", 14.250);
    s.eng().request_xit(150);
    s.polls(2);
    s.a.held.lock().unwrap().answers = vec![("U XIT", "RPRT -9\n")];
    s.eng().request_xit(160);
    s.polls(2);
    assert_eq!(s.eng().snapshot().radio.xit_hz, 150);
    assert_eq!(s.key(false, 20.0).0, Some(14_250_150));
}

/// ⛔ One missed answer: the radio may have either, so both must be legal until it has taken one.
#[test]
fn an_unanswered_xit_opens_nothing() {
    let mut s = scene("phone", 14.224_700);
    s.a.held.lock().unwrap().answers = vec![("Z", "RPRT -5\n")];
    s.eng().request_xit(300);
    s.polls(2);
    assert_eq!(s.key(false, 20.0), (None, false));
    s.a.held.lock().unwrap().answers.clear();
    s.polls(4);
    s.eng().request_xit(310);
    s.polls(1);
    assert_eq!(s.key(false, 20.0), (Some(14_225_010), true));
}

/// RIT and XIT are one offset on most radios: RIT off cleared the XIT that stood on the screen.
#[test]
fn rit_off_leaves_the_xit_as_shown() {
    let mut s = scene("phone", 14.250);
    s.eng().request_xit(300);
    s.polls(2);
    for rit in [100, 0] {
        s.eng().request_rit(rit);
        s.polls(1);
    }
    assert_eq!(s.key(false, 20.0).0, Some(14_250_300));
    // Without an XIT nothing more is sent for it.
    s.eng().request_xit(0);
    s.polls(2);
    let mark = s.a.mark();
    s.eng().request_rit(0);
    s.polls(1);
    assert_eq!(s.a.sets(mark), ["U RIT 0", "J 0"]);
}

/// ⛔ RIT off clears the one offset, and the XIT sent again behind it is not answered, or refused: the
/// radio may be on its dial, so that is judged too until it has taken an XIT.
#[test]
fn rit_off_and_an_xit_not_taken_again_open_nothing() {
    for answer in [
        None,
        Some(("Z", "RPRT -5\n")),
        Some(("U XIT", "RPRT -5\n")),
        Some(("U XIT", "RPRT -9\n")),
    ] {
        let mut s = scene("phone", 14.224_700);
        s.eng().request_xit(300);
        s.polls(2);
        assert_eq!(s.key(false, 20.0), (Some(14_225_000), true), "scene");
        s.a.held.lock().unwrap().answers.extend(answer);
        s.eng().request_rit(0);
        s.polls(1);
        let on = s.key(false, 20.0);
        if answer.is_none() {
            assert_eq!(on, (Some(14_225_000), true), "it answered: nothing locks");
            continue;
        }
        assert_eq!(on, (None, false), "{answer:?}: it would key on 14.2247");
        s.a.held.lock().unwrap().answers.clear();
        s.polls(4);
        s.eng().request_xit(310);
        s.polls(1);
        assert_eq!(s.key(false, 20.0), (Some(14_225_010), true), "{answer:?}");
    }
}

/// ⛔ RIT on beside an XIT: the radio may have made its amount the XIT's too.
#[test]
fn a_rit_beside_an_xit_opens_nothing() {
    let mut s = scene("phone", 14.224_700);
    s.eng().request_xit(300);
    s.polls(2);
    assert!(s.key(false, 20.0).1, "scene");
    s.eng().request_rit(100);
    s.polls(1);
    assert_eq!(s.key(false, 20.0), (None, false), "it would key on 14.2248");
}

/// ⛔ VOX switched off just before the radio is changed: a radio left on VOX transmits by itself.
#[test]
fn vox_off_reaches_the_radio_that_is_left() {
    for (off, wait) in [(true, false), (true, true), (false, false)] {
        let mut s = scene("phone", 14.250);
        s.eng().request_rig_func("vox", true);
        s.polls(2);
        assert!(s.a.held.lock().unwrap().vox, "scene");
        s.eng()
            .request_rig_func(if off { "vox" } else { "nb" }, false);
        s.to(s.b_id);
        let (a, b) = (s.a.mark(), s.b.mark());
        let pool = Arc::clone(&s.pool);
        let held = wait.then(|| pool.lock().unwrap());
        s.polls(2);
        drop(held);
        s.polls(3);
        let vox = |r: &Radio, mark| r.sets(mark).iter().filter(|l| l.contains("VOX")).count();
        assert_eq!(vox(&s.a, a), usize::from(off), "once, and only when asked");
        assert_eq!(s.a.held.lock().unwrap().vox, !off);
        assert_eq!(vox(&s.b, b), 0, "never to the other radio");
    }
}

/// ⛔ …whatever is changed after that before the loop's next pass. Back on the radio, it is a VOX
/// off like any other, and nothing is left of it to undo a later VOX on.
#[test]
fn vox_off_is_not_lost_to_a_second_change() {
    for order in ["B C", "B A B", "B A"] {
        let mut s = scene("phone", 14.250);
        let c = {
            let mut e = s.eng();
            let c = e.add_radio();
            e.set_active_radio(0);
            c
        };
        s.eng().request_rig_func("vox", true);
        s.polls(3);
        assert!(s.a.held.lock().unwrap().vox, "scene");
        s.eng().request_rig_func("vox", false);
        for to in order.split(' ') {
            s.to(match to {
                "A" => 0,
                "B" => s.b_id,
                _ => c,
            });
        }
        s.polls(3);
        assert!(!s.a.held.lock().unwrap().vox, "{order}: left on VOX");
        if order == "B A" {
            s.eng().request_rig_func("vox", true);
            s.polls(3);
            s.to(s.b_id);
            s.polls(3);
            assert!(s.a.held.lock().unwrap().vox, "switched on since");
        }
    }
}

/// ⛔ A radio that answers slowly holds up no stop: the VOX off goes out behind the keyers' stops.
#[cfg(all(target_os = "linux", feature = "serial"))]
#[test]
fn the_keyers_stop_before_the_vox_off_goes_out() {
    let mut s = scene("cw", 14.050);
    let (mut keyer, _port) = winkeyer(&mut s);
    s.eng().request_rig_func("vox", true);
    s.polls(2);
    s.eng().send_cw("TU TU TU TU");
    s.tick(20.0);
    s.eng().request_rig_func("vox", false);
    let had = read_all(&mut keyer);
    assert!(had.windows(2).any(|w| w == b"TU"), "scene: {had:02x?}");
    let at_vox: Arc<Mutex<Option<Vec<u8>>>> = Arc::default();
    let seen = Arc::clone(&at_vox);
    let mut wire = keyer.try_clone_native().unwrap();
    let look = move || *seen.lock().unwrap() = Some(read_all(&mut wire));
    *s.a.hook.lock().unwrap() = Some(("U VOX 0".into(), Box::new(look)));
    s.to(s.b_id);
    s.tick(20.0);
    let had = at_vox.lock().unwrap().take().expect("VOX off was sent");
    assert!(
        had.contains(&crate::winkeyer::CLEAR_BUFFER[0]),
        "{had:02x?}"
    );
}
