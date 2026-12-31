//! THE TESTERS' LOG LINE: where the radio says it would transmit, in the log each time it changes, and
//! only when Nexus was started with the switch.

use super::*;
use crate::civ::commands::IcomModel;
use crate::noted_hamlib::{lock, serve, Icom, Wire};
use crate::service::says_tx::SaysTx;

/// Nexus's own CI-V daemon on `radio`, and a `Rig` on it.
fn own_link(radio: &Arc<Mutex<Icom>>) -> (Option<CatDaemon>, Rig) {
    let wire = Wire {
        radio: Arc::clone(radio),
        back: Vec::new(),
    };
    let model = Some(IcomModel::Ic9700);
    let d = CivDaemon::start_with_io(Box::new(wire), 0xA2, 0, 1, model).unwrap();
    let rig = Rig::rigctld(&d.local_addr().to_string());
    (Some(CatDaemon::Native(d)), rig)
}

/// An IC-9700 on `hz` in the loop, on Phone, for twenty seconds, with `each` ahead of every tick.
fn in_the_loop(
    own: bool,
    hz: u64,
    each: impl Fn(&mut RadioLoop, &Mutex<Engine>, &Mutex<Icom>, usize) + Send + 'static,
) -> Arc<Mutex<Icom>> {
    let radio = Icom::new(0xA2);
    lock(&radio).set.dials[0] = [hz, hz + 1_000];
    let (daemon, mut rig) = if own {
        own_link(&radio)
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
    let (eng, at_the_radio) = (Arc::clone(&engine), Arc::clone(&radio));
    let mut tick = 0;
    ticks_20ms(&engine, rig, daemon, 1_000, move |s| {
        if tick == 0 {
            s.cat_ok = Some(true);
            s.says_tx = SaysTx::wanted(Some("1"));
        }
        each(s, &eng, &at_the_radio, tick);
        tick += 1;
    });
    radio
}

/// Twenty seconds at receive. At 8 s SPLIT goes on at the radio, at 14 s a blank memory comes on. The log
/// lines of it, and what the radio heard.
fn twenty_seconds(switch: Option<&'static str>, own: bool, hz: u64) -> (Vec<String>, Vec<Vec<u8>>) {
    let radio = in_the_loop(own, hz, move |s, _, radio, tick| {
        s.cat_ok = Some(true);
        if tick == 0 {
            s.says_tx = SaysTx::wanted(switch);
        }
        let mut r = lock(radio);
        r.set.split = tick >= 400;
        r.blank = tick >= 700;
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

/// The switch goes by the name the testers' start file sets. In a process of its own: no other test may
/// see it.
#[test]
fn the_switch_is_nexus_radio_says_tx() {
    const CHILD: &str = "NEXUS_TEST_SAYS_TX_CHILD";
    if std::env::var_os(CHILD).is_some() {
        assert!(SaysTx::from_env().is_some());
        return;
    }
    assert!(SaysTx::from_env().is_none(), "CONTROL: not set here");
    let here = module_path!().split_once("::").unwrap().1;
    let out = tempo_core::process::command(std::env::current_exe().expect("test binary"))
        .arg(format!("{here}::the_switch_is_nexus_radio_says_tx"))
        .args(["--exact", "--test-threads=1"])
        .env(CHILD, "1")
        .env("NEXUS_RADIO_SAYS_TX", "1")
        .output()
        .expect("run the child");
    let shown = String::from_utf8_lossy(&out.stdout);
    assert!(
        out.status.success() && shown.contains("1 passed"),
        "{shown}"
    );
}

/// ⛔ Not asked with TX On in digital, whose over keys on a boundary, nor while the radio is keyed by hand.
#[test]
fn nothing_is_asked_near_a_key() {
    for (what, near) in [
        ("receive", false),
        ("TX On in digital", true),
        ("by hand", true),
    ] {
        let radio = in_the_loop(false, 1_245_100_212, move |s, engine, radio, tick| {
            if what == "TX On in digital" && tick == 0 {
                let mut e = engine.lock().unwrap();
                e.set_operating_mode("digital", false);
                e.set_tx_enabled(true);
                assert!(e.tx_enabled(), "premise");
            }
            if what == "by hand" {
                lock(radio).set.keyed = true;
                s.rig_keyed = true;
            }
        });
        assert_eq!(asked(&lock(&radio).heard) == 0, near, "{what}");
    }
}

/// A radio that refused it four times is not asked again, until CAT is back after it was down: by the dial
/// Nexus sets, or by its next look at the link.
#[test]
fn it_is_asked_anew_when_cat_is_back() {
    for down in [None, Some("a dial set"), Some("a look")] {
        let radio = in_the_loop(false, 1_246_100_212, move |s, engine, radio, tick| {
            if tick == 0 {
                lock(radio).lacks = vec![[0x1C, 0x03]];
            }
            if tick == 500 {
                let mut r = lock(radio);
                assert_eq!(r.asked(&[0x1C, 0x03]), 4, "premise");
                r.lacks.clear();
                if down.is_some() {
                    s.cat_ok = Some(false);
                    s.cat_retry_at = 0.0;
                }
                if down == Some("a dial set") {
                    s.cat_retry_at = f64::INFINITY; // no look at the link
                    let mut e = engine.lock().unwrap();
                    e.set_frequency(1_246.2, "23cm", "USB");
                }
            }
        });
        let again = asked(&lock(&radio).heard) > 4;
        assert_eq!(again, down.is_some(), "{down:?}");
    }
}

/// The open hands the `Rig` Nexus's own daemon to ask through.
#[cfg(all(target_os = "linux", feature = "serial"))]
#[test]
fn a_radio_opened_on_the_own_link_can_be_asked() {
    let (_master, pty) = crate::ports::tests::open_pty();
    let mut t = cat_transport(0, None);
    t.rig_model = 3081;
    t.icom_native_cat = true;
    t.serial_port = pty;
    let (rig, proc, _) = open_cat(&t, PttMode::Cat, false, None);
    assert!(matches!(&proc, Some(CatDaemon::Native(_))), "premise");
    assert_eq!(rig.why_no_tx_word(), None);
}

/// So does the takeover of a radio that was only watched.
#[test]
fn a_watched_radio_taken_over_on_the_own_link_answers() {
    let radio = Icom::new(0xA2);
    let (rigctld_proc, watched) = own_link(&radio);
    let mut t = cat_transport(4533, None);
    t.rig_model = 3081;
    let conn = MonitorConn {
        id: 1,
        transport: t.clone(),
        rig: watched,
        rigctld_proc,
        last_poll: 1.0,
        ticks: 1,
        smeter_supported: Some(true),
        freq_misses: 0,
        open_failures: 0,
        retry_after_ms: 0.0,
    };
    let (mut state, mut rig) = (loop_state(), Rig::vox()); // the loop holds the daemon
    let _left = state.install_handoff_connection(&mut rig, conn, &t, 0);
    assert_eq!(rig.says_tx_hz(), Some(1_296_100_000));
}
