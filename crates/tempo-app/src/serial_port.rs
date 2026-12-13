//! One serial port, however its stored name is spelled.
//!
//! The same port reaches the settings as `com5` or `COM5`, as `\\.\COM5` (the Win32 device path),
//! with spaces around it, or on a mac as `/dev/tty.*` and its `/dev/cu.*` callout twin, which are
//! one device (the radio loop opens a stored `tty.*` as its `cu.*` twin,
//! `tempo_audio::ports::heal_stored_port`). Every decision that must not be escaped by a spelling
//! reads names through [`same_port`], here in tempo-app so the engine's keyline guards and
//! tempo-audio's port opener share ONE rule and can never disagree about which port is which.

/// Do two stored port names name the SAME serial port, whatever their spelling? For the keying
/// decisions that must not be escaped by a spelling: the engine's keyline guards (FSK and the CW
/// keyline against serial PTT, `Engine::serial_ptt_keys`), the shared control-line handle
/// (`tempo_audio::control_line::SharedControlLines`), and the Hardware-handshake refusal's "RTS
/// keys this radio" fact. Case-insensitive, as every port comparison in Nexus already is; an empty
/// name matches nothing. Over-matching is the safe direction here: a guard can only refuse a
/// keying, never key one. On macOS and Linux a leading `~/` is the home directory
/// ([`expand_home_with`]), as the port opener reads it (`tempo_audio::ports::heal_stored_port`).
/// On Linux a path is also read through its links ([`resolved_link`]), so a port's permanent
/// `/dev/serial/by-id/` name ([`permanent_name`]) and the `ttyUSBn` it points at now are one port.
/// That reads the filesystem on every call: microseconds under `/dev`, but a typed path on a
/// network mount can make it wait on that mount.
pub fn same_port(a: &str, b: &str) -> bool {
    #[cfg(unix)]
    let home = std::env::var_os("HOME");
    #[cfg(not(unix))]
    let home = None::<std::ffi::OsString>;
    same_port_with(a, b, home.as_deref(), resolved_link)
}

/// Linux: the node a port path points at now, through every link (`None` for a name that is
/// not an absolute path, or whose link points at nothing, a device that is gone). Every other
/// platform: `None`, so the rule there is exactly as it was.
fn resolved_link(port: &str) -> Option<String> {
    #[cfg(target_os = "linux")]
    {
        port.starts_with('/')
            .then(|| std::fs::canonicalize(port).ok())
            .flatten()
            .map(|p| p.to_string_lossy().into_owned())
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = port;
        None
    }
}

/// [`same_port`] with the home directory a parameter and no link reading, so the rule is
/// testable without touching the process environment or the filesystem.
#[cfg(test)]
fn same_port_at_home(a: &str, b: &str, home: Option<&std::ffi::OsStr>) -> bool {
    same_port_with(a, b, home, |_| None)
}

fn same_port_with(
    a: &str,
    b: &str,
    home: Option<&std::ffi::OsStr>,
    resolve: impl Fn(&str) -> Option<String>,
) -> bool {
    let norm = |p: &str| {
        let p = expand_home_with(p.trim().to_string(), home);
        let p = resolve(&p).unwrap_or(p);
        let p = match p.get(..4) {
            Some(head) if head.eq_ignore_ascii_case("\\\\.\\") => &p[4..],
            _ => &p[..],
        };
        let p = p.to_ascii_lowercase();
        match p.strip_prefix("/dev/tty.") {
            Some(rest) => format!("/dev/cu.{rest}"),
            None => p,
        }
    };
    let (a, b) = (norm(a), norm(b));
    !a.is_empty() && a == b
}

/// `~/rest` → `<home>/rest`; every other name (and a missing or empty home) is returned as
/// it came. Only the `~/` form: `~user/` would need the password database, and no program
/// that makes a virtual port hands out that spelling. The home is a parameter so the rule is
/// testable without touching the process environment. One rule for the port opener
/// (`tempo_audio::ports::heal_stored_port`) and [`same_port`], so a guard reads a `~/` port as
/// the port opens it.
pub fn expand_home_with(port: String, home: Option<&std::ffi::OsStr>) -> String {
    match (
        port.trim_start().strip_prefix("~/"),
        home.and_then(|h| h.to_str()),
    ) {
        (Some(rest), Some(home)) if !home.is_empty() => {
            format!("{}/{rest}", home.trim_end_matches('/'))
        }
        _ => port,
    }
}

/// What a serial port was when it last worked: the USB facts that survive Windows renumbering
/// it (another USB socket, a hub, a driver reinstall, an update's restart), so a saved port that
/// is no longer there can be found again under its new name
/// ([`crate::settings::Settings::follow_moved_ports`]).
///
/// `serial` is the device's own USB serial number, `""` when it has none (Windows' generated
/// stand-in and a factory default a whole production run shares are kept but never count as one,
/// [`Self::serial_key`]). `interface` is which port of a multi-port chip this is: the FT-891's
/// CP2105 shows its Enhanced and Standard COM ports with the SAME VID, PID and serial number, and
/// only the interface number tells them apart. It is never a key by itself: Linux numbers EVERY
/// single-interface USB serial 0, and Windows says `MI_00` for any dual chip.
/// `product` is the USB product string, or on Windows the device's friendly name with the
/// ` (COMn)` it carries taken off ([`normalized_product`]), since that part is what changes.
#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PortIdentity {
    pub vid: u16,
    pub pid: u16,
    pub serial: String,
    pub product: String,
    pub interface: Option<u8>,
}

impl PortIdentity {
    /// The serial number when it can tell one device from another. Not one:
    /// - Windows' stand-in for a device with none, the first piece of the instance id it made up
    ///   for that USB socket (`"5"` out of `5&2C3A…`): it changes when the device moves and is
    ///   shared by unrelated devices, so a serial that short is not one;
    /// - a factory default every chip of a run carries: Silicon Labs' `0001` on generic CP210x
    ///   cables (and any other zeros-and-a-digit value), and the `A50285BI` of cloned FTDI chips.
    ///
    /// What this cannot see: two cables whose serial numbers were rewritten to the SAME value
    /// that is not on this list (a reseller's batch programmed alike). They read as one device.
    /// At launch that is two candidates, so ambiguous and not followed, while both are plugged in;
    /// with only the other one present it would be followed. The radio loop's follow also refuses
    /// any port present while CAT worked, so a cable that sat beside the radio is still refused.
    ///
    /// Windows' FTDI driver writes the port letter (A–D) after an FTDI chip's serial number
    /// (`…+A702TB52A\0000` reads as `A702TB52A`), so for FTDI's vendor id the factory check reads
    /// the serial without one trailing letter: `A50285BIA` and `00000000A` are the clone and
    /// all-zeros serials. The key itself keeps the letter, which is the same on every read.
    pub(crate) fn serial_key(&self) -> Option<&str> {
        let s = self.serial.trim();
        let judged = match s.strip_suffix(['A', 'B', 'C', 'D', 'a', 'b', 'c', 'd']) {
            Some(bare) if self.vid == FTDI_VID && !bare.is_empty() => bare,
            _ => s,
        };
        let significant = judged.trim_start_matches('0');
        let factory = (judged.bytes().all(|b| b.is_ascii_digit()) && significant.len() <= 1)
            || FACTORY_SERIALS
                .iter()
                .any(|f| f.eq_ignore_ascii_case(judged));
        (s.len() >= 4 && !factory).then_some(s)
    }
}

/// Serial numbers shared by every chip of a production run, which identify no device
/// ([`PortIdentity::serial_key`]).
const FACTORY_SERIALS: &[&str] = &["A50285BI"];

/// Future Technology Devices International's USB vendor id.
const FTDI_VID: u16 = 0x0403;

/// A product name without the ` (COM5)` Windows writes at the end of a serial device's friendly
/// name: that part is the port name, which is exactly what changed.
pub fn normalized_product(product: &str) -> String {
    let p = product.trim();
    if let Some(open) = p.rfind(" (") {
        let tail = &p[open + 2..];
        if let Some(inner) = tail.strip_suffix(')') {
            if looks_like_com(inner) {
                return p[..open].trim_end().to_string();
            }
        }
    }
    p.to_string()
}

fn looks_like_com(s: &str) -> bool {
    s.len() > 3
        && s.as_bytes()[..3].eq_ignore_ascii_case(b"com")
        && s.as_bytes()[3..].iter().all(u8::is_ascii_digit)
}

/// The permanent name of a serial port on Linux: the `/dev/serial/by-id/` link udev makes for a
/// USB serial device, which names it by vendor, product, serial number and interface
/// (`usb-Silicon_Labs_CP2105_…_00A5B1C2-if00-port0`). A `ttyUSBn` number is handed out in the
/// order devices appear, so it changes across boots and power cycles and can name another device
/// tomorrow; the by-id link names this one when the device has a serial number of its own
/// ([`permanent_name_for`] says when it is used). `None` for a
/// port with no link (a built-in `ttyS0`, a virtual port) and on every other platform, where
/// nothing changes.
pub fn permanent_name(port: &str) -> Option<String> {
    #[cfg(target_os = "linux")]
    {
        by_id_name_in(std::path::Path::new("/dev/serial/by-id"), port)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = port;
        None
    }
}

/// [`permanent_name`] with the link folder a parameter, for the test: the link in `dir` that
/// points at the same node as `port`, the first by name if several do. Reads links only; opens
/// nothing.
pub fn by_id_name_in(dir: &std::path::Path, port: &str) -> Option<String> {
    let port = port.trim();
    if !port.starts_with('/') {
        return None;
    }
    let node = std::fs::canonicalize(port).ok()?;
    let mut links: Vec<std::path::PathBuf> = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .collect();
    links.sort();
    links
        .into_iter()
        .find(|l| std::fs::canonicalize(l).is_ok_and(|n| n == node))
        .map(|l| l.to_string_lossy().into_owned())
}

/// The permanent name to offer and save `port` by, when it is safe to: `by_id`'s answer
/// ([`permanent_name`] live) for a port that is
/// - a numbered kernel name, `/dev/ttyUSB<n>` or `/dev/ttyACM<n>`. Any other name was chosen:
///   the operator's own udev link (`/dev/ft991-cat`), a `/dev/serial/by-path/` name, a by-id link,
///   a virtual port. It is theirs and stays as it is;
/// - ONE device by its own serial number: its present identity has a [`PortIdentity::serial_key`]
///   and no other port here has the same vendor, product, serial number and interface. udev builds
///   the by-id name from exactly those, so two cables without a serial number of their own (a CH340
///   and its twin), with a factory one (`0001`) or with the same one programmed in share ONE link,
///   which points at whichever appeared last. That name is not permanent, and saving both settings
///   by it would put them on one cable for good.
///
/// `None` otherwise: the port keeps its kernel name, as before.
pub fn permanent_name_for(
    port: &str,
    present: &[PresentPort],
    by_id: impl Fn(&str) -> Option<String>,
) -> Option<String> {
    let port = port.trim();
    let number = port
        .strip_prefix("/dev/ttyUSB")
        .or_else(|| port.strip_prefix("/dev/ttyACM"))?;
    if number.is_empty() || !number.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let id = present
        .iter()
        .find(|p| same_port(&p.name, port))?
        .identity
        .as_ref()?;
    id.serial_key()?;
    let alike = present
        .iter()
        .filter_map(|p| p.identity.as_ref())
        .filter(|o| {
            (o.vid, o.pid, o.interface) == (id.vid, id.pid, id.interface)
                && o.serial.trim() == id.serial.trim()
        })
        .count();
    (alike == 1).then(|| by_id(port)).flatten()
}

/// A serial port present on this computer now, with its USB identity when it is a USB port.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PresentPort {
    pub name: String,
    pub identity: Option<PortIdentity>,
}

/// Where a saved port's device is now, judged on its identity alone.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refound {
    /// Exactly one present port is that device.
    At(String),
    /// Several present ports could be it, or the identity is too thin to tell (no serial number
    /// of its own): Nexus does not guess.
    Ambiguous(Vec<String>),
    /// Nothing here is that device.
    NotFound,
}

/// Find the device `was` among the ports present now. Unambiguous only on the device's own
/// serial number ([`PortIdentity::serial_key`]); the interface number then picks the right port
/// of a multi-port chip, whose ports share one serial. VID and PID alone, with or without an
/// interface number (two identical cables, or a radio and its twin), are never enough. Product
/// names, when both sides have one, must agree as well.
pub fn refind(was: &PortIdentity, present: &[PresentPort]) -> Refound {
    let serial = was.serial_key();
    let product = normalized_product(&was.product);
    let hits: Vec<String> = present
        .iter()
        .filter_map(|p| p.identity.as_ref().map(|id| (p, id)))
        .filter(|(_, id)| id.vid == was.vid && id.pid == was.pid)
        .filter(|(_, id)| serial.is_none_or(|s| id.serial_key() == Some(s)))
        .filter(|(_, id)| was.interface.is_none() || id.interface == was.interface)
        .filter(|(_, id)| {
            let theirs = normalized_product(&id.product);
            product.is_empty() || theirs.is_empty() || theirs == product
        })
        .map(|(p, _)| p.name.clone())
        .collect();
    let keyed = serial.is_some();
    match hits.len() {
        0 => Refound::NotFound,
        1 if keyed => Refound::At(hits[0].clone()),
        _ => Refound::Ambiguous(hits),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A `~/` path is its home-directory spelling, both ways round, and nothing else is: another
    /// file under home, a missing home, and `~user/` stay apart.
    #[test]
    fn a_tilde_path_is_the_same_port_as_its_home_spelling() {
        let home = Some(std::ffi::OsStr::new("/Users/op"));
        let same = |a, b| same_port_at_home(a, b, home);
        assert!(same("~/rig-pty1", "/Users/op/rig-pty1"));
        assert!(same(" /users/op/RIG-PTY1", "~/rig-pty1 "));
        assert!(!same("~/rig-pty1", "~/rig-pty2"));
        assert!(!same("~/rig-pty1", "/Users/other/rig-pty1"));
        assert!(!same_port_at_home("~/rig-pty1", "/Users/op/rig-pty1", None));
        assert!(!same("~op/rig-pty1", "/Users/op/rig-pty1"));
        // The rest of the rule is unchanged by a home.
        assert!(same("/dev/tty.usbserial-1", "/dev/cu.usbserial-1"));
        assert!(same("\\\\.\\COM7", "com7"));
        assert!(!same("", ""));
    }

    const IF00: &str = "serial/by-id/usb-Silicon_Labs_CP2105_Dual_USB_to_UART_Bridge_Controller_00A5B1C2-if00-port0";
    const IF01: &str = "serial/by-id/usb-Silicon_Labs_CP2105_Dual_USB_to_UART_Bridge_Controller_00A5B1C2-if01-port0";

    /// A scratch `/dev` for the link tests: two port nodes and a `serial/by-id` folder of links to
    /// them, made the way udev makes them (relative links). Plain files stand for the nodes: only
    /// the links matter here. Returns the folder and a joiner for names inside it.
    #[cfg(unix)]
    fn scratch_dev(tag: &str) -> (std::path::PathBuf, impl Fn(&str) -> String) {
        let dev = std::env::temp_dir().join(format!("nexus-byid-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dev);
        std::fs::create_dir_all(dev.join("serial/by-id")).unwrap();
        for n in ["ttyUSB0", "ttyUSB1", "ttyS0"] {
            std::fs::write(dev.join(n), b"").unwrap();
        }
        std::os::unix::fs::symlink("../../ttyUSB0", dev.join(IF00)).unwrap();
        std::os::unix::fs::symlink("../../ttyUSB1", dev.join(IF01)).unwrap();
        std::os::unix::fs::symlink(
            "../../ttyUSB9",
            dev.join("serial/by-id/usb-gone-if00-port0"),
        )
        .unwrap();
        let root = dev.clone();
        (dev, move |p: &str| {
            root.join(p).to_string_lossy().into_owned()
        })
    }

    /// ⭐ Linux: a `/dev/serial/by-id/` link and the ttyUSB node it points at are ONE port for
    /// every guard that reads ports by [`same_port`] (the keyline guards, the shared control-line
    /// handle, the in-session follow's "another setting's port"), whichever spelling each setting
    /// holds. The chip's other interface is another port, and a link whose device is gone is only
    /// its own name.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_by_id_link_is_the_same_port_as_its_tty() {
        let (dev, at) = scratch_dev("same");
        assert!(same_port(&at(IF00), &at("ttyUSB0")));
        assert!(same_port(&at("ttyUSB0"), &at(IF00)));
        assert!(same_port(&at(IF00), &at(IF00)));
        assert!(!same_port(&at(IF00), &at("ttyUSB1")));
        assert!(!same_port(&at(IF00), &at(IF01)));
        assert!(!same_port(
            &at("serial/by-id/usb-gone-if00-port0"),
            &at("ttyUSB0")
        ));
        let _ = std::fs::remove_dir_all(dev);
    }

    /// ⭐ The permanent name of a port is the by-id link that points at its node, so a picked
    /// ttyUSB is saved by it. A node with no link, a name that is not a path, and a folder that is
    /// not there have none.
    #[cfg(unix)]
    #[test]
    fn a_tty_with_a_by_id_link_is_named_by_it() {
        let (dev, at) = scratch_dev("name");
        let by_id = dev.join("serial/by-id");
        assert_eq!(by_id_name_in(&by_id, &at("ttyUSB0")), Some(at(IF00)));
        assert_eq!(
            by_id_name_in(&by_id, &format!(" {} ", at("ttyUSB1"))),
            Some(at(IF01))
        );
        assert_eq!(by_id_name_in(&by_id, &at(IF01)), Some(at(IF01)));
        assert_eq!(by_id_name_in(&by_id, &at("ttyS0")), None);
        assert_eq!(by_id_name_in(&by_id, "COM5"), None);
        assert_eq!(by_id_name_in(&by_id, ""), None);
        assert_eq!(by_id_name_in(&dev.join("nowhere"), &at("ttyUSB0")), None);
        let _ = std::fs::remove_dir_all(dev);
    }

    /// A product name's last parenthetical is dropped only when it is a COM port name; any other
    /// text, a multi-byte letter at the cut included, is kept as it is.
    #[test]
    fn a_product_name_drops_only_a_com_suffix() {
        assert_eq!(normalized_product("USB Serial (COM5)"), "USB Serial");
        assert_eq!(normalized_product("USB Serial (com12)"), "USB Serial");
        assert_eq!(normalized_product("Widget (COM)"), "Widget (COM)");
        assert_eq!(normalized_product("Widget (éé)"), "Widget (éé)");
        assert_eq!(normalized_product("Widget (Cé5)"), "Widget (Cé5)");
    }
}
