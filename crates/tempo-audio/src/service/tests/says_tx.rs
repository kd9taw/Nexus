//! THE TESTERS' LOG LINE: where the radio says it would transmit, in the log each time it changes, and
//! only when Nexus was started with the switch.

use super::*;
use crate::civ::commands::IcomModel;
use crate::noted_hamlib::{lock, serve, Icom, Wire};

/// Twenty seconds of an IC-9700 at receive in the loop. At 8 s SPLIT goes on at the radio, at 14 s a
/// blank memory comes on. The log lines of it, and the radio.
fn twenty_seconds(switch: Option<&'static str>, own: bool, hz: u64) -> (Vec<String>, Vec<Vec<u8>>) {
    let radio = Icom::new(0xA2);
    lock(&radio).set.dials[0] = [hz, hz + 1_000];
    let (daemon, mut rig) = if own {
        let wire = Wire {
            radio: Arc::clone(&radio),
            back: Vec::new(),
        };
        let model = Some(IcomModel::Ic9700);
        let d = CivDaemon::start_with_io(Box::new(wire), 0xA2, 0, 1, model).unwrap();
        let rig = Rig::rigctld(&d.local_addr().to_string());
        (Some(CatDaemon::Native(d)), rig)
    } else {
        (None, Rig::rigctld(&serve(3081, &radio)))
    };
    rig.set_hamlib_model(3081);
    rig.radio_asked = (!own).then_some(u64::MAX);
    rig.set_own_civ(own_civ_of(daemon.as_ref()));
    let engine = engine_on(3081);
    {
        let mut e = engine.lock().unwrap();
        e.set_license_class("extra");
        e.set_operating_mode("phone", false);
        e.set_frequency(hz as f64 / 1e6, "23cm", "USB");
    }
    let at_the_radio = Arc::clone(&radio);
    let mut tick = 0;
    ticks_20ms(&engine, rig, daemon, 1_000, move |s| {
        s.cat_ok = Some(true);
        if tick == 0 {
            s.says_tx = crate::service::says_tx::SaysTx::wanted(switch);
        }
        tick += 1;
        let mut r = lock(&at_the_radio);
        r.set.split = tick > 400;
        r.blank = tick > 700;
    });
    let mine = format!("Radio says TX {}.", hz / 1_000_000);
    let lines = crate::cat_trace::CAPTURED.lock().unwrap().clone();
    let lines = lines.into_iter().filter(|l| l.starts_with(&mine)).collect();
    let heard = lock(&radio).heard.clone();
    (lines, heard)
}

fn asked(heard: &[Vec<u8>]) -> usize {
    heard.iter().filter(|b| **b == [0x1C, 0x03]).count()
}

#[test]
fn the_log_says_each_change_once_over_hamlib_and_on_the_own_link() {
    for (own, mhz) in [(false, 1_241), (true, 1_242)] {
        let (lines, heard) = twenty_seconds(Some("1"), own, mhz * 1_000_000 + 100_212);
        assert_eq!(
            lines,
            [
                format!("Radio says TX {mhz}.100.212"),
                format!("Radio says TX {mhz}.101.212")
            ],
            "own {own}"
        );
        let n = asked(&heard);
        assert!((6..=10).contains(&n), "own {own}: {n} times in 20 s");
    }
}

/// ⛔ WITHOUT THE SWITCH THE RADIO GETS NOT ONE FRAME OF IT, on either link.
#[test]
fn without_the_switch_nothing_is_asked() {
    for (own, mhz) in [(false, 1_243), (true, 1_244)] {
        for switch in [None, Some("0"), Some("")] {
            let (lines, heard) = twenty_seconds(switch, own, mhz * 1_000_000 + 100_212);
            assert!(!heard.is_empty(), "CONTROL: the loop ran");
            assert_eq!((asked(&heard), lines.len()), (0, 0), "own {own} {switch:?}");
        }
    }
}
