//! What detection says of a list of USB devices, radio by radio and system by system.
//!
//! `fixtures/usb-lists.json` holds made-up lists: each has the ports a system would report, the
//! facts detection must find (`rows`, checked here) and the sentences the operator must read
//! (`says`, checked on the same rows by `ui/src/components/detectedRigs.test.tsx`). `sure` says
//! whether the list is after a source or assumed. Every number in it is invented.

use serde_json::{json, Value};
use tempo_audio::ports::UsbPort;
use tempo_audio::rigmodels::rig_model_name;
use tempo_audio::usbrig::{detect_rigs, usb_report, DetectedRig, HostOs};

fn cases() -> Vec<Value> {
    serde_json::from_str(include_str!("fixtures/usb-lists.json")).expect("the fixture is JSON")
}

fn text(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_string()
}

fn ports(case: &Value) -> Vec<UsbPort> {
    case["ports"]
        .as_array()
        .expect("ports")
        .iter()
        .map(|p| UsbPort {
            port_name: text(&p["name"]),
            vid: p["vid"].as_u64().unwrap() as u16,
            pid: p["pid"].as_u64().unwrap() as u16,
            product: text(&p["product"]),
            manufacturer: text(&p["maker"]),
            serial: text(&p["serial"]),
            interface: p["iface"].as_u64().map(|i| i as u8),
        })
        .collect()
}

fn system(case: &Value) -> HostOs {
    match case["system"].as_str() {
        Some("Windows") => HostOs::Windows,
        Some("macOS") => HostOs::MacOs,
        Some("Linux") => HostOs::Linux,
        other => panic!("system {other:?}"),
    }
}

/// A row as the fixture writes it: only what was found.
fn facts(r: &DetectedRig) -> Value {
    let mut v = json!({ "port": r.port_name });
    let mut put = |k: &str, x: Value| v[k] = x;
    if let Some(m) = r.suggested_model {
        put("model", json!(m));
    }
    if let Some(n) = &r.device_name {
        put("device", json!(n));
    }
    if let Some(i) = r.interface {
        put("interface", json!(i.name));
    }
    if !r.looks_like.is_empty() {
        put("looksLike", json!(r.looks_like));
    }
    if let Some(c) = r.civ_side {
        put("cat", json!(c));
    }
    if let Some(p) = &r.pair_port {
        put("pair", json!(p));
    }
    if r.second_keys {
        put("keys", json!(true));
    }
    if r.purpose_unknown {
        put("unknown", json!(true));
    }
    v
}

#[test]
fn every_list_of_usb_devices_gives_the_facts_written_beside_it() {
    let mut wrong = Vec::new();
    let all = cases();
    assert!(all.len() > 20, "the fixture was read: {}", all.len());
    for case in &all {
        let got: Vec<Value> = detect_rigs(&ports(case), &[], &[], system(case))
            .iter()
            .map(facts)
            .collect();
        if json!(got) != case["rows"] {
            wrong.push(format!(
                "{} on {}:\n  want {}\n  got  {}",
                case["id"],
                case["system"],
                case["rows"],
                json!(got)
            ));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// A sentence calls a radio by the name our own list gives the model that is filled in.
#[test]
fn a_named_radio_has_the_name_of_the_model_filled_in() {
    let mut seen = 0;
    for case in cases() {
        for row in case["rows"].as_array().expect("rows") {
            let Some(model) = row["model"].as_u64() else {
                continue;
            };
            let name = rig_model_name(model as u32).expect("in our list");
            let says = case["says"].as_array().expect("says");
            let port = row["port"].as_str().unwrap();
            assert!(
                says.iter()
                    .filter_map(Value::as_str)
                    .any(|s| s.starts_with(&format!("{name} | ")) && s.contains(port)),
                "{name} on {port}: {says:?}"
            );
            seen += 1;
        }
    }
    assert!(seen > 20, "{seen}");
}

/// The copied line never has a serial number, a port name or path, or the operator's callsign,
/// for any list, also when the device writes them into its own text.
#[test]
fn the_copied_facts_hold_no_serial_number_path_or_callsign() {
    for case in cases() {
        for mut p in ports(&case) {
            // The number after an Icom's model is the part that names one radio.
            let secret = p
                .serial
                .split([' ', '_'])
                .find(|w| w.len() >= 4 && !w.starts_with("IC-"))
                .unwrap_or_default()
                .to_string();
            p.product = format!("{} n0call {}", p.serial, p.product);
            let line = usb_report(&p, "N0CALL");
            assert!(line.starts_with("USB "), "{line}");
            assert!(!line.to_uppercase().contains("N0CALL"), "{line}");
            assert!(!line.contains(&p.port_name), "{line}");
            assert!(!line.contains("/dev"), "{line}");
            assert!(secret.is_empty() || !line.contains(&secret), "{line}");
        }
    }
}
