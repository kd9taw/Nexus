//! THE RADIO'S VFO B ON THE PHONE AND CW SCREENS (#649): the loop reads it at receive time, with
//! split off, and by name, so the radio is never moved to read it.

use super::*;
use crate::vfo_b::tests::server;
use tempo_app::dto::VfoBStatus;

/// A radio behind Hamlib's `rigctld` whose frequency can be read by VFO name; `caps` = its
/// "Targetable features", `vfo` = its answer to `v`, `b` = its answer to `f VFOB`.
fn radio(
    caps: &'static str,
    vfo: &'static str,
    b: &'static str,
) -> (String, Arc<Mutex<Vec<String>>>) {
    server(move |l| {
        Some(match l {
            "\\dump_caps" => {
                format!("Can get VFO:\tY\nTargetable features: {caps}\nCan get Split VFO:\tE\n")
            }
            "v" => format!("{vfo}\n"),
            "\\chk_vfo" => "1\n".to_string(),
            "f" => "7200000\n".to_string(),
            "m" => "CW\n500\n".to_string(),
            "t" => "0\n".to_string(),
            "f VFOB" => format!("{b}\n"),
            "m VFOB" => "CW\n500\n".to_string(),
            _ => "RPRT 0\n".to_string(),
        })
    })
}

fn station(model: u32, section: &str) -> Arc<Mutex<Engine>> {
    let engine = engine_on(model);
    let mut e = engine.lock().unwrap();
    e.set_license_class("extra");
    e.set_operating_mode(section, false);
    e.set_frequency(7.200, "40m", if section == "cw" { "CW" } else { "LSB" });
    drop(e);
    engine
}

fn shown(engine: &Arc<Mutex<Engine>>) -> Option<VfoBStatus> {
    engine.lock().unwrap().snapshot().radio.vfo_b
}

/// Every line that could have moved the radio off VFO A or split it, or read its mode through it.
fn moving(log: &Arc<Mutex<Vec<String>>>) -> Vec<String> {
    let log = log.lock().unwrap();
    log.iter()
        .filter(|l| {
            let verb = l.split_whitespace().next().unwrap_or("");
            matches!(verb, "V" | "S" | "I" | "X" | "G" | "W") || verb.starts_with("\\get_vfo_info")
        })
        .cloned()
        .collect()
}

fn named(log: &Arc<Mutex<Vec<String>>>) -> usize {
    let log = log.lock().unwrap();
    log.iter()
        .filter(|l| matches!(l.as_str(), "f VFOB" | "m VFOB"))
        .count()
}

fn connected(s: &mut RadioLoop) {
    s.cat_ok = Some(true);
    s.rig_keyed = false;
}

#[test]
fn a_hamlib_radio_shows_its_vfo_b_with_split_off_and_is_never_moved_to_read_it() {
    for section in ["phone", "cw"] {
        let (addr, log) = radio("FREQ", "VFOA", "7025100");
        let engine = station(1035, section);
        ticks_20ms(&engine, Rig::rigctld(&addr), None, 1_000, connected); // 20 s
        let b = shown(&engine).unwrap_or_else(|| panic!("{section}: {:?}", log.lock().unwrap()));
        assert_eq!(b.mhz, Some(7.0251), "{section}: {:?}", log.lock().unwrap());
        assert_eq!(b.mode, None, "a mode Hamlib would move the radio for");
        assert_eq!(moving(&log), Vec::<String>::new(), "{section}");
        assert!(
            (2..=10).contains(&named(&log)),
            "{section}: {} reads in 20 s",
            named(&log)
        );
        let e = engine.lock().unwrap();
        assert_eq!(e.split_tx_mhz(), None, "no transmit dial came of it");
    }
}

#[test]
fn a_radio_that_names_the_mode_shows_it_too() {
    let (addr, log) = radio("FREQ MODE", "VFOA", "7025100");
    let engine = station(1035, "phone");
    ticks_20ms(&engine, Rig::rigctld(&addr), None, 1_000, connected);
    let b = shown(&engine).expect("read");
    assert_eq!((b.mhz, b.mode.as_deref()), (Some(7.0251), Some("CW")));
    assert_eq!(moving(&log), Vec::<String>::new());
}

#[test]
fn a_radio_that_cannot_be_read_unmoved_is_not_asked_and_one_that_refuses_is_left_alone() {
    // Hamlib cannot name a VFO to it; it does not say A or B; it refuses.
    for (caps, vfo, b, reads) in [
        ("NONE", "VFOA", "7025100", 0),
        ("FREQ", "Main", "7025100", 0),
        ("FREQ", "VFOA", "RPRT -11", 3),
    ] {
        let (addr, log) = radio(caps, vfo, b);
        let engine = station(1035, "phone");
        ticks_20ms(&engine, Rig::rigctld(&addr), None, 1_500, connected); // 30 s
        let shown = shown(&engine).unwrap_or_else(|| panic!("{caps}/{vfo}/{b}: says why"));
        assert!(shown.unreadable && shown.mhz.is_none(), "{caps}/{vfo}/{b}");
        assert_eq!(named(&log), reads, "{caps}/{vfo}/{b}");
        assert_eq!(moving(&log), Vec::<String>::new());
    }
}

#[test]
fn vfo_b_is_never_read_on_the_air_under_split_or_on_another_screen() {
    // All of it already learned of the radio, so only the scene itself can stop the read.
    fn learned(s: &mut RadioLoop) {
        connected(s);
        s.vfo_read_native = Some(true);
        s.vfo_b.caps = Some(crate::vfo_b::VfoBCaps {
            freq: true,
            mode: true,
        });
        s.vfo_b.vfo_asked = true;
        s.vfo_b.on_vfo_b = Some(false);
    }
    let idle: fn(&mut RadioLoop) = learned;
    let keyed: fn(&mut RadioLoop) = |s| {
        learned(s);
        s.rig_keyed = true;
    };
    let tuning: fn(&mut RadioLoop) = |s| {
        learned(s);
        s.tuning_keyed = true;
    };
    fn press_ptt(e: &mut Engine) {
        e.set_tx_enabled(true);
        e.set_ptt(true);
        assert!(e.manual_ptt(), "premise");
    }
    type Scene = (
        &'static str,
        &'static str,
        fn(&mut Engine),
        fn(&mut RadioLoop),
    );
    let scenes: [Scene; 6] = [
        ("nothing", "phone", |_| {}, idle),
        ("the mic key", "phone", |_| {}, keyed),
        ("tuning", "phone", |_| {}, tuning),
        ("Nexus's own PTT", "phone", press_ptt, idle),
        ("split", "phone", |e| e.request_split(Some(7.21)), idle),
        ("FT8", "digital", |_| {}, idle),
    ];
    for (what, section, set, before) in scenes {
        let (addr, log) = radio("FREQ MODE", "VFOA", "7025100");
        let engine = station(1035, section);
        set(&mut engine.lock().unwrap());
        ticks_20ms(&engine, Rig::rigctld(&addr), None, 500, before);
        if what == "nothing" {
            assert!(named(&log) > 0, "control: the radio is read");
            continue;
        }
        assert_eq!(named(&log), 0, "{what}");
        if what == "split" {
            assert_eq!(engine.lock().unwrap().split_tx_mhz(), Some(7.21), "premise");
        }
        assert_eq!(shown(&engine).and_then(|b| b.mhz), None, "{what}");
        assert!(!log.lock().unwrap().is_empty(), "{what}: the loop ran");
    }
}

/// An Icom on Nexus's own CI-V: `25 01` and `26 01` name the VFO that is not selected.
#[test]
fn a_native_icom_shows_its_vfo_b_frequency_and_mode_and_never_selects_it() {
    use crate::civ::commands::IcomModel;
    let (d, rig, regs) = civ_daemon_rig_at(0x94, IcomModel::Ic7300);
    regs.lock().unwrap().unselected_hz = 7_025_100;
    let engine = station(3073, "phone");
    ticks_20ms(&engine, rig, Some(CatDaemon::Native(d)), 1_000, connected);
    let b = shown(&engine).expect("read");
    assert_eq!((b.mhz, b.mode.as_deref()), (Some(7.0251), Some("LSB")));
    let log = regs.lock().unwrap().log.clone();
    let selects: Vec<_> = log
        .iter()
        .filter(|(c, d)| *c == 0x07 && !d.is_empty() && d[0] != 0xD0)
        .collect();
    assert!(selects.is_empty(), "{selects:02x?}");
    let reads = count_frames(&regs, (0x25, &[0x01])) + count_frames(&regs, (0x26, &[0x01]));
    assert!((2..=10).contains(&reads), "{reads} reads in 20 s");
}

/// …and one on its own CI-V is read no more than that: not while the rig is keyed.
#[test]
fn a_native_icom_is_not_asked_for_vfo_b_while_keyed() {
    use crate::civ::commands::IcomModel;
    let (d, rig, regs) = civ_daemon_rig_at(0x94, IcomModel::Ic7300);
    let engine = station(3073, "cw");
    ticks_20ms(&engine, rig, Some(CatDaemon::Native(d)), 500, |s| {
        connected(s);
        s.rig_keyed = true;
    });
    assert_eq!(count_frames(&regs, (0x25, &[0x01])), 0);
    assert_eq!(count_frames(&regs, (0x26, &[0x01])), 0);
}
