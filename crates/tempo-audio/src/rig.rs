//! PTT / CAT control via Hamlib's `rigctld` daemon over TCP.
//!
//! Using `rigctld` (rather than linking `libhamlib`) keeps Tempo free of a C
//! build dependency: the operator runs `rigctld -m <model> -r <port>` and Tempo
//! talks to it over a socket. The protocol is line-based — commands like `T 1`
//! (PTT on), `T 0` (PTT off), `F 14074000` (set freq), `M USB 0` (set mode); a
//! reply of `RPRT 0` means success.
//!
//! For rigs without CAT, [`PttMode::Vox`] performs no keying and relies on the
//! transceiver's VOX (audio-triggered TX).

use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::time::Duration;
use tempo_app::dualrx::ReceiverId;
use tempo_app::remote_control::WritePermission;

/// What a radio answers to "which VFO are you on" ([`Rig::read_vfo`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VfoAnswer {
    /// VFO A or B (`true` = B).
    Vfo(bool),
    /// One of its two receivers.
    Receiver(ReceiverId),
}

mod radio_word;
pub mod remote;
pub(crate) mod tuning;

fn remote_permission_error(reason: tempo_app::remote_control::Reason) -> std::io::Error {
    std::io::Error::new(
        std::io::ErrorKind::PermissionDenied,
        format!("Remote CAT permission: {reason:?}"),
    )
}

#[cfg(test)]
#[path = "rig_remote_tests.rs"]
pub(crate) mod remote_tests;

/// Which serial control line keys the transmitter for [`PttMode::Serial`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SerialLine {
    /// Request To Send.
    Rts,
    /// Data Terminal Ready.
    Dtr,
}

/// The line a release goes out on and the radio answers on ([`Rig::release_path`]): what an
/// unkey must have gone through to count as confirmed ([`Rig::last_release_confirmed`]). Every CAT
/// release is the same `T 0` to the radio, whatever its model or port, and the radio's own answer;
/// a serial release is only the level of one line on one port, so the port and line are part of it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ReleasePath {
    /// The CAT control channel ([`PttMode::Cat`], [`PttMode::CatData`]).
    Cat,
    /// A control line on a serial port ([`PttMode::Serial`]).
    Serial { port: String, line: SerialLine },
}

/// How transmit keying is performed — INDEPENDENT of CAT control. The WSJT-X model:
/// a rig can have full CAT freq/mode control while keying via VOX or a serial line,
/// so PTT and control are separate concerns (see [`Rig`]).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum PttMode {
    /// Key via the CAT control channel (rigctld `T`). Requires a control channel;
    /// with none configured this no-ops (like VOX).
    Cat,
    /// [`PttMode::Cat`], keying the radio's DATA input — "Transmit audio source (CAT PTT):
    /// Rear/Data" (#381), WSJT-X's choice. A transmission whose audio Nexus plays keys with
    /// `T 3` ([`ptt_data_line`], Hamlib's `RIG_PTT_ON_DATA`: `TX1;` on a TS-590S, DATA SEND from
    /// ACC2/USB); anything keyed through [`Rig::ptt_plain`] still keys `T 1`, and every release
    /// is `T 0` exactly as for `Cat`.
    CatData,
    /// No CAT keying — rely on the rig's VOX (audio-triggered TX).
    #[default]
    Vox,
    /// Key directly by asserting a serial control line (RTS or DTR) on `port`.
    ///
    /// With the `serial` feature this drives the line via `serialport`; without
    /// it the keying is logged and otherwise a no-op (the build has no serial
    /// backend), so the engine still runs and can fall back to VOX.
    Serial { port: String, line: SerialLine },
}

/// A command's reply deadline (ms) on a local link: what [`Rig::transport_deadline_ms`] gives a
/// command that names none, and the PTT deadline on every link ([`PTT_DEADLINE_MS`]).
pub(crate) const FAST_LINK_DEADLINE_MS: u64 = 700;

/// A command's reply deadline (ms) on a slow transport ([`Rig::set_slow_transport`]: a network
/// radio link, a slow serial link, a daemon), and a network chain's key-down
/// ([`NETWORK_KEY_DEADLINE_MS`]).
pub(crate) const SLOW_LINK_DEADLINE_MS: u64 = 2_500;

/// How long (ms) after a raw question the radio left unanswered nothing but key lines and stops goes out
/// ([`Rig::ask_raw`]): a little less than the 2 s rigctld then holds the line (an FT-991's timeout,
/// ft991.c in Hamlib 4.7.1).
#[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
const UNANSWERED_ASK_HOLDS_MS: u64 = 1_900;

/// One socket read's timeout (ms) on the CAT connection. A command's deadline is looked at between
/// reads, so a read that has started runs this long whatever the deadline left.
pub(crate) const SOCKET_READ_TIMEOUT_MS: u64 = 500;

/// An Icom's answer to a raw question is in this long after the bytes that came ahead of it
/// ([`Rig::ask_icom_raw`]): behind one frame of its dial at 4800 baud, behind several at 19200.
const ICOM_ANSWER_IS_IN: Duration = Duration::from_millis(50);

/// Reply deadline (ms) for a PTT (`T`) command — a one-line RPRT that must answer fast. Kept off
/// the slow-transport 2.5 s read window so an un-key can never hang the single-threaded radio loop.
const PTT_DEADLINE_MS: u64 = FAST_LINK_DEADLINE_MS;

/// Reply deadline (ms) for a KEY-DOWN on a network chain ([`Rig::set_network_chain`]): the same
/// window every other command there gets, because a rigctld reaching its radio over the network
/// can take that long to answer a key that works. The release keeps [`PTT_DEADLINE_MS`].
const NETWORK_KEY_DEADLINE_MS: u64 = SLOW_LINK_DEADLINE_MS;

/// Reply deadline (ms) for a RELEASE on a link whose daemon sends an unanswered unkey twice
/// ([`Rig::set_unkey_retried`]): Nexus's own CI-V daemon on a virtual port (wfview's), which waits
/// `civ::broker::VIRTUAL_PORT_DEADLINE` (1 s) a try. Its "no answer" (`RPRT -5`) comes at about
/// 2 s, plus the engine's 30 ms read granularity; this leaves about 470 ms of margin, and since the
/// deadline is looked at between [`SOCKET_READ_TIMEOUT_MS`] reads, the last read ends at 2.5 s. So a
/// radio that never answers PTT off is heard saying so, and a slot over halts, as WSJT-X does after
/// Hamlib's retries; any answer faster than that is taken as it comes.
///
/// ⚠️ ONLY THE RELEASE THAT DECIDES A HALT WAITS THIS LONG ([`Rig::unkey_deciding_halt`]): a slot
/// over's end, its past-period cut, a Stop TX or a logger's HaltTx that ends one. Those run under
/// the engine lock, so on a radio that never answers it is held about 2 s, once per dead over. At
/// most one such wait in any [`RETRIED_RELEASE_DEADLINE_MS`]: a second in the same tick, or a Stop
/// TX pressed again, keeps [`PTT_DEADLINE_MS`], as every other release does (the idle self-heal,
/// which the radio loop also spaces this far apart on such a link).
pub(crate) const RETRIED_RELEASE_DEADLINE_MS: u64 = SLOW_LINK_DEADLINE_MS;

/// How long a connection may go on owing late answers before it is given up and the next command
/// opens a new one ([`Rig::command_lines`]). Counted from the first answer that went owed and is
/// still owed without a break (not from the release), and acted on only once a RELEASE has gone
/// out behind the last key: so the give-up comes at the first command after both, which can be
/// sooner than this after the release.
///
/// Giving it up then is safe: the key and its release are both already queued on it, in order,
/// and rigctld carries out the lines a client sent before it closed (measured: the late `T 1` and
/// then its `T 0`, after the close). Before a release is queued it is never given up, since that is
/// the defect the connection is kept for. The bound only ends a connection one answer behind for
/// good (a peer that lost an answer, so every later answer is taken for the line before it): there
/// every release reads as unconfirmed and every refusal as no answer, until the release on a new
/// connection is confirmed. 30 s is past the longest stall measured behind a held rigctld (20 s, a
/// Hamlib timeout waited out under its client lock), so a stall that ends is still answered on its
/// own connection, and short enough that such a wedge is over in half a minute.
const OWED_ANSWER_BOUND: Duration = Duration::from_secs(30);

/// A key-down answered later than this may have been written to the radio more than once: Hamlib
/// writes it again when its own wait runs out, 500 ms on a Kenwood and 1 to 2 s on an Icom or Yaesu
/// (`.timeout` in `rigs/`, 4.7.1), and the radio may carry out both. One answered sooner was
/// written once.
const KEY_MAY_REPEAT_AFTER: Duration = Duration::from_millis(400);

/// Whether `b` ends one answer of an ordered line ([`Rig::command_lines`]): rigctld ends a `T` or
/// `\stop_morse` answer with a newline, and a `W <cmd> 0` raw set with one terminator, a NUL on
/// Hamlib 4.7.1 and a newline on 4.5.5 ([`Rig::send_raw_set`]).
fn ends_an_answer(b: u8) -> bool {
    b == b'\n' || b == b'\0'
}

/// How long opening the CAT connection may take, per address the control address resolves to.
///
/// ⚠️ RADIO-LOOP LIVENESS. The radio loop opens (and, after any failed command, re-opens) this
/// connection itself, so an unbounded connect to a network rigctld that is firewalled or switched
/// off held the loop for the OS SYN-retry time (~127 s on Linux, ~21 s on Windows): no slot
/// boundary, no PTT deadline, no tune ceiling meanwhile. A rigctld that is there answers in
/// milliseconds (a local one at once), so this bounds only the connect nobody answers, which then
/// fails as "not reachable" and the radio reads as down. Three seconds, as for a Flex's own API.
const CAT_CONNECT_TIMEOUT: Duration = Duration::from_secs(3);

/// Open the CAT connection to `addr`, trying each address it resolves to (as
/// `TcpStream::connect` does) but each within [`CAT_CONNECT_TIMEOUT`]. A connect nobody answers
/// is `TimedOut` with words saying so; every other failure (a refused port, an unresolvable name)
/// is returned as the OS gave it, so a local rigctld that is not running reads as it always has.
fn connect_cat(addr: &str) -> std::io::Result<TcpStream> {
    use std::net::ToSocketAddrs;
    let mut last = None;
    for at in addr.to_socket_addrs()? {
        match TcpStream::connect_timeout(&at, CAT_CONNECT_TIMEOUT) {
            Ok(s) => return Ok(s),
            Err(e) => last = Some(e),
        }
    }
    Err(connect_cat_failure(addr, last))
}

/// [`connect_cat`], given up once a stop has come and it has taken [`STOP_WAITS_AT_MOST`]
/// ([`StopWait`]). A connection made after that is closed unused.
fn connect_cat_watching(addr: &str, watch: &StopWatch) -> std::io::Result<TcpStream> {
    let (made, connection) = std::sync::mpsc::channel();
    let began = std::time::Instant::now();
    let at = addr.to_string();
    std::thread::Builder::new()
        .name("nexus-cat-connect".into())
        .spawn(move || {
            let _ = made.send(connect_cat(&at));
        })?;
    loop {
        match connection.recv_timeout(STOP_LOOK) {
            Ok(result) => return result,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                if began.elapsed() >= STOP_WAITS_AT_MOST && watch.stop_came() {
                    return Err(stop_goes_first());
                }
            }
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                return Err(std::io::Error::other("the CAT connect ended unfinished"));
            }
        }
    }
}

/// The error [`connect_cat`] returns after every address failed with `last` (`None`: the address
/// resolved to none). A connect nobody answered carries the [`NotReachable`] marker.
pub(crate) fn connect_cat_failure(addr: &str, last: Option<std::io::Error>) -> std::io::Error {
    match last {
        Some(e) if e.kind() == std::io::ErrorKind::TimedOut => std::io::Error::new(
            std::io::ErrorKind::TimedOut,
            NotReachable(format!(
                "rigctld at {addr} is not reachable: nothing answered within {} s",
                CAT_CONNECT_TIMEOUT.as_secs()
            )),
        ),
        Some(e) => e,
        None => std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!("rigctld address {addr} resolved to no address"),
        ),
    }
}

/// What [`connect_cat`]'s `TimedOut` carries, in its own words: the connection was never made.
#[derive(Debug)]
struct NotReachable(String);

impl std::fmt::Display for NotReachable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for NotReachable {}

/// `EHOSTDOWN` ("Host is down"), which std leaves uncategorised: macOS's answer for a LAN host
/// that does not answer ARP, where Linux answers `EHOSTUNREACH`.
pub(crate) const EHOSTDOWN: Option<i32> = if cfg!(any(target_os = "linux", target_os = "android")) {
    Some(112)
} else if cfg!(target_vendor = "apple") {
    Some(64)
} else if cfg!(windows) {
    Some(10064) // WSAEHOSTDOWN
} else {
    None
};

/// Whether `e` is a command [`Rig`] kept back, nothing sent, because the rigctld answering now serves
/// another radio ([`Rig::know_the_radio`]); its words are the operator's. The only error of this kind
/// with words of Nexus's own: a connection the system aborted carries the system's code.
pub(crate) fn wrong_radio(e: &std::io::Error) -> bool {
    e.kind() == std::io::ErrorKind::ConnectionAborted && e.get_ref().is_some()
}

/// Whether `e` says the CAT host, or the network to it, cannot be reached — a network rigctld
/// whose machine is switched off or unplugged — rather than a radio behind a reached rigctld
/// that did not answer, or one that said no. The radio loop counts it as the link not answering
/// (never a refusal), and says "can't reach" rather than "no reply from the rig".
pub fn cat_unreachable(e: &std::io::Error) -> bool {
    use std::io::ErrorKind::*;
    matches!(e.kind(), HostUnreachable | NetworkUnreachable | NetworkDown)
        || (e.raw_os_error().is_some() && e.raw_os_error() == EHOSTDOWN)
        || e.get_ref().is_some_and(|inner| inner.is::<NotReachable>())
}

/// Whether `e` says the radio did not answer a line, or could not be asked, rather than that it said
/// no: a refusal is an answer, and keeps [`std::io::ErrorKind::Other`].
pub(crate) fn not_answered(e: &std::io::Error) -> bool {
    use std::io::ErrorKind::*;
    matches!(
        e.kind(),
        TimedOut
            | WouldBlock
            | UnexpectedEof
            | ConnectionRefused
            | ConnectionReset
            | ConnectionAborted
            | BrokenPipe
            | NotConnected
    ) || cat_unreachable(e)
}

/// What the radio said to a repeater's shift, offset and tone ([`Rig::push_fm_repeater`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RepeaterPush {
    /// It took every line.
    Taken,
    /// It refused one.
    Refused,
    /// It did not answer one. Nothing was refused, and the lines after it were not sent.
    Silent,
}

impl RepeaterPush {
    fn of(told: std::io::Result<()>) -> Self {
        match told {
            Ok(()) => Self::Taken,
            Err(e) if not_answered(&e) => Self::Silent,
            Err(_) => Self::Refused,
        }
    }

    /// What the line leaves in the radio, noted in `held`: `sent` once taken, what was there before if
    /// refused, and one or the other if not answered (it may have arrived).
    fn leaves<T: PartialEq>(self, held: &mut Held<T>, sent: T) -> Self {
        match self {
            Self::Taken => *held = Held::taken(sent),
            Self::Refused => {}
            Self::Silent => held.may_be(sent),
        }
        self
    }

    /// The next line too, sent whatever this one was told, unless it was told nothing.
    fn and(self, next: impl FnOnce() -> Self) -> Self {
        match (self, next) {
            (Self::Silent, _) => Self::Silent,
            (Self::Taken, next) => next(),
            (Self::Refused, next) => match next() {
                Self::Silent => Self::Silent,
                _ => Self::Refused,
            },
        }
    }
}

/// One setting of the radio's: what it last said yes to, and every value sent since that it gave no
/// answer to, any of which may be in it.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Held<T> {
    yes: Option<T>,
    unanswered: Vec<T>,
}

impl<T> Default for Held<T> {
    fn default() -> Self {
        Held {
            yes: None,
            unanswered: Vec::new(),
        }
    }
}

impl<T: PartialEq> Held<T> {
    fn taken(value: T) -> Self {
        Held {
            yes: Some(value),
            unanswered: Vec::new(),
        }
    }

    fn may_be(&mut self, value: T) {
        if self.yes.as_ref() != Some(&value) && !self.unanswered.contains(&value) {
            self.unanswered.push(value);
        }
    }

    fn all(&self) -> impl Iterator<Item = &T> {
        self.yes.iter().chain(&self.unanswered)
    }
}

/// WHAT THE RADIO HOLDS OF A REPEATER: each part as it last said yes to it, with what was sent since
/// and not answered. A pick it refuses, in whole or in part, leaves the rest there. Nothing reads it
/// back, so one set at the radio's own panel is not seen.
///
/// ⛔ It is the RADIO's, not the link's: only a yes of the same radio replaces it. The radio loop
/// carries it from one link to the next (`RadioLoop::carry_held_repeater`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct HeldRepeater {
    /// Which way the transmitter is shifted: up, down or (0) not at all.
    sign: Held<i8>,
    offset_hz: Held<i64>,
    /// 0 = no tone. `None` = not known.
    tone_tenths: Option<u32>,
}

impl HeldRepeater {
    /// Every shift the radio may have, signed: how far it transmits from its dial. `None` among them =
    /// one whose offset is not known. Empty = this radio never said yes to a shift.
    pub fn shifts_hz(&self) -> Vec<Option<i64>> {
        if !self.known() {
            return Vec::new();
        }
        let mut all = Vec::new();
        let mut add = |shift| {
            if !all.contains(&shift) {
                all.push(shift);
            }
        };
        for &sign in self.sign.all() {
            if sign == 0 {
                add(Some(0));
                continue;
            }
            if self.offset_hz.yes.is_none() {
                add(None);
            }
            for &offset in self.offset_hz.all() {
                add(Some(i64::from(sign) * offset));
            }
        }
        all
    }

    /// About to be sent this shift and offset (0 = the offset stays), and the tone with them.
    fn may_be(&mut self, shift: &str, offset_hz: i64) {
        self.sign
            .may_be(tempo_app::settings::rptr_shift_sign(shift));
        if offset_hz > 0 {
            self.offset_hz.may_be(offset_hz);
        }
        self.tone_tenths = None;
    }

    /// Has this radio ever said yes to a shift?
    pub fn known(&self) -> bool {
        self.sign.yes.is_some()
    }

    /// Was a shift or an offset sent that it has not answered?
    pub fn unanswered(&self) -> bool {
        !self.sign.unanswered.is_empty() || !self.offset_hz.unanswered.is_empty()
    }

    /// Is it this repeater, for certain? A part not known is not a yes, but for "no shift" and "no
    /// tone": a radio without the command has nothing there to switch off.
    pub fn is(&self, shift: &str, offset_hz: i64, tone_hz: f32) -> bool {
        let sign = tempo_app::settings::rptr_shift_sign(shift);
        let shifted_so = if sign == 0 {
            self.sign.all().all(|held| *held == 0)
        } else {
            self.shifts_hz() == [Some(i64::from(sign) * offset_hz)]
        };
        shifted_so
            && self
                .tone_tenths
                .map_or(tone_hz <= 0.0, |held| held == tone_tenths(tone_hz))
    }
}

/// A CTCSS tone in tenths of Hz.
fn tone_tenths(tone_hz: f32) -> u32 {
    (tone_hz * 10.0).round() as u32
}

/// rigctld command line for PTT.
pub fn ptt_line(on: bool) -> String {
    format!("T {}\n", on as u8)
}
/// rigctld command line to key the radio's DATA input: `T 3`, Hamlib's `RIG_PTT_ON_DATA` (#381).
/// Only a key-down: whatever keyed the radio, the release is [`ptt_line`]`(false)`.
pub fn ptt_data_line() -> String {
    "T 3\n".to_string()
}
/// rigctld command line to set the dial frequency (Hz).
pub fn freq_line(hz: u64) -> String {
    format!("F {hz}\n")
}
/// rigctld command line to set mode + passband (Hz). `-1` = `RIG_PASSBAND_NOCHANGE` (leave the
/// rig's current filter width untouched); `0` = `RIG_PASSBAND_NORMAL` (Hamlib actively commands
/// the rig's *own* default width for the mode).
pub fn mode_line(mode: &str, passband_hz: i32) -> String {
    format!("M {mode} {passband_hz}\n")
}
/// rigctld `R` — FM repeater shift: "plus"→`+`, "minus"→`-`, anything else→`None`.
pub fn rptr_shift_line(shift: &str) -> String {
    // Normalised by `tempo_app::settings::rptr_shift_sign`, NOT by a second copy of the match:
    // the licence gate asks the same function which way this shift moves the transmitter, and a
    // wire layer that disagreed with it would key somewhere the gate had not judged.
    let s = match tempo_app::settings::rptr_shift_sign(shift) {
        1 => "+",
        -1 => "-",
        _ => "None",
    };
    format!("R {s}\n")
}
/// rigctld `O` — FM repeater offset magnitude (Hz).
pub fn rptr_offset_line(hz: i64) -> String {
    format!("O {hz}\n")
}

/// The bundled Hamlib release whose FTX-1 driver writes the 2 m and 70 cm repeater offset in the
/// wrong unit (#642), which is the whole reason [`ftx1_rptr_offset_menu_write`] exists.
///
/// `ftx1_get_band_offset_token` (4.7.1 `rigs/yaesu/ftx1/ftx1_freq.c`) divides the `O` value by
/// 10 000 on 144-148 MHz and by 100 000 on 420-470 MHz, and writes the quotient to EX010318 /
/// EX010319, but the radio counts both menus in 50 kHz steps: 600 kHz reached the radio as
/// 3.000 MHz and 5 MHz as 2.5 MHz. Hamlib fixed the unit and the rounding upstream after 4.7.2
/// was cut; no release carries it yet. A test fails the moment either fetch script names another
/// version: if that release carries the fix, delete the direct write and send `O` again; if not,
/// move this constant.
#[cfg_attr(not(test), allow(dead_code))] // read by the retirement test only, by design
pub(crate) const FTX1_RPTR_OFFSET_BROKEN_HAMLIB: &str = "4.7.1";

/// The FTX-1's own write of repeater offset `offset_hz` while its dial is on `dial_hz`, for the
/// two bands where the bundled Hamlib gets the unit wrong ([`FTX1_RPTR_OFFSET_BROKEN_HAMLIB`]):
/// `EX010318` (144-148 MHz) or `EX010319` (420-470 MHz), four digits of 50 kHz steps, 0-2000,
/// the nearest step to the offset asked for (the band edges, digit count, range and rounding of
/// Hamlib's fixed driver). `None` on every other band, where `O` is right; `Some(None)` for an
/// offset past the menu's 100 MHz, which is not written. The desktop's push and Remote's write
/// both send this, and Remote confirms it with [`ftx1_rptr_offset_menu_hz`].
pub(crate) fn ftx1_rptr_offset_menu_write(dial_hz: u64, offset_hz: i64) -> Option<Option<String>> {
    let item = ftx1_rptr_offset_menu(dial_hz)?;
    let steps = offset_hz.saturating_add(FTX1_RPTR_OFFSET_STEP_HZ / 2) / FTX1_RPTR_OFFSET_STEP_HZ;
    Some(
        (0..=2000)
            .contains(&steps)
            .then(|| format!("{item}{steps:04};")),
    )
}

/// One step of the FTX-1's 2 m and 70 cm repeater offset menus (#642).
const FTX1_RPTR_OFFSET_STEP_HZ: i64 = 50_000;

/// The FTX-1 repeater offset menu for a dial on 2 m (`EX010318`) or 70 cm (`EX010319`), at
/// Hamlib's band edges; `None` on every other band.
pub(crate) fn ftx1_rptr_offset_menu(dial_hz: u64) -> Option<&'static str> {
    match dial_hz {
        144_000_000..=148_000_000 => Some("EX010318"),
        420_000_000..=470_000_000 => Some("EX010319"),
        _ => None,
    }
}

/// The offset in Hz an FTX-1 offset menu line carries (`EX0103180012;` → 600 000) for the menu
/// of the band `dial_hz` is on: the radio's answer to a menu read, or the write
/// [`ftx1_rptr_offset_menu_write`] made, whose value the read-back must then show. `None` for
/// another menu's line, a band with no such menu, or anything that is not four digits.
pub(crate) fn ftx1_rptr_offset_menu_hz(line: &str, dial_hz: u64) -> Option<i64> {
    let digits = line
        .trim_matches(|c: char| c == '\0' || c.is_whitespace())
        .strip_prefix(ftx1_rptr_offset_menu(dial_hz)?)?
        .strip_suffix(';')?;
    if digits.len() != 4 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some(digits.parse::<i64>().ok()? * FTX1_RPTR_OFFSET_STEP_HZ)
}
/// rigctld `C` — CTCSS (PL) tone. Hamlib wants TENTHS of Hz (100.0 Hz → 1000); 0 = off.
pub fn ctcss_line(tone_hz: f32) -> String {
    format!("C {}\n", (tone_hz * 10.0).round().max(0.0) as u32)
}
/// rigctld `S` — split on/off + which VFO transmits (e.g. `S 1 VFOB`).
pub fn split_line(on: bool, tx_vfo: &str) -> String {
    format!("S {} {}\n", on as u8, tx_vfo)
}
/// rigctld `I` — the split (TX) frequency in Hz.
pub fn split_freq_line(hz: u64) -> String {
    format!("I {hz}\n")
}
/// rigctld `X` — the split (TX) VFO's MODE + passband. The plain `M` verb only
/// ever reaches the RX VFO, so this is the one way to say "transmit in LSB while
/// I listen in USB" — which is precisely what a linear INVERTING satellite
/// transponder needs (see `tempo_core::doppler::uplink_mode_for`).
pub fn split_mode_line(mode: &str, passband_hz: i32) -> String {
    format!("X {mode} {passband_hz}\n")
}
/// rigctld `V` — select the active VFO (e.g. `VFOA`, `VFOB`, `Main`, `Sub`).
pub fn vfo_line(vfo: &str) -> String {
    format!("V {vfo}\n")
}
/// What one `l METER` read established ([`Rig::read_meter_within`]): a reading, a REFUSAL (the rig
/// has no such meter), or a miss (no answer this time, which says nothing about the meter).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum MeterRead {
    Value(f32),
    Refused,
    Missed,
}

/// The replies that say a meter is not there, as opposed to not answered this time. `RPRT -1`
/// (`-RIG_EINVAL`) is rigctld's own answer for a level the rig does not declare: Hamlib 4.7.1
/// `tests/rigctl_parse.c`, `get_level`, checks `rig_has_get_level` and, with no extra level of
/// that name, returns it before the radio is asked (measured: a real `rigctld -m 1046` answers
/// `l RFPOWER_METER_WATTS` with `RPRT -1`). `-4` (`-RIG_ENIMPL`) and `-11` (`-RIG_ENAVAIL`) are a
/// backend's "not implemented" and "not available" (`src/settings.c`, `rig_get_level`). A timeout
/// (`-5`), an I/O error (`-6`) or a protocol error (`-8`) is a miss, never a refusal.
const METER_REFUSALS: [&str; 3] = ["RPRT -1", "RPRT -4", "RPRT -11"];

/// What a `U FUNC <n>` attempt actually ESTABLISHED — three outcomes, not two.
///
/// ⭐⭐ R1 (transmit review, 2026-09-19). Collapsing this into `Result` is what made a
/// tune-up the radio really started read as one it refused: `Err` covered both "the rig
/// answered no" and "we stopped listening after 700 ms while Hamlib was still reading the
/// rig's reply". The ATU is a transmit action, and those two must never be the same thing.
///
/// The shape is `remote_control::Completion::refuse`'s: a failure AFTER an attempted write is
/// Unknown, never Rejected.
#[derive(Debug)]
pub enum FuncSet {
    /// `RPRT 0` — the rig took it.
    Ok,
    /// Nothing is acting on this command: either the rig ANSWERED with an error code, or the
    /// line never reached the wire at all. The radio's state is what it was.
    Refused(String),
    /// The line WENT OUT and no verdict came back — no reply inside our window, or the link
    /// dropped under it. The rig may be doing exactly what we asked, right now.
    Uncertain(String),
}

/// rigctld `U` — set a function (RIT/XIT must be enabled this way before `J`/`Z`).
///
/// Takes a VALUE, not a bool, because `RIG_FUNC_TUNER` is not boolean — see
/// [`ATU_START_TUNE`]. Every other function this project sends is on/off; pass `u8::from(bool)`.
pub fn func_line(func: &str, value: u8) -> String {
    format!("U {func} {value}\n")
}
/// The `U TUNER <n>` value that asks a rig to RUN ITS ATU TUNE-UP, as opposed to merely
/// switching the tuner in-line.
///
/// ⚠️ THIS IS WHY THE ATU BUTTON DID NOTHING (operator, 2026-08-15, FTDX10). Nexus sent
/// `U TUNER 1`, and on a Yaesu that is `AC001` — "ATU in line". If the tuner was already in
/// line, which it usually is, the rig does exactly nothing: no relays, no carrier, no change
/// the operator can see. Read out of Hamlib's own source rather than inferred from ours
/// (`rigs/yaesu/newcat.c`, `case RIG_FUNC_TUNER`):
///
/// ```text
/// SNPRINTF(priv->cmd_str, ..., "AC00%d%c", status == 0 ? 0 : status, cat_term);
/// ```
///
/// The status passes STRAIGHT THROUGH, so `2` produces `AC002` — Yaesu's "start tuning".
///
/// WHY SENDING 2 IS SAFE ON EVERY OTHER BACKEND, also read from source, because a class-wide
/// CAT change is exactly where this project has been burned before:
///  * **Icom** (`rigs/icom/icom.c::icom_set_func`) — `fctbuf[0] = status ? 0x01 : 0x00`, so 2
///    is clamped to the same 0x01 it sends today. No change, no regression. (Icom's own
///    "start tune" byte 0x02 is simply not reachable through `RIG_FUNC_TUNER`.)
///  * **Kenwood** (`rigs/kenwood/kenwood.c`) — `"AC1%c0"` with `(status == 0) ? '0' : '1'`,
///    so 2 is likewise identical to 1 (and its third digit, the tune-state, is hard-coded 0).
///
/// So this is a real fix on Yaesu and a no-op everywhere else — never a new behaviour on a
/// radio that was working.
///
/// ⭐ AND SINCE 1.14 IT IS NOT EVEN SENT THERE (operator ruling, 2026-09-19: "Say it can't,
/// add it natively"). A no-op the rig ACKs is worse than it looks — the ATU button switched
/// the tuner in line, tuned nothing, and the Digital section stood down for it (#322 / R4) —
/// so [`crate::rigmodels::hamlib_atu_start_tune_reaches`] answers the capability from the
/// model, the engine's ATU gate refuses the press, and the cockpit disables the button with a
/// reason. The native Icom (CI-V) path is where those rigs get a real tune-up.
///
/// ⚠️ AND NOT ON THE FT-710, whose `AC` P3 2 is unused and whose tuning start is 3 (Yaesu's
/// FT-710 CAT manual, page 8): the radio loop sends
/// [`crate::rigmodels::hamlib_atu_start_tune_value`], which is this value for every other model.
///
/// ⚠️ NEEDS BENCH (no rig on this machine). What is verified here is the BYTES: that Nexus
/// sends `U TUNER 2` and that Hamlib carries the 2 to the backend unclamped. What is NOT
/// verified is the FTDX10 actually starting a tune-up cycle in response to `AC002`, and
/// whether it does so when the ATU is currently switched out.
pub const ATU_START_TUNE: u8 = 2;

/// rigctld `J` — RIT offset in Hz (receive incremental tuning).
pub fn rit_line(hz: i32) -> String {
    format!("J {hz}\n")
}
/// rigctld `Z` — XIT offset in Hz (transmit incremental tuning).
pub fn xit_line(hz: i32) -> String {
    format!("Z {hz}\n")
}
/// Hamlib's level for a manual notch that is a knob POSITION and not a frequency: every Icom's
/// (4.7.1 `rigs/icom/ic7300.c` `IC7300_LEVELS`), and no radio's that has `NOTCHF`.
pub const NOTCH_POS: &str = "NOTCHF_RAW";

/// The contour's three extra-level names, as Hamlib's Yaesu backend declares them (`newcat.c`'s
/// `TOK_CONTOUR*`); offered only where `\dump_caps` lists them ([`crate::baud_ladder::ContourCaps`]).
pub const CONTOUR: &str = "CONTOUR";
pub const CONTOUR_FREQ: &str = "CONTOUR_FREQ";
pub const CONTOUR_LEVEL: &str = "CONTOUR_LEVEL";
/// rigctld `L` — set a level by name (e.g. `RFPOWER 0.5` 0..1, `KEYSPD 25` WPM).
pub fn level_line(name: &str, value: &str) -> String {
    format!("L {name} {value}\n")
}
/// rigctld `L` for a NAMED receiver — `L Sub AF 0.500`, Hamlib's VFO-mode spelling. Main is the
/// plain [`level_line`], byte for byte, so nothing sent to a single-receiver radio can change.
pub fn receiver_level_line(rx: crate::dualrx::ReceiverId, name: &str, value: &str) -> String {
    match rx {
        crate::dualrx::ReceiverId::Main => level_line(name, value),
        crate::dualrx::ReceiverId::Sub => format!("L Sub {name} {value}\n"),
    }
}
/// rigctld `b` — send_morse: the rig keys CW from this text (rest of the line).
///
/// ⚠️ A SINGLE-CHARACTER WORD IS PADDED TO TWO (issue #86, VE3FMQ, FT-991A: "CQ does not
/// send the K after the call sign", "? is not sent at all"). Hamlib's Yaesu backend
/// (`newcat_send_morse`, in the 4.7.1 DLL Nexus ships) interprets a ONE-character message as
/// a keyer-memory playback number — valid only '1'..'5', anything else returns -RIG_EINVAL
/// and keys NOTHING. Nexus queues CW word-at-a-time (the Stop-TX contract), so every 1-char
/// word — the closing K, a bare ?, R, E — was silently rejected, and a lone digit 1-5 would
/// have PLAYED the rig's stored memory instead of keying the digit. A trailing space makes
/// the message two characters, which routes down the working KM1/KY path; in Morse a
/// trailing space is only a word gap, and on the other backends (Kenwood pads its KY buffer
/// with spaces anyway; Icom sends the text) it is equally harmless.
pub fn morse_line(text: &str) -> String {
    if text.chars().count() == 1 {
        format!("b {text} \n")
    } else {
        format!("b {text}\n")
    }
}
/// Parse the S-meter reading (dB relative to S9) from a rigctld `l STRENGTH` reply.
/// Hamlib reports STRENGTH as a signed integer dB value where S9 = 0 dB (S1 ≈ -48 dB,
/// S9+20 = +20 dB) — NOT the 0.0–1.0 fraction `read_level` expects. Returns `None` when
/// the rig answered with no number (RPRT/empty) or an implausible out-of-range value.
pub fn parse_smeter_db(reply: &str) -> Option<i32> {
    reply
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty() && !l.starts_with("RPRT"))
        .find_map(|l| l.parse::<f32>().ok())
        .filter(|v| v.is_finite())
        .map(|v| v.round() as i32)
        // Real STRENGTH spans ~S0 (-54 dB) to S9+60; allow margin for noise-floor reads,
        // reject only clearly-garbage magnitudes (e.g. an error sentinel that parsed).
        .filter(|db| (-80..=100).contains(db))
}

/// Whether rigctld took a raw `W <cmd> 0` write: it answers one bare terminator, never `RPRT 0`,
/// and only a refusal carries a code. Not whether the radio honoured it.
pub(crate) fn raw_set_taken(reply: &str) -> bool {
    !reply.trim_start().starts_with("RPRT -")
}

/// True if a rigctld reply indicates success (`RPRT 0`).
pub fn reply_ok(reply: &str) -> bool {
    reply.lines().any(|l| l.trim() == "RPRT 0")
}

/// The Hamlib result code a rigctld reply carries (`RPRT -5` → `Some(-5)`), if any.
pub fn rprt_code(reply: &str) -> Option<i32> {
    reply
        .lines()
        .find_map(|l| l.trim().strip_prefix("RPRT ")?.trim().parse::<i32>().ok())
}

/// Is this Hamlib code a LINK fault — the rig did not answer — rather than a refusal?
///
/// ⚠️ THIS DISTINCTION IS LOAD-BEARING (the overnight-radio review, 2026-09-02). Every
/// non-`RPRT 0` reply used to become `ErrorKind::Other`, which the radio loop reads as "the
/// rig refused it": a radio that was merely SWITCHED OFF answered `RPRT -5` (Hamlib's
/// ETIMEOUT), was reported as "does not cover that frequency", and had its band given up
/// on — a give-up that no recovery cleared. Hamlib's own codes, from `rig.h`:
/// -5 ETIMEOUT, -6 EIO, -13 BUSERROR, -14 BUSBUSY are the link not answering;
/// -1 EINVAL, -9 ERJCTED, -15 EARG, -17 EDOM (and the rest) are the rig, or Hamlib, saying no.
pub fn rprt_is_link_fault(code: i32) -> bool {
    matches!(code, -5 | -6 | -13 | -14)
}

/// Did the radio answer, whatever it said? Not when rigctld reports a [`rprt_is_link_fault`].
pub(crate) fn radio_answered(reply: &str) -> bool {
    !rprt_code(reply).is_some_and(rprt_is_link_fault)
}

/// Did `reply` come from the radio? Not a refusal Hamlib makes by itself (-1 EINVAL, -4 ENIMPL,
/// -11 ENAVAIL), nor the bare terminator of a raw write, which rigctld sends without waiting for the
/// radio: neither says anything for one that has stopped answering.
fn radio_spoke(reply: &str) -> bool {
    radio_answered(reply)
        && !matches!(rprt_code(reply), Some(-1 | -4 | -11))
        && !reply
            .trim_matches(|c: char| c == '\0' || c.is_whitespace())
            .is_empty()
}

/// Turn a non-OK rigctld reply into the error the radio loop can act on: a link fault is
/// `TimedOut` (so the loop's "no reply from the rig" wording and its circuit breaker apply);
/// anything else stays `Other` — a genuine refusal.
fn rprt_error(what: &str, reply: &str) -> std::io::Error {
    match rprt_code(reply) {
        Some(code) if rprt_is_link_fault(code) => std::io::Error::new(
            std::io::ErrorKind::TimedOut,
            format!("rigctld {what}: the rig did not answer (Hamlib RPRT {code})"),
        ),
        _ => std::io::Error::other(format!("rigctld {what} error: {reply:?}")),
    }
}

/// A frequency line of a rigctld reply, in Hz. Hamlib's own rigctld prints a whole number
/// (`14074000`); wfview's prints Hamlib's `%lf` form (`14074000.000000`), which Hamlib's NET
/// client reads as a double, so it is read as one here too and rounded to the Hz. The bounds are
/// the broker's for an `F` it is sent (finite, 0 to 1 THz).
fn hz_in_line(line: &str) -> Option<u64> {
    let hz = line.trim().parse::<f64>().ok()?;
    (hz.is_finite() && (0.0..=1e12).contains(&hz)).then(|| hz.round() as u64)
}

/// Parse the RECEIVE frequency ranges (Hz, inclusive) out of a rigctld `\dump_state` reply.
///
/// The format is Hamlib's own machine-readable capability dump — the one its NETRIGCTL backend
/// parses to reconstruct a remote rig's caps, so it is stable in a way the prose `dump_caps`
/// output is not. Grounded in Hamlib 4.7.1 `tests/rigctl_parse.c` (`declare_proto_rig(dump_state)`):
///
/// ```text
/// 1                                             protocol version (RIGCTLD_PROT_VER)
/// 1035                                          rig model
/// 0                                             ITU region (deprecated, always 0)
/// 30000.000000 60000000.000000 0x1ff -1 -1 0x3 0x3     RX range: start end modes lo_pwr hi_pwr vfo ant
/// …more RX ranges…
/// 0 0 0 0 0 0 0                                 END of the RX list
/// 1800000.000000 2000000.000000 0x1ff 5 100 0x3 0x3    TX ranges follow…
/// 0 0 0 0 0 0 0                                 END of the TX list
/// ```
///
/// Deliberately strict: `None` unless the reply really looks like a dump_state (leading protocol
/// version, then ≥1 well-formed 7-field range line, then the all-zero terminator). Everything
/// else — an `RPRT` error, an empty list (Nexus's own CI-V daemon, which does not know its radio's
/// range), a future format — reads as "unknown", and the caller must then fail OPEN rather than
/// assume nothing is covered.
pub fn parse_dump_state_rx_ranges(reply: &str) -> Option<Vec<(u64, u64)>> {
    let mut lines = reply.lines().map(str::trim).filter(|l| !l.is_empty());
    // Line 1 is the protocol version. Accept only versions whose range-list layout we know
    // (0 and 1 share it); anything else may have moved the lists and must read as unknown.
    if !matches!(lines.next()?.parse::<u32>().ok()?, 0 | 1) {
        return None;
    }
    lines.next()?.parse::<i64>().ok()?; // rig model
    lines.next()?.parse::<i64>().ok()?; // ITU region
    let mut ranges = Vec::new();
    for line in lines {
        let f: Vec<&str> = line.split_whitespace().collect();
        if f.len() != 7 {
            return None; // not the range-list shape we were promised — refuse to guess
        }
        // Frequencies print through FREQFMT (`freq_t` is a double), so "30000.000000".
        let start = f[0].parse::<f64>().ok()?;
        let end = f[1].parse::<f64>().ok()?;
        if start == 0.0 && end == 0.0 {
            // The all-zero terminator closes the RX list. TX ranges follow; we don't need them.
            return (!ranges.is_empty()).then_some(ranges);
        }
        if !(start.is_finite() && end.is_finite()) || start < 0.0 || end < start {
            return None;
        }
        ranges.push((start as u64, end as u64));
    }
    None // ran out of lines without ever seeing the terminator
}

/// The rig's ATTENUATOR pads and PREAMP steps, in dB, as its `\dump_state` declares them.
/// Both ascending, both WITHOUT the implicit `0` (off) every radio has.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DbSteps {
    /// Preamp labels, in list order — the position of a label in here is what the rig is
    /// actually told to select on an Icom, so the ORDER is data, not presentation.
    pub preamp_db: Vec<u8>,
    /// Attenuator pads.
    pub attenuator_db: Vec<u8>,
}

/// Parse the PREAMP and ATTENUATOR step lists out of a rigctld `\dump_state` reply.
///
/// ⚠️ These are nine fields past where [`parse_dump_state_rx_ranges`] stops, which is why
/// nothing read them before: that function returns at the RX list's all-zero terminator, and
/// everything below is still in the reply, unexamined. Grounded in Hamlib 4.7.1
/// `tests/rigctl_parse.c` (`declare_proto_rig(dump_state)`) and checked against real replies
/// from Hamlib 4.5.5's own `rigctld` (`tests/fixtures/dump_state_ic7300.txt`, `…7610.txt`):
///
/// ```text
/// 1                     protocol version          ─┐
/// 3078                  rig model                  │ 3 scalars
/// 0                     ITU region                ─┘
/// <rx range rows…>      terminated by "0 0 0 0 0 0 0"
/// <tx range rows…>      terminated by "0 0 0 0 0 0 0"
/// <tuning steps…>       "<modes> <hz>" rows, terminated by "0 0"
/// <filters…>            "<modes> <hz>" rows, terminated by "0 0"
/// 9999                  max_rit                   ─┐
/// 9999                  max_xit                    │ 4 scalars
/// 0                     max_ifshift                │
/// 0                     announces                 ─┘
/// 12 20                 PREAMP list      ← this
/// 6 12 18               ATTENUATOR list  ← and this
/// 0x9c20c1013bfe        has_get_func, and five more masks
/// ```
///
/// **`None` means UNKNOWN and must fail the same way the range table does** — hide the
/// control, do not guess a ladder. An EMPTY list is a different, positive answer: this radio
/// has no pad. A caller that cannot tell those apart will eventually offer a made-up pad.
pub fn parse_dump_state_db_lists(reply: &str) -> Option<DbSteps> {
    let mut lines = reply.lines().map(str::trim).filter(|l| !l.is_empty());
    // Only the protocol versions whose field order is known — a later one may have moved
    // the lists, and reading the wrong line here yields a plausible-looking wrong ladder.
    if !matches!(lines.next()?.parse::<u32>().ok()?, 0 | 1) {
        return None;
    }
    lines.next()?.parse::<i64>().ok()?; // rig model
    lines.next()?.parse::<i64>().ok()?; // ITU region

    // Two range lists (7 fields each), then two "<modes> <hz>" lists (2 fields each). Each
    // ends at its own all-zero row, and a row of the wrong width means this is not the
    // layout we were promised — refuse rather than walk on and miscount.
    let mut skip_list = |width: usize| -> Option<()> {
        for line in lines.by_ref() {
            let f: Vec<&str> = line.split_whitespace().collect();
            if f.len() != width {
                return None;
            }
            // The terminator is all-zero; `0` parses under every field's radix.
            if f.iter()
                .all(|v| v.trim_start_matches("0x").parse::<u64>() == Ok(0))
            {
                return Some(());
            }
        }
        None // ran out of lines without a terminator
    };
    skip_list(7)?; // RX ranges
    skip_list(7)?; // TX ranges
    skip_list(2)?; // tuning steps
    skip_list(2)?; // filters
    for _ in 0..4 {
        // max_rit, max_xit, max_ifshift, announces
        lines.next()?.parse::<i64>().ok()?;
    }

    // Hamlib prints each list as space-separated decibels and ends it with the newline —
    // there is no count and no terminator VALUE, so an absent list is a `0` or a bare line.
    let list = |line: &str| -> Option<Vec<u8>> {
        let mut out = Vec::new();
        for tok in line.split_whitespace() {
            match tok.parse::<u8>().ok()? {
                0 => break, // RIG_DBLST_END — and what our own broker emits for "none"
                v => out.push(v),
            }
        }
        Some(out)
    };
    let preamp_db = list(lines.next()?)?;
    let attenuator_db = list(lines.next()?)?;
    Some(DbSteps {
        preamp_db,
        attenuator_db,
    })
}

/// What became of the power a carrier is about to be keyed at ([`Rig::set_power_taken`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PowerSet {
    Taken,
    /// The radio, or Hamlib for it, has no power setting: it stays on the power set on the radio.
    NoSetting,
}

/// Whether a rigctld `\dump_state` lists the RF power among the levels that can be SET. `None` where
/// the reply is not that dump, whole: the layout is [`parse_dump_state_db_lists`]'s, and the six
/// capability masks (functions, levels and parameters, each to get and to set) are the only lines of
/// it that are one hexadecimal number.
pub fn parse_dump_state_sets_power(reply: &str) -> Option<bool> {
    /// Hamlib's `RIG_LEVEL_RFPOWER`.
    const RFPOWER: u64 = 1 << 12;
    let mut lines = reply.lines().map(str::trim).filter(|l| !l.is_empty());
    if !matches!(lines.next()?.parse::<u32>().ok()?, 0 | 1) {
        return None;
    }
    let masks: Vec<u64> = lines
        .filter_map(|l| u64::from_str_radix(l.strip_prefix("0x")?, 16).ok())
        .collect();
    let [_, _, _, set_level, _, _, ..] = masks[..] else {
        return None;
    };
    Some(set_level & RFPOWER != 0)
}

/// Whether `hz` falls inside any of `ranges`. `ranges` empty is caller-checked, not handled here.
pub fn ranges_cover(ranges: &[(u64, u64)], hz: u64) -> bool {
    ranges.iter().any(|(lo, hi)| (*lo..=*hi).contains(&hz))
}

/// Parse a rigctld `u <FUNC>` (get-function) reply. In the default protocol a SUCCESSFUL get
/// returns the value ONLY — `0` or `1` on its own line, with NO `RPRT` — while an error returns
/// `RPRT <negative>` (e.g. `-11` ENAVAIL = the rig doesn't have this func). So an `RPRT` line
/// means unavailable/errored → `None`; otherwise the first `0`/`1` → `Some(off/on)`.
pub fn parse_func_reply(reply: &str) -> Option<bool> {
    for l in reply.lines() {
        let l = l.trim();
        if l.is_empty() {
            continue;
        }
        if l.starts_with("RPRT") {
            return None; // error / not available — the caller keeps the last known state
        }
        match l {
            "0" => return Some(false),
            "1" => return Some(true),
            _ => {}
        }
    }
    None
}

/// Parse a rigctld `m` (get_mode) reply into (mode, passband_hz): the mode name on one line and
/// the RX passband width (Hz) on the next. Either may be absent on a given read (a networked
/// chain can split the two lines). Ignores `RPRT`/blank lines; a 0 width (rig's "default filter")
/// is treated as no-value.
/// Has a newline-terminated reply delivered all `expected_lines` of its payload?
///
/// `expected_lines` is the rigctld protocol's own answer length for the verb (1 for almost
/// everything, 2 for `m` and `s`), not a guess about the rig.
///
/// ⚠️ **An `RPRT` line ends the reply whatever the count says.** A refusal is rigctld's ENTIRE
/// answer — it carries none of the payload lines a success would — so waiting for a second line
/// after `RPRT -1` would burn the deadline on a reply that is already complete, and turn every
/// rejected `m` into a timeout that drops the connection.
fn reply_complete(out: &[u8], expected_lines: usize) -> bool {
    if !out.ends_with(b"\n") {
        return false;
    }
    // ⚠️ THE SINGLE-LINE PATH IS THE OLD CONDITION, EXACTLY. Every verb but `m` and `s` comes
    // through here, including the keying ones, so it must not acquire a new way to fail. Counting
    // NON-EMPTY lines would not be identical: a reply of just "\n" has none, and would go from
    // an immediate Ok to waiting out the deadline and dropping the connection.
    if expected_lines <= 1 {
        return true;
    }
    let text = String::from_utf8_lossy(out);
    if text.lines().any(|l| l.trim_start().starts_with("RPRT")) {
        return true;
    }
    text.lines().filter(|l| !l.trim().is_empty()).count() >= expected_lines
}

/// A split read's (`s`) answer: whether split is on, and which VFO transmits. `None` for an answer
/// that is not one (an `RPRT` code, nothing).
fn split_reply(reply: &str) -> Option<(bool, String)> {
    let mut lines = reply.lines().map(str::trim).filter(|l| !l.is_empty());
    let on = lines.next()?.parse::<u8>().ok()? != 0;
    // A rig that answers the flag but not the VFO name is still worth believing about the
    // flag; VFO B is the near-universal TX VFO and what `apply_tx_dial_shift` itself uses.
    let vfo = lines.next().unwrap_or("VFOB").to_string();
    Some((on, vfo))
}

/// [`split_reply`], with the transmitting VFO only as the answer named it: `None` beside the flag
/// when there is no second line, never the VFO B filled in there.
fn split_reply_as_said(reply: &str) -> Option<(bool, Option<String>)> {
    let mut lines = reply.lines().map(str::trim).filter(|l| !l.is_empty());
    let on = lines.next()?.parse::<u8>().ok()? != 0;
    Some((on, lines.next().map(str::to_string)))
}

/// A `+\\get_vfo_info` answer: the dial (Hz) and whether split is on. `None` for a refusal (any
/// `RPRT` but 0), a dial of 0, or an answer without both.
fn receiver_reply(reply: &str) -> Option<(u64, bool)> {
    if rprt_code(reply) != Some(0) {
        return None;
    }
    let field = |name: &str| {
        reply
            .lines()
            .find_map(|l| l.trim().strip_prefix(name))
            .map(str::trim)
    };
    let hz = field("Freq:")?.parse::<f64>().ok()?;
    let split = field("Split:")?.parse::<u8>().ok()?;
    (hz >= 1.0).then_some((hz.round() as u64, split != 0))
}

/// The CI-V address (Hamlib's default) of a radio that may have no command 25, the one that reads a
/// receiver without selecting it: an IC-7600 or IC-7800, by its firmware. Hamlib 4.7.1 tries the
/// command as it opens these two (`x25x26_possibly`) and has it always on an IC-7610 and IC-785x
/// (`x25x26_always`), and never says which it found.
fn may_lack_command_25(hamlib_model: u32) -> Option<u8> {
    match hamlib_model {
        3056 => Some(0x6a),
        3063 => Some(0x7a),
        _ => None,
    }
}

/// What came back for `25 00` sent raw ([`Rig::reads_the_other_receiver_still`]).
#[derive(Debug, PartialEq, Eq)]
enum Command25 {
    /// The radio's own answer: it has the command, or refused it (`FA`).
    Said(bool),
    /// Only the question itself: this cable or port echoes, and the answer came behind it.
    Echo,
}

fn command_25_reply(bytes: &str) -> Option<Command25> {
    let bytes: Vec<&str> = bytes.split_whitespace().collect();
    // The question is `FE FE <radio> E0 25 00 FD`, the answer `FE FE E0 <radio> 25 00 <dial> FD`
    // or `FE FE E0 <radio> FA FD`.
    let echoed = bytes.get(3) == Some(&"0xe0");
    let answer = if echoed { bytes.get(7..)? } else { &bytes[..] };
    match (answer.get(2), answer.get(4)) {
        (Some(&"0xe0"), Some(&"0x25")) => Some(Command25::Said(true)),
        (Some(&"0xe0"), Some(&"0xfa")) => Some(Command25::Said(false)),
        _ if echoed && answer.is_empty() => Some(Command25::Echo),
        _ => None,
    }
}

/// What Fake It's split read ([`Rig::fake_it_read_split`]) got from the radio.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SplitRead {
    /// The radio answered: whether its split is on.
    Answered(bool),
    /// The read was sent, or tried, and got no answer about the split (an `RPRT` code, no answer
    /// in time, the connection lost under it, or answers still owed ahead of it).
    NoAnswer,
    /// Nothing was sent: no CAT link, keyed, or a link marked unreadable.
    NotAsked,
}

pub fn parse_mode_passband(reply: &str) -> (Option<String>, Option<u32>) {
    let mut mode = None;
    let mut passband = None;
    for l in reply
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty() && !l.starts_with("RPRT"))
    {
        if let Ok(hz) = l.parse::<u32>() {
            if passband.is_none() && hz > 0 {
                passband = Some(hz);
            }
        } else if mode.is_none() {
            mode = Some(l.to_string());
        }
    }
    (mode, passband)
}

/// A handle to the rig's keying + CAT tuning.
///
/// CAT control (freq/mode/split/RIT/power/morse) and PTT keying are SEPARATE concerns.
/// The `control` channel is present whenever a CAT rig is configured — independent of
/// how PTT is keyed — so a rig keyed by VOX or a serial line still receives freq/mode
/// commands (the WSJT-X model). `control == None` means no CAT (every CAT verb is a
/// quiet no-op); PTT then keys via [`PttMode`].
pub struct Rig {
    /// CAT control channel — rigctld `host:port` (e.g. `127.0.0.1:4532`). `Some` =
    /// a CAT rig is configured; drives all freq/mode/CAT verbs AND `PttMode::Cat`.
    control: Option<String>,
    /// Every mode write sent to the radio ([`Self::set_mode`]), counted, so the radio loop's
    /// DATA-word judgement (`RadioLoop::judge_data_word`) judges only the reads after a mode write
    /// of Nexus's own.
    pub(crate) mode_writes: u64,
    /// Lazily-opened TCP connection to `control`.
    stream: Option<TcpStream>,
    /// How PTT is keyed (independent of `control`).
    ptt_mode: PttMode,
    /// Lazily-opened serial port for [`PttMode::Serial`] (feature `serial`).
    #[cfg(feature = "serial")]
    serial: Option<crate::control_line::SharedControlLines>,
    /// Last PTT state we commanded (also lets callers/tests observe keying).
    pub keyed: bool,
    /// [`Self::keyed`] is a guess: the loop took a radio it held no key on for keyed, to unkey it
    /// ([`Self::guess_keyed`]). ⛔ Only an unkey nobody has a key for is one: every key Nexus sends,
    /// of any kind and on any line, goes through [`Self::key`], which ends the guess there, so its
    /// unkey is owed until the radio takes it, refused or not.
    unkey_is_a_guess: bool,
    /// Split Operation (Rig) turned split on through this connection (or sent it and got no answer,
    /// so the radio may have) and nobody has turned it off since: the next over writes only its TX
    /// dial and mode, as WSJT-X holds split between overs. Set by [`Self::hold_split_on`], cleared
    /// by the radio loop when it lets go of the split.
    pub(crate) tx_split_held: bool,
    /// Nexus let go of its Rig split through this connection and the radio did not take it (the
    /// `S 0`, or the write putting the radio's own split back, refused or unanswered): the radio
    /// may still transmit from VFO B on Nexus's last TX dial. While set no slot over keys
    /// (`slot::apply_tx_dial_shift`), the radio loop sends the release again at quiet points, and
    /// the radio's split is never read as the operator's own.
    pub(crate) split_release_pending: bool,
    /// A slot over's Split Operation = Rig writes were refused (or not answered, or late) at its
    /// key, so it keyed nothing and TX halted: the radio loop lets go of the split at its next quiet
    /// point, as after any over, though TX turned off alone no longer lets go of it.
    pub(crate) split_refused_at_key: bool,
    /// The TX dial and TX mode the radio last confirmed (`RPRT 0`) for Nexus's held Rig split on this
    /// connection, so an over whose split writes change nothing sends none of them. Forgotten by
    /// anything that may have moved VFO B or the dial: a new or dropped connection
    /// ([`Self::drop_connection`]), any dial or control write, a mode write other than one of the
    /// confirmed TX mode that the radio took, a raw write, a dial read that differs, and every
    /// refused or late split write.
    pub(crate) split_confirmed: Option<SplitConfirmed>,
    /// The radio's CW playback stops to send once more, and when ([`Self::stop_cw_again`]).
    cw_stop_again: Option<(std::time::Instant, &'static [&'static str])>,
    /// The engine's stops, for the last look before a key ([`Self::set_stop_tx`]).
    stop_tx: Option<tempo_app::engine::StopTx>,
    /// How a stop ends this rig's wait for a radio that does not answer.
    stop_wait: StopWait,
    /// The radio's split is settled OFF through this connection: Nexus's own split release was
    /// taken or read off, or a link with no split to turn off said so, or, for Split Operation
    /// Fake It on the digital screens, its split read said off or could not be read at all
    /// ([`Self::fake_it_read_split`]). Forgotten by a new or dropped connection, any split,
    /// TX-dial or TX-mode write (`S`, `I`, `X`) and any raw write (never a raw read), which are what
    /// can put the radio in split; the radio loop forgets it too on entering the digital screens
    /// and at a change of band. A dial, mode or level write keeps it: none of those turns split on.
    pub(crate) split_off_confirmed: bool,
    /// This connection did not answer a split read (an `RPRT` code, or no answer in time) while
    /// the split was last seen off, taken as off: Fake It does not ask it again, as WSJT-X's poll
    /// stops asking a rig that cannot report split (`split_query_works_ = false`,
    /// `Transceiver/HamlibTransceiver.cpp:1152-1159`) until it reopens it (`:651`). Forgotten when
    /// the connection is dropped by anything but that read ([`Self::drop_connection`],
    /// [`Self::fake_it_read_split`]): the split is then asked again, which only ever refuses more.
    ///
    /// ⛔ IT NEVER KEYS WHILE A SPLIT SEEN ON IS STORED ([`crate::fake_it_split::FakeItSplit`]): it
    /// is set only with the split last seen off, and every Fake It key gate asks the stored ON
    /// before it asks this connection anything.
    pub(crate) split_unreadable: bool,
    /// True when the CAT link is a NETWORK transport (rigctld → SmartSDR / remote radio), where a
    /// reply can legitimately take seconds. Serial rigs answer in milliseconds, so a serial link
    /// uses a much shorter per-command deadline — a stalled serial read then can't hold the radio
    /// loop (and the fast dial poll) for 2.5 s. Default false (serial / local).
    slow_transport: bool,
    /// True when this link's daemon may hold a dial or split write before it answers
    /// ([`Self::set_writes_held`]): those then wait [`SLOW_LINK_DEADLINE_MS`].
    writes_held: bool,
    /// True when the CAT link reaches the radio over the network (a NET rigctl chain, a Flex): a
    /// key-down that waits for the link ([`Self::key_awaiting_answer`]) waits
    /// [`NETWORK_KEY_DEADLINE_MS`] for its answer instead of [`PTT_DEADLINE_MS`].
    network_chain: bool,
    /// True when this link's daemon sends an unanswered unkey once more before it answers
    /// ([`Self::set_unkey_retried`]): a release then waits [`RETRIED_RELEASE_DEADLINE_MS`].
    unkey_retried: bool,
    /// The CI-V daemon's word for "the selection may stand on Sub" and "a key is held"
    /// ([`Self::set_tx_gate`]). `None` = a link with no such state (every daemon but Nexus's own
    /// CI-V one).
    tx_gate: Option<std::sync::Arc<crate::civ::broker::TxGate>>,
    /// The S-meter reader beside this rig's own connection ([`Self::set_smeter_gate`]).
    smeter_gate: Option<std::sync::Arc<crate::smeter_reader::Gate>>,
    /// The radio left the last command unanswered, and has answered none sent since
    /// ([`Self::silent_for_a_key`]).
    silent: bool,
    /// When it was last asked for its dial for a waiting key.
    asked_for_a_key: Option<std::time::Instant>,
    /// Tests: nothing heard ends the silence.
    #[cfg(test)]
    test_silent: bool,
    /// Tests: done once, as the radio is asked again ahead of a key ([`Self::still_silent`]).
    #[cfg(test)]
    pub(crate) asked_again_for_test: Option<Box<dyn FnOnce() + Send>>,
    /// The word this rig took its key claim on (`TxGate::RIG_KEY`), while it holds it, whatever
    /// line keys the radio: a release lets go of only a claim this rig made, and a reconnect of
    /// its connection keeps it.
    line_claim: Option<std::sync::Arc<crate::civ::broker::TxGate>>,
    /// When a release last waited [`RETRIED_RELEASE_DEADLINE_MS`] ([`Self::unkey_deciding_halt`]).
    last_long_release: Option<std::time::Instant>,
    /// When a release last went out on a CAT line ([`Self::released_within`]).
    last_release: Option<std::time::Instant>,
    /// Why the last release was not confirmed, `None` once one is ([`Self::last_unkey_error`]).
    /// Read only, for the words: nothing decides on it.
    last_unkey_error: Option<String>,
    /// The last release went out on a line that keys the radio and was answered
    /// ([`Self::last_release_confirmed`]). Read only: what the unkey warning may clear on.
    last_release_confirmed: bool,
    /// Answers still owed on `stream` by ordered lines (a key, a release, a stop) whose deadline
    /// passed with the line sent ([`Self::command_lines`]): one terminator each
    /// ([`ends_an_answer`]). Zero whenever `stream` is `None`.
    owed_replies: usize,
    /// Since when `stream` has owed answers without a break, for [`OWED_ANSWER_BOUND`].
    owed_since: Option<std::time::Instant>,
    /// Whether the last key line written on `stream` was a key-DOWN: its release is not queued
    /// behind it yet, so the connection must not be given up ([`OWED_ANSWER_BOUND`]).
    owed_key_down: bool,
    /// Whether the last line owed on `stream` is a release with no key written after it: its late
    /// `RPRT 0`, when read, unkeys ([`Self::owed_release_settled`]).
    owed_release: bool,
    /// The key-downs among the owed answers ([`OwedKey`]), oldest first, so the moment each one's
    /// answer is read is known ([`Self::late_key`]). Empty whenever `stream` is `None`.
    owed_keys: std::collections::VecDeque<OwedKey>,
    /// A key-down the caller had given up on ([`Self::give_up_owed_keys`]) whose answer came in
    /// after all ([`Self::take_late_key`]). `None` until one does.
    late_key: Option<LateKey>,
    /// The bytes read so far toward the next owed answer, when a read ended inside one. Empty
    /// whenever `stream` is `None`.
    owed_buf: Vec<u8>,
    /// Whether a key-down whose answer is owed was given up on, or left owed on a connection that
    /// was dropped, since [`Self::take_key_watch`] last said so: its key may reach the radio after
    /// its release, which nothing on this connection would then report.
    key_watch: bool,
    /// A key-down was answered "timed out", or so late that rigctld may have sent it more than once
    /// ([`KEY_MAY_REPEAT_AFTER`]), since [`Self::take_key_echo`] last said so: a copy of it may
    /// reach the radio after its release.
    key_echo: bool,
    /// A key-down went out over CAT since [`Self::take_key_sent`] last said so.
    key_sent: bool,
    /// [`OWED_ANSWER_BOUND`]; a field so a test can shorten it.
    owed_bound: Duration,
    /// Until when rigctld holds the line for a question the radio left unanswered ([`Self::ask_raw`]).
    held_until: Option<std::time::Instant>,
    /// How long the CAT exchanges have taken since [`Self::take_waited`] last said. Read to word why
    /// an over ended, and for nothing else.
    waited: Duration,
    /// How many times the connection has been dropped ([`Self::drop_connection`]), so an over can
    /// tell its split writes went out on the connection it took [`Self::split_confirmed`] from.
    connection_drops: u64,
    /// How many `S` (split) lines this rig has been sent. On an Icom behind Hamlib each one also
    /// selects VFO A (`icom_set_split_vfo` switches to the receive VFO first, `07 00`), which the
    /// radio loop has to know to keep its A/B indicator true ([`Self::split_writes`]).
    split_writes: u64,
    /// …and how many of them [`Self::takes_new_split_writes`] has told of.
    split_writes_seen: u64,
    /// The (verb, token) pairs never sent on this link, because the radio's Hamlib driver turns
    /// them into a different command than the radio's own manual defines — see
    /// [`crate::rigmodels::hamlib_never_send`]. Empty by default.
    never_send: &'static [(HamlibVerb, &'static str)],
    /// The Hamlib model number of the radio on this link (`0` = none named), for a mode write's
    /// width ([`tuning::hamlib_mode_width`]) and the FTX-1's AGC codes
    /// ([`crate::rigmodels::hamlib_agc_to_wire`]). Set where the link is opened.
    hamlib_model: u32,
    /// The connection last asked which radio answers on it ([`Self::know_the_radio`]), by its number
    /// ([`Self::connection_drops`]). `u64::MAX`: none yet, ask each new one, as for a rigctld on this
    /// computer, started by Nexus or shared (not shared for an SDR program's profile). `None`: this
    /// link is never asked.
    pub(crate) radio_asked: Option<u64>,
    /// Whether this radio's repeater tone is switched by `U TONE`, apart from its frequency
    /// ([`Self::learn_tone_switch`]). `None` = not known yet.
    tone_switch: Option<bool>,
    /// …and its tone squelch as well
    /// ([`crate::baud_ladder::tone_squelch_switched_apart`]); learned with `tone_switch`.
    tone_squelch_switch: bool,
    /// A shared rigctld was asked that once and did not answer.
    tone_switch_unanswered: bool,
    /// This radio switches its tone off when its frequency is written
    /// ([`crate::baud_ladder::tone_dropped_by_dial`]); learned with `tone_switch`.
    tone_drops: bool,
    /// Nexus's last repeater push switched the tone on, by `U TONE 1`.
    tone_on: bool,
    /// …and a dial written since has switched it off again ([`Self::tone_dropped`]).
    tone_dropped: bool,
    /// What the radio holds of a repeater ([`Self::held_repeater`]).
    held: HeldRepeater,
    /// The CI-V address the operator set for the radio on this link; `None` = the model's own.
    civ_addr: Option<u8>,
    /// Whether the radio has CI-V command 25, once it has said, and how often it was asked
    /// ([`Self::reads_the_other_receiver_still`]).
    command_25: Option<bool>,
    command_25_asked: u8,
    /// …and this link gives the question back ahead of the answer.
    command_25_echoed: bool,
    /// This link reads the speech compressor's level as Icom's `14 0E` byte over 255, one of
    /// eleven steps (#633; [`crate::civ::commands::comp_level_from_read`]), so every `l COMP` it
    /// reads is turned into the step there ([`Self::level_as_read`]). Set where the link is opened.
    comp_level_in_civ_steps: bool,
    /// The CI-V address the radio's DATA flag is sent to raw ([`Self::set_civ_data_flag`]), and how
    /// many times in a row it was not taken ([`Self::write_data_flag`]).
    civ_data_flag: Option<u8>,
    civ_data_missed: u8,
    /// The questions this radio answers itself ([`Self::says_tx_hz`]).
    word: radio_word::RadioWord,
    #[cfg(test)]
    before_remote_write: Option<Box<dyn FnOnce() + Send>>,
    /// A test's own reply deadline (ms) in place of the transport's 700 ms / 2.5 s, for a scene
    /// whose commands must take seconds and still be answered inside it. PTT keeps its own.
    #[cfg(test)]
    pub(crate) test_reply_deadline_ms: Option<u64>,
    /// A test's way to land the [`OWED_ANSWER_BOUND`] in the moment between
    /// [`Self::take_split_confirmed`]'s own look at it and the over's first split write.
    #[cfg(test)]
    pub(crate) test_debt_lapses_after_split_take: bool,
    /// A test's radio that confirms split off on every connection ([`Self::rigctld_split_off`]).
    #[cfg(test)]
    pub(crate) test_split_off_on_connect: bool,
}

/// ⛔ A STOP NEVER WAITS FOR A RADIO THAT DOES NOT ANSWER. The radio loop asks the radio things
/// during an over (its meters, its dial), and the same thread cuts the sound, drops a keying line
/// and sends the unkey. A radio that had gone held every one of them for the question's whole
/// deadline, and for the next question's after it, with the queued sound still playing and the line
/// still up.
///
/// So while an over may be on the air, a question that has had no answer for
/// [`STOP_WAITS_AT_MOST`] ends its wait once a stop has come ([`tempo_app::engine::StopTx::ends`]),
/// and no other question is sent until the loop has carried that stop out
/// ([`Rig::stops_carried_out`]). The question ends as at its own deadline, only sooner: its
/// connection is given up, and the unkey goes out at once on a new one. Not where the radio's last
/// answer was slow too: rigctld asks a radio its frequency for each new connection before it takes
/// a line, one more slow answer ahead of the unkey. There the connection stays, the answer is owed
/// as a late key's is ([`Rig::command_lines`]), and the unkey goes out right behind the question.
/// Only once: an unkey not answered there gives that connection up, and so does the next question
/// that waits its whole time for the owed answer. And not on a link that is asked nothing while it
/// owes an answer ([`Rig::set_unkey_retried`]).
///
/// Never ended: a key, an unkey, or the stop of the radio's own keyer. Nor is any wait shortened
/// with no stop to carry out, and a radio that answers sooner than that sees no difference.
#[derive(Default)]
struct StopWait {
    /// An over may be on the air.
    on_air: bool,
    /// The ends of an over the loop has carried out…
    carried: u64,
    /// …and those the engine had acted on as this pass began.
    this_pass: u64,
    /// A question's wait has been ended for a stop not carried out yet.
    cut: bool,
    /// Until when that question would have waited: its radio may be only slow, so the unkey after
    /// it waits that much longer for its own answer ([`Rig::command_lines`]).
    would_have_waited: Option<std::time::Instant>,
    /// How long the radio's last answer took: a radio slow at every one is not gone.
    answered_in: Duration,
    /// So the connection of a cut question was kept, its answer owed, and no key written since.
    kept: bool,
}

/// How long a question goes on waiting for the radio with a stop to carry out ([`StopWait`]).
const STOP_WAITS_AT_MOST: Duration = Duration::from_millis(250);
/// How often a wait looks for a stop.
const STOP_LOOK: Duration = Duration::from_millis(20);

/// A stop to look for from inside a wait ([`Rig::stop_watch`]).
struct StopWatch {
    stop: tempo_app::engine::StopTx,
    carried: u64,
}

impl StopWatch {
    fn stop_came(&self) -> bool {
        self.stop.ends() != self.carried
    }
}

/// How long one read of a wait may take: `ms`, or no longer than between two looks for a stop.
fn read_slice(watch: Option<&StopWatch>, ms: u64) -> Duration {
    let ms = Duration::from_millis(ms);
    watch.map_or(ms, |_| ms.min(STOP_LOOK))
}

/// The error of a question a stop did not wait for: no answer in time, sooner.
fn stop_goes_first() -> std::io::Error {
    std::io::Error::new(
        std::io::ErrorKind::TimedOut,
        NoAnswerInTime {
            words: "the radio had not answered, and a stop goes first".into(),
            hamlib: false,
        },
    )
}

/// The owed answers one command reads ([`Rig::command_lines`]): how many are still owed, the bytes
/// read toward the next one, and each whole one read, oldest first.
#[derive(Default)]
struct OwedRead {
    count: usize,
    pending: Vec<u8>,
    answers: Vec<Vec<u8>>,
}

/// A key given up on whose answer came in after all ([`Rig::take_late_key`]).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LateKey {
    /// How long after it was sent its answer came.
    pub after: Duration,
    /// Whether the answer accepted the key (`RPRT 0`): the radio keyed late. A refusal, or
    /// Hamlib's own "the rig did not answer", says nothing of the kind, and is not said as one.
    pub accepted: bool,
    /// Whether a later key was confirmed after it on the same connection (a second Tune that
    /// keyed): the radio is keyed now because of that key, and nothing late is worth saying.
    pub superseded: bool,
}

/// A key-down whose answer is owed ([`Rig::owed_keys`]).
#[derive(Clone, Copy, Debug)]
struct OwedKey {
    /// How many owed answers come before this one's.
    ahead: usize,
    /// When the key line was written.
    sent: std::time::Instant,
    /// Whether the caller has given up on it ([`Rig::give_up_owed_keys`]).
    given_up: bool,
}

/// What [`Rig::split_confirmed`] holds: the RX dial the radio was on when it confirmed, and the
/// TX dial (`I`) and TX mode (`X`) it confirmed there; `None` for one not confirmed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct SplitConfirmed {
    pub rx_dial: u64,
    pub tx_hz: Option<u64>,
    pub tx_mode: Option<String>,
}

/// What a rigctld line asks: read or write a LEVEL, read or write a FUNC. The short and long
/// spellings (`l` and `\get_level`, …) are one verb.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HamlibVerb {
    GetLevel,
    SetLevel,
    GetFunc,
    SetFunc,
}

impl HamlibVerb {
    /// The verb and the token a command line carries, or `None` for any other line.
    pub fn of_line(line: &str) -> Option<(HamlibVerb, &str)> {
        let mut words = line.split_whitespace();
        let verb = match words.next()? {
            "l" | "\\get_level" => Self::GetLevel,
            "L" | "\\set_level" => Self::SetLevel,
            "u" | "\\get_func" => Self::GetFunc,
            "U" | "\\set_func" => Self::SetFunc,
            _ => return None,
        };
        Some((verb, words.next()?))
    }
}

/// Does this read error mean "nothing was read, try again" rather than "the stream is broken"?
///
/// `WouldBlock`/`TimedOut` are the per-read window expiring. **`Interrupted` is EINTR**: the
/// syscall was cut short by a signal before it waited at all, which says nothing whatever about
/// the peer. Treating it as a hard error surfaced as a spurious CAT failure — and it is not
/// theoretical, it took CI's own `slow_fragmented_reply_still_reads_whole_line` down on a loaded
/// runner (2026-08-21), which is the same thing that would happen to an operator whose machine
/// is busy mid-QSO. `std::io::Read::read` does not retry EINTR for you; `read_exact` does, which
/// is why this only bites the hand-rolled loops.
fn read_should_retry(kind: std::io::ErrorKind) -> bool {
    matches!(
        kind,
        std::io::ErrorKind::WouldBlock
            | std::io::ErrorKind::TimedOut
            | std::io::ErrorKind::Interrupted
    )
}

/// What a command's `TimedOut` error carries when its deadline passed before a whole reply came
/// back, in the error's own words. The line went out, so the radio may be acting on it right now
/// and answer late: no answer in time, which is not a refusal ([`no_answer_in_time`]). A PTT line
/// that rigctld answered with Hamlib's own "the rig did not answer" carries it too ([`ptt_reply`]),
/// marked as Hamlib's answer ([`deadline_passed`] tells the two apart).
#[derive(Debug)]
struct NoAnswerInTime {
    words: String,
    /// rigctld's answer: Hamlib's own "the rig did not answer", not Nexus's deadline passing.
    hamlib: bool,
}

impl std::fmt::Display for NoAnswerInTime {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.words)
    }
}

impl std::error::Error for NoAnswerInTime {}

/// Whether `e` is a command's deadline passing with its line sent and no whole reply back, or a PTT
/// line Hamlib could not get the radio to answer (`NoAnswerInTime`), rather than an answer that
/// said no or any other failure. For a key it is the difference between a radio that may be keying
/// and one that is not: a slow radio behind rigctld (a Xiegu, a vintage Kenwood, any rig at 19200
/// baud or less) keys, and answers after `PTT_DEADLINE_MS`, or after Hamlib's own timeout.
pub fn no_answer_in_time(e: &std::io::Error) -> bool {
    e.get_ref()
        .is_some_and(|inner| inner.is::<NoAnswerInTime>())
}

/// The refusal of a key Stop TX or TX Off overtook, on every road.
pub(crate) const STOPPED: &str = "not keying: Stop TX was pressed";

/// The refusal of a key for a radio that is no longer the one in use, on every road.
pub(crate) const RADIO_LEFT: &str = "not keying: another radio is in use now";

/// The refusal of a key once the process is ending without its quit ([`DYING`]).
const CLOSING: &str = "not keying: Nexus is closing";

/// A key of Nexus's may be out: up before a key goes, down once the radio has taken the unkey. What
/// a dying process waits on (`crate::dying`). It may stay up longer than the key (an unkey answered
/// late), which costs that process the radio loop's answer, a few hundredths of a second.
pub(crate) static KEY_OUT: AtomicBool = AtomicBool::new(false);

/// The process is ending without its quit (`crate::dying`): nothing more is keyed. A key raises
/// [`KEY_OUT`] before it looks here, and the dying thread raises this before it looks there, so
/// a key either is refused or is waited for.
pub(crate) static DYING: AtomicBool = AtomicBool::new(false);

/// How long after a CW stop the second one goes out ([`Rig::stop_cw_again`]).
const CW_STOP_AGAIN: std::time::Duration = std::time::Duration::from_millis(250);

/// What a set's error carries when rigctld answered `RPRT -1` (Hamlib's EINVAL), in the error's own
/// words.
#[derive(Debug)]
struct InvalidArgument(String);

impl std::fmt::Display for InvalidArgument {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for InvalidArgument {}

/// Whether `e`, from [`Rig::send_morse`] on a Hamlib rigctld, is the `RPRT -1` Hamlib answers before
/// it hands the word to the radio's keyer, most often because it reads the radio as not in CW: the
/// word never left (`rig_send_morse`, Hamlib 4.7.1). ⛔ Not so of Nexus's own daemons, which answer
/// `RPRT -1` for a lost acknowledgment too: there the word may be on the air.
pub fn morse_refused_unsent(e: &std::io::Error) -> bool {
    e.get_ref()
        .is_some_and(|inner| inner.is::<InvalidArgument>())
}

/// Why Hamlib refused a CW word ([`Rig::why_morse_refused`]).
#[derive(Debug, PartialEq, Eq)]
pub enum MorseRefusal {
    /// Hamlib reads one question's answer as another's, until it is started again.
    OutOfStep,
    /// The radio is in this mode, not in CW.
    NotInCw(String),
    Unknown,
}

/// The error of a key Stop TX, TX Off or a change of radio overtook ([`Rig::set_stop_tx`]), with
/// which: refused before any line moved.
#[derive(Debug)]
struct StopOvertook(&'static str);

impl std::fmt::Display for StopOvertook {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}

impl std::error::Error for StopOvertook {}

/// Whether `e` is Nexus's own deadline passing with the line sent and no whole reply back: of the
/// two cases [`no_answer_in_time`] counts, the one that is not rigctld's answer. WSJT-X sets no
/// deadline of its own on a key and waits for Hamlib's answer, so a slot over (FT8, FT4, JS8 and
/// the other timed-slot modes) still goes out on this one, while Hamlib's own "the rig did not
/// answer" is a Hamlib error, which WSJT-X halts on (`crate::slot::slot_key_failure`).
pub fn deadline_passed(e: &std::io::Error) -> bool {
    e.get_ref()
        .and_then(|inner| inner.downcast_ref::<NoAnswerInTime>())
        .is_some_and(|mark| !mark.hamlib)
}

/// What a key's error carries when nothing was sent, because the radio had not answered the command
/// before it ([`Rig::silent_for_a_key`]).
#[derive(Debug)]
pub(crate) struct RadioSilent;

impl std::fmt::Display for RadioSilent {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("the radio has not answered the last command, so no key was sent")
    }
}

impl std::error::Error for RadioSilent {}

/// Whether a key was kept back from a radio that had stopped answering: nothing was sent.
#[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
pub(crate) fn kept_from_a_silent_radio(e: &std::io::Error) -> bool {
    e.get_ref().is_some_and(|inner| inner.is::<RadioSilent>())
}

/// What a PTT line's error carries when rigctld ANSWERED it with a refusal (`RPRT <code>`, any code
/// but a link fault): the rig, or Hamlib, said no, in the error's own words. The only failed key a
/// CAT link can report as one that left the transmitter unkeyed ([`Rig::key_definitely_refused`]):
/// every other failure (no answer in time, a lost connection, a reply that is no `RPRT` at all)
/// leaves it unknown whether the radio keyed.
#[derive(Debug)]
struct KeyRefused {
    words: String,
    code: i32,
}

impl std::fmt::Display for KeyRefused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.words)
    }
}

impl std::error::Error for KeyRefused {}

/// What a key-down refused by [`Rig`] itself carries while the radio's selection may stand on its
/// Sub band ([`Rig::set_tx_gate`]): nothing was sent on any line.
#[derive(Debug)]
struct SubSelectionStranded;

impl std::fmt::Display for SubSelectionStranded {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(
            "not keyed: the radio may still be on its Sub band after a Sub read, and Main is not \
             back yet",
        )
    }
}

impl std::error::Error for SubSelectionStranded {}

/// Whether `e` is a key-down [`Rig`] refused, nothing sent, while the selection may stand on Sub.
pub fn refused_for_a_stranded_selection(e: &std::io::Error) -> bool {
    e.get_ref()
        .is_some_and(|inner| inner.is::<SubSelectionStranded>())
}

/// The `RPRT` code rigctld refused a PTT line with, if `e` is that refusal ([`KeyRefused`]).
pub fn key_refusal_code(e: &std::io::Error) -> Option<i32> {
    e.get_ref()
        .and_then(|inner| inner.downcast_ref::<KeyRefused>())
        .map(|refused| refused.code)
}

/// Whether a Hamlib refusal code says, by Hamlib's own definition, that the command was rejected
/// WITHOUT being carried out, so a key answered with it keyed nothing. From Hamlib 4.6.5 `rig.h`
/// (`enum rig_errcode_e`): Hamlib's own "soft" errors (`RIG_IS_SOFT_ERRCODE`, "caused by invalid
/// parameters and software/hardware features") except ETRUNC, and the two that say the port or
/// its configuration could not be used at all:
///
/// - -1 EINVAL "invalid parameter", -4 ENIMPL "function not implemented", -9 ERJCTED "Command
///   rejected by the rig", -11 ENAVAIL "Function not available", -12 ENTARGET "VFO not
///   targetable", -16 EVFO "Invalid VFO", -17 EDOM "Argument out of domain of func",
///   -18 EDEPRECATED "Function deprecated", -19 ESECURITY "Security error", -20 EPOWER "Rig not
///   powered on";
/// - -2 ECONF "invalid configuration (serial,..)", -22 EACCESS "Access denied -- e.g. port
///   already in use".
///
/// ⛔ Every other code leaves it unknown whether the radio keyed: -3 ENOMEM, -7 EINTERNAL,
/// -8 EPROTO "Protocol error", -10 ETRUNC "Command performed, but arg truncated", -15 EARG,
/// -21 ELIMIT, the link faults ([`rprt_is_link_fault`]) and any code Hamlib does not name.
fn rprt_keyed_nothing(code: i32) -> bool {
    matches!(code, -1 | -2 | -4 | -9 | -11 | -12 | -20..=-16 | -22)
}

/// Hamlib's own words for one of its error codes (`rigerror`, Hamlib 4.x `rig.c`), for a refusal
/// the operator is shown. `None` for a code Hamlib has no words for.
pub fn hamlib_error_words(code: i32) -> Option<&'static str> {
    Some(match code {
        -1 => "Invalid parameter",
        -2 => "Invalid configuration",
        -3 => "Memory shortage",
        -4 => "Feature not implemented",
        -5 => "Communication timed out",
        -6 => "IO error",
        -7 => "Internal Hamlib error",
        -8 => "Protocol error",
        -9 => "Command rejected by the rig",
        -10 => "Command performed, but arg truncated, result not guaranteed",
        -11 => "Feature not available",
        -12 => "Target VFO unaccessible",
        -13 => "Communication bus error",
        -14 => "Communication bus collision",
        -15 => "NULL RIG handle or invalid pointer parameter",
        -16 => "Invalid VFO",
        -17 => "Argument out of domain of func",
        -18 => "Function deprecated",
        -19 => "Security error password not provided or crypto failure",
        -20 => "Rig is not powered on",
        -21 => "Limit exceeded",
        -22 => "Access denied",
        _ => return None,
    })
}

/// What rigctld's answer to a PTT line (`T 1`, `T 3`, `T 0`) says. `RPRT 0`, or an empty reply, is
/// done. Any other code is the rig, or Hamlib, refusing it, except Hamlib's own "the rig did not
/// answer" ([`rprt_is_link_fault`]): rigctld sent the line on and heard nothing back, so the radio
/// may be acting on it, as when the PTT deadline passes. That is no answer in time
/// ([`no_answer_in_time`]), and `TimedOut`, as [`rprt_error`] makes it for every other command;
/// for a key, the radio loop plays the over with its warning. Both keep a PTT error's words.
fn ptt_reply(reply: &str) -> std::io::Result<()> {
    if reply_ok(reply) || reply.is_empty() {
        return Ok(());
    }
    let words = format!("rigctld PTT error: {reply:?}");
    Err(match rprt_code(reply) {
        Some(code) if rprt_is_link_fault(code) => std::io::Error::new(
            std::io::ErrorKind::TimedOut,
            NoAnswerInTime {
                words,
                hamlib: true,
            },
        ),
        Some(code) => std::io::Error::other(KeyRefused { words, code }),
        // A reply that is no `RPRT` line: not a refusal anyone can be sure of.
        None => std::io::Error::other(words),
    })
}

impl Rig {
    /// General constructor: an optional CAT control channel + a PTT method. This is
    /// the seam that decouples control from keying — pass `Some(addr)` for a CAT rig
    /// regardless of whether `ptt_mode` is `Cat`, `Vox`, or `Serial`.
    pub fn with_control(control: Option<String>, ptt_mode: PttMode) -> Self {
        Self {
            control,
            mode_writes: 0,
            stream: None,
            ptt_mode,
            #[cfg(feature = "serial")]
            serial: None,
            keyed: false,
            tx_split_held: false,
            split_release_pending: false,
            split_refused_at_key: false,
            split_confirmed: None,
            cw_stop_again: None,
            stop_tx: None,
            stop_wait: StopWait::default(),
            split_off_confirmed: false,
            split_unreadable: false,
            slow_transport: false,
            writes_held: false,
            network_chain: false,
            unkey_retried: false,
            tx_gate: None,
            smeter_gate: None,
            silent: false,
            asked_for_a_key: None,
            #[cfg(test)]
            test_silent: false,
            #[cfg(test)]
            asked_again_for_test: None,
            line_claim: None,
            last_long_release: None,
            last_release: None,
            last_unkey_error: None,
            last_release_confirmed: false,
            owed_replies: 0,
            owed_since: None,
            owed_key_down: false,
            owed_release: false,
            owed_keys: std::collections::VecDeque::new(),
            late_key: None,
            owed_buf: Vec::new(),
            key_watch: false,
            key_echo: false,
            key_sent: false,
            unkey_is_a_guess: false,
            owed_bound: OWED_ANSWER_BOUND,
            held_until: None,
            waited: Duration::ZERO,
            connection_drops: 0,
            split_writes: 0,
            split_writes_seen: 0,
            never_send: &[],
            hamlib_model: 0,
            radio_asked: None,
            tone_switch: None,
            tone_squelch_switch: false,
            tone_switch_unanswered: false,
            tone_drops: false,
            tone_on: false,
            tone_dropped: false,
            held: HeldRepeater::default(),
            civ_addr: None,
            command_25: None,
            command_25_asked: 0,
            command_25_echoed: false,
            comp_level_in_civ_steps: false,
            civ_data_flag: None,
            word: Default::default(),
            civ_data_missed: 0,
            #[cfg(test)]
            before_remote_write: None,
            #[cfg(test)]
            test_reply_deadline_ms: None,
            #[cfg(test)]
            test_debt_lapses_after_split_take: false,
            #[cfg(test)]
            test_split_off_on_connect: false,
        }
    }

    /// Mark this CAT link as a slow NETWORK transport (a longer per-command deadline). Call after
    /// constructing a `Rig` for a network-CAT rig (e.g. a Flex reached over TCP) so a legitimately
    /// slow reply isn't cut off; leave default (false) for serial rigs so a stalled read is bounded.
    pub fn set_slow_transport(&mut self, slow: bool) {
        self.slow_transport = slow;
    }
    /// Mark this link's daemon as one that may hold a dial, a split or a split dial write before it
    /// answers: Nexus's OmniRig client, which waits for OmniRig to have read the radio's last change
    /// ([`crate::omnirig`]). Only those writes get the long deadline; every read, every meter and
    /// the PTT keep theirs.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the CAT open (service.rs, device)
    pub(crate) fn set_writes_held(&mut self, held: bool) {
        self.writes_held = held;
    }
    /// Whether this link was marked a slow transport ([`Self::set_slow_transport`]).
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn slow_transport(&self) -> bool {
        self.slow_transport
    }
    /// Mark this CAT link as reaching the radio over the network, so a key-down that waits for
    /// the link ([`Self::key_awaiting_answer`]) waits [`NETWORK_KEY_DEADLINE_MS`] for its answer.
    /// A release is not moved by this ([`Self::set_unkey_retried`] is what moves it).
    pub fn set_network_chain(&mut self, network: bool) {
        self.network_chain = network;
    }
    /// Mark this CAT link's daemon as one that sends an unanswered unkey once more before it
    /// answers (Nexus's CI-V daemon on a virtual port), so a release that decides a halt
    /// ([`Self::unkey_deciding_halt`]) waits [`RETRIED_RELEASE_DEADLINE_MS`] for its answer: long
    /// enough to hear that daemon's own "no answer" after both tries. Every other release, and
    /// every other link's, keeps [`PTT_DEADLINE_MS`].
    pub fn set_unkey_retried(&mut self, retried: bool) {
        self.unkey_retried = retried;
    }
    /// Whether this link's daemon retries an unanswered unkey ([`Self::set_unkey_retried`]).
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn unkey_retried(&self) -> bool {
        self.unkey_retried
    }
    /// Hand this rig the CI-V daemon's key-and-window word (`CivDaemon::tx_gate`), or `None` for
    /// any other link. Set wherever a keying `Rig` is put on a daemon, beside
    /// [`Self::set_unkey_retried`].
    ///
    /// ⛔ WHILE THE SELECTION MAY STAND ON SUB, EVERY KEY-DOWN IS REFUSED, WHATEVER KEYS THE RADIO.
    /// The daemon refuses its own `T 1`, but a serial RTS/DTR line and VOX key without it, and on
    /// an IC-9700 with its Sub band selected that carrier is not on the band the licence check
    /// judged. Every key this rig makes, on any line, claims the word in the same step it is
    /// checked, so no Sub window opens while it is held. The claim is this rig's, not its
    /// connection's: a CAT key is also counted on the daemon connection that carries it, but that
    /// connection can drop mid-over (the daemon then skips its fail-safe unkey, as Nexus is still
    /// transmitting), and the rig's claim keeps Sub windows off the carrier until the rig's own
    /// unkey is confirmed. A release is never refused.
    pub fn set_tx_gate(&mut self, gate: Option<std::sync::Arc<crate::civ::broker::TxGate>>) {
        self.tx_gate = gate;
    }
    /// The S-meter reader on this radio's rigctld (`crate::smeter_reader`). Every command of this
    /// rig's that keys, unkeys or stops a transmission closes its gate first, on whatever line it
    /// goes out, so no more than the one read already on the wire is ever in front of it.
    pub fn set_smeter_gate(&mut self, gate: Option<std::sync::Arc<crate::smeter_reader::Gate>>) {
        self.smeter_gate = gate;
    }
    fn hold_smeter_reader(&self) {
        if let Some(gate) = &self.smeter_gate {
            gate.close();
        }
    }
    /// Whether the radio's selection may stand on Sub right now ([`Self::set_tx_gate`]): a
    /// key-down is then refused with nothing sent.
    pub fn selection_stranded(&self) -> bool {
        self.tx_gate.as_ref().is_some_and(|g| g.stranded())
    }
    /// Whether a release went out on this CAT line less than `within` ago: the radio loop's idle
    /// self-heal sends none sooner than [`RETRIED_RELEASE_DEADLINE_MS`] after another on a link whose
    /// daemon retries an unanswered unkey, as that daemon is still at work on the last one.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn released_within(&self, within: Duration) -> bool {
        self.last_release.is_some_and(|at| at.elapsed() < within)
    }
    /// Why the last release was not confirmed (the radio's refusal, or no answer in time), `None`
    /// once one is: so the radio loop can say why an unkey is still owed on a tick that sent none.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn last_unkey_error(&self) -> Option<&str> {
        self.last_unkey_error.as_deref()
    }
    /// Whether the last release went out on the line that keys the radio ([`Self::release_path`])
    /// and was answered there. A release under VOX, or under CAT keying with no CAT channel,
    /// answers Ok having sent nothing, and clears `keyed` all the same: only this says the radio
    /// itself was told and took it.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn last_release_confirmed(&self) -> bool {
        self.last_release_confirmed
    }
    /// The line a release goes out on and is answered on: `None` where it goes out on none (VOX,
    /// CAT keying with no CAT channel, a serial line in a build with no serial backend).
    pub(crate) fn release_path(&self) -> Option<ReleasePath> {
        match &self.ptt_mode {
            PttMode::Vox => None,
            PttMode::Cat | PttMode::CatData => self.control.is_some().then_some(ReleasePath::Cat),
            PttMode::Serial { port, line } => {
                cfg!(feature = "serial").then(|| ReleasePath::Serial {
                    port: port.clone(),
                    line: *line,
                })
            }
        }
    }
    /// Name the (verb, token) pairs this link must never send (#381, #385). Everything else is
    /// sent as before, so a power or a switch the radio's driver maps correctly still goes out.
    pub fn set_never_send(&mut self, refused: &'static [(HamlibVerb, &'static str)]) {
        self.never_send = refused;
    }
    /// Name the Hamlib model of the radio on this link, so a Remote mode write carries the width
    /// that radio's driver needs ([`tuning::hamlib_mode_width`]).
    pub fn set_hamlib_model(&mut self, model: u32) {
        self.hamlib_model = model;
    }

    /// The CI-V address the operator set for this radio ([`Self::civ_addr`]).
    pub fn set_civ_addr(&mut self, addr: Option<u8>) {
        self.civ_addr = addr;
    }
    /// Name this link as one that reads the speech compressor's level as Icom's eleven `14 0E`
    /// steps (#633), so every COMP read it makes shows the step ([`Self::level_as_read`]).
    pub fn set_comp_level_in_civ_steps(&mut self, steps: bool) {
        self.comp_level_in_civ_steps = steps;
    }
    /// Name this link as one to a radio with a DATA flag (Icom's `1A 06`) that its Hamlib driver
    /// does not send, at this CI-V address: Nexus sends it behind every mode.
    pub fn set_civ_data_flag(&mut self, addr: Option<u8>) {
        self.civ_data_flag = addr;
    }
    /// A level `name` read off this link as `value`, on the scale the operator sees: on a link
    /// that reads COMP in Icom's steps ([`Self::set_comp_level_in_civ_steps`]), the step its byte
    /// falls in; every other level, and COMP on every other link, as read. THE one place a COMP
    /// read becomes a step: [`Self::read_level`] (the heavy poll) and [`Self::read_meter_within`]
    /// (the Remote level's prior-state and confirming reads, the radio handoff's) both pass here,
    /// and they are the only two readers of `l <level>` on a link. A value outside 0..1 is left
    /// as it is, so a check that refuses it still sees it.
    fn level_as_read(&self, name: &str, value: f32) -> f32 {
        if self.comp_level_in_civ_steps && name == "COMP" && (0.0..=1.0).contains(&value) {
            crate::civ::commands::comp_level_from_read(value)
        } else {
            value
        }
    }
    /// Why `line` must not be sent on this link, or `None` when it may. Asked where EVERY
    /// single-line command passes ([`Self::command_lines`]) — the heavy poll, the tune level,
    /// the operator's own sets and the Remote checks alike — so no reader or writer can form one
    /// around it.
    fn refused_line(&self, line: &str) -> Option<String> {
        let (verb, token) = HamlibVerb::of_line(line)?;
        self.never_send
            .iter()
            .any(|&(v, t)| v == verb && t == token)
            .then(|| {
                format!(
                    "`{}` is never sent to this radio: its Hamlib driver turns it into a different \
                     command",
                    line.trim()
                )
            })
    }
    /// Change how this rig is keyed WITHOUT touching its (already-open) CAT control channel. Used by
    /// the dual-radio handoff: a monitor rig is opened read-only (`PttMode::Vox`), so when it's adopted
    /// as the ACTIVE radio it must be switched to the profile's real PTT mode (`Cat`/`Serial`) or
    /// `ptt()` would silently no-op (the "TX dead after switching to the FTDX10" bug).
    pub fn set_ptt_mode(&mut self, mode: PttMode) {
        // Nothing has been confirmed on a new line yet.
        self.last_release_confirmed &= self.ptt_mode == mode;
        self.ptt_mode = mode;
    }
    /// Close the serial port this rig opened to key [`PttMode::Serial`], if it holds one. For a
    /// rig the dual-radio handoff demotes to a read-only monitor, once it has been unkeyed: a
    /// monitor never keys, and another radio's keying line can live on the same port (an SO2R
    /// controller, RTS for one radio and DTR for the other). Letting go lowers this rig's PTT line
    /// if it was up ([`crate::control_line::SharedControlLines`]); the port itself closes only once
    /// no other holder (the FSK keyer, #492) has it. Keying again holds it once more: a port nobody
    /// holds is opened afresh with both lines idled, and one another holder keeps open is joined
    /// as it is, without touching that holder's line.
    pub fn release_ptt_port(&mut self) {
        #[cfg(feature = "serial")]
        {
            self.serial = None;
        }
    }
    /// Whether `e`, the error of a key-down on this rig, means the transmitter was DEFINITELY not
    /// keyed: rigctld answered the line with a refusal that keyed nothing ([`key_refusal_code`],
    /// [`rprt_keyed_nothing`]), or the serial PTT
    /// port would not open, so no line was raised. Anything else is not known to have left it
    /// unkeyed (no answer in time, a lost connection, a line write a port that is open refused)
    /// and answers `false`, so a caller holding receive for a key holds it for those. Reads only.
    pub fn key_definitely_refused(&self, e: &std::io::Error) -> bool {
        if refused_for_a_stranded_selection(e)
            || wrong_radio(e)
            || e.get_ref().is_some_and(|inner| inner.is::<StopOvertook>())
        {
            return true; // refused before any line moved
        }
        match &self.ptt_mode {
            PttMode::Cat | PttMode::CatData => key_refusal_code(e).is_some_and(rprt_keyed_nothing),
            #[cfg(feature = "serial")]
            PttMode::Serial { .. } => self.serial.is_none(),
            #[cfg(not(feature = "serial"))]
            PttMode::Serial { .. } => false,
            PttMode::Vox => false,
        }
    }
    /// The engine's stops ([`tempo_app::engine::StopTx`]), from the radio loop once a pass.
    pub fn set_stop_tx(&mut self, stop: tempo_app::engine::StopTx) {
        if self.stop_tx.is_none() {
            // What ended before this link had the engine's stops is not this link's to carry out.
            self.stop_wait.carried = stop.ends_heard();
            self.stop_wait.this_pass = self.stop_wait.carried;
        }
        self.stop_tx = Some(stop);
    }
    /// The radio loop begins a pass. `on_air`: an over of Nexus's, however it is keyed, may be on
    /// the air ([`StopWait`]).
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn begin_pass(&mut self, on_air: bool) {
        self.stop_wait.on_air = on_air;
        if let Some(stop) = &self.stop_tx {
            self.stop_wait.this_pass = stop.ends_heard();
        }
    }
    /// An over goes on the air in this pass, by a road that is not [`Self::ptt`].
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn over_begins(&mut self) {
        self.stop_wait.on_air = true;
    }
    /// The pass has gone past every place a stop is carried out: those the engine had acted on as it
    /// began are done, and the radio may be asked things again.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn stops_carried_out(&mut self) {
        self.stop_wait.carried = self.stop_wait.this_pass;
        // (One that came since is the next pass's, and no question goes out ahead of it.)
        self.stop_wait.cut &= self
            .stop_tx
            .as_ref()
            .is_some_and(|stop| stop.ends() != self.stop_wait.carried);
    }
    /// Whether a stop has cut a question short, and keeps the ones after it from the radio until it
    /// is carried out. Their errors say nothing of the link: they are no CAT misses, or a stop
    /// would mark a radio that is only slow as down.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn cut_for_a_stop(&self) -> bool {
        self.stop_wait.cut
    }
    /// The stop a question must not hold up, if one could come now ([`StopWait`]).
    fn stop_watch(&self) -> Option<StopWatch> {
        let stop = self.stop_tx.clone()?;
        let carried = self.stop_wait.carried;
        self.stop_wait.on_air.then_some(StopWatch { stop, carried })
    }
    /// ⛔ The last look before a key, and before every command the radio keys itself on (its keyer, its
    /// voice memories, its tuner): `Err` once Stop TX or TX Off has overtaken it, or once another
    /// radio is in use than the one on this connection. Never asked for an unkey. A serial line goes
    /// up right after it, and VOX audio follows it. By CAT the key still has rigctld or a client of
    /// Nexus's own in front of it, and Nexus's clients look once more where they write it.
    fn last_look(&self) -> std::io::Result<()> {
        match &self.stop_tx {
            _ if DYING.load(SeqCst) => Err(std::io::Error::other(StopOvertook(CLOSING))),
            Some(stop) if stop.radio_left() => Err(std::io::Error::other(StopOvertook(RADIO_LEFT))),
            Some(stop) if stop.overtook() => Err(std::io::Error::other(StopOvertook(STOPPED))),
            _ => Ok(()),
        }
    }
    /// Is another radio in use than the one on this connection
    /// ([`tempo_app::engine::StopTx::radio_left`])?
    pub fn radio_left(&self) -> bool {
        self.stop_tx
            .as_ref()
            .is_some_and(tempo_app::engine::StopTx::radio_left)
    }
    /// Whether `e`, a key's or a CW word's error, is a stop's doing: the key was refused, and Stop
    /// TX, TX Off or a change of radio had overtaken it. The operator's own act, so nothing warns of
    /// it. A key with no answer may be on the air and is never this.
    pub(crate) fn stop_overtook(&self, e: &std::io::Error) -> bool {
        !no_answer_in_time(e) && self.overtaken()
    }
    /// Has Stop TX, TX Off or a change of radio come since the loop took what it is keying?
    pub(crate) fn overtaken(&self) -> bool {
        self.stop_tx
            .as_ref()
            .is_some_and(tempo_app::engine::StopTx::overtook)
    }
    /// How this rig is currently keyed (for the handoff to verify an adopted rig can key).
    pub fn ptt_mode(&self) -> &PttMode {
        &self.ptt_mode
    }
    /// No CAT control, no keying — rely on the rig's VOX.
    pub fn vox() -> Self {
        Self::with_control(None, PttMode::Vox)
    }
    /// [`Self::rigctld`] for a scene about the key or the over, not the radio's split: the radio's
    /// split is already settled off on this connection ([`Self::split_off_confirmed`]), so Split
    /// Operation Fake It reads no split ahead of the key here (`split_overs` pins that it does when
    /// nothing was settled).
    #[cfg(test)]
    pub(crate) fn rigctld_split_off(addr: &str) -> Self {
        let mut rig = Self::rigctld(addr);
        rig.split_off_confirmed = true;
        rig.test_split_off_on_connect = true;
        rig
    }

    /// A CAT rig keyed via CAT: control + PTT both over rigctld at `addr`.
    pub fn rigctld(addr: &str) -> Self {
        Self::with_control(Some(addr.to_string()), PttMode::Cat)
    }
    /// Serial-line PTT (RTS/DTR) with NO CAT control. For serial PTT alongside CAT,
    /// use [`with_control`](Self::with_control) and pass a control address.
    pub fn serial(port: &str, line: SerialLine) -> Self {
        Self::with_control(
            None,
            PttMode::Serial {
                port: port.to_string(),
                line,
            },
        )
    }

    fn ensure_connected(&mut self) -> std::io::Result<&mut TcpStream> {
        self.connected(None)
    }

    /// [`Self::ensure_connected`], for a line a stop need not wait for if `watch` is set.
    fn connected(&mut self, watch: Option<&StopWatch>) -> std::io::Result<&mut TcpStream> {
        if self.stream.is_none() {
            self.owed_replies = 0; // owed on a connection that is gone
            self.owed_since = None;
            self.owed_keys.clear();
            self.owed_buf.clear();
            if let Some(addr) = &self.control {
                let s = match watch {
                    Some(watch) => connect_cat_watching(addr, watch).inspect_err(|e| {
                        if deadline_passed(e) {
                            self.stop_wait.cut = true;
                            self.stop_wait.would_have_waited = Some(std::time::Instant::now());
                        }
                    })?,
                    None => connect_cat(addr)?,
                };
                s.set_read_timeout(Some(Duration::from_millis(SOCKET_READ_TIMEOUT_MS)))?;
                s.set_write_timeout(Some(Duration::from_millis(500)))?;
                self.stream = Some(s);
                // A new connection may be to a radio (or a daemon) that holds nothing we confirmed.
                self.split_confirmed = None;
                self.split_off_confirmed = false;
                #[cfg(test)]
                {
                    self.split_off_confirmed = self.test_split_off_on_connect;
                }
            }
        }
        self.stream
            .as_mut()
            .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::NotConnected, "no rig stream"))
    }
    /// [`OWED_ANSWER_BOUND`] shortened for a test.
    #[cfg(test)]
    pub(crate) fn set_owed_bound_for_test(&mut self, bound: Duration) {
        self.owed_bound = bound;
    }
    /// Set how many answers the connection owes ([`Self::owes_answers`]), with no line behind them.
    #[cfg(all(test, feature = "device"))]
    pub(crate) fn set_owed_answers_for_test(&mut self, owed: usize) {
        self.owed_replies = owed;
    }
    /// Drop the connection, as a failed command does: the next command opens a new one.
    #[cfg(test)]
    pub(crate) fn reconnect_for_test(&mut self) {
        self.drop_connection();
    }

    /// ⛔ EVERY DROP OF THE CONNECTION GOES THROUGH HERE, so none can forget a piece of it. What
    /// the connection owed goes with it, and so does what the radio confirmed through it
    /// ([`Self::split_confirmed`]): the next connection may be to a radio (or a daemon) that holds
    /// nothing that was confirmed, so the next held split over writes its TX dial and mode again.
    fn drop_connection(&mut self) {
        self.stream = None;
        self.owed_replies = 0;
        self.owed_since = None;
        // A key-down owed on this connection holds only this one ([`Self::give_up_a_stale_debt`]).
        self.owed_key_down = false;
        self.owed_release = false;
        // A key-down still owed goes with the connection, unanswered: whether it reaches the radio
        // after the release the next connection sends is for the radio's own PTT to say.
        self.key_watch |= !self.owed_keys.is_empty();
        self.owed_keys.clear();
        self.owed_buf.clear();
        self.split_confirmed = None;
        self.connection_drops += 1;
        self.split_off_confirmed = false;
        // A link that could not answer Fake It's split read is asked again on the next connection,
        // as WSJT-X asks again when it reopens its rig (`Transceiver/HamlibTransceiver.cpp:651`),
        // unless the drop came under that read ([`Self::fake_it_read_split`] puts it back).
        // A split last seen on is not this connection's to forget: the radio loop keeps it with
        // the radio ([`crate::fake_it_split::FakeItSplit`]).
        self.split_unreadable = false;
    }

    /// ⛔ NEXUS COMMANDS NO OTHER PROGRAM'S RADIO. The port a connection is opened on may be another
    /// rigctld's by now (the shared one ended and one for another radio took its place, or two
    /// listen there at once), so each new connection is asked, on that same connection, which
    /// Hamlib model answers, before anything but a release or a stop, which never wait. Another
    /// radio's gets nothing and is let go of; the next command opens, and asks, anew.
    ///
    /// Asked in the extended form, whose `RPRT` ends the answer (the plain one has no end to wait
    /// for). ⛔ ONLY AN ANSWER THAT NAMES ANOTHER RADIO REFUSES. A rigctld that has opened its radio
    /// answers this without asking it, but not while another client's command is at work, nor while
    /// it cannot open the radio (switched off, port gone). Unanswered in a key's own deadline, a
    /// command fails as it would have itself, and a `key` goes on, for the over's sake; the
    /// connection opened next is not asked, so a server that never answers this still works.
    fn know_the_radio(&mut self, key: bool) -> std::io::Result<()> {
        let before = self.connection_drops;
        let asked = self.radio_asked.is_none_or(|at| at == before);
        if asked || self.hamlib_model <= 4 || (key && self.owed_replies > 0) {
            return Ok(());
        }
        self.radio_asked = Some(before); // the question itself asks nothing first
        let (line, ms) = ("+\\dump_state\n", Some(PTT_DEADLINE_MS));
        let answer = self.command_lines_inner(line, ms, None, usize::MAX, false, false);
        let unanswered = answer.as_ref().is_err_and(deadline_passed);
        let now = self.connection_drops;
        let done = answer.is_ok() || (unanswered && now != before);
        self.radio_asked = Some(if done { now } else { u64::MAX });
        if unanswered && key {
            return Ok(());
        }
        let served = crate::rigctld_server::parse_dump_state_model(answer?.as_bytes());
        let (want, at) = (self.hamlib_model, self.control.as_deref());
        let words = served
            .zip(at)
            .and_then(|(served, at)| crate::rigctld_server::wrong_radio_words(served, want, at));
        let Some(words) = words else { return Ok(()) };
        self.drop_connection();
        let kind = std::io::ErrorKind::ConnectionAborted;
        Err(std::io::Error::new(kind, words)) // [`wrong_radio`]
    }

    /// How many times the connection has been dropped: unchanged across a run of commands, they
    /// all went out on one connection (or, from a connection that was already gone, on the one
    /// the first of them opened).
    pub(crate) fn connection_drops(&self) -> u64 {
        self.connection_drops
    }

    /// ⛔ HAS THE RADIO LEFT THE LAST THING THE LOOP ASKED OF IT UNANSWERED? Then no new key goes to
    /// rigctld, which would hold it and send it when the radio wakes, whatever the operator has
    /// done since ([`crate::smeter_reader::Gate::pause`]). Any command counts, a key or a release
    /// whose answer is owed ([`Self::command_lines`]) included; a refusal is an answer.
    ///
    /// With a key due (`key_due`) the radio is asked for its dial, never waited for and never with
    /// two such questions out: the answer is owed like a late key's, so a release goes out behind
    /// it at once. ⛔ On this rig's own connection: a peer may serve one connection at a time, and a
    /// second one kept open would keep the unkey from it.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn silent_for_a_key(&mut self, key_due: bool, ask_every: Duration) -> bool {
        // An error is the connection gone, and what it owed with it.
        if self.owed_replies > 0
            && (!key_due || matches!(self.take_owed_answers_already_in(), Ok(false)))
        {
            return true;
        }
        let asked = self.asked_for_a_key;
        if self.silent && key_due && asked.is_none_or(|at| at.elapsed() >= ask_every) {
            self.asked_for_a_key = Some(std::time::Instant::now());
            let _ = self.ask_for_the_dial(); // no connection: asked again when it is next due
        }
        self.silent
    }

    /// Write `f`, its answer owed ([`Self::take_owed_answers_already_in`]). Every radio has a dial,
    /// and Hamlib asks the radio for it, where an S-meter the radio lacks is refused without asking.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    fn ask_for_the_dial(&mut self) -> std::io::Result<()> {
        // What an earlier answer left behind is not this one's.
        self.take_owed_answers_already_in()?;
        self.owed_buf.clear();
        self.ensure_connected()?.write_all(b"f\n")?;
        self.owed_replies = 1;
        self.owed_since = Some(std::time::Instant::now());
        Ok(())
    }

    /// Tests: the last command had no answer, and nothing but [`Self::hear_for_test`] ends that.
    #[cfg(all(test, feature = "device"))]
    pub(crate) fn fall_silent_for_test(&mut self) {
        self.silent = true;
        self.test_silent = true;
    }

    /// Tests: the radio has answered since.
    #[cfg(all(test, feature = "device"))]
    pub(crate) fn hear_for_test(&mut self) {
        self.silent = false;
        self.test_silent = false;
    }

    /// Whether the last command had no answer, or one is still owed: what [`Self::still_silent`]
    /// asks about.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn last_unanswered(&self) -> bool {
        self.silent || self.owed_replies > 0
    }

    /// The same question on the point of keying, for a command unanswered since the loop looked
    /// ([`Self::silent_for_a_key`]): here the dial's answer is waited for, as any read's is, since
    /// a radio that never answers one command (a split read it lacks) may answer all the others.
    /// ⛔ The press is looked at again after it: it may have been let go of in that wait.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn still_silent(&mut self) -> bool {
        if self.last_unanswered() {
            #[cfg(test)]
            if let Some(act) = self.asked_again_for_test.take() {
                act();
            }
            let _ = self.command("f\n");
        }
        self.last_unanswered()
    }

    /// What `reply` says of the radio: silent, by Hamlib's word, or heard.
    fn judge_silence(&mut self, reply: &str) {
        #[cfg(test)]
        if self.test_silent {
            return;
        }
        self.silent = !radio_answered(reply) || (self.silent && !radio_spoke(reply));
    }

    /// Whether answers to late key lines are still owed on this connection
    /// ([`Self::command_lines`]): a command sent now first waits for them, up to its own deadline.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn owes_answers(&self) -> bool {
        self.owed_replies > 0
    }

    /// Whether a connection to the control channel is open now: the next command goes out on it
    /// without first having to connect (up to `CAT_CONNECT_TIMEOUT`).
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn connection_open(&self) -> bool {
        self.stream.is_some()
    }

    /// Send one command line and read its COMPLETE (newline-terminated) reply.
    ///
    /// On ANY failure — incomplete reply by the deadline, a closed connection,
    /// or a hard I/O error — the stream is dropped so the next command
    /// reconnects from a clean protocol state. This is a TX-safety invariant:
    /// if a slow reply were left in the socket buffer, the *next* command would
    /// read it as its own answer and every command after that would be judged on
    /// the previous one's reply (a keyed rig read as "PTT ok", a rejected T read
    /// as success). A dropped stream can never desync; a stale byte can.
    fn command(&mut self, line: &str) -> std::io::Result<String> {
        self.command_with_deadline(line, None)
    }

    /// Like [`command`] but with an explicit reply deadline (ms), overriding the
    /// transport-aware default. Used for PTT: a keying SET returns a one-line RPRT
    /// and must NOT inherit the slow-transport 2.5 s read window (native CI-V /
    /// networked chains) — a slow-to-answer rig would otherwise hold the un-key on
    /// the single-threaded radio loop for up to ~2 s (the "Tune won't turn off"
    /// report). The transport-aware window stays for the slow READ-BACK polls it
    /// was added for (the K4 CAT-stability work).
    fn command_with_deadline(
        &mut self,
        line: &str,
        deadline_ms: Option<u64>,
    ) -> std::io::Result<String> {
        self.command_permitted(line, deadline_ms, None)
    }

    /// Like [`command`] for a verb whose reply the rigctld protocol defines as MORE THAN ONE
    /// line — today `m` (mode + passband) and `s` (split flag + VFO).
    ///
    /// ⚠️ **This exists because the drain above cannot do the job alone (#CI flake, proven
    /// 2026-09-21).** [`command_inner`] returns at the first newline, so when the two lines of
    /// an `m` reply arrive in separate reads — the networked-chain case the drain's own comment
    /// describes — the second line stays in the socket. The pre-command drain is NON-BLOCKING,
    /// so it discards only what has ALREADY arrived: a straggler still in flight survives it and
    /// is read as the NEXT command's answer. Measured: `l RFPOWER` issued right after a split
    /// `m` returned the passband width, `raw=Some(2400.0)`, which the 0..=1 power range rejects
    /// as `ReadingUnavailable`.
    ///
    /// Reading the reply the protocol's own length fixes it at the source, so nothing is left to
    /// drain. The drain stays as the backstop it was always meant to be.
    fn command_expecting(&mut self, line: &str, expected_lines: usize) -> std::io::Result<String> {
        self.command_lines(line, None, None, expected_lines, false, false)
    }

    fn command_permitted(
        &mut self,
        line: &str,
        deadline_ms: Option<u64>,
        permission: Option<&WritePermission>,
    ) -> std::io::Result<String> {
        let held = self.writes_held && line.starts_with(['F', 'S', 'I']);
        let deadline_ms = deadline_ms.or(held.then_some(SLOW_LINK_DEADLINE_MS));
        self.command_lines(line, deadline_ms, permission, 1, false, false)
    }

    /// [`Self::command_with_deadline`] for a read that must END by its deadline: each socket read
    /// waits only for what is left of it. Elsewhere the deadline is looked at between reads, each
    /// of which may wait the whole 500 ms read window, so a deadline shorter than the window could
    /// be overrun by up to the window. The tune-time meter reads need the strict form: a read that
    /// outlasts the tune carrier's lead gaps the carrier. PTT keeps its own deadline as it was.
    fn command_ending_by(&mut self, line: &str, deadline_ms: u64) -> std::io::Result<String> {
        self.command_lines(line, Some(deadline_ms), None, 1, true, false)
    }

    /// ⛔ A LATE KEY KEEPS ITS CONNECTION (`ordered`). Every other failure drops the connection,
    /// as [`Self::command`] says. A key line (`T …`) whose deadline passes is still live inside
    /// rigctld, which can hold it for seconds (a mode write ahead of it waiting out Hamlib's
    /// timeout under rigctld's one client lock). Dropping the connection then sent the release on
    /// a NEW connection, and rigctld's lock does not serve its connections in arrival order, so
    /// the release could be carried out BEFORE the key and leave the radio keyed after the
    /// operator let go. So the connection stays, and its answer is counted as owed
    /// (`owed_replies`): the next key line is written behind it at once and reads the owed
    /// answers before its own (rigctld serves one connection strictly in order, so the release
    /// always follows the key), and any other command first waits for them within its own
    /// deadline and, until they are in, sends nothing and fails as no answer in time. The
    /// desync this module guards against stays impossible: an owed answer is counted, never
    /// read as another command's. Only a hard error (the connection closed or broken) drops it,
    /// or answers still owed [`OWED_ANSWER_BOUND`] after a release went out behind the key.
    ///
    /// Ordered, and so written behind owed answers at once, are the key lines and the stops a
    /// Stop TX sends with the unkey (`\stop_morse`, a radio's own CW playback stop): a stop must
    /// never wait out an owed answer and then not be sent. Each answers with one terminator.
    fn command_lines(
        &mut self,
        line: &str,
        deadline_ms: Option<u64>,
        permission: Option<&WritePermission>,
        expected_lines: usize,
        end_by_deadline: bool,
        ordered: bool,
    ) -> std::io::Result<String> {
        let began = std::time::Instant::now();
        let result = self.command_lines_inner(
            line,
            deadline_ms,
            permission,
            expected_lines,
            end_by_deadline,
            ordered,
        );
        self.waited += began.elapsed();
        result
    }

    /// How long this rig's CAT exchanges have taken since the last call.
    pub fn take_waited(&mut self) -> Duration {
        std::mem::take(&mut self.waited)
    }

    fn command_lines_inner(
        &mut self,
        line: &str,
        deadline_ms: Option<u64>,
        permission: Option<&WritePermission>,
        expected_lines: usize,
        end_by_deadline: bool,
        ordered: bool,
    ) -> std::io::Result<String> {
        // Before the stream is touched: a refused line never reached the wire, so it is neither a
        // link failure nor a reason to drop the connection below.
        if let Some(why) = self.refused_line(line) {
            return Err(std::io::Error::new(std::io::ErrorKind::Unsupported, why));
        }
        self.give_up_a_stale_debt();
        if !ordered && self.line_is_held() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                NoAnswerInTime {
                    words: "the radio left an earlier question unanswered; nothing sent".into(),
                    hamlib: false,
                },
            ));
        }
        // Only a question's wait is ended by a stop, never an ordered line's ([`StopWait`]).
        let watch = self.stop_watch().filter(|_| !ordered);
        let mut deadline_ms = deadline_ms;
        if ordered {
            // After a question a stop did not wait for: as long again as that one had left, and
            // never more than a key line's own wait, for the engine's lock may be held here.
            if let Some(until) = self.stop_wait.would_have_waited.take() {
                let left = until.saturating_duration_since(std::time::Instant::now());
                let left = (left.as_millis() as u64).min(PTT_DEADLINE_MS);
                deadline_ms = deadline_ms.map(|ms| ms + left);
            }
        }
        if self.stop_wait.cut && watch.as_ref().is_some_and(StopWatch::stop_came) {
            return Err(stop_goes_first()); // nothing sent
        }
        if !ordered || line.starts_with("T ") && line.trim() != "T 0" {
            self.know_the_radio(ordered)?;
        }
        if !ordered {
            let window = deadline_ms.unwrap_or(self.transport_deadline_ms());
            // ⚠️ Owing only releases on a link whose daemon retries an unanswered unkey: that
            // daemon is still at work on an unkey the radio did not answer (about 2 s on a silent
            // radio), and it serves this connection in order, so this command would wait all that
            // time in the radio loop. It is not sent: no answer in time, at once.
            let window = if self.unkey_retried && self.owed_keys.is_empty() {
                0
            } else {
                window
            };
            self.settle_owed(window, watch.as_ref())?;
        }
        // Only a key line moves `owed_key_down`: a stop keys nothing.
        let key_down = match line.trim() {
            "T 0" => Some(false),
            l if l.starts_with("T ") => Some(true),
            _ => None,
        };
        // A key written now is what the radio holds next, whatever an earlier release answers.
        if key_down == Some(true) {
            self.owed_release = false;
            self.stop_wait.kept = false; // a late key keeps its connection, whatever is owed ahead
        }
        let mut read = OwedRead {
            count: std::mem::take(&mut self.owed_replies),
            pending: std::mem::take(&mut self.owed_buf),
            answers: Vec::new(),
        };
        let owed_before = read.count;
        let sent = std::time::Instant::now();
        let result = self.command_inner(
            line,
            deadline_ms,
            permission,
            expected_lines,
            end_by_deadline,
            &mut read,
            watch.as_ref(),
        );
        // The CAT trace, once the exchange is over: nothing is added before the write or between
        // the write and its reply.
        if crate::cat_trace::is_on() {
            crate::cat_trace::exchange(
                self.control.as_deref(),
                line,
                sent,
                result.as_deref().map_err(|e| e.kind()),
            );
        }
        let owed = read.count;
        self.owed_answers_read(&read.answers);
        self.owed_release_settled(owed, &read.answers);
        if owed > 0 {
            self.owed_buf = read.pending; // the start of the next owed answer
        }
        match result {
            Ok(reply) => {
                self.stop_wait.answered_in = sent.elapsed();
                if let Some(gate) = self.smeter_gate.as_ref().filter(|_| radio_answered(&reply)) {
                    gate.heard(sent);
                }
                self.judge_silence(&reply);
                self.owed_since = None;
                // A key confirmed behind a late one is the key the radio holds now.
                if key_down == Some(true) {
                    if let Some(late) = self.late_key.as_mut() {
                        late.superseded = true;
                    }
                }
                Ok(reply)
            }
            // (Not where it would stay behind a question a stop cut short: that connection may be
            // dead and a new one not, so the next unkey opens one.)
            Err(e)
                if ordered
                    && deadline_passed(&e)
                    && self.stream.is_some()
                    && !std::mem::take(&mut self.stop_wait.kept) =>
            {
                if crate::civ::diag::is_enabled() {
                    crate::civ::diag::note(&format!(
                        "Rig: rigctld cmd {:?} not answered in time ({e}) → connection kept, {} answer(s) owed (keyed={})",
                        line.trim(),
                        owed + 1,
                        self.keyed
                    ));
                }
                // Owing without a break since the earlier miss, if one was still owed when this
                // line went out.
                if self.owed_since.is_none() || owed_before == 0 {
                    self.owed_since = Some(std::time::Instant::now());
                }
                if let Some(down) = key_down {
                    self.owed_key_down = down;
                }
                // Only a release that is the LAST line owed decides by its answer: a stop owed
                // behind it answers for itself, not for the release.
                self.owed_release = key_down == Some(false);
                if key_down == Some(true) {
                    self.owed_keys.push_back(OwedKey {
                        ahead: owed,
                        sent,
                        given_up: false,
                    });
                }
                self.owed_replies = owed + 1;
                Err(e)
            }
            // A question a stop did not wait for, on a radio slow at every one ([`StopWait`]).
            Err(e)
                if self.stop_wait.would_have_waited.is_some()
                    && self.stop_wait.answered_in >= STOP_WAITS_AT_MOST / 2
                    && expected_lines == 1
                    && !self.unkey_retried =>
            {
                self.stop_wait.kept = true;
                self.owed_replies = owed + 1;
                self.owed_since.get_or_insert_with(std::time::Instant::now);
                Err(e)
            }
            Err(e) => {
                // Diagnostic: dropping the rigctld connection is what triggers the daemon's
                // disconnect fail-safe unkey. Log WHICH command failed and why (keyed = mid-TX,
                // where the drop steals our own transmit) so the flicker's true trigger is named.
                if crate::civ::diag::is_enabled() {
                    crate::civ::diag::note(&format!(
                        "Rig: rigctld cmd {:?} FAILED ({e}) → dropping connection (keyed={})",
                        line.trim(),
                        self.keyed
                    ));
                }
                // (A question a stop did not wait for says nothing: its radio may be only slow.)
                self.silent |= deadline_passed(&e) && self.stop_wait.would_have_waited.is_none();
                self.drop_connection(); // force a clean reconnect on the next call
                Err(e)
            }
        }
    }

    /// Give up a connection that has owed answers for [`OWED_ANSWER_BOUND`] with a release queued
    /// behind its last key ([`OWED_ANSWER_BOUND`] says why that is safe and when it is needed).
    /// The next command opens a new connection; `keyed` is left as it is, so it is cleared only by
    /// a release that connection confirms.
    fn give_up_a_stale_debt(&mut self) {
        let stale = self
            .owed_since
            .is_some_and(|since| since.elapsed() >= self.owed_bound);
        if self.owed_replies == 0 || self.owed_key_down || !stale {
            return;
        }
        if crate::civ::diag::is_enabled() {
            crate::civ::diag::note(&format!(
                "Rig: {} answer(s) still owed after {:?} with the release queued → connection given up (keyed={})",
                self.owed_replies, self.owed_bound, self.keyed
            ));
        }
        // Read what has arrived first, so the close is an orderly one and not a reset that could
        // cost rigctld the lines still queued on it.
        let mut arrived = Vec::new();
        if let Some(stream) = self.stream.as_mut() {
            let mut scratch = [0u8; 256];
            if stream.set_nonblocking(true).is_ok() {
                while let Ok(n @ 1..) = stream.read(&mut scratch) {
                    arrived.extend_from_slice(&scratch[..n]);
                }
            }
        }
        // A late key's answer read here is one like any other (`late_key`).
        let mut answers = self.owed_answers_in(&arrived);
        answers.truncate(self.owed_replies);
        self.owed_answers_read(&answers);
        self.drop_connection();
    }

    /// `read` owed answers have just been read, oldest first. A key-down among them the caller had
    /// given up on ([`Self::give_up_owed_keys`]) was carried out after that: the radio keyed late,
    /// however briefly, and [`Self::take_late_key`] says so once.
    fn owed_answers_read(&mut self, answers: &[Vec<u8>]) {
        let read = answers.len();
        let Some(last) = answers.last() else {
            return;
        };
        self.judge_silence(&String::from_utf8_lossy(last));
        while self.owed_keys.front().is_some_and(|key| key.ahead < read) {
            let Some(key) = self.owed_keys.pop_front() else {
                break;
            };
            // Missed its deadline, so it may have been sent more than once ([`KEY_MAY_REPEAT_AFTER`]).
            let answer = ptt_reply(&String::from_utf8_lossy(&answers[key.ahead]));
            self.key_echo |= answer.as_ref().map_or_else(no_answer_in_time, |()| true);
            if key.given_up {
                let after = key.sent.elapsed();
                let answer = String::from_utf8_lossy(&answers[key.ahead]).to_string();
                let accepted = ptt_reply(&answer).is_ok();
                if crate::civ::diag::is_enabled() {
                    crate::civ::diag::note(&format!(
                        "Rig: a key-down given up on was answered {after:?} after it was sent ({:?})",
                        answer.trim()
                    ));
                }
                self.late_key = Some(LateKey {
                    after,
                    accepted,
                    superseded: false,
                });
            }
        }
        for key in &mut self.owed_keys {
            key.ahead -= read;
        }
    }

    /// The whole owed answers in `bytes`, read after what an earlier read left of one
    /// ([`Self::owed_buf`]), oldest first; what is left of the next one is kept for the next read.
    fn owed_answers_in(&mut self, bytes: &[u8]) -> Vec<Vec<u8>> {
        self.owed_buf.extend_from_slice(bytes);
        let mut answers = Vec::new();
        while let Some(end) = self.owed_buf.iter().position(|&b| ends_an_answer(b)) {
            answers.push(self.owed_buf.drain(..=end).collect());
        }
        answers
    }

    /// Give up on every key-down whose answer is still owed: the caller has told the operator the
    /// radio did not key, and plays nothing into it (the Tune). The line went out and cannot be
    /// called back, and rigctld carries out a connection's lines in order, so the release the
    /// caller sends next follows it on this connection; if the key is carried out after all, its
    /// answer, when read, is a late key ([`Self::take_late_key`]).
    pub fn give_up_owed_keys(&mut self) {
        self.key_watch |= !self.owed_keys.is_empty();
        for key in &mut self.owed_keys {
            key.given_up = true;
        }
    }

    /// A key given up on ([`Self::give_up_owed_keys`]) whose answer came in after all; once, and
    /// `None` otherwise. The radio loop unkeys again at once, and says the radio keyed late when
    /// the answer accepted the key and no later key was confirmed behind it.
    pub fn take_late_key(&mut self) -> Option<LateKey> {
        self.late_key.take()
    }

    /// A key given up on landing late, accepted, `after` it was sent: the radio loop's scenes put
    /// one in a tick of their choosing (the radio loop is built with the `device` feature only).
    #[cfg(all(test, feature = "device"))]
    pub(crate) fn land_late_key_for_test(&mut self, after: Duration) {
        self.late_key = Some(LateKey {
            after,
            accepted: true,
            superseded: false,
        });
    }

    /// A key given up on, or left owed on a dropped connection, that the radio loop has not taken
    /// yet ([`Self::take_key_watch`]): the radio loop's scenes put one in before a tick of their
    /// choosing (the idle poll takes it only while the CAT link reads as up).
    #[cfg(all(test, feature = "device"))]
    pub(crate) fn arm_key_watch_for_test(&mut self) {
        self.key_watch = true;
    }

    /// Whether a key-down whose answer was owed has been given up on, or left owed on a dropped
    /// connection, since this was last asked; once. Its key may still reach the radio after its
    /// release, on a rigctld that does not serve its connections in order, with nothing on this
    /// link to say so: the radio loop then watches the radio's own PTT for a while.
    pub fn take_key_watch(&mut self) -> bool {
        std::mem::take(&mut self.key_watch)
    }

    /// Whether a key-down whose copy may still reach the radio after its release was answered since
    /// this was last asked ([`KEY_MAY_REPEAT_AFTER`]); once.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn take_key_echo(&mut self) -> bool {
        std::mem::take(&mut self.key_echo)
    }

    /// Whether a key-down went out over CAT since this was last asked; once.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn take_key_sent(&mut self) -> bool {
        std::mem::take(&mut self.key_sent)
    }

    /// [`Self::split_confirmed`], taken for an over's split writes. A connection whose owed answers
    /// are given up for lost ([`Self::give_up_a_stale_debt`]) is given up first, as the over's
    /// first write would give it up: what it confirmed goes with it, so the over writes its TX dial
    /// and mode on the new connection rather than skip them as already confirmed on the old one.
    pub(crate) fn take_split_confirmed(&mut self) -> Option<SplitConfirmed> {
        self.give_up_a_stale_debt();
        let taken = self.split_confirmed.take();
        #[cfg(test)]
        if self.test_debt_lapses_after_split_take {
            self.owed_since = self
                .owed_since
                .map(|_| std::time::Instant::now() - self.owed_bound);
        }
        taken
    }

    /// A command's reply deadline (ms) when it names none: the long window on a slow transport.
    pub(crate) fn transport_deadline_ms(&self) -> u64 {
        if self.slow_transport {
            SLOW_LINK_DEADLINE_MS
        } else {
            FAST_LINK_DEADLINE_MS
        }
    }

    /// Read the answers still owed by late key lines ([`Self::command_lines`]), writing nothing,
    /// for at most `deadline_ms`. Still owed by then: no answer in time, the connection kept. A
    /// closed or broken connection is dropped, and with it what it owed.
    /// Take the owed answers already in the socket, without waiting ([`Self::settle_owed`]).
    /// `Ok(true)` when every owed answer is now in; `Ok(false)` when some are still to come. A
    /// closed or broken connection is dropped, and the error returned.
    fn take_owed_answers_already_in(&mut self) -> std::io::Result<bool> {
        let Some(stream) = self.stream.as_mut() else {
            return Ok(true);
        };
        let mut bytes = Vec::new();
        let mut buf = [0u8; 256];
        stream.set_nonblocking(true)?;
        let read = loop {
            match stream.read(&mut buf) {
                Ok(0) => {
                    break Err(std::io::Error::new(
                        std::io::ErrorKind::UnexpectedEof,
                        "rigctld closed the connection",
                    ))
                }
                Ok(n) => bytes.extend_from_slice(&buf[..n]),
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => break Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(e) => break Err(e),
            }
        };
        let restored = stream.set_nonblocking(false);
        if let Err(e) = read.and(restored) {
            self.drop_connection();
            return Err(e);
        }
        let mut answers = self.owed_answers_in(&bytes);
        answers.truncate(self.owed_replies);
        self.owed_replies -= answers.len();
        self.owed_answers_read(&answers);
        self.owed_release_settled(self.owed_replies, &answers);
        if self.owed_replies == 0 {
            self.owed_since = None;
        }
        Ok(self.owed_replies == 0)
    }

    /// When the answers just read end what was owed (`remaining` is 0), and the last line owed was a
    /// release with no key written after it ([`Self::owed_release`]), its answer decides: a late
    /// `RPRT 0` means the radio let go, so the keyed belief clears and the idle self-heal stops.
    /// That is this rig's confirmed unkey, so its key claim (`TxGate::RIG_KEY`) goes too: with the
    /// self-heal stopped, nothing else would let go of it. Confirmed as the unkey warning reads it
    /// ([`Self::last_release_confirmed`]) only where the CAT line it was answered on is the line
    /// that keys the radio: with the self-heal stopped, nothing else would ever be.
    fn owed_release_settled(&mut self, remaining: usize, answers: &[Vec<u8>]) {
        if remaining > 0 || !self.owed_release {
            return;
        }
        let Some(last) = answers.last() else {
            return;
        };
        self.owed_release = false;
        if ptt_reply(&String::from_utf8_lossy(last)).is_ok() {
            self.keyed = false;
            self.unkey_is_a_guess = false;
            self.last_unkey_error = None;
            self.last_release_confirmed = self.release_path() == Some(ReleasePath::Cat);
            if let Some(g) = self.line_claim.take() {
                g.release(crate::civ::broker::TxGate::RIG_KEY);
            }
        }
    }

    fn settle_owed(&mut self, deadline_ms: u64, watch: Option<&StopWatch>) -> std::io::Result<()> {
        if self.owed_replies == 0 {
            return Ok(());
        }
        let began = std::time::Instant::now();
        let deadline = began + Duration::from_millis(deadline_ms);
        let mut buf = [0u8; 256];
        while self.owed_replies > 0 {
            if watch.is_some_and(|w| began.elapsed() >= STOP_WAITS_AT_MOST && w.stop_came()) {
                self.stop_wait.cut = true;
                return Err(stop_goes_first()); // nothing sent
            }
            let Some(stream) = self.stream.as_mut() else {
                self.owed_replies = 0;
                self.owed_since = None;
                return Ok(());
            };
            let left = deadline.saturating_duration_since(std::time::Instant::now());
            if left.is_zero() {
                // What has already arrived is taken first, without waiting: a window of 0 (an
                // unkey-retrying link, `command_lines`) must still clear owed answers that are in,
                // or no command there would ever be sent again.
                if self.take_owed_answers_already_in()? {
                    continue;
                }
                // A question a stop cut, never answered: this connection may owe for good.
                if self.stop_wait.kept && self.owed_keys.is_empty() {
                    self.stop_wait.kept = false;
                    self.drop_connection();
                }
                return Err(std::io::Error::new(
                    std::io::ErrorKind::TimedOut,
                    NoAnswerInTime {
                        words: format!(
                            "rig still owes the answer to an earlier key after {deadline_ms} ms; nothing sent"
                        ),
                        hamlib: false,
                    },
                ));
            }
            let read = stream
                .set_read_timeout(Some(left.min(read_slice(watch, 500))))
                .and_then(|()| stream.read(&mut buf));
            let failed = match read {
                Ok(0) => std::io::Error::new(
                    std::io::ErrorKind::UnexpectedEof,
                    "rigctld closed the connection",
                ),
                // Nothing but owed answers is in flight on this connection, so every terminator
                // read here ends one of them.
                Ok(n) => {
                    let mut answers = self.owed_answers_in(&buf[..n]);
                    answers.truncate(self.owed_replies);
                    self.owed_replies -= answers.len();
                    self.owed_answers_read(&answers);
                    self.owed_release_settled(self.owed_replies, &answers);
                    if self.owed_replies == 0 {
                        self.owed_since = None;
                    }
                    continue;
                }
                Err(e) if read_should_retry(e.kind()) => continue,
                Err(e) => e,
            };
            self.drop_connection();
            return Err(failed);
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn command_inner(
        &mut self,
        line: &str,
        deadline_override: Option<u64>,
        permission: Option<&WritePermission>,
        expected_lines: usize,
        end_by_deadline: bool,
        owed: &mut OwedRead,
        watch: Option<&StopWatch>,
    ) -> std::io::Result<String> {
        if let Some(permission) = permission {
            permission
                .check(std::time::Instant::now())
                .map_err(remote_permission_error)?;
        }
        // Read the transport class before the mutable stream borrow below (they'd otherwise alias).
        let fallback_deadline_ms = self.transport_deadline_ms();
        #[cfg(test)]
        let deadline_override = deadline_override.or(self.test_reply_deadline_ms);
        #[cfg(test)]
        let before_write = if permission.is_some() {
            self.before_remote_write.take()
        } else {
            None
        };
        if self.stream.is_none() {
            // A connection opened now owes nothing.
            owed.count = 0;
            owed.pending.clear();
        }
        self.stop_wait.would_have_waited = None;
        self.connected(watch)?;
        let stop_wait = &mut self.stop_wait;
        let stream = self
            .stream
            .as_mut()
            .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::NotConnected))?;
        // Discard any STALE bytes left in the socket by a prior MULTI-LINE reply — `m` (get_mode)
        // returns the mode line AND a passband line, and on a networked chain the 2nd line can
        // arrive AFTER we already returned the 1st. A lingering byte would be read as THIS
        // command's answer and desync every command after it (the exact hazard the drop-on-failure
        // guards, but a successful multi-line reply slips past that). Non-blocking → free when clean.
        // Not while late keys' answers are owed: those bytes are counted below, never discarded.
        if owed.count == 0 {
            stream.set_nonblocking(true)?;
            let mut scratch = [0u8; 256];
            while let Ok(n) = stream.read(&mut scratch) {
                if n == 0 {
                    break; // peer closed — the real read below surfaces it
                }
            }
            stream.set_nonblocking(false)?;
        }
        // restore blocking-with-timeout
        stream.set_read_timeout(Some(read_slice(watch, SOCKET_READ_TIMEOUT_MS)))?;
        #[cfg(test)]
        if let Some(before_write) = before_write {
            before_write();
        }
        // Connecting and draining a stale response may have outlived the
        // operation. Admission before that I/O is insufficient: check again at
        // the actual write. Local CAT/PTT calls carry no Remote permission.
        if let Some(permission) = permission {
            permission
                .begin_write(std::time::Instant::now())
                .map_err(remote_permission_error)?;
        }
        stream.write_all(line.as_bytes())?;
        // Read until a COMPLETE reply (newline-terminated), not one 500 ms
        // gulp: a networked chain (rigctld → SmartSDR CAT → radio) can take
        // longer than one read window and can split a reply across reads.
        // The per-read timeout (500 ms) bounds each wait; an overall deadline
        // bounds the whole reply. An incomplete reply is an ERROR (not a
        // silently-truncated "") so callers never treat a partial or timed-out
        // answer as success — and `command` drops the stream. The deadline is
        // transport-aware: a serial rig answers in ms so a stall is bounded
        // tightly (it can't hold the radio loop / fast dial poll), while a
        // network chain keeps the long 2.5 s window for legitimately slow replies.
        let deadline_ms = deadline_override.unwrap_or(fallback_deadline_ms);
        let asked = std::time::Instant::now();
        let deadline = asked + Duration::from_millis(deadline_ms);
        let mut window_from = asked;
        // For a multi-line verb: once the FIRST line is in but the rest is not, how long the
        // straggler gets. Short because it is measuring one more segment on a link that has
        // already answered, not the rig's thinking time — and because the fallback below is
        // exactly the old behaviour, so this bounds the cost of a daemon that answers a
        // multi-line verb with fewer lines than the protocol defines (none known: Hamlib's
        // rigctld and both of Nexus's own impersonators send both lines).
        const MULTILINE_TAIL_MS: u64 = 100;
        let mut tail_deadline: Option<std::time::Instant> = None;
        // `out` starts with what an earlier read left of an owed answer, and owed answers are
        // taken off its front whole, into `answers`, for `command_lines` to judge.
        let OwedRead {
            count: owed,
            pending: out,
            answers,
        } = owed;
        let mut buf = [0u8; 256];
        let too_late = |out: &[u8]| {
            std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                NoAnswerInTime {
                    words: format!(
                        "rig reply incomplete after {deadline_ms} ms (got {:?})",
                        String::from_utf8_lossy(out)
                    ),
                    hamlib: false,
                },
            )
        };
        let partial = loop {
            // Nothing of this answer in yet, and a stop to carry out: the stop goes first.
            if tail_deadline.is_none()
                && watch.is_some_and(|w| asked.elapsed() >= STOP_WAITS_AT_MOST && w.stop_came())
            {
                stop_wait.cut = true;
                stop_wait.would_have_waited = Some(deadline);
                return Err(stop_goes_first());
            }
            // A read that must end by its deadline waits only for what is left of it.
            if end_by_deadline {
                let left = deadline.saturating_duration_since(std::time::Instant::now());
                // The first line in and the deadline reached inside its straggler's window: the
                // lines that did arrive, exactly as when that window ends first.
                if left.is_zero() && tail_deadline.is_some() {
                    break String::from_utf8_lossy(out).to_string();
                }
                if left.is_zero() {
                    return Err(too_late(out));
                }
                let window = if tail_deadline.is_some() {
                    MULTILINE_TAIL_MS
                } else {
                    500
                };
                stream.set_read_timeout(Some(left.min(read_slice(watch, window))))?;
            }
            match stream.read(&mut buf) {
                Ok(0) => {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::UnexpectedEof,
                        "rigctld closed the connection",
                    ));
                }
                Ok(n) => {
                    out.extend_from_slice(&buf[..n]);
                    // The owed answers of late keys come first (rigctld answers one connection in
                    // order): each whole answer of theirs is set aside, never taken for this one.
                    while *owed > 0 {
                        let Some(end) = out.iter().position(|&b| ends_an_answer(b)) else {
                            break;
                        };
                        answers.push(out.drain(..=end).collect());
                        *owed -= 1;
                    }
                    // Short of the expected line count: give the rest a brief window, and
                    // shorten the per-read wait to match so the window can actually expire.
                    if expected_lines > 1
                        && tail_deadline.is_none()
                        && out.ends_with(b"\n")
                        && !reply_complete(out, expected_lines)
                    {
                        tail_deadline = Some(
                            std::time::Instant::now() + Duration::from_millis(MULTILINE_TAIL_MS),
                        );
                        stream.set_read_timeout(Some(Duration::from_millis(MULTILINE_TAIL_MS)))?;
                    }
                    // TWO TERMINATORS, and only one of them is a newline. rigctld's own answers end
                    // in `\n` (`f` → "14074000\n"), but `w` (send_cmd) hands back the RIG's string
                    // terminated by a NUL and no newline at all — measured against Hamlib 4.7.0 on
                    // an FT-710: `w MD0;` → "MD02;\0", `w SS05;` → "SS0570000;\0". Waiting for a
                    // newline there burns the whole deadline, errors, and DROPS THE CONNECTION, so
                    // every raw-CAT read failed silently and forced a reconnect. Accepting either
                    // terminator is version-agnostic: a daemon that does append a newline still
                    // matches the first arm, and no ordinary reply contains a NUL.
                    if out.ends_with(b"\0") || reply_complete(out, expected_lines) {
                        return Ok(String::from_utf8_lossy(out).to_string());
                    }
                }
                // Looking for a stop shortens no wait: the deadline is asked where a read of the
                // whole window would have ended.
                Err(ref e)
                    if read_should_retry(e.kind())
                        && watch.is_some()
                        && !end_by_deadline
                        && tail_deadline.is_none()
                        && window_from.elapsed()
                            < Duration::from_millis(SOCKET_READ_TIMEOUT_MS) =>
                {
                    continue;
                }
                Err(ref e) if read_should_retry(e.kind()) => {} // nothing read — wait out the deadline
                Err(e) => return Err(e), // hard error — caller drops the stream
            }
            // The straggler never came. Return the lines that DID arrive: that is precisely what
            // this function did before it counted lines at all, so a short multi-line reply can
            // never become an error it was not already.
            if tail_deadline.is_some_and(|t| std::time::Instant::now() >= t) {
                break String::from_utf8_lossy(out).to_string();
            }
            if std::time::Instant::now() >= deadline {
                if end_by_deadline && tail_deadline.is_some() {
                    break String::from_utf8_lossy(out).to_string();
                }
                return Err(too_late(out));
            }
            window_from = std::time::Instant::now();
        };
        // ⚠️ THE REPLY IS SALVAGEABLE; THE CONNECTION IS NOT. The line we stopped waiting for is
        // still in flight, and the pre-command drain above is NON-BLOCKING — it discards only
        // what has already arrived, so it catches the straggler by luck, not by guarantee. Left
        // alone it becomes the NEXT command's answer, which is the desync this function's own
        // header calls a TX-safety invariant ("a keyed rig read as PTT ok"): a `m` width of `0`,
        // rigctld's answer for the rig's default filter, is byte-identical to `t`'s answer for
        // NOT KEYED. So take the `Ok` path's reply and the `Err` path's cleanup — one reconnect,
        // on a reply that was already anomalous. See
        // `a_straggler_past_the_tail_window_never_answers_the_next_command`.
        self.drop_connection();
        Ok(partial)
    }

    /// Send a command whose reply is MANY lines with no length or terminator we can predict
    /// (`\dump_state`), reading until the peer goes quiet for one read window.
    ///
    /// Kept separate from [`Rig::command`] on purpose: that one returns at the first newline,
    /// which for a multi-line reply would leave the rest in the socket to be misread as the NEXT
    /// command's answer — the exact desync the drop-on-failure guard exists for. This drains to
    /// quiet and, like `command`, drops the stream on any failure so nothing is left behind.
    fn command_multiline(&mut self, line: &str) -> std::io::Result<String> {
        // A late key's owed answer is read first, as for every other command (`command_lines`).
        let began = std::time::Instant::now();
        let result = (self.settle_owed(2_000, None)).and_then(|()| {
            self.command_multiline_inner(line).inspect_err(|_| {
                self.drop_connection(); // force a clean reconnect on the next call
            })
        });
        self.waited += began.elapsed();
        result
    }

    fn command_multiline_inner(&mut self, line: &str) -> std::io::Result<String> {
        let stream = self.ensure_connected()?;
        stream.set_nonblocking(false)?;
        // A short per-read window is the "peer went quiet" signal; the overall deadline bounds a
        // chatty or stalled daemon. Both are generous enough for a local rigctld's ~40-line dump.
        stream.set_read_timeout(Some(Duration::from_millis(300)))?;
        stream.write_all(line.as_bytes())?;
        let deadline = std::time::Instant::now() + Duration::from_millis(2_000);
        let mut out = Vec::with_capacity(2048);
        let mut buf = [0u8; 1024];
        let mut still_talking = false;
        loop {
            match stream.read(&mut buf) {
                Ok(0) => break, // peer closed — parse what we have
                Ok(n) => out.extend_from_slice(&buf[..n]),
                // A per-read window that expired with nothing in it means the peer has gone
                // quiet, so the reply is complete. EINTR is NOT that: the syscall was cut
                // short by a signal without waiting, so breaking here would truncate a reply
                // that is still arriving. Retry it instead; the deadline below still bounds us.
                Err(ref e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(ref e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    break; // quiet for a full window: the reply is complete
                }
                Err(e) => return Err(e),
            }
            if std::time::Instant::now() >= deadline {
                still_talking = true;
                break;
            }
        }
        if out.is_empty() {
            self.silent = true;
            return Err(std::io::Error::other("no reply to a multi-line command"));
        }
        // ⚠️ The SAME hazard as the multi-line tail window in `command_inner`, and the same
        // answer. The quiet-window break above means the daemon has finished; THIS break means
        // it is still mid-dump when our patience ran out, so the rest of the dump lands in the
        // socket and becomes the next command's answer — the desync `command`'s header calls a
        // TX-safety invariant. Keep what we parsed, drop the connection.
        //
        // On a slow transport (a rigctld on another computer, shared directly) a quiet window can
        // also fall in the MIDDLE of a dump: a gap on the network longer than it ends the read
        // early, and the rest arrives behind the next command's write, where the pre-write drain
        // cannot see it yet. Nothing in a dump says where it ends (`\dump_caps` has no terminator,
        // and `\dump_state`'s `done` is protocol-dependent), so the connection is never kept past
        // one there: the next command opens a clean one. A dump is asked at open and on a
        // reconnect, so this costs one reconnect each, never one per poll.
        if still_talking || self.slow_transport {
            self.drop_connection();
        }
        Ok(String::from_utf8_lossy(&out).to_string())
    }

    /// The radio may hold a key of Nexus's: its unkey is owed until the radio takes it.
    pub(crate) fn owe_unkey(&mut self) {
        self.keyed = true;
        self.unkey_is_a_guess = false;
    }

    /// Take the radio for keyed though Nexus holds no key on it, so that it is unkeyed. An unkey
    /// already owed stays owed.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn guess_keyed(&mut self) {
        self.unkey_is_a_guess |= !self.keyed;
        self.keyed = true;
    }

    /// Whether [`Self::keyed`] is only a guess ([`Self::guess_keyed`]).
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn keyed_is_a_guess(&self) -> bool {
        self.keyed && self.unkey_is_a_guess
    }

    /// An unkey of a radio Nexus only guesses is keyed did not go through. With no answer it is owed
    /// until the radio gives one, as any other. ⛔ REFUSED, IT IS A TRY USED UP and no more: what is
    /// on the air may be the operator's microphone, and the idle self-heal asked such a radio at
    /// every tick for as long as it was held. ⛔ An unkey already owed is no guess, whether to a key
    /// Nexus held or to one given up on with no answer: refused or not, it goes on.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn guessed_unkey_not_taken(&mut self, why: &std::io::Error) {
        if self.keyed && !self.unkey_is_a_guess {
            return;
        }
        let refused = key_refusal_code(why).is_some();
        self.keyed = !refused;
        self.unkey_is_a_guess = !refused;
    }

    /// Key (true) or unkey (false) the transmitter. No-op under VOX (and under CAT
    /// keying when no control channel is configured — degrades to VOX).
    ///
    /// FAIL-SAFE `keyed` semantics (the stuck-TX-light root cause): a key-down ATTEMPT
    /// marks the rig keyed immediately (even if the command then fails, the radio may
    /// have keyed), but an unkey clears the flag ONLY when the command succeeded. A
    /// failed unkey therefore leaves `keyed == true`, so every unkey-first teardown
    /// gate keeps firing and the idle self-heal in the radio loop retries until the
    /// radio actually releases — one transient CAT failure can no longer latch PTT
    /// until the radio is rebooted.
    ///
    /// This is the key for a transmission whose audio Nexus plays, so on a Rear/Data radio
    /// ([`PttMode::CatData`]) its key-down is `T 3`, the DATA input. [`Self::ptt_plain`] is the
    /// key for one whose audio it does not play.
    #[track_caller]
    pub fn ptt(&mut self, on: bool) -> std::io::Result<()> {
        self.key(on, true, false)
    }

    /// [`Self::ptt`] for a transmission whose audio Nexus does NOT play: the operator's own voice
    /// at the radio's microphone (the Phone cockpit's PTT, and the CAT broker's key, which rides
    /// it) and an FSK keyline, whose tones are the keyed line rather than audio. It keys exactly as
    /// `ptt` does except on a Rear/Data radio ([`PttMode::CatData`]), where `ptt` keys the DATA
    /// input and this keys with `T 1`, as every release has: the Rear/Data choice (#381) is about
    /// where Nexus's own audio enters the radio, so it leaves these as they were. Release: `T 0`.
    #[track_caller]
    pub fn ptt_plain(&mut self, on: bool) -> std::io::Result<()> {
        self.key(on, false, false)
    }

    /// A key-down ([`Self::ptt`], or with `plain` [`Self::ptt_plain`]) that waits for the radio's
    /// answer as long as the link can take to give it: on a network chain
    /// ([`Self::set_network_chain`]) [`NETWORK_KEY_DEADLINE_MS`], elsewhere the PTT deadline. For
    /// the radio loop's own overs and the operator's PTT, whose warning, and for the tune whether
    /// anything plays at all, turn on the key being confirmed. The slot overs (FT8, FT4, JS8 and
    /// the rest) key with `ptt`, whose deadline is part of their timing.
    #[track_caller]
    pub fn key_awaiting_answer(&mut self, plain: bool) -> std::io::Result<()> {
        self.key(true, !plain, true)
    }

    /// The release whose answer decides whether a slot over halts TX
    /// ([`crate::slot::slot_unkey_failure`]): the over's end, its past-period cut, and the Stop TX
    /// or logger HaltTx that cuts it. It is [`Self::ptt`]`(false)`, except on a link whose daemon
    /// retries an unanswered unkey ([`Self::set_unkey_retried`]), where it waits
    /// [`RETRIED_RELEASE_DEADLINE_MS`] so that daemon's "no answer" after both tries is heard and
    /// halts, as WSJT-X halts. At most once in that time: another one sooner keeps
    /// [`PTT_DEADLINE_MS`], so the engine lock it runs under is never held that long twice running.
    #[track_caller]
    pub fn unkey_deciding_halt(&mut self) -> std::io::Result<()> {
        self.key(false, true, true)
    }

    #[track_caller]
    fn key(&mut self, on: bool, nexus_audio: bool, link_window: bool) -> std::io::Result<()> {
        self.hold_smeter_reader();
        // Diagnostic: name the exact caller of every PTT change. A CI-V capture that shows an
        // unexplained unkey mid-TX can then be traced to the precise line that dropped it —
        // this is how the IC-9700 flicker's true source gets pinned instead of inferred. Cheap
        // when the diagnostic log is off (a single atomic load; the format! is skipped).
        if crate::civ::diag::is_enabled() {
            crate::civ::diag::note(&format!(
                "Rig::ptt({on}) called from {}",
                std::panic::Location::caller()
            ));
        }
        // The DEBUG tier's keying trace. Guarded on the tier being ON before the format!, since
        // this runs twice per over — the atomic load is the cheap part, the string is not.
        if tempo_core::applog::debug_enabled() {
            tempo_core::applog::debug(
                "ptt",
                &format!(
                    "{} via {}",
                    if on { "KEY" } else { "unkey" },
                    match &self.ptt_mode {
                        PttMode::Vox => "VOX".to_string(),
                        PttMode::Serial { .. } => "serial line".to_string(),
                        PttMode::Cat => "CAT".to_string(),
                        PttMode::CatData if nexus_audio => "CAT (data)".to_string(),
                        PttMode::CatData => "CAT".to_string(),
                    }
                ),
            );
        }
        // ⛔ Nor a key-down behind a command the radio has just left unanswered. Nothing is asked and
        // waited for here, where whoever let go meanwhile would be keyed: the loop asks first, and
        // then looks at the press again. Not a slot over's (`link_window`), whose start is WSJT-X's.
        if on
            && link_window
            && !self.keyed
            && matches!(self.ptt_mode, PttMode::Cat | PttMode::CatData)
            && self.silent
        {
            return Err(std::io::Error::other(RadioSilent));
        }
        // ⛔ Nor a key to another program's radio, and nothing is owed for one kept back.
        if on && matches!(self.ptt_mode, PttMode::Cat | PttMode::CatData) {
            self.know_the_radio(true)?;
        }
        // Building an over's audio or settling its split came before this key: look at Stop TX and
        // TX Off again. Nothing is claimed or set yet, but KEY_OUT, ahead of the look at DYING.
        if on {
            KEY_OUT.store(true, SeqCst);
            self.last_look()?;
        }
        // ⛔ No key-down at all while the selection may stand on Sub ([`Self::set_tx_gate`]):
        // nothing is sent on any line, and `keyed` is not set. A release always goes on. Every
        // key, on any line, claims the word here, in the same step as the check, and holds it
        // until this rig's own release goes through, whatever happens to its connection.
        let line_bit = crate::civ::broker::TxGate::RIG_KEY;
        if on {
            let refused = match &self.tx_gate {
                Some(g) => {
                    let claimed = g.try_key(line_bit);
                    if claimed {
                        self.line_claim = Some(std::sync::Arc::clone(g));
                    }
                    !claimed
                }
                None => false,
            };
            if refused {
                return Err(std::io::Error::other(SubSelectionStranded));
            }
        }
        if on {
            self.owe_unkey();
            self.stop_wait.on_air = true;
        }
        let result = match &self.ptt_mode {
            PttMode::Vox => Ok(()),
            PttMode::Serial { .. } => self.serial_ptt(on),
            PttMode::Cat | PttMode::CatData => {
                if self.control.is_none() {
                    Ok(()) // CAT keying chosen but no CAT channel → VOX fallback
                } else {
                    // The one difference Rear/Data makes: the KEY-DOWN of a transmission whose
                    // audio Nexus plays goes to the DATA input. Every release is the same `T 0`.
                    let line = if on && nexus_audio && self.ptt_mode == PttMode::CatData {
                        ptt_data_line()
                    } else {
                        ptt_line(on)
                    };
                    // PTT is time-critical: a fixed 700 ms deadline (not the slow-transport
                    // 2.5 s read window) so the un-key can't hang the radio loop. Missing it is
                    // not a refusal ([`no_answer_in_time`]): a slow radio keys and answers late.
                    // Nor is Hamlib's own "the rig did not answer" ([`ptt_reply`]). A key-down
                    // asked to wait for the link ([`Self::key_awaiting_answer`]) waits a network
                    // chain's window; a release that decides a halt ([`Self::unkey_deciding_halt`])
                    // waits longer where the daemon tries an unanswered unkey twice, at most once
                    // per that wait ([`RETRIED_RELEASE_DEADLINE_MS`]). A missed deadline keeps the
                    // connection, so the release goes out behind the key
                    // ([`Self::command_lines`]).
                    let deadline = if on && link_window && self.network_chain {
                        NETWORK_KEY_DEADLINE_MS
                    } else if !on
                        && link_window
                        && self.unkey_retried
                        && self.last_long_release.is_none_or(|at| {
                            at.elapsed() >= Duration::from_millis(RETRIED_RELEASE_DEADLINE_MS)
                        })
                    {
                        self.last_long_release = Some(std::time::Instant::now());
                        RETRIED_RELEASE_DEADLINE_MS
                    } else {
                        PTT_DEADLINE_MS
                    };
                    // A short release on a link whose daemon retries the unkey ends AT its deadline,
                    // not at the end of the read window it falls in: it runs under the engine lock,
                    // and that daemon, at work on an unanswered unkey, answers nothing sooner.
                    let end_by_deadline = !on && self.unkey_retried && deadline == PTT_DEADLINE_MS;
                    if !on {
                        self.last_release = Some(std::time::Instant::now());
                    }
                    self.key_sent |= on;
                    let asked = std::time::Instant::now();
                    let result = self
                        .command_lines(&line, Some(deadline), None, 1, end_by_deadline, true)
                        .and_then(|reply| ptt_reply(&reply));
                    // (One that missed the deadline is judged by its answer, when that is read.)
                    self.key_echo |= on
                        && match &result {
                            Ok(()) => asked.elapsed() >= KEY_MAY_REPEAT_AFTER,
                            Err(e) => no_answer_in_time(e) && !deadline_passed(e),
                        };
                    result
                }
            }
        };
        if !on {
            self.last_unkey_error = result.as_ref().err().map(ToString::to_string);
            self.last_release_confirmed = result.is_ok() && self.release_path().is_some();
        }
        if !on && result.is_ok() {
            KEY_OUT.store(false, SeqCst);
            self.keyed = false;
            self.unkey_is_a_guess = false;
            if let Some(g) = self.line_claim.take() {
                g.release(line_bit);
            }
        }
        // A line that never went up (a serial port that would not open) holds no Sub window off.
        if on {
            if let Err(e) = &result {
                if self.key_definitely_refused(e) {
                    if let Some(g) = self.line_claim.take() {
                        g.release(line_bit);
                    }
                }
            }
        }
        // A keying edge with no CAT command for the trace to see, recorded once it is done.
        if crate::cat_trace::is_on() {
            match &self.ptt_mode {
                PttMode::Vox => crate::cat_trace::ptt_event(on, "VOX (nothing sent)"),
                PttMode::Serial { .. } => crate::cat_trace::ptt_event(on, "serial line"),
                PttMode::Cat | PttMode::CatData if self.control.is_none() => {
                    crate::cat_trace::ptt_event(
                        on,
                        "VOX (CAT keying with no CAT link; nothing sent)",
                    )
                }
                PttMode::Cat | PttMode::CatData => {}
            }
        }
        result
    }

    /// Assert/deassert the configured serial PTT line.
    ///
    /// With the `serial` feature this lazily opens the port and drives RTS/DTR;
    /// without it, keying is logged and treated as a no-op so the engine can
    /// still run (effectively VOX) on a build with no serial backend.
    ///
    /// Only the KEYED line is driven from here. The other one is deasserted once, at open, by
    /// [`crate::control_line::idle_both_lines`] — without that this function was the third
    /// instance of the stuck-PTT defect its own headline names: on a conventional interface
    /// (DTR = key, RTS = PTT) opening the port raised both, and nothing here ever lowered the
    /// one we do not key.
    ///
    /// The port is HELD, not owned (#492, [`crate::control_line::SharedControlLines`]): the FSK
    /// keyer on the other line of the same port keys through the same handle, where a second
    /// open of the port was refused and the over never keyed. Letting go of it
    /// ([`Self::release_ptt_port`], or the rig dropping) lowers the PTT line if it was up.
    #[cfg(feature = "serial")]
    fn serial_ptt(&mut self, on: bool) -> std::io::Result<()> {
        use crate::control_line::ControlLinePins;
        let (port, line) = match &self.ptt_mode {
            PttMode::Serial { port, line } => (port.clone(), *line),
            _ => return Ok(()),
        };
        if self.serial.is_none() {
            // We only toggle control lines, never data, so the rate is meaningless —
            // but some rigs refuse a given rate at open, so let `control_line` find one
            // that works instead of hardcoding a rate the port may reject.
            self.serial = Some(crate::control_line::SharedControlLines::open(&port)?);
            // The open can take a while: once more.
            if on {
                self.last_look()?;
            }
        }
        let sp = self.serial.as_mut().unwrap();
        match line {
            SerialLine::Rts => sp.set_rts(on),
            SerialLine::Dtr => sp.set_dtr(on),
        }
    }

    /// Serial PTT no-op fallback when built without the `serial` feature.
    #[cfg(not(feature = "serial"))]
    fn serial_ptt(&mut self, on: bool) -> std::io::Result<()> {
        if let PttMode::Serial { port, line } = &self.ptt_mode {
            eprintln!(
                "tempo-audio: serial PTT requested ({line:?} on {port}, key={on}) but the \
                 `serial` feature is not enabled — treating as VOX (no-op)."
            );
        }
        Ok(())
    }

    /// Set the dial frequency (Hz). No-op unless a CAT control channel is configured.
    ///
    /// Surfaces a rig REJECTION (`RPRT <negative>` — e.g. a frequency outside the radio's range,
    /// the HF-only-rig-asked-for-2 m report) as an `Err`, exactly like [`Rig::set_mode`]. This
    /// used to `map(|_| ())` the reply away, which made a refusal indistinguishable from success:
    /// the caller advanced its `last_dial` to a frequency the radio was never on, suppressed the
    /// read-back that would have corrected it, and reported "CAT confirmed — rig accepted a
    /// command" off the back of a refusal. A command's outcome is in its reply; throwing the
    /// reply away is throwing the outcome away.
    pub fn set_freq(&mut self, hz: u64) -> std::io::Result<()> {
        self.set_freq_permitted(hz, None)
    }

    /// One Remote CAT frequency write. An acknowledgement is not readback;
    /// the owning radio worker must obtain a later measurement to complete it.
    pub fn remote_set_freq(
        &mut self,
        hz: u64,
        permission: &WritePermission,
    ) -> std::io::Result<()> {
        self.set_freq_permitted(hz, Some(permission))
    }

    fn set_freq_permitted(
        &mut self,
        hz: u64,
        permission: Option<&WritePermission>,
    ) -> std::io::Result<()> {
        if self.control.is_none() {
            return if permission.is_some() {
                Err(std::io::ErrorKind::NotConnected.into())
            } else {
                Ok(())
            };
        }
        self.split_confirmed = None;
        // Written or not, as far as the tone goes: an answer that is lost may have been a yes.
        self.tone_dropped |= self.tone_drops && self.tone_on;
        let reply = self.command_permitted(&freq_line(hz), None, permission)?;
        if reply_ok(&reply) || (permission.is_none() && reply.is_empty()) {
            Ok(())
        } else {
            Err(rprt_error("freq", &reply))
        }
    }

    /// The radio's RECEIVE frequency ranges (Hz, inclusive), straight from Hamlib's backend
    /// capability table via rigctld's `\dump_state`.
    ///
    /// This is how Nexus can know a radio cannot reach 2 m BEFORE commanding it there. RX (not TX)
    /// ranges are the right list: monitoring APRS needs only receive, and RX coverage is a superset
    /// of TX coverage on every rig, so a frequency outside the RX list is unreachable either way.
    ///
    /// `None` on any doubt — no CAT, an unparseable or unexpected reply, an empty list, or a
    /// protocol version we don't recognise. **Unknown must always FAIL OPEN** at the call site
    /// (command it and let the rig answer): a capability probe that guessed "not covered" would
    /// block legitimate QSYs, which is far worse than the refusal it was trying to avoid.
    pub fn read_rx_ranges(&mut self) -> Option<Vec<(u64, u64)>> {
        self.control.as_ref()?;
        // `\dump_state` is a long, multi-line reply; the normal per-command read stops at the
        // first newline. Read to the deadline instead and parse whatever arrived.
        let reply = self.command_multiline("\\dump_state\n").ok()?;
        parse_dump_state_rx_ranges(&reply)
    }

    /// Ask the rig ONCE whether its split can be read without disturbing it.
    ///
    /// Uses `\dump_caps` — the PROSE capability dump, which is the only one carrying the split
    /// flags (`\dump_state`, the machine-readable one, does not). Verified against Hamlib
    /// 4.7.1 `tests/rigctl_parse.c`, where `dump_caps` is a real protocol command
    /// (`{ '1', "dump_caps", … }`).
    ///
    /// Cache the answer per connection: it is a long reply and it cannot change while the rig
    /// is the same rig. `None` = we could not ask, which the caller must treat as
    /// [`SplitDetect::Absent`] — silence is not permission.
    pub fn read_split_capability(&mut self) -> Option<crate::baud_ladder::SplitDetect> {
        self.control.as_ref()?;
        let reply = self.command_multiline("\\dump_caps\n").ok()?;
        Some(crate::baud_ladder::parse_caps(&reply).split_detect)
    }

    /// Set the operating mode (e.g. "USB") + passband. A BLANK mode is a no-op —
    /// the caller is choosing to OBEY the radio's current mode (max compatibility),
    /// so Nexus sends no `M` command. Also a no-op unless a CAT control channel is
    /// configured (works even when PTT is keyed by VOX/serial — control is separate).
    /// Surfaces a rig REJECTION (`RPRT -1`, e.g. a rig with no DATA/PKT submode) as
    /// an `Err`, so the radio loop's bounded retry can give up instead of looping.
    pub fn set_mode(&mut self, mode: &str, passband_hz: i32) -> std::io::Result<()> {
        self.set_mode_permitted(mode, passband_hz, None)
    }

    /// One Remote CAT mode write, with the same native codec and reply parser.
    pub fn remote_set_mode(
        &mut self,
        mode: &str,
        passband_hz: i32,
        permission: &WritePermission,
    ) -> std::io::Result<()> {
        if mode.is_empty()
            || !mode
                .bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
        {
            return Err(std::io::ErrorKind::InvalidInput.into());
        }
        self.set_mode_permitted(mode, passband_hz, Some(permission))
    }

    fn set_mode_permitted(
        &mut self,
        mode: &str,
        passband_hz: i32,
        permission: Option<&WritePermission>,
    ) -> std::io::Result<()> {
        if mode.trim().is_empty() {
            return if permission.is_some() {
                Err(std::io::ErrorKind::InvalidInput.into())
            } else {
                Ok(())
            };
        }
        if self.control.is_none() {
            return if permission.is_some() {
                Err(std::io::ErrorKind::NotConnected.into())
            } else {
                Ok(())
            };
        }
        // ⛔ A WRITE OF THE MODE VFO B WAS CONFIRMED IN LEAVES IT CONFIRMED, once the radio has taken
        // it: it cannot change VFO B's mode, and Call CQ's forced retune writes it just ahead of a
        // key that would otherwise send the TX dial and mode again ahead of the key. Any
        // other mode forgets it, as does any answer but `RPRT 0`. A connection renewed by the write
        // forgets it in `drop_connection`. A backend whose `M` also reaches VFO B in split puts it
        // in this same mode, as WSJT-X 3.0.2 does on purpose (`HamlibTransceiver.cpp:940-941`).
        // The dial write the receive-time retune sends after a mode write still forgets it.
        if self
            .split_confirmed
            .as_ref()
            .is_some_and(|c| c.tx_mode.as_deref() != Some(mode))
        {
            self.split_confirmed = None;
        }
        self.mode_writes = self.mode_writes.wrapping_add(1);
        let reply = self.command_permitted(&mode_line(mode, passband_hz), None, permission);
        if !reply.as_deref().is_ok_and(reply_ok) {
            self.split_confirmed = None;
        }
        let reply = reply?;
        if reply_ok(&reply) || (permission.is_none() && reply.is_empty()) {
            self.write_data_flag(mode, permission)
        } else {
            Err(rprt_error("mode", &reply))
        }
    }

    /// Ask an Icom at `addr` something raw, `body` in rigctld's spelling: the bytes that came first, as
    /// many as `until` says (`icom` = one frame), or none.
    ///
    /// ⛔ THEY ARE NOT ALWAYS THE ANSWER. An Icom sends its dial by itself while its knob turns, and a
    /// one-wire cable gives the question back first. What is still to come behind them, whole or cut in
    /// two by rigctld, Hamlib took for the answer to its next command, whose own then went to the one
    /// after it: a key was said to have failed on a radio that had keyed, and that stayed keyed for a
    /// second or more (measured on 4.6.5 and 4.7.1). So unless the bytes end with the radio's whole
    /// answer, the rest is waited for, and rigctld handed a frame to write and nothing to wait for
    /// (`0`), at which it drops what has come. No radio acts on that frame: it goes from address `AA` to
    /// `AA` and has no command in it. Hamlib passes over it where the cable gives it back
    /// (`icom_one_transaction`, frame.c), as it does not over a lone end byte.
    fn ask_icom_raw(
        &mut self,
        addr: u8,
        body: &str,
        until: &str,
        deadline_ms: u64,
        permission: Option<&WritePermission>,
    ) -> std::io::Result<String> {
        let line = format!("+\\send_raw {until} xfe:xfe:x{addr:02x}:xe0:{body}:xfd\n");
        let reply = self.command_lines(&line, Some(deadline_ms), permission, 3, true, false)?;
        let bytes = reply
            .lines()
            .find_map(|l| l.trim().strip_prefix("Send raw answer:"))
            .map_or(String::new(), |bytes| bytes.trim().to_string());
        let last = &bytes[bytes.rfind("0xfe 0xfe").unwrap_or(0)..];
        let from_radio = last.starts_with(&format!("0xfe 0xfe 0xe0 0x{addr:02x}"));
        let whole = from_radio && last.ends_with("0xfd");
        if !whole && !bytes.is_empty() {
            self.hold_smeter_reader(); // no read of its in between
            std::thread::sleep(ICOM_ANSWER_IS_IN);
            let line = "+\\send_raw 0 xfe:xfe:xaa:xaa:xfd\n";
            let _ = self.command_lines(line, Some(PTT_DEADLINE_MS), None, 3, true, false);
        }
        Ok(bytes)
    }

    /// Behind a mode the radio took: its DATA flag, on for a data mode and off for voice, where
    /// Hamlib does not send it ([`Self::set_civ_data_flag`]). Never while keyed.
    ///
    /// Not taken, it is asked once more at once, because a band change on the FT screens does not
    /// look at what its second mode write answered. Each time not taken changes the length asked
    /// for: 14 bytes are the question's echo and the answer, 6 the answer alone, on a cable that
    /// hides the echo, and a length too long waits out Hamlib's timeout (2 s). Not taken 6 times in
    /// a row, it is never sent again on this link: the radio is driven as Hamlib drives it.
    fn write_data_flag(
        &mut self,
        mode: &str,
        permission: Option<&WritePermission>,
    ) -> std::io::Result<()> {
        let data = mode.starts_with("PKT");
        let has_flag = data || matches!(mode, "USB" | "LSB" | "AM" | "FM");
        let Some(addr) = self
            .civ_data_flag
            .filter(|_| has_flag && !self.keyed && self.civ_data_missed < 6)
        else {
            return Ok(());
        };
        let answer = |code: &str| format!("0xfe 0xfe 0xe0 0x{addr:02x} {code} 0xfd");
        for _ in 0..2 {
            let until = ["14", "6"][usize::from(self.civ_data_missed % 2)];
            let body = format!("x1a:x06:x0{}", u8::from(data));
            let said = self.ask_icom_raw(addr, &body, until, 2_500, permission);
            let bytes = said.as_deref().unwrap_or("");
            if bytes.ends_with(&answer("0xfb")) {
                self.civ_data_missed %= 2; // the length that fits stays
                return Ok(());
            }
            // Bytes of the dial it sends while its knob turns say nothing about the length that fits,
            // nor about the radio.
            let echo = until == "6" && bytes.starts_with(&format!("0xfe 0xfe 0x{addr:02x}"));
            if bytes.is_empty() || echo || bytes.ends_with(&answer("0xfa")) {
                self.civ_data_missed += 1;
            }
            said?;
        }
        Err(std::io::ErrorKind::TimedOut.into())
    }

    /// Apply FM repeater settings: shift direction (`R`), offset magnitude (`O`), and
    /// CTCSS tone (`C`, and `U TONE` on a radio that switches its tone apart from its frequency,
    /// [`Self::learn_tone_switch`]). Every command is still ATTEMPTED when the one before it
    /// was refused — a rig that supports shift but not CTCSS must still get its shift — but
    /// the outcome is now REPORTED: taken only when every command sent was accepted. One the radio
    /// does not answer ends the push: the link is not there for the rest either.
    /// No-op (and taken) without a CAT control channel; `tone_hz` 0 disables CTCSS.
    /// Call after a successful FM `set_mode` (the connection is live).
    ///
    /// ⚠️ IT USED TO SWALLOW ALL THREE RESULTS AND ALWAYS ANSWER `Ok(())`, which is what
    /// made #319 ("TONE stopped working on the VHF memories, a restart cleared it")
    /// possible: the radio loop records the config as applied the instant it is sent, so a
    /// tone the rig refused — or never answered — was booked as delivered and never sent
    /// again for the rest of the session. A restart was the only thing that cleared the
    /// belief, which is exactly what the reporter found. The caller needs to be able to
    /// tell "the machine's settings are current" from "we said the words".
    pub fn push_fm_repeater(&mut self, shift: &str, offset_hz: i64, tone_hz: f32) -> RepeaterPush {
        if self.control.is_none() {
            return RepeaterPush::Taken;
        }
        // Not known to be on until its own lines are in.
        self.tone_switched(false);
        let sign = tempo_app::settings::rptr_shift_sign(shift);
        RepeaterPush::of(self.cat(&rptr_shift_line(shift)))
            .leaves(&mut self.held.sign, sign)
            .and(|| {
                if offset_hz <= 0 {
                    return RepeaterPush::Taken;
                }
                RepeaterPush::of(self.set_rptr_offset(offset_hz))
                    .leaves(&mut self.held.offset_hz, offset_hz)
            })
            .and(|| self.set_repeater_tone(tone_hz))
    }

    /// Nexus is about to leave the VFO in use, with the shift it sent there: take that off, so that no VFO
    /// not in use keeps one. `false` = the radio has none from Nexus, and nothing was sent.
    pub fn take_shift_off(&mut self) -> bool {
        let shifted = self.held.sign.all().any(|sign| *sign != 0);
        if shifted {
            let mut off = || {
                RepeaterPush::of(self.cat(&rptr_shift_line("simplex")))
                    .leaves(&mut self.held.sign, 0)
            };
            // Once more where the radio gave no answer: the VFO left would keep the shift.
            if off() == RepeaterPush::Silent {
                off();
            }
        }
        shifted
    }

    /// [`Self::push_fm_repeater`]: did the radio take all of it?
    pub fn set_fm_repeater(&mut self, shift: &str, offset_hz: i64, tone_hz: f32) -> bool {
        self.push_fm_repeater(shift, offset_hz, tone_hz) == RepeaterPush::Taken
    }

    fn set_repeater_tone(&mut self, tone_hz: f32) -> RepeaterPush {
        let told = if self.tone_switch != Some(true) {
            RepeaterPush::of(self.cat(&ctcss_line(tone_hz)))
        } else if tone_hz > 0.0 {
            // Switched on only once its frequency is in, or the radio would send the tone it held.
            match RepeaterPush::of(self.cat(&ctcss_line(tone_hz))) {
                RepeaterPush::Taken => RepeaterPush::of(self.cat(&func_line("TONE", 1))),
                not_in => not_in,
            }
        } else {
            // Never `C 0` here: it sends an Icom 0.0 Hz and a Kenwood a number past its list. The
            // tone squelch has a switch of its own, and left on it mutes a channel with no tone.
            RepeaterPush::of(self.cat(&func_line("TONE", 0))).and(|| {
                if !self.tone_squelch_switch {
                    return RepeaterPush::Taken;
                }
                RepeaterPush::of(self.cat(&func_line("TSQL", 0)))
            })
        };
        self.tone_switched(told == RepeaterPush::Taken && tone_hz > 0.0);
        if told == RepeaterPush::Refused && tone_hz > 0.0 {
            self.held.tone_tenths = None; // its frequency may be in, and only the switch refused
        }
        match told {
            RepeaterPush::Taken => self.held.tone_tenths = Some(tone_tenths(tone_hz)),
            RepeaterPush::Refused => {}
            RepeaterPush::Silent => self.held.tone_tenths = None,
        }
        told
    }

    /// What the radio holds of a repeater, as far as it has said.
    pub fn held_repeater(&self) -> &HeldRepeater {
        &self.held
    }

    /// …as it said on the link before this one.
    pub fn set_held_repeater(&mut self, held: HeldRepeater) {
        self.held = held;
    }

    /// A repeater was just written, and its tone switched on by `U TONE 1` or not (`on`).
    fn tone_switched(&mut self, on: bool) {
        self.tone_on = on && self.tone_switch == Some(true);
        self.tone_dropped = false;
    }

    /// Has a dial written since the repeater switched its tone off, on a radio that does that? The
    /// repeater itself still stands, so only the switch is due ([`Self::switch_tone_on_again`]).
    pub fn tone_dropped(&self) -> bool {
        self.tone_dropped
    }

    /// Switch on again a tone the dial switched off. Not taken, it is still due.
    pub fn switch_tone_on_again(&mut self) -> RepeaterPush {
        let told = RepeaterPush::of(self.cat(&func_line("TONE", 1)));
        self.tone_dropped = told != RepeaterPush::Taken;
        if self.tone_dropped {
            self.held.tone_tenths = None;
        }
        told
    }

    /// Stop asking for it: the radio did not take it. The next dial change asks again.
    pub fn give_up_dropped_tone(&mut self) {
        self.tone_dropped = false;
    }

    /// May this radio's tone be switched by `U TONE`: known to be, or not asked yet and an Icom, a
    /// Kenwood or a shared rigctld (NET rigctl, model 2) that may drive one?
    pub(crate) fn tone_switch_possible(&self) -> bool {
        self.tone_switch
            .unwrap_or(matches!(self.hamlib_model, 2 | 2000..=3999))
    }

    /// Ask the radio, once per connection, whether its tone is switched apart from its frequency
    /// ([`crate::baud_ladder::tone_switched_apart`]), for [`Self::set_fm_repeater`] and the Remote
    /// one. `false` = not answered, or only in part, so it is still not known; a radio that cannot
    /// be one is never asked.
    pub(crate) fn learn_tone_switch(&mut self) -> bool {
        if self.tone_switch.is_none() && self.tone_switch_possible() {
            let Ok(dump) = self.command_multiline("\\dump_caps\n") else {
                // A shared server that never answers this (it need not be Hamlib's) is sent `C` as
                // before. Asked twice: one silence may be a link lost for a moment.
                return self.hamlib_model == 2
                    && std::mem::replace(&mut self.tone_switch_unanswered, true);
            };
            self.tone_switch = crate::baud_ladder::tone_switched_apart(&dump);
            self.tone_drops = crate::baud_ladder::tone_dropped_by_dial(&dump);
            self.tone_squelch_switch = crate::baud_ladder::tone_squelch_switched_apart(&dump);
            if self.tone_switch.is_none() {
                // The rest of a list cut short may still be on its way: never the next answer.
                self.drop_connection();
            }
            return self.tone_switch.is_some();
        }
        true
    }

    /// The repeater offset magnitude, as `O <hz>`, except on an FTX-1 on 2 m or 70 cm, whose offset
    /// menu is written directly because the bundled Hamlib writes it in the wrong unit (#642,
    /// [`FTX1_RPTR_OFFSET_BROKEN_HAMLIB`]). Like Hamlib's own driver, the FTX-1 path reads the
    /// dial first to know which band's menu to write; a dial it cannot read leaves the offset
    /// unsaid (`false`) rather than sent in a unit meant for another band.
    fn set_rptr_offset(&mut self, offset_hz: i64) -> std::io::Result<()> {
        if self.hamlib_model == crate::rigmodels::FTX1 {
            let dial_hz = self.read_freq()?;
            if let Some(write) = ftx1_rptr_offset_menu_write(dial_hz, offset_hz) {
                return if write.is_some_and(|raw| self.send_raw_set(&raw)) {
                    Ok(())
                } else {
                    Err(std::io::Error::other("the offset menu was not written"))
                };
            }
        }
        self.cat(&rptr_offset_line(offset_hz))
    }

    /// Whether a CAT control channel is configured (so the freq/mode/CAT verbs are
    /// live). Lets callers distinguish "no CAT" from "CAT present but the rig is mute".
    pub fn has_control(&self) -> bool {
        self.control.is_some()
    }

    /// The CAT control channel's `host:port`, `None` without one.
    pub fn control_addr(&self) -> Option<&str> {
        self.control.as_deref()
    }

    /// Probe the rig by reading its current dial frequency (Hz) over CAT — the
    /// basis of a WSJT-X-style "Test CAT". Connects to rigctld and sends `f`,
    /// which replies with the frequency on its own line. Returns a descriptive
    /// error when rigctld is unreachable (connection refused) or the rig itself
    /// doesn't answer (bad baud / serial port / CAT disabled → no numeric reply).
    /// Only valid with a CAT control channel.
    /// Read a rig LEVEL (e.g. "RFPOWER" → 0.0–1.0) via rigctld `l NAME`.
    /// CAT-only; errors on FakeIt/none like `read_freq`.
    ///
    /// ⚠️ A level this link must never read errors without a byte on the wire — see
    /// [`Self::set_never_send`].
    pub fn read_level(&mut self, name: &str) -> std::io::Result<f32> {
        if self.control.is_none() {
            return Err(std::io::Error::other("not a CAT rig"));
        }
        let reply = self.command(&format!("l {name}\n"))?;
        reply
            .lines()
            .find_map(|l| l.trim().parse::<f32>().ok())
            .filter(|v| v.is_finite() && (0.0..=1.0).contains(v))
            .map(|v| self.level_as_read(name, v))
            .ok_or_else(|| std::io::Error::other("no level in reply"))
    }

    /// Read the rig's S-meter (dB relative to S9) via rigctld `l STRENGTH`. CAT-only;
    /// `None` on VOX/serial or no numeric reply. Unlike [`Rig::read_level`], STRENGTH is a
    /// signed dB value, not a 0.0–1.0 fraction (parsing/bounds live in [`parse_smeter_db`]).
    pub fn read_smeter_db(&mut self) -> Option<i32> {
        self.control.as_ref()?;
        let reply = self.command("l STRENGTH\n").ok()?;
        parse_smeter_db(&reply)
    }

    /// Read the rig's OWN PTT state via rigctld `t` — is the transmitter keyed, by anyone?
    /// This is how radio-side keying (mic PTT, a straight key) becomes visible at all: every
    /// other TX indication in the app reports what NEXUS keyed (#57 — an FTdx10 keyed from
    /// the mic showed RX and no meters, because nothing ever asked the rig). CAT-only;
    /// `None` on VOX/serial, a link hiccup, or a non-numeric reply — the caller keeps the
    /// last known state rather than flapping the indicator on one lost poll. Read-only:
    /// this path never writes `T`, so it cannot key or unkey anything.
    pub fn read_ptt(&mut self) -> Option<bool> {
        self.control.as_ref()?;
        let reply = self.command("t\n").ok()?;
        reply
            .lines()
            .find_map(|l| l.trim().parse::<u8>().ok())
            .map(|v| v != 0)
    }

    /// Read a transmit METER as a raw float via rigctld `l NAME` — unlike [`Rig::read_level`]
    /// this does NOT clamp to 0..1, so it works for SWR (1.0–6.0), Po watts, and COMP dB.
    /// CAT-only; `None` on VOX/serial or no finite numeric reply (e.g. the rig ignores the
    /// read while receiving). Used for SWR/ALC/RFPOWER_METER/COMP_METER.
    pub fn read_meter_f32(&mut self, name: &str) -> Option<f32> {
        self.read_meter_f32_within(name, None)
    }

    /// [`read_meter_f32`] with a caller-chosen deadline (ms). The tune-time meter poll uses a
    /// short one: a read that outlasts the tune carrier's audio lead would gap the carrier, so
    /// it is abandoned (the stream drops and reconnects on the next command) rather than
    /// waited for. `None` = the transport's normal deadline.
    pub fn read_meter_f32_within(&mut self, name: &str, deadline_ms: Option<u64>) -> Option<f32> {
        match self.read_meter_within(name, deadline_ms) {
            MeterRead::Value(v) => Some(v),
            MeterRead::Refused | MeterRead::Missed => None,
        }
    }

    /// [`read_meter_f32_within`], telling a REFUSAL from a miss: the forward-power read needs to
    /// know whether the rig has no such meter at all (#489).
    pub fn read_meter_within(&mut self, name: &str, deadline_ms: Option<u64>) -> MeterRead {
        if self.control.is_none() {
            return MeterRead::Missed;
        }
        let line = format!("l {name}\n");
        let reply = match deadline_ms {
            Some(ms) => self.command_ending_by(&line, ms),
            None => self.command(&line),
        };
        let Ok(reply) = reply else {
            return MeterRead::Missed;
        };
        if let Some(v) = reply
            .lines()
            .find_map(|l| l.trim().parse::<f32>().ok())
            .filter(|v| v.is_finite() && *v >= 0.0)
        {
            return MeterRead::Value(self.level_as_read(name, v));
        }
        if reply.lines().any(|l| METER_REFUSALS.contains(&l.trim())) {
            MeterRead::Refused
        } else {
            MeterRead::Missed
        }
    }

    /// Read a rig CAT function state (e.g. "NB", "NR", "ANF", "COMP", "VOX") via rigctld
    /// `u FUNC`. CAT-only; `None` on VOX/serial, an unsupported func, or a link hiccup — the
    /// caller keeps the last known state rather than flickering the toggle.
    pub fn read_func(&mut self, token: &str) -> Option<bool> {
        self.control.as_ref()?;
        let reply = self.command(&format!("u {token}\n")).ok()?;
        parse_func_reply(&reply)
    }

    /// Enable/disable a rig CAT function via rigctld `U FUNC <0|1>`. CAT-only; `Ok(())` on
    /// `RPRT 0`, else an error (unsupported func or link failure).
    ///
    /// The receive-side funcs this serves do not care WHY it failed. The one that does — the
    /// ATU, which keys the transmitter — calls [`Self::set_func_value`] and reads the
    /// [`FuncSet`] verdict itself.
    pub fn set_func(&mut self, token: &str, on: bool) -> std::io::Result<()> {
        match self.set_func_value(token, u8::from(on)) {
            FuncSet::Ok => Ok(()),
            FuncSet::Refused(why) | FuncSet::Uncertain(why) => Err(std::io::Error::other(why)),
        }
    }

    /// `U FUNC <n>` with an arbitrary value — because `RIG_FUNC_TUNER` is NOT a boolean.
    ///
    /// Hamlib carries this value through UNCHANGED to the backend, verified in its source rather
    /// than assumed: `tests/rigctl_parse.c` reads it with `sscanf(arg2, "%d", &func_stat)`, and
    /// `src/settings.c::rig_set_func` hands it straight to `caps->set_func(rig, vfo, func,
    /// status)` with no clamping on the way. What each BACKEND then does with it differs, which
    /// is the whole reason this entry point exists — see [`ATU_START_TUNE`].
    pub fn set_func_value(&mut self, token: &str, value: u8) -> FuncSet {
        if self.control.is_none() {
            // Nothing was written, so nothing is acting on it — a refusal, not uncertainty.
            return FuncSet::Refused("not a CAT rig".into());
        }
        let line = func_line(token, value);
        // Refused before the wire, so nothing is acting on it: a refusal, like the one above, and
        // never the `Uncertain` below — which would stand an FT QSO down for a tune-up that never
        // started (the FTX-1's `U TUNER` is a menu write, #385).
        if let Some(why) = self.refused_line(&line) {
            return FuncSet::Refused(why);
        }
        if token == "TUNER" {
            // A tune-up: the radio keys itself.
            self.hold_smeter_reader();
            // 0 takes the tuner out of line and 1 puts it in: neither keys.
            if value >= ATU_START_TUNE {
                if let Err(why) = self.last_look() {
                    return FuncSet::Refused(why.to_string());
                }
            }
        }
        match self.command(&line) {
            Ok(reply) if reply_ok(&reply) => FuncSet::Ok,
            // The rig ANSWERED, and said no. That is a fact about the radio.
            Ok(reply) => FuncSet::Refused(match rprt_code(&reply) {
                Some(code) => format!("the rig answered RPRT {code} to {token} {value}"),
                None => format!("the rig answered {reply:?} to {token} {value}"),
            }),
            // ⚠️ EVERY OTHER OUTCOME IS UNCERTAIN, and deliberately so: `command` writes the
            // line BEFORE it waits, so a deadline, a dropped stream or a half-open link all
            // leave a command on the wire that the radio may be acting on this second. The
            // caller decides what to do with that; what it must not do is call it a refusal.
            Err(e) => FuncSet::Uncertain(format!("no verdict on {token} {value}: {e}")),
        }
    }

    pub fn read_freq(&mut self) -> std::io::Result<u64> {
        self.read_freq_within(None)
    }

    /// [`Self::read_freq`] that must END by `deadline_ms` (`None`: the transport's deadline, as
    /// `read_freq`), each socket read waiting only for what is left of it, as the meter reads
    /// bounded by an over's end do ([`Self::read_meter_within`]). A read that does not end by it
    /// is abandoned, as theirs are.
    pub fn read_freq_within(&mut self, deadline_ms: Option<u64>) -> std::io::Result<u64> {
        if self.control.is_none() {
            return Err(std::io::Error::other("not a CAT rig"));
        }
        let reply = match deadline_ms {
            Some(ms) => self.command_ending_by("f\n", ms)?,
            None => self.command("f\n")?,
        };
        let hz = reply.lines().find_map(hz_in_line).filter(|hz| *hz > 0);
        self.note_dial_read(hz);
        hz.ok_or_else(|| match rprt_code(&reply) {
            Some(code) if rprt_is_link_fault(code) => std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                format!("the rig did not answer the frequency read (Hamlib RPRT {code})"),
            ),
            _ => std::io::Error::other(format!(
                "rig did not return a frequency (reply {reply:?}) — check the serial port, \
                     baud rate, and that CAT/CI-V is enabled on the rig"
            )),
        })
    }

    /// What a dial read (`hz`, `None` for none) says about the split writes confirmed earlier: a
    /// dial somewhere else than where they were confirmed (the operator's knob, a band change at
    /// the radio) means what VFO B holds is no longer known.
    pub(crate) fn note_dial_read(&mut self, hz: Option<u64>) {
        if hz.is_none_or(|hz| {
            self.split_confirmed
                .as_ref()
                .is_some_and(|c| c.rx_dial != hz)
        }) {
            self.split_confirmed = None;
        }
    }

    /// Read the rig's current mode (e.g. "USB"/"CW"). `None` if not a CAT rig or the
    /// rig didn't answer. The `m` reply is the mode on one line, passband on the next.
    pub fn read_mode(&mut self) -> Option<String> {
        self.read_mode_passband().0
    }

    /// Read the rig's mode + RX passband (Hz) from ONE `m` reply. CAT-only.
    ///
    /// ⚠️ **Both lines are read here, and that is load-bearing rather than tidy.** The previous
    /// wording called the passband "opportunistic — a networked chain that splits the two lines
    /// just surfaces the width on a later poll (the pre-command drain flushes the stray line so
    /// it never poisons the next command)". The parenthetical was false, and CI proved it: the
    /// drain is non-blocking, so a second line still in flight survives it and is read as the
    /// NEXT command's answer. See [`command_expecting`], which carries the measurement. Leaving
    /// nothing behind is also what the [`command`] header calls a TX-safety invariant — the
    /// desync it names is "a keyed rig read as PTT ok".
    pub fn read_mode_passband(&mut self) -> (Option<String>, Option<u32>) {
        if self.control.is_none() {
            return (None, None);
        }
        match self.command_expecting("m\n", 2) {
            Ok(reply) => parse_mode_passband(&reply),
            Err(_) => (None, None),
        }
    }

    /// Set the RX passband width (Hz) by re-issuing the current mode with the new width — Hamlib
    /// carries filter width as the 2nd arg of set_mode (there is no portable bandwidth level).
    /// CAT-only. The caller passes the current mode (the loop tracks it).
    pub fn set_passband(&mut self, mode: &str, hz: u32) -> std::io::Result<()> {
        self.set_mode(mode, hz as i32)
    }

    /// Send a RAW CAT command string straight to the rig via rigctld's `w` (send_cmd) and
    /// return the rig's reply. This BYPASSES Hamlib's mode abstraction AND its mode cache —
    /// `read_mode` (the `m` command) can return the mode Hamlib *thinks* it set even when the
    /// rig never moved, whereas e.g. raw Yaesu `MD0;` returns the rig's TRUE current mode code
    /// off the wire. Diagnostic-only; `None` if not a CAT rig or no reply.
    /// Send a raw CAT string that the rig does NOT answer — a SET.
    ///
    /// ⛔ **NEVER THROUGH `w`.** rigctld's `w` (send_cmd) writes the string and then waits for
    /// the radio's reply for the radio's whole read timeout, holding the port, and a Yaesu never
    /// answers a set (Hamlib 4.7.1 `tests/rigctl_parse.c` `send_cmd`: `read_string(rp, buf,
    /// rxbytes, …)` runs for a set too; `.timeout` is 1000 ms on the FT-710, 2000 ms on the
    /// FTDX101, FTDX10, FT-991, FT-891 and FTX-1). Every command after it, the next `T 0`
    /// included, waited that long: Stop TX on an FT-710 reached the radio 2.06 s late behind the
    /// two `KY` playback stops, 4.18 s on an FTX-1, against a real rigctld (4.7.1 and 4.5.5).
    ///
    /// `W <cmd> 0` (send_cmd_rx) is the same write with a reply length of zero, and Hamlib
    /// reads nothing for it (`read_string_generic` returns at once for `rxmax < 1`, iofunc.c).
    /// rigctld then answers with one terminator, a NUL on 4.7.1 and a newline on 4.5.5, which
    /// `command_inner` takes as a whole reply, so nothing is left in the socket either. The
    /// deadline is the PTT one: like a key, this waits for rigctld and never for the radio.
    ///
    /// Returns whether rigctld took the line — NOT whether the radio honoured it, which nothing
    /// on this path can know. The caller confirms by reading the value back.
    pub fn send_raw_set(&mut self, raw: &str) -> bool {
        self.raw_set(raw, false)
    }

    /// [`Self::send_raw_set`] for a STOP (a radio's own CW playback stop): written behind any
    /// answer a late key still owes, never held back by it ([`Self::command_lines`]).
    pub fn send_raw_stop(&mut self, raw: &str) -> bool {
        self.raw_set(raw, true)
    }

    /// Send the CW playback stops `stops` once more [`CW_STOP_AGAIN`] from now: a word Hamlib was
    /// still handing the radio at the first one starts playing after it. Kept here, with the radio
    /// it is for, so no other radio is ever sent it. New CW drops it ([`Self::send_morse`]).
    pub fn stop_cw_again(&mut self, stops: &'static [&'static str]) {
        self.cw_stop_again =
            (!stops.is_empty()).then(|| (std::time::Instant::now() + CW_STOP_AGAIN, stops));
    }

    /// The second stop, once due. `on_air`: something else has keyed since, so it is dropped: no
    /// command goes in front of that over's unkey.
    pub fn poll_cw_stop_again(&mut self, on_air: bool) {
        if on_air {
            self.cw_stop_again = None;
        }
        if let Some((_, stops)) = self
            .cw_stop_again
            .take_if(|(due, _)| *due <= std::time::Instant::now())
        {
            for stop in stops {
                self.send_raw_stop(stop);
            }
        }
    }

    fn raw_set(&mut self, raw: &str, ordered: bool) -> bool {
        if self.control.is_none() {
            return false;
        }
        self.split_confirmed = None;
        self.split_off_confirmed = false;
        self.command_lines(
            &format!("W {raw} 0\n"),
            Some(PTT_DEADLINE_MS),
            None,
            1,
            false,
            ordered,
        )
        .is_ok_and(|reply| raw_set_taken(&reply))
    }

    pub fn send_raw(&mut self, raw: &str) -> Option<String> {
        self.send_raw_within(raw, None)
    }

    /// [`Self::send_raw`] with a caller-chosen deadline (ms), for a read made while a tune carrier
    /// plays: the bound [`Self::read_meter_f32_within`] gives the tune-time meter poll. `None` =
    /// the transport's normal deadline.
    pub fn send_raw_within(&mut self, raw: &str, deadline_ms: Option<u64>) -> Option<String> {
        self.control.as_ref()?;
        // ⚠️ A raw READ keeps a split off the radio confirmed: the TX ALC poll (`RM4;`), the
        // scope's span (`SS05;`, `SS06;`), the temperature, filter, mode and EX menu reads, the
        // `ID;` probe and SmartSDR CAT's VFO A read in split (`FA;`) are every caller, all reads. Forgetting it here sent split off again after
        // every over. A raw write goes through `raw_set`, which forgets it.
        let line = format!("w {raw}\n");
        let reply = match deadline_ms {
            Some(ms) => self.command_ending_by(&line, ms),
            None => self.command(&line),
        }
        .ok()?;
        // `str::trim` does NOT remove a NUL — it is not whitespace — so trim it explicitly or every
        // caller gets "MD02;\0" and has to know that. The rig's own terminator (`;`) is left alone:
        // callers parse the rig's string, not a cleaned-up version of it.
        let trimmed = reply.trim_matches(|c: char| c == '\0' || c.is_whitespace());
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    }

    /// A raw question the radio may leave unanswered, with nothing keyed. rigctld then holds the line for
    /// the radio's whole timeout, and any line behind it would keep the radio loop waiting, and with it
    /// a Stop TX. So the wait ends at [`FAST_LINK_DEADLINE_MS`] on every link, a slow one too, and until the
    /// line is free only key lines and stops go out ([`Self::command_lines`]).
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn ask_raw(&mut self, raw: &str) -> Option<String> {
        if self.line_is_held() {
            return None;
        }
        let asked = std::time::Instant::now();
        let said = self.send_raw_within(raw, Some(FAST_LINK_DEADLINE_MS));
        if self.control.is_some() && self.stream.is_none() {
            self.held_until = Some(asked + Duration::from_millis(UNANSWERED_ASK_HOLDS_MS));
        }
        said
    }

    /// Does rigctld still hold the line for a question left unanswered ([`Self::ask_raw`])? The radio
    /// loop then writes and reads nothing, so none of it counts as a miss of the link's.
    pub(crate) fn line_is_held(&self) -> bool {
        (self.held_until).is_some_and(|until| std::time::Instant::now() < until)
    }

    // --- the all-mode (phone/CW) control surface. All CAT-only (no-op otherwise). ---

    /// Set split on/off and which VFO transmits (DX pileups). `tx_vfo` e.g. "VFOB".
    pub fn set_split(&mut self, on: bool, tx_vfo: &str) -> std::io::Result<()> {
        if self.control.is_some() {
            self.split_writes += 1;
        }
        self.cat(&split_line(on, tx_vfo))
    }
    /// How many `S` lines have been sent on this rig, answered or not: Hamlib's Icom backend
    /// selects the receive VFO before it sends the split command, so even a refused `S` may
    /// have moved the radio to VFO A.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn split_writes(&self) -> u64 {
        self.split_writes
    }
    /// Has an `S` line gone out on this connection since this was last asked?
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn takes_new_split_writes(&mut self) -> bool {
        std::mem::replace(&mut self.split_writes_seen, self.split_writes) < self.split_writes
    }
    /// Split on for Split Operation's over, through [`Self::set_split`], noting in
    /// [`Self::tx_split_held`] that the radio has Nexus's split. An answer that is not `RPRT 0` is an
    /// `Err` as there, but only a refusal the radio gave (an `RPRT` code that is not a link fault)
    /// or a line never sent leaves the split not held. No answer by the deadline, an empty or
    /// unreadable reply, or Hamlib's "the rig did not answer" may have been taken late, so it is
    /// held, and its release is owed as for a split taken.
    pub(crate) fn hold_split_on(&mut self, tx_vfo: &str) -> std::io::Result<()> {
        if self.control.is_none() {
            self.tx_split_held = true;
            return Ok(());
        }
        let line = split_line(true, tx_vfo);
        self.split_confirmed = None;
        self.split_off_confirmed = false;
        self.split_writes += 1;
        let (sent, refused) = match self.command(&line) {
            Ok(reply) => (
                Self::cat_reply(&line, &reply),
                rprt_code(&reply).is_some_and(|code| !rprt_is_link_fault(code)),
            ),
            Err(e) => {
                let never_sent = e.kind() == std::io::ErrorKind::Unsupported;
                (Err(e), never_sent)
            }
        };
        if sent.is_ok() || !refused {
            self.tx_split_held = true;
        }
        sent
    }
    /// [`Self::set_split`], with `Ok(false)` where the link says split cannot be controlled at all
    /// (`RPRT -11`, Hamlib's `RIG_ENAVAIL`, or `RPRT -4`, `RIG_ENIMPL`) rather than an error. Any
    /// other answer that is not `RPRT 0`, or none by the deadline, is an `Err`. WSJT-X takes those two
    /// as done when it leaves split (`Transceiver/HamlibTransceiver.cpp:1022-1033`), so fake split
    /// and no split keep working on a rig that has no split.
    pub fn set_split_where_available(&mut self, on: bool, tx_vfo: &str) -> std::io::Result<bool> {
        if self.control.is_none() {
            return Ok(true);
        }
        let line = split_line(on, tx_vfo);
        self.split_confirmed = None;
        self.split_off_confirmed = false;
        self.split_writes += 1;
        let reply = self.command(&line)?;
        if matches!(rprt_code(&reply), Some(-11 | -4)) {
            // No split to control: none to be in, so off is as good as confirmed.
            self.split_off_confirmed = !on;
            return Ok(false);
        }
        Self::cat_reply(&line, &reply).map(|()| {
            self.split_off_confirmed = !on;
            true
        })
    }
    /// Read the radio's split for Split Operation Fake It now (`s`) and say what it answered
    /// ([`SplitRead`]). Nothing about split is written, exactly as WSJT-X 3.0.2, whose Fake It hands
    /// the rig no split and no TX frequency (`Transceiver/EmulateSplitTransceiver.cpp:36-40`) and
    /// stops TX when the split it reads is on ("Emulated split mode requires rig to be in simplex
    /// mode", `:50-53`). What was last seen, and whether a key may go, is the radio loop's, kept
    /// with the radio ([`crate::fake_it_split::FakeItSplit`]); `seen_on` is that.
    ///
    /// An answer off settles the split on this connection ([`Self::split_off_confirmed`]), so a
    /// key does not read it again; on unsettles it. A read that does not answer (an `RPRT` code, or
    /// no answer by the link's deadline) is taken as the split was last seen, as WSJT-X's poll
    /// takes any answer but `RIG_OK`, a timeout included, for "can't do on this rig" and carries on
    /// "based on prior commands" (`Transceiver/HamlibTransceiver.cpp:1152-1159`): with the split
    /// last seen off, the link is not asked again on this connection ([`Self::split_unreadable`]),
    /// as WSJT-X stops asking (`split_query_works_ = false`) until it reopens its rig (`:651`).
    ///
    /// A read that gets no answer in time drops the connection ([`Self::command_lines`]), and that
    /// drop is the read's own, not a reopen: a link that does not answer the read is not asked
    /// again, through the new connection the next command opens. A read whose connection was
    /// closed or could not be opened under it, or that never went out (answers to late keys still
    /// owed ahead of it, past its deadline), is no answer about the split, and marks nothing.
    ///
    /// Not sent at all ([`SplitRead::NotAsked`]) with no CAT link, while keyed, or on a link marked
    /// unreadable.
    ///
    /// ⛔ IT ENDS BY ITS DEADLINE ([`Self::command_ending_by`]'s strict form, for the two-line
    /// answer): the radio loop starts it no closer to a slot boundary than that, so a read that
    /// gets no answer is over before a key on the boundary (`RadioLoop::split_off_due`).
    ///
    /// ⛔ NEVER WHILE THE RADIO MAY BE TRANSMITTING (`keyed`): no read may hold up an unkey.
    pub(crate) fn fake_it_read_split(&mut self, seen_on: bool) -> SplitRead {
        if self.control.is_none() || self.keyed || self.split_unreadable {
            return SplitRead::NotAsked;
        }
        let drops = self.connection_drops;
        let read = self.command_lines("s\n", None, None, 2, true, false);
        // The connection went under the read without Nexus giving up on it: closed, broken, or
        // never opened. Not an answer about the split, so the next connection asks.
        let lost =
            self.connection_drops != drops && read.as_ref().is_err_and(|e| !deadline_passed(e));
        // The read never went out: every failure after the line is written drops the connection
        // (`command_lines`), and one before it (answers to late keys still owed, past the read's
        // deadline) does not. The radio was not asked, so nothing is learned about it.
        let unsent = self.connection_drops == drops && read.is_err();
        match read.ok().as_deref().and_then(split_reply) {
            Some((on, _)) => {
                self.split_off_confirmed = !on;
                if on {
                    tempo_core::applog::info(
                        "tx",
                        "Split Operation Fake It: the radio's split reads on; not keying",
                    );
                }
                SplitRead::Answered(on)
            }
            None => {
                if !seen_on && !lost && !unsent {
                    self.split_unreadable = true;
                    self.split_off_confirmed = true;
                }
                tempo_core::applog::info(
                    "tx",
                    &format!(
                        "Split Operation Fake It: the radio's split could not be read; taken as \
                         last seen ({})",
                        if seen_on {
                            "on, asked again later"
                        } else if lost {
                            "off, the connection lost, asked again on the next"
                        } else if unsent {
                            "off, not asked behind answers still owed, asked again later"
                        } else {
                            "off, not asked again on this connection"
                        }
                    ),
                );
                SplitRead::NoAnswer
            }
        }
    }
    /// Set the split (TX) frequency in Hz.
    pub fn set_split_freq(&mut self, hz: u64) -> std::io::Result<()> {
        self.cat(&split_freq_line(hz))
    }
    /// The CTCSS tone alone (`C`, 0 = off) into the VFO selected. The repeater Nexus holds the radio
    /// to is untouched by it ([`Self::held_repeater`]).
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn write_tone(&mut self, tone_hz: f32) -> std::io::Result<()> {
        self.cat(&ctcss_line(tone_hz))
    }
    /// Read the rig's CURRENT split state via rigctld `s` (get_split_vfo) — is split on, and
    /// which VFO transmits. The reply is two lines: `0|1` then the TX VFO name.
    ///
    /// ⚠️ THIS EXISTS SO SPLIT CAN BE RESTORED RATHER THAN FORCED OFF. `Rig` had no split getter
    /// at all, so the loop's teardown wrote an absolute `S 0 VFOA` — which on a multi-client
    /// radio (a Flex with SmartSDR beside us, or any rig where the operator set split at the
    /// front panel) silently cancelled a split Nexus never turned on. 2026-08-17 Flex audit,
    /// wave-2 #22.
    ///
    /// CAT-only; `None` on VOX/serial, a link hiccup, or a reply we cannot parse — and a `None`
    /// means the caller must keep today's behaviour rather than guess at a state it never read.
    pub fn read_split(&mut self) -> Option<(bool, String)> {
        self.control.as_ref()?;
        // Two lines, for the same reason `m` reads two: a split reply would otherwise leave the
        // VFO name in the socket for the next command to read as its own answer.
        let reply = self.command_expecting("s\n", 2).ok()?;
        split_reply(&reply)
    }
    /// [`Self::read_split`], with the transmitting VFO as the radio named it, or `None` beside the
    /// flag where it named none ([`split_reply_as_said`]).
    pub fn read_split_as_said(&mut self) -> Option<(bool, Option<String>)> {
        self.control.as_ref()?;
        let reply = self.command_expecting("s\n", 2).ok()?;
        split_reply_as_said(&reply)
    }
    /// How long Hamlib may answer a read from its memory instead of from the radio (rigctld's
    /// `\set_cache`, Hamlib 4.0 on); 0 = never. It asks nothing of the radio. `Ok` when rigctld
    /// answered, whatever it said: one that does not know the command has nothing to turn off.
    pub fn set_hamlib_memory(&mut self, ms: u32, deadline_ms: Option<u64>) -> std::io::Result<()> {
        self.command_with_deadline(&format!("\\set_cache {ms}\n"), deadline_ms)
            .map(|_| ())
    }
    /// Read the split (TX) frequency in Hz via rigctld `i` (get_split_freq) — the other half of
    /// what a restore needs: `set_split_freq` overwrites the TX VFO's frequency with no snapshot,
    /// so even restoring split=ON would leave the operator's TX frequency clobbered.
    /// CAT-only; `None` on VOX/serial or a non-numeric reply.
    pub fn read_split_freq(&mut self) -> Option<u64> {
        self.control.as_ref()?;
        let reply = self.command("i\n").ok()?;
        reply.lines().find_map(hz_in_line).filter(|hz| *hz > 0)
    }
    /// Set the split (TX) VFO's mode + passband — the transmit-side twin of
    /// [`Self::set_mode`], which only ever reaches the RX VFO. A BLANK mode is a
    /// no-op for the same reason it is there: the caller is choosing to obey the
    /// radio. Rig rejections surface as `Err` (many backends do not implement
    /// `X` at all), so the caller can say so rather than assume it landed.
    pub fn set_split_mode(&mut self, mode: &str, passband_hz: i32) -> std::io::Result<()> {
        if mode.trim().is_empty() {
            return Ok(());
        }
        self.cat(&split_mode_line(mode, passband_hz))
    }
    /// [`Self::set_split_mode`], with `Ok(false)` where the link says it cannot set the TX VFO's
    /// mode at all (`RPRT -11`, Hamlib's `RIG_ENAVAIL`: Nexus's own TCI client answers `X` so) rather
    /// than an error. Any other answer that is not `RPRT 0`, or none by the deadline, is an `Err`.
    pub fn set_split_mode_where_available(
        &mut self,
        mode: &str,
        passband_hz: i32,
    ) -> std::io::Result<bool> {
        if mode.trim().is_empty() || self.control.is_none() {
            return self.set_split_mode(mode, passband_hz).map(|()| true);
        }
        let line = split_mode_line(mode, passband_hz);
        self.split_confirmed = None;
        self.split_off_confirmed = false;
        let reply = self.command(&line)?;
        if rprt_code(&reply) == Some(-11) {
            return Ok(false);
        }
        Self::cat_reply(&line, &reply).map(|()| true)
    }
    /// Select the active VFO (e.g. "VFOA"/"VFOB").
    pub fn set_vfo(&mut self, vfo: &str) -> std::io::Result<()> {
        // What is written next goes to the VFO selected, and may land in the split's TX VFO: the next
        // over writes its TX dial again.
        self.split_confirmed = None;
        self.cat(&vfo_line(vfo))
    }
    /// [`Self::set_vfo`], `Ok(false)` when the link says that it has no such command at all (`RPRT -11`
    /// or `-4`) rather than an error: no VFO of that radio was ever selected this way.
    pub fn set_vfo_where_available(&mut self, vfo: &str) -> std::io::Result<bool> {
        if self.control.is_none() {
            return Ok(true);
        }
        let line = vfo_line(vfo);
        self.split_confirmed = None;
        let reply = self.command(&line)?;
        if matches!(rprt_code(&reply), Some(-11 | -4)) {
            return Ok(false);
        }
        Self::cat_reply(&line, &reply).map(|()| true)
    }
    /// Read WHICH VFO the rig is on via rigctld `v` (get_vfo): VFO A or B, or the receiver it
    /// names ([`VfoAnswer`]).
    ///
    /// ⚠️ THIS EXISTS BECAUSE A/B SELECTION WAS WRITE-ONLY. Nexus told the rig which VFO to use
    /// and never asked, so an A/B press on the radio's own front panel left the indicator
    /// reporting the last command — which by then named the wrong VFO.
    ///
    /// `None` for everything else, and that is the whole safety of it: no CAT, a rejection, a
    /// link hiccup, `MEM` or `currVFO`. A `None` must leave the indicator exactly as it was —
    /// "absent" is not "A".
    ///
    /// ⚠️ ASKING MOVES HAMLIB'S AIM. `f`, `F` and `M` name no VFO, and Hamlib sends them to the
    /// one this last answered (`rig_get_vfo`, `rs->current_vfo`), so an answer is never to be
    /// thrown away.
    ///
    /// The caller must only ever ask a rig whose capability dump said `Can get VFO: Y`
    /// ([`crate::baud_ladder::RigCaps::vfo_read_native`]); an emulated answer is Hamlib's cache
    /// of our own last `set_vfo` and can only ever agree with us.
    pub fn read_vfo(&mut self) -> Option<VfoAnswer> {
        self.read_vfo_within(None)
    }
    /// [`Self::read_vfo`] that must end by `deadline_ms`, as [`Self::read_freq_within`].
    pub fn read_vfo_within(&mut self, deadline_ms: Option<u64>) -> Option<VfoAnswer> {
        self.control.as_ref()?;
        let reply = match deadline_ms {
            Some(ms) => self.command_ending_by("v\n", ms),
            None => self.command("v\n"),
        }
        .ok()?;
        // `rig_strvfo` prints "VFOA"/"VFOB"; the bare letters are the spelling
        // `civ::commands::select_vfo` already accepts, so both are read here.
        match reply.lines().map(str::trim).find(|l| !l.is_empty())? {
            "VFOA" | "A" => Some(VfoAnswer::Vfo(false)),
            "VFOB" | "B" => Some(VfoAnswer::Vfo(true)),
            // A receiver, and NOT translated to A or B: which receiver is selected is its own
            // question, with its own place on the screen.
            "Main" => Some(VfoAnswer::Receiver(ReceiverId::Main)),
            "Sub" => Some(VfoAnswer::Receiver(ReceiverId::Sub)),
            _ => None,
        }
    }
    /// Read the dial of receiver `rx`, selected or not, and whether the radio's split is on, via
    /// rigctld `\\get_vfo_info`. It must end by `deadline_ms`, as [`Self::read_vfo_within`].
    ///
    /// ⚠️ Asked in rigctld's extended form (`+`), whose answer always ends in an `RPRT` line. The
    /// plain form prints the values even where the read failed and the code behind them, so a
    /// reader counting lines would leave that code for the next command.
    ///
    /// ⛔ NEVER WHERE THAT MOVES THE RADIO. Hamlib's Icom backend reads the receiver not selected
    /// without touching the selection where the radio has CI-V command 25; on one that has not, it
    /// selects the receiver, reads and goes back, which the operator hears and sees. There the
    /// dial is `None`, and only the split flag is read (`s`, which moves nothing).
    pub fn read_receiver_within(
        &mut self,
        rx: ReceiverId,
        deadline_ms: u64,
    ) -> Option<(Option<u64>, bool)> {
        self.control.as_ref()?;
        let began = std::time::Instant::now();
        let still = self.reads_the_other_receiver_still(deadline_ms);
        // Both questions within the one deadline: a press may be waiting behind them.
        let deadline_ms = deadline_ms.checked_sub(began.elapsed().as_millis() as u64)?;
        if !still {
            let reply = self
                .command_lines("s\n", Some(deadline_ms), None, 2, true, false)
                .ok()?;
            return split_reply_as_said(&reply).map(|(on, _)| (None, on));
        }
        let name = match rx {
            ReceiverId::Main => "Main",
            ReceiverId::Sub => "Sub",
        };
        let line = format!("+\\get_vfo_info {name}\n");
        let reply = self
            .command_lines(&line, Some(deadline_ms), None, 7, true, false)
            .ok()?;
        receiver_reply(&reply).map(|(hz, split)| (Some(hz), split))
    }

    /// Can the receiver not selected be read without moving the radio? Where the model leaves it
    /// open the radio is asked itself, with the question Hamlib puts to it as it opens (`25 00`,
    /// Main's dial, sent raw). Once it has said, never again on this link; with no answer four
    /// times at most, and until then the answer is no.
    ///
    /// On a link that echoes, the first question brings back only itself. The next one, a poll
    /// later, takes 13 bytes: the 7 of the echo and the first 6 of the answer, all of a refusal and
    /// enough of a reading, so neither waits out Hamlib's timeout.
    fn reads_the_other_receiver_still(&mut self, deadline_ms: u64) -> bool {
        let Some(default_addr) = may_lack_command_25(self.hamlib_model) else {
            return true;
        };
        if self.command_25.is_none() && self.command_25_asked < 4 {
            self.command_25_asked += 1;
            let addr = self.civ_addr.unwrap_or(default_addr);
            let until = if self.command_25_echoed { "13" } else { "icom" };
            let said = self.ask_icom_raw(addr, "x25:x00", until, deadline_ms, None);
            match said.ok().and_then(|bytes| command_25_reply(&bytes)) {
                Some(Command25::Said(has)) => self.command_25 = Some(has),
                Some(Command25::Echo) => self.command_25_echoed = true,
                None => {}
            }
        }
        self.command_25 == Some(true)
    }
    /// The rig's OWN lowest settable RF power, in thousandths of full scale, off the same
    /// `\dump_caps` reply as [`Self::read_split_capability`].
    ///
    /// ⚠️ ASK THIS ONLY WHEN A READING ALREADY LOOKS LIKE ZERO, and cache the answer. The dump is
    /// a long multi-line reply, and issuing it inside the heavy poll is what once starved the
    /// readers after it — the regression recorded in [`crate::amppoll`]. A healthy radio never
    /// reaches the caller that asks, so a working station pays nothing for this.
    ///
    /// `None` = could not ask, or a rig that publishes no RFPOWER at all. Neither is a floor of
    /// zero, and the caller must leave such a reading exactly as it found it.
    pub fn read_rfpower_floor_milli(&mut self) -> Option<u16> {
        self.control.as_ref()?;
        let reply = self.command_multiline("\\dump_caps\n").ok()?;
        crate::baud_ladder::parse_caps(&reply).rfpower_floor_milli
    }
    /// Ask the rig ONCE for its `\dump_caps`: whether it reports its own VFO selection
    /// ([`crate::baud_ladder::RigCaps::vfo_read_native`]) and whether it has an IF shift, with
    /// its range and step ([`crate::baud_ladder::RigCaps::if_shift`]). One long reply serves both.
    ///
    /// `None` = we could not ask, which the caller must treat as "cannot" for both: silence is
    /// not permission.
    pub fn read_caps(&mut self) -> Option<crate::baud_ladder::RigCaps> {
        self.control.as_ref()?;
        let reply = self.command_multiline("\\dump_caps\n").ok()?;
        Some(crate::baud_ladder::parse_caps(&reply))
    }
    /// Set RIT (receive incremental tuning) offset in Hz; enabling RIT first (0 = off).
    pub fn set_rit(&mut self, hz: i32) -> std::io::Result<i32> {
        self.set_offset("RIT", rit_line, hz)
    }
    /// Set XIT (transmit incremental tuning) offset in Hz (0 = off).
    pub fn set_xit(&mut self, hz: i32) -> std::io::Result<i32> {
        self.set_offset("XIT", xit_line, hz)
    }
    /// An offset's two lines, its switch and its amount, and the offset the radio has after them. ⛔
    /// Switched on with the amount refused, as an FT-991A does through Hamlib, it would stand by
    /// whatever amount the radio still had: it is switched off again. An error of kind `Other` is the
    /// radio's "no" to the whole of it; after any other the radio may have the new one.
    fn set_offset(
        &mut self,
        which: &str,
        line: fn(i32) -> String,
        hz: i32,
    ) -> std::io::Result<i32> {
        self.cat(&func_line(which, u8::from(hz != 0)))?;
        match self.cat(&line(hz)) {
            _ if hz == 0 => Ok(0), // switched off is off
            Err(e) if e.kind() == std::io::ErrorKind::Other => self
                .cat(&func_line(which, 0))
                .map(|()| 0)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e)),
            answer => answer.map(|()| hz),
        }
    }
    /// Set RF output power as a 0.0–1.0 fraction (Hamlib `RFPOWER`).
    pub fn set_power(&mut self, frac: f32) -> std::io::Result<()> {
        self.cat(&level_line(
            "RFPOWER",
            &format!("{:.3}", frac.clamp(0.0, 1.0)),
        ))
    }

    /// [`Self::set_power`] for a carrier about to be keyed at it: [`PowerSet::Taken`] only once the
    /// radio has said it took it. No CAT control, and an answer with nothing in it, are no such word.
    ///
    /// ⛔ [`PowerSet::NoSetting`] takes two statements: the set is not available, and the list of what
    /// can be set, asked right then, does not name the power. Neither will do alone. Hamlib answers
    /// "not available" for some radios whose power it lists (measured on 4.6.5), and Nexus's own
    /// daemons list no level at all, though they set the power. Any other refusal, no answer, or a
    /// list that cannot be read, is an `Err`.
    pub fn set_power_taken(&mut self, frac: f32) -> std::io::Result<PowerSet> {
        if self.control.is_none() {
            return Err(std::io::Error::other("not a CAT rig"));
        }
        self.split_confirmed = None;
        let line = level_line("RFPOWER", &format!("{:.3}", frac.clamp(0.0, 1.0)));
        let reply = self.command(&line)?;
        if reply.trim().is_empty() {
            return Err(std::io::Error::other("no answer"));
        }
        if matches!(rprt_code(&reply), Some(-4 | -11)) {
            // ENIMPL, ENAVAIL
            let list = self.command_multiline("\\dump_state\n")?;
            if parse_dump_state_sets_power(&list) == Some(false) {
                return Ok(PowerSet::NoSetting);
            }
        }
        Self::cat_reply(&line, &reply).map(|()| PowerSet::Taken)
    }
    /// Set mic gain as a 0.0–1.0 fraction (Hamlib `MICGAIN`).
    pub fn set_mic_gain(&mut self, frac: f32) -> std::io::Result<()> {
        self.cat(&level_line(
            "MICGAIN",
            &format!("{:.3}", frac.clamp(0.0, 1.0)),
        ))
    }
    /// Set an RX DSP level (0.0–1.0) by Hamlib name, e.g. "NR" or "NB".
    pub fn set_rx_level(&mut self, name: &str, frac: f32) -> std::io::Result<()> {
        self.cat(&level_line(name, &format!("{:.3}", frac.clamp(0.0, 1.0))))
    }
    /// Set a receive level (0.0–1.0) on a NAMED receiver — [`receiver_level_line`]. Main is
    /// exactly [`Rig::set_rx_level`]. The Sub is accepted only by a backend that can address it
    /// (Nexus's own CI-V daemon on a dual-receiver Icom); the radio loop sends it nowhere else.
    pub fn set_rx_level_on(
        &mut self,
        rx: crate::dualrx::ReceiverId,
        name: &str,
        frac: f32,
    ) -> std::io::Result<()> {
        self.cat(&receiver_level_line(
            rx,
            name,
            &format!("{:.3}", frac.clamp(0.0, 1.0)),
        ))
    }
    /// Set the MANUAL-NOTCH FREQUENCY in Hz (Hamlib `NOTCHF`). Not a 0.0–1.0 level: this one
    /// is an absolute frequency in the audio passband, which is why it does not go through
    /// [`Rig::set_rx_level`] — that clamps to a fraction and would command a notch at 1 Hz.
    pub fn set_notch_freq_hz(&mut self, hz: f32) -> std::io::Result<()> {
        self.cat(&level_line(
            "NOTCHF",
            &format!("{}", hz.max(0.0).round() as i32),
        ))
    }
    /// Set the manual notch's POSITION (Hamlib `NOTCHF_RAW`, 0.0–1.0 across the notch knob), on a
    /// radio that has no `NOTCHF` in Hz. The radio counts 256 positions (Icom's `14 0D`, 0000 to
    /// 0255) and Hamlib cuts `value * 255` down to a whole one, so a plain fraction can land one
    /// position low; a quarter of a position on top lands on the one asked for either way it is
    /// rounded.
    pub fn set_notch_pos(&mut self, pos: f32) -> std::io::Result<()> {
        let step = f64::from(pos.clamp(0.0, 1.0) * 255.0).round();
        self.cat(&level_line(
            NOTCH_POS,
            &format!("{:.5}", ((step + 0.25) / 255.0).min(1.0)),
        ))
    }
    /// Set the IF SHIFT in signed Hz (Hamlib level `IF`). Not a 0.0–1.0 level, for the reason
    /// [`Rig::set_notch_freq_hz`] is not; and signed, so it never goes through that one's floor
    /// of zero. The caller holds it to the range the rig declared
    /// ([`crate::baud_ladder::RigCaps::if_shift`]); the radio rounds it to its own step.
    pub fn set_if_shift_hz(&mut self, hz: i32) -> std::io::Result<()> {
        self.cat(&level_line("IF", &hz.to_string()))
    }
    /// Read the IF shift in signed Hz, through the SIGNED reader ([`Rig::read_level`] filters to
    /// 0.0..=1.0 and would refuse every shift but zero; [`Rig::read_meter_f32`] drops anything
    /// below zero, so a radio shifted below centre would read as a miss, and three of those stop
    /// the loop asking for the rest of the link). `None` = no answer.
    pub fn read_if_shift_hz(&mut self) -> Option<i32> {
        self.read_signed_level("IF")
    }
    /// Read a whole-number level that may be NEGATIVE (the contour's level is −40..+20 dB on an
    /// FTDX10): [`Rig::read_level`] keeps only 0.0..=1.0 and [`Rig::read_meter_f32`] only what is
    /// not below zero, so either would answer every cut with nothing. `None` = no number in the
    /// reply (a refusal, `RPRT -11`, is not one) or no CAT link.
    pub fn read_signed_level(&mut self, name: &str) -> Option<i32> {
        self.control.as_ref()?;
        let reply = self.command(&format!("l {name}\n")).ok()?;
        reply
            .lines()
            .find_map(|l| l.trim().parse::<f32>().ok())
            .filter(|v| v.is_finite())
            .map(|v| v.round() as i32)
    }
    /// Switch the CONTOUR on or off: the `CONTOUR` extra level, a CHECKBUTTON, so `1` or `0`.
    /// rigctld's `L` takes an extra level by its own name (it looks the token up when it is no
    /// standard level), so this is the same verb as every level. Sent only to a radio that
    /// declared it ([`crate::baud_ladder::RigCaps::contour`]).
    pub fn set_contour(&mut self, on: bool) -> std::io::Result<()> {
        self.cat(&level_line(CONTOUR, if on { "1" } else { "0" }))
    }
    /// Set one of the contour's numbers — [`CONTOUR_FREQ`] in Hz or [`CONTOUR_LEVEL`] in dB —
    /// as a whole number. The caller holds it to the range the radio declared for that part.
    pub fn set_contour_value(&mut self, token: &str, value: i32) -> std::io::Result<()> {
        self.cat(&level_line(token, &value.to_string()))
    }
    /// Set the TRANSMIT-MONITOR GAIN (Hamlib `MONITOR_GAIN`) as a 0.0–1.0 fraction — how
    /// loud the rig plays your own audio back while you are talking. Its on/off half is the
    /// `MON` func, not a level.
    pub fn set_monitor_gain(&mut self, frac: f32) -> std::io::Result<()> {
        self.set_rx_level("MONITOR_GAIN", frac)
    }

    /// Set the ATTENUATOR in whole dB (Hamlib `ATT`; `0` = off).
    ///
    /// ⚠️ NOT [`Rig::set_rx_level`], for the same reason [`Rig::set_notch_freq_hz`] is not:
    /// that one clamps to 0..1 and prints `{:.3}`, so a 12 dB pad would leave here as
    /// `L ATT 1.000` — well-formed, accepted, and the wrong amount of attenuation.
    ///
    /// The caller must offer only pads the rig declares ([`Rig::read_db_steps`]); a value
    /// the rig does not have is refused or rounded by the backend, and neither is a thing
    /// to discover on the air.
    pub fn set_att_db(&mut self, db: u8) -> std::io::Result<()> {
        self.cat(&level_line("ATT", &db.to_string()))
    }
    /// Set the PREAMP by its dB LABEL (Hamlib `PREAMP`; `0` = off). Same integer path and
    /// the same reason as [`Rig::set_att_db`]. On an Icom the label is translated to a list
    /// POSITION at the CI-V boundary — see `civ::commands::preamp_index_for_db`.
    pub fn set_preamp_db(&mut self, db: u8) -> std::io::Result<()> {
        self.cat(&level_line("PREAMP", &db.to_string()))
    }
    /// Set an Icom's SSB transmit-bandwidth step (`16 58`: 0 WIDE, 1 MID, 2 NAR) through Nexus's
    /// own CI-V daemon, the only link that answers this token — see `crate::txextras`.
    pub fn set_ssb_tx_bw(&mut self, idx: u8) -> std::io::Result<()> {
        self.cat(&level_line(
            crate::txextras::ICOM_TBW_TOKEN,
            &idx.to_string(),
        ))
    }
    /// Read the attenuator in dB. Through the RAW reader, because [`Rig::read_level`]
    /// filters to 0.0..=1.0 and would REJECT every reading except "off" — which fails
    /// asymmetrically: the control looks healthy until the operator switches a pad in.
    pub fn read_att_db(&mut self) -> Option<u8> {
        self.read_meter_f32("ATT")
            .map(|v| v.round().clamp(0.0, 255.0) as u8)
    }
    /// Read the preamp's dB label. Same raw-reader reason as [`Rig::read_att_db`].
    pub fn read_preamp_db(&mut self) -> Option<u8> {
        self.read_meter_f32("PREAMP")
            .map(|v| v.round().clamp(0.0, 255.0) as u8)
    }

    /// The radio's own ATTENUATOR pads and PREAMP steps, off one `\dump_state`.
    ///
    /// An attenuator is a LIST, not a slider — the handful of pads this particular radio
    /// has — so the control cannot be built without asking. `None` = we could not ask or
    /// could not walk the reply, and the caller must then offer no control at all rather
    /// than a guessed ladder (the same rule as [`Rig::read_rx_ranges`], for the same
    /// reason: a made-up pad is commanded at the radio, not merely displayed).
    pub fn read_db_steps(&mut self) -> Option<DbSteps> {
        self.control.as_ref()?;
        // Long multi-line reply, like the range table — read to the deadline, not to the
        // first newline.
        let reply = self.command_multiline("\\dump_state\n").ok()?;
        parse_dump_state_db_lists(&reply)
    }

    /// Set the AGC time constant by Hamlib enum int (FAST=2, MEDIUM=5, SLOW=3, OFF=0). The FTX-1
    /// is sent its own code instead ([`crate::rigmodels::hamlib_agc_to_wire`], #403).
    pub fn set_agc(&mut self, hamlib_val: u8) -> std::io::Result<()> {
        let wire = crate::rigmodels::hamlib_agc_to_wire(self.hamlib_model, hamlib_val);
        self.cat(&level_line("AGC", &wire.to_string()))
    }
    /// Read the AGC time constant (Hamlib `AGC`) as its enum int; `None` if unsupported/no reply,
    /// or an FTX-1 answer its manual does not define ([`crate::rigmodels::hamlib_agc_from_wire`]).
    pub fn read_agc(&mut self) -> Option<u8> {
        let wire = self.read_meter_f32("AGC").map(|v| v.round() as u8)?;
        crate::rigmodels::hamlib_agc_from_wire(self.hamlib_model, wire)
    }
    /// Set the rig's internal CW keyer speed in WPM (Hamlib `KEYSPD`).
    pub fn set_keyspd(&mut self, wpm: u32) -> std::io::Result<()> {
        self.cat(&level_line("KEYSPD", &wpm.to_string()))
    }
    /// ⛔ Why this radio's own CW keyer is never handed `text` ([`Self::send_morse`]), in the CW
    /// screen's words, or `None` when it may be. Hamlib puts the text inside a radio command (`KY
    /// <text>;` to a Kenwood or an Elecraft, `KM1<text>;` to a newer Yaesu), and those radios end a
    /// command at the first `;`, so a `;` in the text would end the keyer's command early and the
    /// radio would read the rest as a command of its own; a line break would end rigctld's own
    /// command. Only what [`tempo_core::cw::sendable_by`] keeps for this radio goes, with spaces
    /// between words. Nexus's own CW is refused whole by the same rule before any of it is queued
    /// (`Engine::send_cw`), so this is the backstop: a word reaches it only when the keyer was
    /// changed to this one under a message already queued, or from a caller outside the engine.
    pub fn cw_text_refusal(&self, text: &str) -> Option<String> {
        let c = text
            .chars()
            .find(|c| *c != ' ' && !tempo_core::cw::sendable_by(self.hamlib_model, *c))?;
        Some(tempo_core::cw::keyer_refusal(c))
    }
    /// Key CW from text via the rig's own keyer (Hamlib `send_morse`). Set the speed
    /// first with [`set_keyspd`](Self::set_keyspd). Best for canned/keyboard macros;
    /// CAT latency makes it poor for live paddle feel (use WinKeyer for that).
    ///
    /// ⛔ Text the radio's keyer may not be handed ([`Self::cw_text_refusal`]) is refused before anything
    /// is sent (`InvalidInput`, with the CW screen's words), whoever asks.
    pub fn send_morse(&mut self, text: &str) -> std::io::Result<()> {
        self.hold_smeter_reader();
        if let Some(why) = self.cw_text_refusal(text) {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, why));
        }
        // As in [`Self::key`]: refused, with nothing asked.
        if self.silent {
            return Err(std::io::Error::other(RadioSilent));
        }
        self.last_look()?;
        self.cw_stop_again = None;
        self.cat(&morse_line(text))
    }
    /// Why Hamlib refused a CW word with [`morse_refused_unsent`]. Asks the keyer speed, which
    /// Hamlib never answers from memory: a number means it still reads the radio's own answers, so
    /// the mode it names is the radio's. Refused (`RPRT -9`, `-8`), it is reading one question's
    /// answer as another's. Hamlib cannot tell a late answer about another level (`14 xx`) from the
    /// speed's, so the signal strength (`15 02`) is asked for first and its answer thrown away: one
    /// that comes late then is no such level. On a PTT's deadline, not a slow link's read window.
    pub fn why_morse_refused(&mut self) -> MorseRefusal {
        let _ = self.command_with_deadline("l STRENGTH\n", Some(PTT_DEADLINE_MS));
        match self.command_with_deadline("l KEYSPD\n", Some(PTT_DEADLINE_MS)) {
            Ok(reply) if matches!(rprt_code(&reply), Some(-9 | -8)) => MorseRefusal::OutOfStep,
            Ok(reply) if rprt_code(&reply).is_none() => match self.read_mode_passband().0 {
                Some(mode) if !mode.starts_with("CW") => MorseRefusal::NotInCw(mode),
                _ => MorseRefusal::Unknown,
            },
            _ => MorseRefusal::Unknown,
        }
    }
    /// Abort CW in progress. Newer Hamlib exposes `\stop_morse`; older builds vary by
    /// manufacturer (the WinKeyer path has a reliable Clear-Buffer abort instead).
    /// A stop: written behind any answer a late key still owes, never held back by it
    /// ([`Self::command_lines`]).
    ///
    /// With an unkey the radio has not taken (`keyed`), its answer is waited for no longer than a
    /// PTT's: the next unkey goes out after it, and a link that did not answer the last one may
    /// not answer this for its whole read window (2.5 s on a slow one). While rigctld holds the line
    /// ([`Self::ask_raw`]) no answer can come: it goes out, and its answer is owed.
    pub fn stop_morse(&mut self) -> std::io::Result<()> {
        self.hold_smeter_reader();
        if self.control.is_none() {
            return Ok(());
        }
        let line = "\\stop_morse\n";
        let owed = self.keyed;
        let held = self.line_is_held();
        let deadline = if held {
            Some(0)
        } else {
            owed.then_some(PTT_DEADLINE_MS)
        };
        let reply = self.command_lines(line, deadline, None, 1, owed || held, true)?;
        Self::cat_reply(line, &reply)
    }
    /// Play the rig's voice memory `ch` — Hamlib's `\send_voice_mem`, the exact spelling
    /// its own NET client uses (on a Yaesu it becomes `PB0<ch>;`). ⚠️ The RIG transmits the
    /// message itself; this only relays the ask.
    pub fn send_voice_mem(&mut self, ch: u32) -> std::io::Result<()> {
        self.hold_smeter_reader();
        self.last_look()?;
        self.cat(&format!("\\send_voice_mem {ch}\n"))
    }
    /// Abort a voice-memory playback in progress. While rigctld holds the line, or still owes the
    /// answer to the unkey sent ahead of this, it goes out all the same, as [`Self::stop_morse`] does.
    pub fn stop_voice_mem(&mut self) -> std::io::Result<()> {
        self.hold_smeter_reader();
        let line = "\\stop_voice_mem\n";
        if self.control.is_some() && (self.line_is_held() || self.owed_replies > 0) {
            let reply = self.command_lines(line, Some(0), None, 1, true, true)?;
            return Self::cat_reply(line, &reply);
        }
        self.cat(line)
    }

    /// Send a rigctld command, succeeding on `RPRT 0` (or an empty reply); no-op when
    /// no CAT control channel is configured. Shared by the all-mode control verbs above.
    fn cat(&mut self, line: &str) -> std::io::Result<()> {
        if self.control.is_none() {
            return Ok(());
        }
        self.split_confirmed = None;
        if line.starts_with(['S', 'I', 'X']) {
            self.split_off_confirmed = false;
        }
        let reply = self.command(line)?;
        Self::cat_reply(line, &reply)
    }

    /// What rigctld's `reply` to the set `line` says ([`Self::cat`]).
    fn cat_reply(line: &str, reply: &str) -> std::io::Result<()> {
        if reply_ok(reply) || reply.is_empty() {
            Ok(())
        } else if rprt_code(reply).is_some_and(rprt_is_link_fault) {
            // The rig did not answer: the link, as for a dial or a mode, never a refusal.
            Err(rprt_error(line.trim(), reply))
        } else {
            let words = format!("rigctld error for {line:?}: {reply:?}");
            Err(if rprt_code(reply) == Some(-1) {
                std::io::Error::other(InvalidArgument(words))
            } else {
                std::io::Error::other(words)
            })
        }
    }
}

/// LAST-DITCH TEARDOWN UNKEY — the backstop for "the operator must always be able to stop a
/// transmission".
///
/// `run_radio` drops PTT on its error RETURN, but only that exit path reaches the line. A panic
/// unwinding past it, the thread being torn down, or any later restructuring of the loop skips it
/// entirely, and the `catch_unwind` in src-tauri cannot see the rig. Every other resource this
/// crate owns already had a destructor (`RigctldProc`, `FskKeyer`, `WinKeyer`, `SerialKeyer`,
/// `FlexDax`, `FlexSpectrum`, `DecodeWorker`) — the one that is RADIATING did not, so a radio-thread
/// panic mid-over left the carrier up until the operator reached the rig.
///
/// GATED ON `keyed`, deliberately. `keyed` is fail-safe (a key-down ATTEMPT sets it; a failed unkey
/// never clears it), so it is exactly "we believe this radio may be transmitting". An unconditional
/// teardown unkey would instead make every idle and every read-only monitor rig send a keying
/// command on drop, and when the stream has already been dropped by a failed command
/// `ensure_connected` would open a fresh TCP connection just to send it.
///
/// It cannot fight the normal path: every teardown that unkeys first leaves `keyed == false`, so
/// this is a no-op there, and a second unkey at the radio is idempotent anyway.
///
/// IT CAN BLOCK, and that is the accepted trade. A CAT unkey over a live stream is bounded by the
/// 700 ms `PTT_DEADLINE_MS`; if a prior failure dropped the stream, `ensure_connected` reconnects
/// first, bounded by `CAT_CONNECT_TIMEOUT` (immediate against a refused localhost rigctld — the
/// usual case — up to that bound for a network rig that has gone away). A teardown that waits is
/// better than a radio that keeps transmitting.
impl Drop for Rig {
    fn drop(&mut self) {
        if !self.keyed {
            return;
        }
        // Best-effort, result discarded: a Drop must never panic. (`ptt` itself is panic-free —
        // the whole path propagates I/O errors with `?`, and the diag sink swallows a poisoned
        // lock rather than unwrapping it.)
        let _ = self.ptt(false);
        // A rig that is gone holds no Sub window off, even if that unkey went unanswered: the
        // daemon outlives it, and nothing else would ever let go of its claim.
        if let Some(g) = self.line_claim.take() {
            g.release(crate::civ::broker::TxGate::RIG_KEY);
        }
    }
}

#[cfg(test)]
mod proptests;

#[cfg(test)]
pub(crate) mod tests {
    /// ⛔ WHILE THE CI-V DAEMON'S SELECTION MAY STAND ON SUB, NO KEY-DOWN GOES OUT ON ANY LINE:
    /// not VOX (whose key is the audio that follows), not a serial RTS/DTR line (not even opened),
    /// not CAT. The refusal is a definite one, `keyed` stays down, and a release is never refused.
    #[test]
    fn a_stranded_selection_refuses_every_key_down_whatever_keys_the_radio() {
        use super::{PttMode, Rig, SerialLine};
        use crate::civ::broker::TxGate;
        use std::sync::Arc;
        let flag = Arc::new(TxGate::new(true));
        for mode in [
            PttMode::Vox,
            PttMode::Serial {
                port: "NEXUS-TEST-NO-SUCH-PORT".into(),
                line: SerialLine::Rts,
            },
            PttMode::Cat,
        ] {
            let control = (mode == PttMode::Cat).then(|| "127.0.0.1:1".to_string());
            let mut rig = Rig::with_control(control, mode.clone());
            rig.set_tx_gate(Some(Arc::clone(&flag)));
            flag.set_stranded(true);
            for key in [
                rig.ptt(true),
                rig.ptt_plain(true),
                rig.key_awaiting_answer(false),
            ] {
                let e = key.expect_err("refused");
                assert!(super::refused_for_a_stranded_selection(&e), "{mode:?}: {e}");
                assert!(rig.key_definitely_refused(&e), "{mode:?}: nothing keyed");
            }
            assert!(!rig.keyed, "{mode:?}: not keyed");
            #[cfg(feature = "serial")]
            assert!(rig.serial.is_none(), "{mode:?}: no serial line opened");
            assert!(!flag.key_held(), "{mode:?}: a refused key holds nothing");
            if mode == PttMode::Vox {
                assert!(rig.ptt(false).is_ok(), "a release is never refused");
                flag.set_stranded(false);
                assert!(rig.ptt(true).is_ok(), "Main back: VOX keys again");
                assert!(rig.keyed);
                assert!(flag.key_held(), "the VOX key holds every Sub window off");
                assert!(rig.ptt(false).is_ok());
                assert!(!flag.key_held(), "…until it is released");
            }
        }
        // No flag (every link but the CI-V daemon): nothing changes.
        let mut rig = Rig::with_control(None, PttMode::Vox);
        assert!(!rig.selection_stranded());
        assert!(rig.ptt(true).is_ok());
    }

    /// A powered-off rig answers `RPRT -5`; the radio loop must see a LINK fault, not a
    /// refusal — that misread is what latched the band give-up on a radio that was only off.
    #[test]
    fn a_hamlib_timeout_is_a_link_fault_and_a_refusal_stays_a_refusal() {
        assert_eq!(super::rprt_code("RPRT -5\n"), Some(-5));
        assert_eq!(super::rprt_code("14074000\n"), None);
        assert_eq!(super::rprt_code("garbage\nRPRT -1\n"), Some(-1));
        for code in [-5, -6, -13, -14] {
            assert!(super::rprt_is_link_fault(code), "RPRT {code} is the link");
        }
        for code in [-1, -9, -15, -17, -4] {
            assert!(!super::rprt_is_link_fault(code), "RPRT {code} is a refusal");
        }
        assert_eq!(
            super::rprt_error("freq", "RPRT -5\n").kind(),
            std::io::ErrorKind::TimedOut
        );
        assert_eq!(
            super::rprt_error("freq", "RPRT -1\n").kind(),
            std::io::ErrorKind::Other
        );
        assert_eq!(
            super::rprt_error("freq", "nonsense\n").kind(),
            std::io::ErrorKind::Other,
            "an unparseable reply is still a refusal-class error, never a silent success"
        );
    }

    /// ⭐ AN EXTENDED WRITE THE RIG DID NOT ANSWER IS THE LINK, AS A DIAL IS. A level and a split
    /// each answered `RPRT -5` read as no reply (`TimedOut`), which the radio loop words as the
    /// link; `RPRT -1` stays a refusal (`Other`) in the words it always had, and `RPRT 0` is done.
    /// The silence read as a refusal.
    #[test]
    fn an_extended_write_the_rig_did_not_answer_is_the_link_and_a_refusal_stays_a_refusal() {
        let (addr, _log) = mock_rigctld(|line| {
            match line {
                "L RFPOWER 0.500" | "S 1 VFOB" => "RPRT -5\n",
                "L RFPOWER 0.250" | "S 0 VFOA" => "RPRT -1\n",
                _ => "RPRT 0\n",
            }
            .to_string()
        });
        let mut rig = Rig::rigctld(&addr);
        let kinds = [
            rig.set_power(0.5),
            rig.set_power(0.25),
            rig.set_power(0.75),
            rig.set_split(true, "VFOB"),
            rig.set_split(false, "VFOA"),
        ]
        .map(|r| r.map_err(|e| e.kind()));
        let refusal = rig.set_power(0.25).unwrap_err().to_string();
        assert_eq!(
            (kinds, refusal.as_str()),
            (
                [
                    Err(std::io::ErrorKind::TimedOut),
                    Err(std::io::ErrorKind::Other),
                    Ok(()),
                    Err(std::io::ErrorKind::TimedOut),
                    Err(std::io::ErrorKind::Other),
                ],
                "rigctld error for \"L RFPOWER 0.250\\n\": \"RPRT -1\\n\""
            )
        );
    }

    use super::*;

    /// What ends a silence and what does not: Hamlib refuses a command it lacks, and ends a raw
    /// write, without a word from the radio.
    #[test]
    fn only_the_radios_own_answer_ends_a_silence() {
        for (reply, was, is) in [
            ("RPRT -5\n", false, true),
            ("RPRT -1\n", true, true),
            ("RPRT -4\n", true, true),
            ("RPRT -11\n", true, true),
            ("\0", true, true),
            ("RPRT -11\n", false, false),
            ("RPRT -9\n", true, false),
            ("RPRT 0\n", true, false),
            ("14074000\n", true, false),
        ] {
            let mut rig = Rig::vox();
            rig.silent = was;
            rig.judge_silence(reply);
            assert_eq!(rig.silent, is, "{reply:?} after silence {was}");
        }
    }

    #[test]
    fn command_lines_match_rigctld_protocol() {
        assert_eq!(ptt_line(true), "T 1\n");
        assert_eq!(ptt_line(false), "T 0\n");
        assert_eq!(freq_line(14_074_000), "F 14074000\n");
        assert_eq!(mode_line("USB", 0), "M USB 0\n");
        assert_eq!(mode_line("FM", 0), "M FM 0\n");
        // -1 = RIG_PASSBAND_NOCHANGE: leave the rig's own filter width alone (no Width-OSD pop).
        assert_eq!(mode_line("USB", -1), "M USB -1\n");
        // The mode-set resilience ladder's wire forms (service.rs): the full DATA
        // passband, then the filter-agnostic retry, then the plain-sideband fallback.
        assert_eq!(mode_line("PKTUSB", 3000), "M PKTUSB 3000\n");
        assert_eq!(mode_line("PKTUSB", 0), "M PKTUSB 0\n");
        assert!(reply_ok("RPRT 0\n"));
        assert!(!reply_ok("RPRT -1\n"));
    }

    /// ISSUE #86 — the closing K of every CW macro was silently never keyed.
    ///
    /// Hamlib's Yaesu `newcat_send_morse` reads a ONE-character message as a keyer-memory
    /// number ('1'..'5' only) and refuses anything else with -RIG_EINVAL — so word-at-a-time
    /// keying dropped every single-character word. The pad routes them down the normal path.
    #[test]
    fn a_single_character_cw_word_is_padded_past_hamlibs_memory_number_trap() {
        assert_eq!(morse_line("K"), "b K \n", "the closing K must actually key");
        assert_eq!(morse_line("?"), "b ? \n");
        assert_eq!(
            morse_line("5"),
            "b 5 \n",
            "a lone digit must KEY '5', not play the rig's stored memory 5"
        );
        // Multi-character words are untouched — the pad is not blanket rewriting.
        assert_eq!(morse_line("CQ"), "b CQ\n");
        assert_eq!(morse_line("VE3FMQ"), "b VE3FMQ\n");
    }

    /// ⛔ THE RADIO'S OWN KEYER IS NEVER HANDED A `;`, A LINE BREAK, ANOTHER CONTROL CHARACTER OR A
    /// CHARACTER WITH NO MORSE. Hamlib puts `send_morse`'s text inside a radio command, and a
    /// Kenwood, Yaesu or Elecraft radio ends a command at the first `;`: the TS-2000 backend wrote
    /// `KY TEST;` and then `FA00007000000      ;` for `b TEST;FA00007000000` (rigctl 4.5.5), a
    /// retune. A line break would end rigctld's own command and start another. Each such text is
    /// refused, says which character, and NOTHING reaches rigctld. CONTROLS, by value: ordinary
    /// text, a padded one-character word, several words, lower case and every punctuation mark in
    /// Nexus's table go out exactly as before.
    #[test]
    fn the_cat_keyer_hands_rigctld_no_semicolon_line_break_or_character_without_morse() {
        let (addr, log) = mock_rigctld(ok_reply(7_030_000));
        let mut rig = Rig::rigctld(&addr);
        // Each refused text, and the character the refusal names, as the CW screen shows it.
        for (bad, named) in [
            ("TEST;FA00007000000", r#"";""#),
            ("K1ABC;", r#"";""#),
            (";", r#"";""#),
            ("TEST\nF 7000000", r#""\n""#),
            ("TEST\r", r#""\r""#),
            ("TEST\tDE", r#""\t""#),
            ("\u{1b}[2J", r#""\u{1b}""#),
            ("TEST\u{7f}", r#""\u{7f}""#),
            ("A\0B", r#""\u{0}""#),
            ("73!", r#""!""#),
            ("QRL'", "not send '"),
            ("\"QRL\"", "not send \""),
            ("CAFÉ", r#""É""#),
        ] {
            let res = rig.send_morse(bad);
            assert_eq!(
                *log.lock().unwrap(),
                Vec::<String>::new(),
                "{bad:?} reached rigctld"
            );
            let Err(err) = res else {
                panic!("{bad:?} must be refused")
            };
            assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput, "{bad:?}");
            assert!(
                err.to_string().contains(named),
                "{bad:?}: the refusal names {named}: {err}"
            );
        }
        for (text, wire) in [
            ("TEST", "b TEST"),
            ("K", "b K "),
            ("?", "b ? "),
            ("CQ CQ DE W9XYZ", "b CQ CQ DE W9XYZ"),
            ("cq de w9xyz", "b cq de w9xyz"),
            ("5NN/?=+-().,:@", "b 5NN/?=+-().,:@"),
        ] {
            let from = log.lock().unwrap().len();
            rig.send_morse(text)
                .unwrap_or_else(|e| panic!("control: {text:?} keys: {e}"));
            assert_eq!(
                log.lock().unwrap()[from..],
                [wire.to_string()],
                "control: {text:?} goes out exactly as before"
            );
        }
    }

    /// THE ATU BUTTON DID NOTHING — the wire form, pinned (operator 2026-08-15, FTDX10).
    ///
    /// `U TUNER 1` is Yaesu `AC001` ("ATU in line"), and on a rig whose tuner is already in
    /// line that is a no-op the operator sees as a dead button. `U TUNER 2` is `AC002`,
    /// "start tuning". This test is the byte-level half of that fix; the rig-level half needs
    /// a bench, and `ATU_START_TUNE` says so.
    #[test]
    fn the_atu_press_asks_the_rig_to_tune_up_not_merely_to_switch_the_tuner_in() {
        assert_eq!(func_line("TUNER", ATU_START_TUNE), "U TUNER 2\n");
        assert_ne!(
            func_line("TUNER", ATU_START_TUNE),
            "U TUNER 1\n",
            "1 only switches the tuner in-line on Yaesu — it does not start a tune-up, which \
             is exactly what made the button look dead"
        );
        // The ordinary boolean funcs must be UNTOUCHED by that entry point — NB/NR/ANF/COMP/VOX
        // are genuine on/off DSP toggles and a stray 2 there would be a different command.
        assert_eq!(func_line("NB", u8::from(true)), "U NB 1\n");
        assert_eq!(func_line("NR", u8::from(false)), "U NR 0\n");
    }

    #[test]
    fn fm_repeater_lines_match_rigctld_protocol() {
        assert_eq!(rptr_shift_line("plus"), "R +\n");
        assert_eq!(rptr_shift_line("minus"), "R -\n");
        assert_eq!(rptr_shift_line("simplex"), "R None\n");
        // The short forms are what `Settings` stores on the remote-recall path, and they route
        // through the same `rptr_shift_sign` the licence gate asks — so these three cases are
        // also the cross-crate agreement check: if the wire ever disagreed with the gate about
        // which way a shift moves the transmitter, the gate would judge a frequency the rig was
        // never going to key.
        assert_eq!(rptr_shift_line("+"), "R +\n");
        assert_eq!(rptr_shift_line("-"), "R -\n");
        assert_eq!(
            rptr_shift_line("MINUS"),
            "R -\n",
            "case-insensitive, as it always was"
        );
        assert_eq!(
            rptr_shift_line("sideways"),
            "R None\n",
            "unrecognised → no shift"
        );
        assert_eq!(rptr_offset_line(600_000), "O 600000\n");
        assert_eq!(ctcss_line(100.0), "C 1000\n"); // Hamlib wants tenths of Hz
        assert_eq!(ctcss_line(0.0), "C 0\n"); // off
        assert_eq!(ctcss_line(88.5), "C 885\n");
    }

    #[test]
    fn smeter_strength_parses_db_relative_to_s9() {
        assert_eq!(parse_smeter_db("-54\n"), Some(-54)); // ~S0, no signal
        assert_eq!(parse_smeter_db("-36\n"), Some(-36)); // ~S3
        assert_eq!(parse_smeter_db("0\n"), Some(0)); // S9
        assert_eq!(parse_smeter_db("20\n"), Some(20)); // S9+20
        assert_eq!(parse_smeter_db("-5.0\n"), Some(-5)); // float form rounds to int dB
        assert_eq!(parse_smeter_db("RPRT -1\n"), None); // error reply is not a reading
        assert_eq!(parse_smeter_db(""), None); // rig didn't answer
        assert_eq!(parse_smeter_db("9999\n"), None); // garbage magnitude → rejected
    }

    #[test]
    fn func_get_reply_branches_on_value_vs_rprt() {
        // Default protocol: a successful get is value-only (no RPRT); an error is RPRT<negative>.
        assert_eq!(parse_func_reply("1\n"), Some(true));
        assert_eq!(parse_func_reply("0\n"), Some(false));
        assert_eq!(parse_func_reply("RPRT -11\n"), None); // ENAVAIL — rig lacks the func
        assert_eq!(parse_func_reply("RPRT -5\n"), None); // transient — caller keeps last state
        assert_eq!(parse_func_reply(""), None); // no answer
    }

    /// The split off skip compares the transmitting VFO with the receiver selected, so a VFO the
    /// answer did not name must stay unnamed: `split_reply`'s VFO B is a guess.
    #[test]
    fn a_split_answer_as_said_names_no_transmitter_it_was_not_given() {
        assert_eq!(
            split_reply("0\n"),
            Some((false, "VFOB".into())),
            "the guess"
        );
        assert_eq!(split_reply_as_said("0\n"), Some((false, None)));
        assert_eq!(
            split_reply_as_said("0\nMain\n"),
            Some((false, Some("Main".into())))
        );
        assert_eq!(
            split_reply_as_said("1\nVFOB\n"),
            Some((true, Some("VFOB".into())))
        );
        assert_eq!(split_reply_as_said("RPRT -11\n"), None);
        assert_eq!(split_reply_as_said(""), None);
    }

    #[test]
    fn mode_passband_parse_splits_the_m_reply() {
        assert_eq!(
            parse_mode_passband("USB\n2400\n"),
            (Some("USB".into()), Some(2400))
        );
        assert_eq!(
            parse_mode_passband("CW\n500\n"),
            (Some("CW".into()), Some(500))
        );
        assert_eq!(parse_mode_passband("USB\n"), (Some("USB".into()), None)); // split → width later
        assert_eq!(parse_mode_passband("USB\n0\n"), (Some("USB".into()), None)); // 0 = rig default
        assert_eq!(parse_mode_passband("RPRT -1\n"), (None, None));
    }

    #[test]
    fn all_mode_control_lines_match_rigctld_protocol() {
        assert_eq!(split_line(true, "VFOB"), "S 1 VFOB\n");
        assert_eq!(split_line(false, "VFOA"), "S 0 VFOA\n");
        assert_eq!(split_freq_line(14_205_000), "I 14205000\n");
        // `X` is the ONLY verb that reaches the TX VFO's mode — `M` is RX-side.
        // An inverting satellite transponder is exactly the case that needs it:
        // listen USB, transmit LSB, on one radio.
        assert_eq!(split_mode_line("LSB", -1), "X LSB -1\n");
        assert_eq!(vfo_line("VFOA"), "V VFOA\n");
        assert_eq!(func_line("RIT", u8::from(true)), "U RIT 1\n");
        assert_eq!(func_line("XIT", u8::from(false)), "U XIT 0\n");
        assert_eq!(rit_line(-200), "J -200\n");
        assert_eq!(xit_line(500), "Z 500\n");
        assert_eq!(level_line("RFPOWER", "0.500"), "L RFPOWER 0.500\n");
        assert_eq!(level_line("KEYSPD", "25"), "L KEYSPD 25\n");
        // A receive level for a NAMED receiver: the Sub by Hamlib's VFO-mode spelling, and Main
        // byte for byte the plain verb — so nothing a single-receiver radio is sent can change.
        assert_eq!(
            receiver_level_line(crate::dualrx::ReceiverId::Sub, "AF", "0.500"),
            "L Sub AF 0.500\n"
        );
        assert_eq!(
            receiver_level_line(crate::dualrx::ReceiverId::Main, "AF", "0.500"),
            level_line("AF", "0.500")
        );
        // send_morse takes the rest of the line as the CW text (spaces preserved).
        assert_eq!(morse_line("CQ CQ DE W9XYZ"), "b CQ CQ DE W9XYZ\n");
    }

    #[test]
    fn all_mode_control_is_a_no_op_under_vox() {
        // Every new verb is CAT-only — under VOX they must not attempt a connection.
        let mut rig = Rig::vox();
        rig.set_split(true, "VFOB").unwrap();
        rig.set_split_freq(14_205_000).unwrap();
        rig.set_vfo("VFOA").unwrap();
        rig.set_rit(-200).unwrap();
        rig.set_xit(0).unwrap();
        rig.set_power(0.5).unwrap();
        rig.set_keyspd(25).unwrap();
        rig.send_morse("TEST").unwrap();
        rig.stop_morse().unwrap();
        assert_eq!(rig.read_mode(), None);
    }

    #[test]
    fn vox_mode_keys_without_a_socket() {
        let mut rig = Rig::vox();
        rig.ptt(true).unwrap();
        assert!(rig.keyed);
        rig.ptt(false).unwrap();
        assert!(!rig.keyed);
        // freq/mode are also no-ops under VOX (no connection attempted).
        rig.set_freq(14_074_000).unwrap();
        rig.set_mode("USB", 0).unwrap();
    }

    // Without the `serial` feature, Serial PTT must fall back to a no-op (like
    // VOX) so the engine can run with no serial backend and no real port.
    #[cfg(not(feature = "serial"))]
    #[test]
    fn serial_mode_falls_back_to_vox_without_a_port() {
        let mut rig = Rig::serial("COM_DOES_NOT_EXIST", SerialLine::Rts);
        rig.ptt(true).unwrap();
        assert!(rig.keyed);
        rig.ptt(false).unwrap();
        assert!(!rig.keyed);
        // freq/mode are no-ops outside rigctld CAT — no connection attempted.
        rig.set_freq(14_074_000).unwrap();
        rig.set_mode("USB", 0).unwrap();
    }

    /// The stops of a radio no longer the one in use, every stop since noted: what a key on its
    /// connection still meets is the change of radio alone.
    pub(crate) fn stops_of_a_radio_left() -> tempo_app::engine::StopTx {
        let mut e = tempo_app::engine::Engine::new("KD9TAW", "EN52", 0);
        let other = e.add_radio();
        let stop = e.stop_tx_handle().for_radio(e.radio_switches());
        e.set_active_radio(other);
        e.note_stops();
        assert!(stop.radio_left() && !stop.for_any_radio().overtook());
        stop
    }

    /// ⛔ Nothing that keys goes out on the connection of a radio no longer in use: no PTT by any
    /// line, no CW text, no voice memory, no tune-up. The unkey and every stop still do.
    #[test]
    fn nothing_keys_a_radio_no_longer_in_use() {
        #[cfg(feature = "serial")]
        crate::control_line::fake_ports::install("fake-radio-left");
        for mode in [
            PttMode::Vox,
            PttMode::Serial {
                port: "fake-radio-left".into(),
                line: SerialLine::Dtr,
            },
            PttMode::CatData,
        ] {
            let (addr, sent) = mock_rigctld(|_| "RPRT 0\n".into());
            let mut rig = Rig::with_control(Some(addr), mode.clone());
            rig.set_stop_tx(stops_of_a_radio_left());
            for plain in [false, true] {
                let e = rig.key_awaiting_answer(plain).expect_err("another radio");
                assert!(rig.stop_overtook(&e) && rig.key_definitely_refused(&e));
                assert_eq!(e.to_string(), RADIO_LEFT);
            }
            assert!(!rig.keyed, "{mode:?}");
            assert!(rig.send_morse("TEST").is_err());
            assert!(rig.send_voice_mem(1).is_err());
            let tune_up = rig.set_func_value("TUNER", ATU_START_TUNE);
            assert!(matches!(tune_up, FuncSet::Refused(_)));
            assert!(sent.lock().unwrap().is_empty(), "{mode:?}");
            #[cfg(feature = "serial")]
            assert!(!crate::control_line::fake_ports::asked("fake-radio-left")
                .iter()
                .any(|a| a.dtr));
            rig.ptt(false).expect("an unkey always goes");
            rig.stop_morse().expect("a stop always goes");
            rig.stop_voice_mem().expect("a stop always goes");
            assert!(matches!(rig.set_func_value("TUNER", 0), FuncSet::Ok));
        }
    }

    /// ⛔ No RTS/DTR line goes up, no VOX over starts and no key is sent by CAT once Stop TX or TX Off
    /// has come: refused as nothing on the air. An unkey is never asked about it, and a press after
    /// the stop keys.
    #[test]
    fn a_stop_keeps_a_key_off_on_every_road() {
        use tempo_app::engine::StopTx;
        #[cfg(feature = "serial")]
        crate::control_line::fake_ports::install("fake-last-look");
        for mode in [
            PttMode::Vox,
            PttMode::Serial {
                port: "fake-last-look".into(),
                line: SerialLine::Rts,
            },
            PttMode::Cat,
        ] {
            let (addr, sent) = mock_rigctld(|_| "RPRT 0\n".into());
            let cat = (mode == PttMode::Cat).then_some(addr);
            let mut rig = Rig::with_control(cat, mode.clone());
            let stop = StopTx::default();
            rig.set_stop_tx(stop.clone());
            for press in [StopTx::press, StopTx::press_tx_off] {
                press(&stop);
                let e = rig.ptt(true).expect_err("a stop has come");
                assert!(
                    rig.stop_overtook(&e) && rig.key_definitely_refused(&e),
                    "{mode:?}"
                );
                assert!(!rig.keyed, "{mode:?}");
            }
            rig.set_stop_tx(StopTx::default());
            rig.ptt(true).expect("no stop since");
            rig.set_stop_tx(stop);
            rig.ptt(false).expect("an unkey always goes");
            if mode == PttMode::Cat {
                assert_eq!(*sent.lock().unwrap(), ["T 1", "T 0"]);
            }
            #[cfg(feature = "serial")]
            if matches!(mode, PttMode::Serial { .. }) {
                let raised: Vec<bool> = crate::control_line::fake_ports::asked("fake-last-look")
                    .iter()
                    .map(|a| a.rts)
                    .collect();
                assert_eq!(raised.iter().filter(|up| **up).count(), 1, "{raised:?}");
                assert_eq!(raised.last(), Some(&false));
            }
        }
    }

    #[test]
    fn serial_constructor_sets_mode() {
        let rig = Rig::serial("COM5", SerialLine::Dtr);
        assert!(matches!(
            rig.ptt_mode,
            PttMode::Serial { ref port, line: SerialLine::Dtr } if port == "COM5"
        ));
        assert!(rig.control.is_none(), "serial PTT alone has no CAT control");
        assert!(!rig.keyed);
    }

    // ---- Mock-rigctld round-trip harness (no hardware, runs in CI) ----------
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    /// A throwaway mock rigctld: binds an ephemeral port, accepts one connection,
    /// replies to each command line via `reply`, and records every command for
    /// assertions. Models the rigctl line protocol (`f`→freq, `F`/`M`/`T`→RPRT).
    fn mock_rigctld(
        reply: impl Fn(&str) -> String + Send + 'static,
    ) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap().to_string();
        let log = Arc::new(Mutex::new(Vec::<String>::new()));
        let log_w = log.clone();
        std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 256];
                loop {
                    let n = match stream.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => n,
                    };
                    let text = String::from_utf8_lossy(&buf[..n]).to_string();
                    for line in text.lines() {
                        log_w.lock().unwrap().push(line.to_string());
                        if stream.write_all(reply(line).as_bytes()).is_err() {
                            return;
                        }
                    }
                }
            }
        });
        (addr, log)
    }

    /// Healthy rig: `f`→`freq`, everything else→`RPRT 0`.
    fn ok_reply(freq: u64) -> impl Fn(&str) -> String + Send + 'static {
        move |line: &str| {
            if line.starts_with('f') {
                format!("{freq}\n")
            } else {
                "RPRT 0\n".to_string()
            }
        }
    }

    /// A rigctld on an Icom, as 4.6.5 and 4.7.1 were seen to answer. A raw question gets the first
    /// bytes that come: `firsts`, one entry a question, then `whole` for good. What comes behind them
    /// 20 ms later is told to the next command as its answer, a failure whatever the radio did.
    /// Only a raw write that waits for nothing drops it, and only once it has come.
    fn mock_icom_raw(
        firsts: &'static [&'static str],
        whole: &'static str,
    ) -> (String, Arc<Mutex<Vec<String>>>) {
        let state = Mutex::new((0, None::<std::time::Instant>));
        mock_rigctld(move |line| {
            let (asked, left) = &mut *state.lock().unwrap();
            if line.starts_with("+\\send_raw 0 ") {
                *left = left.filter(|at| at.elapsed().as_millis() < 20);
                return "send_raw:\nNo answer\nRPRT 0\n".into();
            }
            if line.starts_with("+\\send_raw") {
                let bytes = firsts.get(*asked).copied().unwrap_or(whole);
                *left = (bytes != whole).then(std::time::Instant::now);
                *asked += 1;
                return format!("send_raw:\nSend raw answer: {bytes} \nRPRT 0\n");
            }
            if left.take().is_some() {
                return "RPRT -5\n".into();
            }
            match line {
                "s" => "0\nMain\n".into(),
                _ if line.starts_with("+\\get_vfo_info") => {
                    "get_vfo_info:\nFreq: 14074000\nMode: USB\nWidth: 0\nSplit: 0\nSatMode: 0\nRPRT 0\n"
                        .into()
                }
                _ => "RPRT 0\n".into(),
            }
        })
    }

    /// ⛔ A KEY BEHIND A RAW QUESTION IS NOT TOLD THAT QUESTION'S ANSWER. The dial an Icom sends while
    /// its knob turns, or the echo of a one-wire cable, can come first, and what is left behind it is
    /// dropped before anything else goes out. CONTROL: behind a whole answer nothing more is sent.
    #[test]
    fn a_key_behind_a_raw_question_is_not_told_its_late_answer() {
        const TURNED: &str = "0xfe 0xfe 0x00 0x7a 0x00 0x10 0x40 0x07 0x14 0x00 0xfd";
        const DIAL: &str = "0xfe 0xfe 0xe0 0x7a 0x25 0x00 0x00 0x40 0x07 0x14 0x00 0xfd";
        const ECHO: &str = "0xfe 0xfe 0x7a 0xe0 0x25 0x00 0xfd";
        const ECHO_AND_START: &str =
            "0xfe 0xfe 0x7a 0xe0 0x25 0x00 0xfd 0xfe 0xfe 0xe0 0x7a 0x25 0x00";
        for (firsts, whole, asks) in [
            (&[][..], DIAL, &["icom"][..]),
            (&[TURNED][..], DIAL, &["icom", "0", "icom"][..]),
            (
                &[ECHO, ECHO_AND_START][..],
                DIAL,
                &["icom", "0", "13", "0"][..],
            ),
        ] {
            let (addr, log) = mock_icom_raw(firsts, whole);
            let mut rig = Rig::rigctld(&addr);
            rig.set_hamlib_model(3063);
            for poll in 0..3 {
                let read = rig.read_receiver_within(ReceiverId::Sub, 500);
                assert!(
                    read.is_some(),
                    "{firsts:?}, poll {poll}: the read behind it"
                );
                rig.ptt(true)
                    .unwrap_or_else(|e| panic!("{firsts:?}, poll {poll}: the key: {e}"));
                rig.ptt(false).expect("the release");
            }
            let log = log.lock().unwrap();
            let raw = log.iter().filter_map(|l| l.strip_prefix("+\\send_raw "));
            let raw: Vec<&str> = raw.filter_map(|l| l.split(' ').next()).collect();
            assert_eq!(raw, asks, "{firsts:?}");
        }
    }

    /// The same for the DATA flag of an IC-746PRO, sent behind the mode Call CQ writes ahead of its key.
    /// The dial of a turned knob says nothing about how long an answer is on this cable, so the length
    /// asked for stays: another one waits in vain, and rigctld then closes the radio's port.
    #[test]
    fn a_key_behind_the_data_flag_is_not_told_its_late_answer() {
        const ACK: &str = "0xfe 0xfe 0xe0 0x66 0xfb 0xfd";
        const ECHO_ACK: &str =
            "0xfe 0xfe 0x66 0xe0 0x1a 0x06 0x01 0xfd 0xfe 0xfe 0xe0 0x66 0xfb 0xfd";
        const TURNED: &str = "0xfe 0xfe 0x00 0x66 0x00 0x10";
        const TURNED_ECHO: &str =
            "0xfe 0xfe 0x00 0x66 0x00 0x10 0x40 0x07 0x14 0x00 0xfd 0xfe 0xfe 0x66";
        let ask = |until: &str| format!("+\\send_raw {until} xfe:xfe:x66:xe0:x1a:x06:x01:xfd");
        let clear = "+\\send_raw 0 xfe:xfe:xaa:xaa:xfd".to_string();
        for (missed, turned, whole, until) in [
            (1, &[TURNED][..], ACK, "6"),
            (0, &[TURNED_ECHO][..], ECHO_ACK, "14"),
        ] {
            let (addr, log) = mock_icom_raw(turned, whole);
            let mut rig = Rig::rigctld(&addr);
            rig.set_civ_data_flag(Some(0x66));
            rig.civ_data_missed = missed; // the length of an answer here, found out before
            rig.set_mode("PKTUSB", -1)
                .expect("the mode, asked once more");
            rig.ptt(true)
                .unwrap_or_else(|e| panic!("{turned:?}: the key: {e}"));
            rig.ptt(false).expect("the release");
            assert_eq!(rig.civ_data_missed, missed, "the length stays");
            let lines = log.lock().unwrap().clone();
            assert_eq!(lines[0], "M PKTUSB -1");
            let raw = [ask(until), clear.clone(), ask(until)];
            assert_eq!(lines[1..lines.len() - 2], raw, "{turned:?}");
            assert_eq!(lines[lines.len() - 2..], ["T 1", "T 0"]);
        }
    }

    /// The repeater offset pushed to a rig on `dial_hz` through [`Rig::set_fm_repeater`]: whether it
    /// reported the config applied, and every line rigctld was sent.
    fn fm_push(model: u32, dial_hz: u64, offset_hz: i64) -> (bool, Vec<String>) {
        let (addr, log) = mock_rigctld(ok_reply(dial_hz));
        let mut rig = Rig::rigctld(&addr);
        rig.set_hamlib_model(model);
        let ok = rig.set_fm_repeater("minus", offset_hz, 0.0);
        let lines = log.lock().unwrap().clone();
        (ok, lines)
    }

    /// #642 — the FTX-1's 2 m and 70 cm offset menus count 50 kHz steps, and Hamlib 4.7.1's FTX-1
    /// driver writes `O` into them in 10 kHz (2 m) and 100 kHz (70 cm) units: 600 kHz became
    /// 3.000 MHz and 5 MHz became 2.5 MHz. On those two bands the FTX-1 gets the menu written
    /// directly, in the radio's own unit, and `O` is never sent; shift and tone are untouched.
    #[test]
    fn the_ftx1_gets_its_2m_and_70cm_offset_in_its_own_50khz_menu_steps() {
        for (dial, offset, menu) in [
            (145_500_000, 600_000, "W EX0103180012; 0"), // 2 m, the usual split
            (442_000_000, 5_000_000, "W EX0103190100; 0"), // 70 cm, the US split
            (146_940_000, 1_000_000, "W EX0103180020; 0"), // 2 m odd split
            (439_000_000, 1_600_000, "W EX0103190032; 0"), // 70 cm, 1.6 MHz
            (430_200_000, 7_600_000, "W EX0103190152; 0"), // 70 cm, 7.6 MHz
            (144_000_000, 600_000, "W EX0103180012; 0"), // band edges, as Hamlib draws them
            (148_000_000, 600_000, "W EX0103180012; 0"),
            (420_000_000, 5_000_000, "W EX0103190100; 0"),
            (470_000_000, 5_000_000, "W EX0103190100; 0"),
            // Off the 50 kHz grid: the nearest step, half a step rounding up.
            (145_500_000, 610_000, "W EX0103180012; 0"),
            (145_500_000, 625_000, "W EX0103180013; 0"),
            (145_500_000, 1_000, "W EX0103180000; 0"),
        ] {
            let (ok, lines) = fm_push(1051, dial, offset);
            assert!(ok, "{dial} Hz, {offset} Hz offset: reported applied");
            assert_eq!(
                lines,
                ["R -", "f", menu, "C 0"],
                "{dial} Hz, {offset} Hz offset: the FTX-1's own menu write and no `O`"
            );
        }
    }

    /// Everything outside the FTX-1's 2 m and 70 cm menus goes out exactly as before: `O <hz>`, the
    /// Hamlib unit, never pre-multiplied. The FTX-1's 10 m and 6 m menus count kHz and Hamlib 4.7.1
    /// writes those right; every other model is never read or written to on this path.
    #[test]
    fn every_other_rig_and_band_still_gets_o_in_hz() {
        for (model, dial, offset, expect) in [
            (
                1051,
                29_620_000,
                100_000,
                vec!["R -", "f", "O 100000", "C 0"],
            ),
            (
                1051,
                52_525_000,
                500_000,
                vec!["R -", "f", "O 500000", "C 0"],
            ),
            (
                1051,
                222_000_000,
                1_600_000,
                vec!["R -", "f", "O 1600000", "C 0"],
            ),
            (0, 145_500_000, 600_000, vec!["R -", "O 600000", "C 0"]),
            (1035, 145_500_000, 600_000, vec!["R -", "O 600000", "C 0"]),
            (
                1035,
                442_000_000,
                5_000_000,
                vec!["R -", "O 5000000", "C 0"],
            ),
            (
                3073,
                442_000_000,
                5_000_000,
                vec!["R -", "O 5000000", "C 0"],
            ),
        ] {
            let (ok, lines) = fm_push(model, dial, offset);
            assert!(ok, "model {model} on {dial} Hz: reported applied");
            assert_eq!(lines, expect, "model {model} on {dial} Hz");
        }
        // No offset at all: nothing about it is sent, on the FTX-1 either.
        assert_eq!(fm_push(1051, 145_500_000, 0).1, ["R -", "C 0"]);
    }

    /// An offset the menu cannot hold (past 2000 steps, 100 MHz) is not written and not reported
    /// applied, as Hamlib's fixed driver refuses it, so the loop's retry ladder says so. A dial
    /// the FTX-1 does not answer leaves the offset unsaid rather than sent in a unit for the wrong
    /// band.
    #[test]
    fn an_ftx1_offset_the_menu_cannot_hold_or_place_is_not_written() {
        let (ok, lines) = fm_push(1051, 442_000_000, 100_025_000);
        assert!(!ok);
        assert_eq!(lines, ["R -", "f", "C 0"]);
        let (ok, lines) = fm_push(1051, 442_000_000, 100_000_000);
        assert!(ok);
        assert_eq!(lines, ["R -", "f", "W EX0103192000; 0", "C 0"]);

        let (addr, log) = mock_rigctld(|line: &str| {
            if line.starts_with('f') {
                "RPRT -9\n".to_string()
            } else {
                "RPRT 0\n".to_string()
            }
        });
        let mut rig = Rig::rigctld(&addr);
        rig.set_hamlib_model(1051);
        assert!(!rig.set_fm_repeater("minus", 600_000, 0.0));
        assert_eq!(*log.lock().unwrap(), ["R -", "f", "C 0"]);
    }

    /// The FTX-1's direct offset write is tied to the Hamlib it works around: when either fetch
    /// script names another release, this fails, so the write is retired or the constant moved on
    /// purpose rather than left standing by default.
    #[test]
    fn the_ftx1_offset_write_is_revisited_when_the_bundled_hamlib_changes() {
        for (script, text) in [
            (
                "scripts/fetch-hamlib.sh",
                include_str!("../../../scripts/fetch-hamlib.sh"),
            ),
            (
                "scripts/fetch-hamlib-unix.sh",
                include_str!("../../../scripts/fetch-hamlib-unix.sh"),
            ),
        ] {
            let ver = text
                .lines()
                .find_map(|l| l.strip_prefix("VER="))
                .unwrap_or_else(|| panic!("{script} names no VER= line"));
            assert_eq!(
                ver.trim(),
                FTX1_RPTR_OFFSET_BROKEN_HAMLIB,
                "{script} now bundles Hamlib {ver}. If that release's FTX-1 driver writes the \
                 2 m / 70 cm repeater offset in 50 kHz steps (ftx1_get_band_offset_token's \
                 multiplier 50000, menu maximum 2000), delete ftx1_rptr_offset_menu_write and \
                 send `O` again; if not, move FTX1_RPTR_OFFSET_BROKEN_HAMLIB to it"
            );
        }
    }

    /// A rigctld that keeps every byte it was sent, in order, over every connection: `f` answers
    /// a dial, `t` not keyed, everything else `RPRT 0`.
    fn mock_rigctld_bytes() -> (String, Arc<Mutex<Vec<u8>>>) {
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap().to_string();
        let bytes = Arc::new(Mutex::new(Vec::<u8>::new()));
        let bytes_w = bytes.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { return };
                let mut buf = [0u8; 256];
                let mut line = Vec::new();
                loop {
                    let n = match stream.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => n,
                    };
                    bytes_w.lock().unwrap().extend_from_slice(&buf[..n]);
                    for &b in &buf[..n] {
                        if b != b'\n' {
                            line.push(b);
                            continue;
                        }
                        let reply = match line.first() {
                            Some(b'f') => "14074123\n",
                            Some(b't') => "0\n",
                            _ => "RPRT 0\n",
                        };
                        line.clear();
                        if stream.write_all(reply.as_bytes()).is_err() {
                            return;
                        }
                    }
                }
            }
        });
        (addr, bytes)
    }

    /// The same session of radio control, from a new connection: every command the trace
    /// records, and the raw CAT and Morse it may name but never quote.
    fn traced_session(addr: &str) {
        let mut rig = Rig::rigctld(addr);
        rig.set_freq(14_074_123).unwrap();
        rig.set_mode("PKTUSB", 3000).unwrap();
        rig.set_split(true, "VFOB").unwrap();
        rig.set_split_freq(14_076_000).unwrap();
        rig.set_vfo("VFOA").unwrap();
        rig.ptt(true).unwrap();
        rig.ptt(false).unwrap();
        assert_eq!(rig.read_freq().unwrap(), 14_074_123);
        rig.send_morse("CQ W1AW").unwrap();
        rig.set_power(0.5).unwrap();
        rig.set_func("TUNER", true).unwrap();
        assert!(rig.send_raw_set("KY CQ W1AW;"));
        assert!(rig.send_raw_set("SS0570000;"));
    }

    #[test]
    fn the_cat_trace_sends_the_radio_identical_bytes() {
        // Diagnostics only: with the trace on, the radio is sent exactly what it is sent with
        // the trace off, byte for byte, and the trace writes radio control and nothing else.
        let _one = crate::cat_trace::TEST_LOCK
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        // The mock keeps a line's bytes before it answers it, and every command waited for its
        // answer: all of a session is in hand once it returns.
        let settled = |bytes: &Arc<Mutex<Vec<u8>>>| bytes.lock().unwrap().clone();
        crate::cat_trace::stop();
        let (off_addr, off_bytes) = mock_rigctld_bytes();
        traced_session(&off_addr);
        let off = settled(&off_bytes);

        crate::cat_trace::start();
        let (on_addr, on_bytes) = mock_rigctld_bytes();
        traced_session(&on_addr);
        // CAT keying chosen with no CAT link falls back to VOX: nothing is sent, and the trace
        // says the key happened.
        let mut no_link = Rig::with_control(None, PttMode::Cat);
        no_link.ptt(true).unwrap();
        no_link.ptt(false).unwrap();
        crate::cat_trace::stop();
        let on = settled(&on_bytes);

        assert!(!off.is_empty());
        assert_eq!(
            String::from_utf8_lossy(&on),
            String::from_utf8_lossy(&off),
            "the trace changed what the radio was sent"
        );
        let captured = crate::cat_trace::CAPTURED.lock().unwrap().clone();
        // One trace runs for the whole process, so other tests' radios are in it too: this one's
        // lines name its port.
        let (_, port) = on_addr.rsplit_once(':').unwrap();
        let link = format!(" :{port} ");
        let mine: Vec<&String> = captured.iter().filter(|l| l.contains(&link)).collect();
        for sent in [
            "F 14074123 -> RPRT 0",
            "M PKTUSB 3000 -> RPRT 0",
            "S 1 VFOB -> RPRT 0",
            "I 14076000 -> RPRT 0",
            "V VFOA -> RPRT 0",
            "T 1 -> RPRT 0",
            "T 0 -> RPRT 0",
            "f -> 14074123",
            "L RFPOWER 0.500 -> RPRT 0",
            "U TUNER 1 -> RPRT 0",
            "raw CAT SS (value not recorded) -> answered",
            "other command (not recorded)",
        ] {
            assert!(
                mine.iter().any(|l| l.contains(sent)),
                "{sent:?} is not in the trace: {mine:#?}"
            );
        }
        // The key with no link names no port.
        assert!(
            captured
                .iter()
                .any(|l| l.contains("PTT on via VOX (CAT keying with no CAT link; nothing sent)")),
            "{captured:#?}"
        );
        // A line that names no port may be this one's too: only another radio's port clears a line.
        assert!(
            !captured
                .iter()
                .filter(|l| l.contains(&link) || !l.contains("s :"))
                .any(|l| l.contains("W1AW") || l.contains("KY") || l.contains("0570000")),
            "the trace wrote a callsign, keyer text or a raw value: {captured:#?}"
        );
    }

    /// [`mock_rigctld`], but delivering each reply ONE LINE AT A TIME with `gap_ms` between
    /// them — the networked chain (rigctld → SmartSDR CAT → radio) that `command_inner`'s
    /// pre-command drain comment describes, made deterministic. A gap past
    /// `MULTILINE_TAIL_MS` is the case where the straggler misses its window entirely.
    /// Serves reconnections too, because dropping the stream is what an incomplete reply
    /// must do.
    fn mock_rigctld_split(
        gap_ms: u64,
        reply: impl Fn(&str) -> String + Send + Sync + 'static,
    ) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap().to_string();
        let log = Arc::new(Mutex::new(Vec::<String>::new()));
        let log_w = log.clone();
        let reply = Arc::new(reply);
        std::thread::spawn(move || {
            // ⚠️ ONE THREAD PER CONNECTION, and it is not tidiness. A test here drops the stream
            // mid-reply on purpose, so the old connection is still mid-`gap_ms` sleep when the
            // client reconnects. Serving connections in sequence would make accepting that
            // reconnect wait out the sleep, and under a loaded test binary that wait is what
            // would turn this case into the very kind of flake it exists to kill.
            while let Ok((mut stream, _)) = listener.accept() {
                let (log_w, reply) = (log_w.clone(), reply.clone());
                std::thread::spawn(move || {
                    let mut buf = [0u8; 256];
                    loop {
                        let n = match stream.read(&mut buf) {
                            Ok(0) | Err(_) => return,
                            Ok(n) => n,
                        };
                        let text = String::from_utf8_lossy(&buf[..n]).to_string();
                        for line in text.lines() {
                            log_w.lock().unwrap().push(line.to_string());
                            for (i, part) in reply(line).split_inclusive('\n').enumerate() {
                                if i > 0 {
                                    std::thread::sleep(Duration::from_millis(gap_ms));
                                }
                                if stream.write_all(part.as_bytes()).is_err() {
                                    return;
                                }
                            }
                        }
                    }
                });
            }
        });
        (addr, log)
    }

    /// **A SPLIT TWO-LINE REPLY MUST NOT POISON THE NEXT COMMAND** (CI flake, diagnosed
    /// 2026-09-21).
    ///
    /// [`Rig::command`]'s own header calls this a TX-safety invariant — "if a slow reply were
    /// left in the socket buffer, the next command would read it as its own answer … a keyed rig
    /// read as PTT ok". The guard installed for it, the pre-command drain, is NON-BLOCKING, so
    /// it discards only what has already arrived and a straggler still in flight walks straight
    /// past it. `read_mode_passband`'s own comment asserted the opposite ("the pre-command drain
    /// flushes the stray line so it never poisons the next command") and was wrong.
    ///
    /// Measured before the fix: `remote_read_level_value(Power)` got `raw=Some(2400.0)` — the
    /// passband of the preceding `m` — which the 0..=1 power range rejects as
    /// `ReadingUnavailable`. That is how it surfaced, as an FM-receiver test failing roughly one
    /// run in twenty.
    ///
    /// Both halves are asserted because either alone passes for the wrong reason: `m` must now
    /// GET its second line, and the next command must get ITS OWN answer.
    #[test]
    fn a_split_mode_reply_does_not_leak_its_passband_into_the_next_command() {
        let (addr, log) = mock_rigctld_split(5, |line| match line {
            "m" => "USB\n2400\n".to_string(),
            "l RFPOWER" => "0.500\n".to_string(),
            _ => "RPRT 0\n".to_string(),
        });
        let mut rig = Rig::with_control(Some(addr), PttMode::Cat);
        assert_eq!(
            rig.read_mode_passband(),
            (Some("USB".to_string()), Some(2400)),
            "both lines of a split reply belong to the `m` that asked for them"
        );
        assert_eq!(
            rig.read_meter_f32("RFPOWER"),
            Some(0.5),
            "the next command must read its OWN answer, not the stray passband"
        );
        assert_eq!(*log.lock().unwrap(), ["m", "l RFPOWER"]);
    }

    /// #381: on a link whose Hamlib driver SETS the power to answer a read of it, neither reader
    /// sends `l RFPOWER` — the heavy poll and the tune level read through `read_level`, the Remote
    /// level checks through `read_meter_f32` — while every other level still reads and a power
    /// the operator sets still goes out.
    #[test]
    fn a_refused_rf_power_read_sends_nothing_and_leaves_the_rest_of_the_radio_alone() {
        let (addr, log) = mock_rigctld(|line| match line {
            "l RFPOWER" | "l MICGAIN" => "0.500\n".to_string(),
            _ => "RPRT 0\n".to_string(),
        });
        let mut rig = Rig::with_control(Some(addr), PttMode::Vox);
        rig.set_never_send(&[(HamlibVerb::GetLevel, "RFPOWER")]);
        assert!(rig.read_level("RFPOWER").is_err(), "read_level refuses");
        assert_eq!(
            rig.read_meter_f32("RFPOWER"),
            None,
            "the raw reader refuses"
        );
        assert_eq!(
            rig.read_level("MICGAIN").ok(),
            Some(0.5),
            "other levels read"
        );
        rig.set_power(0.8).unwrap();
        assert_eq!(
            *log.lock().unwrap(),
            ["l MICGAIN", "L RFPOWER 0.800"],
            "no power read on the wire, and the operator's power write went out"
        );
    }

    /// The refusal matches the VERB and the whole TOKEN of a line, in either spelling — and
    /// nothing else. `l RF` is RF gain, not `l RFPOWER`; a read refusal does not block the write;
    /// a Sub-receiver line names `Sub`, not the level.
    #[test]
    fn a_refusal_matches_the_verb_and_the_whole_token_only() {
        use HamlibVerb::*;
        assert_eq!(
            HamlibVerb::of_line("l RFPOWER\n"),
            Some((GetLevel, "RFPOWER"))
        );
        assert_eq!(
            HamlibVerb::of_line("\\set_func MON 1\n"),
            Some((SetFunc, "MON"))
        );
        assert_eq!(
            HamlibVerb::of_line("L Sub RF 0.5\n"),
            Some((SetLevel, "Sub"))
        );
        assert_eq!(HamlibVerb::of_line("f\n"), None);
        assert_eq!(HamlibVerb::of_line("T 1\n"), None);
        let mut rig = Rig::with_control(Some("127.0.0.1:1".into()), PttMode::Vox);
        rig.set_never_send(&[(GetLevel, "RFPOWER"), (SetFunc, "MON")]);
        assert!(rig.refused_line("l RFPOWER\n").is_some());
        assert!(rig.refused_line("\\get_level RFPOWER\n").is_some());
        assert!(rig.refused_line("U MON 1\n").is_some());
        assert!(
            rig.refused_line("l RF\n").is_none(),
            "RF gain is not RF power"
        );
        assert!(
            rig.refused_line("L RFPOWER 0.8\n").is_none(),
            "the write is not refused"
        );
        assert!(
            rig.refused_line("u MON\n").is_none(),
            "nor the read of a refused write"
        );
    }

    /// A refused func write is a REFUSAL: nothing went out, so nothing is acting on it. The ATU
    /// path stands an FT QSO down on `Ok` and on `Uncertain`, never on `Refused` — so calling a
    /// line that never left `Uncertain` would stand a QSO down for a tune-up that never started.
    #[test]
    fn a_refused_func_write_is_a_refusal_not_an_uncertain_write() {
        let (addr, log) = mock_rigctld(|_| "RPRT 0\n".to_string());
        let mut rig = Rig::with_control(Some(addr), PttMode::Vox);
        rig.set_never_send(&[(HamlibVerb::SetFunc, "TUNER")]);
        assert!(matches!(
            rig.set_func_value("TUNER", ATU_START_TUNE),
            FuncSet::Refused(_)
        ));
        assert!(matches!(rig.set_func_value("VOX", 1), FuncSet::Ok));
        assert_eq!(
            *log.lock().unwrap(),
            ["U VOX 1"],
            "only the allowed line went out"
        );
    }

    /// **AND WHEN THE STRAGGLER MISSES ITS WINDOW, THE SOCKET IS DIRTY** (CI flake, diagnosed
    /// 2026-09-22 — the one the fix above did not close).
    ///
    /// The tail window bounds how long a multi-line verb waits for its last line, and then
    /// returns the lines that DID arrive. That fallback was correct about the reply and wrong
    /// about the CONNECTION: it returned `Ok`, so it skipped the drop that
    /// [`Rig::command`]'s header makes a TX-safety invariant ("if a slow reply were left in
    /// the socket buffer, the next command would read it as its own answer … a keyed rig read
    /// as PTT ok"), and the straggler arrived into a socket nobody was going to clean. The
    /// pre-command drain is non-blocking, so it catches the straggler only if it has already
    /// landed — a race, not a guard.
    ///
    /// The width here is `0`, which is not a contrivance: it is rigctld's own answer for the
    /// rig's default filter, and [`parse_mode_passband`] documents treating it as no-value.
    /// That makes the leaked line `0`, and `0` is exactly what `t` (get_ptt) answers for NOT
    /// KEYED — so the stale line does not merely fail to parse, it parses as the wrong
    /// transmit state on a rig that is keying. That is the named invariant, not an analogy.
    ///
    /// In the wild this reached an operator as `Reason::ReadingUnavailable` on an FM receiver
    /// adjustment: the leaked width landed on the next verb and `read_ptt`/`read_split`
    /// answered `None`, which the Remote radio owner refuses with.
    #[test]
    fn a_straggler_past_the_tail_window_never_answers_the_next_command() {
        let (addr, log) = mock_rigctld_split(250, |line| match line {
            // Two lines, the second far past MULTILINE_TAIL_MS.
            "m" => "USB\n0\n".to_string(),
            // The rig IS keying. Reading `0` here instead would be the desync.
            "t" => "1\n".to_string(),
            _ => "RPRT 0\n".to_string(),
        });
        let mut rig = Rig::with_control(Some(addr), PttMode::Cat);
        assert_eq!(
            rig.read_mode_passband(),
            (Some("USB".to_string()), None),
            "the fallback still returns the lines that DID arrive"
        );
        assert_eq!(
            rig.read_ptt(),
            Some(true),
            "the next command must read its OWN answer, never the stale width"
        );
        assert_eq!(
            *log.lock().unwrap(),
            ["m", "t"],
            "and it must ask the rig once, not paper over the leak with a retry"
        );
    }

    /// The same rule for the OTHER multi-line reader. `command_multiline` ends a `\dump_state`
    /// when the daemon goes quiet for a read window — that break means "finished" and leaves
    /// nothing behind. Its 2 s deadline is a different break with the opposite meaning: the
    /// daemon is STILL SENDING, and the remainder of a ~40-line dump would otherwise answer
    /// whatever we ask next. A dump line is a bare integer, so it parses as a frequency, a PTT
    /// state or a level just as readily as the real answer would.
    #[test]
    fn a_dump_that_outlasts_its_deadline_does_not_answer_the_next_command() {
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            // One thread per connection, for the reason `mock_rigctld_split` spells out: the
            // abandoned dump is still running when the client reconnects, and that reconnect
            // must not have to wait for it.
            while let Ok((mut stream, _)) = listener.accept() {
                std::thread::spawn(move || {
                    let mut buf = [0u8; 256];
                    loop {
                        let n = match stream.read(&mut buf) {
                            Ok(0) | Err(_) => return,
                            Ok(n) => n,
                        };
                        for line in String::from_utf8_lossy(&buf[..n]).to_string().lines() {
                            if line.starts_with("\\dump_state") {
                                // Never goes quiet and never ends, so the 2 s deadline is what
                                // stops the read — with the rest of the dump still coming.
                                for _ in 0..200 {
                                    if stream.write_all(b"1\n").is_err() {
                                        return;
                                    }
                                    std::thread::sleep(Duration::from_millis(50));
                                }
                            } else if stream.write_all(b"14074000\n").is_err() {
                                return;
                            }
                        }
                    }
                });
            }
        });
        let mut rig = Rig::with_control(Some(addr), PttMode::Cat);
        // The dump is unparseable, which is fine and not what this asserts.
        let _ = rig.read_rx_ranges();
        assert_eq!(
            rig.read_freq().ok(),
            Some(14_074_000),
            "the next command must read its OWN answer, not the tail of an abandoned dump"
        );
    }

    /// The other direction, and it is what keeps the fix from costing a deadline on every
    /// refusal: an `RPRT` line is rigctld's WHOLE answer, carrying none of the payload lines a
    /// success would. A two-line verb must return on it at once rather than wait out the tail
    /// window for a line that is never coming.
    #[test]
    fn a_refused_two_line_verb_returns_at_once_rather_than_waiting_for_a_second_line() {
        let (addr, _log) = mock_rigctld(|line| match line {
            "m" => "RPRT -1\n".to_string(),
            _ => "RPRT 0\n".to_string(),
        });
        let mut rig = Rig::with_control(Some(addr), PttMode::Cat);
        let started = std::time::Instant::now();
        assert_eq!(rig.read_mode_passband(), (None, None));
        assert!(
            started.elapsed() < Duration::from_millis(80),
            "a refusal must not wait out the multi-line tail window: {:?}",
            started.elapsed()
        );
    }

    /// The single-line path must stay EXACTLY the pre-change condition — "ends with a newline"
    /// and nothing more. Every verb but `m` and `s` comes through it, keying included, so a new
    /// way for it to say "not yet" would be a new way for CAT to fail. The bare-newline row is
    /// the one that a non-empty-line count would silently change.
    #[test]
    fn counting_lines_never_changes_the_answer_for_a_single_line_verb() {
        for body in ["RPRT 0\n", "14074000\n", "\n", "0.500\n", "USB\n2400\n"] {
            assert_eq!(
                reply_complete(body.as_bytes(), 1),
                body.ends_with('\n'),
                "single-line completion must be the old newline test: {body:?}"
            );
        }
        assert!(!reply_complete(b"14074000", 1), "no newline, not complete");
        // Two-line verbs are the only ones that count, and an RPRT ends them early.
        assert!(!reply_complete(b"USB\n", 2), "one of two lines is not done");
        assert!(reply_complete(b"USB\n2400\n", 2), "both lines present");
        assert!(
            reply_complete(b"RPRT -1\n", 2),
            "a refusal is the whole reply"
        );
    }

    /// EINTR IS NOT "THE PEER WENT QUIET". A signal can cut a blocking read short before it
    /// has waited at all, and both reply loops used to treat that as a hard error: the
    /// single-line one returned it (and the caller dropped the stream), the multi-line one
    /// would have ended the reply early. On a busy machine that is a CAT failure with no cause
    /// an operator could ever find. CI hit exactly this on 2026-08-21.
    ///
    /// Both directions, because a classifier proven one way is half a test: the transient kinds
    /// must retry, and the genuinely broken ones must NOT — retrying a reset connection forever
    /// is the opposite failure and it hangs the radio loop instead of erroring.
    #[test]
    fn eintr_is_retried_but_a_broken_stream_is_not() {
        use std::io::ErrorKind::*;
        for k in [WouldBlock, TimedOut, Interrupted] {
            assert!(
                read_should_retry(k),
                "{k:?} means nothing was read — retry it"
            );
        }
        for k in [
            ConnectionReset,
            ConnectionAborted,
            BrokenPipe,
            UnexpectedEof,
            NotConnected,
            PermissionDenied,
        ] {
            assert!(
                !read_should_retry(k),
                "{k:?} is a broken stream — must NOT retry"
            );
        }
    }

    #[test]
    fn slow_fragmented_reply_still_reads_whole_line() {
        // SmartSDR CAT chains answer slower than a local rigctld and TCP can
        // fragment: 700 ms in, byte-at-a-time. The old single-500ms-read
        // returned "" here (operator report: green connect, dead control).
        // This is the NETWORK transport, so the long 2.5 s command deadline
        // applies (a serial rig would use the short one) — mark it slow.
        use std::io::Write as _;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            let mut buf = [0u8; 64];
            use std::io::Read as _;
            let _ = sock.read(&mut buf); // consume the "f\n"
            std::thread::sleep(std::time::Duration::from_millis(700));
            for b in b"14074000\n" {
                let _ = sock.write_all(&[*b]);
                let _ = sock.flush();
                std::thread::sleep(std::time::Duration::from_millis(30));
            }
        });
        let mut rig = Rig::rigctld(&addr.to_string());
        rig.set_slow_transport(true); // network chain → long deadline
        assert_eq!(rig.read_freq().expect("whole reply assembled"), 14_074_000);
    }

    #[test]
    fn a_nul_terminated_raw_cat_reply_is_read_instead_of_timing_out() {
        // THE BUG THIS PINS, and it was silent in three places at once. rigctld's `w` (send_cmd)
        // returns the RIG's own reply, terminated by a NUL and no newline — measured against
        // Hamlib 4.7.0 driving an FT-710: `w MD0;` → "MD02;\0". `command_inner` returned only on
        // `\n`, so a raw read burned its whole deadline, errored, and dropped the connection.
        //
        // Consequences, all invisible: `raw_mode_query` (13 Yaesu models — the mode ground truth
        // that Hamlib's cached `m` cannot give) never once succeeded, and the FT-710 RF scope could
        // never learn its span or sweep mode, so it published nothing and reported "the radio is
        // not sending a spectrum" while the radio was sending one (station, 2026-08-19).
        //
        // The fake daemon here answers EXACTLY as the real one does — no newline anywhere — so the
        // test fails on the old code by timing out rather than by comparing strings.
        use std::io::{Read as _, Write as _};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            let mut buf = [0u8; 64];
            let _ = sock.read(&mut buf); // consume "w MD0;\n"
            let _ = sock.write_all(b"MD02;\0"); // NUL-terminated, NO newline — the real shape
        });
        let mut rig = Rig::rigctld(&addr.to_string());
        let started = std::time::Instant::now();
        let reply = rig.send_raw("MD0;");
        // The NUL must be stripped, and the rig's own `;` must NOT be — callers parse the rig's
        // string. `MD02;` is USB on a Yaesu.
        assert_eq!(reply.as_deref(), Some("MD02;"));
        // And it must return promptly rather than after the deadline: the old code "worked" only in
        // the sense that it eventually gave up, and each give-up dropped the CAT connection. 700 ms
        // is the serial deadline; anything near it means we are still waiting for a newline.
        assert!(
            started.elapsed() < std::time::Duration::from_millis(400),
            "returned after {:?} — that is a timeout, not a read",
            started.elapsed()
        );
    }

    /// A rigctld that answers each line `delay` after it arrives, or never (`None`), with
    /// `reply(line)`. One connection after another, since a reply missed by its deadline drops
    /// the connection.
    fn mock_rigctld_late(
        delay: Option<Duration>,
        reply: impl Fn(&str) -> String + Send + 'static,
    ) -> String {
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut buf = [0u8; 256];
                'conn: loop {
                    let n = match stream.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => n,
                    };
                    for line in String::from_utf8_lossy(&buf[..n]).lines() {
                        let Some(delay) = delay else { continue };
                        std::thread::sleep(delay);
                        if stream.write_all(reply(line).as_bytes()).is_err() {
                            break 'conn;
                        }
                    }
                }
            }
        });
        addr
    }

    /// The tune-time meter read ENDS at its deadline. A tune carrier plays from a 250 ms lead, so
    /// the meter read made under it gets 120 ms and is abandoned past that. Each socket read used
    /// to wait its whole 500 ms window before the deadline was looked at: a rig that never
    /// answered held the loop 500 ms, and a reply at 300 ms was taken.
    #[test]
    fn a_tune_time_meter_read_ends_at_its_deadline() {
        let meters = |line: &str| {
            if line.starts_with("w ") {
                "RM4128;\0".to_string()
            } else {
                "1.5\n".to_string()
            }
        };
        let late = || Some(Duration::from_millis(300));
        let timed = |f: &mut dyn FnMut() -> Option<String>| {
            let started = std::time::Instant::now();
            (f(), started.elapsed())
        };
        let mut silent = Rig::rigctld(&mock_rigctld_late(None, meters));
        let (silent_value, silent_took) = timed(&mut || {
            silent
                .read_meter_f32_within("SWR", Some(120))
                .map(|v| v.to_string())
        });
        let mut slow = Rig::rigctld(&mock_rigctld_late(late(), meters));
        let (late_value, late_took) = timed(&mut || {
            slow.read_meter_f32_within("SWR", Some(120))
                .map(|v| v.to_string())
        });
        let mut slow_raw = Rig::rigctld(&mock_rigctld_late(late(), meters));
        let (raw_value, raw_took) = timed(&mut || slow_raw.send_raw_within("RM4;", Some(120)));
        assert_eq!(
            (silent_value, late_value, raw_value),
            (None, None, None),
            "a meter answered after the 120 ms deadline is a miss, never a reading"
        );
        for (what, took) in [
            ("no answer", silent_took),
            ("answer at 300 ms", late_took),
            ("raw answer at 300 ms", raw_took),
        ] {
            assert!(
                took < Duration::from_millis(400),
                "{what}: the 120 ms read held the loop {took:?}"
            );
        }
        // Controls: the same 300 ms answers are read under the transport's own deadline.
        let mut normal = Rig::rigctld(&mock_rigctld_late(late(), meters));
        assert_eq!(normal.read_meter_f32("SWR"), Some(1.5));
        let mut normal_raw = Rig::rigctld(&mock_rigctld_late(late(), meters));
        assert_eq!(normal_raw.send_raw("RM4;").as_deref(), Some("RM4128;"));
    }

    /// PTT keeps its deadline exactly as it was: looked at between reads, so a `T 1` answered at
    /// 800 ms (past the 700 ms PTT deadline, inside the second read) is still taken. Only the
    /// tune-time meter reads end at their deadline.
    #[test]
    fn a_key_answered_after_the_ptt_deadline_is_still_taken_as_before() {
        let mut rig = Rig::rigctld(&mock_rigctld_late(Some(Duration::from_millis(800)), |_| {
            "RPRT 0\n".to_string()
        }));
        assert_eq!(rig.ptt(true).map_err(|e| e.to_string()), Ok(()));
    }

    #[test]
    fn a_newline_terminated_reply_still_works_and_keeps_its_own_shape() {
        // The other half of the guard: accepting NUL must not have broken the ordinary path, and a
        // reply containing NO nul must still be read on its newline. Without this, the fix above
        // could have been written as "return on NUL" and passed its own test.
        use std::io::{Read as _, Write as _};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            let mut buf = [0u8; 64];
            let _ = sock.read(&mut buf);
            let _ = sock.write_all(b"14074000\n");
        });
        let mut rig = Rig::rigctld(&addr.to_string());
        assert_eq!(
            rig.read_freq().expect("newline reply still read"),
            14_074_000
        );
    }

    #[test]
    fn timed_out_reply_errors_and_drops_stream_so_the_next_command_cannot_desync() {
        // The C3 desync: a reply that lands after the 2.5 s deadline must NOT be
        // left in the socket for the next command to read as its own answer.
        // Command 1's reply arrives late (past the deadline) → the command must
        // error AND drop the stream; command 2 reconnects and reads its OWN
        // fresh reply, never the stale one.
        //
        // Every command but a KEY line still drops the connection on a timeout, which is what
        // this pins. A key line (`T …`) no longer does: dropping it left the late key live inside
        // rigctld while its release went out on a new connection and could be carried out first,
        // leaving the radio keyed. A late key's answer is counted as owed and read before the
        // next command's, so the same desync stays impossible on a connection kept open — see
        // `a_late_key_and_its_release_arrive_on_one_connection_in_order` and
        // `a_late_key_reply_is_consumed_never_read_as_the_next_answer`.
        use std::io::{Read as _, Write as _};
        use std::sync::atomic::{AtomicUsize, Ordering};
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap();
        let n = Arc::new(AtomicUsize::new(0));
        std::thread::spawn(move || {
            for conn in listener.incoming() {
                let mut sock = match conn {
                    Ok(s) => s,
                    Err(_) => break,
                };
                let idx = n.fetch_add(1, Ordering::SeqCst);
                std::thread::spawn(move || {
                    let mut buf = [0u8; 64];
                    let _ = sock.read(&mut buf); // consume the command line
                    if idx == 0 {
                        // Reply LATE — past the 2.5 s deadline. The client has
                        // already abandoned this command; this write is stale.
                        std::thread::sleep(std::time::Duration::from_millis(2_800));
                        let _ = sock.write_all(b"RPRT 0\n");
                    } else {
                        let _ = sock.write_all(b"14074000\n"); // fresh, immediate
                    }
                });
            }
        });
        let mut rig = Rig::rigctld(&addr.to_string());
        // Slow reply must be an ERROR, never a silent success.
        assert!(
            rig.set_mode("USB", 0).is_err(),
            "reply past the 2.5 s deadline must error, not succeed"
        );
        // Stream was dropped; the next command reconnects and reads its OWN reply.
        assert_eq!(
            rig.read_freq().expect("reconnect + fresh reply"),
            14_074_000,
            "next command must read its own reply, not the stale RPRT 0"
        );
    }

    /// What [`mock_rigctld_paced`] carried out: `(connection, line)`, in order.
    type CarriedOut = Vec<(usize, String)>;

    /// A rigctld that serves each connection on its own thread and, as rigctld does, ONE LINE AT A
    /// TIME in the order it arrived: `answer(line)` says how long that line takes and what it
    /// answers, or `None` for a line it never answers. The log is `(connection, line)` in the order
    /// the lines were CARRIED OUT, which is the order the radio sees them.
    fn mock_rigctld_paced(
        answer: impl Fn(&str) -> Option<(Duration, String)> + Send + Sync + 'static,
    ) -> (String, Arc<Mutex<CarriedOut>>) {
        use std::io::BufRead;
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap().to_string();
        let log = Arc::new(Mutex::new(Vec::<(usize, String)>::new()));
        let log_w = log.clone();
        let answer = Arc::new(answer);
        std::thread::spawn(move || {
            for (conn, stream) in listener.incoming().enumerate() {
                let Ok(mut stream) = stream else { break };
                let (log_w, answer) = (log_w.clone(), answer.clone());
                std::thread::spawn(move || {
                    let Ok(reader) = stream.try_clone() else {
                        return;
                    };
                    for line in std::io::BufReader::new(reader).lines() {
                        let Ok(line) = line else { return };
                        let Some((delay, reply)) = answer(&line) else {
                            log_w.lock().unwrap().push((conn, line));
                            continue;
                        };
                        std::thread::sleep(delay);
                        log_w.lock().unwrap().push((conn, line));
                        if stream.write_all(reply.as_bytes()).is_err() {
                            return;
                        }
                    }
                });
            }
        });
        (addr, log)
    }

    /// Wait (bounded) for the mock's log to reach `n` lines carried out.
    fn wait_for_lines(log: &Mutex<CarriedOut>, n: usize) -> CarriedOut {
        let until = std::time::Instant::now() + Duration::from_secs(5);
        loop {
            let seen = log.lock().unwrap().clone();
            if seen.len() >= n || std::time::Instant::now() >= until {
                return seen;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// ⛔ A LATE KEY IS NEVER OVERTAKEN BY ITS RELEASE. rigctld can hold a `T 1` for seconds (a
    /// mode write in front of it waiting out Hamlib's timeout, with rigctld's one client lock held).
    /// The key used to miss its 700 ms deadline and DROP the connection with the `T 1` still live
    /// inside rigctld; the release then went out on a NEW connection, whose thread rigctld's lock
    /// does not serve in arrival order, so the release could run first and leave the radio keyed
    /// after the operator let go. The release must go out behind the key on the SAME connection,
    /// which rigctld carries out in order, whatever its lock does.
    #[test]
    fn a_late_key_and_its_release_arrive_on_one_connection_in_order() {
        let (addr, log) = mock_rigctld_paced(|line| {
            let delay = if line == "T 1" { 1_500 } else { 0 };
            Some((Duration::from_millis(delay), "RPRT 0\n".to_string()))
        });
        let mut rig = Rig::rigctld(&addr);
        let key = rig.ptt(true);
        assert!(
            key.as_ref().is_err_and(deadline_passed),
            "a key answered at 1.5 s misses the 700 ms deadline: {key:?}"
        );
        assert!(rig.keyed, "a key-down attempt is keyed until released");
        // The release queues behind the key, so its answer comes once the key's has.
        let release = rig.ptt(false);
        assert_eq!(release.map_err(|e| e.to_string()), Ok(()));
        assert!(!rig.keyed, "a confirmed release clears keyed");
        assert_eq!(
            wait_for_lines(&log, 2),
            vec![(0, "T 1".to_string()), (0, "T 0".to_string())],
            "the key and its release on one connection, the key carried out first"
        );
    }

    /// ⛔ A KEY GIVEN UP ON THAT IS CARRIED OUT AFTER ALL IS SAID, ONCE. Behind a rigctld held up
    /// for many seconds a key-down Nexus had given up on (a Tune that ended unconfirmed) reached
    /// the radio long after, and nothing said so: the late answer was set aside like any owed one.
    /// Its answer is now a late key, with how long after it was sent; the radio loop unkeys again
    /// and tells the operator.
    #[test]
    fn a_key_given_up_on_and_answered_later_is_a_late_key_said_once() {
        let (addr, _log) = mock_rigctld_paced(|line| {
            let delay = if line == "T 1" { 1_500 } else { 0 };
            Some((Duration::from_millis(delay), "RPRT 0\n".to_string()))
        });
        let mut rig = Rig::rigctld(&addr);
        assert!(
            rig.ptt(true).is_err_and(|e| deadline_passed(&e)),
            "premise: the key's answer is late"
        );
        rig.give_up_owed_keys();
        assert_eq!(rig.take_late_key(), None, "nothing has landed yet");
        assert_eq!(rig.ptt(false).map_err(|e| e.to_string()), Ok(()));
        let late = rig.take_late_key();
        assert!(
            late.is_some_and(|l| l.after >= Duration::from_millis(1_400)
                && l.accepted
                && !l.superseded),
            "the key given up on landed: {late:?}"
        );
        assert_eq!(rig.take_late_key(), None, "said once");
    }

    /// A late answer that REFUSES the key given up on is no key the radio carried out: it is
    /// reported (the loop still unkeys once more, fail-closed) but as not accepted, so nothing says
    /// the radio keyed. Hamlib's own "the rig did not answer" is not an acceptance either. Each
    /// answer is judged whole, however the reads split it.
    #[test]
    fn a_late_refusal_of_a_key_given_up_on_is_not_a_key_that_keyed() {
        for answer in ["RPRT -1\n", "RPRT -11\n", "RPRT -5\n"] {
            let (addr, _log) = mock_rigctld_paced(move |line| {
                let delay = if line == "T 1" { 1_500 } else { 0 };
                let reply = if line == "T 1" { answer } else { "RPRT 0\n" };
                Some((Duration::from_millis(delay), reply.to_string()))
            });
            let mut rig = Rig::rigctld(&addr);
            assert!(rig.ptt(true).is_err(), "{answer:?}: premise, late");
            rig.give_up_owed_keys();
            let _ = rig.ptt(false);
            let late = rig.take_late_key();
            assert!(late.is_some_and(|l| !l.accepted), "{answer:?}: {late:?}");
        }
    }

    /// ⛔ A KEY CONFIRMED BEHIND A LATE ONE SUPERSEDES IT. A second Tune keyed while the first
    /// one's key (given up on) was still owed reads that late answer first and then its own: the
    /// radio is keyed by the second, confirmed key, so the late one is reported as superseded and
    /// nothing says the radio keyed late after a Tune that worked.
    #[test]
    fn a_key_confirmed_behind_a_late_one_supersedes_it() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let first = Arc::new(AtomicBool::new(true));
        let (addr, _log) = mock_rigctld_paced(move |line| {
            let held = line == "T 1" && first.swap(false, Ordering::SeqCst);
            let delay = if held { 1_500 } else { 0 };
            Some((Duration::from_millis(delay), "RPRT 0\n".to_string()))
        });
        let mut rig = Rig::rigctld(&addr);
        rig.set_network_chain(true);
        assert!(rig.ptt(true).is_err(), "premise: the first key is late");
        rig.give_up_owed_keys();
        assert!(
            rig.key_awaiting_answer(false).is_ok(),
            "premise: the second key is confirmed"
        );
        let late = rig.take_late_key();
        assert!(late.is_some_and(|l| l.superseded), "{late:?}");
    }

    /// ⛔ A KEY GIVEN UP ON, OR LEFT OWED ON A DROPPED CONNECTION, ASKS FOR A WATCH ON THE RADIO'S
    /// PTT. Its key can still reach the radio after the release, on a rigctld that does not serve
    /// its connections in order, and nothing on the link would say so. Once each; a key answered in
    /// time asks for none.
    #[test]
    fn a_key_given_up_on_or_left_on_a_dropped_connection_asks_for_a_ptt_watch() {
        let (addr, _log) = mock_rigctld_paced(|line| {
            let delay = if line == "T 1" { 1_500 } else { 0 };
            Some((Duration::from_millis(delay), "RPRT 0\n".to_string()))
        });
        let mut given_up = Rig::rigctld(&addr);
        assert!(given_up.ptt(true).is_err());
        assert!(!given_up.take_key_watch(), "owed, not yet given up");
        given_up.give_up_owed_keys();
        assert!(given_up.take_key_watch(), "given up");
        assert!(!given_up.take_key_watch(), "once");

        let mut dropped = Rig::rigctld(&addr);
        assert!(dropped.ptt(true).is_err());
        dropped.reconnect_for_test();
        assert!(
            dropped.take_key_watch(),
            "left owed on a dropped connection"
        );

        let (addr, _log) = mock_rigctld_paced(|_| Some((Duration::ZERO, "RPRT 0\n".to_string())));
        let mut on_time = Rig::rigctld(&addr);
        assert!(on_time.ptt(true).is_ok());
        on_time.give_up_owed_keys();
        on_time.reconnect_for_test();
        assert!(!on_time.take_key_watch(), "a key answered in time");
    }

    /// ⛔ A KEY RIGCTLD MAY HAVE SENT TWICE ASKS TO BE WATCHED FOR: one answered "timed out", at once
    /// or late, and one accepted late. One answered at once was sent once, and a refused one keyed
    /// nothing.
    #[test]
    fn a_key_answered_timed_out_or_late_may_have_a_copy_under_way() {
        for (after_ms, answer, copy) in [
            (0, "RPRT -5\n", true),
            (1_200, "RPRT -5\n", true),
            (500, "RPRT 0\n", true),
            (1_200, "RPRT 0\n", true),
            (0, "RPRT 0\n", false),
            (0, "RPRT -9\n", false),
            (1_200, "RPRT -9\n", false),
        ] {
            let (addr, _log) = mock_rigctld_paced(move |line| {
                Some(match line {
                    "T 1" => (Duration::from_millis(after_ms), answer.to_string()),
                    _ => (Duration::ZERO, "RPRT 0\n".to_string()),
                })
            });
            let mut rig = Rig::rigctld(&addr);
            let _ = rig.ptt(true);
            assert!(rig.take_key_sent() && !rig.take_key_sent(), "sent, once");
            std::thread::sleep(Duration::from_millis(after_ms));
            let _ = rig.ptt(false);
            assert_eq!(rig.take_key_echo(), copy, "{answer:?} after {after_ms} ms");
            assert!(!rig.take_key_echo(), "once");
            assert!(!rig.take_key_sent(), "a release is no key");
        }
    }

    /// The controls: a key answered in time, a late key nobody gave up on (the over it keyed still
    /// went out, as a slot over on a late key does), and a key given up on once its answer was
    /// already in, are no late key.
    #[test]
    fn a_key_answered_in_time_or_not_given_up_on_is_no_late_key() {
        let (addr, _log) = mock_rigctld_paced(|line| {
            Some(match line {
                "f" => (Duration::ZERO, "14074000\n".to_string()),
                _ => (Duration::ZERO, "RPRT 0\n".to_string()),
            })
        });
        let mut on_time = Rig::rigctld(&addr);
        assert!(on_time.ptt(true).is_ok());
        assert!(on_time.ptt(false).is_ok());
        assert_eq!(on_time.take_late_key(), None, "a key answered in time");

        let (addr, _log) = mock_rigctld_paced(|line| {
            Some(match line {
                "T 1" => (Duration::from_millis(1_500), "RPRT 0\n".to_string()),
                "f" => (Duration::ZERO, "14074000\n".to_string()),
                _ => (Duration::ZERO, "RPRT 0\n".to_string()),
            })
        });
        let mut held = Rig::rigctld(&addr);
        assert!(held.ptt(true).is_err(), "premise: the key's answer is late");
        std::thread::sleep(Duration::from_millis(1_600));
        assert_eq!(held.read_freq().map_err(|e| e.to_string()), Ok(14_074_000));
        assert_eq!(held.take_late_key(), None, "nobody gave up on it");
        held.give_up_owed_keys();
        assert!(held.ptt(false).is_ok());
        assert_eq!(held.take_late_key(), None, "its answer was in before");
        assert!(
            held.ptt(true).is_err(),
            "premise: the next key's answer is late"
        );
        assert_eq!(held.ptt(false).map_err(|e| e.to_string()), Ok(()));
        assert_eq!(held.take_late_key(), None, "released, never given up on");
    }

    /// A rigctld-compatible server answers a verb it does not implement with `RPRT -11`. That is a
    /// refusal, answered at once: the read fails as one (never as no answer in time), it is asked
    /// once, and the connection stays, so the next command goes out on it and is answered.
    #[test]
    fn a_verb_the_server_does_not_implement_is_refused_once_on_a_kept_connection() {
        let (addr, log) = mock_rigctld_paced(|line| {
            Some(match line {
                "f" => (Duration::ZERO, "14074000\n".to_string()),
                _ => (Duration::ZERO, "RPRT -11\n".to_string()),
            })
        });
        let mut rig = Rig::rigctld(&addr);
        let level = rig.read_level("KEYSPD");
        assert!(
            level.as_ref().is_err_and(|e| !no_answer_in_time(e)),
            "a refusal, not a silent link: {level:?}"
        );
        assert_eq!(rig.read_freq().map_err(|e| e.to_string()), Ok(14_074_000));
        assert_eq!(
            wait_for_lines(&log, 2),
            vec![(0, "l KEYSPD".to_string()), (0, "f".to_string())],
            "asked once, and the connection kept"
        );
    }

    /// ⛔ A DUMP CUT SHORT BY A GAP ON THE NETWORK NEVER ANSWERS THE NEXT COMMAND. A rigctld on
    /// another computer is shared directly now, so `\dump_state` crosses the network. A gap in the
    /// middle of it longer than the quiet window ended the read early with the connection kept;
    /// the rest of the dump came in behind the next command's write and was read as its answer
    /// (here a dial read took a line of the dump for the dial). On a slow transport the
    /// connection is not kept past a dump, so the next command reads its own answer.
    #[test]
    fn a_dump_cut_short_by_a_network_gap_never_answers_the_next_command() {
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                std::thread::spawn(move || {
                    use std::io::BufRead;
                    let Ok(reader) = stream.try_clone() else {
                        return;
                    };
                    for line in std::io::BufReader::new(reader).lines() {
                        let Ok(line) = line else { return };
                        let ok = if line == "\\dump_state" {
                            // The first half, a gap longer than the quiet window, the rest.
                            stream.write_all(b"1\n2\n0\n").is_ok() && {
                                std::thread::sleep(Duration::from_millis(600));
                                stream.write_all(b"7100000\n").is_ok()
                            }
                        } else if line == "f" {
                            stream.write_all(b"14074000\n").is_ok()
                        } else {
                            stream.write_all(b"RPRT 0\n").is_ok()
                        };
                        if !ok {
                            return;
                        }
                    }
                });
            }
        });
        let mut rig = Rig::rigctld(&addr);
        rig.set_slow_transport(true);
        let _ = rig.read_rx_ranges();
        assert_eq!(
            rig.read_freq().map_err(|e| e.to_string()),
            Ok(14_074_000),
            "the dial read took the dump's tail for its answer"
        );
    }

    /// A late key's answer is the key's, never the next command's: a read made while it is still
    /// owed sends nothing and says it got no answer in time (so the radio loop still counts a
    /// silent link), and once the key's answer is in, the next command reads its own. The late
    /// answer here is a refusal, so a release that took it for its own would fail.
    #[test]
    fn a_late_key_reply_is_consumed_never_read_as_the_next_answer() {
        let (addr, log) = mock_rigctld_paced(|line| {
            Some(match line {
                "T 1" => (Duration::from_millis(2_500), "RPRT -1\n".to_string()),
                "f" => (Duration::ZERO, "14074000\n".to_string()),
                _ => (Duration::ZERO, "RPRT 0\n".to_string()),
            })
        });
        let mut rig = Rig::rigctld(&addr);
        assert!(rig.ptt(true).is_err());
        let early = rig.read_freq();
        assert!(
            early.as_ref().is_err_and(no_answer_in_time),
            "a read while the key's answer is owed is no answer in time: {early:?}"
        );
        wait_for_lines(&log, 1);
        assert_eq!(rig.read_freq().map_err(|e| e.to_string()), Ok(14_074_000));
        assert_eq!(rig.ptt(false).map_err(|e| e.to_string()), Ok(()));
        assert!(!rig.keyed);
        assert_eq!(
            wait_for_lines(&log, 3),
            vec![
                (0, "T 1".to_string()),
                (0, "f".to_string()),
                (0, "T 0".to_string())
            ],
            "the early read never went out; everything on the key's connection"
        );
    }

    /// Negative control: keeping the connection after a late key does not keep a DEAD one. A
    /// rigctld that closes the connection under the owed key fails the release, which leaves the
    /// rig keyed (so every unkey path keeps trying), and a later release reconnects and is
    /// confirmed.
    #[test]
    fn a_dead_socket_after_a_late_key_still_unkeys_until_confirmed() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap().to_string();
        let conns = Arc::new(AtomicUsize::new(0));
        let conns_w = conns.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let idx = conns_w.fetch_add(1, Ordering::SeqCst);
                std::thread::spawn(move || {
                    let mut buf = [0u8; 64];
                    if idx == 0 {
                        // Take the key, never answer it, and go away.
                        let _ = stream.read(&mut buf);
                        std::thread::sleep(Duration::from_millis(900));
                        return;
                    }
                    while let Ok(n) = stream.read(&mut buf) {
                        if n == 0 || stream.write_all(b"RPRT 0\n").is_err() {
                            return;
                        }
                    }
                });
            }
        });
        let mut rig = Rig::rigctld(&addr);
        assert!(rig.ptt(true).is_err());
        std::thread::sleep(Duration::from_millis(300)); // the key's connection is gone by now
        let mut releases = Vec::new();
        for _ in 0..3 {
            let r = rig.ptt(false);
            releases.push(r.is_ok());
            assert_eq!(rig.keyed, r.is_err(), "keyed until a release is confirmed");
            if r.is_ok() {
                break;
            }
        }
        assert_eq!(
            releases.last(),
            Some(&true),
            "a release is confirmed: {releases:?}"
        );
        assert!(conns.load(Ordering::SeqCst) >= 2, "it reconnected");
    }

    /// Negative control: a rigctld that never answers anything is still a silent link. Every
    /// command fails with no answer in time, each by its own deadline, a release nobody confirmed
    /// leaves the rig keyed, and dropping the rig still sends the release, on the key's
    /// connection.
    #[test]
    fn a_rigctld_that_never_answers_is_still_a_silent_link_and_still_unkeyed_on_drop() {
        let (addr, log) = mock_rigctld_paced(|_| None);
        let mut rig = Rig::rigctld(&addr);
        let started = std::time::Instant::now();
        assert!(rig.ptt(true).is_err_and(|e| deadline_passed(&e)));
        for _ in 0..2 {
            let read = rig.read_freq();
            assert!(read.is_err_and(|e| no_answer_in_time(&e)));
        }
        assert!(rig.ptt(false).is_err());
        assert!(rig.keyed, "an unconfirmed release leaves the rig keyed");
        assert!(
            started.elapsed() < Duration::from_secs(6),
            "every command ended by its deadline: {:?}",
            started.elapsed()
        );
        drop(rig);
        assert_eq!(
            wait_for_lines(&log, 3),
            vec![
                (0, "T 1".to_string()),
                (0, "T 0".to_string()),
                (0, "T 0".to_string())
            ],
            "the reads never went out; the release and the drop's release follow the key"
        );
    }

    /// ⛔ A CONNECTION ONE ANSWER BEHIND FOR GOOD IS GIVEN UP, BUT ONLY ONCE THE RELEASE IS QUEUED. A
    /// peer that loses the answer to one key leaves Nexus one answer behind for good: each release
    /// takes its own `RPRT 0` for the lost one and reads as unconfirmed, the rig reads as keyed while
    /// the radio is not, and every read waits on an answer that never comes. Once a release has gone
    /// out behind the key and the bound has passed, the connection is given up and the next release,
    /// on a new one, is confirmed. Never before the release is queued: a read past the bound with
    /// only the key queued still sends nothing and opens nothing.
    #[test]
    fn a_lost_key_answer_is_given_up_once_its_release_is_queued() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let first = Arc::new(AtomicBool::new(true));
        let lose = first.clone();
        let (addr, log) = mock_rigctld_paced(move |line| {
            if line == "T 1" && lose.swap(false, Ordering::SeqCst) {
                return None; // the radio keyed; its answer is lost
            }
            Some(match line {
                "f" => (Duration::ZERO, "14074000\n".to_string()),
                _ => (Duration::ZERO, "RPRT 0\n".to_string()),
            })
        });
        let mut rig = Rig::rigctld(&addr);
        // Longer than one release's own wait and shorter than two, so only answers owed without a
        // break across several releases reach it.
        rig.owed_bound = Duration::from_millis(1_500);
        assert!(rig.ptt(true).is_err());
        std::thread::sleep(Duration::from_millis(1_600));
        assert!(
            rig.read_freq().is_err_and(|e| no_answer_in_time(&e)),
            "past the bound with no release queued, nothing is given up"
        );
        assert_eq!(
            log.lock().unwrap().clone(),
            vec![(0, "T 1".to_string())],
            "the read went out, or a new connection opened, before the release was queued"
        );
        // The release goes out behind the lost answer and takes its own answer for it.
        assert!(rig.ptt(false).is_err(), "premise: one answer behind");
        assert!(rig.keyed);
        let mut tries = 0;
        while rig.keyed && tries < 5 {
            let _ = rig.ptt(false);
            tries += 1;
        }
        assert!(
            !rig.keyed,
            "still keyed after {tries} releases past the bound"
        );
        assert_eq!(rig.read_freq().map_err(|e| e.to_string()), Ok(14_074_000));
        let log = wait_for_lines(&log, 4);
        assert_eq!(
            log[..2],
            [(0, "T 1".to_string()), (0, "T 0".to_string())],
            "the key's own connection carried the release behind it: {log:?}"
        );
        assert!(
            log[2..].iter().all(|(conn, _)| *conn > 0),
            "everything after the give-up went out on a new connection: {log:?}"
        );
    }

    /// ⛔ GIVING A CONNECTION UP NEVER CLEARS `keyed`: only a release a connection confirms does.
    /// Here no key line is ever answered, so the give-up comes and the release on the new
    /// connection is not confirmed either; a give-up that cleared `keyed` would stop the idle
    /// self-heal unkeying a radio that may still be keyed.
    #[test]
    fn a_given_up_connection_leaves_the_rig_keyed() {
        let (addr, log) = mock_rigctld_paced(|line| match line {
            "T 1" | "T 0" => None,
            _ => Some((Duration::ZERO, "RPRT 0\n".to_string())),
        });
        let mut rig = Rig::rigctld(&addr);
        rig.owed_bound = Duration::from_millis(1_500);
        assert!(rig.ptt(true).is_err());
        for n in 0..5 {
            assert!(rig.ptt(false).is_err());
            assert!(
                rig.keyed,
                "keyed cleared after release {n} with no release confirmed"
            );
        }
        let log = wait_for_lines(&log, 6);
        assert!(
            log.iter().any(|(conn, _)| *conn > 0),
            "premise: a give-up happened: {log:?}"
        );
    }

    /// A key-down whose answer was still owed when its connection broke says nothing about the
    /// NEXT connection. There a stop whose answer is lost, with no key line after it, is given up
    /// once the bound passes like any other lost answer; a key-down remembered from the dead
    /// connection would hold it for good, every read failing as no answer in time.
    #[test]
    fn a_key_down_owed_on_a_broken_connection_does_not_hold_the_next_one() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap().to_string();
        let log = Arc::new(Mutex::new(Vec::<(usize, String)>::new()));
        let log_w = log.clone();
        let conns = Arc::new(AtomicUsize::new(0));
        let conns_w = conns.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let conn = conns_w.fetch_add(1, Ordering::SeqCst);
                let log_w = log_w.clone();
                std::thread::spawn(move || {
                    use std::io::BufRead;
                    let Ok(reader) = stream.try_clone() else {
                        return;
                    };
                    for line in std::io::BufReader::new(reader).lines() {
                        let Ok(line) = line else { return };
                        log_w.lock().unwrap().push((conn, line.clone()));
                        let reply = match (conn, line.as_str()) {
                            // The key is taken and never answered, and the connection goes away.
                            (0, _) => {
                                std::thread::sleep(Duration::from_millis(1_500));
                                return;
                            }
                            (_, "\\stop_morse") => continue, // its answer is lost
                            (_, "f") => "14074000\n",
                            _ => "RPRT 0\n",
                        };
                        if stream.write_all(reply.as_bytes()).is_err() {
                            return;
                        }
                    }
                });
            }
        });
        let mut rig = Rig::rigctld(&addr);
        rig.owed_bound = Duration::from_millis(1_500);
        assert!(
            rig.ptt(true).is_err_and(|e| deadline_passed(&e)) && rig.owed_key_down,
            "premise: the key's answer is owed"
        );
        std::thread::sleep(Duration::from_millis(1_000)); // its connection is gone by now
        let mut tries = 0;
        while rig.keyed && tries < 3 {
            let _ = rig.ptt(false);
            tries += 1;
        }
        assert!(!rig.keyed, "premise: a release on a new connection");
        assert!(
            rig.stop_morse().is_err(),
            "premise: the stop's answer is lost"
        );
        std::thread::sleep(Duration::from_millis(1_600));
        assert_eq!(
            rig.read_freq().map_err(|e| e.to_string()),
            Ok(14_074_000),
            "the lost stop's connection was never given up"
        );
        assert_eq!(conns.load(Ordering::SeqCst), 3, "{:?}", log.lock().unwrap());
    }

    /// ⛔ THE GIVE-UP READS WHAT HAS ARRIVED BEFORE IT CLOSES. Closing a socket with unread bytes
    /// in it is a reset, not an orderly close, and a reset may cost rigctld the lines still queued
    /// on the connection (the release among them). Here both late answers are in when the bound
    /// passes, unread; the peer must see the connection end, never reset.
    #[test]
    fn a_given_up_connection_is_closed_in_order_with_its_late_answers_read() {
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap().to_string();
        let (ended_tx, ended_rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for (conn, stream) in listener.incoming().enumerate() {
                let Ok(mut stream) = stream else { break };
                let ended_tx = ended_tx.clone();
                std::thread::spawn(move || {
                    let mut buf = [0u8; 64];
                    let mut lines = 0;
                    loop {
                        let n = match stream.read(&mut buf) {
                            Ok(n) => n,
                            Err(e) => {
                                let _ = ended_tx.send((conn, Err(e.kind())));
                                return;
                            }
                        };
                        if n == 0 {
                            let _ = ended_tx.send((conn, Ok(())));
                            return;
                        }
                        for line in String::from_utf8_lossy(&buf[..n]).lines() {
                            lines += 1;
                            let reply = match line {
                                "f" => "14074000\n",
                                _ => "RPRT 0\n",
                            };
                            if conn == 0 && lines == 1 {
                                // The key is carried out late, past its deadline and the release's
                                // (which ends with its second read window, at about 2 s).
                                std::thread::sleep(Duration::from_millis(2_500));
                            }
                            if stream.write_all(reply.as_bytes()).is_err() {
                                return;
                            }
                        }
                    }
                });
            }
        });
        let mut rig = Rig::rigctld(&addr);
        rig.owed_bound = Duration::from_millis(1_500);
        assert!(rig.ptt(true).is_err(), "premise: the key's answer is late");
        assert!(
            rig.ptt(false).is_err(),
            "premise: the release is owed behind it"
        );
        // Both answers arrive at about 2.5 s; the bound (owed since about 1 s) passes then too.
        std::thread::sleep(Duration::from_millis(2_600));
        assert_eq!(rig.read_freq().map_err(|e| e.to_string()), Ok(14_074_000));
        assert_eq!(
            ended_rx.recv_timeout(Duration::from_secs(5)),
            Ok((0, Ok(()))),
            "the given-up connection was reset, not closed"
        );
    }

    /// Letting go of Nexus's split (`S 0`) behind an owed key is not a key line: it reads the key's
    /// answer first, within its own deadline, and goes out after it on the key's connection, or,
    /// still owed then, is not sent at all and fails as no answer in time (the release is then owed
    /// and retried). It is never written ahead of the key, and never on a new connection.
    #[test]
    fn a_split_release_behind_an_owed_key_goes_out_after_it_or_not_at_all() {
        for (late_ms, sent) in [(1_200, true), (3_000, false)] {
            let (addr, log) = mock_rigctld_paced(move |line| {
                Some(match line {
                    "T 1" => (Duration::from_millis(late_ms), "RPRT 0\n".to_string()),
                    _ => (Duration::ZERO, "RPRT 0\n".to_string()),
                })
            });
            let mut rig = Rig::rigctld(&addr);
            assert!(rig.ptt(true).is_err(), "premise: the key's answer is late");
            let release = rig.set_split_where_available(false, "VFOA");
            if sent {
                assert_eq!(release.map_err(|e| e.to_string()), Ok(true), "{late_ms} ms");
                assert_eq!(
                    wait_for_lines(&log, 2),
                    vec![(0, "T 1".to_string()), (0, "S 0 VFOA".to_string())]
                );
            } else {
                assert!(
                    release.as_ref().is_err_and(no_answer_in_time),
                    "{late_ms} ms: {release:?}"
                );
                std::thread::sleep(Duration::from_millis(late_ms - 1_500));
                assert_eq!(log.lock().unwrap().clone(), vec![(0, "T 1".to_string())]);
            }
        }
    }

    /// A release behind an owed key is judged on its OWN answer: the key's late `RPRT 0` is set
    /// aside, so a release the rig refuses is a refusal and leaves the rig keyed. Taking the key's
    /// answer for the release's is the "rejected T read as success" desync.
    #[test]
    fn a_release_behind_an_owed_key_is_judged_on_its_own_answer() {
        let (addr, log) = mock_rigctld_paced(|line| {
            Some(match line {
                "T 1" => (Duration::from_millis(1_300), "RPRT 0\n".to_string()),
                _ => (Duration::ZERO, "RPRT -9\n".to_string()),
            })
        });
        let mut rig = Rig::rigctld(&addr);
        assert!(rig.ptt(true).is_err());
        let release = rig.ptt(false);
        assert!(
            release.as_ref().is_err_and(|e| !no_answer_in_time(e)),
            "the key's RPRT 0 was read as the release's answer: {release:?}"
        );
        assert!(rig.keyed, "a refused release cleared keyed");
        assert_eq!(
            wait_for_lines(&log, 2),
            vec![(0, "T 1".to_string()), (0, "T 0".to_string())]
        );
    }

    /// ⛔ A STOP IS NEVER HELD BACK BY AN OWED KEY. Stop TX sends the CAT keyer's stop and a
    /// radio's own CW playback stop with the unkey; with a late key's answer owed they waited it out
    /// and were then not sent at all. They go out behind the key at once, as the release does, and
    /// a raw stop's NUL-terminated answer is counted like a newline one, so the release after them
    /// still reads its own answer.
    #[test]
    fn a_stop_goes_out_behind_an_owed_key_and_is_never_held_back() {
        let (addr, log) = mock_rigctld_paced(|line| {
            Some(match line {
                "T 1" => (Duration::from_millis(4_000), "RPRT 0\n".to_string()),
                l if l.starts_with("W ") => (Duration::ZERO, "\0".to_string()),
                _ => (Duration::ZERO, "RPRT 0\n".to_string()),
            })
        });
        let mut rig = Rig::rigctld(&addr);
        assert!(rig.ptt(true).is_err());
        // Both miss their deadlines behind the 4 s key, so both answers are owed too.
        let _ = rig.stop_morse();
        let _ = rig.send_raw_stop("KY00;");
        assert_eq!(
            wait_for_lines(&log, 3),
            vec![
                (0, "T 1".to_string()),
                (0, "\\stop_morse".to_string()),
                (0, "W KY00; 0".to_string())
            ],
            "a stop was held back or went out on another connection"
        );
        assert_eq!(rig.ptt(false).map_err(|e| e.to_string()), Ok(()));
        assert!(!rig.keyed);
    }

    /// On a network chain a key-down that waits for the link waits the network window: a `T 1`
    /// answered at 1.2 s is a key, not "no answer in time". The release keeps its short deadline,
    /// which is why it has one. Controls: the same answer on a local link still misses the key
    /// deadline, and so does a slot over's key (`ptt`), whose deadline is part of its timing.
    #[test]
    fn a_network_chain_key_waits_the_network_window() {
        let late =
            || mock_rigctld_paced(|_| Some((Duration::from_millis(1_200), "RPRT 0\n".to_string())));
        let (net_addr, _) = late();
        let mut net = Rig::rigctld(&net_addr);
        net.set_network_chain(true);
        assert_eq!(
            net.key_awaiting_answer(false).map_err(|e| e.to_string()),
            Ok(())
        );
        assert!(
            net.ptt(false).is_err_and(|e| deadline_passed(&e)),
            "the release keeps the short deadline on a network chain"
        );
        let (local_addr, _) = late();
        let mut local = Rig::rigctld(&local_addr);
        assert!(local
            .key_awaiting_answer(false)
            .is_err_and(|e| deadline_passed(&e)));
        let (slot_addr, _) = late();
        let mut slot = Rig::rigctld(&slot_addr);
        slot.set_network_chain(true);
        assert!(slot.ptt(true).is_err_and(|e| deadline_passed(&e)));
    }

    /// ⛔ ONE SLOW PLAIN UNKEY NEVER STOPS EVERY POLL. On a link whose daemon retries the unkey, a
    /// plain release (a phone or CW over's end, the idle self-heal) keeps its 700 ms; the radio's
    /// `RPRT 0` coming at 800 ms is owed. A poll behind it is not queued behind the daemon's work,
    /// but it must still take an owed answer that has already ARRIVED: it used to fail "nothing
    /// sent" without reading it, so no poll ever got through, and the late `RPRT 0` never cleared
    /// the keyed belief, so the self-heal's unkey missed its 700 ms again, for good: the dial, the
    /// mode and the S-meter went dead until the next key. Now polls come back within about a
    /// second, the late `RPRT 0` unkeys, and the self-heal (the loop's rule: keyed, and no release
    /// for 2.5 s) sends nothing more. The control: a 500 ms round trip, answered in time.
    #[test]
    fn after_a_plain_release_answered_late_the_polls_come_back_and_the_self_heal_stops() {
        for rt in [800u64, 900, 500] {
            let (addr, log) = mock_rigctld_paced(move |l| {
                let after = if l == "T 0" { rt } else { 30 };
                let reply = if l == "f" { "14074000\n" } else { "RPRT 0\n" };
                Some((Duration::from_millis(after), reply.to_string()))
            });
            let mut rig = Rig::rigctld(&addr);
            rig.set_slow_transport(true);
            rig.set_unkey_retried(true);
            assert!(rig.ptt(true).is_ok());
            let _ = rig.ptt(false);
            let t0 = std::time::Instant::now();
            let (mut ok, mut heals, mut first_ok) = (0, 0, None);
            while t0.elapsed() < Duration::from_secs(4) {
                let spaced = Duration::from_millis(RETRIED_RELEASE_DEADLINE_MS);
                if rig.keyed && !rig.released_within(spaced) {
                    let _ = rig.ptt(false);
                    heals += 1;
                }
                if rig.read_freq().is_ok() {
                    ok += 1;
                    first_ok.get_or_insert(t0.elapsed());
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            let first_ok = first_ok.unwrap_or_else(|| panic!("{rt} ms: no poll came back"));
            assert!(
                first_ok < Duration::from_secs(1),
                "{rt} ms: first poll back at {first_ok:?}"
            );
            assert!(ok >= 25, "{rt} ms: {ok} polls back in 4 s");
            assert!(!rig.keyed, "{rt} ms: the late RPRT 0 did not unkey");
            assert_eq!(heals, 0, "{rt} ms: the self-heal went on");
            let unkeys = log
                .lock()
                .unwrap()
                .iter()
                .filter(|(_, l)| l == "T 0")
                .count();
            assert_eq!(unkeys, 1, "{rt} ms");
        }
    }

    /// ⛔ A CAT KEY HOLDS THE RIG'S CLAIM UNTIL THE RIG'S OWN UNKEY IS CONFIRMED, EVEN LATE. The
    /// rig keys over CAT on a gated link; its release misses the deadline and is owed, so the
    /// claim stays (the radio may still be keyed); the late `RPRT 0` read by the next poll is the
    /// confirmation, so the claim goes with the keyed belief. Before the claim was the rig's, a
    /// late answer cleared the belief and left the claim with nothing to ever let go of it.
    #[test]
    fn a_late_confirmed_release_lets_go_of_the_rigs_key_claim() {
        use crate::civ::broker::TxGate;
        let (addr, _) = mock_rigctld_paced(|l| {
            let after = if l == "T 0" { 800 } else { 30 };
            let reply = if l == "f" { "14074000\n" } else { "RPRT 0\n" };
            Some((Duration::from_millis(after), reply.to_string()))
        });
        let gate = Arc::new(TxGate::new(false));
        let mut rig = Rig::rigctld(&addr);
        rig.set_slow_transport(true);
        rig.set_unkey_retried(true);
        rig.set_tx_gate(Some(Arc::clone(&gate)));
        assert!(rig.ptt(true).is_ok());
        assert!(gate.key_held(), "a CAT key claims the word");
        let _ = rig.ptt(false);
        assert!(rig.keyed, "premise: the release is owed");
        assert!(gate.key_held(), "an unconfirmed release keeps the claim");
        let t0 = std::time::Instant::now();
        while rig.keyed && t0.elapsed() < Duration::from_secs(3) {
            let _ = rig.read_freq();
            std::thread::sleep(Duration::from_millis(100));
        }
        assert!(!rig.keyed, "premise: the late RPRT 0 unkeyed");
        assert!(
            !gate.key_held(),
            "the late confirmed release kept the claim"
        );
    }

    /// ⛔ A RIG THAT IS DROPPED KEYED LETS GO OF ITS CLAIM, even when its last unkey is never
    /// answered: the daemon outlives the rig, and no Sub window may stay off for good.
    #[test]
    fn a_rig_dropped_keyed_lets_go_of_its_key_claim() {
        use crate::civ::broker::TxGate;
        let (addr, _) = mock_rigctld_paced(|l| {
            (l != "T 0").then(|| {
                let reply = if l == "f" { "14074000\n" } else { "RPRT 0\n" };
                (Duration::from_millis(10), reply.to_string())
            })
        });
        let gate = Arc::new(TxGate::new(false));
        let mut rig = Rig::rigctld(&addr);
        rig.set_tx_gate(Some(Arc::clone(&gate)));
        assert!(rig.ptt(true).is_ok());
        assert!(
            rig.ptt(false).is_err(),
            "premise: the release is never answered"
        );
        assert!(
            gate.key_held(),
            "premise: the claim stays while the radio may be keyed"
        );
        drop(rig);
        assert!(
            !gate.key_held(),
            "a dropped rig still holds Sub windows off"
        );
    }

    /// ⛔ A LATE `RPRT 0` TO A LINE OWED AFTER THE RELEASE IS NOT THE RELEASE'S. The radio refuses
    /// PTT off late (`RPRT -1` at 3.5 s), and a CW stop goes owed behind it; a poll later takes both
    /// answers. The last one, the stop's `RPRT 0`, used to clear the keyed belief as if the radio
    /// had let go, and the unkey was given up. Only a release that is the last line owed decides.
    #[test]
    fn a_late_answer_to_a_stop_owed_after_the_release_never_unkeys() {
        let (addr, _) = mock_rigctld_paced(|l| match l {
            "T 0" => Some((Duration::from_millis(3_500), "RPRT -1\n".to_string())),
            "f" => Some((Duration::from_millis(30), "14074000\n".to_string())),
            _ => Some((Duration::from_millis(30), "RPRT 0\n".to_string())),
        });
        let mut rig = Rig::rigctld(&addr);
        rig.set_slow_transport(true);
        rig.set_unkey_retried(true);
        assert!(rig.ptt(true).is_ok());
        assert!(rig.ptt(false).is_err(), "premise: the release is owed");
        assert!(
            rig.stop_morse().is_err(),
            "premise: the stop is owed behind it"
        );
        std::thread::sleep(Duration::from_millis(3_000));
        let _ = rig.read_freq();
        assert!(
            rig.keyed,
            "the radio refused PTT off; the keyed belief stays"
        );
    }

    /// A late `RPRT 0` to a release with a key written after it unkeys nothing: the radio holds
    /// that key. The release's answer is read behind the key's own.
    #[test]
    fn a_late_release_answer_behind_a_later_key_leaves_the_key() {
        let (addr, _) = mock_rigctld_paced(|l| {
            let after = if l == "T 0" { 900 } else { 30 };
            Some((Duration::from_millis(after), "RPRT 0\n".to_string()))
        });
        let mut rig = Rig::rigctld(&addr);
        rig.set_unkey_retried(true);
        assert!(rig.ptt(true).is_ok());
        let _ = rig.ptt(false); // owed
        assert!(rig.ptt(true).is_ok(), "the key, behind the owed release");
        assert!(rig.keyed, "the key is the radio's state");
        std::thread::sleep(Duration::from_millis(300));
        let _ = rig.read_freq();
        assert!(rig.keyed, "a poll after it changed nothing");
    }

    /// On a link whose daemon tries an unanswered unkey twice ([`Rig::set_unkey_retried`]) the
    /// release that decides a halt ([`Rig::unkey_deciding_halt`]) waits for both: a `T 0` answered
    /// `RPRT -5` at 2 s is heard, as Hamlib's own "the rig did not answer", which halts a slot over.
    /// Once: another one straight after keeps the 700 ms deadline, as the engine lock it runs under
    /// must not be held that long twice running. Controls: a plain release (`ptt(false)`, the idle
    /// self-heal's) and any other link keep 700 ms, and the key keeps its own deadline.
    #[test]
    fn a_release_that_decides_a_halt_waits_for_both_tries_once() {
        let late = || {
            mock_rigctld_paced(|_| Some((Duration::from_millis(2_000), "RPRT -5\n".to_string())))
        };
        let (addr, _) = late();
        let mut retried = Rig::rigctld(&addr);
        retried.set_unkey_retried(true);
        let unkey = retried.unkey_deciding_halt();
        assert!(
            unkey
                .as_ref()
                .is_err_and(|e| no_answer_in_time(e) && !deadline_passed(e)),
            "{unkey:?}"
        );
        assert!(crate::slot::slot_unkey_failure(&unkey, true).is_some());
        let again = retried.unkey_deciding_halt();
        assert!(again.as_ref().is_err_and(deadline_passed), "{again:?}");
        let (addr, _) = late();
        let mut plain = Rig::rigctld(&addr);
        plain.set_unkey_retried(true);
        assert!(
            plain.ptt(false).is_err_and(|e| deadline_passed(&e)),
            "the self-heal's"
        );
        let (addr, _) = late();
        let mut other = Rig::rigctld(&addr);
        assert!(other
            .unkey_deciding_halt()
            .is_err_and(|e| deadline_passed(&e)));
        let (addr, _) = late();
        let mut key = Rig::rigctld(&addr);
        key.set_unkey_retried(true);
        assert!(key.ptt(true).is_err_and(|e| deadline_passed(&e)));
    }

    #[test]
    fn read_freq_parses_the_dial_over_tcp() {
        let (addr, log) = mock_rigctld(ok_reply(14_074_000));
        let mut rig = Rig::rigctld(&addr);
        assert_eq!(rig.read_freq().unwrap(), 14_074_000);
        assert_eq!(log.lock().unwrap().as_slice(), &["f".to_string()]);
    }

    /// ⭐ A FREQUENCY IN HAMLIB'S `%lf` FORM IS A FREQUENCY. wfview's rigctld answers `f` and `i`
    /// with `14074000.000000` (its `src/rigctld.cpp`, 2.23; those are the bytes below), which
    /// Hamlib's own NET client reads as a double. Nexus read it as no frequency at all, "rig did
    /// not return a frequency", so the open's first read failed and sharing wfview's rigctld never
    /// connected. The control: `0.000000`, like a whole `0`, is still no frequency.
    #[test]
    fn a_frequency_in_hamlibs_lf_form_is_read() {
        let (addr, _) = mock_rigctld(|line| match line.trim() {
            "f" => "14074000.000000\n".into(),
            "i" => "14076000.000000\n".into(),
            _ => "RPRT 0\n".into(),
        });
        let mut rig = Rig::rigctld(&addr);
        let (zero, _) = mock_rigctld(|_| "0.000000\n".into());
        assert_eq!(
            (
                rig.read_freq().ok(),
                rig.read_split_freq(),
                Rig::rigctld(&zero).read_freq().is_err(),
            ),
            (Some(14_074_000), Some(14_076_000), true)
        );
    }

    /// ⭐ THE READ THAT MAKES A/B SELECTION HONEST. `v` (get_vfo) is the one question Nexus
    /// never asked, which is why an A/B press on the rig's front panel was invisible to it.
    ///
    /// The reply shapes are verbatim from Hamlib 4.5.5 `rigctld -m 1` on this box: `v` answers
    /// a single bare VFO-name line.
    #[test]
    fn read_vfo_asks_the_rig_which_vfo_it_is_on() {
        let (addr, log) = mock_rigctld(|_| "VFOB\n".to_string());
        let mut rig = Rig::rigctld(&addr);
        assert_eq!(rig.read_vfo(), Some(VfoAnswer::Vfo(true)), "VFOB is B");
        assert_eq!(
            log.lock().unwrap().as_slice(),
            &["v".to_string()],
            "one `v`, and nothing that could move the radio"
        );

        let (addr, _) = mock_rigctld(|_| "VFOA\n".to_string());
        assert_eq!(
            Rig::rigctld(&addr).read_vfo(),
            Some(VfoAnswer::Vfo(false)),
            "VFOA is A"
        );
    }

    /// `Main` and `Sub` are the answers of a radio with two receivers (Hamlib 4.7.1: the FTX-1,
    /// the FTDX101, the IC-7610 and others), and are read as the receiver they name, never as VFO
    /// A or B. They used to be thrown away, while the question itself moved Hamlib's aim (#698).
    #[test]
    fn a_main_or_sub_reply_names_the_receiver_and_not_a_vfo() {
        for (reply, receiver) in [("Main\n", ReceiverId::Main), ("Sub\n", ReceiverId::Sub)] {
            let (addr, _) = mock_rigctld(move |_| reply.to_string());
            assert_eq!(
                Rig::rigctld(&addr).read_vfo(),
                Some(VfoAnswer::Receiver(receiver)),
                "{reply:?}"
            );
        }
    }

    /// ABSENT IS NOT "A". Every answer that names neither a VFO nor a receiver must come back
    /// `None`, so the caller keeps the commanded value instead of inventing a selection.
    #[test]
    fn a_vfo_reply_that_names_neither_a_vfo_nor_a_receiver_changes_nothing() {
        for reply in ["MEM\n", "currVFO\n", "RPRT -11\n", "\n"] {
            let (addr, _) = mock_rigctld(move |_| reply.to_string());
            assert_eq!(
                Rig::rigctld(&addr).read_vfo(),
                None,
                "{reply:?} must leave the indicator alone, not resolve to a VFO"
            );
        }
        // …and a rig with no CAT control channel is never asked at all.
        assert_eq!(Rig::vox().read_vfo(), None);
    }

    #[test]
    fn set_freq_mode_ptt_send_correct_lines() {
        let (addr, log) = mock_rigctld(ok_reply(7_074_000));
        let mut rig = Rig::rigctld(&addr);
        rig.set_freq(7_074_000).unwrap();
        rig.set_mode("USB", 0).unwrap();
        rig.ptt(true).unwrap();
        assert!(rig.keyed);
        rig.ptt(false).unwrap();
        assert!(!rig.keyed);
        assert_eq!(
            *log.lock().unwrap(),
            vec!["F 7074000", "M USB 0", "T 1", "T 0"]
        );
    }

    #[test]
    fn the_split_vfo_gets_its_own_mode_so_an_inverting_bird_can_transmit_lsb() {
        // `M` only ever reaches the RX VFO. A linear INVERTING satellite
        // transponder needs USB down and LSB up ON ONE RADIO, so the TX VFO's
        // mode has to be commanded separately — rigctld `X`.
        let (addr, log) = mock_rigctld(ok_reply(435_640_000));
        let mut rig = Rig::rigctld(&addr);
        rig.set_split(true, "VFOB").unwrap();
        rig.set_split_freq(145_965_000).unwrap();
        rig.set_split_mode("LSB", -1).unwrap();
        // A BLANK mode is the caller choosing to obey the radio — no command.
        rig.set_split_mode("  ", -1).unwrap();
        assert_eq!(
            *log.lock().unwrap(),
            vec!["S 1 VFOB", "I 145965000", "X LSB -1"]
        );
    }

    #[test]
    fn a_backend_without_split_mode_support_reports_it_instead_of_faking_success() {
        // Plenty of Hamlib backends answer `X` with RPRT -11 (not implemented).
        // Swallowing that would leave the uplink in the wrong sideband while the
        // app believed it had set it — on the air, indistinguishable from nobody
        // answering. The caller must be able to SAY so.
        let (addr, _log) = mock_rigctld(|line: &str| {
            if line.starts_with('X') {
                "RPRT -11\n".to_string()
            } else {
                "RPRT 0\n".to_string()
            }
        });
        let mut rig = Rig::rigctld(&addr);
        assert!(rig.set_split(true, "VFOB").is_ok());
        assert!(
            rig.set_split_mode("LSB", -1).is_err(),
            "a refused split-mode must surface, never a silent success"
        );
    }

    #[test]
    fn cat_control_works_with_vox_ptt() {
        // The keystone decoupling (WSJT-X model): a CAT rig keyed by VOX still receives
        // freq + mode commands over the control channel — but PTT no-ops (VOX keys it).
        // This is exactly the case that was silently broken: CAT rig + non-CAT PTT meant
        // the rig never got an M/F command, so the mode never switched per section.
        let (addr, log) = mock_rigctld(ok_reply(14_074_000));
        let mut rig = Rig::with_control(Some(addr), PttMode::Vox);
        rig.set_freq(14_074_000).unwrap();
        rig.set_mode("PKTUSB", 0).unwrap();
        rig.ptt(true).unwrap(); // VOX → no T command sent, but state is tracked
        assert!(rig.keyed);
        rig.ptt(false).unwrap();
        assert!(!rig.keyed);
        assert_eq!(*log.lock().unwrap(), vec!["F 14074000", "M PKTUSB 0"]);
    }

    #[test]
    fn cat_ptt_without_a_control_channel_degrades_to_vox() {
        // PttMode::Cat but no control configured must not panic or attempt a connection —
        // it degrades to VOX (no-op keying) so the engine still runs.
        let mut rig = Rig::with_control(None, PttMode::Cat);
        rig.ptt(true).unwrap();
        assert!(rig.keyed);
        rig.ptt(false).unwrap();
        assert!(!rig.keyed);
    }

    #[test]
    fn set_freq_errors_when_the_rig_refuses_the_frequency() {
        // ⭐ THE FTdx10 BUG, at its narrowest. `F` sent to a radio that cannot reach the frequency
        // (2 m on an HF-only rig) answers `RPRT -1`. set_freq used to `map(|_| ())` that away, so a
        // refusal was indistinguishable from success — and the whole wedge followed from there: the
        // radio loop advanced `last_dial` to a frequency the radio was never on, suppressed the
        // read-back that would have corrected it, and told the operator "CAT confirmed — rig
        // accepted a command".
        let (addr, _log) = mock_rigctld(|l| {
            if l.starts_with('F') {
                "RPRT -1\n".to_string()
            } else {
                "RPRT 0\n".to_string()
            }
        });
        let mut rig = Rig::rigctld(&addr);
        let err = rig.set_freq(144_390_000).unwrap_err();
        // Same kind contract as set_mode: `Other` = the RIG actively refused, as opposed to a
        // timeout / unreachable link. The loop's note wording depends on telling those apart.
        assert_eq!(err.kind(), std::io::ErrorKind::Other, "{err}");

        // An accepted frequency still returns Ok — the guard must not break ordinary QSYs.
        let (addr2, _l2) = mock_rigctld(ok_reply(14_074_000));
        let mut rig2 = Rig::rigctld(&addr2);
        assert!(rig2.set_freq(14_074_000).is_ok());

        // No CAT configured: still a silent no-op success (VOX rigs have no dial to set).
        assert!(Rig::vox().set_freq(144_390_000).is_ok());
    }

    #[test]
    fn dump_state_rx_ranges_parse_a_real_hamlib_capability_dump() {
        // Byte layout taken from Hamlib 4.7.1 `tests/rigctl_parse.c` dump_state: protocol version,
        // rig model, ITU region, then 7-field RX range rows terminated by an all-zero row, then the
        // TX rows. Frequencies print through FREQFMT (freq_t is a double).
        let ftdx10 = "1\n1035\n0\n\
                      30000.000000 60000000.000000 0x1ff -1 -1 0x3 0x3\n\
                      0 0 0 0 0 0 0\n\
                      1800000.000000 2000000.000000 0x1ff 5 100 0x3 0x3\n\
                      0 0 0 0 0 0 0\n\
                      0xffffffff 1\n0 0\n";
        let r = parse_dump_state_rx_ranges(ftdx10).expect("a real dump parses");
        assert_eq!(r, vec![(30_000, 60_000_000)]);
        // The whole point: 2 m is NOT covered, and 20 m is — without commanding the radio anywhere.
        assert!(
            !ranges_cover(&r, 144_390_000),
            "an HF/6 m rig cannot do 2 m"
        );
        assert!(ranges_cover(&r, 14_074_000));
        // TX ranges must not leak into the RX list (parsing must stop at the RX terminator).
        assert!(
            ranges_cover(&r, 30_000_000),
            "the RX list, not the ham-band TX list"
        );

        // A multi-range VHF/UHF rig (IC-9700 shape) — every band it really covers.
        let ic9700 = "0\n1035\n1\n\
                      144000000.000000 148000000.000000 0x1ff -1 -1 0x3 0x3\n\
                      430000000.000000 450000000.000000 0x1ff -1 -1 0x3 0x3\n\
                      0 0 0 0 0 0 0\n\
                      0 0 0 0 0 0 0\n";
        let r2 = parse_dump_state_rx_ranges(ic9700).unwrap();
        assert_eq!(r2.len(), 2);
        assert!(
            ranges_cover(&r2, 144_390_000),
            "the APRS channel is covered"
        );
        assert!(!ranges_cover(&r2, 14_074_000), "…but 20 m is not");
    }

    /// Whether the power can be set, off the same dump: replies of Hamlib's own `rigctld` for a radio
    /// with the setting (4.5.5) and one without (an FT-857, 4.6.5). A dump that ends early, or is no
    /// dump, says neither.
    #[test]
    fn dump_state_says_whether_the_power_can_be_set() {
        let has = include_str!("../tests/fixtures/dump_state_ic7300.txt");
        let has_none = include_str!("../tests/fixtures/dump_state_ft857.txt");
        assert_eq!(parse_dump_state_sets_power(has), Some(true));
        assert_eq!(parse_dump_state_sets_power(has_none), Some(false));
        let to_the_last_mask = has_none.rfind("\n0x").unwrap();
        for unknown in [&has_none[..to_the_last_mask], "", "RPRT -11\n"] {
            assert_eq!(parse_dump_state_sets_power(unknown), None, "{unknown:?}");
        }
        assert_eq!(
            parse_dump_state_sets_power(&has_none.replacen('1', "9", 1)),
            None,
            "a layout not known"
        );
    }

    /// ⭐ THE ATTENUATOR AND PREAMP STEP LISTS COME OFF THE SAME `\dump_state` REPLY, and
    /// until this parser existed nothing read them: [`parse_dump_state_rx_ranges`] returns at
    /// the RX list's all-zero terminator, and the two db lists sit nine fields further down,
    /// past the TX ranges, the tuning steps, the filters and four scalars.
    ///
    /// ⚠️ THIS IS WHY A STEP LIST CANNOT BE A CONSTANT. An attenuator is not a slider; it is
    /// the handful of pads a PARTICULAR radio has, and the two rigs below disagree — 20 dB on
    /// one, 6/12/18 dB on the other. Offering a value the rig does not own gets it NAKed or
    /// silently rounded to a neighbour, which attenuates by an amount nobody asked for.
    ///
    /// The fixtures are REAL: `\dump_state` captured over TCP from Hamlib 4.5.5's own
    /// `rigctld -m 3073` / `-m 3078` driven against a pty, saved verbatim. Nothing in them is
    /// transcribed, which matters because the field ORDER is the whole parse.
    #[test]
    fn dump_state_carries_the_rigs_own_attenuator_and_preamp_steps() {
        let ic7300 = include_str!("../tests/fixtures/dump_state_ic7300.txt");
        let ic7610 = include_str!("../tests/fixtures/dump_state_ic7610.txt");

        let a = parse_dump_state_db_lists(ic7300).expect("a real dump parses");
        assert_eq!(a.attenuator_db, vec![20], "the IC-7300 has one 20 dB pad");
        assert_eq!(a.preamp_db, vec![1, 2], "…and Icom's two P.AMP selectors");

        let b = parse_dump_state_db_lists(ic7610).expect("a real dump parses");
        assert_eq!(b.attenuator_db, vec![6, 12, 18], "the IC-7610's three pads");
        assert_eq!(b.preamp_db, vec![12, 20], "…and its two preamps, in dB");

        // ⭐ THE LISTS DIFFER BETWEEN RIGS. Asserted as its own statement because a parser
        // that returned a fixed ladder, or that read the wrong line and happened to find a
        // plausible number, would satisfy either rig's expectations taken alone.
        assert_ne!(a.attenuator_db, b.attenuator_db);
        assert_ne!(a.preamp_db, b.preamp_db);

        // ⚠️ AND THE TWO LISTS ARE NOT INTERCHANGEABLE. They are adjacent lines, so an
        // off-by-one in the field walk reads one as the other — and on the IC-7300 both are
        // short, which is exactly where that would go unnoticed.
        assert_ne!(
            a.preamp_db, a.attenuator_db,
            "the preamp list is the line BEFORE the attenuator list"
        );
        assert_eq!(
            parse_dump_state_rx_ranges(ic7610).map(|r| r.len()),
            Some(1),
            "the RX ranges still parse off the same reply, unchanged"
        );

        // A rig that declares neither reads as EMPTY, which is a positive answer ("this radio
        // has no pad") and different from the `None` an unparseable reply gives.
        let bare = "1\n1035\n0\n\
                    30000.000000 60000000.000000 0x1ff -1 -1 0x3 0x3\n\
                    0 0 0 0 0 0 0\n\
                    0 0 0 0 0 0 0\n\
                    0 0\n0 0\n0\n0\n0\n0\n0\n0\n0x0\n0x0\n0x0\n0x0\n0x0\n0x0\n";
        let n = parse_dump_state_db_lists(bare).expect("a well-formed dump with no pads");
        assert!(n.attenuator_db.is_empty() && n.preamp_db.is_empty());

        // ⚠️ UNKNOWN IS NOT EMPTY. A reply we cannot positively walk must read `None` — the
        // same fail-open rule the range table has. An empty list HIDES the control; `None`
        // must too, and for the caller to make that choice it has to be able to tell them
        // apart. A truncated dump is the realistic case: the reply arrived short.
        assert_eq!(parse_dump_state_db_lists(""), None);
        assert_eq!(parse_dump_state_db_lists("RPRT -11\n"), None);
        assert_eq!(
            parse_dump_state_db_lists("1\n1035\n0\n0 0 0 0 0 0 0\n"),
            None,
            "the reply stopped before the lists"
        );
        // A protocol version whose layout we do not know could have moved the lists.
        let moved = ic7610.replacen("1\n", "9\n", 1);
        assert_eq!(parse_dump_state_db_lists(&moved), None);
    }

    /// ⚠️ THE TRAP, MADE EXECUTABLE: `ATT` AND `PREAMP` MUST NOT GO THROUGH THE ORDINARY
    /// LEVEL PATH. Every other level on this surface is a 0..1 fraction, so both the reader
    /// and the setter are built for one — and these two are INTEGER DECIBELS.
    ///
    /// [`Rig::read_level`] filters its reading to `0.0..=1.0`, so a 12 dB pad is not clamped
    /// to 1.0, it is REJECTED: the read returns an error, three of those latch the level
    /// unsupported, and the control vanishes. And it fails ASYMMETRICALLY, which is what
    /// makes it nasty — `0` (the pad switched off) is inside the range and reads back fine,
    /// so the control works right up until the operator uses it.
    ///
    /// [`Rig::set_rx_level`] is the mirror image: it clamps to 0..1 and prints `{:.3}`, so
    /// `set_rx_level("ATT", 12.0)` puts `L ATT 1.000` on the wire — a pad no rig has.
    #[test]
    fn the_decibel_levels_use_the_raw_reader_and_an_integer_setter() {
        // A rigctld answering like a real one: `l ATT` -> "12", `l PREAMP` -> "20".
        let (addr, log) = mock_rigctld(|line: &str| {
            if line.starts_with("l ATT") {
                "12\n".to_string()
            } else if line.starts_with("l PREAMP") {
                "20\n".to_string()
            } else if line.starts_with('f') {
                "14074000\n".to_string()
            } else {
                "RPRT 0\n".to_string()
            }
        });
        let mut rig = Rig::rigctld(&addr);

        // ⭐ THE DISCRIMINATOR. The ordinary reader REFUSES the very reading these controls
        // exist to carry; the raw reader takes it. Both directions asserted, because a test
        // that only showed the raw reader working would pass just as well if someone quietly
        // widened `read_level` and broke every fractional level in the app.
        assert!(
            rig.read_level("ATT").is_err(),
            "read_level must keep rejecting a decibel reading — it is the 0..1 reader"
        );
        assert_eq!(rig.read_att_db(), Some(12));
        assert_eq!(rig.read_preamp_db(), Some(20));

        // The setters put WHOLE DECIBELS on the wire, not a fraction.
        rig.set_att_db(12).unwrap();
        rig.set_preamp_db(20).unwrap();
        rig.set_att_db(0).unwrap();
        // …and the monitor gain, which really IS a 0..1 fraction, still goes out as one.
        rig.set_monitor_gain(0.5).unwrap();
        let sent = log.lock().unwrap().clone();
        assert!(sent.contains(&"L ATT 12".to_string()), "{sent:?}");
        assert!(sent.contains(&"L PREAMP 20".to_string()), "{sent:?}");
        assert!(sent.contains(&"L ATT 0".to_string()), "{sent:?}");
        assert!(
            sent.contains(&"L MONITOR_GAIN 0.500".to_string()),
            "{sent:?}"
        );
        // ⚠️ AND NOT THE FRACTION THE GENERIC SETTER WOULD HAVE SENT. Named explicitly:
        // `L ATT 1.000` is well-formed, is accepted by rigctld, and pads by the wrong amount.
        assert!(
            !sent.iter().any(|l| l.starts_with("L ATT 1.0")),
            "the clamped-fraction form must never reach the wire: {sent:?}"
        );
        assert!(
            !sent.iter().any(|l| l.starts_with("L PREAMP 1.0")),
            "{sent:?}"
        );
    }

    /// The step lists come off ONE `\dump_state`, at the same once-per-CAT-confirmation
    /// probe that already reads the frequency ranges — not a second round trip, and not a
    /// constant. `None` when the rig did not answer with something we can walk, which the
    /// caller must treat exactly as it treats unknown ranges: offer nothing.
    #[test]
    fn the_rig_reads_its_own_step_lists_off_dump_state() {
        let dump = include_str!("../tests/fixtures/dump_state_ic7610.txt").to_string();
        let (addr, log) = mock_rigctld(move |line: &str| {
            if line.starts_with("\\dump_state") {
                dump.clone()
            } else {
                "RPRT 0\n".to_string()
            }
        });
        let mut rig = Rig::rigctld(&addr);
        let steps = rig.read_db_steps().expect("a real dump parses");
        assert_eq!(steps.attenuator_db, vec![6, 12, 18]);
        assert_eq!(steps.preamp_db, vec![12, 20]);
        assert_eq!(
            log.lock()
                .unwrap()
                .iter()
                .filter(|l| l.contains("dump_state"))
                .count(),
            1,
            "one round trip, not one per list"
        );

        // A rig that will not answer reads as UNKNOWN, never as an empty ladder.
        let (addr2, _) = mock_rigctld(|_: &str| "RPRT -11\n".to_string());
        assert_eq!(Rig::rigctld(&addr2).read_db_steps(), None);
        assert_eq!(Rig::vox().read_db_steps(), None, "no CAT, nothing to ask");
    }

    #[test]
    fn an_unrecognised_dump_state_reads_as_unknown_so_callers_fail_open() {
        // ⚠️ THE SAFETY PROPERTY. Anything we cannot positively parse must read as UNKNOWN, never
        // as "covers nothing" — a capability probe that wrongly answered "no" would block
        // legitimate QSYs, which is worse than the refused command it exists to avoid.
        for reply in [
            "RPRT -1\n",                                            // the verb is not implemented
            "RPRT -11\n",                                           // not available
            "",                                                     // nothing came back
            "1\n1035\n0\n0 0 0 0 0 0 0\n", // well-formed but an EMPTY rx list
            "1\n1035\n0\n30000 60000000\n", // wrong field count
            "9\n1035\n0\n30000 7500 0 0 0 0 0\n0 0 0 0 0 0 0\n", // unknown protocol version
            "hello\nworld\n",              // not a dump_state at all
            "1\n1035\n0\n30000.0 60000000.0 0x1ff -1 -1 0x3 0x3\n", // no terminator
        ] {
            assert_eq!(
                parse_dump_state_rx_ranges(reply),
                None,
                "must read as unknown, not as a range list: {reply:?}"
            );
        }
    }

    #[test]
    fn the_range_probe_leaves_nothing_in_the_socket_for_the_next_command() {
        // ⚠️ THE DESYNC HAZARD, and the reason `\dump_state` gets its own reader. It replies with
        // ~40 lines; the ordinary `command` returns at the FIRST newline, which would leave the rest
        // in the socket to be read as the next command's answer — after which every command is
        // judged on a previous one's reply. This is the failure mode the drop-on-error guard exists
        // for, and a successful multi-line reply slips straight past that guard.
        let dump = "0\n1035\n1\n\
                    30000.000000 60000000.000000 0xffffffff -1 -1 0x3 0x0\n\
                    0 0 0 0 0 0 0\n\
                    1800000.000000 2000000.000000 0xffffffff 5 100 0x3 0x0\n\
                    0 0 0 0 0 0 0\n\
                    0xffffffff 1\n0 0\n0xffffffff 2700\n0 0\n0\n0\n0\n0\n0\n0\n";
        let (addr, log) = mock_rigctld(move |l| {
            if l.starts_with("\\dump_state") {
                dump.to_string()
            } else if l.trim() == "f" {
                "14074000\n".to_string()
            } else {
                "RPRT 0\n".to_string()
            }
        });
        let mut rig = Rig::rigctld(&addr);
        assert_eq!(
            rig.read_rx_ranges(),
            Some(vec![(30_000, 60_000_000)]),
            "the probe read the whole dump"
        );
        // THE ASSERTION THAT MATTERS: the very next command gets its OWN answer.
        assert_eq!(
            rig.read_freq().expect("a clean read after the dump"),
            14_074_000,
            "a leftover dump_state line was read as the dial"
        );
        assert!(rig.set_mode("USB", 0).is_ok(), "and commands still succeed");
        let sent = log.lock().unwrap().clone();
        assert!(
            sent.iter().any(|l| l.starts_with("\\dump_state")),
            "the probe really went on the wire: {sent:?}"
        );

        // A rig/daemon that doesn't implement the verb: unknown, and nothing is disturbed.
        let (addr2, _l2) = mock_rigctld(|l| {
            if l.trim() == "f" {
                "7074000\n".to_string()
            } else {
                "RPRT -11\n".to_string()
            }
        });
        let mut rig2 = Rig::rigctld(&addr2);
        assert_eq!(rig2.read_rx_ranges(), None, "unrecognised → unknown");
        assert_eq!(rig2.read_freq().unwrap(), 7_074_000, "link still clean");

        // No CAT: no probe, no error, no socket.
        assert_eq!(Rig::vox().read_rx_ranges(), None);
    }

    #[test]
    fn set_mode_errors_when_rig_rejects_the_mode() {
        // A rig with no DATA/PKT submode replies RPRT -1 to `M PKTUSB` — set_mode must
        // surface that as Err so the radio loop's bounded retry can give up (not loop
        // an `M` command every tick). A mode the rig accepts still returns Ok.
        let (addr, _log) = mock_rigctld(|l| {
            if l.starts_with('M') {
                "RPRT -1\n".to_string()
            } else {
                "RPRT 0\n".to_string()
            }
        });
        let mut rig = Rig::rigctld(&addr);
        let err = rig.set_mode("PKTUSB", 0).unwrap_err();
        // The KIND is load-bearing: `Other` is the radio loop's "active rig rejection"
        // signal (mode_saw_reject), the one case where the give-up may blame the rig
        // and try the plain-sideband fallback — a timeout/refused link must never
        // masquerade as it (that misdiagnosis produced "rig has no PKTUSB mode" on an
        // IC-7610 whose CAT link was merely too slow).
        assert_eq!(err.kind(), std::io::ErrorKind::Other, "{err}");

        let (addr2, _l2) = mock_rigctld(ok_reply(14_074_000));
        let mut rig2 = Rig::rigctld(&addr2);
        assert!(rig2.set_mode("USB", 0).is_ok());
    }

    #[test]
    fn ptt_errors_when_rig_reports_failure() {
        // rigctld answers RPRT -1 (e.g. CAT not ready) → ptt must surface an error.
        let (addr, _log) = mock_rigctld(|_l| "RPRT -1\n".to_string());
        let mut rig = Rig::rigctld(&addr);
        assert!(rig.ptt(true).is_err());
        // TX-SAFETY INVARIANT, and the reason `ptt` sets this BEFORE the attempt: a key-down
        // that ERRORED may still have keyed the rig, so we must believe we are keyed and let
        // the unkey paths run. Believing the failure means never sending the unkey. This was
        // pinned by an integration test that keyed a PTT-less rigctld dummy; that premise
        // stopped holding at Hamlib 4.6.5 (the dummy now accepts PTT), so the assertion moved
        // here, where it needs no daemon and cannot rot with a Hamlib release.
        assert!(rig.keyed, "a FAILED key-down must still leave keyed=true");
    }

    #[test]
    fn a_key_with_no_answer_in_time_is_told_apart_from_a_refusal() {
        // ⭐ A KEY CAN FAIL TWO WAYS, AND THE RADIO LOOP MUST TELL THEM APART. A slow radio
        // behind rigctld keys and answers after the PTT deadline; a refusal is an answer that
        // says no. The loop plays the first over, as it always has, and drops the second
        // (`service::KeyUp`), so the error must say which it was.
        let (addr, _log) = mock_rigctld(|_l| {
            std::thread::sleep(std::time::Duration::from_millis(1_500));
            "RPRT 0\n".to_string()
        });
        let mut rig = Rig::rigctld(&addr);
        let late = rig.ptt(true).expect_err("premise: the deadline passed");
        assert!(super::no_answer_in_time(&late), "{late}");
        // In the deadline's own words, as before.
        assert!(
            late.to_string()
                .starts_with("rig reply incomplete after 700 ms"),
            "{late}"
        );
        assert!(rig.keyed, "a key with no answer may have keyed the rig");

        let (addr, _log) = mock_rigctld(|_l| "RPRT -1\n".to_string());
        let refused = Rig::rigctld(&addr).ptt(true).expect_err("premise: refused");
        assert!(!super::no_answer_in_time(&refused), "{refused}");

        // Nothing listening: the key never went out.
        let unsent = Rig::rigctld("127.0.0.1:1")
            .ptt(true)
            .expect_err("premise: no rigctld");
        assert!(!super::no_answer_in_time(&unsent), "{unsent}");
    }

    #[test]
    fn hamlibs_no_answer_to_a_key_is_no_answer_in_time_not_a_refusal() {
        // ⭐ rigctld answers a key it sent on and heard nothing back about with Hamlib's own "the
        // rig did not answer" (`rprt_is_link_fault`). That is the deadline's case one hop further
        // down the line: the radio may be keying, so the radio loop plays the over, with its
        // warning (`service::KeyUp::NoAnswer`). An answer that says no is a refusal, and the loop
        // drops the over.
        for code in [-5, -6, -13, -14] {
            let e = super::ptt_reply(&format!("RPRT {code}\n")).expect_err("premise: not keyed");
            assert!(super::no_answer_in_time(&e), "RPRT {code}: {e}");
        }
        for code in [-9, -1] {
            let e = super::ptt_reply(&format!("RPRT {code}\n")).expect_err("premise: not keyed");
            assert!(
                !super::no_answer_in_time(&e),
                "RPRT {code} is a refusal: {e}"
            );
        }
        assert!(super::ptt_reply("RPRT 0\n").is_ok(), "RPRT 0 keyed it");
    }

    /// Only an `RPRT` refusal is a key known to have keyed nothing: Hamlib's own "the rig did not
    /// answer", a reply that is no `RPRT` at all and a rigctld that cannot be reached are not
    /// known, so a caller holding receive for a key keeps holding it. The words are unchanged.
    #[test]
    fn only_a_refusal_answered_is_a_key_known_to_have_keyed_nothing() {
        let rig = Rig::rigctld("127.0.0.1:1");
        for code in [-1, -2, -4, -9, -11, -12, -16, -17, -18, -19, -20, -22] {
            let e = super::ptt_reply(&format!("RPRT {code}\n")).expect_err("premise: not keyed");
            assert_eq!(super::key_refusal_code(&e), Some(code));
            assert!(rig.key_definitely_refused(&e), "RPRT {code}");
            assert_eq!(
                e.to_string(),
                format!("rigctld PTT error: \"RPRT {code}\\n\"")
            );
            assert_eq!(
                e.kind(),
                std::io::ErrorKind::Other,
                "still a refusal to every caller"
            );
        }
        for code in [-5, -6, -13, -14] {
            let e = super::ptt_reply(&format!("RPRT {code}\n")).expect_err("premise: not keyed");
            assert!(!rig.key_definitely_refused(&e), "RPRT {code} is not known");
        }
        // ⛔ Refusals that can come after the command reached the radio: their words are kept for
        // the operator, but the key is not known to have keyed nothing.
        for code in [-3, -7, -8, -10, -15, -21] {
            let e = super::ptt_reply(&format!("RPRT {code}\n")).expect_err("premise: not keyed");
            assert_eq!(super::key_refusal_code(&e), Some(code));
            assert!(!rig.key_definitely_refused(&e), "RPRT {code} is not known");
        }
        let garbled = super::ptt_reply("what\n").expect_err("premise: not keyed");
        assert!(!rig.key_definitely_refused(&garbled), "{garbled}");
        let unsent = Rig::rigctld("127.0.0.1:1")
            .ptt(true)
            .expect_err("premise: no rigctld");
        assert!(!rig.key_definitely_refused(&unsent), "{unsent}");
        assert!(!Rig::vox().key_definitely_refused(&unsent), "VOX");
        assert_eq!(
            super::hamlib_error_words(-11),
            Some("Feature not available")
        );
        assert_eq!(super::hamlib_error_words(-99), None);
    }

    #[test]
    fn nexuss_own_deadline_is_told_apart_from_hamlibs_no_answer() {
        // Both are no answer in time to the other modes. A slot over goes out on the first and
        // halts on the second, as WSJT-X, which sets no deadline of its own on a key, halts on
        // every Hamlib error (`crate::slot::slot_key_failure`).
        let (addr, _log) = mock_rigctld(|_l| {
            std::thread::sleep(std::time::Duration::from_millis(1_500));
            "RPRT 0\n".to_string()
        });
        let late = Rig::rigctld(&addr)
            .ptt(true)
            .expect_err("premise: the deadline passed");
        assert!(
            super::no_answer_in_time(&late) && super::deadline_passed(&late),
            "{late}"
        );
        for code in [-5, -6, -13, -14] {
            let e = super::ptt_reply(&format!("RPRT {code}\n")).expect_err("premise: not keyed");
            assert!(super::no_answer_in_time(&e), "RPRT {code}: {e}");
            assert!(
                !super::deadline_passed(&e),
                "RPRT {code} is Hamlib's answer, not the deadline: {e}"
            );
        }
        for code in [-9, -1] {
            let e = super::ptt_reply(&format!("RPRT {code}\n")).expect_err("premise: not keyed");
            assert!(!super::deadline_passed(&e), "RPRT {code}: {e}");
        }
        let unsent = Rig::rigctld("127.0.0.1:1")
            .ptt(true)
            .expect_err("premise: no rigctld");
        assert!(!super::deadline_passed(&unsent), "{unsent}");
    }

    #[test]
    fn a_panicking_thread_still_drops_ptt() {
        // THE UN-DROPPED RIG. `run_radio` unkeys only on its error RETURN (service.rs) — a panic
        // unwinding past it, or any other teardown of the radio thread, never reaches that line,
        // and the catch_unwind in src-tauri cannot see the rig. Every other owned resource here
        // has a Drop (RigctldProc, FskKeyer, WinKeyer, SerialKeyer, FlexDax, FlexSpectrum,
        // DecodeWorker); the rig — the one that is RADIATING — did not, so the carrier stayed up
        // until the operator walked to the radio. The rig's own destructor is the only backstop
        // that survives EVERY exit path.
        //
        // (The panic below prints a "thread panicked" line to stderr. That is the test working.)
        let (addr, log) = mock_rigctld(ok_reply(14_074_000));
        let h = std::thread::spawn(move || {
            let mut rig = Rig::rigctld(&addr);
            rig.ptt(true).expect("mock rig keys");
            panic!("radio thread died mid-over");
        });
        assert!(h.join().is_err(), "the thread really panicked");
        // The unwind drops the Rig BEFORE join returns, and the mock logs each line before it
        // answers, so `ptt(false)` cannot return until "T 0" is already in the log — no race.
        let sent = log.lock().unwrap().clone();
        assert!(sent.iter().any(|l| l.trim() == "T 1"), "keyed: {sent:?}");
        assert!(
            sent.iter().any(|l| l.trim() == "T 0"),
            "PTT was NEVER dropped when the thread panicked — the radio is still \
             transmitting: {sent:?}"
        );
    }

    #[test]
    fn dropping_a_rig_that_was_never_keyed_sends_nothing() {
        // The teardown unkey is gated on `keyed` deliberately. An UNCONDITIONAL one would make
        // every Rig drop — every read-only monitor rig in the dual-radio pool, every teardown of
        // an idle radio — send a keying command, and when the stream is already closed
        // `ensure_connected` would sit on a `TcpStream::connect` to a rig that may be gone. Only
        // a rig we believe is radiating is worth that.
        let (addr, log) = mock_rigctld(ok_reply(14_074_000));
        {
            let mut rig = Rig::rigctld(&addr);
            assert_eq!(rig.read_freq().unwrap(), 14_074_000);
        }
        let sent = log.lock().unwrap().clone();
        assert!(
            !sent.iter().any(|l| l.trim().starts_with('T')),
            "an idle rig sent a keying command at teardown: {sent:?}"
        );

        // And a VOX rig — no CAT channel at all — tears down quietly whatever its keyed state.
        let mut vox = Rig::vox();
        vox.ptt(true).unwrap();
        drop(vox);
    }

    /// A loopback address where a connect is refused, held for as long as the socket returned with
    /// it lives: bound and never listened on, so the kernel refuses a connect there and no other
    /// socket can take the port. A port bound and let go is free for the next `:0` bind on this
    /// computer, and a mock rigctld given it there answers, or resets, the connect a test expected
    /// to be refused.
    pub(crate) fn refused_addr() -> (socket2::Socket, String) {
        use socket2::{Domain, Socket, Type};
        let socket = Socket::new(Domain::IPV4, Type::STREAM, None).unwrap();
        socket
            .bind(&std::net::SocketAddr::from(([127, 0, 0, 1], 0)).into())
            .unwrap();
        let at = socket.local_addr().unwrap().as_socket().unwrap();
        (socket, at.to_string())
    }

    /// A listening port that never completes another connection: its accept queue is shrunk to
    /// nothing and filled, so the kernel drops every further SYN and a connect to it waits out the
    /// OS SYN retries (~127 s), exactly as one to a firewalled or switched-off network rigctld
    /// does. Unlike a non-routable address it black-holes the same way in CI and in a private
    /// network namespace with no route out. Linux only: `listen(fd, 0)` on a socket that is
    /// already listening only changes its backlog there.
    #[cfg(target_os = "linux")]
    fn black_hole() -> (TcpListener, Vec<TcpStream>, String) {
        use std::os::fd::AsRawFd;
        unsafe extern "C" {
            fn listen(fd: i32, backlog: i32) -> i32;
        }
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        // SAFETY: a valid listening socket for the call's whole duration.
        assert_eq!(
            unsafe { listen(listener.as_raw_fd(), 0) },
            0,
            "listen(fd, 0)"
        );
        let at = listener.local_addr().unwrap();
        let mut held = Vec::new();
        for _ in 0..8 {
            match TcpStream::connect_timeout(&at, Duration::from_millis(300)) {
                Ok(s) => held.push(s),
                Err(e) if e.kind() == std::io::ErrorKind::TimedOut => {
                    return (listener, held, at.to_string());
                }
                Err(e) => panic!("filling the accept queue: {e}"),
            }
        }
        panic!("the accept queue never filled");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_cat_link_nobody_answers_gives_up_in_seconds_as_not_reachable() {
        // A network rigctld that is firewalled or switched off answers no SYN at all. An
        // unbounded connect held the radio loop for the OS retry time on every reconnect.
        let (_listener, _held, addr) = black_hole();
        let mut rig = Rig::rigctld(&addr);
        let t0 = std::time::Instant::now();
        let e = rig
            .read_freq()
            .expect_err("nothing answered the connection");
        let took = t0.elapsed();
        assert!(
            took < CAT_CONNECT_TIMEOUT + Duration::from_secs(2),
            "the connect held the caller {took:?}"
        );
        // A slow connect is never success, and giving up early is not the fix either.
        assert!(took >= CAT_CONNECT_TIMEOUT, "gave up after only {took:?}");
        assert_eq!(e.kind(), std::io::ErrorKind::TimedOut, "{e}");
        assert!(e.to_string().contains("not reachable"), "{e}");
        assert!(e.to_string().contains(&addr), "names the address: {e}");
        // Nothing reached the wire, so this is not "the radio may be acting on it".
        assert!(!no_answer_in_time(&e), "{e}");

        // Control: a rigctld that is there connects and answers as before, at once.
        let (live, _log) = mock_rigctld(ok_reply(14_074_000));
        let mut rig = Rig::rigctld(&live);
        let t0 = std::time::Instant::now();
        assert_eq!(rig.read_freq().unwrap(), 14_074_000);
        assert!(t0.elapsed() < Duration::from_secs(1), "{:?}", t0.elapsed());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_key_over_a_cat_link_nobody_answers_fails_and_halts_the_slot_over() {
        // Keying over CAT to a radio that cannot be reached must fail, never read as keyed-ok,
        // and must not be the "deadline passed, the radio may be keying" case a slot over plays
        // through: the over halts.
        let (_listener, _held, addr) = black_hole();
        let mut rig = Rig::rigctld(&addr);
        let t0 = std::time::Instant::now();
        let key = rig.ptt(true);
        assert!(key.is_err(), "keyed with no CAT link");
        assert!(t0.elapsed() < CAT_CONNECT_TIMEOUT + Duration::from_secs(2));
        assert!(
            crate::slot::slot_key_failure(&key, false).is_some(),
            "a key that never reached the radio must halt the over: {key:?}"
        );
        // The teardown unkey (the rig still counts itself keyed) is bounded too.
        let t0 = std::time::Instant::now();
        drop(rig);
        assert!(
            t0.elapsed() < CAT_CONNECT_TIMEOUT + Duration::from_secs(2),
            "teardown held {:?}",
            t0.elapsed()
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_cat_host_nobody_answers_is_unreachable_not_a_silent_rig() {
        // The connection was never made, so this is the CAT host out of reach, not a radio behind
        // a reached rigctld that did not reply: the two are worded differently to the operator.
        let (_listener, _held, addr) = black_hole();
        let e = Rig::rigctld(&addr)
            .read_freq()
            .expect_err("nothing answered the connection");
        assert!(cat_unreachable(&e), "{e:?}");

        // Controls: a rig that did not answer (`RPRT -5`), a refusal (`RPRT -1`), and a local
        // rigctld that is not running are not "the host cannot be reached".
        let (addr, _log) = mock_rigctld(|_l| "RPRT -5\n".to_string());
        let e = Rig::rigctld(&addr).set_mode("USB", -1).unwrap_err();
        assert_eq!(e.kind(), std::io::ErrorKind::TimedOut, "{e}");
        assert!(!cat_unreachable(&e), "{e:?}");
        let (addr, _log) = mock_rigctld(|_l| "RPRT -1\n".to_string());
        let e = Rig::rigctld(&addr).set_mode("USB", -1).unwrap_err();
        assert!(!cat_unreachable(&e), "{e:?}");
        let (_held, addr) = refused_addr();
        let e = Rig::rigctld(&addr).read_freq().unwrap_err();
        assert_eq!(e.kind(), std::io::ErrorKind::ConnectionRefused, "{e}");
        assert!(!cat_unreachable(&e), "{e:?}");
    }

    #[test]
    fn read_freq_errors_on_non_numeric_reply() {
        let (addr, _log) = mock_rigctld(|_l| "RPRT -1\n".to_string());
        let mut rig = Rig::rigctld(&addr);
        assert!(rig.read_freq().is_err());
    }

    #[test]
    fn read_freq_errors_when_rigctld_unreachable() {
        // A port nothing is listening on → connection refused.
        let (_held, addr) = refused_addr();
        let mut rig = Rig::rigctld(&addr);
        assert!(rig.read_freq().is_err());
    }
}
