//! Help ▸ Report a problem: one plain-text file built from what Nexus already writes about
//! itself, shown in full before anything touches the disk, then saved to Downloads by the
//! operator's own press. **Nexus sends nothing.** There is no network code in this module.
//!
//! # The four layers, and where each one lives here
//!
//! 1. **It only reads from safe places.** Everything this module opens is named in [`Paths`]:
//!    the two diagnostic log generations, the native crash file, and the operating system's own
//!    version file. Every read goes through [`Files`], so a test can record what was opened
//!    (`opens_only_the_listed_files`). It never opens `settings.json`, the keychain, the logbook,
//!    `ALL.TXT`, recordings or CAT captures. Settings arrive as the in-memory snapshot every
//!    settings read takes.
//! 2. **Settings are an allow-list.** [`SETTINGS_ROWS`] and [`RADIO_ROWS`] name every value that
//!    may appear, and each row's reader returns a [`Safe`]: a switch, a number, or a word out of a
//!    list written in this file (`&'static str`). A free-text field cannot be put on the list,
//!    because nothing it holds can become a `&'static str` — [`word`] answers one of its own
//!    listed words, `blank` or `other`, never the value it was given. A serial port is one of
//!    this file's own port names and a number ([`port`]), so `COM3` shows and a name that can
//!    carry a device's serial number does not.
//! 3. **One scrubber, one way out.** Every section body passes through [`Scrubber::scrub`] in one
//!    loop in [`render`], the only place a body joins the file. The only bytes that do not are
//!    the fixed header lines and the REMOVED section, which are written from string literals and
//!    integers alone.
//! 4. **The preview is the file.** [`render`] is pure over what was gathered: the same gathered
//!    report and the same options give the same bytes, and [`save_into`] writes exactly the text
//!    [`render`] returned.
//!
//! # Radio safety
//!
//! The command takes the same short settings snapshot every settings read takes (`with_engine`,
//! on the blocking pool at normal priority, so a lowered thread never holds the Engine lock) and
//! lets go of it; all file reading and scrubbing then runs on a thread of its own below normal
//! priority (`below_normal`). Nothing here holds the Engine lock across a file read, and nothing
//! runs on the radio loop.
//!
//! # Not here
//!
//! The diagnostic log's own writer (`tempo_base::applog`) masks credentials as it writes; this
//! scrubber re-applies those rules for lines written by older builds, and adds the rest (home
//! folder, account and computer name, callsigns, location, addresses, serial and sound device
//! names, a work OneDrive's company), because it also reads logs written before the writer
//! learned them. The log keeps the text of JS8 messages and APRS-IS relays, which is what it is
//! for on this computer; a report cuts it (`Scrubber::messages`), because other people's messages
//! are not the operator's to publish.

use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tempo_app::serial_port::same_port;
use tempo_app::settings::{
    CwKeyerBackend, DecoderStyle, ExperienceLevel, LicenseClass, OperatingMode, RadioProfile,
    RadioSwitchPolicy, Settings, SpecialOp, SplitMode, SubReadMode,
};
use tempo_core::applog::redact_credentials;

/// The file's format number. Bumped only when a reader would misread the new shape.
const REPORT_FORMAT: u32 = 1;

/// The recent log: this session and the one before, cut from the oldest end to these bounds.
const RECENT_MAX_LINES: usize = 1_500;
const RECENT_MAX_BYTES: usize = 200 * 1024;
/// How far back from each generation's end the recent log is looked for.
const RECENT_READ_BYTES: u64 = 512 * 1024;
/// The whole log: both generations, each capped by the writer at 4 MiB; read no more than this.
const FULL_READ_BYTES: u64 = 9 * 1024 * 1024;
/// The native crash file is a few hundred bytes; never read more than this of it.
const CRASH_READ_BYTES: u64 = 64 * 1024;
/// The operating system's version file.
const OS_READ_BYTES: u64 = 16 * 1024;
/// What the window may send about itself, at most.
const UI_TEXT_MAX: usize = 32 * 1024;

// ── What the window sends and what it gets back (the command contract) ─────────────────────

/// The tick-boxes. `summary`, `crash` and `logRecent` start on; the rest start off.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReportOptions {
    pub summary: bool,
    pub crash: bool,
    pub log_recent: bool,
    /// Both generations of the log. When on it takes the recent log's place (it holds it).
    pub log_full: bool,
    pub settings: bool,
    pub audio_devices: bool,
    /// Off: the operator's own callsign is written `<MYCALL>`.
    pub include_my_callsign: bool,
}

impl Default for ReportOptions {
    fn default() -> Self {
        ReportOptions {
            summary: true,
            crash: true,
            log_recent: true,
            log_full: false,
            settings: false,
            audio_devices: false,
            include_my_callsign: false,
        }
    }
}

/// What the window knows about itself. Every string here is checked or scrubbed before use.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct UiContext {
    pub language: String,
    pub width: u32,
    pub height: u32,
    pub zoom_pct: u32,
    pub viewport: String,
    pub theme: String,
    /// The screen and mode in use, e.g. "Operate / FT8".
    pub screen: String,
    /// Set when the dialog was opened from a section's error screen.
    pub ui_error: Option<UiError>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct UiError {
    pub message: String,
    pub component_stack: String,
}

/// The sections, in file order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum SectionId {
    Summary,
    Crash,
    LogRecent,
    LogFull,
    Settings,
    AudioDevices,
}

impl SectionId {
    pub(crate) const ALL: [SectionId; 6] = [
        SectionId::Summary,
        SectionId::Crash,
        SectionId::LogRecent,
        SectionId::LogFull,
        SectionId::Settings,
        SectionId::AudioDevices,
    ];

    /// The section's header line in the file (English in every language, so every report reads the same to a person and to a script).
    fn title(self) -> &'static str {
        match self {
            SectionId::Summary => "SUMMARY",
            SectionId::Crash => "CRASH",
            SectionId::LogRecent => "LOG (recent: this session and the one before)",
            SectionId::LogFull => "LOG (whole: both files)",
            SectionId::Settings => "SETTINGS (summary)",
            SectionId::AudioDevices => "AUDIO DEVICES",
        }
    }

    /// The word for it on the `included:` / `left-out-by-user:` lines.
    fn key(self) -> &'static str {
        match self {
            SectionId::Summary => "summary",
            SectionId::Crash => "crash",
            SectionId::LogRecent => "log-recent",
            SectionId::LogFull => "log-full",
            SectionId::Settings => "settings",
            SectionId::AudioDevices => "audio-devices",
        }
    }

    fn ticked(self, o: &ReportOptions) -> bool {
        match self {
            SectionId::Summary => o.summary,
            SectionId::Crash => o.crash,
            // The whole log holds the recent one, so the two are never both in the file.
            SectionId::LogRecent => o.log_recent && !o.log_full,
            SectionId::LogFull => o.log_full,
            SectionId::Settings => o.settings,
            SectionId::AudioDevices => o.audio_devices,
        }
    }
}

/// One row of the dialog's list.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SectionView {
    pub id: SectionId,
    /// In the file.
    pub included: bool,
    /// Lines it holds (or would hold). `None` for the whole log until it has been read.
    pub lines: Option<u64>,
    /// Bytes before scrubbing; for the whole log, the two files' size on disk.
    pub bytes: u64,
    /// Exactly this section's bytes in `ProblemReport::text`, header line included; `None`
    /// when it is not in the file.
    pub text: Option<String>,
    /// Why it could not be read, scrubbed. The rest of the report still saves.
    pub error: Option<String>,
}

/// Replacements made in the file, by kind. The values themselves are never returned.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Removed {
    pub my_callsign: u64,
    pub other_callsigns: u64,
    /// Home folder paths, and the account and computer name anywhere else.
    pub user_paths: u64,
    pub grid_shortened: u64,
    pub coordinates: u64,
    pub credentials: u64,
    pub email_addresses: u64,
    pub network_addresses: u64,
    /// MAC addresses (`<mac>`), serial device names that can carry the device's own serial
    /// number (`<port>`), and sound device names (`<device-1>`).
    pub hardware_addresses: u64,
    /// The text of JS8 messages and APRS-IS relays, one per line it was cut from.
    pub messages: u64,
}

impl Removed {
    /// The REMOVED section's lines: fixed keys and integers only.
    fn lines(&self) -> [(&'static str, u64); 10] {
        [
            ("my-callsign", self.my_callsign),
            ("other-callsigns", self.other_callsigns),
            ("user-paths", self.user_paths),
            ("grid-shortened", self.grid_shortened),
            ("coordinates", self.coordinates),
            ("credentials", self.credentials),
            ("email-addresses", self.email_addresses),
            ("network-addresses", self.network_addresses),
            ("hardware-addresses", self.hardware_addresses),
            ("messages", self.messages),
        ]
    }
}

/// The bug form's short fields, each on its own so the window builds the address from these
/// and nothing else. Never a log line, a callsign, a grid or a path.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FormFields {
    pub version: String,
    /// `windows x86_64`, `linux aarch64`, `macos aarch64`.
    pub platform: String,
    pub os_version: String,
    pub package: String,
    /// The radio in use's make and model from the rig catalogue (`Icom IC-7300`), or empty.
    pub radio: String,
}

/// What the last run ended in, for the after-crash notice.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LastRun {
    /// `panic`, `crash`, `clean`, `no-clean-shutdown` or `unknown` (no earlier session in the
    /// log). Only the first two are a crash: a power cut or a killed task also leaves no
    /// `clean shutdown` line and is not a bug in Nexus.
    pub kind: &'static str,
    pub crashed: bool,
    /// Names this crash and no other, for "Don't ask about this one": the panic line's own
    /// timestamp, or `crash-file:<unix seconds>`. `None` unless `crashed`.
    pub marker: Option<String>,
}

/// One build or render, as the window gets it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProblemReport {
    /// Pass back to `problem_report_render` and `problem_report_save`.
    pub id: u64,
    /// `nexus-report-2026-12-02-2140Z.txt`
    pub file_name: String,
    /// The whole file: exactly what Save writes for these options.
    pub text: String,
    pub sections: Vec<SectionView>,
    pub removed: Removed,
    pub form: FormFields,
    pub last_run: LastRun,
    pub options: ReportOptions,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SavedReport {
    /// The full saved path, for "Saved:" and `revealInDownloads`.
    pub path: String,
    pub file_name: String,
}

// ── The allow-list ───────────────────────────────────────────────────────────────────────────

/// A value the settings summary may show. Nothing else can reach it: there is no variant that
/// carries text from the settings.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Safe {
    Yes(bool),
    Num(f64),
    Word(&'static str),
    /// A numbered serial port: one of [`PORT_NAMES`] and its number.
    Port(&'static str, u32),
}

impl Safe {
    fn show(self) -> String {
        match self {
            Safe::Yes(true) => "yes".into(),
            Safe::Yes(false) => "no".into(),
            Safe::Num(n) if n.fract() == 0.0 && n.abs() < 1e15 => format!("{}", n as i64),
            Safe::Num(n) => format!("{n}"),
            Safe::Word(w) => w.into(),
            Safe::Port(name, n) => format!("{name}{n}"),
        }
    }
}

/// A free-text-typed setting that holds one of a few fixed words: the matching word out of
/// `allowed` (a literal in this file), `blank`, or `other`. Never `value` itself.
fn word(value: &str, allowed: &'static [&'static str]) -> Safe {
    let v = value.trim();
    if v.is_empty() {
        return Safe::Word("blank");
    }
    Safe::Word(
        allowed
            .iter()
            .find(|a| a.eq_ignore_ascii_case(v))
            .copied()
            .unwrap_or("other"),
    )
}

/// The port names that are a fixed word and a number, on Windows and Linux.
const PORT_NAMES: &[&str] = &[
    "COM",
    "/dev/ttyUSB",
    "/dev/ttyACM",
    "/dev/ttyAMA",
    "/dev/ttyS",
];

/// A serial port setting: `COM3` and its like from [`PORT_NAMES`] and a number, `blank`, `by-id`
/// for Linux's permanent names (they carry the device's serial number), or `other`. Never `value`
/// itself.
fn port(value: &str) -> Safe {
    let v = value.trim();
    if v.is_empty() {
        return Safe::Word("blank");
    }
    if v.starts_with("/dev/serial/by-id/") {
        return Safe::Word("by-id");
    }
    let v = v.strip_prefix(r"\\.\").unwrap_or(v);
    PORT_NAMES
        .iter()
        .find_map(|name| {
            let n = v
                .get(..name.len())
                .filter(|head| head.eq_ignore_ascii_case(name))
                .map(|_| &v[name.len()..])?;
            let digits = !n.is_empty() && n.len() <= 4 && n.bytes().all(|b| b.is_ascii_digit());
            digits
                .then(|| n.parse().ok())
                .flatten()
                .map(|n| Safe::Port(name, n))
        })
        .unwrap_or(Safe::Word("other"))
}

/// Whether PTT is a serial control line, which is the only PTT that has a port and a line.
fn ptt_is_a_line(s: &Settings) -> bool {
    let m = s.ptt_method.trim();
    m.eq_ignore_ascii_case("rts") || m.eq_ignore_ascii_case("dtr")
}

fn num(n: impl Into<f64>) -> Safe {
    Safe::Num(n.into())
}

fn operating_mode(m: OperatingMode) -> Safe {
    Safe::Word(match m {
        OperatingMode::Digital => "digital",
        OperatingMode::Phone => "phone",
        OperatingMode::Cw => "cw",
        OperatingMode::Rtty => "rtty",
        OperatingMode::Keyboard => "keyboard",
    })
}

fn license_class(c: LicenseClass) -> Safe {
    Safe::Word(match c {
        LicenseClass::Novice => "novice",
        LicenseClass::Technician => "technician",
        LicenseClass::General => "general",
        LicenseClass::Advanced => "advanced",
        LicenseClass::Extra => "extra",
        LicenseClass::Open => "open",
    })
}

fn cw_keyer(k: CwKeyerBackend) -> Safe {
    Safe::Word(match k {
        CwKeyerBackend::Cat => "cat",
        CwKeyerBackend::Soundcard => "soundcard",
        CwKeyerBackend::WinKeyer => "winkeyer",
        CwKeyerBackend::Serial => "serial",
    })
}

fn split_mode(s: SplitMode) -> Safe {
    Safe::Word(match s {
        SplitMode::None => "none",
        SplitMode::Rig => "rig",
        SplitMode::FakeIt => "fakeit",
    })
}

fn decoder(d: DecoderStyle) -> Safe {
    Safe::Word(match d {
        DecoderStyle::Jtdx => "jtdx",
        DecoderStyle::Standard => "standard",
    })
}

fn special_op(s: SpecialOp) -> Safe {
    Safe::Word(match s {
        SpecialOp::None => "none",
        SpecialOp::Hound => "hound",
        SpecialOp::SuperHound => "superhound",
    })
}

fn sub_read(s: SubReadMode) -> Safe {
    Safe::Word(match s {
        SubReadMode::Off => "off",
        SubReadMode::OnRequest => "on-request",
        SubReadMode::Slowly => "slowly",
    })
}

fn switch_policy(p: RadioSwitchPolicy) -> Safe {
    Safe::Word(match p {
        RadioSwitchPolicy::Act => "act",
        RadioSwitchPolicy::Tell => "tell",
    })
}

fn experience(e: Option<ExperienceLevel>) -> Safe {
    Safe::Word(match e {
        None => "unset",
        Some(ExperienceLevel::NewToHobby) => "new-to-hobby",
        Some(ExperienceLevel::NewToDigital) => "new-to-digital",
        Some(ExperienceLevel::Experienced) => "experienced",
    })
}

const PTT_METHODS: &[&str] = &["cat", "rts", "dtr", "vox", "none"];
const RIG_CONNS: &[&str] = &["serial", "network", "icomlan", "omnirig", "tci"];
const LINE_STATES: &[&str] = &["auto", "low", "high", "untouched"];
const HANDSHAKES: &[&str] = &["auto", "none", "hardware", "xonxoff"];
const KEY_LINES: &[&str] = &["dtr", "rts"];
const TX_AUDIO: &[&str] = &["front", "rear"];

/// One allow-listed setting: its key in the file, its field's name in `settings.json` (for the
/// guards), and the reader that turns it into a [`Safe`].
pub(crate) type Row<T> = (&'static str, &'static str, fn(&T) -> Safe);

/// Station-wide settings the summary may show. Switches, numbers and fixed choices only; which
/// services are switched on, never the account. Add a row only for a value of that kind — the
/// reader's return type will not let any other kind through.
#[rustfmt::skip]
pub(crate) const SETTINGS_ROWS: &[Row<Settings>] = &[
    ("update-channel-beta",   "betaUpdates",         |s| Safe::Yes(s.beta_updates)),
    ("debug-log",             "diagDebugLog",        |s| Safe::Yes(s.diag_debug_log)),
    ("write-all-txt",         "writeAllTxt",         |s| Safe::Yes(s.write_all_txt)),
    ("operating-mode",        "operatingMode",       |s| operating_mode(s.operating_mode)),
    ("license-class",         "licenseClass",        |s| license_class(s.license_class)),
    ("experience",            "experienceLevel",     |s| experience(s.experience_level)),
    ("units",                 "units",               |s| word(&s.units, &["auto", "metric", "imperial"])),
    ("date-format",           "dateFormat",          |s| word(&s.date_format, &["auto", "iso", "dmy", "mdy"])),
    ("announce",              "announceVerbosity",   |s| word(&s.announce_verbosity, &["off", "needed", "all"])),
    ("prop-engine",           "propEngine",          |s| word(&s.prop_engine, &["p533", "heuristic"])),
    ("split-mode",            "splitMode",           |s| split_mode(s.split_mode)),
    ("decode-depth",          "decodeDepth",         |s| num(s.decode_depth)),
    ("ft8-decoder",           "ft8Decoder",          |s| decoder(s.ft8_decoder)),
    ("ft4-decoder",           "ft4Decoder",          |s| decoder(s.ft4_decoder)),
    ("ap-decode",             "apDecode",            |s| Safe::Yes(s.ap_decode)),
    ("single-decode",         "singleDecode",        |s| Safe::Yes(s.single_decode)),
    ("special-op",            "specialOp",           |s| special_op(s.special_op)),
    ("cw-keyer",              "cwKeyer",             |s| cw_keyer(s.cw_keyer)),
    ("rtty-backend",          "rttyBackend",         |s| word(&s.rtty_backend, &["afsk", "fsk"])),
    ("rtty-fsk-port",         "rttyFskPort",         |s| port(&s.rtty_fsk_port)),
    ("rtty-fsk-line",         "rttyFskLine",         |s| word(&s.rtty_fsk_line, KEY_LINES)),
    ("rtty-reverse",          "rttyReverse",         |s| Safe::Yes(s.rtty_reverse)),
    ("ptt-method",            "pttMethod",           |s| word(&s.ptt_method, PTT_METHODS)),
    ("ptt-port",              "pttSerialPort",       |s| if ptt_is_a_line(s) { port(&s.ptt_serial_port) } else { Safe::Word("not-used") }),
    ("ptt-line",              "pttMethod",           |s| if ptt_is_a_line(s) { word(&s.ptt_method, KEY_LINES) } else { Safe::Word("not-used") }),
    ("cat-serial-handshake",  "catSerialHandshake",  |s| word(&s.cat_serial_handshake, HANDSHAKES)),
    ("cat-rts-state",         "catRtsState",         |s| word(&s.cat_rts_state, LINE_STATES)),
    ("cat-dtr-state",         "catDtrState",         |s| word(&s.cat_dtr_state, LINE_STATES)),
    ("cat-ptt-line-state",    "catPttLineState",     |s| word(&s.cat_ptt_line_state, LINE_STATES)),
    ("cat-rts-keys-ptt",      "catRtsKeysPtt",       |s| Safe::Yes(s.cat_rts_keys_ptt)),
    ("simultaneous-radios",   "simultaneousRadios",  |s| Safe::Yes(s.simultaneous_radios)),
    ("radio-switch-policy",   "radioSwitchPolicy",   |s| switch_policy(s.radio_switch_policy)),
    ("sub-read-mode",         "subReadMode",         |s| sub_read(s.sub_read_mode)),
    ("tx-watchdog-min",       "txWatchdogMin",       |s| num(s.tx_watchdog_min)),
    ("tune-timeout-secs",     "tuneTimeoutSecs",     |s| num(s.tune_timeout_secs)),
    ("swr-stop",              "swrStopEnabled",      |s| Safe::Yes(s.swr_stop_enabled)),
    ("hold-tx-freq",          "holdTxFreq",          |s| Safe::Yes(s.hold_tx_freq)),
    ("clock-check",           "clockCheck",          |s| Safe::Yes(s.clock_check)),
    ("auto-log",              "autoLog",             |s| Safe::Yes(s.auto_log)),
    ("prompt-to-log",         "promptToLog",         |s| Safe::Yes(s.prompt_to_log)),
    ("ai-cw",                 "aiCwEnabled",         |s| Safe::Yes(s.ai_cw_enabled)),
    ("unassisted",            "unassistedMode",      |s| Safe::Yes(s.unassisted_mode)),
    ("wsjtx-udp",             "wsjtxUdp",            |s| Safe::Yes(s.wsjtx_udp)),
    ("pskreporter",           "pskreporter",         |s| Safe::Yes(s.pskreporter)),
    ("cluster",               "clusterEnabled",      |s| Safe::Yes(s.cluster_enabled)),
    ("freedv-list",           "freedvList",          |s| Safe::Yes(s.freedv_list)),
    ("aprs-is",               "aprsIsEnabled",       |s| Safe::Yes(s.aprs_is_enabled)),
    ("cat-broker",            "catBroker",           |s| Safe::Yes(s.cat_broker)),
    ("tci-server",            "tciServer",           |s| Safe::Yes(s.tci_server)),
    ("connect-web",           "connectWeb",          |s| Safe::Yes(s.connect_web)),
    ("remote-stream",         "remoteStream",        |s| Safe::Yes(s.remote_stream)),
    ("popup-notifications",   "popupNotifications",  |s| Safe::Yes(s.popup_notifications)),
    ("launch-at-login",       "launchAtLogin",       |s| Safe::Yes(s.launch_at_login)),
    ("lotw-auto-upload",      "lotwAutoUpload",      |s| Safe::Yes(s.lotw_auto_upload)),
    ("qrz-logbook-upload",    "qrzLogbookUpload",    |s| Safe::Yes(s.qrz_logbook_upload)),
    ("clublog-upload",        "clublogUpload",       |s| Safe::Yes(s.clublog_upload)),
    ("eqsl-upload",           "eqslUpload",          |s| Safe::Yes(s.eqsl_upload)),
    ("hrdlog-upload",         "hrdlogUpload",        |s| Safe::Yes(s.hrdlog_upload)),
    ("wrl-upload",            "wrlUpload",           |s| Safe::Yes(s.wrl_upload)),
    ("cloudlog-upload",       "cloudlogUpload",      |s| Safe::Yes(s.cloudlog_upload)),
    ("callook-lookup",        "callookLookup",       |s| Safe::Yes(s.callook_lookup)),
];

/// Per-radio settings the summary may show. Not the serial port's by-id path, not a network
/// radio's address or user name, not the radio's nickname: those are free text.
#[rustfmt::skip]
pub(crate) const RADIO_ROWS: &[Row<RadioProfile>] = &[
    ("enabled",          "enabled",        |r| Safe::Yes(r.enabled)),
    ("hamlib-model",     "rigModel",       |r| num(r.rig_model)),
    ("cat",              "rigConn",        |r| word(&r.rig_conn, RIG_CONNS)),
    ("baud",             "baud",           |r| num(r.baud)),
    ("ptt",              "pttMethod",      |r| word(&r.ptt_method, PTT_METHODS)),
    ("icom-native-cat",  "icomNativeCat",  |r| Safe::Yes(r.icom_native_cat)),
    ("icom-data-mode",   "icomDataMode",   |r| num(r.icom_data_mode)),
    ("omnirig-slot",     "omnirigSlot",    |r| num(r.omnirig_slot)),
    ("tx-audio",         "txAudioSource",  |r| word(&r.tx_audio_source, TX_AUDIO)),
    ("pc-mic",           "pcMic",          |r| Safe::Yes(r.pc_mic)),
    ("rated-watts",      "ratedWatts",     |r| num(r.rated_watts)),
    ("rotator-model",    "rotatorModel",   |r| num(r.rotator_model)),
    ("amp-follow-band",  "ampFollowBand",  |r| Safe::Yes(r.amp_follow_band)),
];

/// The radio's make and model, from the rig catalogue by its Hamlib number — never the stored
/// name, which is text.
fn rig_name(model: u32) -> Option<&'static str> {
    #[cfg(feature = "radio")]
    {
        tempo_audio::rigmodels::rig_model_name(model)
    }
    #[cfg(not(feature = "radio"))]
    {
        let _ = model;
        None
    }
}

fn row_value<T>(row: &Row<T>, of: &T) -> String {
    (row.2)(of).show()
}

/// One station-wide row's value by its key, as [`radio_value`] is for a radio's.
fn setting_value(key: &str, s: &Settings) -> String {
    SETTINGS_ROWS
        .iter()
        .find(|row| row.0 == key)
        .map_or_else(|| "unknown".into(), |row| row_value(row, s))
}

/// One radio row's value by its key, so the summary cannot pick the wrong row if the list moves.
fn radio_value(key: &str, r: &RadioProfile) -> String {
    RADIO_ROWS
        .iter()
        .find(|row| row.0 == key)
        .map_or_else(|| "unknown".into(), |row| row_value(row, r))
}

// ── The scrubber ─────────────────────────────────────────────────────────────────────────────

/// What the scrubber knows about this station and this computer. Values in memory only.
#[derive(Debug, Clone, Default)]
pub(crate) struct Identity {
    /// The home folder, as the OS gives it.
    pub home: Option<String>,
    /// The account name.
    pub account: Option<String>,
    /// The computer's name.
    pub computer: Option<String>,
    /// The operator's callsign from Settings.
    pub mycall: Option<String>,
    /// The literal values of the secrets that live in Settings (ClubLog and Cloudlog keys).
    pub secrets: Vec<String>,
    /// Words that look like callsigns but are not: mode and rig names.
    pub keep: Vec<String>,
    /// The sound devices Settings names (every input, output, microphone and monitor device),
    /// longest first, so a line in a shape nobody listed still loses them ([`Scrubber::devices`]).
    pub devices: Vec<String>,
}

/// Mode and format names shaped like callsigns. The rig catalogue's own model names are added
/// to these at run time ([`keep_list`]).
const KEEP_WORDS: &[&str] = &[
    "JT4A", "JT4B", "JT4C", "JT4D", "JT4E", "JT4F", "JT4G", "JT9A", "JT9B", "JT9C", "JT9D", "JT9E",
    "JT9F", "JT9G", "JT9H", "JT65A", "JT65B", "JT65C", "Q65A", "Q65B", "Q65C", "Q65D", "Q65E",
    "FST4W", "C4FM", "S16LE", "S16BE", "S24LE", "S24BE", "S32LE", "S32BE", "F32LE", "F32BE",
    "F64LE", "F64BE", "K3S", "K4D", "K4HD",
];

/// The keep-list: [`KEEP_WORDS`] and every callsign-shaped word in the rig catalogue's names.
pub(crate) fn keep_list() -> Vec<String> {
    let mut keep: Vec<String> = KEEP_WORDS.iter().map(|w| w.to_string()).collect();
    #[cfg(feature = "radio")]
    for (_, name) in tempo_audio::rigmodels::all_rig_models() {
        for tok in name.split(|c: char| !c.is_ascii_alphanumeric()) {
            let up = tok.to_ascii_uppercase();
            if is_call_base(&up) && !keep.contains(&up) {
                keep.push(up);
            }
        }
    }
    keep
}

/// The diagnostic log's records that carry a JS8 message or an APRS-IS relay, as the code that
/// writes them shapes them: (event, the detail starts, the words that say what happened end at
/// the first of these after it — empty: they end where the start does). What follows is the
/// message, and becomes `<message>`. The writers: `js8.rs` (a message to me, a relay, a frame
/// withheld or refused), `js8_links.rs` (an APRS-IS relay), and the JS8 station's own notices
/// (an automatic reply or a relay not made or not sent).
const MESSAGE_LINES: &[(&str, &str, &str)] = &[
    ("js8", "to me: ", ""),
    ("js8", "relayed via ", ": "),
    ("js8", "APRS-IS relay not queued, the queue is full: ", ""),
    ("js8", "APRS-IS relay not sent, ", ": "),
    ("js8", "APRS-IS relay: ", ": "),
    ("js8", "Auto-reply not made, ", ": "),
    ("js8", "Auto-reply not sent, ", ": "),
    ("tx", "JS8 ", " frame withheld (not armed): "),
    ("tx", "JS8 ", " outside the license's privileges: "),
    // As Nexus 1.26 and older spelled it: their lines are still in a log on disk.
    ("tx", "JS8 ", " outside the licence's privileges: "),
];

/// The `js8` records that hold no message, kept whole: the band schedule, a QSY, a checksum or
/// heartbeat note, the station's fixed notices and the API's errors.
const JS8_NO_MESSAGE: &[&str] = &[
    "band schedule",
    "QSY to center: ",
    // As Nexus 1.26 and older spelled it: their lines are still in a log on disk.
    "QSY to centre: ",
    "checksum failed from ",
    "@ALLCALL from ",
    "heartbeat from ",
    "Group message held 48 hours removed",
    "Inbox full: ",
    "Relay chain over ",
    "Reply queue full: ",
    "Idle watchdog: ",
    "JS8Call's API",
];

fn js8_no_message(detail: &str) -> bool {
    JS8_NO_MESSAGE.iter().any(|p| detail.starts_with(p))
        || detail.split_once(' ').is_some_and(|(_, rest)| {
            rest.starts_with("heartbeats more often than every 55 minutes")
        })
}

/// A diagnostic log record (`2026-12-02 21:20:00Z  INFO   js8: detail`): its event and where
/// its detail starts. `None` for any other line.
fn log_record(line: &str) -> Option<(&str, usize)> {
    let b = line.as_bytes();
    let stamp = b.len() > 20
        && b[..4].iter().all(u8::is_ascii_digit)
        && b[4] == b'-'
        && b[10] == b' '
        && b[19] == b'Z';
    if !stamp {
        return None;
    }
    let rest = line[20..].trim_start_matches(' ');
    let level_end = rest.find(' ')?;
    if !matches!(&rest[..level_end], "DEBUG" | "INFO" | "WARN" | "ERROR") {
        return None;
    }
    let rest = rest[level_end..].trim_start_matches(' ');
    let (event, _) = rest.split_once(": ")?;
    if event.is_empty()
        || !event
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-' || c == b'_')
    {
        return None;
    }
    Some((event, line.len() - rest.len() + event.len() + 2))
}

/// One report's scrubber: the rules in order, the callsign numbers handed out so far, and the
/// counts. A fresh one per render, so the same options always give the same file.
pub(crate) struct Scrubber<'a> {
    id: &'a Identity,
    include_mycall: bool,
    mycall_base: Option<String>,
    calls: HashMap<String, usize>,
    /// The number each sound device name got, in the order the names appeared.
    device_numbers: HashMap<String, usize>,
    /// The last log record's message was cut, or the body began before any record, so the
    /// continuation lines that follow are cut too.
    in_message: bool,
    /// "Audio device names" is ticked: the operator shares them, so the log keeps them too.
    pub(crate) include_devices: bool,
    pub(crate) removed: Removed,
}

impl<'a> Scrubber<'a> {
    pub(crate) fn new(id: &'a Identity, include_mycall: bool) -> Self {
        let mycall_base = id.mycall.as_deref().and_then(call_base);
        Scrubber {
            id,
            include_mycall,
            mycall_base,
            calls: HashMap::new(),
            device_numbers: HashMap::new(),
            in_message: false,
            include_devices: false,
            removed: Removed::default(),
        }
    }

    /// ⭐ The one way out: every section body passes through here, line by line, in this order.
    pub(crate) fn scrub(&mut self, text: &str) -> String {
        // A log excerpt can begin part-way through a record, so continuation lines at its front
        // may belong to a message whose head was left out: they are cut as that message's.
        self.in_message = true;
        let mut out = String::with_capacity(text.len());
        for (i, line) in text.split('\n').enumerate() {
            if i > 0 {
                out.push('\n');
            }
            out.push_str(&self.line(line));
        }
        out
    }

    fn line(&mut self, line: &str) -> String {
        let s = self.messages(line);
        let s = self.credentials(&s);
        let s = self.secrets(&s);
        let s = self.emails(&s);
        let s = self.devices(&s);
        let s = self.serial_ports(&s);
        let s = self.home_paths(&s);
        let s = self.onedrive(&s);
        let s = self.names(&s);
        let s = self.macs(&s);
        let s = self.ip_addresses(&s);
        let s = self.host_names(&s);
        let s = self.coordinates(&s);
        let s = self.grids(&s);
        self.callsigns(&s)
    }

    /// Other people's messages: the text of a JS8 message or an APRS-IS relay in a log record
    /// becomes `<message>`, and so does every continuation line of that record. The record keeps
    /// its time, level, event and the words that say what happened ([`MESSAGE_LINES`]). A `js8`
    /// record of a shape this file does not know loses its whole detail, unless it is one of the
    /// [`JS8_NO_MESSAGE`] lines: a new message line is cut before anyone thinks to list it.
    fn messages(&mut self, s: &str) -> String {
        if self.in_message && s.starts_with("    ") {
            self.removed.messages += 1;
            return "    <message>".to_string();
        }
        if is_left_out_line(s) {
            return s.to_string();
        }
        self.in_message = false;
        let Some((event, at)) = log_record(s) else {
            return s.to_string();
        };
        let detail = &s[at..];
        let listed = MESSAGE_LINES.iter().find_map(|&(ev, starts, head_ends)| {
            if ev != event || !detail.starts_with(starts) {
                return None;
            }
            let rest = &detail[starts.len()..];
            if head_ends.is_empty() {
                return Some(starts.len());
            }
            rest.find(head_ends)
                .map(|p| starts.len() + p + head_ends.len())
        });
        let keep = match listed {
            Some(head) => head,
            None if event == "js8" && !js8_no_message(detail) => 0,
            None => return s.to_string(),
        };
        self.in_message = true;
        self.removed.messages += 1;
        format!("{}<message>", &s[..at + keep])
    }

    /// The log writer's credential rules, re-applied for lines written by older builds.
    fn credentials(&mut self, s: &str) -> String {
        let out = redact_credentials(s);
        let added = out
            .matches(REDACTED)
            .count()
            .saturating_sub(s.matches(REDACTED).count());
        self.removed.credentials += added as u64;
        out
    }

    /// The literal values of the secrets that live in Settings, wherever they appear.
    fn secrets(&mut self, s: &str) -> String {
        let mut out = s.to_string();
        for secret in &self.id.secrets {
            let secret = secret.trim();
            if secret.len() < 4 {
                continue;
            }
            let n = out.matches(secret).count();
            if n > 0 {
                out = out.replace(secret, REDACTED);
                self.removed.credentials += n as u64;
            }
        }
        out
    }

    fn emails(&mut self, s: &str) -> String {
        let c: Vec<char> = s.chars().collect();
        let mut out = String::with_capacity(s.len());
        let mut i = 0;
        let mut last = 0;
        while i < c.len() {
            if c[i] == '@' {
                let mut a = i;
                while a > 0 && is_email_local(c[a - 1]) {
                    a -= 1;
                }
                let mut b = i + 1;
                while b < c.len() && (c[b].is_ascii_alphanumeric() || c[b] == '-' || c[b] == '.') {
                    b += 1;
                }
                // Trailing dots are punctuation, not the domain.
                while b > i + 1 && c[b - 1] == '.' {
                    b -= 1;
                }
                let domain: String = c[i + 1..b].iter().collect();
                if a < i && a >= last && domain_like(&domain) {
                    out.extend(&c[last..a]);
                    out.push_str("<email>");
                    self.removed.email_addresses += 1;
                    last = b;
                    i = b;
                    continue;
                }
            }
            i += 1;
        }
        out.extend(&c[last..]);
        out
    }

    /// Sound device names: `<device-1>`, or `<device-1: kind>` when fixed words in the name tell
    /// its kind ([`device_kind`]), counted with the hardware addresses; each distinct name gets
    /// its own number ([`Self::device_mask`]). A name can be a person's ("…'s headphones"),
    /// which is why the audio devices section is off by default; the log names devices too, so a
    /// report masks them there as well and keeps the words around each one that say which device
    /// it was (capture, microphone, input, output, the list offered).
    /// Ticking "Audio device names" shares them, so then the log keeps them too.
    ///
    /// Three nets, in order: a quoted name where a writer puts one ([`DEVICE_BEFORE`], the census
    /// of writers); the unquoted list of devices the audio backend offered when a named one was
    /// missing; and every device Settings names, wherever else it stands and however it is
    /// quoted. The first two come first because they see a whole name: a Settings name inside a
    /// longer one (`Speakers` in `Speakers (…)`) would otherwise mask only its own part of it.
    /// The generic names ([`GENERIC_DEVICES`], `<system default>`) stay: they identify nobody. So
    /// does a Linux ALSA PCM name ([`is_alsa_pcm`]), except a Settings name inside it.
    fn devices(&mut self, s: &str) -> String {
        if self.include_devices {
            return s.to_string();
        }
        let out = s;
        // A quoted name where a writer puts one.
        let mut res = String::with_capacity(out.len());
        let (mut last, mut i, mut named_end) = (0, 0, None);
        while let Some(open) = out[i..].find('"').map(|n| i + n) {
            let Some(close) = quoted_end(out, open) else {
                break;
            };
            let inner = &out[open + 1..close];
            let named = DEVICE_BEFORE.iter().any(|a| out[..open].ends_with(a))
                || named_end.is_some_and(|e| &out[e..open] == ", out ")
                || out[close + 1..].starts_with(" looks like the same device");
            if named {
                named_end = Some(close + 1);
                if is_named_device(inner) {
                    res.push_str(&out[last..=open]);
                    res.push_str(&self.device_mask(inner));
                    self.removed.hardware_addresses += 1;
                    last = close;
                }
            }
            i = close + 1;
        }
        res.push_str(&out[last..]);
        // The devices the backend offered, unquoted, up to the sentence after them.
        const OFFERED: &str = "device(s) when opening: ";
        let mut out = String::with_capacity(res.len());
        let mut rest = res.as_str();
        while let Some(p) = rest.find(OFFERED) {
            let from = p + OFFERED.len();
            let to = rest[from..]
                .find(". If it is on the menu")
                .map_or(rest.len(), |n| from + n);
            out.push_str(&rest[..from]);
            for (k, item) in rest[from..to].split(", ").enumerate() {
                if k > 0 {
                    out.push_str(", ");
                }
                if is_named_device(item) {
                    out.push_str(&self.device_mask(item));
                    self.removed.hardware_addresses += 1;
                } else {
                    out.push_str(item);
                }
            }
            rest = &rest[to..];
        }
        out.push_str(rest);
        // Every device Settings names, outside the masks above: a quoted or offered name that
        // holds one is already masked whole, and a mask is never masked again.
        let id = self.id;
        for name in &id.devices {
            let debug = format!("{name:?}");
            let debug = &debug[1..debug.len() - 1];
            for form in [name.as_str(), debug] {
                let (o, n) = replace_outside_masks(&out, form, || self.device_mask(name));
                out = o;
                self.removed.hardware_addresses += n;
            }
        }
        out
    }

    /// A sound device name's mask: its number in this report, the same for the same name and
    /// handed out in the order the scrubber meets names (as callsigns are), so a helper can tell one device
    /// from another (a Windows renumbering, `2- USB Audio CODEC` and `3- USB Audio CODEC`, or two
    /// rigs' codecs) without seeing either name; and its kind when fixed words in it tell one.
    fn device_mask(&mut self, name: &str) -> String {
        let next = self.device_numbers.len() + 1;
        let n = *self
            .device_numbers
            .entry(name.trim().to_string())
            .or_insert(next);
        match device_kind(name) {
            Some(kind) => format!("<device-{n}: {kind}>"),
            None => format!("<device-{n}>"),
        }
    }

    /// The company in a work OneDrive folder (`OneDrive - Example Corp`, and on a Mac
    /// `~/Library/CloudStorage/OneDrive-Example Corp`): `<org>`, counted with the folder paths.
    /// The Mac's personal folder, `OneDrive-Personal`, stays. The name runs to the next path
    /// separator or double quote, or to a `:`, `*` or `?` (no Windows folder name holds one, so an
    /// error after the path stays), or the line's end. A `'` never ends it: a company name can
    /// hold one anywhere (`O'Brien`, `…'s Hospital`, `Teachers' Union`), so in a path in single
    /// quotes, which nothing writes, `<org>` also takes the text after the closing quote up to the
    /// next stop: an over-scrub rather than a leak. The Mac folder's name is from Microsoft's
    /// documentation; no report from a Mac has been seen with it.
    fn onedrive(&mut self, s: &str) -> String {
        const HEADS: [&str; 2] = ["onedrive - ", "cloudstorage/onedrive-"];
        let low = s.to_ascii_lowercase();
        let mut out = String::with_capacity(s.len());
        let mut last = 0;
        while let Some((p, head)) = HEADS
            .iter()
            .filter_map(|h| low[last..].find(h).map(|p| (p, h)))
            .min()
        {
            let start = last + p + head.len();
            let end = s[start..]
                .find(['\\', '/', '"', '`', '|', '<', '>', '\t', ':', '*', '?'])
                .map_or(s.len(), |n| start + n);
            out.push_str(&s[last..start]);
            if *head == HEADS[1] && low[start..end] == *"personal" {
                out.push_str(&s[start..end]);
            } else if end > start {
                out.push_str("<org>");
                self.removed.user_paths += 1;
            }
            last = end;
        }
        out.push_str(&s[last..]);
        out
    }

    /// Serial device names that can carry the device's own serial number
    /// ([`names_a_serial_device`]): `<port>`, counted with the hardware addresses. The log names
    /// a port as it was configured (CAT, PTT, rotator, FSK and port-follow lines), and a USB
    /// adapter's name is often its serial number (`/dev/cu.usbserial-…`, a `by-id` link,
    /// `FTDIBUS\VID_…+…`). A plain name and number (`COM3`, `/dev/ttyUSB0`) stays: it identifies
    /// nobody and says which port.
    fn serial_ports(&mut self, s: &str) -> String {
        let b = s.as_bytes();
        let mut out = String::with_capacity(s.len());
        let mut i = 0;
        while i < s.len() {
            if port_may_start(b, i) {
                let end = s[i..].find(ends_a_port_name).map_or(s.len(), |n| i + n);
                let mut tok = s[i..end].trim_end_matches(['.', ':', '\\']);
                if !tok.contains('{') {
                    tok = tok.trim_end_matches('}');
                }
                if names_a_serial_device(tok) {
                    out.push_str("<port>");
                    self.removed.hardware_addresses += 1;
                    i += tok.len();
                    continue;
                }
            }
            let ch = s[i..].chars().next().unwrap_or(' ');
            out.push(ch);
            i += ch.len_utf8();
        }
        out
    }

    /// The home folder, as this computer names it and in every system's shape: `~`.
    fn home_paths(&mut self, s: &str) -> String {
        let mut out = s.to_string();
        if let Some(home) = self.id.home.as_deref().map(str::trim) {
            let home = home.trim_end_matches(['/', '\\']);
            if home.len() >= 3 {
                let mut variants = vec![home.to_string(), home.replace('\\', "/")];
                variants.push(home.replace('\\', "\\\\"));
                variants.dedup();
                for v in variants {
                    let (o, n) = replace_ci(&out, &v, "~", false);
                    out = o;
                    self.removed.user_paths += n;
                }
            }
        }
        let (o, n) = generic_home_paths(&out);
        self.removed.user_paths += n;
        o
    }

    /// The account and computer name as words anywhere else; for an account name with a space
    /// in it (`Jane Doe`), the whole name first and then each part of it, so a line that split
    /// the name still loses both halves.
    fn names(&mut self, s: &str) -> String {
        let mut out = s.to_string();
        let account = self.id.account.as_deref().map(str::trim);
        let mut names: Vec<(&str, &str)> = Vec::new();
        names.extend(account.map(|a| (a, "<user>")));
        names.extend(
            account
                .into_iter()
                .flat_map(str::split_whitespace)
                .map(|part| (part, "<user>")),
        );
        names.extend(
            self.id
                .computer
                .as_deref()
                .map(|c| (c.trim(), "<computer>")),
        );
        for (name, with) in names {
            if name.chars().count() < 3 {
                continue;
            }
            let (o, n) = replace_ci(&out, name, with, true);
            out = o;
            self.removed.user_paths += n;
        }
        out
    }

    /// `aa:bb:cc:dd:ee:ff` and `AA-BB-CC-DD-EE-FF`: `<mac>`; and a Bluetooth address written
    /// without separators ([`bare_bluetooth_addresses`]).
    fn macs(&mut self, s: &str) -> String {
        let b = s.as_bytes();
        let mut out = String::with_capacity(s.len());
        let mut last = 0;
        let mut i = 0;
        while i + 17 <= b.len() {
            let boundary_before = i == 0 || !(b[i - 1].is_ascii_alphanumeric() || b[i - 1] == b':');
            let boundary_after =
                i + 17 == b.len() || !(b[i + 17].is_ascii_alphanumeric() || b[i + 17] == b':');
            if boundary_before && boundary_after && is_mac(&b[i..i + 17]) {
                out.push_str(&s[last..i]);
                out.push_str("<mac>");
                self.removed.hardware_addresses += 1;
                i += 17;
                last = i;
                continue;
            }
            i += 1;
        }
        out.push_str(&s[last..]);
        let (out, n) = bare_bluetooth_addresses(&out);
        self.removed.hardware_addresses += n;
        out
    }

    /// Public IPv4 and IPv6 addresses: `<address>`. Loopback, private, link-local, shared and
    /// multicast ranges are kept: "the radio at 192.168.1.20 did not answer" identifies nobody.
    fn ip_addresses(&mut self, s: &str) -> String {
        let c: Vec<char> = s.chars().collect();
        let mut out = String::with_capacity(s.len());
        let mut i = 0;
        while i < c.len() {
            let before_ok = i == 0
                || !(c[i - 1].is_ascii_alphanumeric() || matches!(c[i - 1], '.' | '_' | ':'));
            if before_ok {
                // IPv4: digits and dots.
                if c[i].is_ascii_digit() {
                    let mut j = i;
                    while j < c.len() && (c[j].is_ascii_digit() || c[j] == '.') {
                        j += 1;
                    }
                    let mut end = j;
                    while end > i && c[end - 1] == '.' {
                        end -= 1;
                    }
                    let tok: String = c[i..end].iter().collect();
                    let after_ok =
                        end == c.len() || !(c[end].is_ascii_alphanumeric() || c[end] == '_');
                    if after_ok {
                        if let Ok(ip) = tok.parse::<std::net::Ipv4Addr>() {
                            if tok.split('.').count() == 4 && !ipv4_kept(ip) {
                                out.push_str("<address>");
                                self.removed.network_addresses += 1;
                                i = end;
                                continue;
                            }
                        }
                    }
                }
                // IPv6: hex digits and colons, at least two colons.
                if c[i].is_ascii_hexdigit() || c[i] == ':' {
                    let mut j = i;
                    while j < c.len() && (c[j].is_ascii_hexdigit() || c[j] == ':') {
                        j += 1;
                    }
                    let tok: String = c[i..j].iter().collect();
                    let after_ok = j == c.len() || !(c[j].is_ascii_alphanumeric() || c[j] == '_');
                    if after_ok && tok.matches(':').count() >= 2 {
                        if let Ok(ip) = tok.parse::<std::net::Ipv6Addr>() {
                            if !ipv6_kept(ip) {
                                out.push_str("<address>");
                                self.removed.network_addresses += 1;
                                i = j;
                                continue;
                            }
                            out.push_str(&tok);
                            i = j;
                            continue;
                        }
                    }
                }
            }
            out.push(c[i]);
            i += 1;
        }
        out
    }

    /// Host names (`dxc.example.org`): `<address>`. File names are not host names: a last label
    /// that is a file extension is left alone, as is anything inside a path.
    fn host_names(&mut self, s: &str) -> String {
        let c: Vec<char> = s.chars().collect();
        let mut out = String::with_capacity(s.len());
        let mut i = 0;
        while i < c.len() {
            if is_host_char(c[i]) && c[i] != '.' && c[i] != '-' && host_may_start(&c, i) {
                let mut j = i;
                while j < c.len() && is_host_char(c[j]) {
                    j += 1;
                }
                let mut end = j;
                while end > i && (c[end - 1] == '.' || c[end - 1] == '-') {
                    end -= 1;
                }
                let tok: String = c[i..end].iter().collect();
                let after_ok =
                    end == c.len() || !(c[end] == '_' || c[end] == '\\' || c[end] == '(');
                if after_ok && is_host_name(&tok) {
                    out.push_str("<address>");
                    self.removed.network_addresses += 1;
                } else if after_ok && is_a_macs_own_name(&tok) {
                    out.push_str("<host>");
                    self.removed.user_paths += 1;
                } else {
                    out.push_str(&tok);
                }
                i = end;
                continue;
            }
            out.push(c[i]);
            i += 1;
        }
        out
    }

    /// Latitude/longitude: a comma-separated decimal pair in range, a pair with hemisphere
    /// letters, or a labelled `lat=`/`lon=` value. `<position removed>`.
    fn coordinates(&mut self, s: &str) -> String {
        let mut out = s.to_string();
        let (o, n) = replace_lat_lon_pairs(&out);
        out = o;
        self.removed.coordinates += n;
        let (o, n) = replace_labelled_coordinates(&out);
        self.removed.coordinates += n;
        o
    }

    /// Grid locators of 6, 8 or 10 characters: their first 4.
    fn grids(&mut self, s: &str) -> String {
        let mut out = String::with_capacity(s.len());
        for (is_word, tok) in words(s) {
            if is_word && tok.len() >= 6 && is_grid(tok) {
                out.push_str(&tok[..4]);
                self.removed.grid_shortened += 1;
            } else {
                out.push_str(tok);
            }
        }
        out
    }

    /// Callsigns: the operator's (in any case, with `/P`, `-9` and prefix forms) as `<MYCALL>`
    /// unless ticked in; every other callsign-shaped word as `<CALL-n>`, one number per station.
    fn callsigns(&mut self, s: &str) -> String {
        let toks: Vec<(bool, &str)> = words(s).collect();
        let mut out = String::with_capacity(s.len());
        let mut k = 0;
        while k < toks.len() {
            let (is_word, tok) = toks[k];
            let upper = tok.to_ascii_uppercase();
            let mine = self
                .mycall_base
                .as_deref()
                .is_some_and(|m| m.eq_ignore_ascii_case(tok));
            let other = !mine
                && tok == upper
                && is_call_base(tok)
                && !self.id.keep.iter().any(|w| w == tok);
            if !is_word || !(mine || other) {
                out.push_str(tok);
                k += 1;
                continue;
            }
            let masked = !mine || !self.include_mycall;
            // A prefix (`PJ4/`) already written goes with a masked call.
            if masked && out.ends_with('/') {
                // The prefix starts after the found character, which may be several bytes long.
                let head = out[..out.len() - 1]
                    .char_indices()
                    .rev()
                    .find(|&(_, c)| !c.is_ascii_alphanumeric())
                    .map(|(p, c)| p + c.len_utf8())
                    .unwrap_or(0);
                let prefix = &out[head..out.len() - 1];
                if (1..=4).contains(&prefix.len())
                    && prefix
                        .chars()
                        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
                {
                    out.truncate(head);
                }
            }
            // A suffix (`/P`, `/QRP`, `/4`) or an SSID (`-9`) goes with it too.
            let mut next = k + 1;
            if next + 1 < toks.len() && toks[next].1 == "/" && toks[next + 1].0 {
                let suf = toks[next + 1].1;
                if (1..=3).contains(&suf.len())
                    && suf.chars().all(|c| c.is_ascii_alphanumeric())
                    && !is_call_base(suf)
                {
                    next += 2;
                }
            } else if next + 1 < toks.len() && toks[next].1 == "-" && toks[next + 1].0 {
                let ssid = toks[next + 1].1;
                if (1..=2).contains(&ssid.len()) && ssid.chars().all(|c| c.is_ascii_digit()) {
                    next += 2;
                }
            }
            if mine {
                if self.include_mycall {
                    for t in &toks[k..next] {
                        out.push_str(t.1);
                    }
                } else {
                    out.push_str("<MYCALL>");
                    self.removed.my_callsign += 1;
                }
            } else {
                let n = self.calls.len() + 1;
                let n = *self.calls.entry(upper).or_insert(n);
                out.push_str(&format!("<CALL-{n}>"));
                self.removed.other_callsigns += 1;
            }
            k = next;
        }
        out
    }
}

/// Split into runs of ASCII letters and digits (`true`) and everything else (`false`), each
/// non-word character on its own.
fn words(s: &str) -> impl Iterator<Item = (bool, &str)> {
    let mut rest = s;
    std::iter::from_fn(move || {
        let first = rest.chars().next()?;
        let len = if first.is_ascii_alphanumeric() {
            rest.find(|c: char| !c.is_ascii_alphanumeric())
                .unwrap_or(rest.len())
        } else {
            first.len_utf8()
        };
        let (tok, tail) = rest.split_at(len);
        rest = tail;
        Some((first.is_ascii_alphanumeric(), tok))
    })
}

/// A callsign without prefix or suffix: a prefix of 1–3 letters and digits holding a letter,
/// one digit, and 1–4 letters (`W1AW`, `KD9TAW`, `9A1A`, `3DA0AB`, `W100AW`). Upper case.
pub(crate) fn is_call_base(tok: &str) -> bool {
    let b = tok.as_bytes();
    if !(3..=10).contains(&b.len())
        || !b
            .iter()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
    {
        return false;
    }
    let suffix = b
        .iter()
        .rev()
        .take_while(|c| c.is_ascii_uppercase())
        .count();
    if !(1..=4).contains(&suffix) {
        return false;
    }
    let rest = &b[..b.len() - suffix];
    (2..=4).contains(&rest.len())
        && rest[rest.len() - 1].is_ascii_digit()
        && rest.iter().any(|c| c.is_ascii_uppercase())
}

/// The base call out of a configured callsign (`PJ4/K1ABC/P` → `K1ABC`).
fn call_base(call: &str) -> Option<String> {
    let up = call.trim().to_ascii_uppercase();
    if up.len() < 3 {
        return None;
    }
    up.split(['/', '-'])
        .filter(|p| is_call_base(p))
        .max_by_key(|p| p.len())
        .map(str::to_string)
        .or_else(|| (up.chars().all(|c| c.is_ascii_alphanumeric())).then_some(up))
}

fn is_grid(tok: &str) -> bool {
    let b = tok.as_bytes();
    if !matches!(b.len(), 6 | 8 | 10) {
        return false;
    }
    let field = |c: u8| matches!(c.to_ascii_uppercase(), b'A'..=b'R');
    let sub = |c: u8| matches!(c.to_ascii_uppercase(), b'A'..=b'X');
    let digit = |c: u8| c.is_ascii_digit();
    field(b[0])
        && field(b[1])
        && digit(b[2])
        && digit(b[3])
        && sub(b[4])
        && sub(b[5])
        && (b.len() < 8 || (digit(b[6]) && digit(b[7])))
        && (b.len() < 10 || (sub(b[8]) && sub(b[9])))
}

fn is_email_local(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '%' | '+' | '-')
}

fn domain_like(d: &str) -> bool {
    let labels: Vec<&str> = d.split('.').collect();
    labels.len() >= 2
        && labels.iter().all(|l| !l.is_empty())
        && labels
            .last()
            .is_some_and(|l| l.len() >= 2 && l.chars().all(|c| c.is_ascii_alphabetic()))
}

fn is_mac(b: &[u8]) -> bool {
    let sep = b[2];
    if sep != b':' && sep != b'-' {
        return false;
    }
    (0..6).all(|g| {
        let at = g * 3;
        b[at].is_ascii_hexdigit() && b[at + 1].is_ascii_hexdigit() && (g == 5 || b[at + 2] == sep)
    })
}

fn ipv4_kept(ip: std::net::Ipv4Addr) -> bool {
    let o = ip.octets();
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        // Shared address space (carrier NAT, overlay networks): not a public address.
        || (o[0] == 100 && (64..=127).contains(&o[1]))
}

fn ipv6_kept(ip: std::net::Ipv6Addr) -> bool {
    let s = ip.segments();
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || (s[0] & 0xfe00) == 0xfc00 // unique local
        || (s[0] & 0xffc0) == 0xfe80 // link-local
}

/// What ends a port name in a log line: white space, quotes, brackets, list punctuation, `|`,
/// `*`, `@`, `=`, and any character outside ASCII (a no-break space, a curly quote, an arrow).
fn ends_a_port_name(c: char) -> bool {
    !c.is_ascii()
        || c.is_ascii_whitespace()
        || matches!(
            c,
            '"' | '\''
                | '`'
                | '('
                | ')'
                | '<'
                | '>'
                | ','
                | ';'
                | '['
                | ']'
                | '|'
                | '*'
                | '@'
                | '='
        )
}

/// What may continue a path or a word, so a port name never starts right after it.
fn continues_a_path(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'/' | b'\\' | b'.' | b'_' | b'-' | b'~')
}

/// Where a port name may start: anywhere that is not the middle of a path or a word, whatever
/// character stands in front (so a no-break space, a curly quote, a brace or a bar cannot hide
/// one), except right after a drive letter's colon (`D:\USB\…` is a folder, not a device); and
/// `/dev/` also right after a word with no path in it, such as an option glued to its value
/// (`-r/dev/…`), but not inside a path (`~/dev/…`, `/home/x/dev/…`).
fn port_may_start(b: &[u8], i: usize) -> bool {
    if i == 0 {
        return true;
    }
    if !continues_a_path(b[i - 1]) {
        let drive = b[i - 1] == b':'
            && i >= 2
            && b[i - 2].is_ascii_alphabetic()
            && (i == 2 || !b[i - 3].is_ascii_alphanumeric())
            && matches!(b[i], b'\\' | b'/');
        return !drive;
    }
    b[i..].starts_with(b"/dev/")
        && !b[..i]
            .iter()
            .rev()
            .take_while(|&&c| continues_a_path(c))
            .any(|&c| matches!(c, b'/' | b'\\' | b'~'))
}

/// A serial device's name that may carry the device's own serial number: anything under
/// `/dev/serial/` and any `by-id/` link, a name directly under `/dev/` that is not plain letters
/// and a number (`/dev/cu.usbserial-…`), the same as its last path segment alone (`usb-…_…`,
/// `usb-…-if00-port0`, `cu.…`, `tty.…`, unless that is a host name with no `usb` in it), and a
/// Windows device instance (`FTDIBUS…`, `USB#…`, `BTHENUM…`, anything naming both `VID_` and
/// `PID_`, with or without `\\?\`). Not `COM3`, `\\.\COM3`, `/dev/ttyUSB0`, a deeper `/dev/`
/// node (`/dev/pts/3`, `/dev/snd/pcmC1D0p`), or a drive, share or pipe path.
fn names_a_serial_device(tok: &str) -> bool {
    if let Some(rest) = tok.strip_prefix("/dev/") {
        if rest.starts_with("serial/") || rest.contains("by-id/") {
            return true;
        }
        let digits = rest.trim_end_matches(|c: char| c.is_ascii_digit());
        return !rest.is_empty()
            && !rest.contains('/')
            && !digits.bytes().all(|c| c.is_ascii_alphabetic());
    }
    let up = tok
        .trim_start_matches(['\\', '?', '.'])
        .to_ascii_uppercase();
    let segment = |p: &str| up.strip_prefix(p).is_some_and(|r| r.len() > 1);
    ((segment("CU.") || segment("TTY.")) && (up.contains("USB") || !is_host_name(tok)))
        || (up.starts_with("USB-") && (up.contains("-IF") || up.contains('_')))
        || up.starts_with("FTDIBUS")
        || up.starts_with("BTHENUM")
        || up.starts_with("USB#")
        || up.starts_with("USB\\")
        || (up.contains("VID_") && up.contains("PID_"))
}

/// A Bluetooth address written as 12 hex digits with no separators, standing alone: `<mac>`,
/// where the line is about Bluetooth or the address is a segment of a Windows device instance
/// (`…&0&001A7DDA7113_C00000000`). Not elsewhere, and never a run that is part of something
/// longer, follows `0x` (a crash address), ends a GUID (`…-00805F9B34FB}`) or is followed by
/// `Hz` (a frequency), so frequencies, hashes, error codes and crash addresses stay as written.
/// An address of digits alone is still masked: a frequency says it is one by its unit.
fn bare_bluetooth_addresses(s: &str) -> (String, u64) {
    let hertz = |after: &[u8]| {
        let after = after.strip_prefix(b" ").unwrap_or(after);
        after.len() >= 2
            && after[..2].eq_ignore_ascii_case(b"hz")
            && after.get(2).is_none_or(|c| !c.is_ascii_alphanumeric())
    };
    let low = s.to_ascii_lowercase();
    let about_bluetooth = ["bluetooth", "bthenum", "bthle"]
        .iter()
        .any(|w| low.contains(w));
    let b = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let (mut last, mut n) = (0, 0);
    let mut i = 0;
    while i < b.len() {
        let starts = i == 0 || !b[i - 1].is_ascii_alphanumeric();
        if starts && b[i].is_ascii_hexdigit() {
            let end = b[i..]
                .iter()
                .position(|c| !c.is_ascii_alphanumeric())
                .map_or(b.len(), |k| i + k);
            let lone = end - i == 12 && b[i..end].iter().all(u8::is_ascii_hexdigit);
            let before = if i == 0 { b' ' } else { b[i - 1] };
            if lone && before != b'-' && (about_bluetooth || before == b'&') && !hertz(&b[end..]) {
                out.push_str(&s[last..i]);
                out.push_str("<mac>");
                n += 1;
                last = end;
            }
            i = end;
            continue;
        }
        i += 1;
    }
    out.push_str(&s[last..]);
    (out, n)
}

/// A Mac's (or an iPhone's) own network name, `<Name>s-MacBook-Pro.local`: the computer's name,
/// which is a person's by default. Other `.local` names (a radio, a small computer) are kept.
fn is_a_macs_own_name(tok: &str) -> bool {
    let low = tok.to_ascii_lowercase();
    let Some(label) = low.strip_suffix(".local") else {
        return false;
    };
    !label.contains('.')
        && label.split('-').any(|w| {
            matches!(
                w,
                "mac" | "macbook" | "imac" | "macmini" | "iphone" | "ipad"
            )
        })
}

/// The names that say which device without naming one: kept as written.
const GENERIC_DEVICES: &[&str] = &[
    "default",
    "sysdefault",
    "pulse",
    "pipewire",
    "jack",
    "system default",
];

/// Where the log's writers put a sound device's name, quoted: the census of every log line that
/// names one (the radio loop's start, the capture opens, stalls and failures, the computer
/// microphone, and the audio backend's "device … is not available"). The playback device of
/// `radio loop starting (in "…", out "…")` follows the input's.
const DEVICE_BEFORE: &[&str] = &[
    "radio loop starting (in ",
    "capture opened on ",
    "capture delivering on ",
    "capture on ",
    "capture FAILED to open on ",
    "capture still failing to open on ",
    "microphone ",
    "input device ",
    "output device ",
];

/// A device's name, not a generic one, an ALSA PCM name or one already masked.
fn is_named_device(name: &str) -> bool {
    let name = name.trim();
    !name.is_empty()
        && !name.starts_with('<')
        && !GENERIC_DEVICES.iter().any(|g| g.eq_ignore_ascii_case(name))
        && !is_alsa_pcm(name)
}

/// A Linux ALSA PCM name, whole: a plugin, then its arguments (`plughw:CARD=CODEC,DEV=0`,
/// `hw:1,0`, `sysdefault:CARD=CODEC`). The plugin and the card's and device's ids come from the
/// driver (the card's chip or its USB product name), not from a person, and Linux audio faults
/// turn on exactly which plugin and which card, so the name stays. An argument is a bare id or
/// `KEY=id`, an id being letters, digits, `_` and `-` only, so a name with a space, a quote or an
/// address in it (a Bluetooth `DEV=` MAC) is not one and is masked as any other.
fn is_alsa_pcm(name: &str) -> bool {
    let Some((plugin, args)) = name.split_once(':') else {
        return false;
    };
    let id = |v: &str| {
        !v.is_empty()
            && v.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    };
    plugin.starts_with(|c: char| c.is_ascii_lowercase())
        && plugin
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
        && args.split(',').all(|arg| match arg.split_once('=') {
            Some((key, v)) => {
                !key.is_empty() && key.bytes().all(|b| b.is_ascii_uppercase()) && id(v)
            }
            None => id(arg),
        })
}

/// Every kind [`device_kind`] gives, so a mask the scrubber wrote is told from other text.
const DEVICE_KINDS: [&str; 11] = [
    "Bluetooth headset",
    "Bluetooth device",
    "virtual audio cable",
    "USB audio codec",
    "audio codec",
    "headset",
    "headphones",
    "USB audio device",
    "HDMI output",
    "speakers",
    "microphone",
];

/// The kind of sound device a name says it is, from fixed words only (so nothing of the name
/// itself passes through): a Bluetooth headset, a USB audio codec, headphones and so on.
fn device_kind(name: &str) -> Option<&'static str> {
    let low = name.to_ascii_lowercase();
    let words: Vec<&str> = low
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    let has = |w: &[&str]| words.iter().any(|x| w.contains(x));
    Some(if low.contains("hands-free") || has(&["handsfree"]) {
        "Bluetooth headset"
    } else if has(&["bluetooth", "bthenum", "bthhfenum"]) {
        "Bluetooth device"
    } else if has(&["virtual", "cable"]) {
        "virtual audio cable"
    } else if has(&["codec"]) && has(&["usb"]) {
        "USB audio codec"
    } else if has(&["codec"]) {
        "audio codec"
    } else if has(&["headset"]) {
        "headset"
    } else if has(&["headphone", "headphones"]) {
        "headphones"
    } else if has(&["usb"]) {
        "USB audio device"
    } else if has(&["hdmi"]) {
        "HDMI output"
    } else if has(&["speaker", "speakers"]) {
        "speakers"
    } else if has(&["mic", "microphone", "microphones"]) {
        "microphone"
    } else {
        return None;
    })
}

/// `from` replaced by `to()` wherever it stands outside a device mask already in `s`, and how many
/// times; `to` is called only for a replacement, so a name that is not there takes no number. A
/// mask is one the scrubber writes exactly ([`is_device_mask`]); other text that starts with
/// `<device` in the log shields nothing.
fn replace_outside_masks(s: &str, from: &str, mut to: impl FnMut() -> String) -> (String, u64) {
    let mut out = String::with_capacity(s.len());
    let (mut last, mut i, mut n) = (0, 0, 0);
    while let Some(p) = s[i..].find(from).map(|k| i + k) {
        let mask_end = s[..p].rfind('<').and_then(|open| {
            let close = open + s[open..].find('>')?;
            let mask = &s[open..=close];
            (close >= p && is_device_mask(mask)).then_some(close + 1)
        });
        if let Some(end) = mask_end {
            i = end;
            continue;
        }
        out.push_str(&s[last..p]);
        out.push_str(&to());
        n += 1;
        last = p + from.len();
        i = last;
    }
    out.push_str(&s[last..]);
    (out, n)
}

/// Whether `mask` is exactly a mask [`Scrubber::device_mask`] writes (`<device-N>`,
/// `<device-N: K>` for a kind [`device_kind`] gives), or `<system default>`.
fn is_device_mask(mask: &str) -> bool {
    if mask == "<system default>" {
        return true;
    }
    let Some(rest) = mask
        .strip_prefix("<device-")
        .and_then(|r| r.strip_suffix('>'))
    else {
        return false;
    };
    let (n, kind) = match rest.split_once(": ") {
        Some((n, kind)) => (n, Some(kind)),
        None => (rest, None),
    };
    !n.is_empty()
        && n.bytes().all(|b| b.is_ascii_digit())
        && kind.is_none_or(|k| DEVICE_KINDS.contains(&k))
}

/// The end of a quoted name that starts at `open`: the next `"` not escaped by a `\`.
fn quoted_end(s: &str, open: usize) -> Option<usize> {
    let b = s.as_bytes();
    let mut i = open + 1;
    while i < b.len() {
        match b[i] {
            b'\\' => i += 2,
            b'"' => return Some(i),
            _ => i += 1,
        }
    }
    None
}

/// Every sound device Settings names, longest first: the inputs, outputs, computer and voice
/// microphones and monitor outputs, of the station and of each radio.
fn settings_devices(s: &Settings) -> Vec<String> {
    let mut names: Vec<String> = [
        &s.audio_in,
        &s.audio_out,
        &s.pc_mic_device,
        &s.voice_mic_device,
        &s.monitor_device,
    ]
    .into_iter()
    .chain(s.radios.iter().flat_map(|r| {
        [
            &r.audio_in,
            &r.audio_out,
            &r.pc_mic_device,
            &r.voice_mic_device,
            &r.monitor_device,
        ]
    }))
    .map(|n| n.trim().to_string())
    .filter(|n| n.chars().count() >= 4 && is_named_device(n))
    .collect();
    names.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
    names.dedup();
    names
}

fn is_host_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '.' || c == '-'
}

/// A host name starts after a space, an opening bracket or quote, `=`, `,`, `@` or `//` — not
/// inside a path (`src/engine.rs`) or an identifier (`tempo_app.x`).
fn host_may_start(c: &[char], i: usize) -> bool {
    if i == 0 {
        return true;
    }
    let p = c[i - 1];
    if p == '/' {
        return i >= 2 && c[i - 2] == '/';
    }
    p.is_whitespace() || matches!(p, '(' | '[' | '"' | '\'' | '=' | ',' | '@' | '<' | '`')
}

/// File extensions, so `nexus-diag.log` and `engine.rs` are never taken for host names.
const FILE_EXTS: &[&str] = &[
    "adi", "adif", "app", "appimage", "bak", "bat", "bin", "cfg", "cjs", "conf", "crt", "css",
    "csv", "cty", "dat", "db", "deb", "dll", "dmg", "dylib", "exe", "flac", "gif", "gz", "htm",
    "html", "ico", "ini", "jpeg", "jpg", "js", "json", "jsonl", "jsx", "lnk", "lock", "log", "map",
    "md", "mjs", "mp3", "msi", "ogg", "old", "pdf", "pem", "plist", "png", "ps1", "py", "rpm",
    "rs", "sh", "so", "sqlite", "svg", "sym", "tar", "tmp", "toml", "ts", "tsx", "ttf", "txt",
    "wasm", "wav", "woff", "woff2", "xml", "xz", "yaml", "yml", "zip",
];

fn is_host_name(tok: &str) -> bool {
    let labels: Vec<&str> = tok.split('.').collect();
    if labels.len() < 2 || tok.eq_ignore_ascii_case("localhost") {
        return false;
    }
    if !labels
        .iter()
        .all(|l| !l.is_empty() && !l.starts_with('-') && !l.ends_with('-'))
    {
        return false;
    }
    let last = labels[labels.len() - 1];
    (2..=24).contains(&last.len())
        && last.chars().all(|c| c.is_ascii_alphabetic())
        && !FILE_EXTS.iter().any(|e| e.eq_ignore_ascii_case(last))
        && !last.eq_ignore_ascii_case("local")
}

/// Replace every occurrence of `needle` (ASCII case ignored), as a whole word when `word`.
fn replace_ci(s: &str, needle: &str, with: &str, word: bool) -> (String, u64) {
    if needle.is_empty() {
        return (s.to_string(), 0);
    }
    let hay = s.to_ascii_lowercase();
    let low = needle.to_ascii_lowercase();
    let mut out = String::with_capacity(s.len());
    let mut last = 0;
    let mut n = 0;
    let mut from = 0;
    while let Some(off) = hay[from..].find(&low) {
        let at = from + off;
        let end = at + low.len();
        let ok = !word
            || ((at == 0
                || !s[..at]
                    .chars()
                    .next_back()
                    .is_some_and(|c| c.is_alphanumeric()))
                && (end == s.len()
                    || !s[end..].chars().next().is_some_and(|c| c.is_alphanumeric())));
        if ok && s.is_char_boundary(at) && s.is_char_boundary(end) {
            out.push_str(&s[last..at]);
            out.push_str(with);
            last = end;
            n += 1;
            from = end;
        } else {
            from = at + hay[at..].chars().next().map_or(1, char::len_utf8);
        }
    }
    out.push_str(&s[last..]);
    (out, n)
}

/// `C:\Users\<name>`, `/home/<name>`, `/Users/<name>` (and `/mnt/c/Users/<name>`) in any line,
/// whatever computer wrote it: `~`.
fn generic_home_paths(s: &str) -> (String, u64) {
    let mut out = String::with_capacity(s.len());
    let mut n = 0;
    let mut i = 0;
    let b = s.as_bytes();
    while i < b.len() {
        if let Some((start_back, seg_start)) = home_marker(s, i) {
            // Where the account segment ends.
            let rest = &s[seg_start..];
            let windows = s[i..seg_start].contains('\\');
            let end = segment_end(rest, windows);
            if end > 0 {
                // Drop what was already copied of the path's head (a drive or `/mnt/c`), when it
                // was copied as written: an earlier `/home/<name>` may already have become `~`.
                if out.ends_with(&s[i - start_back..i]) {
                    out.truncate(out.len() - start_back);
                }
                out.push('~');
                n += 1;
                i = seg_start + end;
                continue;
            }
        }
        let ch = s[i..].chars().next().expect("in bounds");
        out.push(ch);
        i += ch.len_utf8();
    }
    (out, n)
}

/// If a home-folder head starts at `i`, how many bytes before `i` belong to it (a drive letter
/// and colon, or `/mnt/c`) and where the account segment starts.
fn home_marker(s: &str, i: usize) -> Option<(usize, usize)> {
    let rest = &s.as_bytes()[i..];
    let starts =
        |pat: &[u8]| rest.len() >= pat.len() && rest[..pat.len()].eq_ignore_ascii_case(pat);
    let bb = &s.as_bytes()[..i];
    let n = bb.len();
    let drive = if n >= 2
        && bb[n - 1] == b':'
        && bb[n - 2].is_ascii_alphabetic()
        && (n == 2 || !bb[n - 3].is_ascii_alphanumeric())
    {
        2
    } else if n >= 6
        && bb[n - 6..n - 1].eq_ignore_ascii_case(b"/mnt/")
        && bb[n - 1].is_ascii_alphabetic()
    {
        6
    } else {
        0
    };
    for head in [&b"\\\\users\\\\"[..], b"\\users\\", b"/users/"] {
        if starts(head) {
            return Some((drive, i + head.len()));
        }
    }
    if starts(b"/home/") {
        return Some((0, i + "/home/".len()));
    }
    None
}

/// The account segment's length: up to the next separator; for a Windows path it may hold spaces
/// (`John Doe`) when a `\` closes it soon after.
fn segment_end(rest: &str, windows: bool) -> usize {
    let stop = |c: char| {
        matches!(
            c,
            '\\' | '/' | '"' | '\'' | '`' | ')' | ']' | ',' | ';' | ':'
        )
    };
    let hard = rest.find(stop).unwrap_or(rest.len());
    let ws = rest.find(char::is_whitespace).unwrap_or(rest.len());
    if ws >= hard {
        return hard;
    }
    if windows && hard <= 40 && rest.as_bytes().get(hard) == Some(&b'\\') {
        return hard;
    }
    ws
}

fn parse_decimal(c: &[char], i: usize) -> Option<(usize, f64, usize)> {
    // Returns (end, value, decimals).
    let mut j = i;
    if j < c.len() && (c[j] == '-' || c[j] == '+') {
        j += 1;
    }
    let int_start = j;
    while j < c.len() && c[j].is_ascii_digit() {
        j += 1;
    }
    if j == int_start || j - int_start > 3 || j >= c.len() || c[j] != '.' {
        return None;
    }
    j += 1;
    let frac_start = j;
    while j < c.len() && c[j].is_ascii_digit() {
        j += 1;
    }
    let decimals = j - frac_start;
    if decimals == 0 {
        return None;
    }
    let text: String = c[i..j].iter().collect();
    text.parse().ok().map(|v| (j, v, decimals))
}

fn replace_lat_lon_pairs(s: &str) -> (String, u64) {
    let c: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    let mut n = 0;
    let mut i = 0;
    while i < c.len() {
        let starts = (c[i].is_ascii_digit() || c[i] == '-' || c[i] == '+')
            && (i == 0 || !(c[i - 1].is_ascii_alphanumeric() || c[i - 1] == '.'));
        if starts {
            if let Some((e1, lat, d1)) = parse_decimal(&c, i) {
                let mut j = e1;
                let mut hemi1 = None;
                while j < c.len() && c[j] == ' ' {
                    j += 1;
                }
                if j < c.len() && matches!(c[j], 'N' | 'S') {
                    hemi1 = Some(c[j]);
                    j += 1;
                }
                let mut sep = false;
                while j < c.len() && (c[j] == ' ' || c[j] == ',') {
                    sep |= c[j] == ',';
                    j += 1;
                }
                if let Some((e2, lon, d2)) = parse_decimal(&c, j) {
                    let mut k = e2;
                    let mut hemi2 = false;
                    let mut kk = k;
                    while kk < c.len() && c[kk] == ' ' {
                        kk += 1;
                    }
                    if kk < c.len() && matches!(c[kk], 'E' | 'W') {
                        hemi2 = true;
                        k = kk + 1;
                    }
                    let after_ok = k == c.len() || !c[k].is_ascii_alphanumeric();
                    let in_range = lat.abs() <= 90.0 && lon.abs() <= 180.0;
                    let shaped = (sep && d1 >= 3 && d2 >= 3) || (hemi1.is_some() && hemi2);
                    if after_ok && in_range && shaped {
                        out.push_str("<position removed>");
                        n += 1;
                        i = k;
                        continue;
                    }
                }
            }
        }
        out.push(c[i]);
        i += 1;
    }
    (out, n)
}

/// `lat=41.71`, `latitude: 41.71`, `lon=-72.7`, `lng`, `long`, `longitude`: the value goes.
fn replace_labelled_coordinates(s: &str) -> (String, u64) {
    let c: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    let mut n = 0;
    let mut i = 0;
    while i < c.len() {
        if c[i].is_ascii_alphabetic() && (i == 0 || !c[i - 1].is_ascii_alphanumeric()) {
            let mut j = i;
            while j < c.len() && c[j].is_ascii_alphabetic() {
                j += 1;
            }
            let label: String = c[i..j].iter().collect::<String>().to_ascii_lowercase();
            if matches!(
                label.as_str(),
                "lat" | "latitude" | "lon" | "lng" | "long" | "longitude"
            ) {
                let mut k = j;
                while k < c.len() && c[k] == ' ' {
                    k += 1;
                }
                if k < c.len() && (c[k] == '=' || c[k] == ':') {
                    k += 1;
                    while k < c.len() && (c[k] == ' ' || c[k] == '"') {
                        k += 1;
                    }
                    if let Some((e, _, _)) = parse_decimal(&c, k) {
                        out.extend(&c[i..k]);
                        out.push_str("<position removed>");
                        n += 1;
                        i = e;
                        continue;
                    }
                }
            }
            out.extend(&c[i..j]);
            i = j;
            continue;
        }
        out.push(c[i]);
        i += 1;
    }
    (out, n)
}

// ── Credential rules (the log writer's, re-applied) ──────────────────────────────────────────

/// The placeholder the log writer's credential rule writes; counted to fill `credentials`.
const REDACTED: &str = "<redacted>";

// ── Reading: the only files this module opens ────────────────────────────────────────────────

/// Every file the report may open. Nothing else is ever read.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Paths {
    /// `nexus-diag.log`
    pub diag_log: PathBuf,
    /// `nexus-diag.1.log`
    pub diag_log_prev: PathBuf,
    /// `nexus-crash.txt`: beside the executable, else in the temporary folder (Windows only).
    pub crash_files: Vec<PathBuf>,
    /// The operating system's version file (`/etc/os-release`, macOS's `SystemVersion.plist`).
    pub os_files: Vec<PathBuf>,
    /// The computer's name, where the system keeps it as a file (Linux).
    pub host_file: Option<PathBuf>,
}

impl Paths {
    /// The files for a data folder on this system.
    pub(crate) fn for_data_dir(data_dir: &Path) -> Self {
        let crash_files = if cfg!(windows) {
            let mut v = Vec::new();
            if let Some(dir) = std::env::current_exe()
                .ok()
                .and_then(|e| e.parent().map(Path::to_path_buf))
            {
                v.push(dir.join("nexus-crash.txt"));
            }
            v.push(std::env::temp_dir().join("nexus-crash.txt"));
            v.dedup();
            v
        } else {
            Vec::new()
        };
        let os_files = if cfg!(target_os = "linux") {
            vec![
                PathBuf::from("/etc/os-release"),
                PathBuf::from("/usr/lib/os-release"),
            ]
        } else if cfg!(target_os = "macos") {
            vec![PathBuf::from(
                "/System/Library/CoreServices/SystemVersion.plist",
            )]
        } else {
            Vec::new()
        };
        Paths {
            diag_log: data_dir.join("nexus-diag.log"),
            diag_log_prev: data_dir.join("nexus-diag.1.log"),
            crash_files,
            os_files,
            host_file: cfg!(target_os = "linux")
                .then(|| PathBuf::from("/proc/sys/kernel/hostname")),
        }
    }

    #[cfg(test)]
    fn all(&self) -> Vec<&Path> {
        let mut v = vec![self.diag_log.as_path(), self.diag_log_prev.as_path()];
        v.extend(self.crash_files.iter().map(PathBuf::as_path));
        v.extend(self.os_files.iter().map(PathBuf::as_path));
        v.extend(self.host_file.as_deref());
        v
    }
}

/// How the report reads a file. The disk in the app; a recording wrapper in tests.
pub(crate) trait Files: Send + Sync {
    /// Up to `cap` bytes from the end of `path`, and the file's whole size.
    fn read_tail(&self, path: &Path, cap: u64) -> std::io::Result<(Vec<u8>, u64)>;
    /// When `path` was last written, if it exists.
    fn modified(&self, path: &Path) -> Option<SystemTime>;
}

pub(crate) struct Disk;

impl Files for Disk {
    fn read_tail(&self, path: &Path, cap: u64) -> std::io::Result<(Vec<u8>, u64)> {
        let mut f = std::fs::File::open(path)?;
        let size = f.metadata()?.len();
        if size > cap {
            f.seek(SeekFrom::Start(size - cap))?;
        }
        let mut buf = Vec::with_capacity(size.min(cap) as usize);
        f.take(cap).read_to_end(&mut buf)?;
        Ok((buf, size))
    }

    fn modified(&self, path: &Path) -> Option<SystemTime> {
        std::fs::metadata(path).and_then(|m| m.modified()).ok()
    }
}

/// Bytes as text, a cut at the front of the buffer dropped to the next whole line.
fn text_of(bytes: Vec<u8>, cut_at_front: bool) -> String {
    let mut s = String::from_utf8_lossy(&bytes).into_owned();
    if cut_at_front {
        match s.find('\n') {
            Some(p) => {
                s.drain(..=p);
            }
            None => s.clear(),
        }
    }
    s
}

/// Is this the line [`recent_from`] puts at the front of an excerpt to say what was left out?
fn is_left_out_line(line: &str) -> bool {
    line.starts_with("... ") && line.ends_with(" earlier lines left out ...")
}

/// Is this log line a session's first (`startup: Nexus <v> starting on <os> (<arch>)`)?
fn is_session_start(line: &str) -> bool {
    line.contains("  startup: Nexus ") && line.contains(" starting on ")
}

fn is_panic_line(line: &str) -> bool {
    line.contains("  ERROR  panic:")
}

/// A log line's timestamp (`2026-12-02 21:12:03Z  …`) as Unix seconds.
fn line_unix(line: &str) -> Option<u64> {
    let b = line.as_bytes();
    if b.len() < 20 || b[4] != b'-' || b[7] != b'-' || b[10] != b' ' || b[19] != b'Z' {
        return None;
    }
    let n = |r: std::ops::Range<usize>| line.get(r)?.parse::<i64>().ok();
    let (y, mo, d) = (n(0..4)?, n(5..7)?, n(8..10)?);
    let (h, mi, s) = (n(11..13)?, n(14..16)?, n(17..19)?);
    // Days from civil (Howard Hinnant's algorithm).
    let y2 = if mo <= 2 { y - 1 } else { y };
    let era = if y2 >= 0 { y2 } else { y2 - 399 } / 400;
    let yoe = y2 - era * 400;
    let mp = (mo + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    u64::try_from(days * 86_400 + h * 3_600 + mi * 60 + s).ok()
}

/// The recent log: from the start of the session before this one, bounded, with a line saying
/// what was left out at the front.
fn recent_from(lines: &[&str]) -> String {
    let starts: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter(|(_, l)| is_session_start(l))
        .map(|(i, _)| i)
        .collect();
    let from = match starts.len() {
        0 => 0,
        1 => starts[0],
        n => starts[n - 2],
    };
    let mut keep: Vec<&str> = lines[from..].to_vec();
    let mut left_out = from;
    if keep.len() > RECENT_MAX_LINES {
        left_out += keep.len() - RECENT_MAX_LINES;
        keep.drain(..keep.len() - RECENT_MAX_LINES);
    }
    let mut bytes: usize = keep.iter().map(|l| l.len() + 1).sum();
    while bytes > RECENT_MAX_BYTES && !keep.is_empty() {
        bytes -= keep[0].len() + 1;
        keep.remove(0);
        left_out += 1;
    }
    let mut out = String::new();
    if left_out > 0 {
        out.push_str(&format!("... {left_out} earlier lines left out ...\n"));
    }
    out.push_str(&keep.join("\n"));
    out
}

/// The sessions in log text, oldest first, as line ranges.
fn sessions(lines: &[&str]) -> Vec<std::ops::Range<usize>> {
    let starts: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter(|(_, l)| is_session_start(l))
        .map(|(i, _)| i)
        .collect();
    starts
        .iter()
        .enumerate()
        .map(|(k, &s)| s..starts.get(k + 1).copied().unwrap_or(lines.len()))
        .collect()
}

/// ⭐ What "the last run crashed" means, for the after-crash notice: a panic line in the previous
/// session, or a native crash file written during it. NOT "no `clean shutdown` line": a power cut
/// or a killed task also lacks it, and is not a bug in Nexus.
pub(crate) fn last_run(log: &str, crash_file_written: Option<u64>) -> LastRun {
    let lines: Vec<&str> = log.lines().collect();
    let s = sessions(&lines);
    if s.len() < 2 {
        return LastRun {
            kind: "unknown",
            crashed: false,
            marker: None,
        };
    }
    let prev = &lines[s[s.len() - 2].clone()];
    if let Some(p) = prev.iter().rev().find(|l| is_panic_line(l)) {
        return LastRun {
            kind: "panic",
            crashed: true,
            marker: Some(p.get(..20).unwrap_or(p).to_string()),
        };
    }
    let prev_start = prev.first().and_then(|l| line_unix(l));
    let this_start = lines[s[s.len() - 1].start..]
        .first()
        .and_then(|l| line_unix(l));
    if let (Some(at), Some(from)) = (crash_file_written, prev_start) {
        if at >= from && this_start.is_none_or(|to| at <= to) {
            return LastRun {
                kind: "crash",
                crashed: true,
                marker: Some(format!("crash-file:{at}")),
            };
        }
    }
    let clean = prev.iter().any(|l| l.contains("  startup: clean shutdown"));
    LastRun {
        kind: if clean { "clean" } else { "no-clean-shutdown" },
        crashed: false,
        marker: None,
    }
}

/// The OS version from `/etc/os-release` (`PRETTY_NAME`).
pub(crate) fn os_from_os_release(text: &str) -> Option<String> {
    let mut name = None;
    let mut pretty = None;
    for l in text.lines() {
        let unq = |v: &str| v.trim().trim_matches(['"', '\'']).to_string();
        if let Some(v) = l.strip_prefix("PRETTY_NAME=") {
            pretty = Some(unq(v));
        } else if let Some(v) = l.strip_prefix("NAME=") {
            name = Some(unq(v));
        }
    }
    pretty.or(name).filter(|s| !s.is_empty())
}

/// The OS version from macOS's `SystemVersion.plist` (`ProductVersion`).
pub(crate) fn os_from_plist(text: &str) -> Option<String> {
    let at = text.find("<key>ProductVersion</key>")?;
    let rest = &text[at..];
    let open = rest.find("<string>")? + "<string>".len();
    let close = rest[open..].find("</string>")? + open;
    let v = rest[open..close].trim();
    (!v.is_empty()).then(|| format!("macOS {v}"))
}

/// "Windows 11 Pro 24H2 (build 26100)" from the registry's `CurrentVersion` values. Windows 11
/// still names itself "Windows 10" there; the build number says which it is.
#[cfg(any(windows, test))]
pub(crate) fn windows_label(product: &str, display: &str, build: &str) -> String {
    let mut name = product.trim().to_string();
    if build.trim().parse::<u32>().is_ok_and(|b| b >= 22_000) {
        name = name.replace("Windows 10", "Windows 11");
    }
    if name.is_empty() {
        name = "Windows".into();
    }
    let mut out = name;
    if !display.trim().is_empty() {
        out.push(' ');
        out.push_str(display.trim());
    }
    if !build.trim().is_empty() {
        out.push_str(&format!(" (build {})", build.trim()));
    }
    out
}

#[cfg(windows)]
fn windows_registry_label() -> Option<String> {
    use windows_sys::Win32::System::Registry::{
        RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ, RRF_SUBKEY_WOW6464KEY,
    };
    let key: Vec<u16> = "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\0"
        .encode_utf16()
        .collect();
    let read = |value: &str| -> String {
        let name: Vec<u16> = format!("{value}\0").encode_utf16().collect();
        let mut buffer = [0u16; 128];
        let mut bytes = std::mem::size_of_val(&buffer) as u32;
        // SAFETY: both names are NUL-terminated, and `bytes` is the size of `buffer` in bytes,
        // which the call writes no more than (it fails rather than overruns).
        let status = unsafe {
            RegGetValueW(
                HKEY_LOCAL_MACHINE,
                key.as_ptr(),
                name.as_ptr(),
                RRF_RT_REG_SZ | RRF_SUBKEY_WOW6464KEY,
                std::ptr::null_mut(),
                buffer.as_mut_ptr().cast(),
                &mut bytes,
            )
        };
        if status != 0 {
            return String::new();
        }
        let units = (bytes as usize / 2).min(buffer.len());
        String::from_utf16_lossy(&buffer[..units])
            .trim_end_matches('\0')
            .to_string()
    };
    let product = read("ProductName");
    if product.is_empty() {
        return None;
    }
    Some(windows_label(
        &product,
        &read("DisplayVersion"),
        &read("CurrentBuildNumber"),
    ))
}

/// How this copy was installed: `installer`, `portable` (Windows); `app` (macOS bundle);
/// `appimage`, `system-package` (a .deb or .rpm under /usr), `other` (Linux); `source` for a
/// debug build.
pub(crate) fn package_kind(
    os: &str,
    exe: Option<&Path>,
    appimage: bool,
    debug: bool,
    local_app_data: Option<&Path>,
) -> &'static str {
    if debug {
        return "source";
    }
    let exe_s = exe.map(|p| p.to_string_lossy().replace('\\', "/"));
    match os {
        "windows" => match (exe.and_then(Path::parent), local_app_data) {
            (Some(dir), Some(lad)) if dir == lad.join("Nexus") => "installer",
            (Some(_), _) => "portable",
            _ => "unknown",
        },
        "macos" => {
            if exe_s.is_some_and(|e| e.contains(".app/Contents/MacOS/")) {
                "app"
            } else {
                "other"
            }
        }
        "linux" => {
            if appimage {
                "appimage"
            } else if exe_s.is_some_and(|e| e.starts_with("/usr/")) {
                "system-package"
            } else {
                "other"
            }
        }
        _ => "unknown",
    }
}

// ── Gathering (reads) and rendering (pure) ───────────────────────────────────────────────────

/// What the Engine gives the report: a copy taken under the lock, which is then let go.
#[derive(Debug, Clone, Default)]
pub(crate) struct Snapshot {
    pub settings: Option<Settings>,
    pub transmitting: Option<bool>,
}

/// Facts about this computer and this build that need no file.
#[derive(Debug, Clone, Default)]
pub(crate) struct Facts {
    pub version: String,
    pub os: &'static str,
    pub arch: &'static str,
    pub package: &'static str,
    /// Set when this computer drives another station.
    pub drives_another_station: bool,
    pub made_unix: u64,
    /// The OS version the system answered without a file (Windows' registry), if any.
    pub os_version: Option<String>,
    pub home: Option<String>,
    pub account: Option<String>,
    pub computer: Option<String>,
}

/// Raw text read for a section, or why it could not be.
type Got = Result<String, String>;

/// Whether the RTTY FSK port is also the port of serial PTT, and of CAT.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct FskPortShared {
    ptt: bool,
    cat: bool,
}

/// Which other ports the FSK port is, by the rules the keying reads them by: a blank FSK or PTT
/// port is the CAT port (`Engine::rtty_fsk_port`, `Engine::serial_ptt_keys`), and two spellings of
/// one port are one port ([`same_port`]). That follows a port name's links on Linux, so it is
/// asked once, as the report is gathered: a port unplugged while the window is open never makes
/// the saved file differ from the preview. It opens nothing.
fn fsk_port_shared(s: &Settings) -> FskPortShared {
    let or_cat = |p: &str| {
        let p = if p.trim().is_empty() {
            &s.serial_port
        } else {
            p
        };
        p.trim().to_string()
    };
    let fsk = or_cat(&s.rtty_fsk_port);
    FskPortShared {
        ptt: ptt_is_a_line(s) && same_port(&fsk, &or_cat(&s.ptt_serial_port)),
        cat: same_port(&fsk, &s.serial_port),
    }
}

/// Everything one report is made from: read once, rendered as often as the tick-boxes change.
/// Held in memory only.
#[derive(Debug, Clone)]
pub(crate) struct Gathered {
    pub id: u64,
    facts: Facts,
    snapshot: Snapshot,
    ui: UiContext,
    identity: Identity,
    os_version: String,
    fsk_port_shared: FskPortShared,
    log_recent: Got,
    /// The two files' size on disk.
    log_full_bytes: u64,
    /// Read only when the whole log is first ticked.
    log_full: Option<Got>,
    panic_lines: Vec<String>,
    crash_file: Option<Got>,
    crash_file_unix: Option<u64>,
    last_run: LastRun,
    paths: Paths,
}

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

fn unix(t: SystemTime) -> Option<u64> {
    t.duration_since(UNIX_EPOCH).ok().map(|d| d.as_secs())
}

/// Read the files and put the report together. Takes no lock: `snapshot` was taken and let go
/// before this runs.
pub(crate) fn gather(
    files: &dyn Files,
    paths: &Paths,
    facts: Facts,
    snapshot: Snapshot,
    ui: UiContext,
) -> Gathered {
    // The log: the active file's end, and the previous generation's when the active one does
    // not reach back two sessions.
    let active = files.read_tail(&paths.diag_log, RECENT_READ_BYTES);
    let log_recent: Got = match &active {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(format!("could not read the diagnostic log: {e}")),
        Ok((bytes, size)) => {
            let mut text = text_of(bytes.clone(), *size > RECENT_READ_BYTES);
            let reaches = text.lines().filter(|l| is_session_start(l)).count() >= 2;
            if !reaches && *size <= RECENT_READ_BYTES {
                if let Ok((prev, psize)) = files.read_tail(&paths.diag_log_prev, RECENT_READ_BYTES)
                {
                    let mut p = text_of(prev, psize > RECENT_READ_BYTES);
                    if !p.is_empty() && !p.ends_with('\n') {
                        p.push('\n');
                    }
                    text = p + &text;
                }
            }
            Ok(text)
        }
    };
    let size_of = |p: &Path| files.read_tail(p, 0).map(|(_, s)| s).unwrap_or(0);
    let log_full_bytes = size_of(&paths.diag_log) + size_of(&paths.diag_log_prev);
    let (recent_text, panic_lines, last) = match &log_recent {
        Ok(t) => {
            let lines: Vec<&str> = t.lines().collect();
            let recent = recent_from(&lines);
            (Ok(recent), panic_lines_of(&lines), Some(t.clone()))
        }
        Err(e) => (Err(e.clone()), Vec::new(), None),
    };
    // The newest crash file of those listed.
    let mut crash_file = None;
    let mut crash_file_unix = None;
    let newest = paths
        .crash_files
        .iter()
        .filter_map(|p| files.modified(p).map(|t| (p, t)))
        .max_by_key(|(_, t)| *t);
    if let Some((p, t)) = newest {
        crash_file_unix = unix(t);
        crash_file = Some(
            files
                .read_tail(p, CRASH_READ_BYTES)
                .map(|(b, _)| String::from_utf8_lossy(&b).into_owned())
                .map_err(|e| format!("could not read the crash file: {e}")),
        );
    }
    let last_run = last_run(last.as_deref().unwrap_or(""), crash_file_unix);
    let os_version = facts
        .os_version
        .clone()
        .or_else(|| {
            paths.os_files.iter().find_map(|p| {
                let (b, _) = files.read_tail(p, OS_READ_BYTES).ok()?;
                let t = String::from_utf8_lossy(&b).into_owned();
                if p.extension().is_some_and(|e| e == "plist") {
                    os_from_plist(&t)
                } else {
                    os_from_os_release(&t)
                }
            })
        })
        .unwrap_or_else(|| "unknown".into());
    let mut facts = facts;
    if facts.computer.is_none() {
        if let Some(p) = &paths.host_file {
            facts.computer = files
                .read_tail(p, 256)
                .ok()
                .map(|(b, _)| String::from_utf8_lossy(&b).trim().to_string())
                .filter(|s| !s.is_empty());
        }
    }
    let identity = Identity {
        home: facts.home.clone(),
        account: facts.account.clone(),
        computer: facts.computer.clone(),
        mycall: snapshot.settings.as_ref().map(|s| s.mycall.clone()),
        secrets: snapshot
            .settings
            .as_ref()
            .map(|s| vec![s.clublog_api_key.clone(), s.cloudlog_key.clone()])
            .unwrap_or_default(),
        keep: keep_list(),
        devices: snapshot
            .settings
            .as_ref()
            .map(settings_devices)
            .unwrap_or_default(),
    };
    let fsk_port_shared = snapshot
        .settings
        .as_ref()
        .map(fsk_port_shared)
        .unwrap_or_default();
    Gathered {
        id: NEXT_ID.fetch_add(1, Ordering::Relaxed),
        facts,
        snapshot,
        ui: sanitized(ui),
        identity,
        os_version,
        fsk_port_shared,
        log_recent: recent_text,
        log_full_bytes,
        log_full: None,
        panic_lines,
        crash_file,
        crash_file_unix,
        last_run,
        paths: paths.clone(),
    }
}

impl Gathered {
    /// Read the whole log, once. Called only when the whole log is ticked.
    pub(crate) fn load_full_log(&mut self, files: &dyn Files) {
        if self.log_full.is_some() {
            return;
        }
        let mut text = String::new();
        let mut error = None;
        for p in [&self.paths.diag_log_prev, &self.paths.diag_log] {
            match files.read_tail(p, FULL_READ_BYTES) {
                Ok((b, size)) => {
                    let t = text_of(b, size > FULL_READ_BYTES);
                    text.push_str(&t);
                    if !text.is_empty() && !text.ends_with('\n') {
                        text.push('\n');
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => error = Some(format!("could not read the diagnostic log: {e}")),
            }
        }
        self.log_full = Some(match error {
            Some(e) if text.is_empty() => Err(e),
            _ => Ok(text.trim_end_matches('\n').to_string()),
        });
    }
}

fn panic_lines_of(lines: &[&str]) -> Vec<String> {
    let mut out = Vec::new();
    let mut k = 0;
    while k < lines.len() {
        if is_panic_line(lines[k]) {
            out.push(lines[k].to_string());
            // The writer's continuation lines (one indent in) belong to the record.
            while k + 1 < lines.len() && lines[k + 1].starts_with("    ") {
                k += 1;
                out.push(lines[k].to_string());
            }
        }
        k += 1;
    }
    out
}

/// What the window sent, checked: fixed shapes kept, free text bounded to one line.
fn sanitized(ui: UiContext) -> UiContext {
    let language = {
        let l = ui.language.trim();
        let ok = (2..=10).contains(&l.len())
            && l.chars().all(|c| c.is_ascii_alphabetic() || c == '-')
            && l.chars().next().is_some_and(|c| c.is_ascii_lowercase());
        if ok {
            l.to_string()
        } else {
            "other".into()
        }
    };
    let viewport = match ui.viewport.trim() {
        v @ ("xs" | "sm" | "md" | "lg" | "xl") => v.to_string(),
        "" => "unknown".into(),
        _ => "other".into(),
    };
    let theme = {
        let t = ui.theme.trim();
        if (1..=20).contains(&t.len()) && t.chars().all(|c| c.is_ascii_lowercase() || c == '-') {
            t.to_string()
        } else {
            "other".into()
        }
    };
    let one_line = |s: &str, max: usize| -> String {
        s.chars()
            .map(|c| if c.is_control() { ' ' } else { c })
            .take(max)
            .collect::<String>()
            .trim()
            .to_string()
    };
    let bounded = |s: &str| -> String {
        s.chars()
            .filter(|c| !c.is_control() || *c == '\n')
            .take(UI_TEXT_MAX)
            .collect()
    };
    UiContext {
        language,
        width: ui.width.min(100_000),
        height: ui.height.min(100_000),
        zoom_pct: ui.zoom_pct.min(1_000),
        viewport,
        theme,
        screen: one_line(&ui.screen, 80),
        ui_error: ui.ui_error.map(|e| UiError {
            message: bounded(&e.message),
            component_stack: bounded(&e.component_stack),
        }),
    }
}

fn utc_stamp(unix: u64) -> (String, String) {
    let (y, mo, d, h, mi, _) = tempo_core::logbook::datetime_utc(unix);
    (
        format!("{y:04}-{mo:02}-{d:02} {h:02}:{mi:02}Z"),
        format!("nexus-report-{y:04}-{mo:02}-{d:02}-{h:02}{mi:02}Z.txt"),
    )
}

fn the_radio(s: &Settings) -> Option<&RadioProfile> {
    s.radios
        .iter()
        .find(|r| r.id == s.active_radio)
        .or_else(|| s.radios.first())
}

/// Each section's raw text before scrubbing, or why it could not be read. The render loop
/// passes every one of these through the scrubber; nothing else reaches the file.
pub(crate) fn raw_sections(g: &Gathered, o: &ReportOptions) -> Vec<(SectionId, Got)> {
    SectionId::ALL
        .iter()
        .map(|&id| (id, raw_section(g, o, id)))
        .collect()
}

fn raw_section(g: &Gathered, o: &ReportOptions, id: SectionId) -> Got {
    match id {
        SectionId::Summary => Ok(summary_text(g, o)),
        SectionId::Crash => Ok(crash_text(g)),
        SectionId::LogRecent => g.log_recent.clone(),
        SectionId::LogFull => g
            .log_full
            .clone()
            .unwrap_or_else(|| Err("not read yet".into())),
        SectionId::Settings => Ok(settings_text(g)),
        SectionId::AudioDevices => Ok(audio_text(g)),
    }
}

fn summary_text(g: &Gathered, o: &ReportOptions) -> String {
    let f = &g.facts;
    let (made, _) = utc_stamp(f.made_unix);
    let mut l: Vec<String> = vec![
        format!("made-utc: {made}"),
        format!("nexus-version: {}", f.version),
    ];
    if let Some(s) = &g.snapshot.settings {
        l.push(format!(
            "update-channel: {}",
            if s.beta_updates { "beta" } else { "stable" }
        ));
    }
    l.push(format!("platform: {} {}", f.os, f.arch));
    l.push(format!("package: {}", f.package));
    l.push(format!("os: {}", g.os_version));
    let u = &g.ui;
    l.push(format!("language: {}", u.language));
    l.push(format!(
        "window: {}x{} zoom={}% viewport={} theme={}",
        u.width, u.height, u.zoom_pct, u.viewport, u.theme
    ));
    if !u.screen.is_empty() {
        l.push(format!("screen: {}", u.screen));
    }
    l.push(format!(
        "role: {}",
        if f.drives_another_station {
            "drives another station"
        } else {
            "this station"
        }
    ));
    match &g.snapshot.settings {
        Some(s) => {
            l.push(format!("radios-configured: {}", s.radios.len()));
            let active = the_radio(s).map(|r| r.id);
            for (k, r) in s.radios.iter().enumerate() {
                let n = k + 1;
                let name = rig_name(r.rig_model).unwrap_or("model not in the catalog");
                let mark = if Some(r.id) == active {
                    " (in use)"
                } else {
                    ""
                };
                l.push(format!("radio-{n}: {name} (hamlib {}){mark}", r.rig_model));
                l.push(format!(
                    "radio-{n}-cat: {}, {}",
                    radio_value("cat", r),
                    radio_value("baud", r)
                ));
                l.push(format!("radio-{n}-ptt: {}", radio_value("ptt", r)));
            }
            // How RTTY is keyed, and the PTT beside it: a blank port is the CAT port.
            let v = |key| setting_value(key, s);
            l.push(format!(
                "rtty-keying: {} fsk-port={} fsk-line={} reverse={}",
                v("rtty-backend"),
                v("rtty-fsk-port"),
                v("rtty-fsk-line"),
                v("rtty-reverse")
            ));
            l.push(format!(
                "rtty-ptt: {} port={} line={}",
                v("ptt-method"),
                v("ptt-port"),
                v("ptt-line")
            ));
            let yes = |on| Safe::Yes(on).show();
            l.push(format!(
                "rtty-fsk-port-is-also: ptt-port={} cat-port={}",
                yes(g.fsk_port_shared.ptt),
                yes(g.fsk_port_shared.cat)
            ));
        }
        None => l.push("radios-configured: unknown".into()),
    }
    l.push(format!(
        "transmitting: {}",
        match g.snapshot.transmitting {
            Some(true) => "yes",
            Some(false) => "no",
            None => "unknown",
        }
    ));
    l.push(format!("last-run: {}", g.last_run.kind));
    let (inc, out): (Vec<SectionId>, Vec<SectionId>) =
        SectionId::ALL.iter().partition(|id| id.ticked(o));
    let mut out_keys: Vec<&str> = out
        .iter()
        // The recent log left out because the whole log took its place is not "left out".
        .filter(|id| !(**id == SectionId::LogRecent && o.log_full))
        .map(|id| id.key())
        .collect();
    if !o.include_my_callsign {
        out_keys.push("callsign");
    }
    l.push(format!(
        "included: {}",
        inc.iter().map(|id| id.key()).collect::<Vec<_>>().join(" ")
    ));
    l.push(format!("left-out-by-user: {}", out_keys.join(" ")));
    l.join("\n")
}

fn crash_text(g: &Gathered) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(e) = &g.ui.ui_error {
        parts.push(format!(
            "kind: ui-error\nmessage: {}\ncomponent-stack:\n{}",
            e.message.replace('\n', "\n  "),
            e.component_stack.trim_end()
        ));
    }
    if !g.panic_lines.is_empty() {
        parts.push(format!(
            "kind: panic (from the diagnostic log)\n{}",
            g.panic_lines.join("\n")
        ));
    }
    match &g.crash_file {
        Some(Ok(t)) => {
            let (when, _) = utc_stamp(g.crash_file_unix.unwrap_or(0));
            parts.push(format!(
                "kind: native crash file\nfile-written-utc: {when}\n{}",
                t.trim_end().replace("\r\n", "\n")
            ));
        }
        Some(Err(e)) => parts.push(format!("kind: native crash file\nCould not read this: {e}")),
        None => {}
    }
    if parts.is_empty() {
        "None found.".into()
    } else {
        parts.join("\n\n")
    }
}

fn settings_text(g: &Gathered) -> String {
    let Some(s) = &g.snapshot.settings else {
        return "Settings could not be read.".into();
    };
    let mut l: Vec<String> = SETTINGS_ROWS
        .iter()
        .map(|row| format!("{}: {}", row.0, row_value(row, s)))
        .collect();
    for (k, r) in s.radios.iter().enumerate() {
        for row in RADIO_ROWS {
            l.push(format!("radio-{}-{}: {}", k + 1, row.0, row_value(row, r)));
        }
    }
    l.join("\n")
}

/// The sound devices by name, shown plainly: a name can be a person's ("…'s headset"), which is
/// why this is off by default.
fn audio_text(g: &Gathered) -> String {
    let Some(s) = &g.snapshot.settings else {
        return "Settings could not be read.".into();
    };
    let mut l = vec![
        format!("audio-in: {}", s.audio_in),
        format!("audio-out: {}", s.audio_out),
    ];
    for (k, r) in s.radios.iter().enumerate() {
        l.push(format!("radio-{}-audio-in: {}", k + 1, r.audio_in));
        l.push(format!("radio-{}-audio-out: {}", k + 1, r.audio_out));
    }
    l.join("\n")
}

/// ⭐ Put the file together. Pure over `g`: the same gathered report and options always give the
/// same bytes. Every section body passes through the one scrubber, in file order, here and only
/// here.
pub(crate) fn render(g: &Gathered, o: &ReportOptions) -> ProblemReport {
    let mut scrubber = Scrubber::new(&g.identity, o.include_my_callsign);
    scrubber.include_devices = o.audio_devices;
    let mut bodies: Vec<(SectionId, Option<String>, Option<String>)> = Vec::new();
    let mut views: Vec<SectionView> = Vec::new();
    for (id, raw) in raw_sections(g, o) {
        let (lines, bytes) = match (&raw, id) {
            (_, SectionId::LogFull) => (
                g.log_full
                    .as_ref()
                    .and_then(|r| r.as_ref().ok())
                    .map(|t| t.lines().count() as u64),
                g.log_full_bytes,
            ),
            (Ok(t), _) => (Some(t.lines().count() as u64), t.len() as u64),
            (Err(_), _) => (Some(0), 0),
        };
        let included = id.ticked(o);
        let (body, error) = if included {
            match raw {
                Ok(t) => (Some(scrubber.scrub(&t)), None),
                Err(e) => {
                    let e = scrubber.scrub(&e);
                    (Some(format!("Could not read this: {e}")), Some(e))
                }
            }
        } else {
            (None, None)
        };
        bodies.push((id, body, error.clone()));
        views.push(SectionView {
            id,
            included,
            lines,
            bytes,
            text: None,
            error,
        });
    }
    let removed = scrubber.removed;

    // Header and REMOVED: literals and integers only.
    let mut text = String::new();
    text.push_str("==== NEXUS PROBLEM REPORT ====\n");
    text.push_str(&format!("report-format: {REPORT_FORMAT}\n"));
    text.push_str("Made by Help > Report a problem. Nexus did not send this anywhere.\n");
    text.push_str(
        "You can open this file in any text editor and delete anything before you send it.\n",
    );
    let push_section = |text: &mut String, title: &str, body: &str| -> String {
        let mut s = format!("\n==== {title} ====\n{body}");
        if !s.ends_with('\n') {
            s.push('\n');
        }
        text.push_str(&s);
        s
    };
    for (k, (id, body, _)) in bodies.iter().enumerate() {
        if let Some(b) = body {
            let s = push_section(&mut text, id.title(), b);
            views[k].text = Some(s);
        }
        if *id == SectionId::Summary {
            let removed_body = removed
                .lines()
                .iter()
                .map(|(k, n)| format!("{k}: {n}"))
                .collect::<Vec<_>>()
                .join("\n");
            push_section(&mut text, "REMOVED", &removed_body);
        }
    }
    text.push_str("\n==== END ====\n");

    let (_, file_name) = utc_stamp(g.facts.made_unix);
    ProblemReport {
        id: g.id,
        file_name,
        text,
        sections: views,
        removed,
        form: form_fields(g),
        last_run: g.last_run.clone(),
        options: *o,
    }
}

/// The bug form's fields, each scrubbed on its own.
fn form_fields(g: &Gathered) -> FormFields {
    let mut s = Scrubber::new(&g.identity, false);
    FormFields {
        version: s.scrub(&g.facts.version),
        platform: format!("{} {}", g.facts.os, g.facts.arch),
        os_version: s.scrub(&g.os_version),
        package: g.facts.package.to_string(),
        radio: g
            .snapshot
            .settings
            .as_ref()
            .and_then(the_radio)
            .and_then(|r| rig_name(r.rig_model))
            .unwrap_or("")
            .to_string(),
    }
}

/// Write the rendered file into `dir`. The bytes are exactly `render(g, o).text`.
pub(crate) fn save_into(
    dir: &Path,
    g: &Gathered,
    o: &ReportOptions,
) -> Result<SavedReport, String> {
    let report = render(g, o);
    std::fs::create_dir_all(dir).map_err(|e| format!("Could not open the folder: {e}"))?;
    let path = dir.join(&report.file_name);
    std::fs::write(&path, report.text.as_bytes())
        .map_err(|e| format!("Could not write {}: {e}", path.display()))?;
    Ok(SavedReport {
        path: path.display().to_string(),
        file_name: report.file_name,
    })
}

// ── The commands ─────────────────────────────────────────────────────────────────────────────

/// The report the window has open, by its id: one at a time, in memory only, replaced by the
/// next build. The id sits beside the report so finding it never waits on a render that holds it.
type Held = Option<(u64, Arc<Mutex<Gathered>>)>;

fn held() -> &'static Mutex<Held> {
    static HELD: OnceLock<Mutex<Held>> = OnceLock::new();
    HELD.get_or_init(|| Mutex::new(None))
}

fn held_report(id: u64) -> Result<Arc<Mutex<Gathered>>, String> {
    match held().lock().unwrap_or_else(|p| p.into_inner()).as_ref() {
        Some((held_id, g)) if *held_id == id => Ok(Arc::clone(g)),
        _ => Err("This report was replaced by a newer one. Open Report a problem again.".into()),
    }
}

fn this_computer_facts(version: String, drives_another_station: bool) -> Facts {
    let env = |k: &str| std::env::var(k).ok().filter(|v| !v.trim().is_empty());
    let home = env("HOME").or_else(|| env("USERPROFILE"));
    let account = env("USER")
        .or_else(|| env("USERNAME"))
        .or_else(|| env("LOGNAME"))
        .or_else(|| {
            home.as_deref().and_then(|h| {
                Path::new(h)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
            })
        });
    let computer = env("COMPUTERNAME").or_else(|| env("HOSTNAME"));
    let exe = std::env::current_exe().ok();
    let lad = env("LOCALAPPDATA").map(PathBuf::from);
    #[cfg(windows)]
    let os_version = windows_registry_label();
    #[cfg(not(windows))]
    let os_version = None;
    Facts {
        version,
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        package: package_kind(
            std::env::consts::OS,
            exe.as_deref(),
            std::env::var_os("APPIMAGE").is_some(),
            cfg!(debug_assertions),
            lad.as_deref(),
        ),
        drives_another_station,
        made_unix: unix(SystemTime::now()).unwrap_or(0),
        os_version,
        home,
        account,
        computer,
    }
}

/// Build a report: the settings snapshot (Engine lock taken and let go at normal priority),
/// then every read and the scrub below normal priority with no lock held.
pub(crate) async fn build(
    engine: Option<crate::SharedEngine>,
    files: Arc<dyn Files>,
    paths: Paths,
    facts: Facts,
    ui: UiContext,
    options: ReportOptions,
) -> Result<(Gathered, ProblemReport), String> {
    let snapshot = match engine {
        Some(engine) => crate::with_engine(&engine, |eng| Snapshot {
            settings: Some(eng.settings().clone()),
            transmitting: Some(eng.on_air()),
        })
        .await
        .unwrap_or_default(),
        None => Snapshot::default(),
    };
    crate::below_normal(move || {
        // The last lines on disk first: waited for here, on this thread, with no lock held.
        tempo_core::applog::flush();
        let mut g = gather(files.as_ref(), &paths, facts, snapshot, ui);
        if options.log_full {
            g.load_full_log(files.as_ref());
        }
        let report = render(&g, &options);
        (g, report)
    })
    .await
}

/// Open Report a problem: gather in memory and render. Writes nothing, sends nothing.
#[tauri::command]
pub(crate) async fn problem_report_build(
    app: tauri::AppHandle,
    context: UiContext,
    options: ReportOptions,
) -> Result<ProblemReport, String> {
    use tauri::Manager;
    let engine = app
        .try_state::<crate::SharedEngine>()
        .map(|s| Arc::clone(s.inner()));
    let drives = app.try_state::<Arc<crate::client_mode::Client>>().is_some();
    let facts = this_computer_facts(app.package_info().version.to_string(), drives);
    let paths = Paths::for_data_dir(&crate::local_data_dir());
    let (g, report) = build(engine, Arc::new(Disk), paths, facts, context, options).await?;
    *held().lock().unwrap_or_else(|p| p.into_inner()) = Some((g.id, Arc::new(Mutex::new(g))));
    Ok(report)
}

/// The same report with other tick-boxes. Reads nothing new, except the whole log the first
/// time it is ticked.
#[tauri::command]
pub(crate) async fn problem_report_render(
    id: u64,
    options: ReportOptions,
) -> Result<ProblemReport, String> {
    let g = held_report(id)?;
    crate::below_normal(move || {
        let mut g = g.lock().unwrap_or_else(|p| p.into_inner());
        if options.log_full {
            g.load_full_log(&Disk);
        }
        render(&g, &options)
    })
    .await
}

/// Save the report the window shows to Downloads: the bytes `problem_report_render` returned for
/// the same options. The only command here that writes a file.
#[tauri::command]
pub(crate) async fn problem_report_save(
    app: tauri::AppHandle,
    id: u64,
    options: ReportOptions,
) -> Result<SavedReport, String> {
    use tauri::Manager;
    let g = held_report(id)?;
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| format!("Could not locate your Downloads folder: {e}"))?;
    crate::below_normal(move || {
        let mut g = g.lock().unwrap_or_else(|p| p.into_inner());
        if options.log_full {
            g.load_full_log(&Disk);
        }
        save_into(&dir, &g, &options)
    })
    .await?
}

/// Did the last run crash? For the after-crash notice: reads the log's end and the crash file's
/// date only.
#[tauri::command]
pub(crate) async fn problem_report_last_run() -> Result<LastRun, String> {
    let paths = Paths::for_data_dir(&crate::local_data_dir());
    crate::below_normal(move || last_run_from(&Disk, &paths)).await
}

pub(crate) fn last_run_from(files: &dyn Files, paths: &Paths) -> LastRun {
    let mut log = String::new();
    if let Ok((b, size)) = files.read_tail(&paths.diag_log, RECENT_READ_BYTES) {
        log = text_of(b, size > RECENT_READ_BYTES);
        if log.lines().filter(|l| is_session_start(l)).count() < 2 {
            if let Ok((p, psize)) = files.read_tail(&paths.diag_log_prev, RECENT_READ_BYTES) {
                let mut p = text_of(p, psize > RECENT_READ_BYTES);
                if !p.ends_with('\n') && !p.is_empty() {
                    p.push('\n');
                }
                log = p + &log;
            }
        }
    }
    let crash = paths
        .crash_files
        .iter()
        .filter_map(|p| files.modified(p))
        .max()
        .and_then(unix);
    last_run(&log, crash)
}

#[cfg(test)]
#[path = "problem_report/tests.rs"]
mod tests;
