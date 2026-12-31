//! Zero-config station setup: identify a connected radio from its USB descriptor.
//!
//! Two pure, testable pieces (the actual USB enumeration lives in [`crate::ports`]
//! behind the `serial` feature, and the command layer joins them):
//!
//! 1. **Driver resolver** — most ham rigs talk over a generic USB-serial bridge
//!    chip (Silicon Labs CP210x, FTDI, WCH CH340, Prolific). The chip is identified
//!    by USB **vendor id**; when its port won't bind, [`driver_hint`] points the
//!    operator at the correct *official* driver for their OS.
//! 2. **Rig matcher** — native-USB rigs report their model in the USB **product**
//!    string (e.g. `"IC-705"`). [`match_rig_model`] fuzzy-matches that against the
//!    curated [`crate::rigmodels::rig_models`] table to pre-select the Hamlib model.
//!    An Icom behind a bridge chip carries its name in the USB **serial number**, and
//!    [`crate::radio_ids`] holds what else each radio shows. Any other rig behind a generic
//!    bridge reports only the chip name → no rig match, which is the honest result: at most
//!    its two ports say whose radio it looks like.

use std::collections::HashMap;

use crate::audiodev::AudioDevice;
use crate::ports::UsbPort;
use crate::radio_ids::{Ports, RadioId, Sure, UsbSign, RADIOS};
use crate::rigmodels::rig_models;
use crate::usbplace::{PlacedDevice, UsbPlace};

/// A known USB-serial bridge-chip family (by USB vendor id).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UsbSerialChip {
    /// Silicon Labs CP210x — Icom, Yaesu (dual), Kenwood, Elecraft, Xiegu, …
    Cp210x,
    /// FTDI FT232/FT2232 — Elecraft, many interface cables.
    Ftdi,
    /// WCH CH340/CH341 — budget rigs + clone cables.
    Ch340,
    /// Prolific PL2303 — older cables (driver is Windows-version-sensitive).
    Prolific,
    /// An unrecognized / native-CDC device (no extra driver needed).
    Other,
}

/// Identify the USB-serial bridge chip from the device's USB **vendor id**. (PID is
/// not needed — the vendor id is what selects the driver family.)
pub fn usb_serial_chip(vid: u16) -> UsbSerialChip {
    match vid {
        0x10C4 => UsbSerialChip::Cp210x,   // Silicon Laboratories
        0x0403 => UsbSerialChip::Ftdi,     // Future Technology Devices Intl
        0x1A86 => UsbSerialChip::Ch340,    // QinHeng Electronics (WCH)
        0x067B => UsbSerialChip::Prolific, // Prolific Technology
        _ => UsbSerialChip::Other,
    }
}

/// Host OS family, for OS-aware driver guidance.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HostOs {
    Windows,
    MacOs,
    Linux,
}

/// The host OS this binary is running on (for the live "what do I need" answer).
pub fn current_os() -> HostOs {
    #[cfg(target_os = "windows")]
    {
        HostOs::Windows
    }
    #[cfg(target_os = "macos")]
    {
        HostOs::MacOs
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        HostOs::Linux
    }
}

/// Driver guidance for a bridge chip on a given OS.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DriverHint {
    /// Human chip name, e.g. "Silicon Labs CP210x".
    pub chip: &'static str,
    /// True when the OS ships the driver in-kernel (no install needed).
    pub bundled: bool,
    /// One-line guidance.
    pub note: &'static str,
    /// Official driver download URL (empty when bundled / not applicable).
    pub url: &'static str,
}

/// What driver (if any) an operator needs for `chip` on `os` when the rig's serial
/// port doesn't appear/bind. Returns `None` for [`UsbSerialChip::Other`] (a native
/// CDC device needs no extra driver). The judgement of "bundled" is the common case
/// for modern OS versions — the note says so rather than over-promising.
pub fn driver_hint(chip: UsbSerialChip, os: HostOs) -> Option<DriverHint> {
    use HostOs::*;
    use UsbSerialChip::*;
    Some(match (chip, os) {
        (Cp210x, Windows) => DriverHint {
            chip: "Silicon Labs CP210x",
            bundled: false,
            // Modern Win10/11 install the CP210x VCP driver automatically via Windows Update
            // (this is the FT-710 / FTDX10 / FT-991A built-in USB bridge), so DON'T tell the
            // operator they must go install it — that + the old /developer-tools/ URL (now
            // dead; Silicon Labs moved it to /software-and-tools/) sent FT-710 users chasing a
            // driver that isn't on the page. Word it conditionally, like the CH340/macOS arm.
            note: "Windows usually installs the Silicon Labs CP210x driver automatically — install it manually only if the COM port never appears.",
            url: "https://www.silabs.com/software-and-tools/usb-to-uart-bridge-vcp-drivers",
        },
        (Cp210x, MacOs | Linux) => DriverHint {
            chip: "Silicon Labs CP210x",
            bundled: true,
            note: "Your OS ships the CP210x driver in-kernel — no install needed.",
            url: "",
        },
        (Ftdi, Windows) => DriverHint {
            chip: "FTDI",
            bundled: false,
            note: "Windows needs the FTDI VCP driver — install it, then Retry.",
            url: "https://ftdichip.com/drivers/vcp-drivers/",
        },
        (Ftdi, MacOs | Linux) => DriverHint {
            chip: "FTDI",
            bundled: true,
            note: "Your OS ships the FTDI driver in-kernel — no install needed.",
            url: "",
        },
        (Ch340, Windows) => DriverHint {
            chip: "WCH CH340",
            bundled: false,
            note: "Windows needs the WCH CH340 (CH34x) driver — install it, then Retry.",
            url: "https://www.wch-ic.com/downloads/CH341SER_EXE.html",
        },
        (Ch340, Linux) => DriverHint {
            chip: "WCH CH340",
            bundled: true,
            note: "Linux ships the CH340 driver in-kernel — no install needed.",
            url: "",
        },
        (Ch340, MacOs) => DriverHint {
            chip: "WCH CH340",
            bundled: false,
            note: "Older macOS needs the WCH CH34x driver; recent macOS bundles it — install only if the port is missing.",
            url: "https://www.wch-ic.com/downloads/CH34XSER_MAC_ZIP.html",
        },
        (Prolific, Windows) => DriverHint {
            chip: "Prolific PL2303",
            bundled: false,
            note: "Windows needs the Prolific PL2303 driver matched to your chip revision — install it, then Retry.",
            url: "https://www.profilictech.com/",
        },
        (Prolific, MacOs | Linux) => DriverHint {
            chip: "Prolific PL2303",
            bundled: true,
            note: "Your OS ships the PL2303 driver in-kernel — no install needed.",
            url: "",
        },
        (Other, _) => return None,
    })
}

/// Normalize a model/product token for matching: keep ASCII alphanumerics only,
/// uppercased (so "IC-705", "ic 705", "IC705" all collapse to "IC705").
fn normalize(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_ascii_uppercase()
}

/// Manufacturer / non-model words to ignore when extracting a rig's model tokens
/// from a friendly name (so "Icom" in "Icom IC-705" never matches a product string).
const MAKER_WORDS: &[&str] = &[
    "ICOM",
    "YAESU",
    "KENWOOD",
    "ELECRAFT",
    "FLEXRADIO",
    "TENTEC",
    "XIEGU",
    "QRP",
    "LABS",
    "ALINCO",
    "HAMLIB",
    "FLRIG",
    "RIGCTL",
    "RIGCTLD",
    "REMOTE",
    "SAT",
    "EMUL",
    "SLICE",
    "POWERSDR",
    "SMARTSDR",
    "DUMMY",
];

/// Model tokens worth matching in a friendly name. Split on whitespace and "/" only
/// (NOT internal dashes) so a model stays whole — "IC-705" → "IC705", not "IC"+"705"
/// (a bare "IC" would false-match "silICon"). Drop maker words and require length ≥ 3
/// so short line-prefixes (K3/K4/TS) can't substring-match generic descriptors.
fn model_tokens(name: &str) -> Vec<String> {
    name.split(|c: char| c.is_whitespace() || c == '/')
        .map(normalize)
        .filter(|t| t.len() >= 3 && !MAKER_WORDS.contains(&t.as_str()))
        .collect()
}

/// The USB identity split the SAME way a catalog name is — on whitespace and "/", each piece
/// normalized. Empty pieces dropped.
///
/// ⚠️ **THE SPLIT IS THE POINT.** This used to be one `normalize`d blob of
/// `manufacturer + product`, and a blob has no word boundaries left in it: `"Lab599"` and
/// `"TX-500"` fused into `LAB599TX500`, where the Ten-Tec Eagle's token `599` is a substring.
/// A Lab599 Discovery TX-500 therefore prefilled `(16013, "Ten-Tec Eagle (599)")`.
fn descriptor_tokens(manufacturer: &str, product: &str) -> Vec<String> {
    format!("{manufacturer} {product}")
        .split(|c: char| c.is_whitespace() || c == '/')
        .map(normalize)
        .filter(|t| !t.is_empty())
        .collect()
}

/// Does the catalog token `model_tok` claim the USB descriptor token `hay_tok`?
///
/// **Prefix, and never extended by a digit.** Two rules, one per false positive measured
/// against this catalog:
/// - *Prefix, not substring anywhere*: `599` does not claim `LAB599`. A model number is the
///   start of the word that names the radio, never buried inside someone else's.
/// - *Not extended by a digit*: `IC910` does not claim `IC9100`. Those are two different
///   Icoms, and the corpus contains only the first — so an IC-9100 that names itself
///   correctly used to be prefilled as an IC-910, and `port_prober` then dropped the
///   operator's own model for it.
///
/// A LETTER may still extend it, because that is how rig families are spelled and the catalog
/// name is often the shorter one: `TS590S` claims `TS-590SG`, `FT991` claims `FT-991A` (where
/// the same entry's longer token `FT991A` then wins on length).
fn token_claims(hay_tok: &str, model_tok: &str) -> bool {
    hay_tok
        .strip_prefix(model_tok)
        .is_some_and(|rest| !rest.starts_with(|c: char| c.is_ascii_digit()))
}

/// Best Hamlib model guess from a USB **product** (and manufacturer) string. Native-
/// USB rigs report their model there (e.g. `"IC-705"`); generic bridges report only
/// the chip (e.g. `"CP2102 USB to UART Bridge"`) → `None`. Picks the LONGEST model
/// token that CLAIMS one of the descriptor's own tokens ([`token_claims`]) so "K3S"
/// beats "K3" and "IC-7610" beats noise.
///
/// **The corpus is narrower than the catalog, and deliberately.** Two kinds of entry are
/// skipped because neither can ever BE the USB device in front of us, so any token of theirs
/// that matches is a false positive by construction: the Hamlib built-ins (Dummy/NET/FLRig,
/// model ≤ 4), and the software-served profiles ([`crate::rigmodels::is_software_cat_profile`]
/// — where the program is the rig, reached over TCP or a virtual COM pair).
pub fn match_rig_model(product: &str, manufacturer: &str) -> Option<(u32, &'static str)> {
    match_rig_model_in(product, manufacturer, &rig_models())
}

/// [`match_rig_model`] against an arbitrary catalog, so the corpus property can be checked
/// against a DELIBERATELY OFFENDING one. The list is hand-maintained and the exclusion list
/// beside it is too; nothing in the types couples them, so the only thing that can catch the
/// next tier move is a guard that runs the real matcher over a poisoned catalog and watches
/// it re-open the false positive. See `no_verified_tier_name_claims_a_device_that_is_not_that_radio`.
fn match_rig_model_in(
    product: &str,
    manufacturer: &str,
    catalog: &[(u32, &'static str)],
) -> Option<(u32, &'static str)> {
    let hay = descriptor_tokens(manufacturer, product);
    if hay.is_empty() {
        return None;
    }
    let mut best: Option<(usize, u32, &'static str)> = None;
    for &(model, name) in catalog {
        if model <= 4 || crate::rigmodels::is_software_cat_profile(model) {
            continue;
        }
        for tok in model_tokens(name) {
            let claims = hay.iter().any(|h| token_claims(h, &tok));
            if claims && best.is_none_or(|(len, ..)| tok.len() > len) {
                best = Some((tok.len(), model, name));
            }
        }
    }
    best.map(|(_, m, n)| (m, n))
}

/// Which side of an Icom-style dual-UART USB pair a port is, judged from its product /
/// driver friendly name. The IC-7610/9700 built-in USB is a CP2105 dual UART: TWO COM
/// ports, and only ONE speaks CI-V. Icom's Windows driver labels them "… Serial Port A
/// (CI-V)" / "… Serial Port B"; the stock Silicon Labs driver labels them "Enhanced" /
/// "Standard" COM port (Enhanced carries CI-V). Picking the wrong one opens cleanly and
/// returns zero bytes forever — the exact signature of a dead rig.
///
/// `Some(true)` = the CI-V side; `Some(false)` = the second port that never answers
/// CI-V; `None` = no signal either way (single-port rigs, generic bridges). Matches are
/// deliberately conservative — a wrong `Some` here would steer the operator AWAY from
/// the working port.
///
/// ⚠️ **The Icom pair is not the only pair, and the other one is INVERTED.** A bare
/// `ENHANCED` test used to answer `Some(true)` for both of a Xiegu X6100/X6200's interfaces
/// (see [`wch_dual_serial_side`]), so Detect badged BOTH rows "CI-V port — use this one" and
/// the operator picked by coin flip — half the time the port that opens cleanly and returns
/// zero bytes forever. The WCH shape is therefore tested FIRST, and the CP2105's `ENHANCED`
/// now has to arrive in its own spelling (`Enhanced COM Port`) so a product name that merely
/// contains the word cannot claim the CI-V side.
pub fn civ_port_side(product: &str) -> Option<bool> {
    let p = product.to_ascii_uppercase();
    if let Some(side) = wch_dual_serial_side(&p) {
        return Some(side);
    }
    if p.contains("CI-V") || p.contains("ENHANCED COM") || p.contains("SERIAL PORT A") {
        return Some(true);
    }
    if p.contains("STANDARD COM") || p.contains("SERIAL PORT B") {
        return Some(false);
    }
    None
}

/// The WCH dual-interface bridges (CH342 and family), which the Xiegu X6100/X6200 carry as
/// their built-in USB. Takes the ALREADY-UPPERCASED product string.
///
/// Two facts make this its own rule rather than a widening of the Icom one:
/// - **"Enhanced" is the product name, not a marker.** Both interfaces enumerate as
///   `USB-Enhanced-SERIAL-A CH342` / `USB-Enhanced-SERIAL-B CH342`, so the word says nothing
///   about which one carries CAT.
/// - **The A/B convention is the opposite of Icom's.** On an IC-7610/9700 "Serial Port A" is
///   CI-V; on these radios **CAT answers on -B**, as this codebase records in two independent
///   places (`src-tauri/src/lib.rs`'s serial-picker label doc and `ui/src/api.ts`'s
///   `SerialPortInfo.label`) — and the picker hint the operator already sees says the same.
///
/// `None` for anything that is not that shape, including a WCH bridge whose name carries no
/// interface suffix: one unlabelled port is a single port, and guessing a side there would be
/// exactly the wrong `Some` the caller's contract forbids.
fn wch_dual_serial_side(upper: &str) -> Option<bool> {
    if !upper.contains("ENHANCED") {
        return None;
    }
    if upper.contains("SERIAL-B") {
        return Some(true);
    }
    if upper.contains("SERIAL-A") {
        return Some(false);
    }
    None
}

/// A recognised sound-card INTERFACE (Digirig, RigBlaster…) — a cable between the PC and a
/// radio, NOT a radio. Deliberately carries no rig model: an interface can be wired to any
/// radio, and claiming one would be a guess that silently mis-configures CAT.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KnownInterface {
    /// Display name for the Detect list, e.g. "Digirig Mobile".
    pub name: &'static str,
    /// The `ptt_method` to pre-fill — "rts" for every interface here (they all key a serial
    /// control line). Never "cat": the interface cannot key the rig's CAT channel for it.
    pub ptt_method: &'static str,
    /// Does keying share the CAT serial port? `Some(true)` = leave "PTT Serial Port" BLANK
    /// (the single-cable wiring; see `service::keys_on_the_cat_port`). `Some(false)` = it has
    /// its own keying port. `None` = varies by model, so ASK rather than pre-fill — an
    /// interface guessed wrong here keys the wrong thing, which is a TX-path error.
    pub shares_cat_port: Option<bool>,
    /// One plain sentence for the operator, shown beside the detected port.
    pub note: &'static str,
}

/// Is the serial port at `port_name` a recognised KEYING-interface cable — one that wires a
/// serial control line (RTS/DTR) to PTT by construction (Digirig class)? Pure core, fed by
/// enumeration, so it is testable; [`port_is_keying_interface`] is the live wrapper.
///
/// This is [`resolve_lines`](crate::rigctld_proc)'s `rts_deliberate` answer: only a port
/// where RTS is POSITIVELY known to key something may cost a rig its declared hardware
/// handshake (the KD9TAW bench regression, 2026-08-09 — an FTDX10 on its own USB port lost
/// CAT to a handshake-drop meant for Digirig cables). The port name is read by
/// [`crate::ports::same_port`]: case-insensitive (Windows COM names arrive in either case), and
/// on Linux through its links, so a cable saved by its `/dev/serial/by-id/` name is the
/// `ttyUSBn` the enumeration lists. Unknown port / no match = `false`, which keeps pre-#44
/// behaviour — the safe side for CAT.
pub fn keying_interface_in(ports: &[crate::ports::UsbPort], port_name: &str) -> bool {
    ports
        .iter()
        .filter(|p| crate::ports::same_port(&p.port_name, port_name))
        .any(|p| {
            match_interface(p.vid, p.pid, &p.product, &p.manufacturer)
                .is_some_and(|i| matches!(i.ptt_method, "rts" | "dtr"))
        })
}

/// Live wrapper over [`keying_interface_in`]: enumerate now, answer for `port_name`.
#[cfg(feature = "serial")]
pub fn port_is_keying_interface(port_name: &str) -> bool {
    #[cfg(test)]
    if KEYING_CABLE_FOR_TEST.with_borrow(|p| p.as_deref() == Some(port_name)) {
        return true;
    }
    keying_interface_in(&crate::ports::available_usb_ports(), port_name)
}

#[cfg(all(test, feature = "serial"))]
thread_local! {
    /// TESTS ONLY: a port this thread takes for a recognised keying cable's.
    pub(crate) static KEYING_CABLE_FOR_TEST: std::cell::RefCell<Option<String>> =
        const { std::cell::RefCell::new(None) };
}

/// Without `serial` there is no enumeration — claim nothing (= keep the handshake).
#[cfg(not(feature = "serial"))]
pub fn port_is_keying_interface(_port_name: &str) -> bool {
    false
}

/// Recognise a known interface cable from its USB identity.
///
/// ⚠️ **MATCHES ON THE PRODUCT/MANUFACTURER STRING ONLY — never on VID/PID.** A stock Digirig
/// is a Silicon Labs CP2102, `10C4:EA60`, which is the SAME VID/PID as an FTDX10, an FT-710 and
/// several Xiegu radios. Keying off the numbers would confidently label a working FTDX10 as an
/// interface cable and pre-fill the wrong PTT method — worse than not recognising it at all.
/// So: an interface that does not NAME itself is correctly returned as `None`, and the operator
/// configures it by hand exactly as before. `vid`/`pid` are accepted only to confirm a name
/// match, never to make one.
pub fn match_interface(
    vid: u16,
    _pid: u16,
    product: &str,
    manufacturer: &str,
) -> Option<KnownInterface> {
    let hay = format!("{manufacturer} {product}").to_ascii_uppercase();
    // Digirig Mobile: ONE USB port carrying CAT and RTS keying, plus its own codec. This is
    // the wiring `service::keys_on_the_cat_port` exists for.
    if hay.contains("DIGIRIG") {
        let lite = hay.contains("LITE");
        return Some(KnownInterface {
            name: if lite {
                "Digirig Lite"
            } else {
                "Digirig Mobile"
            },
            ptt_method: "rts",
            // Lite keys via CM108 HID, which Nexus does not implement — say so rather than
            // pre-filling a method that would never key.
            shares_cat_port: if lite { None } else { Some(true) },
            note: if lite {
                "Digirig Lite keys over CM108 HID, which Nexus does not support yet — use VOX, \
                 or a rig that keys over CAT."
            } else {
                "One cable for CAT and keying: leave PTT Serial Port blank and Nexus keys RTS \
                 on the CAT port."
            },
        });
    }
    // West Mountain RIGblaster. The family spans PTT-only boxes (Plug & Play) and CAT+PTT ones
    // (Advantage), so the port question genuinely varies — `None` means ask, don't guess.
    if hay.contains("RIGBLASTER") || hay.contains("WEST MOUNTAIN") {
        return Some(KnownInterface {
            name: "West Mountain RIGblaster",
            ptt_method: "rts",
            shares_cat_port: None,
            note: "Keys RTS on a serial port. Which port depends on your model — if CAT and \
                   keying are one cable, leave PTT Serial Port blank.",
        });
    }
    // A bare bridge chip cannot be identified further, and MUST NOT be guessed at: see the
    // shared-VID/PID warning above. `vid` is referenced so the intent is explicit.
    let _ = vid;
    None
}

/// Whether a radio's own sound card is known.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SoundCard {
    /// It is the one in `suggested_audio` and `suggested_audio_out`.
    Found,
    /// The one suggested is the only card here with a radio's name, for the only radio here. Where
    /// they are plugged in does not say so: the operator is asked to check it.
    Likely,
    /// None of the sound cards here belongs to it.
    Missing,
    /// There may be one, and the system does not say which.
    Unclear,
}

/// A fully-resolved detection result for one connected USB radio — everything the
/// setup wizard needs to one-click configure it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DetectedRig {
    pub port_name: String,
    pub vid: u16,
    pub pid: u16,
    pub product: String,
    pub manufacturer: String,
    /// Hamlib model guessed from the product string (None = couldn't identify the
    /// rig, only the bridge chip — the operator picks the model, `driver` still helps).
    pub suggested_model: Option<u32>,
    pub suggested_model_name: Option<&'static str>,
    pub chip: UsbSerialChip,
    /// Driver guidance when the chip needs one on this OS (None = native/bundled).
    pub driver: Option<DriverHint>,
    /// The radio's own CAPTURE device, by name ([`pair_sound_cards`]).
    pub suggested_audio: Option<String>,
    /// Its own PLAYBACK device, from the OUTPUT list — on Windows the rig's CODEC input and
    /// output enumerate under DIFFERENT names, so reusing the input name for TX sent modem audio
    /// to the PC speakers instead of the rig ("TX out the speakers" bug).
    pub suggested_audio_out: Option<String>,
    /// What is known of its sound card. `None` until [`pair_sound_cards`] has looked.
    pub sound_card: Option<SoundCard>,
    /// Set when this port is a recognised INTERFACE CABLE rather than a radio (see
    /// [`match_interface`]). Mutually exclusive with `suggested_model` in practice: an interface
    /// names itself and no rig token matches, while a native-USB radio names its model. When
    /// present the operator still picks the RIG — the cable does not imply one.
    pub interface: Option<KnownInterface>,
    /// For dual-interface rigs (the IC-7610/9700's CP2105, the X6100/X6200's CH342): which of
    /// the pair this is — `Some(true)` = the CI-V/CAT side, `Some(false)` = the second port
    /// that never answers CI-V (see [`civ_port_side`]). Lets the UI break the tie between two
    /// rows that otherwise both say "Icom IC-7610", or two bare `COMx` rows for one Xiegu.
    pub civ_side: Option<bool>,
    /// The other port of this radio, when exactly one port here can be it.
    pub pair_port: Option<String>,
    /// The radio's second port keys the transmitter, as a two-port Yaesu's does.
    pub second_keys: bool,
    /// What the device calls itself in its serial number ("Icom IC-R8600") when the table has no
    /// model for it.
    pub device_name: Option<String>,
    /// Whose radio this looks like when USB does not name the model: a maker, or every radio
    /// that shows the same. Never a model to fill in.
    pub looks_like: Vec<String>,
    /// Only a bridge chip shows: a radio, a cable or something else, and USB does not say which.
    pub purpose_unknown: bool,
}

/// `IC-7300_0201…`, `IC-9700 1300… A`: the radio's name and, on a radio with two bridge chips,
/// which of the two this is. Icom writes them into the bridge's USB serial number; Linux and
/// Windows turn its spaces into `_`. Anything that does not start `IC-` and a model with a digit
/// in it is not this, so no other maker's or cable's serial number can name a radio.
fn icom_serial(serial: &str) -> Option<(&str, Option<char>)> {
    let mut words = serial.split([' ', '_']).filter(|w| !w.is_empty());
    let name = words.next()?;
    let model = name
        .get(..3)
        .filter(|p| p.eq_ignore_ascii_case("IC-"))
        .and(name.get(3..))?;
    if !model.chars().any(|c| c.is_ascii_digit())
        || !model.chars().all(|c| c.is_ascii_alphanumeric())
    {
        return None;
    }
    // The number is required: without it this is a word, not Icom's pattern.
    words
        .next()
        .filter(|n| n.chars().all(|c| c.is_ascii_alphanumeric()))?;
    let side = words
        .next()
        .filter(|s| s.eq_ignore_ascii_case("A") || s.eq_ignore_ascii_case("B"))
        .and_then(|s| s.chars().next())
        .map(|c| c.to_ascii_uppercase());
    Some((name, side))
}

/// Does this port show `sign`? `Some(true)` when the sign carries a name of the radio's own that
/// the port shows too, `Some(false)` when only the chip agrees.
fn shows(port: &UsbPort, sign: &UsbSign) -> Option<bool> {
    if (port.vid, port.pid) != (sign.vid, sign.pid) {
        return None;
    }
    if sign.product.is_empty() && sign.serial.is_empty() {
        return Some(false);
    }
    let product = sign.product.is_empty()
        || descriptor_tokens(&port.manufacturer, &port.product)
            .iter()
            .any(|t| token_claims(t, &normalize(sign.product)));
    let serial = sign.serial.is_empty()
        || icom_serial(&port.serial).is_some_and(|(n, _)| normalize(n) == normalize(sign.serial));
    (product && serial).then_some(true)
}

/// Every radio in `table` this port shows, with the sign it shows. Rows it shows by name win over
/// rows that share only its chip; an assumed name counts as the chip.
fn radios_showing<'t>(
    port: &UsbPort,
    table: &'t [RadioId],
) -> (bool, Vec<(&'t RadioId, &'t UsbSign)>) {
    let mut named = Vec::new();
    let mut chip = Vec::new();
    for radio in table {
        for sign in radio.usb {
            match shows(port, sign) {
                Some(true) if sign.sure != Sure::Assumed => named.push((radio, sign)),
                Some(_) => chip.push((radio, sign)),
                None => {}
            }
        }
    }
    if named.is_empty() {
        (false, chip)
    } else {
        (true, named)
    }
}

/// What USB says about one port, before the other ports are looked at.
#[derive(Default)]
struct Shown {
    model: Option<u32>,
    device_name: Option<String>,
    looks_like: Vec<String>,
    second_keys: bool,
    cat: Option<bool>,
}

/// [`civ_port_side`] where its words are proof, for a row that offers a port as CAT: a wrong
/// answer would offer the port that keys the transmitter.
/// * "Enhanced" and "Standard" are words of the chip's driver, and radios differ in what they
///   wire to which. On Yaesu's two-port chip Enhanced is CAT; on Kenwood's TS-890S, with two
///   one-port chips, it is the keying port. So they count on the two-port chip only, and not when
///   that is in an interface with a name of its own (`cable`).
/// * "Serial Port A" and "B" are Icom's, so the port has to say that it is an Icom's.
/// * "-SERIAL-B" is CAT on the two-port CH342; WCH's four-port chips have a B as well.
fn proven_side(port: &UsbPort, cable: bool) -> Option<bool> {
    let text = format!("{} {}", port.manufacturer, port.product).to_ascii_uppercase();
    let proof = if (port.vid, port.pid) == (0x10C4, 0xEA70) {
        !cable
    } else if text.contains("ENHANCED COM") || text.contains("STANDARD COM") {
        false
    } else if text.contains("CI-V") {
        true
    } else if port.vid == 0x1A86 {
        text.contains("CH342")
    } else {
        port.vid == 0x0C26
            || icom_serial(&port.serial).is_some()
            || text
                .split_whitespace()
                .any(|w| w == "ICOM" || w.starts_with("IC-"))
    };
    civ_port_side(&port.product).filter(|_| proof)
}

fn shown(port: &UsbPort, table: &[RadioId]) -> Shown {
    let (named, hits) = radios_showing(port, table);
    let icom = icom_serial(&port.serial);
    let cable = match_interface(port.vid, port.pid, &port.product, &port.manufacturer).is_some();
    let full = |r: &RadioId| format!("{} {}", r.maker, r.model);
    let mut out = Shown::default();

    // A name. Two radios with one Hamlib number are one answer; with two, nobody is picked.
    if named {
        let first = hits[0].0.hamlib;
        if first != 0 && hits.iter().all(|(r, _)| r.hamlib == first) {
            out.model = Some(first);
        } else if hits.len() == 1 {
            out.device_name = Some(full(hits[0].0));
        } else {
            out.looks_like = hits.iter().map(|(r, _)| full(r)).collect();
        }
    } else if let Some((name, _)) = icom {
        out.device_name = Some(format!("Icom {}", name.to_ascii_uppercase()));
    } else if let Some((m, _)) = match_rig_model(&port.product, &port.manufacturer) {
        out.model = Some(m);
    } else if !cable {
        // Only the chip. A one-port chip is in every other cable, so it says nothing; a two-port
        // one is rare enough to say whose radio it looks like, and no more than that.
        let two: Vec<&RadioId> = hits
            .iter()
            .filter(|(_, s)| s.ports != Ports::One)
            .map(|(r, _)| *r)
            .collect();
        out.looks_like = if two.len() > 2 {
            two.iter().map(|r| r.maker.to_string()).collect()
        } else {
            two.iter().map(|r| full(r)).collect()
        };
    }
    out.looks_like.dedup();

    // Which port of the pair: the driver's own words where they are proof, then Icom's letter, then
    // the chip's order.
    let order = |ports: Ports| hits.iter().any(|(_, s)| s.ports == ports);
    // An Icom, a radio or an interface that names itself says it another way: this order is only for
    // the radios that show nothing else.
    let keying = icom.is_none() && !cable && out.model.is_none() && order(Ports::CatThenKeying);
    out.cat = proven_side(port, cable)
        .or(icom.and_then(|(_, side)| side).map(|s| s == 'A'))
        .or(port
            .interface
            .filter(|_| keying || (named && order(Ports::CatThenOther)))
            .map(|i| i == 0));
    out.second_keys = keying && out.cat.is_some();
    out
}

/// The ports of one device have one of these in common. Icom's radios with two bridge chips have
/// two serial numbers that differ in the last letter.
fn device_key(port: &UsbPort) -> (u16, u16, String) {
    let serial = match icom_serial(&port.serial) {
        Some((_, Some(_))) => port
            .serial
            .split([' ', '_'])
            .filter(|w| !w.is_empty())
            .take(2) // the name and the number, without the letter
            .collect::<Vec<_>>()
            .join(" "),
        _ => port.serial.clone(),
    };
    (port.vid, port.pid, serial)
}

/// The devices these ports belong to, each with the numbers of its ports in `ports`: two ports of
/// one radio are one device. The first of the pair names the device for as long as Nexus must
/// remember an answer about it: its own serial number, or, for a device without one (a chip's
/// factory number is none), the port it stands on, so a twin on another port is not taken for it.
///
/// ⛔ The name holds the serial number. It stays on this computer: never in a log, a report, a
/// copied text or anything sent to another computer.
pub fn usb_devices(ports: &[UsbPort]) -> Vec<(String, Vec<usize>)> {
    let mut out: Vec<(String, Vec<usize>)> = Vec::new();
    for (i, port) in ports.iter().enumerate() {
        let key = device_key(port);
        let own = tempo_app::serial_port::PortIdentity {
            vid: key.0,
            serial: key.2.clone(),
            ..Default::default()
        };
        let own = own.serial_key().map(str::to_string);
        let of_it = match &own {
            Some(_) => out
                .iter()
                .position(|(_, of)| device_key(&ports[of[0]]) == key),
            // Without a number, the port after another port of the same kind is its second one.
            None => out.iter().rposition(|(_, of)| {
                let last = &ports[of[of.len() - 1]];
                device_key(last) == key
                    && last.interface.is_some()
                    && last.interface < port.interface
            }),
        };
        match of_it {
            Some(d) => out[d].1.push(i),
            None => {
                let which = own.unwrap_or_else(|| format!("at {}", port.port_name));
                out.push((format!("{:04X}:{:04X} {which}", key.0, key.1), vec![i]));
            }
        }
    }
    out
}

impl DetectedRig {
    /// Is this a radio, a radio's cable or a plain serial cable? Not one: a device that calls
    /// itself something else (a GPS receiver, a microcontroller board).
    pub fn may_be_a_radio(&self) -> bool {
        self.suggested_model.is_some()
            || self.device_name.is_some()
            || self.interface.is_some()
            || !self.looks_like.is_empty()
            || self.purpose_unknown
    }
}

/// What must not be in a copied text, as [`normalize`] writes it: the device's serial number, whole
/// and in its parts (of an Icom's, all but the model), and the operator's callsign, whole and
/// without what stands before or after a slash.
fn private_words(port: &UsbPort, callsign: &str) -> Vec<String> {
    let serial = port.serial.trim_matches([' ', '_']);
    let (number, shortest) = match icom_serial(serial) {
        Some((name, _)) => (serial.strip_prefix(name).unwrap_or(serial), 3),
        None => (serial, 4),
    };
    let parts = |text: &str| -> Vec<String> {
        text.split(|c: char| !c.is_alphanumeric())
            .map(normalize)
            .collect()
    };
    // A part of a callsign with a letter and a digit is a call or a prefix; P, M or QRP is not.
    let is_call = |w: &String| {
        w.contains(|c: char| c.is_ascii_digit()) && w.contains(|c: char| c.is_ascii_alphabetic())
    };
    let mut private = vec![normalize(number), normalize(callsign)];
    private.extend(parts(number).into_iter().filter(|w| w.len() >= shortest));
    private.extend(parts(callsign).into_iter().filter(is_call));
    private.retain(|w| w.len() >= 3);
    private
}

/// Longest name copied, in characters.
const COPIED_NAME_MAX: usize = 80;

/// A text the device wrote, fit to be copied: one line of plain characters, without the words that
/// hold something private or a port name. Too little is better than one private word.
fn copyable(text: &str, private: &[String]) -> String {
    let holds_private = |text: &str| {
        let text = normalize(text);
        private.iter().any(|p| text.contains(p.as_str()))
    };
    let names_a_port = |word: &str| {
        let word = word.to_ascii_uppercase();
        word.contains("TTY")
            || word.contains("CU.")
            || word
                .split("COM")
                .skip(1)
                .any(|rest| rest.starts_with(|c: char| c.is_ascii_digit()))
    };
    let plain: String = tempo_app::serial_port::normalized_product(text)
        .chars()
        .map(|c| match c {
            c if c.is_ascii_graphic() => c,
            _ => ' ',
        })
        .collect();
    let words: Vec<&str> = plain
        .split_whitespace()
        // A path can have spaces in it, so the text ends where one starts.
        .take_while(|w| !w.contains(['/', '\\']))
        .filter(|w| !holds_private(w) && !names_a_port(w))
        .collect();
    let kept = words.join(" ");
    if holds_private(&kept) {
        return String::new(); // spread over several words
    }
    kept.chars().take(COPIED_NAME_MAX).collect()
}

/// The USB facts of one port in one line, for the operator to copy: vendor and product number,
/// the maker and product text, the interface number and, for an Icom, the model part of its
/// serial number. Never the serial number itself, a port name (on macOS that is made from the
/// serial number, on Linux it is a path), a path or the operator's callsign, wherever the
/// device's own text has them.
pub fn usb_report(port: &UsbPort, callsign: &str) -> String {
    let private = private_words(port, callsign);
    let mut parts = vec![
        format!("USB {:04X}:{:04X}", port.vid, port.pid),
        copyable(&port.manufacturer, &private),
        copyable(&port.product, &private),
    ];
    if let Some(i) = port.interface {
        parts.push(format!("interface {i}"));
    }
    if let Some((name, side)) = icom_serial(&port.serial) {
        // Icom's are like IC-R8600 and IC-7300MK2: a longer one is not only a model.
        let name = copyable(name, &private);
        let short = |digits: &str| digits.len() <= 4;
        if (1..=10).contains(&name.len()) && name.split(|c: char| !c.is_ascii_digit()).all(short) {
            let side = side.map(|s| format!(" {s}")).unwrap_or_default();
            parts.push(format!(
                "serial number starts {}{side}",
                name.to_uppercase()
            ));
        }
    }
    parts.retain(|p| !p.is_empty());
    parts.join(" | ")
}

/// Product texts that name the bridge chip and nothing else.
const CHIP_WORDS: &[&str] = &[
    "UART",
    "CP210",
    "FT23",
    "FT223",
    "CH34",
    "CH910",
    "PL2303",
    "USB SERIAL",
    "USB-SERIAL",
    "USB2.0-SER",
    "USB-ENHANCED-SERIAL",
];

fn names_only_a_chip(port: &UsbPort) -> bool {
    let product = port.product.to_ascii_uppercase();
    usb_serial_chip(port.vid) != UsbSerialChip::Other
        && (product.trim().is_empty() || CHIP_WORDS.iter().any(|w| product.contains(w)))
}

/// What each enumerated USB port is, and which ports are one radio's. Pure, so the matching is
/// testable; the command layer supplies the live enumeration, and then the sound cards
/// ([`pair_sound_cards`]).
pub fn detect_rigs(ports: &[UsbPort], os: HostOs) -> Vec<DetectedRig> {
    let mut rigs: Vec<DetectedRig> = ports
        .iter()
        .map(|p| {
            let usb = shown(p, RADIOS);
            let interface = match_interface(p.vid, p.pid, &p.product, &p.manufacturer);
            let chip = usb_serial_chip(p.vid);
            DetectedRig {
                port_name: p.port_name.clone(),
                vid: p.vid,
                pid: p.pid,
                product: p.product.clone(),
                manufacturer: p.manufacturer.clone(),
                suggested_model: usb.model,
                suggested_model_name: usb.model.and_then(crate::rigmodels::rig_model_name),
                chip,
                driver: driver_hint(chip, os),
                suggested_audio: None,
                suggested_audio_out: None,
                sound_card: None,
                interface,
                civ_side: usb.cat,
                pair_port: None,
                second_keys: usb.second_keys,
                purpose_unknown: usb.model.is_none()
                    && usb.device_name.is_none()
                    && usb.looks_like.is_empty()
                    && interface.is_none()
                    && names_only_a_chip(p),
                device_name: usb.device_name,
                looks_like: usb.looks_like,
            }
        })
        .collect();
    // Join the two ports of one radio, only when there is exactly one of each. Two radios without
    // a serial number, or with the same one, cannot be told apart: each port then stands alone.
    let keys: Vec<_> = ports.iter().map(device_key).collect();
    for i in 0..rigs.len() {
        let Some(side) = rigs[i].civ_side else {
            continue;
        };
        let of = |want: bool| -> Vec<usize> {
            (0..rigs.len())
                .filter(|&j| keys[j] == keys[i] && rigs[j].civ_side == Some(want))
                .collect()
        };
        if let ([_], [other]) = (&of(side)[..], &of(!side)[..]) {
            rigs[i].pair_port = Some(rigs[*other].port_name.clone());
        }
    }
    rigs
}

/// Give each radio its own sound card, by where the two are plugged in.
///
/// A sound card's name says nothing about the radio it is in: two radios show the same one, and
/// so does a headset with the same chip. Handing "USB Audio" cards out by their order in a list
/// sent a radio's transmit audio into another one's card. So a card counts only when it is
///
/// * in the same USB device as the serial port, whatever it is called; or
/// * behind the same hub, as in most radios with a chip for each: the one card there that has a
///   radio's kind of name ([`is_radio_codec`]), when no other radio's or cable's port is on that
///   hub too; or
/// * where the system does not say where one of the two is, the one card that carries the name of
///   the one radio with that name.
///
/// Else, with one radio here and one card with a radio's name ([`only_card`]), that card is suggested
/// as [`SoundCard::Likely`]: an older radio on a CAT cable, with its sound in a box of its own.
///
/// Anything else is [`SoundCard::Missing`] or [`SoundCard::Unclear`], and nothing is suggested:
/// the operator picks from the list. `ports` are the places by port name
/// ([`crate::usbplace::port_places`]). The two directions are looked at one by one, because
/// Windows names them differently.
pub fn pair_sound_cards(
    rigs: &mut [DetectedRig],
    ports: &HashMap<String, UsbPlace>,
    input: &[PlacedDevice],
    output: &[PlacedDevice],
) {
    let found: Vec<_> = (0..rigs.len())
        .map(|i| {
            let of = |cards| own_card(i, rigs, ports, cards);
            match (of(input), of(output)) {
                (Ok(audio_in), Ok(audio_out)) => (SoundCard::Found, Some((audio_in, audio_out))),
                (Err(no_in), Err(no_out)) => match only_card(i, rigs, ports, input, output) {
                    Some(both) => (SoundCard::Likely, Some(both)),
                    None if no_in == no_out => (no_in, None),
                    None => (SoundCard::Unclear, None),
                },
                // Both or none: the operator who is told to choose finds both as they were.
                _ => (SoundCard::Unclear, None),
            }
        })
        .collect();
    for (rig, (word, both)) in rigs.iter_mut().zip(found) {
        rig.sound_card = Some(word);
        if let Some((audio_in, audio_out)) = both {
            rig.suggested_audio = Some(audio_in);
            rig.suggested_audio_out = Some(audio_out);
        }
    }
}

/// The names of the one card here with a radio's name, receive and transmit, when `rigs[i]` is the
/// only radio here. A card in another device than this radio is that device's.
fn only_card(
    i: usize,
    rigs: &[DetectedRig],
    ports: &HashMap<String, UsbPlace>,
    input: &[PlacedDevice],
    output: &[PlacedDevice],
) -> Option<(String, String)> {
    let rig = &rigs[i];
    let at = |r: &DetectedRig| ports.get(&r.port_name);
    let others = || {
        let of_this = |r: &DetectedRig| {
            r.port_name == rig.port_name
                || rig.pair_port.as_ref() == Some(&r.port_name)
                || (at(r).is_some() && at(r) == at(rig))
        };
        rigs.iter().filter(move |r| !of_this(r))
    };
    if !rig.may_be_a_radio() || others().any(|r| r.may_be_a_radio()) {
        return None;
    }
    let only = |cards: &[PlacedDevice]| {
        let mut named = cards.iter().filter(|c| has_a_radios_name(&c.device, rig));
        named.next().filter(|_| named.next().is_none()).cloned()
    };
    let (audio_in, audio_out) = (only(input)?, only(output)?);
    let one_card = audio_in.place == audio_out.place;
    let of_another = others().any(|r| at(r).is_some() && at(r) == audio_in.place.as_ref());
    (one_card && !of_another).then_some((audio_in.device.name, audio_out.device.name))
}

/// The name of the card of `rigs[i]` in one direction's list, or why there is none.
fn own_card(
    i: usize,
    rigs: &[DetectedRig],
    ports: &HashMap<String, UsbPlace>,
    cards: &[PlacedDevice],
) -> Result<String, SoundCard> {
    let rig = &rigs[i];
    let only = |found: Vec<&PlacedDevice>| match found[..] {
        [card] => Ok(card.device.name.clone()),
        _ => Err(SoundCard::Unclear),
    };
    let same_radio = |other: &DetectedRig| rig.pair_port.as_ref() == Some(&other.port_name);
    let named = |c: &PlacedDevice| names_the_radio(&rig.product, &c.device);
    let at = ports.get(&rig.port_name);
    if let Some(at) = at {
        let placed = |here: &dyn Fn(&UsbPlace) -> bool| -> Vec<&PlacedDevice> {
            let is_here = |c: &&PlacedDevice| c.place.as_ref().is_some_and(here);
            cards.iter().filter(is_here).collect()
        };
        let own = placed(&|p| p == at);
        if !own.is_empty() {
            return only(own);
        }
        let mut beside = placed(&|p| p.same_hub(at));
        if !beside.is_empty() {
            let of_another = |other: &DetectedRig| {
                let place = ports.get(&other.port_name);
                !same_radio(other) && place.is_some_and(|p| p.same_hub(at) && p != at)
            };
            if rigs.iter().any(of_another) {
                return Err(SoundCard::Unclear);
            }
            beside.retain(|c| is_radio_codec(&c.device.label) || named(c));
            return only(beside);
        }
    }
    // Where one of the two is, is not known: only a name of the radio's own is left.
    let unplaced = |c: &&PlacedDevice| at.is_none() || c.place.is_none();
    let of_its_name: Vec<_> = cards.iter().filter(unplaced).filter(|c| named(c)).collect();
    if !of_its_name.is_empty() {
        let twin =
            |(j, r): (usize, &DetectedRig)| j != i && r.product == rig.product && !same_radio(r);
        return if rigs.iter().enumerate().any(twin) {
            Err(SoundCard::Unclear)
        } else {
            only(of_its_name)
        };
    }
    let may_be = |c: &PlacedDevice| is_radio_codec(&c.device.label);
    if cards.iter().filter(unplaced).any(may_be) {
        return Err(SoundCard::Unclear);
    }
    Err(SoundCard::Missing)
}

/// Does the sound card carry the radio's product name? Label AND name: on Linux the ALSA card id
/// is often made from the USB product string ("plughw:CARD=FTDX10,DEV=0").
fn names_the_radio(product: &str, card: &AudioDevice) -> bool {
    let product = normalize(product);
    !product.is_empty() && normalize(&format!("{} {}", card.label, card.name)).contains(&product)
}

/// A name that says radio by itself, wherever the card is plugged in: the one of most radios, of a
/// SignaLink and of most RIGblasters, or a box's own. "USB PnP Sound Device" is a Digirig's and any
/// cheap headset's, so it counts only for a cable that says it is a Digirig.
fn has_a_radios_name(card: &AudioDevice, rig: &DetectedRig) -> bool {
    let label = normalize(&card.label); // "USB AUDIO  CODEC" is written with two spaces too
    let digirig = (rig.interface).is_some_and(|cable| cable.name.starts_with("Digirig"));
    ["USBAUDIOCODEC", "USBCODEC", "SIGNALINK", "DIGIRIG"]
        .iter()
        .any(|name| label.contains(name))
        || (digirig && label.contains("USBPNPSOUND"))
}

/// Is this the kind of name a radio's or a radio cable's sound card has? "USB AUDIO CODEC" is the
/// near-universal one of a radio, "USB PnP Sound Device" and "USB Audio Device" are the cables'.
/// Headsets and docks have such names too, so it counts only beside the radio's port. The sound of a
/// board or a dock can itself be on USB ("Realtek USB Audio"), and is never a radio's. Each pattern
/// is short enough to be left of a name that a system cut off.
fn is_radio_codec(label: &str) -> bool {
    let label = label.to_ascii_uppercase();
    !label.contains("REALTEK")
        && ["USB AUDIO", "USB CODEC", "USB PNP"]
            .iter()
            .any(|kind| label.contains(kind))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ports::UsbPort;

    #[test]
    fn chip_id_from_vendor() {
        assert_eq!(usb_serial_chip(0x10C4), UsbSerialChip::Cp210x);
        assert_eq!(usb_serial_chip(0x0403), UsbSerialChip::Ftdi);
        assert_eq!(usb_serial_chip(0x1A86), UsbSerialChip::Ch340);
        assert_eq!(usb_serial_chip(0x067B), UsbSerialChip::Prolific);
        assert_eq!(usb_serial_chip(0x1234), UsbSerialChip::Other);
    }

    #[test]
    fn driver_hint_os_aware() {
        // Windows needs a download; *nix/mac bundle CP210x.
        let w = driver_hint(UsbSerialChip::Cp210x, HostOs::Windows).unwrap();
        assert!(!w.bundled && w.url.contains("silabs"));
        assert!(
            driver_hint(UsbSerialChip::Cp210x, HostOs::Linux)
                .unwrap()
                .bundled
        );
        assert!(
            driver_hint(UsbSerialChip::Ftdi, HostOs::MacOs)
                .unwrap()
                .bundled
        );
        // A native CDC device needs nothing.
        assert_eq!(driver_hint(UsbSerialChip::Other, HostOs::Windows), None);
    }

    #[test]
    fn matches_native_usb_rig_from_product_string() {
        assert_eq!(
            match_rig_model("IC-705", "Icom Inc."),
            Some((3085, "Icom IC-705"))
        );
        assert_eq!(match_rig_model("IC-7300", ""), Some((3073, "Icom IC-7300")));
        // Case / spacing / dash insensitive.
        assert_eq!(
            match_rig_model("ft991a", "Yaesu").map(|(m, _)| m),
            Some(1035)
        );
        assert_eq!(
            match_rig_model("TS-590SG", "Kenwood").map(|(m, _)| m),
            Some(2037)
        );
        // A LETTER may extend a model token. Catalog names are often the shorter spelling of
        // a family, so a descriptor that adds a trailing letter must still resolve — here on
        // an entry that has no longer sibling in the catalog to absorb it.
        assert_eq!(
            match_rig_model("IC-910H", "Icom Inc.").map(|(m, _)| m),
            Some(3044)
        );
        // A DIGIT may not. The IC-9100 is a different radio and is not in the corpus at all,
        // so the honest answer is "I don't know" — see
        // `no_verified_tier_name_claims_a_device_that_is_not_that_radio`.
        assert_eq!(match_rig_model("IC-9100", "Icom Inc."), None);
    }

    #[test]
    fn longest_token_wins_for_overlapping_models() {
        // "K3S" must beat "K3" (Elecraft) — the longer, more specific token.
        assert_eq!(
            match_rig_model("Elecraft K3S", "").map(|(m, _)| m),
            Some(2043)
        );
    }

    #[test]
    fn generic_bridge_product_is_no_rig_match() {
        // A generic CP210x descriptor identifies the chip, not the rig.
        assert_eq!(
            match_rig_model("CP2102 USB to UART Bridge Controller", "Silicon Labs"),
            None
        );
        assert_eq!(match_rig_model("USB-Serial Controller", "Prolific"), None);
        assert_eq!(match_rig_model("", ""), None);
    }

    /// ⚠️ A CATALOG ENTRY IS ALSO AUTO-DETECT CORPUS. Adding the SDR-console profiles put
    /// their names into `model_tokens`, which is matched against the tokens of
    /// `manufacturer + product` — so `LITE`, `SDR`, `HPSDR`, `ANAN`, `APACHE`, `HERMES` and
    /// `FLEX` became live claims about USB hardware. Measured on the shipped build: a
    /// **Digirig Lite** (a cable this crate already recognises by name, `match_interface`)
    /// came back as model 2054 "Thetis", and an SDRplay RSPdx as 2056 "SDR Console".
    ///
    /// That is not one wrong label. `detect_rigs` feeds `suggested_model` straight into the
    /// Rig Model field, and `port_prober::candidates_from` treats a name match as the
    /// "exact, trusted" candidate and DISCARDS the operator's configured model — so an
    /// IC-7300 behind a Digirig Lite would sweep every baud as a Thetis.
    ///
    /// None of these profiles is a USB device at all: the program IS the rig, reached over
    /// TCP or a virtual COM pair. They are excluded from the corpus by
    /// [`crate::rigmodels::is_software_cat_profile`] — the names stay as written, because the
    /// names are what an HL2 owner reads in the dropdown.
    #[test]
    fn a_software_cat_profile_is_never_matched_from_a_usb_descriptor() {
        // The three measured false positives.
        assert_eq!(
            match_rig_model("Digirig Lite", "Digirig"),
            None,
            "a Digirig Lite is a cable, not a Thetis"
        );
        assert_eq!(match_rig_model("SDRplay RSPdx", "SDRplay Ltd"), None);
        assert_eq!(match_rig_model("RS-HFIQ SDR", ""), None);
        // The tokens each new name contributed, one product string apiece.
        for (product, maker) in [
            ("ANAN-7000DLE", "Apache Labs"),
            ("Hermes Lite 2", "Hermes"),
            ("HPSDR interface", ""),
            ("FLEX control cable", ""),
        ] {
            assert_eq!(
                match_rig_model(product, maker),
                None,
                "{maker} {product} must not resolve to an SDR-program profile"
            );
        }
        // The corpus still does its job for the radios that DO name themselves on USB.
        assert_eq!(
            match_rig_model("IC-705", "Icom Inc.").map(|(m, _)| m),
            Some(3085)
        );
        assert_eq!(
            match_rig_model("FTDX10", "Yaesu").map(|(m, _)| m),
            Some(1042)
        );
    }

    /// USB identities that are **not** any radio in the verified corpus, so no catalog name
    /// may ever claim one. Three kinds, and all three have bitten:
    ///
    /// 1. **Cables and interfaces** this crate itself recognises as not-a-radio
    ///    ([`match_interface`]) — a Digirig Lite came back as a Thetis.
    /// 2. **SDR hardware and bare bridge chips** — an SDRplay RSPdx came back as SDR Console.
    /// 3. **Real transceivers that live OUTSIDE the corpus** (extended tier). Here a wrong
    ///    model is worse than none: `detect_rigs` writes `suggested_model` into the Rig Model
    ///    field, and `port_prober::candidates_from` takes a name match as its "exact, trusted"
    ///    candidate and DROPS the operator's configured model. An IC-9100 that names itself
    ///    correctly on USB resolved to `(3044, "Icom IC-910")` — a different radio — because
    ///    the token `IC910` was a substring of `IC9100`.
    const NOT_A_CORPUS_RADIO: &[(&str, &str)] = &[
        // (1) cables
        ("Digirig Lite", "Digirig"),
        ("Digirig Mobile", "Digirig"),
        ("RIGblaster Advantage", "West Mountain Radio"),
        // (2) SDR hardware, SDR programs' own names, bare bridge chips
        ("SDRplay RSPdx", "SDRplay Ltd"),
        ("RS-HFIQ SDR", ""),
        ("ANAN-7000DLE", "Apache Labs"),
        ("Hermes Lite 2", "Hermes"),
        ("HPSDR interface", ""),
        ("FLEX control cable", ""),
        ("SDR Console", ""),
        ("CP2102 USB to UART Bridge Controller", "Silicon Labs"),
        ("USB-Serial Controller", "Prolific"),
        // (3) real rigs, extended tier — the corpus must say "I don't know", never a neighbour
        ("IC-9100", "Icom Inc."),
        ("TX-500", "Lab599"),
        ("Discovery TX-500", "Lab599"),
    ];

    /// Every catalog name in `catalog` that claims one of [`NOT_A_CORPUS_RADIO`], as
    /// `"<maker> <product> → (model, name)"`. Empty is the property holding.
    fn corpus_false_positives(catalog: &[(u32, &'static str)]) -> Vec<String> {
        NOT_A_CORPUS_RADIO
            .iter()
            .filter_map(|(product, maker)| {
                match_rig_model_in(product, maker, catalog)
                    .map(|(m, n)| format!("{maker:?} {product:?} → ({m}, {n:?})"))
            })
            .collect()
    }

    /// ⭐ THE PROPERTY, not a list of product strings. D1 and D2 each asserted the specific
    /// names that had already gone wrong; neither could see the NEXT one. Nothing in the types
    /// couples [`crate::rigmodels::is_software_cat_profile`] to the catalog it filters, and the
    /// commit that introduced D2 says how the bug arrives: **a tier move**. Promote one entry
    /// out of `extended_rig_models`, or add a fifth SDR-program profile and forget the
    /// exclusion, and `LITE`/`SDR`/`CONSOLE` re-enter the corpus with the suite still green.
    ///
    /// So this runs the real matcher over the real catalog AND over a poisoned one, and
    /// requires the poisoned run to FAIL. What it pins is: no verified-tier name may claim a
    /// USB identity that is not that radio.
    #[test]
    fn no_verified_tier_name_claims_a_device_that_is_not_that_radio() {
        assert_eq!(
            corpus_false_positives(&rig_models()),
            Vec::<String>::new(),
            "the shipped catalog"
        );

        // TEETH — both shapes the D2 commit names, each as a synthetic catalog entry that
        // `is_software_cat_profile` has never heard of. Verified by hand too: pasting either
        // line into `rig_models()` reds the assertion above.
        for (offender, victim, expect) in [
            // (a) A TIER MOVE. 2040 was promoted out of `extended_rig_models` in the very
            //     commit that broke this; here 2049 makes the same move.
            (
                (2049, "Malachite DSP SDR"),
                ("SDRplay RSPdx", "SDRplay Ltd"),
                "the bare token SDR walks straight back into the corpus",
            ),
            // (b) A FIFTH SDR-PROGRAM PROFILE added without the exclusion.
            (
                (2058, "SparkSDR (Hermes Lite 2 / ANAN)"),
                ("Hermes Lite 2", "Hermes"),
                "a program's hardware list is not a claim about USB devices",
            ),
        ] {
            let mut poisoned = rig_models();
            poisoned.push(offender);
            assert!(
                !corpus_false_positives(&poisoned).is_empty(),
                "a guard that cannot red on {offender:?} is not a guard"
            );
            assert_eq!(
                match_rig_model_in(victim.0, victim.1, &poisoned).map(|(m, _)| m),
                Some(offender.0),
                "{expect}"
            );
        }
    }

    /// The other half of the same property, and the reason the fix could not simply be
    /// "match less": every corpus entry that contributes a token must still resolve its OWN
    /// catalog name. Read this beside the guard above — one says "claim nothing you are not",
    /// the other says "and still claim yourself".
    ///
    /// (Entries whose every token is shorter than 3 characters — Elecraft K3, K4 — contribute
    /// nothing to the corpus by design, so they are skipped rather than asserted.)
    #[test]
    fn every_corpus_entry_still_matches_its_own_name() {
        for (model, name) in rig_models() {
            if model <= 4 || crate::rigmodels::is_software_cat_profile(model) {
                continue;
            }
            if model_tokens(name).is_empty() {
                continue;
            }
            assert_eq!(
                match_rig_model(name, "").map(|(m, _)| m),
                Some(model),
                "{name} ({model}) must still match its own name"
            );
        }
    }

    /// ⭐ THE GUARD THAT NEEDS NO HAND-MAINTAINED LIST, and the one that would have caught the
    /// IC-9100 on the day the entry was added: **run every EXTENDED-tier name through the
    /// corpus.** Those radios are real and are not in the corpus, so the only honest answers
    /// are "that model" or "I don't know" — never a NEIGHBOUR. `port_prober::candidates_from`
    /// treats a name match as exact and trusted, so a neighbour here is a rig swept at another
    /// rig's bauds with the operator's own model discarded.
    ///
    /// It is derived entirely from the catalog, so it grows with the catalog: add an extended
    /// entry whose name a corpus token claims, and this reds without anyone remembering to
    /// list a product string.
    ///
    /// **One exception, and it is not a matching bug.** `Yaesu FT-1000MP Mark-V` (1004)
    /// CONTAINS the whole name of `Yaesu FT-1000MP` (1024) as its own leading words — no
    /// boundary rule can separate them, only whole-string coverage scoring, which is a
    /// redesign this does not need: the Mark-V's CAT is an RS-232 port, so that string does
    /// not arrive here from a USB descriptor. Listed, not hidden — a future coverage-scoring
    /// matcher retires the entry rather than inheriting a silent exception.
    #[test]
    fn no_extended_tier_rig_resolves_to_a_different_rig() {
        const CONTAINED_BY_NAME: &[u32] = &[1004]; // FT-1000MP Mark-V ⊃ FT-1000MP
        let verified: std::collections::HashSet<u32> =
            rig_models().iter().map(|(m, _)| *m).collect();
        let mut wrong: Vec<String> = Vec::new();
        for (model, name) in crate::rigmodels::all_rig_models() {
            if verified.contains(&model) || CONTAINED_BY_NAME.contains(&model) {
                continue;
            }
            if let Some((m, n)) = match_rig_model(name, "") {
                if m != model {
                    wrong.push(format!("{name:?} ({model}) → ({m}, {n:?})"));
                }
            }
        }
        assert_eq!(wrong, Vec::<String>::new());
    }

    /// The second consumer, and the more damaging one: a name match here REPLACES the
    /// operator's configured `fallback_model` with a "trusted" one. An IC-7300 wired through
    /// a Digirig Lite must still be probed as an IC-7300.
    #[test]
    fn a_digirig_lite_does_not_hijack_the_configured_model_in_the_port_sweep() {
        let ports = [port("COM7", 0x10C4, "Digirig Lite", "Digirig")];
        let cands = crate::port_prober::candidates_from(&ports, 3073, &[]);
        assert_eq!(cands.len(), 1, "one port, one candidate: {cands:?}");
        assert_eq!(cands[0].model, 3073, "the operator's own model: {cands:?}");
        assert!(
            !cands[0].seeded,
            "still the trusted-model branch: {cands:?}"
        );
    }

    fn port(name: &str, vid: u16, product: &str, maker: &str) -> UsbPort {
        UsbPort {
            port_name: name.into(),
            vid,
            pid: 0xEA60,
            product: product.into(),
            manufacturer: maker.into(),
            ..Default::default()
        }
    }

    /// ⚠️ THE TRAP THIS TABLE EXISTS TO AVOID. A stock Digirig is a Silicon Labs CP2102,
    /// `10C4:EA60` — the SAME VID/PID as an FTDX10, an FT-710 and several Xiegu radios. If
    /// `match_interface` ever keys off the numbers, a working FTDX10 gets labelled an interface
    /// cable and pre-filled with the wrong PTT method. Not recognising a device is a mild
    /// inconvenience; mislabelling a radio is a TX-path misconfiguration.
    #[test]
    fn a_bare_bridge_chip_is_never_claimed_as_an_interface() {
        // Same VID/PID as a Digirig, but the product string names a chip, not a cable.
        assert_eq!(
            match_interface(
                0x10C4,
                0xEA60,
                "CP2102 USB to UART Bridge Controller",
                "Silicon Labs"
            ),
            None
        );
        // Same VID/PID again, but this time it IS a radio.
        assert_eq!(
            match_interface(0x10C4, 0xEA60, "FTDX10", "Yaesu"),
            None,
            "a radio on the shared CP2102 id must never be called an interface"
        );
        assert_eq!(
            match_interface(0x0403, 0x6001, "FT232R USB UART", "FTDI"),
            None
        );
    }

    #[test]
    fn known_interfaces_are_matched_by_name_and_carry_no_rig_model() {
        let d = match_interface(0x10C4, 0xEA60, "Digirig Mobile", "Digirig")
            .expect("a device that names itself Digirig is recognisable");
        assert_eq!(d.name, "Digirig Mobile");
        assert_eq!(d.ptt_method, "rts");
        assert_eq!(
            d.shares_cat_port,
            Some(true),
            "the defining Digirig Mobile wiring: one cable for CAT and keying"
        );

        // Lite keys via CM108 HID, which Nexus does not implement. It must NOT claim a serial
        // wiring that would never key — `None` means "ask", and the note says why.
        let lite = match_interface(0x10C4, 0xEA60, "Digirig Lite", "Digirig").unwrap();
        assert_eq!(lite.shares_cat_port, None);
        assert!(lite.note.contains("CM108"));

        let rb = match_interface(
            0x0403,
            0x6001,
            "RIGblaster Advantage",
            "West Mountain Radio",
        )
        .expect("RIGblaster is recognisable by name");
        assert_eq!(rb.ptt_method, "rts");
        assert_eq!(
            rb.shares_cat_port, None,
            "the RIGblaster family spans PTT-only and CAT+PTT boxes — ask, do not guess"
        );
    }

    /// Digirig's codec matched NEITHER prior pattern, so Detect paired no audio at all and the
    /// operator had to guess which device was the radio.
    #[test]
    fn a_radios_or_a_cables_sound_card_is_told_by_its_kind_of_name() {
        for name in [
            "USB PnP Sound Device", // Digirig on Windows
            "USB Audio Device",     // several cables, and ALSA for the same hardware
            "USB Audio CODEC",      // built-in rig codecs, most RigBlasters
            "USB Audio CODEC #2",   // the duplicate-name disambiguator
        ] {
            assert!(
                is_radio_codec(name),
                "{name} should be recognised as rig audio"
            );
        }
        // Never the computer's own hardware: a radio would then transmit through the speakers.
        for name in [
            "Realtek High Definition Audio",
            "Microphone Array (Intel Smart Sound)",
            "Speakers (Realtek)",
            "Speakers (Realtek USB Audio)", // a board's own sound, on USB inside the computer
            "HDMI Output",
        ] {
            assert!(!is_radio_codec(name), "{name} is not rig audio");
        }
    }

    #[test]
    fn detect_native_usb_rig_full_resolution() {
        // An IC-705 (native USB, Silicon Labs bridge).
        let ports = vec![port("COM5", 0x10C4, "IC-705", "Icom Inc.")];
        let got = detect_rigs(&ports, HostOs::Windows);
        assert_eq!(got.len(), 1);
        let r = &got[0];
        assert_eq!(r.suggested_model, Some(3085));
        assert_eq!(r.suggested_model_name, Some("Icom IC-705"));
        assert_eq!(r.chip, UsbSerialChip::Cp210x);
        // Windows → CP210x driver hint present.
        assert!(r.driver.as_ref().is_some_and(|d| !d.bundled));
    }

    #[test]
    fn detect_generic_bridge_gives_driver_only() {
        // A CH340-cabled rig that reports only the chip → no model, but a driver hint
        // and (on Linux) bundled.
        let ports = vec![port("/dev/ttyUSB0", 0x1A86, "USB Serial", "wch.cn")];
        let got = detect_rigs(&ports, HostOs::Linux);
        assert_eq!(got[0].suggested_model, None);
        assert_eq!(got[0].chip, UsbSerialChip::Ch340);
        assert!(got[0].driver.as_ref().is_some_and(|d| d.bundled)); // Linux ships CH340
    }

    /// The IC-7610 pair: both rows resolve to the same model, so the A/B discriminator in
    /// the friendly name is the ONLY thing that breaks the operator's coin flip. It must
    /// survive both driver namings — and stay `None` for everything else, because a wrong
    /// `Some` steers the operator away from the working port.
    #[test]
    fn civ_side_is_read_from_the_dual_uart_friendly_names() {
        // Icom's own driver naming.
        assert_eq!(civ_port_side("IC-7610 Serial Port A (CI-V)"), Some(true));
        assert_eq!(civ_port_side("IC-7610 Serial Port B"), Some(false));
        // Stock Silicon Labs CP2105 naming.
        assert_eq!(
            civ_port_side("CP2105 Dual USB to UART Bridge: Enhanced COM Port"),
            Some(true)
        );
        assert_eq!(
            civ_port_side("CP2105 Dual USB to UART Bridge: Standard COM Port"),
            Some(false)
        );
        // Single-port rigs and generic bridges carry no signal — no guess.
        assert_eq!(civ_port_side("IC-705"), None);
        assert_eq!(civ_port_side("CP2102 USB to UART Bridge Controller"), None);
        assert_eq!(civ_port_side(""), None);
    }

    /// ⭐ FAILING-FIRST. A dual-interface radio must produce exactly ONE "use this one" row.
    /// The `ENHANCED` catch-all was written for the CP2105, where "Enhanced COM Port" names
    /// one of the pair — but on the WCH CH342 the X6100/X6200 use, "Enhanced" is part of the
    /// PRODUCT NAME and appears on BOTH interfaces, so both rows came back `Some(true)` and
    /// the operator was told to use either. Half of that advice is the dead port.
    ///
    /// The Icom pairs are the POSITIVE CONTROL: this is the logic they were built for, and
    /// they must still resolve one CI-V side and one dead twin.
    #[test]
    fn each_dual_interface_pair_names_exactly_one_civ_port() {
        for (a_side, b_side) in [
            // WCH CH342 — the Xiegu X6100/X6200 built-in USB. The suffix convention is
            // INVERTED against Icom's: CAT answers on -B.
            ("USB-Enhanced-SERIAL-A CH342", "USB-Enhanced-SERIAL-B CH342"),
            // Icom's own driver naming (A = CI-V).
            ("IC-7610 Serial Port B", "IC-7610 Serial Port A (CI-V)"),
            // Stock Silicon Labs CP2105 naming (Enhanced = CI-V).
            (
                "CP2105 Dual USB to UART Bridge: Standard COM Port",
                "CP2105 Dual USB to UART Bridge: Enhanced COM Port",
            ),
        ] {
            let sides = [civ_port_side(a_side), civ_port_side(b_side)];
            assert_eq!(
                sides.iter().filter(|s| **s == Some(true)).count(),
                1,
                "exactly one of {a_side:?} / {b_side:?} may be badged the CI-V port: {sides:?}"
            );
            assert_eq!(
                sides.iter().filter(|s| **s == Some(false)).count(),
                1,
                "and exactly one is the dead twin: {sides:?}"
            );
        }
    }

    /// The CH342 pair is still ONE radio: both rows must stay `civ_side`-tagged, and the
    /// SERIAL-B row is the one badged "use this one".
    #[test]
    fn a_ch342_pair_is_one_radio_with_one_recommended_port() {
        let ports = vec![
            port("COM6", 0x1A86, "USB-Enhanced-SERIAL-A CH342", "wch.cn"),
            port("COM7", 0x1A86, "USB-Enhanced-SERIAL-B CH342", "wch.cn"),
        ];
        let rigs = detect_rigs(&ports, HostOs::Windows);
        assert_eq!(rigs.len(), 2);
        assert_eq!(rigs[0].civ_side, Some(false), "SERIAL-A is the dead twin");
        assert_eq!(rigs[1].civ_side, Some(true), "CAT answers on SERIAL-B");
    }

    #[test]
    fn detect_carries_the_civ_side_for_a_dual_port_icom() {
        let ports = vec![
            port("COM4", 0x10C4, "IC-7610 Serial Port B", "Icom Inc."),
            port("COM3", 0x10C4, "IC-7610 Serial Port A (CI-V)", "Icom Inc."),
        ];
        let got = detect_rigs(&ports, HostOs::Windows);
        assert_eq!(got.len(), 2);
        // Both identify as the same rig — WITHOUT civ_side these rows are identical.
        assert_eq!(got[0].suggested_model, Some(3078));
        assert_eq!(got[1].suggested_model, Some(3078));
        assert_eq!(got[0].civ_side, Some(false));
        assert_eq!(got[1].civ_side, Some(true));
    }
}

#[cfg(test)]
mod radio_table_tests {
    use super::*;
    use crate::radio_ids::CatId;

    fn at(vid: u16, pid: u16, product: &str, serial: &str) -> UsbPort {
        UsbPort {
            port_name: "COM5".into(),
            vid,
            pid,
            product: product.into(),
            serial: serial.into(),
            interface: Some(0),
            ..Default::default()
        }
    }

    #[test]
    fn an_icom_name_is_read_only_from_icoms_own_pattern() {
        assert_eq!(icom_serial("IC-7300 02012345"), Some(("IC-7300", None)));
        assert_eq!(icom_serial("IC-7300_02012345"), Some(("IC-7300", None)));
        assert_eq!(
            icom_serial("IC-9700_13001234_B"),
            Some(("IC-9700", Some('B')))
        );
        assert_eq!(icom_serial("ic-r8600 1a"), Some(("ic-r8600", None)));
        for no in [
            "",
            "IC",
            "IC-",
            "IC-7300",
            "IC-ABC 123",
            "0001",
            "FT891AB2",
            "TS-590 123",
            "é-1 2",
            "MIC-7300 1",
            "IC-73.0 1",
        ] {
            assert_eq!(icom_serial(no), None, "{no:?}");
        }
    }

    /// An Icom Nexus has no row for is called what it calls itself, and gets no model.
    #[test]
    fn an_icom_without_a_row_is_named_and_gets_no_model() {
        let got = shown(&at(0x10C4, 0xEA60, "CP2102", "IC-R8600 02001234"), RADIOS);
        assert_eq!(got.device_name.as_deref(), Some("Icom IC-R8600"));
        assert_eq!(got.model, None);
    }

    /// A port is called CAT or keying only where the words or the order prove it for that chip.
    /// Elsewhere the same word can stand on the port that keys the transmitter.
    #[test]
    fn a_port_is_never_called_cat_on_a_guess() {
        let role = |pid_of: (u16, u16), product: &str, serial: &str, i: Option<u8>| {
            let mut p = at(pid_of.0, pid_of.1, product, serial);
            p.interface = i;
            let got = shown(&p, RADIOS);
            (got.cat, got.second_keys)
        };
        let (one, two) = ((0x10C4, 0xEA60), (0x10C4, 0xEA70));
        let none = (None, false);
        let enhanced = "CP210x USB to UART Bridge: Enhanced COM Port";
        let standard = "CP210x USB to UART Bridge: Standard COM Port";
        for i in [None, Some(0), Some(1)] {
            for chip in [one, (0x0403, 0x6010), (0x1A86, 0x55D2), (0x0C26, 0x0036)] {
                assert_eq!(role(chip, enhanced, "0001", i), none, "{chip:04X?} {i:?}");
                assert_eq!(role(chip, standard, "0001", i), none, "{chip:04X?} {i:?}");
            }
            // An interface that names itself: how it is wired is its owner's.
            for named in ["RIGblaster", "RIGblaster: Enhanced COM Port"] {
                assert_eq!(role(two, named, "0001", i), none, "{named} {i:?}");
            }
        }
        // Anybody's port can be called A or B, and a four-port chip has a B that says nothing.
        assert_eq!(role((0x0403, 0x6010), "USB Serial Port A", "", None), none);
        assert_eq!(role((0x0403, 0x6010), "USB Serial Port B", "", None), none);
        assert_eq!(
            role((0x1A86, 0x55D5), "USB-Enhanced-SERIAL-B CH344", "", None),
            none
        );
        // An Icom's own letter, whatever the chip's driver calls the port.
        assert_eq!(
            role(one, enhanced, "IC-7610 13001234 B", None),
            (Some(false), false)
        );
        // The controls: where the words and the order do prove it.
        assert_eq!(role(two, enhanced, "0001", None), (Some(true), true));
        assert_eq!(role(two, standard, "0001", None), (Some(false), true));
        assert_eq!(role(two, "CP2105", "0001", Some(1)), (Some(false), true));
        let icom = "IC-7610 Serial Port A (CI-V)";
        assert_eq!(role(one, icom, "", None), (Some(true), false));
        assert_eq!(
            role((0x1A86, 0x55D2), "USB-Enhanced-SERIAL-B CH342", "", None),
            (Some(true), false)
        );
    }

    /// The rules, over a table made to break them: a bare chip, an assumed name and two radios
    /// that show the same never give a model.
    #[test]
    fn a_poisoned_table_still_names_no_model_it_cannot_prove() {
        const BARE: &[UsbSign] = &[UsbSign {
            vid: 0x10C4,
            pid: 0xEA60,
            product: "",
            serial: "",
            ports: Ports::One,
            sure: Sure::Maker,
            source: "test",
        }];
        const GUESSED: &[UsbSign] = &[UsbSign {
            product: "MYSTERY",
            sure: Sure::Assumed,
            ..BARE[0]
        }];
        const SAME: &[UsbSign] = &[UsbSign {
            product: "TWIN",
            ..BARE[0]
        }];
        const fn row(model: &'static str, hamlib: u32, usb: &'static [UsbSign]) -> RadioId {
            RadioId {
                maker: "Maker",
                model,
                hamlib,
                usb,
                no_usb: "",
                sound: "",
                cat: CatId::None,
                cat_source: "",
            }
        }
        let table = [
            row("Bare", 1042, BARE),
            row("Guessed", 1035, GUESSED),
            row("One", 3073, SAME),
            row("Two", 3085, SAME),
        ];
        for product in ["CP2102 USB to UART Bridge Controller", "Mystery", ""] {
            let got = shown(&at(0x10C4, 0xEA60, product, "0001"), &table);
            assert_eq!(got.model, None, "{product:?}");
            assert_eq!(got.device_name, None, "{product:?}");
            assert!(
                got.looks_like.is_empty(),
                "{product:?} {:?}",
                got.looks_like
            );
        }
        let twin = shown(&at(0x10C4, 0xEA60, "Twin", "0001"), &table);
        assert_eq!(twin.model, None);
        assert_eq!(twin.looks_like, ["Maker One", "Maker Two"]);
        // The control: the same rule does name a radio that shows a name of its own.
        let one = shown(&at(0x10C4, 0xEA60, "Twin", "0001"), &table[..3]);
        assert_eq!(one.model, Some(3073));
    }
}

#[cfg(test)]
mod qrplabs_descriptor_tests {
    use super::*;

    /// QRP Labs kits are NATIVE-USB: they enumerate themselves rather than hiding behind a
    /// CP2102/CH340 bridge, so Detect should name them from the descriptor and they should never
    /// need the `COMMON_CAT_MODELS` seeded sweep — which is just as well, because neither is in
    /// it. This pins that assumption, because if it is wrong the operator gets the worst case:
    /// Detect finds nothing AND Auto-test cannot find them either.
    ///
    /// The exact product strings vary by firmware revision, so several plausible spellings are
    /// checked rather than one. `QRP` is in `MAKER_WORDS`, so the match has to come from the
    /// model token (`QDX` / `QMX` / `QCX`), not the maker.
    #[test]
    fn a_qrp_labs_kit_is_identified_from_its_usb_descriptor() {
        for product in ["QDX", "QDX Transceiver", "QDX-Mini"] {
            assert_eq!(
                match_rig_model(product, "QRP Labs").map(|(m, _)| m),
                Some(2052),
                "QDX descriptor {product:?} must resolve to the QCX/QDX backend"
            );
        }
        for product in ["QMX", "QMX Transceiver", "QMX+"] {
            assert_eq!(
                match_rig_model(product, "QRP Labs").map(|(m, _)| m),
                Some(2057),
                "QMX descriptor {product:?} must resolve to the QMX backend"
            );
        }
    }

    /// The maker alone must NOT be enough. A future QRP Labs product Nexus has no entry for
    /// should come back unidentified rather than being prefilled as a QDX — a wrong model
    /// opens cleanly and then answers nothing, which is the hardest failure to diagnose.
    #[test]
    fn the_maker_name_alone_identifies_nothing() {
        assert_eq!(match_rig_model("Transceiver", "QRP Labs"), None);
        assert_eq!(match_rig_model("", "QRP Labs"), None);
    }
}
