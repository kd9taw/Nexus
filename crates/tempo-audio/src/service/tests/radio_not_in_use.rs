//! SETTINGS SAVED FOR A RADIO THAT IS NOT IN USE REACH NO PORT AND NO LINE. The operator works radio
//! A; radio B is only watched (a read-only connection). Each serial-line, split, scope and monitor
//! setting saved for B leaves A's connection exactly as it is. B's watch is opened with B's own lines,
//! so a new RTS declaration or handshake opens it again, once; nothing else touches it. The switch to
//! B then brings B's own.

use super::*;

/// Radio A (0) in use over CAT on COM98, radio B (1) watched on COM99.
fn station() -> Engine {
    let radio = |id: u32, port: &str| tempo_app::settings::RadioProfile {
        id,
        enabled: true,
        rig_model: 2028,
        ptt_method: "cat".to_string(),
        serial_port: port.to_string(),
        rigctld_port: 4570 + id as u16,
        ..tempo_app::settings::RadioProfile::default()
    };
    let mut s = Settings {
        radios: vec![radio(0, "COM98"), radio(1, "COM99")],
        active_radio: 0,
        ..Settings::default()
    };
    s.sync_flat_from_active();
    Engine::with_settings(s)
}

/// Every such setting, with a value B does not start with.
fn page_settings() -> Vec<(&'static str, serde_json::Value)> {
    use serde_json::json;
    vec![
        ("catRtsKeysPtt", json!(true)),
        ("catSerialHandshake", json!("hardware")),
        ("catPttLineState", json!("high")),
        ("splitMode", json!("rig")),
        ("splitDetectEnabled", json!(true)),
        ("scopeSource", json!("sdrconnect")),
        ("sdrconnectHost", json!("192.0.2.7")),
        ("sdrconnectPort", json!(6001)),
        ("sdrconnectFollow", json!("scroll")),
        ("monitorEnabled", json!(true)),
        ("monitorDevice", json!("Headphones B")),
        ("monitorLevel", json!(2.0)),
    ]
}

fn save_for_b(e: &mut Engine, changed: &[(&str, serde_json::Value)]) {
    let mut p = serde_json::to_value(&e.settings().radios[1]).unwrap();
    for (name, value) in changed {
        p[*name] = value.clone();
    }
    e.update_radio_profile(1, serde_json::from_value(p).unwrap())
        .unwrap();
    let kept = serde_json::to_value(&e.settings().radios[1]).unwrap();
    for (name, value) in changed {
        assert_eq!(&kept[*name], value, "{name}: saved on B");
    }
}

/// The settings B's watch is opened with: a new value of one opens it again, once.
const REOPENS_THE_WATCH: [&str; 2] = ["catRtsKeysPtt", "catSerialHandshake"];

/// ⛔ Each setting alone, for B: A's connection is the one it had (nothing to relaunch or reopen,
/// sound included). The monitor keeps B's connection without opening another, except for the two that
/// connection is made of.
#[test]
fn a_setting_saved_for_a_watched_radio_opens_closes_and_moves_nothing() {
    for (name, value) in page_settings() {
        let engine = Arc::new(Mutex::new(station()));
        let pool: MonitorPool = Arc::new(MonitorConnections::new(Vec::new()));
        let opened = std::cell::Cell::new(0);
        let watch = |now: f64| {
            let (active, want) = monitor_want(engine.lock().unwrap().settings(), None, None);
            reconcile_pool_with_open(&pool, &want, active, &engine, now, |_| {
                opened.set(opened.get() + 1);
                (
                    Rig::with_control(Some("127.0.0.1:1".into()), PttMode::Vox),
                    None,
                    Some(true),
                )
            });
        };
        watch(0.0);
        assert_eq!(opened.get(), 1, "{name}: premise, B is watched");
        let a_was = Transport::from_settings(engine.lock().unwrap().settings());

        save_for_b(&mut engine.lock().unwrap(), &[(name, value)]);

        let a_now = Transport::from_settings(engine.lock().unwrap().settings());
        assert!(a_now == a_was, "{name}: A's connection and sound");
        watch(150.0);
        let opens = 1 + u32::from(REOPENS_THE_WATCH.contains(&name));
        assert_eq!(opened.get(), opens, "{name}: times B's watch was opened");
        assert_eq!(pool.lock().unwrap().len(), 1, "{name}: B's watch closed");

        // CONTROL: the same check sees a change that does reopen B's watch.
        save_for_b(
            &mut engine.lock().unwrap(),
            &[("baud", serde_json::json!(1200))],
        );
        watch(300.0);
        assert_eq!(
            opened.get(),
            opens + 1,
            "{name}: control, a new baud reopens it"
        );
    }
}

/// ★ Switched to, B's connection is the one it would have had, had its lines been set while it was
/// in use: its RTS declaration, handshake and keying line, and its monitor. A's lines do not come
/// along, and the switch back brings A's connection as it was.
#[test]
fn the_switch_brings_the_lines_saved_while_the_radio_was_not_in_use() {
    let mut away = station();
    let a_was = Transport::from_settings(away.settings());
    save_for_b(&mut away, &page_settings());
    away.set_active_radio(1);
    let b = Transport::from_settings(away.settings());
    assert!(b.cat_rts_keys_ptt && b.rts_keys_cat_port);
    assert_eq!(
        (b.control_lines.handshake, b.control_lines.keying_line),
        (
            crate::rigctld_proc::Handshake::from_setting("hardware"),
            crate::rigctld_proc::LineState::from_keying_setting("high")
        )
    );

    let mut in_use = station();
    in_use.set_active_radio(1);
    let mut form = serde_json::to_value(in_use.settings()).unwrap();
    for (name, value) in page_settings() {
        form[name] = value;
    }
    in_use.apply_settings(serde_json::from_value(form).unwrap());
    assert!(
        b == Transport::from_settings(in_use.settings()),
        "the same connection either way"
    );

    away.set_active_radio(0);
    assert!(
        Transport::from_settings(away.settings()) == a_was,
        "A again"
    );
}
