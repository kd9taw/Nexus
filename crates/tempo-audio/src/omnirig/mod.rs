//! OmniRig (VE3NEA) as a CAT backend — a **local rigctld-protocol shim over COM**.
//!
//! OmniRig is the Windows COM rig-control server most of the Windows contest/logging
//! ecosystem standardises on: the operator configures the radio ONCE inside OmniRig (rig
//! type, COM port, baud, polling), and every client program drives it through the same
//! server instead of fighting for the serial port.
//!
//! **The shape, and why it is this shape.** Nexus's whole CAT stack — [`crate::rig::Rig`],
//! `probe_cat`, the dual-radio monitors, the handoff, every transmit path — speaks the
//! rigctld TEXT protocol to `127.0.0.1:<port>` and does not care what serves it. So OmniRig
//! is not a new transport: it is a second thing that can LISTEN on a radio's rigctld port,
//! exactly like the native CI-V daemon ([`crate::civ::broker::CivDaemon`]). The protocol
//! itself is NOT re-implemented here — [`OmniBackend`] implements
//! [`crate::rigctld_server::RigBackend`] and every byte on the wire is produced by
//! [`crate::rigctld_server::handle_command`], the same encoder every other backend uses. A
//! second encoder could drift from the first; this one cannot.
//!
//! **The COM boundary is a trait.** [`OmniRigClient`] is the whole of it — get/set
//! frequency, mode, PTT and split, plus a status read. The real implementation lives in
//! [`com`] behind `#[cfg(windows)]`; off Windows [`connect`] returns
//! [`OmniError::Unsupported`], an honest error the UI can show rather than a panic or a
//! no-op that pretends to work. Everything above the trait — the protocol mapping, the
//! offline behaviour, the daemon — is unit-tested on Linux against [`tests::MockOmni`].
//!
//! **COM APARTMENT — the threading choice, stated because it is load-bearing.** A COM
//! object may only be used from the apartment that created it, and `IDispatch` is neither
//! `Send` nor `Sync`, while [`RigBackend`](crate::rigctld_server::RigBackend) demands both.
//! So the object is owned by ONE dedicated worker thread ([`OmniWorker`]) which calls
//! `CoInitializeEx(COINIT_APARTMENTTHREADED)` on itself, creates the object, and then serves
//! requests off a channel; the backend holds only the channel. That gives a single apartment
//! for the object's whole life, serialises every call to it (OmniRig's own queue is
//! per-rig anyway), and keeps the pointer off every other thread. `CoUninitialize` runs on
//! the same thread as the object's release, in that order.
//!
//! **Facts about OmniRig used here are read off its own type library**
//! (`OmniRig_TLB.pas`, VE3NEA/OmniRig): ProgID `OmniRig.OmniRigX`; `Rig1`/`Rig2` on the
//! server object; `Freq` (Hz, `Integer`), `Mode`, `Tx`, `Split`, `Status`, `StatusStr` on
//! the rig object; and the `PM_*`/`ST_*` values in [`param`] and [`OmniStatus`]. **v1 only**
//! (operator ruling) — there is no v2 path here.
//!
//! **Split (#676).** The split TX dial goes out as WSJT-X 3.0.2 sends it, OmniRig's
//! `SetSplitMode(rx, tx)`, and again before every over ([`OmniBackend`]'s `S 1`). ⚠️ OmniRig
//! only QUEUES a write: its "done" is never the radio's, so no answer here says the radio has
//! moved. It also skips a write equal to the value it last POLLED (its `TCustomRig.SetFreqA`,
//! `SetFreqB`, `SetSplit`), so a write sent before the poll caught up with the one before it can be
//! dropped without a word. Such a write is held until the reading shows the one before it, for at
//! most [`HOLD`], and is refused after that; it is never answered as done ([`Written`]).

#[cfg(windows)]
pub mod com;
#[cfg(test)]
pub(crate) mod drops;

use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use crate::rigctld_server::{serve_connection, RigBackend, SetFault};

/// The COM ProgID Nexus creates. **v1 only** — `OmniRig.OmniRigX` is the v1 server; a v2
/// path is deliberately not built (operator ruling).
pub const PROGID: &str = "OmniRig.OmniRigX";

/// How long a single COM round-trip may take before the caller gives up. OmniRig answers a
/// property read out of its own polled cache (microseconds); a write is queued to the rig
/// and still returns at once. This budget exists only so a wedged server cannot hang the
/// radio loop — it is not a rig timeout.
const CALL_TIMEOUT: Duration = Duration::from_millis(1500);

/// How long the FIRST `CoCreateInstance` may take — a different question entirely, and reusing
/// `CALL_TIMEOUT` for it was a bug.
///
/// A property read talks to a server that is already up. Creating the object may have to START
/// one: Windows launches `OmniRig.exe`, which loads its Delphi runtime, reads its rig-definition
/// INI files and opens the serial port before it answers. On a cold machine that is seconds, not
/// milliseconds, and 1.5 s of budget meant Nexus gave up while OmniRig was still coming up.
///
/// Field report (FT-890, 2026-08-20/21): the diagnostic log shows "OmniRig did not finish
/// starting within the call budget" seven times, interleaved with successes minutes later — and
/// the operator found that launching JTDX first made Nexus work every time. That is the same
/// fact from the other side: once JTDX has started OmniRig, Nexus only ATTACHES to the running
/// server, which is fast and always fit inside 1.5 s.
///
/// This is deliberately NOT the loop's budget. It is spent once, on the connect path, where the
/// operator has just asked for a connection and is willing to wait; `CALL_TIMEOUT` still guards
/// every subsequent call, so a wedged server can never hang the radio loop.
const START_TIMEOUT: Duration = Duration::from_secs(20);

/// How long OmniRig's polled copy of the radio may go on showing what was there before a write, where
/// the copy is only read (the dial, PTT). Its poll can be set as slow as every 2000 ms, and the
/// radio's answer comes after that. A reading that shows the write ends the wait sooner
/// ([`Written::unread`]).
const SETTLE: Duration = Duration::from_secs(5);

/// The same where OmniRig would drop a write against the copy and say it was done
/// ([`Written::may_drop`]). Longer: a slow radio's round of questions, each waited for up to 4 s, has
/// no certain end, and a wait costs a refusal where a drop keys the wrong frequency. After this the
/// radio really is there: put back by hand, or the write never took.
const DROP_WINDOW: Duration = Duration::from_secs(30);

/// How often the daemon looks whether OmniRig has read the last writes ([`OmniBackend::confirm`]).
const CONFIRM_EVERY: Duration = Duration::from_millis(200);

/// How long a write OmniRig would drop is held for its reading to catch up, before it is refused.
/// The slowest poll and a little over, and short of the deadline `Rig` gives these writes
/// ([`ANSWER_BY`]), so the answer is never late. Never while a key is down. Counted from when the
/// write was asked for, a wait behind another connection's write included, and no write is sent
/// after it ([`Go`]).
const HOLD: Duration = Duration::from_millis(2_200);

/// How long the radio loop waits for the answer to a dial or split write
/// ([`crate::rig::Rig::set_writes_held`]). After it, the write is taken as not done.
const ANSWER_BY: Duration = Duration::from_millis(crate::rig::SLOW_LINK_DEADLINE_MS);

/// How much sooner than [`ANSWER_BY`] an answer is taken as one the radio loop may not have had
/// ([`Go::lost`]). The loop's 2.5 s starts at its own write, and it never stops waiting sooner: it
/// looks at its deadline after each 500 ms socket read, so it gives up when the first read ends past
/// 2.5 s, which is 2.5 s and a few ms, and 3.0 s at most. The shim's clock starts later, when it reads
/// the line, and stops before the answer is written back: the loopback hop and two thread wake-ups,
/// well under a millisecond on an idle machine, a few of Windows' 15.6 ms scheduler ticks under load.
/// 100 ms covers that six times over, and stays above [`HOLD`] (2.2 s). So an answer given before
/// 2.4 s is always the loop's; one given from 2.4 s on may not be, and is taken as not.
const ANSWER_MARGIN: Duration = Duration::from_millis(100);

/// ⭐ WHAT NEXUS SENT TO AN OMNIRIG SLOT OUTLIVES ITS CONNECTION TO IT, as OmniRig's polled copy of the
/// radio does. A reconnect (Test CAT, a settings change, a CAT recovery) started with nothing sent, so
/// inside one poll a step back to the earlier split TX dial was answered as done while OmniRig dropped
/// it against its old reading, and the key went out on the later one. One per slot, for the whole
/// process: the slot is OmniRig's, whichever connection writes to it. ⛔ It ends with OmniRig.exe
/// itself, as that copy does ([`Sent::server_lost`]): a new OmniRig reads the radio afresh.
fn slot_memory(slot: RigSlot) -> Arc<Mutex<Sent>> {
    static SLOTS: Mutex<[Option<Arc<Mutex<Sent>>>; 2]> = Mutex::new([None, None]);
    let i = match slot {
        RigSlot::Rig1 => 0,
        RigSlot::Rig2 => 1,
    };
    locked(&SLOTS)[i].get_or_insert_with(Arc::default).clone()
}

/// How often a held write looks at OmniRig's reading again.
const HOLD_STEP: Duration = Duration::from_millis(20);

/// An `S 1` this soon after `SetSplitMode` belongs to the same set of split writes: split is
/// already on its way, and sending the pair again would only lengthen OmniRig's queue ahead of a key.
const SAME_SPLIT_WRITES: Duration = Duration::from_millis(250);

/// OmniRig's `RigParamX` bit values, verbatim from `OmniRig_TLB.pas`. They are a BITMASK,
/// so every value is a distinct power of two and `PM_UNKNOWN` is 1, not 0 — a detail worth
/// writing down, because "unknown is zero" is the natural guess and it is wrong here.
pub mod param {
    pub const PM_UNKNOWN: i32 = 0x0000_0001;
    pub const PM_FREQ: i32 = 0x0000_0002;
    pub const PM_FREQA: i32 = 0x0000_0004;
    pub const PM_FREQB: i32 = 0x0000_0008;
    pub const PM_VFOAA: i32 = 0x0000_0080;
    pub const PM_VFOAB: i32 = 0x0000_0100;
    pub const PM_VFOBA: i32 = 0x0000_0200;
    pub const PM_VFOBB: i32 = 0x0000_0400;
    pub const PM_VFOA: i32 = 0x0000_0800;
    pub const PM_VFOB: i32 = 0x0000_1000;
    pub const PM_VFOEQUAL: i32 = 0x0000_2000;
    pub const PM_VFOSWAP: i32 = 0x0000_4000;
    pub const PM_SPLITON: i32 = 0x0000_8000;
    pub const PM_SPLITOFF: i32 = 0x0001_0000;
    pub const PM_RX: i32 = 0x0020_0000;
    pub const PM_TX: i32 = 0x0040_0000;
    pub const PM_CW_U: i32 = 0x0080_0000;
    pub const PM_CW_L: i32 = 0x0100_0000;
    pub const PM_SSB_U: i32 = 0x0200_0000;
    pub const PM_SSB_L: i32 = 0x0400_0000;
    pub const PM_DIG_U: i32 = 0x0800_0000;
    pub const PM_DIG_L: i32 = 0x1000_0000;
    pub const PM_AM: i32 = 0x2000_0000;
    pub const PM_FM: i32 = 0x4000_0000;
}

/// Which of OmniRig's two rig slots this radio drives. OmniRig has exactly two, RIG 1 and
/// RIG 2, each with its own port and rig type; the operator picks one per Nexus radio
/// (default RIG1).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RigSlot {
    Rig1,
    Rig2,
}

impl RigSlot {
    /// From the stored setting (`RadioProfile::omnirig_slot`). Anything that is not 2 is
    /// RIG1 — a settings file predating the field loads as 0 and must mean the default.
    pub fn from_setting(n: u8) -> Self {
        if n == 2 {
            RigSlot::Rig2
        } else {
            RigSlot::Rig1
        }
    }

    /// The COM property name on the `OmniRigX` object.
    pub fn property(self) -> &'static str {
        match self {
            RigSlot::Rig1 => "Rig1",
            RigSlot::Rig2 => "Rig2",
        }
    }

    /// What OmniRig's own window calls it, for operator-facing text.
    pub fn label(self) -> &'static str {
        match self {
            RigSlot::Rig1 => "RIG 1",
            RigSlot::Rig2 => "RIG 2",
        }
    }
}

/// Why an OmniRig call could not be served. Every arm is something an operator can act on,
/// which is the point: "OmniRig isn't installed", "RIG 1 isn't configured" and "the COM call
/// failed" have three different cures and must never collapse into one message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OmniError {
    /// Not Windows: there is no COM here at all. The feature is honestly unavailable.
    Unsupported,
    /// The ProgID is not registered — OmniRig is not installed on this machine.
    NotInstalled,
    /// OmniRig is running, but this slot is not usable. Carries OmniRig's OWN status text.
    RigOffline(String),
    /// Windows refused to LAUNCH the OmniRig server for us because it wants elevation
    /// (`ERROR_ELEVATION_REQUIRED`, 0x800702E4). This is not a missing Nexus setting and it is
    /// not a broken install — it is Windows declining to start one process at a higher
    /// integrity level on behalf of a lower one, and COM cannot raise a UAC prompt to fix it.
    /// It has its own arm because its cure has nothing in common with the other four: the
    /// operator starts OmniRig themselves, or takes the elevation requirement off it.
    NeedsElevation,
    /// A COM call failed, or answered something we cannot read.
    Com(String),
    /// A COM call failed because OmniRig.exe itself has gone (the RPC server unavailable, or the
    /// object disconnected): its polled copy of the radio went with it.
    ServerGone(String),
    /// OmniRig can carry the call but the rig file cannot do it: a dial write with no command for
    /// the VFO the radio is on (#161). The sentence is shown as it is.
    RigFileCannot(String),
}

impl std::fmt::Display for OmniError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            OmniError::Unsupported => write!(
                f,
                "OmniRig is Windows-only — it is a Windows COM server, so this connection \
                 type cannot run on this machine. Use Serial or Network instead."
            ),
            OmniError::NotInstalled => write!(
                f,
                "OmniRig does not appear to be installed — Windows has no {PROGID} \
                 registered. Install OmniRig (dxatlas.com/OmniRig) and run it once so it \
                 registers itself, then try again."
            ),
            OmniError::RigOffline(s) => write!(f, "OmniRig says: {s}"),
            OmniError::NeedsElevation => write!(
                f,
                "Windows would not let Nexus start OmniRig, because OmniRig.exe is MARKED to \
                 run as administrator and Nexus is not (0x800702E4). OmniRig does not need \
                 administrator to talk to a radio — a serial port never has — so the mark is \
                 almost always left over from old troubleshooting, or added by Windows itself \
                 after a crash. Clearing it fixes this for good and needs no elevation at all:\n\
                 \n\
                 1. Right-click OmniRig.exe → Properties → Compatibility, and clear \"Run this \
                 program as an administrator\".\n\
                 2. If that box is ALREADY clear, the mark is in the compatibility registry, \
                 which that dialog does not always show. In a Command Prompt:\n\
                 \x20  reg query \"HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\\
                 AppCompatFlags\\Layers\" /s | findstr /i omnirig\n\
                 \x20  reg query \"HKLM\\Software\\Microsoft\\Windows NT\\CurrentVersion\\\
                 AppCompatFlags\\Layers\" /s | findstr /i omnirig\n\
                 A line containing RUNASADMIN is the cause — delete that value.\n\
                 \n\
                 Running BOTH as administrator also works and is the worse cure: it leaves a \
                 station application permanently elevated to work around a flag that should \
                 not be set."
            ),
            OmniError::Com(s) | OmniError::ServerGone(s) => {
                write!(f, "OmniRig COM call failed: {s}")
            }
            OmniError::RigFileCannot(s) => write!(f, "{s}"),
        }
    }
}

impl std::error::Error for OmniError {}

/// Whether a COM call's HRESULT means OmniRig's server process has gone, and with it its polled copy
/// of the radio: the RPC server is unavailable (`RPC_S_SERVER_UNAVAILABLE`, 0x800706BA), the object
/// was disconnected from its clients (`RPC_E_DISCONNECTED`, 0x80010108), or is no longer connected
/// (`CO_E_OBJNOTCONNECTED`, 0x800401FD). Anything else, a call turned away while the server is busy
/// among them, may come from a server still running, which keeps its copy.
#[cfg(any(windows, test))]
pub(crate) fn server_gone(hresult: u32) -> bool {
    matches!(hresult, 0x8007_06BA | 0x8001_0108 | 0x8004_01FD)
}

impl From<OmniError> for std::io::Error {
    fn from(e: OmniError) -> Self {
        std::io::Error::other(e.to_string())
    }
}

/// OmniRig's `RigStatusX`, verbatim from `OmniRig_TLB.pas`. Only `Online` can drive a rig;
/// every other value is a distinct thing to tell the operator, which is why this is an enum
/// and not a bool.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OmniStatus {
    NotConfigured,
    Disabled,
    PortBusy,
    NotResponding,
    Online,
    /// A value this build does not know — reported rather than guessed at.
    Other(i32),
}

impl OmniStatus {
    pub fn from_code(code: i32) -> Self {
        match code {
            0 => OmniStatus::NotConfigured,
            1 => OmniStatus::Disabled,
            2 => OmniStatus::PortBusy,
            3 => OmniStatus::NotResponding,
            4 => OmniStatus::Online,
            other => OmniStatus::Other(other),
        }
    }

    pub fn online(self) -> bool {
        self == OmniStatus::Online
    }

    /// A fallback description for when OmniRig's own `StatusStr` is empty. OmniRig's text is
    /// preferred everywhere it is available — this is only so a blank string never becomes a
    /// blank error message.
    pub fn describe(self, slot: RigSlot) -> String {
        let what = match self {
            OmniStatus::NotConfigured => {
                "is not configured — pick its rig type and COM port in OmniRig"
            }
            OmniStatus::Disabled => "is switched off in OmniRig",
            OmniStatus::PortBusy => "cannot open its COM port — another program is holding it",
            OmniStatus::NotResponding => {
                "is not responding — check the radio is on and its CAT settings match OmniRig"
            }
            OmniStatus::Online => "is online",
            OmniStatus::Other(_) => "reported a status this build does not recognize",
        };
        format!("OmniRig {} {what}", slot.label())
    }
}

/// The modes this shim translates between the rigctld protocol and OmniRig's `PM_*` mode
/// params. Deliberately an enum over the eight OmniRig actually has: a rigctld mode word
/// with no OmniRig equivalent must be REFUSED (`RPRT -1`), never silently mapped to the
/// nearest thing, because "the rig is in some other mode than you asked for" is how an
/// operator transmits the wrong emission.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OmniMode {
    CwU,
    CwL,
    SsbU,
    SsbL,
    DigU,
    DigL,
    Am,
    Fm,
}

impl OmniMode {
    /// The OmniRig `PM_*` value.
    pub fn param(self) -> i32 {
        match self {
            OmniMode::CwU => param::PM_CW_U,
            OmniMode::CwL => param::PM_CW_L,
            OmniMode::SsbU => param::PM_SSB_U,
            OmniMode::SsbL => param::PM_SSB_L,
            OmniMode::DigU => param::PM_DIG_U,
            OmniMode::DigL => param::PM_DIG_L,
            OmniMode::Am => param::PM_AM,
            OmniMode::Fm => param::PM_FM,
        }
    }

    /// Read an OmniRig `Mode` property back. `None` for `PM_UNKNOWN` (the rig has not
    /// reported yet) and for anything else — an unexpected value is not a guess.
    pub fn from_param(p: i32) -> Option<Self> {
        Some(match p {
            param::PM_CW_U => OmniMode::CwU,
            param::PM_CW_L => OmniMode::CwL,
            param::PM_SSB_U => OmniMode::SsbU,
            param::PM_SSB_L => OmniMode::SsbL,
            param::PM_DIG_U => OmniMode::DigU,
            param::PM_DIG_L => OmniMode::DigL,
            param::PM_AM => OmniMode::Am,
            param::PM_FM => OmniMode::Fm,
            _ => return None,
        })
    }

    /// The rigctld mode word Nexus (and any Hamlib client) sends → an OmniRig mode.
    ///
    /// The DATA submodes matter most: everything Nexus does on the sound card (FT8/FT4,
    /// RTTY-AFSK, SSTV, PSK) commands `PKTUSB`/`PKTLSB`, and OmniRig's `PM_DIG_U`/`PM_DIG_L`
    /// are exactly that — the rig's DATA/PKT submode. Plain `USB`/`LSB` stay plain.
    pub fn from_rigctld(word: &str) -> Option<Self> {
        Some(match word.trim().to_ascii_uppercase().as_str() {
            "USB" => OmniMode::SsbU,
            "LSB" => OmniMode::SsbL,
            "CW" | "CW-U" | "CWU" => OmniMode::CwU,
            "CWR" | "CW-L" | "CWL" => OmniMode::CwL,
            "PKTUSB" | "DATA-U" | "PKT-U" | "RTTYR" | "USB-D" => OmniMode::DigU,
            "PKTLSB" | "DATA-L" | "PKT-L" | "RTTY" | "LSB-D" => OmniMode::DigL,
            "AM" => OmniMode::Am,
            // OmniRig has ONE FM param; the rig's own DATA switch decides where the audio
            // comes from, so PKTFM maps to it too (an SSTV picture on an FM channel must
            // still be FM, and refusing here would leave the emission wherever it was).
            "FM" | "PKTFM" | "FM-D" | "PKT-FM" => OmniMode::Fm,
            _ => return None,
        })
    }

    /// The rigctld mode word to REPORT for an OmniRig mode. `PM_DIG_*` reports as
    /// `PKTUSB`/`PKTLSB` — the names the rest of Nexus speaks, and what the radio loop
    /// compares its commanded mode against (see `CivBackend::mode`, same rule).
    pub fn to_rigctld(self) -> &'static str {
        match self {
            OmniMode::CwU => "CW",
            OmniMode::CwL => "CWR",
            OmniMode::SsbU => "USB",
            OmniMode::SsbL => "LSB",
            OmniMode::DigU => "PKTUSB",
            OmniMode::DigL => "PKTLSB",
            OmniMode::Am => "AM",
            OmniMode::Fm => "FM",
        }
    }
}

/// ⭐ WHICH OF OMNIRIG'S THREE FREQUENCY PROPERTIES IS THE DIAL — issues #144 / #161 / D#150 /
/// D#196, all one complaint: Nexus shows no dial (or 0.000) on an OmniRig rig while WSJT-X on the
/// same slot is fine.
///
/// OmniRig fills `Freq` only from a rig file's `pmFreq` command. A file that defines just
/// `pmFreqA`/`pmFreqB` — and many do — leaves `Freq` at zero for ever, and Nexus asked for `Freq`
/// and nothing else, so zero was being handed onward as if it were a reading.
///
/// Each argument is what that property READ BACK, or `None` when the property is absent or would
/// not read. The rule, in order:
///
/// * **Zero is not a frequency.** It is OmniRig's "nothing here" — the value a rig file that
///   never defines the command leaves behind, and the value every property holds before the
///   radio has answered. A negative is not one either.
/// * **`Freq` wins when it has a value**, because a rig file that defines `pmFreq` means it.
/// * **Then the per-VFO properties, the radio's own VFO first.** The caller passes them in that
///   order: `FreqA, FreqB`, or `FreqB, FreqA` when OmniRig's `Vfo` says B ([`vfo_is_b`]).
/// * **Nothing usable answers `None`**, which the caller turns into an error rather than a 0 Hz
///   dial: `Rig::read_freq` rejects 0, so the operator sees a CAT fault instead of a green pill
///   reading 0.000 MHz.
///
/// ⚠️ The `Vfo` reading is only as good as the rig file: one that does not implement it reads
/// as A. There are no OmniRig rig files on the machine this was written on; the ORDER is tested,
/// the behaviour against a real rig file is not.
/// Compiled for Windows (where [`com`] calls it) and for tests (where the rule is pinned). On a
/// non-Windows release build there is no OmniRig client to ask, so there is nothing to choose.
#[cfg(any(windows, test))]
pub(crate) fn pick_dial_hz(
    freq: Option<i32>,
    first_vfo: Option<i32>,
    second_vfo: Option<i32>,
) -> Option<u64> {
    [freq, first_vfo, second_vfo]
        .into_iter()
        .flatten()
        .find(|&hz| hz > 0)
        .map(|hz| hz as u64)
}

/// Which frequency property a dial set writes. See [`pick_dial_write`].
#[cfg(any(windows, test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DialWrite {
    Freq,
    FreqA,
    FreqB,
}

/// Does OmniRig's `Vfo` reading (`None` = unreadable) say the radio receives on VFO B? `VfoB`,
/// `VfoBB` and `VfoBA` (receive B, transmit A) do; everything else, unreadable included, is A, as
/// WSJT-X's OmniRig driver assumes.
pub(crate) fn vfo_is_b(vfo: Option<i32>) -> bool {
    vfo.is_some_and(|v| v & (param::PM_VFOB | param::PM_VFOBB | param::PM_VFOBA) != 0)
}

/// ⭐ ISSUE #161 — WHICH PROPERTY A DIAL SET WRITES. OmniRig takes a `Freq` write the rig file
/// has no `pmFreq` write command for, sends nothing to the radio and returns success (its
/// `TRig.AddWriteCommand` logs "Write command not supported" and exits), so on a rig file with
/// only `pmFreqA`/`pmFreqB` every band change silently did nothing and the picker snapped back.
///
/// `writeable` is the rig object's `WriteableParams` bitmask (`None` = it would not read);
/// `vfo_b` is [`vfo_is_b`]. The rule is WSJT-X's `OmniRigTransceiver::do_frequency`, in order:
///
/// * **`Freq` when the rig file writes it** — today's write, unchanged for every rig that worked.
///   An unreadable mask keeps it too: no new guess where OmniRig says nothing.
/// * **Else the VFO the radio is on**: `FreqB` on VFO B, `FreqA` otherwise, when writable.
/// * **Else `None`, a refusal.** Never the other VFO's property: that would move a frequency the
///   operator did not ask to move.
#[cfg(any(windows, test))]
pub(crate) fn pick_dial_write(writeable: Option<i32>, vfo_b: bool) -> Option<DialWrite> {
    let Some(w) = writeable else {
        return Some(DialWrite::Freq);
    };
    if w & param::PM_FREQ != 0 {
        Some(DialWrite::Freq)
    } else if vfo_b && w & param::PM_FREQB != 0 {
        Some(DialWrite::FreqB)
    } else if !vfo_b && w & param::PM_FREQA != 0 {
        Some(DialWrite::FreqA)
    } else {
        None
    }
}

/// The VFO params a rig file may read (`ReadableParams`): any of them means it can say which VFO
/// the radio is on.
const VFO_PARAMS: i32 = param::PM_VFOAA
    | param::PM_VFOAB
    | param::PM_VFOBA
    | param::PM_VFOBB
    | param::PM_VFOA
    | param::PM_VFOB;

/// ⭐ ISSUE #161 — SELECT VFO A ONCE, on a rig file that cannot say which VFO the radio is on.
/// Without it, [`vfo_is_b`] reads "unknown" as A and a dial set writes `FreqA` while the radio may
/// be on B, moving the VFO the operator is not listening on. WSJT-X 3.0.2
/// `Transceiver/OmniRigTransceiver.cpp` `do_start` (lines 228-235) does exactly this: when `Vfo`
/// reads `PM_UNKNOWN` and both `PM_VFOA` and `PM_VFOB` are writable, `SetVfo(PM_VFOA)`
/// ("start with VFO A (probably MAIN) on rigs that we can't query VFO but can set explicitly").
///
/// One condition narrower than WSJT-X, on purpose: when `ReadableParams` says the rig file CAN
/// read the VFO, an unknown `Vfo` only means OmniRig has not polled yet, so nothing is forced.
/// `vfo` is `None` when the property would not read over COM, which is not "unknown": nothing.
pub(crate) fn pin_vfo_a(vfo: Option<i32>, readable: Option<i32>, writeable: Option<i32>) -> bool {
    let ab = param::PM_VFOA | param::PM_VFOB;
    vfo == Some(param::PM_UNKNOWN)
        && readable.is_none_or(|r| r & VFO_PARAMS == 0)
        && writeable.is_some_and(|w| w & ab == ab)
}

/// The COM DISPIDs of the three frequency properties. See [`dial_write_id`].
#[cfg(any(windows, test))]
#[derive(Debug, Clone, Copy)]
pub(crate) struct DialIds {
    pub freq: i32,
    pub freq_a: Option<i32>,
    pub freq_b: Option<i32>,
}

/// The property a [`pick_dial_write`] choice writes. `None` when this server has no such property.
#[cfg(any(windows, test))]
pub(crate) fn dial_write_id(choice: DialWrite, ids: DialIds) -> Option<i32> {
    match choice {
        DialWrite::Freq => Some(ids.freq),
        DialWrite::FreqA => ids.freq_a,
        DialWrite::FreqB => ids.freq_b,
    }
}

/// The order the per-VFO frequencies are read in for [`pick_dial_hz`]: the radio's own VFO
/// ([`vfo_is_b`]) first, so a set on B is not read back off a stale A.
#[cfg(any(windows, test))]
pub(crate) fn dial_read_order(
    vfo_b: bool,
    freq_a: Option<i32>,
    freq_b: Option<i32>,
) -> (Option<i32>, Option<i32>) {
    if vfo_b {
        (freq_b, freq_a)
    } else {
        (freq_a, freq_b)
    }
}

/// What a dial write says when the rig file has no command for the VFO the radio is on. It
/// reaches the operator through [`OmniBackend::dial_refusal`].
#[cfg(any(windows, test))]
pub(crate) const NO_DIAL_COMMAND: &str =
    "OmniRig's rig file for this radio has no command to set the frequency of the VFO the radio \
     is on";

/// The params a rig file may read split from: the split itself, or a VFO pair that says it.
const SPLIT_PARAMS: i32 = param::PM_SPLITON | param::PM_VFOAB | param::PM_VFOBA;

/// ⛔ OMNIRIG'S `Split` AS READ: on for `PM_SPLITON`, off for `PM_SPLITOFF`, and anything else no
/// answer, as [`OmniRigClient::mode`] answers `None` for `PM_UNKNOWN`. OmniRig sets `Split` only
/// from a rig file's `pmSplitOn`/`pmSplitOff` status flags (`RigCmds.pas`, `RigObj.pas`), so a
/// newly started OmniRig.exe holds an unread one until the status command that carries it is
/// answered, after it has gone online. Read as off, it let a radio still in split key on VFO B
/// ([`OmniBackend::split_reads_off`]).
#[cfg(any(windows, test))]
pub(crate) fn split_from_param(v: i32) -> Result<bool, OmniError> {
    match v {
        param::PM_SPLITON => Ok(true),
        param::PM_SPLITOFF => Ok(false),
        _ => Err(OmniError::Com(
            "OmniRig has not read the radio's split yet".into(),
        )),
    }
}

/// ⛔ CAN THIS RIG FILE PUT THE RADIO IN SPLIT ON A TX FREQUENCY, AND TAKE IT OUT AGAIN? OmniRig's
/// `SetSplitMode` (`AutoRig.pas`) tries five ways to set both dials, writes only those the rig file
/// has commands for, and returns success having written neither dial when it has none. Keyed on
/// that answer, the over goes out of wherever VFO B was left. So a rig file is refused unless:
///
/// * it has one of those five ways; and
/// * it turns split on: a `pmSplitOn` command, or the first way, whose `pmVfoAB` is itself split; and
/// * split can be turned off: a `pmSplitOff` command, or a readable `pmVfoAB`, from which OmniRig's
///   `SetSplit` goes to `pmVfoAA`.
///
/// WSJT-X 3.0.2 does not check. `None` (the params would not read) is refused too.
pub(crate) fn rig_file_takes_split(readable: Option<i32>, writeable: Option<i32>) -> bool {
    use param::*;
    let Some(w) = writeable else {
        return false;
    };
    let has = |bits: i32| w & bits == bits;
    let by_vfo_pair = has(PM_FREQA | PM_FREQB | PM_VFOAB);
    let by_split_command = has(PM_FREQ | PM_VFOEQUAL)
        || has(PM_VFOB | PM_FREQ | PM_VFOA)
        || has(PM_FREQ | PM_VFOSWAP)
        || has(PM_FREQA | PM_FREQB | PM_VFOA)
        || (has(PM_FREQ | PM_FREQB) && !has(PM_FREQA));
    let on = by_vfo_pair || (by_split_command && has(PM_SPLITON));
    let off = has(PM_SPLITOFF)
        || (by_vfo_pair && has(PM_VFOAA) && readable.is_some_and(|r| r & PM_VFOAB != 0));
    on && off
}

/// [`rig_file_takes_split`] for a client that has the params, as the refusal it becomes.
fn split_rig_file(params: Option<VfoParams>) -> Result<(), OmniError> {
    match params {
        Some(p) if !rig_file_takes_split(p.readable, p.writeable) => Err(OmniError::RigFileCannot(
            "OmniRig's rig file for this radio has no commands to set a split transmit frequency \
             and to turn split on and off"
                .into(),
        )),
        _ => Ok(()),
    }
}

/// `SetSplitMode`'s two arguments as `IDispatch::Invoke` takes them, LAST FIRST: `[tx, rx]`. The
/// wrong way round would transmit on the receive dial and receive on the transmit one. OmniRig
/// carries each as a 32-bit Hz value, so a dial past that is refused rather than wrapped.
#[cfg(any(windows, test))]
pub(crate) fn split_mode_args(rx_hz: u64, tx_hz: u64) -> Result<[i32; 2], OmniError> {
    let carry = |hz: u64| {
        i32::try_from(hz).map_err(|_| {
            OmniError::Com(format!(
                "{hz} Hz is outside the range OmniRig can carry (its dial is a 32-bit Hz value)"
            ))
        })
    };
    Ok([carry(tx_hz)?, carry(rx_hz)?])
}

/// Whether OmniRig's `SetSplitMode` may drop the receive dial, and the transmit dial: only where the
/// rig file's way writes `FreqA` and `FreqB`, which OmniRig skips when they equal its reading, and
/// only a dial the rig file reads. `Freq` is never skipped. The ways in `SetSplitMode`'s own order
/// (`AutoRig.pas`). Params that would not read are taken as droppable.
fn split_dials_may_drop(params: Option<VfoParams>) -> (bool, bool) {
    use param::*;
    let reads = |bit| params.and_then(|p| p.readable).is_none_or(|r| r & bit != 0);
    let (a, b) = match params.and_then(|p| p.writeable) {
        None => (true, true),
        Some(w) => {
            let has = |bits: i32| w & bits == bits;
            if has(PM_FREQA | PM_FREQB | PM_VFOAB) {
                (true, true)
            } else if has(PM_FREQ | PM_VFOEQUAL)
                || has(PM_VFOB | PM_FREQ | PM_VFOA)
                || has(PM_FREQ | PM_VFOSWAP)
            {
                (false, false)
            } else if has(PM_FREQA | PM_FREQB | PM_VFOA) {
                (true, true)
            } else {
                (false, true)
            }
        }
    };
    (a && reads(PM_FREQA), b && reads(PM_FREQB))
}

/// Whether the rig file reads split, so OmniRig may skip a split write against its reading.
fn split_may_drop(params: Option<VfoParams>) -> bool {
    params
        .and_then(|p| p.readable)
        .is_none_or(|r| r & SPLIT_PARAMS != 0)
}

/// ⭐ THE LAST VALUE SENT TO ONE THING OMNIRIG READS BACK (a dial, split), and what its reading may
/// still show from before it. OmniRig queues a write, reads the radio from its own poll, and skips a
/// write equal to that reading. So +5, +10 and +5 again inside one poll leaves the radio on +10 with
/// every write answered as done.
#[derive(Debug, Clone)]
struct Written<T> {
    last: T,
    at: Instant,
    /// Never holds `last`. Emptied once a reading has shown `last` ([`Self::confirm`]).
    before: Vec<T>,
    /// The reading already showed `last` when it was sent, so showing it proves nothing.
    read_already: bool,
}

impl<T: Copy + PartialEq> Written<T> {
    /// `value` was just sent; `read` is what OmniRig showed right before it.
    fn note(slot: &mut Option<Self>, value: T, read: Option<T>) {
        let mut before = Vec::new();
        if let Some(w) = slot.take().filter(|w| w.unread(read, DROP_WINDOW)) {
            before = w.before;
            before.push(w.last);
        }
        before.extend(read);
        before.retain(|b| *b != value);
        *slot = Some(Written {
            last: value,
            at: Instant::now(),
            before,
            read_already: read == Some(value),
        });
    }

    /// Whether the reading may still be from before the last write, `window` long at most.
    fn unread(&self, read: Option<T>, window: Duration) -> bool {
        read != Some(self.last) && self.at.elapsed() < window
    }

    /// `read` was taken after the last write, the one sent at `at`. Once it shows that write, the
    /// older values are the radio's own when they are read again.
    fn confirm(slot: &mut Option<Self>, at: Option<Instant>, read: Option<T>) {
        if let Some(w) = slot {
            if Some(w.at) == at && !w.read_already && read == Some(w.last) {
                w.before.clear();
            }
        }
    }

    /// Whether OmniRig may skip a write of `value`: its reading shows, or may yet show, that value
    /// from before the last write, while the radio has been sent another.
    fn may_drop(slot: &Option<Self>, value: T, read: Option<T>) -> bool {
        slot.as_ref()
            .is_some_and(|w| w.unread(read, DROP_WINDOW) && w.before.contains(&value))
    }
}

impl Written<bool> {
    /// A split write of `on` was just sent; `read` is OmniRig's reading of the split right before
    /// it, `None` while OmniRig has not read it ([`split_from_param`]). An unread split is no
    /// reading, but OmniRig's first one may still be from before this write, and it can then only
    /// show the other value: noted as if read so, a write of that value inside the window is held
    /// ([`Self::may_drop`]), never dropped by OmniRig and answered as done.
    fn note_split(slot: &mut Option<Self>, on: bool, read: Option<bool>) {
        Self::note(slot, on, read.or(Some(!on)));
    }
}

impl Written<u64> {
    /// The receive dial, given OmniRig's reading now: the reading, unless it is missing or is only
    /// a dial from before the last write. Handed to `SetSplitMode`, that one would take the radio
    /// back to the band it just left.
    fn receive_dial(&self, read: Option<u64>) -> u64 {
        match read {
            Some(hz) if !(self.unread(read, SETTLE) && self.before.contains(&hz)) => hz,
            _ => self.last,
        }
    }
}

/// What [`OmniBackend`] last sent.
#[derive(Debug, Default, Clone)]
struct Sent {
    /// The receive dial, against OmniRig's one dial reading.
    dial: Option<Written<u64>>,
    /// VFO A's and VFO B's dials, against the readings OmniRig compares a write with.
    a: Option<Written<u64>>,
    b: Option<Written<u64>>,
    split: Option<Written<bool>>,
    /// The receive and transmit dials of the last `SetSplitMode`, until a dial write or split off.
    pair: Option<(u64, u64)>,
    /// When the pair last went out.
    pair_at: Option<Instant>,
    /// ⛔ A split write was refused with split still on at the radio, so VFO B may be anywhere and
    /// whoever asked believes the split was not set; or a split on went out and was answered no, or
    /// too late for the asker to be sure of ([`Go::lost`]); or a split off kept during a transmission
    /// did not go out ([`OmniBackend::send_held_split`]). No key until a pair is taken, a split off
    /// is answered yes, OmniRig reads the radio on the pair asked for again
    /// ([`OmniBackend::write_split_dial`]), or reads it with split off after the last split write
    /// ([`OmniBackend::split_reads_off`]).
    tx_dial_unknown: bool,
    /// OmniRig had the radio off line: its readings are from before that.
    was_offline: bool,
    /// OmniRig's server failed a status read with an error that says OmniRig.exe has ended
    /// ([`OmniBackend::status`], [`OmniError::ServerGone`]), and no status read has been answered
    /// since. Its polled copy, which the readings here are kept against, went with it, so the next
    /// connection starts without them ([`Sent::server_restarted`]).
    server_lost: bool,
}

impl Sent {
    /// A new OmniRig.exe reads the radio afresh: nothing sent to the old one may stand in for a reading
    /// (a dial it lost in its queue would be shown as the radio's). What the radio itself may be doing
    /// stays: a split whose transmit dial is unknown, and the pair that is sent again before a key.
    fn server_restarted(&mut self) {
        *self = Sent {
            pair: self.pair,
            tx_dial_unknown: self.tx_dial_unknown,
            ..Sent::default()
        };
    }

    /// The radio is back on line: every reading has yet to be refreshed, however long ago the last
    /// write was.
    fn back_online(&mut self) {
        if std::mem::take(&mut self.was_offline) {
            let now = Instant::now();
            for w in [&mut self.dial, &mut self.a, &mut self.b]
                .into_iter()
                .flatten()
            {
                w.at = now;
            }
            if let Some(w) = &mut self.split {
                w.at = now;
            }
        }
    }
}

/// A split change asked for while the radio transmits, kept until it stops.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HeldSplit {
    Off,
    On,
    /// Split on, with this transmit dial.
    Dial(u64),
}

/// Why a write did not go out.
enum NotSent {
    /// The write gate's own answer ([`OmniBackend::write_gate`]).
    Gate(SetFault),
    Omni(OmniError),
}

impl From<OmniError> for NotSent {
    fn from(e: OmniError) -> Self {
        NotSent::Omni(e)
    }
}

impl NotSent {
    fn fault(self) -> SetFault {
        match self {
            NotSent::Gate(fault) => fault,
            NotSent::Omni(_) => SetFault::Refused,
        }
    }
}

/// Whether `at` is less than `span` ago.
fn within(at: Option<Instant>, span: Duration) -> bool {
    at.is_some_and(|at| at.elapsed() < span)
}

/// ⭐ ONE WRITE'S GO-AHEAD, between whoever waits for its answer and the COM thread that sends it. The
/// radio loop takes a dial or split write it has no answer to within [`ANSWER_BY`] as not done; one
/// that reached the radio after that would leave it in a split Nexus believes was never set. So a write
/// is sent only within [`HOLD`] of being asked for, and never once the asker has been answered no: a
/// call that outran its budget leaves its job queued on the COM thread, to run later.
#[derive(Clone)]
struct Go {
    asked: Instant,
    /// Someone waits for the answer: not so for a split change kept during a transmission, answered
    /// when it was asked for.
    answered: bool,
    state: Arc<AtomicU8>,
}

impl Go {
    const WAITING: u8 = 0;
    const SENT: u8 = 1;
    const GIVEN_UP: u8 = 2;

    fn new(answered: bool) -> Go {
        Go {
            asked: Instant::now(),
            answered,
            state: Arc::new(AtomicU8::new(Self::WAITING)),
        }
    }

    /// The last moment the write may be sent.
    fn by(&self) -> Instant {
        self.asked + HOLD
    }

    /// On the COM thread, right before the write: whether it may go.
    fn send(&self) -> Result<(), OmniError> {
        let to = |from, to| {
            self.state
                .compare_exchange(from, to, Ordering::AcqRel, Ordering::Acquire)
        };
        if Instant::now() < self.by() && to(Self::WAITING, Self::SENT).is_ok() {
            return Ok(());
        }
        Err(OmniError::Com(
            "asked for too long ago: the answer would come after the radio loop stopped waiting"
                .into(),
        ))
    }

    /// The request is over, answered `yes` or no; nothing of it is sent after this. Whether the radio
    /// may now have a write the asker believes it does not: one answered no although it went out, or
    /// answered too near or past [`ANSWER_BY`] ([`ANSWER_MARGIN`]).
    fn lost(&self, yes: bool) -> bool {
        let sent = self
            .state
            .compare_exchange(
                Self::WAITING,
                Self::GIVEN_UP,
                Ordering::AcqRel,
                Ordering::Acquire,
            )
            .err()
            == Some(Self::SENT);
        sent && self.answered && (!yes || self.asked.elapsed() >= ANSWER_BY - ANSWER_MARGIN)
    }

    /// Whether the COM thread took the go-ahead ([`Self::send`]), so the write went out or is on its
    /// way. Final once [`Self::lost`] has been asked: nothing is sent after that.
    ///
    /// ⛔ This, not a mark the COM thread sets after the go-ahead, is what says a write went out: a
    /// caller whose budget ran out between the go-ahead and that mark would find no mark, and the
    /// write would still reach the radio unnoted.
    fn went_out(&self) -> bool {
        self.state.load(Ordering::Acquire) == Self::SENT
    }
}

/// **The COM boundary.** Everything Nexus asks of OmniRig, and nothing else.
///
/// Implemented once for real by [`com::OmniRigCom`] (`#[cfg(windows)]`) and once by a mock
/// in this module's tests.
///
/// ⚠️ **Deliberately NOT `Send`.** A COM interface pointer is `!Send` by construction
/// (`IDispatch` wraps a `NonNull`), and requiring `Send` here would be requiring the one
/// thing the apartment rule forbids. The implementation is CREATED on the worker thread by a
/// `Send` factory closure and never leaves it, so a call is only ever made from the thread
/// that owns the object — which is also why an implementation need be neither `Sync` nor
/// re-entrant.
pub trait OmniRigClient {
    /// OmniRig's own view of this slot. Read before every write, so a write to a rig that is
    /// not online is refused rather than silently dropped into OmniRig's queue.
    fn status(&self) -> Result<(OmniStatus, String), OmniError>;
    fn freq_hz(&self) -> Result<u64, OmniError>;
    fn set_freq_hz(&self, hz: u64) -> Result<(), OmniError>;
    /// `Ok(None)` = OmniRig has not learned the rig's mode yet (`PM_UNKNOWN`).
    fn mode(&self) -> Result<Option<OmniMode>, OmniError>;
    fn set_mode(&self, m: OmniMode) -> Result<(), OmniError>;
    fn ptt(&self) -> Result<bool, OmniError>;
    fn set_ptt(&self, on: bool) -> Result<(), OmniError>;
    /// `Err` also for a split OmniRig has not read yet ([`split_from_param`]): never "off".
    fn split(&self) -> Result<bool, OmniError>;
    fn set_split(&self, on: bool) -> Result<(), OmniError>;
    /// OmniRig's `SetSplitMode(RxFreq, TxFreq)`: both dials and split on, the way the rig file does
    /// it. ⚠️ It succeeds even where the rig file can do nothing: ask [`rig_file_takes_split`] first.
    fn set_split_mode(&self, _rx_hz: u64, _tx_hz: u64) -> Result<(), OmniError> {
        Err(OmniError::Com(
            "this client cannot set a split transmit frequency".into(),
        ))
    }
    /// OmniRig's polled `FreqA` and `FreqB`, which it compares a write of them with. `None` = the rig
    /// file does not read it, or it has not been read yet.
    fn vfo_dials(&self) -> (Option<u64>, Option<u64>) {
        (None, None)
    }
    /// OmniRig's `Vfo`, `ReadableParams` and `WriteableParams`, for the one VFO-A selection
    /// ([`pin_vfo_a`]). `None` for a client without them, which never selects a VFO.
    fn vfo_params(&self) -> Option<VfoParams> {
        None
    }
    /// Select VFO A (`Vfo = PM_VFOA`). Only ever called as [`OmniBackend`]'s one VFO-A selection.
    fn select_vfo_a(&self) -> Result<(), OmniError> {
        Err(OmniError::Com("this client cannot select a VFO".into()))
    }
    /// OmniRig's `RigType`: the rig file this slot runs, its file name without `.ini` ("TS-480").
    /// `None` for a client without it, or when it would not read.
    fn rig_type(&self) -> Option<String> {
        None
    }
    /// Tests only: runs on the COM thread right after a split write's go-ahead ([`Go::send`]), so
    /// a test can stage the caller's budget running out between the go-ahead and the write.
    #[cfg(test)]
    fn after_go(&self) {}
    /// Tests only: runs on the COM thread right before a split write's go-ahead, after its mark, so
    /// a test can stage the caller's budget running out before the go-ahead, which then refuses.
    #[cfg(test)]
    fn before_go(&self) {}
}

/// What [`OmniRigClient::vfo_params`] reads: each field `None` when that property would not read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VfoParams {
    pub vfo: Option<i32>,
    pub readable: Option<i32>,
    pub writeable: Option<i32>,
}

/// Build the real COM client for `slot`, or say honestly why we cannot.
///
/// **This runs ON the worker thread** — see the module header: COM is initialised there and
/// the object never leaves it.
pub fn connect(slot: RigSlot) -> Result<Box<dyn OmniRigClient>, OmniError> {
    #[cfg(windows)]
    {
        com::OmniRigCom::connect(slot).map(|c| Box::new(c) as Box<dyn OmniRigClient>)
    }
    #[cfg(not(windows))]
    {
        let _ = slot;
        Err(OmniError::Unsupported)
    }
}

// ---------------------------------------------------------------------------------------
// The worker thread — the COM apartment
// ---------------------------------------------------------------------------------------

/// A unit of work for the worker thread: a closure run against the live COM client.
type Job = Box<dyn FnOnce(&dyn OmniRigClient) + Send>;

/// The handle every other thread holds. `Send + Sync` (a `Mutex<Sender>`), while the COM
/// object it fronts is neither.
pub struct OmniLink {
    tx: Mutex<mpsc::Sender<Job>>,
    alive: Arc<AtomicBool>,
}

impl OmniLink {
    /// Run `f` on the worker thread and wait for its answer.
    fn call<T: Send + 'static>(
        &self,
        f: impl FnOnce(&dyn OmniRigClient) -> Result<T, OmniError> + Send + 'static,
    ) -> Result<T, OmniError> {
        if !self.alive.load(Ordering::Relaxed) {
            return Err(OmniError::Com("the OmniRig link has stopped".into()));
        }
        let (rtx, rrx) = mpsc::sync_channel::<Result<T, OmniError>>(1);
        let job: Job = Box::new(move |c| {
            let _ = rtx.send(f(c));
        });
        {
            let tx = self
                .tx
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if tx.send(job).is_err() {
                self.alive.store(false, Ordering::Relaxed);
                return Err(OmniError::Com(
                    "the OmniRig worker thread has stopped".into(),
                ));
            }
        }
        match rrx.recv_timeout(CALL_TIMEOUT) {
            Ok(r) => r,
            Err(_) => Err(OmniError::Com(
                "OmniRig did not answer within the call budget".into(),
            )),
        }
    }

    /// False once the worker thread has exited (OmniRig closed, or the daemon torn down).
    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::Relaxed)
    }
}

/// The thread that owns the COM object for its whole life.
///
/// Its loop polls `stop` rather than ending when the job channel closes, because it must be
/// joinable even while a client connection thread still holds an [`OmniLink`] clone — a
/// browser-tab-shaped logger can sit on a socket for minutes, and the COM object must not
/// wait for it.
pub(crate) struct OmniWorker {
    stop: Arc<AtomicBool>,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl OmniWorker {
    /// Spawn the worker, run `factory` ON it, and report the factory's verdict back here —
    /// so "OmniRig is not installed" surfaces as a start error the caller can show, not as a
    /// thread that quietly died.
    fn start(
        factory: Box<dyn FnOnce() -> Result<Box<dyn OmniRigClient>, OmniError> + Send>,
    ) -> Result<(OmniLink, OmniWorker), OmniError> {
        let (jtx, jrx) = mpsc::channel::<Job>();
        let (otx, orx) = mpsc::sync_channel::<Result<(), OmniError>>(1);
        let alive = Arc::new(AtomicBool::new(true));
        let alive_w = alive.clone();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_w = stop.clone();
        let handle = std::thread::Builder::new()
            .name("omnirig-com".into())
            .spawn(move || {
                let client = match factory() {
                    Ok(c) => {
                        let _ = otx.send(Ok(()));
                        c
                    }
                    Err(e) => {
                        let _ = otx.send(Err(e));
                        alive_w.store(false, Ordering::Relaxed);
                        return;
                    }
                };
                // Every job runs here, on the apartment that created the object.
                while !stop_w.load(Ordering::Relaxed) {
                    match jrx.recv_timeout(Duration::from_millis(100)) {
                        Ok(job) => job(client.as_ref()),
                        Err(mpsc::RecvTimeoutError::Timeout) => {}
                        Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    }
                }
                alive_w.store(false, Ordering::Relaxed);
                // `client` drops here — the COM release happens on this thread, before the
                // implementation's own Drop runs CoUninitialize.
            })
            .map_err(|e| OmniError::Com(format!("could not start the OmniRig thread: {e}")))?;
        // A start error must be the START's error, so wait for the factory's verdict.
        // START_TIMEOUT, not CALL_TIMEOUT: this waits for the SERVER TO EXIST, which may mean
        // Windows launching it. See the constant for the field report that measured it.
        match orx.recv_timeout(START_TIMEOUT) {
            Ok(Ok(())) => Ok((
                OmniLink {
                    tx: Mutex::new(jtx),
                    alive,
                },
                OmniWorker {
                    stop,
                    handle: Some(handle),
                },
            )),
            Ok(Err(e)) => {
                let _ = handle.join();
                Err(e)
            }
            Err(_) => {
                stop.store(true, Ordering::Relaxed);
                Err(OmniError::Com(format!(
                    "OmniRig did not finish starting within {} s. If OmniRig was not already \
                     running, Windows had to launch it — start OmniRig yourself, wait for its \
                     window to show the rig, and try again.",
                    START_TIMEOUT.as_secs()
                )))
            }
        }
    }
}

impl Drop for OmniWorker {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

// ---------------------------------------------------------------------------------------
// The rigctld-protocol backend
// ---------------------------------------------------------------------------------------

/// rigctld-protocol backend that translates every verb into an OmniRig COM call.
///
/// Serves the CORE verb set (freq / mode / PTT / VFO / split) and the split TX dial (`I`, #676).
/// The other extended verbs
/// (levels, funcs, morse, RIT/XIT, repeater) stay at the trait's `None` default → `RPRT -11`,
/// exactly like the pre-extension broker, because OmniRig's v1 interface does not expose
/// them in a way we could answer honestly.
pub struct OmniBackend {
    link: OmniLink,
    slot: RigSlot,
    /// True while Nexus itself intends to transmit — the broker's disconnect fail-safe unkey
    /// stands down then (Nexus's own `Rig` is a client of this shim, and a transient
    /// reconnect must not steal the over). Same contract as `CivBackend::tx_intent`.
    tx_intent: Arc<AtomicBool>,
    /// Last mode OmniRig reported. A read failure serves this rather than inventing one; the
    /// probe judges health on `freq_hz`, which answers 0 for the same failure.
    last_mode: Mutex<Option<OmniMode>>,
    /// Why the last dial write was refused, in OmniRig's (or the COM layer's) words; `None` once a
    /// dial write takes. The rigctld answer can only say `RPRT -1`, so the radio loop reads the
    /// reason here ([`OmniDaemon::dial_refusal`]).
    dial_refusal: Mutex<Option<String>>,
    /// The one VFO-A selection ([`Self::select_vfo_a_once`]) is decided: sent, found not needed,
    /// or failed. Until then it is tried before each dial write.
    vfo_a_settled: AtomicBool,
    /// What was last sent to this OmniRig slot ([`Sent`], [`slot_memory`]).
    sent: Arc<Mutex<Sent>>,
    /// Held across a dial or split write, its wait included: what was sent before it stays what it
    /// was judged against. ⛔ Never taken by a key or an unkey.
    writing: Mutex<()>,
    /// A key is down: through this shim, or by the radio loop on another line
    /// ([`OmniDaemon::set_on_air`]). No write is held meanwhile, as the unkey waits behind it.
    keyed: AtomicBool,
    on_air: AtomicBool,
    /// The engine's stops, for the last look before a key ([`OmniDaemon::set_stop_tx`]).
    stop_tx: Mutex<Option<tempo_app::engine::StopTx>>,
    /// When a key was last let go: OmniRig's PTT reading may still show it for [`SETTLE`].
    key_up: Mutex<Option<Instant>>,
    /// The last split change asked for while the radio transmits ([`Self::hold_split`]).
    held: Mutex<Option<HeldSplit>>,
    /// When Nexus was last seen transmitting ([`OmniDaemon::set_tx_intent`]).
    last_tx: Mutex<Option<Instant>>,
    /// The last `s` answered on only because OmniRig has not read the radio's split yet
    /// ([`Self::split`]). The rigctld answer can only say `1`, so the radio loop reads it here
    /// ([`OmniDaemon::split_unread`]) to tell the operator why Fake It did not key.
    split_unread: AtomicBool,
    /// The last `t` was answered while OmniRig did not have the radio online: with what it last read,
    /// or "off" ([`OmniDaemon::ptt_unread`]).
    ptt_unread: AtomicBool,
    /// The last `m` was answered with the mode last read or sent, or "USB": OmniRig gave none
    /// ([`OmniDaemon::mode_unread`]).
    mode_unread: AtomicBool,
}

/// `m` locked, whatever a panicking holder left.
fn locked<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl OmniBackend {
    pub fn new(link: OmniLink, slot: RigSlot, tx_intent: Arc<AtomicBool>) -> Self {
        OmniBackend {
            link,
            slot,
            tx_intent,
            last_mode: Mutex::new(None),
            dial_refusal: Mutex::new(None),
            vfo_a_settled: AtomicBool::new(false),
            sent: Arc::default(),
            writing: Mutex::new(()),
            keyed: AtomicBool::new(false),
            on_air: AtomicBool::new(false),
            stop_tx: Mutex::new(None),
            key_up: Mutex::new(None),
            held: Mutex::new(None),
            last_tx: Mutex::new(None),
            split_unread: AtomicBool::new(false),
            ptt_unread: AtomicBool::new(false),
            mode_unread: AtomicBool::new(false),
        }
    }

    /// What was sent to this slot is remembered in `sent`, which outlives this connection.
    fn remembering(mut self, sent: Arc<Mutex<Sent>>) -> Self {
        self.sent = sent;
        self
    }

    /// The receive dial and the transmit dials (the last one, and any before it OmniRig may still
    /// show) of a split over on the air or just ended. A radio whose one
    /// `Freq` follows the transmitter shows the split TX dial during an over, and OmniRig goes on
    /// showing it until its next poll: never the receive dial, which the radio loop would take for
    /// the operator's QSY. WSJT-X 3.0.2 takes no `Freq` while PTT is on
    /// (`Transceiver/OmniRigTransceiver.cpp:537`).
    fn over_dials(&self) -> Option<(u64, Vec<u64>)> {
        let last_tx = *locked(&self.last_tx);
        let sent = locked(&self.sent);
        let (rx, tx) = sent.pair.filter(|_| within(last_tx, SETTLE))?;
        let mut txs = vec![tx];
        if let Some(b) = sent.b.as_ref().filter(|b| b.at.elapsed() < SETTLE) {
            txs.extend(&b.before);
        }
        Some((rx, txs))
    }

    /// Run `attempt` until it sends its write (`Some`). `None` = OmniRig would drop it now, so it is
    /// held for the reading to catch up, until `give_up` ([`Go::by`]), then refused. The radio on line
    /// is asked for before every try: OmniRig takes a write to one that is not, and drops it.
    fn send_when_kept<T>(
        &self,
        give_up: Instant,
        mut attempt: impl FnMut(Sent) -> Result<Option<T>, OmniError>,
    ) -> Result<T, NotSent> {
        loop {
            self.write_gate().map_err(NotSent::Gate)?;
            let sent = locked(&self.sent).clone();
            if let Some(done) = attempt(sent)? {
                return Ok(done);
            }
            if self.keyed.load(Ordering::Relaxed)
                || self.on_air.load(Ordering::Relaxed)
                || Instant::now() >= give_up
            {
                return Err(NotSent::Omni(OmniError::Com(
                    "OmniRig has not read the radio's last change yet, and would drop this one"
                        .into(),
                )));
            }
            std::thread::sleep(HOLD_STEP);
        }
    }

    /// ⭐ #676 — THE SPLIT TX DIAL, AS WSJT-X SENDS IT: 3.0.2 `Transceiver/OmniRigTransceiver.cpp:776`,
    /// `rig_->SetSplitMode (state ().frequency (), tx)`, the receive dial with it, which OmniRig
    /// turns into the rig file's own sequence (VFO A, both dials, split on).
    ///
    /// ⛔ `Err` means the over must not key. Besides a shut gate and a failed call, that is: a rig
    /// file that cannot do it ([`rig_file_takes_split`]); no receive dial to send; and a dial or a
    /// split on that OmniRig would drop against a reading from before the last one sent
    /// ([`Written::may_drop`]), which would leave the radio keying another frequency than the one
    /// Nexus was told it has.
    fn send_split_pair(&self, tx_hz: u64, go: &Go) -> Result<(), SetFault> {
        let went_out = Arc::new(Mutex::new(None));
        let sent = self.send_when_kept(go.by(), |sent| {
            let over = self.over_dials();
            let go = go.clone();
            let went_out = went_out.clone();
            self.link.call(move |c| {
                let params = c.vfo_params();
                split_rig_file(params)?;
                let read = c.freq_hz().ok().filter(|&hz| hz > 0);
                let read = match (over, read) {
                    (Some((rx, txs)), Some(hz)) if txs.contains(&hz) => Some(rx),
                    _ => read,
                };
                let rx_hz = match &sent.dial {
                    Some(d) => d.receive_dial(read),
                    None => read.ok_or_else(|| {
                        OmniError::Com("OmniRig reports no receive frequency to split from".into())
                    })?,
                };
                let (a, b) = c.vfo_dials();
                let split = c.split().ok();
                let (a_may, b_may) = split_dials_may_drop(params);
                if (a_may && Written::may_drop(&sent.a, rx_hz, a))
                    || (b_may && Written::may_drop(&sent.b, tx_hz, b))
                    || (split_may_drop(params) && Written::may_drop(&sent.split, true, split))
                {
                    return Ok(None);
                }
                // Marked before the go-ahead, and taken as gone out only by the go-ahead's own state
                // ([`Go::went_out`]), so no timing between the two leaves a write unnoted.
                *locked(&went_out) = Some((rx_hz, a, b, split));
                #[cfg(test)]
                c.before_go();
                go.send()?;
                #[cfg(test)]
                c.after_go();
                c.set_split_mode(rx_hz, tx_hz)?;
                Ok(Some((rx_hz, a, b, split)))
            })
        });
        let note = |(rx_hz, a, b, split)| {
            let mut sent = locked(&self.sent);
            Written::note(&mut sent.a, rx_hz, a);
            Written::note(&mut sent.b, tx_hz, b);
            Written::note_split(&mut sent.split, true, split);
        };
        match sent {
            Ok(went) => {
                note(went);
                let mut sent = locked(&self.sent);
                sent.pair = Some((went.0, tx_hz));
                sent.pair_at = Some(Instant::now());
                sent.tx_dial_unknown = go.lost(true);
                Ok(())
            }
            Err(e) => {
                if let NotSent::Omni(e) = &e {
                    // The caller hears only `RPRT -1`; the reason is for the log.
                    tempo_core::applog::info("cat", &format!("split transmit frequency: {e}"));
                }
                let lost = go.lost(false);
                // ⛔ ONE THAT WENT OUT IS NOTED AS ONE ANSWERED YES IS, whatever OmniRig answered: still
                // on its way (its call ran past the budget), or failed after OmniRig may have queued
                // it. A write after it that OmniRig would drop against its old reading (a split off)
                // is then held, not called done. Only one that never went out is not.
                let went = locked(&went_out).take().filter(|_| go.went_out());
                if let Some(went) = went {
                    note(went);
                }
                self.split_refused(lost);
                Err(e.fault())
            }
        }
    }

    /// The split write itself ([`RigBackend::try_set_split`]).
    fn write_split(&self, on: bool, go: &Go) -> Result<(), SetFault> {
        let pair = {
            let sent = locked(&self.sent);
            sent.pair
                .map(|(_, tx)| (tx, within(sent.pair_at, SAME_SPLIT_WRITES)))
        };
        if let Some((tx_hz, just_sent)) = pair.filter(|_| on) {
            return match self.write_gate() {
                Ok(()) if just_sent => Ok(()),
                _ => self.send_split_pair(tx_hz, go),
            };
        }
        let went = Arc::new(Mutex::new(None));
        let result = self.send_when_kept(go.by(), |sent| {
            let go = go.clone();
            let went = went.clone();
            self.link.call(move |c| {
                let params = c.vfo_params();
                if on {
                    split_rig_file(params)?;
                }
                let read = c.split().ok();
                if split_may_drop(params) && Written::may_drop(&sent.split, on, read) {
                    return Ok(None);
                }
                // Marked before the go-ahead, as in the pair ([`Self::send_split_pair`]).
                *locked(&went) = Some(read);
                #[cfg(test)]
                c.before_go();
                go.send()?;
                #[cfg(test)]
                c.after_go();
                // A split off OmniRig failed is not noted; a split on is (below).
                c.set_split(on).inspect_err(|_| {
                    if !on {
                        *locked(&went) = None;
                    }
                })?;
                Ok(Some(read))
            })
        });
        // ⭐ A SPLIT OFF ANSWERED YES ENDS AN UNKNOWN SPLIT, in time or not: with split off, VFO B does
        // not transmit, and a radio left in split transmits where whoever asked believed. One answered
        // no ends nothing (below). The radio loop holds its own keys for a split off it has no answer
        // to, and sends it again.
        match result {
            Ok(read) => {
                let lost = go.lost(true);
                let mut sent = locked(&self.sent);
                Written::note_split(&mut sent.split, on, read);
                if on {
                    sent.tx_dial_unknown |= lost;
                } else {
                    sent.pair = None;
                    sent.tx_dial_unknown = false;
                }
                Ok(())
            }
            Err(e) => {
                if let NotSent::Omni(e) = &e {
                    let what = if on { "on" } else { "off" };
                    tempo_core::applog::info("cat", &format!("split {what}: {e}"));
                }
                let lost = go.lost(false);
                // ⛔ ONE THAT WENT OUT AND IS STILL ON ITS WAY (its call ran past the budget) IS NOTED
                // AS ONE ANSWERED YES IS: OmniRig would drop the opposite write after it against a
                // reading from before, and say it was done. A split off OmniRig failed is not.
                //
                // ⛔ NOR IS A SPLIT ON THAT WENT OUT EVER LEFT UNNOTED, whatever came back and whoever
                // waits for it: OmniRig may fail the call after it has queued the write (its `safecall`
                // chain can report an error past `AddWriteCommand`), and the radio is then in split.
                // Left unnoted, the split off right behind it was sent against OmniRig's stale reading
                // of off, dropped, answered yes, and the key went out on VFO B. Noted, that split off
                // is held and refused until OmniRig reads the radio, and keys wait for it; the cost,
                // after a split on that truly never reached the radio, is a refused split off for up
                // to [`DROP_WINDOW`].
                let went = locked(&went)
                    .take()
                    .filter(|_| go.went_out() && (lost || on));
                if let Some(read) = went {
                    let mut sent = locked(&self.sent);
                    Written::note_split(&mut sent.split, on, read);
                    // ⛔ A split off still on its way ends no unknown split: OmniRig may yet fail it,
                    // and the radio stay in split on a VFO B nobody asked for, where a key from any
                    // program on the port would go out. Noted, it lets the radio loop's resend go
                    // out unheld, and that one answered yes ends it.
                    if !on {
                        sent.pair = None;
                    }
                }
                if on {
                    self.split_refused(lost);
                }
                Err(e.fault())
            }
        }
    }

    /// The split TX dial itself ([`RigBackend::try_set_split_freq`]).
    fn write_split_dial(&self, hz: u64, go: &Go) -> Result<(), SetFault> {
        if self.split_reads_as_sent(hz) {
            // ⭐ The radio reads in this split on this dial, which the asker now believes: where it
            // transmits is known again. The radio loop sends this before every Phone or CW key, so
            // a split write answered too late for it to be sure of ends here, at the next key.
            locked(&self.sent).tx_dial_unknown = false;
            return Ok(());
        }
        self.send_split_pair(hz, go)
    }

    /// Whether the radio is transmitting: keyed from here, or as OmniRig reads it (its own
    /// microphone, another OmniRig program), except where that reading may be from before the last
    /// key up.
    fn transmitting(&self) -> bool {
        self.keyed.load(Ordering::Relaxed)
            || self.on_air.load(Ordering::Relaxed)
            || (!within(*locked(&self.key_up), SETTLE)
                && self.link.call(|c| c.ptt()).unwrap_or(false))
    }

    /// ⭐ A SPLIT CHANGE ASKED FOR WHILE THE RADIO TRANSMITS WAITS FOR THE KEY TO GO UP: it would
    /// move the transmitter in the middle of an over. Only the last one asked for is kept, and
    /// [`Self::send_held_split`] sends it. `None` = the radio is not transmitting, and the change
    /// goes now, in place of any still kept.
    ///
    /// The program is answered `RPRT 0`, as Hamlib answers a write a radio takes and does later. A
    /// refusal reads as a fault of the radio: WSJT-X stops on one. It loses nothing by it, because
    /// no key is taken until the change has gone out ([`Self::set_ptt`]), and `s` goes on answering
    /// what the radio has. What can be refused now is: the radio off line, or a rig file that cannot
    /// split.
    fn hold_split(&self, change: HeldSplit) -> Option<Result<(), SetFault>> {
        if !self.transmitting() {
            *locked(&self.held) = None;
            return None;
        }
        if let Err(fault) = self.write_gate() {
            return Some(Err(fault));
        }
        if change != HeldSplit::Off && self.link.call(|c| split_rig_file(c.vfo_params())).is_err() {
            return Some(Err(SetFault::Refused));
        }
        let mut held = locked(&self.held);
        *held = Some(match (change, *held) {
            (HeldSplit::On, Some(HeldSplit::Dial(hz))) => HeldSplit::Dial(hz),
            _ => change,
        });
        Some(Ok(()))
    }

    /// Note which of the last writes OmniRig has now read back. Asked for only while one is open.
    fn confirm(&self) {
        let sent = locked(&self.sent).clone();
        let open = |w: &Option<Written<u64>>| w.as_ref().is_some_and(|w| !w.before.is_empty());
        if !(open(&sent.dial)
            || open(&sent.a)
            || open(&sent.b)
            || sent.split.as_ref().is_some_and(|w| !w.before.is_empty()))
            || self.require_online().is_err()
        {
            return;
        }
        let Ok((dial, (a, b), split)) = self
            .link
            .call(|c| Ok((c.freq_hz().ok(), c.vfo_dials(), c.split().ok())))
        else {
            return;
        };
        let mut now = locked(&self.sent);
        Written::confirm(&mut now.dial, sent.dial.map(|w| w.at), dial);
        Written::confirm(&mut now.a, sent.a.map(|w| w.at), a);
        Written::confirm(&mut now.b, sent.b.map(|w| w.at), b);
        Written::confirm(&mut now.split, sent.split.map(|w| w.at), split);
    }

    /// Send the split change [`Self::hold_split`] kept, once the radio has stopped transmitting. One
    /// that does not go out is said in the log, as any refused split write is; it is not kept on. A
    /// split off that does not go out leaves where the radio transmits unknown.
    fn send_held_split(&self) {
        if locked(&self.held).is_none() || self.transmitting() {
            return;
        }
        let _writing = locked(&self.writing);
        // Read again: a change asked for meanwhile went out in its place.
        let Some(change) = *locked(&self.held) else {
            return;
        };
        let go = Go::new(false);
        let result = match change {
            HeldSplit::Off => self.write_split(false, &go),
            HeldSplit::On => self.write_split(true, &go),
            HeldSplit::Dial(hz) => self.write_split_dial(hz, &go),
        };
        // ⛔ A KEPT SPLIT OFF THAT DID NOT GO OUT LEAVES THE TRANSMIT DIAL UNKNOWN: its asker was
        // answered yes, and the radio may still be in split, on a VFO B nobody now believes in. No
        // key until a split off is answered yes or OmniRig reads split off ([`Self::set_ptt`]). A
        // kept split on that did not go out leaves the radio where its asker believes it is not:
        // `write_split` marks that where the last split write was on, and where it was off the radio
        // is simplex, and the radio loop sends its pair again before its own keys.
        if result.is_err() && change == HeldSplit::Off {
            locked(&self.sent).tx_dial_unknown = true;
        }
        let mut held = locked(&self.held);
        if *held == Some(change) {
            *held = None;
        }
    }

    /// A split write did not go out, or went out unanswered (`lost`, [`Go::lost`]). With split on at
    /// the radio, or perhaps on, where it transmits is unknown.
    fn split_refused(&self, lost: bool) {
        let mut sent = locked(&self.sent);
        sent.pair = None;
        sent.tx_dial_unknown |= lost || sent.split.as_ref().is_some_and(|s| s.last);
    }

    /// ⭐ SPLIT TURNED OFF AT THE RADIO ENDS A SPLIT WHOSE TRANSMIT DIAL IS UNKNOWN
    /// ([`Sent::tx_dial_unknown`], cleared here when true): OmniRig reads split off, from a rig file
    /// that reads split, and that reading cannot be one from before the last split write. That is the
    /// judgment a split off is sent on ([`Written::may_drop`]): a split on that may not have been read
    /// yet keeps a reading of off from proving anything, until OmniRig has read the radio in it.
    ///
    /// Nothing is proved:
    /// * with no split write remembered (a new OmniRig.exe that Nexus saw start, whose copy may not
    ///   have read the radio yet);
    /// * by a split OmniRig has not read ([`split_from_param`]), nor from a rig file whose status
    ///   flags never set OmniRig's `Split` (`pmSplitOn`/`pmSplitOff`: one that reads split only
    ///   as a VFO pair leaves it unread for good);
    /// * when the last split write noted was a split off OmniRig already read off as it went out,
    ///   whether or not it was answered yes: a reading of off is then the one it was sent against,
    ///   however old. The unknown split is then either that split off itself, still on its way
    ///   (OmniRig may yet fail it), or a split on after it that never went out, which is
    ///   never noted. Split turned off at the radio
    ///   does not end it; a split off answered yes does, as SPLIT in Nexus or the radio loop's own
    ///   resend sends one;
    /// * when a split write was noted while the split was being read (another program on the port):
    ///   the reading is judged against a record that no longer stands, and the next key judges
    ///   afresh.
    fn split_reads_off(&self) -> bool {
        let Some(split) = locked(&self.sent).split.clone() else {
            return false;
        };
        if !split.last && split.read_already {
            return false;
        }
        let at = split.at;
        let off = self
            .link
            .call(move |c| {
                let reads = c
                    .vfo_params()
                    .and_then(|p| p.readable)
                    .is_some_and(|r| r & (param::PM_SPLITON | param::PM_SPLITOFF) != 0);
                let read = c.split().ok();
                Ok(reads && read == Some(false) && !Written::may_drop(&Some(split), false, read))
            })
            .unwrap_or(false);
        let off = off && {
            let mut sent = locked(&self.sent);
            let unchanged = sent.split.as_ref().is_some_and(|w| w.at == at);
            if unchanged {
                sent.tx_dial_unknown = false;
            }
            unchanged
        };
        if off {
            tempo_core::applog::info(
                "cat",
                "the radio reads split off: where it transmits is known again",
            );
        }
        off
    }

    /// Whether OmniRig's own readings show the radio in the split last sent, on this TX dial: there
    /// is nothing to write again. Never true where the rig file does not read both.
    fn split_reads_as_sent(&self, tx_hz: u64) -> bool {
        let sent = locked(&self.sent).clone();
        if sent.pair.is_none_or(|(_, tx)| tx != tx_hz) || self.write_gate().is_err() {
            return false;
        }
        self.link
            .call(move |c| {
                let params = c.vfo_params();
                let reads = |bit| {
                    params
                        .and_then(|p| p.readable)
                        .is_some_and(|r| r & bit != 0)
                };
                Ok(reads(param::PM_FREQB)
                    && reads(SPLIT_PARAMS)
                    && !params.is_some_and(|p| vfo_is_b(p.vfo))
                    && c.vfo_dials().1 == Some(tx_hz)
                    && c.split()?)
            })
            .unwrap_or(false)
    }

    /// ⭐ #161 — WHEN THE RIG FILE CANNOT READ THE VFO, SELECT VFO A ONCE, AS WSJT-X DOES
    /// ([`pin_vfo_a`]; WSJT-X 3.0.2 `OmniRigTransceiver.cpp` `do_start`, lines 228-235), so the
    /// `FreqA` writes that follow land on the VFO the operator is on.
    ///
    /// Tried at connect and before each dial write until it is settled, and judged afresh each
    /// time from OmniRig's live `Vfo` and params, so a VFO OmniRig has read since is left alone.
    ///
    /// ⚠️ NEVER DURING AN OVER. Not while Nexus intends to transmit, and not unless the radio reads
    /// un-keyed (an unreadable PTT counts as keyed). A dial write from any shim client — another
    /// program's included — can arrive mid-over, and a VFO selection there could move the TX VFO.
    /// It then stays pending and goes before the next dial write after the unkey. Nor while
    /// OmniRig does not have the radio online, when its `Vfo` reads unknown for every rig file.
    fn select_vfo_a_once(&self) {
        if self.vfo_a_settled.load(Ordering::Relaxed) || self.tx_intent.load(Ordering::Relaxed) {
            return;
        }
        // Ok(true) = settled; Ok(false) = not now.
        let settled = self.link.call(|c| {
            if !c.status().is_ok_and(|(st, _)| st.online()) {
                return Ok(false);
            }
            let Some(p) = c.vfo_params() else {
                return Ok(true);
            };
            if !matches!(c.ptt(), Ok(false)) {
                return Ok(false);
            }
            if pin_vfo_a(p.vfo, p.readable, p.writeable) {
                // A failed selection is not retried: the dial write refuses or lands as it would.
                let _ = c.select_vfo_a();
            }
            Ok(true)
        });
        if matches!(settled, Ok(true)) {
            self.vfo_a_settled.store(true, Ordering::Relaxed);
        }
    }

    /// Why the last dial write was refused, when it was (#161). See the field.
    pub fn dial_refusal(&self) -> Option<String> {
        self.dial_refusal
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    /// The last split read answered on only because OmniRig has not read it yet. See the field.
    pub fn split_unread(&self) -> bool {
        self.split_unread.load(Ordering::Relaxed)
    }

    /// The slot this backend drives (operator-facing text).
    pub fn slot(&self) -> RigSlot {
        self.slot
    }

    /// OmniRig's status for this slot, as a sentence — `Ok(())` when it is online.
    ///
    /// Every WRITE goes through this first (the dial, the mode and the split as
    /// [`Self::write_gate`]).
    /// OmniRig accepts a write to an offline rig and drops it, so without the gate a dial move
    /// (or a key-down) would answer `RPRT 0` and do nothing at all: the "healthy pill, dead
    /// radio" failure this project keeps paying for.
    pub fn require_online(&self) -> Result<(), OmniError> {
        let slot = self.slot;
        let (st, text) = self.status()?;
        if st.online() {
            return Ok(());
        }
        locked(&self.sent).was_offline = true;
        let text = if text.trim().is_empty() {
            st.describe(slot)
        } else {
            format!("{} — {}", st.describe(slot), text.trim())
        };
        Err(OmniError::RigOffline(text))
    }

    /// OmniRig's status for this slot, noting in the slot's memory whether OmniRig's server itself
    /// has gone ([`Sent::server_lost`], [`OmniError::ServerGone`]). A call that ran out of its budget,
    /// a link already stopped, or any other COM failure (a server still running may turn a call away
    /// while busy) says nothing either way about OmniRig.exe and changes nothing.
    fn status(&self) -> Result<(OmniStatus, String), OmniError> {
        let read = self.link.call(|c| Ok(c.status()))?;
        let mut sent = locked(&self.sent);
        match &read {
            Ok(_) => sent.server_lost = false,
            Err(OmniError::ServerGone(_)) => sent.server_lost = true,
            // A failure from a server that may still be running says nothing about its copy.
            Err(_) => {}
        }
        read
    }

    /// [`Self::require_online`] for a dial, mode or split write, as the rigctld answer it becomes.
    /// OmniRig saying the rig is not responding is the radio not answering (`RPRT -5`), which the
    /// radio loop words and counts as silence; every other "no" (not configured, switched off in
    /// OmniRig, its port held by another program, a status read that failed) stays the refusal
    /// it always was (`RPRT -1`). Either way nothing is written.
    fn write_gate(&self) -> Result<(), SetFault> {
        let fault = match self.status() {
            Ok((st, _)) if st.online() => {
                locked(&self.sent).back_online();
                return Ok(());
            }
            Ok((OmniStatus::NotResponding, _)) => SetFault::NoAnswer,
            _ => SetFault::Refused,
        };
        locked(&self.sent).was_offline = true;
        Err(fault)
    }
}

impl RigBackend for OmniBackend {
    fn owner_transmitting(&self) -> bool {
        self.tx_intent.load(Ordering::Relaxed)
    }

    fn freq_hz(&self) -> u64 {
        // 0 = "no honest reading", the same answer `CivBackend` gives a dead link. `Rig::
        // read_freq` rejects 0, so a failure surfaces as a CAT error instead of a green pill
        // reading 0.000 MHz.
        if self.require_online().is_err() {
            return 0;
        }
        let read = self.link.call(|c| c.freq_hz()).unwrap_or(0);
        match self.over_dials() {
            Some((rx, txs)) if txs.contains(&read) => rx,
            // A dial from before the last write is not the operator's knob: taken for one, it undid
            // a spot or a satellite picked with a split, whose write is followed by this read.
            _ if read > 0 => locked(&self.sent)
                .dial
                .as_ref()
                .map_or(read, |d| d.receive_dial(Some(read))),
            _ => read,
        }
    }

    fn mode(&self) -> (String, u32) {
        let read = self.link.call(|c| c.mode()).ok().flatten();
        self.mode_unread.store(read.is_none(), Ordering::Relaxed);
        let mut cache = self
            .last_mode
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if read.is_some() {
            *cache = read;
        }
        // Passband 0 = unknown to a Hamlib client. OmniRig's v1 interface has no filter
        // width, so reporting a number would be inventing one.
        match *cache {
            Some(m) => (m.to_rigctld().to_string(), 0),
            None => ("USB".to_string(), 0),
        }
    }

    fn ptt(&self) -> bool {
        let read = self
            .link
            .call(|c| Ok((c.ptt()?, c.status().is_ok_and(|(st, _)| st.online()))));
        let heard = matches!(read, Ok((_, true)));
        self.ptt_unread.store(!heard, Ordering::Relaxed);
        read.is_ok_and(|(on, _)| on)
    }

    /// ⛔ A SPLIT OMNIRIG HAS NOT READ ANSWERS ON where the rig file reads split (or will not say),
    /// so Split Operation Fake It refuses to key, and asks again, until OmniRig reads it: answered
    /// off, a radio still in split keyed on VFO B. A rig file that never reads split answers off,
    /// and so does one with only one of the two split flags: OmniRig writes `Split` only when a
    /// status flag matches, so that one may never read a simplex radio off.
    fn split(&self) -> bool {
        use param::{PM_SPLITOFF, PM_SPLITON};
        const BOTH: i32 = PM_SPLITON | PM_SPLITOFF;
        let (on, unread) = self
            .link
            .call(|c| {
                Ok(match c.split() {
                    Ok(on) => (on, false),
                    Err(_) => {
                        let reads = c
                            .vfo_params()
                            .and_then(|p| p.readable)
                            .is_none_or(|r| r & BOTH == BOTH);
                        (reads, reads)
                    }
                })
            })
            .unwrap_or((false, false));
        // Once per unread spell, not on every poll.
        if self.split_unread.swap(unread, Ordering::Relaxed) != unread && unread {
            tempo_core::applog::info(
                "cat",
                "OmniRig has not read the radio's split yet, so it counts as on until it has: \
                 with Split Operation Fake It nothing keys meanwhile, and each refusal is logged \
                 as the split reading on",
            );
        }
        on
    }

    fn set_freq(&self, hz: u64) -> bool {
        self.try_set_freq(hz).is_ok()
    }

    /// The dial write, behind [`OmniBackend::write_gate`]. A COM write that fails is a refusal, and
    /// so is one OmniRig would drop ([`OmniBackend::send_when_kept`]): only a rig file with no
    /// command for `Freq` writes a VFO's own dial, which OmniRig skips against its reading.
    fn try_set_freq(&self, hz: u64) -> Result<(), SetFault> {
        let go = Go::new(true);
        let _writing = locked(&self.writing);
        // A refusal at the gate has its own cause: never let an older reason stand in for it.
        *self
            .dial_refusal
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = None;
        let result = self.send_when_kept(go.by(), |sent| {
            self.select_vfo_a_once();
            let go = go.clone();
            self.link.call(move |c| {
                let params = c.vfo_params();
                let on_b = params.is_some_and(|p| vfo_is_b(p.vfo));
                let (a, b) = c.vfo_dials();
                let (vfo, vfo_read, bit) = if on_b {
                    (&sent.b, b, param::PM_FREQB)
                } else {
                    (&sent.a, a, param::PM_FREQA)
                };
                let skips = params.is_some_and(|p| {
                    p.writeable.is_some_and(|w| w & param::PM_FREQ == 0)
                        && p.readable.is_none_or(|r| r & bit != 0)
                });
                if skips && Written::may_drop(vfo, hz, vfo_read) {
                    return Ok(None);
                }
                let read = c.freq_hz().ok().filter(|&hz| hz > 0);
                go.send()?;
                c.set_freq_hz(hz)?;
                Ok(Some((read, on_b, vfo_read)))
            })
        });
        // Nothing is sent after this. A dial that went out unanswered is read back as the radio's.
        let _ = go.lost(result.is_ok());
        if let Ok((read, on_b, vfo_read)) = &result {
            let mut sent = locked(&self.sent);
            Written::note(&mut sent.dial, hz, *read);
            let vfo = if *on_b { &mut sent.b } else { &mut sent.a };
            Written::note(vfo, hz, *vfo_read);
            // A split TX dial belongs to the receive dial it was sent with.
            sent.pair = None;
        }
        result.map(|_| ()).map_err(|e| {
            if let NotSent::Omni(e) = &e {
                *locked(&self.dial_refusal) = Some(e.to_string());
            }
            e.fault()
        })
    }

    fn set_mode(&self, mode: &str, passband_hz: u32) -> bool {
        self.try_set_mode(mode, passband_hz).is_ok()
    }

    /// The mode write, behind [`OmniBackend::write_gate`]. A COM write that fails is a refusal.
    fn try_set_mode(&self, mode: &str, _passband_hz: u32) -> Result<(), SetFault> {
        // An unmappable mode word is REFUSED, never approximated — see `OmniMode`.
        let Some(m) = OmniMode::from_rigctld(mode) else {
            return Err(SetFault::Refused);
        };
        self.write_gate()?;
        // ⭐ A DATA WORD ON A RADIO WITH NO DATA SUBMODE IS PLAIN SSB (#524). OmniRig's stock rig
        // files for those radios send `pmDIG_U`/`pmDIG_L` as the radio's FSK or RTTY mode (the
        // TS-480's is `MD9;`, FSK-R), where sound-card audio radiates nothing, so every FT8 band
        // change and key-down put a TS-480 in FSK-R. Their one path for a sound-card mode is plain
        // SSB through the accessory jack. The FT-1000MP has a data mode, but its stock file sends
        // these as RTTY all the same (#676). Only the DATA words: `RTTY` is FSK RTTY asking for that
        // very FSK mode, and keeps it. Read off the rig file in use at each mode write, so a
        // file changed in OmniRig is followed (`tempo_app::rig_modes`, the list and its sources).
        let data = tempo_app::rig_modes::data_word(mode).is_some();
        let m = self
            .link
            .call(move |c| {
                let plain = data
                    && c.rig_type().is_some_and(|t| {
                        tempo_app::rig_modes::omnirig_rig_type_has_no_data_submode(&t)
                    });
                let m = match m {
                    OmniMode::DigU if plain => OmniMode::SsbU,
                    OmniMode::DigL if plain => OmniMode::SsbL,
                    m => m,
                };
                c.set_mode(m).map(|()| m)
            })
            .map_err(|_| SetFault::Refused)?;
        *self
            .last_mode
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(m);
        Ok(())
    }

    fn set_ptt(&self, on: bool) -> bool {
        // ⚠️ TX SAFETY: an UNKEY is attempted even when the status read says the rig is
        // offline. `require_online` costs a COM round-trip and can fail for reasons that have
        // nothing to do with whether the radio is keyed; refusing an unkey on that basis would
        // be the one direction of this gate that can leave a transmitter on the air. A key-DOWN
        // still needs the gate: keying a rig OmniRig is not driving would answer RPRT 0 while
        // nothing happens.
        if on && self.require_online().is_err() {
            return false;
        }
        // ⛔ Nor a key while split is on at the radio and the transmit dial last asked for was
        // refused: it would go out of wherever VFO B was left. Split turned off at the radio since,
        // and read so by OmniRig, ends that.
        if on && locked(&self.sent).tx_dial_unknown && !self.split_reads_off() {
            tempo_core::applog::info(
                "cat",
                "not keyed: the radio is in split and did not take its last transmit frequency",
            );
            return false;
        }
        // Nor one that would overtake a split change kept from the over before it.
        if on && locked(&self.held).is_some() {
            tempo_core::applog::info(
                "cat",
                "not keyed: a split change asked for during the last transmission has not gone out",
            );
            return false;
        }
        if on {
            self.keyed.store(true, Ordering::Relaxed);
        }
        // ⛔ The last look at Stop TX and TX Off, on the worker's thread: the call can wait there
        // behind another. Never for an unkey.
        let stop = locked(&self.stop_tx).clone().filter(|_| on);
        let taken = self
            .link
            .call(move |c| {
                if stop.is_some_and(|stop| stop.overtook()) {
                    return Err(OmniError::Com(crate::rig::STOPPED.into()));
                }
                c.set_ptt(on)
            })
            .is_ok();
        if !on && taken {
            *locked(&self.key_up) = Some(Instant::now());
            self.keyed.store(false, Ordering::Relaxed);
        }
        taken
    }

    fn set_split(&self, on: bool, tx_vfo: &str) -> Option<bool> {
        self.try_set_split(on, tx_vfo).map(|r| r.is_ok())
    }

    /// The split write, behind [`OmniBackend::write_gate`]. A COM write that fails is a refusal.
    ///
    /// ⭐ SPLIT ON SENDS THE TX DIAL AGAIN when one was set for this receive dial (#676). The radio
    /// loop sends `S 1` last before every over and skips an `I` this shim has already answered, but
    /// that answer was OmniRig's, not the radio's: a write lost on the way, or skipped against a
    /// poll that had not caught up, would leave every later over on a stale VFO B. WSJT-X 3.0.2
    /// sends the pair before every key (`Transceiver/TransceiverBase.cpp:167`, "or about to tx
    /// split").
    ///
    /// ⛔ SPLIT ON IS REFUSED AT ONCE WHERE THE RIG FILE CANNOT SPLIT ([`rig_file_takes_split`]). Its
    /// `I` would be, and the radio would be left in split on whatever VFO B holds.
    ///
    /// ⛔ SPLIT OFF IS SENT AS ALWAYS, `Split = PM_SPLITOFF`, which moves no dial. While OmniRig's
    /// poll does not yet show the split just turned on it would drop that write, so it is held for
    /// the reading, as split on is against a split just turned off, then refused: the radio loop
    /// then still owes the split off, keys nothing, and sends it again.
    fn try_set_split(&self, on: bool, _tx_vfo: &str) -> Option<Result<(), SetFault>> {
        let go = Go::new(true);
        let _writing = locked(&self.writing);
        let change = if on { HeldSplit::On } else { HeldSplit::Off };
        Some(
            self.hold_split(change)
                .unwrap_or_else(|| self.write_split(on, &go)),
        )
    }

    fn set_split_freq(&self, hz: u64) -> Option<bool> {
        self.try_set_split_freq(hz).map(|r| r.is_ok())
    }

    /// The split TX dial ([`OmniBackend::send_split_pair`]), with nothing written when OmniRig
    /// already reads the radio on it: the radio loop asks for the dial it has before a Phone or CW
    /// key, and `SetSplitMode` also turns RIT off.
    fn try_set_split_freq(&self, hz: u64) -> Option<Result<(), SetFault>> {
        let go = Go::new(true);
        let _writing = locked(&self.writing);
        Some(
            self.hold_split(HeldSplit::Dial(hz))
                .unwrap_or_else(|| self.write_split_dial(hz, &go)),
        )
    }

    /// UNKNOWN: the shim reads no receive range through its COM boundary ([`OmniRigClient`]),
    /// so it declares none, and `\dump_state` carries an empty RX list, which Nexus's reader
    /// takes as unknown: every caller fails open, and the radio is tuned and answers for itself.
    /// Left at the trait's `None`, the reply carried the CAT broker's wide row for WSJT-X, and the
    /// app took 135.7 kHz to 1.3 GHz as this radio's range.
    fn rx_ranges(&self) -> Option<Vec<(u64, u64)>> {
        Some(Vec::new())
    }
}

// ---------------------------------------------------------------------------------------
// The daemon
// ---------------------------------------------------------------------------------------

/// **What listens on the radio's rigctld TCP port** when its connection type is OmniRig.
///
/// Same shape and the same contract as [`crate::civ::broker::CivDaemon`]: bind
/// `127.0.0.1:<the radio's own rigctld_port>` (the per-radio port scheme, validated pairwise
/// distinct by `settings::validate_radio_ports` — no second allocation scheme exists), serve
/// [`serve_connection`] per client against one shared backend, and key the rig DOWN at Drop.
pub struct OmniDaemon {
    slot: RigSlot,
    /// Where the rigctld listener is bound: `tcp_port`, or the port the OS chose for 0.
    local_addr: std::net::SocketAddr,
    stop: Arc<AtomicBool>,
    tcp_thread: Option<std::thread::JoinHandle<()>>,
    /// Sends a split change kept during a transmission ([`OmniBackend::send_held_split`]), and
    /// notes what OmniRig has read back ([`OmniBackend::confirm`]).
    held_thread: Option<std::thread::JoinHandle<()>>,
    /// Held for its `Drop` alone: it stops and joins the COM apartment thread. Never read.
    _worker: OmniWorker,
    backend: Arc<OmniBackend>,
    tx_intent: Arc<AtomicBool>,
}

impl OmniDaemon {
    /// Start against a caller-supplied COM client factory. The factory runs on the worker
    /// thread — this is the seam the Linux tests drive with a mock. Tests only: it starts with a
    /// memory of its own ([`slot_memory`] is the production one, through [`Self::start_on_slot`]).
    #[cfg(test)]
    pub(crate) fn start_with(
        factory: Box<dyn FnOnce() -> Result<Box<dyn OmniRigClient>, OmniError> + Send>,
        slot: RigSlot,
        tcp_port: u16,
    ) -> std::io::Result<OmniDaemon> {
        Self::start_remembering(factory, slot, tcp_port, Arc::default())
    }

    /// [`Self::start_with`], remembering what was sent to the slot in `sent`.
    fn start_remembering(
        factory: Box<dyn FnOnce() -> Result<Box<dyn OmniRigClient>, OmniError> + Send>,
        slot: RigSlot,
        tcp_port: u16,
        sent: Arc<Mutex<Sent>>,
    ) -> std::io::Result<OmniDaemon> {
        // OmniRig.exe ended under the connection before: a new one reads the radio afresh.
        {
            let mut sent = locked(&sent);
            if sent.server_lost {
                sent.server_restarted();
            }
        }
        let (link, worker) = OmniWorker::start(factory).map_err(std::io::Error::from)?;
        let listener = std::net::TcpListener::bind(("127.0.0.1", tcp_port))?;
        let local_addr = listener.local_addr()?;
        listener.set_nonblocking(true)?;
        let tx_intent = Arc::new(AtomicBool::new(false));
        let backend = Arc::new(OmniBackend::new(link, slot, tx_intent.clone()).remembering(sent));
        // At connect, as WSJT-X does, when OmniRig already has the radio online.
        backend.select_vfo_a_once();
        let served: Arc<dyn RigBackend> = backend.clone();
        let stop = Arc::new(AtomicBool::new(false));
        let tcp_thread = {
            let stop = stop.clone();
            std::thread::Builder::new()
                .name("omnirig-tcp".into())
                .spawn(move || {
                    while !stop.load(Ordering::Relaxed) {
                        match listener.accept() {
                            Ok((stream, _)) => {
                                // WINDOWS GOTCHA (the CI-V daemon paid for this one): WinSock
                                // accept() INHERITS the listener's non-blocking mode, and this
                                // listener is non-blocking so the loop can poll `stop`. Without
                                // the reset, every accepted connection's first idle read hits
                                // WouldBlock, `serve_connection` treats it as an error, and the
                                // client churns reconnects — which, mid-key, trips the
                                // disconnect fail-safe and unkeys the radio.
                                let _ = stream.set_nonblocking(false);
                                let _ = stream.set_nodelay(true);
                                let b = Arc::clone(&served);
                                std::thread::spawn(move || serve_connection(stream, b));
                            }
                            // Transient accept errors must NOT kill the listener, or a healthy
                            // daemon turns permanently connection-refused.
                            Err(_) => std::thread::sleep(Duration::from_millis(50)),
                        }
                    }
                })
                .map_err(std::io::Error::other)?
        };
        let held_thread = {
            let (stop, backend) = (stop.clone(), backend.clone());
            std::thread::Builder::new()
                .name("omnirig-split".into())
                .spawn(move || {
                    let mut looked = Instant::now();
                    while !stop.load(Ordering::Relaxed) {
                        backend.send_held_split();
                        if looked.elapsed() >= CONFIRM_EVERY {
                            backend.confirm();
                            looked = Instant::now();
                        }
                        std::thread::sleep(HOLD_STEP);
                    }
                })
                .map_err(std::io::Error::other)?
        };
        Ok(OmniDaemon {
            slot,
            local_addr,
            stop,
            tcp_thread: Some(tcp_thread),
            held_thread: Some(held_thread),
            _worker: worker,
            backend,
            tx_intent,
        })
    }

    /// Start against the real OmniRig COM server (the production entry).
    pub fn start(slot: RigSlot, tcp_port: u16) -> std::io::Result<OmniDaemon> {
        Self::start_on_slot(Box::new(move || connect(slot)), slot, tcp_port)
    }

    /// [`Self::start_with`], carrying what was sent to this OmniRig slot over from the connection
    /// before ([`slot_memory`]).
    fn start_on_slot(
        factory: Box<dyn FnOnce() -> Result<Box<dyn OmniRigClient>, OmniError> + Send>,
        slot: RigSlot,
        tcp_port: u16,
    ) -> std::io::Result<OmniDaemon> {
        Self::start_remembering(factory, slot, tcp_port, slot_memory(slot))
    }

    /// False once the COM worker has gone (OmniRig closed / the object died).
    pub fn is_alive(&self) -> bool {
        self.backend.link.is_alive()
    }

    /// The slot this daemon drives.
    pub fn slot(&self) -> RigSlot {
        self.slot
    }

    /// The address the rigctld listener is bound to — see `CivDaemon::local_addr`: a test
    /// starts on port 0 and reads the port here, never by probing `:0` and letting go.
    pub fn local_addr(&self) -> std::net::SocketAddr {
        self.local_addr
    }

    /// Why the last dial write was refused, in OmniRig's words (#161); `None` once one takes.
    pub fn dial_refusal(&self) -> Option<String> {
        self.backend.dial_refusal()
    }

    /// The last PTT read says nothing of the radio now ([`OmniBackend::ptt_unread`]): see
    /// `CivDaemon::ptt_unread`.
    pub fn ptt_unread(&self) -> bool {
        self.backend.ptt_unread.load(Ordering::Relaxed)
    }

    /// The last mode read says nothing of the radio: a rig file need not read one
    /// ([`OmniBackend::mode_unread`]).
    pub fn mode_unread(&self) -> bool {
        self.backend.mode_unread.load(Ordering::Relaxed)
    }

    /// The last split read answered on only because OmniRig has not read the radio's split yet.
    pub fn split_unread(&self) -> bool {
        self.backend.split_unread()
    }

    /// Whether a key is refused because the radio may be in a split whose transmit dial is unknown
    /// ([`Sent::tx_dial_unknown`]), so the PTT line can say it is the split. The rigctld answer only
    /// says `RPRT -1`.
    pub fn split_unknown(&self) -> bool {
        locked(&self.backend.sent).tx_dial_unknown
    }

    /// OmniRig's own status sentence for this slot — what the CAT pill shows when the shim is
    /// up but the radio is not. `Ok(())` when it is online.
    pub fn health(&self) -> Result<(), OmniError> {
        self.backend.require_online()
    }

    /// Tell the shim whether Nexus itself is transmitting, so the broker's disconnect
    /// fail-safe unkey stands down while we are on the air. Same call as
    /// `CivDaemon::set_tx_intent`.
    pub fn set_tx_intent(&self, on: bool) {
        self.tx_intent.store(on, Ordering::Relaxed);
        if on {
            *locked(&self.backend.last_tx) = Some(Instant::now());
        }
    }

    /// The engine's stops: a key one has overtaken is not sent.
    pub fn set_stop_tx(&self, stop: tempo_app::engine::StopTx) {
        *locked(&self.backend.stop_tx) = Some(stop);
    }

    /// Tell the shim whether the radio loop has a key down, on whatever line keys the radio: a write
    /// is then refused rather than held, so nothing waits in front of the unkey. Unlike
    /// [`Self::set_tx_intent`], never ahead of a key: a split write before one may wait.
    pub fn set_on_air(&self, on: bool) {
        if self.backend.on_air.swap(on, Ordering::Relaxed) && !on {
            *locked(&self.backend.key_up) = Some(Instant::now());
        }
    }
}

impl Drop for OmniDaemon {
    fn drop(&mut self) {
        // TX SAFETY: a rig keyed through OmniRig stays keyed when we merely go away — send a
        // best-effort key-up FIRST, while the worker is still serving. Idempotent, and it
        // covers every teardown path (rig rebuild, monitor recycle, handoff, app exit).
        if self.backend.link.is_alive() {
            let _ = self.backend.link.call(|c| c.set_ptt(false));
        }
        self.stop.store(true, Ordering::Relaxed);
        for t in [self.tcp_thread.take(), self.held_thread.take()]
            .into_iter()
            .flatten()
        {
            let _ = t.join();
        }
        // `OmniWorker`'s own Drop stops and joins the COM thread — it does not wait for the
        // job channel to close, because a live client connection still holds a backend clone.
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::rigctld_server::{handle_command, Handled};
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpStream;
    use std::sync::Mutex as StdMutex;

    /// ⭐ ISSUES #144 / #161 / D#150 / D#196 — the DIAL CHOICE, which is the whole decidable
    /// half of the OmniRig frequency bug. The COM plumbing around it compiles only on Windows;
    /// this rule does not, deliberately, because a Windows-only fix with no test on the dev box
    /// is how the bug shipped in the first place.
    #[test]
    fn the_dial_falls_back_to_the_per_vfo_frequencies_and_never_fabricates_a_zero() {
        // THE REPORTED CASE: a rig file with no `pmFreq`, so OmniRig leaves `Freq` at zero and
        // only the per-VFO properties carry the dial. This read 0 — a dead radio, as far as the
        // CAT layer could tell — while WSJT-X on the same slot worked.
        assert_eq!(
            pick_dial_hz(Some(0), Some(14_074_000), Some(14_080_000)),
            Some(14_074_000),
            "a zero Freq must fall through to VFO A, not be served as the dial"
        );
        // …and the same when the property is not on the object at all.
        assert_eq!(pick_dial_hz(None, Some(14_074_000), None), Some(14_074_000));
        // B only — the one number there is, so it is the answer.
        assert_eq!(
            pick_dial_hz(Some(0), Some(0), Some(432_100_000)),
            Some(432_100_000)
        );

        // CONTROL: a rig file that DOES define pmFreq is unchanged — `Freq` wins outright, so
        // this fix cannot move a dial that was already right.
        assert_eq!(
            pick_dial_hz(Some(7_074_000), Some(14_074_000), Some(21_074_000)),
            Some(7_074_000),
            "Freq wins when it has a value — today's behaviour for every rig that worked"
        );

        // NOTHING USABLE IS NOT 0 Hz. The caller turns None into a CAT error; a fabricated
        // 0.000 MHz dial beside a green pill is the failure this must never become.
        assert_eq!(pick_dial_hz(Some(0), Some(0), Some(0)), None);
        assert_eq!(pick_dial_hz(None, None, None), None);
        // A negative is not a frequency either (OmniRig's dial is a signed 32-bit Hz value).
        assert_eq!(pick_dial_hz(Some(-1), None, None), None);
    }

    /// ⭐ ISSUE #161 — a band change on an OmniRig rig whose file has no writable `pmFreq` never
    /// reached the radio: OmniRig accepts a `Freq` write it has no command for, sends nothing and
    /// reports success, so the next poll read the old dial back and the band picker snapped to it.
    /// The rule is WSJT-X's (`OmniRigTransceiver::do_frequency`): `Freq` when the rig file writes
    /// it, else the VFO the radio is on, else refuse out loud.
    #[test]
    fn a_dial_set_goes_to_the_property_the_rig_file_can_write() {
        use param::*;
        // THE REPORTED CASE: per-VFO commands only, radio on VFO A (or OmniRig not saying).
        let per_vfo = PM_FREQA | PM_FREQB | PM_VFOA | PM_VFOB;
        assert_eq!(
            pick_dial_write(Some(per_vfo), false),
            Some(DialWrite::FreqA)
        );
        // …on VFO B, the B property, so the VFO the operator is listening on moves.
        assert_eq!(pick_dial_write(Some(per_vfo), true), Some(DialWrite::FreqB));

        // CONTROL: a rig file that writes plain `Freq` keeps today's write, whatever the VFO.
        let plain = PM_FREQ | PM_FREQA | PM_FREQB;
        assert_eq!(pick_dial_write(Some(plain), false), Some(DialWrite::Freq));
        assert_eq!(pick_dial_write(Some(plain), true), Some(DialWrite::Freq));
        // …and so does a server whose WriteableParams cannot be read: no new guess.
        assert_eq!(pick_dial_write(None, true), Some(DialWrite::Freq));

        // NEVER THE OTHER VFO. On B with only FreqA writable (or on A with only FreqB), writing
        // would move a frequency the operator did not ask to move: refuse instead.
        assert_eq!(pick_dial_write(Some(PM_FREQA), true), None);
        assert_eq!(pick_dial_write(Some(PM_FREQB), false), None);
        // Nothing writable at all is a refusal, not a silent success.
        assert_eq!(pick_dial_write(Some(PM_VFOA | PM_SPLITON), false), None);

        // Which VFO: OmniRig's `Vfo` reads one of the VFO params; any "receive on B" form is B.
        for b in [PM_VFOB, PM_VFOBB, PM_VFOBA] {
            assert!(vfo_is_b(Some(b)), "{b:#x} receives on VFO B");
        }
        for a in [PM_VFOA, PM_VFOAA, PM_VFOAB, PM_UNKNOWN] {
            assert!(!vfo_is_b(Some(a)), "{a:#x} is not VFO B");
        }
        // Unreadable is A, as WSJT-X assumes.
        assert!(!vfo_is_b(None));
    }

    /// #161: when the rig file cannot read the VFO but can select A and B, VFO A is selected once,
    /// as WSJT-X's `OmniRigTransceiver::do_start` does, so the FreqA writes that follow land on the
    /// VFO the operator is on. Never when the VFO can be read.
    #[test]
    fn vfo_a_is_selected_only_when_the_rig_file_cannot_read_the_vfo() {
        use param::*;
        let both = PM_FREQA | PM_FREQB | PM_VFOA | PM_VFOB;
        // THE CASE: Vfo reads unknown, the file reads no VFO param, and A and B are selectable.
        assert!(pin_vfo_a(
            Some(PM_UNKNOWN),
            Some(PM_FREQA | PM_FREQB),
            Some(both)
        ));
        // ReadableParams unreadable: WSJT-X's own test alone decides.
        assert!(pin_vfo_a(Some(PM_UNKNOWN), None, Some(both)));
        // CONTROLS. The VFO is known: nothing is selected.
        assert!(!pin_vfo_a(
            Some(PM_VFOB),
            Some(PM_VFOA | PM_VFOB),
            Some(both)
        ));
        // The file CAN read the VFO and has not polled yet: wait for it, never force A.
        assert!(!pin_vfo_a(
            Some(PM_UNKNOWN),
            Some(PM_FREQA | PM_VFOAA | PM_VFOBB),
            Some(both)
        ));
        // …and the same when what it reads is the plain VFO A / VFO B pair.
        assert!(!pin_vfo_a(
            Some(PM_UNKNOWN),
            Some(PM_VFOA | PM_VFOB),
            Some(both)
        ));
        // A and B not both selectable (WSJT-X's condition): nothing.
        assert!(!pin_vfo_a(
            Some(PM_UNKNOWN),
            Some(0),
            Some(PM_FREQA | PM_VFOA)
        ));
        assert!(!pin_vfo_a(Some(PM_UNKNOWN), Some(0), None));
        // Vfo unreadable over COM is not "unknown": nothing.
        assert!(!pin_vfo_a(None, Some(0), Some(both)));
    }

    /// #161: the COM property each dial choice writes, and the order the dial is read in.
    /// Distinct ids, so swapping FreqA and FreqB anywhere goes red.
    #[test]
    fn the_dial_writes_and_reads_the_property_of_the_vfo_it_chose() {
        let ids = DialIds {
            freq: 8,
            freq_a: Some(9),
            freq_b: Some(10),
        };
        assert_eq!(dial_write_id(DialWrite::Freq, ids), Some(8));
        assert_eq!(dial_write_id(DialWrite::FreqA, ids), Some(9));
        assert_eq!(dial_write_id(DialWrite::FreqB, ids), Some(10));
        // A server without the per-VFO property cannot be written there.
        let bare = DialIds {
            freq: 8,
            freq_a: None,
            freq_b: None,
        };
        assert_eq!(dial_write_id(DialWrite::FreqA, bare), None);
        assert_eq!(dial_write_id(DialWrite::FreqB, bare), None);

        // Read order: the radio's own VFO first.
        assert_eq!(dial_read_order(false, Some(1), Some(2)), (Some(1), Some(2)));
        assert_eq!(dial_read_order(true, Some(1), Some(2)), (Some(2), Some(1)));
        // End to end with pick_dial_hz: on B with both per-VFO values, B is the dial.
        let (x, y) = dial_read_order(true, Some(14_074_000), Some(7_074_000));
        assert_eq!(pick_dial_hz(Some(0), x, y), Some(7_074_000));
    }

    /// #161: OmniRig's own reason a dial write was refused reaches the operator, not just a bare
    /// refusal. A later write that takes clears it, and so does a later refusal at the online
    /// gate, which has a different cause.
    #[test]
    fn a_refused_dial_write_keeps_its_reason() {
        struct NoDial(Arc<AtomicBool>, Arc<AtomicBool>);
        impl OmniRigClient for NoDial {
            fn status(&self) -> Result<(OmniStatus, String), OmniError> {
                if self.1.load(Ordering::Relaxed) {
                    Ok((OmniStatus::Online, String::new()))
                } else {
                    Ok((OmniStatus::PortBusy, String::new()))
                }
            }
            fn freq_hz(&self) -> Result<u64, OmniError> {
                Ok(14_074_000)
            }
            fn set_freq_hz(&self, _: u64) -> Result<(), OmniError> {
                if self.0.load(Ordering::Relaxed) {
                    Ok(())
                } else {
                    Err(OmniError::RigFileCannot(NO_DIAL_COMMAND.into()))
                }
            }
            fn mode(&self) -> Result<Option<OmniMode>, OmniError> {
                Ok(None)
            }
            fn set_mode(&self, _: OmniMode) -> Result<(), OmniError> {
                Ok(())
            }
            fn ptt(&self) -> Result<bool, OmniError> {
                Ok(false)
            }
            fn set_ptt(&self, _: bool) -> Result<(), OmniError> {
                Ok(())
            }
            fn split(&self) -> Result<bool, OmniError> {
                Ok(false)
            }
            fn set_split(&self, _: bool) -> Result<(), OmniError> {
                Ok(())
            }
        }
        let takes = Arc::new(AtomicBool::new(false));
        let online = Arc::new(AtomicBool::new(true));
        let (t, o) = (takes.clone(), online.clone());
        let (link, _w) = OmniWorker::start(Box::new(move || {
            Ok(Box::new(NoDial(t, o)) as Box<dyn OmniRigClient>)
        }))
        .unwrap();
        let b = OmniBackend::new(link, RigSlot::Rig1, Arc::new(AtomicBool::new(false)));
        assert_eq!(b.try_set_freq(7_074_000), Err(SetFault::Refused));
        let why = b.dial_refusal().expect("the reason is kept");
        assert_eq!(why, NO_DIAL_COMMAND, "shown as it is, with no prefix");
        // The port is then taken by another program: refused at the gate, for that reason, so
        // the rig file's sentence must not stand in for it.
        online.store(false, Ordering::Relaxed);
        assert_eq!(b.try_set_freq(7_074_000), Err(SetFault::Refused));
        assert_eq!(
            b.dial_refusal(),
            None,
            "a gate refusal clears the old reason"
        );
        online.store(true, Ordering::Relaxed);
        assert_eq!(b.try_set_freq(7_074_000), Err(SetFault::Refused));
        // A write that takes clears it.
        takes.store(true, Ordering::Relaxed);
        assert_eq!(b.try_set_freq(7_074_000), Ok(()));
        assert_eq!(b.dial_refusal(), None);
    }

    /// #161: the one VFO-A selection is never sent while the radio is keyed. A client of the shim
    /// sending `F` during an over (Nexus's own or another program's) must not change the VFO
    /// mid-transmission; the selection waits for the unkey and then goes once, before the dial
    /// write it is for. It is re-judged at sending time, so a VFO OmniRig has since read is left.
    #[test]
    fn the_vfo_a_selection_never_goes_out_during_an_over() {
        use param::*;
        let unknown = VfoParams {
            vfo: Some(PM_UNKNOWN),
            readable: Some(PM_FREQA | PM_FREQB),
            writeable: Some(PM_FREQA | PM_FREQB | PM_VFOA | PM_VFOB),
        };
        let mock = Arc::new(MockOmni::online());
        *mock.vfo_params.lock().unwrap() = Some(unknown);
        *mock.ptt.lock().unwrap() = true; // an over is on the air
        let m = mock.clone();
        let (link, _w) =
            OmniWorker::start(Box::new(move || Ok(Box::new(m) as Box<dyn OmniRigClient>))).unwrap();
        let b = OmniBackend::new(link, RigSlot::Rig1, Arc::new(AtomicBool::new(false)));

        assert_eq!(reply("F 7074000", &b), "RPRT 0\n");
        let calls = mock.calls.lock().unwrap().clone();
        assert!(
            !calls.iter().any(|c| c == "select_vfo_a"),
            "no VFO selection while keyed: {calls:?}"
        );

        // Unkeyed: the selection goes out once, BEFORE the dial write it is for.
        *mock.ptt.lock().unwrap() = false;
        mock.calls.lock().unwrap().clear();
        assert_eq!(reply("F 7075000", &b), "RPRT 0\n");
        assert_eq!(
            *mock.calls.lock().unwrap(),
            ["select_vfo_a", "set_freq 7075000"],
            "selected once, then written"
        );
        mock.calls.lock().unwrap().clear();
        assert_eq!(reply("F 7076000", &b), "RPRT 0\n");
        assert_eq!(
            *mock.calls.lock().unwrap(),
            ["set_freq 7076000"],
            "only once"
        );

        // Nexus's own over (tx_intent) holds it too, even before the radio reads keyed.
        let mock = Arc::new(MockOmni::online());
        *mock.vfo_params.lock().unwrap() = Some(unknown);
        let m = mock.clone();
        let (link, _w) =
            OmniWorker::start(Box::new(move || Ok(Box::new(m) as Box<dyn OmniRigClient>))).unwrap();
        let intent = Arc::new(AtomicBool::new(true));
        let b = OmniBackend::new(link, RigSlot::Rig1, intent.clone());
        assert_eq!(reply("F 7074000", &b), "RPRT 0\n");
        assert_eq!(*mock.calls.lock().unwrap(), ["set_freq 7074000"]);

        // Re-judged at sending time: OmniRig has since read the radio on VFO B. Left alone.
        intent.store(false, Ordering::Relaxed);
        *mock.vfo_params.lock().unwrap() = Some(VfoParams {
            vfo: Some(PM_VFOB),
            ..unknown
        });
        mock.calls.lock().unwrap().clear();
        assert_eq!(reply("F 7075000", &b), "RPRT 0\n");
        assert_eq!(*mock.calls.lock().unwrap(), ["set_freq 7075000"]);
    }

    /// The whole COM boundary, faked. Everything above the [`OmniRigClient`] trait is real
    /// code — the protocol mapping, the online gate, the worker thread, the daemon and the
    /// rigctld encoder — which is the point of the trait: a Windows-only feature with no
    /// tests on the dev box is how this ships broken.
    pub struct MockOmni {
        pub status: StdMutex<(OmniStatus, String)>,
        pub freq: StdMutex<u64>,
        /// `None` = OmniRig reported PM_UNKNOWN.
        pub mode: StdMutex<Option<OmniMode>>,
        pub ptt: StdMutex<bool>,
        pub split: StdMutex<bool>,
        /// What OmniRig last polled of split, held back by a test; `None` = always current. A
        /// split write equal to it is dropped, as OmniRig's `TCustomRig.SetSplit` drops it.
        pub split_polled: StdMutex<Option<bool>>,
        /// Split on goes out to the radio and the COM call then fails, as one OmniRig answers past
        /// the call budget does.
        pub split_on_fails: StdMutex<bool>,
        /// OmniRig has not read the radio's split yet: `Split` holds `PM_UNKNOWN`, whatever `split` is.
        pub split_unread: StdMutex<bool>,
        /// Every split off fails before it reaches the radio, as a COM error would.
        pub split_off_fails: AtomicBool,
        /// VFO B's dial, as OmniRig reads it.
        pub tx_dial: StdMutex<Option<u64>>,
        /// `set_split_mode` fails, as a COM error would.
        pub split_mode_fails: AtomicBool,
        /// OmniRig's poll has not run: writes are taken and noted, and the readings stay put.
        pub poll_behind: AtomicBool,
        /// How long the COM thread stops right after a split write's go-ahead ([`Go::send`]).
        pub pause_after_go: StdMutex<Duration>,
        /// How long the COM thread stops right before a split write's go-ahead, after its mark.
        pub pause_before_go: StdMutex<Duration>,
        /// What `vfo_params` answers; `None` = a client without the VFO properties.
        pub vfo_params: StdMutex<Option<VfoParams>>,
        /// What `rig_type` answers: OmniRig's `RigType`, the rig file in use; `None` = unread.
        pub rig_type: StdMutex<Option<String>>,
        /// Every call that reached the COM boundary, in order — so a test can prove a
        /// refusal never touched the radio.
        pub calls: StdMutex<Vec<String>>,
    }

    impl MockOmni {
        pub(crate) fn online() -> Self {
            MockOmni {
                status: StdMutex::new((OmniStatus::Online, "on-line".into())),
                freq: StdMutex::new(14_074_000),
                mode: StdMutex::new(Some(OmniMode::SsbU)),
                ptt: StdMutex::new(false),
                split: StdMutex::new(false),
                split_polled: StdMutex::new(None),
                split_on_fails: StdMutex::new(false),
                split_unread: StdMutex::new(false),
                split_off_fails: AtomicBool::new(false),
                tx_dial: StdMutex::new(None),
                split_mode_fails: AtomicBool::new(false),
                poll_behind: AtomicBool::new(false),
                pause_after_go: StdMutex::new(Duration::ZERO),
                pause_before_go: StdMutex::new(Duration::ZERO),
                vfo_params: StdMutex::new(None),
                rig_type: StdMutex::new(None),
                calls: StdMutex::new(Vec::new()),
            }
        }
        fn note(&self, what: &str) {
            self.calls.lock().unwrap().push(what.to_string());
        }
    }

    impl OmniRigClient for Arc<MockOmni> {
        fn status(&self) -> Result<(OmniStatus, String), OmniError> {
            Ok(self.status.lock().unwrap().clone())
        }
        fn freq_hz(&self) -> Result<u64, OmniError> {
            Ok(*self.freq.lock().unwrap())
        }
        fn set_freq_hz(&self, hz: u64) -> Result<(), OmniError> {
            self.note(&format!("set_freq {hz}"));
            if !self.poll_behind.load(Ordering::Relaxed) {
                *self.freq.lock().unwrap() = hz;
            }
            Ok(())
        }
        fn mode(&self) -> Result<Option<OmniMode>, OmniError> {
            Ok(*self.mode.lock().unwrap())
        }
        fn set_mode(&self, m: OmniMode) -> Result<(), OmniError> {
            self.note(&format!("set_mode {m:?}"));
            *self.mode.lock().unwrap() = Some(m);
            Ok(())
        }
        fn ptt(&self) -> Result<bool, OmniError> {
            Ok(*self.ptt.lock().unwrap())
        }
        fn set_ptt(&self, on: bool) -> Result<(), OmniError> {
            self.note(&format!("set_ptt {on}"));
            *self.ptt.lock().unwrap() = on;
            Ok(())
        }
        fn split(&self) -> Result<bool, OmniError> {
            if *self.split_unread.lock().unwrap() {
                return split_from_param(param::PM_UNKNOWN);
            }
            let polled = *self.split_polled.lock().unwrap();
            Ok(polled.unwrap_or(*self.split.lock().unwrap()))
        }
        fn vfo_params(&self) -> Option<VfoParams> {
            *self.vfo_params.lock().unwrap()
        }
        fn rig_type(&self) -> Option<String> {
            self.rig_type.lock().unwrap().clone()
        }
        fn select_vfo_a(&self) -> Result<(), OmniError> {
            self.note("select_vfo_a");
            Ok(())
        }
        fn set_split(&self, on: bool) -> Result<(), OmniError> {
            self.note(&format!("set_split {on}"));
            if !on && self.split_off_fails.load(Ordering::Relaxed) {
                return Err(OmniError::Com("the split off failed".into()));
            }
            if !self.poll_behind.load(Ordering::Relaxed)
                && *self.split_polled.lock().unwrap() != Some(on)
            {
                *self.split.lock().unwrap() = on;
            }
            if on && *self.split_on_fails.lock().unwrap() {
                return Err(OmniError::Com("the call ran past its budget".into()));
            }
            Ok(())
        }
        fn set_split_mode(&self, rx_hz: u64, tx_hz: u64) -> Result<(), OmniError> {
            if self.split_mode_fails.load(Ordering::Relaxed) {
                return Err(OmniError::Com("SetSplitMode failed".into()));
            }
            self.note(&format!("set_split_mode rx={rx_hz} tx={tx_hz}"));
            if !self.poll_behind.load(Ordering::Relaxed) {
                *self.split.lock().unwrap() = true;
                *self.tx_dial.lock().unwrap() = Some(tx_hz);
            }
            Ok(())
        }
        fn vfo_dials(&self) -> (Option<u64>, Option<u64>) {
            (
                Some(*self.freq.lock().unwrap()),
                *self.tx_dial.lock().unwrap(),
            )
        }
        fn after_go(&self) {
            let pause = *self.pause_after_go.lock().unwrap();
            std::thread::sleep(pause);
        }
        fn before_go(&self) {
            let pause = *self.pause_before_go.lock().unwrap();
            std::thread::sleep(pause);
        }
    }

    /// A backend wired to `mock`, with the worker thread in between — the real link, not a
    /// direct call.
    pub(crate) fn backend_over(mock: Arc<MockOmni>) -> (OmniBackend, OmniWorker) {
        let m = mock.clone();
        let (link, worker) =
            OmniWorker::start(Box::new(move || Ok(Box::new(m) as Box<dyn OmniRigClient>)))
                .expect("the mock factory starts");
        (
            OmniBackend::new(link, RigSlot::Rig1, Arc::new(AtomicBool::new(false))),
            worker,
        )
    }

    pub(crate) fn reply(line: &str, b: &dyn RigBackend) -> String {
        match handle_command(line, b) {
            Handled::Reply(r) => r,
            Handled::Close => "\0CLOSE".into(),
        }
    }

    /// The core verbs, end to end through the SHARED rigctld encoder — no second protocol
    /// implementation exists here, and this is what proves it.
    /// STARTING a COM server and CALLING one are different questions, and one budget served
    /// both until 2026-08-21. A property read hits a server that is already up (microseconds);
    /// creating the object may make Windows LAUNCH OmniRig.exe, which loads a Delphi runtime,
    /// reads its rig files and opens a serial port first. An FT-890 operator's log carried
    /// seven "did not finish starting within the call budget" failures, and he found that
    /// starting JTDX first made Nexus connect every time — because after that Nexus only
    /// attaches to a server already running, which always fitted in 1.5 s.
    /// THE ELEVATION MESSAGE MUST LEAD WITH THE CURE THAT WORKS.
    ///
    /// It used to open with "start OmniRig yourself and leave it running — Nexus attaches to
    /// the copy already up". That is not reliable advice: if OmniRig is running ELEVATED and
    /// Nexus is not, Windows blocks COM across integrity levels, so attaching can fail exactly
    /// like launching did. An operator who follows the first sentence and still fails learns
    /// that the message does not know either.
    ///
    /// The reliable cure is clearing the RUNASADMIN mark, and it must come first — including
    /// the registry location, because the Properties checkbox does not always reflect a flag
    /// set in the per-user compatibility layers and "the box is already unticked" is where
    /// people give up. Running both elevated is named LAST and named as the worse option.
    #[test]
    fn the_elevation_message_leads_with_clearing_the_flag() {
        let m = OmniError::NeedsElevation.to_string();
        let clear_at = m
            .find("Run this program as an administrator")
            .expect("names the checkbox");
        let both_at = m
            .find("Running BOTH as administrator")
            .expect("names the fallback");
        assert!(
            clear_at < both_at,
            "the cure must come before the workaround"
        );
        assert!(
            m.contains("AppCompatFlags"),
            "must name the registry location — an unticked checkbox is where people give up"
        );
        assert!(
            m.contains("RUNASADMIN"),
            "must name what they are looking for"
        );
        assert!(m.contains("0x800702E4"), "keep the code searchable");
        // The advice that may not work is gone: it sent operators down a path that fails for
        // the same reason the launch did.
        assert!(
            !m.contains("attaches to the copy already up"),
            "cross-integrity COM can refuse this too — do not present it as the first cure"
        );
    }

    #[test]
    fn starting_the_server_gets_a_far_longer_budget_than_calling_it() {
        assert!(
            START_TIMEOUT > CALL_TIMEOUT,
            "the activation budget must not be the per-call budget"
        );
        // Generous enough to cover a cold launch on a slow machine. The exact figure is a
        // judgement, but anything in the low seconds is the bug again with a bigger number.
        assert!(
            START_TIMEOUT >= Duration::from_secs(10),
            "a cold OmniRig launch takes seconds, not milliseconds"
        );
        // And still BOUNDED: this is spent on the connect path, but an operator must not be
        // left staring at a frozen dialog if OmniRig never comes up at all.
        assert!(
            START_TIMEOUT <= Duration::from_secs(60),
            "an operator will not wait a minute to be told it failed"
        );
        // The loop's guard is unchanged — that was never the broken half.
        assert_eq!(CALL_TIMEOUT, Duration::from_millis(1500));
    }

    /// ⛔ A Stop TX that comes while a key waits behind another call to OmniRig keeps it off the
    /// radio. An unkey goes out whatever was pressed.
    #[test]
    fn a_stop_keeps_a_key_waiting_for_omnirig_off() {
        let mock = Arc::new(MockOmni::online());
        let (b, _w) = backend_over(mock.clone());
        let stop = tempo_app::engine::StopTx::default();
        *locked(&b.stop_tx) = Some(stop.clone());
        std::thread::scope(|s| {
            // The key's own look at OmniRig's status waits, another call joins the line behind it,
            // and the key itself then waits behind that one.
            let held = mock.status.lock().unwrap();
            let key = s.spawn(|| reply("T 1", &b));
            std::thread::sleep(Duration::from_millis(30));
            s.spawn(|| {
                b.link.call(|_| {
                    std::thread::sleep(Duration::from_millis(150));
                    Ok(())
                })
            });
            std::thread::sleep(Duration::from_millis(30));
            drop(held);
            std::thread::sleep(Duration::from_millis(50));
            stop.press();
            assert_eq!(key.join().unwrap(), "RPRT -1\n");
        });
        assert!(!*mock.ptt.lock().unwrap());
        *mock.ptt.lock().unwrap() = true;
        assert_eq!(reply("T 0", &b), "RPRT 0\n");
        assert!(!*mock.ptt.lock().unwrap(), "the unkey went out");
        *locked(&b.stop_tx) = Some(Default::default());
        assert_eq!(reply("T 1", &b), "RPRT 0\n");
        assert!(*mock.ptt.lock().unwrap());
    }

    /// ⛔ Nor does a key go to a radio no longer in use; its unkey still does.
    #[test]
    fn nothing_keys_an_omnirig_radio_no_longer_in_use() {
        let mock = Arc::new(MockOmni::online());
        let (b, _w) = backend_over(mock.clone());
        *locked(&b.stop_tx) = Some(crate::rig::tests::stops_of_a_radio_left());
        assert_eq!(reply("T 1", &b), "RPRT -1\n");
        assert!(!*mock.ptt.lock().unwrap());
        *mock.ptt.lock().unwrap() = true;
        assert_eq!(reply("T 0", &b), "RPRT 0\n");
        assert!(!*mock.ptt.lock().unwrap(), "the unkey went out");
    }

    #[test]
    fn omnirig_round_trips_frequency_mode_and_ptt_through_the_rigctld_protocol() {
        let mock = Arc::new(MockOmni::online());
        let (b, _w) = backend_over(mock.clone());
        assert_eq!(reply("f", &b), "14074000\n");
        assert_eq!(reply("F 7035000", &b), "RPRT 0\n");
        assert_eq!(*mock.freq.lock().unwrap(), 7_035_000);
        assert_eq!(reply("f", &b), "7035000\n");
        // Hamlib's float wire form (`F 14074000.000000`) is handled by the shared encoder.
        assert_eq!(reply("F 14074000.000000", &b), "RPRT 0\n");
        assert_eq!(*mock.freq.lock().unwrap(), 14_074_000);

        assert_eq!(reply("m", &b), "USB\n0\n");
        assert_eq!(reply("M PKTUSB 3000", &b), "RPRT 0\n");
        assert_eq!(*mock.mode.lock().unwrap(), Some(OmniMode::DigU));
        assert_eq!(reply("m", &b), "PKTUSB\n0\n");

        assert_eq!(reply("t", &b), "0\n");
        assert_eq!(reply("T 1", &b), "RPRT 0\n");
        assert!(*mock.ptt.lock().unwrap(), "T 1 keys through OmniRig");
        // WSJT-X with a Rear/Data audio source sends `T 3` — still key-down.
        assert_eq!(reply("T 0", &b), "RPRT 0\n");
        assert_eq!(reply("T 3", &b), "RPRT 0\n");
        assert!(*mock.ptt.lock().unwrap(), "T 3 (ON_DATA) keys too");
        assert_eq!(reply("T 0", &b), "RPRT 0\n");
        assert!(!*mock.ptt.lock().unwrap());

        // Split rides the extended verb; OmniRig has it, so it answers rather than -11.
        assert_eq!(reply("S 1 VFOB", &b), "RPRT 0\n");
        assert!(*mock.split.lock().unwrap());
        assert_eq!(reply("s", &b), "1\nVFOA\n");
    }

    /// ⛔ AN UNREAD SPLIT ANSWERS ON where the rig file reads split, so Split Operation Fake It
    /// refuses rather than keying a radio that may be in split on VFO B. A freshly started
    /// OmniRig.exe holds `PM_UNKNOWN` until the status command that carries the split is answered.
    /// A rig file that never reads split answers off, as before; so does one read off.
    #[test]
    fn an_unread_split_answers_on_where_the_rig_file_reads_split() {
        let mock = Arc::new(MockOmni::online());
        let (b, _w) = backend_over(mock.clone());
        let readable = |r: i32| {
            Some(VfoParams {
                vfo: None,
                readable: Some(r),
                writeable: None,
            })
        };
        *mock.split.lock().unwrap() = false;
        *mock.split_unread.lock().unwrap() = true;
        *mock.vfo_params.lock().unwrap() =
            readable(param::PM_FREQA | param::PM_SPLITON | param::PM_SPLITOFF);
        assert_eq!(
            reply("s", &b),
            "1\nVFOA\n",
            "unread, the rig file reads split"
        );
        *mock.vfo_params.lock().unwrap() = None;
        assert_eq!(
            reply("s", &b),
            "1\nVFOA\n",
            "unread, ReadableParams will not read"
        );
        // A rig file that cannot read split: OmniRig never fills it, so it stays as before.
        *mock.vfo_params.lock().unwrap() = readable(param::PM_FREQA | param::PM_VFOAB);
        assert_eq!(
            reply("s", &b),
            "0\nVFOA\n",
            "a rig file without split status"
        );
        // Read off: off.
        *mock.vfo_params.lock().unwrap() = readable(param::PM_SPLITON | param::PM_SPLITOFF);
        *mock.split_unread.lock().unwrap() = false;
        assert_eq!(reply("s", &b), "0\nVFOA\n", "read off");
    }

    /// ⛔ A RIG FILE DECLARING ONLY ONE OF THE TWO SPLIT FLAGS ANSWERS OFF WHILE UNREAD, as before.
    /// OmniRig writes `Split` only when a status flag matches, so a file with `pmSplitOn` alone
    /// never reads a simplex radio off: answered on, Fake It would refuse for the whole session.
    #[test]
    fn a_rig_file_with_one_split_flag_answers_off_while_unread() {
        let mock = Arc::new(MockOmni::online());
        let (b, _w) = backend_over(mock.clone());
        *mock.split.lock().unwrap() = false;
        *mock.split_unread.lock().unwrap() = true;
        for r in [param::PM_SPLITON, param::PM_SPLITOFF] {
            *mock.vfo_params.lock().unwrap() = Some(VfoParams {
                vfo: None,
                readable: Some(param::PM_FREQA | r),
                writeable: None,
            });
            assert_eq!(reply("s", &b), "0\nVFOA\n", "only {r:#x}");
        }
    }

    /// Every rigctld mode word Nexus commands survives the trip to OmniRig and back, and an
    /// unmappable one is REFUSED rather than approximated. Both directions — a mapping shown
    /// only to accept is half a test.
    #[test]
    fn omnirig_mode_mapping_round_trips_and_refuses_what_it_cannot_express() {
        for (word, expect) in [
            ("USB", OmniMode::SsbU),
            ("LSB", OmniMode::SsbL),
            ("CW", OmniMode::CwU),
            ("CWR", OmniMode::CwL),
            ("PKTUSB", OmniMode::DigU),
            ("PKTLSB", OmniMode::DigL),
            ("RTTY", OmniMode::DigL),
            ("AM", OmniMode::Am),
            ("FM", OmniMode::Fm),
            ("PKTFM", OmniMode::Fm),
        ] {
            assert_eq!(
                OmniMode::from_rigctld(word),
                Some(expect),
                "{word} must map to {expect:?}"
            );
            // …and the param round-trips through OmniRig's own bit values.
            assert_eq!(OmniMode::from_param(expect.param()), Some(expect));
        }
        // The positive control for the refusal: a word OmniRig has no param for.
        assert_eq!(OmniMode::from_rigctld("WFM"), None);
        assert_eq!(OmniMode::from_rigctld(""), None);
        // PM_UNKNOWN is 1, not 0 — and neither is a mode.
        assert_eq!(OmniMode::from_param(param::PM_UNKNOWN), None);
        assert_eq!(OmniMode::from_param(0), None);

        let mock = Arc::new(MockOmni::online());
        let (b, _w) = backend_over(mock.clone());
        assert_eq!(
            reply("M WFM 0", &b),
            "RPRT -1\n",
            "an unmappable mode is refused"
        );
        assert!(
            mock.calls.lock().unwrap().is_empty(),
            "a refused mode must never reach the radio: {:?}",
            mock.calls.lock().unwrap()
        );
    }

    /// ⭐ A RADIO WITH NO DATA SUBMODE GETS PLAIN SSB FOR A DATA WORD (#524): OmniRig's stock
    /// TS-480 file sends its `pmDIG_U` as `MD9;`, FSK-R, so an FT8 band change or key-down put the
    /// radio in FSK, where the sound card's audio radiates nothing. On such a rig file the shim
    /// sends `PKTUSB`/`PKTLSB` as plain USB/LSB, and reports the USB it reads back as USB.
    ///
    /// Only the DATA words: `RTTY` stays OmniRig's `pmDIG_L`, the radio's FSK mode, which is what
    /// FSK RTTY wants. And a rig file with a real data mode (IC-7300-DATA) is sent the DATA word,
    /// as is a rig file the shim has not been able to read the name of.
    #[test]
    fn a_rig_file_with_no_data_mode_is_sent_plain_ssb_for_a_data_word() {
        let sent = |rig_type: Option<&str>, word: &str| {
            let mock = Arc::new(MockOmni::online());
            *mock.rig_type.lock().unwrap() = rig_type.map(str::to_string);
            let (b, _w) = backend_over(mock.clone());
            assert_eq!(reply(&format!("M {word} 3000"), &b), "RPRT 0\n", "{word}");
            let mode = *mock.mode.lock().unwrap();
            (mode, reply("m", &b))
        };
        assert_eq!(
            sent(Some("TS-480"), "PKTUSB"),
            (Some(OmniMode::SsbU), "USB\n0\n".to_string()),
            "FT8 on a TS-480 is USB, never FSK-R"
        );
        assert_eq!(sent(Some("TS-480"), "PKTLSB").0, Some(OmniMode::SsbL));
        assert_eq!(sent(Some("IC-706 MKIIG"), "PKTUSB").0, Some(OmniMode::SsbU));
        assert_eq!(
            sent(Some("TS-480"), "RTTY").0,
            Some(OmniMode::DigL),
            "FSK RTTY keeps the radio's FSK mode"
        );
        assert_eq!(sent(Some("IC-7300-DATA"), "PKTUSB").0, Some(OmniMode::DigU));
        assert_eq!(sent(Some("TS-590"), "PKTUSB").0, Some(OmniMode::DigU));
        assert_eq!(
            sent(None, "PKTUSB").0,
            Some(OmniMode::DigU),
            "unread: as before"
        );
    }

    /// ⭐ AN FT-1000MP GETS PLAIN SSB FOR A DATA WORD TOO (#676): OmniRig's stock file for it sends
    /// `pmDIG_U`/`pmDIG_L` as the radio's RTTY mode, so FT8 put it in RTTY at every band change.
    /// `RTTY` still asks for that mode, and every other mode word is untouched.
    #[test]
    fn an_ft1000mp_is_sent_plain_ssb_for_a_data_word_and_rtty_for_rtty() {
        for (word, expect) in [
            ("PKTUSB", OmniMode::SsbU),
            ("PKTLSB", OmniMode::SsbL),
            ("RTTY", OmniMode::DigL),
            ("USB", OmniMode::SsbU),
            ("LSB", OmniMode::SsbL),
            ("CW", OmniMode::CwU),
            ("CWR", OmniMode::CwL),
            ("AM", OmniMode::Am),
            ("FM", OmniMode::Fm),
            ("PKTFM", OmniMode::Fm),
        ] {
            assert_eq!(mode_sent(Some("FT-1000 MP"), word), Some(expect), "{word}");
        }
    }

    /// Every other rig file is sent what it was before the FT-1000MP joined the list: plain SSB
    /// for the radios already on it, the DATA word for the rest, and `RTTY` as OmniRig's
    /// `pmDIG_L` on all of them. A renamed FT-1000MP file is the operator's own, and is left alone.
    #[test]
    fn every_other_rig_file_is_sent_what_it_was_before() {
        let listed = [
            "TS-480",
            "TS-690",
            "TS-870",
            "IC-706",
            "IC-706 MKII",
            "IC-706 MKIIG",
            "IC-703",
            "IC-703a",
            "IC-718",
            "IC-7000",
            "IC-7000v2",
        ];
        let others = [
            "FT-1000",
            "FT-990",
            "FT-920",
            "FT-2000",
            "FT-1000MP",
            "FT-1000 MP mine",
            "IC-7300-DATA",
            "TS-590",
            "TS-2000",
        ];
        let cases = (listed.iter().map(|t| (Some(*t), true)))
            .chain(others.iter().map(|t| (Some(*t), false)))
            .chain([(None, false)]);
        for (rig_type, plain) in cases {
            let (usb, lsb) = if plain {
                (OmniMode::SsbU, OmniMode::SsbL)
            } else {
                (OmniMode::DigU, OmniMode::DigL)
            };
            assert_eq!(mode_sent(rig_type, "PKTUSB"), Some(usb), "{rig_type:?}");
            assert_eq!(mode_sent(rig_type, "PKTLSB"), Some(lsb), "{rig_type:?}");
            assert_eq!(
                mode_sent(rig_type, "RTTY"),
                Some(OmniMode::DigL),
                "{rig_type:?}"
            );
        }
    }

    /// The OmniRig mode the shim sends for a rigctld `M <word>` with this rig file in use.
    fn mode_sent(rig_type: Option<&str>, word: &str) -> Option<OmniMode> {
        let mock = Arc::new(MockOmni::online());
        *mock.rig_type.lock().unwrap() = rig_type.map(str::to_string);
        let (b, _w) = backend_over(mock.clone());
        assert_eq!(reply(&format!("M {word} 3000"), &b), "RPRT 0\n", "{word}");
        let mode = *mock.mode.lock().unwrap();
        mode
    }

    /// A rig OmniRig is NOT driving because it is not responding. Reads answer "nothing honest"
    /// (0 — which `Rig::read_freq` rejects, so the pill goes red), and no write is accepted into a
    /// queue nobody serves: a dial, a mode or a split is answered as silence, a key-down is
    /// refused. THE UNKEY IS THE EXCEPTION and is deliberate.
    #[test]
    fn a_rig_that_is_not_responding_reads_as_nothing_answers_no_dial_mode_or_split_refuses_a_key_and_still_unkeys(
    ) {
        let mock = Arc::new(MockOmni::online());
        *mock.status.lock().unwrap() = (
            OmniStatus::NotResponding,
            "RIG 1 is not responding".to_string(),
        );
        let (b, _w) = backend_over(mock.clone());

        assert_eq!(reply("f", &b), "0\n", "no honest dial reading");
        // The radio is not answering OmniRig, so a dial, a mode or a split is not answered either:
        // Hamlib's ETIMEOUT, which the radio loop words as silence. Each was `RPRT -1`, so the loop
        // told the operator the radio refused the frequency, and the split.
        assert_eq!(reply("F 7035000", &b), "RPRT -5\n");
        assert_eq!(reply("M USB 0", &b), "RPRT -5\n");
        assert_eq!(reply("T 1", &b), "RPRT -1\n", "a key-down is refused");
        assert_eq!(reply("S 1 VFOB", &b), "RPRT -5\n");
        assert!(
            mock.calls.lock().unwrap().is_empty(),
            "no unanswered or refused write may reach the radio: {:?}",
            mock.calls.lock().unwrap()
        );

        // …and the one write that must ALWAYS be attempted.
        assert_eq!(reply("T 0", &b), "RPRT 0\n", "an unkey is never gated off");
        assert_eq!(
            *mock.calls.lock().unwrap(),
            vec!["set_ptt false".to_string()],
            "the unkey reached the radio"
        );

        // The status sentence names the slot AND quotes OmniRig's own words.
        let err = b.require_online().expect_err("offline");
        let msg = err.to_string();
        assert!(msg.contains("RIG 1"), "names the slot: {msg}");
        assert!(msg.contains("not responding"), "quotes OmniRig: {msg}");
    }

    /// The control for the test above: every other reason OmniRig cannot drive the slot is not a
    /// radio going quiet, so a dial, a mode and a split stay refused (`RPRT -1`) with nothing
    /// written; and online, all three are taken and written.
    #[test]
    fn a_rig_omnirig_cannot_drive_for_another_reason_still_refuses_a_dial_a_mode_and_a_split() {
        let answers = |st: OmniStatus| {
            let mock = Arc::new(MockOmni::online());
            *mock.status.lock().unwrap() = (st, String::new());
            let (b, _w) = backend_over(mock.clone());
            let dial = reply("F 7035000", &b);
            let mode = reply("M CW 0", &b);
            let split = reply("S 1 VFOB", &b);
            let calls = mock.calls.lock().unwrap().clone();
            (dial, mode, split, calls)
        };
        let refused = (
            "RPRT -1\n".to_string(),
            "RPRT -1\n".to_string(),
            "RPRT -1\n".to_string(),
            vec![],
        );
        assert_eq!(
            [
                OmniStatus::NotConfigured,
                OmniStatus::Disabled,
                OmniStatus::PortBusy,
                OmniStatus::Other(9),
                OmniStatus::Online,
            ]
            .map(answers),
            [
                refused.clone(),
                refused.clone(),
                refused.clone(),
                refused,
                (
                    "RPRT 0\n".to_string(),
                    "RPRT 0\n".to_string(),
                    "RPRT 0\n".to_string(),
                    vec![
                        "set_freq 7035000".to_string(),
                        "set_mode CwU".to_string(),
                        "set_split true".to_string(),
                    ],
                ),
            ]
        );
    }

    /// OmniRig not installed: a clear message from `start`, not a crash and not a daemon that
    /// pretends to be up. The COM factory is where that verdict is made, so this drives the
    /// same seam production uses.
    #[test]
    fn omnirig_not_installed_is_a_clear_start_error() {
        let Err(e) =
            OmniDaemon::start_with(Box::new(|| Err(OmniError::NotInstalled)), RigSlot::Rig1, 0)
        else {
            panic!("a missing OmniRig must not start a daemon")
        };
        let msg = e.to_string();
        assert!(msg.contains("OmniRig"), "names the program: {msg}");
        assert!(
            msg.contains(PROGID),
            "names the ProgID it looked for: {msg}"
        );
        assert!(
            msg.to_ascii_lowercase().contains("install"),
            "says what to do: {msg}"
        );
        // Positive control: the SAME call with a working factory does start.
        let d = OmniDaemon::start_with(
            Box::new(|| Ok(Box::new(Arc::new(MockOmni::online())) as Box<dyn OmniRigClient>)),
            RigSlot::Rig1,
            0,
        )
        .expect("a present OmniRig starts");
        assert!(d.is_alive());
    }

    /// Windows refusing to LAUNCH OmniRig for us is its own verdict with its own cure, and the
    /// sentence has to carry that cure — the operator who hit this asked "are there missing
    /// settings?", because `0x800702E4` on its own reads like one. There are none: the cure is
    /// to start OmniRig yourself, or to take the run-as-administrator flag off it.
    #[test]
    fn an_elevation_refusal_says_what_to_do_about_it() {
        let Err(e) = OmniDaemon::start_with(
            Box::new(|| Err(OmniError::NeedsElevation)),
            RigSlot::Rig1,
            0,
        ) else {
            panic!("an elevation refusal must not start a daemon")
        };
        let msg = e.to_string();
        let lower = msg.to_ascii_lowercase();
        assert!(lower.contains("administrator"), "names the cause: {msg}");
        assert!(
            msg.contains("0x800702E4"),
            "keeps the code support asks for: {msg}"
        );
        // ⚠️ THIS ASSERTION WAS REVERSED ON 2026-08-21, deliberately. It used to require the
        // message to lead with "start OmniRig yourself and leave it running — Nexus attaches to
        // the copy already up". That advice is not reliable: when OmniRig is running ELEVATED
        // and Nexus is not, Windows blocks COM across integrity levels, so attaching can fail
        // for the very same reason launching did. An FT-890 operator hit this repeatedly.
        // What actually cures it is clearing the RUNASADMIN mark, so that leads now, and the
        // registry location goes with it because the Properties checkbox does not always show a
        // flag set in the per-user compatibility layers.
        assert!(
            lower.contains("run this program as an administrator"),
            "leads with the cure that works — clearing the mark: {msg}"
        );
        assert!(
            lower.contains("appcompatflags"),
            "names where the flag hides when the checkbox looks clear: {msg}"
        );
        // It must NOT read as a broken install — that is the other arm, with the other cure.
        assert!(
            !lower.contains("install omnirig"),
            "does not send them to reinstall: {msg}"
        );
        // Positive control: the not-installed arm DOES say install, so the check above is
        // discriminating between the two arms rather than passing on any text at all.
        assert!(
            OmniError::NotInstalled
                .to_string()
                .to_ascii_lowercase()
                .contains("install"),
            "the control arm still says install"
        );
    }

    /// An unexpected reply from the COM boundary is an error, never a guess: a mode param
    /// OmniRig never documents reads as "no mode" (the cache stands), and a COM failure on a
    /// read leaves the dial at 0 rather than at a number we made up.
    #[test]
    fn an_unexpected_com_reply_is_never_guessed_at() {
        struct Odd;
        impl OmniRigClient for Odd {
            fn status(&self) -> Result<(OmniStatus, String), OmniError> {
                // A status code outside the documented five.
                Ok((OmniStatus::from_code(99), String::new()))
            }
            fn freq_hz(&self) -> Result<u64, OmniError> {
                Err(OmniError::Com("E_UNEXPECTED".into()))
            }
            fn set_freq_hz(&self, _: u64) -> Result<(), OmniError> {
                Ok(())
            }
            fn mode(&self) -> Result<Option<OmniMode>, OmniError> {
                Ok(None) // PM_UNKNOWN
            }
            fn set_mode(&self, _: OmniMode) -> Result<(), OmniError> {
                Ok(())
            }
            fn ptt(&self) -> Result<bool, OmniError> {
                Err(OmniError::Com("E_UNEXPECTED".into()))
            }
            fn set_ptt(&self, _: bool) -> Result<(), OmniError> {
                Ok(())
            }
            fn split(&self) -> Result<bool, OmniError> {
                Ok(false)
            }
            fn set_split(&self, _: bool) -> Result<(), OmniError> {
                Ok(())
            }
        }
        assert_eq!(OmniStatus::from_code(99), OmniStatus::Other(99));
        assert!(!OmniStatus::from_code(99).online(), "unknown is not online");

        let (link, _w) =
            OmniWorker::start(Box::new(|| Ok(Box::new(Odd) as Box<dyn OmniRigClient>))).unwrap();
        let b = OmniBackend::new(link, RigSlot::Rig2, Arc::new(AtomicBool::new(false)));
        assert_eq!(reply("f", &b), "0\n");
        assert_eq!(reply("t", &b), "0\n", "an unreadable PTT reads un-keyed");
        assert_eq!(
            reply("m", &b),
            "USB\n0\n",
            "PM_UNKNOWN falls back, never invents"
        );
        let msg = b.require_online().expect_err("not online").to_string();
        assert!(msg.contains("RIG 2"), "names the slot: {msg}");
    }

    /// The daemon really serves the rigctld protocol on its own port — the same seam
    /// `Rig`, the monitors and any external client use. This is the shim's delivery path.
    #[test]
    fn the_daemon_serves_the_rigctld_protocol_on_its_port() {
        let mock = Arc::new(MockOmni::online());
        let m = mock.clone();
        let d = OmniDaemon::start_with(
            Box::new(move || Ok(Box::new(m) as Box<dyn OmniRigClient>)),
            RigSlot::Rig2,
            0,
        )
        .expect("daemon starts");
        let port = d.local_addr().port();
        assert_eq!(d.slot(), RigSlot::Rig2);
        assert!(d.health().is_ok(), "an online mock is healthy");

        let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
        c.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let mut rd = BufReader::new(c.try_clone().unwrap());
        let mut line = String::new();

        c.write_all(b"f\n").unwrap();
        rd.read_line(&mut line).unwrap();
        assert_eq!(line, "14074000\n");

        line.clear();
        c.write_all(b"F 21074000\n").unwrap();
        rd.read_line(&mut line).unwrap();
        assert_eq!(line, "RPRT 0\n");
        assert_eq!(*mock.freq.lock().unwrap(), 21_074_000);

        // A probe from `probe_cat_port` must recognise this as a rigctld, or `open_cat`
        // would refuse to share the port with our own shim.
        assert!(crate::rigctld_server::probe_rigctld(
            &format!("127.0.0.1:{port}"),
            Duration::from_millis(800)
        ));
    }

    /// OmniRig has no power setting to offer, and the daemon says so in both ways a Tune asks for
    /// (`Rig::set_power_taken`): such a radio is tuned at the power set on it.
    #[test]
    fn omnirig_says_it_has_no_power_setting() {
        let mock = Arc::new(MockOmni::online());
        let d = OmniDaemon::start_with(
            Box::new(move || Ok(Box::new(mock) as Box<dyn OmniRigClient>)),
            RigSlot::Rig1,
            0,
        )
        .expect("daemon starts");
        let mut rig = crate::rig::Rig::rigctld(&format!("127.0.0.1:{}", d.local_addr().port()));
        let word = rig.set_power_taken(0.1).expect("it answers");
        assert_eq!(word, crate::rig::PowerSet::NoSetting);
    }

    /// TX SAFETY: a daemon torn down while the rig is keyed sends a key-up on the way out.
    /// Dropping the shim is not a reason for a transmitter to stay on the air.
    #[test]
    fn the_daemon_keys_the_rig_down_when_it_is_dropped() {
        let mock = Arc::new(MockOmni::online());
        let m = mock.clone();
        let d = OmniDaemon::start_with(
            Box::new(move || Ok(Box::new(m) as Box<dyn OmniRigClient>)),
            RigSlot::Rig1,
            0,
        )
        .expect("daemon starts");
        *mock.ptt.lock().unwrap() = true; // on the air
        drop(d);
        assert!(
            !*mock.ptt.lock().unwrap(),
            "Drop must unkey the rig it was driving"
        );
    }

    /// Off Windows the feature is honestly unavailable — not a panic, and not a silent no-op
    /// that would let an operator configure a radio that can never work.
    #[test]
    #[cfg(not(windows))]
    fn omnirig_is_windows_only_and_says_so() {
        let Err(e) = connect(RigSlot::Rig1) else {
            panic!("there is no COM off Windows")
        };
        assert_eq!(e, OmniError::Unsupported);
        let msg = e.to_string();
        assert!(msg.contains("Windows-only"), "{msg}");
        // …and starting a daemon fails with that same sentence rather than binding a port.
        let Err(err) = OmniDaemon::start(RigSlot::Rig1, 0) else {
            panic!("a daemon must not start without COM")
        };
        assert!(err.to_string().contains("Windows-only"), "{err}");
    }

    /// The slot selector: 1 and anything unset mean RIG1 (a settings file predating the field
    /// loads as 0), 2 means RIG2.
    #[test]
    fn the_rig_slot_defaults_to_rig1_for_everything_but_two() {
        assert_eq!(RigSlot::from_setting(0), RigSlot::Rig1);
        assert_eq!(RigSlot::from_setting(1), RigSlot::Rig1);
        assert_eq!(RigSlot::from_setting(2), RigSlot::Rig2);
        assert_eq!(RigSlot::from_setting(7), RigSlot::Rig1);
        assert_eq!(RigSlot::Rig1.property(), "Rig1");
        assert_eq!(RigSlot::Rig2.property(), "Rig2");
    }

    /// OmniRig's own status ordinals, kept honest against its type library. `ST_ONLINE` is
    /// **4**, not 3 — the enum has five members (`ST_DISABLED` sits at 1), and reading it as
    /// the four-member set every casual reference quotes would call a NOT-RESPONDING rig
    /// online and put a green pill on a dead radio.
    #[test]
    fn omnirig_status_codes_match_its_type_library() {
        assert_eq!(OmniStatus::from_code(0), OmniStatus::NotConfigured);
        assert_eq!(OmniStatus::from_code(1), OmniStatus::Disabled);
        assert_eq!(OmniStatus::from_code(2), OmniStatus::PortBusy);
        assert_eq!(OmniStatus::from_code(3), OmniStatus::NotResponding);
        assert_eq!(OmniStatus::from_code(4), OmniStatus::Online);
        for code in [0, 1, 2, 3, 5, 99] {
            assert!(
                !OmniStatus::from_code(code).online(),
                "only 4 is ST_ONLINE, not {code}"
            );
        }
    }

    // ── The split TX dial (#676) ─────────────────────────────────────────────────────────────

    /// An FT-1000MP's rig file, as OmniRig's params: VFO A and B dials, VFO A/B selection and
    /// split on/off, all of it readable too.
    pub(crate) fn ft1000mp() -> VfoParams {
        use param::*;
        VfoParams {
            vfo: Some(PM_VFOAA),
            readable: Some(
                PM_FREQ | PM_FREQA | PM_FREQB | PM_VFOAA | PM_VFOBB | PM_SPLITOFF | SPLIT_PARAMS,
            ),
            writeable: Some(PM_FREQA | PM_FREQB | PM_VFOA | PM_VFOB | PM_SPLITON | PM_SPLITOFF),
        }
    }

    /// The writes since the last call. A repeat counts once: the second of two split writes a busy
    /// machine spread out past [`SAME_SPLIT_WRITES`] says the same thing again.
    pub(crate) fn calls(mock: &MockOmni) -> Vec<String> {
        let mut calls = std::mem::take(&mut *mock.calls.lock().unwrap());
        calls.dedup();
        calls
    }

    /// Make everything `b` remembers `by` older, as if that long had passed.
    pub(crate) fn age(b: &OmniBackend, by: Duration) {
        let mut sent = locked(&b.sent);
        let sent = &mut *sent;
        for w in [&mut sent.dial, &mut sent.a, &mut sent.b]
            .into_iter()
            .flatten()
        {
            w.at -= by;
        }
        if let Some(w) = &mut sent.split {
            w.at -= by;
        }
        if let Some(at) = &mut sent.pair_at {
            *at -= by;
        }
        if let Some(at) = locked(&b.last_tx).as_mut() {
            *at -= by;
        }
    }

    #[test]
    fn the_split_tx_dial_goes_out_through_set_split_mode_with_the_receive_dial() {
        let mock = Arc::new(MockOmni::online());
        *mock.vfo_params.lock().unwrap() = Some(ft1000mp());
        let (b, _w) = backend_over(mock.clone());
        for (line, answer) in [
            ("S 1 VFOB", "RPRT 0\n"),
            ("I 14075000", "RPRT 0\n"),
            ("X PKTUSB -1", "RPRT -11\n"),
            ("S 1 VFOB", "RPRT 0\n"),
        ] {
            assert_eq!(reply(line, &b), answer, "{line}");
        }
        assert_eq!(
            calls(&mock),
            ["set_split true", "set_split_mode rx=14074000 tx=14075000"]
        );
        // The next over's `S 1`, its `I` skipped as already answered: the pair goes out again.
        age(&b, Duration::from_secs(15));
        assert_eq!(reply("S 1 VFOB", &b), "RPRT 0\n");
        assert_eq!(calls(&mock), ["set_split_mode rx=14074000 tx=14075000"]);
    }

    #[test]
    fn a_split_tx_dial_omnirig_does_not_take_is_refused_and_split_on_after_it_sends_no_old_one() {
        let mock = Arc::new(MockOmni::online());
        *mock.vfo_params.lock().unwrap() = Some(ft1000mp());
        let (b, _w) = backend_over(mock.clone());
        for (status, answer) in [
            (OmniStatus::NotResponding, "RPRT -5\n"),
            (OmniStatus::PortBusy, "RPRT -1\n"),
        ] {
            *mock.status.lock().unwrap() = (status, String::new());
            assert_eq!(reply("I 14075000", &b), answer, "{status:?}");
            assert!(calls(&mock).is_empty(), "{status:?}: written");
        }
        *mock.status.lock().unwrap() = (OmniStatus::Online, String::new());
        assert_eq!(reply("I 14075000", &b), "RPRT 0\n");
        mock.split_mode_fails.store(true, Ordering::Relaxed);
        assert_eq!(reply("I 14076000", &b), "RPRT -1\n");
        mock.split_mode_fails.store(false, Ordering::Relaxed);
        calls(&mock);
        // ⛔ The failed pair may still have been queued (an error can come after OmniRig took it), so
        // the old dial OmniRig would drop against its reading is refused, not called done.
        assert_eq!(reply("I 14075000", &b), "RPRT -1\n");
        assert!(calls(&mock).is_empty(), "written against a stale reading");
        age(&b, DROP_WINDOW);
        calls(&mock);
        assert_eq!(reply("S 1 VFOB", &b), "RPRT 0\n");
        assert_eq!(calls(&mock), ["set_split true"]);
        // …and the pair sent again ahead of a key that fails is refused too.
        assert_eq!(reply("I 14075000", &b), "RPRT 0\n");
        age(&b, Duration::from_secs(15));
        mock.split_mode_fails.store(true, Ordering::Relaxed);
        assert_eq!(reply("S 1 VFOB", &b), "RPRT -1\n");
        // No receive dial to send with it: refused.
        let deaf = Arc::new(MockOmni::online());
        *deaf.freq.lock().unwrap() = 0;
        let (b, _w) = backend_over(deaf.clone());
        assert_eq!(reply("I 14075000", &b), "RPRT -1\n");
        assert!(calls(&deaf).is_empty());
    }

    #[test]
    fn split_off_moves_no_dial_and_forgets_the_split_tx_dial() {
        let mock = Arc::new(MockOmni::online());
        *mock.vfo_params.lock().unwrap() = Some(ft1000mp());
        let (b, _w) = backend_over(mock.clone());
        // With no split of Nexus's own, the writes are the ones they always were.
        for line in ["S 0 VFOA", "F 14076000", "S 1 VFOB"] {
            assert_eq!(reply(line, &b), "RPRT 0\n", "{line}");
        }
        assert_eq!(
            calls(&mock),
            ["set_split false", "set_freq 14076000", "set_split true"]
        );
        age(&b, Duration::from_secs(15));
        assert_eq!(reply("I 14075000", &b), "RPRT 0\n");
        calls(&mock);
        for line in ["S 0 VFOA", "S 1 VFOB"] {
            assert_eq!(reply(line, &b), "RPRT 0\n", "{line}");
        }
        assert_eq!(calls(&mock), ["set_split false", "set_split true"]);
        // A dial write ends the pair too: its TX dial was for the dial before.
        age(&b, Duration::from_secs(15));
        assert_eq!(reply("I 14075000", &b), "RPRT 0\n");
        age(&b, Duration::from_secs(15));
        assert_eq!(reply("F 7074000", &b), "RPRT 0\n");
        calls(&mock);
        assert_eq!(reply("S 1 VFOB", &b), "RPRT 0\n");
        assert_eq!(calls(&mock), ["set_split true"]);
    }

    #[test]
    fn a_reading_omnirig_has_not_refreshed_is_never_sent_as_the_receive_dial() {
        let mock = Arc::new(MockOmni::online());
        let (b, _w) = backend_over(mock.clone());
        let split_from = |line: &str, sent: &str| {
            assert_eq!(reply(line, &b), "RPRT 0\n", "{line}");
            assert_eq!(calls(&mock).last().unwrap(), sent);
        };
        // Two dial writes, and OmniRig still shows the dial before them.
        mock.poll_behind.store(true, Ordering::Relaxed);
        for line in ["F 10136000", "F 7074000"] {
            assert_eq!(reply(line, &b), "RPRT 0\n", "{line}");
        }
        split_from("I 7075000", "set_split_mode rx=7074000 tx=7075000");
        // The first write only, read between the two: still behind.
        *mock.freq.lock().unwrap() = 10_136_000;
        split_from("I 7075000", "set_split_mode rx=7074000 tx=7075000");
        // Any other reading is the operator's own knob, believed at once.
        *mock.freq.lock().unwrap() = 7_076_000;
        split_from("I 7077000", "set_split_mode rx=7076000 tx=7077000");
        // And a reading that has had time to catch up is the radio's: it never moved. Until OmniRig
        // can no longer be dropping the write against it, refused.
        *mock.freq.lock().unwrap() = 14_074_000;
        age(&b, SETTLE);
        assert_eq!(reply("I 14075000", &b), "RPRT -1\n");
        age(&b, DROP_WINDOW);
        split_from("I 14075000", "set_split_mode rx=14074000 tx=14075000");
    }

    #[test]
    fn a_split_write_omnirig_would_drop_against_its_old_reading_is_not_called_done() {
        let mock = Arc::new(MockOmni::online());
        *mock.vfo_params.lock().unwrap() = Some(ft1000mp());
        let (b, _w) = backend_over(mock.clone());
        // Split on, the poll not yet showing it: a split off now would be dropped.
        mock.poll_behind.store(true, Ordering::Relaxed);
        assert_eq!(reply("I 14075000", &b), "RPRT 0\n");
        assert_eq!(reply("S 0 VFOA", &b), "RPRT -1\n", "not yet read on");
        mock.poll_behind.store(false, Ordering::Relaxed);
        *mock.split.lock().unwrap() = true;
        assert_eq!(reply("S 0 VFOA", &b), "RPRT 0\n", "read on");
        // Split off, the poll not yet showing it: a split on now would be dropped.
        *mock.split.lock().unwrap() = true;
        calls(&mock);
        assert_eq!(reply("I 14075000", &b), "RPRT -1\n", "not yet read off");
        assert!(calls(&mock).is_empty());
        *mock.split.lock().unwrap() = false;
        assert_eq!(reply("I 14075000", &b), "RPRT 0\n", "read off");
        // A radio OmniRig cannot read split from is never dropped against: off is done at once.
        *mock.split.lock().unwrap() = false;
        *mock.vfo_params.lock().unwrap() = Some(VfoParams {
            readable: Some(param::PM_FREQ),
            ..ft1000mp()
        });
        assert_eq!(reply("S 0 VFOA", &b), "RPRT 0\n", "split unreadable");
    }

    /// A radio whose one `Freq` follows the transmitter, and OmniRig's poll after the unkey.
    #[test]
    fn the_split_tx_dial_is_never_read_as_the_dial_during_an_over_or_just_after() {
        let mock = Arc::new(MockOmni::online());
        let m = mock.clone();
        let d = OmniDaemon::start_with(
            Box::new(move || Ok(Box::new(m) as Box<dyn OmniRigClient>)),
            RigSlot::Rig1,
            0,
        )
        .unwrap();
        let b = d.backend.clone();
        assert_eq!(reply("I 14075000", b.as_ref()), "RPRT 0\n");
        d.set_tx_intent(true);
        *mock.freq.lock().unwrap() = 14_075_000;
        assert_eq!(reply("f", b.as_ref()), "14074000\n", "on the air");
        d.set_tx_intent(false);
        assert_eq!(reply("f", b.as_ref()), "14074000\n", "just after");
        calls(&mock);
        assert_eq!(reply("I 14073500", b.as_ref()), "RPRT 0\n");
        assert_eq!(calls(&mock), ["set_split_mode rx=14074000 tx=14073500"]);
        assert_eq!(reply("I 14075000", b.as_ref()), "RPRT 0\n");
        assert_eq!(calls(&mock), ["set_split_mode rx=14074000 tx=14075000"]);
        // Any other reading, and that one once the poll has had its time, is the radio's dial.
        *mock.freq.lock().unwrap() = 14_076_000;
        assert_eq!(reply("f", b.as_ref()), "14076000\n");
        *mock.freq.lock().unwrap() = 14_075_000;
        age(&b, SETTLE);
        assert_eq!(reply("f", b.as_ref()), "14075000\n");
    }

    /// OmniRig's `SetSplitMode` answers success for a rig file it can do nothing with, so the shim
    /// asks first. The params are those of rig files in circulation.
    #[test]
    fn a_rig_file_that_cannot_split_is_refused_before_anything_is_written() {
        use param::*;
        let on_off = PM_SPLITON | PM_SPLITOFF;
        let pair = PM_FREQA | PM_FREQB | PM_VFOAA | PM_VFOAB;
        for (what, readable, writeable, takes) in [
            ("FT-1000MP", None, ft1000mp().writeable, true),
            ("FT-991", None, Some(pair | on_off), true),
            ("TS-2000", Some(PM_VFOAB), Some(pair), true),
            ("its split unreadable", Some(PM_FREQ), Some(pair), false),
            ("IC-746", None, Some(PM_FREQ | PM_VFOEQUAL | on_off), true),
            (
                "FT-100D",
                None,
                Some(PM_FREQ | PM_VFOA | PM_VFOB | on_off),
                true,
            ),
            ("FT-817", None, Some(PM_FREQ | PM_VFOSWAP | on_off), true),
            (
                "a marine Icom",
                None,
                Some(PM_FREQ | PM_FREQB | on_off),
                true,
            ),
            // No way to write VFO B: split alone would key wherever it was left.
            ("FT-891", None, Some(PM_FREQ | on_off), false),
            // VFO B written and split never turned on.
            ("IC-735", None, Some(PM_FREQ | PM_VFOA | PM_VFOB), false),
            // Every way to set both dials, and no split-on command.
            (
                "split never turned on",
                None,
                Some(PM_FREQ | PM_VFOEQUAL | PM_SPLITOFF),
                false,
            ),
            (
                "no way out of it",
                None,
                Some(PM_FREQ | PM_VFOEQUAL | PM_SPLITON),
                false,
            ),
            ("params unread", None, None, false),
        ] {
            assert_eq!(rig_file_takes_split(readable, writeable), takes, "{what}");
            let mock = Arc::new(MockOmni::online());
            *mock.vfo_params.lock().unwrap() = Some(VfoParams {
                vfo: Some(PM_VFOAA),
                readable,
                writeable,
            });
            let (b, _w) = backend_over(mock.clone());
            let answer = if takes { "RPRT 0\n" } else { "RPRT -1\n" };
            assert_eq!(reply("I 14075000", &b), answer, "{what}");
            assert_eq!(calls(&mock).len(), usize::from(takes), "{what}");
            // Nor is split alone turned on, which would leave it on with VFO B anywhere.
            let mock = Arc::new(MockOmni::online());
            *mock.vfo_params.lock().unwrap() = Some(VfoParams {
                vfo: Some(PM_VFOAA),
                readable,
                writeable,
            });
            let (b, _w) = backend_over(mock.clone());
            assert_eq!(reply("S 1 VFOB", &b), answer, "{what}: split on");
            assert_eq!(calls(&mock).len(), usize::from(takes), "{what}: split on");
            // Split off goes out whatever the rig file can do.
            assert_eq!(reply("S 0 VFOA", &b), "RPRT 0\n", "{what}: split off");
        }
    }

    #[test]
    fn set_split_modes_arguments_go_to_com_last_first_and_never_wrap() {
        assert_eq!(
            split_mode_args(14_074_000, 14_075_000),
            Ok([14_075_000, 14_074_000])
        );
        assert!(split_mode_args(14_074_000, 2_200_000_000).is_err());
        assert!(split_mode_args(2_200_000_000, 14_074_000).is_err());
    }

    /// ⛔ A SPLIT ON WHOSE CALL RAN OUT RIGHT AFTER ITS GO-AHEAD IS NOTED, through `S 1` and through
    /// the pair (`SetSplitMode`). The COM thread has passed [`Go::send`] when the caller's budget
    /// ([`CALL_TIMEOUT`]) runs out, and only then writes the split on. Left unnoted, the split off
    /// behind it went out against OmniRig's stale reading of off, was dropped, answered yes, and the
    /// key went out on VFO B.
    #[test]
    fn a_split_on_whose_budget_ran_out_after_its_go_ahead_never_keys_on_vfo_b() {
        for via in ["S 1 VFOB", "I 14075000"] {
            let mock = Arc::new(MockOmni::online());
            *mock.vfo_params.lock().unwrap() = Some(ft1000mp());
            let (b, _worker) = backend_over(mock.clone());
            // OmniRig's poll has not read the split on: it still reads off.
            *mock.split_polled.lock().unwrap() = Some(false);
            *mock.pause_after_go.lock().unwrap() = CALL_TIMEOUT + Duration::from_millis(300);
            assert_eq!(reply(via, &b), "RPRT -1\n", "{via}: the call ran out");
            // The COM thread goes on and writes the split on.
            let by = Instant::now() + Duration::from_secs(3);
            while !*mock.split.lock().unwrap() && Instant::now() < by {
                std::thread::sleep(Duration::from_millis(20));
            }
            *mock.pause_after_go.lock().unwrap() = Duration::ZERO;
            assert!(*mock.split.lock().unwrap(), "{via}: the radio is in split");
            assert_eq!(
                reply("S 0 VFOA", &b),
                "RPRT -1\n",
                "{via}: a split off OmniRig would drop is held, not answered yes"
            );
            assert_eq!(reply("T 1", &b), "RPRT -1\n", "{via}: no key on VFO B");
            let calls = mock.calls.lock().unwrap().clone();
            assert!(
                !calls.iter().any(|c| c == "set_ptt true"),
                "{via}: keyed with the radio in split (VFO B): {calls:?}"
            );
            assert!(*mock.split.lock().unwrap(), "{via}: the scene held");
        }
    }

    /// A SPLIT ON THAT NEVER WENT OUT IS NOT NOTED, through `S 1` and through the pair. The caller's
    /// budget runs out after the write's mark and before its go-ahead, which then refuses: the radio
    /// stays simplex. Noted, the split off behind it would be refused for up to [`DROP_WINDOW`] with
    /// nothing to wait for; only the go-ahead's own state ([`Go::went_out`]) tells the two apart.
    #[test]
    fn a_split_on_refused_at_its_go_ahead_does_not_hold_the_split_off_behind_it() {
        for via in ["S 1 VFOB", "I 14075000"] {
            let mock = Arc::new(MockOmni::online());
            *mock.vfo_params.lock().unwrap() = Some(ft1000mp());
            let (b, _worker) = backend_over(mock.clone());
            *mock.split_polled.lock().unwrap() = Some(false);
            let pause = CALL_TIMEOUT + Duration::from_millis(300);
            *mock.pause_before_go.lock().unwrap() = pause;
            let asked = Instant::now();
            assert_eq!(reply(via, &b), "RPRT -1\n", "{via}: the call ran out");
            // Let the COM thread wake, find the go-ahead given up, and write nothing.
            std::thread::sleep(
                (asked + pause + Duration::from_millis(200))
                    .saturating_duration_since(Instant::now()),
            );
            *mock.pause_before_go.lock().unwrap() = Duration::ZERO;
            assert!(
                !*mock.split.lock().unwrap(),
                "{via}: the radio stayed simplex"
            );
            assert_eq!(
                reply("S 0 VFOA", &b),
                "RPRT 0\n",
                "{via}: a split off behind a split on that never went out is not held"
            );
            let calls = mock.calls.lock().unwrap().clone();
            assert!(
                !calls
                    .iter()
                    .any(|c| c.starts_with("set_split_mode") || c == "set_split true"),
                "{via}: a split on reached the radio: {calls:?}"
            );
        }
    }

    /// A split off right behind a split on OmniRig has not read is refused, per rig file: one that
    /// reads split (`SPLIT_PARAMS`, or none named), until OmniRig reads the split on or
    /// [`DROP_WINDOW`] has passed; one that reads split only as a VFO pair (`PM_FREQA` here) is not
    /// held, since OmniRig never compares a write with a split it does not read.
    #[test]
    fn a_split_off_omnirig_would_drop_is_refused_until_it_has_read_the_split() {
        let files = [None, Some(param::PM_FREQA), Some(param::PM_SPLITON)];
        let replies = files.map(|readable| {
            let mock = Arc::new(MockOmni::online());
            *mock.vfo_params.lock().unwrap() = Some(VfoParams {
                vfo: None,
                readable,
                writeable: ft1000mp().writeable,
            });
            let (b, _worker) = backend_over(mock.clone());
            *mock.split_polled.lock().unwrap() = Some(false);
            assert_eq!(reply("S 1 VFOB", &b), "RPRT 0\n");
            let behind = reply("S 0 VFOA", &b);
            *mock.split_polled.lock().unwrap() = Some(true);
            let read = reply("S 0 VFOA", &b);
            (behind, read)
        });
        let (done, refused) = ("RPRT 0\n".to_string(), "RPRT -1\n".to_string());
        assert_eq!(
            replies,
            [
                (refused.clone(), done.clone()),
                (done.clone(), done.clone()),
                (refused.clone(), done.clone())
            ]
        );
        let mock = Arc::new(MockOmni::online());
        *mock.vfo_params.lock().unwrap() = Some(ft1000mp());
        let (b, _worker) = backend_over(mock.clone());
        *mock.split_polled.lock().unwrap() = Some(false);
        assert_eq!(reply("S 1 VFOB", &b), "RPRT 0\n");
        assert_eq!(reply("S 0 VFOA", &b), refused, "behind");
        age(&b, DROP_WINDOW);
        assert_eq!(reply("S 0 VFOA", &b), done, "the poll has had its time");
    }
}
