//! A Settings save as the window makes it: the settings read, one of them changed, the whole sent
//! back as JSON and saved. A Tempo message waiting for its slot goes out after it when the change
//! has nothing to do with transmitting (`tempo_app::engine`, `settings_save`): the trip through the
//! window's JSON is no change of its own, or every save would drop the message.

use super::*;
use tempo_app::engine::Engine;

/// Whether the message still goes out after the window saves `key` as `value`.
fn goes_out_after(key: &str, value: serde_json::Value) -> bool {
    let (dir, engine) = durable_command_tests::engine_on_store(&format!("save-over-{key}"), 0);
    let broadcast = |e: &mut Engine| {
        e.set_license_class("extra");
        e.set_tier(tempo_app::dto::Tier::TempoFast);
        e.set_frequency(14.0905, "20m", "USB");
        e.broadcast("CQ KD9TAW EN52");
        assert!(e.tx_enabled(), "premise: the message armed TX");
    };
    broadcast(&mut engine_lock(&engine));
    let save = |key: &str, value: serde_json::Value| {
        let mut form =
            serde_json::to_value(settings_read(engine_lock(&engine).settings(), None, false))
                .unwrap();
        assert!(form.get(key).is_some(), "premise: {key} is a setting");
        form[key] = value;
        save_and_publish(&engine, serde_json::from_value(form).unwrap(), false).unwrap();
    };
    save(key, value);
    let mut e = engine_lock(&engine);
    let keyed = (0..4u64).any(|slot| !e.poll_tx(slot).is_empty());
    drop(e);
    let _ = std::fs::remove_dir_all(&dir);
    keyed
}

#[test]
fn a_waiting_message_goes_out_after_a_save_from_the_window_unless_it_affects_transmitting() {
    let _publishing = publishing_saves();
    assert!(goes_out_after("units", "metric".into()));
    assert!(goes_out_after("dateFormat", "iso".into()));
    assert!(!goes_out_after("txWatchdogMin", 9.into()));
    assert!(!goes_out_after("maxPowerDigital", 0.25.into()));
}
