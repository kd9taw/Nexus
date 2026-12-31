//! The three questions, against Hamlib with its note and against Nexus's own CI-V daemon.

use super::*;
use crate::civ::broker::CivDaemon;
use crate::civ::commands::IcomModel;
use crate::civ::frame::freq_to_bcd;
use crate::noted_hamlib::{lock, serve, Icom, Wire};
use std::sync::Mutex;

/// Every radio that is asked: Hamlib's number, CI-V address, and the own daemon's model of it (an
/// IC-7850/7851 has none).
const RADIOS: [(u32, u8, Option<IcomModel>); 8] = [
    (3073, 0x94, Some(IcomModel::Ic7300)),
    (3075, 0x8E, None),
    (3078, 0x98, Some(IcomModel::Ic7610)),
    (3081, 0xA2, Some(IcomModel::Ic9700)),
    (3085, 0xA4, Some(IcomModel::Ic705)),
    (3090, 0xAC, Some(IcomModel::Ic905)),
    (3092, 0xB2, Some(IcomModel::Ic7760)),
    (3094, 0xB6, Some(IcomModel::Ic7300Mk2)),
];
const ASKS: [&[u8]; 3] = [&[0x1C, 0x03], &[0x1C, 0x00], &[0x25, 0x00]];

/// A `Rig` on Hamlib with its note, as Nexus opens one on a rigctld it started.
fn hamlib(model: u32, radio: &Arc<Mutex<Icom>>) -> Rig {
    let mut rig = Rig::rigctld(&serve(model, radio));
    rig.set_hamlib_model(model);
    rig.radio_asked = Some(u64::MAX);
    rig
}

/// A `Rig` on Nexus's own CI-V daemon.
fn own(model: IcomModel, radio: &Arc<Mutex<Icom>>) -> (CivDaemon, Rig) {
    let addr = lock(radio).addr;
    let wire = Wire {
        radio: Arc::clone(radio),
        back: Vec::new(),
    };
    let d = CivDaemon::start_with_io(Box::new(wire), addr, 0, 1, Some(model)).unwrap();
    let mut rig = Rig::rigctld(&d.local_addr().to_string());
    rig.set_own_civ(Some(d.backend()));
    rig.set_tx_gate(Some(d.tx_gate()));
    // The daemon takes no key before it has seen Main selected.
    rig.read_freq().unwrap();
    (d, rig)
}

/// `scene` on an IC-9700, over Hamlib and on the own link.
fn on_both_links(scene: impl Fn(&str, Rig, Arc<Mutex<Icom>>)) {
    let radio = Icom::new(0xA2);
    scene("Hamlib", hamlib(3081, &radio), radio);
    let radio = Icom::new(0xA2);
    let (_d, rig) = own(IcomModel::Ic9700, &radio);
    scene("own CI-V", rig, radio);
}

fn questions(radio: &Mutex<Icom>) -> usize {
    let r = lock(radio);
    ASKS.iter().map(|q| r.asked(q)).sum()
}

/// A change made at the radio 5 ms before is in each answer, 100 of 100. CONTROL: `f`, `t` and `s`
/// tell what was.
#[test]
fn each_answer_shows_a_change_made_a_moment_before() {
    on_both_links(|link, mut rig, radio| {
        if link == "Hamlib" {
            rig.read_freq().unwrap();
            rig.read_ptt().unwrap();
            rig.read_split().unwrap();
        }
        for i in 0..100_u64 {
            let (tx, dial, keyed) = {
                let mut r = lock(&radio);
                r.set.split = i % 2 == 0;
                r.set.selected[0] = usize::from(i % 4 > 1);
                r.set.dials[0] = [1_296_100_001 + i, 1_296_200_001 + i];
                r.set.keyed = i % 3 == 0;
                (r.tx_hz(), *r.dial(), r.set.keyed)
            };
            std::thread::sleep(Duration::from_millis(5));
            assert_eq!(rig.says_tx_hz(), Some(tx), "{link} {i}");
            assert_eq!(rig.fresh_dial(), Some(dial), "{link} {i}");
            assert_eq!(rig.fresh_ptt(), Some(keyed), "{link} {i}");
        }
        if link == "Hamlib" {
            // Read afresh, and then changed at the radio.
            std::thread::sleep(Duration::from_millis(1_600));
            rig.read_freq().unwrap();
            assert!(rig.read_ptt().is_some() && rig.read_split().is_some());
            let (keyed, split) = {
                let mut r = lock(&radio);
                r.set.dials[0] = [1_297_000_000; 2];
                r.set.keyed = !r.set.keyed;
                r.set.split = !r.set.split;
                (r.set.keyed, r.set.split)
            };
            assert_ne!(rig.read_freq().unwrap(), 1_297_000_000, "CONTROL: `f`");
            assert_ne!(rig.read_ptt(), Some(keyed), "CONTROL: `t`");
            assert_ne!(rig.read_split().unwrap().0, split, "CONTROL: `s`");
            assert_eq!(rig.says_tx_hz(), Some(1_297_000_000));
        }
    });
}

/// SPLIT, the VFO selected at the radio, Main and Sub, and satellite mode are all in the answer.
#[test]
fn the_answer_is_where_the_radio_transmits_in_each_state() {
    on_both_links(|link, mut rig, radio| {
        for (split, selected, satellite, access, tx) in [
            (false, 0, false, 0, 1_296_100_000),
            (true, 0, false, 0, 1_296_200_000),
            (true, 1, false, 0, 1_296_100_000),
            (false, 0, true, 0, 435_100_000),
            (false, 0, false, 1, 1_296_100_000),
        ] {
            {
                let mut r = lock(&radio);
                (r.set.split, r.set.satellite, r.set.access) = (split, satellite, access);
                r.set.selected[0] = selected;
            }
            let says = rig.says_tx_hz();
            assert_eq!(
                says,
                Some(tx),
                "{link} split {split} B {selected} sat {satellite}"
            );
        }
    });
}

/// ⛔ NO QUESTION KEYS, RETUNES OR CHANGES A RADIO: every radio asked, on both links, one that knows
/// the questions and one that knows none. Nothing reaches it but the three, without a value.
#[test]
fn no_question_changes_anything_at_any_radio() {
    for (model, addr, own_model) in RADIOS {
        for knows in [true, false] {
            for on_own in [false, true] {
                let radio = Icom::new(addr);
                let (_d, mut rig) = match (on_own, own_model) {
                    (false, _) => (None, hamlib(model, &radio)),
                    (true, Some(own_model)) => {
                        let (d, rig) = own(own_model, &radio);
                        (Some(d), rig)
                    }
                    (true, None) => continue,
                };
                if !knows {
                    lock(&radio).lacks = vec![[0x1C, 0x03], [0x1C, 0x00], [0x25, 0x00]];
                }
                lock(&radio).heard.clear();
                let was = lock(&radio).set.clone();
                for _ in 0..10 {
                    assert_eq!(rig.says_tx_hz().is_some(), knows, "{model}");
                    assert_eq!(rig.fresh_ptt().is_some(), knows, "{model}");
                    assert_eq!(rig.fresh_dial().is_some(), knows, "{model}");
                }
                let r = lock(&radio);
                assert_eq!(r.set, was, "{model}: something changed");
                let asked = if knows { 10 } else { 4 };
                for q in ASKS {
                    assert_eq!(r.asked(q), asked, "{model} own {on_own}: {q:02x?}");
                }
                // The own daemon asks things of its own; over Hamlib there is nothing else.
                if !on_own {
                    assert_eq!(r.heard.len(), 3 * asked, "{model}: {:02x?}", r.heard);
                }
                let sets = |b: &Vec<u8>| b.starts_with(&[0x1C, 0x00]) && b.len() > 2;
                assert!(!r.heard.iter().any(sets), "{model}: {:02x?}", r.heard);
            }
        }
    }
}

/// A radio that is not one of them, and a rigctld Nexus has not asked which radio it serves, get not
/// one byte.
#[test]
fn no_other_radio_is_asked() {
    for model in [1, 2, 1035, 1042, 2014, 3009, 3060, 3068, 3070, 3087, 3088] {
        let radio = Icom::new(0xA2);
        let mut rig = hamlib(model, &radio);
        assert_eq!(rig.says_tx_hz(), None, "{model}");
        assert_eq!((rig.fresh_ptt(), rig.fresh_dial()), (None, None), "{model}");
        assert!(lock(&radio).heard.is_empty(), "{model}");
    }
    let radio = Icom::new(0xA2);
    let mut rig = hamlib(3081, &radio);
    rig.radio_asked = None;
    assert_eq!(rig.says_tx_hz(), None);
    assert!(lock(&radio).heard.is_empty(), "a rigctld nobody asked");
    // One that turns out to serve another radio.
    let mut rig = Rig::rigctld(&serve(1035, &radio));
    rig.set_hamlib_model(3081);
    rig.radio_asked = Some(u64::MAX);
    assert_eq!(rig.says_tx_hz(), None);
    assert!(lock(&radio).heard.is_empty(), "another make's rigctld");
}

/// The radio sends its dial by itself, as the knob turns, ahead of the answer: the number is right or
/// there is none, and the next key, dial and TX dial go through as if nothing had been asked.
#[test]
fn a_frame_in_between_is_not_taken_and_leaves_nothing_behind() {
    on_both_links(|link, mut rig, radio| {
        for i in 0..20_u64 {
            let hz = 1_296_150_000 + i * 1_000;
            {
                let mut r = lock(&radio);
                r.set.dials[0] = [hz, hz + 7];
                r.set.split = true;
                r.turning = 1;
            }
            let says = rig.says_tx_hz();
            assert_eq!(says, Some(hz + 7), "{link} {i}");
            rig.ptt(true)
                .unwrap_or_else(|e| panic!("{link} {i}: the key: {e}"));
            rig.ptt(false)
                .unwrap_or_else(|e| panic!("{link} {i}: the unkey: {e}"));
            rig.set_freq(hz + 1)
                .unwrap_or_else(|e| panic!("{link} {i}: the dial: {e}"));
            lock(&radio).turning = 1;
            assert_eq!(rig.fresh_dial(), Some(hz + 1), "{link} {i}");
            lock(&radio).turning = 1;
            assert_eq!(rig.fresh_ptt(), Some(false), "{link} {i}");
            rig.set_split_freq(hz + 9)
                .unwrap_or_else(|e| panic!("{link} {i}: the TX dial: {e}"));
        }
        // Other frames each time: no number, and still nothing behind.
        lock(&radio).turning = 3;
        let says = rig.says_tx_hz();
        assert_eq!(says.is_none(), link == "Hamlib", "{link}: {says:?}");
        rig.ptt(true)
            .unwrap_or_else(|e| panic!("{link}: the key: {e}"));
        rig.ptt(false).unwrap();
        assert_eq!(
            lock(&radio).reopened,
            0,
            "{link}: the port was closed for it"
        );
    });
}

/// A cable that gives each question back, the answer behind it or in one piece with it: no number over
/// Hamlib, asked once in all, the port left open, and the key right after it goes through. The own daemon
/// knows its own frames and answers.
#[test]
fn a_cable_that_echoes_gives_no_wrong_number() {
    for together in [true, false] {
        on_both_links(|link, mut rig, radio| {
            let tx = {
                let mut r = lock(&radio);
                (r.echoes, r.together) = (true, together);
                r.tx_hz()
            };
            let want = (link != "Hamlib").then_some(tx);
            assert_eq!(rig.says_tx_hz(), want, "{link}");
            rig.ptt(true)
                .unwrap_or_else(|e| panic!("{link}, together {together}: the key: {e}"));
            rig.ptt(false).unwrap();
            for _ in 0..5 {
                assert_eq!(rig.says_tx_hz(), want, "{link}");
            }
            if link == "Hamlib" {
                assert_eq!(questions(&radio), 1, "asked, and never again");
                assert_eq!(lock(&radio).reopened, 0);
                assert!(rig.why_no_tx_word().unwrap().contains("Echo Back"));
            }
        });
    }
}

/// An answer to another controller (Hamlib's own to `1C 03`, which it asks too) and one to another question
/// are not taken for this one's, and leave nothing behind.
#[test]
fn an_answer_meant_for_another_or_to_another_question_is_not_taken() {
    let radio = Icom::new(0xA2);
    let mut rig = hamlib(3081, &radio);
    for (to, body) in [(0xE0, [0x1C, 0x03]), (0xE1, [0x25, 0x00])] {
        let not_tx = freq_to_bcd(1_297_000_000);
        lock(&radio).ahead = [&[0xFE, 0xFE, to, 0xA2], &body[..], &not_tx, &[END]].concat();
        assert_eq!(
            rig.says_tx_hz(),
            Some(1_296_100_000),
            "{to:02x} {body:02x?}"
        );
        assert!(lock(&radio).ahead.is_empty(), "CONTROL: it came");
        rig.ptt(true).unwrap();
        rig.ptt(false).unwrap();
    }
}

/// The S-meter's reader puts no read of its own in between.
#[test]
fn the_s_meter_reader_is_held_for_a_question() {
    let radio = Icom::new(0xA2);
    let mut rig = hamlib(3081, &radio);
    let gate = Arc::new(crate::smeter_reader::Gate::default());
    rig.set_smeter_gate(Some(Arc::clone(&gate)));
    gate.open();
    assert!(gate.is_open(), "CONTROL");
    assert!(rig.says_tx_hz().is_some());
    assert!(!gate.is_open());
}

/// After a question the radio left unanswered nothing is read until rigctld has its port open again: the
/// first read that goes out is answered.
#[test]
fn nothing_is_read_while_rigctld_has_the_port_closed() {
    let radio = Icom::new(0xA2);
    let mut rig = hamlib(3081, &radio);
    lock(&radio).silent = true;
    assert_eq!(rig.says_tx_hz(), None);
    lock(&radio).silent = false;
    let until = Instant::now() + Duration::from_secs(6);
    while rig.read_freq().is_err() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(rig.read_freq().unwrap(), 1_296_100_000);
    let r = lock(&radio);
    assert_eq!((r.reopened, r.into_closed), (1, 0));
}

/// A refusal (`FA`) and a blank memory (`FF`) are no number, and are asked four times at most. A radio
/// that has answered before is asked on: a memory is left again.
#[test]
fn a_refusal_and_a_blank_memory_are_no_number() {
    on_both_links(|link, mut rig, radio| {
        lock(&radio).lacks = vec![[0x1C, 0x03]];
        for _ in 0..10 {
            assert_eq!(rig.says_tx_hz(), None, "{link}");
        }
        assert_eq!(lock(&radio).asked(&[0x1C, 0x03]), 4, "{link}");
        // Connected anew it is asked again, and now it knows.
        lock(&radio).lacks.clear();
        rig.ask_the_radio_anew();
        assert_eq!(rig.says_tx_hz(), Some(1_296_100_000), "{link}");
        lock(&radio).blank = true;
        for _ in 0..10 {
            assert_eq!(rig.says_tx_hz(), None, "{link}");
            assert_eq!(rig.fresh_ptt(), Some(false), "{link}");
        }
        lock(&radio).blank = false;
        assert_eq!(
            rig.says_tx_hz(),
            Some(1_296_100_000),
            "{link}: out of the memory"
        );
    });
}

/// A radio that does not answer: none, within the link's deadline, four times at most. Right after one,
/// nothing more is asked of it.
#[test]
fn a_silent_radio_gives_none_in_time_and_is_asked_four_times() {
    on_both_links(|link, mut rig, radio| {
        assert!(rig.says_tx_hz().is_some(), "{link}: premise");
        lock(&radio).heard.clear();
        lock(&radio).silent = true;
        for round in 1..=6 {
            let began = Instant::now();
            assert_eq!(rig.says_tx_hz(), None, "{link}");
            let took = began.elapsed();
            assert!(took < Duration::from_millis(1_200), "{link}: {took:?}");
            assert_eq!(lock(&radio).asked(&[0x1C, 0x03]), round.min(4), "{link}");
            if round <= 4 {
                assert_eq!(rig.fresh_dial(), None, "{link}");
                assert_eq!(
                    lock(&radio).asked(&[0x25, 0x00]),
                    0,
                    "{link}: behind a silence"
                );
                std::thread::sleep(Duration::from_millis(3_700));
            }
        }
    });
}

/// ⛔ Nothing is asked while Nexus keys, nor while another program does through its own daemon.
#[test]
fn nothing_is_asked_while_keyed() {
    on_both_links(|link, mut rig, radio| {
        rig.ptt(true).unwrap();
        let before = questions(&radio);
        for _ in 0..5 {
            assert_eq!(rig.says_tx_hz(), None, "{link}");
            assert_eq!((rig.fresh_ptt(), rig.fresh_dial()), (None, None), "{link}");
        }
        assert_eq!(questions(&radio), before, "{link}: asked over a key");
        rig.ptt(false).unwrap();
        assert!(rig.says_tx_hz().is_some(), "{link}: CONTROL: asked again");
    });
    let radio = Icom::new(0xA2);
    let (d, mut rig) = own(IcomModel::Ic9700, &radio);
    let mut other = Rig::rigctld(&d.local_addr().to_string());
    other.ptt(true).unwrap();
    let before = questions(&radio);
    assert_eq!(rig.says_tx_hz(), None);
    assert_eq!(
        questions(&radio),
        before,
        "asked over another program's key"
    );
    other.ptt(false).unwrap();
    assert!(rig.says_tx_hz().is_some(), "CONTROL");
}

/// Ten digits, twelve on an IC-905's 10 GHz band; nothing else is a frequency.
#[test]
fn only_digits_are_a_frequency() {
    assert_eq!(hz_in(&[0x12, 0x02, 0x10, 0x96, 0x12]), Some(1_296_100_212));
    assert_eq!(
        hz_in(&[0x00, 0x00, 0x10, 0x68, 0x03, 0x01]),
        Some(10_368_100_000)
    );
    for no in [
        &[0xFF; 5][..],
        &[0x0A, 0x02, 0x10, 0x96, 0x12],
        &[0; 5],
        &[0x12; 4],
        &[],
    ] {
        assert_eq!(hz_in(no), None, "{no:02x?}");
    }
}
