//! A rigctld-compatible TCP **server** — the "broker, not port hog" half of CAT.
//!
//! Nexus owns one connection to the radio; this server lets WSJT-X / N1MM / Log4OM
//! (any Hamlib NET rigctl client) **share that radio through Nexus** by speaking the
//! same text protocol Hamlib's `rigctld` does, on :4532. Every command is relayed to
//! a [`RigBackend`] (Nexus's live rig state), so a logger setting the dial retunes
//! Nexus too.
//!
//! Pure protocol handling ([`handle_command`]) is unit-tested; the std-only TCP loop
//! ([`serve`]) is covered by a localhost integration test. The one piece that needs a
//! real WSJT-X to validate is the exact `\dump_state` byte layout — emitted here in
//! the classic **protocol-0** form (so the client skips the protocol-1 key=value
//! block), grounded in Hamlib's `netrigctl` parser.

use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;

/// Why a write did not take, or a level read has no value, for a backend that can tell
/// ([`RigBackend::try_set_freq`], [`RigBackend::try_set_mode`], and the extended verbs' `try_`
/// forms).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SetFault {
    /// The radio, or the backend, said no: `RPRT -1`.
    Refused,
    /// The radio said nothing: `RPRT -5`, Hamlib's ETIMEOUT.
    NoAnswer,
}

/// The rig state the broker serves + the setters it relays. Implemented by Nexus's
/// live rig bridge (real radio), the native CI-V daemon, and by a mock in tests.
///
/// The extended verbs below default to `None` = **not implemented** (`RPRT -11`), so an
/// implementation that only fills in the core set behaves byte-identically to the
/// pre-extension broker. `Some(true)` → `RPRT 0`, `Some(false)` → `RPRT -1`. A level, a
/// function and the split verbs are relayed through their `try_` forms, which a backend that can
/// tell a radio that did not answer from one that refused overrides, as for the dial: the
/// silence is `RPRT -5`.
pub trait RigBackend: Send + Sync {
    fn freq_hz(&self) -> u64;
    fn mode(&self) -> (String, u32); // (mode, passband Hz)
    fn ptt(&self) -> bool;
    /// True when Nexus ITSELF currently intends to transmit (a slot over, a tune carrier, or
    /// manual phone PTT). The disconnect fail-safe unkey (`serve_connection`) consults this: it
    /// must NOT unkey when Nexus is the one transmitting, because Nexus's own `Rig` is a client
    /// of this same broker and a transient reconnect of that connection would otherwise steal the
    /// active transmit (the IC-9700 native-CI-V flicker). Defaults false so the fail-safe still
    /// protects against an external client (WSJT-X/N1MM) that keyed then crashed.
    fn owner_transmitting(&self) -> bool {
        false
    }
    fn vfo(&self) -> String {
        "VFOA".to_string()
    }
    fn split(&self) -> bool {
        false
    }
    /// The TX VFO `s` names beside the split flag. The default is [`Self::vfo`], the answer every
    /// backend has always given.
    fn split_vfo(&self) -> String {
        self.vfo()
    }
    /// The split TX frequency (`i`). The default `None` is not implemented (`RPRT -11`).
    fn split_freq_hz(&self) -> Option<u64> {
        None
    }
    /// The split TX mode and passband (`x`). The default `None` is not implemented (`RPRT -11`).
    fn split_mode(&self) -> Option<(String, u32)> {
        None
    }
    /// Setters return true on success (→ `RPRT 0`), false → `RPRT -1`.
    fn set_freq(&self, hz: u64) -> bool;
    /// The dial write as `F` relays it: [`Self::set_freq`], for a backend that can tell a radio
    /// that REFUSED the dial from one that did not ANSWER. Hamlib's own codes carry the
    /// difference (`rig.h`): the refusal is `RPRT -1`, the silence `RPRT -5` (ETIMEOUT), and
    /// Nexus's client reads `-5` as the link rather than the radio
    /// ([`crate::rig::rprt_is_link_fault`]). So the radio loop says the radio did not answer and
    /// counts it toward its circuit breaker; only a refusal counts toward giving the dial up.
    ///
    /// The default is [`Self::set_freq`], whose `false` is a refusal: a backend that cannot tell
    /// sends exactly the bytes it always sent. The native CI-V daemon, the OmniRig shim and the
    /// Flex client override it.
    fn try_set_freq(&self, hz: u64) -> Result<(), SetFault> {
        if self.set_freq(hz) {
            Ok(())
        } else {
            Err(SetFault::Refused)
        }
    }
    fn set_mode(&self, mode: &str, passband_hz: u32) -> bool;
    /// The mode write as `M` relays it: [`Self::set_mode`], told apart the way
    /// [`Self::try_set_freq`] tells a dial apart. The radio loop reads `RPRT -5` on a mode as the
    /// link, as it does Hamlib's: "no reply" in its words and a miss for its breaker, the same try
    /// budget as a refusal, and no refusal on record.
    ///
    /// The default is [`Self::set_mode`], whose `false` is a refusal: a backend that cannot tell
    /// sends exactly the bytes it always sent. The native CI-V daemon and the OmniRig shim
    /// override it.
    fn try_set_mode(&self, mode: &str, passband_hz: u32) -> Result<(), SetFault> {
        if self.set_mode(mode, passband_hz) {
            Ok(())
        } else {
            Err(SetFault::Refused)
        }
    }
    fn set_ptt(&self, on: bool) -> bool;
    /// The key or unkey as `T` relays it: [`Self::set_ptt`], told apart the way
    /// [`Self::try_set_freq`] tells a dial apart. ⛔ A key whose line went out and drew no answer
    /// is NOT a refusal: the radio may be keyed, and Nexus's client must hear `RPRT -5`, which it
    /// reads as no answer in time, never `RPRT -1`, which it reads as a key that keyed nothing.
    ///
    /// The default is [`Self::set_ptt`], whose `false` is a refusal: a backend that cannot tell
    /// sends exactly the bytes it always sent. The native CI-V daemon, the Flex client and the TCI
    /// client override it. The keying itself is the same either way.
    fn try_set_ptt(&self, on: bool) -> Result<(), SetFault> {
        refused_unless(self.set_ptt(on))
    }
    fn set_vfo(&self, _vfo: &str) -> bool {
        true
    }
    /// The radio's RECEIVE frequency ranges (Hz, inclusive) for `\dump_state`. Implement it to let
    /// a client know what this radio can and cannot reach without having to command it there and
    /// see what happens.
    ///
    /// - `Some(ranges)`: the radio's own list, sent as the RX rows.
    /// - `Some(vec![])`: this backend does not know the radio's ranges, and says so with an empty
    ///   RX list. Nexus's reader ([`crate::rig::parse_dump_state_rx_ranges`]) takes that as
    ///   unknown, so every caller fails OPEN: the radio is commanded and answers for itself.
    /// - `None` (the default): the dump carries [`DUMP_STATE`]'s wide row instead. That row is what
    ///   the CAT broker tells a NET-rigctl client (WSJT-X), wide so it may set any frequency. It is
    ///   not a radio's range, but a reader cannot tell it from one: Nexus's reader takes it as the
    ///   radio's list.
    fn rx_ranges(&self) -> Option<Vec<(u64, u64)>> {
        None
    }
    /// The radio's PREAMP steps and ATTENUATOR pads, in dB, for `\dump_state` — ascending,
    /// and WITHOUT the implicit `0` (off) every rig has. Empty (the default) means "this
    /// backend declares none", which is what a client must read as "offer no such control".
    ///
    /// ⚠️ These are not cosmetic capability flags: an attenuator is the handful of pads a
    /// PARTICULAR radio has, and a client that guessed a ladder would command a pad the rig
    /// does not own — NAKed, or silently rounded to a neighbour. Declaring them is how the
    /// client learns which values exist without trying them on the air.
    fn preamp_steps_db(&self) -> Vec<u8> {
        Vec::new()
    }
    fn attenuator_steps_db(&self) -> Vec<u8> {
        Vec::new()
    }
    // ---- extended verbs (the full surface Nexus's own `Rig` client uses) ----
    /// Read a level (`l NAME`). Return the reply VALUE line(s) without trailing newline
    /// (e.g. `"-12"` for STRENGTH dB, `"0.50"` for RFPOWER 0..1).
    fn level(&self, _name: &str) -> Option<String> {
        None
    }
    /// The level read as `l` relays it: [`Self::level`], with a reading the radio has not
    /// reported YET told apart from one it does not have. The default is [`Self::level`], whose
    /// `None` is `RPRT -11` (not available), so a backend that cannot tell sends exactly the bytes
    /// it always sent. `Some(Err(SetFault::NoAnswer))` is `RPRT -5`, the radio not answering: the
    /// radio loop counts it as a miss and asks again, where `-11` on the forward-power meter is
    /// taken as a radio with no watts meter for the rest of the session. The TCI client and the
    /// CI-V daemon override it.
    fn try_level(&self, name: &str) -> Option<Result<String, SetFault>> {
        self.level(name).map(Ok)
    }
    /// Set a level (`L NAME VALUE`, e.g. `RFPOWER 0.5`, `KEYSPD 25`).
    fn set_level(&self, _name: &str, _value: &str) -> Option<bool> {
        None
    }
    /// The level write as `L` relays it: [`Self::set_level`], told apart the way
    /// [`Self::try_set_freq`] tells a dial apart. The default is [`Self::set_level`], whose
    /// `Some(false)` is a refusal, so a backend that cannot tell sends exactly the bytes it always
    /// sent. The Flex client overrides it.
    fn try_set_level(&self, name: &str, value: &str) -> Option<Result<(), SetFault>> {
        self.set_level(name, value).map(refused_unless)
    }
    /// Set a level on a NAMED receiver — `L Sub AF 0.50`, Hamlib's own VFO-mode spelling (the
    /// receiver's name ahead of the level's). On a radio with two receivers this is the one
    /// door a Sub control has into the backend; the plain `L NAME VALUE` above stays exactly
    /// what it always was.
    ///
    /// The default has no Sub to name: Main by name is the plain verb, and the Sub is `None`
    /// (`RPRT -11`), which is what a backend lacking a verb has always answered. Only the native
    /// CI-V daemon overrides it, and only on a radio it can address both receivers of.
    fn set_receiver_level(
        &self,
        rx: crate::dualrx::ReceiverId,
        name: &str,
        value: &str,
    ) -> Option<bool> {
        match rx {
            crate::dualrx::ReceiverId::Main => self.set_level(name, value),
            crate::dualrx::ReceiverId::Sub => None,
        }
    }
    /// Read a function state (`u TOKEN`) — `Some(on)` or `None` = unimplemented.
    fn func(&self, _token: &str) -> Option<bool> {
        None
    }
    /// Set a function (`U TOKEN 0|1`, e.g. RIT/XIT enable).
    fn set_func(&self, _token: &str, _on: bool) -> Option<bool> {
        None
    }
    /// The function write as `U` relays it, told apart as [`Self::try_set_level`] is. The default
    /// is [`Self::set_func`]; the Flex client overrides it.
    fn try_set_func(&self, token: &str, on: bool) -> Option<Result<(), SetFault>> {
        self.set_func(token, on).map(refused_unless)
    }
    /// Key CW from text (`b TEXT`).
    fn send_morse(&self, _text: &str) -> Option<bool> {
        None
    }
    /// Abort CW in progress (`\stop_morse`).
    fn stop_morse(&self) -> Option<bool> {
        None
    }
    /// Play the rig's voice memory `ch` (`\send_voice_mem N` — Hamlib's NET client sends
    /// exactly this spelling; on a Yaesu it becomes the `PB0N;` CAT command). ⚠️ PLAYBACK
    /// TRANSMITS: the RIG keys itself for the message, exactly as a front-panel PB press —
    /// Nexus never commands PTT here, and the rig arbitrates against whatever else it is
    /// doing. `Some(true)` means Nexus accepted and relayed the request, not that audio has
    /// gone out — the broker's whole write surface answers at the accepted-by-Nexus seam.
    fn send_voice_mem(&self, _ch: u32) -> Option<bool> {
        None
    }
    /// Abort a voice-memory playback in progress (`\stop_voice_mem`). Served even though
    /// Hamlib 4.7.1's NET client never sends it (a raw script can, and the abort must not
    /// be the one verb a scripter cannot reach).
    fn stop_voice_mem(&self) -> Option<bool> {
        None
    }
    /// Split on/off + TX VFO (`S 0|1 VFOB`).
    fn set_split(&self, _on: bool, _tx_vfo: &str) -> Option<bool> {
        None
    }
    /// The split write as `S` relays it, told apart as [`Self::try_set_level`] is. The default is
    /// [`Self::set_split`]; the native CI-V daemon and the OmniRig shim override it.
    fn try_set_split(&self, on: bool, tx_vfo: &str) -> Option<Result<(), SetFault>> {
        self.set_split(on, tx_vfo).map(refused_unless)
    }
    /// Split TX frequency (`I <hz>`).
    fn set_split_freq(&self, _hz: u64) -> Option<bool> {
        None
    }
    /// The split dial as `I` relays it, told apart as [`Self::try_set_level`] is. The default is
    /// [`Self::set_split_freq`]; the native CI-V daemon and the OmniRig shim override it.
    fn try_set_split_freq(&self, hz: u64) -> Option<Result<(), SetFault>> {
        self.set_split_freq(hz).map(refused_unless)
    }
    /// Split TX VFO's mode + passband (`X <mode> <pb>`). The plain `M` verb only
    /// ever reaches the RX VFO, so this is the one way to command "transmit LSB
    /// while I listen USB" — the inverting-transponder uplink sideband.
    fn set_split_mode(&self, _mode: &str, _passband_hz: i32) -> Option<bool> {
        None
    }
    /// The split mode as `X` relays it, told apart as [`Self::try_set_level`] is. The default is
    /// [`Self::set_split_mode`]; the native CI-V daemon overrides it.
    fn try_set_split_mode(&self, mode: &str, passband_hz: i32) -> Option<Result<(), SetFault>> {
        self.set_split_mode(mode, passband_hz).map(refused_unless)
    }
    /// RIT offset in Hz (`J <hz>`).
    fn set_rit(&self, _hz: i32) -> Option<bool> {
        None
    }
    /// XIT / ΔTX offset in Hz (`Z <hz>`).
    fn set_xit(&self, _hz: i32) -> Option<bool> {
        None
    }
    /// FM repeater shift (`R +|-|None`).
    fn set_rptr_shift(&self, _shift: &str) -> Option<bool> {
        None
    }
    /// FM repeater offset magnitude in Hz (`O <hz>`).
    fn set_rptr_offset(&self, _hz: i64) -> Option<bool> {
        None
    }
    /// CTCSS tone in tenths of Hz (`C 1000` = 100.0 Hz; 0 = off).
    fn set_ctcss(&self, _tenths: u32) -> Option<bool> {
        None
    }
    /// A client connected (`true`) / disconnected (`false`), with its peer address —
    /// the broker's connection-log hook (#53: with the broker as the advertised share
    /// endpoint, "is VarAC actually connected?" must be answerable from the app's own
    /// connection log rather than by guesswork). Default: no-op.
    fn client_event(&self, _peer: &str, _connected: bool) {}
    /// The radio's capabilities when they are AUTHORED by the backend rather than read out of
    /// Hamlib (`\dump_caps`, rendered by [`crate::baud_ladder::render_caps`] in the lines the
    /// radio loop's reader takes). `None` (the default) answers `RPRT -11`, exactly what every
    /// backend answered before the verb existed.
    fn caps(&self) -> Option<crate::baud_ladder::RigCaps> {
        None
    }
    // ---- program-control reads (the CAT broker's; every default answers as before) ----
    //
    // ⛔ READS ONLY. Nothing below sets, keys or tunes: a backend answers from what it already
    // knows, and `None` is `RPRT -11` (Hamlib's "not available"), never a guess.
    /// The split as `s` answers it: on/off and the TX VFO. The default is [`Self::split`] and
    /// [`Self::split_vfo`], the answer every backend has always given; `None` says the backend
    /// cannot tell right now (`RPRT -11`).
    fn try_split(&self) -> Option<(bool, String)> {
        Some((self.split(), self.split_vfo()))
    }
    /// The RIT offset in Hz (`j`). The default `None` is not available (`RPRT -11`).
    fn rit_hz(&self) -> Option<i32> {
        None
    }
    /// The XIT offset in Hz (`z`). The default `None` is not available (`RPRT -11`).
    fn xit_hz(&self) -> Option<i32> {
        None
    }
    /// One VFO's dial, mode, width, split and satellite flag (`\get_vfo_info VFO`, and the two
    /// rows of `\get_rig_info`). The default `None` is not available (`RPRT -11`), and so is a VFO
    /// the backend cannot describe.
    fn vfo_info(&self, _vfo: &str) -> Option<VfoInfo> {
        None
    }
    /// The VFOs this radio has (`\get_vfo_list`). `None` (the default) is not available.
    fn vfo_list(&self) -> Option<&'static [&'static str]> {
        None
    }
    /// The VFOs `V` accepts (`V ?`). `None` (the default) keeps `V ?` the write it always was.
    fn settable_vfos(&self) -> Option<&'static [&'static str]> {
        None
    }
    /// The mode words `M` understands (`M ?`), space-separated in Hamlib's order. `None` (the
    /// default) keeps `M ?` the write it always was.
    fn mode_names(&self) -> Option<&'static str> {
        None
    }
    /// The levels [`Self::level`] answers, by Hamlib name, as `l ?` lists them and as the
    /// `\dump_state` has_get_level mask declares them ([`LEVEL_BITS`] names the bits Nexus knows).
    /// Empty (the default) keeps the mask `0x0` and `l ?` as it was.
    fn readable_levels(&self) -> &'static [&'static str] {
        &[]
    }
}

/// One VFO as `\get_vfo_info` reports it ([`RigBackend::vfo_info`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VfoInfo {
    pub hz: u64,
    pub mode: String,
    pub width: u32,
    pub split: bool,
    pub sat_mode: bool,
}

/// The Hamlib level bits ([`RigBackend::readable_levels`]) a backend here may declare, in Hamlib's
/// bit order, which is the order `l ?` lists them in. From Hamlib 4.6.5's `rig.h`
/// (`RIG_LEVEL_SWR` is bit 28, `RIG_LEVEL_STRENGTH` 30, `RIG_LEVEL_RFPOWER_METER_WATTS` 39). A
/// name not here declares nothing.
pub const LEVEL_BITS: &[(&str, u32)] =
    &[("SWR", 28), ("STRENGTH", 30), ("RFPOWER_METER_WATTS", 39)];

/// The classic protocol-0 `\dump_state` capability dump. Wide HF–UHF ranges, all
/// modes, so a NET-rigctl client (WSJT-X) accepts the rig and lets you set any
/// freq/mode. First line `0` = protocol version 0 → the client does NOT read the
/// protocol-1 `key=value … done` trailer. NOTE: the one part needing live WSJT-X
/// validation; built to match Hamlib's `netrigctl` field-by-field reader.
const DUMP_STATE: &str = concat!(
    "0\n",                                                // protocol version (classic)
    "2\n",                                                // rig model (NET rigctl)
    "1\n",                                                // ITU region
    "135700 1300000000 0xffffffff -1 -1 0x3 0x0\n",       // rx range (all modes)
    "0 0 0 0 0 0 0\n",                                    // rx range terminator
    "135700 1300000000 0xffffffff 5000 100000 0x3 0x0\n", // tx range
    "0 0 0 0 0 0 0\n",                                    // tx range terminator
    "0xffffffff 1\n",                                     // tuning step: all modes, 1 Hz
    "0 0\n",                                              // tuning-step terminator
    "0xffffffff 2700\n",                                  // filter: all modes, 2700 Hz
    "0xffffffff 500\n",                                   // filter: all modes, 500 Hz
    "0 0\n",                                              // filter terminator
    "0\n",                                                // max_rit
    "0\n",                                                // max_xit
    "0\n",                                                // max_ifshift
    "0\n",                                                // announces
    "0\n",                                                // preamp list (empty)
    "0\n",                                                // attenuator list (empty)
    // ⚠️ THE TWO LINES ABOVE ARE POSITIONAL and adjacent — preamp FIRST, attenuator
    // second, per Hamlib's own `dump_state`. `dump_state()` below substitutes a backend's
    // real lists here by counting lines, so their order and their neighbours are data.
    "0x0\n", // has_get_func
    "0x0\n", // has_set_func
    "0x0\n", // has_get_level
    "0x0\n", // has_set_level
    "0x0\n", // has_get_parm
    "0x0\n", // has_set_parm
);

/// The `\dump_state` reply for `backend`.
///
/// Uses [`DUMP_STATE`] verbatim unless the backend declares its RX ranges, in which case its RX
/// list is substituted: an empty declaration is an empty list (see [`RigBackend::rx_ranges`]). The
/// wide default is deliberate for a broker fronting an arbitrary radio: a NET-rigctl client
/// (WSJT-X) must be allowed to set any freq/mode. It is not a range a capability reader can use:
/// read as one, it says 135.7 kHz to 1.3 GHz.
fn dump_state(backend: &dyn RigBackend) -> String {
    let ranges = backend.rx_ranges();
    let preamp = backend.preamp_steps_db();
    let att = backend.attenuator_steps_db();
    // The has_get_level mask: the levels the backend reads ([`RigBackend::readable_levels`]).
    // Hamlib's NET client copies it into its capabilities at connect (`netrigctl_open`), and
    // WSJT-X reads its power and SWR meters only when its bits are there.
    let get_level: u64 = backend
        .readable_levels()
        .iter()
        .filter_map(|name| LEVEL_BITS.iter().find(|(n, _)| n == name))
        .fold(0, |mask, (_, bit)| mask | 1 << bit);
    if ranges.is_none() && preamp.is_empty() && att.is_empty() && get_level == 0 {
        return DUMP_STATE.to_string();
    }
    // Hamlib prints a db list as its values space-separated, each followed by a space, and
    // ends it with the newline — no count, no terminator value. An ABSENT list keeps the
    // `0` the constant already shipped, which Hamlib's own reader takes as end-of-list.
    let db_line = |v: &[u8]| {
        if v.is_empty() {
            "0".to_string()
        } else {
            v.iter().map(|d| format!("{d} ")).collect()
        }
    };
    let mut out = String::with_capacity(DUMP_STATE.len());
    let mut lines = DUMP_STATE.lines();
    for _ in 0..3 {
        // protocol version, rig model, ITU region — unchanged
        out.push_str(lines.next().unwrap_or("0"));
        out.push('\n');
    }
    if let Some(ranges) = ranges.as_ref() {
        for (lo, hi) in ranges {
            // Same 7 fields Hamlib emits: start end modes low_power high_power vfo ant.
            out.push_str(&format!("{lo} {hi} 0xffffffff -1 -1 0x3 0x0\n"));
        }
    }
    // Walk the rest of the constant. The RX rows are dropped only when the backend supplied
    // its own; the two db lines are substituted by POSITION — they are the 5th and 4th lines
    // from the end, which is why they are counted from the tail rather than matched by text
    // (both currently read "0", and so do max_ifshift and announces just above them).
    let rest: Vec<&str> = lines.collect();
    let db_at = rest.len().saturating_sub(8); // …, preamp, att, then the six has_* masks
    let mut in_rx = ranges.is_some();
    for (i, line) in rest.iter().enumerate() {
        if in_rx {
            if line.trim() == "0 0 0 0 0 0 0" {
                in_rx = false;
                out.push_str("0 0 0 0 0 0 0\n");
            }
            continue;
        }
        match i {
            _ if i == db_at => out.push_str(&db_line(&preamp)),
            _ if i == db_at + 1 => out.push_str(&db_line(&att)),
            // After get_func and set_func: has_get_level, the fourth line from the end.
            _ if i + 4 == rest.len() => out.push_str(&format!("{get_level:#x}")),
            _ => out.push_str(line),
        }
        out.push('\n');
    }
    out
}

/// The reply to a verb this server or its backend does not implement, and to a line that is no
/// verb at all. Named because the connection loop counts the second kind
/// ([`looks_like_rigctld`]).
const NOT_IMPLEMENTED: &str = "RPRT -11\n";

/// Does this line begin an HTTP request rather than a rigctld command?
///
/// ⚠️ THE REASON THIS EXISTS IS A BROWSER, NOT A HAM. The broker listens on loopback with no
/// authentication, which is fine against the network — but a WEB PAGE the operator merely
/// visits can POST to `http://127.0.0.1:4532/` with `enctype="text/plain"`. That is a
/// CORS-simple request, so there is no preflight to refuse, and 4532 is not on the browsers'
/// blocked-port list. The response is opaque to the page, but the BYTES ARRIVE — and the old
/// loop answered every unrecognised line with `RPRT -11` and kept reading, so the HTTP verb and
/// each header were absorbed one at a time and then the request BODY dispatched as rigctld
/// commands. `F 14313000`, `T 1` and `b CQ CQ DE PIRATE` all landed, verified against a copy of
/// this module.
///
/// A real rigctld client never sends this. Hamlib's own protocol has no line ending in
/// ` HTTP/1.x`, so refusing one costs nothing and closes the whole class. The PstRotatorAz link's
/// rotctld port asks the same question ([`crate::pstrotator`]).
pub(crate) fn looks_like_http(line: &str) -> bool {
    let l = line.trim_end();
    // "GET / HTTP/1.1", "POST /x HTTP/1.0" — the version token is the tell, and it is what a
    // browser must send. Matching the METHOD alone would be wrong: `G` is a real rigctld verb.
    l.ends_with(" HTTP/1.1") || l.ends_with(" HTTP/1.0") || l.ends_with(" HTTP/0.9")
}

/// How many lines in a row that are not rigctld protocol at all ([`looks_like_rigctld`]) a
/// client may send before the connection is dropped.
///
/// A real client sends rigctld verbs: ones this server understands, and ones that it or the radio
/// cannot answer, which get `RPRT -11` and never count, however many come in a row. A run of lines
/// that are no verb at all means the peer is not speaking this protocol — an HTTP body, a TLS
/// ClientHello, a port scanner — and continuing to read it is what let a web page walk its
/// payload past the parser one line at a time.
const MAX_CONSECUTIVE_UNKNOWN: u32 = 3;

/// The most bytes one request line may hold before the connection is dropped ([`read_capped_line`]).
///
/// A rigctld request line is a verb and a few arguments — tens of bytes; the longest Nexus serves
/// (`\set_split_freq_mode`, `L Sub <level> <value>`) is well under a hundred. Hamlib bounds every
/// field it reads rather than a whole line — `MAXARGSZ` is 511 bytes per argument and the command
/// name is capped at 31 (`tests/rigctl_parse.c`, 4.7.1) — so it never grows one allocation to a
/// line's length. This server reads a whole line, so it caps the line: generously above any real
/// one, and far below a size that a peer could use to make a single connection buffer without
/// bound (one line and no newline, forever). A line past this is not rigctld, and is refused whole
/// before any of it is parsed or relayed to the radio.
const MAX_LINE_BYTES: usize = 4 * 1024;

/// Every verb Hamlib's rigctld knows, as its one-letter form (where it has one) and its long
/// name: Hamlib 4.7.1's own command table (`test_list[]` in `tests/rigctl_parse.c`), row for row.
///
/// It decides one thing, whether a line counts toward the hang-up ([`looks_like_rigctld`]). What
/// a line does is [`handle_command`]'s alone, which serves a subset of these and answers the rest
/// `RPRT -11`, as a rigctld answers a verb its radio lacks.
const RIGCTLD_VERBS: &[(Option<char>, &str)] = &[
    (Some('F'), "set_freq"),
    (Some('f'), "get_freq"),
    (Some('M'), "set_mode"),
    (Some('m'), "get_mode"),
    (Some('I'), "set_split_freq"),
    (Some('i'), "get_split_freq"),
    (Some('X'), "set_split_mode"),
    (Some('x'), "get_split_mode"),
    (Some('K'), "set_split_freq_mode"),
    (Some('k'), "get_split_freq_mode"),
    (Some('S'), "set_split_vfo"),
    (Some('s'), "get_split_vfo"),
    (Some('N'), "set_ts"),
    (Some('n'), "get_ts"),
    (Some('L'), "set_level"),
    (Some('l'), "get_level"),
    (Some('U'), "set_func"),
    (Some('u'), "get_func"),
    (Some('P'), "set_parm"),
    (Some('p'), "get_parm"),
    (Some('G'), "vfo_op"),
    (Some('g'), "scan"),
    (Some('A'), "set_trn"),
    (Some('a'), "get_trn"),
    (Some('R'), "set_rptr_shift"),
    (Some('r'), "get_rptr_shift"),
    (Some('O'), "set_rptr_offs"),
    (Some('o'), "get_rptr_offs"),
    (Some('C'), "set_ctcss_tone"),
    (Some('c'), "get_ctcss_tone"),
    (Some('D'), "set_dcs_code"),
    (Some('d'), "get_dcs_code"),
    (None, "set_ctcss_sql"),
    (None, "get_ctcss_sql"),
    (None, "set_dcs_sql"),
    (None, "get_dcs_sql"),
    (Some('V'), "set_vfo"),
    (Some('v'), "get_vfo"),
    (Some('T'), "set_ptt"),
    (Some('t'), "get_ptt"),
    (Some('E'), "set_mem"),
    (Some('e'), "get_mem"),
    (Some('H'), "set_channel"),
    (Some('h'), "get_channel"),
    (Some('B'), "set_bank"),
    (Some('_'), "get_info"),
    (Some('J'), "set_rit"),
    (Some('j'), "get_rit"),
    (Some('Z'), "set_xit"),
    (Some('z'), "get_xit"),
    (Some('Y'), "set_ant"),
    (Some('y'), "get_ant"),
    (None, "set_powerstat"),
    (None, "get_powerstat"),
    (None, "send_dtmf"),
    (None, "recv_dtmf"),
    (Some('w'), "send_cmd"),
    (Some('W'), "send_cmd_rx"),
    (Some('*'), "reset"),
    (Some('b'), "send_morse"),
    (None, "stop_morse"),
    (None, "wait_morse"),
    (None, "send_voice_mem"),
    (None, "stop_voice_mem"),
    (None, "get_dcd"),
    (None, "uplink"),
    (None, "set_twiddle"),
    (None, "get_twiddle"),
    (None, "set_cache"),
    (None, "get_cache"),
    (Some('2'), "power2mW"),
    (Some('4'), "mW2power"),
    (Some('1'), "dump_caps"),
    (Some('3'), "dump_conf"),
    (None, "dump_state"),
    (None, "chk_vfo"),
    (None, "set_vfo_opt"),
    (None, "get_vfo_info"),
    (None, "get_rig_info"),
    (None, "get_vfo_list"),
    (None, "get_modes"),
    (None, "get_clock"),
    (None, "set_clock"),
    (None, "halt"),
    (None, "pause"),
    (None, "password"),
    (None, "set_separator"),
    (None, "get_separator"),
    (None, "set_lock_mode"),
    (None, "get_lock_mode"),
    (None, "get_mode_bandwidths"),
    (None, "send_raw"),
    (None, "client_version"),
    (None, "hamlib_version"),
    (None, "set_gpio"),
    (None, "get_gpio"),
    (None, "set_conf"),
    (None, "get_conf"),
    (None, "test"),
];

/// Is this line rigctld protocol: is its first word a verb in [`RIGCTLD_VERBS`], in its short or
/// long form, bare or behind the extended-response prefix?
///
/// ⚠️ THE QUESTION IS "IS THE PEER SPEAKING RIGCTLD?", NOT "CAN THIS RADIO ANSWER?". A real client
/// asks for what its radio cannot do and is answered `RPRT -11`: Nexus's own radio loop asks a TCI
/// radio for `NOTCHF`, `SQL` and `PREAMP` on every level poll, and the SDR program reports none of
/// them. While every `RPRT -11` counted toward the hang-up, the server dropped the loop's own
/// connection on about every poll. A verb buys its line nothing else: it is dispatched exactly as
/// before, and a key (`T`, `\set_ptt`) still goes through the backend's own transmit rules.
///
/// The first WORD is judged, never the first character. Hamlib's own parser reads one character
/// as the command, so to it `Host: 127.0.0.1` is `H` (set_channel) and `OPTIONS / RTSP/1.0` is
/// `O` (set_rptr_offs); judged that way, a browser's headers and a scanner's probes would all be
/// verbs. Long names match as Hamlib matches them, exactly and case for case. The prefix is one
/// of the four characters rigctld(1) names for its Extended Response Protocol, `+`, `;`, `|` and
/// `,`; Hamlib's parser takes other punctuation there as well, which its manual calls untested. A
/// `#` comment is for a rigctl command file, not a client, and counts.
fn looks_like_rigctld(line: &str) -> bool {
    let word = line.split_whitespace().next().unwrap_or("");
    let verb = word
        .strip_prefix(|c: char| matches!(c, '+' | ';' | '|' | ','))
        .unwrap_or(word);
    match verb.strip_prefix('\\') {
        Some(long) => RIGCTLD_VERBS.iter().any(|&(_, name)| name == long),
        None => {
            let mut chars = verb.chars();
            match (chars.next(), chars.next()) {
                (Some(c), None) => RIGCTLD_VERBS.iter().any(|&(short, _)| short == Some(c)),
                _ => false,
            }
        }
    }
}

fn rprt(ok: bool) -> String {
    if ok {
        "RPRT 0\n".into()
    } else {
        "RPRT -1\n".into()
    }
}

/// Map a write's outcome where the backend can tell a radio that did not answer from one that
/// refused ([`RigBackend::try_set_freq`], [`RigBackend::try_set_mode`]): the silence is Hamlib's
/// `RPRT -5` (ETIMEOUT).
fn rprt_set(r: Result<(), SetFault>) -> String {
    match r {
        Ok(()) => rprt(true),
        Err(SetFault::Refused) => rprt(false),
        Err(SetFault::NoAnswer) => "RPRT -5\n".into(),
    }
}

/// Map an extended-verb outcome: `None` = the backend doesn't implement it → Hamlib's
/// `RPRT -11` (not implemented), otherwise RPRT 0/-1.
fn rprt_ext(r: Option<bool>) -> String {
    match r {
        None => NOT_IMPLEMENTED.into(),
        Some(ok) => rprt(ok),
    }
}

/// [`rprt_ext`] for an extended write whose backend can tell a silence from a refusal
/// ([`rprt_set`]).
fn rprt_ext_set(r: Option<Result<(), SetFault>>) -> String {
    match r {
        None => NOT_IMPLEMENTED.into(),
        Some(r) => rprt_set(r),
    }
}

/// A plain setter's answer as a write's outcome: `false` is a refusal.
fn refused_unless(ok: bool) -> Result<(), SetFault> {
    if ok {
        Ok(())
    } else {
        Err(SetFault::Refused)
    }
}

/// Outcome of handling one request line.
pub enum Handled {
    /// Write this back to the client.
    Reply(String),
    /// Client asked to quit — write nothing and close.
    Close,
}

/// Canonicalise a request line: rewrite a leading `\long_name` verb to its short letter, so
/// ONE dispatch table serves both spellings. Real rigctld accepts every verb both ways
/// (`rigctl(1)`: "Commands can be sent … as a single char, or as a long command name") and
/// real clients mix them — VarAC sends long forms (#53). Before this existed the dispatcher
/// knew only the letters while [`parse_ptt_set`] ALSO matched `\set_ptt`, so a long-form key
/// request answered "not implemented" yet still recorded `asserted_ptt` — and the disconnect
/// fail-safe then acted on a key-down that never happened. Both callers now canonicalise
/// first, so the two can never disagree again.
///
/// Long names not in this table pass through untouched (→ `RPRT -11`, unknown, exactly as a
/// real daemon refuses a verb it lacks). `\dump_state`, `\chk_vfo`, `\get_powerstat` and
/// `\stop_morse` have no single-letter form and keep their spelled dispatch.
fn canonical_line(line: &str) -> std::borrow::Cow<'_, str> {
    let Some(rest) = line.strip_prefix('\\') else {
        return std::borrow::Cow::Borrowed(line);
    };
    let (verb, tail) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
    // The Hamlib 4.7.x short↔long table for every verb this server dispatches.
    let short = match verb {
        "get_freq" => "f",
        "set_freq" => "F",
        "get_mode" => "m",
        "set_mode" => "M",
        "get_vfo" => "v",
        "set_vfo" => "V",
        "get_ptt" => "t",
        "set_ptt" => "T",
        "get_split_vfo" => "s",
        "set_split_vfo" => "S",
        "set_split_freq" => "I",
        "set_split_mode" => "X",
        "get_split_freq" => "i",
        "get_split_mode" => "x",
        "set_rit" => "J",
        "set_xit" => "Z",
        "get_rit" => "j",
        "get_xit" => "z",
        "get_level" => "l",
        "set_level" => "L",
        "get_func" => "u",
        "set_func" => "U",
        "set_rptr_shift" => "R",
        "set_rptr_offs" => "O",
        "set_ctcss_tone" => "C",
        "send_morse" => "b",
        _ => return std::borrow::Cow::Borrowed(line),
    };
    if tail.is_empty() {
        std::borrow::Cow::Owned(short.to_string())
    } else {
        std::borrow::Cow::Owned(format!("{short} {tail}"))
    }
}

/// Handle one rigctld request line against `backend`. Pure (apart from the backend
/// calls) so the protocol is unit-testable. Implements the subset a NET-rigctl
/// client (WSJT-X) uses — get/set freq (`f`/`F`), mode (`m`/`M`), PTT (`t`/`T`),
/// VFO (`v`/`V`), split (`s`), `\dump_state`, `\chk_vfo`, `\get_powerstat`, `q` —
/// each in both its short and `\long_name` spelling ([`canonical_line`]) — plus the
/// extended verbs Nexus's own `Rig` client sends (levels `l`/`L`, funcs
/// `u`/`U`, morse `b`/`\stop_morse`, split `S`/`I`/`X` and their reads `i`/`x`, RIT/XIT `J`/`Z`, FM
/// repeater `R`/`O`/`C`), which answer `RPRT -11` unless the backend implements them.
/// The receiver a `Main` / `Sub` token names — Hamlib's own names for the two, in any case.
fn receiver_named(token: &str) -> Option<crate::dualrx::ReceiverId> {
    if token.eq_ignore_ascii_case("Main") {
        Some(crate::dualrx::ReceiverId::Main)
    } else if token.eq_ignore_ascii_case("Sub") {
        Some(crate::dualrx::ReceiverId::Sub)
    } else {
        None
    }
}

pub fn handle_command(line: &str, backend: &dyn RigBackend) -> Handled {
    let line = canonical_line(line.trim());
    let line: &str = &line;
    // `b` (send_morse) takes the REST OF THE LINE as text — CW messages contain spaces, so
    // dispatch it before the whitespace tokenizer below would split them.
    if let Some(text) = line.strip_prefix("b ") {
        return Handled::Reply(rprt_ext(backend.send_morse(text.trim())));
    }
    match line {
        "" => Handled::Reply(String::new()),
        "\\dump_state" => Handled::Reply(dump_state(backend)),
        "\\dump_caps" => Handled::Reply(match backend.caps() {
            Some(caps) => crate::baud_ladder::render_caps(&caps),
            None => NOT_IMPLEMENTED.into(),
        }),
        // No VFO mode → the client sends commands without an explicit VFO argument.
        "\\chk_vfo" => Handled::Reply("CHKVFO 0\n".into()),
        // ⚠️ A CONSTANT, not a reading — Nexus has no rig power state to report.
        // [`RigBackend`] has no power-state verb and the CAT layer never asks a radio
        // for one; the broker answers the whole surface from Nexus's own model of the
        // rig (`freq_hz` is the dial SETTING), and it serves on the `cat_broker`
        // setting alone, with no radio attached at all.
        //
        // Deliberately not the `RPRT -11` this module gives every other verb it does
        // not implement. Hamlib queries this inside `rig_open`, so the answer is
        // consumed at the moment the link comes up, and a non-`1` there is its
        // rig-is-off signature — see `tests/fixtures/rigctld/never_answers_ftdx10.log`
        // ("rig_open: Some rigs cannot get_powerstat while off"), captured from a rig
        // that never answered. A client that read `0`/`RPRT -11` as "radio
        // unavailable" would lose CAT entirely, which is far worse than this
        // over-claim. Revisit if Nexus ever learns real rig power (#214's
        // remote/WFVIEW-style control is where that would land).
        "\\get_powerstat" => Handled::Reply("1\n".into()),
        // ⚠️ TWO LINES, and they are what lets a Hamlib client set a mode at all. Hamlib 4.5 and
        // later ask this before every mode set (`rig_set_mode`), and its NET client
        // (`netrigctl_get_lock_mode`, 4.6.5) reads the value line and then a second line, as real
        // rigctld sends them: the value, then `RPRT 0`, the verb having no output flag. The
        // one-line `RPRT -11` every unserved verb gets left that second read waiting out the
        // client's timeout (about 20 s), and the unparsed value then read as locked, so the
        // client returned success without ever sending `M`. Nexus has no lock, so: unlocked.
        //
        // `\set_lock_mode` deliberately stays the unknown verb's `RPRT -11` (not available):
        // Nexus has no lock to set, and accepting one would make this read lie after a `1`. The
        // NET client reads that one line without waiting (and takes it as success).
        "\\get_lock_mode" => Handled::Reply("0\nRPRT 0\n".into()),
        "\\stop_morse" => Handled::Reply(rprt_ext(backend.stop_morse())),
        "\\stop_voice_mem" => Handled::Reply(rprt_ext(backend.stop_voice_mem())),
        "\\get_rig_info" => Handled::Reply(rig_info(backend)),
        // Hamlib 4.6.5 prints this list with its extended flag after it, which is a NUL in the
        // plain protocol (`get_vfo_list` in `rigctl_parse.c`): those are rigctld's bytes.
        "\\get_vfo_list" => Handled::Reply(match backend.vfo_list() {
            Some(vfos) => format!("{}\0\n", word_list(vfos)),
            None => NOT_IMPLEMENTED.into(),
        }),
        "q" | "Q" => Handled::Close,
        _ => {
            let mut p = line.split_whitespace();
            let reply = match p.next() {
                Some("f") => format!("{}\n", backend.freq_hz()),
                // No single-letter form exists for this verb — Hamlib's own NET client
                // sends the spelled `\send_voice_mem <ch>` (netrigctl.c, 4.7.1), so it
                // dispatches here rather than through `canonical_line`. A channel that
                // does not parse is refused, never guessed at.
                Some("\\send_voice_mem") => rprt_ext(
                    p.next()
                        .and_then(|c| c.parse::<u32>().ok())
                        .map_or(Some(false), |ch| backend.send_voice_mem(ch)),
                ),
                // Hamlib sends freq as printf %lf ("F 14074000.000000"), so parse
                // as f64 and round to Hz — a u64 parse rejects every real client.
                Some("F") => rprt_set(
                    p.next()
                        .and_then(|s| s.parse::<f64>().ok())
                        // Reject NaN/±inf and absurd magnitudes: `f.round() as u64`
                        // saturates inf/huge to u64::MAX (a garbage dial with a
                        // false RPRT 0). Cap at 1 THz — far above any ham band.
                        .filter(|f| f.is_finite() && (0.0..=1e12).contains(f))
                        .map(|f| backend.try_set_freq(f.round() as u64))
                        .unwrap_or(Err(SetFault::Refused)),
                ),
                Some("m") => {
                    let (mode, pbw) = backend.mode();
                    format!("{mode}\n{pbw}\n")
                }
                // The list of mode words, where the backend names them; otherwise `M ?` stays the
                // write it always was.
                Some("M") if line == "M ?" && backend.mode_names().is_some() => {
                    format!("{}\nRPRT 0\n", backend.mode_names().unwrap_or_default())
                }
                Some("M") => {
                    let mode = p.next().unwrap_or("");
                    let pbw = p.next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
                    rprt_set(if mode.is_empty() {
                        Err(SetFault::Refused)
                    } else {
                        backend.try_set_mode(mode, pbw)
                    })
                }
                Some("v") => format!("{}\n", backend.vfo()),
                Some("V") if line == "V ?" && backend.settable_vfos().is_some() => {
                    format!(
                        "{}\nRPRT 0\n",
                        word_list(backend.settable_vfos().unwrap_or(&[]))
                    )
                }
                Some("V") => rprt(p.next().map(|v| backend.set_vfo(v)).unwrap_or(false)),
                Some("t") => format!("{}\n", backend.ptt() as u8),
                // RIG_PTT_ON=1, RIG_PTT_ON_MIC=2, RIG_PTT_ON_DATA=3 are all key-down;
                // only 0 (RIG_PTT_OFF) is key-up. WSJT-X with a Rear/Data audio source
                // sends `T 3`, so keying on `s == "1"` would silently never TX.
                Some("T") => match p.next().and_then(|s| s.parse::<i32>().ok()) {
                    Some(v) => rprt_set(backend.try_set_ptt(v != 0)),
                    None => rprt(false),
                },
                Some("s") => match backend.try_split() {
                    Some((on, vfo)) => format!("{}\n{vfo}\n", on as u8),
                    None => NOT_IMPLEMENTED.into(),
                },
                Some("j") => backend
                    .rit_hz()
                    .map_or(NOT_IMPLEMENTED.into(), |hz| format!("{hz}\n")),
                Some("z") => backend
                    .xit_hz()
                    .map_or(NOT_IMPLEMENTED.into(), |hz| format!("{hz}\n")),
                Some("\\get_vfo_info") => match p.next() {
                    Some(vfo) => backend.vfo_info(vfo).map_or(NOT_IMPLEMENTED.into(), |v| {
                        format!(
                            "{}\n{}\n{}\n{}\n{}\n",
                            v.hz, v.mode, v.width, v.split as u8, v.sat_mode as u8
                        )
                    }),
                    None => rprt(false),
                },
                Some("i") => match backend.split_freq_hz() {
                    Some(hz) => format!("{hz}\n"),
                    None => "RPRT -11\n".into(),
                },
                Some("x") => match backend.split_mode() {
                    Some((mode, width)) => format!("{mode}\n{width}\n"),
                    None => "RPRT -11\n".into(),
                },
                // ---- extended verbs (RPRT -11 when the backend doesn't implement them,
                // exactly like the pre-extension broker) ----
                // The levels this backend reads, each followed by a space, then a blank line: the
                // shape rigctld prints its own list in.
                Some("l") if line == "l ?" && !backend.readable_levels().is_empty() => {
                    format!("{}\n\n", word_list(backend.readable_levels()))
                }
                Some("l") => match p.next().and_then(|n| backend.try_level(n)) {
                    Some(Ok(v)) => format!("{v}\n"),
                    Some(Err(fault)) => rprt_set(Err(fault)),
                    None => "RPRT -11\n".into(),
                },
                Some("L") => {
                    // `L Sub AF 0.50` names its receiver first (Hamlib's VFO-mode spelling);
                    // `L AF 0.50` does not, and stays exactly the verb it always was. No level
                    // is called Main or Sub, so the two shapes cannot be confused.
                    let first = p.next().unwrap_or("");
                    let (rx, name) = match receiver_named(first) {
                        Some(rx) => (Some(rx), p.next().unwrap_or("")),
                        None => (None, first),
                    };
                    let value = p.next().unwrap_or("");
                    if name.is_empty() || value.is_empty() {
                        rprt(false)
                    } else {
                        match rx {
                            Some(rx) => rprt_ext(backend.set_receiver_level(rx, name, value)),
                            None => rprt_ext_set(backend.try_set_level(name, value)),
                        }
                    }
                }
                Some("u") => match p.next().and_then(|t| backend.func(t)) {
                    Some(on) => format!("{}\n", on as u8),
                    None => "RPRT -11\n".into(),
                },
                Some("U") => {
                    let token = p.next().unwrap_or("");
                    match (token.is_empty(), p.next()) {
                        (false, Some(v)) => rprt_ext_set(backend.try_set_func(token, v != "0")),
                        _ => rprt(false),
                    }
                }
                Some("S") => {
                    let on = p.next().map(|s| s != "0");
                    let tx_vfo = p.next().unwrap_or("VFOB");
                    match on {
                        Some(on) => rprt_ext_set(backend.try_set_split(on, tx_vfo)),
                        None => rprt(false),
                    }
                }
                Some("I") => rprt_ext_set(
                    p.next()
                        .and_then(|s| s.parse::<f64>().ok())
                        .filter(|f| f.is_finite() && (0.0..=1e12).contains(f))
                        .map_or(Some(Err(SetFault::Refused)), |f| {
                            backend.try_set_split_freq(f.round() as u64)
                        }),
                ),
                Some("X") => {
                    let mode = p.next().unwrap_or("");
                    let pbw = p.next().and_then(|s| s.parse::<i32>().ok()).unwrap_or(0);
                    if mode.is_empty() {
                        rprt(false)
                    } else {
                        rprt_ext_set(backend.try_set_split_mode(mode, pbw))
                    }
                }
                Some("J") => rprt_ext(
                    p.next()
                        .and_then(|s| s.parse::<i32>().ok())
                        .map_or(Some(false), |hz| backend.set_rit(hz)),
                ),
                Some("Z") => rprt_ext(
                    p.next()
                        .and_then(|s| s.parse::<i32>().ok())
                        .map_or(Some(false), |hz| backend.set_xit(hz)),
                ),
                Some("R") => rprt_ext(p.next().map_or(Some(false), |s| backend.set_rptr_shift(s))),
                Some("O") => rprt_ext(
                    p.next()
                        .and_then(|s| s.parse::<f64>().ok())
                        .filter(|f| f.is_finite() && f.abs() <= 1e12)
                        .map_or(Some(false), |f| backend.set_rptr_offset(f.round() as i64)),
                ),
                Some("C") => rprt_ext(
                    p.next()
                        .and_then(|s| s.parse::<u32>().ok())
                        .map_or(Some(false), |t| backend.set_ctcss(t)),
                ),
                // Unknown command → Hamlib's "not implemented".
                _ => "RPRT -11\n".into(),
            };
            Handled::Reply(reply)
        }
    }
}

/// What one request line did ([`handle_line`]).
pub struct LineOutcome {
    /// The bytes to write back, for every command on the line in turn.
    pub reply: String,
    /// The line asked to quit (`q`): write `reply`, then close.
    pub close: bool,
    /// The key state the LAST `T` on the line asked for, for the drop fail-safe.
    pub ptt_set: Option<bool>,
}

/// Handle one request line the way rigctld reads it: each command on it in turn, and each in the
/// extended-response shape when it carries Hamlib's prefix. A line holding one plain command is
/// [`handle_command`] exactly, and so is a line [`split_requests`] cannot read as rigctld would.
pub fn handle_line(line: &str, backend: &dyn RigBackend) -> LineOutcome {
    let Some(requests) = split_requests(line) else {
        let (reply, close) = match handle_command(line, backend) {
            Handled::Reply(r) => (r, false),
            Handled::Close => (String::new(), true),
        };
        return LineOutcome {
            reply,
            close,
            ptt_set: parse_ptt_set(line),
        };
    };
    let mut out = LineOutcome {
        reply: String::new(),
        close: false,
        ptt_set: None,
    };
    for req in &requests {
        let text = req.text();
        // The same canonicaliser and the same dispatcher as a one-command line: a key asked for
        // here goes through the backend's transmit rules exactly as `T 1` alone does.
        if let Some(on) = parse_ptt_set(&text) {
            out.ptt_set = Some(on);
        }
        match handle_command(&text, backend) {
            Handled::Reply(plain) => match req.sep {
                Some(sep) => out.reply.push_str(&extended(req, sep, &plain)),
                None => out.reply.push_str(&plain),
            },
            Handled::Close => {
                out.close = true;
                break;
            }
        }
    }
    out
}

/// One command of a request line, as rigctld reads it ([`split_requests`]).
struct Request<'a> {
    /// The extended-response separator its prefix asked for: `+` is a newline, `;` `|` `,`
    /// themselves. `None` is the plain protocol.
    sep: Option<char>,
    /// Hamlib's long name for the verb ([`RIGCTLD_VERBS`]), which the extended header prints.
    name: &'static str,
    /// The verb as the client wrote it, `f` or `\get_freq`, unprefixed.
    verb: &'a str,
    args: Vec<&'a str>,
}

impl Request<'_> {
    /// The command as [`handle_command`] takes it: the verb and its arguments, one space apart.
    fn text(&self) -> String {
        let mut t = self.verb.to_string();
        for a in &self.args {
            t.push(' ');
            t.push_str(a);
        }
        t
    }
}

/// How many arguments a verb reads, from Hamlib 4.6.5's command table (`test_list[]` in
/// `tests/rigctl_parse.c`): one per input flag that has a label, the first three only, as its
/// reader takes them. `send_morse` and `send_cmd` take the rest of the line.
enum Arity {
    Words(usize),
    RestOfLine,
}

fn arity(name: &str) -> Arity {
    match name {
        "send_morse" | "send_cmd" => Arity::RestOfLine,
        "set_split_freq_mode" | "power2mW" | "mW2power" => Arity::Words(3),
        "set_mode" | "set_split_mode" | "set_split_vfo" | "set_level" | "set_func" | "set_parm"
        | "scan" | "get_channel" | "set_ant" | "send_cmd_rx" | "send_raw" | "set_gpio"
        | "set_conf" => Arity::Words(2),
        "set_freq"
        | "set_split_freq"
        | "set_ts"
        | "vfo_op"
        | "set_trn"
        | "set_rptr_shift"
        | "set_rptr_offs"
        | "set_ctcss_tone"
        | "set_dcs_code"
        | "set_ctcss_sql"
        | "set_dcs_sql"
        | "set_vfo"
        | "set_ptt"
        | "set_mem"
        | "set_channel"
        | "set_bank"
        | "set_rit"
        | "set_xit"
        | "set_powerstat"
        | "send_dtmf"
        | "reset"
        | "send_voice_mem"
        | "set_twiddle"
        | "uplink"
        | "set_cache"
        | "set_vfo_opt"
        | "get_vfo_info"
        | "set_clock"
        | "pause"
        | "password"
        | "get_mode_bandwidths"
        | "set_separator"
        | "set_lock_mode"
        | "client_version"
        | "test"
        | "get_gpio"
        | "get_level"
        | "get_func"
        | "get_parm"
        | "get_ant"
        | "get_conf" => Arity::Words(1),
        _ => Arity::Words(0),
    }
}

/// Read a request line as rigctld does when it holds more than one command, or an
/// extended-response prefix: `None` for every other line, which is answered exactly as it always
/// was ([`handle_command`]).
///
/// rigctld reads a stream, not lines: a one-letter verb is ONE character, a `\long_name` runs to
/// whitespace, each takes as many arguments as its table row says ([`arity`]), and a `+ ; | ,`
/// in front of a verb asks for the extended reply to that verb alone. So `f m` is two commands,
/// `;f;m` two extended ones, `F 14074000 f` a write and a read.
///
/// ⚠️ IT REFUSES MORE THAN RIGCTLD DOES, ON PURPOSE. A one-letter verb must stand alone (`zz` is
/// two `z` to Hamlib, and stays one unknown word here), and anything that is not a verb where a
/// verb must stand sends the whole line back to the old path: `F 14074000 extra` stays the one
/// write it always was, and a browser's or a scanner's line (`Host: …`, `GET / HTTP/1.1`) is
/// still a line in no rigctld vocabulary, counted toward the hang-up as before.
/// `L Main|Sub <level> <value>` is the receiver-named spelling Nexus's own radio loop sends, and
/// reads three arguments. A line that reads as one plain command is also the old path's.
fn split_requests(line: &str) -> Option<Vec<Request<'_>>> {
    let mut out = Vec::new();
    let mut rest = line.trim();
    while !rest.is_empty() {
        let mut sep = None;
        if let Some(c) = rest
            .chars()
            .next()
            .filter(|c| matches!(c, '+' | ';' | '|' | ','))
        {
            sep = Some(if c == '+' { '\n' } else { c });
            rest = &rest[1..];
        }
        let (verb, name) = if let Some(long) = rest.strip_prefix('\\') {
            let end = long.find(char::is_whitespace).unwrap_or(long.len());
            let name = RIGCTLD_VERBS.iter().find(|(_, n)| *n == &long[..end])?.1;
            (&rest[..=end], name)
        } else {
            let c = rest.chars().next()?;
            let name = RIGCTLD_VERBS.iter().find(|(s, _)| *s == Some(c))?.1;
            let after = &rest[c.len_utf8()..];
            // A one-letter verb ends at whitespace, the end, or the next command's prefix.
            if !after.is_empty()
                && !after
                    .starts_with(|c: char| c.is_whitespace() || matches!(c, '+' | ';' | '|' | ','))
            {
                return None;
            }
            (&rest[..c.len_utf8()], name)
        };
        rest = &rest[verb.len()..];
        let mut args = Vec::new();
        match arity(name) {
            Arity::RestOfLine => {
                let a = rest.trim();
                if !a.is_empty() {
                    args.push(a);
                }
                rest = "";
            }
            Arity::Words(n) => {
                let mut n = n;
                while args.len() < n {
                    let r = rest.trim_start();
                    if r.is_empty() {
                        break;
                    }
                    let end = r.find(char::is_whitespace).unwrap_or(r.len());
                    let word = &r[..end];
                    rest = &r[end..];
                    if args.is_empty() && name == "set_level" && receiver_named(word).is_some() {
                        n = 3;
                    }
                    args.push(word);
                    // `M ?`, `l ?`: the list asks for nothing more (rigctld stops reading there).
                    if word == "?" {
                        break;
                    }
                }
            }
        }
        rest = rest.trim_start();
        out.push(Request {
            sep,
            name,
            verb,
            args,
        });
    }
    (out.len() > 1 || out.iter().any(|r| r.sep.is_some())).then_some(out)
}

/// The labels rigctld 4.6.5 prints before each value line of a read in the extended protocol
/// (its command table's output names). A read not listed prints its values bare (`get_level`,
/// `get_func`).
fn ext_labels(name: &str) -> &'static [&'static str] {
    match name {
        "get_freq" => &["Frequency"],
        "get_mode" => &["Mode", "Passband"],
        "get_split_freq" => &["TX Frequency"],
        "get_split_mode" => &["TX Mode", "TX Passband"],
        "get_split_vfo" => &["Split", "TX VFO"],
        "get_vfo" => &["VFO"],
        "get_ptt" => &["PTT"],
        "get_rit" => &["RIT"],
        "get_xit" => &["XIT"],
        "get_dcd" => &["DCD"],
        "get_powerstat" => &["Power Status"],
        "get_vfo_info" => &["Freq", "Mode", "Width", "Split", "SatMode"],
        _ => &[],
    }
}

/// Shape a command's plain reply as rigctld 4.6.5 shapes it under the extended-response prefix:
/// a header naming the command and its arguments, the reply's values (labelled where rigctld
/// labels them) each followed by the separator, and `RPRT` with the outcome on a line of its own.
/// A failure is the header and its `RPRT`. Every special case below is a byte rigctld writes and
/// a client may parse, captured from `rigctld -m 1`.
fn extended(req: &Request<'_>, sep: char, plain: &str) -> String {
    // `\chk_vfo` prints no header and no RPRT, only its labelled value; with a separator other
    // than a newline rigctld ends the line once more. (rigctld also keeps the extended mode on
    // for the NEXT command after it, a quirk not copied: each command here is extended only by
    // its own prefix.)
    if req.name == "chk_vfo" {
        let v = plain.trim().rsplit(' ').next().unwrap_or("0");
        let tail = if sep == '\n' { "" } else { "\n" };
        return format!("ChkVFO: {v}\n{tail}");
    }
    let mut out = format!("{}:", req.name);
    for a in &req.args {
        out.push(' ');
        out.push_str(a);
    }
    out.push(sep);
    let one_line = plain.strip_suffix('\n').filter(|l| !l.contains('\n'));
    if let Some(rprt) = one_line.filter(|l| l.starts_with("RPRT ")) {
        out.push_str(rprt);
        out.push('\n');
        return out;
    }
    let list = req.args.first() == Some(&"?");
    match req.name {
        // `l ?`: the list, the separator, a newline.
        "get_level" if list => {
            out.push_str(plain.strip_suffix("\n\n").unwrap_or(plain));
            out.push(sep);
            out.push('\n');
        }
        // `M ?`, `V ?` and the like: the list and its RPRT, newline-ended as plain.
        _ if list => return out + plain,
        // The value is newline-ended whatever the separator.
        "get_lock_mode" => {
            let v = plain.lines().next().unwrap_or("");
            out.push_str(&format!("Locked: {v}\n"));
        }
        // rigctld prints its extended flag (1) where the plain reply has a NUL.
        "get_vfo_list" => {
            let v = plain.strip_suffix("\0\n").unwrap_or(plain.trim_end());
            out.push_str(&format!("VFOs: {v}\x01\n"));
        }
        // Blocks: the plain reply whole.
        "get_rig_info" | "dump_state" | "dump_caps" => out.push_str(plain),
        name => {
            let labels = ext_labels(name);
            for (i, v) in plain.split_terminator('\n').enumerate() {
                if let Some(label) = labels.get(i) {
                    out.push_str(label);
                    out.push_str(": ");
                }
                out.push_str(v);
                out.push(sep);
            }
        }
    }
    out.push_str("RPRT 0\n");
    out
}

/// A float level as rigctld prints one (`%g`: six significant digits, trailing zeros dropped,
/// exponent form outside 1e-4..1e6), or `None` for a value that is no number.
pub fn hamlib_float(v: f64) -> Option<String> {
    if !v.is_finite() {
        return None;
    }
    if v == 0.0 {
        return Some("0".into());
    }
    let trim = |t: &str| -> String {
        if t.contains('.') {
            t.trim_end_matches('0').trim_end_matches('.').to_string()
        } else {
            t.to_string()
        }
    };
    // Rounded to six significant digits first, so the exponent is the one `%g` decides on.
    let sci = format!("{v:.5e}");
    let (mant, exp) = sci.split_once('e')?;
    let exp: i32 = exp.parse().ok()?;
    Some(if !(-4..6).contains(&exp) {
        let sign = if exp < 0 { '-' } else { '+' };
        format!("{}e{sign}{:02}", trim(mant), exp.abs())
    } else {
        trim(&format!("{v:.*}", (5 - exp) as usize))
    })
}

/// Hamlib's list shape: each word followed by a space.
fn word_list(words: &[&str]) -> String {
    words.iter().map(|w| format!("{w} ")).collect()
}

/// `\get_rig_info`, laid out as Hamlib 4.6.5's `rig_get_rig_info` lays it out, then the blank line
/// rigctld ends it with. VFO A is required; a VFO B the backend cannot describe is Hamlib's own
/// "nothing known" (`Freq=0 Mode=None Width=0`). The radio is named as `\dump_state` names it
/// (model 2, Hamlib's NET rigctl), and the program as Hamlib names a client that has not said who
/// it is. The last line is the CRC-32 of the ones above it.
///
/// The RX/TX flags: simplex, VFO A does both; under split, VFO A receives and VFO B transmits. A
/// backend names its VFOs relative to `v` (VFO A, the receiver), a reversed split included, so
/// VFO B's row is always the transmit frequency.
fn rig_info(backend: &dyn RigBackend) -> String {
    let Some(a) = backend.vfo_info("VFOA") else {
        return NOT_IMPLEMENTED.into();
    };
    let (b_hz, b_mode, b_width) = match backend.vfo_info("VFOB") {
        Some(b) => (b.hz, b.mode, b.width),
        None => (0, String::new(), 0),
    };
    let named = |m: &str| {
        if m.is_empty() {
            "None".to_string()
        } else {
            m.to_string()
        }
    };
    let body = format!(
        "VFO=VFOA Freq={} Mode={} Width={} RX=1 TX={}\n\
         VFO=VFOB Freq={b_hz} Mode={} Width={b_width} RX=0 TX={}\n\
         Split={} SatMode={}\nRig=NET rigctl\nApp=Hamlib\nVersion=20241103 1.1.0\nModel=2\n",
        a.hz,
        named(&a.mode),
        a.width,
        (!a.split) as u8,
        named(&b_mode),
        a.split as u8,
        a.split as u8,
        a.sat_mode as u8,
    );
    format!("{body}CRC=0x{:08x}\n\n", crc32(body.as_bytes()))
}

/// CRC-32 (the zlib/IEEE polynomial), the checksum Hamlib puts on `\get_rig_info`'s last line.
fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = !0u32;
    for &b in bytes {
        crc ^= u32::from(b);
        for _ in 0..8 {
            crc = if crc & 1 == 1 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    !crc
}

/// Detect a rigctld PTT-set request — `T <n>` in either spelling, via THE canonicaliser
/// ([`canonical_line`], same one the dispatcher uses, so the two can never again disagree
/// about whether a line keyed the rig) — and return the requested key state (`n != 0` is
/// key-down; only 0 is key-up), so a connection can fail-safe unkey on drop. `None` = not
/// a PTT-set line.
fn parse_ptt_set(line: &str) -> Option<bool> {
    let line = canonical_line(line.trim());
    let mut t = line.split_whitespace();
    match t.next() {
        Some("T") => t.next().and_then(|s| s.parse::<i32>().ok()).map(|v| v != 0),
        _ => None,
    }
}

/// What [`read_capped_line`] found.
enum CappedLine {
    /// One request line, its trailing newline (and a preceding `\r`) stripped, within the cap.
    Line(String),
    /// The line reached [`MAX_LINE_BYTES`] with no newline: no rigctld client sends one, so the
    /// caller drops the connection rather than buffer the rest.
    TooLong,
    /// End of stream, a read error, or bytes that were not UTF-8 — the caller ends the loop,
    /// exactly as it did when it read through [`std::io::BufRead::lines`] (whose iterator stops on
    /// the first of each).
    Done,
}

/// Read one request line from `reader`, holding at most `cap` bytes of it in memory.
///
/// The broker read every line through [`std::io::BufRead::lines`], which grows one allocation to
/// the next `\n` with no bound — so a client that sends a line and no newline makes a single
/// connection buffer without limit. This reads a line's worth and no further: `take(cap + 1)`
/// yields the first `\n` within the cap (the line, newline stripped as `lines` strips it), or one
/// byte past the cap with no newline — proof the line is too long, and the most it ever holds.
/// A line body of exactly `cap` bytes is still a line; `cap + 1` with no newline is not.
fn read_capped_line<R: BufRead>(reader: &mut R, cap: usize) -> CappedLine {
    let mut buf: Vec<u8> = Vec::new();
    // A reborrow so `take` limits THIS read without consuming the caller's reader.
    let mut limited = std::io::Read::take(&mut *reader, cap as u64 + 1);
    match limited.read_until(b'\n', &mut buf) {
        Ok(0) => CappedLine::Done,
        Ok(_) => {
            if buf.last() != Some(&b'\n') && buf.len() > cap {
                return CappedLine::TooLong;
            }
            if buf.last() == Some(&b'\n') {
                buf.pop();
                if buf.last() == Some(&b'\r') {
                    buf.pop();
                }
            }
            match String::from_utf8(buf) {
                Ok(line) => CappedLine::Line(line),
                Err(_) => CappedLine::Done,
            }
        }
        Err(_) => CappedLine::Done,
    }
}

/// Serve one client connection until EOF or `q`. Each line is one request.
pub fn serve_connection(stream: TcpStream, backend: Arc<dyn RigBackend>) {
    let mut writer = match stream.try_clone() {
        Ok(w) => w,
        Err(_) => return,
    };
    let peer = stream
        .peer_addr()
        .map(|a| a.to_string())
        .unwrap_or_else(|_| "?".into());
    backend.client_event(&peer, true);
    let mut reader = BufReader::new(stream);
    // Track this connection's PTT so a dropped/EOF'd broker client (WSJT-X or N1MM
    // crashing / closing mid-transmit) can't leave the rig keyed forever — the
    // original code only ever unkeyed on an explicit `T 0`.
    let mut asserted_ptt = false;
    // See `looks_like_http` and MAX_CONSECUTIVE_UNKNOWN: a peer that is not speaking this
    // protocol must be hung up on, not patiently answered line after line while its payload
    // walks past the parser.
    let mut unknown_run: u32 = 0;
    loop {
        let line = match read_capped_line(&mut reader, MAX_LINE_BYTES) {
            CappedLine::Line(line) => line,
            CappedLine::TooLong => {
                crate::civ::diag::note(
                    "rigctld_server: a request line past the length cap — dropping the connection (not a rig client)",
                );
                break;
            }
            CappedLine::Done => break,
        };
        if looks_like_http(&line) {
            crate::civ::diag::note(
                "rigctld_server: HTTP request line on the broker port — dropping (a web page, not a rig client)",
            );
            break;
        }
        let outcome = handle_line(&line, backend.as_ref());
        if let Some(v) = outcome.ptt_set {
            asserted_ptt = v;
        }
        let r = outcome.reply;
        // Count only a line that is not rigctld protocol at all (`looks_like_rigctld`), which is
        // answered NOT-IMPLEMENTED. A rigctld verb answered NOT-IMPLEMENTED is a real client
        // asking for something its radio does not have, and a command that ran and failed
        // (`RPRT -1`) is a real client having a bad day — a rig that refused, a busy port. Neither
        // may ever cost it the connection.
        if r == NOT_IMPLEMENTED && !looks_like_rigctld(&line) {
            unknown_run += 1;
            if unknown_run >= MAX_CONSECUTIVE_UNKNOWN {
                crate::civ::diag::note(
                    "rigctld_server: too many unrecognized lines in a row — dropping the connection",
                );
                break;
            }
        } else {
            unknown_run = 0;
        }
        if !r.is_empty() && writer.write_all(r.as_bytes()).is_err() {
            break;
        }
        if outcome.close {
            break;
        }
    }
    // Connection ended with PTT still asserted by this client → fail-safe unkey.
    // `set_ptt(false)` (broker_ptt(false)) is always honored and idempotent, so
    // this is safe even if Nexus itself is not transmitting.
    // ...UNLESS Nexus itself is transmitting: its own Rig is a client of this broker, and a
    // transient reconnect of that connection must not unkey the active over. Nexus's own TX
    // safety (idle self-heal + daemon-Drop key-up) still recovers a genuinely stuck rig once
    // Nexus stops wanting TX. This is the native-CI-V PTT-flicker fix.
    // On the CI-V daemon the connection's key claim ends with this thread either way; Nexus's
    // own key is held off Sub windows by its Rig's claim (`TxGate::RIG_KEY`), which a reconnect
    // keeps. ⚠️ Residual: the skip applies to ANY client that drops keyed while Nexus means to
    // transmit, so if another program is keyed then while Nexus's Rig is not (a tune, a manual
    // PTT), its claim ends here with no unkey sent, and a Sub window could open over its carrier.
    if asserted_ptt {
        if backend.owner_transmitting() {
            crate::civ::diag::note(
                "rigctld_server: client disconnected with PTT asserted, but Nexus is transmitting → fail-safe SKIPPED (flicker fix)",
            );
        } else {
            crate::civ::diag::note(
                "rigctld_server: a PTT-asserting client disconnected, Nexus not transmitting → fail-safe unkey",
            );
            backend.set_ptt(false);
        }
    }
    backend.client_event(&peer, false);
}

/// Run the broker accept loop, a thread per client. Blocks; spawn it on its own
/// thread. Backed by `backend` (shared with Nexus's rig).
pub fn serve(listener: TcpListener, backend: Arc<dyn RigBackend>) {
    for stream in listener.incoming().flatten() {
        // WinSock accept() inherits the listener's non-blocking mode (Linux doesn't).
        // serve_connection needs blocking reads — force it, in case a caller ever
        // hands us a non-blocking listener (the CivDaemon broker bug, generalized).
        let _ = stream.set_nonblocking(false);
        let b = Arc::clone(&backend);
        std::thread::spawn(move || serve_connection(stream, b));
    }
}

/// Like [`serve`], but returns (releasing the port) once `shutdown` is set — so the CAT
/// broker can be turned on/off or re-pointed at a new port WITHOUT restarting Nexus.
/// Accept is polled non-blocking ~5×/s so the flag is honored promptly.
pub fn serve_until(
    listener: TcpListener,
    backend: Arc<dyn RigBackend>,
    shutdown: Arc<std::sync::atomic::AtomicBool>,
) {
    use std::sync::atomic::Ordering;
    let _ = listener.set_nonblocking(true);
    while !shutdown.load(Ordering::Relaxed) {
        match listener.accept() {
            Ok((stream, _)) => {
                let _ = stream.set_nonblocking(false); // per-client blocking reads
                let b = Arc::clone(&backend);
                std::thread::spawn(move || serve_connection(stream, b));
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(std::time::Duration::from_millis(200));
            }
            Err(_) => break,
        }
    }
    // `listener` drops here → the port is released for a rebind.
}

/// What answered when we asked a TCP port whether it is a rigctld.
///
/// The distinction this type exists to make cost an operator a working station: "something is
/// listening" is NOT "a rigctld is listening". An SDR console's raw CAT server is also
/// something listening, and connecting to it as if it spoke rigctld produces a rig that never
/// answers and a message that blames the radio.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PortReply {
    /// Nothing there, or nothing said: connect refused, or connected and the port stayed
    /// quiet for the whole budget. A rigctld that is merely slow lands here too — which is
    /// the safe side, because it only costs a spawn attempt (at a NET rigctl Network Address on
    /// this computer, a wait for the next ask).
    Silent,
    /// A rigctld-protocol server (Hamlib's, or another Nexus's broker). Safe to share.
    Rigctld,
    /// Something answered, in some other protocol. Carries the first line it sent, trimmed
    /// and capped — evidence to quote back to the operator, never to act on silently.
    NotRigctld(String),
}

/// How much of a foreign greeting we keep. Thetis's is ~75 bytes; this is room for a long
/// fork banner without letting a chatty server write our error message for us.
const REPLY_SNIPPET_MAX: usize = 200;

/// Judge the bytes a probed port sent back. Pure, so it can be tested against real captures
/// instead of against a socket.
///
/// **Accept only what a rigctld actually says.** Hamlib 4.7.1 answers `\chk_vfo` with the bare
/// `vfo_opt` flag — `"0\n"` (or `"1\n"` under `-o`), printed by `rigctl_parse.c` with the
/// `RPRT` trailer suppressed. Nexus's own broker (and older Hamlib, per its man page) answers
/// `"CHKVFO 0\n"`, and wfview's rigctld (its `src/rigctld.cpp`, 2.23) `"ChkVFO: 0\n"`, also
/// with no `RPRT`: the labelled form is read in any case, with or without the colon. `RPRT <n>`
/// is accepted as well: nothing but a rigctld-protocol server emits it, and it means the port
/// understood the command even if it refused it.
///
/// **The bias is deliberate.** A false negative costs one spawn attempt. A false positive is
/// the bug this replaces: a silent connection to the wrong kind of server. So anything we do
/// not recognise is [`PortReply::NotRigctld`], not a guess.
pub fn classify_probe_reply(bytes: &[u8]) -> PortReply {
    let text = String::from_utf8_lossy(bytes);
    // One line is the whole of a rigctld reply. A `;`-framed CAT greeting has no newline at
    // all, so this takes the lot — which is what we want to quote.
    let first = text
        .lines()
        .next()
        .unwrap_or("")
        .trim_end_matches('\r')
        .trim();
    if first.is_empty() {
        return PortReply::Silent;
    }
    if matches!(first, "0" | "1") || is_chk_vfo_answer(first) || first.starts_with("RPRT ") {
        return PortReply::Rigctld;
    }
    let mut snippet: String = first.chars().take(REPLY_SNIPPET_MAX).collect();
    if snippet.chars().count() < first.chars().count() {
        snippet.push('…');
    }
    PortReply::NotRigctld(snippet)
}

/// `\chk_vfo`'s labelled answer: `CHKVFO`, then a colon or a space or both, then the flag, `0` or
/// `1` — `CHKVFO 0` from Nexus's broker, `ChkVFO: 0` from wfview.
fn is_chk_vfo_answer(line: &str) -> bool {
    let Some((label, flag)) = line.split_once(|c: char| c == ':' || c.is_ascii_whitespace()) else {
        return false;
    };
    label.eq_ignore_ascii_case("chkvfo") && matches!(flag.trim_start_matches(':').trim(), "0" | "1")
}

/// Ask `addr` whether it is a rigctld we can share, and REPORT WHAT ANSWERED.
///
/// Sends `\chk_vfo` and reads one line back inside `timeout`. Two servers are being told
/// apart here, and both talk on connect-or-command: a rigctld says nothing until asked and
/// then answers one line; an SDR console's CAT server (Thetis, and PowerSDR forks) greets
/// immediately and then ignores anything without a `;`. Writing the question first and
/// reading once serves both — the greeting is already in the socket by then.
///
/// The read budget is `timeout` in total, not per read, so the worst case is unchanged from
/// the single-read version this replaces (connect + one timeout).
/// Ask `addr` whether it is a rigctld we can share, and REPORT WHAT ANSWERED.
///
/// Sends `\chk_vfo` and reads one line back inside `timeout`. Two servers are being told
/// apart here, and both talk on connect-or-command: a rigctld says nothing until asked and
/// then answers one line; an SDR console's CAT server (Thetis, and PowerSDR forks) greets
/// immediately and then ignores anything without a `;`. Writing the question first and
/// reading once serves both — the greeting is already in the socket by then.
///
/// The read budget is `timeout` in total, not per read, so the worst case is unchanged from
/// the single-read version this replaces (connect + one timeout).
/// Ask the rigctld on `addr` WHICH RIG MODEL it is serving, via `\dump_state`.
///
/// WHY THIS EXISTS. [`probe_cat_port`] establishes that *a rigctld* is listening, and the
/// coexist branch then connects through it. What it could never establish is which RADIO that
/// daemon drives — the monitor path's comment says exactly this, and refuses to coexist at all
/// for that reason, calling it "the dual-radio crossed-CAT bug". The active radio coexists
/// anyway, so it inherited the bug.
///
/// Demonstrated on a two-radio macOS station, 2026-08-17: a stray rigctld left by a previous run
/// held the FTX-1's port, Nexus adopted it, took its dial (145.000, a Hamlib dummy) as the rig's,
/// and left the real radio's serial port untouched. The pill looked fine.
///
/// The premise was simply out of date: `\dump_state`'s SECOND line is the served model. A Hamlib
/// dummy answers `1`, an FT-710 answers `1049`. That is enough to refuse a daemon that is driving
/// something other than the rig this profile describes.
///
/// `None` means "could not establish" — not "mismatch". A daemon that does not answer, answers
/// The model line of a `\dump_state` reply: line 1 is the protocol version, line 2 the model.
///
/// Split out so the parse is testable without a socket — and because the shape is the sort of
/// thing that changes between Hamlib versions, so it must fail to `None` rather than guess.
pub fn parse_dump_state_model(bytes: &[u8]) -> Option<u32> {
    let text = String::from_utf8_lossy(bytes);
    // (Under the extended-response prefix the reply opens with its own name, `dump_state:`.)
    let mut lines = text
        .lines()
        .filter(|l| !l.trim().is_empty() && !l.trim_end().ends_with(':'));
    let _protocol = lines.next()?;
    lines.next()?.trim().parse::<u32>().ok()
}

/// something unparseable, or speaks a protocol variant we do not recognise must NOT be treated as
/// foreign: refusing on absent evidence would break the sharing setups this branch exists for.
pub fn served_rig_model(addr: &str, timeout: std::time::Duration) -> Option<u32> {
    use std::io::{Read, Write};
    use std::net::ToSocketAddrs;
    let sa = addr.to_socket_addrs().ok()?.next()?;
    let mut stream = TcpStream::connect_timeout(&sa, timeout).ok()?;
    stream.set_write_timeout(Some(timeout)).ok()?;
    stream.write_all(b"\\dump_state\n").ok()?;
    let deadline = std::time::Instant::now() + timeout;
    let mut buf: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 512];
    // Two lines is all we need (protocol version, then the model), but they can arrive in one
    // packet or several; stop as soon as a second newline is in hand.
    while buf.len() < 2048 && buf.iter().filter(|b| **b == b'\n').count() < 2 {
        let left = deadline.saturating_duration_since(std::time::Instant::now());
        if left < std::time::Duration::from_millis(1)
            || stream.set_read_timeout(Some(left)).is_err()
        {
            break;
        }
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
        }
    }
    parse_dump_state_model(&buf)
}

/// Why the rigctld at `addr`, which says it serves Hamlib model `served`, is not this radio's
/// (model `want`); `None` when it may be. A daemon that answers with Hamlib's own
/// NET/dummy/software class is a RELAY, not a radio: `rigctld -m 2 -r otherhost:4532` chains to a
/// rig whose real model it never reports, and a test harness or a broker answers the same way. Its
/// model is therefore not evidence about the rig at the far end, and "cannot tell" is the only
/// honest reading.
pub(crate) fn wrong_radio_words(served: u32, want: u32, addr: &str) -> Option<String> {
    if served <= 4 || crate::rigmodels::is_software_cat_profile(served) || served == want {
        return None;
    }
    let port = addr.rsplit(':').next().unwrap_or_default();
    Some(format!(
        "The rigctld on :{port} is serving Hamlib model {served}, but this radio is model {want}. \
         Nexus did not connect to it — it would have been commanding a different rig. Stop that \
         daemon, or give this radio its own rigctld port in Settings ▸ Other programs."
    ))
}

pub fn probe_cat_port(addr: &str, timeout: std::time::Duration) -> PortReply {
    use std::io::Read;
    // `timeout` is the WHOLE probe's budget: the name lookup, the connect, the question and its
    // answer. Each step gets only what is left, so a host that takes the connect and never answers
    // (or a name that takes long to resolve) costs the caller `timeout`, never a multiple of it.
    let deadline = std::time::Instant::now() + timeout;
    let left = || deadline.saturating_duration_since(std::time::Instant::now());
    let Some(sa) = resolve_within(addr, timeout) else {
        return PortReply::Silent;
    };
    if left().is_zero() {
        return PortReply::Silent;
    }
    let Ok(mut stream) = TcpStream::connect_timeout(&sa, left()) else {
        return PortReply::Silent;
    };
    if left() < std::time::Duration::from_millis(1) {
        return PortReply::Silent;
    }
    let _ = stream.set_write_timeout(Some(left()));
    if stream.write_all(b"\\chk_vfo\n").is_err() {
        return PortReply::Silent;
    }
    let mut buf: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 256];
    while buf.len() < REPLY_SNIPPET_MAX * 2 {
        let left = deadline.saturating_duration_since(std::time::Instant::now());
        // Below a millisecond the timeval rounds to zero, which the OS reads as "block
        // forever" — never hand that to the socket.
        if left < std::time::Duration::from_millis(1)
            || stream.set_read_timeout(Some(left)).is_err()
        {
            break;
        }
        match stream.read(&mut chunk) {
            Ok(0) => break,  // peer closed
            Err(_) => break, // timed out / reset
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
        }
        if buf.contains(&b'\n') {
            break; // a rigctld's answer is one line, and it has arrived
        }
    }
    classify_probe_reply(&buf)
}

/// The first address `addr` names, found within `budget`. A literal `ip:port` needs no lookup. A
/// host name is looked up on a thread of its own, since the system resolver takes no timeout, and
/// one that has not answered within `budget` is `None`, as a name that resolves to nothing is (the
/// lookup is left to finish on its own).
fn resolve_within(addr: &str, budget: std::time::Duration) -> Option<std::net::SocketAddr> {
    use std::net::ToSocketAddrs;
    if let Ok(sa) = addr.trim().parse::<std::net::SocketAddr>() {
        return Some(sa);
    }
    let (tx, rx) = std::sync::mpsc::channel();
    let name = addr.to_string();
    std::thread::Builder::new()
        .name("probe-resolve".into())
        .spawn(move || {
            let first = name.to_socket_addrs().ok().and_then(|mut a| a.next());
            let _ = tx.send(first);
        })
        .ok()?;
    rx.recv_timeout(budget).ok().flatten()
}

/// Probe whether a rigctld (or compatible broker — maybe another Nexus) is already
/// listening on `addr`, so we can connect THROUGH it instead of fighting for the
/// serial port. Short timeout; never blocks startup long.
///
/// The boolean form, for callers that only branch. Callers that must EXPLAIN a failure want
/// [`probe_cat_port`] — the bytes are the evidence.
pub fn probe_rigctld(addr: &str, timeout: std::time::Duration) -> bool {
    matches!(probe_cat_port(addr, timeout), PortReply::Rigctld)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::Mutex;

    /// The two ends of a loopback connection: the client's, and the one a server accepts. The port is
    /// one the system picked, and another test may still be dialling whoever held it before, so the
    /// first caller is not always ours: anyone else is turned away.
    pub(crate) fn loopback_pair() -> (TcpStream, TcpStream) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let ours = client.local_addr().unwrap();
        loop {
            let (served, from) = listener.accept().unwrap();
            if from == ours {
                return (client, served);
            }
        }
    }

    pub(crate) struct MockRig {
        pub(crate) freq: Mutex<u64>,
        pub(crate) ptt: Mutex<bool>,
        pub(crate) mode: Mutex<(String, u32)>,
    }
    impl Default for MockRig {
        fn default() -> Self {
            MockRig {
                freq: Mutex::new(14_074_000),
                ptt: Mutex::new(false),
                mode: Mutex::new(("USB".into(), 2700)),
            }
        }
    }
    impl RigBackend for MockRig {
        fn freq_hz(&self) -> u64 {
            *self.freq.lock().unwrap()
        }
        fn mode(&self) -> (String, u32) {
            self.mode.lock().unwrap().clone()
        }
        fn ptt(&self) -> bool {
            *self.ptt.lock().unwrap()
        }
        fn set_freq(&self, hz: u64) -> bool {
            *self.freq.lock().unwrap() = hz;
            true
        }
        fn set_mode(&self, mode: &str, pbw: u32) -> bool {
            *self.mode.lock().unwrap() = (mode.to_string(), pbw);
            true
        }
        fn set_ptt(&self, on: bool) -> bool {
            *self.ptt.lock().unwrap() = on;
            true
        }
    }

    fn reply(line: &str, b: &dyn RigBackend) -> String {
        match handle_command(line, b) {
            Handled::Reply(r) => r,
            Handled::Close => "\0CLOSE".into(),
        }
    }

    /// The split reads a backend does not implement answer `RPRT -11`, as every verb it lacks
    /// does, in both spellings; `s` names the backend's own VFO unless it says otherwise.
    #[test]
    fn split_reads_a_backend_lacks_are_not_implemented() {
        let b = MockRig::default();
        for verb in ["i", "x", "\\get_split_freq", "\\get_split_mode"] {
            assert_eq!(reply(verb, &b), "RPRT -11\n", "{verb}");
        }
        assert_eq!(reply("s", &b), "0\nVFOA\n");
    }

    /// #53 conformance: real rigctld accepts every verb in BOTH spellings — the short letter
    /// and the `\long_name` — and real clients mix them freely (VarAC sends long forms).
    /// The broker only knew the letters, so `\get_freq` answered RPRT -11: to the client,
    /// a rig that refuses to say its frequency. Worse, `parse_ptt_set` recognised
    /// `\set_ptt` while the dispatcher did not — the connection recorded a key-down that
    /// was never keyed, and the disconnect fail-safe then "un-keyed" a transmission that
    /// never happened (it fails SAFE, but it acts on a fiction). One canonicaliser, used
    /// by both, is the root fix.
    #[test]
    fn long_form_verbs_answer_exactly_like_their_short_letters() {
        let b = MockRig::default();
        assert_eq!(reply("\\get_freq", &b), "14074000\n");
        assert_eq!(reply("\\set_freq 7035000", &b), "RPRT 0\n");
        assert_eq!(*b.freq.lock().unwrap(), 7_035_000);
        assert_eq!(reply("\\get_mode", &b), "USB\n2700\n");
        assert_eq!(reply("\\set_mode FT8 3000", &b), "RPRT 0\n");
        assert_eq!(reply("\\get_ptt", &b), "0\n");
        assert_eq!(reply("\\set_ptt 1", &b), "RPRT 0\n");
        assert!(
            *b.ptt.lock().unwrap(),
            "\\set_ptt must actually key the backend"
        );
        assert_eq!(reply("\\set_ptt 0", &b), "RPRT 0\n");
        assert_eq!(reply("\\get_vfo", &b), "VFOA\n");
        assert_eq!(reply("\\get_split_vfo", &b), "0\nVFOA\n");
        // Hamlib's own long spellings for the extended verbs map too — unimplemented on this
        // mock, so they answer RPRT -11 exactly like their letters (NOT like unknown verbs
        // answering from half a parse).
        assert_eq!(reply("\\set_level RFPOWER 0.5", &b), "RPRT -11\n");
        assert_eq!(reply("\\get_level RFPOWER", &b), "RPRT -11\n");
        // An unknown long verb is still unknown.
        assert_eq!(reply("\\warble", &b), "RPRT -11\n");
    }

    /// Hamlib 4.5 and later ask `\get_lock_mode` before every mode set, and its NET client
    /// (`netrigctl_get_lock_mode`) reads TWO lines: the value, then rigctld's `RPRT 0`. A
    /// one-line `RPRT -11` left it waiting out its timeout for the second line (about 20 s), and
    /// the unparsed value then read as "locked", so the mode was never sent. Real rigctld
    /// answers `0\nRPRT 0\n` while unlocked; Nexus has no lock to report, so that is the answer.
    /// `\set_lock_mode` is refused as not available, one line, which the NET client reads
    /// without waiting, and it changes nothing: the next read still says unlocked.
    #[test]
    fn hamlibs_lock_mode_probe_reads_unlocked_and_a_lock_request_changes_nothing() {
        let b = MockRig::default();
        assert_eq!(reply("\\get_lock_mode", &b), "0\nRPRT 0\n");
        for req in ["\\set_lock_mode 1", "\\set_lock_mode 0"] {
            assert_eq!(reply(req, &b), "RPRT -11\n", "{req}");
            assert_eq!(reply("\\get_lock_mode", &b), "0\nRPRT 0\n", "after {req}");
        }
        assert_eq!(*b.freq.lock().unwrap(), 14_074_000);
        assert_eq!(*b.mode.lock().unwrap(), ("USB".to_string(), 2700));
        assert!(!*b.ptt.lock().unwrap());
        // Unknown verbs, and Hamlib verbs the broker does not serve, answer as before.
        assert_eq!(reply("\\warble", &b), "RPRT -11\n");
        assert_eq!(reply("\\get_vfo_info VFOA", &b), "RPRT -11\n");
    }

    /// `M` answers a backend that cannot tell a refusal from a silence exactly as it always has:
    /// `set_mode`'s `true` is `RPRT 0` and its `false` `RPRT -1` (the CAT broker that WSJT-X talks
    /// to is such a backend). A backend that can tell answers a silence `RPRT -5`, and a mode-less
    /// `M` is refused without asking the backend at all.
    #[test]
    fn a_mode_write_is_rprt_minus_5_only_from_a_backend_that_heard_nothing() {
        struct Plain(bool, Mutex<u32>);
        impl RigBackend for Plain {
            fn freq_hz(&self) -> u64 {
                0
            }
            fn mode(&self) -> (String, u32) {
                ("USB".into(), 0)
            }
            fn ptt(&self) -> bool {
                false
            }
            fn set_freq(&self, _: u64) -> bool {
                true
            }
            fn set_mode(&self, _: &str, _: u32) -> bool {
                *self.1.lock().unwrap() += 1;
                self.0
            }
            fn set_ptt(&self, _: bool) -> bool {
                true
            }
        }
        struct Telling(Result<(), SetFault>);
        impl RigBackend for Telling {
            fn freq_hz(&self) -> u64 {
                0
            }
            fn mode(&self) -> (String, u32) {
                ("USB".into(), 0)
            }
            fn ptt(&self) -> bool {
                false
            }
            fn set_freq(&self, _: u64) -> bool {
                true
            }
            fn set_mode(&self, _: &str, _: u32) -> bool {
                self.0.is_ok()
            }
            fn try_set_mode(&self, _: &str, _: u32) -> Result<(), SetFault> {
                self.0
            }
            fn set_ptt(&self, _: bool) -> bool {
                true
            }
        }
        let took = Plain(true, Mutex::new(0));
        let refused = Plain(false, Mutex::new(0));
        assert_eq!(
            (
                reply("M PKTUSB 3000", &took),
                reply("M PKTUSB 3000", &refused),
                reply("M", &took),
                *took.1.lock().unwrap(),
                [Ok(()), Err(SetFault::Refused), Err(SetFault::NoAnswer)]
                    .map(|r| reply("M PKTUSB -1", &Telling(r))),
            ),
            (
                "RPRT 0\n".to_string(),
                "RPRT -1\n".to_string(),
                "RPRT -1\n".to_string(),
                1,
                ["RPRT 0\n", "RPRT -1\n", "RPRT -5\n"].map(String::from),
            )
        );
    }

    /// The extended writes a radio can be silent to, a level (`L`), a function (`U`) and the split
    /// verbs (`S`, `I`, `X`), answer as `M` does: `RPRT 0` for a write that took, `RPRT -1` for a
    /// refusal, `RPRT -11` for a verb the backend lacks, and `RPRT -5` for a silence, which only a
    /// backend that can tell reports. The silence was `RPRT -1`.
    #[test]
    fn an_extended_write_is_rprt_minus_5_only_from_a_backend_that_heard_nothing() {
        struct Telling(Option<Result<(), SetFault>>);
        impl RigBackend for Telling {
            fn freq_hz(&self) -> u64 {
                0
            }
            fn mode(&self) -> (String, u32) {
                ("USB".into(), 0)
            }
            fn ptt(&self) -> bool {
                false
            }
            fn set_freq(&self, _: u64) -> bool {
                true
            }
            fn set_mode(&self, _: &str, _: u32) -> bool {
                true
            }
            fn set_ptt(&self, _: bool) -> bool {
                true
            }
            fn set_level(&self, _: &str, _: &str) -> Option<bool> {
                self.0.map(|r| r.is_ok())
            }
            fn try_set_level(&self, _: &str, _: &str) -> Option<Result<(), SetFault>> {
                self.0
            }
            fn set_func(&self, _: &str, _: bool) -> Option<bool> {
                self.0.map(|r| r.is_ok())
            }
            fn try_set_func(&self, _: &str, _: bool) -> Option<Result<(), SetFault>> {
                self.0
            }
            fn set_split(&self, _: bool, _: &str) -> Option<bool> {
                self.0.map(|r| r.is_ok())
            }
            fn try_set_split(&self, _: bool, _: &str) -> Option<Result<(), SetFault>> {
                self.0
            }
            fn set_split_freq(&self, _: u64) -> Option<bool> {
                self.0.map(|r| r.is_ok())
            }
            fn try_set_split_freq(&self, _: u64) -> Option<Result<(), SetFault>> {
                self.0
            }
            fn set_split_mode(&self, _: &str, _: i32) -> Option<bool> {
                self.0.map(|r| r.is_ok())
            }
            fn try_set_split_mode(&self, _: &str, _: i32) -> Option<Result<(), SetFault>> {
                self.0
            }
        }
        let answers = |r: Option<Result<(), SetFault>>| {
            [
                "L RFPOWER 0.5",
                "U NB 1",
                "S 1 VFOB",
                "I 14076000",
                "X USB 2400",
            ]
            .map(|line| reply(line, &Telling(r)))
        };
        assert_eq!(
            [
                Some(Ok(())),
                Some(Err(SetFault::Refused)),
                Some(Err(SetFault::NoAnswer)),
                None
            ]
            .map(answers),
            ["RPRT 0\n", "RPRT -1\n", "RPRT -5\n", "RPRT -11\n"].map(|a| [a; 5].map(String::from))
        );
    }

    /// The morse long form takes the rest of the line as text, exactly like `b`.
    #[test]
    fn long_form_send_morse_keeps_its_spaces() {
        struct MorseRig(Mutex<String>);
        impl RigBackend for MorseRig {
            fn freq_hz(&self) -> u64 {
                0
            }
            fn mode(&self) -> (String, u32) {
                ("USB".into(), 2700)
            }
            fn ptt(&self) -> bool {
                false
            }
            fn set_freq(&self, _: u64) -> bool {
                true
            }
            fn set_mode(&self, _: &str, _: u32) -> bool {
                true
            }
            fn set_ptt(&self, _: bool) -> bool {
                true
            }
            fn send_morse(&self, text: &str) -> Option<bool> {
                *self.0.lock().unwrap() = text.to_string();
                Some(true)
            }
        }
        let b = MorseRig(Mutex::new(String::new()));
        assert_eq!(reply("\\send_morse CQ CQ DE KD9TAW", &b), "RPRT 0\n");
        assert_eq!(*b.0.lock().unwrap(), "CQ CQ DE KD9TAW");
    }

    #[test]
    fn protocol_get_set_commands() {
        let b = MockRig::default();
        assert_eq!(reply("f", &b), "14074000\n");
        assert_eq!(reply("F 7035000", &b), "RPRT 0\n");
        assert_eq!(*b.freq.lock().unwrap(), 7_035_000);
        assert_eq!(reply("f", &b), "7035000\n");
        assert_eq!(reply("m", &b), "USB\n2700\n");
        assert_eq!(reply("M FT8 3000", &b), "RPRT 0\n");
        assert_eq!(reply("m", &b), "FT8\n3000\n");
        assert_eq!(reply("t", &b), "0\n");
        assert_eq!(reply("T 1", &b), "RPRT 0\n");
        assert_eq!(reply("t", &b), "1\n");
        assert_eq!(reply("v", &b), "VFOA\n");
        // Malformed set → error; unknown command → not-implemented. (`Z` became the real
        // XIT verb with the extended-verb dispatch, so use a genuinely unknown letter.)
        assert_eq!(reply("F notanumber", &b), "RPRT -1\n");
        assert_eq!(reply("G", &b), "RPRT -11\n");
        assert!(matches!(handle_command("q", &b), Handled::Close));
    }

    #[test]
    fn set_freq_accepts_hamlib_float_wire_form() {
        // Hamlib's netrigctl sends freq as printf %lf, e.g. `F 14074000.000000`.
        // A u64 parse rejected this and every real client's band change failed.
        let b = MockRig::default();
        assert_eq!(reply("F 14074000.000000", &b), "RPRT 0\n");
        assert_eq!(*b.freq.lock().unwrap(), 14_074_000);
        // Fractional Hz rounds to nearest.
        assert_eq!(reply("F 7035000.6", &b), "RPRT 0\n");
        assert_eq!(*b.freq.lock().unwrap(), 7_035_001);
        // Integer form (loggers that send it) and negatives/garbage still handled.
        assert_eq!(reply("F 21074000", &b), "RPRT 0\n");
        assert_eq!(*b.freq.lock().unwrap(), 21_074_000);
        assert_eq!(reply("F -1", &b), "RPRT -1\n");
        assert_eq!(reply("F notanumber", &b), "RPRT -1\n");
        // inf / NaN / absurd magnitudes must be rejected, not saturate the cast
        // to u64::MAX and set a garbage dial with a false RPRT 0.
        let last = *b.freq.lock().unwrap();
        assert_eq!(reply("F inf", &b), "RPRT -1\n");
        assert_eq!(reply("F 1e30", &b), "RPRT -1\n");
        assert_eq!(reply("F NaN", &b), "RPRT -1\n");
        assert_eq!(
            *b.freq.lock().unwrap(),
            last,
            "a rejected F must not move the dial"
        );
    }

    #[test]
    fn ptt_set_parser_tracks_key_state_for_failsafe_unkey() {
        // Any non-zero key-down state is "asserted" (matches the T handler); 0 is up.
        assert_eq!(parse_ptt_set("T 1"), Some(true));
        assert_eq!(parse_ptt_set("T 3"), Some(true)); // ON_DATA (WSJT-X rear audio)
        assert_eq!(parse_ptt_set("T 0"), Some(false));
        assert_eq!(parse_ptt_set("\\set_ptt 1"), Some(true)); // long form
        assert_eq!(parse_ptt_set("F 14074000"), None); // unrelated command
        assert_eq!(parse_ptt_set("T"), None); // malformed → don't change state
    }

    #[test]
    fn set_ptt_keys_on_any_nonzero_state() {
        // RIG_PTT_ON_MIC(2)/RIG_PTT_ON_DATA(3) are key-down; WSJT-X with a Rear/Data
        // audio source sends `T 3`. Keying only on "1" left the rig un-keyed on TX.
        let b = MockRig::default();
        assert_eq!(reply("T 3", &b), "RPRT 0\n");
        assert!(*b.ptt.lock().unwrap(), "T 3 (ON_DATA) must key the rig");
        assert_eq!(reply("T 0", &b), "RPRT 0\n");
        assert!(!*b.ptt.lock().unwrap(), "T 0 (OFF) must un-key");
        assert_eq!(reply("T 2", &b), "RPRT 0\n");
        assert!(*b.ptt.lock().unwrap(), "T 2 (ON_MIC) must key the rig");
        assert_eq!(reply("T 1", &b), "RPRT 0\n");
        assert!(*b.ptt.lock().unwrap(), "T 1 (ON) must key the rig");
        // Malformed PTT arg → error, no key change.
        assert_eq!(reply("T x", &b), "RPRT -1\n");
    }

    #[test]
    fn disconnect_failsafe_respects_owner_transmitting() {
        // A client that keyed (T 1) then dropped its connection: the fail-safe unkeys ONLY when
        // Nexus itself is NOT transmitting. When Nexus IS on the air (its own Rig reconnecting),
        // the fail-safe must stand down — else it steals the over (the IC-9700 CI-V flicker).
        use std::io::Write;
        struct TxRig {
            ptt: Mutex<bool>,
            owner_tx: bool,
        }
        impl RigBackend for TxRig {
            fn freq_hz(&self) -> u64 {
                0
            }
            fn mode(&self) -> (String, u32) {
                ("USB".into(), 0)
            }
            fn ptt(&self) -> bool {
                *self.ptt.lock().unwrap()
            }
            fn set_freq(&self, _: u64) -> bool {
                true
            }
            fn set_mode(&self, _: &str, _: u32) -> bool {
                true
            }
            fn set_ptt(&self, on: bool) -> bool {
                *self.ptt.lock().unwrap() = on;
                true
            }
            fn owner_transmitting(&self) -> bool {
                self.owner_tx
            }
        }
        // (owner_transmitting, keyed-after-the-client-drops)
        for (owner_tx, keyed_after) in [(false, false), (true, true)] {
            let backend: Arc<dyn RigBackend> = Arc::new(TxRig {
                ptt: Mutex::new(false),
                owner_tx,
            });
            let (mut client, stream) = loopback_pair();
            let b = backend.clone();
            let server = std::thread::spawn(move || {
                serve_connection(stream, b);
            });
            client.write_all(b"T 1\n").unwrap();
            client.flush().unwrap();
            drop(client); // client vanished mid-key (crash / reconnect)
            server.join().unwrap(); // runs the fail-safe path to completion
            assert_eq!(
                backend.ptt(),
                keyed_after,
                "owner_transmitting={owner_tx}: rig should be {}keyed after the client drops",
                if keyed_after { "" } else { "un" }
            );
        }
    }

    /// The connection-log hook: one connected + one disconnected event per client, with the
    /// peer, so the operator can SEE their logger attach to the share address (#53).
    #[test]
    fn a_client_lifetime_is_two_logged_events() {
        use std::io::Write;
        struct EventRig(Mutex<Vec<(String, bool)>>);
        impl RigBackend for EventRig {
            fn freq_hz(&self) -> u64 {
                0
            }
            fn mode(&self) -> (String, u32) {
                ("USB".into(), 2700)
            }
            fn ptt(&self) -> bool {
                false
            }
            fn set_freq(&self, _: u64) -> bool {
                true
            }
            fn set_mode(&self, _: &str, _: u32) -> bool {
                true
            }
            fn set_ptt(&self, _: bool) -> bool {
                true
            }
            fn client_event(&self, peer: &str, connected: bool) {
                self.0.lock().unwrap().push((peer.to_string(), connected));
            }
        }
        let backend = Arc::new(EventRig(Mutex::new(Vec::new())));
        let (mut client, stream) = loopback_pair();
        let b: Arc<dyn RigBackend> = backend.clone();
        let server = std::thread::spawn(move || {
            serve_connection(stream, b);
        });
        client.write_all(b"f\nq\n").unwrap();
        client.flush().unwrap();
        server.join().unwrap();
        let events = backend.0.lock().unwrap().clone();
        assert_eq!(events.len(), 2, "one connect + one disconnect: {events:?}");
        assert!(events[0].1 && !events[1].1, "connected then disconnected");
        assert_eq!(events[0].0, events[1].0, "same peer on both events");
        assert!(
            events[0].0.starts_with("127.0.0.1:"),
            "the peer address is real: {}",
            events[0].0
        );
    }

    /// The other half of the canonicaliser fix, at the CONNECTION level: a long-form key
    /// really keys, so the drop fail-safe acts on a key-down that actually happened. Before,
    /// `\set_ptt 1` answered RPRT -11 (never keyed) while still setting `asserted_ptt`.
    #[test]
    fn a_long_form_key_is_real_so_the_drop_failsafe_unkeys_it() {
        use std::io::Write;
        let backend: Arc<dyn RigBackend> = Arc::new(MockRig::default());
        let (mut client, stream) = loopback_pair();
        let b = backend.clone();
        let server = std::thread::spawn(move || {
            serve_connection(stream, b);
        });
        client.write_all(b"\\set_ptt 1\n").unwrap();
        client.flush().unwrap();
        // Wait for the key to land before dropping, else the drop can race the write.
        for _ in 0..200 {
            if backend.ptt() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        assert!(backend.ptt(), "the long-form key must reach the backend");
        drop(client);
        server.join().unwrap();
        assert!(
            !backend.ptt(),
            "fail-safe unkeys the drop-while-keyed client"
        );
    }

    /// ⭐ NEXUS'S OWN RADIO LOOP IS NEVER HUNG UP ON FOR ASKING WHAT ITS RADIO CANNOT TELL IT.
    ///
    /// On a TCI radio the loop's level poll asks `l NOTCHF`, `l SQL` and `l PREAMP`, levels the SDR
    /// program does not report, and each is answered `RPRT -11`. The server counted every
    /// `RPRT -11` toward its hang-up, so it dropped the loop's own connection on about every poll
    /// and the `Rig` reconnected. These are those three reads, through the loop's own client and
    /// its own calls, against a backend with no levels, and then the dial: one connection
    /// throughout.
    #[test]
    fn the_loops_own_unanswered_level_reads_keep_its_connection() {
        struct Counted {
            base: MockRig,
            connects: Mutex<u32>,
        }
        impl RigBackend for Counted {
            fn freq_hz(&self) -> u64 {
                self.base.freq_hz()
            }
            fn mode(&self) -> (String, u32) {
                self.base.mode()
            }
            fn ptt(&self) -> bool {
                self.base.ptt()
            }
            fn set_freq(&self, hz: u64) -> bool {
                self.base.set_freq(hz)
            }
            fn set_mode(&self, m: &str, p: u32) -> bool {
                self.base.set_mode(m, p)
            }
            fn set_ptt(&self, on: bool) -> bool {
                self.base.set_ptt(on)
            }
            fn client_event(&self, _peer: &str, connected: bool) {
                if connected {
                    *self.connects.lock().unwrap() += 1;
                }
            }
        }
        let backend = Arc::new(Counted {
            base: MockRig::default(),
            connects: Mutex::new(0),
        });
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        let b: Arc<dyn RigBackend> = backend.clone();
        std::thread::spawn(move || serve(listener, b));

        let mut rig = crate::rig::Rig::rigctld(&addr);
        assert_eq!(rig.read_meter_f32("NOTCHF"), None, "no notch on this radio");
        assert!(rig.read_level("SQL").is_err(), "no squelch on this radio");
        assert_eq!(rig.read_preamp_db(), None, "no preamp on this radio");
        assert_eq!(rig.read_freq().unwrap(), 14_074_000);
        assert_eq!(
            *backend.connects.lock().unwrap(),
            1,
            "the server hung up on the loop for asking, and the loop had to reconnect"
        );
    }

    /// The rule on the wire: a rigctld verb never counts toward the hang-up, whatever it is
    /// answered and however many come in a row. Each line below is a verb in Hamlib's rigctld table
    /// that this backend cannot answer (`RPRT -11`): levels and a function it does not have, their
    /// long forms, the extended-response prefixes, and verbs this server never implemented at all.
    /// Then the dial, on the same connection.
    #[test]
    fn rigctld_verbs_answered_not_implemented_never_cost_the_connection() {
        let backend: Arc<dyn RigBackend> = Arc::new(MockRig::default());
        let (mut c, stream) = loopback_pair();
        std::thread::spawn(move || {
            serve_connection(stream, backend);
        });
        c.set_read_timeout(Some(std::time::Duration::from_secs(2)))
            .unwrap();
        let mut rd = BufReader::new(c.try_clone().unwrap());
        // The extended-response prefixes are answered in rigctld's extended shape: the header,
        // then the same `RPRT -11`.
        for (line, want) in [
            ("l NOTCHF", NOT_IMPLEMENTED),
            ("l SQL", NOT_IMPLEMENTED),
            ("l PREAMP", NOT_IMPLEMENTED),
            ("u NB", NOT_IMPLEMENTED),
            ("\\get_level NOTCHF", NOT_IMPLEMENTED),
            ("+l SQL", "get_level: SQL\nRPRT -11\n"),
            (";\\get_func NB", "get_func: NB;RPRT -11\n"),
            ("|u NB", "get_func: NB|RPRT -11\n"),
            (",\\dump_caps", "dump_caps:,RPRT -11\n"),
            ("\\dump_caps", NOT_IMPLEMENTED),
            ("G UP", NOT_IMPLEMENTED),
            ("\\get_rig_info", NOT_IMPLEMENTED),
            ("\\send_voice_mem 1", NOT_IMPLEMENTED),
            ("b", NOT_IMPLEMENTED),
            ("w FA;", NOT_IMPLEMENTED),
        ] {
            c.write_all(format!("{line}\n").as_bytes()).unwrap();
            let mut reply = String::new();
            while !reply.contains("RPRT ") {
                rd.read_line(&mut reply).unwrap();
            }
            assert_eq!(reply, want, "{line:?}");
        }
        c.write_all(b"f\n").unwrap();
        let mut reply = String::new();
        rd.read_line(&mut reply).unwrap();
        assert_eq!(
            reply, "14074000\n",
            "the connection is still up and answering"
        );
    }

    /// #53's mechanism, demonstrated and then pinned out of our broker.
    ///
    /// rogerloxton's VarAC log shows `Convert.ToInt64("14105000\n14105000\n")`: his read
    /// TIMED OUT behind the shared Hamlib daemon's serial round-trip, he re-asked, the late
    /// reply arrived alongside the second, and VarAC — which never drains — stayed one reply
    /// behind forever. FIRST a fake slow server reproduces those exact bytes (the positive
    /// control: the diagnosis, made mechanical); THEN the same impatient client against OUR
    /// broker gets clean one-reply-per-read framing, because the broker answers from cached
    /// state in microseconds — there is no stall to time out on.
    #[test]
    fn a_timed_out_reask_doubles_replies_on_a_slow_server_but_not_on_the_broker() {
        use std::io::{Read, Write};
        use std::net::{TcpListener, TcpStream};
        use std::time::Duration;

        // -- the impatient, never-draining client (VarAC-shaped) --------------------------
        // ask `f`; read once with a short timeout; on timeout ask again; then read once.
        fn varac_shaped_read(addr: std::net::SocketAddr, patience: Duration) -> String {
            let mut c = TcpStream::connect(addr).unwrap();
            c.set_read_timeout(Some(patience)).unwrap();
            c.write_all(b"f\n").unwrap();
            let mut buf = [0u8; 256];
            let n = match c.read(&mut buf) {
                Ok(n) => n,
                Err(_) => {
                    // timed out → re-ask, then read whatever has arrived by now
                    c.write_all(b"f\n").unwrap();
                    c.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                    std::thread::sleep(Duration::from_millis(300)); // let BOTH replies land
                    c.read(&mut buf).unwrap_or(0)
                }
            };
            String::from_utf8_lossy(&buf[..n]).into_owned()
        }

        // -- control: a rigctld whose serial round-trip outlives the client's patience ----
        let slow = TcpListener::bind("127.0.0.1:0").unwrap();
        let slow_addr = slow.local_addr().unwrap();
        std::thread::spawn(move || {
            let (stream, _) = slow.accept().unwrap();
            let mut w = stream.try_clone().unwrap();
            let r = std::io::BufReader::new(stream);
            for line in r.lines() {
                let Ok(line) = line else { break };
                if line.trim() == "f" {
                    std::thread::sleep(Duration::from_millis(150)); // the serial stall
                    let _ = w.write_all(b"14105000\n");
                }
            }
        });
        let doubled = varac_shaped_read(slow_addr, Duration::from_millis(30));
        assert_eq!(
            doubled, "14105000\n14105000\n",
            "control: the slow-daemon path must reproduce the exact bytes from the issue's log"
        );

        // -- our broker under the same client: no stall, so the timeout never fires -------
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let backend: Arc<dyn RigBackend> = Arc::new(MockRig::default());
        std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            serve_connection(stream, backend);
        });
        let clean = varac_shaped_read(addr, Duration::from_millis(1000));
        assert_eq!(
            clean, "14074000\n",
            "the broker answers within the client's patience — one ask, one reply"
        );
    }

    #[test]
    fn extended_verbs_default_to_not_implemented() {
        // A backend that only fills in the CORE set (like the live CAT broker) must behave
        // byte-identically to the pre-extension broker: every extended verb → RPRT -11.
        let b = MockRig::default();
        for cmd in [
            "l STRENGTH",
            "L RFPOWER 0.5",
            "u RIT",
            "U RIT 1",
            "b CQ CQ DE W9XYZ",
            "\\stop_morse",
            "S 1 VFOB",
            "I 14076000",
            "J -50",
            "Z 100",
            "R +",
            "O 600000",
            "C 1000",
        ] {
            assert_eq!(reply(cmd, &b), "RPRT -11\n", "default for {cmd:?}");
        }
        // Malformed args on extended verbs → RPRT -1 (error), not -11.
        assert_eq!(reply("J notanumber", &b), "RPRT -1\n");
        assert_eq!(reply("L RFPOWER", &b), "RPRT -1\n");
    }

    /// A backend implementing the extended verbs (like the native CI-V daemon).
    struct ExtRig {
        base: MockRig,
        morse: Mutex<Vec<String>>,
        voice: Mutex<Vec<u32>>,
        rit: Mutex<i32>,
    }
    impl RigBackend for ExtRig {
        fn freq_hz(&self) -> u64 {
            self.base.freq_hz()
        }
        fn mode(&self) -> (String, u32) {
            self.base.mode()
        }
        fn ptt(&self) -> bool {
            self.base.ptt()
        }
        fn set_freq(&self, hz: u64) -> bool {
            self.base.set_freq(hz)
        }
        fn set_mode(&self, m: &str, p: u32) -> bool {
            self.base.set_mode(m, p)
        }
        fn set_ptt(&self, on: bool) -> bool {
            self.base.set_ptt(on)
        }
        fn level(&self, name: &str) -> Option<String> {
            match name {
                "STRENGTH" => Some("-12".to_string()),
                "RFPOWER" => Some("0.50".to_string()),
                _ => None,
            }
        }
        fn set_level(&self, name: &str, _v: &str) -> Option<bool> {
            Some(name == "RFPOWER" || name == "KEYSPD")
        }
        fn func(&self, token: &str) -> Option<bool> {
            (token == "RIT").then_some(true)
        }
        fn send_morse(&self, text: &str) -> Option<bool> {
            self.morse.lock().unwrap().push(text.to_string());
            Some(true)
        }
        fn stop_morse(&self) -> Option<bool> {
            Some(true)
        }
        fn send_voice_mem(&self, ch: u32) -> Option<bool> {
            self.voice.lock().unwrap().push(ch);
            Some(true)
        }
        fn stop_voice_mem(&self) -> Option<bool> {
            Some(true)
        }
        fn set_rit(&self, hz: i32) -> Option<bool> {
            *self.rit.lock().unwrap() = hz;
            Some(true)
        }
    }

    /// The FT-991A DVS ask (2026-09-01): a script plays a voice memory through the broker
    /// with Hamlib's own NET wire form — netrigctl sends exactly `\send_voice_mem <ch>`
    /// (rigs/dummy/netrigctl.c, 4.7.1), and `\stop_voice_mem` exists for the abort even
    /// though 4.7.1's NET client never sends it (a raw script can). A backend that does not
    /// implement them answers `RPRT -11`, the same not-implemented contract as every other
    /// extended verb — which is byte-identically what the pre-verb broker said, so an old
    /// client sees no change. A malformed channel is a refusal, not a crash and not a relay.
    #[test]
    fn voice_memory_verbs_relay_with_hamlibs_own_wire_form() {
        let b = ExtRig {
            base: MockRig::default(),
            morse: Mutex::new(Vec::new()),
            voice: Mutex::new(Vec::new()),
            rit: Mutex::new(0),
        };
        assert_eq!(reply("\\send_voice_mem 2", &b), "RPRT 0\n");
        assert_eq!(*b.voice.lock().unwrap(), vec![2]);
        assert_eq!(reply("\\stop_voice_mem", &b), "RPRT 0\n");
        // Malformed or missing channel: refused, never relayed as a guess.
        assert_eq!(reply("\\send_voice_mem x", &b), "RPRT -1\n");
        assert_eq!(reply("\\send_voice_mem", &b), "RPRT -1\n");
        assert_eq!(
            b.voice.lock().unwrap().len(),
            1,
            "the refusals relayed nothing"
        );
        // The default backend keeps the pre-verb bytes: not implemented.
        let plain = MockRig::default();
        assert_eq!(reply("\\send_voice_mem 1", &plain), "RPRT -11\n");
        assert_eq!(reply("\\stop_voice_mem", &plain), "RPRT -11\n");
    }

    #[test]
    fn extended_verbs_dispatch_to_an_implementing_backend() {
        let b = ExtRig {
            base: MockRig::default(),
            morse: Mutex::new(Vec::new()),
            voice: Mutex::new(Vec::new()),
            rit: Mutex::new(0),
        };
        // Levels: `l` replies the value line; `L` acks.
        assert_eq!(reply("l STRENGTH", &b), "-12\n");
        assert_eq!(reply("l RFPOWER", &b), "0.50\n");
        assert_eq!(reply("l NOSUCH", &b), "RPRT -11\n");
        assert_eq!(reply("L RFPOWER 0.5", &b), "RPRT 0\n");
        // Funcs.
        assert_eq!(reply("u RIT", &b), "1\n");
        assert_eq!(reply("u NOSUCH", &b), "RPRT -11\n");
        // Morse keeps its spaces (the whole rest of the line is the message).
        assert_eq!(reply("b CQ CQ DE W9XYZ K", &b), "RPRT 0\n");
        assert_eq!(b.morse.lock().unwrap()[0], "CQ CQ DE W9XYZ K");
        assert_eq!(reply("\\stop_morse", &b), "RPRT 0\n");
        // RIT (negative offsets parse).
        assert_eq!(reply("J -120", &b), "RPRT 0\n");
        assert_eq!(*b.rit.lock().unwrap(), -120);
    }

    /// ⭐ A LEVEL CAN NAME ITS RECEIVER — `L Sub AF 0.50`, Hamlib's own VFO-mode spelling (the
    /// receiver's name before the level's). It is the one door a Sub control has into a backend,
    /// and the unqualified `L AF 0.50` is untouched: it still reaches `set_level`, byte for byte
    /// the verb every client has always sent.
    #[test]
    fn a_level_can_name_its_receiver_and_the_unqualified_verb_is_unchanged() {
        type Seen = Vec<(Option<crate::dualrx::ReceiverId>, String, String)>;
        struct RxRig {
            base: MockRig,
            seen: Mutex<Seen>,
        }
        impl RigBackend for RxRig {
            fn freq_hz(&self) -> u64 {
                self.base.freq_hz()
            }
            fn mode(&self) -> (String, u32) {
                self.base.mode()
            }
            fn ptt(&self) -> bool {
                self.base.ptt()
            }
            fn set_freq(&self, hz: u64) -> bool {
                self.base.set_freq(hz)
            }
            fn set_mode(&self, m: &str, p: u32) -> bool {
                self.base.set_mode(m, p)
            }
            fn set_ptt(&self, on: bool) -> bool {
                self.base.set_ptt(on)
            }
            fn set_level(&self, name: &str, value: &str) -> Option<bool> {
                self.seen
                    .lock()
                    .unwrap()
                    .push((None, name.into(), value.into()));
                Some(true)
            }
            fn set_receiver_level(
                &self,
                rx: crate::dualrx::ReceiverId,
                name: &str,
                value: &str,
            ) -> Option<bool> {
                self.seen
                    .lock()
                    .unwrap()
                    .push((Some(rx), name.into(), value.into()));
                Some(true)
            }
        }
        use crate::dualrx::ReceiverId::{Main, Sub};
        let b = RxRig {
            base: MockRig::default(),
            seen: Mutex::new(Vec::new()),
        };
        assert_eq!(reply("L Sub AF 0.50", &b), "RPRT 0\n");
        assert_eq!(reply("L AF 0.25", &b), "RPRT 0\n");
        assert_eq!(reply("L Main RF 0.75", &b), "RPRT 0\n");
        assert_eq!(
            reply("L sub SQL 0.10", &b),
            "RPRT 0\n",
            "Hamlib's names, any case"
        );
        assert_eq!(
            *b.seen.lock().unwrap(),
            vec![
                (Some(Sub), "AF".to_string(), "0.50".to_string()),
                (None, "AF".to_string(), "0.25".to_string()),
                (Some(Main), "RF".to_string(), "0.75".to_string()),
                (Some(Sub), "SQL".to_string(), "0.10".to_string()),
            ],
            "the receiver reaches the backend with the level, and the plain verb stays plain"
        );
        // A receiver with no level or no value is malformed: refused, nothing relayed.
        assert_eq!(reply("L Sub AF", &b), "RPRT -1\n");
        assert_eq!(reply("L Sub", &b), "RPRT -1\n");
        assert_eq!(
            b.seen.lock().unwrap().len(),
            4,
            "the refusals relayed nothing"
        );

        // A backend with no Sub to name answers exactly what a missing verb always has, and
        // Main-by-name is the unqualified verb.
        let plain = ExtRig {
            base: MockRig::default(),
            morse: Mutex::new(Vec::new()),
            voice: Mutex::new(Vec::new()),
            rit: Mutex::new(0),
        };
        assert_eq!(reply("L Sub RFPOWER 0.5", &plain), "RPRT -11\n");
        assert_eq!(reply("L Main RFPOWER 0.5", &plain), "RPRT 0\n");
        assert_eq!(reply("L Main NOSUCH 0.5", &plain), "RPRT -1\n");
    }

    #[test]
    fn dump_state_and_chk_vfo_shape() {
        let b = MockRig::default();
        assert_eq!(reply("\\chk_vfo", &b), "CHKVFO 0\n");
        let ds = reply("\\dump_state", &b);
        let lines: Vec<&str> = ds.lines().collect();
        assert_eq!(lines[0], "0", "protocol version 0 (skips proto-1 trailer)");
        assert_eq!(lines[2], "1", "ITU region");
        // Range rows are 7 fields; terminators are all-zero.
        assert!(lines.contains(&"0 0 0 0 0 0 0"), "range terminator present");
        assert!(lines.contains(&"0 0"), "ts/filter terminator present");
        // Every line parses as the expected token shape (no stray text).
        assert!(lines[3].split_whitespace().count() == 7);
    }

    /// ⭐ THE STEP LISTS REACH A CLIENT. A rig's attenuator pads and preamps are per-rig
    /// facts, and `\dump_state` is the one machine-readable place a client can learn them
    /// without commanding the radio and seeing what happens. The broker declared neither —
    /// both lines were a hard `0` — so a native-CI-V operator's client had no way to know
    /// the radio even had a pad.
    ///
    /// The round trip is against [`crate::rig::parse_dump_state_db_lists`], and that is the
    /// point rather than a shortcut: that parser is itself pinned to REAL `\dump_state`
    /// replies captured from Hamlib's own `rigctld` (`tests/fixtures/dump_state_ic*.txt`),
    /// so agreeing with it is agreeing with Hamlib's format — not with our own opinion of it.
    /// `\dump_caps` is the one verb a backend may AUTHOR its capabilities through. A backend that
    /// does not answers exactly what every backend answered before the verb existed — the same
    /// bytes — and one that does is read back by the radio loop's own reader as exactly what it
    /// authored.
    #[test]
    fn dump_caps_is_not_implemented_unless_the_backend_authors_its_caps() {
        assert_eq!(reply("\\dump_caps", &MockRig::default()), NOT_IMPLEMENTED);
        struct Authored;
        impl RigBackend for Authored {
            fn freq_hz(&self) -> u64 {
                7_074_000
            }
            fn mode(&self) -> (String, u32) {
                ("PKTUSB".into(), 3000)
            }
            fn ptt(&self) -> bool {
                false
            }
            fn set_freq(&self, _hz: u64) -> bool {
                true
            }
            fn set_mode(&self, _m: &str, _p: u32) -> bool {
                true
            }
            fn set_ptt(&self, _on: bool) -> bool {
                true
            }
            fn caps(&self) -> Option<crate::baud_ladder::RigCaps> {
                Some(crate::baud_ladder::RigCaps {
                    rfpower_floor_milli: Some(0),
                    vfo_read_native: true,
                    ..Default::default()
                })
            }
        }
        let caps = crate::baud_ladder::parse_caps(&reply("\\dump_caps", &Authored));
        assert_eq!(caps.rfpower_floor_milli, Some(0));
        assert!(caps.vfo_read_native);
    }

    #[test]
    fn dump_state_declares_the_backends_attenuator_and_preamp_steps() {
        struct Stepped;
        impl RigBackend for Stepped {
            fn freq_hz(&self) -> u64 {
                14_074_000
            }
            fn mode(&self) -> (String, u32) {
                ("USB".into(), 2400)
            }
            fn ptt(&self) -> bool {
                false
            }
            fn set_freq(&self, _hz: u64) -> bool {
                true
            }
            fn set_mode(&self, _m: &str, _p: u32) -> bool {
                true
            }
            fn set_ptt(&self, _on: bool) -> bool {
                true
            }
            // The IC-7610's real lists — two steps and three, so neither can stand in for
            // the other and a transposition is visible.
            fn preamp_steps_db(&self) -> Vec<u8> {
                vec![12, 20]
            }
            fn attenuator_steps_db(&self) -> Vec<u8> {
                vec![6, 12, 18]
            }
        }

        let ds = reply("\\dump_state", &Stepped);
        let parsed = crate::rig::parse_dump_state_db_lists(&ds)
            .expect("our own dump_state must parse as a dump_state");
        assert_eq!(parsed.preamp_db, vec![12, 20]);
        assert_eq!(parsed.attenuator_db, vec![6, 12, 18]);

        // POSITION, asserted directly as well as through the parser: the two lists are
        // adjacent, preamp first, and they sit between `announces` and the six has_* masks.
        // Every one of those neighbours currently reads "0" or "0x0", so a one-line slip
        // produces a dump that still LOOKS well formed.
        let lines: Vec<&str> = ds.lines().collect();
        let pre = lines
            .iter()
            .position(|l| l.trim() == "12 20")
            .expect("the preamp list is in the dump");
        assert_eq!(
            lines[pre + 1].trim(),
            "6 12 18",
            "attenuator follows preamp"
        );
        assert_eq!(lines[pre - 1].trim(), "0", "announces precedes it");
        assert!(
            lines[pre + 2].starts_with("0x"),
            "the has_get_func mask follows the attenuator, got {:?}",
            lines[pre + 2]
        );

        // ⭐ THE REGRESSION GUARD. A backend that declares NEITHER must emit the dump it
        // always emitted, unchanged — this reply is what a NET-rigctl client (WSJT-X) reads
        // to decide the rig is usable at all, and it is the one part of this module with no
        // local test rig to validate it against.
        assert_eq!(
            reply("\\dump_state", &MockRig::default()),
            DUMP_STATE,
            "a backend with no steps must not perturb the shipped dump"
        );
    }

    #[test]
    fn broker_serves_a_localhost_client_end_to_end() {
        let backend: Arc<dyn RigBackend> = Arc::new(MockRig::default());
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let b = Arc::clone(&backend);
        std::thread::spawn(move || serve(listener, b));

        let mut client = TcpStream::connect(addr).unwrap();
        client
            .set_read_timeout(Some(std::time::Duration::from_secs(2)))
            .unwrap();
        let mut rd = BufReader::new(client.try_clone().unwrap());

        let mut line = String::new();
        client.write_all(b"f\n").unwrap();
        rd.read_line(&mut line).unwrap();
        assert_eq!(line, "14074000\n");

        // A logger sets the dial through the broker → Nexus's backend updates.
        client.write_all(b"F 21074000\n").unwrap();
        line.clear();
        rd.read_line(&mut line).unwrap();
        assert_eq!(line, "RPRT 0\n");
        assert_eq!(backend.freq_hz(), 21_074_000);

        // And it reads back the new frequency.
        client.write_all(b"f\n").unwrap();
        line.clear();
        rd.read_line(&mut line).unwrap();
        assert_eq!(line, "21074000\n");
    }

    #[test]
    fn serve_until_serves_then_stops_and_frees_the_port_on_shutdown() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let backend: Arc<dyn RigBackend> = Arc::new(MockRig::default());
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let shutdown = Arc::new(AtomicBool::new(false));
        let sd = shutdown.clone();
        let (done_tx, done_rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            serve_until(listener, backend, sd);
            let _ = done_tx.send(()); // signals the accept loop returned
        });

        // It's live: a client can query freq through it.
        let mut client = TcpStream::connect(("127.0.0.1", port)).unwrap();
        client
            .set_read_timeout(Some(std::time::Duration::from_secs(2)))
            .unwrap();
        let mut rd = BufReader::new(client.try_clone().unwrap());
        client.write_all(b"f\n").unwrap();
        let mut line = String::new();
        rd.read_line(&mut line).unwrap();
        assert_eq!(line, "14074000\n");

        // Flip shutdown → the loop exits (hot-disable, no restart) and the port frees.
        shutdown.store(true, Ordering::Relaxed);
        assert!(
            done_rx
                .recv_timeout(std::time::Duration::from_secs(2))
                .is_ok(),
            "serve_until returns once shutdown is set"
        );
        // Released means a rebind succeeds, though not always at the first attempt. A process
        // another test spawns while the listener is open holds a copy of its descriptor from
        // fork until exec, and the socket stays bound until that copy goes: a child that execs
        // late reproduces "the port is released for a rebind" with `serve_until` correct. A
        // listener that is never let go still fails here. (Nothing else can be handed the port
        // meanwhile: `client` is still connected, and a port with a live connection on it is
        // never given out to a `:0` bind.)
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            match TcpListener::bind(("127.0.0.1", port)) {
                Ok(_) => break,
                Err(e)
                    if e.kind() == std::io::ErrorKind::AddrInUse
                        && std::time::Instant::now() < deadline =>
                {
                    std::thread::sleep(std::time::Duration::from_millis(50));
                }
                Err(e) => panic!("the port is released for a rebind: {e}"),
            }
        }
    }

    /// The probe's budget is its whole time: a port that takes the connect and never answers is
    /// Silent once the budget is spent, never after a connect timeout and a read timeout on top.
    #[test]
    fn a_probe_ends_within_its_whole_budget() {
        let quiet = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = quiet.local_addr().unwrap().to_string();
        for at in [addr.clone(), addr.replace("127.0.0.1", "localhost")] {
            let started = std::time::Instant::now();
            let reply = probe_cat_port(&at, std::time::Duration::from_millis(300));
            let took = started.elapsed();
            assert_eq!(reply, PortReply::Silent, "{at}");
            assert!(
                took < std::time::Duration::from_millis(450),
                "{at}: took {took:?} on a 300 ms budget"
            );
        }
    }

    #[test]
    fn probe_detects_a_running_broker_and_absence() {
        // A bound broker is detected (connect-through path); a dead port is not.
        let backend: Arc<dyn RigBackend> = Arc::new(MockRig::default());
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let b = Arc::clone(&backend);
        std::thread::spawn(move || serve(listener, b));
        let to = std::time::Duration::from_millis(500);
        assert!(
            probe_rigctld(&addr.to_string(), to),
            "running broker detected"
        );
        // An unused high port: nothing there.
        assert!(
            !probe_rigctld("127.0.0.1:1", to),
            "no broker on a dead port"
        );
    }

    /// The exact bytes a Hermes Lite 2 operator's Thetis sent Nexus (field report 2026-08).
    /// Thetis's TCP/IP CAT server greets every client on connect with
    /// `#Thetis TCP/IP Cat - <window title>#;`.
    const THETIS_BANNER: &str =
        "#Thetis TCP/IP Cat - Thetis v2.10.3.13 x64 (04/01/26) HL2 Beta 2 (MI0BOT)#;";

    /// Stand up a listener that behaves like Thetis's TCP/IP CAT server: greet on connect,
    /// then answer nothing that isn't `;`-framed (`\chk_vfo\n` carries no `;`, so
    /// `ParseReceiveBuffer` discards it and never replies). Returns its address.
    fn fake_thetis() -> String {
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            for stream in listener.incoming().take(4) {
                let Ok(mut s) = stream else { continue };
                let _ = s.write_all(THETIS_BANNER.as_bytes());
                let _ = s.flush();
                // Hold the socket open, silent, the way the real server does.
                std::thread::sleep(std::time::Duration::from_millis(800));
            }
        });
        addr
    }

    /// THE ROOT CAUSE of the Thetis field report. The probe used to end in
    /// `matches!(stream.read(&mut buf), Ok(n) if n > 0)` — true on ANY bytes, never once
    /// looking at them. Thetis's greeting IS those bytes, so a raw Kenwood-dialect CAT port
    /// read as "a rigctld is already here", `open_cat` took the coexist branch, and Nexus
    /// spoke rigctld protocol at a rig-CAT server until the deadline expired.
    #[test]
    fn a_raw_cat_greeting_is_not_a_rigctld() {
        let addr = fake_thetis();
        let to = std::time::Duration::from_millis(600);
        assert!(
            !probe_rigctld(&addr, to),
            "a CAT server's greeting is not a rigctld handshake"
        );
        // And the greeting comes BACK, verbatim — it is the evidence the operator-facing
        // message quotes, and the only thing that lets us name the program.
        assert_eq!(
            probe_cat_port(&addr, to),
            PortReply::NotRigctld(THETIS_BANNER.to_string())
        );
    }

    /// What each kind of answer means, from real captures. The accept side is the one that
    /// must stay wide: a rigctld we fail to recognise gets a needless spawn attempt.
    #[test]
    fn probe_reply_classification() {
        use PortReply::*;
        // Hamlib 4.7.1: `chk_vfo` prints the bare vfo_opt flag, RPRT suppressed. `1` is the
        // same daemon started with `-o`.
        assert_eq!(classify_probe_reply(b"0\n"), Rigctld);
        assert_eq!(classify_probe_reply(b"1\n"), Rigctld);
        // Nexus's own broker, and older Hamlib per its man page.
        assert_eq!(classify_probe_reply(b"CHKVFO 0\n"), Rigctld);
        assert_eq!(classify_probe_reply(b"CHKVFO 0\r\n"), Rigctld);
        // Understood the command and refused it — still a rigctld.
        assert_eq!(classify_probe_reply(b"RPRT -11\n"), Rigctld);
        // Nothing said.
        assert_eq!(classify_probe_reply(b""), Silent);
        assert_eq!(classify_probe_reply(b"\r\n"), Silent);
        // Raw rig CAT: `;`-framed, no newline. THE FIELD REPORT.
        assert_eq!(
            classify_probe_reply(THETIS_BANNER.as_bytes()),
            NotRigctld(THETIS_BANNER.to_string())
        );
        // A bare Kenwood-dialect answer, and a web server on the port — neither is a rigctld.
        assert_eq!(
            classify_probe_reply(b"FA00014074000;"),
            NotRigctld("FA00014074000;".into())
        );
        assert_eq!(
            classify_probe_reply(b"HTTP/1.1 400 Bad Request\r\nServer: nginx\r\n"),
            NotRigctld("HTTP/1.1 400 Bad Request".into())
        );
        // A chatty server does not get to write our error message.
        let flood = "x".repeat(500);
        let Some(NotRigctld(s)) = Some(classify_probe_reply(flood.as_bytes())) else {
            panic!("a flood of bytes is not a rigctld")
        };
        assert_eq!(
            s.chars().count(),
            REPLY_SNIPPET_MAX + 1,
            "capped, with an ellipsis"
        );
    }

    /// ⭐ WFVIEW'S RIGCTLD IS A RIGCTLD. It answers `\chk_vfo` with `ChkVFO: 0` and no `RPRT`
    /// (wfview 2.23, `src/rigctld.cpp`; those are the bytes below). Sharing it, rigctld TCP Port
    /// set to wfview's port, is the documented way to run Nexus beside wfview, and the probe took
    /// it for some other program on the port (`NotRigctld("ChkVFO: 0")`), so CAT never opened. The
    /// labelled answer is read in any case, with or without the colon; a flag other than 0 or 1,
    /// another label, and raw rig CAT are still not a rigctld.
    #[test]
    fn wfviews_labelled_chk_vfo_answer_is_a_rigctld() {
        let read = |replies: &[&[u8]]| -> Vec<PortReply> {
            replies.iter().map(|r| classify_probe_reply(r)).collect()
        };
        assert_eq!(
            (
                classify_probe_reply(b"ChkVFO: 0\n"),
                read(&[b"ChkVFO: 1\n", b"chkvfo:0\r\n", b"CHKVFO: 1\n"]),
                read(&[b"ChkVFO: 2\n", b"ChkVFO:\n", b"ChkVFOs: 0\n"]),
                read(&[THETIS_BANNER.as_bytes(), b"FA00014074000;"]),
            ),
            (
                PortReply::Rigctld,
                vec![PortReply::Rigctld; 3],
                vec![
                    PortReply::NotRigctld("ChkVFO: 2".into()),
                    PortReply::NotRigctld("ChkVFO:".into()),
                    PortReply::NotRigctld("ChkVFOs: 0".into()),
                ],
                vec![
                    PortReply::NotRigctld(THETIS_BANNER.to_string()),
                    PortReply::NotRigctld("FA00014074000;".into()),
                ],
            )
        );
    }
    /// `\dump_state`'s second line is the served rig's model — the fact that lets the coexist
    /// branch ask "is this MY radio?" instead of assuming. Both replies below are real: the
    /// Hamlib dummy and an FT-710, captured from the station on 2026-08-17.
    #[test]
    fn dump_state_names_the_rig_the_daemon_is_serving() {
        let dummy = b"1\n1\n0\n150000.000000 1500000000.000000 0x1ff -1 -1 0x17e00007 0x1f\n";
        let ft710 = b"1\n1049\n0\n30000.000000 60000000.000000 0x420201dbf -1 -1 0x10000003\n";
        assert_eq!(parse_dump_state_model(dummy), Some(1));
        assert_eq!(parse_dump_state_model(ft710), Some(1049));
    }

    /// EVERY "cannot tell" must be None, never a wrong number: refusing on a misread reply would
    /// take CAT away from the sharing setups the coexist branch exists to support.
    #[test]
    fn an_unreadable_dump_state_is_undecided_rather_than_wrong() {
        assert_eq!(parse_dump_state_model(b""), None);
        assert_eq!(parse_dump_state_model(b"1\n"), None, "no model line yet");
        assert_eq!(
            parse_dump_state_model(b"1\nRPRT -1\n"),
            None,
            "an error reply"
        );
        assert_eq!(parse_dump_state_model(b"garbage\nalso garbage\n"), None);
        // Blank lines must not shift the line the model is read from.
        assert_eq!(parse_dump_state_model(b"1\n\n1049\n"), Some(1049));
    }
}

#[cfg(test)]
mod browser_smuggling_tests {
    use super::*;
    use std::io::{Read, Write};
    use std::sync::Arc;

    /// A WEB PAGE THE OPERATOR VISITS COULD DRIVE THE RADIO, and this is the regression test.
    ///
    /// The broker listens on loopback with no authentication — fine against the network, but a
    /// page can POST to `http://127.0.0.1:4532/` with `enctype="text/plain"`. That is a
    /// CORS-simple request (no preflight to refuse), 4532 is not on the browsers' blocked-port
    /// list, and although the response is opaque to the page, the BYTES ARRIVE. The old loop
    /// answered each unrecognised line with `RPRT -11` and kept reading, so the verb and headers
    /// were absorbed one at a time and the request BODY then dispatched as rigctld commands:
    /// `F 14313000`, `T 1` and `b CQ CQ DE PIRATE` all landed.
    ///
    /// This sends the exact bytes a browser would and asserts the radio was NOT touched.
    #[test]
    fn an_http_post_from_a_web_page_cannot_drive_the_radio() {
        let rig = Arc::new(super::tests::MockRig::default());
        let before_freq = rig.freq_hz();
        let (mut c, sock) = super::tests::loopback_pair();
        let backend: Arc<dyn RigBackend> = rig.clone();
        let h = std::thread::spawn(move || {
            serve_connection(sock, backend);
        });

        // Byte-for-byte what a `<form enctype="text/plain">` auto-submit produces.
        c.write_all(
            b"POST / HTTP/1.1\r\n\
              Host: 127.0.0.1\r\n\
              Content-Type: text/plain;charset=UTF-8\r\n\
              Content-Length: 44\r\n\
              \r\n\
              F 14313000\nT 1\nb CQ CQ DE PIRATE\nx=y\n",
        )
        .unwrap();
        let _ = c.flush();
        // ⚠️ BOUNDED, and the reason is the other half of this defect. With the guards removed
        // the server NEVER closes the connection — it answers each line and reads on forever —
        // so a `read_to_end` here hangs instead of failing, and the regression would show up as
        // a stuck test suite rather than a red one. Shutting our write side and giving the
        // server a moment lets the assertions below be the thing that speaks.
        let _ = c.shutdown(std::net::Shutdown::Write);
        c.set_read_timeout(Some(std::time::Duration::from_millis(500)))
            .unwrap();
        let mut sink = Vec::new();
        let _ = c.read_to_end(&mut sink);
        drop(c);
        let _ = h.join();

        assert_eq!(
            rig.freq_hz(),
            before_freq,
            "a web page must not move the dial"
        );
        assert!(
            !*rig.ptt.lock().unwrap(),
            "a web page must NEVER key the transmitter"
        );
    }

    /// The control, and it is the one that stops this fix from being a denial of service on the
    /// operator's own logger: a REAL rigctld client must still be served normally.
    #[test]
    fn a_real_client_is_still_served() {
        let rig = Arc::new(super::tests::MockRig::default());
        let (mut c, sock) = super::tests::loopback_pair();
        let backend: Arc<dyn RigBackend> = rig.clone();
        let h = std::thread::spawn(move || {
            serve_connection(sock, backend);
        });

        c.write_all(b"f\nF 21074000\nf\nq\n").unwrap();
        let _ = c.flush();
        let mut out = String::new();
        let _ = c.read_to_string(&mut out);
        let _ = h.join();

        assert!(
            out.contains("21074000"),
            "a real client's set+read must work: {out:?}"
        );
        assert_eq!(rig.freq_hz(), 21_074_000);
    }

    /// Write `bytes` on a fresh connection and report whether the server hung up (the read ends
    /// within two seconds) and what it answered first. Our write side stays open, so an end of
    /// stream is the server's doing, never ours.
    fn hung_up_on(bytes: &[u8], rig: &Arc<super::tests::MockRig>) -> (bool, String) {
        let (mut c, sock) = super::tests::loopback_pair();
        let backend: Arc<dyn RigBackend> = rig.clone();
        let h = std::thread::spawn(move || {
            serve_connection(sock, backend);
        });
        // A server that hangs up mid-write may refuse the rest of it; that is its answer.
        let _ = c.write_all(bytes);
        c.set_read_timeout(Some(std::time::Duration::from_secs(2)))
            .unwrap();
        let mut said = Vec::new();
        let mut buf = [0u8; 256];
        let closed = loop {
            match c.read(&mut buf) {
                Ok(0) => break true,
                Ok(n) => said.extend_from_slice(&buf[..n]),
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    break false
                }
                // A reset: the server closed with our later bytes still unread.
                Err(_) => break true,
            }
        };
        drop(c);
        let _ = h.join();
        (closed, String::from_utf8_lossy(&said).into_owned())
    }

    /// CONTROL: a port scanner's text probes are not rigctld, and the third in a row is hung up on
    /// before anything after it runs.
    #[test]
    fn three_lines_in_no_rigctld_vocabulary_are_hung_up_on() {
        let rig = Arc::new(super::tests::MockRig::default());
        let (closed, said) = hung_up_on(
            b"HELP\r\nOPTIONS / RTSP/1.0\r\n\\warble\r\nF 21074000\n",
            &rig,
        );
        assert!(closed, "three lines that are no verb hang up: {said:?}");
        assert_eq!(rig.freq_hz(), 14_074_000, "the line after them never ran");
        assert!(
            !said.contains("RPRT 0"),
            "nothing after them answered: {said:?}"
        );
    }

    /// CONTROL: an HTTP request line is hung up on by itself, answered nothing, and nothing after it
    /// runs, not even a good rigctld line. (The POST test above holds with this guard gone too, on
    /// the run of its header lines; this one does not.)
    #[test]
    fn an_http_request_line_alone_is_hung_up_on() {
        let rig = Arc::new(super::tests::MockRig::default());
        let (closed, said) = hung_up_on(b"GET / HTTP/1.1\r\nF 21074000\n", &rig);
        assert!(closed, "an HTTP request line hangs up");
        assert_eq!(said, "", "nothing is answered to a web page");
        assert_eq!(rig.freq_hz(), 14_074_000, "the line after it never ran");
    }

    /// CONTROL: a 64 KiB line is past the length cap, so the FIRST of these ends the connection
    /// before its first word is ever judged — a line this long is not rigctld whatever it begins
    /// with, and none of these begins with a verb anyway. Nothing after it runs.
    #[test]
    fn three_long_lines_in_no_rigctld_vocabulary_are_hung_up_on() {
        let rig = Arc::new(super::tests::MockRig::default());
        let junk = "x".repeat(64 * 1024);
        let bytes = format!("F{junk}\nl{junk}\n\\{junk}\nF 21074000\n");
        let (closed, said) = hung_up_on(bytes.as_bytes(), &rig);
        assert!(
            closed,
            "three long lines that are no verb hang up: {said:?}"
        );
        assert_eq!(rig.freq_hz(), 14_074_000, "the line after them never ran");
        assert!(
            !said.contains("RPRT 0"),
            "nothing after them answered: {said:?}"
        );
    }

    /// Drip `total` to the server in `chunk`-sized writes with a flush between each, so one line
    /// arrives split across many small reads the way a slow (or deliberate) peer sends it. Returns
    /// whether the server hung up and what it answered — [`hung_up_on`]'s shape, one writer apart.
    fn hung_up_on_dripped(
        total: &[u8],
        chunk: usize,
        rig: &Arc<super::tests::MockRig>,
    ) -> (bool, String) {
        let (mut c, sock) = super::tests::loopback_pair();
        let backend: Arc<dyn RigBackend> = rig.clone();
        let h = std::thread::spawn(move || {
            serve_connection(sock, backend);
        });
        c.set_read_timeout(Some(std::time::Duration::from_secs(2)))
            .unwrap();
        // One line, split at write boundaries that mean nothing to the server: it must decide on
        // the bytes it has accumulated, never on where a write happened to end.
        for part in total.chunks(chunk.max(1)) {
            if c.write_all(part).is_err() {
                break; // the server hung up mid-line — the rest of the line is moot
            }
            let _ = c.flush();
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
        let mut said = Vec::new();
        let mut buf = [0u8; 256];
        let closed = loop {
            match c.read(&mut buf) {
                Ok(0) => break true,
                Ok(n) => said.extend_from_slice(&buf[..n]),
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    break false
                }
                Err(_) => break true,
            }
        };
        drop(c);
        let _ = h.join();
        (closed, String::from_utf8_lossy(&said).into_owned())
    }

    /// A single line longer than the cap is refused whole: the connection ends and nothing in that
    /// line reaches the radio — even though the line BEGINS exactly like a command that would
    /// retune the rig to 21.074 MHz. Read as one line (as the broker did before the cap), it would
    /// have set the dial; the good line after it would never be read.
    #[test]
    fn a_line_past_the_length_cap_never_reaches_the_radio() {
        let rig = Arc::new(super::tests::MockRig::default());
        let mut bytes = b"F 21074000 ".to_vec();
        bytes.resize(bytes.len() + MAX_LINE_BYTES, b'x');
        bytes.extend_from_slice(b"\nF 18100000\n");
        let (closed, said) = hung_up_on(&bytes, &rig);
        assert!(closed, "a line past the cap hangs up: {said:?}");
        assert_eq!(
            rig.freq_hz(),
            14_074_000,
            "nothing in the over-long line reached the radio"
        );
        assert!(
            !said.contains("RPRT 0"),
            "the over-long line answered nothing: {said:?}"
        );
    }

    /// A client that sends a line and never a newline is bounded and dropped, not buffered without
    /// end. The whole write (far past the cap, no `\n`) holds the write side open, so an end of
    /// stream is the server's own doing — before the cap it would read on forever waiting for a
    /// newline that never comes, and nothing in the line reaches the radio.
    #[test]
    fn a_connection_that_sends_a_line_and_never_a_newline_is_dropped() {
        let rig = Arc::new(super::tests::MockRig::default());
        let mut bytes = b"F 21074000 ".to_vec();
        bytes.resize(MAX_LINE_BYTES + 512, b'x'); // past the cap, and not a newline in it
        let (closed, said) = hung_up_on(&bytes, &rig);
        assert!(
            closed,
            "a line that never ends is dropped by the server: {said:?}"
        );
        assert_eq!(
            rig.freq_hz(),
            14_074_000,
            "nothing in the never-ending line reached the radio"
        );
    }

    /// The decision is on the accumulated bytes, not a write boundary: the same over-cap line, no
    /// newline, dripped 64 bytes at a time, is dropped exactly as one write is.
    #[test]
    fn a_line_past_the_cap_split_across_many_writes_is_still_dropped() {
        let rig = Arc::new(super::tests::MockRig::default());
        let mut bytes = b"F 21074000 ".to_vec();
        bytes.resize(MAX_LINE_BYTES + 512, b'x');
        let (closed, said) = hung_up_on_dripped(&bytes, 64, &rig);
        assert!(closed, "a dripped over-cap line is dropped too: {said:?}");
        assert_eq!(
            rig.freq_hz(),
            14_074_000,
            "nothing in the dripped over-long line reached the radio"
        );
    }

    /// CONTROL: the cap does not cut legal traffic. A real dial-set command whose line is exactly
    /// the cap in length is served normally — answered `RPRT 0`, the radio retuned, the connection
    /// left up.
    #[test]
    fn a_command_whose_line_is_exactly_the_cap_is_served() {
        let rig = Arc::new(super::tests::MockRig::default());
        let mut bytes = b"F 21074000 ".to_vec();
        bytes.resize(MAX_LINE_BYTES, b'x'); // line body is exactly MAX_LINE_BYTES
        bytes.push(b'\n');
        let (closed, said) = hung_up_on(&bytes, &rig);
        assert!(!closed, "a legal line at exactly the cap is not dropped");
        assert!(said.contains("RPRT 0"), "it was answered: {said:?}");
        assert_eq!(rig.freq_hz(), 21_074_000, "it reached the radio");
    }

    /// The boundary is one byte: a line body ONE byte past the cap is refused, where the same line
    /// one byte shorter (the test above) is served. Pins the cap against an off-by-one.
    #[test]
    fn a_line_one_byte_over_the_cap_is_refused() {
        let rig = Arc::new(super::tests::MockRig::default());
        let mut bytes = b"F 21074000 ".to_vec();
        bytes.resize(MAX_LINE_BYTES + 1, b'x'); // line body is MAX_LINE_BYTES + 1
        bytes.push(b'\n');
        let (closed, said) = hung_up_on(&bytes, &rig);
        assert!(closed, "a line one byte over the cap hangs up: {said:?}");
        assert_eq!(
            rig.freq_hz(),
            14_074_000,
            "the one-byte-over line never reached the radio"
        );
    }

    /// `G` is a genuine rigctld verb (vfo_op) and must not be mistaken for HTTP's GET.
    #[test]
    fn the_http_test_does_not_catch_real_verbs() {
        assert!(looks_like_http("GET / HTTP/1.1"));
        assert!(looks_like_http("POST /x HTTP/1.0"));
        assert!(!looks_like_http("G UP"), "G is vfo_op, not GET");
        assert!(!looks_like_http("F 14074000"));
        assert!(!looks_like_http("\\dump_state"));
        assert!(!looks_like_http(""), "a blank line is not HTTP");
    }

    /// What counts toward the hang-up is a line whose first word is in no rigctld's vocabulary. A
    /// verb in Hamlib's table, short or long, bare or behind an extended-response prefix, is rigctld
    /// whatever follows it. A word that only begins like one is not, nor is a `#` comment or
    /// punctuation rigctld(1) does not name as a prefix.
    #[test]
    fn only_a_line_in_no_rigctld_vocabulary_is_not_rigctld() {
        for line in [
            "f",
            "F 14074000",
            "  t  ",
            "l NOTCHF",
            "\\get_level SQL",
            "G UP",
            "\\get_rig_info",
            "b",
            "\\send_voice_mem 1",
            "\\dump_caps",
            "_",
            "+f",
            "+\\get_freq",
            ";\\get_mode",
            "|l SQL",
            ",u NB",
        ] {
            assert!(looks_like_rigctld(line), "{line:?} is rigctld");
        }
        for line in [
            "HELP",
            "Host: 127.0.0.1",
            "OPTIONS / RTSP/1.0",
            "\\warble",
            "\\GET_FREQ",
            "\\",
            "Fxxxx",
            "lNOTCHF",
            "ff",
            "9",
            "?",
            "#comment",
            "+",
            "+ f",
            ":f",
            "*1",
        ] {
            assert!(!looks_like_rigctld(line), "{line:?} is not rigctld");
        }
    }
}

#[cfg(test)]
#[path = "rigctld_server_ext_tests.rs"]
mod ext_tests;
