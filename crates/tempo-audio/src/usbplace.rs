//! Where a USB serial port and a sound card are plugged in, on Windows, macOS and Linux.
//!
//! Two equal radios have equal names for everything, and a sound card carries no word about the
//! radio it is in. Where it is plugged in does: a radio that shows a serial port and a sound card
//! over one cable is either one USB device with both, or a hub with one of each behind it.
//! [`crate::usbrig::pair_sound_cards`] reads that; here a [`UsbPlace`] is only found out.
//!
//! What each system says, without a port or a sound card being opened:
//!
//! * **Linux:** `/sys` links a port's and a card's node to the USB device, whose directory is
//!   named by the bus and the sockets on the way to it: `1-2.1`.
//! * **Windows:** the device's location path, `…#USBROOT(0)#USB(2)#USB(1)`
//!   (`DEVPKEY_Device_LocationPaths`). A COM port is found by the `PortName` of its device; a
//!   sound card by its endpoint, which Windows lists as a device whose parent is the USB one.
//! * **macOS:** the `locationID` ([`crate::usbtopo`]).
//!
//! ⚠️ A place is where a thing is plugged in NOW. It is never stored: settings keep the names.

use std::collections::HashMap;

use crate::audiodev::AudioDevice;
use crate::ports::UsbPort;

/// The sockets on the way from the computer to a USB device.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UsbPlace {
    /// The computer's own USB controller, in the system's word for it.
    controller: String,
    /// The socket at the computer, then the one at each hub.
    sockets: Vec<u32>,
}

impl UsbPlace {
    /// Linux' name of a USB device: `1-2.1` is bus 1, socket 2, and socket 1 of the hub there.
    pub fn from_linux(device: &str) -> Option<Self> {
        let (bus, sockets) = device.split_once('-')?;
        bus.parse::<u32>().ok()?;
        let sockets = sockets.split('.').map(|s| s.parse().ok());
        Self::new(bus, sockets.collect::<Option<_>>()?)
    }

    /// A Windows location path. Only the sockets count: `#USBMI(0)` after them is a function of
    /// the device.
    pub fn from_windows(path: &str) -> Option<Self> {
        let at = path.find("#USBROOT(")?;
        let root = at + path[at..].find(')')? + 1;
        let sockets = path[root..]
            .split('#')
            .skip(1)
            .map_while(|s| s.strip_prefix("USB(")?.strip_suffix(')')?.parse().ok());
        Self::new(&path[..root], sockets.collect())
    }

    /// A macOS `locationID`: a byte for the controller, then four bits for each socket.
    pub fn from_macos(location: u32) -> Option<Self> {
        let sockets = (0..6)
            .map(|i| (location >> (20 - 4 * i)) & 0xf)
            .take_while(|s| *s != 0);
        Self::new(&format!("{:02x}", location >> 24), sockets.collect())
    }

    fn new(controller: &str, sockets: Vec<u32>) -> Option<Self> {
        (!sockets.is_empty()).then(|| Self {
            controller: controller.to_string(),
            sockets,
        })
    }

    /// Behind the same hub? The computer's own sockets are no hub: what stands side by side there
    /// has nothing in common.
    pub fn same_hub(&self, other: &Self) -> bool {
        let (mine, theirs) = (&self.sockets, &other.sockets);
        self.controller == other.controller
            && mine.len() > 1
            && mine.len() == theirs.len()
            && mine[..mine.len() - 1] == theirs[..theirs.len() - 1]
    }
}

/// A sound card from the pickers' list, and where it is plugged in when the system says so.
#[derive(Clone, Debug)]
pub struct PlacedDevice {
    pub device: AudioDevice,
    pub place: Option<UsbPlace>,
}

/// Where each of `ports` is plugged in, by its name. A port the system does not place is absent.
pub fn port_places(ports: &[UsbPort]) -> HashMap<String, UsbPlace> {
    // Nothing to place: no walk through the system's devices for a computer without a radio.
    if ports.is_empty() {
        return HashMap::new();
    }
    let place = system::places_of_ports();
    ports
        .iter()
        .filter_map(|p| Some((p.port_name.clone(), place(&p.port_name)?)))
        .collect()
}

/// Where the sound card is that the system calls `id` (cpal's id; on Linux the PCM name).
pub fn sound_place(id: &str) -> Option<UsbPlace> {
    system::place_of_sound(id)
}

#[cfg(target_os = "linux")]
mod system {
    use super::UsbPlace;
    use std::path::Path;

    pub fn places_of_ports() -> impl Fn(&str) -> Option<UsbPlace> {
        |port| port_in(Path::new("/sys/class/tty"), port)
    }

    pub fn place_of_sound(pcm: &str) -> Option<UsbPlace> {
        card_in(Path::new("/sys/class/sound"), pcm)
    }

    /// The USB device a node's `device` link leads into.
    fn place_of(node: &Path) -> Option<UsbPlace> {
        let at = node.join("device").canonicalize().ok()?;
        let usb = at.ancestors().find(|d| d.join("idVendor").exists())?;
        UsbPlace::from_linux(usb.file_name()?.to_str()?)
    }

    pub(super) fn port_in(class_tty: &Path, port: &str) -> Option<UsbPlace> {
        // A permanent name (`/dev/serial/by-id/…`) is a link to the node.
        let node = std::fs::canonicalize(port).unwrap_or_else(|_| port.into());
        place_of(&class_tty.join(node.file_name()?))
    }

    pub(super) fn card_in(class_sound: &Path, pcm: &str) -> Option<UsbPlace> {
        let (_, args) = pcm.split_once(':')?;
        let card = args.split(',').find_map(|a| a.strip_prefix("CARD="))?;
        let entries = std::fs::read_dir(class_sound).ok()?;
        let of_it = entries.flatten().map(|e| e.path()).find(|dir| {
            std::fs::read_to_string(dir.join("id")).is_ok_and(|id| id.trim() == card)
        })?;
        place_of(&of_it)
    }
}

#[cfg(target_os = "macos")]
mod system {
    use super::UsbPlace;
    use crate::usbtopo::{location_from_audio_uid, serial_locations};

    pub fn places_of_ports() -> impl Fn(&str) -> Option<UsbPlace> {
        let known = serial_locations();
        move |port| UsbPlace::from_macos(*known.get(port)?)
    }

    pub fn place_of_sound(uid: &str) -> Option<UsbPlace> {
        UsbPlace::from_macos(location_from_audio_uid(uid)?)
    }
}

#[cfg(windows)]
mod system {
    use super::UsbPlace;
    use std::collections::HashMap;
    use std::ptr::null_mut;
    use windows_sys::Win32::Devices::DeviceAndDriverInstallation::{
        CM_Get_DevNode_PropertyW, CM_Get_Device_ID_ListW, CM_Get_Device_ID_List_SizeW,
        CM_Get_Parent, CM_Locate_DevNodeW, CM_Open_DevNode_Key, RegDisposition_OpenExisting,
        CM_GETIDLIST_FILTER_CLASS, CM_GETIDLIST_FILTER_PRESENT, CM_LOCATE_DEVNODE_NORMAL,
        CM_REGISTRY_HARDWARE, CR_SUCCESS,
    };
    use windows_sys::Win32::Devices::Properties::{
        DEVPKEY_Device_LocationPaths, DEVPROP_TYPE_STRING_LIST,
    };
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegGetValueW, HKEY, KEY_READ, RRF_RT_REG_SZ,
    };

    /// The device class of the COM ports ("Ports").
    const PORTS: &str = "{4d36e978-e325-11ce-bfc1-08002be10318}";
    /// Function, device, and a driver's own layer between: a COM port is at most this deep.
    const PARENTS: usize = 6;

    pub fn places_of_ports() -> impl Fn(&str) -> Option<UsbPlace> {
        let known: HashMap<String, u32> = ids_of_class(PORTS)
            .iter()
            .filter_map(|id| {
                let node = locate(id)?;
                Some((port_name(node)?.to_uppercase(), node))
            })
            .collect();
        move |port| place_of(*known.get(&port.to_uppercase())?)
    }

    pub fn place_of_sound(endpoint: &str) -> Option<UsbPlace> {
        place_of(locate(&format!("SWD\\MMDEVAPI\\{endpoint}"))?)
    }

    /// The place of the nearest device on the way up that Windows places on USB. A sound card or
    /// port that is not on USB has none.
    fn place_of(mut node: u32) -> Option<UsbPlace> {
        for _ in 0..PARENTS {
            // One device can have several paths, and one of them can name the device's socket
            // twice (`#USB(13)#USB(13)`, for its first function): the shortest is the device's.
            let paths = location_paths(node);
            let places = paths.iter().filter_map(|p| UsbPlace::from_windows(p));
            if let Some(place) = places.min_by_key(|p| p.sockets.len()) {
                return Some(place);
            }
            let mut parent = 0;
            // SAFETY: an out pointer that outlives the call.
            if unsafe { CM_Get_Parent(&mut parent, node, 0) } != CR_SUCCESS {
                return None;
            }
            node = parent;
        }
        None
    }

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain([0]).collect()
    }

    /// The texts of a list in which each ends in a NUL.
    fn texts(list: &[u16]) -> Vec<String> {
        list.split(|c| *c == 0)
            .filter(|t| !t.is_empty())
            .map(String::from_utf16_lossy)
            .collect()
    }

    /// The device with this id, when it is there now.
    fn locate(id: &str) -> Option<u32> {
        let (id, mut node) = (wide(id), 0);
        // SAFETY: a NUL-terminated id and an out pointer that outlive the call.
        let got = unsafe { CM_Locate_DevNodeW(&mut node, id.as_ptr(), CM_LOCATE_DEVNODE_NORMAL) };
        (got == CR_SUCCESS).then_some(node)
    }

    /// The ids of the devices of one class that are there now.
    fn ids_of_class(class: &str) -> Vec<String> {
        let class = wide(class);
        let which = CM_GETIDLIST_FILTER_CLASS | CM_GETIDLIST_FILTER_PRESENT;
        let mut len = 0;
        // SAFETY: a NUL-terminated class, and a buffer of the length that is passed with it.
        unsafe {
            if CM_Get_Device_ID_List_SizeW(&mut len, class.as_ptr(), which) != CR_SUCCESS {
                return Vec::new();
            }
            let mut list = vec![0u16; len as usize];
            if CM_Get_Device_ID_ListW(class.as_ptr(), list.as_mut_ptr(), len, which) != CR_SUCCESS {
                return Vec::new();
            }
            texts(&list)
        }
    }

    /// The COM name of a port's device, from the registry key of the device.
    fn port_name(node: u32) -> Option<String> {
        let value = wide("PortName");
        let mut key: HKEY = null_mut();
        let mut name = [0u16; 64];
        let mut bytes = std::mem::size_of_val(&name) as u32;
        // SAFETY: the key is closed here once it was opened, and the length passed is the buffer's.
        let read = unsafe {
            let open = RegDisposition_OpenExisting;
            let from = CM_REGISTRY_HARDWARE;
            if CM_Open_DevNode_Key(node, KEY_READ, 0, open, &mut key, from) != CR_SUCCESS {
                return None;
            }
            let read = RegGetValueW(
                key,
                std::ptr::null(),
                value.as_ptr(),
                RRF_RT_REG_SZ,
                null_mut(),
                name.as_mut_ptr().cast(),
                &mut bytes,
            );
            RegCloseKey(key);
            read
        };
        (read == 0).then(|| texts(&name).into_iter().next())?
    }

    fn location_paths(node: u32) -> Vec<String> {
        let mut kind = 0;
        let mut list = [0u16; 2048];
        let mut bytes = std::mem::size_of_val(&list) as u32;
        // SAFETY: the length passed is the buffer's, and all pointers outlive the call.
        let got = unsafe {
            CM_Get_DevNode_PropertyW(
                node,
                &DEVPKEY_Device_LocationPaths,
                &mut kind,
                list.as_mut_ptr().cast(),
                &mut bytes,
                0,
            )
        };
        if got != CR_SUCCESS || kind != DEVPROP_TYPE_STRING_LIST {
            return Vec::new();
        }
        texts(&list[..(bytes as usize / 2).min(list.len())])
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
mod system {
    use super::UsbPlace;

    pub fn places_of_ports() -> impl Fn(&str) -> Option<UsbPlace> {
        |_| None
    }

    pub fn place_of_sound(_id: &str) -> Option<UsbPlace> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn linux(device: &str) -> UsbPlace {
        UsbPlace::from_linux(device).expect(device)
    }

    /// One device behind a hub, as each system writes it. The Windows paths are a real computer's.
    #[test]
    fn each_systems_word_for_a_place_is_read() {
        let hub = "PCIROOT(0)#PCI(0201)#PCI(0C00)#USBROOT(0)#USB(10)";
        let windows = |tail: &str| UsbPlace::from_windows(&format!("{hub}{tail}"));
        let of = |place: Option<UsbPlace>| place.map(|p| p.sockets);
        assert_eq!(of(windows("#USB(4)")), Some(vec![10, 4]));
        assert_eq!(windows("#USB(4)#USBMI(2)"), windows("#USB(4)"));
        assert_eq!(of(windows("")), Some(vec![10]));
        assert_eq!(of(Some(linux("1-2.1"))), Some(vec![2, 1]));
        assert_eq!(of(UsbPlace::from_macos(0x0011_2000)), Some(vec![1, 1, 2]));
        assert_eq!(of(UsbPlace::from_macos(0x1420_0000)), Some(vec![2]));
    }

    #[test]
    fn what_is_not_on_usb_has_no_place() {
        for path in [
            "PCIROOT(0)#PCI(1F03)",
            "ACPI(_SB_)#ACPI(PCI0)",
            "",
            "PCIROOT(0)#USBROOT(0)",
        ] {
            assert_eq!(UsbPlace::from_windows(path), None, "{path:?}");
        }
        for device in ["usb1", "1-0:1.0", "0000:00:14.0", "1-", ""] {
            assert_eq!(UsbPlace::from_linux(device), None, "{device:?}");
        }
        assert_eq!(UsbPlace::from_macos(0x1400_0000), None);
    }

    #[test]
    fn only_devices_behind_one_hub_stand_together() {
        let port = linux("1-2.1");
        assert!(port.same_hub(&linux("1-2.2")));
        assert!(!port.same_hub(&linux("1-3.2")), "another hub");
        assert!(!port.same_hub(&linux("2-2.2")), "another controller");
        assert!(!port.same_hub(&linux("1-2.2.1")), "a hub behind the hub");
        assert!(!port.same_hub(&linux("1-2")), "the hub itself");
        assert!(
            !linux("1-1").same_hub(&linux("1-2")),
            "two sockets of the computer are no hub"
        );
    }

    /// `/sys` as it lies on a computer with an FTDX10 (a hub with its ports and its sound card)
    /// and a second, equal one: the same names, another place.
    #[cfg(target_os = "linux")]
    #[test]
    fn linux_places_a_port_and_a_card_by_where_sys_links_them() {
        let dir = std::env::temp_dir().join(format!("nexus-usbplace-{}", std::process::id()));
        let node = |class: &str, name: &str, device: &str, usb: bool| {
            let real = dir.join("devices").join(device);
            std::fs::create_dir_all(&real).unwrap();
            if usb {
                std::fs::write(real.parent().unwrap().join("idVendor"), "08bb\n").unwrap();
            }
            let entry = dir.join(class).join(name);
            std::fs::create_dir_all(&entry).unwrap();
            std::os::unix::fs::symlink(&real, entry.join("device")).unwrap();
            entry
        };
        let card = |name: &str, id: &str, device: &str, usb: bool| {
            std::fs::write(
                node("sound", name, device, usb).join("id"),
                format!("{id}\n"),
            )
            .unwrap();
        };
        node("tty", "ttyUSB0", "usb1/1-2/1-2.1/1-2.1:1.0", true);
        node("tty", "ttyUSB2", "usb1/1-3/1-3.1/1-3.1:1.0", true);
        node("tty", "ttyS0", "platform/serial8250", false);
        card("card0", "Generic", "pci0/0000:00:1f.3", false);
        card("card1", "CODEC", "usb1/1-3/1-3.2/1-3.2:1.0", true);
        card("card2", "CODEC_1", "usb1/1-2/1-2.2/1-2.2:1.0", true);
        let (tty, sound) = (dir.join("tty"), dir.join("sound"));
        let port = |name: &str| system::port_in(&tty, name);
        let pcm = |name: &str| system::card_in(&sound, name);
        let got = [
            port("/dev/ttyUSB0"),
            port("/dev/ttyUSB2"),
            port("/dev/ttyS0"),
            port("/dev/ttyUSB9"),
            pcm("plughw:CARD=CODEC,DEV=0"),
            pcm("plughw:CARD=CODEC_1,DEV=0"),
            pcm("plughw:CARD=Generic,DEV=0"),
            pcm("plughw:CARD=COD,DEV=0"),
            pcm("pipewire"),
        ];
        std::fs::remove_dir_all(&dir).unwrap();
        let at = |device: &str| Some(linux(device));
        assert_eq!(
            got,
            [
                at("1-2.1"),
                at("1-3.1"),
                None,
                None,
                at("1-3.2"),
                at("1-2.2"),
                None,
                None,
                None
            ]
        );
    }

    /// The real lists of the computer the test runs on (GitHub's Windows and Mac among them): the
    /// reading works or says nothing, and an unknown device has no place.
    #[test]
    fn asking_the_system_about_an_unknown_device_gives_no_place() {
        let port = UsbPort {
            port_name: "COM250".into(),
            ..Default::default()
        };
        assert!(port_places(&[port]).is_empty());
        assert_eq!(sound_place("no such card"), None);
    }
}
