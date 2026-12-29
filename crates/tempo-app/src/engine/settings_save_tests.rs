//! A settings save drops a planned over and the waiting Tempo messages only when it changed
//! something transmitting may depend on (`settings_save`).

use super::settings_save::{keeps_waiting_overs, NOT_TRANSMITTING};
use super::*;

/// A station on 20 m FT8 with an over planned and built, and one Tempo frame in each queue.
pub(super) fn with_an_over_planned() -> (Engine, TxPlan, Vec<f32>) {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    e.set_license_class("extra");
    e.set_tier(Tier::Ft8);
    e.set_frequency(14.074, "20m", "USB");
    e.set_tx_enabled(true);
    e.start_cq(None).unwrap();
    let plan = (0..4u64)
        .find_map(|slot| e.plan_tx(slot))
        .expect("premise: an armed CQ run plans an over");
    let wave = plan.waveform.build();
    assert!(!wave.is_empty(), "premise: the over built");
    e.tx_queue.push_back("W9XYZ KD9TAW EN52".into());
    e.broadcast_queue.push_back("KD9TAW: QRV".into());
    (e, plan, wave)
}

/// `(the planned over keys, what waited is still there)` after a form save that made `change`.
fn after(change: impl FnOnce(&mut Settings)) -> (bool, bool) {
    let (mut e, plan, wave) = with_an_over_planned();
    let mut s = e.settings().clone();
    change(&mut s);
    e.apply_settings(s);
    let waits = !e.tx_queue.is_empty() && !e.broadcast_queue.is_empty();
    assert_eq!(
        waits,
        !(e.tx_queue.is_empty() && e.broadcast_queue.is_empty()),
        "the two queues went different ways"
    );
    (!e.commit_tx(&plan, wave, plan.slot).is_empty(), waits)
}

const KEPT: (bool, bool) = (true, true);
const DROPPED: (bool, bool) = (false, false);

/// PROMISE: a save that changes only settings which do not affect transmitting leaves the planned
/// over, the queues and the gate's stamp alone, once and five times in a row.
#[test]
fn a_save_of_settings_that_do_not_affect_transmitting_keeps_what_waits() {
    assert_eq!(after(|_| {}), KEPT, "nothing changed");
    assert_eq!(after(|s| s.units = "metric".into()), KEPT);
    assert_eq!(after(|s| s.date_format = "iso".into()), KEPT);
    assert_eq!(after(|s| s.zero_lower_digits = true), KEPT);
    assert_eq!(after(|s| s.callbook_cache_days += 1), KEPT);
    // The antenna row saves these beside its gain. Predictions alone read them: nothing is sent of them
    // (`osn`'s `the_wizards_antenna_answers_are_never_sent`).
    assert_eq!(after(|s| s.ant_tx_gain_dbi = 6.0), KEPT);
    assert_eq!(after(|s| s.antenna_kind = "dipole".into()), KEPT);
    assert_eq!(after(|s| s.ant_type_gain_dbi = 2.15), KEPT);
    assert_eq!(after(|s| s.ant_gain_answered = true), KEPT);
    let (mut e, plan, wave) = with_an_over_planned();
    let stamp = e.tx_gate_stamp();
    for n in 1..=5 {
        let mut s = e.settings().clone();
        s.sound_volume_pct = 10 * n;
        e.apply_settings(s);
        assert_eq!(e.settings().sound_volume_pct, 10 * n, "the save landed");
    }
    assert!(e.tx_gate_stamp() == stamp, "the gate's stamp moved");
    assert_eq!((e.tx_queue.len(), e.broadcast_queue.len()), (1, 1));
    assert!(!e.commit_tx(&plan, wave, plan.slot).is_empty());
}

/// PROMISE: the dial moved since the last save is no change of this one, though every save writes
/// it into the radio's profile.
#[test]
fn a_dial_moved_before_the_save_is_not_the_saves_change() {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    let s = e.settings().clone();
    e.apply_settings(s); // the radio's profile, made
    e.set_frequency(7.074, "40m", "USB");
    let profile_dial = |e: &Engine| e.settings().radios[0].last_dial_mhz;
    assert_ne!(profile_dial(&e), 7.074, "premise: only a save writes it");
    e.broadcast_queue.push_back("KD9TAW: QRV".into());
    let mut s = e.settings().clone();
    s.units = "metric".into();
    e.apply_settings(s);
    assert_eq!(profile_dial(&e), 7.074);
    assert_eq!(e.broadcast_queue.len(), 1);
}

/// ⛔ PROMISE: a change of call, licence class, radio, dial, mode, power, PTT, audio or watchdog
/// still drops the planned over and what waits, alone or beside a setting that would not.
#[test]
fn a_save_that_affects_transmitting_still_drops_what_waits() {
    type Change = (&'static str, fn(&mut Settings));
    let changes: [Change; 18] = [
        ("call", |s| s.mycall = "W9XYZ".into()),
        ("grid", |s| s.mygrid = "EN61".into()),
        ("licence class", |s| {
            s.license_class = crate::settings::LicenseClass::General
        }),
        ("radio model", |s| s.rig_model = 3073),
        ("radio port", |s| s.serial_port = "/dev/ttyUSB7".into()),
        ("radio address", |s| s.rig_addr = "127.0.0.1:9".into()),
        ("dial", |s| s.dial_mhz += 0.002),
        ("sideband", |s| s.sideband = "LSB".into()),
        ("phone mode", |s| s.phone_mode = "fm".into()),
        ("split", |s| {
            s.split_mode = crate::settings::SplitMode::FakeIt
        }),
        ("Q65 period", |s| s.q65_period_s = 30),
        ("Drive", |s| s.tx_level *= 0.5),
        ("power limit", |s| s.max_power_digital = Some(0.3)),
        ("PTT method", |s| s.ptt_method = "rts".into()),
        ("sound output", |s| s.audio_out = "Other card".into()),
        ("TX watchdog", |s| s.tx_watchdog_min += 1),
        ("SWR stop", |s| s.swr_stop_enabled = !s.swr_stop_enabled),
        ("T/R period", |s| s.tx_even = !s.tx_even),
    ];
    for (what, change) in changes {
        assert_eq!(after(change), DROPPED, "{what}");
        let beside = |s: &mut Settings| {
            s.units = "metric".into();
            change(s);
        };
        assert_eq!(after(beside), DROPPED, "{what}, beside the units");
    }
}

/// ⛔ PROMISE: a restored backup and a factory reset always drop what waits, whatever they change.
#[test]
fn a_restore_or_a_reset_always_drops_what_waits() {
    type Apply = fn(&mut Engine, Settings);
    let ways: [Apply; 2] = [
        Engine::apply_restored_settings,
        Engine::apply_replacement_settings,
    ];
    for apply in ways {
        let (mut e, plan, wave) = with_an_over_planned();
        let s = e.settings().clone();
        apply(&mut e, s);
        assert!(e.tx_queue.is_empty() && e.broadcast_queue.is_empty());
        assert!(e.commit_tx(&plan, wave, plan.slot).is_empty());
    }
}

/// ⛔ PROMISE: a save that keeps the over opens nothing: Stop TX, TX off and a licence class the
/// dial is outside of stop it after such a save as before it.
#[test]
fn an_over_kept_by_a_save_is_still_stopped() {
    type Stop = (&'static str, fn(&mut Engine));
    let stops: [Stop; 3] = [
        ("Stop TX", |e| e.halt_tx()),
        ("TX off", |e| e.set_tx_enabled(false)),
        ("licence class", |e| {
            e.set_license_class("technician");
        }),
    ];
    for (what, stop) in stops {
        let (mut e, plan, wave) = with_an_over_planned();
        let mut s = e.settings().clone();
        s.units = "metric".into();
        e.apply_settings(s);
        stop(&mut e);
        assert!(e.commit_tx(&plan, wave, plan.slot).is_empty(), "{what}");
    }
}

/// PROMISE: every save still outdates a Remote log draft and a Remote amplifier request, as before.
#[test]
fn every_save_moves_the_remote_log_context() {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    let mut seen = vec![e.remote_log_context_generation()];
    let changes: [fn(&mut Settings); 4] = [
        |s| s.units = "metric".into(),
        |s| s.tx_watchdog_min += 1,
        |s| s.units = "imperial".into(),
        |_| {},
    ];
    for change in changes {
        let mut s = e.settings().clone();
        change(&mut s);
        e.apply_settings(s);
        let now = e.remote_log_context_generation();
        assert!(!seen.contains(&now), "a save left {now} standing");
        seen.push(now);
    }
}

/// Values to try for a key now holding `v`: the first the settings take and tell apart is used.
pub(super) fn other_values(v: &serde_json::Value) -> Vec<serde_json::Value> {
    use serde_json::{json, Value};
    let mut out = match v {
        Value::Bool(b) => vec![json!(!b)],
        Value::Number(n) => vec![json!(n.as_f64().unwrap_or(0.0) + 1.0), json!(0), json!(1)],
        _ => vec![],
    };
    if let Some(n) = v.as_u64() {
        out.insert(0, json!(n + 1));
    }
    if let Value::Object(o) = v {
        // One field of the group changed, each in turn.
        for (k, inner) in o {
            for other in other_values(inner) {
                let mut o = o.clone();
                o.insert(k.clone(), other);
                out.push(Value::Object(o));
            }
        }
    }
    if let Value::Array(a) = v {
        out.push(json!([]));
        out.extend(a.first().map(|first| {
            let mut a = a.clone();
            a.push(first.clone());
            Value::Array(a)
        }));
    }
    out.extend([
        json!("changed"),
        json!(true),
        json!(1),
        json!(1.5),
        json!(["CHANGED"]),
        json!({"changed": "changed"}),
        json!({"changed": 1}),
        json!({"cloudlog": true}),
        json!([{"name": "changed", "filter": {}}]),
        json!([{"band": "20m", "mode": "FT8", "mhz": 14.09}]),
        json!([{"mhz": 14.09, "fromMin": 1, "untilMin": 2}]),
        json!([{"mhz": 14.09}]),
        json!([[146.94, 146.94, "minus", 0, 88.5]]),
        json!([{"bands": ["20m"]}]),
        json!([7]),
        json!(["6m"]),
        json!({"changed": {"changed": "changed"}}),
        json!({"changed": {"lastSyncUnix": 1}}),
    ]);
    // The settings that take only words of their own.
    for word in [
        "general",
        "phone",
        "rtty",
        "soundcard",
        "standard",
        "keen",
        "ft8",
        "jtty",
        "top-left",
        "atno",
        "tell",
        "act",
        "uplink-only",
        "companion",
        "hound",
        "rig",
        "slowly",
        "experienced",
    ] {
        out.push(json!(word));
    }
    out
}

/// ⛔ PROMISE: a field that is not on the list counts as affecting transmitting, one added later
/// included. Read off [`Settings`] itself: every key it saves is changed alone, and the answer is
/// the list's. A key this test cannot change is named below, and must not be on the list.
#[test]
fn every_setting_not_on_the_list_counts_as_affecting_transmitting() {
    let mut base = Settings::default();
    base.ensure_radio_profiles();
    let listed: Vec<String> = NOT_TRANSMITTING.iter().map(|f| camel(f)).collect();
    // Every key: the ones a default file leaves out come from the type's own field names.
    let saved = serde_json::to_value(&base).unwrap();
    let mut keys: Vec<String> = saved.as_object().unwrap().keys().cloned().collect();
    for name in field_names() {
        let key = camel(&name);
        if !keys.contains(&key) {
            keys.push(key);
        }
    }
    for l in &listed {
        assert!(keys.contains(l), "{l} is on the list and is no setting");
    }
    let mut untried = Vec::new();
    for key in &keys {
        let now = saved.get(key).cloned().unwrap_or(serde_json::Value::Null);
        let changed = other_values(&now).into_iter().find_map(|other| {
            let mut v = saved.clone();
            v[key] = other;
            serde_json::from_value::<Settings>(v)
                .ok()
                .filter(|s| *s != base && s.unknown == base.unknown)
        });
        match changed {
            Some(s) => assert_eq!(
                keeps_waiting_overs(base.clone(), &s),
                listed.contains(key),
                "{key}"
            ),
            None => untried.push(key.clone()),
        }
    }
    assert_eq!(untried, UNTRIED, "keys this test could not change");
    assert!(!listed.iter().any(|l| UNTRIED.contains(&l.as_str())));
}

/// The keys the test above cannot change by itself: the port identities take only a real port's,
/// the radio link's refusals and the RTTY over's run-time state (`rtty_run`) are never saved and
/// always equal, so no save can change them, and `unknown` is no key of its own.
const UNTRIED: &[&str] = &["portIdentities", "linkRefusals", "rttyRun", "unknown"];

/// `snake_case` as the settings file writes it.
fn camel(name: &str) -> String {
    match name {
        "decode_flow_hz" => return "decodeFLowHz".into(),
        "decode_fhigh_hz" => return "decodeFHighHz".into(),
        _ => {}
    }
    let mut up = false;
    name.chars()
        .filter_map(|c| {
            if c == '_' {
                up = true;
                return None;
            }
            Some(if std::mem::take(&mut up) {
                c.to_ascii_uppercase()
            } else {
                c
            })
        })
        .collect()
}

/// The field names of [`Settings`], read from its source.
fn field_names() -> Vec<String> {
    let src = include_str!("../settings.rs");
    let body = &src[src.find("pub struct Settings {").expect("the struct")..];
    let body = &body[..body.find("\n}").expect("its end")];
    let names: Vec<String> = body
        .lines()
        .filter_map(|l| l.strip_prefix("    pub ")?.split_once(':'))
        .map(|(name, _)| name.to_string())
        .collect();
    assert!(names.len() > 400, "read only {} fields", names.len());
    names
}

/// ⛔ PROMISE: nothing a radio's profile holds is on the list: the radio, its port, its PTT, its
/// sound devices and its power stay settings that affect transmitting.
#[test]
fn nothing_of_a_radios_profile_is_on_the_list() {
    let mut s = Settings::default();
    s.ensure_radio_profiles();
    let profile = serde_json::to_value(&s.radios[0]).unwrap();
    let held: Vec<_> = NOT_TRANSMITTING
        .iter()
        .filter(|f| profile.get(camel(f)).is_some())
        .collect();
    assert!(held.is_empty(), "{held:?}");
}

/// PROMISE: a contest CQ run keeps its planned over through such a save too, though a save
/// reconciles Contest mode.
#[test]
fn a_contest_run_keeps_its_over_through_a_save_that_does_not_affect_transmitting() {
    let mut e = Engine::new("KD9TAW", "EN52", 0);
    let mut s = e.settings().clone();
    s.fd_active = true;
    s.fd_class = "1D".into();
    s.fd_section = "WI".into();
    e.apply_settings(s);
    e.set_tier(Tier::Ft8);
    e.set_frequency(14.074, "20m", "USB");
    e.set_mode("fieldday-run").expect("premise: a contest run");
    e.set_tx_enabled(true);
    let plan = (0..4u64)
        .find_map(|slot| e.plan_tx(slot))
        .expect("premise: the run plans a CQ");
    let wave = plan.waveform.build();
    let mut s = e.settings().clone();
    s.fd_bonuses = vec!["media".into()];
    e.apply_settings(s);
    assert!(!e.commit_tx(&plan, wave, plan.slot).is_empty());
}

/// ⛔ PROMISE: a save that itself moves the station to another screen's sequencer drops the over
/// planned for the one before, whatever it changed: Contest mode on beside an ordinary CQ run,
/// which every save ends.
#[test]
fn a_save_that_ends_the_run_drops_its_over() {
    let (mut e, plan, wave) = with_an_over_planned();
    e.settings.fd_active = true;
    e.settings.fd_class = "1D".into();
    e.settings.fd_section = "WI".into();
    let mut s = e.settings().clone();
    s.units = "metric".into();
    e.apply_settings(s);
    assert!(
        matches!(e.mode, Mode::FieldDay { .. }),
        "premise: the save entered the contest"
    );
    assert!(e.commit_tx(&plan, wave, plan.slot).is_empty());
}
