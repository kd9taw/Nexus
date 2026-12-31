//! What detection says of a list of USB devices, radio by radio and system by system.
//!
//! `fixtures/usb-lists.json` holds made-up lists: each has the ports a system would report, the
//! facts detection must find (`rows`, checked here) and the sentences the operator must read
//! (`says`, checked on the same rows by `ui/src/components/detectedRigs.test.tsx`). `sure` says
//! whether the list is after a source or assumed. Every number in it is invented.

use serde_json::{json, Value};
use tempo_audio::ports::UsbPort;
use tempo_audio::rigmodels::rig_model_name;
use tempo_audio::usbrig::{detect_rigs, usb_devices, usb_report, DetectedRig, HostOs};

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

/// One radio is one device, however many ports it has, and so gets one message. A list whose
/// sentences cannot pair the ports of two equal radios counts them by what tells them apart.
#[test]
fn the_ports_of_one_radio_are_one_device() {
    let mut several = 0;
    for case in cases() {
        let ports = ports(&case);
        let found = usb_devices(&ports);
        let says = case["says"].as_array().expect("says").len();
        let want = match ports
            .iter()
            .filter(|p| p.vid == 0x10C4 && p.pid == 0xEA70)
            .count()
        {
            4 if ports.iter().all(|p| p.serial == ports[0].serial) => {
                if ports[0].serial.is_empty() {
                    2
                } else {
                    1
                }
            }
            _ => says,
        };
        assert_eq!(found.len(), want, "{}: {found:?}", case["id"]);
        let mut all: Vec<usize> = found.iter().flat_map(|(_, of)| of.clone()).collect();
        all.sort_unstable();
        assert_eq!(all, (0..ports.len()).collect::<Vec<_>>(), "{}", case["id"]);
        several += usize::from(ports.len() > found.len());
    }
    assert!(several > 15, "{several}");
}

/// An answer about a device is found again by its own serial number wherever it is plugged in; a
/// device without one is the one on that port, so its twin on another port is still asked about.
#[test]
fn a_device_is_known_again_by_its_serial_number_or_by_its_port() {
    let id = |port: &str, serial: &str| {
        let mut p = one("CP2102 USB to UART Bridge Controller", serial);
        p.port_name = port.into();
        usb_devices(&[p])[0].0.clone()
    };
    assert_eq!(id("COM5", "8A3F11"), id("COM9", "8A3F11"));
    assert_ne!(id("COM5", "8A3F11"), id("COM5", "8A3F12"));
    for none in ["", "0001", "6"] {
        assert_eq!(id("COM5", none), id("COM5", none));
        assert_ne!(id("COM5", none), id("COM9", none), "{none:?}");
    }
}

/// Only what may be a radio is asked about: a board or a phone that names itself is not.
#[test]
fn a_device_that_calls_itself_something_else_is_not_taken_for_a_radio() {
    let mut other = Vec::new();
    for case in cases() {
        for r in detect_rigs(&ports(&case), &[], &[], system(&case)) {
            if !r.may_be_a_radio() {
                other.push(r.product);
            }
        }
    }
    assert_eq!(other, ["Arduino Uno", "SAMSUNG_Android"]);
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

fn one(product: &str, serial: &str) -> UsbPort {
    UsbPort {
        port_name: "COM5".into(),
        vid: 0x10C4,
        pid: 0xEA60,
        product: product.into(),
        manufacturer: "Silicon Labs".into(),
        serial: serial.into(),
        interface: None,
    }
}

/// A radio's or a cable's own names are copied as they are.
#[test]
fn the_copied_facts_keep_the_names_of_every_device_listed() {
    let mut seen = 0;
    for case in cases() {
        for p in ports(&case) {
            let line = usb_report(&p, "N0CALL");
            let product = p.product.replace(&format!(" ({})", p.port_name), "");
            for name in [p.manufacturer.as_str(), &product] {
                assert!(
                    name.is_empty() || line.split(" | ").any(|part| part == name),
                    "{name:?} in {line:?}"
                );
                seen += 1;
            }
        }
    }
    assert!(seen > 100, "{seen}");
}

/// A device can write anything into its own names. What the button promises to leave out stays
/// out, and one device stays one line.
#[test]
fn the_copied_facts_leave_out_what_a_device_writes_into_its_own_name() {
    let long = "x".repeat(5000);
    let mut left = Vec::new();
    for (product, serial, call, private) in [
        ("CP2102 kd9taw", "0001", "KD9TAW", "taw"),
        ("CP2102 KD9TAW", "0001", "KD9TAW/P", "KD9TAW"),
        ("CP2102 KD9TAW", "0001", "VP2E/KD9TAW", "KD9TAW"),
        ("CP2102 KD9-TAW", "0001", "KD9TAW", "TAW"),
        ("CP2102 KD9\u{200b}TAW", "0001", "KD9TAW", "TAW"),
        ("CP2102 KD9 TAW", "0001", "KD9TAW", "TAW"),
        (
            "My 13001234 rig",
            "IC-7610_13001234_A",
            "N0CALL",
            "13001234",
        ),
        ("My 123 rig", "IC-7610_123_A", "N0CALL", "123"),
        (
            "My 13.00.12.34 rig",
            "IC-7610 13001234 A",
            "N0CALL",
            "13.00",
        ),
        ("My 00A5B1C2 rig", "00A5B1C2", "N0CALL", "00A5B1C2"),
        ("My 00a5b1c2 rig", "SN:00A5B1C2-7", "N0CALL", "00a5b1c2"),
        ("line\nbreak\r\u{7}\u{1b}[31m", "", "N0CALL", "\n"),
        ("line\u{85}break", "", "N0CALL", "\u{85}"),
        ("line\u{2028}break\u{202e}", "", "N0CALL", "\u{2028}"),
        ("line\u{7}\u{1b}[31m", "", "N0CALL", "\u{1b}"),
        ("in /home/bob smith", "", "N0CALL", "smith"),
        ("in C:\\Users\\bob smith", "", "N0CALL", "smith"),
        ("USB Serial (/dev/ttyUSB0)", "", "N0CALL", "ttyUSB0"),
        ("USB Serial (ttyUSB0) x", "", "N0CALL", "ttyUSB0"),
        ("USB cu.usbserial-1410 x", "", "N0CALL", "1410"),
        ("CP2102 (COM5) x", "", "N0CALL", "COM5"),
        ("CP2102:com12", "", "N0CALL", "com12"),
        ("CP2102", "IC-KD9TAW 1", "KD9TAW", "KD9TAW"),
        ("CP2102", "IC-13001234 1", "N0CALL", "13001234"),
        ("CP2102", "IC-1300123 1", "N0CALL", "1300123"),
        ("CP2102 \u{ff2b}D9TAW", "", "KD9TAW", "\u{ff2b}"),
        (long.as_str(), "", "N0CALL", &long[..200]),
    ] {
        let line = usb_report(&one(product, serial), call);
        assert!(line.starts_with("USB 10C4:EA60 | Silicon Labs"), "{line}");
        if line.contains(private) || line.contains(char::is_control) {
            left.push(line.chars().take(120).collect::<String>());
        }
    }
    assert!(left.is_empty(), "{left:#?}");
}

/// No serial number can stop the look: every text of a port is read as words, never by bytes.
#[test]
fn no_text_of_a_device_stops_the_look() {
    let odd = [
        "IC-7610 1 A \u{e9}",
        "IC-7610 1 A \u{65e5}",
        "IC-7610 1 A\u{0}",
        "IC-7610_1_A_",
        " IC-7610 1 A ",
        "\u{e9}",
        "IC\u{e9}-7",
        "\u{1f600}\u{1f600} (\u{e9}5)",
        "",
    ];
    let mut stopped = Vec::new();
    for serial in odd {
        for text in odd {
            let port = one(text, serial);
            for os in [HostOs::Windows, HostOs::MacOs, HostOs::Linux] {
                let look = || {
                    detect_rigs(&[port.clone(), port.clone()], &[], &[], os);
                    usb_report(&port, serial);
                    usb_report(&port, text);
                };
                if std::panic::catch_unwind(look).is_err() {
                    stopped.push((serial, text));
                }
            }
        }
    }
    assert!(stopped.is_empty(), "{stopped:?}");
}
