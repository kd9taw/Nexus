//! The small message when a radio is plugged in: what there is to ask about, and the answers.
//!
//! A thread waits for the system's word that a USB serial device came or went
//! (`tempo_audio::plugwatch`), and tells the windows ([`CHANGED_EVENT`]). The main window then asks
//! what is new ([`new_usb_devices`]) and decides when to say it (`ui/src/usePlugInMessage.ts`: not
//! during an over, a contact or a contest). New is a device that may be a radio, that no setting
//! names, and that has no answer yet.
//!
//! **The answers** ([`FILE`], beside `settings.json`). "Not now" and "Set it up" hold until the
//! device is seen unplugged. "Never" holds until the operator takes it back in Settings, and so
//! does any answer about a plain serial cable, which is asked about once.
//!
//! ⛔ **An answer holds the device's serial number**, by which the device is found again. So it is
//! kept here and not in the settings, which travel to a computer driving this station and into
//! backups, and it is given to nobody: the window names a device by its port, or in the list in
//! Settings by a number of the row. The commands here are the shack's own screen's only
//! (`tempo_client::classes`), and the event does not cross to another computer.
//!
//! ⛔ **No port is opened here**, by the thread or by a command: opening one can raise a line that
//! keys a transmitter. Everything is read from the system's list of devices, by
//! `plugwatch::usb_ports`: the list the rest of Nexus reads can open a port on Linux.

use std::path::Path;

use tauri::State;
#[cfg(feature = "radio")]
use tempo_app::{engine::engine_lock, serial_port::PresentPort, settings::Settings};
#[cfg(feature = "radio")]
use tempo_audio::ports::UsbPort;

use crate::{DetectedRigDto, SharedEngine};

/// Told to the windows when a USB serial device came or went. It carries nothing.
#[cfg(feature = "radio")]
const CHANGED_EVENT: &str = "usb-devices-changed";

const FILE: &str = "usb-answers.json";

/// Held while the answers are read, changed and written.
static KEEP: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn keep() -> std::sync::MutexGuard<'static, ()> {
    KEEP.lock().unwrap_or_else(|e| e.into_inner())
}

/// The operator's answer about one device.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
struct Answer {
    /// This row, for the list in Settings.
    row: u32,
    /// The device (`tempo_audio::usbrig::usb_devices`). Holds its serial number.
    device: String,
    /// What it is, as far as USB says, and where it was: for the list in Settings.
    name: String,
    port: String,
    /// Until taken back, and not only until it is unplugged.
    never: bool,
}

fn read_answers(dir: &Path) -> Vec<Answer> {
    std::fs::read(dir.join(FILE))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn write_answers(dir: &Path, answers: &[Answer]) -> Result<(), String> {
    let bytes = serde_json::to_vec(answers).map_err(|e| e.to_string())?;
    crate::fd_rules_feed::write_atomic(&dir.join(FILE), &bytes)
}

/// Forget every answer: the settings went back to a new install's.
pub(crate) fn forget_answers() {
    let _held = keep();
    let _ = std::fs::remove_file(crate::config_dir().join(FILE));
}

/// The devices to ask about: each one's name for the answers, and the number of the port in
/// `ports` that stands for it (its CAT port, where that is known).
#[cfg(feature = "radio")]
fn unanswered(
    ports: &[UsbPort],
    present: &[PresentPort],
    settings: &Settings,
    answers: &[Answer],
) -> Vec<(String, usize)> {
    let os = tempo_audio::usbrig::current_os();
    let rigs = tempo_audio::usbrig::detect_rigs(ports, &[], &[], os);
    tempo_audio::usbrig::usb_devices(ports)
        .into_iter()
        .filter(|(device, of)| {
            !answers.iter().any(|a| a.device == *device)
                && !of
                    .iter()
                    .any(|&i| settings.device_in_use(&ports[i].port_name, present))
        })
        .filter_map(|(device, of)| {
            // A radio's second port is never offered for CAT, so alone it is nothing to set up.
            let row = of
                .iter()
                .find(|&&i| rigs[i].civ_side == Some(true))
                .or(of.iter().find(|&&i| rigs[i].civ_side.is_none()))?;
            rigs[*row].may_be_a_radio().then_some((device, *row))
        })
        .collect()
}

/// `answers` with the operator's answer about the devices at `asked`.
#[cfg(feature = "radio")]
fn answered(
    mut answers: Vec<Answer>,
    ports: &[UsbPort],
    new: Vec<(String, usize)>,
    asked: &[String],
    never: bool,
) -> Vec<Answer> {
    let os = tempo_audio::usbrig::current_os();
    let rigs = tempo_audio::usbrig::detect_rigs(ports, &[], &[], os);
    for (device, i) in new {
        let rig = &rigs[i];
        if !asked.contains(&rig.port_name) {
            continue;
        }
        let name = (rig.interface.map(|c| c.name.to_string()))
            .or(rig.suggested_model_name.map(str::to_string))
            .or(rig.device_name.clone())
            .unwrap_or_else(|| rig.looks_like.join(" / "));
        answers.push(Answer {
            row: answers.iter().map(|a| a.row + 1).max().unwrap_or(1),
            device,
            name,
            port: rig.port_name.clone(),
            // A plain cable is asked about once.
            never: never || rig.purpose_unknown,
        });
    }
    answers
}

/// `answers` without the "Not now" of every device that is not among `ports`.
#[cfg(feature = "radio")]
fn after_unplugging(mut answers: Vec<Answer>, ports: &[UsbPort]) -> Vec<Answer> {
    let here = tempo_audio::usbrig::usb_devices(ports);
    answers.retain(|a| a.never || here.iter().any(|(device, _)| *device == a.device));
    answers
}

/// Start waiting for devices to come and go. Not in a window that runs one radio of several: it
/// knows only its own, so the other window's radio would be news to it.
#[cfg(feature = "radio")]
pub(crate) fn watch(app: tauri::AppHandle) {
    use tauri::Emitter;
    use tempo_audio::plugwatch;
    if crate::bound_radio_id().is_some() {
        return;
    }
    let forget_unplugged = |ports: &[UsbPort]| {
        let _held = keep();
        let dir = crate::config_dir();
        let was = read_answers(&dir);
        let now = after_unplugging(was.clone(), ports);
        if now != was {
            let _ = write_answers(&dir, &now);
        }
    };
    let run = move || {
        let mut notice = plugwatch::PlugNotice::new();
        let mut last = plugwatch::usb_ports();
        forget_unplugged(&last);
        loop {
            let change = plugwatch::next_change(|d| notice.wait(d), plugwatch::usb_ports, &last);
            if let Some(now) = change {
                forget_unplugged(&now);
                last = now;
                let _ = app.emit(CHANGED_EVENT, ());
            }
        }
    };
    let _ = std::thread::Builder::new()
        .name("usb-plug-watch".into())
        .spawn(run);
}

/// The devices to ask the operator about, one row each. Opens no port.
#[tauri::command(async)]
pub(crate) fn new_usb_devices(state: State<'_, SharedEngine>) -> Vec<DetectedRigDto> {
    #[cfg(feature = "radio")]
    {
        if crate::bound_radio_id().is_some() {
            return Vec::new();
        }
        let ports = tempo_audio::plugwatch::usb_ports();
        let present = tempo_audio::plugwatch::present(&ports);
        let settings = engine_lock(&state).settings().clone();
        let answers = {
            let _held = keep();
            read_answers(&crate::config_dir())
        };
        let new = unanswered(&ports, &present, &settings, &answers);
        let os = tempo_audio::usbrig::current_os();
        let rigs = tempo_audio::usbrig::detect_rigs(&ports, &[], &[], os);
        rigs.into_iter()
            .enumerate()
            .filter(|(i, _)| new.iter().any(|(_, row)| row == i))
            .map(|(i, rig)| crate::detected_rig_dto(rig, &ports[i], &settings, &present))
            .collect()
    }
    #[cfg(not(feature = "radio"))]
    {
        let _ = state;
        Vec::new()
    }
}

/// Keep the operator's answer about the devices at `ports`: `never`, or not until they are plugged
/// in again.
#[tauri::command(async)]
pub(crate) fn answer_usb_devices(
    state: State<'_, SharedEngine>,
    ports: Vec<String>,
    never: bool,
) -> Result<(), String> {
    #[cfg(feature = "radio")]
    {
        let here = tempo_audio::plugwatch::usb_ports();
        let present = tempo_audio::plugwatch::present(&here);
        let settings = engine_lock(&state).settings().clone();
        let _held = keep();
        let dir = crate::config_dir();
        let was = read_answers(&dir);
        let new = unanswered(&here, &present, &settings, &was);
        write_answers(&dir, &answered(was, &here, new, &ports, never))
    }
    #[cfg(not(feature = "radio"))]
    {
        let _ = (state, ports, never);
        Ok(())
    }
}

/// A device Nexus does not ask about any more, for the list in Settings.
#[derive(Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QuietDevice {
    row: u32,
    /// Empty for a plain serial cable.
    name: String,
    port: String,
}

fn quiet(answers: Vec<Answer>) -> Vec<QuietDevice> {
    answers
        .into_iter()
        .filter(|a| a.never)
        .map(|a| QuietDevice {
            row: a.row,
            name: a.name,
            port: a.port,
        })
        .collect()
}

#[tauri::command(async)]
pub(crate) fn quiet_usb_devices() -> Vec<QuietDevice> {
    let _held = keep();
    quiet(read_answers(&crate::config_dir()))
}

/// Ask about the device in `row` of the list again. Answers with the list as it is then.
#[tauri::command(async)]
pub(crate) fn ask_again_about_usb_device(row: u32) -> Result<Vec<QuietDevice>, String> {
    let _held = keep();
    let dir = crate::config_dir();
    let mut answers = read_answers(&dir);
    answers.retain(|a| a.row != row);
    write_answers(&dir, &answers)?;
    Ok(quiet(answers))
}

#[cfg(all(test, feature = "radio"))]
mod tests {
    use super::*;

    fn port(name: &str, pid: u16, serial: &str, interface: Option<u8>) -> UsbPort {
        let twin = pid == 0xEA70;
        UsbPort {
            port_name: name.into(),
            vid: 0x10C4,
            pid,
            product: if twin {
                "CP2105 Dual USB to UART Bridge Controller".into()
            } else {
                "CP2102N USB to UART Bridge Controller".into()
            },
            manufacturer: "Silicon Labs".into(),
            serial: serial.into(),
            interface,
        }
    }
    fn icom() -> Vec<UsbPort> {
        vec![port("COM3", 0xEA60, "IC-7300_02012345", None)]
    }
    fn yaesu() -> Vec<UsbPort> {
        vec![
            port("COM5", 0xEA70, "00A5B1C2", Some(0)),
            port("COM6", 0xEA70, "00A5B1C2", Some(1)),
        ]
    }
    fn cable(at: &str) -> Vec<UsbPort> {
        vec![port(at, 0xEA60, "0001", None)]
    }
    fn present(ports: &[UsbPort]) -> Vec<PresentPort> {
        ports
            .iter()
            .map(|p| PresentPort {
                name: p.port_name.clone(),
                identity: Some(tempo_app::serial_port::PortIdentity {
                    vid: p.vid,
                    pid: p.pid,
                    serial: p.serial.clone(),
                    product: p.product.clone(),
                    interface: p.interface,
                }),
            })
            .collect()
    }
    /// The ports asked about, with these answers and settings.
    fn asked(ports: &[UsbPort], s: &Settings, a: &[Answer]) -> Vec<String> {
        unanswered(ports, &present(ports), s, a)
            .into_iter()
            .map(|(_, i)| ports[i].port_name.clone())
            .collect()
    }
    fn answer(ports: &[UsbPort], a: Vec<Answer>, never: bool) -> Vec<Answer> {
        let new = unanswered(ports, &present(ports), &Settings::default(), &a);
        let at: Vec<String> = ports.iter().map(|p| p.port_name.clone()).collect();
        answered(a, ports, new, &at, never)
    }

    #[test]
    fn each_device_is_asked_about_once_and_at_its_cat_port() {
        let s = Settings::default();
        let all = [icom(), yaesu(), cable("COM9")].concat();
        assert_eq!(asked(&all, &s, &[]), ["COM3", "COM5", "COM9"]);
        // The keying port alone is nothing to set up.
        assert!(asked(&yaesu()[1..], &s, &[]).is_empty());
        let mut board = cable("COM9");
        board[0].vid = 0x2341;
        board[0].product = "Arduino Uno".into();
        assert!(asked(&board, &s, &[]).is_empty());
    }

    #[test]
    fn a_radio_already_set_up_is_not_asked_about() {
        let mut s = Settings {
            serial_port: "COM5".into(),
            ..Default::default()
        };
        s.remember_present_ports(&present(&yaesu()));
        assert!(asked(&yaesu(), &s, &[]).is_empty());
        // Named by its second port only, it is still that radio.
        let s = Settings {
            ptt_serial_port: "COM6".into(),
            ..Default::default()
        };
        assert!(asked(&yaesu(), &s, &[]).is_empty());
        assert_eq!(asked(&[yaesu(), icom()].concat(), &s, &[]), ["COM3"]);
    }

    #[test]
    fn not_now_holds_until_the_device_is_unplugged_and_never_holds_after_it() {
        let s = Settings::default();
        let later = answer(&icom(), Vec::new(), false);
        assert!(asked(&icom(), &s, &later).is_empty());
        let later = after_unplugging(later, &icom());
        assert!(asked(&icom(), &s, &later).is_empty(), "still plugged in");
        let later = after_unplugging(later, &[]);
        assert_eq!(asked(&icom(), &s, &later), ["COM3"], "plugged in again");

        let never = after_unplugging(answer(&icom(), Vec::new(), true), &[]);
        assert!(asked(&icom(), &s, &never).is_empty());
        let mut twin = icom();
        twin[0].serial = "IC-7300_02054321".into();
        assert_eq!(asked(&twin, &s, &never), ["COM3"], "another radio");
    }

    #[test]
    fn a_plain_cable_is_asked_about_once() {
        let s = Settings::default();
        let once = after_unplugging(answer(&cable("COM9"), Vec::new(), false), &[]);
        assert!(asked(&cable("COM9"), &s, &once).is_empty());
        assert_eq!(asked(&cable("COM8"), &s, &once), ["COM8"], "its twin");
    }

    /// Settings lists what "Never" holds for, by a number of the row, and one can be taken back.
    #[test]
    fn the_list_in_settings_takes_one_back() {
        let dir = crate::config_dir();
        let a = answer(&icom(), Vec::new(), false);
        let a = answer(&yaesu(), a, true);
        let a = answer(&cable("COM9"), a, false);
        write_answers(&dir, &a).unwrap();
        let list = tauri::async_runtime::block_on(async { quiet(read_answers(&dir)) });
        let row = |row, name: &str, port: &str| QuietDevice {
            row,
            name: name.into(),
            port: port.into(),
        };
        assert_eq!(list, [row(2, "Yaesu", "COM5"), row(3, "", "COM9")]);
        let left = ask_again_about_usb_device(2).unwrap();
        assert_eq!(left, [row(3, "", "COM9")]);
        let s = Settings::default();
        assert_eq!(asked(&yaesu(), &s, &read_answers(&dir)), ["COM5"]);
        forget_answers();
        assert!(read_answers(&dir).is_empty());
    }

    /// The serial number is in the kept file and nowhere else: not in what the window is given.
    #[test]
    fn the_window_is_given_no_serial_number() {
        for (ports, number) in [(icom(), "02012345"), (yaesu(), "A5B1C2")] {
            let a = answer(&ports, Vec::new(), true);
            assert!(serde_json::to_string(&a).unwrap().contains(number));
            let list = serde_json::to_string(&quiet(a)).unwrap();
            assert!(!list.contains(number), "{list}");
            let os = tempo_audio::usbrig::current_os();
            for (rig, p) in tempo_audio::usbrig::detect_rigs(&ports, &[], &[], os)
                .into_iter()
                .zip(&ports)
            {
                let dto = crate::detected_rig_dto(rig, p, &Settings::default(), &present(&ports));
                let sent = serde_json::to_string(&dto).unwrap();
                assert!(!sent.contains(number), "{sent}");
            }
        }
    }

    /// ⛔ Nothing here crosses to a computer driving this station.
    #[test]
    fn it_is_the_shacks_own_screens_alone() {
        use tempo_client::classes::{class_of, Class};
        for c in [
            "new_usb_devices",
            "answer_usb_devices",
            "quiet_usb_devices",
            "ask_again_about_usb_device",
        ] {
            assert_eq!(class_of(c), Some(Class::RefusedHere), "{c}");
        }
        assert!(!tempo_client::dispatch::forwards(CHANGED_EVENT));
    }

    /// ⛔ NO PORT IS OPENED: no call that opens one, or that starts a program that does, is written
    /// in this file or in the watcher's, for any system. A file is read, and the library's list
    /// asked for, in the places named here alone, once each. (That the reading of the list opens
    /// none is measured in `tempo_audio::plugwatch`.)
    #[test]
    fn no_call_that_opens_a_port_is_written_here() {
        let ours = include_str!("plug_message.rs");
        let watcher = include_str!("../../crates/tempo-audio/src/plugwatch.rs");
        let openers = [
            "serialport::",
            "available_",
            "present_ports",
            "File",
            "fs::",
            "Options",
            "libc::open",
            "rigctld",
            "port_prober",
            "open_native",
            "Command",
        ];
        let ours_may = [
            "std::fs::read(dir.join(FILE))",
            "std::fs::remove_file(crate::config_dir().join(FILE))",
        ];
        let watcher_may = [
            "std::fs::read_dir(dev)",
            "std::fs::read_dir(class_tty)",
            "std::fs::read_to_string(dir.join(file))",
            "#[cfg(not(target_os = \"linux\"))]\npub fn usb_ports() -> Vec<UsbPort> {\n    \
             crate::ports::available_usb_ports()",
            "crate::ports::present_ports()",
        ];
        for (what, src, may) in [
            ("plug_message.rs", ours, &ours_may[..]),
            ("plugwatch.rs", watcher, &watcher_may[..]),
        ] {
            let src = src.replace("\r\n", "\n");
            let (code, _) = src.split_once("mod tests {").expect("tests stand last");
            let mut code = code.to_string();
            for m in may {
                assert!(code.contains(m), "{what} no longer has {m}");
                code = code.replacen(m, "", 1);
            }
            for o in openers {
                assert!(!code.contains(o), "{what} has {o}");
            }
        }
        assert!(include_str!("../../crates/tempo-audio/src/port_prober.rs").contains("rigctld"));
    }
}
